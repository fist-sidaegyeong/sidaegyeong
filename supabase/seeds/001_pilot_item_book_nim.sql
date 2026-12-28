-- ============================================================================
-- Sidaegyeong — Pilot Seed 001: Bookstore + `item_book_nim` (『님의 침묵』)
-- Includes 3 governance test samples:
--   1) Approved (`src_emuseum_ps0100202500100000100000`) -> visible in card & RAG
--   2) Pending  (`src_pilot_pending_sample`)             -> MUST be filtered out
--   3) Revoked  (`src_pilot_revoked_sample`)             -> MUST be filtered out
-- Idempotent (safe to re-run).
-- ============================================================================

INSERT INTO public.entities (
  entity_id, kind, category, label_ko, label_en,
  mapping_status, evidence_tier, ontology_uri, pr5_uri,
  era_valid_from, era_valid_to, era_note, publish_ok
) VALUES
  (
    'place_bookstore', 'place', NULL,
    '책방 (대(태)□서림)', 'Jongno Bookstore',
    'confirmed', 'curated_only',
    'https://w3id.org/hso/resource/place/place_bookstore', NULL,
    DATE '1924-01-01', DATE '1927-12-31',
    'PR #3 #23 대(태)□서림 기준 배치', true
  ),
  (
    'item_book_nim', 'item', 'Publication',
    '한용운 시집 『님의 침묵』 (1926년 5월)', 'The Silence of Love (1926)',
    'pending_review', 'curated_only',
    'https://w3id.org/hso/resource/object/obj_nimui_chimmuk',
    'https://w3id.org/hso/resource/object/obj_nimui_chimmuk',
    DATE '1926-05-20', NULL,
    '1926-10-01 유효; obj_nimui_chimmuk 수동 대조 후 confirmed 승격 예정', true
  )
ON CONFLICT (entity_id) DO UPDATE SET
  label_ko = EXCLUDED.label_ko,
  mapping_status = EXCLUDED.mapping_status,
  publish_ok = EXCLUDED.publish_ok,
  updated_at = now();

INSERT INTO public.rag_sources (
  source_id, title, archive_name, catalog_id, public_url, year_label,
  license_type, credit_line, asset_type, source_origin,
  review_status, publish_ok, model_ok, use_in_rag,
  export_batch_id, revoked_at, revoked_reason
) VALUES
  (
    'src_emuseum_ps0100202500100000100000',
    '님의 침묵',
    '대한민국역사박물관',
    'PS0100202500100000100000',
    'https://www.emuseum.go.kr/detail?relicId=PS0100202500100000100000',
    '1926',
    'public_biblio_noncommercial_edu',
    '대한민국역사박물관 소장품 정보 (e뮤지엄)',
    'biblio',
    'emuseum',
    'approved', true, true, true,
    'batch_pilot_001', NULL, NULL
  ),
  (
    'src_pilot_pending_sample',
    '검수 대기 테스트 표본 (비노출 검증용)',
    '테스트 아카이브',
    'TEST-PENDING-001',
    NULL,
    '1926',
    'unverified',
    '미검수 표본',
    'text',
    'd1',
    'pending_review', false, false, false,
    'batch_pilot_001', NULL, NULL
  ),
  (
    'src_pilot_revoked_sample',
    '철회 테스트 표본 (즉시 차단 검증용)',
    '테스트 아카이브',
    'TEST-REVOKED-001',
    NULL,
    '1926',
    'revoked',
    '철회 표본',
    'text',
    'd1',
    'approved', false, false, false,
    'batch_pilot_001', now(), 'pilot_revocation_verification'
  )
ON CONFLICT (source_id) DO UPDATE SET
  review_status = CASE
    WHEN public.rag_sources.revoked_at IS NOT NULL THEN public.rag_sources.review_status
    WHEN public.rag_sources.review_status = 'rejected' THEN 'rejected'
    ELSE EXCLUDED.review_status
  END,
  publish_ok = CASE
    WHEN public.rag_sources.revoked_at IS NOT NULL THEN false
    ELSE EXCLUDED.publish_ok
  END,
  model_ok = CASE
    WHEN public.rag_sources.revoked_at IS NOT NULL THEN false
    ELSE EXCLUDED.model_ok
  END,
  use_in_rag = CASE
    WHEN public.rag_sources.revoked_at IS NOT NULL THEN false
    ELSE EXCLUDED.use_in_rag
  END,
  revoked_at = COALESCE(public.rag_sources.revoked_at, EXCLUDED.revoked_at),
  updated_at = now();

