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
const cite = e => `<span class="cite">${esc(e.file)}:${esc(e.lines)}${e.why ? ` <em>${esc(e.why)}</em>` : ""}</span>`;
const fmtTime = s => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`;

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
