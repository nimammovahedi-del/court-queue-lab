// Publish the back-test scorecard next to the data.
import { readFileSync, writeFileSync } from "node:fs";
import { backtest, calibrate, tuneUncertainty } from "../site/js/model.js";
const dir = process.argv[2];
const nat = JSON.parse(readFileSync(`${dir}/national.json`, "utf8"));
const tuned = tuneUncertainty(nat);
const bt = backtest(nat, { origins: 48, levelUncertainty: tuned.scale });
bt.uncertaintyScale = tuned.scale;
bt.rows = bt.rows.map((r) => ({ ...r, origin: nat.months[r.origin] }));
// Each court gets its own uncertainty scale and score, since small courts swing more.
const courtsFile = JSON.parse(readFileSync(`${dir}/courts.json`, "utf8"));
const courts = {};
for (const c of courtsFile.courts) {
  if (!(c.active_judges ?? []).slice(-12).some((j) => j > 0)) continue;
  const s = { ...c, months: courtsFile.months };
  const t = tuneUncertainty(s, { origins: 36 });
  const b = backtest(s, { origins: 36, levelUncertainty: t.scale });
  courts[c.code] = { scale: t.scale, summary: b.summary };
}
writeFileSync(`${dir}/backtest.json`, JSON.stringify({ national: bt, courts, calibration: calibrate(nat) }));
console.log(JSON.stringify(bt.summary, null, 1));
