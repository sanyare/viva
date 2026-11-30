// Offline self-test: checks the schemas against the demo exam and runs the full
// Claude call path (SDK request + structured-output parsing) against a mocked API.
//   node scripts/selftest.mjs
import fs from "node:fs";
import assert from "node:assert/strict";

process.env.ANTHROPIC_API_KEY ||= "sk-ant-test-not-real";
let captured;
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  if (!String(url).includes("api.anthropic.com")) return realFetch(url, init);
  captured = { url: String(url), beta: new Headers(init.headers).get("anthropic-beta"), body: JSON.parse(init.body) };
  const map = JSON.parse(fs.readFileSync("samples/fpa-model.map.json", "utf8"));
  const grade = { score: 3, verdict: "solid", hit_points: ["a"], missed_points: ["b"], incorrect_claims: [], feedback: "ok",
    model_answer: "x", read_next: [{ file: "index.html", lines: "1-2", why: "y" }, { file: "made-up.js", lines: "1", why: "z" }], follow_up: "f" };
  const text = JSON.stringify(captured.body.messages[0].content.startsWith("Map") ? map : grade);
  return new Response(JSON.stringify({ id: "msg_test", type: "message", role: "assistant", model: captured.body.model,
    content: [{ type: "text", text }], stop_reason: "end_turn", stop_sequence: null,
    usage: { input_tokens: 10, output_tokens: 10, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } }),
    { status: 200, headers: { "content-type": "application/json", "request-id": "req_test" } });
};

const { MapSchema, mapRepo, gradeAnswer, keepRealEvidence, MODEL } = await import("../lib/claude.js");
const session = JSON.parse(fs.readFileSync("samples/fpa-model.session.json", "utf8"));

// 1. the hand-written demo exam satisfies the same schema Claude must follow
MapSchema.parse(session.map);
assert.equal(session.map.questions.length, 8);

// 2. map call: request shape
const m = await mapRepo(session.digest);
assert.equal(captured.body.model, MODEL);
assert.equal(captured.body.output_config.effort, "high");
assert.equal(captured.body.output_config.format.type, "json_schema");
assert.equal(captured.body.fallbacks, "default");
assert.match(captured.beta || "", /server-side-fallback-2026-07-01/);
assert.equal(captured.body.system[1].cache_control.type, "ephemeral");
assert.ok(!("thinking" in captured.body) && !("temperature" in captured.body));
assert.equal(m.data.questions.length, 8);

// 3. grade call parses, and evidence pointing at files we never sent is dropped
const g = await gradeAnswer(session.digest, session.map.questions[0], "my answer");
const clean = keepRealEvidence(g.data, session.files);
assert.deepEqual(clean.read_next.map(e => e.file), ["index.html"]);
assert.equal(captured.body.output_config.effort, "medium");

// 4. ingest ranks README/entry files first and numbers lines
const { renderDigest } = await import("../lib/ingest.js");
const d = renderDigest({ name: "t", source: "s" }, [{ path: "a.js", lines: 2, truncated: false, text: "x\ny" }]);
assert.ok(d.includes('<file path="a.js">\n1| x\n2| y\n</file>'));

console.log("selftest ok · model", MODEL, "· schema has", Object.keys(captured.body.output_config.format.schema.properties).join(","));
