-- ============================================================================
-- Sidaegyeong — Migration 002: Strict RLS, Role Separation & Verified RPCs
-- Browser (anon / authenticated) has ZERO direct access to any table or RPC.
-- Only Vercel server APIs & team CLI scripts (service_role) may call RPCs.
-- ============================================================================

-- 1. Enable RLS on all 9 tables (deny-by-default for anon/authenticated)
ALTER TABLE public.entities ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rag_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.public_media ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.placements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.claims ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.relations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rag_chunks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.claim_evidence ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.entity_cards ENABLE ROW LEVEL SECURITY;

-- 2. Explicitly revoke direct privileges from anon and authenticated roles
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
FROM anon, authenticated;

-- 3. RPC: Vector search restricted strictly to approved + publish_ok + model_ok + use_in_rag + non-revoked
CREATE OR REPLACE FUNCTION public.match_rag_chunks(
  p_query_embedding VECTOR(768),
  p_entity_id TEXT DEFAULT NULL,
  p_match_threshold FLOAT DEFAULT 0.72,
  p_match_count INT DEFAULT 6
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
SECURITY DEFINER
SET search_path = public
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
    (1 - (c.embedding <=> p_query_embedding))::FLOAT
      + CASE WHEN p_entity_id IS NOT NULL AND p_entity_id = ANY(c.entity_ids) THEN 0.08 ELSE 0.0 END
      AS similarity
  FROM public.rag_chunks c
  JOIN public.rag_sources s ON s.source_id = c.source_id
  WHERE c.is_active = true
    AND c.embedding IS NOT NULL
    AND s.review_status = 'approved'
    AND s.publish_ok = true
    AND s.model_ok = true
    AND s.use_in_rag = true
    AND s.revoked_at IS NULL
    AND (1 - (c.embedding <=> p_query_embedding)) >= p_match_threshold
  ORDER BY similarity DESC
  LIMIT p_match_count;
$$;

-- 4. RPC: Fetch active, non-revoked claims + supporting evidence for an entity
CREATE OR REPLACE FUNCTION public.get_active_entity_claims(
  p_entity_id TEXT,
  p_require_model_ok BOOLEAN DEFAULT false
)
RETURNS TABLE (
  claim_id TEXT,
  claim_type TEXT,
  statement_ko TEXT,
  origin_type TEXT,
  evidence_level TEXT,
  claim_model_ok BOOLEAN,
  evidence_id TEXT,
  source_id TEXT,
  support_role TEXT,
  biblio_field TEXT,
  locator_json JSONB,
  archive_name TEXT,
  source_title TEXT,
  year_label TEXT,
  public_url TEXT,
  credit_line TEXT,
  source_model_ok BOOLEAN
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    cl.claim_id,
    cl.claim_type,
    cl.statement_ko,
    cl.origin_type,
    cl.evidence_level,
    cl.model_ok AS claim_model_ok,
    ce.evidence_id,
    s.source_id,
    ce.support_role,
    ce.biblio_field,
    ce.locator_json,
    s.archive_name,
    s.title AS source_title,
    s.year_label,
    s.public_url,
    s.credit_line,
    s.model_ok AS source_model_ok
  FROM public.claims cl
  JOIN public.claim_evidence ce ON ce.claim_id = cl.claim_id
  JOIN public.rag_sources s ON s.source_id = ce.source_id
  WHERE cl.entity_id = p_entity_id
    AND cl.review_status = 'approved'
    AND cl.publish_ok = true
    AND cl.revoked_at IS NULL
    AND ce.review_status = 'approved'
    AND ce.publish_ok = true
    AND ce.revoked_at IS NULL
    AND s.review_status = 'approved'
    AND s.publish_ok = true
    AND s.revoked_at IS NULL
    AND (NOT p_require_model_ok OR (cl.model_ok = true AND ce.model_ok = true AND s.model_ok = true))
  ORDER BY
    CASE cl.origin_type WHEN 'raw_fact' THEN 0 WHEN 'inferred_owl' THEN 1 ELSE 2 END,
    cl.claim_id;
$$;

-- 5. RPC: Atomic immediate revocation (Step 1 of 4-step revocation protocol)
CREATE OR REPLACE FUNCTION public.revoke_source_immediately(
  p_source_id TEXT,
  p_reason TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_chunks INT := 0;
  v_media INT := 0;
  v_evidence INT := 0;
BEGIN
  UPDATE public.rag_sources
  SET publish_ok = false,
      model_ok = false,
      use_in_rag = false,
      revoked_at = now(),
      revoked_reason = p_reason,
      updated_at = now()
  WHERE source_id = p_source_id;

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
    'deactivated_chunks', v_chunks,
    'blocked_media', v_media,
    'blocked_evidence', v_evidence,
    'revoked_at', now()
  );
END;
$$;

-- Lock down RPC execution so ONLY service_role can call them (never anon/authenticated)
REVOKE ALL ON FUNCTION public.match_rag_chunks(VECTOR(768), TEXT, FLOAT, INT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_active_entity_claims(TEXT, BOOLEAN) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.revoke_source_immediately(TEXT, TEXT) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.match_rag_chunks(VECTOR(768), TEXT, FLOAT, INT) TO service_role;
GRANT EXECUTE ON FUNCTION public.get_active_entity_claims(TEXT, BOOLEAN) TO service_role;
GRANT EXECUTE ON FUNCTION public.revoke_source_immediately(TEXT, TEXT) TO service_role;
