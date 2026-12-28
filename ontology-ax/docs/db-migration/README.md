# HSO-AX v4 원천 RAW → 독립 Fact DB 마이그레이션 명세서

> **대상 엔진 버전**: HSO-AX v4 (`HSO-Blueprint-4.0`, HSO Ontology v2.1)  
> **기준 통합 KG 규모**: `fact_kg_unified.ttl` **436,463 triples** (1차 사료 노드 **20,867건**, 정량 통계 **6,828건**, 사건 **1,945건**, 일별 기상 **365건**, 간행물 구간 **60건**, 사료 공백 **52건**, 시각 판독 건축물 **28동**)  
> **목적**: HSO-AX v4 추론 엔진을 로컬 RAW 폴더 및 23 MB 단일 `.ttl` 파일 의존성에서 분리하여, **엔진과 별개로 구축·운영할 독립 Fact DB(`hso_fact`)**로 모든 원천 RAW 정보를 Zero-Leakage·저작권·PII 거버넌스 준수 상태로 마이그레이션하기 위한 완전한 설계·매핑·검증 명세입니다.

## 동봉 산출물

| 파일 | 역할 |
| --- | --- |
| [`README.md`](./README.md) | 전체 RAW 인벤토리, 배제 목록, DB 설계, v4 쿼리 계약, 단계별 마이그레이션 절차 |
| [`raw_migration_manifest.json`](./raw_migration_manifest.json) | 61개 `INPUT_FACT` 데이터셋·시각 판독·GCP 캘리브레이션·이표기 사전·기준 건수를 담은 기계 판독용 매니페스트 |
| [`raw_datasets_catalog.csv`](./raw_datasets_catalog.csv) | 61개 RAW 데이터셋 전수 카탈로그 (스프레드시트 검수 및 `hso_fact.raw_datasets` 벌크 임포트용) |
| [`hso_fact_schema.sql`](./hso_fact_schema.sql) | 엔진 독립 PostgreSQL 15+ DDL (`hso_fact` 스키마 22개 테이블 + 저작권/PII/추정표기 DB 레벨 `CHECK` 제약) |

---

## 1. 아키텍처 분리 원칙 (독립 Fact DB vs 기존 저장소 DB)

저장소 내 기존 DB(`supabase/migrations/001_init_schema.sql`, `schema561/`)와 신규 독립 Fact DB(`hso_fact`)의 책임을 명확히 분리합니다.

```mermaid
flowchart LR
    RAW["RAW 1차 원천<br/>(61 INPUT_FACT + 시각판독 + GCP)"]
    GATE["Zero-Leakage & Governance Gate<br/>(BLIND_GT 15 · EXCLUDED 8 · 금지컬럼 3 차단)"]
    FACT["독립 Fact DB (hso_fact.*)<br/>22개 정규화 테이블<br/>(엔진과 분리된 원천 지식 저장소)"]
    V4["HSO-AX v4 추론 엔진<br/>(Stages 4–8 · 도메인 상수 0%)"]
    S9["Stage 9 World Adapter<br/>(stage9_canonical_bridge)"]
    PUB["전시·RAG DB (public.* / Supabase)<br/>entities · placements · claims · rag_sources"]

    RAW --> GATE --> FACT
    FACT -- "읽기 전용 (18개 표준 쿼리 계약)" --> V4
    V4 -- "SpatialBlueprint 4.0 + 검증 인증서" --> S9
    S9 -- "승인·publish_ok 게이트 통과분만 반영" --> PUB
```

- **`hso_fact.*` (신규 독립 Fact DB)**: 추론 엔진(Stages 1–8)이 읽는 **순수 1차 사실·통계·기상·고지도·공백·개체해소 저장소**. 시대·지역을 바꾸더라도 동일 스키마에 새 KG/RAW를 적재하면 v4 엔진이 코드 수정 없이 그대로 동작합니다.
- **`public.*` (`supabase/migrations/001_init_schema.sql`)**: 웹 3D 관람·인스펙터 카드·RAG 챗봇을 위한 **최종 전시/서비스 DB**. Stage 9 어댑터(`stage9_canonical_bridge` / `id_registry.json`)를 통해서만 연결되며, `public.*`나 `id_registry.json`의 내용이 **Stages 1–8 Fact DB로 역주입되어서는 안 됩니다.**
- **대용량 바이너리 분리 원칙**: KOGL-1 고지도 원본 이미지(12장) 및 e뮤지엄 인쇄물·신문지면 이미지는 DB BLOB으로 넣지 않고, 오브젝트 스토리지(R2/S3) 키(`r2_object_key`)와 메타데이터·GCP 캘리브레이션만 `hso_fact`에 적재합니다.

