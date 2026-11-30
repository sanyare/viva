// Writes samples/fpa-model.report.json: an illustrative finished viva on fpa-model.
// Answers are example answers (clearly labeled as a sample in the UI); grades follow the rubric in fpa-model.map.json.
import fs from "node:fs";
const map = JSON.parse(fs.readFileSync("samples/fpa-model.map.json", "utf8"));
const session = JSON.parse(fs.readFileSync("samples/fpa-model.session.json", "utf8"));
const A = {
  q1: { s: 4, t: 71, a: "It's for early-stage founders or finance students modelling a subscription business. After five minutes you should know your runway, when EBITDA turns positive, and whether LTV/CAC is above 3x. Basically: do I need to raise, and how much, before I run out of cash. The memo tab even turns that into a raise-or-hold recommendation." },
  q2: { s: 3, t: 64, a: "There's an input listener on the assumptions panel. It parses the number, writes it into the A object, saves A to localStorage, then calls renderAll. renderAll reruns the forecast and then only the tab you're on, so it doesn't redo Monte Carlo on every keystroke." },
  q3: { s: 3, t: 118, a: "Revenue is customers times price. Take off COGS to get gross profit, then sales and marketing (CAC times new customers plus fixed spend), payroll and other opex, which gives EBITDA. Then D&A and tax to get net income. Cash isn't EBITDA: free cash flow adds D&A back and subtracts capex, and then the fundraise lands in its month.", miss: ["Free cash flow = net income + D&A − change in working capital (receivables from DSO) − capex"] },
  q4: { s: 3, t: 83, a: "No build step means anyone can open it, even from an email attachment, and Chart.js comes from a CDN. Settings persist in localStorage and the share button puts changed assumptions in the URL hash. Downside: there are no accounts, so you can't save multiple models or collaborate, and one 700-line file is getting hard to test.", },
  q5: { s: 4, t: 52, a: "It's seeded. rng(42) is a small deterministic PRNG, so every run draws the same normal shocks for growth, churn and the yearly price shock. That's on purpose: if I quote 'P10 revenue' in the memo, someone can reproduce it, and when I change an assumption the difference comes from the assumption, not from noise." },
  q6: { s: 2, t: 97, a: "It fits all three models and picks the one with the lowest error, MAPE. Holt-Winters only runs if you have enough data for seasonality. The weakness is it might overfit.", miss: ["Holds out the last 6 months, fits each model on the rest and forecasts those 6", "Weakness: a single 6-month holdout is noisy; one split can pick the wrong model, and rolling-origin backtests would be more robust"] },
  q7: { s: 1, t: 88, a: "Churn of zero would probably make the app crash because something divides by zero. I'd add validation on the input so you can't type 0.", miss: ["unitEcon returns Infinity, and the KPI card shows ∞ because it checks isFinite", "The memo's LTV/CAC flag silently never fires, so the plan looks healthier than it is", "Fix: cap the customer lifetime (e.g. 5 years) or set a minimum churn in unitEcon, and warn in the UI"], wrong: ["The app does not crash: unitEcon returns Infinity and the KPI card renders it as ∞ (index.html:359)."] },
  q8: { s: 2, t: 110, a: "I'd add new fields for product B's price, churn and CAC, then copy the customer and revenue part of runModel for the second product and add the two revenues together.", miss: ["Keep the row shape the same so periods(), charts, the P&L table and the CSV export still work", "Update scenarioAssumptions and the sensitivity driver list so the flexes apply to both products"] },
};
const verdict = ["no-answer", "weak", "partial", "solid", "strong"];
const rows = map.questions.map(q => {
  const x = A[q.id], missed = x.miss || (x.s === 4 ? [] : q.expected_points.slice(-1));
  return { id: q.id, category: q.category, level: q.level, question: q.question, answer: x.a, seconds: x.t, pasted: false,
    score: x.s, verdict: verdict[x.s], hit: q.expected_points.filter(p => !missed.includes(p)), missed, incorrect: x.wrong || [], read_next: q.evidence };
});
const total = rows.reduce((s, r) => s + r.score, 0);
const report = {
  id: "sample", sample: true, created: "2026-11-29T20:00:00.000Z", sessionId: "demo", model: "illustrative sample",
  name: session.meta.name, source: "fpa-model · single-file FP&A forecasting app", history: session.meta.history || null, project: map.project,
  score: Math.round(100 * total / (rows.length * 4)), answered: rows.length, asked: rows.length, rows,
  summary: {
    headline: "Clearly built this and can explain the core model and its design choices; edge cases and the forecasting method need another pass before an interview.",
    level: "mostly owns it",
    strengths: [
      "Explains the purpose in decision terms (runway, raise timing, LTV/CAC) rather than features.",
      "Knows why Monte Carlo is seeded and why that matters for a board memo.",
      "Can trace an input change through the listener, localStorage and renderAll without hand-waving.",
    ],
    gaps: [
      "Thought zero churn would crash the app; it actually shows ∞ LTV and silently suppresses the LTV/CAC warning.",
      "Described model selection as 'lowest error' without the 6-month holdout, which is the part that makes it defensible.",
      "Extension plan copies the model instead of keeping the row shape that every other tab depends on.",
      "Left working capital (DSO) out of the EBITDA-to-cash bridge.",
    ],
    study_plan: [
      { step: "Trace unitEcon with churn = 0 and see what the KPI card and memo flags show", files: ["index.html:344-347", "index.html:359", "index.html:666"] },
      { step: "Reread the backtest loop and explain why the holdout is the last 6 months", files: ["index.html:499-512"] },
      { step: "Walk the cash bridge line by line, including the receivables change from DSO", files: ["index.html:293-300"] },
      { step: "Sketch the two-product change while keeping runModel's row keys", files: ["index.html:278-316", "index.html:396-399"] },
    ],
    talking_points: [
      "I built a 36-month driver-based model where every tab (scenarios, Monte Carlo, sensitivity, DCF) re-runs one pure function, so the numbers never disagree.",
      "Cash comes from free cash flow, not EBITDA, so runway accounts for taxes, receivables and capex.",
      "Forecasts from actuals pick between three models by out-of-sample error on the last six months, not by in-sample fit.",
    ],
  },
};
fs.writeFileSync("samples/fpa-model.report.json", JSON.stringify(report, null, 1));
console.log("sample report score", report.score);
