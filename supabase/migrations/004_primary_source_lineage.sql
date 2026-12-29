-- ============================================================================
-- Sidaegyeong — Migration 004: Private Primary-Source Storage, Artifact &
-- Text-Unit Lineage, Chunk Origin Classification, Hybrid Lexical Search, and
-- Version-Scoped Revocation.
--
-- Preserves all existing tables, rows, RLS deny-by-default rules, and service
-- role separation. Browser roles (PUBLIC, anon, authenticated) have ZERO
-- access to tables, RPCs, or the private `primary-sources` storage bucket.
-- ============================================================================

-- 1. Private Storage bucket for verified original primary-source files
INSERT INTO storage.buckets (id, name, public)
VALUES ('primary-sources', 'primary-sources', false)
ON CONFLICT (id) DO UPDATE SET public = false;

-- 2. source_artifacts: Versioned stored original file / source record lineage
CREATE TABLE IF NOT EXISTS public.source_artifacts (
  artifact_id TEXT PRIMARY KEY
    CHECK (artifact_id ~ '^art_[a-z0-9_]+$'),
  source_id TEXT NOT NULL REFERENCES public.rag_sources (source_id) ON DELETE CASCADE,
  artifact_version TEXT NOT NULL DEFAULT 'v1'
    CHECK (artifact_version ~ '^v[0-9]+([a-z0-9_.-]*)$'),
  storage_bucket TEXT NOT NULL DEFAULT 'primary-sources',
  storage_object_key TEXT NOT NULL UNIQUE,
  mime_type TEXT NOT NULL,
  byte_size BIGINT NOT NULL CHECK (byte_size > 0),
  content_sha256 TEXT NOT NULL CHECK (content_sha256 ~ '^[0-9a-f]{64}$'),
  edition_label TEXT,
  catalog_id TEXT,
  archive_name TEXT NOT NULL,
  public_url TEXT,
  rights_storage_ok BOOLEAN NOT NULL DEFAULT false,
  rights_ocr_ok BOOLEAN NOT NULL DEFAULT false,
  rights_index_ok BOOLEAN NOT NULL DEFAULT false,
  rights_model_ok BOOLEAN NOT NULL DEFAULT false,
  rights_excerpt_ok BOOLEAN NOT NULL DEFAULT false,
  rights_original_public_ok BOOLEAN NOT NULL DEFAULT false,
  rights_basis TEXT NOT NULL,
  review_status TEXT NOT NULL DEFAULT 'pending_review'
    CHECK (review_status IN ('approved', 'pending_review', 'rejected')),
  export_batch_id TEXT,
  revoked_at TIMESTAMPTZ,
  revoked_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (source_id, artifact_version)
);

CREATE INDEX IF NOT EXISTS idx_source_artifacts_source
  ON public.source_artifacts (source_id, artifact_version);
CREATE INDEX IF NOT EXISTS idx_source_artifacts_sha256
  ON public.source_artifacts (content_sha256);

-- 3. source_text_units: Page / article / column / paragraph transcription units
-- Char offsets use strict half-open [char_start, char_end) indexing into verified_text.
CREATE TABLE IF NOT EXISTS public.source_text_units (
  unit_id TEXT PRIMARY KEY
    CHECK (unit_id ~ '^unit_[a-z0-9_]+$'),
  artifact_id TEXT NOT NULL REFERENCES public.source_artifacts (artifact_id) ON DELETE CASCADE,
  source_id TEXT NOT NULL REFERENCES public.rag_sources (source_id) ON DELETE CASCADE,
  artifact_version TEXT NOT NULL DEFAULT 'v1',
  page_label TEXT NOT NULL,
  pdf_page_no INTEGER,
  article_title TEXT NOT NULL,
  section_column TEXT,
  paragraph_no INTEGER NOT NULL DEFAULT 1 CHECK (paragraph_no >= 1),
  bbox_json JSONB,
  raw_text TEXT NOT NULL,
  ocr_draft TEXT,
  verified_text TEXT NOT NULL,
  search_text TEXT NOT NULL,
  transcription_coverage TEXT NOT NULL DEFAULT 'partial'
    CHECK (transcription_coverage IN ('full', 'partial')),
  char_start INTEGER NOT NULL DEFAULT 0 CHECK (char_start >= 0),
  char_end INTEGER NOT NULL CHECK (char_end > char_start),
  unit_sha256 TEXT NOT NULL CHECK (unit_sha256 ~ '^[0-9a-f]{64}$'),
  review_status TEXT NOT NULL DEFAULT 'pending_review'
    CHECK (review_status IN ('approved', 'pending_review', 'rejected')),
  export_batch_id TEXT,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (char_end <= char_length(verified_text))
);

