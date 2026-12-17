// Viva: a tiny Node server with one dependency (the Anthropic SDK).
//   node server.js   ->   http://localhost:5178
import http from "node:http";
import fs from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import Anthropic from "@anthropic-ai/sdk";

const here = path.dirname(fileURLToPath(import.meta.url));

// Load .env (KEY=value lines) without another dependency. Real env vars win, even empty ones.
if (existsSync(path.join(here, ".env"))) {
  for (const line of readFileSync(path.join(here, ".env"), "utf8").split("\n")) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

const { ingest, renderDigest } = await import("./lib/ingest.js");
const { mapRepo, gradeAnswer, writeReport, keepRealEvidence, parseRanges, pickEngine, engineLabel, MODEL } = await import("./lib/claude.js");
const { offlineGrade, offlineFollowUp, offlineReport } = await import("./lib/offline.js");

const PORT = Number(process.env.PORT || 5178);
const DATA = process.env.VIVA_DATA_DIR || path.join(here, "data");
const PUBLIC = path.join(here, "public");
await fs.mkdir(path.join(DATA, "sessions"), { recursive: true });
await fs.mkdir(path.join(DATA, "reports"), { recursive: true });

const id = () => crypto.randomBytes(6).toString("base64url");
const safeId = s => /^[\w-]{4,40}$/.test(s || "") ? s : null;
const sessionFile = s => path.join(DATA, "sessions", `${s}.json`);
const reportFile = r => path.join(DATA, "reports", `${r}.json`);

async function loadSession(sid) {
  if (sid === "demo") return JSON.parse(await fs.readFile(path.join(here, "samples", "fpa-model.session.json"), "utf8"));
  const ok = safeId(sid);
  if (!ok) throw httpError(400, "Bad session id");
  try { return JSON.parse(await fs.readFile(sessionFile(ok), "utf8")); }
  catch { throw httpError(404, "Session not found"); }
}
async function saveSession(s) {
  const file = sessionFile(s.id);
  await fs.writeFile(`${file}.tmp`, JSON.stringify(s));
  await fs.rename(`${file}.tmp`, file);
}
// Two grades can overlap, so every change to a saved session goes through one queue: load, change, save.
let queue = Promise.resolve();
function updateSession(sid, change) {
  const run = queue.then(async () => { const s = await loadSession(sid); await change(s); await saveSession(s); return s; });
  queue = run.catch(() => {});                 // a failed update must not block the next one
  return run;
}

function httpError(status, message) { return Object.assign(new Error(message), { status }); }
function send(res, status, body, type = "application/json") {
  res.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
  res.end(type === "application/json" ? JSON.stringify(body) : body);
}
async function readJson(req) {
  let size = 0; const chunks = [];
  for await (const c of req) { size += c.length; if (size > 500_000) throw httpError(413, "Request too large"); chunks.push(c); }
  let body;
  try { body = JSON.parse(Buffer.concat(chunks).toString() || "{}"); } catch { throw httpError(400, "Bad JSON"); }
  if (!body || typeof body !== "object" || Array.isArray(body)) throw httpError(400, "Bad JSON");
  return body;
}
// Public deployments spend your API credits: cap calls per IP per hour (in memory, resets on restart).
const hits = new Map();
function limit(req, bucket, max) {
  const ip = (req.headers["x-forwarded-for"] || req.socket.remoteAddress || "").split(",")[0].trim();
  const key = `${bucket}:${ip}`, now = Date.now();
  const recent = (hits.get(key) || []).filter(t => now - t < 3600_000);
  if (recent.length >= max) throw httpError(429, "Hourly limit reached for this demo. Run Viva locally for unlimited use.");
  recent.push(now); hits.set(key, recent);
}
function checkAccess(code) {
  if (process.env.ACCESS_CODE && code !== process.env.ACCESS_CODE)
    throw httpError(403, "This Viva instance needs an access code to analyze new repos. The demo is open to everyone.");
}

// "Local" means the request comes from this computer, typed into this computer's own browser:
// loopback address, no proxy headers, a localhost Host, and no Origin from another website.
const LOOPBACK = ["127.0.0.1", "::1", "::ffff:127.0.0.1"];
function isLocalRequest(req) {
  const h = req.headers;
  if (process.env.ALLOW_LOCAL === "0" || !LOOPBACK.includes(req.socket.remoteAddress)) return false;
  if ("x-forwarded-for" in h || "forwarded" in h) return false;
  const host = h.host || "";
  if (!/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host)) return false;
  return !h.origin || h.origin === "http://" + host;
}
const engineFor = req => pickEngine(isLocalRequest(req));

