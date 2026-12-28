-- ============================================================================
-- Sidaegyeong — Migration 003: Embedding Model Default, Candidate-Filtered
-- match_rag_chunks, pgvector search_path, and Explicit service_role Grants
--
-- Follow-up migration (does NOT rewrite already-applied 001/002).
-- Note: Direct PostgREST access requires Supabase Data API enabled on the
-- target project. Browser roles (anon, authenticated, PUBLIC) remain blocked.
-- ============================================================================

-- 1. Unify default embedding model to gemini-embedding-001 (768d) & track content hash
ALTER TABLE public.rag_chunks
  ALTER COLUMN embedding_model SET DEFAULT 'gemini-embedding-001';

ALTER TABLE public.rag_chunks
  ADD COLUMN IF NOT EXISTS content_sha256 TEXT;

-- 2. Re-assert deny-by-default for browser roles and explicit minimal grants for service_role
REVOKE ALL ON TABLE
  public.entities,
  public.rag_sources,
  public.public_media,
  public.placements,
  public.claims,
  public.relations,
  public.rag_chunks,
  public.claim_evidence,
  public.entity_cards
FROM PUBLIC, anon, authenticated;

GRANT USAGE ON SCHEMA public TO service_role;
GRANT SELECT, INSERT, UPDATE ON TABLE
  public.entities,
  public.rag_sources,
  public.public_media,
  public.placements,
  public.claims,
  public.relations,
  public.rag_chunks,
  public.claim_evidence,
  public.entity_cards
TO service_role;

-- 3. Replace match_rag_chunks with strict candidate pre-filtering & embedding_model match.
-- Drop legacy 4-arg signature so stale unfiltered overload cannot be invoked.
DROP FUNCTION IF EXISTS public.match_rag_chunks(VECTOR(768), TEXT, FLOAT, INT);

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
  WHERE c.is_active = true
    AND c.embedding IS NOT NULL
    AND c.embedding_model = p_embedding_model
    AND s.review_status = 'approved'
    AND s.publish_ok = true
    AND s.model_ok = true
    AND s.use_in_rag = true
    AND s.revoked_at IS NULL
    -- Strict candidate pre-filtering before ranking:
    -- 1) If p_allowed_entity_ids is provided (even empty '{}'), require overlap (empty -> 0 rows).
    -- 2) Else if p_entity_id is provided, restrict strictly to chunks tagged with p_entity_id.
    -- 3) Never fall back to full-DB search when a target entity/candidate list is specified.
    AND (
      (p_allowed_entity_ids IS NOT NULL AND c.entity_ids && p_allowed_entity_ids)
      OR (p_allowed_entity_ids IS NULL AND p_entity_id IS NOT NULL AND p_entity_id = ANY(c.entity_ids))
      OR (p_allowed_entity_ids IS NULL AND p_entity_id IS NULL)
    )
    AND (1 - (c.embedding <=> p_query_embedding)) >= p_match_threshold
  ORDER BY similarity DESC
  LIMIT p_match_count;
$$;

REVOKE ALL ON FUNCTION public.match_rag_chunks(VECTOR(768), TEXT, FLOAT, INT, TEXT, TEXT[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.match_rag_chunks(VECTOR(768), TEXT, FLOAT, INT, TEXT, TEXT[]) TO service_role;
