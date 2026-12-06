// Court Queue Lab model: monthly stock-and-flow with Monte Carlo ranges.
// Runs the same in the browser and in Node (back-test in CI).

export function rng(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  let spare = null;
  next.normal = () => {
    if (spare !== null) { const s = spare; spare = null; return s; }
    let u = 0, v = 0;
    while (u === 0) u = next();
    v = next();
    const r = Math.sqrt(-2 * Math.log(u));
    spare = r * Math.sin(2 * Math.PI * v);
    return r * Math.cos(2 * Math.PI * v);
  };
  return next;
}

const mean = (xs) => xs.reduce((s, x) => s + x, 0) / xs.length;
const sd = (xs) => { const m = mean(xs); return Math.sqrt(mean(xs.map((x) => (x - m) ** 2))); };

// Learn the starting point and the month-to-month noise from history up to index `at` (inclusive).
export function calibrate(series, at = series.pending_end.length - 1, window = 12) {
  const lo = Math.max(0, at - window + 1);
  const arr = series.arrivals.slice(lo, at + 1);
  const comp = series.completions.slice(lo, at + 1);
  const judges = series.active_judges.slice(lo, at + 1);
  const perJudge = comp.map((c, i) => (judges[i] > 0 ? c / judges[i] : NaN)).filter(Number.isFinite);
  const logs = (xs) => xs.filter((x) => x > 0).map(Math.log);
  const recentJ = series.active_judges.slice(Math.max(0, at - 2), at + 1);
  return {
    pending: series.pending_end[at],
    arrivals: mean(arr),
    arrivalsNoise: Math.max(0.03, sd(logs(arr))),
    perJudge: perJudge.length ? mean(perJudge) : 0,
    perJudgeNoise: perJudge.length > 2 ? Math.max(0.03, sd(logs(perJudge))) : 0.1,
    judges: Math.round(mean(recentJ)),
  };
}

export const DEFAULTS = {
  months: 60,          // horizon
  runs: 500,
  seed: 1,
  judges: null,        // starting judges (null = from data)
  hiresPerYear: 0,
  attritionPct: 8,     // % of judges leaving per year
  rampMonths: 12,      // months for a new judge to reach full output
  tempJudges: 0,       // temporary judges added at month 1
  tempOutputPct: 70,   // their output vs a permanent judge
  cap: 0,              // max permanent judges (0 = none)
  arrivalsChangePct: 0,
  perJudgeChangePct: 0,
  levelUncertainty: 1, // scale of the run-to-run uncertainty
};

// One run. Returns arrays of pending, completions, judges.
function runOnce(cal, p, r) {
  const u = p.levelUncertainty;
  // run-level draws: how far the future level sits from the recent average
  const arrLevel = Math.exp(r.normal() * cal.arrivalsNoise * u * 1.5);
  const prodLevel = Math.exp(r.normal() * cal.perJudgeNoise * u);
  const attr = Math.max(0, (p.attritionPct / 100) * (1 + 0.25 * u * r.normal())) / 12;
  let arrWalk = 0, prodWalk = 0; // slow drift: levels wander month by month
  let pending = cal.pending;
  let veterans = p.judges ?? cal.judges;
  const cohorts = []; // {n, age}
  const hiresPerMonth = p.hiresPerYear / 12;
  let hireCarry = 0;
  const out = { pending: [], completions: [], judges: [] };
  for (let t = 0; t < p.months; t++) {
    // departures from veterans and cohorts
    veterans -= veterans * attr;
    for (const c of cohorts) c.n -= c.n * attr;
    // hires, respecting a cap
    hireCarry += hiresPerMonth;
    let hires = Math.floor(hireCarry);
    hireCarry -= hires;
    const head = veterans + cohorts.reduce((s, c) => s + c.n, 0);
    if (p.cap > 0) hires = Math.max(0, Math.min(hires, Math.floor(p.cap - head)));
    if (hires > 0) cohorts.push({ n: hires, age: 0 });
    // ramp-up: a new judge goes from 25% to 100% over rampMonths
    let effective = veterans;
    for (const c of cohorts) {
      c.age++;
      const f = p.rampMonths > 0 ? Math.min(1, 0.25 + 0.75 * (c.age / p.rampMonths)) : 1;
      effective += c.n * f;
    }
    effective += p.tempJudges * (p.tempOutputPct / 100);
    arrWalk += r.normal() * cal.arrivalsNoise * u * 0.25;
    prodWalk += r.normal() * cal.perJudgeNoise * u * 0.15;
    const arrivals = cal.arrivals * (1 + p.arrivalsChangePct / 100) * arrLevel * Math.exp(arrWalk) *
      Math.exp(r.normal() * cal.arrivalsNoise * u * 0.7);
    const perJudge = cal.perJudge * (1 + p.perJudgeChangePct / 100) * prodLevel * Math.exp(prodWalk) *
      Math.exp(r.normal() * cal.perJudgeNoise * u * 0.7);
    const capacity = effective * perJudge;
    const completions = Math.min(pending + arrivals, capacity);
    pending = pending + arrivals - completions;
    out.pending.push(pending);
    out.completions.push(completions);
    out.judges.push(veterans + cohorts.reduce((s, c) => s + c.n, 0) + p.tempJudges);
  }
  return out;
}