const NEEDS_CLAUDE = "Grading needs Claude. Open Viva on the computer that runs it with Claude Code signed in, or set ANTHROPIC_API_KEY.";
const num = (v, max) => Number.isFinite(+v) ? Math.max(0, Math.min(max, +v)) : 0;

/** What the browser needs: the exam without the answer key. */
function publicSession(s, { withKey = false } = {}) {
  return {
    id: s.id, demo: !!s.demo, mode: s.mode, created: s.created, source: s.meta.source, name: s.meta.name,
    history: s.meta.history, files: s.files.map(f => ({ path: f.path, lines: f.lines, truncated: f.truncated })),
    skipped: s.skipped.length, totalFiles: s.totalFiles,
    project: s.map.project, architecture: s.map.architecture,
    decisions: withKey ? s.map.decisions : undefined,
    questions: s.map.questions.map(q => withKey ? q : { id: q.id, category: q.category, level: q.level, question: q.question }),
    answers: s.answers, reportId: s.reportId,
  };
}

/** Grade one answer with Claude (API or Claude Code) and clean the result. */
async function claudeGrade(req, s, q, text, engine, extra) {
  if (engine === "api") limit(req, "grade", Number(process.env.GRADE_PER_HOUR || 80));
  const r = await gradeAnswer(s.digest, q, text, { engine, ...extra });
  const grade = keepRealEvidence(r.data, s.files);
  grade.score = Math.max(0, Math.min(4, Math.round(grade.score)));
  return { grade, usage: r.usage };
}

// Answers sent back by the browser for the demo are untrusted: rebuild them field by field.
const VERDICTS = ["no-answer", "weak", "partial", "solid", "strong"];
const strs = a => (Array.isArray(a) ? a : []).filter(x => typeof x === "string").slice(0, 10).map(x => x.slice(0, 600));
const txt = (v, n) => typeof v === "string" ? v.slice(0, n) : "";
function cleanGrade(g, s) {
  const score = g.skipped !== true && typeof g.score === "number" && Number.isFinite(g.score) ? Math.max(0, Math.min(4, Math.round(g.score))) : 0;
  const read_next = (Array.isArray(g.read_next) ? g.read_next : []).filter(e => e && typeof e === "object" && typeof e.file === "string")
    .map(e => ({ file: e.file, lines: String(e.lines ?? ""), why: txt(e.why, 300) }));
  return {
    score, verdict: VERDICTS.includes(g.verdict) ? g.verdict : VERDICTS[score], skipped: g.skipped === true,
    hit_points: strs(g.hit_points), missed_points: strs(g.missed_points), incorrect_claims: strs(g.incorrect_claims),
    feedback: txt(g.feedback, 2000), model_answer: txt(g.model_answer, 3000),
    read_next: keepRealEvidence({ read_next }, s.files).read_next, follow_up: txt(g.follow_up, 500),
    ...(g.offline === true ? { offline: true } : {}),
  };
}
function cleanEntry(a, s) {
  return {
    answer: txt(a.answer, 6000), seconds: Math.round(num(a.seconds, 86400)), pasted: a.pasted === true, typed: num(a.typed, 100000),
    ...(typeof a.by === "string" ? { by: a.by.slice(0, 100) } : {}), grade: cleanGrade(a.grade, s),
  };
}
function cleanDemoAnswers(raw, s) {
  const out = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const q of s.map.questions) {
    const a = raw[q.id];
    if (!a || typeof a !== "object" || !a.grade || typeof a.grade !== "object") continue;
    out[q.id] = cleanEntry(a, s);
    const f = a.followup;
    if (f && typeof f === "object" && f.grade && typeof f.grade === "object") {
      const c = cleanEntry({ ...f, answer: f.answer }, s);
      out[q.id].followup = { question: txt(f.question, 500), answer: c.answer, seconds: c.seconds, pasted: c.pasted, typed: c.typed, by: c.by || "", grade: c.grade };
    }
  }
  return out;
}

