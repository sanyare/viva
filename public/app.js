// The exam flow: home → loading → overview → 8 questions → report.
let mode = "practice", S = null, idx = 0, stopTimer = () => {};
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;   // voice input, where available
let rec = null, recBtn = null;
const M = { started: 0, pasted: false, typed: 0 };     // the main answer's clock, paste flag and typed count

const views = ["home", "loading", "overview", "exam", "finish"];
function show(v) { views.forEach(x => $("#" + x).classList.toggle("hidden", x !== v)); window.scrollTo(0, 0); }
function error(msg) { const e = $("#err"); e.textContent = msg; e.classList.toggle("hidden", !msg); }

// The browser remembers the open exam, so a reload can pick up where you stopped.
// Real sessions are saved on the server; the demo's answers live here.
const store = {
  get() { try { return JSON.parse(localStorage.getItem("viva-exam")); } catch { return null; } },
  set(v) { try { localStorage.setItem("viva-exam", JSON.stringify(v)); } catch {} },
  clear() { try { localStorage.removeItem("viva-exam"); } catch {} },
};
const saveExam = () => store.set({ id: S.id, name: S.project.name, ...(S.demo ? { answers: S.answers } : {}) });

// ------------------------------------------------------------------ home
api("/api/status").then(st => {
  if (st.needsCode) $("#code").classList.remove("hidden");
  if (!st.localFolders) $("#sourceHint").textContent = "Paste a public GitHub repository URL.";
  const e = $("#engine"), b = $("#statusBanner");
  if (st.engine === "api") e.textContent = `Viva uses Claude (${st.model}) through the Anthropic API to read code and grade answers.`;
  else if (st.engine === "claude-code") {
    e.textContent = `Viva uses Claude (${st.model}) through Claude Code on this computer. It counts toward your Claude plan's limits.`;
    b.textContent = "No API key is set, so Viva uses Claude Code on this computer. You need to be signed in to it.";
    b.classList.remove("hidden");
  } else {
    e.textContent = "Running without Claude: the demo uses a simple offline keyword grader.";
    b.innerHTML = "Claude is not available here, so only the <b>demo</b> works, with a simple offline grader. To use your own project, run Viva on your computer with Claude Code signed in, or add <code>ANTHROPIC_API_KEY</code> to <code>.env</code> and restart.";
    b.classList.remove("hidden");
    $("#finishText").textContent = "Turning your graded answers into a score, gaps and a study plan.";
  }
}).catch(() => {});

$("#modeSeg").addEventListener("click", e => {
  const b = e.target.closest("button"); if (!b) return;
  mode = b.dataset.mode;
  [...$("#modeSeg").children].forEach(x => { x.classList.toggle("on", x === b); x.setAttribute("aria-pressed", String(x === b)); });
  $("#modeHint").textContent = mode === "practice"
    ? "Practice the questions, get graded, get a study plan."
    : "Get an interviewer kit: questions, what a good answer covers, red flags and follow-ups.";
  $("#go").textContent = mode === "practice" ? "Start the viva" : "Build interviewer kit";
});

