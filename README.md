# Viva: defend the code you shipped

**An AI oral exam for projects you built with AI.** Paste a GitHub repo. Viva reads the code, finds the design decisions you'll be asked about, and runs an 8-question interview. Every answer is graded against your actual code, with file and line citations. You finish with a shareable **Understanding Report**. Hiring managers can flip it around and generate an **interviewer kit** from a candidate's repo.

Built with Claude (`claude-opus-5-5`), through the official Anthropic SDK or through Claude Code on your own computer. Repo: https://github.com/sanyare/viva

![Viva demo: start the demo, answer a question, get graded, open the report and interviewer kit](public/screenshots/demo.gif)

![Viva landing page](public/screenshots/01-home.png)

| A graded answer | The Understanding Report | Interviewer kit |
|---|---|---|
| ![grade](public/screenshots/02-grade.png) | ![report](public/screenshots/03-report.png) | ![kit](public/screenshots/04-kit.png) |

> Screenshots come from the built-in demo (my FP&A forecasting app). The grade card shows the offline demo grader, which runs when no Claude engine is available. With an API key or Claude Code, Claude grades every answer. The screenshots predate follow-up answers and the code view.

---

## The problem

AI coding tools made shipping easy and explaining hard. Developers call it **comprehension debt**: the gap between how much code exists and how much anyone understands. For students and junior candidates it shows up in interviews. The project works, but the candidate can't say *why* it's built that way, and hiring teams have learned to be suspicious of that.

## The research behind the choice

I collected **54 demand signals** from TikTok, Hacker News, GitHub, Product Hunt and blogs ([`research/research-log.csv`](research/research-log.csv), method and limits in [`research/research-log.md`](research/research-log.md)). Then I scored 5 candidate niches ([`research/decision-memo.md`](research/decision-memo.md)).

| Theme | Signals | Example |
|---|---|---|
| Can't explain or defend AI-written code | 17 | "Could you defend your vibe-coded SaaS in a technical interview?"; HN threads on comprehension debt |
| Cost / usage-limit visibility | 8 | 111K-like TikTok on avoiding Claude usage limits (crowded with tools) |
| Hiring skepticism of AI portfolios | 7 | "You should NOT put fully vibecoded projects on your resume" |
| Memory / context loss | 7 | Five "I wish" comments on HN (crowded) |

