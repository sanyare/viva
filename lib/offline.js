// Offline grader for the demo, used when no Claude engine is available. It is deliberately
// simple (keyword overlap with each expected point) and the UI labels it as such.
// Every real grade comes from Claude.
const STOP = new Set("the a an and or of to in on for with is are be it this that as by at from its into than then so if when which what how why".split(" "));
const words = s => (s.toLowerCase().match(/[a-z0-9%$]+/g) || []).filter(w => w.length > 2 && !STOP.has(w));
const stem = w => w.slice(0, 5);   // crude prefix stem: "infinite" ~ "infinity", "seeded" ~ "seed"

export function offlineGrade(q, answer) {
  const ans = new Set(words(answer || "").map(stem));
  const hit = [], missed = [];
  for (const p of q.expected_points) {
    const kw = [...new Set(words(p).map(stem))];
    const overlap = kw.filter(w => ans.has(w)).length / Math.max(1, kw.length);
    (overlap >= 0.34 ? hit : missed).push(p);
  }
  const ratio = hit.length / q.expected_points.length;
  const tooShort = (answer || "").trim().split(/\s+/).length < 12;
  const score = !answer?.trim() ? 0 : Math.max(tooShort ? 0 : 1, Math.min(4, Math.round(ratio * 4 + (tooShort ? -1 : 0))));
  const verdict = !answer?.trim() ? "no-answer" : ["weak", "weak", "partial", "solid", "strong"][score];
  return {
    score, verdict, hit_points: hit, missed_points: missed, incorrect_claims: [],
    feedback: score >= 3
      ? "You covered most of what an interviewer is listening for here. Next time, name the specific function or file. That's what makes an answer sound like you built it."
      : "This answer misses some of the specifics an interviewer will listen for. Compare it with the model answer and reread the code below, then try saying it out loud in about a minute.",
    model_answer: q.expected_points.join(" "),
    read_next: q.evidence.slice(0, 3),
    follow_up: q.follow_up,
    offline: true,
  };
}

/** Grades a follow-up answer against the question's follow_up_points (or its main points if it has none). */
export function offlineFollowUp(q, answer) {
  return offlineGrade({ ...q, expected_points: q.follow_up_points?.length ? q.follow_up_points : q.expected_points }, answer);
}

export function offlineReport(session) {
  const graded = session.questions.map(q => ({ q, g: session.answers[q.id]?.grade })).filter(x => x.g);
  const strong = graded.filter(x => x.g.score >= 3), weak = graded.filter(x => x.g.score <= 1);
  const pct = graded.length ? graded.reduce((s, x) => s + x.g.score, 0) / (graded.length * 4) : 0;
  const level = pct >= .8 ? "owns it" : pct >= .6 ? "mostly owns it" : pct >= .35 ? "partial understanding" : "surface-level";
  return {
    headline: `Offline demo grade: ${Math.round(pct * 100)}% of rubric points covered. Run Viva with Claude Code or an API key for a full assessment.`,
    level,
    strengths: strong.slice(0, 3).map(x => `Answered the ${x.q.category} question well: "${x.q.question}"`),
    gaps: weak.slice(0, 3).map(x => `Needs work on ${x.q.category}: "${x.q.question}"`),
    study_plan: weak.concat(graded.filter(x => x.g.score === 2)).slice(0, 4).map(x => ({
      step: `Reread the code behind: ${x.q.question}`, files: x.q.evidence.map(e => `${e.file}:${e.lines}`),
    })),
    talking_points: session.map.decisions.slice(0, 3).map(d => `${d.decision}: ${d.why}`),
    offline: true,
  };
}
