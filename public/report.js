const rid = location.pathname.split("/").pop() || new URLSearchParams(location.search).get("id");
const CATS = ["purpose", "architecture", "tradeoff", "code-reading", "debugging", "extension"];
const LEVEL_TONE = { "owns it": "good", "mostly owns it": "good", "partial understanding": "warn", "surface-level": "bad" };

$("#copy").onclick = async () => {
  try { await navigator.clipboard.writeText(location.href); $("#copy").textContent = "Copied ✓"; }
  catch { prompt("Copy this link:", location.href); }
  setTimeout(() => { $("#copy").textContent = "Copy link"; }, 1600);
};

api(`/api/report?id=${encodeURIComponent(rid)}`).then(render).catch(e => {
  $("#out").innerHTML = `<div class="banner error" style="margin-top:30px">${esc(e.message)}</div>`;
});

function render(R) {
  document.title = `${R.project.name}: Understanding Report · Viva`;
  const s = R.summary, rows = R.rows.filter(r => !r.skipped);
  const byCat = CATS.map(c => {
    const xs = rows.filter(r => r.category === c);
    return xs.length ? { c, v: Math.round(100 * xs.reduce((a, r) => a + r.score, 0) / (xs.length * 4)) } : null;
  }).filter(Boolean);
  const pastedN = rows.filter(r => r.pasted).length;
  const medianSec = rows.length ? rows.map(r => r.seconds).sort((a, b) => a - b)[Math.floor(rows.length / 2)] : 0;
  const h = R.history;
  const list = xs => `<ul class="list">${(xs || []).map(x => `<li>${esc(x)}</li>`).join("")}</ul>`;

  $("#out").innerHTML = `
  ${R.sample ? `<div class="banner" style="margin:6px 0 16px">Sample report. These are illustrative answers from a practice run on the FP&amp;A Forecast Lab project, graded against its real code.</div>` : ""}
  <section class="card reporthead">
    <div>
      <span class="pill ${LEVEL_TONE[s.level] || ""}">${esc(s.level)}</span>
      <h1 style="font-size:clamp(28px,4.4vw,40px);margin:12px 0 8px">${esc(R.project.name)}</h1>
      <p style="font:500 19px/1.4 var(--serif);margin:0 0 12px">${esc(s.headline)}</p>
      <p class="muted small" style="margin:0">${esc(R.source)} · ${new Date(R.created).toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" })} · graded by ${esc(R.model)}</p>
    </div>
    <div class="ring" style="--p:${R.score}"><div><div><b>${R.score}</b><br><span>of 100</span></div></div></div>
  </section>

  <div class="grid2 section">
    <div class="card"><h3>By skill</h3><div class="bars" style="margin-top:12px">
      ${byCat.map(b => `<div class="bar"><span>${esc(b.c)}</span><span class="t"><i style="width:${b.v}%"></i></span><span class="v">${b.v}%</span></div>`).join("")}
    </div></div>
    <div class="card"><h3>Integrity signals</h3>
      <dl class="kv" style="margin-top:12px">
        <dt>Answered</dt><dd>${R.answered} of ${R.asked} questions</dd>
        <dt>Median time</dt><dd>${fmtTime(medianSec)} per answer</dd>
        <dt>Pasted text</dt><dd>${pastedN ? `<span class="pill warn">${pastedN} answer${pastedN > 1 ? "s" : ""}</span>` : '<span class="pill good">none</span>'}</dd>
        <dt>Repo history</dt><dd>${h ? `${h.commits >= 100 ? "100+" : h.commits} commits · ${h.authors.length} author${h.authors.length > 1 ? "s" : ""} · ${h.first} → ${h.last}` : "not available"}</dd>
      </dl>
    </div>
  </div>

  <div class="grid2 section">
    <div class="card"><h3>Strengths</h3>${list(s.strengths)}</div>
    <div class="card"><h3>Gaps</h3>${list(s.gaps)}</div>
  </div>

  <div class="card section"><h3>Answers</h3>
    <div class="tablewrap"><table>
      <thead><tr><th>#</th><th>Question</th><th>Score</th><th>Time</th><th>Missed</th></tr></thead>
      <tbody>${R.rows.map((r, i) => `<tr>
        <td class="muted">${i + 1}</td>
        <td><span class="pill" style="margin-bottom:6px">${esc(r.category)}</span><br>${esc(r.question)}
          ${r.answer ? `<details style="margin-top:8px"><summary>Answer${r.pasted ? ' <span class="pill warn">pasted</span>' : ""}</summary><p>${esc(r.answer)}</p></details>` : ""}</td>
        <td style="white-space:nowrap">${r.skipped ? '<span class="muted">skipped</span>' : `${pips(r.score)}<div class="small muted" style="margin-top:4px">${r.score}/4 · ${esc(r.verdict)}</div>`}</td>
        <td class="mono">${r.skipped ? "—" : fmtTime(r.seconds)}</td>
        <td class="small">${r.skipped ? "" : (r.missed?.length ? esc(r.missed.join(" · ")) : '<span class="muted">nothing</span>')}</td>
      </tr>`).join("")}</tbody>
    </table></div>
  </div>

  <div class="grid2 section">
    <div class="card"><h3>Study plan</h3><ol class="list">
      ${(s.study_plan || []).map(p => `<li>${esc(p.step)}<div>${(p.files || []).map(f => `<span class="cite">${esc(f)}</span>`).join("")}</div></li>`).join("")}
    </ol></div>
    <div class="card"><h3>How to talk about this project</h3>${list(s.talking_points)}</div>
  </div>`;
}
