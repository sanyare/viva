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

// Load .env (KEY=value lines) without another dependency. Real env vars win.
if (existsSync(path.join(here, ".env"))) {
  for (const line of readFileSync(path.join(here, ".env"), "utf8").split("\n")) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

const { ingest, renderDigest } = await import("./lib/ingest.js");
const { mapRepo, gradeAnswer, writeReport, keepRealEvidence, hasKey, MODEL } = await import("./lib/claude.js");
const { offlineGrade, offlineReport } = await import("./lib/offline.js");

const PORT = Number(process.env.PORT || 5178);
const DATA = path.join(here, "data");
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
const saveSession = s => fs.writeFile(sessionFile(s.id), JSON.stringify(s));

function httpError(status, message) { return Object.assign(new Error(message), { status }); }
function send(res, status, body, type = "application/json") {
  res.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
  res.end(type === "application/json" ? JSON.stringify(body) : body);
}
async function readJson(req) {
  let size = 0; const chunks = [];
  for await (const c of req) { size += c.length; if (size > 200_000) throw httpError(413, "Request too large"); chunks.push(c); }
  try { return JSON.parse(Buffer.concat(chunks).toString() || "{}"); } catch { throw httpError(400, "Bad JSON"); }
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

const isLocalRequest = req => ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress)
  && process.env.ALLOW_LOCAL !== "0";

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

// ------------------------------------------------------------------ API
const routes = {
  "GET /api/status": async () => ({ ai: hasKey(), model: MODEL, localFolders: process.env.ALLOW_LOCAL !== "0", needsCode: !!process.env.ACCESS_CODE }),

  "POST /api/analyze": async (req) => {
    const { source, mode, code } = await readJson(req);
    if (!hasKey()) throw httpError(400, "No ANTHROPIC_API_KEY set. Add it to .env and restart, or try the demo.");
    checkAccess(code);
    limit(req, "analyze", Number(process.env.ANALYZE_PER_HOUR || 6));
    const repo = await ingest(source, { allowLocal: isLocalRequest(req) });
    if (!repo.files.length) throw httpError(400, "No readable source files found there.");
    const digest = renderDigest(repo.meta, repo.files);
    const { data, usage } = await mapRepo(digest);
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
    return publicSession(s, { withKey: url.searchParams.get("kit") === "1" });
  },

  "POST /api/grade": async (req) => {
    const { id: sid, qid, answer, seconds, pasted, typed } = await readJson(req);
    const s = await loadSession(sid);
    const q = s.map.questions.find(x => x.id === qid);
    if (!q) throw httpError(404, "Question not found");
    const text = String(answer || "").slice(0, 6000);
    let grade;
    if (!text.trim()) {                        // skipped: no need to ask Claude
      grade = { score: 0, verdict: "no-answer", skipped: true, hit_points: [], missed_points: q.expected_points, incorrect_claims: [],
        feedback: "Skipped. Read the model answer and the code below, then try saying it out loud.",
        model_answer: q.expected_points.join(" "), read_next: q.evidence.slice(0, 3), follow_up: q.follow_up };
    } else if (hasKey()) {
      limit(req, "grade", Number(process.env.GRADE_PER_HOUR || 80));
      const r = await gradeAnswer(s.digest, q, text);
      grade = keepRealEvidence(r.data, s.files);
      grade.score = Math.max(0, Math.min(4, Math.round(grade.score)));
      (s.usage ||= []).push(r.usage);
    } else {
      grade = offlineGrade(q, text);
    }
    const entry = { answer: text, seconds: Math.max(0, Math.round(+seconds || 0)), pasted: !!pasted, typed: Math.max(0, +typed || 0), grade };
    s.answers[qid] = entry;
    if (!s.demo) await saveSession(s);         // the demo session is read-only; the browser keeps its answers
    return { qid, ...entry, question: q };
  },

  "POST /api/report": async (req) => {
    const { id: sid, answers } = await readJson(req);
    const s = await loadSession(sid);
    if (s.demo && answers && typeof answers === "object") {
      // demo answers come back from the browser; keep only known question ids
      for (const q of s.map.questions) if (answers[q.id]?.grade) s.answers[q.id] = answers[q.id];
    }
    if (hasKey()) limit(req, "report", 20);
    const summary = hasKey() ? keepRealEvidence((await writeReport(s.digest, { questions: s.map.questions, answers: s.answers, map: s.map })).data, s.files)
      : offlineReport({ questions: s.map.questions, answers: s.answers, map: s.map });
    const rid = id();
    // skipped questions score 0 against the total, but don't count as answered
    const graded = s.map.questions.filter(q => s.answers[q.id]?.grade);
    const answered = graded.filter(q => !s.answers[q.id].grade.skipped);
    const total = graded.reduce((sum, q) => sum + s.answers[q.id].grade.score, 0);
    const report = {
      id: rid, created: new Date().toISOString(), sessionId: s.demo ? "demo" : s.id, model: hasKey() ? MODEL : "offline-demo",
      name: s.meta.name, source: s.meta.source, history: s.meta.history, project: s.map.project,
      score: graded.length ? Math.round(100 * total / (graded.length * 4)) : 0,
      answered: answered.length, asked: s.map.questions.length,
      rows: s.map.questions.map(q => ({
        id: q.id, category: q.category, level: q.level, question: q.question,
        ...(s.answers[q.id] && !s.answers[q.id].grade?.skipped ? {
          answer: s.answers[q.id].answer, seconds: s.answers[q.id].seconds, pasted: s.answers[q.id].pasted,
          score: s.answers[q.id].grade.score, verdict: s.answers[q.id].grade.verdict,
          hit: s.answers[q.id].grade.hit_points, missed: s.answers[q.id].grade.missed_points,
          incorrect: s.answers[q.id].grade.incorrect_claims, read_next: s.answers[q.id].grade.read_next,
        } : { skipped: true }),
      })),
      summary,
    };
    await fs.writeFile(reportFile(rid), JSON.stringify(report));
    if (!s.demo) { s.reportId = rid; await saveSession(s); }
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
  if (!file.startsWith(PUBLIC)) return send(res, 403, "Forbidden", "text/plain");
  try { send(res, 200, await fs.readFile(file), TYPES[path.extname(file)] || "application/octet-stream"); }
  catch { send(res, 404, "Not found", "text/plain"); }
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  const handler = routes[`${req.method} ${url.pathname}`];
  if (!handler) return serveStatic(res, decodeURIComponent(url.pathname));
  try { send(res, 200, await handler(req, url)); }
  catch (e) {
    let status = 500, message = e.message;
    if (e instanceof Anthropic.AuthenticationError) { status = 401; message = "Your Anthropic API key was rejected. Check ANTHROPIC_API_KEY in .env."; }
    else if (e instanceof Anthropic.RateLimitError) { status = 429; message = "Claude is rate-limited right now. Wait a minute and try again."; }
    else if (e instanceof Anthropic.APIError) { status = 502; message = `Claude API error (${e.status ?? "network"}). Try again.`; }
    else if (e.status) status = e.status;
    if (status >= 500) console.error(e);
    send(res, status, { error: message });
  }
}).listen(PORT, () => {
  console.log(`Viva running at http://localhost:${PORT}  (AI grading: ${hasKey() ? MODEL : "off, demo mode"})`);
});
