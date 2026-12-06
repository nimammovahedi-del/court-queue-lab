import { calibrate, simulate, hiresNeeded } from "./model.js";
import { lineChart, sparkline, dataTable, fmt, fmtShort, monthName } from "./charts.js";

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const get = (u) => fetch(u).then((r) => (r.ok ? r.json() : null)).catch(() => null);
const avg = (xs) => xs.reduce((a, b) => a + b, 0) / (xs.length || 1);
const pct = (a, b) => (b ? (100 * (a - b)) / b : 0);
const signed = (v, d = 0) => (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v).toFixed(d);
const years = (days) => (days == null ? "–" : days >= 700 ? `${(days / 365.25).toFixed(1)} years` : `${Math.round(days / 30.44)} months`);
const monthsText = (m) => (m >= 24 ? `${(m / 12).toFixed(1)} years` : `${Math.round(m)} months`);
const addMonths = (ym, k) => {
  let [y, m] = ym.split("-").map(Number);
  m += k; y += Math.floor((m - 1) / 12); m = ((m - 1) % 12 + 12) % 12 + 1;
  return `${y}-${String(m).padStart(2, "0")}`;
};

const [national, courtsData, bt, meta, waits, breakdowns] = await Promise.all([
  get("data/national.json"), get("data/courts.json"), get("data/backtest.json"),
  get("data/meta.json"), get("data/waits.json"), get("data/breakdowns.json"),
]);
const SCALE = bt?.national?.uncertaintyScale ?? 1;
const courtList = courtsData.courts.filter((c) => (c.active_judges ?? []).slice(-12).some((j) => j > 0));
const courtBy = Object.fromEntries(courtList.map((c) => [c.code, c]));
const titleCase = (s) => (s ?? "").toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
const courtName = (c) => `${titleCase(c.city) || c.code}${c.state ? ", " + c.state : ""}`;

function seriesFor(code) {
  if (!code || !courtBy[code]) return { ...national, name: "All immigration courts" };
  return { ...courtBy[code], months: courtsData.months, name: courtName(courtBy[code]) };
}

// ---------- hero stats ----------
function heroStats() {
  const s = national, n = s.months.length;
  const last12 = (f) => avg(s[f].slice(-12)), prev12 = (f) => avg(s[f].slice(-24, -12));
  const pend = s.pending_end.at(-1), pendYr = s.pending_end.at(-13);
  const wait = waits?.national?.pending_age_days?.[0];
  const items = [
    { k: "Cases waiting", v: fmtShort(pend), d: `${signed(pct(pend, pendYr), 1)}% in a year`, cls: pend > pendYr ? "up" : "down", sp: s.pending_end.slice(-36) },
    { k: "New cases a month", v: fmtShort(last12("arrivals")), d: `${signed(pct(last12("arrivals"), prev12("arrivals")))}% vs year before`, sp: s.arrivals.slice(-36) },
    { k: "Finished a month", v: fmtShort(last12("completions")), d: `${signed(pct(last12("completions"), prev12("completions")))}% vs year before`, sp: s.completions.slice(-36) },
    { k: "Judges deciding cases", v: fmt(s.active_judges.at(-1)), d: `${signed(s.active_judges.at(-1) - s.active_judges.at(-13))} in a year`, sp: s.active_judges.slice(-36) },
    wait != null
      ? { k: "Typical case has waited", v: years(wait), d: `half of waiting cases are older`, sp: null }
      : { k: "Months to clear", v: (pend / last12("completions")).toFixed(0), d: "with no new cases", sp: null },
  ];
  $("#stats").innerHTML = items.map((i) => `<li><span class="mono lbl">${i.k}</span><span class="v">${i.v}</span>` +
    `<span class="d ${i.cls ?? ""}">${i.d}</span>${i.sp ? sparkline(i.sp) : ""}</li>`).join("");
  $$('[data-k="asof"]').forEach((e) => (e.textContent = monthName(s.months.at(-1))));
}

