import { calibrate, simulate, hiresNeeded } from "./model.js";

const $ = (s) => document.querySelector(s);
const fmt = (n) => (n == null ? "–" : Math.round(n).toLocaleString("en-US"));
const get = (u) => fetch(u).then((r) => r.json());
const [national, courts, bt, meta] = await Promise.all([
  get("data/national.json"), get("data/courts.json"), get("data/backtest.json"), get("data/meta.json"),
]);

const form = $("#f");
const sel = form.court;
for (const c of courts.courts) {
  const o = document.createElement("option");
  o.value = c.code;
  o.textContent = `${c.city ?? c.code}${c.state ? ", " + c.state : ""} (${fmt(c.pending_end.at(-1))} pending)`;
  sel.append(o);
}

// URL <-> form
const params = new URLSearchParams(location.search);
for (const [k, v] of params) if (form[k]) form[k].value = v;
const num = (k) => (form[k].value === "" ? null : Number(form[k].value));

function seriesFor(code) {
  if (!code) return { ...national };
  const c = courts.courts.find((x) => x.code === code);
  return { ...c, months: courts.months };
}

function chart(s, sim, months) {
  const svg = $("#chart");
  const W = 1000, H = 420, L = 70, R = 10, T = 10, B = 30;
  const histN = Math.min(s.pending_end.length, 120);
  const hist = s.pending_end.slice(-histN);
  const all = [...hist, ...sim.pending.p90];
  const max = Math.max(...all) * 1.05;
  const n = histN + months;
  const x = (i) => L + (i / (n - 1)) * (W - L - R);
  const y = (v) => T + (1 - v / max) * (H - T - B);
  const line = (vals, off) => vals.map((v, i) => `${i ? "L" : "M"}${x(i + off).toFixed(1)},${y(v).toFixed(1)}`).join("");
  const band = line(sim.pending.p90, histN) +
    sim.pending.p10.map((v, i) => `L${x(histN + sim.pending.p10.length - 1 - i).toFixed(1)},${y(sim.pending.p10[sim.pending.p10.length - 1 - i]).toFixed(1)}`).join("") + "Z";
  let ticks = "";
  for (let k = 0; k <= 4; k++) {
    const v = (max * k) / 4;
    ticks += `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="#eee"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end" font-size="12">${fmt(v)}</text>`;
  }
  const firstYear = Number(s.months.at(-histN).slice(0, 4));
  for (let yr = firstYear + 1; ; yr++) {
    const i = (yr - firstYear) * 12 - Number(s.months.at(-histN).slice(5)) + 1;
    if (i >= n) break;
    if (yr % 2 === 0) ticks += `<text x="${x(i)}" y="${H - 8}" text-anchor="middle" font-size="12">${yr}</text>`;
  }
  svg.innerHTML = ticks +
    `<path d="${band}" fill="#9cc3e6" opacity=".6"/>` +
    `<path d="${line(hist, 0)}" fill="none" stroke="#111" stroke-width="2"/>` +
    `<path d="${line(sim.pending.p50, histN)}" fill="none" stroke="#1f5fa0" stroke-width="2" stroke-dasharray="6 4"/>` +
    `<line x1="${x(histN - 1)}" x2="${x(histN - 1)}" y1="${T}" y2="${H - B}" stroke="#999"/>` +
    `<text x="${x(histN - 1) + 6}" y="${T + 14}" font-size="12">projection, middle line with 80% range</text>`;
}

function run() {
  const q = new URLSearchParams();
  for (const el of form.elements) if (el.name && el.value !== "" && el.value !== el.defaultValue) q.set(el.name, el.value);
  history.replaceState(null, "", q.toString() ? "?" + q : location.pathname);

  const s = seriesFor(form.court.value);
  const cal = calibrate(s);
  const months = num("years") * 12;
  const p = {
    months, judges: num("judges"), hiresPerYear: num("hires") ?? 0, attritionPct: num("attrition") ?? 8,
    rampMonths: num("ramp") ?? 12, tempJudges: num("temp") ?? 0, tempOutputPct: num("tempout") ?? 70,
    cap: num("cap") ?? 0, arrivalsChangePct: num("arr") ?? 0, perJudgeChangePct: num("prod") ?? 0,
    levelUncertainty: bt.national.uncertaintyScale ?? 1,
  };
  const sim = simulate(cal, p);
  chart(s, sim, months);
  const end = sim.pending;
  let html = `<p>Backlog at end of ${s.months.at(-1)}: <b>${fmt(cal.pending)}</b>. ` +
    `Recent averages: ${fmt(cal.arrivals)} cases in and ${fmt(cal.arrivals && cal.perJudge * cal.judges)} finished a month, ` +
    `${fmt(cal.judges)} judges active, ${cal.perJudge.toFixed(1)} cases finished per judge a month.</p>` +
    `<p>In ${num("years")} years: <b>${fmt(end.p50.at(-1))}</b> (80% range ${fmt(end.p10.at(-1))} to ${fmt(end.p90.at(-1))}).</p>`;
  const target = num("target");
  if (target != null) {
    const h = hiresNeeded(cal, p, target);
    html += `<p>Hires per year needed to bring the middle projection under ${fmt(target)} within ${num("years")} years: <b>${h == null ? "more than 2,000" : h === 0 ? "none beyond the settings above" : fmt(h)}</b>.</p>`;
  }
  $("#out").innerHTML = html;
}

$("#checks").innerHTML = "<tr><th>Figure</th><th>Rebuilt here</th><th>Published</th><th>By</th><th>Gap</th></tr>" +
  meta.checks.map((c) => { const pub = c.published ?? c.eoir; return `<tr><td>${c.what}</td><td>${fmt(c.ours)}</td><td>${fmt(pub)}</td><td>${c.source ?? "EOIR"}</td><td>${c.ours == null ? "–" : ((100 * (c.ours - pub)) / pub).toFixed(2) + "%"}</td></tr>`; }).join("");
$("#bt").innerHTML = "<tr><th>Months ahead</th><th>Forecasts</th><th>Typical miss</th><th>Inside 80% range</th></tr>" +
  Object.entries(bt.national.summary).map(([h, r]) => `<tr><td>${h}</td><td>${r.forecasts}</td><td>${r.medianAbsErrPct}%</td><td>${r.insideBandPct}%</td></tr>`).join("");
$("#meta").textContent = `Source: EOIR case data release ${meta.release}, ${fmt(meta.cases)} cases, ${fmt(meta.proceedings)} proceedings. Built ${meta.built}.`;

form.addEventListener("change", run);
run();
