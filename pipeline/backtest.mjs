// Publish the back-test scorecard next to the data.
import { readFileSync, writeFileSync } from "node:fs";
import { backtest, calibrate, tuneUncertainty } from "../site/js/model.js";
const dir = process.argv[2];
const nat = JSON.parse(readFileSync(`${dir}/national.json`, "utf8"));
const tuned = tuneUncertainty(nat);
const bt = backtest(nat, { origins: 48, levelUncertainty: tuned.scale });
bt.uncertaintyScale = tuned.scale;
bt.rows = bt.rows.map((r) => ({ ...r, origin: nat.months[r.origin] }));
writeFileSync(`${dir}/backtest.json`, JSON.stringify({ national: bt, calibration: calibrate(nat) }));
console.log(JSON.stringify(bt.summary, null, 1));