// ---------- controls ----------
const form = $("#f");
const sliders = {};
for (const box of $$(".slider", form)) {
  const { name, min, max, step, label, unit = "" } = box.dataset;
  const id = "s-" + name;
  box.innerHTML = `<label for="${id}-n">${label}${unit ? ` (${unit})` : ""}</label>` +
    `<input type="range" id="${id}" min="${min}" max="${max}" step="${step}" aria-label="${label}" tabindex="-1" aria-hidden="true">` +
    `<input type="number" id="${id}-n" name="${name}" min="${min}" step="${step}" inputmode="decimal">`;
  const r = $(`#${id}`, box), nIn = $(`#${id}-n`, box);
  r.addEventListener("input", () => { nIn.value = r.value; onEdit(); });
  nIn.addEventListener("input", () => { r.value = nIn.value; onEdit(); });
  sliders[name] = { set(v) { nIn.value = v; r.value = v; }, get: () => (nIn.value === "" ? null : Number(nIn.value)), box };
}
for (const c of courtList) {
  const o = document.createElement("option");
  o.value = c.code;
  o.textContent = `${courtName(c)} · ${fmtShort(c.pending_end.at(-1))} waiting`;
  $("#court").append(o);
}

const FIELDS = ["hires", "attrition", "temp", "arr", "prod", "years", "ramp", "tempout", "cap"];
function presetsFor(s, cal) {
  const steady = Math.round((cal.judges * 8) / 100);
  const isNat = s === national || !s.code;
  const fy24 = (() => {
    const i0 = s.months.indexOf("2023-10"), i1 = s.months.indexOf("2024-09");
    return i0 >= 0 && i1 > i0 ? avg(s.arrivals.slice(i0, i1 + 1)) : null;
  })();
  const rebound = fy24 && cal.arrivals ? Math.min(300, Math.round(pct(fy24, cal.arrivals) / 5) * 5) : 100;
  const base = { hires: steady, attrition: 8, temp: 0, arr: 0, prod: 0, years: 5, ramp: 12, tempout: 70, cap: 0 };
  return [
    { id: "steady", name: "No change", desc: `Hiring replaces the judges who leave (${steady} a year). New cases and output stay at the last 12 months' pace.`, p: base },
    { id: "freeze", name: "Hiring freeze", desc: "No new judges. About 8% of judges leave each year.", p: { ...base, hires: 0 } },
    isNat
      ? { id: "cap", name: "Fill to 800 cap", desc: "Hire 150 judges a year up to the legal cap of 800 permanent judges.", p: { ...base, hires: 150, cap: 800 } }
      : { id: "grow", name: "20% more judges", desc: "Hire enough to grow this court's bench by about a fifth in a year.", p: { ...base, hires: steady + Math.round(cal.judges * 0.2) } },
    { id: "temp", name: "Temporary judges", desc: `Add ${Math.round(cal.judges * 0.25)} temporary judges now, each finishing 70% as many cases.`, p: { ...base, temp: Math.round(cal.judges * 0.25) } },
    { id: "rebound", name: "New cases rebound", desc: `New cases climb back to their 2024 level (${signed(rebound)}%).`, p: { ...base, arr: rebound } },
  ];
}

let state = { court: "", preset: "steady" };
let current = null; // { s, cal, presets }

function context() {
  const s = seriesFor(state.court);
  const cal = calibrate(s);
  return { s, cal, presets: presetsFor(s, cal) };
}

function renderPresetChips() {
  const box = $("#presets");
  box.innerHTML = current.presets.map((p) => `<button type="button" class="chip" role="radio" data-id="${p.id}" aria-checked="${p.id === state.preset}">${p.name}</button>`).join("") +
    `<button type="button" class="chip" role="radio" data-id="custom" aria-checked="${state.preset === "custom"}" ${state.preset === "custom" ? "" : "hidden"}>Custom</button>`;
  const p = current.presets.find((x) => x.id === state.preset);
  $("#preset-desc").textContent = p ? p.desc : "Your own settings. The no-change line stays for comparison.";
}
$("#presets").addEventListener("click", (e) => {
  const b = e.target.closest(".chip");
  if (!b || b.dataset.id === "custom") return;
  applyPreset(b.dataset.id);
  run();
});
$("#presets").addEventListener("keydown", (e) => {
  if (!["ArrowRight", "ArrowLeft"].includes(e.key)) return;
  const chips = $$(".chip:not([hidden])", e.currentTarget), i = chips.indexOf(document.activeElement);
  const nx = chips[(i + (e.key === "ArrowRight" ? 1 : -1) + chips.length) % chips.length];
  nx.focus(); if (nx.dataset.id !== "custom") { applyPreset(nx.dataset.id); run(); }
});

