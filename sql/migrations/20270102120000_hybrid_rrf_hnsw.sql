-- Phase 2: pgvector HNSW indexes, Hybrid RRF search RPC, and user AI chat sessions
-- Safe, additive migration preserving all existing RPC signatures and RLS policies.

CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA public;
CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public;

-- ============================================================
-- 1. HNSW Cosine Indexes for Fast Semantic Vector Search
-- ============================================================

CREATE INDEX IF NOT EXISTS datasets_embedding_hnsw_idx
  ON public.datasets
  USING hnsw (embedding public.vector_cosine_ops)
  WITH (m = 16, ef_construction = 64);

CREATE INDEX IF NOT EXISTS gov_news_embedding_hnsw_idx
  ON public.gov_news
  USING hnsw (embedding public.vector_cosine_ops)
  WITH (m = 16, ef_construction = 64);

-- ============================================================
-- 2. Upgrade search_gov_datasets RPC to Keyword + pgvector + RRF
--    Preserves the exact 17-column RETURNS TABLE signature.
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
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_q TEXT := trim(COALESCE(p_query, ''));
  v_prov TEXT := NULLIF(NULLIF(trim(COALESCE(p_province, '')), ''), 'all');
  v_cat TEXT := NULLIF(NULLIF(trim(COALESCE(p_category, '')), ''), 'all');
  v_lim INT := GREATEST(1, LEAST(COALESCE(p_limit, 20), 100));
  v_q_vec public.vector(256) := NULL;
BEGIN
  IF p_query_embedding IS NOT NULL AND length(trim(p_query_embedding)) > 2 THEN
    BEGIN
      v_q_vec := trim(p_query_embedding)::public.vector(256);
    EXCEPTION WHEN others THEN
      v_q_vec := NULL;
    END;
  END IF;

  IF v_q_vec IS NOT NULL THEN
    BEGIN
      PERFORM set_config('hnsw.ef_search', '64', true);
    EXCEPTION WHEN others THEN
      NULL;
    END;
  END IF;

  IF v_q = '' AND v_q_vec IS NULL THEN
    RETURN QUERY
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
      0.5::DOUBLE PRECISION AS score
    FROM public.datasets d
    WHERE (v_prov IS NULL OR d.province_slug = v_prov)
      AND (v_cat IS NULL OR d.category = v_cat)
    ORDER BY d.source_modified_at DESC NULLS LAST, d.updated_at DESC
    LIMIT v_lim;
    RETURN;
  END IF;

  RETURN QUERY
  WITH keyword_candidates AS (
    SELECT
      d.id,
      (
        (CASE WHEN v_q <> '' AND d.title ILIKE '%' || v_q || '%' THEN 0.55 ELSE 0.0 END) +
        (CASE WHEN v_q <> '' AND d.organization ILIKE '%' || v_q || '%' THEN 0.20 ELSE 0.0 END) +
        (CASE WHEN v_q <> '' AND d.description ILIKE '%' || v_q || '%' THEN 0.15 ELSE 0.0 END) +
        (CASE WHEN v_q <> '' AND d.search_text ILIKE '%' || v_q || '%' THEN 0.10 ELSE 0.0 END) +
        COALESCE(public.similarity(d.title, v_q), 0.0) * 0.25
      )::DOUBLE PRECISION AS kw_score
    FROM public.datasets d
    WHERE v_q <> ''
      AND (v_prov IS NULL OR d.province_slug = v_prov)
      AND (v_cat IS NULL OR d.category = v_cat)
      AND (
        d.title ILIKE '%' || v_q || '%'
        OR d.organization ILIKE '%' || v_q || '%'
        OR d.description ILIKE '%' || v_q || '%'
        OR d.search_text ILIKE '%' || v_q || '%'
      )
    ORDER BY kw_score DESC, d.source_modified_at DESC NULLS LAST, d.updated_at DESC
    LIMIT 80
  ),
  keyword_ranked AS (
    SELECT
      kc.id,
      ROW_NUMBER() OVER (ORDER BY kc.kw_score DESC, kc.id ASC) AS kw_rank
    FROM keyword_candidates kc
  ),
  vector_candidates AS (
    SELECT
      d.id,
      (1.0 - (d.embedding OPERATOR(public.<=>) v_q_vec))::DOUBLE PRECISION AS vec_sim
    FROM public.datasets d
    WHERE v_q_vec IS NOT NULL
      AND d.embedding IS NOT NULL
      AND (v_prov IS NULL OR d.province_slug = v_prov)
      AND (v_cat IS NULL OR d.category = v_cat)
    ORDER BY d.embedding OPERATOR(public.<=>) v_q_vec ASC
    LIMIT 80
  ),
  vector_ranked AS (
    SELECT
      vc.id,
      ROW_NUMBER() OVER (ORDER BY vc.vec_sim DESC, vc.id ASC) AS vec_rank
    FROM vector_candidates vc
    WHERE vc.vec_sim >= 0.15
  ),
  fused AS (
    SELECT
      COALESCE(k.id, v.id) AS id,
      (
        COALESCE(0.55 / (60.0 + k.kw_rank::DOUBLE PRECISION), 0.0) +
        COALESCE(0.45 / (60.0 + v.vec_rank::DOUBLE PRECISION), 0.0) +
        CASE
          WHEN k.kw_rank IS NOT NULL AND v.vec_rank IS NOT NULL THEN 0.005
          ELSE 0.0
        END
      ) * 61.0 AS rrf_score
    FROM keyword_ranked k
    FULL OUTER JOIN vector_ranked v ON v.id = k.id
  )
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
    round(f.rrf_score::numeric, 4)::DOUBLE PRECISION AS score
  FROM fused f
  JOIN public.datasets d ON d.id = f.id
  ORDER BY f.rrf_score DESC, d.source_modified_at DESC NULLS LAST, d.updated_at DESC
  LIMIT v_lim;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.search_gov_datasets(TEXT, TEXT, TEXT, TEXT, INT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.search_gov_datasets(TEXT, TEXT, TEXT, TEXT, INT) TO anon, authenticated;

-- ============================================================
-- 3. User-Owned Ask AI Chat History Sessions (Optional Cloud Sync)
-- ============================================================

CREATE TABLE IF NOT EXISTS public.user_ai_sessions (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id TEXT NOT NULL DEFAULT auth.uid(),
  session_id TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT 'บทสนทนาใหม่',
  province TEXT NOT NULL DEFAULT 'all',
  messages JSONB NOT NULL DEFAULT '[]'::JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, session_id)
);

