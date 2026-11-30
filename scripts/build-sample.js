// Rebuilds samples/fpa-model.session.json from the fpa-model folder plus the
// hand-checked exam in samples/fpa-model.map.json.
//   node scripts/build-sample.js [path-to-fpa-model]
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ingest, renderDigest } from "../lib/ingest.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const src = process.argv[2] || path.join(process.env.HOME, "Projects", "fpa-model");
const repo = await ingest(src, { allowLocal: true });
repo.meta.name = "fpa-model (FP&A Forecast Lab)";
repo.meta.source = "github.com/<you>/fpa-model";
const map = JSON.parse(await fs.readFile(path.join(here, "..", "samples", "fpa-model.map.json"), "utf8"));
const session = {
  id: "demo", demo: true, mode: "practice", created: new Date().toISOString(),
  meta: repo.meta, files: repo.files, skipped: repo.skipped, totalFiles: repo.totalFiles,
  digest: renderDigest(repo.meta, repo.files), map, answers: {},
};
await fs.writeFile(path.join(here, "..", "samples", "fpa-model.session.json"), JSON.stringify(session));
console.log(`demo session: ${repo.files.length} files, ${repo.chars} chars, truncated: ${repo.files.filter(f => f.truncated).map(f => f.path).join(", ") || "none"}`);