---

## 2. v4 구축에 사용된 전체 RAW 소스 인벤토리

v4 지식그래프(`fact_kg_unified.ttl`) 구축에 투입된 원천은 **Stage 1 `INPUT_FACT` 61개 데이터셋**과 **Stage 2–3 보조 원천 4종**으로 구성됩니다.

### 2.1 Stage 1 `INPUT_FACT` 61개 데이터셋 요약 (카테고리별)

> 전체 61종의 정확한 상대경로·금지 컬럼·필터 규칙·대상 테이블은 [`raw_datasets_catalog.csv`](./raw_datasets_catalog.csv) 및 [`raw_migration_manifest.json`](./raw_migration_manifest.json) 참조.

| 카테고리 | 데이터셋 수 | 주요 제공기관 | 라이선스 분포 | KG 적재 규모 (기준치) | 주요 대상 DB 테이블 |
| --- | ---: | --- | --- | --- | --- |
| **`map`** (고지도 원본) | 12 | 서울역사박물관·서울역사아카이브 | `KOGL1` 12 | 12 `MapSource` (로컬 확인) + 3종 15 GCP | `historical_sources`, `map_calibrations` |
| **`weather`** (일별 기상) | 1 | 기상청 (서울 108) | `KOGL1` 1 | **365** `WeatherObservation` | `historical_sources`, `weather_observations` |
| **`ndl`** (경성도시계획 전사) | 5 | 일본 국립국회도서관 (1927) | `PublicDomain` 5 | 도로폭 **23**, 전차승하차 **20**, 통계 **105+** | `spatial_entities`, `movement_patterns`, `statistical_observations` |
| **`kosis`** (공식 통계) | 17 *(16 파싱 + 1 목록)* | 통계청 KOSIS (1920–1930) | `KOGL1` 17 | **6,700+** `StatisticalObservation`, **4** `DemographicGroup` | `statistical_observations`, `demographic_groups` |
| **`event`** (1차 사건·연표·문서) | 3 | 국사편찬위원회 | `KOGL1` 3 | **1,935** `HistoricalEvent` (+8 단절 앵커) | `historical_sources`, `historical_events` |
| **`gap`** (결호·공백 표) | 3 | 국중도·원천 아카이브 현황 | `KOGL1` 3 | **24** 아카이브/신문 결호 `EvidenceGap` | `historical_sources`, `evidence_gaps` |
| **`archive_meta`** (사진·지도·도서·신문·유산·백과) | 16 *(15 파싱 + 1 중복스킵)* | 서울역사아카이브·국중도·국중박·국가유산청·한중연 등 | `KOGL1` 12, `CheckRequired` 3, `PublicDomain` 1 | **18,487** `HistoricalSource` (`MapSource` 453, `PhotoSource` 6,196, `NewspaperSource` 5,086, `LiterarySource` 3,069 등) | `historical_sources` |
| **`artifact_meta`** (박물관·e뮤지엄 유물) | 3 | 서울역사박물관·국립중앙박물관 e뮤지엄 | `KOGL1` 1, `CC_BY_NC_Internal` 1, `CheckRequired` 1 | **2,223** (`seoul_museum` 1,862 + `emuseum_1926` 256 + `emuseum_print` 105) | `historical_sources` |
| **`magazine_index`** (잡지 발행이력 집계) | 1 | 국사편찬위원회 근현대잡지자료 | `CC_BY_NC_Internal` 1 | 53,628행 집계 → **60** `Publication` 구간 | `historical_sources`, `material_objects` |
| **합계** | **61** *(59 직접 파싱 + 2 참조/중복)* | — | `KOGL1` 49, `PublicDomain` 6, `CheckRequired` 4, `CC_BY_NC_Internal` 2 | **20,867** `HistoricalSource` + 도메인 Fact **9,300+** | `hso_fact.*` |