CREATE INDEX IF NOT EXISTS idx_source_text_units_artifact
  ON public.source_text_units (artifact_id, page_label, paragraph_no);
CREATE INDEX IF NOT EXISTS idx_source_text_units_source_version
  ON public.source_text_units (source_id, artifact_version)
  WHERE revoked_at IS NULL;

-- 4. Add explicit lineage & origin classification columns to rag_chunks & claim_evidence
ALTER TABLE public.rag_chunks
  ADD COLUMN IF NOT EXISTS artifact_id TEXT REFERENCES public.source_artifacts (artifact_id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS artifact_version TEXT,
  ADD COLUMN IF NOT EXISTS unit_id TEXT REFERENCES public.source_text_units (unit_id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS chunk_origin_kind TEXT NOT NULL DEFAULT 'unverified_legacy'
    CHECK (chunk_origin_kind IN ('primary_text', 'biblio_caption', 'claim_summary', 'unverified_legacy')),
  ADD COLUMN IF NOT EXISTS char_start INTEGER,
  ADD COLUMN IF NOT EXISTS char_end INTEGER,
  ADD COLUMN IF NOT EXISTS chunker_version TEXT NOT NULL DEFAULT 'v1',
  ADD COLUMN IF NOT EXISTS search_text TEXT;

-- Classify existing legacy chunks honestly without falsely labeling any as primary_text.
UPDATE public.rag_chunks
SET chunk_origin_kind = CASE
  WHEN chunk_type = 'biblio_caption' THEN 'biblio_caption'
  WHEN chunk_type = 'claim_summary' THEN 'claim_summary'
  ELSE 'unverified_legacy'
END
WHERE artifact_id IS NULL
  AND chunk_origin_kind = 'unverified_legacy';

CREATE INDEX IF NOT EXISTS idx_rag_chunks_origin_kind
  ON public.rag_chunks (chunk_origin_kind)
  WHERE is_active = true;
CREATE INDEX IF NOT EXISTS idx_rag_chunks_source_version
  ON public.rag_chunks (source_id, artifact_version)
  WHERE is_active = true;

ALTER TABLE public.claim_evidence
  ADD COLUMN IF NOT EXISTS artifact_version TEXT,
  ADD COLUMN IF NOT EXISTS unit_id TEXT REFERENCES public.source_text_units (unit_id) ON DELETE SET NULL;

-- 5. Strict RLS & role isolation on new tables
ALTER TABLE public.source_artifacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.source_text_units ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE
  public.source_artifacts,
  public.source_text_units
FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE ON TABLE
  public.source_artifacts,
  public.source_text_units
TO service_role;

-- 6. Upgrade match_rag_chunks RPC to enforce artifact/unit non-revocation & return lineage
DROP FUNCTION IF EXISTS public.match_rag_chunks(VECTOR(768), TEXT, FLOAT, INT, TEXT, TEXT[]);

CREATE OR REPLACE FUNCTION public.match_rag_chunks(
  p_query_embedding VECTOR(768),
  p_entity_id TEXT DEFAULT NULL,
  p_match_threshold FLOAT DEFAULT 0.72,
  p_match_count INT DEFAULT 6,
  p_embedding_model TEXT DEFAULT 'gemini-embedding-001',
  p_allowed_entity_ids TEXT[] DEFAULT NULL
)
RETURNS TABLE (
  chunk_id TEXT,
  source_id TEXT,
  entity_ids TEXT[],
  claim_ids TEXT[],
  chunk_type TEXT,
  chunk_origin_kind TEXT,
  artifact_id TEXT,
  artifact_version TEXT,
  unit_id TEXT,
  char_start INTEGER,
  char_end INTEGER,
  edition_label TEXT,
  catalog_id TEXT,
  page_label TEXT,
  article_title TEXT,
  section_column TEXT,
  paragraph_no INTEGER,
  content TEXT,
  locator_json JSONB,
  archive_name TEXT,
  source_title TEXT,
  year_label TEXT,
  credit_line TEXT,
  public_url TEXT,
  similarity FLOAT
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, extensions
AS $$
  SELECT
    c.chunk_id,
    c.source_id,
    c.entity_ids,
    c.claim_ids,
    c.chunk_type,
    c.chunk_origin_kind,
    c.artifact_id,
    c.artifact_version,
    c.unit_id,
    c.char_start,
    c.char_end,
    a.edition_label,
    COALESCE(a.catalog_id, s.catalog_id) AS catalog_id,
    u.page_label,
    u.article_title,
    u.section_column,
    u.paragraph_no,
    c.content,
    c.locator_json,
    s.archive_name,
    s.title AS source_title,
    s.year_label,
    s.credit_line,
    s.public_url,
    (1 - (c.embedding <=> p_query_embedding))::FLOAT AS similarity
  FROM public.rag_chunks c
  JOIN public.rag_sources s ON s.source_id = c.source_id
  LEFT JOIN public.source_artifacts a ON a.artifact_id = c.artifact_id
  LEFT JOIN public.source_text_units u ON u.unit_id = c.unit_id
  WHERE c.is_active = true
    AND c.embedding IS NOT NULL
    AND c.embedding_model = p_embedding_model
    AND s.review_status = 'approved'
    AND s.publish_ok = true
    AND s.model_ok = true
    AND s.use_in_rag = true
    AND s.revoked_at IS NULL
    AND (
      c.artifact_id IS NULL
      OR (
        a.artifact_id IS NOT NULL
        AND a.review_status = 'approved'
        AND a.rights_index_ok = true
        AND a.rights_model_ok = true
        AND a.revoked_at IS NULL
      )
    )
    AND (
      c.unit_id IS NULL
      OR (
        u.unit_id IS NOT NULL
        AND u.review_status = 'approved'
        AND u.revoked_at IS NULL
      )
    )
    AND (
      (p_allowed_entity_ids IS NOT NULL AND c.entity_ids && p_allowed_entity_ids)
      OR (p_allowed_entity_ids IS NULL AND p_entity_id IS NOT NULL AND p_entity_id = ANY(c.entity_ids))
      OR (p_allowed_entity_ids IS NULL AND p_entity_id IS NULL)
    )
    AND (1 - (c.embedding <=> p_query_embedding)) >= p_match_threshold
  ORDER BY
    CASE WHEN c.chunk_origin_kind = 'primary_text' THEN 0 ELSE 1 END,
    similarity DESC
  LIMIT p_match_count;
$$;

REVOKE ALL ON FUNCTION public.match_rag_chunks(VECTOR(768), TEXT, FLOAT, INT, TEXT, TEXT[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.match_rag_chunks(VECTOR(768), TEXT, FLOAT, INT, TEXT, TEXT[]) TO service_role;

-- 7. Hybrid lexical RPC for exact proper nouns, Hanja, old orthography, numbers & catalog IDs
CREATE OR REPLACE FUNCTION public.search_rag_chunks_lexical(
  p_terms TEXT[],
  p_entity_id TEXT DEFAULT NULL,
  p_allowed_entity_ids TEXT[] DEFAULT NULL,
  p_match_count INT DEFAULT 6
)
RETURNS TABLE (
  chunk_id TEXT,
  source_id TEXT,
  entity_ids TEXT[],
  claim_ids TEXT[],
  chunk_type TEXT,
  chunk_origin_kind TEXT,
  artifact_id TEXT,
  artifact_version TEXT,
  unit_id TEXT,
  char_start INTEGER,
  char_end INTEGER,
  edition_label TEXT,
  catalog_id TEXT,
  page_label TEXT,
  article_title TEXT,
  section_column TEXT,
  paragraph_no INTEGER,
  content TEXT,
  locator_json JSONB,
  archive_name TEXT,
  source_title TEXT,
  year_label TEXT,
  credit_line TEXT,
  public_url TEXT,
  similarity FLOAT
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, extensions
AS $$
  WITH scored AS (
    SELECT
      c.chunk_id,
      c.source_id,
      c.entity_ids,
      c.claim_ids,
      c.chunk_type,
      c.chunk_origin_kind,
      c.artifact_id,
      c.artifact_version,
      c.unit_id,
      c.char_start,
      c.char_end,
      a.edition_label,
      COALESCE(a.catalog_id, s.catalog_id) AS catalog_id,
      u.page_label,
      u.article_title,
      u.section_column,
      u.paragraph_no,
      c.content,
      c.locator_json,
      s.archive_name,
      s.title AS source_title,
      s.year_label,
      s.credit_line,
      s.public_url,
      (
        SELECT count(*)::FLOAT
        FROM unnest(p_terms) AS t(term)
        WHERE length(trim(t.term)) >= 2
          AND (
            c.content ILIKE '%' || trim(t.term) || '%'
            OR COALESCE(c.search_text, '') ILIKE '%' || trim(t.term) || '%'
            OR COALESCE(u.search_text, '') ILIKE '%' || trim(t.term) || '%'
            OR COALESCE(u.article_title, '') ILIKE '%' || trim(t.term) || '%'
            OR COALESCE(a.catalog_id, s.catalog_id, '') ILIKE '%' || trim(t.term) || '%'
          )
      ) AS matched_terms
    FROM public.rag_chunks c
    JOIN public.rag_sources s ON s.source_id = c.source_id
    LEFT JOIN public.source_artifacts a ON a.artifact_id = c.artifact_id
    LEFT JOIN public.source_text_units u ON u.unit_id = c.unit_id
    WHERE c.is_active = true
      AND s.review_status = 'approved'
      AND s.publish_ok = true
      AND s.model_ok = true
      AND s.use_in_rag = true
      AND s.revoked_at IS NULL
      AND (
        c.artifact_id IS NULL
        OR (
          a.artifact_id IS NOT NULL
          AND a.review_status = 'approved'
          AND a.rights_index_ok = true
          AND a.rights_model_ok = true
          AND a.revoked_at IS NULL
        )
      )
      AND (
        c.unit_id IS NULL
        OR (
          u.unit_id IS NOT NULL
          AND u.review_status = 'approved'
          AND u.revoked_at IS NULL
        )
      )
      AND (
        (p_allowed_entity_ids IS NOT NULL AND c.entity_ids && p_allowed_entity_ids)
        OR (p_allowed_entity_ids IS NULL AND p_entity_id IS NOT NULL AND p_entity_id = ANY(c.entity_ids))
        OR (p_allowed_entity_ids IS NULL AND p_entity_id IS NULL)
      )
  )
  SELECT
    chunk_id,
    source_id,
    entity_ids,
    claim_ids,
    chunk_type,
    chunk_origin_kind,
    artifact_id,
    artifact_version,
    unit_id,
    char_start,
    char_end,
    edition_label,
    catalog_id,
    page_label,
    article_title,
    section_column,
    paragraph_no,
    content,
    locator_json,
    archive_name,
    source_title,
    year_label,
    credit_line,
    public_url,
    LEAST(0.99, 0.55 + (matched_terms * 0.12))::FLOAT AS similarity
  FROM scored
  WHERE matched_terms > 0
  ORDER BY
    CASE WHEN chunk_origin_kind = 'primary_text' THEN 0 ELSE 1 END,
    matched_terms DESC,
    chunk_id ASC
  LIMIT p_match_count;
$$;

REVOKE ALL ON FUNCTION public.search_rag_chunks_lexical(TEXT[], TEXT, TEXT[], INT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.search_rag_chunks_lexical(TEXT[], TEXT, TEXT[], INT) TO service_role;

-- 8. Update source-wide revocation & add version-scoped revocation (never redirects old -> new!)
CREATE OR REPLACE FUNCTION public.revoke_source_immediately(
  p_source_id TEXT,
  p_reason TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_chunks INT := 0;
  v_media INT := 0;
  v_evidence INT := 0;
  v_artifacts INT := 0;
  v_units INT := 0;
BEGIN
  UPDATE public.rag_sources
  SET publish_ok = false,
      model_ok = false,
      use_in_rag = false,
      revoked_at = now(),
      revoked_reason = p_reason,
      updated_at = now()
  WHERE source_id = p_source_id;

  UPDATE public.source_artifacts
  SET rights_index_ok = false,
      rights_model_ok = false,
      rights_excerpt_ok = false,
      rights_original_public_ok = false,
      revoked_at = now(),
      revoked_reason = p_reason,
      updated_at = now()
  WHERE source_id = p_source_id AND revoked_at IS NULL;
  GET DIAGNOSTICS v_artifacts = ROW_COUNT;

  UPDATE public.source_text_units
  SET revoked_at = now(),
      updated_at = now()
  WHERE source_id = p_source_id AND revoked_at IS NULL;
  GET DIAGNOSTICS v_units = ROW_COUNT;

  UPDATE public.rag_chunks
  SET is_active = false
  WHERE source_id = p_source_id AND is_active = true;
  GET DIAGNOSTICS v_chunks = ROW_COUNT;

  UPDATE public.public_media
  SET publish_ok = false,
      revoked_at = now()
  WHERE source_id = p_source_id AND (publish_ok = true OR revoked_at IS NULL);
  GET DIAGNOSTICS v_media = ROW_COUNT;

  UPDATE public.claim_evidence
  SET publish_ok = false,
      model_ok = false,
      revoked_at = now()
  WHERE source_id = p_source_id AND (publish_ok = true OR revoked_at IS NULL);
  GET DIAGNOSTICS v_evidence = ROW_COUNT;

  RETURN jsonb_build_object(
    'source_id', p_source_id,
    'revoked_artifacts', v_artifacts,
    'revoked_units', v_units,
    'deactivated_chunks', v_chunks,
    'blocked_media', v_media,
    'blocked_evidence', v_evidence,
    'revoked_at', now()
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.revoke_source_artifact_version(
  p_source_id TEXT,
  p_artifact_version TEXT,
  p_reason TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_artifacts INT := 0;
  v_units INT := 0;
  v_chunks INT := 0;
  v_evidence INT := 0;
BEGIN
  UPDATE public.source_artifacts
  SET rights_index_ok = false,
      rights_model_ok = false,
      rights_excerpt_ok = false,
      rights_original_public_ok = false,
      revoked_at = now(),
      revoked_reason = p_reason,
      updated_at = now()
  WHERE source_id = p_source_id
    AND artifact_version = p_artifact_version
    AND revoked_at IS NULL;
  GET DIAGNOSTICS v_artifacts = ROW_COUNT;

  UPDATE public.source_text_units
  SET revoked_at = now(),
      updated_at = now()
  WHERE source_id = p_source_id
    AND artifact_version = p_artifact_version
    AND revoked_at IS NULL;
  GET DIAGNOSTICS v_units = ROW_COUNT;

  UPDATE public.rag_chunks
  SET is_active = false
  WHERE source_id = p_source_id
    AND artifact_version = p_artifact_version
    AND is_active = true;
  GET DIAGNOSTICS v_chunks = ROW_COUNT;

  UPDATE public.claim_evidence
  SET publish_ok = false,
      model_ok = false,
      revoked_at = now()
  WHERE source_id = p_source_id
    AND (
      artifact_version = p_artifact_version
      OR chunk_id IN (
        SELECT chunk_id FROM public.rag_chunks
        WHERE source_id = p_source_id AND artifact_version = p_artifact_version
      )
    )
    AND (publish_ok = true OR revoked_at IS NULL);
  GET DIAGNOSTICS v_evidence = ROW_COUNT;

  RETURN jsonb_build_object(
    'source_id', p_source_id,
    'artifact_version', p_artifact_version,
    'revoked_artifacts', v_artifacts,
    'revoked_units', v_units,
    'deactivated_chunks', v_chunks,
    'blocked_evidence', v_evidence,
    'revoked_at', now()
  );
END;
$$;

REVOKE ALL ON FUNCTION public.revoke_source_immediately(TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_source_immediately(TEXT, TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.revoke_source_artifact_version(TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_source_artifact_version(TEXT, TEXT, TEXT) TO service_role;