function quantile(sorted, q) {
  const i = (sorted.length - 1) * q, lo = Math.floor(i), hi = Math.ceil(i);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo);
}

export function simulate(cal, params = {}) {
  const p = { ...DEFAULTS, ...params };
  const r = rng(p.seed);
  const runs = [];
  for (let k = 0; k < p.runs; k++) runs.push(runOnce(cal, p, r));
  const band = (field) => {
    const res = { p10: [], p50: [], p90: [] };
    for (let t = 0; t < p.months; t++) {
      const v = runs.map((x) => x[field][t]).sort((a, b) => a - b);
      res.p10.push(quantile(v, 0.1)); res.p50.push(quantile(v, 0.5)); res.p90.push(quantile(v, 0.9));
    }
    return res;
  };
  return { params: p, pending: band("pending"), completions: band("completions"), judges: band("judges") };
}

// Reverse search: fewest hires per year so the median backlog falls to `target` within the horizon.
export function hiresNeeded(cal, params, target, maxHires = 2000) {
  let lo = 0, hi = maxHires;
  const ok = (h) => {
    const s = simulate(cal, { ...params, hiresPerYear: h, runs: 150 });
    return s.pending.p50[s.pending.p50.length - 1] <= target;
  };
  if (ok(0)) return 0;
  if (!ok(hi)) return null;
  while (hi - lo > 5) { const mid = Math.floor((lo + hi) / 2); if (ok(mid)) hi = mid; else lo = mid; }
  return hi;
}

// Back-test: from each past origin, forecast with today's method and no policy change,
// then compare with what happened.
export function backtest(series, { origins = 36, horizons = [6, 12], window = 12, levelUncertainty = 1 } = {}) {
  const n = series.pending_end.length;
  const rows = [];
  for (let o = n - 1 - Math.max(...horizons) - origins + 1; o <= n - 1 - Math.min(...horizons); o++) {
    if (o < window) continue;
    const cal = calibrate(series, o, window);
    const maxH = Math.max(...horizons.filter((h) => o + h < n));
    if (!Number.isFinite(maxH)) continue;
    const sim = simulate(cal, { months: maxH, runs: 300, seed: o + 1, levelUncertainty });
    for (const h of horizons) {
      if (o + h >= n) continue;
      const actual = series.pending_end[o + h];
      const p50 = sim.pending.p50[h - 1];
      rows.push({
        origin: o, horizon: h, actual: Math.round(actual), p10: Math.round(sim.pending.p10[h - 1]),
        p50: Math.round(p50), p90: Math.round(sim.pending.p90[h - 1]),
        errPct: +(100 * (p50 - actual) / actual).toFixed(1),
        inside: actual >= sim.pending.p10[h - 1] && actual <= sim.pending.p90[h - 1],
      });
    }
  }
  const summary = {};
  for (const h of horizons) {
    const rs = rows.filter((x) => x.horizon === h);
    if (!rs.length) continue;
    summary[h] = {
      forecasts: rs.length,
      medianAbsErrPct: +quantile(rs.map((x) => Math.abs(x.errPct)).sort((a, b) => a - b), 0.5).toFixed(1),
      insideBandPct: Math.round(100 * rs.filter((x) => x.inside).length / rs.length),
    };
  }
  return { rows, summary };
}

// Pick the uncertainty scale that would have put about 80% of past 12-month outcomes inside the range.
export function tuneUncertainty(series, { origins = 48, target = 80, horizon = 12 } = {}) {
  let best = { scale: 1, cover: 0 };
  for (const scale of [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3, 4, 5, 6]) {
    const cover = backtest(series, { origins, horizons: [horizon], levelUncertainty: scale }).summary[horizon]?.insideBandPct ?? 0;
    best = { scale, cover };
    if (cover >= target) break;
  }
  return best;
}