> **2개 비직접 파싱 데이터셋 처리**:
> - `kosis_table_catalog_1926` (`통계표 목록.csv`): 62개 통계표 카탈로그 인덱스 전용(`build_kg.py`는 본표 `kosis_stats_1926_all`을 직접 파싱). DB 마이그레이션 시 `hso_fact.raw_datasets` 메타 카탈로그에만 등재.
> - `news_1926_oct1_window` (`10_1926년_10월1일_앞뒤_신문.csv`): `newspaper_headlines_1926` (269,612행)의 부분집합이므로 중복 적재 방지를 위해 스킵.

### 2.2 Stage 2–3 보조 원천 (ETL 코드·JSON에서 DB로 이관해야 할 데이터)

엔진과 DB를 완전히 분리하려면 현재 `ontology-ax/etl/` 코드와 JSON에 담긴 아래 4종도 반드시 `hso_fact` 테이블 시드로 이관해야 합니다.

1. **Stage 2 시각 판독 패킷 (`etl/visual_transcriptions/map_1924_seo51844_sec28.json`)**
   - KOGL-1 1924년 경성시가지도(서51844, `27c60294-3065-4188-9f1a-51ad5d90bca8`) 단성사·종로3가 구역 시각 판독 **28동** (신규 26동 + 기존 랜드마크 병합 2동: `danseongsa_1918`, `myeongwolgwan_1926`).
   - 교차 검증 결과: 1926년 신문/도서 교차확인 `Confirmed` **4동**, 시간 연속성 추정 `Generalized` **21동**, 1926년 화재/변동 기사 발견 `Conflicted` **1동**, 아카이브 교차 링크 **66건**, 건물별 외관·내부 공백 `EvidenceGap` **26건**, 1급 `Signboard` **26건**.
   - 대상 테이블: `spatial_entities`, `architectural_parts`, `evidence_gaps`, `entity_source_links`, `historical_events`.
2. **GIS 기준점 & 고지도 GCP 캘리브레이션 (`etl/georef.py`)**
   - `SPACE_GEO_CONFIGS` 3개 블록(`danseongsa_150m_block`, `bonjeong_150m_block`, `yukuijeon_1790_block`)의 원점 WGS84 위경도·도로 방위각.
   - `HISTORICAL_MAP_CALIBRATIONS` 3개 KOGL-1 고지도(`map_1927_jongno`, `map_1920s_negeori`, `map_1917_gyeongseong`)의 각 5개 지상기준점(총 **15 GCP**).
   - 대상 테이블: `spatial_entities` (`TargetBlock`), `map_calibrations`.
3. **1차 사료 기반 공간·단절 앵커 시드 (`etl/build_kg.py`)**
   - 공간 계층 3레벨(`gyeongseong` → `jongno_district` → `danseongsa_150m_block`), 건축 원형 6종(`architectural_archetypes`), 블록 인프라 8건(종로·돈화문로·수표로·골목 2·북영천·파자교·전차궤도), 생애주기 대체 랜드마크 4건(`danseongsa_1918→1934`, `myeongwolgwan_1926→1928`), 이면 공백 필지 2건, 원경 4건, 구조 단절 사건 8건, 제도 규칙 2건(`rule_left_traffic_1921`, `rule_film_censorship_1926`).
   - 대상 테이블: `spatial_entities`, `spatial_relations`, `architectural_archetypes`, `architectural_parts`, `interior_spaces`, `historical_events`, `regulatory_rules`.
4. **개체 해소·이표기·중복 사진 사전 (`etl/entity_resolution.py`)**
   - `CANONICAL_ALIASES` 11개 대표 개체군(한자·구철자·영문 이표기 + 동명이명 분리 규칙: `京城(서울)` ⊥ `鏡城(함경북도)`), `KNOWN_IDENTICAL_SOURCES` 재수록 동일 사진 1쌍(`H-TRNS-75529-807` ↔ `H-TRNS-74680-804`), 사건 중복 클러스터 키 9종.
   - 결과 기준치: `skos:altLabel` **23,162건**, `owl:sameAs` **372건** (archiveId 병합 255 + 사건 클러스터 116 + 재수록 사진 1), 동명이명 경고 **0건**.
   - 대상 테이블: `entity_aliases`, `source_same_as`.

