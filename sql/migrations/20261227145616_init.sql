-- Nan Open Government Data Hub (Thailand Pilot) - Initial Schema
-- Designed for single-province launch (Nan) and horizontal scale to all 77 provinces.

CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA public;
CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public;

-- PostgREST configuration: enable aggregates and sensible row cap
CREATE OR REPLACE FUNCTION postgrest.pre_config()
RETURNS void LANGUAGE sql AS $$
  SELECT set_config('pgrst.db_aggregates_enabled', 'true', true),
         set_config('pgrst.db_max_rows', '1000', true);
$$;

-- ============================================================
-- 1. Core Catalog & Registry Tables (Public Read, Backend Write)
-- ============================================================

CREATE TABLE public.provinces (
  slug TEXT PRIMARY KEY,
  code TEXT UNIQUE NOT NULL,
  name_th TEXT NOT NULL,
  name_en TEXT NOT NULL,
  region TEXT NOT NULL,
  gdcatalog_url TEXT,
  latitude DOUBLE PRECISION,
  longitude DOUBLE PRECISION,
  district_count INT NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE public.data_sources (
  id TEXT PRIMARY KEY,
  province_slug TEXT NOT NULL REFERENCES public.provinces(slug) ON DELETE CASCADE,
  name TEXT NOT NULL,
  agency TEXT NOT NULL DEFAULT '',
  source_type TEXT NOT NULL,
  base_url TEXT NOT NULL,
  sync_interval_minutes INT NOT NULL DEFAULT 360,
  is_enabled BOOLEAN NOT NULL DEFAULT true,
  last_synced_at TIMESTAMPTZ,
  last_status TEXT NOT NULL DEFAULT 'pending',
  record_count INT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX data_sources_province_slug_idx ON public.data_sources (province_slug);
CREATE INDEX data_sources_source_type_idx ON public.data_sources (source_type);

CREATE TABLE public.datasets (
  id TEXT PRIMARY KEY,
  external_id TEXT NOT NULL,
  province_slug TEXT NOT NULL REFERENCES public.provinces(slug) ON DELETE CASCADE,
  source_id TEXT NOT NULL REFERENCES public.data_sources(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  organization TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'general',
  tags TEXT[] NOT NULL DEFAULT '{}'::TEXT[],
  formats TEXT[] NOT NULL DEFAULT '{}'::TEXT[],
  license TEXT NOT NULL DEFAULT '',
  update_frequency TEXT NOT NULL DEFAULT '',
  source_url TEXT NOT NULL DEFAULT '',
  source_created_at TIMESTAMPTZ,
  source_modified_at TIMESTAMPTZ,
  content_hash TEXT NOT NULL,
  search_text TEXT NOT NULL DEFAULT '',
  embedding public.vector(256),
  raw_metadata JSONB NOT NULL DEFAULT '{}'::JSONB,
  fetched_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX datasets_province_slug_idx ON public.datasets (province_slug);
CREATE INDEX datasets_source_id_idx ON public.datasets (source_id);
CREATE INDEX datasets_category_idx ON public.datasets (category);
CREATE INDEX datasets_organization_idx ON public.datasets (organization);
CREATE INDEX datasets_source_modified_at_idx ON public.datasets (source_modified_at DESC NULLS LAST);
CREATE INDEX datasets_search_text_trgm_idx ON public.datasets USING gin (search_text public.gin_trgm_ops);
CREATE INDEX datasets_formats_gin_idx ON public.datasets USING gin (formats);

CREATE TABLE public.dataset_resources (
  id TEXT PRIMARY KEY,
  dataset_id TEXT NOT NULL REFERENCES public.datasets(id) ON DELETE CASCADE,
  name TEXT NOT NULL DEFAULT '',
  format TEXT NOT NULL DEFAULT '',
  url TEXT NOT NULL DEFAULT '',
  size_bytes BIGINT,
  mimetype TEXT NOT NULL DEFAULT '',
  last_modified TIMESTAMPTZ,
  row_count INT,
  columns JSONB NOT NULL DEFAULT '[]'::JSONB,
  extracted_text TEXT NOT NULL DEFAULT '',
  content_hash TEXT NOT NULL DEFAULT '',
  hydrated_at TIMESTAMPTZ
);

CREATE INDEX dataset_resources_dataset_id_idx ON public.dataset_resources (dataset_id);
CREATE INDEX dataset_resources_format_idx ON public.dataset_resources (format);

CREATE TABLE public.tabular_records (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  dataset_id TEXT NOT NULL REFERENCES public.datasets(id) ON DELETE CASCADE,
  resource_id TEXT NOT NULL REFERENCES public.dataset_resources(id) ON DELETE CASCADE,
  province_slug TEXT NOT NULL REFERENCES public.provinces(slug) ON DELETE CASCADE,
  row_index INT NOT NULL,
  record_data JSONB NOT NULL,
  row_text TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX tabular_records_dataset_id_idx ON public.tabular_records (dataset_id, row_index);
CREATE INDEX tabular_records_resource_id_idx ON public.tabular_records (resource_id);
CREATE INDEX tabular_records_province_slug_idx ON public.tabular_records (province_slug);
CREATE INDEX tabular_records_row_text_trgm_idx ON public.tabular_records USING gin (row_text public.gin_trgm_ops);

CREATE TABLE public.env_readings (
  id TEXT PRIMARY KEY,
  province_slug TEXT NOT NULL REFERENCES public.provinces(slug) ON DELETE CASCADE,
  source_id TEXT NOT NULL REFERENCES public.data_sources(id) ON DELETE CASCADE,
  metric_type TEXT NOT NULL,
  station_id TEXT NOT NULL,
  station_name TEXT NOT NULL,
  district TEXT NOT NULL DEFAULT '',
  latitude DOUBLE PRECISION,
  longitude DOUBLE PRECISION,
  primary_value DOUBLE PRECISION,
  primary_unit TEXT NOT NULL DEFAULT '',
  status_label TEXT NOT NULL DEFAULT '',
  metrics JSONB NOT NULL DEFAULT '{}'::JSONB,
  observed_at TIMESTAMPTZ,
  fetched_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX env_readings_province_metric_idx ON public.env_readings (province_slug, metric_type);
CREATE INDEX env_readings_source_id_idx ON public.env_readings (source_id);
CREATE INDEX env_readings_observed_at_idx ON public.env_readings (observed_at DESC NULLS LAST);

CREATE TABLE public.gov_news (
  id TEXT PRIMARY KEY,
  province_slug TEXT NOT NULL REFERENCES public.provinces(slug) ON DELETE CASCADE,
  source_id TEXT NOT NULL REFERENCES public.data_sources(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  url TEXT NOT NULL,
  agency TEXT NOT NULL DEFAULT '',
  published_at TIMESTAMPTZ,
  tags TEXT[] NOT NULL DEFAULT '{}'::TEXT[],
  embedding public.vector(256),
  fetched_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX gov_news_province_slug_idx ON public.gov_news (province_slug);
CREATE INDEX gov_news_source_id_idx ON public.gov_news (source_id);
CREATE INDEX gov_news_published_at_idx ON public.gov_news (published_at DESC NULLS LAST);
CREATE INDEX gov_news_title_trgm_idx ON public.gov_news USING gin (title public.gin_trgm_ops);

CREATE TABLE public.sync_runs (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  province_slug TEXT NOT NULL REFERENCES public.provinces(slug) ON DELETE CASCADE,
  source_id TEXT REFERENCES public.data_sources(id) ON DELETE SET NULL,
  trigger_type TEXT NOT NULL DEFAULT 'manual',
  status TEXT NOT NULL DEFAULT 'running',
  items_checked INT NOT NULL DEFAULT 0,
  items_inserted INT NOT NULL DEFAULT 0,
  items_updated INT NOT NULL DEFAULT 0,
  items_skipped INT NOT NULL DEFAULT 0,
  error_message TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ
);

CREATE INDEX sync_runs_province_started_idx ON public.sync_runs (province_slug, started_at DESC);
CREATE INDEX sync_runs_source_id_idx ON public.sync_runs (source_id);

-- ============================================================
-- 2. User-Owned Tables (Authenticated Owners Only via RLS)
-- ============================================================

CREATE TABLE public.user_bookmarks (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id TEXT NOT NULL DEFAULT auth.uid(),
  dataset_id TEXT NOT NULL REFERENCES public.datasets(id) ON DELETE CASCADE,
  note TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, dataset_id)
);

CREATE INDEX user_bookmarks_user_id_idx ON public.user_bookmarks (user_id);
CREATE INDEX user_bookmarks_dataset_id_idx ON public.user_bookmarks (dataset_id);

CREATE TABLE public.source_submissions (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id TEXT NOT NULL DEFAULT auth.uid(),
  province_slug TEXT NOT NULL DEFAULT 'nan',
  title TEXT NOT NULL,
  agency TEXT NOT NULL DEFAULT '',
  url TEXT NOT NULL,
  source_type TEXT NOT NULL DEFAULT 'web_portal',
  notes TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX source_submissions_user_id_idx ON public.source_submissions (user_id);
CREATE INDEX source_submissions_province_idx ON public.source_submissions (province_slug);

-- ============================================================
-- 3. Row-Level Security & Least-Privilege Grants
-- ============================================================

ALTER TABLE public.provinces ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.data_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.datasets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dataset_resources ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tabular_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.env_readings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.gov_news ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sync_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_bookmarks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.source_submissions ENABLE ROW LEVEL SECURITY;

-- Public read grants for catalog tables (no anon/authenticated writes)
GRANT SELECT ON public.provinces TO anon, authenticated;
GRANT SELECT ON public.data_sources TO anon, authenticated;
GRANT SELECT ON public.datasets TO anon, authenticated;
GRANT SELECT ON public.dataset_resources TO anon, authenticated;
GRANT SELECT ON public.tabular_records TO anon, authenticated;
GRANT SELECT ON public.env_readings TO anon, authenticated;
GRANT SELECT ON public.gov_news TO anon, authenticated;
GRANT SELECT ON public.sync_runs TO anon, authenticated;

-- Explicit separate SELECT policies per role (anon & authenticated)
CREATE POLICY provinces_select_anon ON public.provinces FOR SELECT TO anon USING (true);
CREATE POLICY provinces_select_auth ON public.provinces FOR SELECT TO authenticated USING (true);

CREATE POLICY data_sources_select_anon ON public.data_sources FOR SELECT TO anon USING (true);
CREATE POLICY data_sources_select_auth ON public.data_sources FOR SELECT TO authenticated USING (true);

CREATE POLICY datasets_select_anon ON public.datasets FOR SELECT TO anon USING (true);
CREATE POLICY datasets_select_auth ON public.datasets FOR SELECT TO authenticated USING (true);

CREATE POLICY dataset_resources_select_anon ON public.dataset_resources FOR SELECT TO anon USING (true);
CREATE POLICY dataset_resources_select_auth ON public.dataset_resources FOR SELECT TO authenticated USING (true);

CREATE POLICY tabular_records_select_anon ON public.tabular_records FOR SELECT TO anon USING (true);
CREATE POLICY tabular_records_select_auth ON public.tabular_records FOR SELECT TO authenticated USING (true);

CREATE POLICY env_readings_select_anon ON public.env_readings FOR SELECT TO anon USING (true);
CREATE POLICY env_readings_select_auth ON public.env_readings FOR SELECT TO authenticated USING (true);

CREATE POLICY gov_news_select_anon ON public.gov_news FOR SELECT TO anon USING (true);
CREATE POLICY gov_news_select_auth ON public.gov_news FOR SELECT TO authenticated USING (true);

CREATE POLICY sync_runs_select_anon ON public.sync_runs FOR SELECT TO anon USING (true);
CREATE POLICY sync_runs_select_auth ON public.sync_runs FOR SELECT TO authenticated USING (true);

-- User bookmarks: owner-scoped CRUD (user_id omitted from INSERT grant so default auth.uid() applies)
GRANT SELECT, DELETE ON public.user_bookmarks TO authenticated;
GRANT INSERT (dataset_id, note), UPDATE (note) ON public.user_bookmarks TO authenticated;

CREATE POLICY user_bookmarks_select ON public.user_bookmarks FOR SELECT TO authenticated
  USING ((select auth.uid()) = user_id);
CREATE POLICY user_bookmarks_insert ON public.user_bookmarks FOR INSERT TO authenticated
  WITH CHECK ((select auth.uid()) = user_id AND length(trim(dataset_id)) > 0);
CREATE POLICY user_bookmarks_update ON public.user_bookmarks FOR UPDATE TO authenticated
  USING ((select auth.uid()) = user_id)
  WITH CHECK ((select auth.uid()) = user_id);
CREATE POLICY user_bookmarks_delete ON public.user_bookmarks FOR DELETE TO authenticated
  USING ((select auth.uid()) = user_id);

-- Source submissions: authenticated users submit & manage their own suggestions
GRANT SELECT, DELETE ON public.source_submissions TO authenticated;
GRANT INSERT (province_slug, title, agency, url, source_type, notes) ON public.source_submissions TO authenticated;

CREATE POLICY source_submissions_select ON public.source_submissions FOR SELECT TO authenticated
  USING ((select auth.uid()) = user_id);
CREATE POLICY source_submissions_insert ON public.source_submissions FOR INSERT TO authenticated
  WITH CHECK (
    (select auth.uid()) = user_id
    AND length(trim(title)) >= 2
    AND length(trim(url)) >= 8
  );
CREATE POLICY source_submissions_delete ON public.source_submissions FOR DELETE TO authenticated
  USING ((select auth.uid()) = user_id);

-- ============================================================
-- 4. Hybrid Search & Hub Telemetry RPC Functions
-- ============================================================

CREATE OR REPLACE FUNCTION public.search_gov_datasets(
  p_query TEXT DEFAULT '',
  p_query_embedding TEXT DEFAULT NULL,
  p_province TEXT DEFAULT NULL,
  p_category TEXT DEFAULT NULL,
  p_limit INT DEFAULT 20
)
RETURNS TABLE (
  id TEXT,
  external_id TEXT,
  province_slug TEXT,
  source_id TEXT,
  title TEXT,
  description TEXT,
  organization TEXT,
  category TEXT,
  tags TEXT[],
  formats TEXT[],
  license TEXT,
  update_frequency TEXT,
  source_url TEXT,
  source_modified_at TIMESTAMPTZ,
  fetched_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ,
  score DOUBLE PRECISION
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  WITH params AS (
    SELECT
      trim(COALESCE(p_query, '')) AS q,
      CASE
        WHEN p_query_embedding IS NOT NULL AND length(trim(p_query_embedding)) > 2
          THEN p_query_embedding::public.vector(256)
        ELSE NULL::public.vector(256)
      END AS q_vec,
      GREATEST(1, LEAST(COALESCE(p_limit, 20), 100)) AS lim
  ),
  scored AS (
    SELECT
      d.id,
      d.external_id,
      d.province_slug,
      d.source_id,
      d.title,
      d.description,
      d.organization,
      d.category,
      d.tags,
      d.formats,
      d.license,
      d.update_frequency,
      d.source_url,
      d.source_modified_at,
      d.fetched_at,
      d.updated_at,
      (
        CASE
          WHEN p.q = '' THEN 0.5
          ELSE
            (CASE WHEN d.title ILIKE '%' || p.q || '%' THEN 0.55 ELSE 0.0 END) +
            (CASE WHEN d.organization ILIKE '%' || p.q || '%' THEN 0.20 ELSE 0.0 END) +
            (CASE WHEN d.description ILIKE '%' || p.q || '%' THEN 0.15 ELSE 0.0 END) +
            (CASE WHEN d.search_text ILIKE '%' || p.q || '%' THEN 0.10 ELSE 0.0 END) +
            COALESCE(public.similarity(d.title, p.q), 0.0) * 0.25
        END
        +
        CASE
          WHEN p.q_vec IS NOT NULL AND d.embedding IS NOT NULL
            THEN GREATEST(0.0, 1.0 - (d.embedding OPERATOR(public.<=>) p.q_vec)) * 0.45
          ELSE 0.0
        END
      )::DOUBLE PRECISION AS score
    FROM public.datasets d
    CROSS JOIN params p
    WHERE (p_province IS NULL OR p_province = '' OR p_province = 'all' OR d.province_slug = p_province)
      AND (p_category IS NULL OR p_category = '' OR p_category = 'all' OR d.category = p_category)
      AND (
        p.q = ''
        OR d.title ILIKE '%' || p.q || '%'
        OR d.description ILIKE '%' || p.q || '%'
        OR d.organization ILIKE '%' || p.q || '%'
        OR d.search_text ILIKE '%' || p.q || '%'
        OR (p.q_vec IS NOT NULL AND d.embedding IS NOT NULL AND (1.0 - (d.embedding OPERATOR(public.<=>) p.q_vec)) > 0.22)
      )
  )
  SELECT
    s.id,
    s.external_id,
    s.province_slug,
    s.source_id,
    s.title,
    s.description,
    s.organization,
    s.category,
    s.tags,
    s.formats,
    s.license,
    s.update_frequency,
    s.source_url,
    s.source_modified_at,
    s.fetched_at,
    s.updated_at,
    round(s.score::numeric, 4)::DOUBLE PRECISION AS score
  FROM scored s
  ORDER BY s.score DESC, s.source_modified_at DESC NULLS LAST, s.updated_at DESC
  LIMIT (SELECT lim FROM params);
$$;

REVOKE EXECUTE ON FUNCTION public.search_gov_datasets(TEXT, TEXT, TEXT, TEXT, INT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.search_gov_datasets(TEXT, TEXT, TEXT, TEXT, INT) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.search_tabular_records(
  p_query TEXT DEFAULT '',
  p_dataset_id TEXT DEFAULT NULL,
  p_province TEXT DEFAULT NULL,
  p_limit INT DEFAULT 50
)
RETURNS TABLE (
  id BIGINT,
  dataset_id TEXT,
  resource_id TEXT,
  province_slug TEXT,
  row_index INT,
  record_data JSONB,
  row_text TEXT,
  created_at TIMESTAMPTZ
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT
    tr.id,
    tr.dataset_id,
    tr.resource_id,
    tr.province_slug,
    tr.row_index,
    tr.record_data,
    tr.row_text,
    tr.created_at
  FROM public.tabular_records tr
  WHERE (p_dataset_id IS NULL OR p_dataset_id = '' OR tr.dataset_id = p_dataset_id)
    AND (p_province IS NULL OR p_province = '' OR p_province = 'all' OR tr.province_slug = p_province)
    AND (
      trim(COALESCE(p_query, '')) = ''
      OR tr.row_text ILIKE '%' || trim(p_query) || '%'
    )
  ORDER BY tr.dataset_id, tr.row_index ASC
  LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 50), 200));
$$;

REVOKE EXECUTE ON FUNCTION public.search_tabular_records(TEXT, TEXT, TEXT, INT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.search_tabular_records(TEXT, TEXT, TEXT, INT) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_hub_stats(p_province TEXT DEFAULT NULL)
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'province', COALESCE(NULLIF(p_province, ''), 'all'),
    'provinces_total', (SELECT count(*) FROM public.provinces),
    'provinces_active', (SELECT count(*) FROM public.provinces WHERE is_active = true),
    'sources_count', (
      SELECT count(*) FROM public.data_sources
      WHERE p_province IS NULL OR p_province = '' OR p_province = 'all' OR province_slug = p_province
    ),
    'datasets_count', (
      SELECT count(*) FROM public.datasets
      WHERE p_province IS NULL OR p_province = '' OR p_province = 'all' OR province_slug = p_province
    ),
    'resources_count', (
      SELECT count(*) FROM public.dataset_resources dr
      JOIN public.datasets d ON d.id = dr.dataset_id
      WHERE p_province IS NULL OR p_province = '' OR p_province = 'all' OR d.province_slug = p_province
    ),
    'tabular_records_count', (
      SELECT count(*) FROM public.tabular_records
      WHERE p_province IS NULL OR p_province = '' OR p_province = 'all' OR province_slug = p_province
    ),
    'env_readings_count', (
      SELECT count(*) FROM public.env_readings
      WHERE p_province IS NULL OR p_province = '' OR p_province = 'all' OR province_slug = p_province
    ),
    'news_count', (
      SELECT count(*) FROM public.gov_news
      WHERE p_province IS NULL OR p_province = '' OR p_province = 'all' OR province_slug = p_province
    ),
    'last_synced_at', (
      SELECT max(finished_at) FROM public.sync_runs
      WHERE status = 'completed'
        AND (p_province IS NULL OR p_province = '' OR p_province = 'all' OR province_slug = p_province)
    )
  );
$$;

REVOKE EXECUTE ON FUNCTION public.get_hub_stats(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_hub_stats(TEXT) TO anon, authenticated;
