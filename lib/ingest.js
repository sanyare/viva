// Turns a GitHub URL or a local folder into a "digest": the most informative
// source files, numbered by line, inside a fixed character budget.
import fs from "node:fs/promises";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

export const BUDGET_CHARS = 180_000;      // ~45K tokens of code
const FILE_CAP_CHARS = 24_000;            // one huge file can't eat the whole budget
const MAX_FILES = 60;

const TEXT_EXT = new Set([
  ".js", ".mjs", ".cjs", ".jsx", ".ts", ".tsx", ".py", ".rb", ".go", ".rs", ".java", ".kt", ".swift",
  ".c", ".h", ".cpp", ".cs", ".php", ".scala", ".sh", ".sql", ".html", ".css", ".scss", ".vue", ".svelte",
  ".md", ".toml", ".yaml", ".yml", ".json", ".ipynb", ".r", ".jl", ".dart", ".ex", ".exs", ".lua",
]);
const SKIP_DIR = /(^|\/)(node_modules|\.git|dist|build|out|target|vendor|\.next|\.nuxt|coverage|__pycache__|\.venv|venv|env|\.idea|\.vscode|data|logs|tmp|\.cache|public\/assets)(\/|$)/i;
const SKIP_FILE = /(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|poetry\.lock|Cargo\.lock|\.min\.(js|css)|\.map|\.env.*|secrets?\.|credentials?|\.pem|\.key)$/i;
const MANIFEST = /(^|\/)(package\.json|pyproject\.toml|requirements\.txt|Cargo\.toml|go\.mod|Gemfile|pom\.xml|build\.gradle|composer\.json)$/i;
const ENTRY = /(^|\/)(index|main|app|server|cli|__main__|manage|orchestrator|api|routes?)\.[a-z]+$/i;

