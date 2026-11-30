// The exam flow: home → loading → overview → 8 questions → report.
let mode = "practice", S = null, idx = 0, started = 0, tick = null, pasted = false, typed = 0;
const demoAnswers = {};                       // the demo session is read-only on the server

const views = ["home", "loading", "overview", "exam", "finish"];
function show(v) { views.forEach(x => $("#" + x).classList.toggle("hidden", x !== v)); window.scrollTo(0, 0); }
function error(msg) { const e = $("#err"); e.textContent = msg; e.classList.toggle("hidden", !msg); }

// ------------------------------------------------------------------ home
api("/api/status").then(st => {
  if (st.needsCode) $("#code").classList.remove("hidden");
  if (!st.localFolders) $("#sourceHint").textContent = "Paste a public GitHub repository URL.";
  if (st.ai) $("#modelName").textContent = st.model;
  else $("#engine").textContent = "Running without an API key: the demo uses a simple offline keyword grader instead of Claude.";
  if (!st.ai) {
    const b = $("#statusBanner");
    b.innerHTML = "No Anthropic API key is set, so only the <b>demo</b> works. It uses a simple offline grader. Add <code>ANTHROPIC_API_KEY</code> to <code>.env</code> and restart to analyze any repo with Claude.";
    b.classList.remove("hidden");
  }
}).catch(() => {});

$("#modeSeg").addEventListener("click", e => {
  const b = e.target.closest("button"); if (!b) return;
  mode = b.dataset.mode;
  [...$("#modeSeg").children].forEach(x => x.classList.toggle("on", x === b));
  $("#modeHint").textContent = mode === "practice"
    ? "Practice the questions, get graded, get a study plan."
    : "Get an interviewer kit: questions, what a good answer covers, red flags and follow-ups.";
  $("#go").textContent = mode === "practice" ? "Start the viva →" : "Build interviewer kit →";
});

$("#source").addEventListener("keydown", e => { if (e.key === "Enter") $("#go").click(); });
$("#go").onclick = async () => {
  const source = $("#source").value.trim();
  if (!source) return error("Paste a GitHub URL or a local folder path.");
  error("");
  $("#loadingName").textContent = source.replace(/^https?:\/\/(www\.)?github\.com\//, "");
  show("loading");
  const steps = [...document.querySelectorAll("#steps li")];
  let s = 0;
  const step = () => { steps.forEach((li, i) => { li.className = i < s ? "done" : i === s ? "on" : ""; }); };
  step();
  const timer = setInterval(() => { if (s < steps.length - 1) { s++; step(); } }, 9000);
  try {
    S = await api("/api/analyze", { source, mode, code: $("#code").value.trim() || undefined });
    clearInterval(timer); s = steps.length; step();
    if (S.mode === "interviewer") { location.href = `/kit?id=${encodeURIComponent(S.id)}`; return; }
    overview();
  } catch (e) {
    clearInterval(timer); show("home"); error(e.message);
  }
};

$("#demo").onclick = async () => {
  error("");
  try {
    S = await api("/api/session?id=demo");
    if (mode === "interviewer") { location.href = "/kit?id=demo"; return; }
    overview();
  } catch (e) { error(e.message); }
};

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
  show("overview");
}
$("#begin").onclick = () => { idx = 0; question(); show("exam"); };

// ------------------------------------------------------------------ exam
function question() {
  const q = S.questions[idx];
  $("#qCount").textContent = `Question ${idx + 1} of ${S.questions.length}`;
  $("#bar").style.width = `${(idx / S.questions.length) * 100}%`;
  $("#qMeta").innerHTML = `<span class="pill">${esc(q.category)}</span><span class="pill ${LEVEL_PILL[q.level] || ""}">${esc(q.level)}</span>`;
  $("#qText").textContent = q.question;
  $("#answer").value = ""; $("#answer").disabled = false; $("#wc").textContent = "0 words";
  $("#grade").classList.add("hidden"); $("#grade").innerHTML = "";
  $("#submit").classList.remove("hidden"); $("#skip").classList.remove("hidden"); $("#submit").disabled = false; $("#mic").disabled = false;
  pasted = false; typed = 0; started = Date.now();
  clearInterval(tick); tick = setInterval(() => { $("#timer").textContent = fmtTime((Date.now() - started) / 1000); }, 500);
  $("#answer").focus();
}
$("#answer").addEventListener("paste", () => { pasted = true; });
$("#answer").addEventListener("keydown", e => { if (e.key.length === 1) typed++; if ((e.metaKey || e.ctrlKey) && e.key === "Enter") $("#submit").click(); });
$("#answer").addEventListener("input", () => { const n = ($("#answer").value.match(/\S+/g) || []).length; $("#wc").textContent = `${n} word${n === 1 ? "" : "s"}`; });