// ------------------------------------------------------------------ API
const routes = {
  "GET /api/status": async (req) => {
    const engine = engineFor(req);
    return { ai: engine !== "offline", engine, model: MODEL, localFolders: isLocalRequest(req), needsCode: !!process.env.ACCESS_CODE };
  },

  "POST /api/analyze": async (req) => {
    const { source, mode, code } = await readJson(req);
    const engine = engineFor(req);
    if (engine === "offline") throw httpError(400, isLocalRequest(req)
      ? "Viva needs Claude to read a new project. Install Claude Code and sign in, or add ANTHROPIC_API_KEY to .env and restart. The demo works without either."
      : "This Viva can't analyze new projects right now. The demo is open to everyone.");
    checkAccess(code);
    if (engine === "api") limit(req, "analyze", Number(process.env.ANALYZE_PER_HOUR || 6));
    const repo = await ingest(source, { allowLocal: isLocalRequest(req) });
    if (!repo.files.length) throw httpError(400, "No readable source files found there.");
    const digest = renderDigest(repo.meta, repo.files);
    const { data, usage } = await mapRepo(digest, engine);
    const s = {
      id: id(), created: new Date().toISOString(), mode: mode === "interviewer" ? "interviewer" : "practice",
      meta: repo.meta, files: repo.files, skipped: repo.skipped, totalFiles: repo.totalFiles, digest,
      map: keepRealEvidence(data, repo.files), answers: {}, usage: [usage],
    };
    await saveSession(s);
    return publicSession(s, { withKey: s.mode === "interviewer" });
  },

  "GET /api/session": async (req, url) => {
    const s = await loadSession(url.searchParams.get("id"));
    const kit = url.searchParams.get("kit") === "1";
    if (kit && !s.demo && s.mode !== "interviewer") throw httpError(403, "This is a practice exam, so its answer key stays hidden.");
    return publicSession(s, { withKey: kit });
  },

  "POST /api/grade": async (req) => {
    const { id: sid, qid, answer, seconds, pasted, typed } = await readJson(req);
    const s = await loadSession(sid);
    const q = s.map.questions.find(x => x.id === qid);
    if (!q) throw httpError(404, "Question not found");
    if (!s.demo && s.answers[qid]) return { qid, ...s.answers[qid], question: q };   // graded once: no second try after the model answer
    const text = String(answer || "").slice(0, 6000);
    const engine = engineFor(req);
    let grade, usage, by;
    if (!text.trim()) {                        // skipped: no need to ask Claude
      grade = { score: 0, verdict: "no-answer", skipped: true, hit_points: [], missed_points: q.expected_points, incorrect_claims: [],
        feedback: "Skipped. Read the model answer and the code below, then try saying it out loud.",
        model_answer: q.expected_points.join(" "), read_next: q.evidence.slice(0, 3), follow_up: q.follow_up };
    } else if (engine === "offline") {
      if (!s.demo) throw httpError(400, NEEDS_CLAUDE);
      grade = offlineGrade(q, text); by = engineLabel(engine);
    } else {
      ({ grade, usage } = await claudeGrade(req, s, q, text, engine)); by = engineLabel(engine);
    }
    if (!String(grade.follow_up || "").trim()) grade.follow_up = q.follow_up;
    const entry = { answer: text, seconds: Math.round(num(seconds, 86400)), pasted: !!pasted, typed: num(typed, 100000), ...(by && !grade.skipped ? { by } : {}), grade };
    if (s.demo) return { qid, ...entry, question: q };   // the demo session is read-only; the browser keeps its answers
    let saved = entry;
    await updateSession(s.id, x => {
      if (x.answers[qid]) saved = x.answers[qid];       // an entry appeared meanwhile: keep it
      else x.answers[qid] = entry;
      if (usage) (x.usage ||= []).push(usage);
    });
    return { qid, ...saved, question: q };
  },

  "POST /api/followup": async (req) => {
    const { id: sid, qid, answer, seconds, pasted, typed, question, firstAnswer } = await readJson(req);
    const s = await loadSession(sid);
    const q = s.map.questions.find(x => x.id === qid);
    if (!q) throw httpError(404, "Question not found");
    const text = String(answer || "").slice(0, 6000);
    if (!text.trim()) throw httpError(400, "Write an answer first, or move on.");
    let asked, first;
    if (s.demo) {
      asked = typeof question === "string" && question.trim() ? question.slice(0, 500) : q.follow_up;
      first = String(firstAnswer || "").slice(0, 6000);
    } else {
      const main = s.answers[qid];
      if (!main?.grade || main.grade.skipped) throw httpError(400, "Answer the main question first.");
      if (main.followup) return { qid, followup: main.followup };   // one round only
      asked = main.grade.follow_up || q.follow_up; first = main.answer;
    }
    const engine = engineFor(req);
    let grade, usage;
    if (engine === "offline") {
      if (!s.demo) throw httpError(400, NEEDS_CLAUDE);
      grade = offlineFollowUp(q, text);
    } else {
      ({ grade, usage } = await claudeGrade(req, s, q, text, engine, { followUp: asked, firstAnswer: first }));
    }
    const followup = { question: asked, answer: text, seconds: Math.round(num(seconds, 86400)), pasted: !!pasted, typed: num(typed, 100000), by: engineLabel(engine), grade };
    if (s.demo) return { qid, followup };
    let saved = followup;
    await updateSession(s.id, x => {
      const a = x.answers[qid];
      if (a?.followup) saved = a.followup;
      else if (a) a.followup = followup;
      if (usage) (x.usage ||= []).push(usage);
    });
    return { qid, followup: saved };
  },

  "GET /api/code": async (req, url) => {
    const s = await loadSession(url.searchParams.get("id"));
    const file = url.searchParams.get("file") || "", lines = url.searchParams.get("lines") || "";
    if (!s.demo && s.mode !== "interviewer") {
      // practice exam: only code that a graded answer has already cited
      const shown = [];
      for (const q of s.map.questions) {
        const a = s.answers[q.id];
        if (!a) continue;
        shown.push(...q.evidence, ...(a.grade?.read_next || []), ...(a.followup?.grade?.read_next || []));
      }
      if (!shown.some(e => e.file === file && e.lines === lines)) throw httpError(403, "Answer the question first to see its code.");
    }
    const f = s.files.find(x => x.path === file);
    if (!f) throw httpError(404, "File not found in this exam");
    const all = String(f.text).split(/\r?\n/);
    const [r] = parseRanges(lines, all.length);
    if (!r) throw httpError(400, "Bad line range");
    const from = Math.max(1, r.start - 3);
    let to = Math.min(all.length, r.end + 3), cut = false;
    if (to - from + 1 > 200) { to = from + 199; cut = true; }
    return {
      file, start: r.start, end: r.end, from, total: all.length, cut,
      lines: all.slice(from - 1, to).map(l => l.length > 500 ? l.slice(0, 500) + "…" : l),
    };
  },

  "POST /api/report": async (req) => {
    const { id: sid, answers } = await readJson(req);
    const s = await loadSession(sid);
    if (s.demo) s.answers = cleanDemoAnswers(answers, s);
    const engine = engineFor(req);
    if (engine === "offline" && !s.demo) throw httpError(400, NEEDS_CLAUDE);
    const session = { questions: s.map.questions, answers: s.answers, map: s.map };
    let summary;
    if (engine === "offline") summary = offlineReport(session);
    else {
      if (engine === "api") limit(req, "report", 20);
      summary = keepRealEvidence((await writeReport(s.digest, session, engine)).data, s.files);
    }
    const rid = id();
    // skipped questions score 0 against the total, but don't count as answered
    const graded = s.map.questions.filter(q => s.answers[q.id]?.grade);
    const answered = graded.filter(q => !s.answers[q.id].grade.skipped);
    const total = graded.reduce((sum, q) => sum + s.answers[q.id].grade.score, 0);
    const labels = [...new Set(graded.map(q => s.answers[q.id].by).filter(Boolean))];
    const report = {
      id: rid, created: new Date().toISOString(), sessionId: s.demo ? "demo" : s.id,
      model: s.demo ? "demo" : labels.join(" + ") || engineLabel(engine),
      name: s.meta.name, source: s.meta.source, history: s.meta.history, project: s.map.project,
      score: graded.length ? Math.round(100 * total / (graded.length * 4)) : 0,
      answered: answered.length, asked: s.map.questions.length,
      rows: s.map.questions.map(q => {
        const a = s.answers[q.id], f = a?.followup;
        return {
          id: q.id, category: q.category, level: q.level, question: q.question, follow_up: a?.grade?.follow_up || q.follow_up,
          ...(a && !a.grade?.skipped ? {
            answer: a.answer, seconds: a.seconds, pasted: a.pasted,
            score: a.grade.score, verdict: a.grade.verdict,
            hit: a.grade.hit_points, missed: a.grade.missed_points,
            incorrect: a.grade.incorrect_claims, read_next: a.grade.read_next,
            ...(f?.grade ? { followup: {
              question: f.question, answer: f.answer, seconds: f.seconds, pasted: f.pasted, score: f.grade.score,
              verdict: f.grade.verdict, hit: f.grade.hit_points, missed: f.grade.missed_points, incorrect: f.grade.incorrect_claims,
            } } : {}),
          } : { skipped: true }),
        };
      }),
      summary,
    };
    await fs.writeFile(reportFile(rid), JSON.stringify(report));
    if (!s.demo) await updateSession(s.id, x => { x.reportId = rid; });
    return { reportId: rid };
  },

  "GET /api/report": async (req, url) => {
    const rid = url.searchParams.get("id");
    if (rid === "sample") return JSON.parse(await fs.readFile(path.join(here, "samples", "fpa-model.report.json"), "utf8"));
    if (!safeId(rid)) throw httpError(400, "Bad report id");
    try { return JSON.parse(await fs.readFile(reportFile(rid), "utf8")); } catch { throw httpError(404, "Report not found"); }
  },
};