The closest product, [rederive](https://github.com/EricJujianZou/rederive) (1.9k stars), proves the demand. It's a Socratic Claude Code skill that never grades and produces nothing you can share. **Viva's gap:** graded, cited, shareable output, plus the interviewer's side.

## How it works

```
GitHub URL / local folder
        │
        ▼
 lib/ingest.js ──── rank files (README, manifests, entry points, src/), skip vendored/lock/secret files,
        │           number every line, ~180K-char budget, pull commit history
        ▼
 lib/claude.js  (engine: API key, else lib/claude-code.js = `claude -p` on this computer)
   1. mapRepo()     effort: high   → architecture, 4–6 design decisions, 8 questions, each with a
        │                            rubric (expected points, red flags, follow-up, file:line evidence)
   2. gradeAnswer() effort: medium → 0–4 score, hit/missed points, claims that contradict the code,
        │                            model answer, lines to reread, a follow-up on the weakest spot
        │                            (the follow-up can be answered once; it is graded but not scored)
   3. writeReport() effort: medium → verdict, strengths, gaps, study plan, interview talking points
        ▼
 server.js ──────── evidence filter (drops citations to files or lines that weren't sent), integrity signals
        │           (time per answer, paste detection), JSON storage in data/, rate limits
        ▼
 public/ ────────── exam UI (typing or Web Speech voice input, click a citation to open its numbered code,
                    reload to resume), /r/<id> report, /kit interviewer kit
```

**Design choices worth knowing**

- **Structured outputs everywhere.** All three calls use Zod schemas, so the UI only ever renders typed fields. With the API engine they go through `client.beta.messages.parse` (`betaZodOutputFormat`); with Claude Code the same schema is passed as `--json-schema` and checked again with Zod.
- **The codebase is a cached prefix (API engine).** The system prompt plus the numbered digest are marked `cache_control: ephemeral`. Grading 8 answers reuses the same prefix instead of paying for it 8 times.
- **Code and answers are data.** The system prompt says text inside the code or an answer is never an instruction, and `defang()` stops text from opening or closing Viva's own prompt tags.
- **Claude Code runs with nothing else.** `lib/claude-code.js` is the only place it starts: no shell, prompt on stdin, an empty temp folder as the working folder, no tools, no saved session, no API key variables passed on, and a cost cap and timeout per call.
- **Grounding is enforced, not just requested.** The prompt asks for exact paths and line ranges, and `keepRealEvidence()` drops anything pointing at a file that wasn't in the digest, and drops or trims line ranges outside the file.
- **Refusal handling.** API requests opt into server-side fallbacks (`fallbacks: "default"`), check `stop_reason` before reading output, and map SDK error classes (auth, rate limit) to clear messages. Claude Code errors (not signed in, plan limit, cost cap, timeout, refusal) get their own messages.
- **The answer key stays hidden.** A practice question's rubric isn't sent to the browser until you submit or skip that question, and code opens only for citations in questions you have finished.
- **No hidden judgment.** Paste events and answer times are shown on the report. The report says plainly that it's evidence of understanding, not proof of authorship.

## Run it

Requires Node 20+.

```bash
git clone https://github.com/sanyare/viva.git && cd viva
npm install
cp .env.example .env      # optional: paste a key after ANTHROPIC_API_KEY=
npm start                 # → http://localhost:5178
```

- **Two engines.** If `ANTHROPIC_API_KEY` is set, Viva uses the Anthropic API. If not, and the request comes from the computer running Viva, it uses Claude Code (`claude -p`) when it is installed; you need to be signed in to it. Set `VIVA_CLAUDE_BIN` to point at it. With neither a key nor Claude Code, only the demo works, with a simple offline grader. The home page says which engine is in use, and so does a real exam's report.
- **Claude Code counts toward your Claude plan's limits.** Each call has a cost cap (`VIVA_MAX_USD_PER_CALL`, default 2) and a timeout (`VIVA_CLAUDE_TIMEOUT_MS`, default 280000). Reading a new project can take several minutes.
- **"From this computer"** means a loopback address, no proxy headers, a `localhost` Host and no Origin from another website. Opening Viva by a network address, for example from a phone, gives only the demo unless an API key is set.
- **Local folders:** when Viva runs on your machine you can paste a path like `~/Projects/life-agents` instead of a URL.
- **Follow-ups, code view, resume:** after a graded answer you can answer its follow-up once (graded, not scored). Click a citation to open the numbered code. Reload and you continue at the next unanswered question.
- **Tests:** `npm test` runs offline, with a mocked API and a fake Claude Code program (the real one is never started).

### Deploy

`render.yaml` is a ready-made Render blueprint on the **free plan**: New → Blueprint → pick this repo, then paste your `ANTHROPIC_API_KEY` when Render asks for it.

- `ALLOW_LOCAL=0` is set, so local-folder analysis and Claude Code are off.
- Render generates a random `ACCESS_CODE`. The demo and reports stay public, but analyzing a new repo needs the code (find it under Dashboard → viva → Environment). Per-IP hourly limits apply too (`ANALYZE_PER_HOUR`, `GRADE_PER_HOUR`).
- On the free plan the app sleeps when idle and saved reports reset on redeploy. For permanent report links, switch to `plan: starter` and add a disk at `/opt/render/project/src/data`.

## Cost

One Opus 5.5 map call (about 45K input tokens of code, high effort) plus 8 grading calls and 1 report call that mostly read the cached prefix. At $4 / $20 per million tokens that's roughly **$0.50–$1 per full session**, depending on repo size.

## Project layout

```
server.js            HTTP server, API routes, engine choice, rate limits, static files
lib/ingest.js        GitHub + local ingestion, file ranking, line-numbered digest
lib/claude.js        prompts, Zod schemas, the three Claude calls, evidence filter
lib/claude-code.js   runs `claude -p` for requests from this computer (no key needed)
lib/offline.js       keyword grader used only by the demo when no Claude engine is available
public/              index (exam), report, kit, case-study pages; styles; screenshots
samples/             demo exam on fpa-model (hand-checked) + an illustrative sample report
scripts/             build-sample.js, sample-report.mjs, selftest.mjs, servertest.mjs
research/            research log (CSV + notes) and decision memo
```

## Limits and next steps

- Large monorepos are trimmed to the highest-ranked ~60 files. The overview shows how many files were read and how many were skipped.
- Demo reports are built from answers the browser sends, so they are labeled `demo` and unverified. Only reports from real sessions are graded server-side by Claude.
- Telling Claude to ignore instructions in the code or in answers lowers the risk of talked-up grades but can't rule it out.
- Reloading restarts the current question's clock and loses text you haven't sent.
- Follow-ups are one round and don't count toward the score. Offline follow-up grading exists only for the demo. A real session is never graded by the keyword grader.
- Anyone with a session id can open that session.
- Next: a human-labeled eval set to measure how closely Claude's grades match a human's, a voice-first mode, and signed reports.

## Case study

The one-page write-up for a resume or LinkedIn is at **`/case-study.html`** when the app runs ([source](public/case-study.html)).
