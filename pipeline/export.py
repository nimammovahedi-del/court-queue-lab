"""Run build.sql on extracted EOIR files and write compact JSON for the site."""
import json, os, sys, datetime, duckdb

raw, out, release = sys.argv[1], sys.argv[2], sys.argv[3]
os.makedirs(out, exist_ok=True)
con = duckdb.connect(os.path.join(raw, "work.duckdb"))
con.execute("SET temp_directory=?", [os.path.join(raw, "tmp")])
con.execute("SET VARIABLE raw = ?", [raw])
con.execute(open(os.path.join(os.path.dirname(__file__), "build.sql")).read())

def rows(sql):
    cur = con.execute(sql)
    cols = [d[0] for d in cur.description]
    return [dict(zip(cols, r)) for r in cur.fetchall()]

def ym(d):
    return d.strftime("%Y-%m")

# the release covers data up to the day before its date; keep complete months only
cut = datetime.date.fromisoformat(release).replace(day=1)

nat = rows(f"""
SELECT n.month, arrivals, new_cases, completions, pending_end,
       coalesce(active_judges,0) active_judges, coalesce(judge_decisions,0) judge_decisions
FROM nat n LEFT JOIN judges_nat j USING (month)
WHERE n.month < DATE '{cut}' ORDER BY n.month""")
national = {k: [r[k] for r in nat] for k in nat[0] if k != "month"}
national["months"] = [ym(r["month"]) for r in nat]

def series(table, extra_join=""):
    rs = rows(f"SELECT * FROM {table} t {extra_join} WHERE t.month < DATE '{cut}' AND t.k IS NOT NULL ORDER BY t.k, t.month")
    by = {}
    for r in rs:
        d = by.setdefault(r["k"], {"arrivals": [], "completions": [], "pending_end": []})
        for f in ("arrivals", "completions", "pending_end"):
            d[f].append(r[f])
        if "active_judges" in r:
            d.setdefault("active_judges", []).append(r["active_judges"] or 0)
    return by

courts_meta = {r["code"]: r for r in rows("SELECT * FROM courts")}
cs = series("(SELECT b.*, j.active_judges FROM by_court b LEFT JOIN judges_court j ON j.month=b.month AND j.court=b.k)")
courts = []
for code, d in cs.items():
    if max(d["pending_end"][-24:] or [0]) < 50 and sum(d["arrivals"][-24:]) < 50:
        continue  # closed or tiny locations
    m = courts_meta.get(code, {})
    courts.append({"code": code, "city": m.get("city"), "state": m.get("state"), "region": m.get("region"), **d})
courts.sort(key=lambda c: -c["pending_end"][-1])

def fy_sum(field, fy):
    start, end = f"{fy-1}-10", f"{fy}-09"
    return sum(v for m, v in zip(national["months"], national[field]) if start <= m <= end)

def pending_at(m):
    return national["pending_end"][national["months"].index(m)] if m in national["months"] else None

# Published figures to compare against. TRAC counts "active" pending cases from the same
# EOIR file; EOIR's own statistics count more (they appear to include inactive cases).
checks = [
  {"what": "Pending, 31 Oct 2026", "ours": pending_at("2026-10"), "published": 2979301, "source": "TRAC (active cases)"},
  {"what": "Pending, 30 Sep 2026", "ours": pending_at("2026-09"), "published": 3300793, "source": "EOIR statistics"},
  {"what": "Pending, 30 Sep 2025", "ours": pending_at("2025-09"), "published": 3722534, "source": "EOIR statistics"},
  {"what": "Completions, FY2026", "ours": fy_sum("completions", 2026), "published": 973669, "source": "EOIR statistics"},
]
meta = {
  "release": release,
  "built": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%MZ"),
  "first_month": national["months"][0], "last_month": national["months"][-1],
  "proceedings": con.execute("SELECT count(*) FROM p").fetchone()[0],
  "cases": con.execute("SELECT count(DISTINCT cid) FROM p2").fetchone()[0],
  "spells": con.execute("SELECT count(*) FROM spells").fetchone()[0],
  "checks": checks,
}
by_custody = series("by_custody")
by_type = series("by_type")

# Waiting times. Age of cases still pending at the cut date, and time taken by cases
# finished in the last 12 months, nationally, per court and per custody status.
asof = cut - datetime.timedelta(days=1)
def waits(group):
    key = group or "'all'"
    pend = {r["k"]: r["q"] for r in rows(f"""SELECT {key} AS k, quantile_cont(datediff('day', start_date, DATE '{asof}'), [0.5, 0.9]) AS q
      FROM spells WHERE start_date <= DATE '{asof}' AND (end_date IS NULL OR end_date > DATE '{asof}') GROUP BY ALL""")}
    done = {r["k"]: r["q"] for r in rows(f"""SELECT {key} AS k, quantile_cont(datediff('day', start_date, end_date), [0.5, 0.9]) AS q
      FROM spells WHERE end_date > DATE '{asof}' - INTERVAL 12 MONTH AND end_date <= DATE '{asof}' GROUP BY ALL""")}
    return {k: {"pending_age_days": [round(x) for x in (pend.get(k) or [])],
                "finished_days": [round(x) for x in (done.get(k) or [])]} for k in set(pend) | set(done) if k is not None}

wait = {"asof": str(asof), "national": waits(None)["all"], "court": waits("court"), "custody": waits("custody")}
# Monthly median days to finish, national, for the trend chart.
wt = rows(f"""SELECT date_trunc('month', end_date) m, quantile_cont(datediff('day', start_date, end_date), 0.5) d
  FROM spells WHERE end_date >= DATE '2012-01-01' AND end_date < DATE '{cut}' GROUP BY ALL ORDER BY m""")
wait["monthly_median_finished_days"] = {"months": [ym(r["m"]) for r in wt], "days": [round(r["d"]) for r in wt]}

def dump(name, obj):
    with open(os.path.join(out, name), "w") as f:
        json.dump(obj, f, separators=(",", ":"), default=str)

dump("national.json", national)
dump("courts.json", {"months": national["months"], "courts": courts})
dump("breakdowns.json", {"months": national["months"], "custody": by_custody, "case_type": by_type})
dump("meta.json", meta)
dump("waits.json", wait)
print(json.dumps(meta, indent=1, default=str))