function applyPreset(id) {
  const p = current.presets.find((x) => x.id === id) ?? current.presets[0];
  state.preset = p.id;
  const keepYears = sliders.years.get();
  for (const f of FIELDS) sliders[f].set(p.p[f]);
  if (keepYears) sliders.years.set(keepYears);
  renderPresetChips();
}

function readParams() {
  const v = Object.fromEntries(FIELDS.map((f) => [f, sliders[f].get()]));
  const judges = form.judges.value === "" ? null : Number(form.judges.value);
  return { ...v, judges };
}
const toModel = (v, months) => ({
  months, judges: v.judges, hiresPerYear: v.hires ?? 0, attritionPct: v.attrition ?? 8, rampMonths: v.ramp ?? 12,
  tempJudges: v.temp ?? 0, tempOutputPct: v.tempout ?? 70, cap: v.cap ?? 0, arrivalsChangePct: v.arr ?? 0,
  perJudgeChangePct: v.prod ?? 0, levelUncertainty: (state.court && bt?.courts?.[state.court]?.scale) || SCALE,
});

let timer = null;
function onEdit() {
  const p = current.presets.find((x) => x.id === state.preset);
  const v = readParams();
  const same = p && FIELDS.every((f) => f === "years" || Number(v[f]) === Number(p.p[f])) && v.judges == null;
  if (!same && state.preset !== "custom") { state.preset = "custom"; renderPresetChips(); }
  for (const f of FIELDS) sliders[f].box.querySelector("label").classList.toggle("changed", Number(v[f]) !== Number(current.presets[0].p[f]));
  clearTimeout(timer);
  timer = setTimeout(run, 120);
}
form.judges.addEventListener("input", onEdit);
$("#court").addEventListener("change", () => {
  state.court = $("#court").value;
  current = context();
  applyPreset(state.preset === "custom" ? "steady" : state.preset);
  $("#target").value = Math.round(current.cal.pending / 2 / 1000) * 1000;
  run();
});
$("#reset").addEventListener("click", () => { form.judges.value = ""; sliders.years.set(5); applyPreset("steady"); run(); });

// ---------- URL ----------
function writeUrl() {
  const q = new URLSearchParams();
  if (state.court) q.set("court", state.court);
  q.set("p", state.preset);
  const p = current.presets.find((x) => x.id === state.preset) ?? current.presets[0];
  const v = readParams();
  for (const f of FIELDS) if (state.preset === "custom" || f === "years" ? Number(v[f]) !== Number(current.presets[0].p[f]) : Number(v[f]) !== Number(p.p[f])) q.set(f, v[f]);
  if (v.judges != null) q.set("judges", v.judges);
  history.replaceState(null, "", "?" + q + location.hash);
}
function readUrl() {
  const q = new URLSearchParams(location.search);
  state.court = courtBy[q.get("court")] ? q.get("court") : "";
  $("#court").value = state.court;
  current = context();
  const pid = q.get("p");
  applyPreset(current.presets.some((x) => x.id === pid) ? pid : "steady");
  let custom = pid === "custom";
  for (const f of FIELDS) if (q.has(f)) { sliders[f].set(Number(q.get(f))); if (f !== "years") custom = true; }
  if (q.has("judges")) { form.judges.value = q.get("judges"); custom = true; }
  if (custom && pid !== state.preset) { state.preset = "custom"; renderPresetChips(); }
  $("#target").value = Math.round(current.cal.pending / 2 / 1000) * 1000;
}