---

## 3. 마이그레이션 절대 배제 목록 & 거버넌스 게이트

### 3.1 Zero-Leakage 차단 목록 (`BLIND_GT` 15패턴 — Fact DB 혼입 금지)

블라인드 평가 정답지·팀 수작업 결론·출력 어댑터 레지스트리는 Fact DB 적재 파이프라인에서 즉시 거부(`LeakageViolationError`)해야 합니다.

- `04_정리_문서`, `1926_단성사_네거리_고증_기준`, `1926_들어갈_공간과_내부_요소`, `4_회의_정리`, `다섯_집_물건_60가지`
- `11_단성사_배치표`, `12_단성사_건물과_관객_자료`, `08_팀_사료표`, `시트_1926배치표`, `단성사_장면후보`, `시트_기술문화`, `시트_연도별사료`
- `1927_경성시가도_팀_장소표시`, `02_기준_사진`
- `id_registry.json` *(단, Stage 9 출력 전용 `hso_fact.stage9_canonical_bridge` 테이블만 별도 분리 적재)*

### 3.2 저작권·대용량 제외 목록 (`EXCLUDED_RAW` 8패턴 + 금지 컬럼 3종)

- **파일 차단(8패턴)**: `신문 글 `, `문학 작품.csv`, `잡지 글.csv`, `민족문화대백과_본문`, `사료DB.sqlite`, `사료.sqlite`, `사료_전체.xlsx`, `00_한눈에_보기.xlsx`
- **행 내 금지 컬럼 즉시 드롭(3종)**:
  - `docs_prosecution_1926`: `본문(있는 것만)`
  - `verified_primary_25_30`, `verified_primary_20_24`: `장면 활용`, `읽은 내용`

### 3.3 라이선스·연도 의미·PII 거버넌스 기준치 (`fact_kg_unified.ttl` 실측)

| 거버넌스 축 | 항목 | 기준 건수 | DB 강제 정책 (`hso_fact_schema.sql`) |
| --- | --- | ---: | --- |
| **LicensePolicy** | `KOGL1` | 18,004 | `publish_ok = true` 허용 (PII=false 시) |
| | `CheckRequired` | 2,267 | `publish_ok = false` 강제 (`CHECK` 제약) |
| | `CC_BY_NC_Internal` | 292 | `publish_ok = false`, 내부 연구·집계 전용 |
| | `PublicDomain` | 122 | `publish_ok = true` 허용 |
| | `KOGL4` | 117 | `publish_ok = false`, `allows_derivative_3d = false` (3D 텍스처 가공 금지) |
| | `KOGL2` | 65 | `publish_ok = false` (비영리 제한) |
| **PublishOk** | `true` / `false` | **17,948** / **2,919** | `chk_sources_publish_governance` DB 제약으로 위배 행 INSERT 불가 |
| **DateSemantics** | `CaptureOrEventDate` | 9,105 | 실제 촬영·발행·사건 일자 |
| | `PublicationDate` | 6,654 | 수록 도서·간행물 발행일(촬영 시점과 구분) |
| | `UnknownPlaceholderRange` | **4,705** | 1910–1945 임시 범위 — 단독 연도 `Confirmed` 확정 금지 |
| | `SurveyReferenceDate` | 401 | 측량·통계 조사 기준 시점 |
| | `RevisionPrintDate` | 2 | 지도 수정 인쇄일 |
| **PII 플래그** | `exposes_real_person_pii=true` | **1** | `e뮤지엄` 아동 얼굴/실명 1건(`어린이 7권 70쪽`) — 공개·모델 전송·파생 전면 차단 |
| **VerificationLevel** | `metadata_only` / `unparsed_remote_image` / `page_image` / `full_text` / `visual_transcribed` | 20,039 / 496 / 295 / 23 / 14 | `unparsed_remote_image` 496건은 Stage 2 VLM 시각 판독 대기열 인덱스(`idx_hs_unparsed_maps`) 제공 |

---

## 4. HSO-AX v4 엔진 런타임 쿼리 ↔ 독립 Fact DB 매핑 계약

