// The only place that starts the Claude Code program (`claude -p`). Used when no API key is set
// and the request comes from this computer. No shell, the prompt goes in on stdin, and the
// working folder is an empty temp folder, so Claude can't read anything but what we send.
import fs from "node:fs/promises";
import { accessSync, statSync, constants } from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";

const runnable = p => { try { accessSync(p, constants.X_OK); return statSync(p).isFile(); } catch { return false; } };

/** Path of the Claude Code program, or null. Never runs it. */
export function findClaude() {
  const forced = process.env.VIVA_CLAUDE_BIN;
  if (forced) return runnable(forced) ? forced : null;
  for (const dir of (process.env.PATH || "").split(path.delimiter).filter(Boolean)) {
    const p = path.join(dir, "claude");
    if (runnable(p)) return p;
  }
  const home = path.join(os.homedir(), ".local", "bin", "claude");
  return runnable(home) ? home : null;
}

const fail = (status, message) => Object.assign(new Error(message), { status });

export async function runClaudeCode({ system, prompt, schema, model, effort }) {
  const exe = findClaude();
  if (!exe) throw fail(503, "Claude Code could not be started. Check that it is installed.");
  const max = process.env.VIVA_MAX_USD_PER_CALL || "2";
  const args = ["-p", "--output-format", "json", "--json-schema", JSON.stringify(schema), "--tools", "",
    "--no-session-persistence", "--strict-mcp-config", "--setting-sources", "", "--system-prompt", system,
    "--model", model, "--effort", effort, "--max-budget-usd", max];
  const env = { ...process.env };
  delete env.ANTHROPIC_API_KEY; delete env.ANTHROPIC_AUTH_TOKEN;
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(), "viva-"));
  try {
    const { err, stdout } = await new Promise(resolve => {
      const child = execFile(exe, args, {
        cwd, env, timeout: Number(process.env.VIVA_CLAUDE_TIMEOUT_MS) || 280_000, killSignal: "SIGKILL", maxBuffer: 10 * 1024 * 1024,
      }, (err, stdout) => resolve({ err, stdout }));
      child.stdin.on("error", () => {});
      child.stdin.end(prompt);
    });
    if (err && (err.code === "ENOENT" || err.code === "EACCES")) throw fail(503, "Claude Code could not be started. Check that it is installed.");
    if (err?.killed && err.code !== "ERR_CHILD_PROCESS_STDIO_MAXBUFFER")
      throw fail(504, "Claude took too long and was stopped. Try again, or try a smaller project.");
    let reply = null;
    try { reply = JSON.parse(String(stdout || "")); } catch { /* handled below */ }
    if (!reply || typeof reply !== "object" || Array.isArray(reply)) throw fail(502, "Claude Code gave no readable reply. Try again.");
    const text = typeof reply.result === "string" ? reply.result : "";
    if (reply.api_error === "no_credential" || /not logged in|please run \/login|invalid api key/i.test(text))
      throw fail(503, 'Claude Code is not signed in. Open Terminal, run "claude", type /login, then try again.');
    if (reply.subtype === "error_max_budget_usd")
      throw fail(502, `This call reached its cost limit ($${max}) and was stopped. Raise VIVA_MAX_USD_PER_CALL to allow more.`);
    const failed = reply.is_error || /^error/.test(String(reply.subtype || "")) || Boolean(err);
    if (failed && (reply.api_error_status === 429 || /(usage|rate|session|weekly|hour)[^.]*limit|hit your limit|limit reached/i.test(text)))
      throw fail(429, "Your Claude plan's limit has been reached. Try again later.");
    if (reply.stop_reason === "refusal") throw fail(422, "Claude declined this request. Try a different repository.");
    if (failed) throw fail(502, "Claude Code reported an error. Try again.");
    let data = reply.structured_output;
    if (!data || typeof data !== "object") { try { data = JSON.parse(text); } catch { data = null; } }
    if (!data || typeof data !== "object") throw fail(502, "Claude returned an unexpected format. Try again.");
    return { data, usage: { ...reply.usage, cost_usd: reply.total_cost_usd ?? null } };
  } finally {
    await fs.rm(cwd, { recursive: true, force: true }).catch(() => {});
  }
}
