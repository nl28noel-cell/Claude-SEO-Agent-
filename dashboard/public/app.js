/* SEO Autopilot Control Center – vanilla JS, keine Abhängigkeiten.
   Liest ausschließlich data/clients.json und data/<client>/dashboard.json (erzeugt von tools/build_dashboard_data.py). */
"use strict";

const S = { clients: [], client: null, d: null, range: "3M", perfRange: "3M", gaRange: "12M", ui: {} };
const $ = (sel, el = document) => el.querySelector(sel);
const view = () => $("#view");

/* ------------------------------------------------------------ formatting */
const nf = new Intl.NumberFormat("de-DE");
const fmtN = v => (v === null || v === undefined || Number.isNaN(v)) ? "–" : nf.format(Math.round(v));
const fmtD = (v, d = 1) => (v === null || v === undefined || Number.isNaN(v)) ? "–" : v.toLocaleString("de-DE", { minimumFractionDigits: d, maximumFractionDigits: d });
const fmtPct = (v, d = 2) => (v === null || v === undefined) ? "–" : (v * 100).toLocaleString("de-DE", { minimumFractionDigits: d, maximumFractionDigits: d }) + " %";
const fmtDate = iso => { if (!iso) return "Unknown"; const [y, m, d] = iso.slice(0, 10).split("-"); return `${d}.${m}.${y}`; };
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const chip = (text, color = "", dot = false) => `<span class="chip ${color}">${dot ? '<span class="dot"></span>' : ""}${esc(text)}</span>`;
const typeChip = t => chip(t, { CREATE: "blue", OPTIMIZE: "green", MERGE: "amber", MONITOR: "amber", IGNORE: "" }[t] || "", false).replace('class="chip', 'class="chip type');
const prioChip = p => chip({ critical: "Critical", high: "High", medium: "Medium", low: "Low" }[p] || p, { critical: "red", high: "amber", medium: "blue", low: "" }[p]);
const confChip = c => chip("Confidence: " + ({ high: "High", medium: "Medium", low: "Low" }[c] || "Unknown"), "outline");
const sevChip = s => chip({ high: "High", medium: "Medium", low: "Low" }[s] || s, { high: "red", medium: "amber", low: "" }[s]);
const statusChip = s => {
  const l = (s || "").toLowerCase();
  const c = /block|overdue|critical/.test(l) ? "red" : /monitor|wait|freeze|review|candidate|due|decision|planned|ready/.test(l) ? "amber" : /resolved|done|completed|connected|healthy|fresh|ok/.test(l) ? "green" : /ignored|not pursued|note/.test(l) ? "" : "blue";
  return chip(s, c, true);
};
function delta(cur, prev, { invert = false, unit = "%", abs = false } = {}) {
  if (cur === null || cur === undefined || prev === null || prev === undefined) return `<span class="flat">no comparison</span>`;
  if (abs) {
    const dv = cur - prev; const good = invert ? dv < 0 : dv > 0;
    const cls = Math.abs(dv) < 0.05 ? "flat" : good ? "up" : "down";
    const word = Math.abs(dv) < 0.05 ? "" : invert ? (dv < 0 ? " better" : " worse") : "";
    return `<span class="${cls}">${dv > 0 ? "+" : ""}${fmtD(dv)}${unit ? " " + unit : ""}${word}</span>`;
  }
  if (prev === 0) return `<span class="flat">prev. 0</span>`;
  const p = (cur - prev) / prev * 100; const good = invert ? p < 0 : p > 0;
  const cls = Math.abs(p) < 0.5 ? "flat" : good ? "up" : "down";
  return `<span class="${cls}">${p > 0 ? "▲ +" : p < 0 ? "▼ " : ""}${fmtD(p)} %</span>`;
}
function freshness(iso, staleDays = 7) {
  if (!iso) return chip("Unknown", "");
  const t = new Date(); const today = Date.UTC(t.getFullYear(), t.getMonth(), t.getDate());
  const [y, m, dd] = iso.slice(0, 10).split("-").map(Number);
  const days = Math.max(0, Math.round((today - Date.UTC(y, m - 1, dd)) / 864e5));
  return days <= staleDays ? chip(`Fresh · ${ageText(days)}`, "green", true) : chip(`Stale · ${ageText(days)}`, "amber", true);
}

/* ------------------------------------------------------------ data helpers */
const RANGES = { "28D": 28, "3M": 91, "6M": 182, "12M": 365, "16M": null };
function windowRows(range) {
  const daily = S.d.gsc.daily; const n = RANGES[range];
  if (!n) return { cur: daily, prev: null, from: daily[0]?.date, to: daily.at(-1)?.date };
  const cur = daily.slice(-n); const prevRows = daily.slice(-2 * n, -n);
  return { cur, prev: prevRows.length === n ? prevRows : null, from: cur[0]?.date, to: cur.at(-1)?.date };
}
function sumRows(rows) {
  if (!rows) return null;
  const c = rows.reduce((a, r) => a + r.clicks, 0), i = rows.reduce((a, r) => a + r.impressions, 0);
  const pw = rows.reduce((a, r) => a + r.position * r.impressions, 0);
  return { clicks: c, impressions: i, ctr: i ? c / i : null, position: i ? pw / i : null };
}
function bucket(rows, mode) {
  if (mode === "day") return rows.map(r => ({ x: r.date, clicks: r.clicks, impressions: r.impressions, position: r.position, n: 1 }));
  const map = new Map();
  for (const r of rows) {
    let key;
    if (mode === "week") { const d = new Date(r.date + "T00:00:00Z"); const wd = (d.getUTCDay() + 6) % 7; d.setUTCDate(d.getUTCDate() - wd); key = d.toISOString().slice(0, 10); }
    else key = r.date.slice(0, 7) + "-01";
    const b = map.get(key) || { x: key, clicks: 0, impressions: 0, pw: 0, n: 0 };
    b.clicks += r.clicks; b.impressions += r.impressions; b.pw += r.position * r.impressions; b.n++;
    map.set(key, b);
  }
  return [...map.values()].map(b => ({ ...b, position: b.impressions ? b.pw / b.impressions : null }));
}
const modeFor = range => (range === "28D" || range === "3M") ? "day" : "week";
const pagePath = p => p || "–";

/* ------------------------------------------------------------ tooltip */
const tip = { el: null, show(html, e) { this.el ||= $("#tooltip"); this.el.innerHTML = html; this.el.classList.add("on"); this.move(e); },
  move(e) { const w = this.el.offsetWidth, h = this.el.offsetHeight; let x = e.clientX + 14, y = e.clientY + 14; if (x + w > innerWidth - 8) x = e.clientX - w - 14; if (y + h > innerHeight - 8) y = e.clientY - h - 14; this.el.style.left = x + "px"; this.el.style.top = y + "px"; },
  hide() { this.el?.classList.remove("on"); } };
document.addEventListener("mouseover", e => { const t = e.target.closest("[data-tip]"); if (t) tip.show(esc(t.dataset.tip), e); });
document.addEventListener("mouseout", e => { if (e.target.closest("[data-tip]")) tip.hide(); });

/* ------------------------------------------------------------ chart (SVG) */
const SVGNS = "http://www.w3.org/2000/svg";
function svgEl(tag, attrs = {}, parent) {
  const e = document.createElementNS(SVGNS, tag); let style = "";
  // CSS-Variablen funktionieren nicht in SVG-Präsentationsattributen -> als Inline-Style setzen (Theme-fähig)
  for (const [k, v] of Object.entries(attrs)) { if ((k === "fill" || k === "stroke") && String(v).startsWith("var(")) style += `${k}:${v};`; else e.setAttribute(k, v); }
  if (style) e.setAttribute("style", style);
  parent && parent.appendChild(e); return e;
}
function niceMax(v) { if (v <= 0) return 1; const p = Math.pow(10, Math.floor(Math.log10(v))); const n = v / p; const step = [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find(x => n <= x); return step * p; }
/** series: [{key,label,color,type:'line'|'area'|'bar'}], points: [{x, ...}] */
function chart({ points, series, height = 180, invert = false, yFmt = fmtN, xMode = "day", yMin = null, width = 800 }) {
  const wrap = document.createElement("div");
  const W = Math.max(300, Math.round(width)), H = height, m = { l: 44, r: 12, t: 10, b: 22 };
  const svg = svgEl("svg", { class: "chart", viewBox: `0 0 ${W} ${H}`, width: "100%", height: H });
  wrap.appendChild(svg);
  if (!points.length) { wrap.innerHTML = `<div class="empty">No data</div>`; return wrap; }
  const vals = series.flatMap(s => points.map(p => p[s.key]).filter(v => v !== null && v !== undefined));
  let lo = yMin ?? (invert ? Math.max(1, Math.floor(Math.min(...vals))) : 0), hi = invert ? Math.ceil(Math.max(...vals)) : niceMax(Math.max(...vals) * 1.05);
  if (hi === lo) hi = lo + 1;
  const iw = W - m.l - m.r, ih = H - m.t - m.b, n = points.length;
  const X = i => m.l + (n === 1 ? iw / 2 : i * iw / (n - 1));
  const Y = v => invert ? m.t + (v - lo) / (hi - lo) * ih : m.t + ih - (v - lo) / (hi - lo) * ih;
  const g = svgEl("g", { class: "grid" }, svg);
  for (let k = 0; k <= 4; k++) { const v = lo + (hi - lo) * k / 4; const y = Y(v); svgEl("line", { x1: m.l, x2: W - m.r, y1: y, y2: y }, g); const t = svgEl("text", { x: m.l - 6, y: y + 4, "text-anchor": "end" }, svg); t.textContent = yFmt(v); }
  const ticks = Math.max(2, Math.min(6, n, Math.floor(iw / 72))); for (let k = 0; k < ticks; k++) { const i = Math.round(k * (n - 1) / Math.max(1, ticks - 1)); const t = svgEl("text", { x: X(i), y: H - 6, "text-anchor": k === 0 ? "start" : k === ticks - 1 ? "end" : "middle" }, svg); const x = points[i].x; t.textContent = xMode === "month" ? x.slice(5, 7) + "/" + x.slice(2, 4) : fmtDate(x).slice(0, 6); }
  for (const s of series) {
    const pts = points.map((p, i) => [X(i), p[s.key] === null || p[s.key] === undefined ? null : Y(p[s.key])]);
    if (s.type === "bar") {
      const bw = Math.max(1.5, iw / n * 0.62);
      pts.forEach(([x, y]) => { if (y !== null) svgEl("rect", { x: x - bw / 2, y, width: bw, height: Math.max(0, Y(lo) - y), fill: s.color, rx: 1.5, opacity: .85 }, svg); });
    } else {
      const d = pts.filter(p => p[1] !== null).map((p, i) => `${i ? "L" : "M"}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join("");
      if (s.type === "area") svgEl("path", { d: d + `L${pts.at(-1)[0]},${Y(lo)}L${pts[0][0]},${Y(lo)}Z`, fill: s.color, opacity: .12 }, svg);
      svgEl("path", { d, fill: "none", stroke: s.color, "stroke-width": 1.8, "vector-effect": "non-scaling-stroke", "stroke-linejoin": "round" }, svg);
    }
  }
  const cross = svgEl("line", { class: "cross", y1: m.t, y2: m.t + ih, "stroke-dasharray": "3 3", opacity: 0, "vector-effect": "non-scaling-stroke" }, svg);
  const hit = svgEl("rect", { x: m.l, y: m.t, width: iw, height: ih, fill: "transparent" }, svg);
  hit.addEventListener("mousemove", e => {
    const r = svg.getBoundingClientRect(); const px = (e.clientX - r.left) / r.width * W;
    const i = Math.max(0, Math.min(n - 1, Math.round((px - m.l) / iw * (n - 1)))); const p = points[i];
    cross.setAttribute("x1", X(i)); cross.setAttribute("x2", X(i)); cross.setAttribute("opacity", 1);
    const lab = xMode === "week" ? "Week of " + fmtDate(p.x) : xMode === "month" ? p.x.slice(0, 7) : fmtDate(p.x);
    tip.show(`<b>${lab}</b><br>` + series.map(s => `<span style="color:${s.color}">●</span> ${esc(s.label)}: ${p[s.key] === null || p[s.key] === undefined ? "–" : (s.fmt || yFmt)(p[s.key])}`).join("<br>"), e);
  });
  hit.addEventListener("mouseleave", () => { cross.setAttribute("opacity", 0); tip.hide(); });
  return wrap;
}
function legend(series) { return `<div class="chart-legend">${series.map(s => `<span><i style="background:${s.color}"></i>${esc(s.label)}</span>`).join("")}</div>`; }
function chartInto(id, opts) { const el = document.getElementById(id); if (!el) return; el.innerHTML = ""; el.appendChild(chart({ ...opts, width: el.clientWidth || 800 })); el._chart = opts; }
function mount(id, node) { const el = document.getElementById(id); if (el) { el.innerHTML = ""; el.appendChild(node); } }

/* ------------------------------------------------------------ table component */
function table({ columns, rows, search = [], filters = [], pageSize = 15, onRow, sort = null, empty = "No rows", toolsExtra = "" }) {
  const st = { q: "", f: {}, sort: sort || { key: null, dir: -1 }, page: 0 };
  const root = document.createElement("div");
  root.innerHTML = `<div class="tbl-tools">${search.length ? `<input type="search" placeholder="Search…" aria-label="Search">` : ""}
    ${filters.map(f => `<select class="f" data-f="${f.key}" aria-label="${esc(f.label)}"><option value="">${esc(f.label)}: All</option>${f.options.map(o => `<option>${esc(o)}</option>`).join("")}</select>`).join("")}
    <span class="spacer"></span>${toolsExtra}<span class="mini count"></span></div>
    <div class="tbl-wrap"><table><thead><tr>${columns.map(c => `<th class="${c.num ? "num" : ""} ${c.sort === false ? "" : "sortable"}" data-k="${c.key}" ${c.tip ? `data-tip="${esc(c.tip)}"` : ""}>${esc(c.label)}<span class="arr"></span></th>`).join("")}</tr></thead><tbody></tbody></table></div>
    <div class="tbl-foot"><span class="info"></span><span class="row"><button class="btn prev">‹ Prev</button><button class="btn next">Next ›</button></span></div>`;
  const tbody = $("tbody", root);
  const getv = (r, c) => c.value ? c.value(r) : r[c.key];
  function filtered() {
    let out = rows;
    if (st.q) { const q = st.q.toLowerCase(); out = out.filter(r => search.some(k => String(r[k] ?? "").toLowerCase().includes(q))); }
    for (const [k, v] of Object.entries(st.f)) if (v) { const f = filters.find(x => x.key === k); out = out.filter(r => (f.match ? f.match(r, v) : String(r[k]) === v)); }
    if (st.sort.key) { const c = columns.find(c => c.key === st.sort.key); out = [...out].sort((a, b) => { const x = getv(a, c), y = getv(b, c); if (x === y) return 0; if (x === null || x === undefined) return 1; if (y === null || y === undefined) return -1; return (x > y ? 1 : -1) * st.sort.dir; }); }
    return out;
  }
  function render() {
    const all = filtered(); const pages = Math.max(1, Math.ceil(all.length / pageSize)); st.page = Math.min(st.page, pages - 1);
    const slice = all.slice(st.page * pageSize, (st.page + 1) * pageSize);
    tbody.innerHTML = slice.length ? slice.map((r, i) => `<tr class="${onRow ? "click" : ""}" data-i="${st.page * pageSize + i}">${columns.map(c => `<td class="${c.num ? "num" : ""}">${c.render ? c.render(r) : esc(getv(r, c) ?? "–")}</td>`).join("")}</tr>`).join("")
      : `<tr><td colspan="${columns.length}" class="empty">${esc(empty)}</td></tr>`;
    $(".info", root).textContent = all.length ? `${st.page * pageSize + 1}–${Math.min(all.length, (st.page + 1) * pageSize)} of ${all.length}` : "0 rows";
    $(".prev", root).disabled = st.page === 0; $(".next", root).disabled = st.page >= pages - 1;
    root.querySelectorAll("th").forEach(th => { const a = $(".arr", th); a.textContent = th.dataset.k === st.sort.key ? (st.sort.dir > 0 ? "▲" : "▼") : ""; });
    root._rows = all;
  }
  $("input[type=search]", root)?.addEventListener("input", e => { st.q = e.target.value; st.page = 0; render(); });
  root.querySelectorAll("select[data-f]").forEach(s => s.addEventListener("change", e => { st.f[s.dataset.f] = e.target.value; st.page = 0; render(); }));
  root.querySelectorAll("th.sortable").forEach(th => th.addEventListener("click", () => { const k = th.dataset.k; st.sort = { key: k, dir: st.sort.key === k ? -st.sort.dir : (columns.find(c => c.key === k).num ? -1 : 1) }; render(); }));
  $(".prev", root).addEventListener("click", () => { st.page--; render(); });
  $(".next", root).addEventListener("click", () => { st.page++; render(); });
  if (onRow) tbody.addEventListener("click", e => { const tr = e.target.closest("tr[data-i]"); if (tr && !e.target.closest("a")) onRow(root._rows[+tr.dataset.i]); });
  render();
  return root;
}
const qCols = (withPage = true) => [
  { key: "query", label: "Query", render: r => `<div class="q">${esc(r.query)}</div><div class="s">${esc(r.segment)} · ${esc(r.cluster)}</div>` },
  { key: "clicks", label: "Clicks", num: true, render: r => fmtN(r.clicks) },
  { key: "impressions", label: "Impressions", num: true, render: r => fmtN(r.impressions) },
  { key: "ctr", label: "CTR", num: true, render: r => fmtPct(r.ctr) },
  { key: "position", label: "Position", num: true, render: r => fmtD(r.position) },
  { key: "imp_change", label: "Δ Impr. (90d)", num: true, tip: "Impressionen letzte 90 Tage minus die 90 Tage davor", render: r => `<span class="${r.imp_change > 0 ? "up" : r.imp_change < 0 ? "down" : "flat"}">${r.imp_change > 0 ? "+" : ""}${fmtN(r.imp_change)}</span>` },
  ...(withPage ? [{ key: "page", label: "Landing page", render: r => `<span class="s">${esc(pagePath(r.page))}</span>${r.n_pages > 1 ? ` <span class="chip amber" data-tip="Query rankt mit ${r.n_pages} URLs">${r.n_pages} URLs</span>` : ""}` }] : []),
];
const segFilter = () => ({ key: "segment", label: "Segment", options: ["Strategic B2B", "Price", "B2C", "Brand", "Unknown"] });

/* ------------------------------------------------------------ pages */
const pages = {};

/* ------------------------------------------------------------ Overview: AI SEO Command Center
   Nur echte Daten: GSC (Tageswerte), GA4 (Funnel-Zeitraum), State-Dateien, Workflow-db, Research Log. Kein Fake-Live-Status:
   Animation nur, wenn ein Auftrag tatsächlich läuft (Workflow-db: research_retry/production/wordpress = running/preparing/publishing). */
function agentState() {
  const ws = Object.values(wfAll()).filter(w => decOf(w) === "active");
  const running = ws.filter(w => ["running"].includes(w.research_retry?.status) || ["running", "in_progress"].includes(w.production?.status) || ["preparing", "publishing"].includes(w.wordpress?.status));
  if (running.length) { const r = running[0]; const what = r.research_retry?.status === "running" ? "Researching" : r.wordpress?.status ? "WordPress" : "Producing";
    return { state: "researching", label: what === "Researching" ? "Researching" : what === "WordPress" ? "Working in WordPress" : "Producing draft", detail: `${r.opp_id || r._id || ""} · seit ${fmtDateTime(r.research_retry?.started_at || r.production?.started_at || r.wordpress?.started_at)}`, active: true }; }
  const att = attentionItems(), blocked = att.filter(x => x.level === "danger"), wait = att.filter(x => x.kind === "gate");
  if (wait.length) return { state: "waiting", label: "Waiting for Approval", detail: `${wait.length} Freigabe${wait.length > 1 ? "n" : ""} offen`, active: false };
  if (blocked.length) return { state: "blocked", label: "Blocked", detail: blocked[0].title, active: false };
  const last = lastRun();
  if (last && ageDays(last.at) <= 1) return { state: "completed", label: "Completed", detail: `${last.title} · ${fmtDateTime(last.at)}`, active: false };
  return { state: "idle", label: "Idle", detail: last ? `Letzter Lauf ${fmtDateTime(last.at)}` : "Kein Lauf protokolliert", active: false };
}
const lastRun = () => [...(S.d.research_log?.events || [])].filter(e => e.at && e.at_precision === "exact").sort((a, b) => b.at.localeCompare(a.at))[0] || null;
const orb = (st, big = false) => `<span class="orb orb-${st.state}${st.active ? " active" : ""}${big ? " big" : ""}" role="img" aria-label="Agent: ${esc(st.label)}"><i></i></span>`;
/** Requires your attention: priorisiert, jeder Eintrag führt direkt in die passende Ansicht */
function attentionItems() {
  const out = [], cards = wfCards().filter(c => !c.o.test);
  for (const c of cards) {
    const w = wfDoc(c.id), st = decOf(w);
    if (st === "on_hold" && holdDue(w)) out.push({ kind: "hold", level: "warning", ref: c.id, title: `Wiedervorlage fällig: ${c.o.name}`, detail: w.decision.reason || "On Hold", open: c.id, rank: 3 });
    if (st !== "active") continue;
    const col = wfCol(w), rs = resStatus(c.o), ready = !rs || RES_READY.includes(rs.state);
    if (col === "review" && ready && c.o.research) out.push({ kind: "gate", level: "warning", ref: c.id, title: `Gate 1 · ${c.o.name}`, detail: "Strategie freigeben, zurückstellen oder ablehnen", open: c.id, rank: 1 });
    if (col === "implement") out.push({ kind: "impl", level: "warning", ref: c.id, title: `Manuelle Umsetzung · ${c.o.name}`, detail: implOf(w)?.status === "not_implemented" ? "noch nicht umgesetzt – Drive-Dokument in Elementor übernehmen" : "Drive-Dokument in Elementor übernehmen und als umgesetzt markieren", open: c.id, rank: 1 });
    if (implOf(w)?.verification?.mismatch) out.push({ kind: "verify", level: "warning", ref: c.id, title: `Rückfrage zur Umsetzung · ${c.o.name}`, detail: implOf(w).verification.mismatch, open: c.id, rank: 1 });
    dueReviews(w).forEach(cp => out.push({ kind: "review", level: "warning", ref: c.id, title: `SEO-Review ${cp.label} fällig · ${c.o.name}`, detail: `auswertbar seit ${fmtDate(cp.data_ready)}`, open: c.id, rank: 3 }));
    (implOf(w)?.monitoring?.checkpoints || []).filter(cp => cp.result?.outcome === "negative").forEach(cp => out.push({ kind: "monitoring", level: "danger", ref: c.id, title: `Mögliche negative Entwicklung · ${c.o.name}`, detail: cp.result.message || cp.result.label, open: c.id, rank: 0 }));
    if (col === "draft") out.push({ kind: "gate", level: "warning", ref: c.id, title: `Gate 2 · Review ${c.o.name}`, detail: `Entwurf v${w.production?.version || 1} prüfen`, open: c.id, rank: 1 });
    if (w?.wordpress?.status === "qa_passed") out.push({ kind: "gate", level: "warning", ref: c.id, title: `Gate 3 · Publish ${c.o.name}`, detail: "WordPress-Draft visuell prüfen und freigeben", open: c.id, rank: 0 });
    if (["blocked", "failed"].includes(w?.research_retry?.status)) out.push({ kind: "research", level: "danger", ref: c.id, title: `Research blockiert · ${c.o.name}`, detail: w.research_retry.block_reason || (w.research_retry.blocked || []).map(b => b.component || b).join(", "), href: "#opp-" + c.id, rank: 2 });
    if (["blocked", "qa_failed", "publish_failed"].includes(w?.wordpress?.status)) out.push({ kind: "wordpress", level: "danger", ref: c.id, title: `WordPress · ${c.o.name}`, detail: (WP_LABEL[w.wordpress.status] || [w.wordpress.status])[0], open: c.id, rank: 2 });
    if (w?.production?.status === "blocked") out.push({ kind: "production", level: "danger", ref: c.id, title: `Produktion blockiert · ${c.o.name}`, detail: w.production.block_detail || BLOCK_TEXT[w.production.block_reason] || w.production.block_reason, open: c.id, rank: 2 });
  }
  const wp = S.d.sources.wordpress;
  (wp?.sandbox_test?.matrix || []).filter(([, v]) => /BLOCKED/.test(v)).slice(0, 2).forEach(([k, v]) => out.push({ kind: "wordpress", level: "danger", ref: "WordPress", title: `WordPress: ${k}`, detail: v, href: "#sources", rank: 4 }));
  if (wp?.trustindex_proposal?.manual_step && /wartet auf manuellen Schritt/.test(wp.trustindex_proposal.status)) out.push({ kind: "review", level: "warning", ref: "Trustindex", title: "Trustindex-Templates im Elementor-Editor anlegen", detail: "2 Minuten · danach erstellt der Agent die Kopie der Landingpage-Vorlage", href: "#sources", rank: 1 });
  if (wp?.s3_test && /ausstehend|Awaiting/.test(wp.s3_test.status + wp.s3_test.label)) out.push({ kind: "review", level: "warning", ref: "S3", title: "Sichtprüfung WordPress-Sandbox (Draft 6955)", detail: "Vorschau öffnen und Desktop/Tablet/Mobile prüfen", href: "#sources", rank: 3 });
  S.d.findings.filter(f => f.status === "open" && ["high", "critical"].includes(f.severity)).forEach(f => out.push({ kind: "finding", level: "danger", ref: f.id, title: f.title, detail: `Finding ${f.id} · ${f.category}`, href: "#findings", rank: 2 }));
  S.d.tasks.filter(t => t.state === "blocked").forEach(t => out.push({ kind: "task", level: "danger", ref: t.id, title: t.title, detail: t.blocked_reason || "", href: "#activity", rank: 5 }));
  return out.sort((a, b) => a.rank - b.rank);
}
function spark(vals, color = "var(--blue)", w = 120, h = 30) {
  const v = vals.filter(x => x !== null && x !== undefined); if (v.length < 2) return "";
  const mx = Math.max(...v), mn = Math.min(...v), r = mx - mn || 1, st = w / (vals.length - 1);
  const pts = vals.map((x, i) => `${(i * st).toFixed(1)},${(h - 3 - ((x - mn) / r) * (h - 6)).toFixed(1)}`).join(" ");
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true"><polyline points="${pts}" fill="none" stroke="${color}" stroke-width="1.6" vector-effect="non-scaling-stroke"/><polyline points="0,${h} ${pts} ${w},${h}" fill="${color}" opacity=".08" stroke="none"/></svg>`;
}
const kpi2 = ({ label, value, delta: dl = "", period, source, sparkline = "", tip = "", href = "" }) =>
  `<${href ? `a href="${href}"` : "div"} class="kpi2"${tip ? ` data-tip="${esc(tip)}"` : ""}><div class="kpi2-top"><span class="kpi2-l">${esc(label)}</span><span class="kpi2-src">${esc(source)}</span></div>
    <div class="kpi2-v">${value}</div><div class="kpi2-d">${dl || `<span class="flat">kein Vergleich</span>`}</div>${sparkline ? `<div class="kpi2-sp">${sparkline}</div>` : ""}<div class="kpi2-p">${esc(period)}</div></${href ? "a" : "div"}>`;
pages.overview = () => {
  const d = S.d, h = d.health, w = windowRows("28D"), cur = sumRows(w.cur), prev = sumRows(w.prev);
  const st = agentState(), att = attentionItems(), last = lastRun();
  const gates = att.filter(x => x.kind === "gate").length, crit = att.filter(x => x.level === "danger").length;
  const active = wfCards().filter(c => !c.o.test && decOf(wfDoc(c.id)) === "active");
  const openOpps = d.opportunities.filter(o => !["IGNORE", "MONITOR"].includes(o.type) && decOf(wfDoc(o.id)) === "active" && wfCol(wfDoc(o.id)) !== "live");
  const wsAll = wfCards().filter(c => !c.o.test).map(c => ({ c, w: wfDoc(c.id) }));
  const awaitingImpl = wsAll.filter(x => decOf(x.w) === "active" && wfCol(x.w) === "implement");
  const implemented = wsAll.filter(x => ["implemented", "partial"].includes(implOf(x.w)?.status));
  const monitoring = [...d.changes.filter(c => c.status === "monitoring"), ...implemented];
  const reviewsDue = implemented.reduce((n, x) => n + dueReviews(x.w).length, 0);
  const negatives = implemented.filter(x => (implOf(x.w).monitoring?.checkpoints || []).some(c => c.result?.outcome === "negative")).length + d.changes.filter(c => /negative/i.test(c.impact_assessment || "")).length;
  const resBlocked = d.opportunities.filter(o => (resStatus(o) && !RES_READY.includes(resStatus(o).state) && decOf(wfDoc(o.id)) === "active") || rrOf(o.id)?.status === "blocked");
  const orgLeads = d.ga4?.channels_window?.find(c => c.channel === "Organic Search"), fw = d.funnel?.window || [];
  const dser = k => w.cur.map(r => r[k]);
  const healthColor = { Healthy: "green", Attention: "amber", Critical: "red" }[h.status];
  const top = d.opportunities.filter(o => o.type !== "IGNORE" && decOf(wfDoc(o.id)) === "active")
    .sort((a, b) => ({ critical: 4, high: 3, medium: 2, low: 1 }[b.priority] - { critical: 4, high: 3, medium: 2, low: 1 }[a.priority]) || b.business_fit - a.business_fit).slice(0, 5);
  view().innerHTML = `
  <section class="cc-head" aria-label="Command Center">
    <div class="cc-id">${orb(st, true)}<div><div class="cc-over">SEO Command Center</div><h1>${esc(d.client.name)}</h1><div class="cc-sub">${esc(d.client.region)} · Agent: <b>${esc(st.label)}</b> <span class="mini">${esc(st.detail || "")}</span></div></div></div>
    <div class="cc-stats">
      <div class="cc-stat"><span>SEO-Zustand</span>${chip(h.status, healthColor, true)}</div>
      <div class="cc-stat"><span>Letzter Agent-Lauf</span><b>${last ? fmtDateTime(last.at) : "–"}</b><em>${esc(last?.title || "")}</em></div>
      <a class="cc-stat" href="#approvals"><span>Freigaben offen</span><b class="${gates ? "warn" : ""}">${gates}</b><em>Gate 1 · 2 · 3</em></a>
      <a class="cc-stat" href="#ov-attention"><span>Kritische Blocker</span><b class="${crit ? "bad" : ""}">${crit}</b><em>WordPress · Research · Findings</em></a>
    </div>
  </section>
  <div class="kpi2-grid mt">
    ${kpi2({ label: "Organic Clicks", value: fmtN(cur.clicks), delta: delta(cur.clicks, prev?.clicks), period: `${fmtDate(w.from)} – ${fmtDate(w.to)} vs. 28 Tage davor`, source: "GSC", sparkline: spark(dser("clicks"), "var(--green)"), href: "#performance" })}
    ${kpi2({ label: "Impressions", value: fmtN(cur.impressions), delta: delta(cur.impressions, prev?.impressions), period: `${fmtDate(w.from)} – ${fmtDate(w.to)} vs. 28 Tage davor`, source: "GSC", sparkline: spark(dser("impressions")), href: "#performance" })}
    ${kpi2({ label: "Ø Position", value: fmtD(cur.position), delta: delta(cur.position, prev?.position, { invert: true, abs: true, unit: "" }), period: "28 Tage · impressionsgewichtet über alle Queries", source: "GSC", sparkline: spark(dser("position"), "var(--violet)"), tip: "Durchschnitt über alle Suchanfragen, gewichtet nach Impressionen – kein Ranking einzelner Keywords. Niedriger = besser." })}
    ${kpi2({ label: "Leads aus Organic Search", value: orgLeads ? fmtN(orgLeads.leads) : "–", delta: orgLeads ? `<span class="flat">${fmtN(orgLeads.lead_form)} Formular · ${fmtN(orgLeads.lead_contact)} Kontakt</span>` : "", period: fw.length ? `${fmtDate(fw[0])} – ${fmtDate(fw[1])} · kein Vorperiodenvergleich` : "GA4", source: "GA4", tip: "Key Events kontakt_form_send (Formular) und tel_klick u. a. (Kontakt) in Sitzungen aus Organic Search. Keine Tageswerte je Kanal → keine Sparkline.", href: "#funnel" })}
    ${kpi2({ label: "Opportunities offen", value: fmtN(openOpps.length), delta: `<span class="flat">${d.opportunities.filter(o => decOf(wfDoc(o.id)) === "on_hold").length} On Hold · ${d.opportunities.filter(o => decOf(wfDoc(o.id)) === "rejected").length} Rejected</span>`, period: "aktive Pipeline (ohne Monitor/Ignore)", source: "State", href: "#opportunities" })}
    ${kpi2({ label: "Freigaben offen", value: fmtN(gates), delta: gates ? `<span class="down">wartet auf dich</span>` : `<span class="up">nichts offen</span>`, period: "Gate 1 · Gate 2 · Gate 3", source: "Workflow", href: "#approvals" })}
    ${kpi2({ label: "Awaiting Manual Implementation", value: fmtN(awaitingImpl.length), delta: awaitingImpl.length ? `<span class="down">${awaitingImpl.map(x => esc(x.c.id)).join(", ")}</span>` : `<span class="flat">nichts offen</span>`, period: "OPTIMIZE · Drive-Dokument fertig, Umsetzung in Elementor", source: "Workflow", href: "#approvals" })}
    ${kpi2({ label: "Umgesetzte Optimierungen", value: fmtN(implemented.length), delta: implemented.length ? `<span class="flat">${implemented.filter(x => implOf(x.w).status === "partial").length} teilweise</span>` : "", period: "manuell umgesetzt (deine Bestätigung)", source: "Workflow", href: "#approvals" })}
    ${kpi2({ label: "Changes im Monitoring", value: fmtN(monitoring.length), delta: `<span class="flat">${d.changes.filter(c => c.status === "monitoring").length} Change Log · ${implemented.length} Optimierungen</span>`, period: "T+14 … T+90 (180 optional) ab tatsächlichem Datum", source: "Change Log", href: "#changes" })}
    ${kpi2({ label: "Fällige SEO-Reviews · Warnungen", value: `${fmtN(reviewsDue)} · ${fmtN(negatives)}`, delta: negatives ? `<span class="down">mögliche negative Entwicklung</span>` : reviewsDue ? `<span class="down">Review fällig</span>` : `<span class="up">keine</span>`, period: "Checkpoint auswertbar (inkl. GSC-Verzögerung) · negative Signale", source: "Monitoring", href: "#ov-attention" })}
    ${kpi2({ label: "Research blockiert / offen", value: fmtN(resBlocked.length), delta: resBlocked.length ? `<span class="down">${resBlocked.map(o => esc(o.id)).join(", ")}</span>` : `<span class="up">alles vollständig</span>`, period: "aktive Opportunities ohne vollständige Research", source: "Research", href: "#opportunities" })}
  </div>
  <div class="grid ov-main mt">
    <div class="card" id="ov-attention"><div class="card-h"><div><h2>Requires your attention</h2><div class="hint">priorisiert · direkt zur Entscheidung</div></div><span class="mini">${att.length}</span></div>
      <div class="att2">${att.length ? att.slice(0, 9).map(x => `<a class="att2-i lv-${x.level}" ${x.open ? `href="#approvals" data-open-card="${esc(x.open)}"` : `href="${esc(x.href)}"`}><span class="att2-k">${esc({ gate: "Freigabe", impl: "Umsetzung", verify: "Rückfrage", monitoring: "Monitoring", research: "Research", wordpress: "WordPress", production: "Produktion", finding: "Finding", task: "Aufgabe", hold: "Wiedervorlage", review: "Sichtprüfung" }[x.kind] || x.kind)}</span><span class="att2-t">${esc(x.title)}</span><span class="att2-d">${esc(x.detail || "")}</span><span class="att2-go" aria-hidden="true">→</span></a>`).join("") : `<div class="empty">Nichts wartet auf dich.</div>`}</div></div>
    <div class="card" id="ov-agent"><div class="card-h"><div class="row">${orb(st)}<div><h2>Agent Activity</h2><div class="hint">${esc(st.label)}${st.active ? "" : " · kein laufender Auftrag"}</div></div></div><a href="#activity" class="mini">Alle →</a></div>
      <div class="card-b">${agentLanes()}</div></div>
  </div>
  <div class="card mt" id="ov-perf"><div class="card-h"><div><h2>SEO Performance</h2><div class="hint">Google Search Console · ${S.range === "16M" ? "alle verfügbaren Daten" : "Zeitraum " + S.range} · ${modeFor(S.range) === "week" ? "wöchentlich" : modeFor(S.range) === "month" ? "monatlich" : "täglich"} · Klicks und Impressionen mit eigenen Skalen</div></div>
    <div class="row">${legend([{ label: "Clicks", color: "var(--c3)" }, { label: "Impressions", color: "var(--c1)" }])}${rangeSel("range")}</div></div>
    <div class="card-b"><div id="ch-clicks"></div><div id="ch-imp" style="margin-top:6px"></div></div></div>
  <div class="grid g2 mt">
    <div class="card" id="ov-top"><div class="card-h"><div><h2>Top Opportunities</h2><div class="hint">aktive Pipeline · nach Priorität und Business Fit</div></div><a href="#opportunities" class="mini">Alle →</a></div>
      <div class="topo">${top.map(topOpp).join("") || `<div class="empty">Keine aktiven Opportunities.</div>`}</div></div>
    <div class="card" id="ov-changes"><div class="card-h"><div><h2>Changes &amp; Impact</h2><div class="hint">Änderungen auf der Zeitachse der Impressionen · keine kausale Zuordnung</div></div><a href="#changes" class="mini">Details →</a></div>
      <div class="card-b">${changesTimeline()}</div></div>
  </div>
  ${freshPanel()}`;
  drawPerf(S.range, "range", "ch-clicks", "ch-imp");
  view().querySelectorAll("[data-open-card]").forEach(a => a.addEventListener("click", e => { e.preventDefault(); WF_PENDING_OPEN = a.dataset.openCard; go("approvals"); }));
};
function agentLanes() {
  const ws = Object.values(wfAll()).filter(w => !w.test);
  const ev = [...(S.d.research_log?.events || [])].filter(e => e.at).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 3);
  const waiting = ws.filter(w => decOf(w) === "active" && (w.production?.status === "waiting" || w.research_retry?.status === "queued" || ["queued", "publish_queued"].includes(w.wordpress?.status)))
    .map(w => ({ t: w.title || w.opp_id, d: w.research_retry?.status === "queued" ? "Research eingeplant" : w.wordpress?.status ? (WP_LABEL[w.wordpress.status] || [w.wordpress.status])[0] : "Produktion freigegeben – wartet auf Agentenlauf" }));
  const blocked = [...ws.filter(w => decOf(w) === "active" && (w.production?.status === "blocked" || w.research_retry?.status === "blocked" || w.wordpress?.status === "blocked")).map(w => ({ t: w.title || w.opp_id, d: w.production?.block_reason || w.research_retry?.block_reason || w.wordpress?.block_reason || "blockiert" })),
    ...S.d.tasks.filter(t => t.state === "blocked").map(t => ({ t: t.title, d: t.blocked_reason || "" })),
    ...S.d.findings.filter(f => f.status === "open" && f.severity === "high" && f.category === "Integration").map(f => ({ t: f.title, d: f.id }))];
  const next = S.d.tasks.filter(t => t.state === "planned").slice(0, 3).map(t => ({ t: t.title, d: t.detail || "" }));
  const lane = (title, items, cls, empty) => `<div class="lane ${cls}"><div class="lane-h">${esc(title)} <span class="tab-n">${items.length}</span></div>${items.length ? items.slice(0, 4).map(x => `<div class="lane-i"><div class="lane-t">${esc(x.t)}</div><div class="lane-d">${esc(x.d)}</div></div>`).join("") : `<div class="lane-e">${esc(empty)}</div>`}</div>`;
  return `<div class="lanes">${lane("Zuletzt abgeschlossen", ev.map(e => ({ t: e.title, d: `${fmtDateTime(e.at)}${e.found ? " · " + e.found.slice(0, 90) + (e.found.length > 90 ? "…" : "") : ""}` })), "l-done", "–")}
    ${lane("Wartet", waiting, "l-wait", "Kein eingeplanter Auftrag")}${lane("Blockiert", blocked, "l-block", "Nichts blockiert")}${lane("Nächste Schritte", next, "l-next", "–")}</div>`;
}
function topOpp(o) {
  const w = wfDoc(o.id), col = ["CREATE", "OPTIMIZE", "MERGE"].includes(o.type) ? wfCol(w) : null;
  const q = o.gsc?.queries?.find(x => x.query === o.primary_keyword && !x.missing) || o.gsc?.queries?.find(x => !x.missing);
  const sv = o.semrush?.keywords?.find(k => k.status === "ok");
  const next = col ? wfLabel(w)[0] : o.next_step;
  return `<a class="topo-i" href="#opp-${esc(o.id)}"><div class="topo-h"><span class="wf-id">${esc(o.id)}</span>${typeChip(o.type)}${prioChip(o.priority)}<span class="topo-n">${esc(o.name)}</span></div>
    <div class="topo-m"><div><span>Business Impact</span><div class="bar"><i style="width:${(o.business_fit || 0) * 10}%"></i></div><b>${esc(o.business_fit)}/10</b></div>
      <div><span>SEO Opportunity</span><b>${o.gsc?.cluster_total ? fmtN(o.gsc.cluster_total.impressions) + " Impr." : "–"}</b><em>${sv ? "Semrush " + fmtN(sv.volume) + "/Mon." : "Semrush n. gemessen"}</em></div>
      <div><span>Aktuelle Position</span><b>${q ? fmtD(q.position) : "–"}</b><em>${q ? esc(q.query) : "keine GSC-Query"}</em></div>
      <div><span>Research</span>${resChip(o) || `<em>–</em>`}</div></div>
    <div class="topo-next"><span>Nächster Schritt</span> ${esc(next || "–")}</div></a>`;
}
function changesTimeline() {
  const daily = S.d.gsc.daily.slice(-150), ch = S.d.changes;
  if (!daily.length) return `<div class="empty">Keine GSC-Daten.</div>`;
  const W = 600, H = 120, mx = Math.max(...daily.map(r => r.impressions)) || 1, st = W / (daily.length - 1);
  const pts = daily.map((r, i) => `${(i * st).toFixed(1)},${(H - 4 - r.impressions / mx * (H - 16)).toFixed(1)}`).join(" ");
  const idx = dt => { const i = daily.findIndex(r => r.date >= dt); return i >= 0 ? i : dt > daily.at(-1).date ? daily.length - 1 : -1; };
  const marks = ch.map(c => ({ c, i: idx(c.date), after: c.date > daily.at(-1).date })).filter(x => x.i >= 0);
  const svg = `<svg class="ctl" viewBox="0 0 ${W} ${H + 14}" role="img" aria-label="Impressionen der letzten ${daily.length} Tage mit ${marks.length} Änderungsmarkierungen">
    <polyline points="0,${H} ${pts} ${W},${H}" fill="var(--blue)" opacity=".08"/><polyline points="${pts}" fill="none" stroke="var(--blue)" stroke-width="1.4"/>
    ${marks.map(({ c, i, after }) => `<g><line x1="${i * st - (after ? 4 : 0)}" x2="${i * st - (after ? 4 : 0)}" y1="4" y2="${H}" class="ctl-m"/><circle cx="${i * st - (after ? 6 : 0)}" cy="8" r="5" class="ctl-c${after ? " after" : ""}"><title>${esc(`${fmtDate(c.date)} · ${c.title} (${c.url})${after ? " – nach dem GSC-Datenstand, Wirkung noch nicht messbar" : ""}`)}</title></circle></g>`).join("")}
    <text x="0" y="${H + 12}" class="ctl-x">${fmtDate(daily[0].date)}</text><text x="${W}" y="${H + 12}" class="ctl-x" text-anchor="end">${fmtDate(daily.at(-1).date)}</text></svg>`;
  return `${svg}<div class="ctl-list">${ch.length ? ch.slice().sort((a, b) => b.date.localeCompare(a.date)).map(c => { const done = (c.checkpoints || []).filter(x => x.status === "done").length, all = (c.checkpoints || []).length;
    return `<div class="ctl-i"><div class="ctl-d">${fmtDate(c.date)}</div><div><div class="ctl-t">${esc(c.title)}</div><div class="s">${esc(c.url)} · ${chip(c.status === "monitoring" ? "Monitoring" : c.status, c.status === "monitoring" ? "amber" : "", true)} · Checkpoints ${done}/${all}</div>
      <div class="s">Messbar bisher: ${esc(c.impact_assessment || "noch keine Bewertung")}${c.date > daily.at(-1).date ? ` · Änderung nach GSC-Datenstand (${fmtDate(daily.at(-1).date)})` : ""}</div></div></div>`; }).join("") : `<div class="empty">Noch keine Änderungen protokolliert.</div>`}</div>`;
}
const kpi = (label, val, dl, t = "") => `<div class="card kpi"><div class="k-label"><span ${t ? `data-tip="${esc(t)}"` : ""}>${esc(label)}${t ? " ⓘ" : ""}</span></div><div class="k-val">${val}</div><div class="k-delta">${dl}</div></div>`;
function attItem(a) {
  const href = a.kind === "opportunity" ? "#opp-" + a.ref : a.kind === "task" ? "#activity" : a.kind === "approval" ? "#approvals" : a.kind === "change" ? "#changes" : "#market";
  return `<div class="att-item"><div class="att-bar ${a.level}"></div><div><div class="att-title"><a href="${href}">${esc(a.title)}</a> <span class="mini">${esc(a.ref)}</span></div><div class="att-detail">${esc(a.detail || "")}</div></div><div>${statusChip(a.status)}</div></div>`;
}
const STATE = { completed: ["Completed", "green"], planned: ["Planned", "blue"], blocked: ["Blocked", "red"], monitoring: ["Monitoring", "amber"], waiting_for_approval: ["Waiting for approval", "amber"], needs_review: ["Needs review", "amber"] };
function actItem(t) {
  const [l, c] = STATE[t.state] || [t.state, ""];
  const extra = t.state === "blocked" ? `Reason: ${t.blocked_reason}` : t.next_check ? `Next check: ${fmtDate(t.next_check)}` : t.detail;
  return `<div class="act-item"><div>${chip(l, c, true)}</div><div><div class="t">${esc(t.title)}</div><div class="d">${esc(extra || "")}${t.state === "completed" ? ` · ${fmtDate(t.date)}` : ""}</div></div></div>`;
}
const rangeSel = which => `<div class="seg" data-range="${which}">${Object.keys(RANGES).map(r => `<button class="${S[which] === r ? "on" : ""}" data-r="${r}">${r}</button>`).join("")}</div>`;
document.addEventListener("click", e => {
  const b = e.target.closest(".seg[data-range] button"); if (!b) return;
  const which = b.parentElement.dataset.range; S[which] = b.dataset.r; route(true);
});
function drawPerf(range, _which, idClicks, idImp, idPos, hc = 120) {
  const w = windowRows(range), mode = modeFor(range), pts = bucket(w.cur, mode);
  chartInto(idClicks, { points: pts, series: [{ key: "clicks", label: "Clicks", color: "var(--c3)", type: "bar" }], height: hc, xMode: mode });
  chartInto(idImp, { points: pts, series: [{ key: "impressions", label: "Impressions", color: "var(--c1)", type: "area" }], height: 160, xMode: mode });
  if (idPos) chartInto(idPos, { points: pts, series: [{ key: "position", label: "Avg. position", color: "var(--violet)", type: "line", fmt: v => fmtD(v) }], height: 160, invert: true, xMode: mode, yFmt: v => fmtD(v, 0) });
}
const SEGC = { "Strategic B2B": "var(--seg-b2b)", "Price": "var(--seg-price)", "B2C": "var(--seg-b2c)", "Unknown": "var(--seg-unknown)", "Brand": "var(--seg-brand)" };
const segSeries = () => ["Strategic B2B", "Price", "B2C", "Unknown"].map(s => ({ key: s, label: s, color: SEGC[s], type: "line" }));
function drawSeg(id) {
  const sm = S.d.gsc.segments_monthly; const months = [...new Set(Object.values(sm).flatMap(v => v.map(x => x.month)))].sort();
  const pts = months.map(m => { const p = { x: m + "-01" }; for (const s of Object.keys(sm)) p[s] = sm[s].find(x => x.month === m)?.impressions ?? 0; return p; });
  chartInto(id, { points: pts, series: segSeries(), height: 190, xMode: "month" });
}

pages.performance = () => {
  const d = S.d, r = S.perfRange, w = windowRows(r), cur = sumRows(w.cur), prev = sumRows(w.prev);
  const st = d.gsc.segment_totals;
  view().innerHTML = `
  <div class="page-head"><div><h1>Performance</h1><div class="sub">Google Search Console · ${fmtDate(w.from)} – ${fmtDate(w.to)}${w.prev ? " · compared with the previous period of equal length" : " · no previous period available"}</div></div>${rangeSel("perfRange")}</div>
  <div class="kpis k4">
    ${kpi("Clicks", fmtN(cur.clicks), delta(cur.clicks, prev?.clicks))}
    ${kpi("Impressions", fmtN(cur.impressions), delta(cur.impressions, prev?.impressions))}
    ${kpi("CTR", fmtPct(cur.ctr), prev ? delta(cur.ctr * 100, prev.ctr * 100, { abs: true, unit: "pp" }) : delta(null, null))}
    ${kpi("Avg. Position", fmtD(cur.position), delta(cur.position, prev?.position, { invert: true, abs: true, unit: "" }), "Impressions-gewichtet; niedriger = besser")}
  </div>
  <div class="grid g3">
    <div class="card"><div class="card-h"><h2>Clicks</h2></div><div class="card-b" id="p-clicks"></div></div>
    <div class="card"><div class="card-h"><h2>Impressions</h2></div><div class="card-b" id="p-imp"></div></div>
    <div class="card"><div class="card-h"><h2>Average position</h2><span class="hint">inverted axis</span></div><div class="card-b" id="p-pos"></div></div>
  </div>
  <div class="grid g-main mt">
    <div class="card"><div class="card-h"><div><h2>Business segments</h2><div class="hint">16 months, query level. Δ = last 90 days vs. 90 days before.</div></div></div>
      <div class="card-b flush"><div class="tbl-wrap"><table><thead><tr><th>Segment</th><th class="num">Queries</th><th class="num">Clicks</th><th class="num">Impressions</th><th class="num">Avg. pos.</th><th class="num">Impr. 90d</th><th class="num">Δ vs prev. 90d</th></tr></thead><tbody>
      ${Object.entries(st).map(([k, v]) => k === "Brand" && !v.queries ? `<tr><td>${chip(k, "", false).replace("chip", "chip outline")}</td><td colspan="6" class="s">Not measurable – brand queries are anonymized by Google (see note below)</td></tr>` : `<tr><td>${chip(k, "", false).replace("chip", "chip outline")}</td><td class="num">${fmtN(v.queries)}</td><td class="num">${fmtN(v.clicks)}</td><td class="num">${fmtN(v.impressions)}</td><td class="num">${fmtD(v.position)}</td><td class="num">${fmtN(v.imp_90d)}</td><td class="num">${delta(v.imp_90d, v.imp_prev90d)}</td></tr>`).join("")}
      </tbody></table></div><div class="card-b mini" style="padding-top:10px">${esc(d.client.segments_note)} Brand-Suchen sind von Google anonymisiert (nur ${fmtN(d.gsc.queries.reduce((a, q) => a + q.clicks, 0))} von ${fmtN(d.gsc.daily.reduce((a, q) => a + q.clicks, 0))} Klicks sind einer Query zugeordnet) – Brand ist daher <b>nicht messbar</b>, nicht „0“.</div></div></div>
    <div class="card"><div class="card-h"><h2>Devices & countries</h2><span class="hint">16 months</span></div><div class="card-b flush">
      <table><thead><tr><th>Device</th><th class="num">Clicks</th><th class="num">Impressions</th><th class="num">Share</th></tr></thead><tbody>
      ${(() => { const t = d.gsc.devices.reduce((a, x) => a + x.impressions, 0); return d.gsc.devices.map(x => `<tr><td>${esc(x.device)}</td><td class="num">${fmtN(x.clicks)}</td><td class="num">${fmtN(x.impressions)}</td><td class="num">${fmtD(x.impressions / t * 100)} %</td></tr>`).join(""); })()}
      </tbody></table>
      <table class="mt"><thead><tr><th>Country</th><th class="num">Clicks</th><th class="num">Impressions</th></tr></thead><tbody>
      ${d.gsc.countries.slice(0, 5).map(x => `<tr><td>${esc(x.country.toUpperCase())}</td><td class="num">${fmtN(x.clicks)}</td><td class="num">${fmtN(x.impressions)}</td></tr>`).join("")}
      </tbody></table></div></div>
  </div>
  <div class="card mt"><div class="tabs" id="ptabs">${["Queries", "Pages", "Query × Page", "Winners", "Losers", "Quick Wins", "Cannibalization"].map(t => `<button data-t="${t}" class="${(S.ui.ptab || "Queries") === t ? "on" : ""}">${t}</button>`).join("")}</div><div id="ptab-body"></div></div>`;
  drawPerf(r, "perfRange", "p-clicks", "p-imp", "p-pos", 160);
  $("#ptabs").addEventListener("click", e => { const b = e.target.closest("button"); if (!b) return; S.ui.ptab = b.dataset.t; $("#ptabs").querySelectorAll("button").forEach(x => x.classList.toggle("on", x === b)); renderPTab(); });
  renderPTab();
};
function renderPTab() {
  const g = S.d.gsc, t = S.ui.ptab || "Queries"; let node;
  if (t === "Queries") node = table({ rows: g.queries, columns: qCols(), search: ["query", "page"], filters: [segFilter(), { key: "pos", label: "Position", options: ["1–3", "4–10", "11–20", "21–50", ">50"], match: (r, v) => ({ "1–3": r.position <= 3.5, "4–10": r.position > 3.5 && r.position <= 10.5, "11–20": r.position > 10.5 && r.position <= 20.5, "21–50": r.position > 20.5 && r.position <= 50.5, ">50": r.position > 50.5 }[v]) }] });
  if (t === "Pages") node = table({ rows: g.pages.filter(p => !p.page.includes("?")), search: ["page", "title"], columns: [
    { key: "page", label: "Page", render: p => `<div class="q">${esc(p.page)}</div><div class="s">${esc(p.title || "Not in inventory")}</div>` },
    { key: "clicks", label: "Clicks", num: true, render: p => fmtN(p.clicks) }, { key: "impressions", label: "Impressions", num: true, render: p => fmtN(p.impressions) },
    { key: "ctr", label: "CTR", num: true, render: p => fmtPct(p.ctr) }, { key: "position", label: "Position", num: true, render: p => fmtD(p.position) },
    { key: "imp_change_pct", label: "Δ Impr. (90d)", num: true, render: p => delta(p.imp_90d, p.imp_prev90d) },
    { key: "inlinks", label: "Content inlinks", num: true, render: p => p.inlinks ?? "–" }, { key: "modified", label: "Last modified", render: p => fmtDate(p.modified) }] });
  if (t === "Query × Page") node = table({ rows: g.query_page, search: ["query", "page"], filters: [segFilter()], columns: [
    { key: "query", label: "Query", render: r => `<div class="q">${esc(r.query)}</div><div class="s">${esc(r.segment)}</div>` }, { key: "page", label: "Page", render: r => `<span class="s">${esc(r.page)}</span>` },
    { key: "clicks", label: "Clicks", num: true, render: r => fmtN(r.clicks) }, { key: "impressions", label: "Impressions", num: true, render: r => fmtN(r.impressions) },
    { key: "ctr", label: "CTR", num: true, render: r => fmtPct(r.ctr) }, { key: "position", label: "Position", num: true, render: r => fmtD(r.position) }] });
  if (t === "Winners" || t === "Losers") node = table({ rows: t === "Winners" ? g.winners : g.losers, columns: qCols(), search: ["query"], filters: [segFilter()], sort: { key: "imp_change", dir: t === "Winners" ? -1 : 1 } });
  if (t === "Quick Wins") node = table({ rows: g.quickwins, search: ["query"], filters: [segFilter()], sort: null, toolsExtra: `<span class="mini" data-tip="Position 4–20, ≥ 50 Impressionen; sortiert nach Business-Priorität laut Profil, dann Impressionen">Pos. 4–20 · ≥50 impr. · sorted by business priority ⓘ</span>`,
    columns: [{ key: "business_priority", label: "Biz prio", num: true, render: r => r.business_priority ? r.business_priority + "/10" : "–" }, ...qCols()] });
  if (t === "Cannibalization") node = table({ rows: g.cannibalization, search: ["query"], filters: [segFilter()], columns: [
    { key: "query", label: "Query", render: r => `<div class="q">${esc(r.query)}</div><div class="s">${esc(r.segment)}</div>` },
    { key: "total_impressions", label: "Impressions", num: true, render: r => fmtN(r.total_impressions) },
    { key: "pages", label: "Competing pages", sort: false, render: r => r.pages.map(p => `<div class="s">${esc(p.page)} · ${fmtN(p.impressions)} impr. · pos ${fmtD(p.position)}</div>`).join("") }] });
  mount("ptab-body", node);
}

pages.opportunities = () => {
  const d = S.d, types = ["All", "CREATE", "OPTIMIZE", "MERGE", "MONITOR", "IGNORE"], cur = S.ui.otype || "All", dsel = S.ui.odec || "active";
  const dOf = o => decOf(wfDoc(o.id));
  const rank = { active: 0, on_hold: 1, rejected: 2 };
  const rows = d.opportunities.filter(o => (cur === "All" || o.type === cur) && (dsel === "all" || dOf(o) === dsel)).sort((a, b) => rank[dOf(a)] - rank[dOf(b)]);
  const dn = k => d.opportunities.filter(o => k === "all" || dOf(o) === k).length;
  const cnt = t => t === "All" ? d.opportunities.length : d.opportunities.filter(o => o.type === t).length;
  view().innerHTML = `<div class="page-head"><div><h1>Opportunities</h1><div class="sub">Source of truth: state/opportunities.json · metrics joined from GSC, Semrush cache and website inventory at build time</div></div>
    <div class="seg" id="otype">${types.map(t => `<button data-t="${t}" class="${cur === t ? "on" : ""}">${t} <span class="mini">${cnt(t)}</span></button>`).join("")}</div></div>
    <div class="tabs" role="tablist" id="odec">${[["active", "Active"], ["on_hold", "On Hold"], ["rejected", "Rejected"], ["all", "Alle"]].map(([k, l]) => `<button role="tab" data-d="${k}" aria-selected="${dsel === k}" class="${dsel === k ? "on" : ""}">${l} <span class="tab-n">${dn(k)}</span></button>`).join("")}</div>
    <div class="card mt" id="opp-table"></div>`;
  $("#otype").addEventListener("click", e => { const b = e.target.closest("button"); if (b) { S.ui.otype = b.dataset.t; route(true); } });
  $("#odec").addEventListener("click", e => { const b = e.target.closest("[data-d]"); if (b) { S.ui.odec = b.dataset.d; route(true); } });
  const sv = o => { const k = o.semrush.keywords.find(k => k.status === "ok"); return k ? k.volume : null; };
  mount("opp-table", table({ rows, pageSize: 20, onRow: o => go("opp-" + o.id), search: ["name", "primary_keyword", "id"],
    filters: [{ key: "priority", label: "Priority", options: ["critical", "high", "medium", "low"] }, { key: "status", label: "Status", options: [...new Set(d.opportunities.map(o => o.status))] },
      { key: "confidence", label: "Confidence", options: ["high", "medium", "low"] }, { key: "fit", label: "Business fit", options: ["8–10", "5–7", "0–4"], match: (o, v) => ({ "8–10": o.business_fit >= 8, "5–7": o.business_fit >= 5 && o.business_fit < 8, "0–4": o.business_fit < 5 }[v]) }],
    columns: [
      { key: "name", label: "Opportunity", render: o => `<div class="q">${esc(o.name)} ${dOf(o) !== "active" ? chip(...DECISION[dOf(o)], true) : ""}</div><div class="s">${esc(o.id)} · ${esc(o.recommendation.length > 90 ? o.recommendation.slice(0, 90).replace(/\s+\S*$/, "") + " …" : o.recommendation)}</div>` },
      { key: "type", label: "Type", render: o => typeChip(o.type) },
      { key: "priority", label: "Priority", value: o => ({ critical: 4, high: 3, medium: 2, low: 1 }[o.priority]), render: o => prioChip(o.priority) },
      { key: "status", label: "Status", render: o => statusChip(o.status) },
      { key: "business_fit", label: "Fit", num: true, render: o => o.business_fit + "/10" },
      { key: "confidence", label: "Conf.", value: o => ({ high: 3, medium: 2, low: 1 }[o.confidence]), render: o => esc({ high: "High", medium: "Medium", low: "Low" }[o.confidence]) },
      { key: "primary_keyword", label: "Primary keyword / cluster", render: o => `<div>${esc(o.primary_keyword)}</div><div class="s">${esc(o.gsc_cluster)}</div>` },
      { key: "gsc_imp", label: "GSC cluster impr.", num: true, value: o => o.gsc.cluster_total?.impressions ?? null, tip: "Impressionen aller Queries des Clusters, 16 Monate", render: o => fmtN(o.gsc.cluster_total?.impressions) },
      { key: "sem_vol", label: "Semrush vol.", num: true, value: sv, tip: "Suchvolumen des ersten gemessenen Keywords (DE)", render: o => sv(o) === null ? `<span class="s">Not measured</span>` : fmtN(sv(o)) },
      { key: "cur_pos", label: "GSC pos.", num: true, value: o => o.gsc.queries.find(q => !q.missing)?.position ?? null, tip: "Position der Primary-Query (16 Monate)", render: o => { const q = o.gsc.queries.find(q => q.query === o.primary_keyword) || o.gsc.queries.find(q => !q.missing); return q && !q.missing ? fmtD(q.position) : "–"; } },
      { key: "leads", label: "Leads (Cluster)", num: true, tip: "Leads/Contacts auf den Haupt-Landingpages des Clusters, 16 Monate (GA4); darunter Funnel-Intent-Sitzungen", value: o => { const f = S.d.funnel?.clusters.find(c => c.cluster === o.gsc_cluster); return f ? leadsOf(f.engagement) : null; }, render: o => { const f = S.d.funnel?.clusters.find(c => c.cluster === o.gsc_cluster); return f ? `${fmtN(leadsOf(f.engagement))}<div class="s">Intent ${fmtN(f.engagement.micro_sessions)}</div>` : "–"; } },
      { key: "existing_page", label: "Existing page", render: o => o.existing_page ? `<span class="s">${esc(o.existing_page)}</span>` : `<span class="chip blue">New page</span>` },
    ] }));
};

pages.opportunity = id => {
  const o = S.d.opportunities.find(x => x.id === id);
  if (!o) { view().innerHTML = `<a class="back" href="#opportunities">← Opportunities</a><div class="card empty">Opportunity ${esc(id)} not found.</div>`; return; }
  const p = o.page_info, inv = o.investigation;
  view().innerHTML = `<a class="back" href="#opportunities">← Opportunities</a>
  <div class="page-head"><div><div class="detail-head"><h1>${esc(o.name)}</h1>${typeChip(o.type)}${prioChip(o.priority)}${confChip(o.confidence)}${statusChip(o.status)}${o.freeze ? chip("Change freeze", "amber", true) : ""}</div>
    <div class="sub">${esc(o.id)} · Business fit ${o.business_fit}/10 · Primary keyword „${esc(o.primary_keyword)}“</div></div>
    ${["CREATE", "OPTIMIZE", "MERGE"].includes(o.type) ? `<button class="btn" data-gate1="${esc(o.id)}">Entscheiden: Approve · On Hold · Reject</button>` : ""}</div>
  ${decOf(wfDoc(o.id)) !== "active" ? `<div class="callout ${decOf(wfDoc(o.id)) === "rejected" ? "red" : "amber"} mt" id="opp-decision">${chip(...DECISION[decOf(wfDoc(o.id))], true)} <b>${decOf(wfDoc(o.id)) === "on_hold" ? "Zurückgestellt" : "Abgelehnt"}</b> am ${fmtDateTime(wfDoc(o.id).decision.at)}${wfDoc(o.id).decision.reason ? ` · „${esc(wfDoc(o.id).decision.reason)}“` : ""} – keine automatische Weiterverarbeitung. <a href="#approvals" data-gate1="${esc(o.id)}">Im Workflow reaktivieren →</a></div>` : ""}
  ${implCard(o)}
  ${o.architecture ? `<div class="card mt" id="arch-card"><div class="card-b">${archMap(o)}</div></div>` : ""}
  ${resStatus(o) ? `${researchBanner(o)}<div class="card mt" id="g1-brief"><div class="card-h"><div><h2>Gate 1 – Entscheidungsvorlage</h2><div class="hint">Freigabe = SEO-Maßnahme UND fachlicher Scope der Seite. Änderungen am Scope bitte im Gate-1-Kommentar.</div></div>${gate1Card(o, true)}</div><div class="card-b">${gate1Brief(o)}</div></div>` : `<div class="card mt"><div class="card-h"><h2>Cannibalization Risk</h2></div><div class="card-b">${cannibalBlock(o, true)}</div></div><div class="mt">${diagnosisCard(o)}</div>`}
  ${resStatus(o) ? `<div class="grid mt"><div class="card" id="rs-cannibal"><div class="card-h"><h2>Cannibalization &amp; Architecture</h2></div><div class="card-b">${cannibalBlock(o, true)}</div></div>${diagnosisCard(o)}${evidenceCard(o)}${researchView(o)}${gate1Card(o)}</div><h2 class="sec-h">Evidenz &amp; Rohdaten</h2>` : ""}
  <div class="grid g-main">
    <div class="grid">
      <div class="card"><div class="card-h"><h2>Why this matters</h2></div><div class="card-b"><p style="margin:0 0 10px">${esc(o.why)}</p><div class="callout"><b>Recommendation:</b> ${esc(o.recommendation)}</div>
        ${inv ? `<div class="callout amber mt"><div class="row"><b>${esc(inv.title)}</b><span class="tag-hyp">${esc(inv.label)}</span></div><p style="margin:6px 0">${esc(inv.result)}</p><div class="mini"><b>Implication:</b> ${esc(inv.implication)}</div></div>` : ""}</div></div>
      <div class="card"><div class="card-h"><div><h2>Google Search Console</h2><div class="hint">16 months · Δ = last 90 days vs. 90 days before</div></div></div><div class="card-b flush"><div class="tbl-wrap">
        <table><thead><tr><th>Query</th><th class="num">Clicks</th><th class="num">Impressions</th><th class="num">Position</th><th class="num">Pos. 90d</th><th class="num">Impr. 90d vs prev.</th><th>Page</th></tr></thead><tbody>
        ${o.gsc.queries.map(q => q.missing ? `<tr><td>${esc(q.query)}</td><td colspan="6" class="s">No GSC data for this query</td></tr>` : `<tr><td class="q">${esc(q.query)}</td><td class="num">${fmtN(q.clicks)}</td><td class="num">${fmtN(q.impressions)}</td><td class="num">${fmtD(q.position)}</td><td class="num">${fmtD(q.pos_90d)}</td><td class="num">${fmtN(q.imp_90d)} ${delta(q.imp_90d, q.imp_prev90d)}</td><td class="s path">${esc(q.page || "–")}</td></tr>`).join("")}
        </tbody></table></div>
        <div class="card-b" style="padding-top:12px"><div class="row"><b>Cluster „${esc(o.gsc.cluster)}“</b><span class="mini">${fmtN(o.gsc.cluster_queries)} queries · ${fmtN(o.gsc.cluster_total?.clicks)} clicks · ${fmtN(o.gsc.cluster_total?.impressions)} impressions · avg. pos. ${fmtD(o.gsc.cluster_total?.position)}</span></div><div id="opp-cl"></div></div></div></div>
      <div class="card"><div class="card-h"><div><h2>Semrush</h2><div class="hint">Keyword cache (DE) · SERP: ${esc(o.semrush.serp_note)}</div></div></div><div class="card-b flush">
        <table><thead><tr><th>Keyword</th><th class="num">Volume</th><th class="num">KD</th><th class="num">CPC €</th><th>Measured</th></tr></thead><tbody>
        ${o.semrush.keywords.map(k => `<tr><td>${esc(k.keyword)}</td>${k.status === "ok" ? `<td class="num">${fmtN(k.volume)}</td><td class="num">${fmtD(k.kd, 0)}</td><td class="num">${fmtD(k.cpc, 2)}</td><td>${fmtDate(k.fetched)}</td>` : `<td colspan="3" class="s">${k.status === "no_data" ? "No data in Semrush (≠ no demand)" : "Not measured yet"}</td><td>${k.fetched ? fmtDate(k.fetched) : "–"}</td>`}</tr>`).join("") || `<tr><td colspan="5" class="empty">No Semrush keywords assigned</td></tr>`}
        </tbody></table>
        ${o.semrush.rankings.length ? `<div class="card-b" style="padding-top:12px"><b>Semrush rankings of this page</b>${o.semrush.rankings.map(r => `<div class="s">${esc(r.keyword)} · pos ${r.position} · vol ${fmtN(r.volume)}</div>`).join("")}</div>` : ""}</div></div>
    </div>
    <div class="grid" style="align-content:start">
      <div class="card"><div class="card-h"><h2>Existing website</h2></div><div class="card-b">
        ${p ? `<div class="kv"><div class="k">URL</div><div><a href="${esc(S.d.client.website.replace(/\/$/, "") + p.page)}" target="_blank" rel="noopener">${esc(p.page)}</a></div>
          <div class="k">Title</div><div>${esc(p.title || "–")}</div><div class="k">H1</div><div>${esc(p.h1 || "–")}</div>
          <div class="k">Last modified</div><div>${fmtDate(p.modified)}</div><div class="k">Words (main)</div><div>${fmtN(p.words)}</div>
          <div class="k">Content inlinks / outlinks</div><div>${p.inlinks ?? "–"} / ${p.outlinks ?? "–"}</div><div class="k">In sitemap</div><div>${p.in_sitemap === undefined ? "Unknown" : p.in_sitemap ? "Yes (crawl 22.11.)" : "No (crawl 22.11.)"}</div>
          <div class="k">GSC 16 months</div><div>${fmtN(p.clicks)} clicks · ${fmtN(p.impressions)} impr. · pos ${fmtD(p.position)}</div>
          <div class="k">Impr. 90d</div><div>${fmtN(p.imp_90d)} ${delta(p.imp_90d, p.imp_prev90d)}</div></div>`
          : `<div class="callout">No existing page – this is a <b>new page</b> candidate.</div>`}
        ${o.competing_pages_info?.length ? `<div class="mt"><b>Pages currently ranking for the topic</b>${o.competing_pages_info.map(c => `<div class="s">${esc(c.page)} · ${fmtN(c.impressions)} impr. · pos ${fmtD(c.position)}</div>`).join("")}</div>` : ""}</div></div>
      ${oppBusinessCard(o)}
      <div class="card"><div class="card-h"><h2>Agent reasoning</h2></div><div class="card-b"><ul class="list">${o.reasoning.map(r => `<li>${esc(r)}</li>`).join("")}</ul></div></div>
      <div class="card"><div class="card-h"><h2>Risks</h2></div><div class="card-b">${o.risks.length ? `<ul class="list">${o.risks.map(r => `<li>${esc(r)}</li>`).join("")}</ul>` : `<span class="mini">None documented.</span>`}</div></div>
      <div class="card"><div class="card-h"><h2>Technical findings</h2></div><div class="card-b">${o.findings_detail.length ? o.findings_detail.map(f => `<div style="margin-bottom:8px"><div class="row">${sevChip(f.severity)}<b>${esc(f.id)}</b> ${esc(f.title)} ${statusChip(f.status)}</div><div class="s">${esc(f.description)}</div></div>`).join("") : `<span class="mini">None linked.</span>`}
        ${o.related_changes.length ? `<div class="mt">Related changes: ${o.related_changes.map(c => `<a href="#changes">${esc(c)}</a>`).join(", ")}</div>` : ""}</div></div>
      <div class="card"><div class="card-h"><h2>Next step</h2></div><div class="card-b"><div class="callout">${esc(o.next_step)}</div>${o.gate1_candidate ? `<div class="mini mt">Gate-1 candidate – will be submitted to the Approval Center when the evidence is complete. Not submitted yet.</div>` : ""}</div></div>
    </div>
  </div>`;
  view().querySelectorAll("[data-rs]").forEach(a => a.addEventListener("click", e => { e.preventDefault(); $("#rs-" + a.dataset.rs)?.scrollIntoView({ behavior: "smooth", block: "start" }); }));
  view().querySelectorAll("[data-gate1]").forEach(b => b.addEventListener("click", e => { e.preventDefault(); WF_PENDING_OPEN = b.dataset.gate1; go("approvals"); }));
  const cm = o.gsc.cluster_monthly_impressions.map(x => ({ x: x.month + "-01", impressions: x.impressions }));
  if ($("#impl-ch")) { chartInto("impl-ch", { points: cm.slice(-12), series: [{ key: "impressions", label: "Cluster-Impressionen / Monat", color: "var(--c1)", type: "bar" }], height: 110, xMode: "month" });
    const im = implOf(wfDoc(o.id)); if (im?.implemented_at) $("#impl-ch").insertAdjacentHTML("beforeend", `<div class="mini">Umsetzung: ${fmtDate(im.implemented_at)} · letzte GSC-Daten: ${fmtDate(S.d.gsc.last)} – Wirkung erst nach ≥ 28 Tagen Daten bewertbar</div>`); }
  chartInto("opp-cl", { points: cm, series: [{ key: "impressions", label: "Cluster impressions / month", color: "var(--c1)", type: "bar" }], height: 120, xMode: "month" });
};

/* ------------------------------------------------------------ Mini-Sitemap / Architecture Map (tools/architecture.py) */
const ARCH_ST = { existing: ["EXISTING", "Seite existiert (Website-Inventar)"], proposed: ["PROPOSED", "Mit einer Opportunity vorgeschlagen"], future: ["FUTURE / OPTIONAL", "Mögliche spätere Erweiterung"], section: ["SECTION ONLY", "Abschnitt auf der Seite – keine eigene URL"] };
function archMap(o, compact = false) {
  const a = o.architecture; if (!a) return "";
  const W = 1000, NW = 176, NH = 50, nodes = a.nodes.map(n => ({ ...n, short: n.label.replace(/\s*\([^)]*\)\s*$/, "") || n.label })), byId = Object.fromEntries(nodes.map(n => [n.id, n]));
  const T = nodes.find(n => n.roles.includes("target")), P = nodes.find(n => n.roles.includes("parent"));
  const top = [P, ...nodes.filter(n => n.status === "future" && !n.url && /hub/i.test(n.label))].filter(Boolean); // Hub-Option gehört auf die Parent-Ebene
  const onlyCan = n => n.roles.every(r => ["cannibal", "companion"].includes(r));
  const mid = nodes.filter(n => n !== T && n !== P && n.url && !top.includes(n) && !onlyCan(n));
  const can = nodes.filter(n => n !== T && n !== P && n.url && onlyCan(n));
  const low = nodes.filter(n => !n.url && !top.includes(n));
  const GAP = NW + 22;
  const place = (arr, y, center) => { const x0 = center - (arr.length - 1) * GAP / 2; arr.forEach((n, i) => { n.x = x0 + i * GAP; n.y = y; }); };
  place(top, 18, W / 2);
  const left = mid.filter((_, i) => i % 2 === 0), right = mid.filter((_, i) => i % 2 === 1);
  const midRow = [...left.reverse(), T, ...right].filter(Boolean); place(midRow, 128, W / 2);
  if (midRow.length) { const sh = W / 2 - T.x; midRow.forEach(n => n.x += sh); }
  const rows = []; for (let i = 0; i < can.length; i += 5) rows.push(can.slice(i, i + 5)); for (let i = 0; i < low.length; i += 5) rows.push(low.slice(i, i + 5));
  rows.forEach((r, i) => place(r, 238 + i * 74, W / 2));
  const H = rows.length ? 238 + (rows.length - 1) * 74 : 128;
  const minX = Math.min(...nodes.filter(n => n.x !== undefined).map(n => n.x)), maxX = Math.max(...nodes.filter(n => n.x !== undefined).map(n => n.x));
  const vx = Math.min(0, minX - NW / 2 - 6), vw = Math.max(W, maxX + NW / 2 + 6) - vx;
  const cx = n => n.x, cy = n => n.y + NH / 2;
  const trunc = (t, m) => (t || "").length > m ? t.slice(0, m - 1) + "…" : (t || "");
  const edge = e => { const f = byId[e.from], t = byId[e.to]; if (!f || !t || f.x === undefined || t.x === undefined) return "";
    const cls = e.type === "cannibal" ? "ae-can" : e.type === "link_add" ? "ae-add" : e.type === "link_exists" ? "ae-link" : e.type === "contains" ? "ae-sec" : e.type === "optional" ? "ae-opt" : e.confirmed ? "ae-h" : "ae-hp";
    const y1 = f.y + (t.y > f.y ? NH : t.y < f.y ? 0 : NH / 2), y2 = t.y + (t.y > f.y ? 0 : t.y < f.y ? NH : NH / 2);
    const x1 = t.y === f.y ? f.x + (t.x > f.x ? NW / 2 : -NW / 2) : f.x, x2 = t.y === f.y ? t.x + (t.x > f.x ? -NW / 2 : NW / 2) : t.x;
    const my = (y1 + y2) / 2;
    return `<path class="ae ${cls}" d="M${x1},${y1} C${x1},${my} ${x2},${my} ${x2},${y2}"${/link/.test(e.type) ? ` marker-end="url(#am-${o.id})"` : ""}><title>${esc((e.type === "link_add" ? "Geplanter interner Link" : e.type === "link_exists" ? "Bestehender interner Link" : e.type === "cannibal" ? "Kannibalisierung" : e.type === "contains" ? "Abschnitt der Seite" : e.confirmed ? "Bestätigte Einordnung" : "Vorgeschlagene Einordnung") + (e.anchor ? ` · Anker „${e.anchor}“` : ""))}</title></path>`; };
  const node = n => { if (n.x === undefined) return "";
    const href = n.opp && n.opp !== o.id ? `#opp-${n.opp}` : n.url && n.status === "existing" ? S.d.client.website.replace(/\/$/, "") + n.url : null;
    const tip = `${ARCH_ST[n.status][0]}${n.cannibal ? " · Kannibalisierung" : ""} – ${n.label}${n.url ? " (" + n.url + ")" : ""}${n.note ? " · " + n.note : ""}`;
    const g = `<g class="an an-${n.status}${n === T ? " an-target" : ""}${n.cannibal ? " an-can" : ""}" transform="translate(${n.x - NW / 2},${n.y})"><title>${esc(tip)}</title>
      <rect width="${NW}" height="${NH}" rx="9"/><text x="10" y="19" class="an-l">${esc(trunc(n.short, 26))}</text>
      <text x="10" y="37" class="an-s">${esc(ARCH_ST[n.status][0])}${n.opp && n.opp !== o.id ? " · " + esc(n.opp) : ""}${n.cannibal ? " · ⚠" : ""}</text></g>`;
    return href ? `<a href="${esc(href)}"${href.startsWith("#") ? "" : ` target="_blank" rel="noopener"`} aria-label="${esc(tip)}">${g}</a>` : g; };
  const adds = a.edges.filter(e => e.type === "link_add"), exist = a.edges.filter(e => e.type === "link_exists"), cans = nodes.filter(n => n.cannibal);
  const lbl = id => byId[id]?.label || id;
  return `<div class="arch${compact ? " compact" : ""}" id="arch-${esc(o.id)}">
    <div class="arch-h"><div><b>Seitenarchitektur</b> ${chip(a.label, a.label === "Proposed Architecture" ? "amber" : "green", true)}</div><span class="mini">${esc(a.source)}</span></div>
    <div class="arch-scroll"><svg class="arch-svg" viewBox="${vx} 0 ${vw} ${H + NH + 8}" role="img" aria-label="${esc(`Architektur ${o.id}: ${nodes.length} Knoten, Zielseite ${T?.label || ""}`)}">
      <defs><marker id="am-${esc(o.id)}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" class="am"/></marker></defs>
      ${a.edges.map(edge).join("")}${nodes.map(node).join("")}</svg></div>
    <div class="arch-legend">${Object.entries(ARCH_ST).map(([k, [l, t]]) => `<span class="al al-${k}" data-tip="${esc(t)}"><i></i>${l}</span>`).join("")}<span class="al al-can" data-tip="Seite teilt sich Rankings/Impressionen mit der Zielseite"><i></i>Kannibalisierung</span><span class="al al-link"><i></i>interner Link geplant</span></div>
    ${compact ? "" : `<div class="arch-notes">
      ${adds.length ? `<div><b>Geplante interne Links</b>${adds.map(e => `<div class="s">${esc(lbl(e.from))} → ${esc(lbl(e.to))}${e.anchor ? ` · „${esc(e.anchor)}“` : ""}</div>`).join("")}</div>` : ""}
      ${exist.length ? `<div><b>Bestehende Links</b>${exist.map(e => `<div class="s">${esc(lbl(e.from))} → ${esc(lbl(e.to))}${e.anchor ? ` · „${esc(e.anchor)}“` : ""}</div>`).join("")}</div>` : ""}
      ${cans.length ? `<div><b>Mögliche Kannibalisierung</b>${cans.map(n => `<div class="s">${esc(n.label)} <span class="mini">${esc(n.url)}${n.cannibal_detail?.share != null ? ` · ${Math.round(n.cannibal_detail.share * 100)} % der Impr.` : ""}</span></div>`).join("")}</div>` : ""}
      <div class="s">${a.parent_confirmed ? "Einordnung unter der übergeordneten Seite ist durch einen bestehenden internen Link belegt." : "Parent-Beziehung nicht belegt (kein bestehender Link übergeordnete Seite → Zielseite) – Einordnung ist ein Vorschlag."}${a.label === "Proposed Architecture" ? " PROPOSED-/FUTURE-Knoten und gestrichelte Verbindungen sind Vorschläge, keine bestehende Struktur." : ""}</div></div>`}
  </div>`;
}

/* ------------------------------------------------------------ Search → Business (Funnel) */
const CL_LABEL = c => ({ baudokumentation: "Baudokumentation", dachinspektion: "Dachinspektion", fassadeninspektion: "Fassadeninspektion", inspektion_allgemein: "Inspektion allgemein", dachvermessung: "Dachvermessung", fassadenvermessung: "Fassadenvermessung", vermessung_allgemein: "Vermessung allgemein", bestandsaufnahme: "Bestandsaufnahme", immobilien: "Immobilien", firma_imagefilm: "Firma / Imagefilm", video: "Video", haus_privat: "Haus privat", hochzeit_event: "Hochzeit / Event", preis: "Preis-Suchen", generisch_drohne: "Generisch (Drohne/Luftbild)" }[c] || c);
const SIG = { demand: "blue", paid: "amber", value: "", weak: "red", strong: "green", page: "green", lead: "green", intent: "blue", nolead: "amber", prio: "blue" };
const SIG_LABEL = { demand: "Nachfrage", paid: "Paid-Historie", value: "Klickwert", weak: "Organisch schwach", strong: "Organisch stark", page: "Seite vorhanden", lead: "Leads", intent: "Funnel Intent", nolead: "Kein Lead/Intent", prio: "Priorität" };
const leadsOf = x => (x.lead_form || 0) + (x.lead_contact || 0);
const leadCell = x => `<b>${fmtN(leadsOf(x))}</b><div class="s" style="white-space:nowrap" data-tip="Form Submissions (F) · Direct Contact Actions Telefon/E-Mail/Chat (K)">${fmtN(x.lead_form || 0)} F · ${fmtN(x.lead_contact || 0)} K</div>`;
const intentCell = x => x.micro_sessions ? `${fmtN(x.micro_sessions)}<div class="s" style="white-space:nowrap">${fmtN(x.micro)} Ev.</div>` : `<span class="s">–</span>`;
const fmtEur = v => (v === null || v === undefined) ? "–" : v.toLocaleString("de-DE", { minimumFractionDigits: 0, maximumFractionDigits: 0 }) + " €";
const fmtSec = v => (v === null || v === undefined) ? "–" : `${Math.floor(v / 60)}:${String(Math.round(v % 60)).padStart(2, "0")} min`;
pages.funnel = () => {
  const f = S.d.funnel, w = f.window;
  view().innerHTML = `<div class="page-head"><div><h1>Search → Business</h1><div class="sub">Je Thema: Search Demand → Visibility → Clicks → Sessions → Engaged Sessions → Funnel Intent → Leads / Contacts → Business-Priorität. Zeitraum GSC/GA4: ${fmtDate(w[0])} – ${fmtDate(w[1])}.</div></div></div>
  <div class="notice">Lesehilfe: GA4 erfasst nur etwa ${fmtPct(S.d.ga4.quality?.capture_ratio, 0)} der organischen Klicks (Consent). Leads und Funnel Intent sind kleine Zahlen – sie zeigen Richtung, keine Statistik. Funnel Intent (Heyflow-Interaktion) wird nie zu Leads addiert. Paid-Werte stammen aus der GA4-Verknüpfung des gekündigten Ads-Kontos (2023–24, Keyword-Ebene).</div>
  <div class="card mt" id="fn-table"></div>
  <div class="card mt"><div class="card-h"><div><h2>Landingpages: GSC × GA4 × Ads</h2><div class="hint">Zusammengeführt über den URL-Pfad. Sitzungen, Funnel Intent und Leads aus GA4 im selben Zeitraum wie GSC; Paid-Sitzungen = Ads-Historie gesamt.</div></div></div><div id="fn-pages"></div></div>`;
  mount("fn-table", table({ rows: f.clusters, pageSize: 20, onRow: x => renderFunnelDetail(x), sort: { key: "priority", dir: -1 },
    columns: [
      { key: "cluster", label: "Thema", render: x => `<div class="q">${esc(CL_LABEL(x.cluster))}</div><div class="s">${x.opportunities.map(esc).join(", ") || "keine Opportunity"}</div>` },
      { key: "priority", label: "Prio", num: true, value: x => x.priority ?? -1, render: x => x.priority === null || x.priority === undefined ? `<span class="s">–</span>` : x.priority + "/10" },
      { key: "demand", label: "Nachfrage", num: true, tip: "Summe Suchvolumen/Monat der gemessenen Semrush-Keywords dieses Themas (DE)", value: x => x.demand.semrush_volume, render: x => x.demand.keywords ? `${fmtN(x.demand.semrush_volume)}<div class="s">${x.demand.keywords} Keywords</div>` : `<span class="s">Not measured</span>` },
      { key: "imp", label: "Visibility", num: true, tip: "GSC-Impressionen (16 Monate) und Ø Position", value: x => x.organic.impressions, render: x => `${fmtN(x.organic.impressions)}<div class="s">Pos. ${fmtD(x.organic.position)}</div>` },
      { key: "clk", label: "Clicks", num: true, value: x => x.organic.clicks, render: x => fmtN(x.organic.clicks) },
      { key: "ses", label: "Sessions", num: true, tip: "GA4-Sitzungen auf den Haupt-Landingpages (darunter: engagiert)", value: x => x.engagement.sessions, render: x => `${fmtN(x.engagement.sessions)}<div class="s">${fmtN(x.engagement.engaged)} eng.</div>` },
      { key: "intent", label: "Funnel Intent", num: true, tip: "Sitzungen mit Heyflow-Interaktion (Micro Conversion) – kein Lead", value: x => x.engagement.micro_sessions, render: x => intentCell(x.engagement) },
      { key: "leads", label: "Leads", num: true, tip: "Lead / Contact: Form Submissions (F) + Direct Contact Actions (K)", value: x => leadsOf(x.engagement), render: x => leadCell(x.engagement) },
      { key: "paid", label: "Paid (hist.)", num: true, tip: "Google-Ads-Kosten auf Keyword-Ebene 2023–24 (über GA4)", value: x => x.paid.keyword_cost, render: x => x.paid.keyword_cost ? `${fmtEur(x.paid.keyword_cost)}<div class="s">${x.paid.keyword_clicks} Kl.</div>` : x.paid.campaigns.length ? `<span class="s">nur Kampagne</span>` : `<span class="s">–</span>` },
      { key: "sig", label: "Signale", sort: false, render: x => x.signals.filter(s => ["weak", "paid", "lead", "intent", "nolead"].includes(s.kind)).map(s => chip(SIG_LABEL[s.kind], SIG[s.kind])).join(" ") },
    ] }));
  $("#fn-table").insertAdjacentHTML("beforeend", `<div id="fn-detail"></div>`);
  mount("fn-pages", table({ rows: f.pages, pageSize: 15, search: ["page", "title"],
    columns: [
      { key: "page", label: "Landingpage", render: p => `<div class="q path">${esc(p.page)}</div><div class="s">${esc(p.title || (p.in_inventory ? "" : "Nicht im Website-Inventar"))}</div>` },
      { key: "gsc_impressions", label: "GSC Impr.", num: true, render: p => fmtN(p.gsc_impressions) },
      { key: "gsc_clicks", label: "GSC Klicks", num: true, render: p => fmtN(p.gsc_clicks) },
      { key: "gsc_position", label: "Pos.", num: true, render: p => fmtD(p.gsc_position) },
      { key: "ga4_organic", label: "GA4 organisch", num: true, render: p => fmtN(p.ga4_organic) },
      { key: "ga4_sessions", label: "GA4 gesamt", num: true, render: p => fmtN(p.ga4_sessions) },
      { key: "eng_rate", label: "Engagement", num: true, render: p => p.eng_rate === null || p.eng_rate === undefined ? "–" : fmtPct(p.eng_rate, 0) },
      { key: "micro_sessions", label: "Funnel Intent", num: true, render: p => intentCell(p) },
      { key: "leads", label: "Leads", num: true, value: p => leadsOf(p), render: p => leadCell(p) },
      { key: "paid_sessions_hist", label: "Paid-Sitz. (hist.)", num: true, render: p => fmtN(p.paid_sessions_hist) },
    ] }));
};
function renderFunnelDetail(x) {
  const el = $("#fn-detail"); if (!el) return;
  if (S.ui.fnOpen === x.cluster) { S.ui.fnOpen = null; el.innerHTML = ""; return; } S.ui.fnOpen = x.cluster;
  const stage = (n, t, body) => `<div class="fstage"><div class="fnum">${n}</div><div><div class="ft">${t}</div><div class="s">${body}</div></div></div>`;
  el.innerHTML = `<div class="card-b" style="border-top:1px solid var(--border);padding-top:14px"><div class="row"><h2>${esc(CL_LABEL(x.cluster))}</h2>${x.priority ? chip("Business-Priorität " + x.priority + "/10", x.priority >= 8 ? "blue" : "") : ""}${x.opportunities.map(o => `<a href="#opp-${esc(o)}">${chip(o, "outline")}</a>`).join("")}</div>
    <div class="grid g2 mt"><div class="funnel">
      ${stage("1", "Search Demand", (x.demand.keywords ? `Semrush: ${fmtN(x.demand.semrush_volume)} Suchen/Monat · ${x.demand.top.map(k => `${esc(k.keyword)} (${fmtN(k.volume)}, KD ${fmtD(k.kd, 0)})`).join(" · ")}` : "Semrush: nicht gemessen") + (x.demand.semrush_volume === 0 || !x.demand.keywords ? "<br>Kein/geringes Volumen ≠ IGNORE – GSC, Business Fit und Intent zählen mit" : ""))}
      ${stage("2", "Organische Sichtbarkeit", `${fmtN(x.organic.impressions)} Impressionen · Ø Position ${fmtD(x.organic.position)} · ${x.organic.queries} Queries`)}
      ${stage("2b", "Paid-Sichtbarkeit (historisch)", x.paid.keyword_cost ? `${fmtEur(x.paid.keyword_cost)} für ${x.paid.keyword_clicks} Klicks · ${x.paid.keywords.map(esc).join(", ")}` : x.paid.campaigns.length ? "Kampagnen: " + x.paid.campaigns.map(esc).join(", ") + " (Kampagnenwerte unplausibel, s. Google Ads)" : "Keine Paid-Daten")}
      ${stage("3", "Clicks", `${fmtN(x.organic.clicks)} organische Klicks (GSC) · CTR ${fmtPct(x.organic.ctr)}`)}
      ${stage("4", "Sessions", `${fmtN(x.engagement.sessions)} GA4-Sitzungen (${fmtN(x.engagement.organic_sessions)} organisch) auf ${x.pages.map(p => esc(p.page) + (p.exists ? "" : " (nicht im Inventar)")).join(", ") || "–"}`)}
      ${stage("5", "Engaged Sessions", `${fmtN(x.engagement.engaged)} engagierte Sitzungen`)}
      ${stage("6", "Funnel Intent", x.engagement.micro_sessions ? `≈ ${fmtN(x.engagement.micro_sessions)} Sitzungen mit Heyflow-Interaktion (${fmtN(x.engagement.micro)} Events) – Kontaktabsicht, kein Lead` : "Keine Heyflow-Interaktion gemessen")}
      ${stage("7", "Leads / Contacts", `<b>${fmtN(leadsOf(x.engagement))}</b> = ${fmtN(x.engagement.lead_form)} Form Submissions + ${fmtN(x.engagement.lead_contact)} Direct Contact Actions (Telefon/E-Mail/Chat)`)}
      ${stage("8", "Business Value", x.priority ? `Priorität ${x.priority}/10 laut Business-Profil` : "Keine Leistungspriorität (Querschnittsthema)")}
    </div><div><h3>Signale für den Agenten</h3><ul class="list">${x.signals.map(s => `<li>${chip(SIG_LABEL[s.kind] || s.kind, SIG[s.kind] || "")} ${esc(s.text)}</li>`).join("")}</ul>
      <h3 class="mt">Landingpages im Detail</h3><div class="tbl-wrap"><table><thead><tr><th>Seite</th><th class="num">Sitz.</th><th class="num">organisch</th><th class="num">Engagement</th><th class="num">Intent</th><th class="num">Leads</th></tr></thead><tbody>${x.pages.map(p => `<tr><td class="s path">${esc(p.page)}</td><td class="num">${fmtN(p.sessions)}</td><td class="num">${fmtN(p.organic_sessions)}</td><td class="num">${p.eng_rate === null || p.eng_rate === undefined ? "–" : fmtPct(p.eng_rate, 0)}</td><td class="num">${fmtN(p.micro_sessions)}</td><td class="num">${fmtN(leadsOf(p))} <span class="s">(${p.lead_form}F · ${p.lead_contact}K)</span></td></tr>`).join("")}</tbody></table></div></div></div></div>`;
}

/* ------------------------------------------------------------ Analytics (GA4) */
function gaWindow(range) {
  const daily = S.d.ga4.daily, n = RANGES[range]; if (!daily.length) return { cur: [], prev: null };
  // Kalenderfenster bis zum letzten GA4-Tag (Tage ohne Sitzungen fehlen in den Rohdaten -> nach Datum filtern, nicht nach Anzahl)
  const end = S.d.ga4.fetch_range?.[1] || daily.at(-1).date;
  if (!n) return { cur: daily, prev: null, from: daily[0].date, to: end };
  const from = addDays(end, -(n - 1)), pfrom = addDays(end, -(2 * n - 1)), pto = addDays(end, -n);
  return { cur: daily.filter(r => r.date >= from && r.date <= end), prev: daily[0].date <= pfrom ? daily.filter(r => r.date >= pfrom && r.date <= pto) : null, from, to: end };
}
const gaSum = rows => { if (!rows) return null; const s = k => rows.reduce((a, r) => a + r[k], 0); const ses = s("sessions"); return { sessions: ses, users: s("users"), organic: s("organic"), engaged: s("engaged"), er: ses ? s("engaged") / ses : null, avg: ses ? s("eng_time") / ses : null, lf: s("lead_form"), lc: s("lead_contact"), ms: s("micro_sessions"), mi: s("micro") }; };
pages.analytics = () => {
  const g = S.d.ga4;
  if (!g.available) { view().innerHTML = `<div class="page-head"><div><h1>Analytics (GA4)</h1></div></div><div class="card empty">GA4 not available.</div>`; return; }
  const r = S.gaRange || "12M", w = gaWindow(r), cur = gaSum(w.cur), prev = gaSum(w.prev), q = g.quality;
  view().innerHTML = `<div class="page-head"><div><h1>Analytics (GA4)</h1><div class="sub">${esc(g.property.name)} · Property ${esc(g.property.id)} · ${fmtDate(w.from)} – ${fmtDate(w.to)}${w.prev ? " · vs. Vorperiode gleicher Länge" : ""}</div></div>
    <div class="seg" data-range="gaRange">${Object.keys(RANGES).map(x => `<button class="${r === x ? "on" : ""}" data-r="${x}">${x}</button>`).join("")}</div></div>
  <div class="notice row">${chip("Erfassung ≈ " + fmtPct(q.capture_ratio, 0) + " der GSC-Klicks", "amber", true)}<span>Kleine Fallzahlen. ${fmtN(q.test_sessions_excluded)} Tag-Assistant-Testsitzungen und ${fmtN(q.test_conversion_events_excluded)} Test-Events sind aus Kanälen, Landingpages und Conversions ausgeschlossen. Leads, Funnel Intent und Engagement folgen der Business-Klassifizierung des SEO Autopiloten (state/conversions.json) – unabhängig davon, welche Events in GA4 als Key Event markiert sind.</span></div>
  <div class="kpis mt">
    ${kpi("Users", fmtN(cur.users), delta(cur.users, prev?.users))}
    ${kpi("Sessions", fmtN(cur.sessions), delta(cur.sessions, prev?.sessions))}
    ${kpi("Organic Search Sessions", fmtN(cur.organic), delta(cur.organic, prev?.organic))}
    ${kpi("Engagement Rate", fmtPct(cur.er, 0), prev && prev.er !== null && cur.er !== null ? delta(cur.er * 100, prev.er * 100, { abs: true, unit: "pp" }) : delta(null, null))}
    ${kpi("Avg. Engagement Time", fmtSec(cur.avg), `<span class="flat">je Sitzung</span>`)}
    ${kpi("Leads / Contacts", fmtN(cur.lf + cur.lc), `<span class="flat">${fmtN(cur.lf)} Form · ${fmtN(cur.lc)} Kontakt · Intent ${fmtN(cur.ms)} Sitz.</span>`, "Form Submissions + Direct Contact Actions (Telefon/E-Mail/Chat). Funnel Intent (Heyflow) separat, nicht addiert.")}
  </div>
  <div class="card"><div class="card-h"><div><h2>Sitzungen je Kanal</h2><div class="hint">monatlich, seit ${fmtDate(g.first)} · ohne Testverkehr</div></div>${legend(gaSeries())}</div><div class="card-b"><div id="ga-ch"></div></div></div>
  <div class="grid g2 mt">
    <div class="card"><div class="card-h"><div><h2>Default Channel Group</h2><div class="hint">${fmtDate(S.d.funnel.window[0])} – ${fmtDate(S.d.funnel.window[1])} (GSC-Zeitraum)</div></div></div><div class="card-b flush" id="ga-chan"></div></div>
    <div class="card"><div class="card-h"><div><h2>Source / Medium</h2><div class="hint">gesamt seit ${fmtDate(g.first)}</div></div></div><div class="card-b flush" id="ga-sm"></div></div>
  </div>
  <div class="card mt"><div class="card-h"><div><h2>Landingpages</h2><div class="hint">${fmtDate(S.d.funnel.window[0])} – ${fmtDate(S.d.funnel.window[1])} · Pfade normalisiert · alle Kanäle</div></div></div><div id="ga-lp"></div></div>
  <div class="card mt"><div class="card-h"><div><h2>Events – Business-Klassifizierung</h2><div class="hint">Eigene Mapping-Schicht (state/conversions.json) nach deiner Definition: Lead / Contact · Micro Conversion / Funnel Intent · Engagement · Outbound. GA4-Key-Events sind eine separate Spalte und werden nicht verändert.</div></div></div><div id="ga-ev"></div></div>
  <div class="grid g2 mt">
    <div class="card"><div class="card-h"><h2>Geräte</h2><span class="hint">gesamt</span></div><div class="card-b flush"><table><thead><tr><th>Gerät</th><th class="num">Sitzungen</th><th class="num">organisch</th><th class="num">Engagement</th></tr></thead><tbody>${g.devices.map(x => `<tr><td>${esc(x.device)}</td><td class="num">${fmtN(x.sessions)}</td><td class="num">${fmtN(x.organic || 0)}</td><td class="num">${fmtPct(x.engaged / x.sessions, 0)}</td></tr>`).join("")}</tbody></table></div></div>
    <div class="card"><div class="card-h"><h2>Regionen</h2><span class="hint">gesamt · Sitzungen</span></div><div class="card-b flush"><table><thead><tr><th>Region</th><th class="num">Sitzungen</th></tr></thead><tbody>${g.regions.map(x => `<tr><td>${esc(x.region)}</td><td class="num">${fmtN(x.sessions)}</td></tr>`).join("")}</tbody></table></div></div>
  </div>`;
  drawGaChannels("ga-ch");
  const chanCols = [{ key: "channel", label: "Kanal" }, { key: "sessions", label: "Sitzungen", num: true, render: x => fmtN(x.sessions) },
    { key: "eng_rate", label: "Engagement", num: true, render: x => fmtPct(x.eng_rate, 0) }, { key: "avg_eng_time", label: "Ø Zeit", num: true, render: x => fmtSec(x.avg_eng_time) },
    { key: "micro_sessions", label: "Funnel Intent", num: true, render: x => intentCell(x) }, { key: "leads", label: "Leads", num: true, value: x => leadsOf(x), render: x => leadCell(x) }];
  mount("ga-chan", table({ rows: g.channels_window, columns: chanCols, pageSize: 12 })); $(".tbl-tools", $("#ga-chan"))?.remove();
  mount("ga-sm", table({ rows: g.source_medium, pageSize: 10, columns: [{ key: "source_medium", label: "Source / Medium", render: x => `${esc(x.source_medium)}${x.test ? ` ${chip("Test", "amber")}` : ""}<div class="s">${esc(x.channel)}</div>` }, { key: "sessions", label: "Sitzungen", num: true, render: x => fmtN(x.sessions) }, { key: "engaged", label: "Engagiert", num: true, render: x => fmtN(x.engaged) }] })); $(".tbl-tools", $("#ga-sm"))?.remove();
  mount("ga-lp", table({ rows: g.landing, pageSize: 15, search: ["page"], columns: [
    { key: "page", label: "Landingpage", render: x => `<span class="q path">${esc(x.page)}</span>` }, { key: "sessions", label: "Sitzungen", num: true, render: x => fmtN(x.sessions) },
    { key: "organic", label: "organisch", num: true, render: x => fmtN(x.organic || 0) }, { key: "paid", label: "Paid", num: true, render: x => fmtN(x.paid || 0) },
    { key: "eng_rate", label: "Engagement", num: true, render: x => fmtPct(x.eng_rate, 0) }, { key: "avg_eng_time", label: "Ø Zeit", num: true, render: x => fmtSec(x.avg_eng_time) },
    { key: "micro_sessions", label: "Funnel Intent", num: true, render: x => intentCell(x) }, { key: "leads", label: "Leads", num: true, value: x => leadsOf(x), render: x => leadCell(x) }] }));
  const LVL = { lead: ["Lead / Contact", "green"], micro: ["Micro Conversion / Funnel Intent", "blue"], engagement: ["Engagement", ""], outbound: ["Outbound / sonstige", ""], system: ["System", ""], unused: ["Nicht genutzt", ""], unmapped: ["Nicht zugeordnet", "amber"] };
  const SUB = { form_submission: "Form Submission", contact_action: "Direct Contact Action" };
  mount("ga-ev", table({ rows: g.events, pageSize: 30, search: ["event", "label"], filters: [{ key: "level", label: "Ebene", options: Object.keys(LVL) }], sort: null, columns: [
    { key: "event", label: "Event", render: x => `<div class="q">${esc(x.event)}</div><div class="s">${esc(x.label || "")}</div>` },
    { key: "level", label: "Business-Klassifizierung (SEO Autopilot)", render: x => `${chip(LVL[x.level]?.[0] || x.level, LVL[x.level]?.[1] || "")}${x.subtype ? `<div class="s">${esc(SUB[x.subtype] || x.subtype)}</div>` : ""}${x.duplicate_of ? `<div class="s down">Duplikat von ${esc(x.duplicate_of)} – nicht gezählt</div>` : ""}` },
    { key: "key_event_now", label: "GA4 Key Event", tip: "Deine GA4-Konfiguration – wird nicht bewertet und nicht verändert", render: x => x.key_event_now ? chip("Key Event", "outline") : `<span class="s">–</span>` },
    { key: "total", label: "gesamt", num: true, render: x => fmtN(x.total) }, { key: "window", label: "16 Mon.", num: true, render: x => fmtN(x.window) },
    { key: "test_events", label: "davon Test", num: true, tip: "Tag-Assistant-Testverkehr – wird ausgeschlossen", render: x => x.test_events ? `<span class="down">${fmtN(x.test_events)}</span>` : "–" },
    { key: "last", label: "zuletzt", render: x => `<span style="white-space:nowrap">${x.last ? esc(x.last.slice(5) + "/" + x.last.slice(0, 4)) : "–"}</span>` },
    { key: "note", label: "Hinweis", sort: false, render: x => `<div class="s">${esc(x.note || "")}</div>` }] }));
};
const gaSeries = () => [{ key: "Organic Search", label: "Organic Search", color: "var(--seg-b2b)", type: "line" }, { key: "Paid", label: "Paid (Search + P-Max)", color: "var(--seg-b2c)", type: "line" }, { key: "Direct", label: "Direct", color: "var(--seg-price)", type: "line" }, { key: "Other", label: "Andere", color: "var(--seg-unknown)", type: "line" }];
function drawGaChannels(id) {
  const pts = S.d.ga4.channel_month.map(m => { const o = { x: m.month + "-01", "Organic Search": m["Organic Search"] || 0, Paid: (m["Paid Search"] || 0) + (m["Cross-network"] || 0) + (m["Paid Other"] || 0), Direct: m.Direct || 0 };
    o.Other = Object.entries(m).filter(([k]) => !["month", "Organic Search", "Paid Search", "Cross-network", "Paid Other", "Direct"].includes(k)).reduce((a, [, v]) => a + v, 0); return o; });
  chartInto(id, { points: pts, series: gaSeries(), height: 200, xMode: "month" });
}

/* ------------------------------------------------------------ Google Ads */
pages.ads = () => {
  const a = S.d.ads, dsc = a.discovery || {}, acc = dsc.account || {}, t = dsc.tests || {};
  const st = (k, label) => { const v = t[k]; return `<tr><td>${label}</td><td>${v === "ok" ? chip("Verfügbar", "green", true) : v ? chip("Nicht verfügbar", "red", true) : chip("Unknown", "")}</td><td class="s">${v && v !== "ok" ? esc(v) : ""}</td></tr>`; };
  view().innerHTML = `<div class="page-head"><div><h1>Google Ads</h1><div class="sub">Read-only über das MCC ${esc(dsc.mcc?.name || "")} (${esc(dsc.mcc?.id || "")}) · API ${esc(dsc.api_version || "")} · geprüft ${fmtDateTime(dsc.checked_at)}</div></div></div>
  <div class="grid g2">
    <div class="card"><div class="card-h"><h2>Konto Spreewald Luftaufnahmen</h2>${chip(acc.status === "ENABLED" ? "Aktiv" : acc.status === "CANCELED" ? "Bewusst gekündigt" : (acc.status || "Unknown"), acc.status === "ENABLED" ? "green" : "", true)}</div><div class="card-b"><div class="kv">
      <div class="k">Customer ID</div><div>${esc(acc.id || "–")}</div><div class="k">Status</div><div>${esc(acc.status || "–")}</div><div class="k">Währung / Zeitzone</div><div>${esc(acc.currency || "–")} · ${esc(acc.time_zone || "–")}</div>
      <div class="k">MCC</div><div>${esc(dsc.mcc?.name || "–")} · ${fmtN(dsc.client_accounts?.total)} Kundenkonten · Berechtigung ${esc(dsc.mcc?.permission || "–")}</div>
      <div class="k">Bedeutung</div><div>Account intentionally canceled · historical paid data via GA4 where reliable. Bewusst gekündigt und nicht reaktiviert. Über die API daher keine Kampagnen-, Search-Term- und Conversion-Action-Daten (<b>Not available</b>); historische Paid-Daten kommen aus GA4 (unten, mit Qualitätskennzeichnung).</div></div></div></div>
    <div class="card"><div class="card-h"><h2>API-Fähigkeiten (Explorer, read-only)</h2></div><div class="card-b flush"><div class="tbl-wrap"><table><thead><tr><th>Funktion</th><th>Status</th><th>Hinweis</th></tr></thead><tbody>
      ${st("list_accessible_customers", "Account Discovery")}${st("gaql_mcc", "Reporting (GAQL) im MCC")}<tr><td>Reporting Spreewald-Konto</td><td>${chip("Nicht verfügbar", "", true)}</td><td class="s">Konto bewusst gekündigt – Paid-Historie über GA4</td></tr><tr><td>Keyword Planner</td><td>${chip("Nicht genutzt", "", true)}</td><td class="s">Bewusste Entscheidung – Semrush ist die primäre Keyword-Quelle</td></tr>
      </tbody></table></div><div class="card-b mini" style="padding-top:10px">Zugriffsstufe des Cloud-Projekts: Explorer (Reporting und Account-Funktionen, nur lesend). Keyword-Daten kommen aus Semrush und GSC.</div></div></div>
  </div>
  ${a.available ? `<div class="card mt"><div class="card-h"><div><h2>Paid-Historie über GA4</h2><div class="hint">${esc(a.source)} · ${esc(a.range?.[0])} – ${esc(a.range?.[1])}</div></div></div><div class="card-b">
    <div class="kpis k4" style="margin-bottom:10px">${kpi("Kosten (Keyword-Ebene)", fmtEur(a.totals.keyword_level_cost), `<span class="flat">${fmtN(a.totals.keyword_level_clicks)} Klicks · plausibel</span>`)}${kpi("Ø CPC (Keyword-Ebene)", a.totals.keyword_level_clicks ? (a.totals.keyword_level_cost / a.totals.keyword_level_clicks).toLocaleString("de-DE", { maximumFractionDigits: 2, minimumFractionDigits: 2 }) + " €" : "–", `<span class="flat">Search-Kampagnen</span>`)}${kpi("Paid-Sitzungen (GA4)", fmtN(a.totals.paid_sessions), `<span class="flat">Search + P-Max</span>`)}${kpi("Kampagnen-Ebene", fmtEur(a.totals.campaign_level_cost), `<span class="down">${a.totals.flagged_rows} von ${a.history_months.length} Zeilen auffällig – nicht verwenden</span>`)}</div>
    <div class="callout amber">Kampagnenwerte aus der GA4-Verknüpfung sind unplausibel (identische Werte in mehreren Monaten, bis zu 150 Klicks je Sitzung). Für Entscheidungen nur die Keyword-Ebene verwenden und im Zweifel im Google-Ads-Konto gegenprüfen. CPA/ROAS sind nicht belastbar berechenbar: keine Conversion-Werte, Conversions nur als GA4-Events.</div></div>
    <div class="tabs" id="adtabs">${["Keywords", "Suchanfragen", "Landingpages", "Kampagnen × Monat"].map(x => `<button data-t="${x}" class="${(S.ui.adtab || "Keywords") === x ? "on" : ""}">${x}</button>`).join("")}</div><div id="ad-body"></div></div>` : `<div class="card mt empty">Keine historischen Paid-Daten über GA4 verfügbar.</div>`}`;
  if (!a.available) return;
  $("#adtabs").addEventListener("click", e => { const b = e.target.closest("button"); if (!b) return; S.ui.adtab = b.dataset.t; $("#adtabs").querySelectorAll("button").forEach(x => x.classList.toggle("on", x === b)); renderAdTab(); });
  renderAdTab();
};
function renderAdTab() {
  const a = S.d.ads, t = S.ui.adtab || "Keywords"; let node;
  if (t === "Keywords") node = table({ rows: a.keywords, pageSize: 15, columns: [{ key: "keyword", label: "Keyword", render: k => `<div class="q">${esc(k.keyword)}</div><div class="s">${esc(CL_LABEL(k.cluster))}</div>` },
    { key: "clicks", label: "Klicks", num: true }, { key: "cost", label: "Kosten", num: true, render: k => fmtEur(k.cost) }, { key: "cpc", label: "Ø CPC", num: true, render: k => k.cpc === null ? "–" : k.cpc.toLocaleString("de-DE", { minimumFractionDigits: 2 }) + " €" },
    { key: "sessions", label: "Sitzungen", num: true }, { key: "engaged", label: "Engagiert", num: true }, { key: "key_events", label: "Key Events*", num: true, tip: "GA4-Key-Events inkl. Nicht-Conversions (siehe Analytics)" }] });
  if (t === "Suchanfragen") node = table({ rows: a.search_queries, pageSize: 15, columns: [{ key: "query", label: "Search Term", render: k => `<div class="q">${esc(k.query)}</div><div class="s">${esc(CL_LABEL(k.cluster))}</div>` }, { key: "sessions", label: "Sitzungen", num: true }, { key: "engaged", label: "Engagiert", num: true }] });
  if (t === "Landingpages") node = table({ rows: a.landing, pageSize: 15, columns: [{ key: "page", label: "Final URL / Landingpage", render: k => `<span class="q path">${esc(k.page)}</span>` }, { key: "sessions", label: "Paid-Sitzungen", num: true }, { key: "engaged", label: "Engagiert", num: true }] });
  if (t === "Kampagnen × Monat") node = table({ rows: a.history_months, pageSize: 20, sort: { key: "month", dir: 1 }, columns: [{ key: "month", label: "Monat" }, { key: "campaign", label: "Kampagne", render: k => `<div class="q">${esc(k.campaign)}</div>${k.flags.length ? `<div class="s down">${k.flags.map(esc).join(" · ")}</div>` : ""}` },
    { key: "impressions", label: "Impr.", num: true, render: k => fmtN(k.impressions) }, { key: "clicks", label: "Klicks", num: true, render: k => fmtN(k.clicks) }, { key: "cost", label: "Kosten", num: true, render: k => fmtEur(k.cost) }, { key: "sessions", label: "Sitzungen", num: true }] });
  mount("ad-body", node);
}

/* ------------------------------------------------------------ approvals (Claude artifact db) */
/* Entscheidungen werden im db-Speicher des Claude-Artifacts abgelegt (Collection "decisions", ein Dokument je Entscheidung).
   Der Agent liest sie in seiner nächsten Session (ArtifactData), verarbeitet sie und setzt agent_status = "processed".
   Keine Entscheidung löst hier eine Website-Aktion aus. Lokal (ohne Claude-Viewer) ist der Speicher nicht verfügbar. */
const RS = { raw: {} };   // Live-Research (db „research“), alle Kunden – angewendet wird nur der gewählte Kunde
const DB = { state: "loading", reason: "", ns: null, canWrite: false, decisions: [], fromCache: false, error: "" };
const DEC = { implemented: ["Vollständig umgesetzt", "green"], partial: ["Teilweise umgesetzt", "green"], not_implemented: ["Noch nicht umgesetzt", "amber"], hold: ["On Hold", "amber"], reactivate: ["Reaktiviert", "blue"], wp_retry: ["WordPress-Draft erneut", "blue"], research_retry: ["Research nachholen", "blue"], approve: ["Approve", "green"], approve_override: ["Approve (Override)", "amber"], request_changes: ["Request changes", "amber"], reject: ["Reject", "red"], retry: ["Erneut versucht", "blue"] };
const AGENT = { pending: ["Waiting for agent", "amber"], processed: ["Processed by agent", "green"], superseded: ["Test phase · superseded", ""] };
async function initDb() {
  const fail = (reason, error = "") => { DB.state = "unavailable"; DB.reason = reason; DB.error = error; dbChanged(); };
  if (!window.claude || typeof window.claude.use !== "function") return fail("local");
  const timer = setTimeout(() => { if (DB.state === "loading") fail("timeout"); }, 10000);
  let db = null;
  try { db = await window.claude.use("db"); } catch (e) { db = null; }
  if (!db) { clearTimeout(timer); return fail("not_granted"); }
  DB.ns = db;
  try { const user = await window.claude.use("user"); DB.canWrite = user ? ((await user.isOwner()) ?? false) : false; } catch (e) { DB.canWrite = false; }
  db.collection("decisions").onSnapshot(snap => {
    clearTimeout(timer);
    DB.decisions = snap.docs.map(d => ({ _id: d.id, ...d.data() })).sort((a, b) => String(b.decided_at).localeCompare(String(a.decided_at)));
    DB.fromCache = snap.metadata.fromCache; DB.state = "ready"; dbChanged();
  }, err => { clearTimeout(timer); fail("error", err.code + ": " + err.message); });
  db.collection("research").onSnapshot(snap => {
    let changed = false;
    RS.raw = Object.fromEntries(snap.docs.map(d => [d.id, d.data()]));
    snap.docs.forEach(d => { const x = d.data(); if (clientOfDoc(x, d.id) === S.client && applyLiveResearch(oppOfDoc(x, d.id), x)) changed = true; });
    if (changed) { const k = parseHash().key; if (!WF_OPEN && !document.activeElement?.matches("textarea, input, select")) route(true); else if (k === "approvals") renderBoard(); updateBadges(); }
  }, () => { /* ohne Live-Research gilt der Git-Spiegel */ });
  db.collection("workflow").onSnapshot(snap => {
    WF.raw = Object.fromEntries(snap.docs.map(d => [d.id, { _id: d.id, ...d.data() }])); WF.live = !snap.metadata.fromCache || snap.size > 0;
    scopeWF();
    const k = parseHash().key;
    if (k === "approvals") { renderBoard(); renderTabs(); if (WF_OPEN && !document.activeElement?.matches("textarea, input, select")) openCard(WF_OPEN); }
    if (k === "overview" && !WF_OPEN) route(true); // Command Center spiegelt den echten Workflow-Zustand (Orb, Freigaben, Blocker)
    if ((parseHash().id || k === "opportunities") && !WF_OPEN && !document.activeElement?.matches("textarea, input, select") && !document.querySelector(".gate-dialog")) route(true); // Detailseite: Live-Status (ON HOLD/REJECT, Gates)
    document.querySelectorAll("[data-rr-opp]").forEach(el => { const o = S.d.opportunities.find(x => x.id === el.dataset.rrOpp); if (o && !el.closest("#wf-drawer")) el.outerHTML = researchActions(o, el.dataset.rrPlace); });
    updateBadges();
  }, () => { /* Board fällt auf den Git-Spiegel zurück */ });
}
const clientDecisions = () => DB.decisions.filter(x => (x.client_id || x.client) === S.client);
const latestDecision = itemId => clientDecisions().find(x => x.item_id === itemId);
function dbChanged() {
  updateBadges();
  const k = parseHash().key;
  if (k === "approvals") { renderDecisionLog(); renderStoreNotice(); renderBoard(); }
  if (k === "sources") { const el = $("#store-card"); if (el) el.outerHTML = storeCard(); }
  if (k === "overview" && !document.querySelector(".gate-dialog")) route(true);
}
function storeStatus() {
  if (DB.state === "loading") return ["Connecting…", "", "Connecting to the artifact's decision store."];
  if (DB.state === "ready") return DB.canWrite ? ["Connected", "green", "Freigaben werden persistent im Artifact gespeichert. Nach einer Aktion wird Claude über eine geplante Aufgabe angestoßen; ist das nicht möglich, verarbeitet Claude sie beim nächsten Lauf."] : ["Read-only", "amber", "Nur der Owner des Artifacts kann Freigaben erteilen."];
  const why = { local: "Lokale Vorschau – Freigaben sind nur im Claude-Artifact möglich.", timeout: "The decision store did not answer within 10 seconds. Saved decisions may not be shown.", not_granted: "Decision storage is not available in this view (signed out or not granted).", error: "The decision store reported an error: " + DB.error }[DB.reason] || "Not available.";
  return ["Not available", "red", why];
}
const storeCard = () => { const [l, c, t] = storeStatus(); const pend = clientDecisions().filter(x => x.agent_status === "pending").length;
  return `<div class="card" id="store-card"><div class="card-h"><h2>Approval store</h2>${chip(l, c, true)}</div><div class="card-b"><div class="kv">
    <div class="k">Storage</div><div>Claude artifact <code>db</code> · collection <code>decisions</code></div>
    <div class="k">Status</div><div>${esc(t)}</div>
    <div class="k">Decisions recorded</div><div>${DB.state === "ready" ? `${fmtN(clientDecisions().length)} · ${fmtN(pend)} waiting for the agent` : "Unknown"}</div>
    <div class="k">Mirror in Git</div><div><code>state/approvals.json → decision_log</code> · ${fmtN(S.d.approvals.decision_log.length)} entries (written by the agent after processing)</div>
    <div class="k">Website actions</div><div>None. A decision never changes the website.</div></div></div></div>`; };
function ga4Card() {
  const g = S.d.ga4, src = S.d.sources.ga4 || {};
  if (!g.available) return `<div class="card"><div class="card-h"><h2>Google Analytics 4</h2>${chip("Not available", "red", true)}</div></div>`;
  return `<div class="card"><div class="card-h"><h2>Google Analytics 4</h2>${statusChip(src.status === "connected" ? "Connected" : src.status || "Unknown")}</div><div class="card-b"><div class="kv">
    <div class="k">Property</div><div>${esc(g.property.name)} · ${esc(g.property.id)}</div><div class="k">Zugriff</div><div>${esc(src.access || "–")}</div>
    <div class="k">APIs</div><div>Data API ${esc(src.apis?.analytics_data_api || "?")} · Admin API ${esc(src.apis?.analytics_admin_api || "?")}</div>
    <div class="k">Last successful sync</div><div>${fmtDate(src.last_fetch)} ${freshness(src.last_fetch, 7)}</div>
    <div class="k">Data range</div><div>${fmtDate(g.first)} – ${fmtDate(g.fetch_range?.[1])} <span class="mini">(letzte Sitzung ${fmtDate(g.last)})</span></div>
    <div class="k">Qualität</div><div>Thresholding ${g.quality.thresholding ? "ja" : "nein"} · Sampling ${g.quality.sampling ? "ja" : "nein"} · Erfassung ≈ ${fmtPct(g.quality.capture_ratio, 0)} der GSC-Klicks · ${fmtN(g.quality.test_sessions_excluded)} Testsitzungen ausgeschlossen</div>
    <div class="k">Retention</div><div>${esc(g.property.retention || "–")}</div>
    <div class="k">Ads-Verknüpfung</div><div>${g.property.ads_links.map(esc).join(", ") || "keine"}</div>
    <div class="k">Limitierungen</div><div class="s">${(src.limitations || []).map(esc).join(" · ")}</div></div></div></div>`;
}
function adsCard() {
  const src = S.d.sources.google_ads || {}, a = S.d.ads, acc = src.account || {};
  const c = src.status === "connected_account_canceled" ? ["Connected", "green"] : src.status === "connected" ? ["Connected", "green"] : [src.status || "Unknown", ""];
  return `<div class="card"><div class="card-h"><h2>Google Ads</h2>${chip(c[0], c[1], true)}</div><div class="card-b"><div class="kv">
    <div class="k">Zugriff</div><div>${esc(src.access || "–")} · API ${esc(src.api_version || "–")}</div>
    <div class="k">MCC</div><div>${esc(src.mcc?.name || "–")} · ${esc(src.mcc?.id || "–")} · ${fmtN(src.client_accounts_total)} Kundenkonten</div>
    <div class="k">Spreewald</div><div>${esc(src.status_label || "")}</div>
    <div class="k">Konto</div><div>${esc(acc.name || "–")} · ${esc(acc.id || "–")} · <b>${esc(acc.status || "–")}</b>${acc.note ? `<div class="s">${esc(acc.note)}</div>` : ""}</div>
    <div class="k">Last check</div><div>${fmtDate(src.last_check)} ${freshness(src.last_check, 30)}</div>
    <div class="k">Last successful sync</div><div>${src.last_fetch ? fmtDate(src.last_fetch) : "Not available – Konto liefert keine API-Daten"}</div>
    <div class="k">Data range</div><div>${a.range ? `${esc(a.range[0])} – ${esc(a.range[1])} (Historie über GA4)` : "Not available"}</div>
    <div class="k">Fähigkeiten</div><div class="s">${Object.entries(src.capabilities || {}).map(([k, v]) => `${esc(k)}: ${esc(v)}`).join("<br>")}</div>
    <div class="k">Limitierungen</div><div class="s">${(src.limitations || []).map(esc).join(" · ")}</div></div></div></div>`;
}
function wpCard() {
  const w = S.d.sources.wordpress; if (!w) return "";
  const c = w.capabilities || {};
  const sb = w.sandbox_test, sbOk = sb?.status === "verified", ti = w.trustindex, ar = w.architecture, nx = w.next_test_proposal;
  const mTone = v => /^VERIFIED/.test(v) ? "green" : /BLOCKED/.test(v) ? "red" : "amber";
  const matrix = sb?.matrix ? `<table class="tbl mt" id="wp-matrix"><tbody>${sb.matrix.map(([k, v]) => `<tr><td>${esc(k)}</td><td>${chip(v, mTone(v), true)}</td></tr>`).join("")}</tbody></table>` : "";
  const tiHtml = !ti ? "" : `<details class="mt" id="wp-trustindex"><summary><b>Trustindex – technische Analyse</b> <span class="mini">(nur lesend, ${fmtDate(ti.checked)})</span></summary><div class="kv mt">
    <div class="k">Einbindung</div><div class="s">${esc(ti.embedding)}</div><div class="k">Ursache</div><div class="s">${esc(ti.cause)}</div>
    <div class="k">Auf 5401</div><div class="s">${ti.widgets_on_5401.map(x => `${esc(x.elementor_id)} · Abschnitt ${esc(x.section)} · Trustindex ${esc(x.trustindex_id)}`).join("<br>")}</div>
    <div class="k">Plugin</div><div class="s">${esc(ti.plugin)}</div><div class="k">Andere Seiten</div><div class="s">${esc(ti.sitewide)}</div>
    <div class="k">Gleiche Konfiguration</div><div class="s">${esc(ti.same_config)}</div><div class="k">Vorbild</div><div class="s">${esc(ti.related)}</div></div></details>`;
  const arHtml = !ar ? "" : `<details class="mt" id="wp-architecture"><summary><b>Architektur – Lösungsoptionen</b></summary><div class="s mt"><b>Ziel:</b> ${esc(ar.target)}</div>
    <div class="tbl-wrap mt"><table class="tbl"><thead><tr><th>Option</th><th>Darstellung</th><th>SEO</th><th>Neues Plugin</th><th>Ladezeit</th><th>API</th><th>Zentral</th><th>Sicherheit</th><th>Bewertung</th></tr></thead><tbody>
    ${ar.options.map(o => `<tr><td><b>${esc(o.id)}</b> ${esc(o.name)}</td><td>${esc(o.same_look)}</td><td>${esc(o.seo)}</td><td>${esc(o.new_plugin)}</td><td>${esc(o.load_time)}</td><td>${esc(o.api)}</td><td>${esc(o.central)}</td><td>${esc(o.security)}</td><td><b>${esc(o.verdict)}</b></td></tr>`).join("")}</tbody></table></div>
    <div class="kv mt"><div class="k">CREATE</div><div class="s">${esc(ar.create)}</div><div class="k">OPTIMIZE</div><div class="s">${esc(ar.optimize)}</div></div></details>`;
  const lt = w.landing_template, cfgW = (S.d.client && S.d.client.wordpress) || {};
  const ltHtml = !lt ? "" : `<details class="mt" id="wp-landing-template" open><summary><b>Landingpage-Vorlage 2026 (ID ${esc(lt.id)})</b> <span class="mini">– Standard für CREATE · nur lesend geprüft ${fmtDate(lt.checked)}</span></summary><div class="kv mt">
    <div class="k">Typ / Umfang</div><div class="s">${esc(lt.elementor_type)} · ${esc(lt.size)}</div>
    <div class="k">Struktur</div><div class="s">${lt.structure.map(esc).join("<br>")}</div>
    <div class="k">CTA / Formular</div><div class="s">${esc(lt.cta)} · ${esc(lt.forms)}</div>
    <div class="k">Trustindex</div><div class="s">${esc(lt.trustindex)}</div><div class="k">Alternation</div><div class="s">${esc(lt.alternation)}</div>
    <div class="k">Elementor-Einfügen</div><div class="s">${esc(lt.elementor_insert)}</div><div class="k">Über den Konnektor</div><div class="s">${esc(lt.connector)}</div></div>
    <table class="tbl mt" id="wp-template-answers"><tbody>${Object.entries(lt.answers).map(([k, v], i) => `<tr><td>${i + 1}</td><td class="s">${esc(v)}</td></tr>`).join("")}</tbody></table>
    <div class="callout amber mt"><b>Kleinste Änderung für den vollständigen Vorlagen-Weg (Freigabe nötig)</b><div class="s">${esc(lt.minimal_change)}</div></div></details>`;
  const s3 = w.s3_test, tp = w.trustindex_proposal, mp = w.optimize_migration_plan;
  const s3Tone = r => r.status === "ok" ? "green" : /ausstehend/.test(r.status) ? "amber" : /nicht verfügbar/.test(r.status) ? "" : "amber";
  const s3Html = !s3 ? "" : `<div class="callout ${/Passed/.test(s3.status) ? "green" : "amber"} mt" id="wp-s3"><b>${esc(s3.label)}</b> <span class="mini">${esc(s3.title)} · ${fmtDate(s3.date)}</span>
    <div class="s mt">${esc(s3.method)}</div>
    <div class="row mt" style="flex-wrap:wrap;gap:8px"><a class="btn sm" href="${esc(s3.target.preview_url)}" target="_blank" rel="noopener">Vorschau öffnen</a><a class="btn sm" href="${esc(s3.target.edit_url)}" target="_blank" rel="noopener">In Elementor öffnen</a><span class="mini">${esc(s3.target.preview_note)} · Draft ${esc(s3.target.id)} bleibt bestehen</span></div>
    <table class="tbl mt" id="wp-s3-results"><thead><tr><th>Prüfung</th><th>Ebene</th><th>Ergebnis</th></tr></thead><tbody>${s3.results.map(r => `<tr><td class="s">${esc(r.check)}</td><td class="mini">${esc(r.layer)}</td><td>${chip(r.status, s3Tone(r), true)}</td></tr>`).join("")}</tbody></table></div>`;
  const tpHtml = !tp ? "" : `<details class="mt" id="wp-trustindex-proposal" ${tp.manual_step ? "open" : ""}><summary><b>Trustindex-Referenz-Kopie</b> <span class="mini">(${esc(tp.status)})</span></summary>
    ${tp.blocker ? `<div class="callout amber mt s">${esc(tp.blocker)}</div>` : ""}
    ${tp.manual_step ? `<div class="mt"><b>Dein Schritt im Elementor-Editor (ca. 2 Minuten)</b><ol class="list">${tp.manual_step.map(x => `<li>${esc(x)}</li>`).join("")}</ol></div>` : ""}
    ${tp.prepared ? `<div class="s mt"><b>Vorbereitet:</b> ${esc(tp.prepared.offline_check)} · Kopie „${esc(tp.prepared.copy_title)}“ · ${esc(tp.prepared.original)} · ${esc(tp.prepared.then)}</div>` : ""}
    <details class="mt"><summary class="mini">Ursprünglicher Plan</summary>${ul(tp.steps)}<div class="mini">${esc(tp.why_copy)}</div></details></details>`;
  const fkHtml = s3?.focus_keyphrase ? `<div class="callout amber mt" id="wp-focuskw"><b>Yoast Focus Keyphrase: ${esc(s3.focus_keyphrase.result)}</b>${ul(s3.focus_keyphrase.paths)}<div class="s">${esc(s3.focus_keyphrase.fallback)}</div></div>` : "";
  const mpHtml = !mp ? "" : `<details class="mt" id="wp-migration"><summary><b>Migrationsplan Bestandsseiten (${esc(mp.pages)})</b> <span class="mini">(${esc(mp.status)})</span></summary><div class="s mt">${esc(mp.assessment)}</div><div class="s mt">${esc(mp.approach)}</div>${ul(mp.phases)}<div class="callout amber mt s">${esc(mp.rollback)}</div></details>`;
  const nxHtml = !nx ? "" : `<div class="callout amber mt" id="wp-next-test"><b>${esc(nx.title || "Vorgeschlagener nächster Test")} (${esc(nx.status)})</b><div class="s">${esc(nx.test)}</div><div class="s mt">Rahmen: ${esc(nx.scope)}</div>${ul(nx.checks)}<div class="mini">Nicht enthalten: ${esc(nx.not_included)}</div></div>`;
  const sbHtml = !sb ? "" : `<div class="callout ${sbOk ? "green" : "amber"} mt" id="wp-sandbox"><b>${esc(sb.label)}</b>${matrix}
    <div class="s">Test vom ${fmtDate(sb.date)} · Quelle: Seite ${esc(sb.source_page.id)} (${esc(sb.source_page.use)}) – ${sb.source_page.unchanged ? "<b>unverändert</b> (modified " + esc(sb.source_page.modified_after) + ")" : "<b>GEÄNDERT – prüfen!</b>"}</div>
    <div class="kv mt"><div class="k">Test-Draft</div><div>${esc(sb.test_draft.title)} · ID ${esc(sb.test_draft.id)} · ${esc(sb.test_draft.status)} · ${esc(sb.test_draft.content)}<br>
      <a href="${esc(sb.test_draft.edit_url)}" target="_blank" rel="noopener">In Elementor öffnen</a> · <a href="${esc(sb.test_draft.preview_url)}" target="_blank" rel="noopener">Vorschau</a> <span class="mini">(${esc(sb.test_draft.preview_note)})</span><br><span class="mini">Löschen: ${esc(sb.test_draft.delete)}</span></div>
    <div class="k">Schreibvorgänge</div><div class="s">${sb.write_ops.map(o => `${esc(o.op)} → ${esc(o.result)}<br><span class="mini">${esc(o.payload)}</span>`).join("<br>")}</div>
    <div class="k">Tests</div><div class="s">${Object.entries(sb.results).map(([k, v]) => `${esc(k)}: ${esc(v)}`).join("<br>")}</div>
    <div class="k">Vergleich</div><div class="s">${Object.entries(sb.comparison).map(([k, v]) => `<b>${esc(k.replace(/_/g, " "))}</b>: ${v.length ? v.map(esc).join(" · ") : "–"}`).join("<br>")}</div></div>
    <div class="mt"><b>Erkenntnisse</b>${ul(sb.findings)}</div><div class="mt"><b>Optionen (Entscheidung offen)</b>${ul(sb.options)}</div>${tiHtml}${arHtml}</div>${s3Html}${fkHtml}${tpHtml}${mpHtml}${ltHtml}`;
  return `<div class="card" id="wp-card"><div class="card-h"><h2>WordPress</h2>${chip(sb ? (sbOk ? "Sandbox-Test bestanden" : "Elementor Write: PARTIAL") : "Verbunden · nur lesend geprüft", sb && !sbOk ? "amber" : "green", true)}</div><div class="card-b"><div class="kv">
    <div class="k">Zugriff</div><div>${esc(w.access)}</div><div class="k">Rolle</div><div>${esc(w.role)}</div>
    <div class="k">Editor</div><div>${esc(w.editor)}</div><div class="k">SEO</div><div>${esc(w.seo)}</div>
    <div class="k">CREATE Draft</div><div>${esc(c.create_draft)}</div><div class="k">OPTIMIZE</div><div>${esc(c.optimize_existing)}</div>
    <div class="k">Preview</div><div>${esc(c.preview)}</div><div class="k">Publish</div><div><b>${esc(c.publish)}</b></div>
    <div class="k">Rollback</div><div>${esc(c.rollback)}</div>
    <div class="k">Geprüft</div><div>${fmtDate(w.checked)} · Zugangsdaten: ${esc(w.credentials)}</div></div>
    ${sbHtml}${(w.risks || []).length ? `<div class="callout amber mt"><b>Vor dem ersten Schreibzugriff</b>${ul(w.risks)}</div>` : ""}
    <div class="s mt">Workflow-Ziel: Gate 2 → WordPress-Draft → QA → finale Freigabe → Veröffentlichen. Nie automatisch: Veröffentlichen, URL/Slug, Redirects, Canonical, Indexierung, Plugin-/Server-Konfiguration.</div></div></div>`;
}
function kpCard() {
  const k = S.d.sources.keyword_planner || {};
  return `<div class="card"><div class="card-h"><h2>Google Keyword Planner</h2>${chip(k.label || "Not used", "", true)}</div><div class="card-b"><div class="kv">
    <div class="k">Status</div><div>Bewusst nicht genutzt (Entscheidung ${fmtDate(k.decided)})</div>
    <div class="k">Begründung</div><div class="s">${esc(k.reason || "–")}</div>
    <div class="k">Keyword-Quelle</div><div>Semrush (primär) + GSC (tatsächliche Queries)</div></div></div></div>`;
}
function decisionSummary() {
  if (DB.state !== "ready") return `<span class="mini">${esc(storeStatus()[2])}</span>`;
  const d = clientDecisions(), pend = d.filter(x => x.agent_status === "pending").length;
  return d.length ? `${fmtN(d.length)} decisions recorded · <b>${fmtN(pend)}</b> waiting for the agent` : `No decisions recorded yet.`;
}
function updateBadges() {
  if (!S.d) return;
  const drafts = wfCards().filter(c => decOf(wfDoc(c.id)) === "active" && ["draft", "implement"].includes(wfCol(wfDoc(c.id)))).length; // Entwürfe/Umsetzungen, die auf dich warten
  $("#nav-approvals").textContent = drafts || "";
}
/** Search → Business für eine Opportunity: Cluster-Funnel + eigene Landingpage (GA4/Ads), gleiche Zahlen wie auf der Funnel-Seite */
function oppBusinessCard(o) {
  const f = S.d.funnel?.clusters.find(c => c.cluster === o.gsc_cluster);
  const norm = p => p ? (p.split("?")[0].toLowerCase().replace(/\/+$/, "") || "/") : null;
  const lp = o.existing_page ? S.d.funnel.pages.find(p => p.page === norm(o.existing_page)) : null;
  if (!f && !lp) return `<div class="card"><div class="card-h"><h2>Search → Business</h2></div><div class="card-b"><span class="mini">Kein passender Cluster mit GA4-/Ads-Daten.</span></div></div>`;
  const e = f?.engagement;
  return `<div class="card"><div class="card-h"><div><h2>Search → Business</h2><div class="hint">GA4 + Ads-Historie · ${fmtDate(S.d.funnel.window[0])} – ${fmtDate(S.d.funnel.window[1])}</div></div><a href="#funnel" class="mini">Funnel →</a></div><div class="card-b"><div class="kv">
    ${f ? `<div class="k">Cluster „${esc(CL_LABEL(f.cluster))}“</div><div>${fmtN(e.sessions)} Sitzungen · ${fmtN(e.engaged)} engagiert · Funnel Intent ${fmtN(e.micro_sessions)} Sitz. · <b>${fmtN(leadsOf(e))} Leads</b> (${e.lead_form} Form · ${e.lead_contact} Kontakt)</div>
    <div class="k">Paid-Historie</div><div>${f.paid.keyword_cost ? `${fmtEur(f.paid.keyword_cost)} für ${f.paid.keyword_clicks} Klicks (2023–24, Keyword-Ebene)` : f.paid.campaigns.length ? "nur Kampagnenwerte (unplausibel)" : "keine"}</div>` : ""}
    ${lp ? `<div class="k">Diese Seite</div><div>${fmtN(lp.ga4_sessions)} Sitzungen (${fmtN(lp.ga4_organic)} organisch) · Engagement ${lp.eng_rate === null || lp.eng_rate === undefined ? "–" : fmtPct(lp.eng_rate, 0)} · Intent ${fmtN(lp.micro_sessions)} · <b>${fmtN(leadsOf(lp))} Leads</b> (${lp.lead_form} F · ${lp.lead_contact} K)${lp.paid_sessions_hist ? ` · ${fmtN(lp.paid_sessions_hist)} Paid-Sitzungen (hist.)` : ""}</div>` : o.existing_page ? `<div class="k">Diese Seite</div><div class="s">Keine GA4-Sitzungen im Zeitraum</div>` : ""}
    </div>${f ? `<div class="row mt">${f.signals.filter(x => ["weak", "paid", "lead", "intent", "nolead"].includes(x.kind)).map(x => chip(SIG_LABEL[x.kind], SIG[x.kind])).join("")}</div>` : ""}</div></div>`;
}
/* ------------------------------------------------------------ Research Log / Evidence (Audit Trail) */
/* Eine Event-Quelle (state/research_log.json + evidence.json) für Research Log, Research Evidence und Agent Activity. */
const RLD = () => S.d.research_log || { events: [], sources: [], findings: [], summary: {}, actions: {}, source_types: {} };
const srcMap = () => Object.fromEntries(RLD().sources.map(s => [s.id, s]));
const ST_COLOR = { gsc: "blue", ga4: "blue", semrush: "amber", website: "green", competitor: "red", web_search: "", agent: "" };
const RLF = { opp: "", type: "", action: "", date: "", q: "" };
const NA_TXT = "metadata unavailable";
function rlWhen(at, prec) {
  if (!at) return NA_TXT;
  if (prec === "date" || at.length === 10) return `${fmtDate(at)} <span class="s">· Uhrzeit nicht protokolliert</span>`;
  return `${fmtDateTime(at)}${prec === "commit" ? ` <span class="s">· Zeitpunkt des Commits</span>` : ""}`;
}
function semrushBlock(s) {
  const m = s.semrush || {};
  const rows = (m.results || []).map(r => r.url ? `<div>#${esc(r.position)} ${esc(r.domain)} → <a href="${esc(r.url)}" target="_blank" rel="noopener">${esc(r.url)}</a></div>` : `<div>${esc(r.keyword)} · Vol. ${fmtN(r.volume)} · KD ${fmtD(r.kd, 0)} · CPC ${fmtD(r.cpc, 2)}</div>`).join("");
  return `<div class="rl-sem"><div class="kv"><div class="k">Report</div><div><b>Semrush · ${esc(m.report)}</b> <code>${esc(m.endpoint)}</code></div>
    <div class="k">Keyword</div><div>${esc(m.keyword)}</div><div class="k">Database</div><div>${esc(m.database)}${m.display_limit ? ` · Top ${esc(m.display_limit)}` : ""}</div>
    <div class="k">Ergebnisse</div><div>${fmtN(m.results_count)}</div>
    <div class="k">Kosten</div><div>${Number.isInteger(m.units) ? `<b>${fmtN(m.units)} Units</b>` : `<span class="s">${esc(m.units_note || NA_TXT)}</span>`}</div>
    <div class="k">Abruf</div><div>${chip(m.mode === "live" ? "Live query" : "Cache hit", m.mode === "live" ? "amber" : "green")} ${rlWhen(s.fetched, s.fetched_precision)}${m.mode_note ? `<div class="s">${esc(m.mode_note)}</div>` : ""}</div>
    <div class="k">Rohdaten</div><div class="s path">${esc(m.raw_id || m.raw_path || "–")}</div></div>
    ${rows ? `<div class="rl-res">${rows}</div>` : ""}
    <div class="s mt">${m.link ? `<a href="${esc(m.link)}" target="_blank" rel="noopener">In Semrush öffnen ↗</a>` : esc(m.link_note || "Kein Semrush-Link verfügbar – Parameter und Ergebnisse oben dokumentiert.")}</div></div>`;
}
function srcItem(s, full = false) {
  const t = RLD().source_types[s.type] || s.type, m = s.meta || {};
  const head = `${chip(t, ST_COLOR[s.type] || "")} ${s.url ? `<a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.title)}</a>` : `<b>${esc(s.title)}</b>`} <span class="mini">${esc(s.id)}</span>`;
  const sub = [s.domain && s.url ? esc(s.domain) : "", s.url ? `<span class="path">${esc(s.url)}</span>` : "", `Abruf: ${rlWhen(s.fetched, s.fetched_precision)}`, s.error ? `<span class="down">nicht abrufbar (${esc(s.error.slice(0, 60))})</span>` : "",
    m.property ? `Property ${esc(m.property)}` : "", m.period ? `Zeitraum ${esc(m.period)}` : "", m.dimensions ? `Dimensionen ${esc(m.dimensions)}` : "", m.filter ? `Filter ${esc(m.filter)}` : "", m.tool ? esc(m.tool) : "", m.note ? esc(m.note) : ""].filter(Boolean).join(" · ");
  return `<div class="rl-src">${head}<div class="s">${sub}</div>${full && s.type === "semrush" ? semrushBlock(s) : ""}</div>`;
}
/** „N Quellen anzeigen“ für ein Finding */
function findingRefs(f) {
  const M = srcMap(), ss = f.source_ids.map(i => M[i]).filter(Boolean);
  return `<div class="rl-find"><div>${esc(f.text)}</div>${ss.length ? `<details><summary class="mini">${ss.length} ${ss.length === 1 ? "Quelle" : "Quellen"} anzeigen</summary>${ss.map(s => srcItem(s)).join("")}</details>` : `<span class="mini">ohne Quellenbeleg</span>`}</div>`;
}
const oppFindings = (opp, sec) => RLD().findings.filter(f => f.opp === opp && (!sec || f.section === sec));
function evidenceCard(o) {
  const D = RLD(), src = D.sources.filter(s => (s.opp_ids || []).includes(o.id));
  if (!src.length && !oppFindings(o.id).length) return "";
  const LABEL = { gsc: "GSC", semrush: "Semrush", competitor: "Competitor Websites", website: "Own Website", ga4: "GA4", web_search: "Web Search", agent: "Agent" };
  const order = ["gsc", "semrush", "competitor", "website", "ga4", "web_search", "agent"].filter(t => src.some(s => s.type === t));
  const ev = D.events.filter(e => e.opp === o.id);
  return `<div class="card" id="rs-evidence"><div class="card-h"><div><h2>Research Evidence</h2><div class="hint">${fmtN(src.length)} Quellen · ${fmtN(oppFindings(o.id).length)} belegte Erkenntnisse · ${fmtN(ev.length)} Log-Einträge</div></div><a href="#research-log" class="mini" data-rl-opp="${esc(o.id)}">Im Research Log ansehen →</a></div>
    <div class="card-b">${order.map(t => { const xs = src.filter(s => s.type === t); return `<details class="rl-grp"><summary>${chip(`${LABEL[t]} (${xs.length})`, ST_COLOR[t] || "")}</summary>${xs.map(s => srcItem(s, true)).join("")}</details>`; }).join("")}
    ${oppFindings(o.id).length ? `<h4>Belegte Erkenntnisse</h4>${oppFindings(o.id).map(f => `<div class="row" style="align-items:flex-start"><span class="chip outline">${esc(f.section)}</span>${findingRefs(f)}</div>`).join("")}` : ""}</div></div>`;
}
function rlEvent(e) {
  const D = RLD(), M = srcMap(), o = S.d.opportunities.find(x => x.id === e.opp), ss = (e.source_ids || []).map(i => M[i]).filter(Boolean);
  const fs = (e.finding_ids || []).map(i => D.findings.find(f => f.id === i)).filter(Boolean);
  return `<article class="rl-ev" data-ev="${esc(e.id)}"><div class="rl-head"><span class="rl-when">${rlWhen(e.at, e.at_precision)}</span>${e.opp ? ` — <a href="#opp-${esc(e.opp)}">${esc(e.opp)}${o ? " " + esc(o.name) : ""}</a>` : ""}</div>
    <h3>${esc(e.title || D.actions[e.action] || e.action)} ${chip(D.actions[e.action] || e.action, "outline")}${e.units ? chip(fmtN(e.units) + " Units", "amber") : ""}${e.units === null ? chip("Units: " + NA_TXT, "") : ""}${e.superseded ? chip(e.superseded, "") : ""}</h3>
    ${e.summary ? `<p>${esc(e.summary)}</p>` : ""}
    ${e.found ? `<div><b>Gefunden:</b> ${esc(e.found)}</div>` : ""}
    ${e.insight ? `<div class="mt"><b>Erkenntnis:</b> ${esc(e.insight)}</div>` : ""}
    ${fs.length ? `<div class="mt">${fs.map(findingRefs).join("")}</div>` : ""}
    ${ss.length ? `<details class="mt" ${ss.length <= 3 ? "open" : ""}><summary><b>Quellen (${ss.length})</b></summary>${ss.map(s => srcItem(s, true)).join("")}</details>` : ""}
    ${(e.links || []).map(l => `<a class="mini" href="${esc(l.url)}" target="_blank" rel="noopener">→ ${esc(l.label)}</a>`).join(" ")}</article>`;
}
function rlMatch(e) {
  const M = srcMap(), ss = (e.source_ids || []).map(i => M[i]).filter(Boolean);
  if (RLF.opp && e.opp !== RLF.opp) return false;
  if (RLF.action && e.action !== RLF.action) return false;
  if (RLF.type && !ss.some(s => s.type === RLF.type) && !(RLF.type === "agent" && !ss.length)) return false;
  if (RLF.date && (e.at || "").slice(0, 10) !== RLF.date) return false;
  if (RLF.q) { const q = RLF.q.toLowerCase(); const hay = [e.opp, e.title, e.summary, e.found, e.insight, ...ss.map(s => [s.title, s.domain, s.url, s.semrush?.keyword].join(" "))].join(" ").toLowerCase(); if (!hay.includes(q)) return false; }
  return true;
}
pages["research-log"] = () => {
  const D = RLD(), sm = D.summary || {}, b = D.semrush_budget || {};
  const dates = [...new Set(D.events.map(e => (e.at || "").slice(0, 10)))].sort().reverse();
  const opts = (arr, cur) => arr.map(([v, l]) => `<option value="${esc(v)}" ${v === cur ? "selected" : ""}>${esc(l)}</option>`).join("");
  view().innerHTML = `<div class="page-head"><div><h1>Research Log</h1><div class="sub">Arbeitsprotokoll des SEO-Agenten: was gemacht wurde, was gefunden wurde, auf welchen Quellen es beruht. Kein Debug-Log, keine internen Gedankengänge.</div></div></div>
    <div class="kpis k4">
      <div class="kpi card"><div class="k-label">Log-Einträge</div><div class="k-val">${fmtN(sm.events)}</div><div class="s">${fmtN(sm.sources)} Quellen · ${fmtN(sm.findings)} belegte Erkenntnisse</div></div>
      <div class="kpi card"><div class="k-label">Semrush-Units (protokolliert)</div><div class="k-val">${fmtN(sm.semrush_units_known)}</div><div class="s">${Object.entries(sm.semrush_by_report || {}).map(([r, x]) => `${esc(r)}: ${x.queries} Abfr. · ${fmtN(x.units)} Units${x.unknown ? ` (${x.unknown}× Kosten unbekannt)` : ""}`).join("<br>") || "keine Abfragen"}</div></div>
      <div class="kpi card"><div class="k-label">Semrush-Kontostand</div><div class="k-val">${fmtN(b.balance)}</div><div class="s">Reserve ${fmtN(b.reserve)} · Stand ${fmtDate(b.checked_at)} · ${b.automatic_read ? "automatisch gelesen" : "fortgeschrieben (Konnektor liefert keinen Kontostand)"}</div></div>
      <div class="kpi card"><div class="k-label">SERP-Kosten</div><div class="k-val">${fmtN(b.cost_per_line * b.display_limit)}</div><div class="s">Units je Keyword (Top ${fmtN(b.display_limit)} × ${fmtN(b.cost_per_line)})</div></div>
    </div>
    <div class="card mt"><div class="card-b rl-filters">
      <label>Opportunity<select data-f="opp"><option value="">Alle</option>${opts([...new Set(D.events.map(e => e.opp).filter(Boolean))].map(x => [x, x]), RLF.opp)}</select></label>
      <label>Source Type<select data-f="type"><option value="">Alle</option>${opts(Object.entries(D.source_types), RLF.type)}</select></label>
      <label>Action Type<select data-f="action"><option value="">Alle</option>${opts(Object.entries(D.actions).filter(([k]) => D.events.some(e => e.action === k)), RLF.action)}</select></label>
      <label>Datum<select data-f="date"><option value="">Alle</option>${opts(dates.map(d => [d, fmtDate(d)]), RLF.date)}</select></label>
      <label class="grow">Suche<input type="search" data-f="q" value="${esc(RLF.q)}" placeholder="Keyword, Domain, Opportunity …"></label>
    </div></div>
    ${(() => { const live = Object.entries(wfAll()).filter(([, w]) => w.research_retry); return live.length ? `<div class="card mt"><div class="card-h"><div><h2>Research-Retries</h2><div class="hint">Live aus dem Workflow · der Agent protokolliert Ergebnisse anschließend als Log-Einträge</div></div></div><div class="card-b">${live.map(([id, w]) => { const rr = w.research_retry, [l, c] = RR_LABEL[rr.status] || [rr.status, ""]; return `<div class="row">${chip(l, c, true)}<a href="#opp-${esc(id)}">${esc(id)}</a><span class="s">angefordert ${fmtDateTime(rr.requested_at)} · ${esc((rr.components || []).join(", "))} · ${fmtN((rr.done || []).length)}/${fmtN((rr.components || []).length)}${rr.block_reason ? ` · ${esc(rr.block_reason)}` : ""}</span></div>`; }).join("")}</div></div>` : ""; })()}
    <div id="rl-list" class="mt"></div>`;
  const draw = () => { const xs = D.events.filter(rlMatch).slice().reverse(); $("#rl-list").innerHTML = xs.length ? xs.map(rlEvent).join("") : `<div class="card empty">Keine Einträge für diese Filter.</div>`; };
  view().querySelectorAll("[data-f]").forEach(el => el.addEventListener(el.tagName === "INPUT" ? "input" : "change", () => { RLF[el.dataset.f] = el.value; draw(); }));
  draw();
};
document.addEventListener("click", e => { const a = e.target.closest("[data-rl-opp]"); if (a) { Object.assign(RLF, { opp: a.dataset.rlOpp, type: "", action: "", date: a.dataset.rlDate || "", q: "" }); } });
/* ------------------------------------------------------------ Current Page Diagnosis & Ranking Protection (OPTIMIZE/MERGE) */
const TIER = { critical: ["Kritisch", "red"], high: ["Wichtig", "amber"], watch: ["Beobachten", "blue"], off_topic: ["Themenfremd", ""], release: ["Abgeben", ""] };
const ACT = { KEEP: "green", EDIT: "amber", "KEEP/EDIT": "amber", NEW: "blue", REMOVE: "red", REDUCE: "red" };
const actChip = a => chip(a, ACT[a] || "");
const itemList = xs => (xs || []).length ? `<ul class="list">${xs.map(x => typeof x === "string" ? `<li>${esc(x)}</li>` : `<li><b>${esc(x.item)}</b><div class="s">${esc(x.reason || "")}${x.evidence ? ` · Beleg: ${esc(x.evidence)}` : ""}${x.accepted_loss ? ` · In Kauf genommen: ${esc(x.accepted_loss)}` : ""}</div></li>`).join("")}</ul>` : `<span class="mini">–</span>`;
function protectionTable(rp, limit = 0) {
  const qs = limit ? rp.queries.filter(q => ["critical", "high"].includes(q.tier)).slice(0, limit) : rp.queries;
  return `<div class="tbl-wrap"><table><thead><tr><th>Query</th><th>Schutz</th><th class="num">Klicks</th><th class="num">Impr.</th><th class="num">Pos.</th><th class="num">Pos. 90d</th><th>Getragen von (bestehender Inhalt)</th></tr></thead><tbody>
    ${qs.map(q => `<tr><td class="q">${esc(q.query)}${q.source ? `<div class="s">${esc(q.source)}</div>` : ""}</td><td>${chip(...(TIER[q.tier] || [q.tier, ""]))}</td><td class="num">${q.clicks == null ? "–" : fmtN(q.clicks)}</td><td class="num">${q.impressions == null ? "–" : fmtN(q.impressions)}</td><td class="num">${fmtD(q.position)}</td><td class="num">${q.pos_90d == null ? "–" : fmtD(q.pos_90d)}</td>
      <td class="s">${(q.supported_by || []).map(h => `${esc(h.element)}: „${esc((h.text || "").slice(0, 60))}“${h.in === "Text" ? " (Text)" : ""}`).join("<br>") || (rp.content_mapped ? "nicht eindeutig zugeordnet" : "Seitenprofil fehlt")}</td></tr>`).join("") || `<tr><td colspan="7" class="empty">Keine Schutz-Queries</td></tr>`}</tbody></table></div>`;
}
/** Gate-1-Block: Warum überhaupt ändern? */
function diagnosisBrief(o) {
  const P = o.research?.P_diagnosis, rp = o.ranking_protection;
  if (!rp && !P) return "";
  const lr = rp?.loss_risk;
  return `<div class="g1-diag"><h4>Warum überhaupt ändern? – Current Page Diagnosis</h4>
    ${P ? `<div class="grid g2"><div><b>Funktioniert bereits gut</b>${ul(P.works_well)}</div><div><b>Aktuell schwach</b>${ul(P.weak)}</div><div><b>Fehlt</b>${ul(P.missing)}</div><div><b>Empfohlene Änderungen</b>${ul(P.recommended_changes)}<b>Expected SEO Benefit</b>${ul(P.expected_benefit)}</div></div>` : `<div class="notice">Diagnose im Dossier ausstehend – unten die automatisch ermittelte Ranking Protection.</div>`}
    ${rp ? `<div class="mt"><b>Ranking Protection</b> <span class="s">${fmtN(rp.strength.critical)} kritische · ${fmtN(rp.strength.high)} wichtige Queries · Seite ${esc({ strong: "stark", moderate: "moderat", weak: "schwach" }[rp.strength.level])} → ${esc(rp.strength.mode)}</span>${protectionTable(rp, 6)}</div>` : ""}
    ${lr ? `<div class="row mt"><b>Risk of Ranking Loss</b> ${riskChip(lr.level, "")}<span class="s">${esc(lr.reason)}</span></div>` : ""}
    ${P?.sensitive_changes?.length ? `<h4>Sensitive Changes</h4><div class="tbl-wrap"><table><thead><tr><th>Element</th><th>Current</th><th>Proposed</th><th>Reason</th><th>Ranking risk</th></tr></thead><tbody>${P.sensitive_changes.map(x => `<tr><td><b>${esc(x.element)}</b></td><td class="s">${esc(x.current)}</td><td>${esc(x.proposed)}</td><td class="s">${esc(x.reason)}</td><td class="s">${esc(x.ranking_risk)}</td></tr>`).join("")}</tbody></table></div>` : ""}
    ${P?.not_changed?.length ? `<div class="s mt">Unverändert: ${esc(P.not_changed.join(" · "))}. URL-/Canonical-/Redirect-Änderungen werden nie automatisch umgesetzt.</div>` : ""}</div>`;
}
/** Detail: KEEP / IMPROVE / ADD / REMOVE + Change Summary + vollständige Schutzliste (inkl. Companion) */
function diagnosisCard(o) {
  const P = o.research?.P_diagnosis, rp = o.ranking_protection;
  if (!rp && !P) return "";
  return `<div class="card" id="rs-diagnosis"><div class="card-h"><div><h2>Current Page Diagnosis &amp; Ranking Protection</h2><div class="hint">Preserve what works → fix what is weak → add what is missing. ${P?.principle ? esc(P.principle) : ""}</div></div>${rp ? riskChip(rp.loss_risk.level, "Ranking loss: ") : ""}</div><div class="card-b">
    ${P ? `<div class="grid g2"><div><h4>${actChip("KEEP")} unbedingt erhalten</h4>${itemList(P.keep)}</div><div><h4>${actChip("EDIT")} IMPROVE – verbessern</h4>${itemList(P.improve)}</div>
      <div><h4>${actChip("NEW")} ADD – fehlt aktuell</h4>${itemList(P.add)}</div><div><h4>${actChip("REMOVE")} REMOVE / REDUCE</h4>${itemList(P.remove)}</div></div>
      ${P.change_summary?.length ? `<h4>Change Summary</h4><div class="tbl-wrap"><table><thead><tr><th>Bereich</th><th>Aktion</th><th>Grund</th><th>SEO-Risiko</th></tr></thead><tbody>${P.change_summary.map(x => `<tr><td>${esc(x.area)}</td><td>${actChip(x.action)}</td><td class="s">${esc(x.reason)}</td><td>${esc(x.seo_risk)}</td></tr>`).join("")}</tbody></table></div>` : ""}` : ""}
    ${rp ? `<h4>Ranking Protection List · ${esc(rp.url)}</h4><div class="s">GSC Query × Page (16 Monate) + vorhandene Semrush-Rankings · Inhalte zugeordnet per Seitenprofil ${rp.profile_fetched ? fmtDateTime(rp.profile_fetched) : "– fehlt"} · Monitoring nach Veröffentlichung T+7/14/30/60/90 gegen diese Baseline</div>${protectionTable(rp)}
      ${(rp.companions || []).map(c => `<h4>Companion ${esc(c.url)}: eigene Rankings schützen</h4><div class="s">„Abgeben“ = Queries, die bewusst zur Zielseite wandern sollen; alle anderen bleiben geschützt.</div>${protectionTable({ ...c, content_mapped: false })}`).join("")}` : ""}
  </div></div>`;
}
/* ------------------------------------------------------------ Gate 1: vier Fragen + Kannibalisierung (eine Darstellung für Drawer und Detail) */
const RISK = { high: ["High", "red"], medium: ["Medium", "amber"], low: ["Low", "green"], unknown: ["Nicht bewertbar", ""] };
const riskChip = (r, pre = "Cannibalization: ") => { const [l, c] = RISK[r] || [r, ""]; return chip(pre + l, c, true); };
/** Companion-Maßnahmen: vom Agenten im Dossier geprüft (Vorrang) oder von der Engine erkannt */
const companionsOf = o => (o.research?.H_ia?.companion?.length ? o.research.H_ia.companion.map(c => ({ ...c, reviewed: true })) : (o.cannibalization?.companions || []));
/** Was genau wird gemacht: Agent-Empfehlung (kann vom Opportunity-Typ abweichen, z. B. DO NOT CREATE → OPTIMIZE) */
function agentPlan(o) {
  const c = o.cannibalization || {}, comp = companionsOf(o).filter(x => x.direction !== "release");
  return { action: c.action || o.type, url: c.action_url || o.existing_page || o.planned_url, changed: !!c.changed, decision: c.decision || o.type, companions: comp };
}
function pagePreview(o) {
  const F = o.research?.F_scope, G = o.research?.G_structure;
  if (!F) return `<div class="notice">Seiten-Scope noch nicht recherchiert – Research ausstehend. Gate 1 wäre nur als Override möglich.</div>`;
  const topics = F.topics || (G?.sections || []).map(s => s.h2);
  return `${F.page_purpose || F.core_message ? `<div class="callout"><b>Page Purpose:</b> ${esc(F.page_purpose || F.core_message)}</div>` : ""}
    <div class="grid g2 mt"><div><h4>Themen auf der Seite</h4>${ul(topics)}</div>
    <div><h4>Bewusst nicht enthalten</h4>${(F.not_on_page || []).length ? `<ul class="list">${F.not_on_page.map(x => `<li>${esc(x.topic)}</li>`).join("")}</ul>` : "–"}
      ${F.audience?.length ? `<h4>Zielgruppen</h4><div>${esc(F.audience.join(" · "))}</div>` : ""}
      ${F.delimitation?.length ? `<h4>Geplante Abgrenzung</h4><div>${F.delimitation.map(d => esc(d.service.replace(/ \(.*\)$/, ""))).join(" ≠ ")}</div>` : ""}</div></div>
    ${G ? `<h4>Rough Page Structure</h4><ol class="rs-outline compact"><li><span class="chip outline">H1</span> ${G.h1_action ? actChip(G.h1_action) : ""} ${esc(G.h1)}</li>${(G.sections || []).map(s => `<li><span class="chip outline">H2</span> ${s.action ? actChip(s.action) : ""} ${esc(s.h2)}${s.existing && s.existing !== "gleich" ? ` <span class="s">(bisher: ${esc(s.existing)})</span>` : ""}</li>`).join("")}</ol>` : ""}`;
}
function cannibalBlock(o, full = false) {
  const c = o.cannibalization; if (!c) return "";
  const comp = companionsOf(o), plan = agentPlan(o);
  const rows = (c.affected || []).filter(a => a.share >= 0.02 || full);
  return `<div class="row">${riskChip(c.risk)}${plan.changed ? chip(`Agent: ${o.type} → ${plan.decision}`, "amber", true) : chip(`Agent: ${c.decision}`, "outline")}</div>
    <div class="mt">${(c.why || []).map(w => `<div>${esc(w)}</div>`).join("")}</div>
    ${rows.length ? `<h4>Affected URLs</h4><div class="tbl-wrap"><table><thead><tr><th>URL</th><th class="num">Impr.</th><th class="num">Anteil</th><th class="num">Ø Pos.</th><th>Top-Queries</th></tr></thead><tbody>
      ${c.target_stats ? `<tr><td class="path"><b>${esc(c.target)}</b> <span class="s">Ziel</span></td><td class="num">${fmtN(c.target_stats.impressions)}</td><td class="num">${fmtPct(c.target_stats.share, 0)}</td><td class="num">${fmtD(c.target_stats.position)}</td><td class="s">${esc((c.target_stats.top_queries || []).join(" · "))}</td></tr>` : ""}
      ${rows.map(a => `<tr><td class="path">${esc(a.url)}${a.semantic_overlap ? ` <span class="s">· thematisch überlappend</span>` : ""}</td><td class="num">${fmtN(a.impressions)}</td><td class="num">${fmtPct(a.share, 0)}</td><td class="num">${fmtD(a.position)}</td><td class="s">${esc((a.top_queries || []).join(" · "))}</td></tr>`).join("")}</tbody></table></div>` : ""}
    ${(c.foreign_intents || []).length ? `<div class="s mt">Zielseite zieht auch: ${c.foreign_intents.map(f => `„${esc(f.cluster)}“ ${fmtN(f.impressions)} Impr. (${fmtPct(f.share, 0)})${f.other_url ? ` – gehört zu ${esc(f.other_url)}` : ""}`).join(" · ")}</div>` : ""}
    ${full && (c.split_queries || []).length ? `<h4>Queries mit mehreren rankenden URLs</h4>${c.split_queries.slice(0, 5).map(q => `<div class="s">„${esc(q.query)}“ (${fmtN(q.impressions)}): ${q.pages.map(p => `${esc(p.url)} Pos. ${fmtD(p.position)}`).join(" · ")}</div>`).join("")}` : ""}
    <div class="callout ${c.risk === "high" ? "red" : c.risk === "medium" ? "amber" : "green"} mt"><b>Agent Recommendation:</b> ${esc(c.recommendation)}</div>
    ${comp.length ? comp.map(x => `<div class="callout amber mt"><b>${x.direction === "release" ? "Abgrenzung" : "Companion Optimization required"}</b>${x.linked_opp ? ` · verknüpft mit <a href="#opp-${esc(x.linked_opp)}">${esc(x.linked_opp)}</a>` : ""}${x.reviewed ? ` ${chip("vom Agenten geprüft", "outline")}` : ` ${chip("von der Engine erkannt", "outline")}`}
      <div>Affected page: <span class="path">${esc(x.url)}</span></div><div class="s">Reason: ${esc(x.reason)}</div>${x.required_changes?.length ? `<div class="s">Required changes:</div>${ul(x.required_changes)}` : ""}</div>`).join("") : ""}
    <div class="mini mt">Basis: ${esc(c.basis?.source || "")} · ${fmtN(c.basis?.queries)} Queries · ${fmtN(c.basis?.impressions)} Impr.</div>`;
}
/** Gate-1-Entscheidungsvorlage: 1 Warum · 2 Was · 3 Was steht auf der Seite · 4 Was passiert mit anderen Seiten */
function gate1Brief(o) {
  const A = o.research?.A_decision, B = o.research?.B_demand, plan = agentPlan(o), f = S.d.funnel?.clusters.find(c => c.cluster === o.gsc_cluster);
  const pk = (o.semrush?.keywords || []).find(k => k.status === "ok"), ct = o.gsc?.cluster_total;
  const why = [ `Nachfrage: ${pk ? `„${esc(pk.keyword)}“ ${fmtN(pk.volume)}/Monat (KD ${fmtD(pk.kd, 0)})` : "Semrush nicht gemessen"}${ct ? ` · GSC-Cluster ${fmtN(ct.impressions)} Impr., ${fmtN(ct.clicks)} Klicks, Ø Pos. ${fmtD(ct.position)}` : ""}`,
    `Business Value: Fit ${esc(o.business_fit)}/10 · Priorität ${esc(o.priority)}${f ? ` · ${fmtN(leadsOf(f.engagement))} Leads im Cluster (GA4)` : ""}`,
    A?.why?.[0] ? esc(A.why[0]) : esc(o.why || "") ];
  return `<div class="g1-brief">
    <section><h3><span class="g1-n">1</span>Warum sollten wir das machen?</h3><ul class="list">${why.map(x => `<li>${x}</li>`).join("")}</ul></section>
    <section><h3><span class="g1-n">2</span>Was genau werden wir machen?</h3>
      <div class="row">${typeChip(plan.action)}<span class="path">${esc(plan.url || "–")}</span>${plan.companions.length ? chip(`+ ${plan.companions.length} Companion Optimization`, "amber") : ""}${plan.changed ? chip(`Abweichend von ${o.type}`, "amber", true) : ""}</div>
      <p>${esc(A?.summary || o.recommendation || "")}</p>
      ${plan.companions.length ? `<div class="s">Change Set: Hauptmaßnahme + ${plan.companions.map(c => esc(c.url)).join(", ")} – werden gemeinsam produziert und reviewt (je ein Drive-Dokument).</div>` : ""}
      ${["OPTIMIZE", "MERGE"].includes(plan.action) ? diagnosisBrief(o) : ""}</section>
    <section><h3><span class="g1-n">3</span>Was wird auf der Seite behandelt?</h3>${pagePreview(o)}</section>
    <section><h3><span class="g1-n">4</span>Was passiert mit unseren anderen Seiten?</h3>${cannibalBlock(o)}
      ${o.research?.H_ia?.recommended?.parent ? `<div class="s mt">Architecture: Parent ${esc(o.research.H_ia.recommended.parent.url)} · ${esc(o.research.H_ia.consolidation?.decision || "")}</div>` : ""}</section>
  </div>`;
}
/** Warnung vor Gate 1 bei Kannibalisierungsrisiko oder Abweichung von der Agent-Empfehlung – nie stillschweigend */
function gateDialog(o) {
  return new Promise(resolve => {
    const c = o.cannibalization, plan = agentPlan(o);
    const el = document.createElement("div"); el.className = "gate-dialog"; el.setAttribute("role", "alertdialog"); el.setAttribute("aria-modal", "true");
    el.innerHTML = `<div class="gd-box"><h2>Cannibalization Risk detected ${riskChip(c.risk, "")}</h2>
      <p>Diese ${o.type === "CREATE" ? "neue" : "überarbeitete"} Seite überschneidet sich mit:</p>
      <ul class="list">${[...(c.affected || []).filter(a => a.share >= 0.1), ...(c.foreign_intents || []).filter(f => f.other_url).map(f => ({ url: f.other_url, share: f.share, foreign: f.cluster }))].map(a => `<li>→ <span class="path">${esc(a.url)}</span> <span class="s">${a.foreign ? `Zielseite zieht ${fmtPct(a.share, 0)} des Clusters „${esc(a.foreign)}“` : `${fmtPct(a.share, 0)} der Impressionen`}</span></li>`).join("") || "<li>–</li>"}</ul>
      <h4>Warum?</h4>${(c.why || []).map(w => `<div class="s">${esc(w)}</div>`).join("")}
      <h4>Empfehlung des Agenten</h4><div>${typeChip(plan.action)} <span class="path">${esc(plan.url)}</span>${plan.companions.length ? ` + Companion: ${plan.companions.map(x => esc(x.url)).join(", ")}` : ""}</div><div class="s">${esc(c.recommendation)}</div>
      <div class="row mt"><button class="btn" data-g="cancel">Cancel</button><button class="btn primary" data-g="recommendation">Recommendation übernehmen</button><button class="btn danger" data-g="override">Trotzdem freigeben (${esc(o.type)}${plan.companions.length ? ", ohne Companion" : ""})</button></div></div>`;
    document.body.appendChild(el); lockScroll(true);
    const done = v => { el.remove(); lockScroll(!$("#wf-drawer")?.hidden); resolve(v); };
    el.addEventListener("click", e => { const b = e.target.closest("[data-g]"); if (b) done(b.dataset.g); else if (e.target === el) done("cancel"); });
    el.addEventListener("keydown", e => { if (e.key === "Escape") { e.stopPropagation(); done("cancel"); } });
    setTimeout(() => el.querySelector('[data-g="recommendation"]').focus(), 20);
  });
}
/* ------------------------------------------------------------ Local Opportunity Matrix (Service × Region, gleiche Kannibalisierungslogik) */
const LREC = { "CREATE CITY PAGE": "blue", "USE MAIN SERVICE PAGE": "green", "OPTIMIZE EXISTING PAGE": "amber", MONITOR: "", IGNORE: "" };
function localMatrix() {
  const l = S.d.local, svc = Object.fromEntries(l.services.map(s => [s.key, s])), loc = Object.fromEntries(l.locations.map(x => [x.key, x]));
  const rows = l.cells.map(c => ({ ...c, s: svc[c.service], l: loc[c.location], e: c.engine }));
  return table({ rows, pageSize: 50, search: ["service", "location"], sort: { key: "fit", dir: -1 },
    filters: [{ key: "rec", label: "Recommendation", options: Object.keys(LREC), match: (r, v) => r.e.recommendation === v }, { key: "can", label: "Cannibalization", options: ["High", "Medium", "Low"], match: (r, v) => r.e.cannibalization === v.toLowerCase() }],
    columns: [
      { key: "service", label: "Service", render: r => `<b>${esc(r.s.label)}</b><div class="s path">${esc(r.s.page)}</div>` },
      { key: "location", label: "Region", render: r => esc(r.l.label) },
      { key: "demand", label: "Demand", num: true, value: r => r.e.demand.gsc_impressions, tip: "GSC-Impressionen von Queries mit Leistung + Ort (16 Monate); Semrush-Lokalvolumen nur, wenn im Cache", render: r => `${r.e.demand.gsc_impressions ? `${fmtN(r.e.demand.gsc_impressions)} Impr.` : `<span class="s">keine GSC-Impr.</span>`}<div class="s">Semrush: ${r.e.demand.semrush_volume != null ? fmtN(r.e.demand.semrush_volume) : "nicht gemessen"}</div>` },
      { key: "rank", label: "Current Ranking", value: r => r.e.ranking?.position ?? 999, render: r => r.e.ranking ? `Pos. ${fmtD(r.e.ranking.position)}<div class="s path">${esc(r.e.ranking.url)}</div>` : `<span class="s">–</span>` },
      { key: "comp", label: "Competition", render: () => `<span class="s">nicht erhoben</span>` },
      { key: "fit", label: "Business Fit", num: true, value: r => r.e.business_fit, render: r => `${r.e.business_fit}/10` },
      { key: "can", label: "Cannibalization", value: r => ({ high: 3, medium: 2, low: 1 }[r.e.cannibalization] || 0), render: r => riskChip(r.e.cannibalization, "") },
      { key: "rec", label: "Recommendation", render: r => `${chip(r.e.recommendation, LREC[r.e.recommendation] || "", true)}<div class="s">${esc(r.e.why)}</div>${r.recommendation ? `<div class="s">Notiz: ${esc(r.recommendation)}</div>` : ""}` },
    ] });
}
/* ------------------------------------------------------------ WordPress: Gate 2 → Draft → QA → Gate 3 → Live (Schreibsperre im Runner: tools/wordpress.py guard) */
const WP_LABEL = { queued: ["WordPress Draft queued", "blue"], preparing: ["WordPress Draft wird vorbereitet", "blue"], draft_ready: ["WordPress Draft ready · QA läuft", "blue"],
  qa_failed: ["WordPress QA failed", "red"], qa_passed: ["Ready for Publish", "green"], blocked: ["WordPress blocked", "red"], publish_queued: ["Publish freigegeben · Agent startet", "blue"],
  publishing: ["Wird veröffentlicht …", "blue"], published: ["Published · Monitoring", "green"], publish_failed: ["Publish fehlgeschlagen", "red"], rolled_back: ["Zurückgerollt", "amber"] };
const QA_ST = { passed: ["Passed", "green"], failed: ["Failed", "red"], manual_review_required: ["Manual review required", "amber"] };
function wpLinks(wp, mode) {
  return (wp.documents || []).map(d => `<div class="row">${d.role === "companion" ? chip("Companion", "amber") : ""}
    ${d.preview_link ? `<a class="btn primary" href="${esc(d.preview_link)}" target="_blank" rel="noopener">WordPress Preview ↗</a>` : ""}
    ${mode === "OPTIMIZE" && d.original_link ? `<a class="btn" href="${esc(d.original_link)}" target="_blank" rel="noopener">Original Page ↗</a>` : ""}
    ${d.edit_link ? `<a class="btn" href="${esc(d.edit_link)}" target="_blank" rel="noopener">In Elementor bearbeiten ↗</a>` : ""}<span class="s path">${esc(d.url || "")}</span></div>`).join("") || `<span class="mini">Noch kein WordPress-Draft.</span>`;
}
function wpQa(qa) {
  if (!qa) return `<span class="mini">QA noch nicht gelaufen.</span>`;
  const row = (k, l) => { const x = qa[k] || {}, [t, c] = QA_ST[x.status] || [x.status || "–", ""]; return `<div class="k">${l}</div><div>${chip(t, c, true)}${(x.issues || []).length ? ul(x.issues) : ""}${x.note ? `<div class="s">${esc(x.note)}</div>` : ""}</div>`; };
  const ma = (qa.manual_actions || []).map(m => `<div class="k">${esc(m.field)}</div><div>${chip(m.status === "done" ? "Done" : "Manual action required", m.status === "done" ? "green" : "amber", true)} <b>„${esc(m.value)}“</b><div class="s">${esc(m.note || "")}</div></div>`).join("");
  return `<div class="kv">${row("content", "Content QA")}${row("seo", "SEO QA")}${row("technical", "Technical/Layout QA")}${row("visual", "Visual QA")}${ma}</div>`;
}
const openManual = qa => (qa?.manual_actions || []).filter(m => m.status === "manual_action_required");
function wpCounts(c) { return c ? `${fmtN(c.NEW)} NEW · ${fmtN(c.EDIT)} EDIT · ${fmtN(c.KEEP)} KEEP · ${fmtN(c.REMOVE)} REMOVE` : "–"; }
/* ------------------------------------------------------------ OPTIMIZE: manuelle Umsetzung → Verifikation (read-only) → Monitoring */
function plannedChanges(o) {
  return (o.research?.P_diagnosis?.change_summary || []).filter(x => !/^KEEP$/.test(x.action)).slice(0, 8);
}
function protectedQueries(o) { return (o.ranking_protection?.queries || []).filter(q => ["critical", "high"].includes(q.tier)); }
function implButtons(canWrite, cur) {
  return `<label class="mini mt" for="wf-impl-date" style="display:block">Umgesetzt am (tatsächliches Datum – Monitoring startet hier)</label>
    <input id="wf-impl-date" class="inp" type="date" max="${todayIso()}" value="${esc(cur?.implemented_at || todayIso())}" style="max-width:220px">
    <label class="mini" for="wf-impl-c" style="display:block">Kommentar (optional) – z. B. was du übernommen hast und was nicht</label>
    <textarea id="wf-impl-c" placeholder="z. B. FAQ und Vergleichbarkeit übernommen; Kostenabschnitt und interne Links noch offen.">${esc(cur?.comment || "")}</textarea>
    <div class="row"><button class="btn primary" data-act="impl_done" ${canWrite ? "" : "disabled"}>Vollständig umgesetzt</button>
      <button class="btn" data-act="impl_partial" ${canWrite ? "" : "disabled"}>Teilweise umgesetzt</button>
      <button class="btn" data-act="impl_not" ${canWrite ? "" : "disabled"}>Noch nicht umgesetzt</button><span class="mini" data-msg></span></div>
    <p class="s">Bestätigung startet <b>keine</b> WordPress-Produktion und veröffentlicht nichts. Der Agent prüft danach die Live-Seite nur lesend und protokolliert, welche Empfehlungen nachweisbar umgesetzt sind – deine Angabe wird nie überschrieben.</p>`;
}
function implAction(o, w, canWrite) {
  const p = w.production || {}, im = implOf(w), [l, c] = IMPL[im?.status || "awaiting"];
  const site = S.d.client.website.replace(/\/$/, "");
  return `<div class="wf-action" id="wf-impl"><h3>${chip(l, c, true)} Manuelle Umsetzung in Elementor</h3>
    <div class="kv"><div class="k">Seite</div><div><b>${esc(o.page_info?.title?.split("|")[0]?.trim() || o.name)}</b><div class="s"><a href="${esc(site + (o.existing_page || ""))}" target="_blank" rel="noopener">${esc(o.existing_page || "–")} ↗</a></div></div>
    <div class="k">Drive-Dokument</div><div>${p.doc_url ? `<a class="btn primary" href="${esc(p.doc_url)}" target="_blank" rel="noopener">Drive-Dokument öffnen ↗</a> <span class="s">${esc(p.doc_title || "")} · v${esc(p.version || 1)}</span>` : "–"}</div>
    ${im?.status === "not_implemented" ? `<div class="k">Status</div><div>Noch nicht umgesetzt · ${fmtDateTime(im.confirmed_at)}${im.comment ? ` · „${esc(im.comment)}“` : ""}</div>` : ""}</div>
    <h4>Wichtigste geplante Änderungen</h4>${plannedChanges(o).length ? `<ul class="list">${plannedChanges(o).map(x => `<li>${chip(x.action, { NEW: "blue", EDIT: "amber", REMOVE: "red" }[x.action.split("/")[0]] || "")} <b>${esc(x.area)}</b> – ${esc(x.reason)}${x.seo_risk && x.seo_risk !== "—" ? ` <span class="mini">Risiko ${esc(x.seo_risk)}</span>` : ""}</li>`).join("")}</ul>` : `<span class="mini">Siehe Drive-Dokument.</span>`}
    ${protectedQueries(o).length ? `<h4>Ranking Protection – nicht verlieren</h4><div class="row" style="flex-wrap:wrap">${protectedQueries(o).map(q => chip(`${q.query} · Pos. ${fmtD(q.position)}`, q.tier === "critical" ? "red" : "amber")).join("")}</div>` : ""}
    ${implButtons(canWrite, im)}
    <details class="mt"><summary class="mini">Änderungen am Drive-Dokument anfordern (neue Version)</summary><label class="mini" for="wf-c2">Was soll geändert werden?</label><textarea id="wf-c2"></textarea>
      <div class="row"><button class="btn" data-act="revise" ${canWrite ? "" : "disabled"}>Änderungen anfordern</button></div></details></div>`;
}
function verificationBlock(v) {
  if (!v) return `<span class="mini">Noch keine Verifikation.</span>`;
  if (v.status === "queued" || v.status === "running") return `${chip(v.status === "queued" ? "Verifikation eingeplant" : "Agent prüft die Live-Seite …", "blue", true)} <span class="mini">angefordert ${fmtDateTime(v.requested_at)} · nur lesend</span>`;
  if (v.status === "failed") return `${chip("Verifikation fehlgeschlagen", "red", true)}${ul(v.limitations || [])}`;
  const sm = v.summary || {};
  return `<div class="row" style="flex-wrap:wrap">${Object.entries(VER).map(([k, [l, c]]) => sm[k] ? chip(`${sm[k]} ${l}`, c) : "").join("")}<span class="mini">geprüft ${fmtDateTime(v.checked_at)} · Live-Stand ${fmtDateTime(v.live_fetched)} · Baseline ${v.baseline_fetched ? fmtDateTime(v.baseline_fetched) : "keine"}</span></div>
    ${v.mismatch ? `<div class="callout amber mt" id="impl-mismatch"><b>Rückfrage:</b> ${esc(v.mismatch)}</div>` : ""}
    ${(v.limitations || []).length ? `<div class="callout mt s"><b>Einschränkungen</b>${ul(v.limitations)}</div>` : ""}
    <div class="tbl-wrap mt"><table class="tbl" id="impl-ver"><thead><tr><th>Empfehlung</th><th>Aktion</th><th>Nachweis</th><th>Befund</th></tr></thead><tbody>
    ${(v.results || []).map(r => `<tr><td>${esc(r.area)}</td><td>${esc(r.action)}</td><td>${chip(...(VER[r.status] || [r.status, ""]))}</td><td class="s">${esc(r.evidence || "")}</td></tr>`).join("")}</tbody></table></div>`;
}
function checkpointsBlock(im) {
  const cps = im?.monitoring?.checkpoints || [];
  if (!cps.length) return `<span class="mini">Kein Monitoring geplant.</span>`;
  return `<div class="tbl-wrap"><table class="tbl" id="impl-cps"><thead><tr><th>Checkpoint</th><th>fällig</th><th>auswertbar ab</th><th>Ergebnis</th></tr></thead><tbody>
    ${cps.map(c => `<tr><td>${esc(c.label)}${c.optional ? ` <span class="mini">optional</span>` : ""}</td><td>${fmtDate(c.due)}</td><td>${fmtDate(c.data_ready)}</td><td>${c.result ? chip(c.result.label, { improved: "green", negative: "red", underperforming: "amber", no_clear_change: "", too_early: "" }[c.result.outcome] || "", true) + (c.result.message ? `<div class="s">${esc(c.result.message)}</div>` : "") : c.data_ready <= todayIso() ? chip("Review fällig", "amber") : `<span class="mini">geplant</span>`}</td></tr>`).join("")}</tbody></table></div>
    <p class="mini">GSC liefert mit ~3 Tagen Verzögerung. Vor 28 Tagen Daten nach der Umsetzung trifft der Agent keine Aussage über Erfolg oder Misserfolg; Bewertungen beschreiben Entwicklungen, keine Kausalität.</p>`;
}
function monitorAction(o, w, canWrite) {
  const im = implOf(w), [l, c] = IMPL[im.status], p = w.production || {};
  const site = S.d.client.website.replace(/\/$/, "");
  return `<div class="wf-action" id="wf-monitor"><h3>${chip(l, c, true)} umgesetzt am ${fmtDate(im.implemented_at)}</h3>
    <div class="kv"><div class="k">Seite</div><div><a href="${esc(site + (o.existing_page || ""))}" target="_blank" rel="noopener">${esc(o.existing_page || "–")} ↗</a></div>
    <div class="k">Drive-Dokument</div><div>${p.doc_url ? `<a href="${esc(p.doc_url)}" target="_blank" rel="noopener">${esc(p.doc_title || "öffnen")} ↗</a>` : "–"}</div>
    <div class="k">Deine Angabe</div><div>${esc(DEC[im.status]?.[0] || im.status)} · bestätigt ${fmtDateTime(im.confirmed_at)}${im.comment ? `<div class="s">„${esc(im.comment)}“</div>` : ""}</div></div>
    <h4>Nachweis auf der Live-Seite (read-only)</h4>${verificationBlock(im.verification)}
    <h4>Monitoring</h4>${checkpointsBlock(im)}
    ${im.reoptimization ? `<div class="callout amber mt"><b>Wiedervorlage</b><div>${esc(im.reoptimization.message || "")}</div><div class="s">Neue Optimierung braucht wieder Gate 1 – nichts wird automatisch geändert.</div></div>` : ""}
    <details class="mt"><summary class="mini">Umsetzungsstatus korrigieren</summary>${implButtons(canWrite, im)}</details></div>`;
}
/** Opportunity-Detail: Umsetzungshistorie + SEO-Entwicklung */
function implCard(o) {
  const w = wfDoc(o.id), im = implOf(w);
  if (!im && !(o.type !== "CREATE" && w?.production?.status === "draft_ready")) return "";
  const hist = [...(im?.history || []), ...(im ? [{ status: im.status, implemented_at: im.implemented_at, confirmed_at: im.confirmed_at, comment: im.comment }] : [])];
  return `<div class="card mt" id="impl-card"><div class="card-h"><div><h2>Umsetzung &amp; SEO-Entwicklung</h2><div class="hint">OPTIMIZE wird manuell in Elementor umgesetzt · Nachweis read-only · Monitoring ab tatsächlichem Datum</div></div>${chip(...(im ? IMPL[im.status] : IMPL.awaiting), true)}</div><div class="card-b">
    <h4>Umsetzungshistorie</h4>${hist.length ? `<ul class="list">${hist.map(h => `<li><b>${esc(DEC[h.status]?.[0] || h.status)}</b>${h.implemented_at ? ` · umgesetzt am ${fmtDate(h.implemented_at)}` : ""} · bestätigt ${fmtDateTime(h.confirmed_at)}${h.comment ? ` · „${esc(h.comment)}“` : ""}</li>`).join("")}</ul>` : `<span class="mini">Drive-Dokument fertig – noch nicht als umgesetzt markiert. <a href="#approvals" data-gate1="${esc(o.id)}">Jetzt im Workflow markieren →</a></span>`}
    ${im?.verification ? `<h4>Nachweis</h4>${verificationBlock(im.verification)}` : ""}
    ${im?.monitoring ? `<h4>Monitoring</h4>${checkpointsBlock(im)}` : ""}
    ${im?.baseline ? `<h4>Baseline bei Bestätigung</h4><div class="s">${esc(im.baseline.source)}${im.baseline.page ? ` · Seite: ${fmtN(im.baseline.page.clicks)} Klicks, ${fmtN(im.baseline.page.impressions)} Impr., Pos. ${fmtD(im.baseline.page.position)} (16 Monate)` : ""}</div>` : ""}
    <div class="mt"><b>Entwicklung Cluster-Impressionen</b> <span class="mini">monatlich · Linie = Umsetzung</span><div id="impl-ch"></div></div></div></div>`;
}

/** Drawer-Abschnitt für WordPress-Spalten; Gate 3 nur in „Ready for Publish“ */
function wpAction(o, w, col, canWrite) {
  const wp = w.wordpress || {}, [l, c] = WP_LABEL[wp.status] || ["WordPress: nicht gestartet", ""];
  const head = `<div class="wf-action"><h3>${esc(l)}</h3><div class="kv"><div class="k">Modus</div><div>${typeChip(wp.mode || o.type)} ${wp.mode === "OPTIMIZE" ? `<span class="s">Review-Version als separater Draft – die Live-Seite bleibt bis Gate 3 unverändert</span>` : `<span class="s">neue Elementor-Seite, Status draft</span>`}</div>
    <div class="k">Gate 2</div><div>${fmtDateTime(w.gate2?.at)}${w.gate2?.comment ? ` · „${esc(w.gate2.comment)}“` : ""}</div>
    ${wp.block_reason ? `<div class="k">Blockiert</div><div class="down"><code>${esc(wp.block_reason)}</code> ${esc(wp.block_detail || "")}</div>` : ""}</div>
    <div class="mt">${wpLinks(wp, wp.mode)}</div>`;
  if (col === "live") return `${head}<div class="kv mt"><div class="k">Veröffentlicht</div><div>${fmtDateTime(wp.published?.at)}</div><div class="k">Monitoring</div><div>T+7 · T+14 · T+30 · T+60 · T+90 (Ranking Protection + Kannibalisierung)</div></div></div>`;
  if (col !== "publish") return `${head}<h4>WordPress QA</h4>${wpQa(wp.qa)}${["blocked", "qa_failed"].includes(wp.status) ? `<div class="row mt"><button class="btn primary" data-act="wp_retry" ${canWrite ? "" : "disabled"}>WordPress-Draft erneut vorbereiten</button><span class="mini" data-msg></span></div>` : ""}</div>`;
  // Gate 3
  const rb = wp.rollback || {}, needRb = wp.mode === "OPTIMIZE", rbOk = !needRb || rb.status === "available";
  const visualManual = (wp.qa || {}).overall === "passed_manual_visual";
  return `${head}<div class="kv mt">
      <div class="k">Drive Change Set</div><div>${w.production?.doc_url ? `<a href="${esc(w.production.doc_url)}" target="_blank" rel="noopener">${esc(w.production.doc_title || "Entwurf")} ↗</a>` : "–"}</div>
      <div class="k">Changes</div><div><b>${esc(wpCounts(wp.change_counts))}</b></div>
      <div class="k">Ranking Risk</div><div>${o.ranking_protection ? riskChip(o.ranking_protection.loss_risk.level, "") : wp.mode === "CREATE" ? "– (neue Seite)" : "–"}</div>
      <div class="k">Cannibalization</div><div>${o.cannibalization ? riskChip(o.cannibalization.risk, "") : "–"}</div>
      ${openManual(wp.qa).length ? `<div class="k">Manuelle Aktion</div><div>${openManual(wp.qa).map(m => `${chip("Manual action required", "amber", true)} ${esc(m.field)}: <b>„${esc(m.value)}“</b>`).join("<br>")}</div>` : ""}
      <div class="k">WordPress QA</div><div>${chip(visualManual ? "Passed · Visual: manual review" : (wp.qa?.overall === "passed" ? "Passed" : wp.qa?.overall || "–"), wp.qa?.overall?.startsWith("passed") ? "green" : "red", true)}</div>
      <div class="k">Rollback</div><div>${needRb ? (rbOk ? chip("Pre-change snapshot gesichert", "green", true) + `<span class="s"> ${fmtDateTime((wp.snapshots || [])[0]?.taken_at)}${rb.secondary ? " · zusätzlich " + esc(rb.secondary) : ""}</span>` : chip("Rollback protection unavailable", "red", true) + ul(rb.why || [])) : `<span class="s">Neue Seite – Rollback = wieder auf Entwurf setzen</span>`}</div></div>
    <h4>Was wird beim Publish tatsächlich verändert?</h4>${ul(wp.publish_summary || [])}
    <details class="mt"><summary class="mini">WordPress QA im Detail</summary>${wpQa(wp.qa)}</details>
    ${visualManual ? `<label class="row mt"><input type="checkbox" id="wf-vis"> Ich habe die Vorschau auf Desktop, Tablet und Mobile geprüft (Visual QA ist automatisch nicht möglich)</label>` : ""}
    ${openManual(wp.qa).map((m, i) => `<label class="row mt"><input type="checkbox" class="wf-manual" id="wf-man-${i}"> Erledigt: ${esc(m.field)} „${esc(m.value)}“ im WordPress-Editor eingetragen</label>`).join("")}
    <label class="mini mt" for="wf-c3" style="display:block">Kommentar (optional)</label><textarea id="wf-c3"></textarea>
    <div class="row"><button class="btn primary" data-act="gate3" ${canWrite && rbOk ? "" : "disabled"}>Änderungen veröffentlichen</button><span class="mini" data-msg></span></div>
    <p class="s">Gate 3: Erst jetzt darf der Agent ${wp.mode === "OPTIMIZE" ? "die freigegebene Draft-Version in die Live-Seite übernehmen (URL, Slug, Canonical, Indexierung bleiben unverändert)" : "den Draft veröffentlichen"}. ${rbOk ? "" : "<b>Gesperrt: Rollback protection unavailable.</b>"}</p></div>`;
}
/* ------------------------------------------------------------ Research-Retry: fehlende Research gezielt nachholen (generisch für alle Opportunities) */
const COMP_ST = { not_started: ["Not started", "amber"], queued: ["Queued", "blue"], running: ["Running", "blue"], complete: ["Complete", "green"], complete_with_limits: ["Complete with Limitations", "blue"],
  blocked: ["Blocked", "red"], failed: ["Failed", "red"], budget_hold: ["Budget Hold", ""], stale: ["Veraltet", "amber"], "n/a": ["n/a", ""],
  missing: ["Not started", "amber"], blocked_budget: ["Budget Hold", ""] }; // letzte zwei: Altwerte älterer Builds
const RR_LABEL = { queued: ["Research retry queued", "blue"], running: ["Research running", "blue"], complete: ["Research complete", "green"], complete_with_limits: ["Research complete with limitations", "blue"],
  partial: ["Research partially completed", "amber"], blocked: ["Research blocked", "red"], failed: ["Research failed", "red"], stopped: ["Research gestoppt", ""] };
const RR_OPEN = ["not_started", "failed", "stale", "blocked", "missing"];
/** Live-Research aus der Artifact-Datenbank (research/<OPP>) – vom Runner nach jedem Schritt gespeichert, unabhängig vom Git-Push.
 *  Gewinnt nur, wenn die Dossier-Version neuer ist (oder gleich, aber später aktualisiert) als der Git-Spiegel. */
function applyLiveResearch(id, d) {
  const o = S.d?.opportunities?.find(x => x.id === id); if (!o || !d?.dossier || clientOfDoc(d, id) !== S.client) return false;
  const cur = o.research_status || {}, v = d.version ?? d.dossier.version ?? 0, cv = cur.version ?? 0;
  if (v < cv || (v === cv && String(d.updated || "") <= String(cur.updated || "") && !cur.live)) return false;
  if (cur.live && cur.synced_at === d.synced_at) return false;
  const sm = d.summary || {};
  o.research = d.dossier;
  o.research_status = { ...(d.status || {}), version: v, updated: d.updated, decision: sm.decision, serp_quality: sm.serp_quality, units: sm.units, serp_competitors: sm.serp_competitors,
    components: d.components || [], retry: d.retry_plan || { run: [], blocked: [], reuse: [] }, progress: d.progress || null,
    serp_plan: cur.serp_plan, serp_validation: cur.serp_validation, live: true, synced_at: d.synced_at };
  return true;
}
const rrOf = id => wfDoc(id)?.research_retry || null;
const rrActive = rr => rr && (rr.status === "queued" || rr.status === "running");
function researchActions(o, place = "banner") {
  const r = resStatus(o); if (!r?.components) return "";
  const plan = r.retry || { run: [], blocked: [] }, rr = rrOf(o.id), active = rrActive(rr);
  const missingLabels = r.components.filter(c => RR_OPEN.includes(c.status)).map(c => c.label);
  const prog = r.progress ? `<div class="rr-prog">${chip(r.progress.label, RR_LABEL[r.progress.overall]?.[1] || RES_COLOR[r.progress.overall] || "", true)}${r.live ? `<span class="mini"> · live gespeichert ${fmtDateTime(r.synced_at)}</span>` : ""}</div>` : "";
  const blockers = (plan.blockers || []).map(b => `<div class="s"><b>${esc(r.components.find(x => x.key === b.step)?.label || b.step)}:</b> ${esc(b.action)}</div>`).join("");
  const comps = `<div class="rr-comps">${r.components.filter(c => c.status !== "n/a").map(c => `<span data-tip="${esc(c.why || "")}">${esc(c.label)}: ${chip(COMP_ST[c.status]?.[0] || c.status, COMP_ST[c.status]?.[1] || "")}</span>`).join("")}</div>`;
  let st = "";
  if (rr) {
    const [l, c] = RR_LABEL[rr.status] || [rr.status, ""], n = (rr.components || []).length, d = (rr.done || []).length;
    st = `<div class="rr-status">${chip(l, c, true)}${active ? ` <span>Research wird nachgeholt … ${rr.status === "running" ? `${d} von ${n} fehlenden Schritten abgeschlossen` : `(${n} Schritte: ${esc((rr.components || []).map(k => r.components.find(x => x.key === k)?.label || k).join(" · "))})`}</span>` : ""}
      ${["blocked", "failed"].includes(rr.status) && rr.block_reason ? `<div class="down s">Ursache: ${esc(rr.block_reason)}</div>` : ""}${!active && rr.finished_at ? `<span class="s"> · Versuch ${fmtN(rr.attempt || 1)} · ${fmtDateTime(rr.finished_at)}</span>` : ""}
      ${(rr.budget_hold || rr.blocked || []).length ? `<div class="s">Nicht ausgeführt: ${esc((rr.budget_hold || rr.blocked).map(k => (r.components.find(x => x.key === k)?.label || k) + " – Budget Hold").join(" · "))}</div>` : ""}</div>`;
  }
  const canRun = plan.run.length > 0;
  const btnLabel = r.state === "not_started" ? "Research starten" : missingLabels.length ? "Fehlende Research nachholen" : "Research neu anstoßen";
  const btn = canRun ? `<button class="btn primary" data-rr="${esc(o.id)}" ${active ? "disabled" : ""}>${active ? "Research wird nachgeholt …" : esc(btnLabel)}</button>` : "";
  const blockedNote = plan.blocked.length ? `<div class="s">${plan.only_paid_missing ? esc(plan.explain) : `Semrush SERP weiterhin blockiert – Budget-Reserve (wird nicht ausgeführt, kostenlose Schritte laufen trotzdem).`}</div>` : "";
  return `<div class="rr ${place}" data-rr-opp="${esc(o.id)}" data-rr-place="${esc(place)}">${prog}${missingLabels.length ? `<div><b>Offen:</b> ${esc(missingLabels.join(" · "))}</div>` : ""}${comps}${st}${blockers}
    ${canRun ? `<div class="row mt">${btn}<span class="mini" data-rr-msg="${esc(o.id)}"></span></div><div class="s">Holt nur fehlende/fehlgeschlagene/veraltete Schritte nach (${esc(plan.run.map(k => (r.components.find(x => x.key === k)?.label || k) + ((plan.fallback || []).includes(k) ? " (Fallback)" : "")).join(" · "))}); vorhandene Research (${esc(plan.reuse.map(k => r.components.find(x => x.key === k)?.label || k).join(" · ") || "–")}) wird wiederverwendet. Dasselbe Dossier wird fortgeschrieben und versioniert.</div>` : ""}
    ${blockedNote}</div>`;
}
/** Retry anstoßen: Auftrag am bestehenden Workflow-Eintrag (kein neuer Datensatz), Protokoll, Agentenlauf */
async function researchRetry(id) {
  const msg = $(`[data-rr-msg="${CSS.escape(id)}"]`), say = t => { document.querySelectorAll(`[data-rr-msg="${CSS.escape(id)}"]`).forEach(m => m.textContent = t); };
  const o = S.d.opportunities.find(x => x.id === id), r = resStatus(o), plan = r?.retry;
  if (!(DB.state === "ready" && DB.canWrite)) return say("Speichern ist in dieser Ansicht nicht möglich.");
  if (!plan?.run?.length) return say(plan?.explain || "Keine nachholbaren Schritte.");
  const cur = WF.items[id];
  if (rrActive(cur?.research_retry)) return say("Research wird bereits nachgeholt.");
  document.querySelectorAll(`[data-rr="${CSS.escape(id)}"]`).forEach(b => { b.disabled = true; b.textContent = "Research wird nachgeholt …"; });
  const now = new Date().toISOString();
  const rr = { status: "queued", requested_at: now, components: plan.run, blocked: plan.blocked, done: [], attempt: (cur?.research_retry?.attempt || 0) + 1, research_version: r.version ?? null };
  try {
    const ref = wfRef(id);
    if (cur) await ref.update({ research_retry: rr }); else await ref.set({ opp_id: id, title: o.name, ...clientStamp(), schema: 1, gate1: { status: "pending" }, production: { status: "not_started" }, review: { status: "not_started" }, research_retry: rr });
    const eid = `${S.client}--${id}--rr--${Date.now()}`.replace(/[^A-Za-z0-9_.~:@+-]/g, "-");
    await DB.ns.collection("decisions").doc(eid).set({ schema: 1, ...clientStamp(), item_id: id, item_title: o.name, gate: 0, decision: "research_retry", comment: `Nachholen: ${plan.run.join(", ")}${plan.blocked.length ? ` · nicht ausgeführt (Budget): ${plan.blocked.join(", ")}` : ""}`, decided_at: now, agent_status: "pending", agent_processed_at: null, agent_note: null });
    say("Research retry queued.");
    await wfTrigger(id, "research_retry"); say("Research retry queued. " + WF.trigger.note);
  } catch (e) { say(`Nicht gespeichert (${e.code || "error"}): ${e.message || ""}`); document.querySelectorAll(`[data-rr="${CSS.escape(id)}"]`).forEach(b => { b.disabled = false; b.textContent = "Fehlende Research nachholen"; }); }
}
document.addEventListener("click", e => { const b = e.target.closest("[data-rr]"); if (b && !b.disabled) { e.preventDefault(); researchRetry(b.dataset.rr); } });
/* ------------------------------------------------------------ Research-/Strategy-Stufe (A–J, vor Gate 1) */
const RES_READY = ["complete", "complete_with_limits"];
const RES_COLOR = { complete: "green", complete_with_limits: "blue", incomplete: "amber", partial: "amber", not_started: "" };
const resStatus = o => o?.research_status || (["CREATE", "OPTIMIZE", "MERGE"].includes(o?.type) ? { state: "not_started", label: "Research not started", missing: [], limits: [] } : null);
const resChip = o => { const r = resStatus(o); return r ? chip(r.label, RES_COLOR[r.state], true) : ""; };
const REL = { business_competitor: ["Wettbewerber", "red"], platform: ["Plattform", "amber"], software: ["Software", ""], guide: ["Ratgeber", ""], directory: ["Verzeichnis", ""], partner: ["Partner", "green"], own: ["Eigene Seite", "blue"], other: ["Sonstiges", ""] };
const ROLE = { primary: ["Primary", "blue"], secondary: ["Secondary", "green"], supporting: ["Supporting", ""], do_not_target: ["Do not target", "red"] };
const ul = a => { a = typeof a === "string" ? [a] : Array.isArray(a) ? a : []; return a.length ? `<ul class="list">${a.map(x => `<li>${esc(typeof x === "string" ? x : JSON.stringify(x))}</li>`).join("")}</ul>` : `<span class="mini">–</span>`; };
let RS_OPP = null; // Opportunity, deren Dossier gerade gerendert wird (für belegte Erkenntnisse je Abschnitt)
const rsCard = (key, title, body, hint = "") => { const fs = RS_OPP ? oppFindings(RS_OPP, key) : [];
  return `<section class="card rs" id="rs-${key}"><div class="card-h"><div><h2>${esc(title)}</h2>${hint ? `<div class="hint">${esc(hint)}</div>` : ""}</div></div><div class="card-b">${body}${fs.length ? `<div class="rs-ev"><h4>Belegt durch</h4>${fs.map(findingRefs).join("")}</div>` : ""}</div></section>`; };
const RS_TITLES = [["A", "Executive Decision"], ["B", "Search Demand"], ["C", "Live SERP"], ["D", "Competitor Insights"], ["E", "Content Gap"], ["F", "Recommended Page Scope"], ["G", "Proposed Structure"], ["H", "Information Architecture"], ["I", "How We Can Win"], ["J", "Risks / Unknowns"]];
/** Statuszeile über dem Dossier – fehlende Research wird nie still übergangen */
function researchBanner(o) {
  const r = resStatus(o); if (!r) return "";
  const w = wfDoc(o.id), legacy = w?.gate1?.status === "approved" && !wfStrategy(w).ok && w.production?.status !== "draft_ready";
  const cls = { complete: "green", complete_with_limits: "", incomplete: "amber", not_started: "amber" }[r.state];
  return `<div class="callout ${cls} rs-banner"><div class="row">${resChip(o)}${r.version ? `<span class="mini">Research v${esc(r.version)} · ${fmtDateTime(r.updated)} · Semrush-Units ${fmtN(r.units || 0)} · SERP ${esc({ validated: "validiert", indicative: "indikativ", missing: "fehlt" }[r.serp_quality] || "–")}</span>` : ""}</div>
    ${r.limits?.length ? `<div class="mt"><b>Grenzen</b>${ul(r.limits)}</div>` : ""}
    ${r.state === "incomplete" || r.state === "not_started" ? `<div class="mt">${researchActions(o)}<div class="s mt">Ohne vollständige Research startet keine Produktion. Gate 1 ist sonst nur mit ausdrücklichem Override möglich.</div></div>` : r.components ? `<div class="mt">${researchActions(o)}</div>` : ""}
    ${o.research?.status?.optional_validation ? `<div class="s mt">Optional: ${esc(o.research.status.optional_validation)}</div>` : ""}
    ${legacy ? `<div class="mt"><b>Gate 1 vom ${fmtDateTime(w.gate1.at)}</b> wurde vor der Research-Stufe erteilt und gilt nicht als Strategie-Freigabe. Bitte Strategie neu freigeben.</div>` : ""}</div>`;
}
/** SERP Validation: Source A Semrush SERP × Source B Independent Web Research (keine zweite Google-SERP) */
function serpValidation(o) {
  const v = o.research_status?.serp_validation; if (!v) return "";
  const sc = { confirmed: "green", pending_budget_hold: "amber", pending_run: "blue", pending: "amber" }[v.semrush.status] || "";
  const ag = { high: ["High", "green"], medium: ["Medium", "blue"], low: ["Low", "red"], "n/a": ["Nicht bewertbar", ""] }[v.cross.agreement] || [v.cross.agreement, ""];
  const w = v.independent_web || {};
  const list = a => a?.length ? esc(a.join(", ")) : "–";
  return `<div class="rs-val"><h4>SERP Validation</h4><div class="kv">
    <div class="k">Semrush SERP</div><div>${chip(v.semrush.label, sc, true)} <span class="s">${esc(v.semrush.why || "")}</span></div>
    <div class="k">Independent Web Research</div><div>${chip(w.label || "Pending", w.status === "completed" ? "green" : "amber", true)} ${w.date ? `<span class="s">${fmtDate(w.date)} · ${esc((w.keywords || []).join(", "))}</span>` : ""}${w.tool ? `<div class="s">${esc(w.tool)} – Discovery-/Validierungsquelle, keine Google.de-SERP, keine Positionen</div>` : ""}</div>
    <div class="k">Cross-source agreement</div><div>${chip(ag[0], ag[1], true)} <span class="s">${esc(v.cross.reason || "")}</span>
      ${v.cross.agreement !== "n/a" ? `<div class="s">In beiden: ${list(v.cross.both)} · nur Semrush: ${list(v.cross.semrush_only)} · nur Web Research: ${list(v.cross.web_only)}</div>` : ""}
      ${(v.cross.flags || []).map(f => `<div class="down s">⚑ ${esc(f)}</div>`).join("")}</div></div></div>`;
}
function researchView(o) {
  const R = o.research;
  if (!R) return `<div class="card"><div class="card-h"><h2>Research & Strategy (A–J)</h2></div><div class="card-b"><div class="rs-toc">${RS_TITLES.map(([k, t]) => `<span class="chip">${k} · ${esc(t)}</span>`).join("")}</div><p class="mini mt">Noch kein Dossier. Der Agent erstellt es in der Kostenreihenfolge Cache → GSC → Website → vorhandene Semrush-Daten → Web/SERP → Semrush nur nach Freigabe.</p></div></div>`;
  RS_OPP = o.id;
  const A = R.A_decision || {}, B = R.B_demand || {}, C = R.C_serp || {}, E = R.E_gap || {}, F = R.F_scope || {}, G = R.G_structure || {}, H = R.H_ia || {};
  const pos = v => v === null || v === undefined ? "–" : fmtD(v);
  const out = [];
  out.push(rsCard("A", "A · Executive Decision", `<div class="row">${typeChip(A.decision)}${A.confidence ? confChip(A.confidence) : ""}${A.target_url ? `<span class="mini path">${esc(A.target_url)}</span>` : ""}</div>
    <p>${esc(A.summary)}</p>${ul(A.why)}
    ${A.alternatives?.length ? `<h4>Geprüfte Alternativen</h4><div class="tbl-wrap"><table><thead><tr><th>Option</th><th>Ergebnis</th><th>Begründung</th></tr></thead><tbody>${A.alternatives.map(x => `<tr><td>${esc(x.option)}</td><td>${esc(x.verdict)}</td><td class="s">${esc(x.reason)}</td></tr>`).join("")}</tbody></table></div>` : ""}
    <div class="callout mt"><b>Gate-1-Frage:</b> ${esc(A.gate1_question)}</div>`));
  out.push(rsCard("B", "B · Search Demand", `<div class="tbl-wrap"><table><thead><tr><th>Keyword</th><th>Rolle</th><th class="num">Vol.</th><th class="num">KD</th><th class="num">CPC €</th><th class="num">GSC Impr.</th><th class="num">Pos.</th><th class="num">Pos. 90d</th><th>Intent</th></tr></thead><tbody>
    ${(B.keywords || []).map(k => `<tr><td class="q">${esc(k.keyword)}</td><td>${chip(...(ROLE[k.role] || [k.role, ""]))}</td><td class="num">${k.volume === null || k.volume === undefined ? "–" : fmtN(k.volume)}</td><td class="num">${k.kd === null || k.kd === undefined ? "–" : fmtD(k.kd, 0)}</td><td class="num">${k.cpc === null || k.cpc === undefined ? "–" : fmtD(k.cpc, 2)}</td><td class="num">${k.gsc_impr === null || k.gsc_impr === undefined ? "–" : fmtN(k.gsc_impr)}</td><td class="num">${pos(k.gsc_pos)}</td><td class="num">${pos(k.gsc_pos_90d)}</td><td class="s">${esc(k.intent)}</td></tr>`).join("")}</tbody></table></div>
    ${B.cluster ? `<div class="mini mt">Cluster: ${fmtN(B.cluster.queries)} Queries · ${fmtN(B.cluster.impressions)} Impr. · ${fmtN(B.cluster.clicks)} Klicks · Ø Pos. ${fmtD(B.cluster.avg_position)}${B.ga4 ? ` · ${esc(B.ga4)}` : ""}</div>` : ""}${ul(B.notes)}`, "Semrush-Cache (DE) + GSC 16 Monate · Volumen „–“ = nicht gemessen, nicht „keine Nachfrage“"));
  const sp = o.research_status?.serp_plan;
  const compTable = (rows, withPos) => rows?.length ? `<div class="tbl-wrap"><table><thead><tr><th>Domain</th>${withPos ? "<th class=\"num\">Pos.</th><th>Keyword</th>" : ""}<th>Seitentyp</th><th>Einordnung</th><th>Region</th><th>Notiz</th></tr></thead><tbody>
    ${rows.map(x => `<tr><td>${x.url ? `<a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.domain)}</a>` : esc(x.domain)}</td>${withPos ? `<td class="num">${esc(x.position)}</td><td class="s">${esc(x.keyword)}</td>` : ""}<td class="s">${esc(x.page_type || "–")}</td><td>${chip(...(REL[x.relevance] || [x.relevance, ""]))}</td><td class="s">${esc(x.region || "–")}</td><td class="s">${esc(x.note || "")}${x.found_via ? `<div>Gefunden: ${esc(x.found_via)}</div>` : ""}</td></tr>`).join("")}</tbody></table></div>` : "";
  out.push(rsCard("C", "C · Live SERP", `<div class="callout ${C.quality === "validated" ? "green" : "amber"}"><b>Quelle:</b> ${esc(C.source)} · ${chip(C.quality === "validated" ? "Validiert (Semrush)" : C.quality === "indicative" ? "Indikativ" : "Fehlt", C.quality === "validated" ? "green" : "amber")}${C.quality_note ? `<div class="s">${esc(C.quality_note)}</div>` : ""}</div>
    <p><b>Intent:</b> ${esc(C.intent_verdict)}</p>${C.own_position ? `<p class="s">Eigene Position: ${esc(C.own_position)}</p>` : ""}
    ${serpValidation(o)}
    <h4>SERP competitors · von Semrush als rankend bestätigt</h4>${compTable(C.serp_competitors, true) || `<div class="notice">Noch keine echte SERP. ${esc(C.serp_status || "")}</div>`}
    ${sp ? `<div class="kv mt"><div class="k">SERP-Plan</div><div>${sp.items.map(i => `<div>${esc(i.keyword)} · ${esc({ query: "Abfrage", cache: "aus Cache", skip_similar: "ähnlich → übersprungen" }[i.action] || i.action)}${i.units ? ` · ${fmtN(i.units)} Units` : ""}</div>`).join("") || "–"}<div class="s">Semrush Organic Results · ${esc(sp.database)} · Top ${esc(sp.display_limit)} · 10 Units je Ergebniszeile</div></div>
      <div class="k">Budget</div><div>${chip({ run: "Wird ausgeführt", budget_hold: "Budget-Reserve – wartet", none: "Cache aktuell", approval_required: "Freigabe nötig" }[sp.verdict] || sp.verdict, { run: "green", budget_hold: "amber", none: "green", approval_required: "amber" }[sp.verdict] || "")} <span class="s">${esc(sp.why)} · Stand ${fmtDate(sp.balance_checked_at)}</span></div></div>` : ""}
    <h4>Research competitors · Independent Web Research (gefunden, keine Positionen)</h4>${compTable(C.research_competitors, false) || `<span class="mini">–</span>`}`));
  out.push(rsCard("D", "D · Competitor Insights", `${R.D_pattern ? `<div class="callout">${esc(R.D_pattern)}</div>` : ""}<div class="mt">${(R.D_competitors || []).map(c => `<details class="rs-comp"><summary><b>${esc(c.domain)}</b> <span class="s">${esc(c.location || "")} · ${esc(c.h1 || "")}</span></summary>
    <div class="kv"><div class="k">Positionierung</div><div>${esc(c.positioning)}</div><div class="k">Themen</div><div>${esc((c.topics || []).join(" · "))}</div><div class="k">Zielgruppe</div><div>${esc((c.audience || []).join(" · "))}</div>
    <div class="k">FAQ</div><div>${esc(c.faq || "–")}</div><div class="k">Trust / Proof</div><div>${esc(c.trust || "–")}</div><div class="k">Lokaler Fokus</div><div>${esc(c.local || "–")}</div><div class="k">Conversion</div><div>${esc(c.conversion || "–")}</div></div>
    <div class="callout mt">${esc(c.takeaway)}</div></details>`).join("") || `<span class="mini">–</span>`}</div>`, (C.serp_competitors || []).length ? "SERP competitors + Research competitors · keine Textübernahme, kein Wortzahl-Vergleich" : "Research competitors (nicht als rankend bestätigt) · keine Textübernahme, kein Wortzahl-Vergleich"));
  out.push(rsCard("E", "E · Content Gap", `<div class="grid g2"><div><h4>Competitors cover</h4>${ul(E.competitors_cover)}</div><div><h4>We already cover</h4>${ul(E.we_cover)}</div><div><h4>We are missing</h4>${ul(E.we_miss)}</div><div><h4>Opportunity to outperform</h4>${ul(E.outperform)}</div></div>`, "Nur belegte Business-Assets (Business-Profil) – keine erfundenen Vorteile"));
  const kq = (F.key_questions || []).map(q => typeof q === "string" ? { group: "", questions: [q] } : q);
  const svc = (F.service_info || []).map(x => typeof x === "string" ? { text: x } : x);
  out.push(rsCard("F", "F · Recommended Page Scope", `<div class="callout"><b>Kernbotschaft:</b> ${esc(F.core_message)}</div>
    <div class="kv mt"><div class="k">Search Intent</div><div>${esc(F.search_intent)}</div><div class="k">Zielgruppe</div><div>${esc((F.audience || []).join(" · "))}</div><div class="k">Conversion-Ziel</div><div>${esc(F.conversion_goal)}</div></div>
    <h4>Fachliche Fragen, die die Seite beantworten muss</h4><div class="grid g2">${kq.map(g => `<div>${g.group ? `<b>${esc(g.group)}</b>` : ""}${ul(g.questions)}</div>`).join("")}</div>
    <div class="grid g2 mt"><div><h4>Notwendige Leistungsinformationen</h4><ul class="list">${svc.map(x => `<li>${esc(x.text)}${x.evidence ? `<div class="s">Beleg: ${esc(x.evidence)}</div>` : ""}</li>`).join("")}</ul></div><div><h4>Trust / Proof</h4>${ul(F.trust_proof)}</div></div>
    ${F.delimitation?.length ? `<h4>Abgrenzung</h4><div class="tbl-wrap"><table><thead><tr><th>Leistung</th><th>Beantwortet</th><th>Zeitpunkt</th><th>Ergebnis</th><th>Seite</th></tr></thead><tbody>${F.delimitation.map(x => `<tr><td><b>${esc(x.service)}</b></td><td>${esc(x.question)}</td><td class="s">${esc(x.timing)}</td><td class="s">${esc(x.output)}</td><td class="s path">${esc(x.page)}</td></tr>`).join("")}</tbody></table></div>` : ""}
    <h4>Bewusst NICHT auf dieser Seite</h4>${(F.not_on_page || []).length ? `<ul class="list">${F.not_on_page.map(x => `<li><b>${esc(x.topic)}</b><div class="s">${esc(x.reason)} → ${esc(x.goes_to)}</div></li>`).join("")}</ul>` : "–"}`));
  out.push(rsCard("G", "G · Proposed Structure", `<div class="kv"><div class="k">Title (Vorschlag)</div><div>${esc(G.title_proposal || "–")}</div><div class="k">Meta</div><div>${esc(G.meta_note || "–")}</div></div>
    <ol class="rs-outline"><li class="h1"><span class="chip outline">H1</span> ${G.h1_action ? actChip(G.h1_action) : ""} ${esc(G.h1)}</li>${(G.sections || []).map(x => `<li><span class="chip outline">H2</span> ${x.action ? actChip(x.action) : ""} <b>${esc(x.h2)}</b>${x.existing && x.existing !== "gleich" ? ` <span class="s">(bisher: ${esc(x.existing)})</span>` : ""}<div class="s">${esc(x.purpose)}${x.covers?.length ? ` · beantwortet: ${esc(x.covers.join(", "))}` : ""}</div>${x.h3?.length ? `<ul>${x.h3.map(h => `<li><span class="chip outline">H3</span> ${esc(h)}</li>`).join("")}</ul>` : ""}</li>`).join("")}</ol>
    ${G.scope_check ? `<div class="callout mt"><b>Abgleich mit Scope F:</b> ${esc(G.scope_check)}</div>` : ""}${G.derivation ? `<p class="s">Herleitung: ${esc(G.derivation)}</p>` : ""}`, "Grobgliederung vor Gate 1 – kein Text, keine Formulierungen"));
  const ko = H.keyword_ownership || {}, Hc = H.current || H, Hr = H.recommended || {};
  const iaBlock = (x, rec) => `<div class="kv"><div class="k">Parent</div><div><span class="path">${esc(x.parent?.url)}</span> <span class="s">${esc(x.parent?.label || "")}${x.parent?.note ? " · " + esc(x.parent.note) : ""}</span></div>
    <div class="k">Target</div><div><b class="path">${esc(x.target?.url)}</b> <span class="s">${esc(x.target?.label || "")}</span></div>
    <div class="k">Children</div><div>${(x.children || []).length ? x.children.map(c => `<span class="path">${esc(c.url || c)}</span>`).join(", ") : "keine"}${x.children_note ? `<div class="s">${esc(x.children_note)}</div>` : ""}</div>
    <div class="k">Siblings</div><div>${(x.siblings || []).map(s => `<div><span class="path">${esc(s.url)}</span> <span class="s">${esc(s.label)} – ${esc(s.relation)}</span></div>`).join("")}</div>
    ${!rec && x.inbound_links ? `<div class="k">Interne Links rein / raus</div><div class="s">${x.inbound_links.map(l => `${esc(l.from)} „${esc(l.anchor)}“`).join(", ")} · ${esc(x.outbound_links || "")}</div>` : ""}</div>`;
  const hub = Hr.hub_assessment, cons = H.consolidation;
  out.push(rsCard("H", "H · Information Architecture", `<div class="grid g2"><div><h4>Current Architecture</h4>${iaBlock(Hc, false)}</div><div><h4>Recommended Architecture</h4>${H.recommended ? iaBlock(Hr, true) : "–"}</div></div>
    ${hub ? `<div class="callout mt"><b>Hub-Prüfung: ${esc(hub.option)}</b><div>${esc(hub.verdict)}</div>${ul(hub.reasoning)}</div>` : ""}
    ${Hr.child_candidates?.length ? `<h4>Geprüfte Child-Kandidaten (nur bei eigenständigem Intent)</h4><div class="tbl-wrap"><table><thead><tr><th>Thema</th><th>Intent</th><th>Ergebnis</th></tr></thead><tbody>${Hr.child_candidates.map(c => `<tr><td>${esc(c.topic)}</td><td class="s">${esc(c.intent)}</td><td class="s">${esc(c.verdict)}</td></tr>`).join("")}</tbody></table></div>` : ""}
    ${cons ? `<div class="callout mt"><b>Konsolidierung: ${esc(cons.decision)}</b>${ul(cons.reasoning)}${cons.revisit_if ? `<div class="s">Neu prüfen, wenn: ${esc(cons.revisit_if)}</div>` : ""}</div>` : ""}
    <div class="row mt"><b>Entscheidung</b> ${typeChip(H.decision)}</div>
    <div class="grid g2 mt"><div><h4>Keyword Ownership (diese Seite)</h4>${ul(ko.owns)}</div><div><h4>Do not target here</h4>${(ko.do_not_target || []).length ? `<ul class="list">${ko.do_not_target.map(x => `<li><b>${esc(x.keyword)}</b><div class="s">${esc(x.reason)} → ${esc(x.owner)}</div></li>`).join("")}</ul>` : "–"}</div></div>
    <h4>Interne Verlinkung (Empfehlung)</h4><div class="tbl-wrap"><table><thead><tr><th>Von</th><th>Nach</th><th>Anker</th><th>Status</th></tr></thead><tbody>${(H.internal_links || []).map(l => `<tr><td class="s path">${esc(l.from)}</td><td class="s path">${esc(l.to)}</td><td>${esc(l.anchor)}</td><td>${chip(l.type === "exists" ? "besteht" : l.type === "add" ? "ergänzen" : l.type, l.type === "exists" ? "green" : l.type === "add" ? "blue" : "")}</td></tr>`).join("")}</tbody></table></div>
    <div class="callout ${H.cannibalization?.risk === "low" ? "green" : "amber"} mt"><b>Kannibalisierung: ${esc({ low: "gering", medium: "mittel", high: "hoch" }[H.cannibalization?.risk] || H.cannibalization?.risk || "–")}</b><div class="s">${esc(H.cannibalization?.evidence || "")}</div>${H.cannibalization?.watch ? `<div class="s">Beobachten: ${esc(H.cannibalization.watch)}</div>` : ""}</div>`));
  out.push(rsCard("I", "I · How We Can Win", ul(R.I_win)));
  const JT = { unknown: ["Unknown", "blue"], risk: ["Risk", "amber"], resolved: ["Geklärt", "green"] };
  out.push(rsCard("J", "J · Risks / Unknowns", (R.J_risks || []).length ? `<ul class="list">${R.J_risks.map(x => `<li>${chip(...(JT[x.type] || JT.risk))} ${esc(x.item)}<div class="s">→ ${esc(x.mitigation)}</div></li>`).join("")}</ul>` : "–"));
  return `<nav class="rs-toc" aria-label="Research-Abschnitte">${RS_TITLES.map(([k, t]) => `<a class="chip" href="#opp-${esc(o.id)}" data-rs="${k}">${k} · ${esc(t)}</a>`).join("")}</nav>${out.join("")}`;
}
function gate1Card(o, compact = false) {
  const r = resStatus(o); if (!r) return "";
  const w = wfDoc(o.id), col = wfCol(w), [l, c] = wfLabel(w);
  if (compact) return `<div class="row">${chip(l, c, true)}${col === "review" ? `<button class="btn primary" data-gate1="${esc(o.id)}">Zur Gate-1-Freigabe</button>` : ""}</div>`;
  return `<div class="card rs-gate"><div class="card-h"><div><h2>Gate 1 – Strategie freigeben</h2><div class="hint">Freigabe der Strategie A–J. Danach erstellt Claude den Entwurf als Google Doc. Keine Website-Änderung.</div></div>${chip(l, c, true)}</div>
    <div class="card-b"><div class="row">${resChip(o)}${col === "review" ? `<button class="btn primary" data-gate1="${esc(o.id)}">${RES_READY.includes(r.state) ? "Gate 1 – Strategie freigeben" : "Zur Freigabe (Override nötig)"}</button>` : `<a class="btn" href="#approvals" data-gate1="${esc(o.id)}">Im Workflow öffnen</a>`}</div></div></div>`;
}
/* ------------------------------------------------------------ Workflow-Board (Gate 1 → Drive-Entwurf → Review → Gate 2) */
/* SSOT: db-Collection "workflow" (ein Dokument je Opportunity). Noel schreibt Entscheidungen, der Agent schreibt den Produktionsstatus.
   Eine Aktion speichert zuerst persistent und stößt danach – falls verfügbar – den Agentenlauf über den Konnektor
   "Claude Code Remote" (fire_trigger) an. Keine Aktion verändert Website oder WordPress. */
const WF_COLS = [
  ["review", "Zur Prüfung", "Gate 1 steht aus"],
  ["production", "Freigegeben / Produktion", "Gate 1 erteilt · Claude produziert"],
  ["draft", "Entwurf fertig / Review", "CREATE · dein Review (Gate 2)"],
  ["implement", "Manuelle Umsetzung", "OPTIMIZE · du setzt in Elementor um"],
  ["wordpress", "WordPress-Draft & QA", "CREATE · Gate 2 erteilt · Draft in WordPress"],
  ["publish", "Ready for Publish", "CREATE · Gate 3 · deine Sichtprüfung"],
  ["live", "Implemented / Live · Monitoring", "umgesetzt bzw. veröffentlicht · T+14…T+90"],
];
const WF = { items: {}, raw: {}, docIds: {}, live: false, trigger: { state: "unknown", note: "" } };
/* ---- Mandantentrennung (client_id): die Artifact-db ist gemeinsam, jedes Dokument trägt client/client_id.
   Spreewald (Pilot) behält seine Bestands-IDs („OPP-04“), jeder weitere Kunde nutzt „<client_id>--<OPP>“. */
const LEGACY_CLIENT = "spreewald-luftaufnahmen";
const clientOfDoc = (doc, did) => doc?.client_id || doc?.client || (String(did || "").includes("--") ? String(did).split("--")[0] : LEGACY_CLIENT);
const oppOfDoc = (doc, did) => doc?.opp_id || (String(did || "").includes("--") ? String(did).split("--").slice(1).join("--") : did);
const wfDocId = id => WF.docIds[id] || (S.client === LEGACY_CLIENT ? id : `${S.client}--${id}`);
const wfRef = id => DB.ns.collection("workflow").doc(wfDocId(id));
const clientStamp = () => ({ client: S.client, client_id: S.client });
const clientReadOnly = () => (S.clients.find(c => c.slug === S.client)?.mode || "production") !== "production";
/** Nur Dokumente des gewählten Kunden – Schlüssel = OPP-ID im Kunden-Namensraum */
function scopeWF() {
  WF.items = {}; WF.docIds = {};
  for (const [did, d] of Object.entries(WF.raw)) {
    if (clientOfDoc(d, did) !== S.client) continue;
    const opp = oppOfDoc(d, did); WF.items[opp] = { ...d, _id: did }; WF.docIds[opp] = did;
  }
}
/* Opportunity-Entscheidung: APPROVE = jeweilige Gate-Aktion · ON HOLD · REJECT. Persistiert in workflow/<id>.decision,
   auditiert in decisions (gate 0). on_hold/rejected stoppen jede automatische Weiterverarbeitung (tools/workflow.py, wordpress.guard). */
const DECISION = { active: ["Active", ""], on_hold: ["On Hold", "amber"], rejected: ["Rejected", "red"] };
const REJECT_REASONS = ["Strategisch nicht relevant", "Bestehende Seite ausreichend", "Zu hohes Cannibalization Risk", "Später vielleicht"];
const decOf = w => ["on_hold", "rejected"].includes(w?.decision?.status) ? w.decision.status : "active";
const todayIso = () => new Date().toISOString().slice(0, 10);
const holdDue = w => decOf(w) === "on_hold" && w.decision.review_at && w.decision.review_at <= todayIso();
/** Spiegel von tools/workflow.py fingerprint / circumstances_changed (Hinweis, nie automatische Reaktivierung) */
const fingerprintOf = o => ({ type: o.type, primary_keyword: o.primary_keyword, existing_page: o.existing_page || null, impressions: o.gsc?.cluster_total?.impressions ?? null, position: o.gsc?.cluster_total?.position ?? null });
function changedSince(fp, o) {
  if (!fp) return { changed: false, why: [] };
  const n = fingerprintOf(o), why = [];
  for (const k of ["type", "primary_keyword", "existing_page"]) if ((fp[k] ?? null) !== (n[k] ?? null)) why.push(`${k}: ${fp[k] ?? "–"} → ${n[k] ?? "–"}`);
  if (fp.impressions && n.impressions !== null && Math.abs(n.impressions - fp.impressions) / fp.impressions >= 0.5) why.push(`Impressionen ${fmtN(fp.impressions)} → ${fmtN(n.impressions)}`);
  if (fp.position !== null && n.position !== null && Math.abs(n.position - fp.position) >= 5) why.push(`Position ${fmtD(fp.position)} → ${fmtD(n.position)}`);
  return { changed: why.length > 0, why };
}
function decisionBlock(w, o) {
  const d = w.decision || {}, st = decOf(w), [l, c] = DECISION[st];
  const ch = st === "rejected" ? changedSince(d.fingerprint, o) : null;
  return `<div class="wf-action dec-${st}" id="wf-decision"><h3>${chip(l, c, true)} ${st === "on_hold" ? "Bewusst zurückgestellt" : "Abgelehnt – nicht in der aktiven Pipeline"}</h3>
    <div class="kv"><div class="k">Entschieden</div><div>${fmtDateTime(d.at)}</div>
    <div class="k">Grund</div><div>${esc(d.reason || "– (ohne Angabe)")}</div>
    ${st === "on_hold" ? `<div class="k">Wiedervorlage</div><div>${d.review_at ? `${fmtDate(d.review_at)}${holdDue(w) ? " " + chip("fällig", "amber") : ""}` : "–"}</div>` : ""}
    <div class="k">Automatik</div><div>Gestoppt: keine Produktion, kein WordPress, kein Publish${st === "rejected" ? ", keine Research" : " · Research/Evidence bleiben erhalten und dürfen ergänzt werden"}</div>
    ${ch ? `<div class="k">Umstände</div><div>${ch.changed ? `${chip("Wesentliche Änderung seit Ablehnung", "amber")}<div class="s">${ch.why.map(esc).join(" · ")}</div>` : `<span class="s">Unverändert – wird nicht erneut vorgeschlagen</span>`}</div>` : ""}</div>
    <div class="row mt"><button class="btn primary" data-act="reactivate">Reaktivieren</button><span class="mini" data-msg></span></div>
    <p class="s">Reaktivieren setzt die Opportunity zurück in die aktive Pipeline – an der Stelle, an der sie stand. Es wird nichts automatisch gestartet; der nächste Schritt braucht weiterhin deine Freigabe.</p></div>`;
}
function decisionBar(canWrite) {
  return `<details class="wf-action dec-bar" id="wf-decide"><summary><b>Nicht jetzt?</b> <span class="s">On Hold oder Reject</span></summary>
    <div class="dec-grid mt">
      <div><h4>${chip("On Hold", "amber", true)}</h4><p class="s">Zurückstellen: keine Produktion, aus der aktiven Queue entfernt, jederzeit reaktivierbar. Research bleibt erhalten.</p>
        <label class="mini" for="wf-hold-reason">Grund (optional)</label><input id="wf-hold-reason" class="inp" placeholder="z. B. nach Saison erneut prüfen">
        <label class="mini" for="wf-hold-date">Wiedervorlage (optional)</label><input id="wf-hold-date" class="inp" type="date" min="${todayIso()}">
        <div class="row mt"><button class="btn" data-act="hold" ${canWrite ? "" : "disabled"}>On Hold setzen</button></div></div>
      <div><h4>${chip("Reject", "red", true)}</h4><p class="s">Ablehnen: aus der Pipeline entfernt, kein Runner verarbeitet sie weiter, keine Löschung, rückgängig machbar.</p>
        <label class="mini" for="wf-rej-code">Grund (optional)</label><select id="wf-rej-code" class="inp"><option value="">– ohne Angabe –</option>${REJECT_REASONS.map(r => `<option>${esc(r)}</option>`).join("")}<option value="__free">Freitext …</option></select>
        <input id="wf-rej-text" class="inp" placeholder="Freitext (optional)">
        <div class="row mt"><button class="btn danger" data-act="reject" ${canWrite ? "" : "disabled"}>Ablehnen</button></div></div>
    </div><span class="mini" data-msg></span></details>`;
}
const BLOCK_TEXT = { workflow_state_unavailable: "Workflow-State aus dem Artifact nicht lesbar", repository_unavailable: "Repository im Agentenlauf nicht verfügbar", wrong_branch: "Falscher Branch im Agentenlauf", repository_outdated: "Repository nicht aktuell", runbook_missing: "Ablaufbeschreibung fehlt", business_profile_missing: "Business-Profil fehlt", style_guide_missing: "Content-Style-Guide fehlt", drive_tool_unavailable: "Google Drive ist im Agentenlauf nicht verfügbar (Konnektor nicht an der Routine hinterlegt)", drive_folder_unavailable: "Kein Schreibzugriff auf den Ordner „Claude Landingpages“", production_error: "Fehler während der Produktion" };
/** Live-db hat Vorrang; ohne Live-Verbindung (lokal, offline) gilt der vom Agenten geschriebene Git-Spiegel */
const wfAll = () => WF.live ? WF.items : { ...Object.fromEntries((S.d.workflow?.items || []).map(x => [x.id, x])), ...WF.items };
const wfDoc = id => wfAll()[id] || null;
/** Gate 1 = Strategie-Freigabe: gilt nur, wenn sie sich auf die aktuelle Research-Version bezieht (oder bewusster Override). Spiegel von tools/research.py strategy_ok */
function wfStrategy(w) {
  if (!w || w.test) return { ok: true, why: "test" };
  if (w.gate1?.research_override) return { ok: true, why: "override" };
  const r = resStatus(S.d.opportunities.find(x => x.id === (w.opp_id || w.id)));
  if (!r) return { ok: true, why: "no_stage" };
  if (!RES_READY.includes(r.state)) return { ok: false, why: r.state === "not_started" ? "research_missing" : "research_incomplete" };
  if (w.gate1?.research_version !== r.version) return { ok: false, why: "strategy_not_approved" };
  return { ok: true, why: "ok" };
}
const wfLegacy = w => w?.gate1?.status === "approved" && !wfStrategy(w).ok && w.production?.status !== "draft_ready" && w.gate2?.status !== "approved" && w.review?.status !== "revision_requested";
let WF_PENDING_OPEN = null;
/** CREATE vs. OPTIMIZE (Spiegel von tools/workflow.py mode_of): OPTIMIZE wird manuell in Elementor umgesetzt – nie WordPress-Automatik */
function wfMode(w, id) {
  const a = w?.gate1?.change_set?.action;
  if (a) return String(a).startsWith("CREATE") ? "CREATE" : "OPTIMIZE";
  if (w?.wordpress?.mode) return w.wordpress.mode;
  if (w?.test) return w.card?.type || "CREATE";
  const t = S.d.opportunities.find(o => o.id === (id || w?.opp_id || w?._id || w?.id))?.type;
  return t === "CREATE" || !t ? "CREATE" : "OPTIMIZE";
}
const implOf = w => w?.implementation || null;
const IMPL = { awaiting: ["Awaiting Manual Implementation", "amber"], not_implemented: ["Noch nicht umgesetzt", "amber"], implemented: ["Implemented · Monitoring", "green"], partial: ["Partially implemented · Monitoring", "green"] };
const VER = { implemented_as_proposed: ["Implemented as proposed", "green"], partially_implemented: ["Partially implemented", "amber"], different_implementation: ["Different implementation", "blue"], not_detected: ["Not detected", ""], unable_to_verify: ["Unable to verify", ""] };
/** Spiegel von tools/implementation.py plan(): Checkpoints ab tatsächlichem Datum, auswertbar nach GSC-Verzögerung (3 Tage) */
function implPlan(date) {
  const add = (d, n) => { const x = new Date(d + "T00:00:00Z"); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
  return [14, 30, 60, 90, 180].map(n => ({ label: `T+${n}`, days: n, due: add(date, n), data_ready: add(date, n + 3), status: "planned", optional: n === 180 }));
}
const dueReviews = w => (implOf(w)?.monitoring?.checkpoints || []).filter(c => c.status === "planned" && c.data_ready <= todayIso());
function wfCol(w) {
  if (!w || w.gate1?.status !== "approved") return "review";
  if (!w.test && wfMode(w) !== "CREATE") {
    if (["implemented", "partial"].includes(implOf(w)?.status)) return "live";
    if (w.production?.status === "draft_ready" && w.review?.status !== "revision_requested") return "implement";
  }
  if (w.gate2?.status === "approved") { const s = w.wordpress?.status; return s === "published" || s === "rolled_back" ? "live" : ["qa_passed", "publish_queued", "publishing", "publish_failed"].includes(s) ? "publish" : "wordpress"; }
  if (wfLegacy(w)) return "review";
  if (w.review?.status === "revision_requested") return "production";
  if (w.production?.status === "draft_ready") return "draft";
  return "production";
}
function wfLabel(w) {
  const c = wfCol(w);
  if (c === "implement") return IMPL[implOf(w)?.status || "awaiting"] || IMPL.awaiting;
  if (c === "live" && wfMode(w) !== "CREATE") return IMPL[implOf(w).status];
  if (c === "review") return wfLegacy(w) || w?.gate1?.superseded?.length ? ["Strategie-Freigabe ausstehend", "amber"] : ["Zur Prüfung", ""];
  if (["wordpress", "publish", "live"].includes(c)) return WP_LABEL[w.wordpress?.status] || ["Gate 2 erteilt · WordPress Draft ausstehend", "amber"];
  if (c === "draft") return [`Entwurf v${w.production.version || 1} · Review`, "blue"];
  if (w.review?.status === "revision_requested" && w.production?.status !== "blocked") return [w.production?.status === "running" ? "Revision in Arbeit" : "Revision requested · Waiting for agent", "amber"];
  if (w.production?.status === "running" || w.production?.status === "in_progress") return ["Producing", "blue"];
  if (w.production?.status === "blocked" || w.production?.status === "failed") return ["Blocked – environment unavailable", "red"];
  const t = w.trigger?.requested_at && /angestoßen/.test(w.trigger?.result || "") ? (Date.now() - Date.parse(w.trigger.requested_at)) / 60000 : null;
  if (t !== null && t < 20) return ["Agent starting", "blue"];
  return ["Approved · Waiting for agent", "amber"];
}
/** Aktiver Zustand kompakt: Gate 1 · Production · Draft (Testphase-Daten zählen nicht) */
const PROD_LABEL = { stopped: "Stopped (Entscheidung)", not_started: "Not started", waiting: "Waiting", running: "Producing", in_progress: "Producing", blocked: "Blocked", failed: "Failed", draft_ready: "Draft ready" };
function wfStateLine(w) {
  const g = w?.gate1?.status === "approved" ? (wfStrategy(w).ok ? "Approved" : "Approved (alt, ohne Strategie)") : "Pending";
  const p = PROD_LABEL[w?.production?.status] || "Not started", d = w?.production?.doc_url ? `v${w.production.version || 1}` : "—";
  return `Gate 1: ${esc(g)} · Production: ${esc(p)} · Draft: ${esc(d)}${w?.test_phase ? ` · <span data-tip="Frühere Testläufe sind im Verlauf erhalten">Test phase · superseded</span>` : ""}`;
}
/** Karten: alle CREATE/OPTIMIZE/MERGE-Opportunities + TEST-Einträge aus der db (nur für technische Tests, deutlich markiert) */
function wfCards() {
  const opps = S.d.opportunities.filter(o => ["CREATE", "OPTIMIZE", "MERGE"].includes(o.type)).map(o => ({ id: o.id, o }));
  const tests = Object.entries(wfAll()).filter(([, w]) => w.test).map(([k, w]) => ({ id: w.opp_id || k, o: { id: w.opp_id || k, name: w.title || "TEST", type: w.card?.type || "CREATE", priority: "low", confidence: "low", business_fit: 0, primary_keyword: w.card?.primary_keyword || "test", gsc_cluster: null, why: "Technischer Workflow-Test – kein echter Content.", recommendation: "TEST", reasoning: [], risks: [], gsc: { queries: [] }, semrush: { keywords: [] }, test: true } }));
  return [...opps, ...tests];
}
function wfSignals(o) {
  if (o.test) return [chip("TEST", "amber")];
  const s = [], f = S.d.funnel?.clusters.find(c => c.cluster === o.gsc_cluster);
  const ct = o.gsc?.cluster_total; if (ct) s.push(`<span data-tip="GSC-Cluster, 16 Monate">GSC ${fmtN(ct.impressions)} Impr. · Pos. ${fmtD(ct.position)}</span>`);
  const sv = o.semrush?.keywords?.find(k => k.status === "ok"); if (sv) s.push(`<span data-tip="Semrush-Volumen des Primär-Keywords (DE)">Semrush ${fmtN(sv.volume)}</span>`);
  if (f) s.push(`<span data-tip="GA4, Haupt-Landingpages des Clusters, 16 Monate">GA4 ${fmtN(leadsOf(f.engagement))} Leads · Intent ${fmtN(f.engagement.micro_sessions)}</span>`);
  return s;
}
function wfCard({ id, o }) {
  const w = wfDoc(id), col = wfCol(w), [l, c] = wfLabel(w);
  const short = (o.why || o.recommendation || "").length > 150 ? (o.why || o.recommendation).slice(0, 150).replace(/\s+\S*$/, "") + " …" : (o.why || o.recommendation || "");
  return `<article class="wf-card${o.test ? " test" : ""}" data-card="${esc(id)}" tabindex="0" ${col === "review" && !o.test ? `draggable="true"` : col === "review" ? `draggable="true"` : ""} aria-label="${esc(id)} ${esc(o.name)}">
    <div class="wf-top"><span class="wf-id">${esc(id)}</span>${typeChip(o.type)}${o.test ? chip("TEST", "amber") : prioChip(o.priority)}</div>
    <h4>${esc(o.name)}</h4>
    <div class="wf-meta"><span>Conf. ${esc({ high: "High", medium: "Medium", low: "Low" }[o.confidence] || "–")}</span><span>Fit ${esc(o.business_fit ?? "–")}/10</span>${o.freeze ? chip("Change freeze", "amber") : ""}</div>
    <div class="wf-kw">${esc(o.primary_keyword || "–")}${o.gsc_cluster ? ` <span class="s">· ${esc(CL_LABEL(o.gsc_cluster))}</span>` : ""}</div>
    <div class="wf-url s">${o.existing_page ? `Bestehend: ${esc(o.existing_page)}` : o.planned_url ? `Geplant: ${esc(o.planned_url)}` : o.test ? "Testdatei" : "Neue Seite (URL offen)"}</div>
    <p class="wf-why">${esc(short)}</p>
    <div class="wf-sig">${wfSignals(o).join("")}</div>
    ${o.test ? "" : `<div class="wf-res">${resChip(o)}${o.cannibalization ? riskChip(o.cannibalization.risk) : ""}${agentPlan(o).companions.length ? chip("+ Companion", "amber") : ""}${rrOf(id) ? chip(...(RR_LABEL[rrOf(id).status] || [rrOf(id).status, ""]), true) : ""}</div><div class="wf-state s">${wfStateLine(w)}</div>`}
    <div class="wf-foot">${chip(l, c, true)}${w?.production?.doc_url && col !== "review" ? `<a href="${esc(w.production.doc_url)}" target="_blank" rel="noopener" class="mini">Entwurf ↗</a>` : ""}</div>
  </article>`;
}
pages.approvals = () => {
  view().innerHTML = `<div class="page-head"><div><h1>Workflow</h1><div class="sub"><b>CREATE:</b> Gate 1 (Strategie) → Drive-Entwurf → Gate 2 (Inhalt) → WordPress-Draft aus „Landingpage-Vorlage 2026“ + QA → Gate 3 (deine finale Prüfung) → Veröffentlichung → Monitoring.<br><b>OPTIMIZE:</b> Gate 1 (Strategie) → Drive-Optimierungsdokument → du setzt in Elementor um → „umgesetzt“ markieren → Nachweis (read-only) + Monitoring. Kein WordPress-Schreibzugriff, kein Publish-Job.</div></div>
    <a class="btn" href="${esc(S.d.workflow?.drive_folder_url || "#")}" target="_blank" rel="noopener">Drive-Ordner „Claude Landingpages“ ↗</a></div>
    <div id="store-notice"></div>
    <div class="tabs mt" role="tablist" id="wf-tabs"></div>
    <div class="wf-board mt" id="wf-board"></div>
    <div class="wf-alt mt" id="wf-alt" hidden></div>
    <div class="card mt"><div class="card-h"><div><h2>Entscheidungsprotokoll</h2><div class="hint">Jede Aktion, neueste zuerst</div></div></div><div id="dec-log"></div></div>
    <div class="wf-drawer" id="wf-drawer" hidden><div class="wf-backdrop" data-close></div><aside class="wf-panel" role="dialog" aria-modal="true" aria-labelledby="wf-title"><div id="wf-panel-body"></div></aside></div>`;
  renderBoard(); renderStoreNotice(); renderDecisionLog(); renderTabs();
  $("#wf-tabs").addEventListener("click", e => { const b = e.target.closest("[data-tab]"); if (b) { S.ui.wftab = b.dataset.tab; renderTabs(); } });
  $("#wf-alt").addEventListener("click", e => { const c = e.target.closest("[data-card]"); if (c && !e.target.closest("a")) openCard(c.dataset.card); });
  $("#wf-alt").addEventListener("keydown", e => { const c = e.target.closest("[data-card]"); if (c && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); openCard(c.dataset.card); } });
  const board = $("#wf-board");
  if (WF_PENDING_OPEN) { const id = WF_PENDING_OPEN; WF_PENDING_OPEN = null; setTimeout(() => openCard(id), 0); }
  board.addEventListener("click", e => { const c = e.target.closest("[data-card]"); if (c && !e.target.closest("a")) openCard(c.dataset.card); });
  board.addEventListener("keydown", e => { const c = e.target.closest("[data-card]"); if (c && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); openCard(c.dataset.card); } });
  board.addEventListener("dragstart", e => { const c = e.target.closest("[data-card]"); if (!c) return; e.dataTransfer.setData("text/plain", c.dataset.card); e.dataTransfer.effectAllowed = "move"; board.classList.add("dragging"); });
  board.addEventListener("dragend", () => { board.classList.remove("dragging"); board.querySelectorAll(".wf-col.over").forEach(x => x.classList.remove("over")); });
  board.addEventListener("dragover", e => { const col = e.target.closest('.wf-col[data-col="production"]'); if (col) { e.preventDefault(); col.classList.add("over"); } });
  board.addEventListener("dragleave", e => { const col = e.target.closest(".wf-col"); if (col && !col.contains(e.relatedTarget)) col.classList.remove("over"); });
  board.addEventListener("drop", e => { const col = e.target.closest('.wf-col[data-col="production"]'); if (!col) return; e.preventDefault(); col.classList.remove("over");
    const id = e.dataTransfer.getData("text/plain"); if (id && wfCol(wfDoc(id)) === "review") openCard(id, { approve: true }); });
  $("#wf-drawer").addEventListener("click", e => { if (e.target.closest("[data-close]")) closeCard(); });
};
document.addEventListener("keydown", e => wfEsc(e));
function wfEsc(e) { if (e.key === "Escape" && $("#wf-drawer") && !$("#wf-drawer").hidden) closeCard(); }
/** Tabs: Active (Hauptworkflow) · On Hold · Rejected/Archived – zurückgestellte und abgelehnte Vorgänge überladen das Board nicht */
function renderTabs() {
  const el = $("#wf-tabs"); if (!el) return;
  const cards = wfCards(), n = st => cards.filter(c => decOf(wfDoc(c.id)) === st).length;
  const due = cards.filter(c => holdDue(wfDoc(c.id))).length, tab = S.ui.wftab || "active";
  el.innerHTML = [["active", "Active / Pending Approval", n("active")], ["on_hold", "On Hold", n("on_hold")], ["rejected", "Rejected / Archived", n("rejected")]]
    .map(([k, t, c]) => `<button role="tab" data-tab="${k}" aria-selected="${tab === k}" class="${tab === k ? "on" : ""}">${esc(t)} <span class="tab-n">${c}</span>${k === "on_hold" && due ? ` <span class="chip amber">${due} fällig</span>` : ""}</button>`).join("");
  $("#wf-board").hidden = tab !== "active"; $("#wf-alt").hidden = tab === "active";
  if (tab !== "active") {
    const list = cards.filter(c => decOf(wfDoc(c.id)) === tab).sort((a, b) => (wfDoc(b.id).decision.at || "").localeCompare(wfDoc(a.id).decision.at || ""));
    $("#wf-alt").innerHTML = list.length ? `<div class="wf-alt-grid">${list.map(c => { const w = wfDoc(c.id), d = w.decision, ch = tab === "rejected" ? changedSince(d.fingerprint, c.o) : null;
      return `<article class="wf-card dec-${tab}" data-card="${esc(c.id)}" tabindex="0"><div class="wf-top"><span class="wf-id">${esc(c.id)}</span>${typeChip(c.o.type)}${chip(...DECISION[tab], true)}</div><h4>${esc(c.o.name)}</h4>
        <div class="s">${fmtDateTime(d.at)} · ${esc(d.reason || "ohne Grund")}</div>
        ${tab === "on_hold" ? `<div class="s">Wiedervorlage: ${d.review_at ? fmtDate(d.review_at) : "–"} ${holdDue(w) ? chip("fällig", "amber") : ""}</div>` : ""}
        ${ch?.changed ? `<div class="mt">${chip("Umstände geändert – erneut prüfen?", "amber")}</div>` : ""}
        <div class="wf-foot"><span class="mini">Öffnen → Reaktivieren</span></div></article>`; }).join("")}</div>`
      : `<div class="card empty">${tab === "on_hold" ? "Keine zurückgestellten Opportunities." : "Keine abgelehnten Opportunities."}</div>`;
  }
}
function renderBoard() {
  const el = $("#wf-board"); if (!el) return;
  const cards = wfCards().filter(c => decOf(wfDoc(c.id)) === "active"), by = Object.fromEntries(WF_COLS.map(([k]) => [k, []]));
  for (const c of cards) by[wfCol(wfDoc(c.id))].push(c);
  el.innerHTML = WF_COLS.map(([k, t, h]) => `<section class="wf-col" data-col="${k}" aria-label="${esc(t)}"><header><div><h3>${esc(t)}</h3><div class="s">${esc(h)}</div></div><span class="wf-count">${by[k].length}</span></header>
    <div class="wf-list">${by[k].map(wfCard).join("") || `<div class="wf-empty">${k === "production" ? "Karte hierher ziehen oder in der Karte „Zur Produktion freigeben“ wählen" : "Keine Einträge"}</div>`}</div></section>`).join("");
  updateBadges();
}
let WF_OPEN = null;
function openCard(id, opts = {}) {
  const c = wfCards().find(x => x.id === id); if (!c) return;
  WF_OPEN = id; const o = c.o, w = wfDoc(id), col = wfCol(w), [l, lc] = wfLabel(w), f = S.d.funnel?.clusters.find(x => x.cluster === o.gsc_cluster);
  const canWrite = DB.state === "ready" && DB.canWrite;
  const hist = clientDecisions().filter(x => x.item_id === id);
  let action = "";
  const rs = o.test ? null : resStatus(o), rsReady = !rs || RES_READY.includes(rs.state);
  if (col === "review") action = `<div class="wf-action"><h3>Gate 1 · Strategie freigeben</h3>
      ${rs ? `<div class="row">${resChip(o)}${rs.version ? `<span class="mini">Research v${esc(rs.version)}</span>` : ""}${o.research?.A_decision?.decision ? typeChip(o.research.A_decision.decision) : ""}<a class="mini" href="#opp-${esc(id)}">Strategie A–J lesen →</a></div>
        ${o.research?.A_decision?.summary ? `<p>${esc(o.research.A_decision.summary)}</p>` : ""}
        ${rs.limits?.length ? `<div class="s"><b>Grenzen:</b> ${esc(rs.limits.join(" "))}</div>` : ""}
        ${wfLegacy(w) ? `<div class="notice mt">Die Gate-1-Freigabe vom ${fmtDateTime(w.gate1.at)}${w.gate1.comment ? ` („${esc(w.gate1.comment)}“)` : ""} wurde vor der Research-Stufe erteilt. Sie bleibt im Verlauf, startet aber keine Produktion.</div>` : ""}` : ""}
      ${o.test ? "" : archMap(o, true)}
      ${o.test ? "" : gate1Brief(o)}
      <p class="s">Bedeutet: Du gibst die Strategie UND den fachlichen Scope der Seite frei (Entscheidung, Themen, Abgrenzung, Struktur, Auswirkungen auf andere Seiten). Danach erstellt Claude einen vollständigen Content-Entwurf als Google Doc im Ordner „Claude Landingpages“. Bedeutet nicht: Website/WordPress ändern, bestehende Seite überschreiben, veröffentlichen oder URLs ändern.</p>
      ${rsReady ? "" : `<div class="callout amber"><b>${esc(rs.label)}</b>${researchActions(o, "drawer")}</div>`}
      <label class="mini" for="wf-c1">Kommentar / Scope-Änderungen (werden verbindlich in die Produktionsvorgabe übernommen, Vorrang vor dem Dossier)</label><textarea id="wf-c1" placeholder="z. B. Bodenaufnahmen bitte nicht als Standardleistung darstellen. · Versicherungen als zusätzliche Zielgruppe berücksichtigen."></textarea>
      ${rsReady ? `<div class="row"><button class="btn primary" data-act="approve" ${canWrite ? "" : "disabled"}>Strategie freigeben</button>${opts.approve ? `<span class="mini">Per Drag & Drop gewählt – zum Freigeben bestätigen.</span>` : ""}<span class="mini" data-msg></span></div>`
        : `<details class="ovr" ${opts.approve ? "open" : ""}><summary>Ohne vollständige Research freigeben (Override)</summary><div class="s">Die Strategie ist nicht vollständig recherchiert. Ein Override wird im Entscheidungsprotokoll deutlich vermerkt.</div><label class="row mt"><input type="checkbox" id="wf-ovr"> Ich gebe bewusst ohne vollständige Research frei</label>
          <div class="row"><button class="btn" data-act="approve" ${canWrite ? "" : "disabled"}>Mit Override freigeben</button>${opts.approve ? `<span class="mini">Per Drag & Drop gewählt.</span>` : ""}<span class="mini" data-msg></span></div></details>`}</div>`;
  else if (col === "production") action = `<div class="wf-action"><h3>${esc(l)}</h3>
      <div class="kv"><div class="k">Gate 1</div><div>${fmtDateTime(w.gate1.at)}${w.gate1.comment ? ` · „${esc(w.gate1.comment)}“` : ""}</div>
      ${w.review?.status === "revision_requested" ? `<div class="k">Änderungswunsch</div><div>„${esc(w.review.comment)}“ · ${fmtDateTime(w.review.at)}</div>` : ""}
      <div class="k">Agentenlauf</div><div>${w.trigger?.requested_at ? `${fmtDateTime(w.trigger.requested_at)} · ${esc(w.trigger.result || "")}` : "Noch kein Anstoß – wird beim nächsten Agentenlauf verarbeitet"}</div>
      ${w.production?.status === "running" ? `<div class="k">Lauf</div><div>gestartet ${fmtDateTime(w.production.started_at)} · Versuch ${esc(w.production.attempt || 1)}</div>` : ""}
      ${w.production?.status === "blocked" ? `<div class="k">Blockiert</div><div class="down"><code>${esc(w.production.block_reason || "unknown")}</code> · ${fmtDateTime(w.production.blocked_at)}</div>
        <div class="k">Ursache</div><div>${esc(w.production.block_detail || BLOCK_TEXT[w.production.block_reason] || "–")}</div>
        ${w.production.preflight ? `<div class="k">Preflight</div><div class="s">${Object.entries(w.production.preflight).map(([k, v]) => `${v ? "✓" : "✗"} ${esc(k)}`).join(" · ")}</div>` : ""}` : ""}</div>
      ${w.production?.status === "blocked" ? `<div class="row mt"><button class="btn primary" data-act="retry" ${canWrite ? "" : "disabled"}>Erneut versuchen</button><span class="mini" data-msg></span></div><p class="s">Stößt den Agenten erneut an. Deine Gate-1-Freigabe und dein Kommentar bleiben unverändert.</p>`
        : w.production?.status === "running" ? "" : `<div class="row mt"><button class="btn" data-act="retrigger" ${canWrite ? "" : "disabled"}>Agentenlauf erneut anstoßen</button><span class="mini" data-msg></span></div>`}</div>`;
  else if (col === "implement") action = implAction(o, w, canWrite);
  else if (col === "live" && !o.test && wfMode(w, id) !== "CREATE") action = monitorAction(o, w, canWrite);
  else if (["wordpress", "publish", "live"].includes(col)) action = wpAction(o, w, col, canWrite);
  else if (col === "draft") { const p = w.production || {};
    action = `<div class="wf-action"><h3>${esc(l)}</h3>
      <div class="row"><a class="btn primary" href="${esc(p.doc_url)}" target="_blank" rel="noopener">Entwurf öffnen ↗</a><span class="s">${esc(p.doc_title || "")}</span></div>
      ${(p.documents || []).filter(d => d.role === "companion").map(d => `<div class="row mt"><a class="btn" href="${esc(d.doc_url)}" target="_blank" rel="noopener">Companion öffnen ↗</a><span class="s">${esc(d.doc_title || d.url)} · gehört zum selben Change Set</span></div>`).join("")}
      <div class="kv mt"><div class="k">Erstellt</div><div>${fmtDateTime(p.created_at)}</div><div class="k">Letzte Änderung</div><div>${fmtDateTime(p.updated_at)}</div>
      <div class="k">Version</div><div>v${esc(p.version || 1)}${(p.history || []).length > 1 ? ` · frühere: ${(p.history || []).filter(h => h.version !== p.version).map(h => `<a href="${esc(h.doc_url)}" target="_blank" rel="noopener">v${esc(h.version)}</a>`).join(", ")}` : ""}</div>
      <div class="k">QA</div><div>${chip(p.qa_status || "Unknown", /pass/i.test(p.qa_status || "") ? "green" : "amber", true)}${p.qa_notes ? `<div class="s">${esc(p.qa_notes)}</div>` : ""}</div>
      <div class="k">Content-Strategie</div><div>${esc(p.strategy_summary || "–")}</div>
      ${w.gate2?.status === "approved" ? `<div class="k">Gate 2</div><div>${fmtDateTime(w.gate2.at)}${w.gate2.comment ? ` · „${esc(w.gate2.comment)}“` : ""}</div>` : ""}</div>
      ${col === "draft" ? `<label class="mini mt" for="wf-c2" style="display:block">Kommentar (Pflicht bei „Änderungen anfordern“)</label><textarea id="wf-c2" placeholder="z. B. Einstieg kürzer, FAQ zu Kosten ergänzen"></textarea>
      <div class="row"><button class="btn" data-act="revise" ${canWrite ? "" : "disabled"}>Änderungen anfordern</button><button class="btn primary" data-act="final" ${canWrite ? "" : "disabled"}>Inhalt freigeben (Gate 2)</button><span class="mini" data-msg></span></div>
      <p class="s">Gate 2: Der Inhalt ist freigegeben. Claude bereitet danach eine <b>neue WordPress-Seite als Entwurf</b> aus der „Landingpage-Vorlage 2026“ vor (Status draft). Es wird nichts veröffentlicht – dafür gibt es Gate 3. OPTIMIZE hat keinen WordPress-Schritt: dort setzt du die Änderungen selbst in Elementor um.</p>` : ""}</div>`; }
  const dst = decOf(w);
  $("#wf-panel-body").innerHTML = `<div class="wf-ph"><div><div class="row"><span class="wf-id">${esc(id)}</span>${typeChip(o.type)}${o.test ? chip("TEST", "amber") : prioChip(o.priority)}${dst === "active" ? chip(l, lc, true) : chip(...DECISION[dst], true)}</div><h2 id="wf-title">${esc(o.name)}</h2></div><button class="btn" data-close aria-label="Schließen">✕</button></div>
    ${canWrite ? "" : `<div class="notice">${esc(storeStatus()[2])}</div>`}
    ${dst === "active" ? action + (col === "live" ? "" : decisionBar(canWrite)) : decisionBlock(w, o)}
    <div class="wf-basis"><h3>Entscheidungsgrundlage</h3>
      ${rs ? `<div class="row">${resChip(o)}${o.research ? `<a class="mini" href="#opp-${esc(id)}">Research A–J →</a>` : ""}</div>` : ""}
      <div class="kv"><div class="k">Primary Keyword</div><div>${esc(o.primary_keyword || "–")}${o.gsc_cluster ? ` · Cluster ${esc(CL_LABEL(o.gsc_cluster))}` : ""}</div>
      <div class="k">URL</div><div>${o.existing_page ? `bestehend ${esc(o.existing_page)}` : o.planned_url ? `geplant ${esc(o.planned_url)} <span class="s">(${esc(o.planned_url_note || "Vorschlag")})</span>` : "–"}</div>
      <div class="k">Priorität · Confidence · Fit</div><div>${prioChip(o.priority)} ${esc({ high: "High", medium: "Medium", low: "Low" }[o.confidence] || "–")} · ${esc(o.business_fit)}/10</div>
      <div class="k">Warum</div><div>${esc(o.why || "–")}</div><div class="k">Empfehlung</div><div>${esc(o.recommendation || "–")}</div></div>
      ${o.reasoning?.length ? `<h4>Reasoning</h4><ul class="list">${o.reasoning.map(r => `<li>${esc(r)}</li>`).join("")}</ul>` : ""}
      ${o.risks?.length ? `<h4>Risiken</h4><ul class="list">${o.risks.map(r => `<li>${esc(r)}</li>`).join("")}</ul>` : ""}
      ${o.gsc?.queries?.length ? `<h4>GSC (16 Monate)</h4><div class="tbl-wrap"><table><thead><tr><th>Query</th><th class="num">Impr.</th><th class="num">Klicks</th><th class="num">Pos.</th></tr></thead><tbody>${o.gsc.queries.map(q => q.missing ? `<tr><td>${esc(q.query)}</td><td colspan="3" class="s">keine GSC-Daten</td></tr>` : `<tr><td>${esc(q.query)}</td><td class="num">${fmtN(q.impressions)}</td><td class="num">${fmtN(q.clicks)}</td><td class="num">${fmtD(q.position)}</td></tr>`).join("")}</tbody></table></div>` : ""}
      ${o.semrush?.keywords?.length ? `<h4>Semrush (DE)</h4><div class="tbl-wrap"><table><thead><tr><th>Keyword</th><th class="num">Vol.</th><th class="num">KD</th><th class="num">CPC</th></tr></thead><tbody>${o.semrush.keywords.map(k => k.status === "ok" ? `<tr><td>${esc(k.keyword)}</td><td class="num">${fmtN(k.volume)}</td><td class="num">${fmtD(k.kd, 0)}</td><td class="num">${fmtD(k.cpc, 2)}</td></tr>` : `<tr><td>${esc(k.keyword)}</td><td colspan="3" class="s">nicht gemessen</td></tr>`).join("")}</tbody></table></div>` : ""}
      ${f ? `<h4>Search → Business (GA4)</h4><div class="s">${fmtN(f.engagement.sessions)} Sitzungen · ${fmtN(f.engagement.engaged)} engagiert · Intent ${fmtN(f.engagement.micro_sessions)} · ${fmtN(leadsOf(f.engagement))} Leads (${f.engagement.lead_form} F · ${f.engagement.lead_contact} K)</div><div class="row mt">${f.signals.map(x => chip(SIG_LABEL[x.kind] || x.kind, SIG[x.kind] || "")).join("")}</div>` : ""}
      ${o.test ? "" : `<p class="mt"><a href="#opp-${esc(id)}">Vollständige Analyse öffnen →</a></p>`}
    </div>
    ${hist.length || w?.test_phase ? `<div class="wf-basis"><h3>Verlauf</h3>${hist.map(x => `<div class="s">${fmtDateTime(x.decided_at)} · ${x.gate === 0 ? "Entscheidung" : "Gate " + esc(x.gate)} · ${esc((DEC[x.decision] || [x.decision])[0])}${x.comment ? ` · „${esc(x.comment)}“` : ""}${x.superseded ? ` · ${chip("Test phase · superseded", "")}` : ""}</div>`).join("")}
      ${w?.test_phase ? `<div class="callout mt"><b>Test phase · superseded</b>${(w.gate1?.superseded || []).map(g => `<div class="s">Gate 1 vom ${fmtDateTime(g.at)}${g.comment ? ` („${esc(g.comment)}“)` : ""} – ${esc(g.superseded_as)}, löst keine Produktion aus</div>`).join("")}
        ${w.test_phase.production?.status ? `<div class="s">Produktion in der Testphase: ${esc(PROD_LABEL[w.test_phase.production.status] || w.test_phase.production.status)}${w.test_phase.production.doc_title ? ` · „${esc(w.test_phase.production.doc_title)}“ (${esc(w.test_phase.production.doc_trashed_note || "")})` : ""}</div>` : ""}
        ${w.cleanup ? `<div class="s">${fmtDateTime(w.cleanup.at)} · Workflow Cleanup: ${esc(w.cleanup.note)}</div>` : ""}</div>` : ""}</div>` : ""}`;
  $("#wf-drawer").hidden = false; lockScroll(true);
  $("#wf-panel-body").querySelectorAll("[data-act]").forEach(b => b.addEventListener("click", () => wfAct(b.dataset.act, c)));
  setTimeout(() => ($("#wf-c1") || $("#wf-panel-body [data-close]"))?.focus(), 30);
}
function closeCard() { WF_OPEN = null; const d = $("#wf-drawer"); if (d) d.hidden = true; lockScroll(false); }
/** Scroll-Sperre nur solange ein Drawer/Dialog offen ist. Jede Navigation hebt sie auf (route → lockScroll(false)),
    damit ein über einen Link verlassener Drawer die nächste Seite nicht blockiert. */
function lockScroll(on) { document.documentElement.classList.toggle("scroll-locked", !!on); document.body.style.overflow = ""; }
async function wfAct(act, c) {
  const msg = (["hold", "reject"].includes(act) ? $("#wf-decide [data-msg]") : act === "reactivate" ? $("#wf-decision [data-msg]") : null) || $("#wf-panel-body .wf-action:not(.dec-bar) [data-msg]") || $("#wf-panel-body [data-msg]"), id = c.id, o = c.o, now = new Date().toISOString();
  const say = t => { if (msg) msg.textContent = t; };
  if (!(DB.state === "ready" && DB.canWrite)) return say("Speichern ist in dieser Ansicht nicht möglich.");
  const ref = wfRef(id), cur = WF.items[id];
  let patch, ev;
  if (["hold", "reject", "reactivate"].includes(act)) {
    const prev = cur?.decision || {}, hist = [...(prev.history || []), ...(prev.status ? [{ status: prev.status, at: prev.at || null, reason: prev.reason || null }] : [])];
    if (act === "hold") {
      const reason = ($("#wf-hold-reason")?.value || "").trim(), review_at = $("#wf-hold-date")?.value || null;
      patch = { decision: { status: "on_hold", at: now, reason: reason || null, review_at, history: hist } };
      ev = { gate: 0, decision: "hold", comment: `${reason}${review_at ? ` [Wiedervorlage ${review_at}]` : ""}`.trim() };
    } else if (act === "reject") {
      const code = $("#wf-rej-code")?.value || "", text = ($("#wf-rej-text")?.value || "").trim();
      const reason = [code && code !== "__free" ? code : "", text].filter(Boolean).join(" – ") || null;
      patch = { decision: { status: "rejected", at: now, reason, reason_code: code && code !== "__free" ? code : (text ? "free_text" : null), fingerprint: o.test ? null : fingerprintOf(o), history: hist } };
      ev = { gate: 0, decision: "reject", comment: reason || "" };
    } else {
      if (decOf(cur) === "active") return say("Bereits aktiv.");
      patch = { decision: { status: "active", at: now, reason: null, reactivated_from: prev.status, history: hist } };
      // vom Runner wegen ON HOLD/REJECT gestoppte Aufträge setzen dort fort, wo sie standen (bestehende Freigaben bleiben gültig)
      if (cur?.production?.status === "stopped") patch.production = { ...cur.production, status: "waiting", stopped_at: null, note: null };
      if (cur?.wordpress?.status === "stopped") patch.wordpress = { ...cur.wordpress, status: "queued", stopped_at: null, note: null };
      if (cur?.research_retry?.status === "stopped") patch.research_retry = { ...cur.research_retry, status: "queued", stopped_at: null, note: null };
      ev = { gate: 0, decision: "reactivate", comment: `aus ${DECISION[prev.status]?.[0] || prev.status}` };
    }
  } else if (["impl_done", "impl_partial", "impl_not"].includes(act)) {
    const st = { impl_done: "implemented", impl_partial: "partial", impl_not: "not_implemented" }[act], prev = cur?.implementation || {};
    const date = $("#wf-impl-date")?.value || todayIso(), comment = ($("#wf-impl-c")?.value || "").trim();
    if (st !== "not_implemented" && date > todayIso()) return say("Das Umsetzungsdatum darf nicht in der Zukunft liegen.");
    const rp = o.ranking_protection || {};
    patch = { implementation: { status: st, confirmed_at: now, by: "Noel", comment: comment || null, url: o.existing_page || null, iteration: prev.iteration || 1,
      implemented_at: st === "not_implemented" ? null : date,
      history: [...(prev.history || []), ...(prev.status ? [{ status: prev.status, implemented_at: prev.implemented_at || null, confirmed_at: prev.confirmed_at || null, comment: prev.comment || null }] : [])],
      baseline: prev.baseline || { captured_at: now, source: `Dashboard-Build ${S.d.meta.built_at} · GSC bis ${S.d.gsc.last} (16 Monate + 90-Tage-Fenster)`,
        page: o.page_info ? { url: o.page_info.page, clicks: o.page_info.clicks, impressions: o.page_info.impressions, position: o.page_info.position, imp_90d: o.page_info.imp_90d, imp_prev90d: o.page_info.imp_prev90d } : null,
        cluster: o.gsc?.cluster_total || null, queries: (rp.queries || []).map(q => ({ query: q.query, tier: q.tier, clicks: q.clicks, impressions: q.impressions, position: q.position, pos_90d: q.pos_90d, imp_90d: q.imp_90d })) },
      monitoring: st === "not_implemented" ? (prev.monitoring || null) : { start: date, checkpoints: (prev.implemented_at === date && prev.monitoring?.checkpoints) || implPlan(date) },
      verification: st === "not_implemented" ? (prev.verification || null) : { status: "queued", requested_at: now, claimed: st },
      assessments: prev.assessments || [] } };
    ev = { gate: 0, decision: st, comment: `${st === "not_implemented" ? "" : `[umgesetzt am ${date}] `}${comment}`.trim() };
  } else if (decOf(cur) !== "active") {
    return say("Diese Opportunity ist " + DECISION[decOf(cur)][0] + " – zuerst reaktivieren.");
  } else if (act === "approve") {
    const comment = ($("#wf-c1")?.value || "").trim(), rs = o.test ? null : resStatus(o), ready = !rs || RES_READY.includes(rs.state);
    const override = !ready && !!$("#wf-ovr")?.checked;
    if (!ready && !override) return say("Research unvollständig – bitte Override bestätigen oder Research abwarten.");
    const plan = o.test ? null : agentPlan(o), cz = o.cannibalization;
    let choice = "recommendation";
    if (cz && cz.warning && !o.test) { choice = await gateDialog(o); if (choice === "cancel") return say("Abgebrochen – nichts gespeichert."); }
    const cs = plan ? (choice === "override" ? { action: o.type, url: o.existing_page || o.planned_url || null, companions: [] }
      : { action: plan.action, url: plan.url || null, companions: plan.companions.map(c => ({ url: c.url, reason: c.reason, required_changes: c.required_changes || [], linked_opp: c.linked_opp || null })) }) : null;
    patch = { gate1: { status: "approved", at: now, comment, research_version: rs?.version ?? null, research_state: rs?.state ?? null, research_override: override,
        change_set: cs, cannibalization: cz ? { risk: cz.risk, engine_decision: cz.decision, choice: cz.warning ? choice : "no_warning" } : null },
      production: { ...(cur?.production || {}), status: "waiting", block_reason: null, block_detail: null }, review: { status: "none" } };
    ev = { gate: 1, decision: override || choice === "override" ? "approve_override" : "approve", comment: (override ? "[Override ohne vollständige Research] " : rs?.version ? `[Strategie Research v${rs.version}] ` : "") + (cz?.warning ? `[Kannibalisierung ${cz.risk}: ${choice === "override" ? "trotzdem freigegeben" : "Empfehlung übernommen"}] ` : "") + (cs?.companions?.length ? `[Change Set + ${cs.companions.map(c => c.url).join(", ")}] ` : "") + comment };
  } else if (act === "revise") {
    const comment = ($("#wf-c2")?.value || "").trim();
    if (!comment) return say("Bitte beschreibe kurz, was geändert werden soll.");
    patch = { review: { status: "revision_requested", comment, at: now, for_version: cur?.production?.version || 1 } };
    ev = { gate: 2, decision: "request_changes", comment };
  } else if (act === "final") {
    const comment = ($("#wf-c2")?.value || "").trim(), mode = cur?.gate1?.change_set?.action || (o.test ? "CREATE" : agentPlan(o).action);
    patch = { gate2: { status: "approved", at: now, comment }, review: { status: "approved", at: now, comment },
      wordpress: { status: "queued", mode: mode === "CREATE" ? "CREATE" : "OPTIMIZE", requested_at: now, draft_version: 0 } };
    ev = { gate: 2, decision: "approve", comment };
  } else if (act === "wp_retry") {
    patch = { wordpress: { ...(cur?.wordpress || {}), status: "queued", block_reason: null, block_detail: null, retry_requested_at: now } };
    ev = { gate: 2, decision: "wp_retry", comment: "" };
  } else if (act === "gate3") {
    const wp = cur?.wordpress || {}, comment = ($("#wf-c3")?.value || "").trim(), vis = !!$("#wf-vis")?.checked;
    if (wp.status !== "qa_passed") return say("Gate 3 ist nur für eine Version mit bestandener WordPress QA möglich.");
    if (wp.qa?.overall === "passed_manual_visual" && !vis) return say("Bitte zuerst die Sichtprüfung (Desktop/Tablet/Mobile) bestätigen.");
    if (wp.mode === "OPTIMIZE" && wp.rollback?.status !== "available") return say("Rollback protection unavailable – Gate 3 gesperrt.");
    const man = openManual(wp.qa); if (man.length && [...document.querySelectorAll(".wf-manual")].some(x => !x.checked)) return say("Bitte zuerst die manuellen Aktionen bestätigen (z. B. Focus Keyphrase „" + man[0].value + "“).");
    patch = { gate3: { status: "approved", at: now, comment, for_draft_version: wp.draft_version, visual_review_confirmed: vis, manual_actions_confirmed: man.map(m => ({ field: m.field, value: m.value })) }, wordpress: { ...wp, status: "publish_queued" } };
    ev = { gate: 3, decision: "approve", comment: `[Publish v${wp.draft_version}${vis ? " · Sichtprüfung bestätigt" : ""}] ${comment}` };
  } else if (act === "retry") {
    if (cur?.production?.status !== "blocked") return say("Nur blockierte Aufträge können erneut versucht werden.");
    patch = { production: { status: "waiting", retry_requested_at: now, block_reason: null, block_detail: null } };
    ev = { gate: 1, decision: "retry", comment: "" };
  } else if (act === "retrigger") { say("Stoße Agentenlauf an…"); await wfTrigger(id, "retrigger"); return say(WF.trigger.note); }
  say("Speichere…"); $("#wf-panel-body").querySelectorAll("[data-act]").forEach(b => b.disabled = true);
  try {
    if (cur) await ref.update(patch); else await ref.set({ opp_id: id, title: o.name, ...clientStamp(), schema: 1, ...patch });
    const eid = `${S.client}--${id}--g${ev.gate}--${Date.now()}`.replace(/[^A-Za-z0-9_.~:@+-]/g, "-");
    await DB.ns.collection("decisions").doc(eid).set({ schema: 1, ...clientStamp(), item_id: id, item_title: o.name, gate: ev.gate, decision: ev.decision, comment: ev.comment, decided_at: now, agent_status: "pending", agent_processed_at: null, agent_note: act === "final" ? "Gate 2 – WordPress-Draft wird vorbereitet (kein Publishing)" : null });
    say("Gespeichert.");
    if (["impl_done", "impl_partial", "impl_not"].includes(act)) { WF.items[id] = { ...(WF.items[id] || { opp_id: id }), ...patch };
      if (act !== "impl_not") { await wfTrigger(id, "verify"); say("Gespeichert – Agent prüft die Live-Seite nur lesend. " + WF.trigger.note); } else say("Gespeichert.");
      renderBoard(); renderDecisionLog(); return; }
    if (["hold", "reject", "reactivate"].includes(act)) { WF.items[id] = { ...(WF.items[id] || { opp_id: id }), ...patch }; renderBoard(); renderDecisionLog(); renderTabs(); setTimeout(() => { closeCard(); }, 500); return; }
    if (["approve", "revise", "retry", "final", "wp_retry", "gate3"].includes(act) && !(o.test && act === "final")) { await wfTrigger(id, act); say("Gespeichert. " + WF.trigger.note); }
  } catch (e) { say(`Nicht gespeichert (${e.code || "error"}): ${e.message || ""}`); $("#wf-panel-body").querySelectorAll("[data-act]").forEach(b => b.disabled = false); }
}
/** Agentenlauf anstoßen: geplante Aufgabe (nur auf Anstoß) über den Konnektor "Claude Code Remote". Ohne Konnektor bleibt die Freigabe gespeichert und wird beim nächsten Lauf verarbeitet. */
async function wfTrigger(id, act) {
  const tid = S.d.workflow?.trigger_id, srv = "Claude Code Remote";
  let result;
  try {
    const mcp = await window.claude?.use?.("mcp");
    if (!mcp || !tid) throw { code: "unavailable", message: "Konnektor nicht verfügbar" };
    const lt = await mcp.listTools(srv).catch(() => null);
    const has = lt?.servers?.some(s => s.server === srv && s.tools.some(t => t.name === "fire_trigger"));
    if (!has) throw { code: "not_available", message: "fire_trigger in dieser Ansicht nicht verfügbar" };
    if (clientReadOnly()) throw { code: "client_read_only", message: "Kunde im Onboarding – keine Jobs" };
    await mcp.callTool(srv, "fire_trigger", { trigger_id: tid, text: `Workflow-Aktion „${act}“ für ${id} (client_id ${S.client}, db-Dokument ${wfDocId(id)}) im Artifact (Zeitpunkt ${new Date().toISOString()}).` }, { cache: false });
    result = "Agentenlauf angestoßen"; WF.trigger = { state: "ok", note: "Claude wurde angestoßen und verarbeitet die Freigabe." };
  } catch (e) {
    result = "nicht angestoßen (" + (e.code || "error") + ")"; WF.trigger = { state: "off", note: "Kein automatischer Anstoß möglich – Status bleibt „Waiting for agent“ und wird beim nächsten Agentenlauf verarbeitet." };
  }
  try { await wfRef(id).update({ trigger: { requested_at: new Date().toISOString(), result, client_id: S.client } }); } catch (e) { /* Status bleibt ohne Trigger-Vermerk korrekt */ }
}

function renderStoreNotice() {
  const el = $("#store-notice"); if (!el) return; const [l, c, t] = storeStatus();
  el.innerHTML = `<div class="notice row">${chip("Approval store: " + l, c, true)}<span>${esc(t)}</span></div>`;
}
function renderDecisionLog() {
  const el = $("#dec-log"); if (!el) return;
  if (DB.state !== "ready") { el.innerHTML = `<div class="empty">${esc(storeStatus()[2])}</div>`; return; }
  const d = clientDecisions();
  el.innerHTML = d.length ? `<div>${d.map(x => `<div class="dl-item"><div><div class="row"><b>${esc(x.item_title || x.item_id)}</b><span class="mini">${esc(x.item_id)} · ${x.gate === 0 ? "Entscheidung" : "Gate " + esc(x.gate)}</span></div>
      <div class="s">Decided ${fmtDateTime(x.decided_at)}${x.comment ? ` · „${esc(x.comment)}“` : ""}</div>
      ${x.agent_status === "processed" || x.superseded ? `<div class="s">Agent: ${fmtDateTime(x.agent_processed_at)}${x.agent_note ? ` · ${esc(x.agent_note)}` : ""}</div>` : ""}</div>
      <div class="row" style="align-content:start">${chip(DEC[x.decision]?.[0] || x.decision, DEC[x.decision]?.[1] || "", true)}${chip((AGENT[x.agent_status] || [x.agent_status])[0], (AGENT[x.agent_status] || [, ""])[1])}</div></div>`).join("")}</div>`
    : `<div class="empty">No decisions recorded yet.</div>`;
}

pages.changes = () => {
  const ch = S.d.changes;
  view().innerHTML = `<div class="page-head"><div><h1>Changes & Impact</h1><div class="sub">Every relevant SEO change with monitoring checkpoints. Correlation is not causation.</div></div></div>
  ${ch.length ? ch.map(c => {
    const today = S.d.meta.today;
    return `<div class="card" style="margin-bottom:14px"><div class="card-h"><div><div class="row"><span class="mini">${fmtDate(c.date)}</span><b>${esc(c.id)}</b><h2>${esc(c.title)}</h2>${statusChip(c.status === "monitoring" ? "Monitoring" : c.status)}${c.freeze ? chip("Change freeze", "amber", true) : ""}</div>
      <div class="hint">${esc(c.url)} · by ${esc(c.by)} · <a href="#opp-${esc(c.related_opportunity)}">${esc(c.related_opportunity)}</a> · findings ${c.related_findings.map(esc).join(", ")}</div></div>${chip("Assessment: " + c.impact_assessment, "outline")}</div>
      <div class="card-b"><div class="grid g3">
        <div><h3>Reason</h3><div>${esc(c.reason)}</div></div><div><h3>Previous state</h3><div class="s" style="font-family:var(--mono)">${esc(c.previous_state)}</div></div><div><h3>New state</h3><div class="s" style="font-family:var(--mono)">${esc(c.new_state)}</div></div></div>
        <h3 class="mt">Monitoring</h3><div class="timeline">${c.checkpoints.map(cp => { const due = cp.status === "pending" && cp.due <= addDays(today, 7); return `<div class="tl-step ${cp.status === "done" ? "done" : due ? "due" : ""}"><div class="pt"></div><div class="l">${esc(cp.label)} ${cp.status === "done" ? "✓" : ""}</div><div class="d">${fmtDate(cp.due)} · ${cp.status === "done" ? "done" : due ? "due soon" : "pending"}</div></div>`; }).join("")}</div>
        <div class="grid g2 mt"><div>${c.checkpoints.filter(x => x.status === "done").map(cp => `<div class="callout"><b>${esc(cp.label)} result</b><div class="s" style="margin-top:4px">${esc(cp.result)}</div>${cp.inspection ? `<div class="kv mt"><div class="k">Verdict</div><div>${esc(cp.inspection.verdict)} · ${esc(cp.inspection.coverage)}</div><div class="k">Google canonical</div><div>${esc(cp.inspection.google_canonical)}</div><div class="k">Declared canonical</div><div>${esc(cp.inspection.user_canonical)}</div><div class="k">Last crawl</div><div>${fmtDate(cp.inspection.last_crawl)}</div></div>` : ""}</div>`).join("")}</div>
        <div><h3>Impact (GSC, page level)</h3><table><thead><tr><th></th><th class="num">Clicks</th><th class="num">Impressions</th><th class="num">Position</th></tr></thead><tbody>
          <tr><td>28 days before</td><td class="num">${fmtN(c.impact.before_28d.clicks)}</td><td class="num">${fmtN(c.impact.before_28d.impressions)}</td><td class="num">${fmtD(c.impact.before_28d.position)}</td></tr>
          <tr><td>After change</td>${c.impact.after ? `<td class="num">${fmtN(c.impact.after.clicks)}</td><td class="num">${fmtN(c.impact.after.impressions)}</td><td class="num">${fmtD(c.impact.after.position)}</td>` : `<td colspan="3" class="s">${esc(c.impact.note)}</td>`}</tr></tbody></table>
          <div class="mini mt">Assessment options: Likely positive · No measurable effect · Negative · Too early to tell.</div></div></div>
      </div></div>`;
  }).join("") : `<div class="card empty">No changes logged.</div>`}`;
};
const addDays = (iso, n) => { const d = new Date(iso + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

pages.market = () => {
  const m = S.d.market, cc = m.capability_classes;
  view().innerHTML = `<div class="page-head"><div><h1>Market Opportunities</h1><div class="sub">Search demand that may reveal new business fields. Never treated as an existing service until you decide.</div></div>
    <div class="row">${Object.entries(cc).map(([k, v]) => `<span class="chip outline">${k} · ${esc(v)}</span>`).join("")}</div></div>
  <div class="card" id="mk"></div>`;
  const best = x => x.semrush.find(k => k.status === "ok"); // erstes (kuratiertes Primär-)Keyword, nicht das größte
  mount("mk", table({ rows: m.items, pageSize: 20, search: ["name", "recommendation"], filters: [{ key: "capability", label: "Capability", options: [...new Set(m.items.map(x => x.capability))] }],
    onRow: x => { S.ui.mkOpen = S.ui.mkOpen === x.id ? null : x.id; renderMkDetail(x); },
    columns: [
      { key: "name", label: "Opportunity", render: x => `<div class="q">${esc(x.name)}</div><div class="s">${esc(x.id)} · fit ${esc(x.business_fit)} · ${esc(x.segments.join(", ") || "–")}</div>` },
      { key: "capability", label: "Capability", render: x => `<span class="chip ${x.capability.startsWith("D") ? "" : x.capability.startsWith("C") ? "amber" : "green"}" data-tip="${esc(cc[x.capability[0]] || "")}">${esc(x.capability)}</span>` },
      { key: "demand", label: "Search demand (DE)", tip: "Volumen des Primär-Keywords (erstes gemessenes Keyword der Liste); weitere Keywords in der Detailansicht", num: true, value: x => best(x)?.volume ?? null, render: x => { const b = best(x); return b ? `${fmtN(b.volume)}<div class="s">${esc(b.keyword)}</div>` : `<span class="s">Not measured</span>`; } },
      { key: "kd", label: "KD", num: true, value: x => best(x)?.kd ?? null, render: x => best(x) ? fmtD(best(x).kd, 0) : "–" },
      { key: "cpc", label: "CPC €", num: true, value: x => best(x)?.cpc ?? null, render: x => best(x) ? fmtD(best(x).cpc, 2) : "–" },
      { key: "gsc", label: "GSC signal", num: true, value: x => x.gsc.impressions, tip: "Impressionen von Queries, die zum Thema passen (16 Monate)", render: x => x.gsc.queries ? `${fmtN(x.gsc.impressions)}<div class="s">${x.gsc.queries} queries</div>` : `<span class="s">none</span>` },
      { key: "coverage", label: "Existing coverage", render: x => `<span class="s">${esc(x.coverage)}</span>` },
      { key: "status", label: "Status", render: x => statusChip(x.status) },
    ] }));
  $("#mk").insertAdjacentHTML("beforeend", `<div id="mk-detail"></div>`);
}
function renderMkDetail(x) {
  const el = $("#mk-detail"); if (!el) return;
  if (S.ui.mkOpen !== x.id) { el.innerHTML = ""; return; }
  el.innerHTML = `<div class="card-b" style="border-top:1px solid var(--border);padding-top:14px"><div class="row"><h2>${esc(x.name)}</h2><span class="mini">${esc(x.id)}</span></div>
    <div class="grid g2 mt"><div><div class="callout"><b>Recommendation:</b> ${esc(x.recommendation)}</div>${x.note ? `<div class="mini mt">${esc(x.note)}</div>` : ""}
      <h3 class="mt">GSC queries</h3>${x.gsc.top.length ? x.gsc.top.map(q => `<div class="s">${esc(q.query)} · ${fmtN(q.impressions)} impr. · pos ${fmtD(q.position)}</div>`).join("") : `<div class="s">No matching queries – the website does not cover this topic.</div>`}</div>
    <div><h3>Semrush keywords</h3><table><thead><tr><th>Keyword</th><th class="num">Vol.</th><th class="num">KD</th><th class="num">CPC</th></tr></thead><tbody>${x.semrush.map(k => `<tr><td>${esc(k.keyword)}</td>${k.status === "ok" ? `<td class="num">${fmtN(k.volume)}</td><td class="num">${fmtD(k.kd, 0)}</td><td class="num">${fmtD(k.cpc, 2)}</td>` : `<td colspan="3" class="s">${k.status === "no_data" ? "No data" : "Not measured"}</td>`}</tr>`).join("")}</tbody></table><div class="mini">Measured ${fmtDate(x.semrush.find(k => k.fetched)?.fetched)}</div></div></div></div>`;
  wrapTables(el);
}

pages.local = () => {
  const l = S.d.local;
  setTimeout(() => { const m = $("#local-matrix"); if (m) mount("local-matrix", localMatrix()); }, 0);
  const cell = (s, loc) => l.cells.find(c => c.service === s && c.location === loc);
  view().innerHTML = `<div class="page-head"><div><h1>Local SEO</h1><div class="sub">Service × location. Only measured data is shown – „Not measured“ is not „0 demand“, and 0 search volume never means IGNORE.</div></div></div>
  <div class="card"><div class="card-h"><div><h2>Local Opportunity Matrix</h2><div class="hint">Service × Region × Demand × Ranking × Competition × Business Fit × Cannibalization → Recommendation. Nur vorhandene Daten (GSC, Semrush-Cache, Inventar) – fehlende Werte sind markiert, keine Units für Vollständigkeit verbraucht. 0 Volumen ≠ IGNORE; City Pages nur mit eigenständigem lokalem Nutzen (keine Doorway Pages).</div></div></div><div id="local-matrix"></div></div>
  <div class="card mt"><div class="card-h"><div><h2>GSC-Signal je Service × Ort</h2><div class="hint">GSC: impressions of queries containing service + location (16 months) · Semrush: local combinations not yet measured · Competition: not measured (SERP check pending)</div></div></div>
    <div class="card-b" style="padding-bottom:10px"><div class="row mini"><span>◐ regional page (Berlin &amp; Brandenburg in page)</span><span>○ service page exists, location not addressed</span><span>– no page</span><span>Empty recommendation = not assessed yet</span></div></div><div class="card-b flush"><div class="tbl-wrap"><table class="matrix"><thead><tr><th>Service (prio)</th>${l.locations.map(x => `<th data-tip="${esc(`Einwohner ${x.population} · Entfernung ab Schönefeld ${x.distance_km} km (gerundet, zu verifizieren)`)}">${esc(x.label)}</th>`).join("")}</tr></thead><tbody>
    ${l.services.map(s => `<tr><td><b>${esc(s.label)}</b><div class="s">${s.priority}/10 · ${esc(s.page)}</div></td>${l.locations.map(loc => { const c = cell(s.key, loc.key); return `<td class="cell ${c.gsc.impressions ? "has" : ""}">
      ${c.gsc.impressions ? `<div class="v" data-tip="${esc(c.gsc.examples.join(" · "))}">${fmtN(c.gsc.impressions)} impr. · pos ${fmtD(c.gsc.best_position)}</div>` : `<div class="s">no GSC signal</div>`}
      <div class="s">${{ "Regional page (Berlin & Brandenburg)": "◐ regional page", "Service page exists, location not addressed": "○ location not addressed", "No page": "– no page" }[c.coverage] || esc(c.coverage)}</div>${c.recommendation ? `<div style="margin-top:3px">${esc(c.recommendation)}</div>` : ""}</td>`; }).join("")}</tr>`).join("")}
    </tbody></table></div></div></div>
  <div class="grid g2 mt"><div class="card"><div class="card-h"><h2>Locations seen in GSC queries</h2><span class="hint">16 months</span></div><div class="card-b">${l.discovered_places.map(([p, n]) => `<span class="chip outline" style="margin:0 6px 6px 0">${esc(p)} · ${n}</span>`).join("")}</div></div>
    <div class="card"><div class="card-h"><h2>Notes</h2></div><div class="card-b mini">${esc(l.population_note)}<br>Doorway pages are explicitly excluded: every future city page needs its own local relevance (target groups, projects, FAQs, internal links).</div></div></div>`;
};

pages.findings = () => {
  const f = S.d.findings;
  view().innerHTML = `<div class="page-head"><div><h1>Findings</h1><div class="sub">Source of truth: state/findings.json (seo-findings.md is generated from it)</div></div></div><div class="card" id="fd"></div><div id="fd-detail" class="mt"></div>`;
  mount("fd", table({ rows: f, pageSize: 25, search: ["id", "title", "description", "url"], sort: { key: "id", dir: 1 },
    filters: [{ key: "severity", label: "Severity", options: ["high", "medium", "low"] }, { key: "status", label: "Status", options: [...new Set(f.map(x => x.status))] }, { key: "category", label: "Category", options: [...new Set(f.map(x => x.category))] }],
    onRow: x => renderFinding(x),
    columns: [{ key: "id", label: "ID", render: x => `<b>${esc(x.id)}</b>` }, { key: "severity", label: "Severity", value: x => ({ high: 3, medium: 2, low: 1 }[x.severity]), render: x => sevChip(x.severity) },
      { key: "category", label: "Category" }, { key: "title", label: "Finding", render: x => `<div class="q">${esc(x.title)}</div><div class="s">${esc(x.description.slice(0, 120))}${x.description.length > 120 ? "…" : ""}</div>` },
      { key: "url", label: "Affected URL", render: x => `<span class="s">${esc(x.url || "–")}</span>` }, { key: "status", label: "Status", render: x => statusChip(x.status) },
      { key: "related_opportunity", label: "Related", render: x => [x.related_opportunity && `<a href="#opp-${esc(x.related_opportunity)}">${esc(x.related_opportunity)}</a>`, x.related_change && `<a href="#changes">${esc(x.related_change)}</a>`].filter(Boolean).join(" · ") || "–" }] }));
};
function renderFinding(x) {
  $("#fd-detail").innerHTML = `<div class="card"><div class="card-h"><div class="row"><b>${esc(x.id)}</b><h2>${esc(x.title)}</h2>${sevChip(x.severity)}${statusChip(x.status)}</div><span class="mini">${fmtDate(x.date)}</span></div>
    <div class="card-b"><div class="kv"><div class="k">Category</div><div>${esc(x.category)}</div><div class="k">Description</div><div>${esc(x.description)}</div><div class="k">Evidence</div><div>${esc(x.evidence)}</div><div class="k">Affected URL</div><div>${esc(x.url || "–")}</div>
    <div class="k">Related opportunity</div><div>${x.related_opportunity ? `<a href="#opp-${esc(x.related_opportunity)}">${esc(x.related_opportunity)}</a>` : "–"}</div><div class="k">Related change</div><div>${x.related_change ? `<a href="#changes">${esc(x.related_change)}</a>` : "–"}</div></div></div></div>`;
}

pages.activity = () => {
  const t = S.d.tasks, groups = [["blocked", "Blocked"], ["needs_review", "Needs review"], ["waiting_for_approval", "Waiting for approval"], ["monitoring", "Monitoring"], ["planned", "Planned"], ["completed", "Completed"]];
  view().innerHTML = `<div class="page-head"><div><h1>Agent Activity</h1><div class="sub">Honest states only. The agent works on demand in Claude Code sessions – nothing is shown as „running“.</div></div></div>
  <div class="grid g2">${groups.filter(([k]) => t.some(x => x.state === k)).map(([k, l]) => `<div class="card"><div class="card-h"><h2>${l}</h2><span class="hint">${t.filter(x => x.state === k).length}</span></div><div class="act">${t.filter(x => x.state === k).map(x => `<div class="act-item"><div>${chip(STATE[k][0], STATE[k][1], true)}<div class="s" style="margin-top:4px">${fmtDate(x.date)}</div></div><div><div class="t">${esc(x.title)} <span class="mini">${esc(x.id)}</span></div><div class="d">${esc(x.detail || "")}</div>${x.blocked_reason ? `<div class="d down">Reason: ${esc(x.blocked_reason)}</div>` : ""}${x.next_check ? `<div class="d">Next check: ${fmtDate(x.next_check)}</div>` : ""}${x.log ? `<div class="d"><a href="#research-log" data-rl-opp="${esc(x.log.opp)}" data-rl-date="${esc(x.log.date)}">Im Research Log ansehen →</a></div>` : ""}</div></div>`).join("")}</div></div>`).join("")}</div>`;
};

pages.sources = () => {
  const s = S.d.sources, c = S.d.client;
  view().innerHTML = `<div class="page-head"><div><h1>Data Sources & System Health</h1><div class="sub">Dashboard data built ${fmtDateTime(S.d.meta.built_at)} · freshness is calculated in your browser from the source dates</div></div></div>
  <div class="grid g3">
    <div class="card"><div class="card-h"><h2>Google Search Console</h2>${statusChip(s.gsc.status === "connected" ? "Connected" : s.gsc.status)}</div><div class="card-b"><div class="kv">
      <div class="k">Property</div><div>${esc(c.gsc.property)}</div><div class="k">Property type</div><div>${esc(c.gsc.property_type)}</div><div class="k">Permission</div><div>${esc(c.gsc.permission)}</div>
      <div class="k">Last successful fetch</div><div>${fmtDate(s.gsc.last_fetch)} ${freshness(s.gsc.last_fetch)}</div><div class="k">Data range</div><div>${fmtDate(s.gsc.data_from)} – ${fmtDate(s.gsc.data_to)}</div>
      <div class="k">Rows</div><div>${fmtN(s.gsc.rows.queries)} queries · ${fmtN(s.gsc.rows.pages)} pages · ${fmtN(s.gsc.rows.days)} days · ${fmtN(s.gsc.rows.query_date)} query×day</div>
      <div class="k">Last inspection</div><div>${esc(s.gsc.last_inspection.url)} · ${esc(s.gsc.last_inspection.verdict)} · ${fmtDate(s.gsc.last_inspection.date)}</div>
      <div class="k">Role</div><div>${esc(s.gsc.role || "–")}</div>
      <div class="k">Credential</div><div>${esc(s.gsc.credential)}</div></div></div></div>
    <div class="card"><div class="card-h"><h2>Semrush</h2>${statusChip(s.semrush.status === "connected" ? "Connected" : s.semrush.status)}</div><div class="card-b"><div class="kv">
      <div class="k">Role</div><div><b>${esc(s.semrush.role || "Keyword research")}</b>${s.semrush.rule ? `<div class="s">${esc(s.semrush.rule)}</div>` : ""}</div>
      <div class="k">Access</div><div>${esc(s.semrush.access)}</div><div class="k">Database</div><div>${esc(s.semrush.database.toUpperCase())}</div>
      <div class="k">Last query</div><div>${fmtDate(s.semrush.last_query)} ${freshness(s.semrush.last_query, 30)}</div>
      <div class="k">Last known API units</div><div><b>${fmtN(s.semrush.last_known_units)}</b> <span class="mini">(as of ${fmtDate(s.semrush.units_checked)})</span></div>
      <div class="k">Keyword cache</div><div>${fmtN(s.semrush.cache.entries)} entries · ${fmtN(s.semrush.cache.no_data)} without data · latest ${fmtDate(s.semrush.cache.latest)}</div>
      <div class="k">Note</div><div class="s">${esc(s.semrush.units_note)}</div></div></div></div>
    <div class="card"><div class="card-h"><h2>Website</h2>${statusChip(s.website.monitors.length ? "Monitoring active" : "No monitors")}</div><div class="card-b"><div class="kv">
      <div class="k">Inventory</div><div>${fmtN(s.website.urls)} URLs (${fmtN(s.website.indexable)} indexable)</div><div class="k">Last crawl</div><div>${fmtDate(s.website.last_inventory)} ${freshness(s.website.last_inventory, 14)}</div></div>
      <h3 class="mt">Active monitors</h3>${s.website.monitors.map(m => `<div class="callout" style="margin-bottom:6px"><b>${esc(m.url)}</b><div class="s">${esc(m.type)}</div><div class="s">Last check ${fmtDate(m.last_check)} · ${esc(m.result)} · next ${fmtDate(m.next_check)}</div></div>`).join("")}</div></div>
  </div>
  <div class="grid g3 mt">${ga4Card()}${adsCard()}${kpCard()}</div>
  ${S.d.sources.wordpress ? `<div class="grid g2 mt">${wpCard()}</div>` : ""}
  <div class="grid g2 mt">${storeCard()}<div class="card"><div class="card-h"><h2>Where this dashboard runs</h2>${chip(window.claude && typeof window.claude.use === "function" ? "Claude artifact" : "Local preview", window.claude && typeof window.claude.use === "function" ? "green" : "", true)}</div><div class="card-b"><div class="kv">
    <div class="k">Primary surface</div><div>Private Claude artifact (pin it in the Claude sidebar)</div>
    <div class="k">Data delivery</div><div>The agent rebuilds <code>dashboard.json</code> and republishes it beside the page after each work session</div>
    <div class="k">Live queries</div><div>None. GSC and Semrush are never queried when the page opens (no credentials in the page, no API units spent)</div>
    <div class="k">Fallback</div><div><code>python3 dashboard/serve.py</code> – same UI on localhost for development</div></div></div></div></div>
  ${freshPanel()}
  <div class="card mt"><div class="card-h"><h2>Data flow</h2></div><div class="card-b mini">Raw sources (GSC API export, Semrush connector results, website crawl) → normalization & analysis (<code>tools/build_dashboard_data.py</code>) + structured state (<code>clients/&lt;client&gt;/state/*.json</code>) → dashboard data layer (<code>dashboard/public/data/&lt;client&gt;/dashboard.json</code>) → UI. No credentials are read by the build or shipped to the browser.${S.d.meta.warnings.length ? `<div class="down mt">Build warnings: ${S.d.meta.warnings.map(esc).join("; ")}</div>` : ""}</div></div>`;
};

/* ------------------------------------------------------------ router */
/* Artifact-taugliches Routing: nur einfache Hash-Namen (#overview, #opp-OPP-02). Alte #/pfad-Links werden umgeschrieben. */
const TITLES = { overview: "Overview", performance: "Performance", funnel: "Search → Business", analytics: "Analytics (GA4)", ads: "Google Ads", opportunities: "Opportunities", approvals: "Workflow", changes: "Changes & Impact", market: "Market Opportunities", local: "Local SEO", findings: "Findings", activity: "Agent Activity", sources: "Data Sources", "research-log": "Research Log" };
/** Jede Tabelle scrollt in ihrem eigenen Container – die Seite selbst scrollt nie horizontal. */
function wrapTables(root = view()) { root.querySelectorAll("table").forEach(t => { if (!t.parentElement.classList.contains("tbl-wrap")) { const w = document.createElement("div"); w.className = "tbl-wrap"; t.replaceWith(w); w.appendChild(t); } }); }
function parseHash() {
  let h = decodeURIComponent(location.hash.replace(/^#/, ""));
  if (h.startsWith("/")) { const [n, id] = h.slice(1).split("/"); h = n === "opportunities" && id ? "opp-" + id : n; }
  if (h.startsWith("opp-")) return { key: "opportunities", id: h.slice(4), raw: h };
  return { key: TITLES[h] ? h : "overview", id: null, raw: h, unknown: !!h && !TITLES[h] };
}
function go(name) { if (location.hash === "#" + name) route(); else location.hash = "#" + name; }
window.go = go;
document.addEventListener("click", e => { const t = e.target.closest("[data-go]"); if (t && !e.target.closest("a,button")) go(t.dataset.go); });
function route(keepScroll = false) {
  tip.hide();
  WF_OPEN = null; lockScroll(false); $(".gate-dialog")?.remove();
  if (!S.d) return;
  const r = parseHash();
  if (location.hash.startsWith("#/")) { history.replaceState(null, "", "#" + (r.id ? "opp-" + r.id : r.key)); }
  document.querySelectorAll("#nav a").forEach(a => { const on = a.dataset.route === r.key; a.classList.toggle("active", on); on ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current"); });
  $("#crumbs").innerHTML = `${esc(S.d.client.name)} / ${r.id ? `<a href="#opportunities">${esc(TITLES[r.key])}</a> / <b>${esc(r.id)}</b>` : `<b>${esc(TITLES[r.key])}</b>`}`;
  try { if (S.d.meta?.status === "onboarding") view().innerHTML = onboardingView(r.id ? "opportunities" : r.key); else (r.id ? pages.opportunity(r.id) : pages[r.key]()); }
  catch (e) { console.error(e); view().innerHTML = `<div class="card empty">This view failed to render: ${esc(e.message)}</div>`; }
  wrapTables();
  if (!keepScroll) window.scrollTo(0, 0);
}
/* ------------------------------------------------------------ freshness */
function ageDays(iso) { if (!iso) return null; const t = new Date(); const today = Date.UTC(t.getFullYear(), t.getMonth(), t.getDate()); const [y, m, d] = iso.slice(0, 10).split("-").map(Number); return Math.max(0, Math.round((today - Date.UTC(y, m - 1, d)) / 864e5)); }
const fmtDateTime = iso => { if (!iso) return "Unknown"; const d = new Date(iso); return isNaN(d) ? fmtDate(iso) : d.toLocaleString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }); };
const ageText = n => n === null ? "unknown" : n === 0 ? "today" : n === 1 ? "1 day ago" : `${n} days ago`;
function freshClass(iso, ok, stale) { const n = ageDays(iso); return n === null ? "" : n <= ok ? "ok" : n <= stale ? "stale" : "old"; }
/** [label, iso, okDays, staleDays, explanation] – Schwellen je Quelle */
function freshSpec() {
  const f = S.d.meta.freshness || {};
  return [
    ["GSC data through", f.gsc_data_through, 5, 14, "Letzter Tag mit Search-Console-Daten (Google liefert mit 2–3 Tagen Verzögerung)"],
    ["GSC fetched", f.gsc_fetched, 7, 21, "Letzter erfolgreicher API-Abruf durch den Agenten"],
    ["Semrush last query", f.semrush_last_query, 30, 90, "Letzte Semrush-Abfrage (Keyword-Cache, Rankings)"],
    ["GA4 data through", f.ga4_data_through, 7, 21, "Ende des abgerufenen GA4-Zeitraums. Letzte Sitzung: " + fmtDate(f.ga4_last_session)],
    ["GA4 fetched", f.ga4_fetched, 7, 21, "Letzter erfolgreicher GA4-API-Abruf"],
    ["Google Ads checked", f.ads_checked, 30, 90, "Letzter Konto-/Fähigkeitscheck. Paid-Daten: Historie bis " + (f.ads_data_through || "–")],
    ["Website crawl", f.website_crawl, 14, 45, "Letztes Website-Inventar (Titles, H1, Links, Sitemap)"],
    ["Website monitor", f.website_monitor, 7, 21, "Letzter technischer Check der überwachten URLs"],
    ["SEO state", f.state_updated, 7, 30, "Letzte Aktualisierung von Opportunities, Findings, Changes, Tasks (state/*.json)"],
    ["Dashboard build", S.d.meta.built_at, 7, 30, "Zeitpunkt, zu dem diese Dashboard-Daten gebaut und veröffentlicht wurden"],
  ];
}
function freshTopbar() {
  const f = S.d.meta.freshness || {};
  const it = (l, iso, ok, st, t) => `<span class="fresh ${freshClass(iso, ok, st)}" data-tip="${esc(t + " · " + ageText(ageDays(iso)))}"><i></i>${l} <b>${iso && iso.length > 10 ? fmtDateTime(iso) : fmtDate(iso)}</b></span>`;
  return it("GSC", f.gsc_data_through, 5, 14, "GSC-Daten bis") + it("Semrush", f.semrush_last_query, 30, 90, "Letzte Semrush-Abfrage") + it("GA4", f.ga4_data_through, 7, 21, "GA4-Daten bis") + it("Crawl", f.website_crawl, 14, 45, "Letzter Website-Crawl") + it("State", f.state_updated, 7, 30, "SEO-State zuletzt aktualisiert") + it("Build", S.d.meta.built_at, 7, 30, "Dashboard gebaut");
}
function freshPanel() {
  return `<div class="card mt" id="fresh-card"><div class="card-h"><div><h2>Data freshness</h2><div class="hint">Snapshot published with the last build. Opening this page does not fetch GSC or Semrush live.</div></div><a href="#sources" class="mini">Data sources →</a></div>
    <div class="fgrid">${freshSpec().map(([l, iso, ok, st, t]) => { const c = freshClass(iso, ok, st); return `<div class="fitem"><div class="fl" data-tip="${esc(t)}">${esc(l)}</div><div class="fv">${iso && iso.length > 10 ? fmtDateTime(iso) : fmtDate(iso)}</div><div class="fs">${chip(iso ? ageText(ageDays(iso)) : "Unknown", { ok: "green", stale: "amber", old: "red" }[c] || "", true)}</div></div>`; }).join("")}</div></div>`;
}
/* ------------------------------------------------------------ load */
async function load(slug) {
  if (!S.clients.some(c => c.slug === slug)) slug = S.clients[0].slug;       // nie einen unbekannten Kunden laden
  const r = await fetch(`data/${slug}/dashboard.json`, { cache: "no-store" });
  if (!r.ok) throw new Error(`dashboard.json for ${slug}: HTTP ${r.status}`);
  const d = await r.json();
  if ((d.meta?.client_id || d.meta?.client) !== slug) throw new Error(`Datenbereich gehört nicht zu ${slug}`);   // Isolation absichern
  S.d = d; S.client = slug; S.ui = {};
  try { localStorage.setItem("semsharks.client", slug); } catch (e) { /* ohne Speicher: Auswahl gilt für diese Sitzung */ }
  const u = new URL(location.href); if (u.searchParams.get("client") !== slug) { u.searchParams.set("client", slug); history.replaceState(null, "", u.pathname + u.search + u.hash); }
  scopeWF();
  Object.entries(RS.raw).forEach(([did, x]) => { if (clientOfDoc(x, did) === slug) applyLiveResearch(oppOfDoc(x, did), x); });
  renderClientMenu();
  $("#nav-findings").textContent = S.d.health.open_findings || "";
  $("#topbar-right").innerHTML = freshTopbar() + chip(S.d.health.status, { Healthy: "green", Attention: "amber", Critical: "red", Onboarding: "amber" }[S.d.health.status], true);
  updateBadges();
  route();
}
/* ---- Account-Switcher oben links */
const initials = n => String(n || "?").replace(/[^A-Za-zÄÖÜäöü0-9 -]/g, "").split(/[\s-]+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join("");
function renderClientMenu() {
  const c = S.clients.find(x => x.slug === S.client) || {}, idx = S.clients.findIndex(x => x.slug === S.client);
  $("#client-av").textContent = initials(c.name); $("#client-av").className = "acct-av c" + (idx % 3);
  $("#client-name").textContent = c.name || S.client;
  $("#client-region").textContent = c.mode === "onboarding" ? "Onboarding · " + (c.domain || "") : (S.d?.client?.region || c.region || "");
  $("#client-pop").innerHTML = S.clients.map((x, i) => `<button type="button" class="acct-opt" role="option" data-client="${esc(x.slug)}" aria-selected="${x.slug === S.client}">
      <span class="acct-av c${i % 3}" aria-hidden="true">${esc(initials(x.name))}</span>
      <span class="acct-txt"><b>${esc(x.name)}</b><small><span class="acct-mode ${x.mode === "onboarding" ? "onb" : "prod"}">${x.mode === "onboarding" ? "Onboarding" : "Live"}</span>${esc(x.domain || "")}</small></span>
      ${x.slug === S.client ? `<span class="acct-check" aria-hidden="true">✓</span>` : ""}</button>`).join("")
    + `<div class="acct-foot">Alle Ansichten zeigen nur Daten des gewählten Kunden.</div>`;
}
function toggleClientMenu(open) {
  const pop = $("#client-pop"), btn = $("#client-btn"); if (!pop) return;
  open = open ?? pop.hidden; pop.hidden = !open; btn.setAttribute("aria-expanded", String(open));
  if (open) (pop.querySelector('[aria-selected="true"]') || pop.querySelector(".acct-opt"))?.focus();
}
function switchClient(slug) {
  toggleClientMenu(false);
  if (slug === S.client) return;
  closeCard?.(); WF_OPEN = null;
  location.hash = location.hash.startsWith("#opp-") ? "#opportunities" : (location.hash || "#overview");   // OPP-IDs gelten nur je Kunde
  load(slug).catch(e => { view().innerHTML = `<div class="card empty">Kunde konnte nicht geladen werden: ${esc(e.message)}</div>`; });
}
document.addEventListener("click", e => {
  if (e.target.closest("#client-btn")) { toggleClientMenu(); return; }
  const o = e.target.closest("[data-client]"); if (o) { switchClient(o.dataset.client); return; }
  if (!e.target.closest("#client-menu")) toggleClientMenu(false);
});
document.addEventListener("keydown", e => {
  if (!e.target.closest?.("#client-menu")) return;
  const opts = [...document.querySelectorAll("#client-pop .acct-opt")], i = opts.indexOf(document.activeElement);
  if (e.key === "Escape") { toggleClientMenu(false); $("#client-btn").focus(); }
  else if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); if ($("#client-pop").hidden) toggleClientMenu(true); else opts[(i + (e.key === "ArrowDown" ? 1 : opts.length - 1)) % opts.length]?.focus(); }
});
/* ---- Onboarding-Kunde: eigener, leerer Datenbereich – jede Ansicht zeigt den echten Status statt fremder oder erfundener Daten */
const ONB_ST = { verified: ["Verifiziert", "green"], blocked: ["Zugriff fehlt", "red"], awaiting_confirmation: ["Bestätigung nötig", "amber"], budget_hold: ["Budget Hold", ""], draft: ["Entwurf", "amber"], open: ["Offen", "amber"] };
const ONB_PAGE = { performance: ["gsc", "Performance (GSC)"], analytics: ["ga4", "Analytics (GA4)"], ads: [null, "Google Ads"], opportunities: [null, "Opportunities"], approvals: [null, "Workflow / Approvals"],
  changes: [null, "Changes & Impact"], activity: [null, "Agent Activity"], findings: [null, "Findings"], local: [null, "Local SEO"], market: ["semrush", "Market Opportunities"], funnel: ["gsc", "Search → Business"], "research-log": [null, "Research Log"] };
function onboardingView(key) {
  const o = S.d.onboarding, c = S.d.client, it = o.integrations;
  const card = i => `<div class="onb-item"><h3>${esc(i.label)} ${chip(...(ONB_ST[i.status] || [i.status, ""]), true)}</h3><p>${esc(i.detail || "–")}</p>${i.action ? `<p class="act">→ ${esc(i.action)}</p>` : ""}</div>`;
  const head = `<div class="callout amber"><b>${esc(c.name)} · Onboarding (read-only)</b><div class="s mt">${esc(c.mode_note || "")}</div></div>`;
  if (key === "overview" || key === "sources") {
    const inv = o.inventory, kinds = inv.kinds || {};
    const KL = { home: "Startseite", service: "Leistungsseiten", local_service: "Ortsseiten", ads_landingpage: "Ads-Landingpages", legal_contact: "Kontakt/Recht" };
    return `${head}
      <div class="kpis k4 mt">${[["Seiten inventarisiert", inv.pages.length], ["Integrationen verifiziert", it.filter(i => i.status === "verified").length + " / " + it.length], ["Offene Freigaben", 0], ["Opportunities", 0]].map(([l, v]) => kpi(l, esc(v), "")).join("")}</div>
      <div class="card mt"><div class="card-h"><div><h2>Integrationen</h2><div class="hint">Nur geprüfte Werte – Unbestätigtes bleibt offen, nichts wird geraten.</div></div></div><div class="card-b"><div class="onb-grid">${it.map(card).join("")}</div></div></div>
      <div class="grid mt"><div class="card"><div class="card-h"><div><h2>Website-Inventar</h2><div class="hint">${esc(inv.source || "")} · ${fmtDate(inv.fetched)}</div></div></div><div class="card-b">
        <div class="row">${Object.entries(kinds).map(([k, n]) => chip(`${KL[k] || k}: ${n}`, "", true)).join("")}</div>
        <table class="mt"><thead><tr><th>Seite</th><th>Typ</th><th>Geändert</th></tr></thead><tbody>${inv.pages.map(p => `<tr><td><a href="${esc(c.website.replace(/\/$/, "") + p.path)}" target="_blank" rel="noopener">${esc(p.title)}</a><div class="mini">${esc(p.path)}</div></td><td>${esc(KL[p.kind] || p.kind)}</td><td>${fmtDate(p.modified)}</td></tr>`).join("")}</tbody></table></div></div>
      <div class="card"><div class="card-h"><div><h2>Geschäftskontext (verifiziert)</h2><div class="hint">Leistungen, Preise, Versprechen und Referenzen vor der Content-Produktion bestätigen</div></div></div><div class="card-b">
        ${Object.entries(c.verified || {}).map(([k, v]) => `<p><b>${esc({ domain: "Domain", company: "Unternehmen", services: "Leistungen" }[k] || k)}:</b> ${esc(v)}</p>`).join("")}
        ${(c.unverified_claims || []).length ? `<div class="callout amber mt"><b>Nicht verwenden, bis bestätigt</b>${(c.unverified_claims || []).map(x => `<div class="s">${esc(x)}</div>`).join("")}</div>` : ""}
        <h3 class="mt">Startseite – Überschriften</h3><ul class="list">${(o.home.headings || []).slice(0, 14).map(([t, h]) => `<li><span class="mini">${esc(t.toUpperCase())}</span> ${esc(h)}</li>`).join("")}</ul></div></div></div>`;
  }
  const [need, title] = ONB_PAGE[key] || [null, TITLES[key] || key];
  const dep = need ? it.find(i => i.key === need) : null;
  return `${head}<div class="card mt empty"><h2>${esc(title)}</h2><p>Für ${esc(c.name)} liegen hier noch keine Daten vor – der Kunde ist im Onboarding und hat einen eigenen, leeren Datenbereich.</p>
    ${dep ? `<p>Voraussetzung: <b>${esc(dep.label)}</b> ${chip(...(ONB_ST[dep.status] || [dep.status, ""]), true)}${dep.action ? `<br><span class="s">→ ${esc(dep.action)}</span>` : ""}</p>` : `<p class="s">Erste Einträge entstehen nach der Baseline (Phase B) und nach ausdrücklicher Freigabe.</p>`}
    <p><a href="#overview">Onboarding-Status ansehen →</a></p></div>`;
}
let _rz; addEventListener("resize", () => { clearTimeout(_rz); _rz = setTimeout(() => document.querySelectorAll("[id]").forEach(el => { if (el._chart) chartInto(el.id, el._chart); }), 150); });
(async function init() {
  try {
    const r = await fetch("data/clients.json", { cache: "no-store" });
    if (!r.ok) throw new Error("data/clients.json missing – run the build first (python3 dashboard/serve.py).");
    S.clients = (await r.json()).clients;
    let saved = new URL(location.href).searchParams.get("client");
    if (!saved) { try { saved = localStorage.getItem("semsharks.client"); } catch (e) { saved = null; } }
    await load(S.clients.some(c => c.slug === saved) ? saved : S.clients[0].slug);
    addEventListener("hashchange", () => route());
  } catch (e) { console.error(e); view().innerHTML = `<div class="card empty">Could not load dashboard data: ${esc(e.message)}</div>`; }
  initDb();
})();
