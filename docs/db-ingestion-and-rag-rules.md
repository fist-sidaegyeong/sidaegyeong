# 시대경(時代鏡) 범용 사료 DB 적재 · 거버넌스 · RAG 인용 표준 규칙

> **목적**: 1926년 경성 시범 구축을 넘어, 다른 시대·도시·아카이브(예: 1900년대 부산, 1930년대 대구, 박물관·신문·구술 컬렉션)를 동일한 Supabase + pgvector + 3D 웹 파이프라인에 안전하게 확장 적재하기 위한 범용 계약서입니다.

---

## 1. 4계층 사료 계보(Lineage) 데이터 모델

모든 사료 데이터는 아래 4계층으로 분리해 **원문 보존·저작권 통제·근거 추적·부분 무효화(Revocation)**를 분리 관리합니다.

| 계층 | Supabase 테이블 | 역할 | 핵심 불변식 (Invariant) |
| --- | --- | --- | --- |
| **L1. 출처 카탈로그** | `public.rag_sources` | 기관·제목·이용 조건·거버넌스 플래그 등록 | `source_id`는 `src_<domain>_<id>` 정규식 준수. `publish_ok`, `model_ok`, `use_in_rag`, `revoked_at` 4중 게이트 적용 |
| **L2. 원문 아티팩트** | `public.source_artifacts` + Storage `primary-sources`(비공개) | 저작권 만료·자유 이용이 확인된 원본 이미지/PDF 저장 | `content_sha256` + `artifact_version`으로 불변성 보장. 권리 플래그 6종(`rights_storage_ok`, `rights_ocr_ok`, `rights_index_ok`, `rights_model_ok`, `rights_excerpt_ok`, `rights_original_public_ok`) 분리 |
| **L3. 판독·전사 단위** | `public.source_text_units` | 지면 내 기사·단·광고·사진 등 최소 판독 단위 | `page_label`, `section_column`, `bbox_json`, `transcription_coverage`(`partial`/`full`) 명시. 동일 신문 내 이종 단(예: 압수 기사 vs 개봉 광고)을 별도 `unit_id`로 분리 |
| **L4. 검색 청크 & 주장 근거** | `public.rag_chunks`, `public.claims`, `public.claim_evidence` | 하이브리드 검색(pgvector + 어휘) 및 검증 사실 바인딩 | 청크 유형을 `primary_text` / `claim_summary` / `biblio_caption`으로 명시. `claim_evidence`가 특정 `chunk_id`·`unit_id`에 1:1 결합 |

---

## 2. 저작권 및 이용 조건별 적재 허용 매트릭스

적재 파이프라인(`web/scripts/ingest-primary-sources.ts`)은 원문 저장 전 **이용 조건 등급**을 먼저 판정합니다.

| 등급 | 대표 출처 | Storage 원문 저장 | 전문 OCR/전사 | RAG 활용 방식 | 웹 UI 노출 |
| --- | --- | :---: | :---: | --- | --- |
| **Tier A (원문 저장 가능)** | 저작권 만료 신문(국립중앙도서관 1925~1926), 공공누리 제0·1유형 | 허용 (`rights_storage_ok=true`) | 허용 (`partial`/`full`) | `primary_text` 원문 청크 직접 인용 + 원문 링크 | 출처·면·단·출처표시 문구 병기 |
| **Tier B (비영리·변경금지)** | 공공누리 제4유형(e뮤지엄 소장품 사진 등) | 원본 재가공 금지 | 원문 텍스트 미저장 | `biblio_caption`·`claim_summary` + 공식 소장품 링크 | 원본 그대로 표시 + 출처·비영리·변경금지 표기 |
| **Tier C (서지·링크 참조 전용)** | 네이버 뉴스 라이브러리, 학술 논문(KCI·KoreaScience·AccessON), 현대 언론 기사 | **금지** | **금지** | 원문 비복제, 검증된 서지·요약 메타데이터와 원문 URL만 연결 | 링크 이동만 제공 (원문 텍스트 비노출) |
| **Tier D (보류·회수)** | 미검토(`pending_review`) 또는 회수(`revoked_at IS NOT NULL`) | 차단 | 차단 | `publish_ok=false` / `is_active=false`로 검색·응답 전면 차단 | API 403 또는 즉시 스트립 |

---

## 3. 범용 적재 조건 및 필수 검증 게이트 (Ingestion Gate)

