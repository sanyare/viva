# Research log: what people build with Claude, and what they still want

Collected 2026-11-29. The raw rows (54 entries with source URL, quote, engagement, theme and signal type) are in [`research-log.csv`](research-log.csv).

## Method

| Source | How I read it | Limits |
|---|---|---|
| **TikTok** | Public `/discover/` pages (`claude-code-projects`, `vibe-coding-interview`, `vibe-coding-security`, `claude-for-finance`, `claude-code-usage-limit`), then individual video pages for captions and like/comment/save counts. | Comments sit behind a login wall. I didn't log in or work around it, so I recorded captions and engagement only. Treat comment counts as a demand signal, not quotes. |
| **Hacker News** | Algolia HN search API, roughly 20 queries: `"claude code" "I wish"`, cost, memory, comprehension debt, vibe-coded security, finance uses. | Skews toward professional developers. |
| **Reddit** | Blocked in the built-in browser. I only saw Reddit content through web-search snippets and mirrors, so the log has no direct Reddit rows. | This is a gap. Worth a manual pass on r/ClaudeAI and r/cscareerquestions. |
| **GitHub / Product Hunt / blogs / arXiv** | Web search, then reading the closest competitor READMEs. | Several career blogs have a commercial interest. |

The scale was small and human: about 25 page views and 20 API queries. No scraping, no logins, no CAPTCHA.

## Themes (count of rows in the log)

| # | Theme | Rows | Strongest evidence |
|---|---|---|---|
| T1 | **Can't explain or defend AI-written code** ("comprehension debt") | 17 | HN threads on comprehension debt; TikToks on vibe-coded projects in interviews (2–4K likes each); rederive's 1.9k GitHub stars |
| T3 | Cost and usage-limit visibility | 8 | "4 tips to avoid the usage limit" TikTok (111K likes, 70K saves); several Show HN cost trackers |
| T2 | Hiring skepticism of AI-built portfolios | 7 | "You should NOT put fully vibecoded projects on your resume"; recruiter blogs call it a "named suspicion" |
| T4 | Memory and context loss between sessions | 7 | Five "I wish" comments on HN; Claude-Mem plugin TikToks |
| T5 | Reviewing what agents did | 5 | "more diffs than I could honestly read" (Verifair) |
| T7 | Finance and accounting uses | 4 | CPA TikTok to accounting students (14.8K likes); "Claude for Excel ... just burns tokens" |
| T8 | "Drop your project, I'll review it" | 3 | QtheBuilder video: 1,906 comments from people asking for feedback on what they built |
| T6 | Vibe-coded app security / production readiness | 3 | "NOT production ready" HN comments; AppSec TikToks |

**Bias note:** once T1/T2 looked promising, I searched for them more, so their row counts are partly my own doing. The engagement numbers are a fairer comparison. Usage-limit content (T3) gets the biggest raw TikTok numbers, but that market is already crowded with tools (see the decision memo).

## What the closest products do (reverse-engineering notes)

- **rederive** (Claude Code skill, 1.9k stars). It works out a "map" of 5–10 design problems in build order from imports and commit history, then asks Socratic questions and **never explains**. It keeps a private log in `.rederive/`, and nothing leaves the machine. It's built for learning, with no score and nothing to share. It only runs inside an agent CLI.
- **ai-interviewer / GitHub Interview Question Generator** (hackathon-grade OSS). These clone a repo, read a few files, and ask an LLM for questions. There's no rubric, no grounding in specific files, no grading, and no report.
- **Generic mock-interview tools** (Final Round AI, interview simulators). Their questions come from a role or a resume, not from code you actually shipped.
- **Codebase explainers** (DeepWiki-style). They explain the repo to you, which is the opposite of checking whether *you* understand it.

**The gap:** none of them gives a **shareable, evidence-backed result**. No tool grades your answers against your own code, cites the files, and produces a report that a recruiter, a hiring manager, or you a week before the interview can read. None of them serves the **interviewer's** side either: questions plus expected answers drawn from the candidate's repo.
