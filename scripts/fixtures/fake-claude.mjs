#!/usr/bin/env node
// Fake `claude -p` for the offline tests. Never talks to any network.
// Logs what it was given to $FAKE_LOG and picks its reply from the first word of
// the file $FAKE_MODE_FILE (else $FAKE_MODE, else "ok"). Optional "delay=<ms>" after it.
import fs from "node:fs";

const args = process.argv.slice(2);
const spec = (process.env.FAKE_MODE_FILE && fs.existsSync(process.env.FAKE_MODE_FILE)
  ? fs.readFileSync(process.env.FAKE_MODE_FILE, "utf8") : process.env.FAKE_MODE || "ok").trim();
const mode = spec.split(/\s+/)[0] || "ok";
const delay = Number(/delay=(\d+)/.exec(spec)?.[1] || 0);

if (mode === "noread") process.exit(0);           // exits without reading stdin (EPIPE on the parent's write)

let stdin = "";
process.stdin.setEncoding("utf8");
for await (const c of process.stdin) stdin += c;

if (process.env.FAKE_LOG) {
  fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify({
    args, stdin, cwd: process.cwd(), ls: fs.readdirSync(process.cwd()), env: Object.keys(process.env), mode,
  }) + "\n");
}

const flag = n => args[args.indexOf(n) + 1];
let schema = {};
try { schema = JSON.parse(flag("--json-schema")); } catch {}
const keys = Object.keys(schema.properties || {});
const kind = keys.includes("questions") ? "map" : keys.includes("headline") ? "report" : "grade";

function structured() {
  if (kind === "map") {
    const map = JSON.parse(fs.readFileSync(process.env.FAKE_MAP_FILE, "utf8"));
    const files = (process.env.FAKE_FILES || "app.js,util.js").split(",");
    const ev = (i, why = "shows it") => ({ file: files[i % files.length], lines: `${i * 2 + 1}-${i * 2 + 3}`, why });
    map.questions.forEach((q, i) => { q.evidence = [ev(i)]; delete q.follow_up_points; });
    map.decisions.forEach((d, i) => { d.evidence = [ev(i)]; });
    map.architecture.forEach(a => { a.files = [files[0]]; });
    return map;
  }
  if (kind === "report") return {
    headline: "Fake report", level: "mostly owns it", strengths: ["s1", "s2"], gaps: ["g1"],
    study_plan: [{ step: "Read it", files: ["app.js:3-5", "ghost.js", "app.js:999"] }, { step: "Again", files: ["util.js"] }],
    talking_points: ["t1", "t2", "t3"],
  };
  const cand = stdin.slice(stdin.lastIndexOf("<candidate_answer>"));
  const score = Number(/SCORE=(\d)/.exec(cand)?.[1] ?? process.env.FAKE_SCORE ?? 3);
  return {
    score, verdict: ["no-answer", "weak", "partial", "solid", "strong"][score] || "solid", hit_points: ["h"], missed_points: ["m"],
    incorrect_claims: [], feedback: "ok", model_answer: "the model answer",
    read_next: [{ file: "app.js", lines: "10-12", why: "y" }, { file: "nofile.js", lines: "1", why: "z" }, { file: "app.js", lines: "900-950", why: "out" }],
    follow_up: "Why that way?",
  };
}
const env = extra => ({ type: "result", subtype: "success", is_error: false, result: "", total_cost_usd: 0.01,
  usage: { input_tokens: 5, output_tokens: 5 }, ...extra });

await new Promise(r => setTimeout(r, delay));
const out = o => process.stdout.write(JSON.stringify(o));
switch (mode) {
  case "sleep": await new Promise(r => setTimeout(r, 60_000)); break;
  case "login": out(env({ is_error: true, result: "Not logged in · Please run /login", api_error: "no_credential" })); break;
  case "login2": out(env({ is_error: true, result: "Invalid API key · Fix external API key" })); break;
  case "limit": out(env({ is_error: true, subtype: "error_during_execution", result: "You've hit your limit · resets 5pm" })); break;
  case "limit429": out(env({ is_error: true, result: "Request rejected", api_error_status: 429 })); break;
  case "budget": out(env({ is_error: true, subtype: "error_max_budget_usd", result: "" })); break;
  case "refusal": out(env({ stop_reason: "refusal", structured_output: undefined })); break;
  case "garbage": process.stdout.write("this is not json"); break;
  case "empty": break;
  case "jsonarray": process.stdout.write("[1,2]"); break;
  case "shape": out(env({ structured_output: { foo: 1 } })); break;
  case "array": out(env({ structured_output: [1] })); break;
  case "errsub": out(env({ is_error: true, subtype: "error_during_execution", result: "boom" })); break;
  case "resultjson": out(env({ result: JSON.stringify(structured()) })); break;
  case "noresult": out(env({})); break;
  case "exit1json": out(env({ is_error: true, result: "weekly limit reached", api_error_status: 429 })); process.exitCode = 1; break;
  case "exit1ok": out(env({ structured_output: structured() })); process.exitCode = 1; break;
  case "exit1plain": process.stderr.write("crash"); process.exitCode = 1; break;
  case "bigout": process.stdout.write("x".repeat(11 * 1024 * 1024)); break;
  default: out(env({ structured_output: structured() }));
}
