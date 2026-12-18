// Shared helpers for every page.
const $ = s => document.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

async function api(path, body) {
  const r = await fetch(path, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {});
  const data = await r.json().catch(() => ({ error: `Server error (${r.status})` }));
  if (!r.ok) throw new Error(data.error || `Request failed (${r.status})`);
  return data;
}

const LEVEL_PILL = { "warm-up": "", core: "accent", deep: "bad" };
const VERDICT_PILL = { strong: "good", solid: "good", partial: "warn", weak: "bad", "no-answer": "bad" };
const pips = n => `<span class="pips" aria-label="${n} of 4">${[0, 1, 2, 3].map(i => `<i class="${i < n ? "f" : ""}"></i>`).join("")}</span>`;
/** A mark in the examiner's red pen, circled. */
const inked = s => `<b class="inked">${esc(s)}<svg viewBox="0 0 100 60" preserveAspectRatio="none" aria-hidden="true"><path pathLength="1" d="M18 34C12 14 44 3 70 8c24 5 30 30 6 42-22 10-58 8-68-10C2 28 20 10 46 7"/></svg></b>`;
const cite = e => `<button type="button" class="cite" aria-expanded="false" data-file="${esc(e.file)}" data-lines="${esc(e.lines)}">${esc(e.file)}:${esc(e.lines)}${e.why ? ` <em>${esc(e.why)}</em>` : ""}</button>`;
const fmtTime = s => { const n = Math.max(0, Math.round(+s || 0)); return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, "0")}`; };
/** Index of the first question without an answer, or -1. */
const nextUnanswered = (questions, answers) => questions.findIndex(q => !answers?.[q.id]);
/** Writes the running time into el every half second. Returns a function that stops it. */
function elapsed(el) {
  const t0 = Date.now();
  el.textContent = fmtTime(0);
  const t = setInterval(() => { el.textContent = fmtTime((Date.now() - t0) / 1000); }, 500);
  return () => clearInterval(t);
}

/** Numbered code for a /api/code reply; the cited lines are highlighted. */
function codeHtml(c) {
  return `<pre tabindex="0">${c.lines.map((t, i) => { const n = c.from + i;
    return `<span class="ln${n >= c.start && n <= c.end ? " hit" : ""}"><i>${n}</i>${esc(t)}</span>`; }).join("")}${c.cut ? '<span class="ln"><i></i>Only the first 200 lines are shown.</span>' : ""}</pre>`;
}
/** Click a citation button to open its code right below it; click again to close. */
function wireCites(root, getId) {
  root.addEventListener("click", async e => {
    const b = e.target.closest("button.cite");
    if (!b || !root.contains(b)) return;
    if (b.dataset.busy) return;
    const open = b.nextElementSibling;
    if (open?.classList.contains("codebox")) { open.remove(); b.setAttribute("aria-expanded", "false"); return; }
    b.dataset.busy = "1";
    let html;
    try {
      const c = await api(`/api/code?id=${encodeURIComponent(getId())}&file=${encodeURIComponent(b.dataset.file)}&lines=${encodeURIComponent(b.dataset.lines)}`);
      html = `<div class="codebox">${codeHtml(c)}</div>`;
    } catch (err) { html = `<div class="codebox"><p class="small">${esc(err.message)}</p></div>`; }
    delete b.dataset.busy;
    b.insertAdjacentHTML("afterend", html); b.setAttribute("aria-expanded", "true");
  });
}

// theme toggle: system by default, remembered per browser
(function theme() {
  try { const t = localStorage.getItem("viva-theme"); if (t) document.documentElement.dataset.theme = t; } catch {}
  document.addEventListener("click", e => {
    if (e.target.id !== "theme") return;
    const dark = document.documentElement.dataset.theme
      ? document.documentElement.dataset.theme === "dark"
      : matchMedia("(prefers-color-scheme: dark)").matches;
    document.documentElement.dataset.theme = dark ? "light" : "dark";
    try { localStorage.setItem("viva-theme", document.documentElement.dataset.theme); } catch {}
  });
})();
