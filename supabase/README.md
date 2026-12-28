# Sidaegyeong Supabase Schema (`supabase/`)

9개 정규화 테이블(PR `#8` v1.1 + PR `#22` HSO-Blueprint-3.0 + Implementation Plan v2)과 엄격한 RLS·권한 분리·파일럿 시드 SQL입니다.

## 파일 구성
1. `migrations/001_init_schema.sql`: `pgvector(768)` 확장, 9개 테이블(`entities`, `placements`, `relations`, `claims`, `claim_evidence`, `rag_sources`, `rag_chunks`, `public_media`, `entity_cards`), HNSW/GIN 인덱스
2. `migrations/002_rls_and_rpc.sql`: 전 테이블 RLS 활성화 + `anon`/`authenticated` 접근 전면 차단 + `service_role` 전용 검증 RPC 3종(`match_rag_chunks`, `get_active_entity_claims`, `revoke_source_immediately`)
3. `seeds/001_pilot_item_book_nim.sql`: 책방(`place_bookstore`) + `item_book_nim` 다중 배치(`__i_01`, `__i_02`) + 승인·보류·철회 3종 검증 표본

## 핵심 보안 원칙
- 브라우저(`anon`)에서는 어떤 테이블과 RPC도 직접 호출할 수 없습니다.
- `get_active_entity_claims`와 `match_rag_chunks`는 쿼리 시점에 `review_status = 'approved' AND publish_ok = true AND revoked_at IS NULL`을 DB 레벨에서 강제합니다.
- `revoke_source_immediately(source_id, reason)` 호출 시 출처·청크·미디어·근거가 단일 트랜잭션으로 즉시 차단됩니다.