async function submit(skipped) {
  const q = S.questions[idx];
  const answer = skipped ? "" : $("#answer").value.trim();
  if (!skipped && answer.split(/\s+/).length < 4) { $("#answer").focus(); $("#wc").textContent = "Say a bit more: a few sentences is enough"; return; }
  stopMic(); clearInterval(tick);
  const seconds = (Date.now() - started) / 1000;
  $("#timer").textContent = fmtTime(seconds);
  $("#submit").disabled = true; $("#answer").disabled = true; $("#mic").disabled = true;
  $("#skip").classList.add("hidden"); $("#grading").classList.remove("hidden");
  try {
    const r = await api("/api/grade", { id: S.id, qid: q.id, answer, seconds, pasted, typed });
    if (S.demo) demoAnswers[q.id] = { answer: r.answer, seconds: r.seconds, pasted: r.pasted, typed: r.typed, grade: r.grade };
    renderGrade(r.grade);
  } catch (e) {
    $("#answer").disabled = false; $("#submit").disabled = false; $("#mic").disabled = false; $("#skip").classList.remove("hidden");
    $("#grade").innerHTML = `<div class="banner error">${esc(e.message)}</div>`; $("#grade").classList.remove("hidden");
  } finally { $("#grading").classList.add("hidden"); }
}
$("#submit").onclick = () => submit(false);
$("#skip").onclick = () => submit(true);

function renderGrade(g) {
  $("#submit").classList.add("hidden");
  const last = idx === S.questions.length - 1;
  const list = (items, empty) => items?.length ? `<ul>${items.map(x => `<li>${esc(x)}</li>`).join("")}</ul>` : `<p class="muted small">${empty}</p>`;
  $("#grade").innerHTML = `
    <div class="score">${pips(g.score)}<b>${g.score}/4</b><span class="pill ${VERDICT_PILL[g.verdict] || ""}">${esc(g.verdict)}</span>
      ${g.offline ? '<span class="small muted">offline demo grader</span>' : ""}</div>
    <p style="margin:0">${esc(g.feedback)}</p>
    <div class="points">
      <div class="hit"><h4>You covered</h4>${list(g.hit_points, "Nothing from the rubric yet.")}</div>
      <div class="miss"><h4>You missed</h4>${list(g.missed_points, "Nothing. Nice.")}</div>
    </div>
    ${g.incorrect_claims?.length ? `<div class="banner error"><b>Doesn't match the code:</b>${list(g.incorrect_claims, "")}</div>` : ""}
    <details><summary>Model answer</summary><p>${esc(g.model_answer)}</p></details>
    ${g.read_next?.length ? `<div><h4 style="margin-bottom:6px">Reread</h4>${g.read_next.map(cite).join("")}</div>` : ""}
    <div><h4 style="margin-bottom:6px">An interviewer would follow up with</h4><div class="followup">${esc(g.follow_up)}</div></div>
    <div class="row" style="justify-content:flex-end"><button class="btn primary" id="next">${last ? "Finish & get report →" : "Next question →"}</button></div>`;
  $("#grade").classList.remove("hidden");
  $("#next").onclick = () => { if (last) finish(); else { idx++; question(); } };
  $("#next").focus();
}

async function finish() {
  show("finish");
  try {
    const { reportId } = await api("/api/report", { id: S.id, answers: S.demo ? demoAnswers : undefined });
    location.href = `/r/${reportId}`;
  } catch (e) { show("exam"); $("#grade").insertAdjacentHTML("beforeend", `<div class="banner error">${esc(e.message)}</div>`); }
}

// ------------------------------------------------------------------ voice (Web Speech API, where available)
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
let rec = null;
if (!SR) $("#mic").classList.add("hidden");
function stopMic() { if (rec) { rec.stop(); rec = null; $("#mic").textContent = "🎙 Speak"; } }
$("#mic").onclick = () => {
  if (rec) return stopMic();
  rec = new SR(); rec.continuous = true; rec.interimResults = false; rec.lang = navigator.language || "en-US";
  const base = $("#answer").value;
  let said = "";
  rec.onresult = e => {
    for (let i = e.resultIndex; i < e.results.length; i++) if (e.results[i].isFinal) {
      const t = e.results[i][0].transcript; said += t + " "; typed += t.length;   // spoken text counts as the candidate's own
    }
    $("#answer").value = (base ? base + " " : "") + said.trim(); $("#answer").dispatchEvent(new Event("input"));
  };
  rec.onend = () => { rec = null; $("#mic").textContent = "🎙 Speak"; };
  rec.start(); $("#mic").textContent = "■ Stop";
};
