-- Court Queue Lab: monthly flows from EOIR's FOIA case file.
-- Input: tab-separated files extracted to $RAW (set via SET VARIABLE raw).
PRAGMA threads=4;
SET preserve_insertion_order=false;

CREATE OR REPLACE TABLE p AS
SELECT
  TRY_CAST(IDNPROCEEDING AS BIGINT)                AS pid,
  TRY_CAST(IDNCASE AS BIGINT)                      AS cid,
  TRY_CAST(substr(INPUT_DATE,1,10) AS DATE)        AS input_date,
  TRY_CAST(substr(OSC_DATE,1,10) AS DATE)          AS osc_date,
  TRY_CAST(substr(COMP_DATE,1,10) AS DATE)         AS comp_date,
  nullif(trim(BASE_CITY_CODE),'')                  AS court,
  nullif(trim(IJ_CODE),'')                         AS ij,
  nullif(trim(DEC_CODE),'')                        AS dec_code,
  nullif(trim(OTHER_COMP),'')                      AS other_comp,
  nullif(trim(CUSTODY),'')                         AS custody,
  nullif(trim(CASE_TYPE),'')                       AS case_type
FROM read_csv(getvariable('raw') || '/B_TblProceeding.csv',
  delim='\t', header=true, all_varchar=true, quote='', escape='',
  ignore_errors=true, null_padding=true, strict_mode=false, max_line_size=10000000);

-- Clean dates: a proceeding starts when it is entered (fallback: charging document date).
CREATE OR REPLACE TABLE p2 AS
SELECT *,
  CASE WHEN s BETWEEN DATE '1980-01-01' AND current_date THEN s END AS start_date,
  CASE WHEN comp_date BETWEEN DATE '1980-01-01' AND current_date THEN comp_date END AS end_date
FROM (SELECT *, coalesce(input_date, osc_date) AS s FROM p)
WHERE cid IS NOT NULL;

-- Merge overlapping proceedings of one case into pending spells, so a case that is
-- completed and reopened years later is not counted as pending in between.
CREATE OR REPLACE TABLE spells AS
WITH o AS (
  SELECT *, max(coalesce(end_date, DATE '9999-12-31')) OVER (
      PARTITION BY cid ORDER BY start_date, pid
      ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS prev_max_end
  FROM p2 WHERE start_date IS NOT NULL
), g AS (
  SELECT *, sum(CASE WHEN prev_max_end IS NULL OR start_date > prev_max_end THEN 1 ELSE 0 END)
      OVER (PARTITION BY cid ORDER BY start_date, pid) AS spell_no
  FROM o
)
SELECT cid, spell_no,
  min(start_date) AS start_date,
  CASE WHEN bool_or(end_date IS NULL) THEN NULL ELSE max(end_date) END AS end_date,
  arg_max(court, start_date)     AS court,
  arg_max(custody, start_date)   AS custody,
  arg_max(case_type, start_date) AS case_type
FROM g GROUP BY cid, spell_no;

CREATE OR REPLACE TABLE months AS
SELECT CAST(m AS DATE) AS month FROM range(DATE '2000-01-01', date_trunc('month', current_date) + INTERVAL 1 MONTH, INTERVAL 1 MONTH) t(m);

-- Generic monthly flow builder per grouping key.
CREATE OR REPLACE MACRO flows(keycol) AS TABLE
WITH ins AS (
  SELECT date_trunc('month', start_date) AS month, keycol AS k,
         count(*) AS arrivals, count(*) FILTER (WHERE spell_no = 1) AS new_cases
  FROM spells GROUP BY ALL),
outs AS (
  SELECT date_trunc('month', end_date) AS month, keycol AS k, count(*) AS completions
  FROM spells WHERE end_date IS NOT NULL GROUP BY ALL),
keys AS (SELECT DISTINCT keycol AS k FROM spells),
grid AS (SELECT month, k FROM months, keys),
j AS (
  SELECT g.month, g.k, coalesce(arrivals,0) arrivals, coalesce(new_cases,0) new_cases,
         coalesce(completions,0) completions
  FROM grid g LEFT JOIN ins USING (month, k) LEFT JOIN outs USING (month, k)),
-- spells that started before 2000 enter the stock at the start
pre AS (
  SELECT keycol AS k,
    count(*) FILTER (WHERE start_date < DATE '2000-01-01') -
    count(*) FILTER (WHERE end_date < DATE '2000-01-01') AS base
  FROM spells GROUP BY ALL)
SELECT j.month, j.k, arrivals, new_cases, completions,
  coalesce(pre.base,0) + sum(arrivals - completions) OVER (PARTITION BY j.k ORDER BY j.month) AS pending_end
FROM j LEFT JOIN pre USING (k)
WHERE j.month >= DATE '2000-01-01';

-- note: pre-2000 arrivals/completions are excluded from the grid sums, base covers them
CREATE OR REPLACE TABLE nat AS SELECT * FROM flows('all');
CREATE OR REPLACE TABLE by_court AS SELECT * FROM flows(court);
CREATE OR REPLACE TABLE by_custody AS SELECT * FROM flows(custody);
CREATE OR REPLACE TABLE by_type AS SELECT * FROM flows(case_type);

-- Judge activity: decisions (proceedings completed with a judge code) per judge per month.
CREATE OR REPLACE TABLE jm AS
SELECT date_trunc('month', end_date) AS month, court, ij, count(*) AS decisions
FROM p2 WHERE end_date IS NOT NULL AND ij IS NOT NULL GROUP BY ALL;

CREATE OR REPLACE TABLE judges_nat AS
SELECT month,
  count(DISTINCT ij) FILTER (WHERE d >= 10) AS active_judges,
  sum(d) AS judge_decisions
FROM (SELECT month, ij, sum(decisions) d FROM jm GROUP BY ALL) GROUP BY month;

CREATE OR REPLACE TABLE judges_court AS
SELECT month, court, count(DISTINCT ij) FILTER (WHERE decisions >= 10) AS active_judges,
  sum(decisions) AS judge_decisions
FROM jm GROUP BY ALL;

CREATE OR REPLACE TABLE courts AS
SELECT trim(BASE_CITY_CODE) AS code, trim(BASE_CITY) AS city, trim(BASE_STATE) AS state,
       trim(strRegion) AS region
FROM read_csv(getvariable('raw') || '/tblLookupBaseCity.csv', delim='\t', header=true,
  all_varchar=true, quote='', ignore_errors=true, null_padding=true, strict_mode=false);