엔진을 `.ttl` 파일 대신 `hso_fact` DB 리포지토리(`DbFactRepository`)로 교체할 때, [`kg/sparql_queries.py`](../../kg/sparql_queries.py) 및 [`reasoning/environment_reasoner.py`](../../reasoning/environment_reasoner.py)가 호출하는 **모든 런타임 조회 계약**은 아래 테이블·인덱스로 1:1 대체됩니다.

| v4 엔진 메서드 / 추론기 | 조회 대상 테이블 (`hso_fact.*`) | 핵심 필터 / 인덱스 |
| --- | --- | --- |
| `get_available_blocks()` | `spatial_entities` | `entity_class = 'TargetBlock'` |
| `get_source_inventory_summary()` | `historical_sources` | `GROUP BY source_class` |
| `get_block_meta(block_uri)` | `spatial_entities` | `PK (entity_uri)` + `parent_space_uri` self-join |
| `get_spatial_infrastructure(block_uri, date)` | `spatial_entities`, `spatial_relations` | `idx_se_parent_class`, `valid_from/valid_to` 구간 필터 |
| `get_buildings_and_zones(block_uri, date)` | `spatial_entities` | `parent_space_uri = block_uri` + 조상 공간의 `HorizonLandmark` |
| `get_building_parts(building_uri)` | `architectural_parts` | `idx_ap_building` (`Roof`/`Wall`/`Window`/`Entrance`/`Signboard`) |
| `get_interior_spaces(building_uri)` | `interior_spaces` | `idx_is_building` |
| `get_object_states(object_uri)` | `object_states` | `object_uri` (`initial_state`, `transitions_to_uri`) |
| `get_allowed_object_catalog(date)` / `get_temporally_excluded_objects()` | `material_objects` | `idx_mo_class_dates`, `idx_mo_roles (GIN)` |
| `get_source_samples_for_context(date)` | `historical_sources` | `idx_hs_publish_safe` (`exposes_real_person_pii = false`) |
| `get_actors_for_block(block_uri, date)` | `demographic_groups` | `idx_demo_space_dates` (블록 + 조상 공간) |
| `get_exclusions_for_space(block_uri, date)` | `exclusion_constraints` | `applies_to_space_uri IN (block + ancestors)` |
| `get_events(block_uri, date)` | `regulatory_rules` UNION `historical_events` | `idx_ev_dates`, `idx_ev_discontinuity` |
| `get_archetypes(cultural_context)` | `architectural_archetypes` | `cultural_context` (중정형 vs 연립형 판별 근거) |
| `get_evidence_chain(entity_uri)` | `entity_source_links` JOIN `historical_sources` | `idx_esl_entity` (`supportedBy`/`generalizedFrom`) |
| `get_tram_surveys(limit)` | `movement_patterns` | `ORDER BY passengers_boarded DESC` |
| `EnvironmentReasoner` (당일 + 전날 강수 `damp`) | `weather_observations` | `idx_weather_space_date` (`observed_date IN (D, D - 1 day)`) |
| `GeneralizationEngine` (동시대 동종 통계 집계) | `statistical_observations`, `spatial_entities` | `idx_stat_cat_year`, `idx_se_role` |
| `Stage 2` 미판독 고지도 자동 탐색 | `historical_sources` | `idx_hs_unparsed_maps` (`verification_level='unparsed_remote_image'`) |

---

## 5. 기존 `supabase/` (`public.*`)와의 Stage 9 연계 매핑

| `hso_fact.*` (엔진 입력 Fact DB) | Stage 9 변환 | `public.*` (`supabase/001_init_schema.sql`) |
| --- | --- | --- |
| `historical_sources` (`publish_ok=true`, 비PII) | 검수 승인(`review_status='approved'`) | `public.rag_sources` (`source_origin='ontology_ax'`) |
| `spatial_entities` + `material_objects` | `stage9_canonical_bridge` (`id_registry.json`) | `public.entities` (`place_*`, `item_*`, `infra_*`, `zone_*`, `actor_*`) |
| v4 블루프린트 산출 좌표·회전·티어 | Three.js 좌표 변환 (`z = -local_y`) | `public.placements` (`tier_1~3`, `horizon_zone`) |
| `entity_source_links` + 검증된 고증 진술 | `epistemic_status` → `evidence_level` | `public.claims` + `public.claim_evidence` |
| `spatial_relations` + `replaces_structure_uri` | 1–2 hop 그래프 투영 | `public.relations` (`origin_type='raw_fact'\|'inferred_owl'`) |

