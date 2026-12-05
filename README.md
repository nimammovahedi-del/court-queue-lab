# Court Queue Lab

A free, public what-if model of court backlogs, starting with US immigration courts.

- **Data:** EOIR's monthly FOIA case file (`fileshare.eoir.justice.gov/EOIR Case Data.zip`, about 4.6 GB zipped, 23 GB unzipped). GitHub Actions downloads it, and DuckDB turns `B_TblProceeding` into monthly arrivals, completions, pending cases and active judges, nationally, per court, per custody status and per case type (`pipeline/`).
- **Pending cases:** a case's proceedings are merged into pending spells, so a case that was finished and reopened years later is not counted as pending in between. Per-court counts use the court of the latest proceeding in the spell, so transfers move a case's whole spell. The page shows how the rebuilt totals compare with EOIR's published figures.
- **Model:** `site/js/model.js`, a monthly stock-and-flow model (judges × cases per judge out, new cases in, hires, departures, ramp-up, temporary judges, a headcount cap) run 500 times with random levels to give an 80% range. Runs in the browser; the same code runs the back-test in CI.
- **Back-test:** `pipeline/backtest.mjs` forecasts from each of the last 48 months using only the data known then and scores the result (`site/data/backtest.json`).
- **Site:** static files in `site/`, deployed to Cloudflare Pages (unvault account) on every push and after each data rebuild. Scenario settings live in the URL.

Workflows: `data.yml` checks EOIR daily and rebuilds only when the file changes; `deploy.yml` tests the model and deploys. Deploys need the `CLOUDFLARE_API_TOKEN` repository secret.
