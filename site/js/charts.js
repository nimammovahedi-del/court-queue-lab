// Small accessible SVG charts: line/band chart with keyboard and pointer readout, sparkline.

const NS = "http://www.w3.org/2000/svg";
export const fmt = (n) => (n == null || !Number.isFinite(n) ? "–" : Math.round(n).toLocaleString("en-US"));
export const fmtShort = (n) => {
  if (n == null || !Number.isFinite(n)) return "–";
  const a = Math.abs(n);
  if (a >= 1e6) return (n / 1e6).toFixed(a >= 1e7 ? 0 : 2).replace(/\.?0+$/, "") + "M";
  if (a >= 1e3) return (n / 1e3).toFixed(a >= 1e5 ? 0 : 1).replace(/\.0$/, "") + "K";
  return String(Math.round(n));
};
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

function niceMax(v) {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}

const monthName = (ym) => {
  const [y, m] = ym.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
};
export { monthName };

/**
 * lineChart(el, {
 *   months: ["2020-01", ...],                 // x labels for every index
 *   lines: [{ name, values, cls, dashed }],   // values aligned to months (null = gap)
 *   bands: [{ name, lo, hi, cls }],
 *   split: index of "today" (optional),
 *   yLabel, height
 * })
 */
const redraw = new Map();
let rzTimer = null;
addEventListener("resize", () => { clearTimeout(rzTimer); rzTimer = setTimeout(() => redraw.forEach((o, el) => draw(el, o)), 150); });

export function lineChart(el, opt) { redraw.set(el, opt); draw(el, opt); }

