# Decision memo: which Claude niche to build

**Date:** 2026-11-29 · **Recommendation:** build **Viva**, an AI oral exam for code you shipped with AI. It runs a repo-grounded interview, grades each answer against the actual code with file citations, and outputs a shareable Understanding Report plus an interviewer kit.

## Scoring (1–5, higher is better; competition is scored as *room left*, so 5 means wide open)

| Idea | Demand | Competition (room) | Recruiter wow | Feasible in days | Total | Notes |
|---|---|---|---|---|---|---|
| **A. Viva: defend your AI-built repo** (candidate practice + interviewer kit + shareable report) | 4 | 4 | 5 | 5 | **18** | Demand is confirmed by rederive's 1.9k stars and the interview TikToks. Nobody offers graded, cited, shareable output or the interviewer side. It's also exactly the story a student applying to AI roles needs to tell. |
| B. AI-agent spend FP&A (budget vs actual and forecast for Claude Code / API spend) | 4 | 2 | 4 | 4 | 14 | Big audience, but ccusage, CodeLedger, cctally, Ledger, Preloop and others already exist. It would overlap your `fpa-model` and `life-agents` too. |
| C. Persistent memory / session handoff | 5 | 1 | 3 | 4 | 13 | The most-wished-for item, but heavily served (Claude-Mem, MemoTrail, built-in memory). It would also duplicate your `second-brain`. |
| D. Vibe-coded app launch-readiness / security audit | 4 | 2 | 3 | 3 | 12 | Crowded (Cerberus, many AppSec scanners). Being credible means real security depth. |
| E. Claude for accounting students (close checklists, variance commentary) | 3 | 2 | 4 | 4 | 13 | Claude for Excel covers most of it, and it overlaps `fpa-model`. |

A beats the runner-up by 4 points, so the choice isn't close and I went ahead without asking.

## Top 3, with evidence

1. **Viva (A).** Signals: 17 rows on comprehension debt and defending AI-written code, plus 7 on hiring skepticism. "You should NOT put fully vibecoded projects on your resume" (2K likes). rederive reached 1.9k stars with a question-only CLI skill. Recruiter blogs describe vibe-coded portfolios as a "named suspicion." 1,906 comments on one "drop your project and I'll review it" TikTok show people want outside feedback on what they built.
2. **Agent-spend FP&A (B).** The usage-limit TikTok has 111K likes and 70K saves, and five or more HN comments on cost and auditability. The best finance angle, but the room is small.
3. **Memory / handoff (C).** The most "I wish" comments on HN, and the most competitors.

## Why A wins for *you* specifically

- **It complements your other projects without duplicating them.** `second-brain` is memory, `life-agents` is tracking, `fpa-model` is finance. Viva adds an evaluation/grading product: LLM-as-judge with rubrics, structured outputs, and code grounding. Those are the skills AI startups hire for.
- **It answers the question recruiters will ask you anyway** ("did you actually build this?"), and you can run it on your own projects.
- **Two-sided story.** A candidate practice mode and an interviewer-kit mode show product thinking, not just a wrapper around an API.

## How Viva differs from the closest competitor (rederive)

| | rederive | Viva |
|---|---|---|
| Where it runs | Inside an agent CLI | Web app (anyone with a browser) and a CLI-free local server |
| Style | Socratic, never explains | Exam: answer, get graded, then see the model answer and where the code lives |
| Output | Private log | **Shareable Understanding Report** (scores, file citations, integrity signals, study plan) |
| Interviewer side | No | **Interviewer kit**: questions, expected answers, red flags, follow-ups |
| Honesty signals | n/a | Time-to-answer and paste detection, shown on the report |

## Risks and mitigations

- **Candidates could paste AI answers.** Viva records time per answer and paste events and shows them on the report. It says plainly that the report is evidence, not proof. A live interviewer kit is the stronger check.
- **Hallucinated rubrics.** Every expected answer must cite real file paths from the digest, and the server drops citations to files that weren't sent.
- **Cost.** One map call plus one call per answer (about 8–10 Opus calls per session). With roughly 40K input tokens of code digest, that's well under $1 per session at $4/$20 per MTok, and repeated grading calls hit the prompt cache.