// ---------- run ----------
let last = null;
function run() {
  const { s, cal, presets } = current;
  const v = readParams();
  const months = Math.max(12, (v.years ?? 5) * 12);
  const scen = simulate(cal, toModel(v, months));
  const baseP = { ...presets[0].p, years: v.years };
  const base = simulate(cal, toModel({ ...baseP, judges: null }, months));
  last = { s, cal, v, months, scen, base };
  renderOutcomes();
  renderCharts();
  writeUrl();
}

function firstBelow(arr, x) { const i = arr.findIndex((p) => p <= x); return i < 0 ? null : i; }
function fifoWait(sim, pending0) {
  let cum = 0;
  for (let t = 0; t < sim.completions.p50.length; t++) { cum += sim.completions.p50[t]; if (cum >= pending0) return t + 1; }
  return null;
}

function renderOutcomes() {
  const { s, cal, v, months, scen, base } = last;
  const lastM = s.months.at(-1), endM = addMonths(lastM, months);
  const end = scen.pending.p50.at(-1), lo = scen.pending.p10.at(-1), hi = scen.pending.p90.at(-1), b = base.pending.p50.at(-1);
  const diff = end - b;
  const custom = state.preset !== "steady";
  const dir = end < cal.pending * 0.97 ? "fall" : end > cal.pending * 1.03 ? "rise" : "stay about level";
  const halfAt = firstBelow(scen.pending.p50, cal.pending / 2);
  const wait = fifoWait(scen, cal.pending), waitBase = fifoWait(base, cal.pending);
  const judgesEnd = scen.judges.p50.at(-1);
  const acc = (state.court ? bt?.courts?.[state.court] : bt?.national)?.summary?.[12];
  const where = s.name === "All immigration courts" ? "the backlog" : `the backlog at ${s.name}`;
  $("#outcomes").innerHTML =
    `<div class="outcome lead"><p>By ${monthName(endM)}, ${where} would <b>${dir}</b> to about <b>${fmtShort(end)}</b> cases ` +
    `<span class="r">(8 in 10 runs: ${fmtShort(lo)} to ${fmtShort(hi)})</span>` +
    (custom ? `, <b>${fmtShort(Math.abs(diff))} ${diff < 0 ? "fewer" : "more"}</b> than with no change.` : `. Today: ${fmtShort(cal.pending)}.`) + `</p>` +
    (acc ? `<span class="r">Track record ${state.court ? "for this court" : "nationally"}: 12-month projections typically missed by ${acc.medianAbsErrPct}%, and ${acc.insideBandPct}% of outcomes fell inside the range.</span>` : "") + `</div>` +
    card("Backlog halves", halfAt == null ? `Not by ${addMonths(lastM, months).slice(0, 4)}` : monthName(addMonths(lastM, halfAt + 1)), halfAt == null ? "Middle projection stays above half of today" : `From ${fmtShort(cal.pending)} to under ${fmtShort(cal.pending / 2)}`) +
    card("Wait for a case filed today", wait == null ? `Over ${monthsText(months)}` : monthsText(wait), custom && waitBase ? `No change: ${waitBase == null ? `over ${monthsText(months)}` : monthsText(waitBase)} · if heard in order` : "If cases are heard in order") +
    card(`Judges in ${monthName(endM)}`, fmt(judgesEnd), `Today ${fmt(cal.judges)} · ${cal.perJudge.toFixed(0)} cases each a month`) +
    card("Finished a month at the end", fmtShort(scen.completions.p50.at(-1)), `New cases: ${fmtShort(cal.arrivals * (1 + (v.arr ?? 0) / 100))} a month`);
}
const card = (k, v, r) => `<div class="outcome"><span class="mono lbl">${k}</span><span class="v">${v}</span><span class="r">${r}</span></div>`;