INSERT INTO public.public_media (
  media_id, entity_id, source_id, media_type, r2_key,
  asset_version, access_mode, caption, credit_line, sort_order, publish_ok
) VALUES
  (
    'media_glb_item_book_nim_v1',
    'item_book_nim',
    NULL,
    'glb',
    'glb/item_book_nim.v1.glb',
    'v1',
    'public_cdn',
    '『님의 침묵』 1926년 4·6판 파일럿 3D 모형',
    '시대경 3D 팀 (PR #8 v1.1 규격)',
    0,
    true
  )
ON CONFLICT (media_id) DO UPDATE SET
  r2_key = EXCLUDED.r2_key,
  access_mode = EXCLUDED.access_mode,
  publish_ok = CASE
    WHEN public.public_media.revoked_at IS NOT NULL THEN false
    ELSE EXCLUDED.publish_ok
  END;

-- Multi-placement test: 2 physical copies of `item_book_nim` inside `place_bookstore`
INSERT INTO public.placements (
  placement_id, entity_id, place_id, scene_id, scene_date, era_variant,
  spatial_tier, placement_scope, position_json, rotation_json, scale_json,
  glb_media_id, selectable_node_names, interaction_functions, interactive,
  display_role, publish_ok
) VALUES
  (
    'item_book_nim__i_01',
    'item_book_nim',
    'place_bookstore',
    'seoul_danseongsa_1926_10_01',
    DATE '1926-10-01',
    '1926',
    'tier_1_enterable',
    'interior',
    '{"x": 0.0, "y": 0.85, "z": 0.0}'::jsonb,
    '{"x": 0.0, "y": 0.0, "z": 0.0}'::jsonb,
    '{"x": 1.0, "y": 1.0, "z": 1.0}'::jsonb,
    'media_glb_item_book_nim_v1',
    ARRAY['item_book_nim__i_01__p_cover', 'item_book_nim__i_01__p_spine', 'item_book_nim__i_01__p_pages'],
    ARRAY['inspect', 'read_biblio'],
    true,
    'exhibit_prop',
    true
  ),
  (
    'item_book_nim__i_02',
    'item_book_nim',
    'place_bookstore',
    'seoul_danseongsa_1926_10_01',
    DATE '1926-10-01',
    '1926',
    'tier_1_enterable',
    'interior',
    '{"x": 1.8, "y": 1.35, "z": -1.2}'::jsonb,
    '{"x": 0.0, "y": 90.0, "z": 0.0}'::jsonb,
    '{"x": 1.0, "y": 1.0, "z": 1.0}'::jsonb,
    'media_glb_item_book_nim_v1',
    ARRAY['item_book_nim__i_02__p_cover', 'item_book_nim__i_02__p_spine', 'item_book_nim__i_02__p_pages'],
    ARRAY['inspect', 'read_biblio'],
    true,
    'exhibit_prop',
    true
  )
ON CONFLICT (placement_id) DO UPDATE SET
  position_json = EXCLUDED.position_json,
  glb_media_id = EXCLUDED.glb_media_id,
  selectable_node_names = EXCLUDED.selectable_node_names,
  publish_ok = EXCLUDED.publish_ok,
  updated_at = now();

-- Claims: 1 approved author claim, 1 pending claim, 1 revoked claim
INSERT INTO public.claims (
  claim_id, entity_id, claim_type, statement_ko, structured_value_json,
  origin_type, evidence_level, review_status, publish_ok, model_ok, revoked_at
) VALUES
  (
    'cl_nim_author_01',
    'item_book_nim',
    'author',
    '이 시집의 작가는 한용운입니다.',
    '{"author": "한용운"}'::jsonb,
    'raw_fact',
    'verified_primary',
    'approved', true, true, NULL
  ),
  (
    'cl_nim_pending_test',
    'item_book_nim',
    'note',
    '검수 대기 상태 테스트 주장 (API에 노출되면 안 됨)',
    NULL,
    'curated',
    'curated_or_estimated',
    'pending_review', false, false, NULL
  ),
  (
    'cl_nim_revoked_test',
    'item_book_nim',
    'note',
    '철회된 테스트 주장 (API에 노출되면 안 됨)',
    NULL,
    'curated',
    'curated_or_estimated',
    'approved', false, false, now()
  )
