# Launch kit

## Resume (3 bullets)

**Viva: AI oral exam for AI-written code** · Node.js, Claude API (Opus 5.5), Zod structured outputs · *github.com/sanyare/viva*

- Researched 54 public demand signals (TikTok, Hacker News, GitHub) on what developers want from Claude, scored 5 product niches on demand, competition, impact and feasibility, and picked one: candidates can't explain the AI-written code in their own portfolios.
- Built a full-stack app that maps any GitHub repo into an 8-question technical interview, grades spoken or typed answers 0–4 against the actual code with file:line citations, and produces a shareable Understanding Report plus an interviewer kit.
- Designed for trust and cost: typed outputs from three Claude calls, server-side filtering of hallucinated citations, prompt caching of the codebase across grading calls (under $1 per session), integrity signals (time, paste detection), rate limiting, and an offline self-test with a mocked API.

## LinkedIn post (2 sentences)

AI tools made it easy to ship a project and hard to explain one, so after researching 54 posts and threads from developers and recruiters, I built Viva: paste a GitHub repo, get grilled with 8 interview questions about your own code, and get graded with line-by-line citations by Claude. The first repo I ran it on was my own FP&A model, and it found two things I couldn't explain. Demo and case study in the comments.

> Before posting: run Viva on fpa-model with your API key and replace "two things" with what it actually found. Attach the sample-report screenshot or a 30-second screen recording.

## Interview talking points

1. **Why this niche:** the biggest cluster of complaints (comprehension debt), with demand proven by rederive's 1.9k stars, and nobody producing graded, shareable output or serving the interviewer's side.
2. **The hard part wasn't the API call.** It was deciding what the model may say and checking it: schemas, citation filtering, honest labels, and integrity signals instead of fake "AI detection".
3. **What I'd measure next:** agreement between Claude's grades and a human's on a labeled answer set, and whether practicing with Viva raises scores on the second attempt.