function renderCharts() {
  const { s, months, scen, base } = last;
  const H = Math.min(s.months.length, 96);
  const histMonths = s.months.slice(-H);
  const futMonths = Array.from({ length: months }, (_, i) => addMonths(s.months.at(-1), i + 1));
  const ms = [...histMonths, ...futMonths];
  const pad = (arr, before) => [...Array(before).fill(null), ...arr];
  const hist = (f) => [...s[f].slice(-H), ...Array(months).fill(null)];
  const joinFut = (arr, f) => pad([s[f].at(-1), ...arr], H - 1);
  const custom = state.preset !== "steady";
  $("#chart-title").textContent = `Cases waiting · ${s.name}`;
  lineChart($("#chart-main"), {
    months: ms, split: H - 1, label: `Cases waiting at ${s.name}, actual and projected`,
    lines: [
      { name: "Actual", values: hist("pending_end"), cls: "" },
      ...(custom ? [{ name: "No change", values: joinFut(base.pending.p50, "pending_end"), cls: "base", dashed: true }] : []),
      { name: custom ? "Your scenario" : "No change", values: joinFut(scen.pending.p50, "pending_end"), cls: "scen" },
    ],
    bands: [{ name: "8 in 10 runs", lo: joinFut(scen.pending.p10, "pending_end"), hi: joinFut(scen.pending.p90, "pending_end") }],
  });
  lineChart($("#chart-judges"), {
    months: ms, split: H - 1, height: 260, label: "Judges deciding cases, actual and projected",
    lines: [
      { name: "Actual", values: hist("active_judges") },
      ...(custom ? [{ name: "No change", values: joinFut(base.judges.p50, "active_judges"), cls: "base", dashed: true }] : []),
      { name: "Projected", values: joinFut(scen.judges.p50, "active_judges"), cls: "scen" },
    ],
  });
  const roll = (arr) => arr.map((_, i) => (i < 2 ? null : (arr[i] + arr[i - 1] + arr[i - 2]) / 3));
  const arrF = Array(months).fill(last.cal.arrivals * (1 + (last.v.arr ?? 0) / 100));
  lineChart($("#chart-flow"), {
    months: ms, split: H - 1, height: 260, label: "New cases and finished cases per month, 3-month average, actual and projected",
    lines: [
      { name: "New cases", values: [...roll(s.arrivals).slice(-H), ...Array(months).fill(null)] },
      { name: "Finished", values: [...roll(s.completions).slice(-H), ...Array(months).fill(null)], cls: "alt" },
      { name: "New cases (projected)", values: pad([roll(s.arrivals).at(-1), ...arrF], H - 1), dashed: true },
      { name: "Finished (projected)", values: pad([roll(s.completions).at(-1), ...scen.completions.p50], H - 1), cls: "alt", dashed: true },
    ],
  });
  // yearly table
  const rows = [];
  for (let t = 11; t < months; t += 12) rows.push([monthName(futMonths[t]), fmt(scen.pending.p10[t]), fmt(scen.pending.p50[t]), fmt(scen.pending.p90[t]), fmt(base.pending.p50[t]), fmt(scen.judges.p50[t])]);
  $("#table-main").innerHTML = dataTable("Projection by year", ["Month", "Low (1 in 10)", "Middle", "High (1 in 10)", "No change (middle)", "Judges"], rows);
}

// ---------- share / csv / reverse ----------
$("#share").addEventListener("click", async () => {
  try { await navigator.clipboard.writeText(location.href); $("#share-msg").textContent = "Link copied. Anyone who opens it sees this exact scenario."; }
  catch { $("#share-msg").textContent = "Copy the address bar to share this scenario."; }
});
$("#csv").addEventListener("click", () => {
  const { s, months, scen, base } = last;
  let csv = "month,scenario_low,scenario_middle,scenario_high,no_change_middle,judges_middle,finished_middle\n";
  for (let t = 0; t < months; t++) csv += [addMonths(s.months.at(-1), t + 1), scen.pending.p10[t], scen.pending.p50[t], scen.pending.p90[t], base.pending.p50[t], scen.judges.p50[t], scen.completions.p50[t]].map((x) => (typeof x === "number" ? Math.round(x) : x)).join(",") + "\n";
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  a.download = `court-queue-lab-${state.court || "national"}-${state.preset}.csv`;
  a.click();
});
$("#solve").addEventListener("click", () => {
  const out = $("#solve-out");
  const target = Number($("#target").value), yrs = Math.max(1, Math.min(10, Number($("#target-years").value) || 5));
  if (!(target >= 0)) { out.textContent = "Enter a target backlog."; return; }
  out.textContent = "Working…";
  setTimeout(() => {
    const p = toModel(readParams(), yrs * 12);
    const h = hiresNeeded(current.cal, p, target);
    out.innerHTML = h == null ? `Even 2,000 new judges a year would not bring it under ${fmt(target)} within ${yrs} years with these settings.`
      : h === 0 ? `Your current settings already get the backlog under ${fmt(target)} within ${yrs} years.`
      : `About <b>${fmt(h)} new judges a year</b> (you have ${fmt(readParams().hires)} set) bring the middle projection under ${fmt(target)} within ${yrs} years.`;
  }, 20);
});