// ------------------------------------------------------------------ static files
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon", ".json": "application/json" };
async function serveStatic(res, pathname) {
  if (pathname.startsWith("/r/")) pathname = "/report.html";
  if (pathname === "/kit" || pathname.startsWith("/kit/")) pathname = "/kit.html";
  if (pathname === "/") pathname = "/index.html";
  const file = path.normalize(path.join(PUBLIC, pathname));
  if (!file.startsWith(PUBLIC + path.sep)) return send(res, 403, "Forbidden", "text/plain");
  try { send(res, 200, await fs.readFile(file), TYPES[path.extname(file)] || "application/octet-stream"); }
  catch { send(res, 404, "Not found", "text/plain"); }
}

async function handle(req, res) {
  try {
    let url, handler, pathname;
    try {
      url = new URL(req.url, "http://localhost");
      handler = routes[`${req.method} ${url.pathname}`];
      if (!handler) pathname = decodeURIComponent(url.pathname);
    } catch (e) {
      if (e?.code === "ERR_INVALID_URL" || e instanceof URIError) throw httpError(400, "Bad address");
      throw e;
    }
    if (!handler) return await serveStatic(res, pathname);
    send(res, 200, await handler(req, url));
  } catch (e) {
    if (res.headersSent) return res.destroy();
    let status = 500, message = e.message;
    if (e instanceof Anthropic.AuthenticationError) { status = 401; message = "Your Anthropic API key was rejected. Check ANTHROPIC_API_KEY in .env."; }
    else if (e instanceof Anthropic.RateLimitError) { status = 429; message = "Claude is rate-limited right now. Wait a minute and try again."; }
    else if (e instanceof Anthropic.APIError) { status = 502; message = `Claude API error (${e.status ?? "network"}). Try again.`; }
    else if (e.status) status = e.status;
    if (status >= 500) console.error(e);
    send(res, status, { error: message });
  }
}

http.createServer((req, res) => {
  handle(req, res).catch(e => { console.error(e); res.destroy(); });
}).listen(PORT, () => {
  console.log(`Viva running at http://localhost:${PORT}  (engine: ${engineLabel(pickEngine(process.env.ALLOW_LOCAL !== "0"))})`);
});