function draw(el, opt) {
  // Draw at the element's real width so text stays readable on phones and in narrow cards.
  const W = Math.max(280, Math.round(el.clientWidth || 960));
  const H = Math.round(Math.min(opt.height ?? 380, Math.max(220, W * 0.62)));
  const L = W < 500 ? 44 : 60, R = 12, T = 18, B = 30;
  const n = opt.months.length;
  const all = [];
  for (const l of opt.lines) for (const v of l.values) if (v != null) all.push(v);
  for (const b of opt.bands ?? []) for (const v of b.hi) if (v != null) all.push(v);
  const max = niceMax(Math.max(...all, 1) * 1.04);
  const x = (i) => L + (n <= 1 ? 0 : (i / (n - 1)) * (W - L - R));
  const y = (v) => T + (1 - v / max) * (H - T - B);
  const path = (vals) => {
    let d = "", pen = false;
    vals.forEach((v, i) => {
      if (v == null) { pen = false; return; }
      d += `${pen ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
      pen = true;
    });
    return d;
  };
  let g = "";
  for (let k = 0; k <= 4; k++) {
    const v = (max * k) / 4;
    g += `<line class="grid" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/>` +
      `<text class="axis" x="${L - 8}" y="${y(v) + 4}" text-anchor="end">${fmtShort(v)}</text>`;
  }
  const years = new Set();
  const yearsSpan = n / 12, slots = Math.max(2, Math.floor((W - L - R) / 48));
  const step = [1, 2, 4, 5, 10].find((k) => yearsSpan / k <= slots) ?? 10;
  opt.months.forEach((m, i) => {
    const [yr, mo] = m.split("-").map(Number);
    if (mo === 1 && yr % step === 0 && !years.has(yr)) {
      years.add(yr);
      g += `<line class="tick" x1="${x(i)}" x2="${x(i)}" y1="${H - B}" y2="${H - B + 5}"/>` +
        `<text class="axis" x="${x(i)}" y="${H - 10}" text-anchor="middle">${yr}</text>`;
    }
  });
  if (opt.split != null) {
    g += `<rect class="future" x="${x(opt.split)}" y="${T}" width="${W - R - x(opt.split)}" height="${H - T - B}"/>` +
      `<line class="today" x1="${x(opt.split)}" x2="${x(opt.split)}" y1="${T}" y2="${H - B}"/>` +
      `<text class="axis label-today" x="${x(opt.split) + 6}" y="${T + 12}">${W < 500 ? "→" : "PROJECTION →"}</text>`;
  }
  for (const b of opt.bands ?? []) {
    const idx = b.hi.map((v, i) => (v == null ? null : i)).filter((i) => i != null);
    if (!idx.length) continue;
    let d = idx.map((i, k) => `${k ? "L" : "M"}${x(i).toFixed(1)},${y(b.hi[i]).toFixed(1)}`).join("");
    d += idx.slice().reverse().map((i) => `L${x(i).toFixed(1)},${y(b.lo[i]).toFixed(1)}`).join("") + "Z";
    g += `<path class="band ${b.cls ?? ""}" d="${d}"/>`;
  }
  for (const l of opt.lines) g += `<path class="line ${l.cls ?? ""}${l.dashed ? " dashed" : ""}" d="${path(l.values)}"/>`;
  g += `<line class="cursor" y1="${T}" y2="${H - B}" x1="-10" x2="-10"/><g class="dots"></g>`;
  g += `<rect class="hit" x="${L}" y="${T}" width="${W - L - R}" height="${H - T - B}"/>`;

  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc(opt.label ?? "")}" focusable="false">${g}</svg>` +
    `<div class="readout" aria-hidden="true" hidden></div>`;
  el.tabIndex = 0;
  el.setAttribute("role", "group");
  el.setAttribute("aria-roledescription", "chart");
  el.setAttribute("aria-label", (opt.label ?? "Chart") + ". Use left and right arrow keys to read values month by month.");

  const svg = el.querySelector("svg"), cursor = svg.querySelector(".cursor"), dots = svg.querySelector(".dots");
  const readout = el.querySelector(".readout");
  let live = el.parentElement.querySelector(".sr-live");
  if (!live) { live = document.createElement("div"); live.className = "sr-only sr-live"; live.setAttribute("aria-live", "polite"); el.after(live); }
  let cur = null;
  const show = (i, announce) => {
    if (i == null) { cursor.setAttribute("x1", -10); cursor.setAttribute("x2", -10); dots.innerHTML = ""; readout.hidden = true; return; }
    cur = Math.max(0, Math.min(n - 1, i));
    cursor.setAttribute("x1", x(cur)); cursor.setAttribute("x2", x(cur));
    let rows = "", d = "", text = monthName(opt.months[cur]) + ": ";
    for (const l of opt.lines) {
      const v = l.values[cur];
      if (v == null) continue;
      d += `<circle class="dot ${l.cls ?? ""}" cx="${x(cur)}" cy="${y(v)}" r="4"/>`;
      rows += `<div><i class="key ${l.cls ?? ""}${l.dashed ? " dashed" : ""}"></i>${esc(l.name)} <b>${fmt(v)}</b></div>`;
      text += `${l.name} ${fmt(v)}. `;
    }
    for (const b of opt.bands ?? []) {
      if (b.lo[cur] == null) continue;
      rows += `<div class="muted">${esc(b.name)} ${fmt(b.lo[cur])} to ${fmt(b.hi[cur])}</div>`;
      text += `${b.name} ${fmt(b.lo[cur])} to ${fmt(b.hi[cur])}. `;
    }
    dots.innerHTML = d;
    readout.innerHTML = `<div class="mono">${monthName(opt.months[cur])}</div>${rows}`;
    readout.hidden = !rows;
    const px = (x(cur) / W) * 100;
    readout.style.left = px > 60 ? "" : `calc(${px}% + 14px)`;
    readout.style.right = px > 60 ? `calc(${100 - px}% + 14px)` : "";
    if (announce) live.textContent = text;
  };
  const toIndex = (ev) => {
    const r = svg.getBoundingClientRect();
    const sx = ((ev.clientX - r.left) / r.width) * W;
    return Math.round(((sx - L) / (W - L - R)) * (n - 1));
  };
  svg.addEventListener("pointermove", (ev) => show(toIndex(ev)));
  svg.addEventListener("pointerleave", () => show(null));
  el.addEventListener("keydown", (ev) => {
    const k = ev.key;
    if (!["ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown"].includes(k)) return;
    ev.preventDefault();
    const base = cur ?? opt.split ?? n - 1;
    const next = k === "Home" ? 0 : k === "End" ? n - 1 : base + ({ ArrowLeft: -1, ArrowRight: 1, PageUp: -12, PageDown: 12 }[k]);
    show(next, true);
  });
  el.addEventListener("blur", () => show(null));
}

export function sparkline(values, { w = 96, h = 26, cls = "" } = {}) {
  const v = values.filter((x) => x != null);
  if (v.length < 2) return "";
  const min = Math.min(...v), max = Math.max(...v), span = max - min || 1;
  const d = v.map((p, i) => `${i ? "L" : "M"}${((i / (v.length - 1)) * (w - 4) + 2).toFixed(1)},${(h - 3 - ((p - min) / span) * (h - 6)).toFixed(1)}`).join("");
  return `<svg class="spark ${cls}" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" aria-hidden="true" focusable="false"><path d="${d}"/></svg>`;
}

// Plain table that mirrors a chart, for screen readers and anyone who prefers numbers.
export function dataTable(caption, headers, rows) {
  return `<table class="data"><caption class="sr-only">${esc(caption)}</caption><thead><tr>${headers.map((h) => `<th scope="col">${esc(h)}</th>`).join("")}</tr></thead>` +
    `<tbody>${rows.map((r) => `<tr>${r.map((c, i) => (i ? `<td>${c}</td>` : `<th scope="row">${c}</th>`)).join("")}</tr>`).join("")}</tbody></table>`;
}