// ---------- courts table ----------
const custodyName = { D: "Detained", R: "Released from detention", N: "Never detained" };
const courtRows = courtList.map((c) => {
  const out = avg(c.completions.slice(-12)), inn = avg(c.arrivals.slice(-12));
  return {
    code: c.code, name: titleCase(c.city) || c.code, state: c.state ?? "", pending: c.pending_end.at(-1),
    change: pct(c.pending_end.at(-1), c.pending_end.at(-13)), inn, out, judges: c.active_judges.at(-1),
    clear: out ? c.pending_end.at(-1) / out : Infinity, wait: waits?.court?.[c.code]?.pending_age_days?.[0] ?? null,
    spark: c.pending_end.slice(-36),
  };
});
const COLS = [
  { k: "name", t: "Court", num: false },
  { k: "pending", t: "Waiting" },
  { k: "change", t: "1-yr change", sm: true },
  { k: "inn", t: "New / mo", sm: true },
  { k: "out", t: "Finished / mo", sm: true },
  { k: "judges", t: "Judges", sm: true },
  { k: "clear", t: "Months to clear" },
  ...(waits ? [{ k: "wait", t: "Typical wait so far", sm: true }] : []),
  { k: "spark", t: "3 years", sort: false, sm: true },
  { k: "act", t: "", sort: false },
];
let sort = { k: "pending", dir: -1 };
function renderCourts() {
  const f = $("#court-filter").value.trim().toLowerCase();
  const maxP = Math.max(...courtRows.map((r) => r.pending));
  const rows = courtRows.filter((r) => !f || `${r.name} ${r.state} ${r.code}`.toLowerCase().includes(f))
    .sort((a, b) => (sort.k === "name" ? a.name.localeCompare(b.name) : (a[sort.k] ?? -1) - (b[sort.k] ?? -1)) * sort.dir);
  $("#courts-table").innerHTML = `<caption class="sr-only">Immigration courts, sortable</caption><thead><tr>${COLS.map((c) =>
    `<th scope="col" class="${c.sm ? "hide-sm" : ""}" ${sort.k === c.k ? `aria-sort="${sort.dir > 0 ? "ascending" : "descending"}"` : ""}>` +
    (c.sort === false ? `<span class="sr-only">${c.t || "Action"}</span>` : `<button type="button" data-k="${c.k}">${c.t}</button>`) + `</th>`).join("")}</tr></thead><tbody>` +
    rows.map((r) => `<tr><th scope="row"><span class="city">${r.name}</span><span class="st">${r.state}</span></th>` +
      `<td>${fmt(r.pending)}<span class="bar" style="width:${Math.max(2, (60 * r.pending) / maxP)}px" aria-hidden="true"></span></td>` +
      `<td class="hide-sm ${r.change > 0 ? "up" : "down"}">${signed(r.change, 0)}%</td><td class="hide-sm">${fmt(r.inn)}</td><td class="hide-sm">${fmt(r.out)}</td><td class="hide-sm">${fmt(r.judges)}</td>` +
      `<td>${Number.isFinite(r.clear) ? r.clear.toFixed(0) : "–"}</td>` + (waits ? `<td class="hide-sm">${years(r.wait)}</td>` : "") +
      `<td class="hide-sm spark-cell">${sparkline(r.spark)}</td><td><button type="button" class="link-btn" data-court="${r.code}">Model<span class="sr-only"> ${r.name}</span></button></td></tr>`).join("") + "</tbody>";
  $("#court-count").textContent = `${rows.length} of ${courtRows.length} courts`;
}
$("#courts-table").addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  if (b.dataset.k) { sort = { k: b.dataset.k, dir: sort.k === b.dataset.k ? -sort.dir : b.dataset.k === "name" ? 1 : -1 }; renderCourts(); $(`#courts-table button[data-k="${b.dataset.k}"]`).focus(); }
  if (b.dataset.court) { $("#court").value = b.dataset.court; $("#court").dispatchEvent(new Event("change")); $("#model").scrollIntoView(); $("#court").focus({ preventScroll: true }); }
});
$("#court-filter").addEventListener("input", renderCourts);