$("#source").addEventListener("keydown", e => { if (e.key === "Enter") $("#go").click(); });
$("#go").onclick = async () => {
  const source = $("#source").value.trim();
  if (!source) return error("Paste a GitHub URL or a local folder path.");
  error("");
  $("#loadingName").textContent = source.replace(/^https?:\/\/(www\.)?github\.com\//, "");
  show("loading");
  const stop = elapsed($("#loadTime"));
  try {
    S = await api("/api/analyze", { source, mode, code: $("#code").value.trim() || undefined });
    stop();
    if (S.mode === "interviewer") { location.href = `/kit?id=${encodeURIComponent(S.id)}`; return; }
    overview();
  } catch (e) {
    stop(); show("home"); error(e.message);
  }
};

$("#demo").onclick = async () => {
  error("");
  try {
    S = await api("/api/session?id=demo");
    if (mode === "interviewer") { location.href = "/kit?id=demo"; return; }
    S.answers = {};                            // the demo always starts fresh
    overview();
  } catch (e) { error(e.message); }
};

// ------------------------------------------------------------------ resume
async function resumeExam(id) {
  try {
    S = await api(`/api/session?id=${encodeURIComponent(id)}`);
    if (S.mode === "interviewer") { location.replace(`/kit?id=${encodeURIComponent(S.id)}`); return; }
    if (S.demo) { const st = store.get(); S.answers = st?.id === "demo" && st.answers && typeof st.answers === "object" ? st.answers : {}; }
    S.answers ||= {};
    const n = nextUnanswered(S.questions, S.answers);
    if (n === -1 || !Object.keys(S.answers).length) return overview();
    idx = n; saveExam(); question(); show("exam");
  } catch (e) {
    if (store.get()?.id === id && e.message === "Session not found") store.clear();   // a passing error must not lose the exam
    history.replaceState(null, "", "/"); show("home"); error(e.message);
  }
}
const examParam = new URLSearchParams(location.search).get("exam");
if (examParam) resumeExam(examParam);
else {
  const st = store.get();
  if (st?.id) {
    $("#resumeText").textContent = `You have an unfinished exam on ${st.name || "a project"}.`;
    $("#resume").classList.remove("hidden");
    $("#resumeGo").onclick = () => { location.href = `/?exam=${encodeURIComponent(st.id)}`; };
    $("#resumeDiscard").onclick = () => { store.clear(); $("#resume").classList.add("hidden"); };
  }
}

// ------------------------------------------------------------------ overview
function overview() {
  $("#ovDemo").classList.toggle("hidden", !S.demo);
  $("#ovName").textContent = S.project.name;
  $("#ovOneLiner").textContent = S.project.one_liner;
  const h = S.history;
  const facts = [
    ["Source", esc(S.name)],
    ["Stack", esc(S.project.stack.join(" · "))],
    ["Files read", `${S.files.length} of ${S.totalFiles}${S.skipped ? ` <span class="muted">(${S.skipped} lower-priority files skipped)</span>` : ""}`],
    ["History", h ? `${h.commits >= 100 ? "100+" : h.commits} commits · ${h.authors.length} author${h.authors.length > 1 ? "s" : ""} · ${h.days} day${h.days > 1 ? "s" : ""}` : '<span class="muted">no git history found</span>'],
  ];
  $("#ovFacts").innerHTML = facts.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("");
  $("#ovArch").innerHTML = S.architecture.map(a => `<div class="comp"><b>${esc(a.component)}</b><span class="muted small">${esc(a.purpose)}</span></div>`).join("");
  const allDone = nextUnanswered(S.questions, S.answers) === -1;
  if (allDone) {
    $("#begin").textContent = S.reportId ? "See your report" : "Get your report";
    $("#begin").onclick = () => { if (S.reportId) location.href = `/r/${encodeURIComponent(S.reportId)}`; else finish(); };
  } else {
    $("#begin").textContent = "Begin";
    $("#begin").onclick = () => { idx = Math.max(0, nextUnanswered(S.questions, S.answers)); question(); show("exam"); };
  }
  history.replaceState(null, "", "/?exam=" + encodeURIComponent(S.id));
  if (allDone && S.reportId) { if (store.get()?.id === S.id) store.clear(); } else saveExam();
  show("overview");
}

// ------------------------------------------------------------------ exam
function question() {
  const q = S.questions[idx];
  $("#qCount").textContent = `Question ${idx + 1} of ${S.questions.length}`;
  $("#qNo").textContent = idx + 1;
  $("#bar").style.width = `${(idx / S.questions.length) * 100}%`;
  $("#qMeta").innerHTML = `<span class="pill">${esc(q.category)}</span><span class="pill ${LEVEL_PILL[q.level] || ""}">${esc(q.level)}</span>`;
  $("#qText").textContent = q.question;
  $("#answer").value = ""; $("#answer").disabled = false; $("#wc").textContent = "0 words";
  $("#grade").classList.add("hidden"); $("#grade").innerHTML = "";
  $("#submit").classList.remove("hidden"); $("#skip").classList.remove("hidden"); $("#submit").disabled = false; $("#mic").disabled = false;
  M.pasted = false; M.typed = 0; M.started = Date.now();
  stopTimer(); stopTimer = elapsed($("#timer"));
  $("#answer").focus();
}
const wordCount = ta => (ta.value.match(/\S+/g) || []).length;
function wireBox(ta, wc, state, submit) {
  ta.addEventListener("paste", () => { state.pasted = true; });
  ta.addEventListener("keydown", e => { if (e.key.length === 1) state.typed++; if ((e.metaKey || e.ctrlKey) && e.key === "Enter") submit(); });
  ta.addEventListener("input", () => { const n = wordCount(ta); wc.textContent = `${n} word${n === 1 ? "" : "s"}`; });
}
wireBox($("#answer"), $("#wc"), M, () => $("#submit").click());
wireMic($("#mic"), $("#answer"), M);
wireCites($("#grade"), () => S.id);

async function submit(skipped) {
  const q = S.questions[idx];
  const answer = skipped ? "" : $("#answer").value.trim();
  if (!skipped && answer.split(/\s+/).length < 4) { $("#answer").focus(); $("#wc").textContent = "Say a bit more: a few sentences is enough"; return; }
  stopMic(); stopTimer();
  const seconds = (Date.now() - M.started) / 1000;
  $("#timer").textContent = fmtTime(seconds);
  $("#submit").disabled = true; $("#answer").disabled = true; $("#mic").disabled = true;
  $("#skip").classList.add("hidden"); $("#grading").classList.remove("hidden");
  const stopG = elapsed($("#gradeTime"));
  try {
    const { qid, question: _q, ...entry } = await api("/api/grade", { id: S.id, qid: q.id, answer, seconds, pasted: M.pasted, typed: M.typed });
    S.answers[q.id] = entry;
    saveExam();
    renderGrade(entry);
  } catch (e) {
    $("#answer").disabled = false; $("#submit").disabled = false; $("#mic").disabled = false; $("#skip").classList.remove("hidden");
    $("#grade").innerHTML = `<div class="banner error">${esc(e.message)}</div>`; $("#grade").classList.remove("hidden");
  } finally { stopG(); $("#grading").classList.add("hidden"); }
}
$("#submit").onclick = () => submit(false);
$("#skip").onclick = () => submit(true);

const list = (items, empty) => items?.length ? `<ul>${items.map(x => `<li>${esc(x)}</li>`).join("")}</ul>` : `<p class="muted small">${empty}</p>`;
/** The graded part, shared by the main answer and the follow-up. */
function resultHtml(g) {
  return `
    <div class="score">${inked(`${g.score}/4`)}${pips(g.score)}<span class="pill ${VERDICT_PILL[g.verdict] || ""}">${esc(g.verdict)}</span>
      ${g.offline ? '<span class="small muted">offline demo grader</span>' : ""}</div>
    <p style="margin:0">${esc(g.feedback)}</p>
    <div class="points">
      <div class="hit"><h4>You covered</h4>${list(g.hit_points, "Nothing from the rubric yet.")}</div>
      <div class="miss"><h4>You missed</h4>${list(g.missed_points, "Nothing. Nice.")}</div>
    </div>
    ${g.incorrect_claims?.length ? `<div class="banner error"><b>Doesn't match the code:</b>${list(g.incorrect_claims, "")}</div>` : ""}
    <details><summary>Model answer</summary><p>${esc(g.model_answer)}</p></details>
    ${g.read_next?.length ? `<div><h4 style="margin-bottom:6px">Reread</h4>${g.read_next.map(cite).join("")}</div>` : ""}`;
}
const followupResult = f => `<div class="furesult"><h4 style="margin-bottom:8px">Your follow-up answer</h4>${resultHtml(f.grade)}</div>`;

function renderGrade(entry) {
  const g = entry.grade, q = S.questions[idx];
  $("#submit").classList.add("hidden");
  const last = nextUnanswered(S.questions, S.answers) === -1;
  const canFollow = !g.skipped;
  $("#grade").innerHTML = `${resultHtml(g)}
    <div><h4 style="margin-bottom:6px">An interviewer would follow up with</h4><div class="followup">${esc(g.follow_up)}</div>
      ${canFollow ? `<p class="muted small" style="margin:8px 0">Optional. It's graded, but it doesn't change your score.</p>
        <div id="fuArea">${entry.followup ? followupResult(entry.followup) : `<button class="btn" id="fuOpen">Answer the follow-up</button>
          <div id="fuBox" class="hidden">
            <textarea id="fuAnswer" style="min-height:120px;margin-top:6px" placeholder="Answer the follow-up the way you would out loud…" aria-label="Your follow-up answer"></textarea>
            <div class="answerbar">
              <div class="row"><button class="btn mic" id="fuMic" type="button" title="Answer out loud">Speak</button><span class="small muted" id="fuWc">0 words</span></div>
              <button class="btn primary" id="fuSubmit">Submit follow-up</button>
            </div>
            <div id="fuGrading" class="hidden muted" style="margin-top:12px"><span class="dot live"></span> Grading against the code… <span id="fuTime">0:00</span></div>
            <div id="fuErr" class="banner error hidden" role="alert" style="margin-top:12px"></div>
          </div>`}</div>` : ""}
    </div>
    <div class="row" style="justify-content:flex-end"><button class="btn primary" id="next">${last ? "Finish and get the report" : "Next question"}</button></div>`;
  $("#grade").classList.remove("hidden");
  $("#next").onclick = () => {
    stopMic();
    const n = nextUnanswered(S.questions, S.answers);
    if (n === -1) finish(); else { idx = n; question(); }
  };
  if (canFollow && !entry.followup) wireFollowUp(entry, q); else $("#next").focus();
}

function wireFollowUp(entry, q) {
  const FU = { started: 0, pasted: false, typed: 0 };     // its own clock, paste flag and typed count
  const ta = $("#fuAnswer");
  wireBox(ta, $("#fuWc"), FU, () => $("#fuSubmit").click());
  wireMic($("#fuMic"), ta, FU);
  $("#fuOpen").onclick = () => {
    $("#fuOpen").classList.add("hidden"); $("#fuBox").classList.remove("hidden");
    FU.started = Date.now(); ta.focus();
  };
  $("#fuSubmit").onclick = async () => {
    const answer = ta.value.trim();
    if (answer.split(/\s+/).length < 4) { ta.focus(); $("#fuWc").textContent = "Say a bit more: a few sentences is enough"; return; }
    stopMic();
    const lock = on => { ta.disabled = on; $("#fuSubmit").disabled = on; $("#fuMic").disabled = on; $("#next").disabled = on; };
    lock(true); $("#fuErr").classList.add("hidden"); $("#fuGrading").classList.remove("hidden");
    const stop = elapsed($("#fuTime"));
    try {
      const r = await api("/api/followup", { id: S.id, qid: q.id, answer, seconds: (Date.now() - FU.started) / 1000, pasted: FU.pasted, typed: FU.typed,
        ...(S.demo ? { question: entry.grade.follow_up, firstAnswer: entry.answer } : {}) });
      entry.followup = r.followup;
      saveExam();
      $("#fuArea").innerHTML = followupResult(r.followup);
      $("#next").disabled = false; $("#next").focus();
    } catch (e) {
      lock(false); $("#fuErr").textContent = e.message; $("#fuErr").classList.remove("hidden");
    } finally { stop(); $("#fuGrading")?.classList.add("hidden"); }
  };
}

async function finish() {
  show("finish");
  $("#finishErr").classList.add("hidden"); $("#finishRetry").classList.add("hidden");
  try {
    const { reportId } = await api("/api/report", { id: S.id, answers: S.demo ? S.answers : undefined });
    store.clear(); history.replaceState(null, "", "/");
    location.href = `/r/${reportId}`;
  } catch (e) {
    $("#finishErr").textContent = e.message; $("#finishErr").classList.remove("hidden"); $("#finishRetry").classList.remove("hidden");
  }
}
$("#finishRetry").onclick = finish;

// ------------------------------------------------------------------ voice (Web Speech API, where available)
// Each answer box has its own button and state; only one recording runs at a time.
function stopMic() {
  if (rec) { const r = rec; rec = null; r.stop(); }
  if (recBtn) { recBtn.textContent = "Speak"; recBtn = null; }
}
function wireMic(btn, ta, state) {
  if (!SR) { btn.classList.add("hidden"); return; }
  btn.onclick = () => {
    if (recBtn === btn) return stopMic();
    stopMic();
    const r = rec = new SR(); recBtn = btn;
    r.continuous = true; r.interimResults = false; r.lang = navigator.language || "en-US";
    const base = ta.value;
    let said = "";
    r.onresult = e => {
      for (let i = e.resultIndex; i < e.results.length; i++) if (e.results[i].isFinal) {
        const t = e.results[i][0].transcript; said += t + " "; state.typed += t.length;   // spoken text counts as the candidate's own
      }
      ta.value = (base ? base + " " : "") + said.trim(); ta.dispatchEvent(new Event("input"));
    };
    r.onend = () => { if (rec === r) stopMic(); };
    r.start(); btn.textContent = "Stop";
  };
}
