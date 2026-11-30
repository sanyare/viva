# Viva: defend the code you shipped

**An AI oral exam for projects you built with AI.** Paste a GitHub repo. Viva reads the code, finds the design decisions you'll be asked about, and runs an 8-question interview. Every answer is graded against your actual code, with file and line citations. You finish with a shareable **Understanding Report**. Hiring managers can flip it around and generate an **interviewer kit** from a candidate's repo.

Built with Claude (`claude-opus-5-5`) through the official Anthropic SDK. Repo: https://github.com/sanyare/viva

![Viva demo: start the demo, answer a question, get graded, open the report and interviewer kit](public/screenshots/demo.gif)

![Viva landing page](public/screenshots/01-home.png)

| A graded answer | The Understanding Report | Interviewer kit |
|---|---|---|
| ![grade](public/screenshots/02-grade.png) | ![report](public/screenshots/03-report.png) | ![kit](public/screenshots/04-kit.png) |

> Screenshots come from the built-in demo (my FP&A forecasting app). The grade card shows the offline demo grader, which runs when no API key is set. With a key, Claude grades every answer.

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
 lib/claude.js
   1. mapRepo()     effort: high   → architecture, 4–6 design decisions, 8 questions, each with a
        │                            rubric (expected points, red flags, follow-up, file:line evidence)
   2. gradeAnswer() effort: medium → 0–4 score, hit/missed points, claims that contradict the code,
        │                            model answer, lines to reread, a follow-up on the weakest spot
   3. writeReport() effort: medium → verdict, strengths, gaps, study plan, interview talking points
        ▼
 server.js ──────── evidence filter (drops citations to files that weren't sent), integrity signals
        │           (time per answer, paste detection), JSON storage in data/, rate limits
        ▼
 public/ ────────── exam UI (typing or Web Speech voice input), /r/<id> report, /kit interviewer kit
```

**Design choices worth knowing**

- **Structured outputs everywhere.** All three calls use `client.beta.messages.parse` with Zod schemas (`betaZodOutputFormat`), so the UI only ever renders typed fields.
- **The codebase is a cached prefix.** The system prompt plus the numbered digest are marked `cache_control: ephemeral`. Grading 8 answers reuses the same prefix instead of paying for it 8 times.
- **Grounding is enforced, not just requested.** The prompt asks for exact paths and line ranges, and `keepRealEvidence()` drops anything pointing at a file that wasn't in the digest.
- **Refusal handling.** Requests opt into server-side fallbacks (`fallbacks: "default"`), check `stop_reason` before reading output, and map SDK error classes (auth, rate limit) to clear messages.
- **No hidden judgment.** Paste events and answer times are shown on the report. The report says plainly that it's evidence of understanding, not proof of authorship.

## Run it

Requires Node 20+.

```bash
git clone https://github.com/sanyare/viva.git && cd viva
npm install
cp .env.example .env      # then paste your key after ANTHROPIC_API_KEY=
npm start                 # → http://localhost:5178
```

- **No key yet?** `npm start` still works. The **demo** (an exam on my FP&A model) and the **sample report** run with a simple offline grader.
- **Local folders:** when Viva runs on your machine you can paste a path like `~/Projects/life-agents` instead of a URL.
- **Tests:** `npm test` runs an offline self-test. It validates the schemas against the demo exam, then runs the full SDK request and parse path against a mocked API: model, effort, fallbacks, cache control, and evidence filtering.

### Deploy

`render.yaml` is a ready-made Render blueprint on the **free plan**: New → Blueprint → pick this repo, then paste your `ANTHROPIC_API_KEY` when Render asks for it.

- `ALLOW_LOCAL=0` is set, so local-folder analysis is off.
- Render generates a random `ACCESS_CODE`. The demo and reports stay public, but analyzing a new repo needs the code (find it under Dashboard → viva → Environment). Per-IP hourly limits apply too (`ANALYZE_PER_HOUR`, `GRADE_PER_HOUR`).
- On the free plan the app sleeps when idle and saved reports reset on redeploy. For permanent report links, switch to `plan: starter` and add a disk at `/opt/render/project/src/data`.

## Cost

One Opus 5.5 map call (about 45K input tokens of code, high effort) plus 8 grading calls and 1 report call that mostly read the cached prefix. At $4 / $20 per million tokens that's roughly **$0.50–$1 per full session**, depending on repo size.

## Project layout

```
server.js            HTTP server, API routes, rate limits, static files
lib/ingest.js        GitHub + local ingestion, file ranking, line-numbered digest
lib/claude.js        prompts, Zod schemas, the three Claude calls, evidence filter
lib/offline.js       keyword grader used only by the no-key demo
public/              index (exam), report, kit, case-study pages; styles; screenshots
samples/             demo exam on fpa-model (hand-checked) + an illustrative sample report
scripts/             build-sample.js, sample-report.mjs, selftest.mjs
research/            research log (CSV + notes) and decision memo
```

## Limits and next steps

- Large monorepos are trimmed to the highest-ranked ~60 files. The overview shows how many files were read and how many were skipped.
- Demo reports are built from answers the browser sends and are labeled "offline-demo". Only reports from real sessions are graded server-side by Claude.
- Next: a human-labeled eval set to measure how closely Claude's grades match a human's, a voice-first mode with live follow-ups, and signed reports.

## Case study

The one-page write-up for a resume or LinkedIn is at **`/case-study.html`** when the app runs ([source](public/case-study.html)).