/** Score a path: higher means more likely to explain the design. */
function rank(p, size) {
  const base = p.toLowerCase();
  let s = 0;
  if (/^readme(\.md)?$/i.test(path.basename(p)) && !p.includes("/")) s += 100;
  else if (/readme/i.test(base)) s += 25;
  if (MANIFEST.test(p)) s += 60;
  if (ENTRY.test(p)) s += 45;
  if (/(^|\/)(src|lib|app|core|server|api|agents?|models?)\//.test(base)) s += 20;
  if (/(test|spec|__tests__|fixtures?|mocks?|examples?|docs?)\//.test(base) || /\.(test|spec)\./.test(base)) s -= 25;
  if (/\.(md|json|ya?ml|toml)$/.test(base) && !MANIFEST.test(p) && !/readme/i.test(base)) s -= 15;
  if (/\.(css|scss)$/.test(base)) s -= 20;
  s -= p.split("/").length * 3;                       // shallower files first
  if (size > 60_000) s -= 20;                          // generated or data files
  if (size < 80) s -= 30;
  return s;
}

function numbered(text) {
  const lines = text.split(/\r?\n/);
  const w = String(lines.length).length;
  return lines.map((l, i) => `${String(i + 1).padStart(w)}| ${l}`).join("\n");
}

/** Pick files in rank order until the budget is spent. Records what was cut. */
function pack(candidates) {
  const sorted = candidates.sort((a, b) => b.score - a.score);
  const files = [], skipped = [];
  // Small repos (e.g. one big index.html) get a bigger per-file share of the budget.
  // And if every file fits in the budget, nothing needs a per-file cap at all.
  const total = sorted.slice(0, MAX_FILES).reduce((s, c) => s + c.text.length, 0);
  const cap = total <= BUDGET_CHARS ? BUDGET_CHARS
    : Math.max(FILE_CAP_CHARS, Math.floor(BUDGET_CHARS / Math.max(1, Math.min(sorted.length, MAX_FILES))));
  let used = 0;
  for (const c of sorted) {
    if (files.length >= MAX_FILES || used >= BUDGET_CHARS) { skipped.push(c.path); continue; }
    let text = c.text;
    let truncated = false;
    const room = Math.min(cap, BUDGET_CHARS - used);
    if (text.length > room) {
      if (room < 2_000) { skipped.push(c.path); continue; }
      text = text.slice(0, room);
      truncated = true;
    }
    used += text.length;
    files.push({ path: c.path, lines: text.split(/\r?\n/).length, truncated, text });
  }
  return { files, skipped, chars: used };
}

// Stops text from the repo or an answer from opening or closing one of the prompt's own tags.
const TAGS = "codebase|file|question|rubric|candidate_answer|first_question|first_answer|results";
export const defang = t => String(t ?? "").replace(new RegExp(`<(?=\\s*/?\\s*(?:${TAGS})\\b)`, "gi"), "&lt;");

export function renderDigest(meta, files) {
  const head = defang([
    `PROJECT: ${meta.name}`,
    `SOURCE: ${meta.source}`,
    meta.history ? `HISTORY: ${meta.history.summary}` : "",
    `FILES INCLUDED (${files.length}): ${files.map(f => f.path).join(", ")}`,
  ].filter(Boolean).join("\n"));
  const body = files.map(f =>
    `<file path="${defang(f.path)}"${f.truncated ? ' truncated="true"' : ""}>\n${defang(numbered(f.text))}\n</file>`).join("\n\n");
  return `${head}\n\n${body}`;
}

// ------------------------------------------------------------------ GitHub
export function parseGitHub(url) {
  const m = /github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:\/tree\/([^/]+)(?:\/(.*))?)?\/?$/i.exec(url.trim());
  return m ? { owner: m[1], repo: m[2], branch: m[3], sub: m[4] || "" } : null;
}

async function gh(url) {
  const headers = { "User-Agent": "viva-app", Accept: "application/vnd.github+json" };
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  const r = await fetch(url, { headers });
  if (r.status === 404) throw new Error("Repository not found. Is it public?");
  if (r.status === 403) throw new Error("GitHub rate limit hit. Set GITHUB_TOKEN in .env and try again.");
  if (!r.ok) throw new Error(`GitHub returned ${r.status}`);
  return r;
}

async function fromGitHub(url) {
  const g = parseGitHub(url);
  if (!g) throw new Error("That doesn't look like a GitHub repo URL (https://github.com/owner/repo).");
  const repo = await (await gh(`https://api.github.com/repos/${g.owner}/${g.repo}`)).json();
  const branch = g.branch || repo.default_branch;
  const tree = await (await gh(`https://api.github.com/repos/${g.owner}/${g.repo}/git/trees/${encodeURIComponent(branch)}?recursive=1`)).json();
  const blobs = (tree.tree || []).filter(t => t.type === "blob"
    && (!g.sub || t.path.startsWith(g.sub + "/"))
    && TEXT_EXT.has(path.extname(t.path).toLowerCase())
    && !SKIP_DIR.test(t.path) && !SKIP_FILE.test(t.path));
  const ranked = blobs.map(b => ({ path: b.path, size: b.size, score: rank(b.path, b.size) }))
    .sort((a, b) => b.score - a.score).slice(0, MAX_FILES + 20);
  const raw = `https://raw.githubusercontent.com/${g.owner}/${g.repo}/${encodeURIComponent(branch)}/`;
  const candidates = (await Promise.all(ranked.map(async c => {
    try {
      const r = await fetch(raw + c.path.split("/").map(encodeURIComponent).join("/"));
      return r.ok ? { ...c, text: await r.text() } : null;
    } catch { return null; }
  }))).filter(Boolean);

  let history = null;
  try {
    const commits = await (await gh(`https://api.github.com/repos/${g.owner}/${g.repo}/commits?per_page=100&sha=${encodeURIComponent(branch)}`)).json();
    history = summarizeHistory(commits.map(c => ({
      author: c.commit?.author?.name || c.author?.login || "unknown",
      date: c.commit?.author?.date, msg: (c.commit?.message || "").split("\n")[0],
    })));
  } catch { /* history is optional */ }

  const { files, skipped, chars } = pack(candidates);
  const meta = { name: `${g.owner}/${g.repo}${g.sub ? "/" + g.sub : ""}`, source: `https://github.com/${g.owner}/${g.repo}`, branch, history };
  return { meta, files, skipped, chars, totalFiles: blobs.length };
}

// ------------------------------------------------------------------ local folder
async function walk(root, rel = "", out = []) {
  for (const e of await fs.readdir(path.join(root, rel), { withFileTypes: true })) {
    const p = rel ? `${rel}/${e.name}` : e.name;
    if (e.name.startsWith(".") && e.name !== ".github") continue;
    if (e.isDirectory()) { if (!SKIP_DIR.test(p + "/")) await walk(root, p, out); }
    else if (e.isFile() && TEXT_EXT.has(path.extname(e.name).toLowerCase()) && !SKIP_FILE.test(p)) out.push(p);
    if (out.length > 2000) break;
  }
  return out;
}

async function fromLocal(dir) {
  const root = path.resolve(dir.replace(/^~(?=\/|$)/, process.env.HOME || "~"));
  const st = await fs.stat(root).catch(() => null);
  if (!st?.isDirectory()) throw new Error(`Folder not found: ${root}`);
  const paths = await walk(root);
  const candidates = [];
  for (const p of paths) {
    const full = path.join(root, p);
    const size = (await fs.stat(full)).size;
    if (size > 400_000) continue;
    candidates.push({ path: p, size, score: rank(p, size), text: await fs.readFile(full, "utf8") });
  }
  let history = null;
  try {
    const { stdout } = await run("git", ["-C", root, "log", "-n", "100", "--pretty=format:%an\t%aI\t%s"]);
    history = summarizeHistory(stdout.split("\n").filter(Boolean).map(l => {
      const [author, date, msg] = l.split("\t"); return { author, date, msg };
    }));
  } catch { /* not a git repo */ }
  const { files, skipped, chars } = pack(candidates);
  return { meta: { name: path.basename(root), source: "local folder", history }, files, skipped, chars, totalFiles: paths.length };
}

/** Authorship context that recruiters care about: how the repo was built over time. */
function summarizeHistory(commits) {
  if (!commits.length) return null;
  const authors = [...new Set(commits.map(c => c.author))];
  const dates = commits.map(c => new Date(c.date)).filter(d => !isNaN(d)).sort((a, b) => a - b);
  const days = dates.length ? Math.max(1, Math.round((dates.at(-1) - dates[0]) / 864e5) + 1) : 0;
  const capped = commits.length >= 100 ? "100+" : String(commits.length);
  return {
    commits: commits.length, authors, days,
    first: dates[0]?.toISOString().slice(0, 10), last: dates.at(-1)?.toISOString().slice(0, 10),
    recent: commits.slice(0, 8).map(c => c.msg),
    summary: `${capped} commits by ${authors.length} author(s) over ${days} day(s). Recent messages: ${commits.slice(0, 8).map(c => JSON.stringify(c.msg)).join("; ")}`,
  };
}

export async function ingest(source, { allowLocal }) {
  const s = (source || "").trim();
  if (!s) throw new Error("Paste a GitHub URL or a local folder path.");
  if (/github\.com\//i.test(s)) return fromGitHub(s);
  if (!allowLocal) throw new Error("Local folders only work when Viva runs on your own machine. Use a public GitHub URL.");
  return fromLocal(s);
}
