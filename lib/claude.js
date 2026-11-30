// All Claude calls live here. Three jobs, each with a structured-output schema:
//   1. map    - read the digest, find the real design decisions, write the exam + rubric
//   2. grade  - grade one answer against that rubric and the code
//   3. report - turn the graded answers into a short verdict and study plan
import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";

export const MODEL = process.env.VIVA_MODEL || "claude-opus-5-5";
export const hasKey = () => Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);

let client;
const api = () => (client ??= new Anthropic());

// ------------------------------------------------------------------ schemas
const Evidence = z.object({
  file: z.string().describe("Exact path from FILES INCLUDED"),
  lines: z.string().describe("Line range like '278-304', from the numbered digest"),
  why: z.string().describe("One short clause: what this code shows"),
});

export const MapSchema = z.object({
  project: z.object({
    name: z.string(),
    one_liner: z.string().describe("What it does and for whom, max 25 words"),
    stack: z.array(z.string()),
  }),
  architecture: z.array(z.object({
    component: z.string(), purpose: z.string(), files: z.array(z.string()),
  })).describe("3-6 components"),
  decisions: z.array(z.object({
    decision: z.string(), why: z.string(), alternative: z.string().describe("A realistic option the author did not pick"),
    evidence: z.array(Evidence),
  })).describe("4-6 design decisions that someone who built this should be able to defend"),
  questions: z.array(z.object({
    id: z.string().describe("q1, q2, ..."),
    category: z.enum(["purpose", "architecture", "tradeoff", "code-reading", "debugging", "extension"]),
    level: z.enum(["warm-up", "core", "deep"]),
    question: z.string().describe("Asked like a friendly senior engineer in an interview. One question, no sub-parts."),
    expected_points: z.array(z.string()).describe("3-5 concrete points a strong answer covers, each checkable against the code"),
    evidence: z.array(Evidence),
    red_flags: z.array(z.string()).describe("1-3 answers that would suggest the candidate does not know this code"),
    follow_up: z.string().describe("The probing question an interviewer asks next"),
  })).describe("Exactly 8 questions, ordered warm-up -> deep"),
});

export const GradeSchema = z.object({
  score: z.number().int().describe("0 = no answer or wrong, 1 = vague, 2 = partly right, 3 = solid, 4 = expert, names specifics"),
  verdict: z.enum(["strong", "solid", "partial", "weak", "no-answer"]),
  hit_points: z.array(z.string()).describe("Expected points the answer actually covered"),
  missed_points: z.array(z.string()),
  incorrect_claims: z.array(z.string()).describe("Statements that contradict the code; empty if none"),
  feedback: z.string().describe("2-3 sentences to the candidate, second person, specific and kind"),
  model_answer: z.string().describe("What a strong 60-90 second spoken answer would say, grounded in the code"),
  read_next: z.array(Evidence).describe("1-3 places in the code to reread"),
  follow_up: z.string().describe("A follow-up question that probes the weakest part of THIS answer"),
});

export const ReportSchema = z.object({
  headline: z.string().describe("One sentence verdict a hiring manager could read in 5 seconds"),
  level: z.enum(["owns it", "mostly owns it", "partial understanding", "surface-level"]),
  strengths: z.array(z.string()).describe("2-4, specific to this codebase"),
  gaps: z.array(z.string()).describe("1-4, specific to this codebase"),
  study_plan: z.array(z.object({ step: z.string(), files: z.array(z.string()) })).describe("3-5 steps, in order"),
  talking_points: z.array(z.string()).describe("3 crisp sentences the candidate can use to describe this project in an interview, true to the code"),
});

// ------------------------------------------------------------------ prompts
const SYSTEM = `You are Viva, an examiner who checks whether a person really understands a codebase they shipped, often with help from AI coding tools.

You work only from the code digest you are given. Files are numbered by line. When you cite evidence, use exact file paths from FILES INCLUDED and line ranges you can see. Never invent files, functions or behavior. If something isn't in the digest, don't ask about it.

Good questions are ones that only someone who built or truly studied THIS code can answer well: why it is structured this way, what breaks if X changes, how data flows through specific functions, what trade-off a choice made. Avoid trivia (exact variable names, line numbers) and generic textbook questions. Questions should be answerable out loud in about a minute.

Grade fairly and concretely. Reward correct reasoning even when the words differ from the rubric. Penalize confident claims that contradict the code. Don't reward length.`;

const digestBlocks = digest => [
  { type: "text", text: SYSTEM },
  { type: "text", text: `<codebase>\n${digest}\n</codebase>`, cache_control: { type: "ephemeral" } },
];

async function call(schema, digest, user, effort) {
  const res = await api().beta.messages.parse({
    model: MODEL,
    max_tokens: 16000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",                       // a policy decline retries on the server-chosen fallback model
    system: digestBlocks(digest),
    messages: [{ role: "user", content: user }],
    output_config: { effort, format: betaZodOutputFormat(schema) },
  });
  if (res.stop_reason === "refusal") throw new Error("Claude declined this request. Try a different repository.");
  if (res.stop_reason === "max_tokens") throw new Error("Claude's answer was cut off. Try again.");
  if (!res.parsed_output) throw new Error("Claude returned an unexpected format. Try again.");
  return { data: res.parsed_output, usage: res.usage };
}

export async function mapRepo(digest) {
  return call(MapSchema, digest,
    "Map this project and write the exam: architecture, the design decisions worth defending, and exactly 8 interview questions with rubrics. " +
    "Mix categories: at least one purpose, architecture, tradeoff, code-reading, debugging and extension question.", "high");
}

export async function gradeAnswer(digest, q, answer) {
  const user = `<question id="${q.id}" category="${q.category}" level="${q.level}">${q.question}</question>
<rubric>
Expected points:\n${q.expected_points.map(p => "- " + p).join("\n")}
Red flags:\n${q.red_flags.map(p => "- " + p).join("\n")}
Evidence:\n${q.evidence.map(e => `- ${e.file}:${e.lines} (${e.why})`).join("\n")}
</rubric>
<candidate_answer>${answer || "(no answer)"}</candidate_answer>

Grade this answer against the rubric AND the code itself. The rubric can be incomplete, so if the candidate says something correct that isn't listed, give credit.`;
  return call(GradeSchema, digest, user, "medium");
}

export async function writeReport(digest, session) {
  const rows = session.questions.map(q => {
    const a = session.answers[q.id];
    return `- [${q.category}/${q.level}] ${q.question}\n  score: ${!a?.grade || a.grade.skipped ? "skipped" : a.grade.score + "/4"}; missed: ${(a?.grade?.missed_points || []).join("; ") || "n/a"}`;
  }).join("\n");
  return call(ReportSchema, digest,
    `The candidate finished the viva on this codebase. Results:\n${rows}\n\nWrite the report. Be honest but constructive. Base strengths and gaps on the scores, not on the code alone.`,
    "medium");
}

/** Drop citations to files that weren't in the digest, so the UI never links to a made-up file. */
export function keepRealEvidence(data, files) {
  const known = new Set(files.map(f => f.path));
  const clean = list => (list || []).filter(e => known.has(e.file));
  if (data.questions) data.questions.forEach(q => { q.evidence = clean(q.evidence); });
  if (data.decisions) data.decisions.forEach(d => { d.evidence = clean(d.evidence); });
  if (data.architecture) data.architecture.forEach(a => { a.files = a.files.filter(f => known.has(f)); });
  if (data.read_next) data.read_next = clean(data.read_next);
  return data;
}
