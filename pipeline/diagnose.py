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
for code in ["C", "T", "F", "X", "K"]:
    res[f"pending_if_{code}_open"] = pending(f"dec_code IS NULL AND other_comp = '{code}'")
res["pending_if_dangling_CT_open"] = q("""
    WITH pp AS (SELECT cid, pid, start_date, end_date, other_comp, dec_code,
        lead(start_date) OVER (PARTITION BY cid ORDER BY start_date, pid) AS next_start FROM p2 WHERE start_date IS NOT NULL),
    pq AS (SELECT cid, start_date, CASE WHEN dec_code IS NULL AND other_comp IN ('C','T') AND next_start IS NULL THEN NULL ELSE end_date END e FROM pp)
    SELECT d::VARCHAR d, count(DISTINCT cid) FILTER (WHERE start_date <= d AND (e IS NULL OR e > d)) n
    FROM pq, (VALUES (DATE '2025-09-30'), (DATE '2026-09-30')) v(d) GROUP BY d ORDER BY d""")
res["gap_days_after_CT"] = q("""
    WITH pp AS (SELECT cid, end_date, other_comp, dec_code,
        lead(start_date) OVER (PARTITION BY cid ORDER BY start_date, pid) AS next_start FROM p2 WHERE start_date IS NOT NULL)
    SELECT other_comp, count(*) n, count(next_start) has_next,
      quantile_cont(datediff('day', end_date, next_start), [0.1,0.5,0.9]) gap_q
    FROM pp WHERE dec_code IS NULL AND other_comp IN ('C','T','X','F') AND end_date >= DATE '2024-10-01' GROUP BY ALL""")
res["open_proceedings_by_case_type"] = q("""SELECT case_type, count(*) n FROM p2 WHERE start_date IS NOT NULL AND end_date IS NULL GROUP BY ALL ORDER BY n DESC""")
res["missing_start"] = q("SELECT count(*) n, count(*) FILTER (WHERE end_date IS NULL) open_n FROM p2 WHERE start_date IS NULL")
res["future_or_bad_comp"] = q("SELECT count(*) n FROM p2 WHERE comp_date IS NOT NULL AND end_date IS NULL")
json.dump(res, open(os.path.join(out, "diagnostics.json"), "w"), indent=1, default=str)
print(json.dumps(res, indent=1, default=str))
