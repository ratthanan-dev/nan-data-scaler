-- v3.5.0: Analytics Aggregation RPC, Connector Failure Observability, and Submission Moderation
-- Fully idempotent so re-running against an existing database is safe.

-- ============================================================
-- 1. Connector Failure Tracking Columns on data_sources
-- ============================================================

ALTER TABLE public.data_sources
  ADD COLUMN IF NOT EXISTS consecutive_failures INT NOT NULL DEFAULT 0;

ALTER TABLE public.data_sources
  ADD COLUMN IF NOT EXISTS last_error TEXT;

ALTER TABLE public.data_sources
  ADD COLUMN IF NOT EXISTS last_alerted_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS data_sources_consecutive_failures_idx
  ON public.data_sources (consecutive_failures DESC);

-- ============================================================
-- 2. Moderation Review Columns on source_submissions
-- ============================================================

ALTER TABLE public.source_submissions
  ADD COLUMN IF NOT EXISTS reviewed_by TEXT;

ALTER TABLE public.source_submissions
  ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ;

ALTER TABLE public.source_submissions
  ADD COLUMN IF NOT EXISTS review_notes TEXT NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS source_submissions_status_created_idx
  ON public.source_submissions (status, created_at DESC);

-- ============================================================
-- 3. Connector Alerts Table (Public Read, Service Write)
-- ============================================================

CREATE TABLE IF NOT EXISTS public.connector_alerts (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  source_id TEXT NOT NULL REFERENCES public.data_sources(id) ON DELETE CASCADE,
  province_slug TEXT NOT NULL,
  consecutive_failures INT NOT NULL DEFAULT 0,
  last_error TEXT NOT NULL DEFAULT '',
  severity TEXT NOT NULL DEFAULT 'warning',
  status TEXT NOT NULL DEFAULT 'open',
  notified_channels TEXT[] NOT NULL DEFAULT '{}'::TEXT[],
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS connector_alerts_status_created_idx
  ON public.connector_alerts (status, created_at DESC);

CREATE INDEX IF NOT EXISTS connector_alerts_source_id_idx
  ON public.connector_alerts (source_id);

ALTER TABLE public.connector_alerts ENABLE ROW LEVEL SECURITY;

GRANT SELECT ON public.connector_alerts TO anon, authenticated;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'connector_alerts' AND policyname = 'connector_alerts_select_anon'
  ) THEN
    CREATE POLICY connector_alerts_select_anon ON public.connector_alerts FOR SELECT TO anon USING (true);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'connector_alerts' AND policyname = 'connector_alerts_select_auth'
  ) THEN
    CREATE POLICY connector_alerts_select_auth ON public.connector_alerts FOR SELECT TO authenticated USING (true);
  END IF;
END $$;

-- ============================================================
-- 4. Server-Side Exact Tabular Aggregation RPC
-- ============================================================