CREATE INDEX IF NOT EXISTS user_ai_sessions_user_updated_idx
  ON public.user_ai_sessions (user_id, updated_at DESC);

ALTER TABLE public.user_ai_sessions ENABLE ROW LEVEL SECURITY;

GRANT SELECT, DELETE ON public.user_ai_sessions TO authenticated;
GRANT INSERT (session_id, title, province, messages) ON public.user_ai_sessions TO authenticated;
GRANT UPDATE (title, province, messages, updated_at) ON public.user_ai_sessions TO authenticated;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'user_ai_sessions' AND policyname = 'user_ai_sessions_select'
  ) THEN
    CREATE POLICY user_ai_sessions_select ON public.user_ai_sessions FOR SELECT TO authenticated
      USING ((select auth.uid()) = user_id);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'user_ai_sessions' AND policyname = 'user_ai_sessions_insert'
  ) THEN
    CREATE POLICY user_ai_sessions_insert ON public.user_ai_sessions FOR INSERT TO authenticated
      WITH CHECK ((select auth.uid()) = user_id AND length(trim(session_id)) > 0);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'user_ai_sessions' AND policyname = 'user_ai_sessions_update'
  ) THEN
    CREATE POLICY user_ai_sessions_update ON public.user_ai_sessions FOR UPDATE TO authenticated
      USING ((select auth.uid()) = user_id)
      WITH CHECK ((select auth.uid()) = user_id);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'user_ai_sessions' AND policyname = 'user_ai_sessions_delete'
  ) THEN
    CREATE POLICY user_ai_sessions_delete ON public.user_ai_sessions FOR DELETE TO authenticated
      USING ((select auth.uid()) = user_id);
  END IF;
END
$$;
