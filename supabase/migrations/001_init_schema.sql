-- ============================================================================
-- Sidaegyeong (1926 Danseongsa) — Migration 001: 9-Table Core Schema & Indexes
-- Aligns with PR #8 (v1.1), PR #20 (147 items), PR #22 (HSO-Blueprint-3.0),
-- and Implementation Plan v2.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS vector;

-- 1. entities: Canonical shared information across placements (no 3D coords here)
CREATE TABLE IF NOT EXISTS public.entities (
  entity_id TEXT PRIMARY KEY
    CHECK (
      entity_id ~ '^[a-z][a-z0-9_]*$'
      AND strpos(entity_id, '__') = 0
      AND entity_id ~ '^(place_|item_|bg_|infra_|zone_|actor_)'
    ),
  kind TEXT NOT NULL
    CHECK (kind IN ('place', 'item', 'bg', 'infra', 'zone', 'actor')),
  category TEXT
    CHECK (
      category IS NULL
      OR category IN (
        'Furniture',
        'Publication',
        'FoodAndUtensil',
        'EverydayItem',
        'Equipment',
        'Vehicle',
        'AbsentObjectSlot'
      )
    ),
  label_ko TEXT NOT NULL,
  label_en TEXT,
  mapping_status TEXT NOT NULL DEFAULT 'pending_review'
    CHECK (mapping_status IN ('confirmed', 'pending_review', 'rejected')),
  evidence_tier TEXT NOT NULL DEFAULT 'curated_only'
    CHECK (evidence_tier IN ('verified_primary', 'curated_only', 'general_context')),
  ontology_uri TEXT,
  pr5_uri TEXT,
  era_valid_from DATE,
  era_valid_to DATE,
  era_note TEXT,
  publish_ok BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_entities_kind ON public.entities (kind);
CREATE UNIQUE INDEX IF NOT EXISTS idx_entities_ontology_uri
  ON public.entities (ontology_uri)
  WHERE ontology_uri IS NOT NULL;

-- 2. rag_sources: Unified whitelist & 5-way governance state machine
CREATE TABLE IF NOT EXISTS public.rag_sources (
  source_id TEXT PRIMARY KEY
    CHECK (source_id ~ '^src_[a-z0-9_]+$' AND strpos(source_id, '__') = 0),
  title TEXT NOT NULL,
  archive_name TEXT NOT NULL,
  catalog_id TEXT,
  public_url TEXT,
  year_label TEXT,
  license_type TEXT NOT NULL,
  credit_line TEXT NOT NULL,
  asset_type TEXT NOT NULL
    CHECK (asset_type IN ('text', 'biblio', 'image', 'video', 'glb', 'map', 'ontology_fact')),
  source_origin TEXT NOT NULL DEFAULT 'github'
    CHECK (source_origin IN ('github', 'drive', 'd1', 'emuseum', 'ontology_ax')),
  review_status TEXT NOT NULL DEFAULT 'pending_review'
    CHECK (review_status IN ('approved', 'pending_review', 'rejected')),
  publish_ok BOOLEAN NOT NULL DEFAULT false,
  model_ok BOOLEAN NOT NULL DEFAULT false,
  use_in_rag BOOLEAN NOT NULL DEFAULT false,
  content_sha256 TEXT,
  export_batch_id TEXT,
  revoked_at TIMESTAMPTZ,
  revoked_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_rag_sources_gates
  ON public.rag_sources (review_status, publish_ok, model_ok, use_in_rag)
  WHERE revoked_at IS NULL;

-- 3. public_media: R2-backed GLB, cutscenes, photos, and maps
CREATE TABLE IF NOT EXISTS public.public_media (
  media_id TEXT PRIMARY KEY,
  entity_id TEXT REFERENCES public.entities (entity_id) ON DELETE CASCADE,
  source_id TEXT REFERENCES public.rag_sources (source_id) ON DELETE SET NULL,
  media_type TEXT NOT NULL CHECK (media_type IN ('glb', 'photo', 'cutscene', 'map')),
  r2_key TEXT NOT NULL,
  asset_version TEXT NOT NULL DEFAULT 'v1',
  access_mode TEXT NOT NULL DEFAULT 'signed_url'
    CHECK (access_mode IN ('signed_url', 'public_cdn')),
  caption TEXT,
  credit_line TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  publish_ok BOOLEAN NOT NULL DEFAULT false,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_public_media_entity_type
  ON public.public_media (entity_id, media_type)
  WHERE publish_ok = true AND revoked_at IS NULL;

-- 4. placements: 3D scene instances (supports multiple copies of one entity_id)
CREATE TABLE IF NOT EXISTS public.placements (
  placement_id TEXT PRIMARY KEY
    CHECK (placement_id ~ '^[a-z][a-z0-9_]*(__v_[a-z0-9_]+)?(__i_[a-z0-9_]+)?$'),
  entity_id TEXT NOT NULL REFERENCES public.entities (entity_id) ON DELETE CASCADE,
  place_id TEXT REFERENCES public.entities (entity_id) ON DELETE SET NULL,
  scene_id TEXT NOT NULL DEFAULT 'seoul_danseongsa_1926_10_01',
  scene_date DATE NOT NULL DEFAULT DATE '1926-10-01',
  era_variant TEXT NOT NULL DEFAULT '1926',
  spatial_tier TEXT
    CHECK (
      spatial_tier IS NULL
      OR spatial_tier IN (
        'tier_1_enterable',
        'tier_2_exterior_interactive',
        'tier_3_background_infill',
        'horizon_zone'
      )
    ),
  placement_scope TEXT
    CHECK (
      placement_scope IS NULL
      OR placement_scope IN ('interior', 'storefront_exterior', 'public_street')
    ),
  position_json JSONB NOT NULL DEFAULT '{"x":0,"y":0,"z":0}'::jsonb,
  rotation_json JSONB NOT NULL DEFAULT '{"x":0,"y":0,"z":0}'::jsonb,
  scale_json JSONB NOT NULL DEFAULT '{"x":1,"y":1,"z":1}'::jsonb,
  glb_media_id TEXT REFERENCES public.public_media (media_id) ON DELETE SET NULL,
  selectable_node_names TEXT[] NOT NULL DEFAULT '{}'::text[],
  interaction_functions TEXT[] NOT NULL DEFAULT '{}'::text[],
  interactive BOOLEAN NOT NULL DEFAULT true,
  display_role TEXT NOT NULL DEFAULT 'exhibit_prop'
    CHECK (display_role IN ('exhibit_prop', 'confirmed_site')),
  publish_ok BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_placements_scene_entity
  ON public.placements (scene_id, scene_date, entity_id);
CREATE INDEX IF NOT EXISTS idx_placements_place
  ON public.placements (place_id);

-- 5. claims: Individual verifiable statements per entity
CREATE TABLE IF NOT EXISTS public.claims (
  claim_id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL REFERENCES public.entities (entity_id) ON DELETE CASCADE,
  claim_type TEXT NOT NULL,
  statement_ko TEXT NOT NULL,
  structured_value_json JSONB,
  scene_date_scope DATE,
  place_scope_id TEXT REFERENCES public.entities (entity_id) ON DELETE SET NULL,
  origin_type TEXT NOT NULL DEFAULT 'raw_fact'
    CHECK (origin_type IN ('raw_fact', 'inferred_owl', 'curated')),
  evidence_level TEXT NOT NULL DEFAULT 'curated_or_estimated'
    CHECK (evidence_level IN ('verified_primary', 'curated_or_estimated', 'general_context')),
  review_status TEXT NOT NULL DEFAULT 'pending_review'
    CHECK (review_status IN ('approved', 'pending_review', 'rejected')),
  publish_ok BOOLEAN NOT NULL DEFAULT false,
  model_ok BOOLEAN NOT NULL DEFAULT false,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_claims_entity_type
  ON public.claims (entity_id, claim_type)
  WHERE review_status = 'approved' AND publish_ok = true AND revoked_at IS NULL;

-- 6. relations: Directed knowledge-graph edges between entities (1-2 hop traversal)
CREATE TABLE IF NOT EXISTS public.relations (
  relation_id TEXT PRIMARY KEY,
  subject_id TEXT NOT NULL REFERENCES public.entities (entity_id) ON DELETE CASCADE,
  predicate TEXT NOT NULL,
  object_id TEXT NOT NULL REFERENCES public.entities (entity_id) ON DELETE CASCADE,
  scene_date_from DATE,
  scene_date_to DATE,
  origin_type TEXT NOT NULL DEFAULT 'raw_fact'
    CHECK (origin_type IN ('raw_fact', 'inferred_owl', 'curated')),
  confidence NUMERIC(4, 3),
  claim_id TEXT REFERENCES public.claims (claim_id) ON DELETE SET NULL,
  publish_ok BOOLEAN NOT NULL DEFAULT false,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_relations_subject
  ON public.relations (subject_id, predicate)
  WHERE publish_ok = true AND revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_relations_object
  ON public.relations (object_id, predicate)
  WHERE publish_ok = true AND revoked_at IS NULL;

-- 7. rag_chunks: Vector-searchable passages (ONLY model_ok=true & use_in_rag=true)
CREATE TABLE IF NOT EXISTS public.rag_chunks (
  chunk_id TEXT PRIMARY KEY,
  source_id TEXT NOT NULL REFERENCES public.rag_sources (source_id) ON DELETE CASCADE,
  entity_ids TEXT[] NOT NULL DEFAULT '{}'::text[],
  claim_ids TEXT[] NOT NULL DEFAULT '{}'::text[],
  chunk_type TEXT NOT NULL
    CHECK (chunk_type IN ('primary_text', 'biblio_caption', 'claim_summary')),
  content TEXT NOT NULL,
  locator_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  embedding VECTOR(768),
  embedding_model TEXT NOT NULL DEFAULT 'text-embedding-004',
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_rag_chunks_entity_ids
  ON public.rag_chunks USING GIN (entity_ids);
CREATE INDEX IF NOT EXISTS idx_rag_chunks_claim_ids
  ON public.rag_chunks USING GIN (claim_ids);
CREATE INDEX IF NOT EXISTS idx_rag_chunks_source
  ON public.rag_chunks (source_id)
  WHERE is_active = true;
CREATE INDEX IF NOT EXISTS idx_rag_chunks_embedding_hnsw
  ON public.rag_chunks USING hnsw (embedding vector_cosine_ops);

-- 8. claim_evidence: Many-to-many link from each claim to its supporting sources/chunks
CREATE TABLE IF NOT EXISTS public.claim_evidence (
  evidence_id TEXT PRIMARY KEY,
  claim_id TEXT NOT NULL REFERENCES public.claims (claim_id) ON DELETE CASCADE,
  source_id TEXT NOT NULL REFERENCES public.rag_sources (source_id) ON DELETE CASCADE,
  chunk_id TEXT REFERENCES public.rag_chunks (chunk_id) ON DELETE SET NULL,
  support_role TEXT NOT NULL DEFAULT 'direct_primary'
    CHECK (support_role IN ('direct_primary', 'biblio_field', 'contextual', 'contradicts')),
  biblio_field TEXT,
  locator_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  excerpt_public TEXT,
  review_status TEXT NOT NULL DEFAULT 'pending_review'
    CHECK (review_status IN ('approved', 'pending_review', 'rejected')),
  publish_ok BOOLEAN NOT NULL DEFAULT false,
  model_ok BOOLEAN NOT NULL DEFAULT false,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_claim_evidence_claim
  ON public.claim_evidence (claim_id)
  WHERE review_status = 'approved' AND publish_ok = true AND revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_claim_evidence_source
  ON public.claim_evidence (source_id);

-- 9. entity_cards: Pre-computed fast cards for <500ms click inspection
-- Always re-checked against rag_sources.revoked_at at response time.
CREATE TABLE IF NOT EXISTS public.entity_cards (
  entity_id TEXT PRIMARY KEY REFERENCES public.entities (entity_id) ON DELETE CASCADE,
  card_version INTEGER NOT NULL DEFAULT 1,
  summary_ko TEXT NOT NULL,
  verified_facts_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  curated_notes_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  source_ids TEXT[] NOT NULL DEFAULT '{}'::text[],
  built_from_batch_id TEXT,
  generated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_entity_cards_source_ids
  ON public.entity_cards USING GIN (source_ids);