CREATE OR REPLACE FUNCTION public.aggregate_tabular_records(
  p_dataset_id TEXT,
  p_province TEXT DEFAULT NULL,
  p_query TEXT DEFAULT '',
  p_group_by TEXT DEFAULT NULL,
  p_metric_field TEXT DEFAULT NULL,
  p_agg TEXT DEFAULT 'sum',
  p_sort_order TEXT DEFAULT 'desc',
  p_limit INT DEFAULT 20
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_agg TEXT := lower(COALESCE(NULLIF(trim(p_agg), ''), 'sum'));
  v_sort TEXT := CASE WHEN lower(COALESCE(p_sort_order, 'desc')) = 'asc' THEN 'asc' ELSE 'desc' END;
  v_limit INT := GREATEST(1, LEAST(COALESCE(p_limit, 20), 100));
  v_query TEXT := trim(COALESCE(p_query, ''));
  v_group_by TEXT := NULLIF(trim(COALESCE(p_group_by, '')), '');
  v_metric TEXT := NULLIF(trim(COALESCE(p_metric_field, '')), '');
  v_province TEXT := NULLIF(trim(COALESCE(p_province, '')), '');
  v_total_rows BIGINT := 0;
  v_available_cols JSONB := '[]'::JSONB;
  v_overall JSONB := '{}'::JSONB;
  v_groups JSONB := '[]'::JSONB;
  v_total_groups BIGINT := 0;
BEGIN
  IF v_agg NOT IN ('sum', 'avg', 'min', 'max', 'count', 'distinct_count') THEN
    v_agg := 'sum';
  END IF;

  IF v_province = 'all' THEN
    v_province := NULL;
  END IF;

  WITH filtered AS (
    SELECT tr.record_data
    FROM public.tabular_records tr
    WHERE tr.dataset_id = p_dataset_id
      AND (v_province IS NULL OR tr.province_slug = v_province)
      AND (v_query = '' OR tr.row_text ILIKE '%' || v_query || '%')
  ),
  first_row AS (
    SELECT record_data FROM filtered LIMIT 1
  ),
  parsed AS (
    SELECT
      CASE
        WHEN v_group_by IS NOT NULL THEN COALESCE(NULLIF(trim(f.record_data ->> v_group_by), ''), 'ไม่ระบุ')
        ELSE NULL
      END AS grp_key,
      CASE
        WHEN v_metric IS NOT NULL THEN
          NULLIF(
            regexp_replace(
              replace(trim(COALESCE(f.record_data ->> v_metric, '')), ',', ''),
              '[^0-9.\-]',
              '',
              'g'
            ),
            ''
          )
        ELSE NULL
      END AS raw_num_str,
      CASE
        WHEN v_metric IS NOT NULL THEN NULLIF(trim(COALESCE(f.record_data ->> v_metric, '')), '')
        ELSE NULL
      END AS raw_val_str
    FROM filtered f
  ),
  numeric_parsed AS (
    SELECT
      grp_key,
      raw_val_str,
      CASE
        WHEN raw_num_str ~ '^-?[0-9]+(\.[0-9]+)?$' THEN raw_num_str::DOUBLE PRECISION
        ELSE NULL
      END AS num_val
    FROM parsed
  )
  SELECT
    count(*),
    COALESCE((SELECT jsonb_agg(k) FROM first_row, jsonb_object_keys(first_row.record_data) AS k), '[]'::JSONB),
    jsonb_build_object(
      'count', count(*),
      'numeric_count', count(num_val),
      'distinct_count', count(DISTINCT raw_val_str),
      'sum', CASE WHEN count(num_val) > 0 THEN round(sum(num_val)::numeric, 4)::DOUBLE PRECISION ELSE NULL END,
      'avg', CASE WHEN count(num_val) > 0 THEN round(avg(num_val)::numeric, 4)::DOUBLE PRECISION ELSE NULL END,
      'min', CASE WHEN count(num_val) > 0 THEN round(min(num_val)::numeric, 4)::DOUBLE PRECISION ELSE NULL END,
      'max', CASE WHEN count(num_val) > 0 THEN round(max(num_val)::numeric, 4)::DOUBLE PRECISION ELSE NULL END
    )
  INTO v_total_rows, v_available_cols, v_overall
  FROM numeric_parsed;

  IF v_group_by IS NOT NULL THEN
    WITH filtered AS (
      SELECT tr.record_data
      FROM public.tabular_records tr
      WHERE tr.dataset_id = p_dataset_id
        AND (v_province IS NULL OR tr.province_slug = v_province)
        AND (v_query = '' OR tr.row_text ILIKE '%' || v_query || '%')
    ),
    parsed AS (
      SELECT
        COALESCE(NULLIF(trim(f.record_data ->> v_group_by), ''), 'ไม่ระบุ') AS grp_key,
        CASE
          WHEN v_metric IS NOT NULL THEN NULLIF(trim(COALESCE(f.record_data ->> v_metric, '')), '')
          ELSE NULL
        END AS raw_val_str,
        CASE
          WHEN v_metric IS NOT NULL THEN
            NULLIF(
              regexp_replace(
                replace(trim(COALESCE(f.record_data ->> v_metric, '')), ',', ''),
                '[^0-9.\-]',
                '',
                'g'
              ),
              ''
            )
          ELSE NULL
        END AS raw_num_str
      FROM filtered f
    ),
    numeric_parsed AS (
      SELECT
        grp_key,
        raw_val_str,
        CASE
          WHEN raw_num_str ~ '^-?[0-9]+(\.[0-9]+)?$' THEN raw_num_str::DOUBLE PRECISION
          ELSE NULL
        END AS num_val
      FROM parsed
    ),
    grouped AS (
      SELECT
        grp_key,
        count(*) AS cnt,
        count(num_val) AS num_cnt,
        count(DISTINCT raw_val_str) AS dist_cnt,
        CASE WHEN count(num_val) > 0 THEN round(sum(num_val)::numeric, 4)::DOUBLE PRECISION ELSE NULL END AS s_val,
        CASE WHEN count(num_val) > 0 THEN round(avg(num_val)::numeric, 4)::DOUBLE PRECISION ELSE NULL END AS a_val,
        CASE WHEN count(num_val) > 0 THEN round(min(num_val)::numeric, 4)::DOUBLE PRECISION ELSE NULL END AS min_val,
        CASE WHEN count(num_val) > 0 THEN round(max(num_val)::numeric, 4)::DOUBLE PRECISION ELSE NULL END AS max_val
      FROM numeric_parsed
      GROUP BY grp_key
    ),
    valued AS (
      SELECT
        *,
        CASE v_agg
          WHEN 'sum' THEN COALESCE(s_val, 0)
          WHEN 'avg' THEN COALESCE(a_val, 0)
          WHEN 'min' THEN COALESCE(min_val, 0)
          WHEN 'max' THEN COALESCE(max_val, 0)
          WHEN 'distinct_count' THEN dist_cnt::DOUBLE PRECISION
          ELSE cnt::DOUBLE PRECISION
        END AS primary_val
      FROM grouped
    )
    SELECT
      (SELECT count(*) FROM valued),
      COALESCE(
        (
          SELECT jsonb_agg(item)
          FROM (
            SELECT jsonb_build_object(
              'key', v.grp_key,
              'value', v.primary_val,
              'count', v.cnt,
              'numeric_count', v.num_cnt,
              'distinct_count', v.dist_cnt,
              'sum', v.s_val,
              'avg', v.a_val,
              'min', v.min_val,
              'max', v.max_val
            ) AS item
            FROM valued v
            ORDER BY
              CASE WHEN v_sort = 'asc' THEN v.primary_val END ASC NULLS LAST,
              CASE WHEN v_sort = 'desc' THEN v.primary_val END DESC NULLS LAST,
              v.grp_key ASC
            LIMIT v_limit
          ) ranked
        ),
        '[]'::JSONB
      )
    INTO v_total_groups, v_groups;
  END IF;

  RETURN jsonb_build_object(
    'source', 'sql_rpc',
    'dataset_id', p_dataset_id,
    'province', COALESCE(v_province, 'all'),
    'query', v_query,
    'group_by', v_group_by,
    'metric_field', v_metric,
    'agg', v_agg,
    'sort_order', v_sort,
    'total_rows_scanned', v_total_rows,
    'matched_rows', v_total_rows,
    'available_columns', v_available_cols,
    'overall', v_overall,
    'total_groups', v_total_groups,
    'groups', v_groups
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.aggregate_tabular_records(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, INT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.aggregate_tabular_records(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, INT) TO anon, authenticated;
