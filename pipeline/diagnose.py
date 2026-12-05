"""Diagnostics for the gap between rebuilt and published pending counts. Reuses work.duckdb."""
import json, os, sys, duckdb
raw, out = sys.argv[1], sys.argv[2]
con = duckdb.connect(os.path.join(raw, "work.duckdb"))
def q(sql):
    cur = con.execute(sql); cols = [d[0] for d in cur.description]
    return [dict(zip(cols, r)) for r in cur.fetchall()]
res = {}
res["fy2026_completions_by_kind"] = q("""
  SELECT CASE WHEN dec_code IS NOT NULL THEN 'decision' WHEN other_comp IS NOT NULL THEN 'other:'||other_comp ELSE 'neither' END kind,
         count(*) n
  FROM p2 WHERE end_date BETWEEN DATE '2025-10-01' AND DATE '2026-09-30' GROUP BY ALL ORDER BY n DESC LIMIT 30""")
# Variant: other completions (admin closure etc.) do not end a proceeding.
def pending(cond):
    return q(f"""
    WITH pp AS (SELECT cid, pid, start_date,
        CASE WHEN {cond} THEN NULL ELSE end_date END AS e FROM p2 WHERE start_date IS NOT NULL)
    SELECT d::VARCHAR d, count(DISTINCT cid) FILTER (WHERE start_date <= d AND (e IS NULL OR e > d)) n
    FROM pp, (VALUES (DATE '2025-09-30'), (DATE '2026-09-30')) v(d) GROUP BY d ORDER BY d""")
res["pending_cases_base"] = pending("false")
res["pending_if_other_comp_open"] = pending("dec_code IS NULL AND other_comp IS NOT NULL")
res["pending_if_no_decision_open"] = pending("dec_code IS NULL")
res["open_proceedings_by_case_type"] = q("""SELECT case_type, count(*) n FROM p2 WHERE start_date IS NOT NULL AND end_date IS NULL GROUP BY ALL ORDER BY n DESC""")
res["missing_start"] = q("SELECT count(*) n, count(*) FILTER (WHERE end_date IS NULL) open_n FROM p2 WHERE start_date IS NULL")
res["future_or_bad_comp"] = q("SELECT count(*) n FROM p2 WHERE comp_date IS NOT NULL AND end_date IS NULL")
json.dump(res, open(os.path.join(out, "diagnostics.json"), "w"), indent=1, default=str)
print(json.dumps(res, indent=1, default=str))
