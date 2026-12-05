import test from "node:test";
import assert from "node:assert/strict";
import { calibrate, simulate, hiresNeeded, backtest } from "./model.js";

const months = 60;
const series = {
  arrivals: Array(months).fill(1000),
  completions: Array(months).fill(800),
  active_judges: Array(months).fill(100),
  pending_end: Array.from({ length: months }, (_, i) => 10000 + 200 * i),
};

test("calibrate reads recent averages", () => {
  const c = calibrate(series);
  assert.equal(c.arrivals, 1000);
  assert.equal(c.perJudge, 8);
  assert.equal(c.judges, 100);
});

test("status quo backlog keeps growing by about arrivals minus completions", () => {
  const c = calibrate(series);
  const s = simulate(c, { months: 12, runs: 200, attritionPct: 0, levelUncertainty: 0.001 });
  const growth = s.pending.p50[11] - c.pending;
  assert.ok(Math.abs(growth - 2400) < 100, `growth ${growth}`);
});

test("bands are ordered and same seed gives same answer", () => {
  const c = calibrate(series);
  const a = simulate(c, { months: 24, seed: 7 }), b = simulate(c, { months: 24, seed: 7 });
  assert.deepEqual(a.pending.p50, b.pending.p50);
  for (let t = 0; t < 24; t++) assert.ok(a.pending.p10[t] <= a.pending.p50[t] && a.pending.p50[t] <= a.pending.p90[t]);
});

test("more judges never make the median backlog worse", () => {
  const c = calibrate(series);
  const lo = simulate(c, { months: 36, hiresPerYear: 0 }).pending.p50.at(-1);
  const hi = simulate(c, { months: 36, hiresPerYear: 50 }).pending.p50.at(-1);
  assert.ok(hi < lo);
});

test("cap limits headcount", () => {
  const c = calibrate(series);
  const s = simulate(c, { months: 36, hiresPerYear: 500, cap: 120, attritionPct: 0, levelUncertainty: 0.001 });
  assert.ok(s.judges.p50.at(-1) <= 120.5);
});

test("hiresNeeded finds a number that works", () => {
  const c = calibrate(series);
  const h = hiresNeeded(c, { months: 60 }, 5000);
  assert.ok(h > 0);
});

test("backtest scores a stable series well", () => {
  const bt = backtest(series, { origins: 12 });
  assert.ok(bt.summary[6].medianAbsErrPct < 5);
});