function renderCustody() {
  if (!breakdowns?.custody) return;
  $("#custody").innerHTML = ["D", "R", "N"].filter((k) => breakdowns.custody[k]).map((k) => {
    const c = breakdowns.custody[k], w = waits?.custody?.[k];
    return card(custodyName[k], fmtShort(c.pending_end.at(-1)) + " waiting",
      `${fmtShort(avg(c.arrivals.slice(-12)))} new a month` + (w?.finished_days?.[0] != null ? ` · cases finished this year took ${years(w.finished_days[0])} (middle)` : ""));
  }).join("");
}

// ---------- accuracy ----------
function renderAccuracy() {
  if (!bt) return;
  const rows = bt.national.rows.filter((r) => r.horizon === 12);
  const idx = (m) => national.months.indexOf(m);
  const tgt = rows.map((r) => idx(r.origin) + 12);
  const lo = Math.min(...tgt) - 12, hi = Math.max(...tgt);
  const ms = national.months.slice(lo, hi + 1);
  const arr = (f) => { const a = Array(ms.length).fill(null); rows.forEach((r, k) => (a[tgt[k] - lo] = r[f])); return a; };
  lineChart($("#chart-bt"), {
    months: ms, height: 320, label: "Projections made 12 months earlier compared with the actual backlog",
    lines: [{ name: "Actual", values: national.pending_end.slice(lo, hi + 1) }, { name: "Projected 12 months earlier", values: arr("p50"), cls: "scen", dashed: true }],
    bands: [{ name: "Its range", lo: arr("p10"), hi: arr("p90") }],
  });
  const s = bt.national.summary;
  $("#scores").innerHTML = [6, 12].filter((h) => s[h]).flatMap((h) => [
    `<li><span class="mono lbl">${h} months ahead</span><span class="v">${s[h].medianAbsErrPct}%</span><span class="r">typical miss over ${s[h].forecasts} tries</span></li>`,
    `<li><span class="mono lbl">${h} months ahead</span><span class="v">${s[h].insideBandPct}%</span><span class="r">of outcomes inside the range (goal: 80%)</span></li>`]).join("");
  $("#checks").innerHTML = `<table class="checks"><thead><tr><th>Figure</th><th>Here</th><th>Published</th><th>Gap</th></tr></thead><tbody>` +
    meta.checks.map((c) => { const pub = c.published ?? c.eoir; return `<tr><td>${c.what}<br><span class="small">${c.source ?? ""}</span></td><td>${fmt(c.ours)}</td><td>${fmt(pub)}</td><td>${signed(pct(c.ours, pub), 1)}%</td></tr>`; }).join("") +
    `</tbody></table><p class="small">TRAC counts active cases from the same file and matches. The court system's own statistics count about 9% more waiting cases, likely including inactive ones.</p>`;
}

$("#source").textContent = `Source: immigration court case file released ${meta.release} · ${fmtShort(meta.cases)} cases · built ${meta.built.slice(0, 10)}`;
heroStats();
readUrl();
renderCourts();
renderCustody();
renderAccuracy();
run();