---

## 6. 단계별 마이그레이션 실행 순서 및 검증 SQL

### 실행 순서
1. **Phase 0 (스키마·게이트 준비)**: [`hso_fact_schema.sql`](./hso_fact_schema.sql) 적용 및 적재 파이프라인에 [`raw_migration_manifest.json`](./raw_migration_manifest.json)의 `strict_exclusion_blocklist` 로드.
2. **Phase 1 (원천 등록 및 사료 메타 적재)**: `raw_datasets_catalog.csv` → `hso_fact.raw_datasets`(61행) 적재 후, 59개 직접 파싱 데이터셋에서 `historical_sources`(20,867행) 적재 (금지 컬럼 3종 드롭 확인).
3. **Phase 2 (지리·고지도·시각 판독 적재)**: `map_calibrations`(3건/15 GCP) → `architectural_archetypes`(6건) → `spatial_entities`(공간계층·인프라·랜드마크·NDL 도로 23건·서51844 시각판독 26건) → `architectural_parts` → `interior_spaces` → `spatial_relations`.
4. **Phase 3 (시계열·통계·사건·공백·간행물 적재)**: `weather_observations`(365행) → `statistical_observations`(6,828행) → `demographic_groups`(4행) → `movement_patterns`(20행) → `historical_events`(1,945행) → `regulatory_rules`(2행) → `evidence_gaps`(52행) → `material_objects`(잡지 60행).
5. **Phase 4 (개체 해소·근거 체인 연결)**: `entity_aliases`(23,162행) → `source_same_as`(372행) → `entity_source_links` (아카이브 교차링크 포함).
6. **Phase 5 (Stage 9 브리지 별도 적재)**: `adapters/sidaegyeong/id_registry.json` → `stage9_canonical_bridge` (Stage 1–8 읽기 권한과 DB Role 분리 권장).

### 마이그레이션 완료 검증 SQL (Parity & Governance Check)

```sql
-- 1) 원천 데이터셋 및 사료 거버넌스 기준치 확인
SELECT COUNT(*) AS dataset_cnt FROM hso_fact.raw_datasets; -- 기대값: 61
SELECT license_policy, COUNT(*) FROM hso_fact.historical_sources GROUP BY 1 ORDER BY 2 DESC;
-- 기대값: KOGL1=18004, CheckRequired=2267, CC_BY_NC_Internal=292, PublicDomain=122, KOGL4=117, KOGL2=65 (총 20,867)

-- 2) 거버넌스 위반 0건 검증 (0행이어야 통과)
SELECT source_uri, license_policy, publish_ok, exposes_real_person_pii
FROM hso_fact.historical_sources
WHERE publish_ok = true
  AND (license_policy NOT IN ('KOGL1', 'PublicDomain') OR exposes_real_person_pii = true);

-- 3) 핵심 도메인 행 수 동등성 검증
SELECT 'weather' AS tbl, COUNT(*) FROM hso_fact.weather_observations          -- 365
UNION ALL SELECT 'stats', COUNT(*) FROM hso_fact.statistical_observations     -- 6828
UNION ALL SELECT 'events', COUNT(*) FROM hso_fact.historical_events           -- 1945 (is_discontinuity_event=true: 20)
UNION ALL SELECT 'rules', COUNT(*) FROM hso_fact.regulatory_rules             -- 2
UNION ALL SELECT 'gaps', COUNT(*) FROM hso_fact.evidence_gaps                 -- 52
UNION ALL SELECT 'publications', COUNT(*) FROM hso_fact.material_objects      -- 60+
UNION ALL SELECT 'same_as', COUNT(*) FROM hso_fact.source_same_as             -- 372
UNION ALL SELECT 'aliases', COUNT(*) FROM hso_fact.entity_aliases;            -- 23162

-- 4) Zero-Leakage 점검 (0행이어야 통과)
SELECT source_uri, label_ko FROM hso_fact.historical_sources
WHERE label_ko ~ '(04_정리_문서|11_단성사_배치표|12_단성사_건물과_관객_자료|08_팀_사료표|다섯_집_물건_60가지)';
```