새 시대/장소 배치(`export_batch_id`, 예: `batch_<collection>_<yyyymmdd>`)를 DB에 올릴 때 아래 6가지 조건을 모두 통과해야 합니다.

1. **표준 ID 규칙 준수 (`docs/common-id-convention.md`)**:
   - `place_*`, `item_*`, `actor_*`, `src_*`, `cl_*`, `unit_*`, `chk_*`, `art_*` 접두사 + 소문자 스네이크케이스, 이중 밑줄(`__`)은 `placement_id`(`<entity_id>__i_01`)에만 허용.
2. **필수 출처 메타데이터 완결성**:
   - `title`, `archive_name`, `license_type`, `public_url` 4개 컬럼에 `"미확인"`, `"확인 필요"`, `"pending_review"`, 깨진 옛한글(PUA), 중복 약칭(`"대백과"`) 유입 금지.
3. **권리·공개 분리 원칙**:
   - `model_ok=false`인 출처는 카드 직접 표시(`card_direct_no_llm`)까지만 허용하며 LLM 프롬프트 컨텍스트로 절대 전달하지 않음.
4. **멱등(Idempotent) 적재 및 버전 관리**:
   - 동일 원문 수정 시 기존 `artifact_version` 덮어쓰기 금지 → `v2` 승격 후 `is_active` 전환.
   - 적재 스크립트는 `--dry-run` 검증 통과 후 `--apply` 실행.
5. **시공간 정합성 검증**:
   - 모든 엔티티·배치에 `era_valid_from`, `era_valid_to`, `scene_date`를 부여해 기준 시점(예: `1926-10-01`) 이후에 등장한 사물이 장면에 혼입되지 않도록 API 레벨에서 차단.
6. **실시간 회수(In-flight Revocation) 보장**:
   - 채팅 응답 반환 직전 `getActiveSourceIds`, `getClaimsByEntityId`, `getChunksByIds`로 2차 재조회해 요청 도중 비공개/회수된 출처·청크를 본문·인용·`fallback_card`에서 즉시 제거.

---

## 4. 웹 · DB · RAG 인용 가드 핵심 규칙 (`web/src/lib/server/citation-guard.ts`)

| 방어 규칙 | 동작 |
| --- | --- |
| **이원화된 응답 영역** | 사료 검증 사실(`archive_answer`, 1차 사료/서지 인용 필수)과 AI 역사 배경 해설(`general_context`, `citations: []`)을 스키마 레벨에서 강제 분리 |
| **단위(`unit_id`·`chunk_id`) 엄격 바인딩** | 동일 신문 `source_id`에 복수의 기사/광고가 존재할 때, 특정 청크가 비활성화되면 형제 단(`col09` ↔ `ad_02`)으로 교차 폴백하는 것을 전면 차단 |
| **정가 vs 제작비·입장료·관람객 구분** | 미확인 소매 정가 질문은 `insufficient_evidence`로 차단하되, 1차 사료에 명시된 제작비용(`1만 5천 원`)·입장료(`계상 40전·계하 20전`)·관람객 수(`얼마나`)는 원문 근거로 정상 응답 |
| **미확인 장소 판매·발행일 가드** | 현재 3D 전시 배치 위치와 1926년 실제 판매·진열 기록을 분리 안내하고, 연도만 확인된 서지에서 임의의 월·일 생성을 차단 |
| **하이브리드 검색 우선순위** | `gemini-embedding-001` pgvector 코사인 유사도 + 어휘(Lexical) 검색 병합 시 `chunk_origin_kind = 'primary_text'` 원문 청크를 최우선 정렬 |

---

## 5. 관련 운영 문서 및 제출 산출물

- 전체 공개 데이터 출처 등록부 (144건): [data-sources-registry.md](./data-sources-registry.md) / [data-sources-registry.csv](./data-sources-registry.csv)
- 공통 ID 규약: [common-id-convention.md](./common-id-convention.md)
- 원문 사료 계보 스키마 마이그레이션: [004_primary_source_lineage.sql](../supabase/migrations/004_primary_source_lineage.sql)
- 출처 메타데이터 정규화 마이그레이션: [005_normalize_verified_source_metadata.sql](../supabase/migrations/005_normalize_verified_source_metadata.sql)
- 멱등 원문 적재 CLI: [ingest-primary-sources.ts](../web/scripts/ingest-primary-sources.ts)