ON CONFLICT (claim_id) DO UPDATE SET
  statement_ko = EXCLUDED.statement_ko,
  review_status = CASE
    WHEN public.claims.revoked_at IS NOT NULL THEN public.claims.review_status
    WHEN public.claims.review_status = 'rejected' THEN 'rejected'
    ELSE EXCLUDED.review_status
  END,
  publish_ok = CASE
    WHEN public.claims.revoked_at IS NOT NULL THEN false
    ELSE EXCLUDED.publish_ok
  END,
  model_ok = CASE
    WHEN public.claims.revoked_at IS NOT NULL THEN false
    ELSE EXCLUDED.model_ok
  END,
  revoked_at = COALESCE(public.claims.revoked_at, EXCLUDED.revoked_at),
  updated_at = now();

INSERT INTO public.claim_evidence (
  evidence_id, claim_id, source_id, chunk_id, support_role,
  biblio_field, locator_json, excerpt_public,
  review_status, publish_ok, model_ok, revoked_at
) VALUES
  (
    'ev_nim_author_emuseum',
    'cl_nim_author_01',
    'src_emuseum_ps0100202500100000100000',
    NULL,
    'biblio_field',
    '작가',
    '{"field": "작가", "url": "https://www.emuseum.go.kr/detail?relicId=PS0100202500100000100000"}'::jsonb,
    '작가: 한용운 (대한민국역사박물관 소장품 정보)',
    'approved', true, true, NULL
  ),
  (
    'ev_nim_pending_test',
    'cl_nim_pending_test',
    'src_pilot_pending_sample',
    NULL,
    'contextual',
    NULL,
    '{}'::jsonb,
    NULL,
    'pending_review', false, false, NULL
  ),
  (
    'ev_nim_revoked_test',
    'cl_nim_revoked_test',
    'src_pilot_revoked_sample',
    NULL,
    'contextual',
    NULL,
    '{}'::jsonb,
    NULL,
    'approved', false, false, now()
  )
ON CONFLICT (evidence_id) DO UPDATE SET
  review_status = CASE
    WHEN public.claim_evidence.revoked_at IS NOT NULL THEN public.claim_evidence.review_status
    WHEN public.claim_evidence.review_status = 'rejected' THEN 'rejected'
    ELSE EXCLUDED.review_status
  END,
  publish_ok = CASE
    WHEN public.claim_evidence.revoked_at IS NOT NULL THEN false
    ELSE EXCLUDED.publish_ok
  END,
  model_ok = CASE
    WHEN public.claim_evidence.revoked_at IS NOT NULL THEN false
    ELSE EXCLUDED.model_ok
  END,
  revoked_at = COALESCE(public.claim_evidence.revoked_at, EXCLUDED.revoked_at);

INSERT INTO public.entity_cards (
  entity_id, card_version, summary_ko, verified_facts_json,
  curated_notes_json, source_ids, built_from_batch_id
) VALUES (
  'item_book_nim',
  1,
  '1926년 5월 발행된 한용운의 시집 『님의 침묵』입니다.',
  '[{"claim_id":"cl_nim_author_01","statement_ko":"이 시집의 작가는 한용운입니다.","source_id":"src_emuseum_ps0100202500100000100000"}]'::jsonb,
  '[{"statement_ko":"책방 중앙 평대 배치는 1926년 5월 발행 시점을 반영한 전시 연출이며, 해당 책방의 실제 판매 기록과는 구분됩니다.","evidence_level":"curated_or_estimated"}]'::jsonb,
  ARRAY['src_emuseum_ps0100202500100000100000'],
  'batch_pilot_001'
)
ON CONFLICT (entity_id) DO UPDATE SET
  summary_ko = EXCLUDED.summary_ko,
  verified_facts_json = EXCLUDED.verified_facts_json,
  curated_notes_json = EXCLUDED.curated_notes_json,
  source_ids = EXCLUDED.source_ids,
  generated_at = now();
