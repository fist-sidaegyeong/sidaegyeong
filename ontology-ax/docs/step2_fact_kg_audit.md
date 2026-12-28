# Step 2 검수 리포트: 원천 Fact 중심 ETL 재구축 및 1급 RDF 정규화 (v2.1 · 검수 2)

> [!IMPORTANT]
> 업데이트된 `REFACTORING_DIRECTIVE.md`(1-1절 표준 계층 트리 · `ObjectState` · `hasEnvironmentCondition` · 인물 직접 귀속 · 150×150m 순수 원도 무명 필지 분리)까지 반영한 최종 Step 2 완료 결과입니다. **승인 후 Step 3(엔진 탈하드코딩)로 진행합니다.**

---

## 1. 반영된 핵심 변경 산출물

| 파일 | 역할 및 변경 요약 |
|---|---|
| [hso_core.ttl](file:///Users/bae/.gemini/antigravity/scratch/historical-space-ax/ontology/hso_core.ttl) | **HSO v2.1 1급 RDF 확장**:<br>• **객체 상태**: `hso:ObjectState`, `hso:hasState`, `hso:initialState`, `hso:transitionsTo`, `hso:stateKey`, `hso:isInitialState`, `hso:transitionTrigger`, `hso:visualChangeSpec`<br>• **공간별 환경 조건**: `hso:hasEnvironmentCondition` (`hasWeatherObservation`·`hasLightingProfile`·`hasSurfaceProfile` 상위 속성), `hso:ThermalProfile`, `hso:AcousticProfile`, `hso:lightSourceType`, `hso:crowdDensityLevel`, `hso:acousticNote`, `hso:thermalNote`<br>• **인물 직접 귀속**: `hso:followsMovementPath` (`performsBehavior` 하위 속성), `hso:targetsObject`, `hso:targetsSpace`<br>• **상호작용·통계·구조단절**: `hso:InteractionFunctionType` 7종(`show_info`, `open_source`, `inspect_object`, `change_state`, `show_process`, `compare`, `trigger_event`), `hso:StatisticalObservation`, `hso:PublicationStatus` 4종, `hso:replacesStructure`, 건축 부재 1급 속성 35종, 레거시 `*SpecJson` 5종 `owl:deprecated true` |
| [hso_shapes.ttl](file:///Users/bae/.gemini/antigravity/scratch/historical-space-ax/shacl/hso_shapes.ttl) | **W3C SHACL v2.1 게이트**: `ObjectStateShape`, `ChangeStateBindingShape` (`change_state` 바인딩 객체의 `hso:hasState` 의무화), `InteractionFunctionShape` (`open_source`의 `publishOk=false`/PII 차단), `StatisticalObservationShape`, `NoDeprecatedJsonBlobShape` (SHACL Core `maxCount 0`) |
| [raw_manifest.py](file:///Users/bae/.gemini/antigravity/scratch/historical-space-ax/etl/raw_manifest.py) | **Stage 1 RAW Fact 매니페스트 & 제로 누수 가드레일**: 허용 1차 원천 `INPUT_FACT` 43개 명시, `BLIND_GT` 15개 패턴(`04_정리_문서`, `1927_경성시가도_팀_장소표시`, `11_단성사_배치표`, `시트_1926배치표`, `02_기준_사진` 등) 및 `EXCLUDED_RAW` 8개 패턴 접근 시 `LeakageViolationError` 즉시 차단 |
| [build_kg.py](file:///Users/bae/.gemini/antigravity/scratch/historical-space-ax/etl/build_kg.py) | **순수 1차 Fact ETL (팀 ①~⑥ · 점선 배치 전면 배제)**:<br>• 150×150m 빨간 네모는 검증 요청 범위(Query Area)로만 사용<br>• 150m 블록 내 확인 건축물은 순수 1927 원도·원천 사료로만 입증되는 **5동**(`단성사 1918/1934`, `명월관 1926/1928`, `파출소`)으로 한정하고, 종로2가 `영창서관`은 `jongno_district` 동시대 비교 사례로 분리<br>• 고지도 원도상 나머지 **8필지**는 업종/상업·주거 사전 분류 없이 전원 `unidentified_map_parcel` + `EvidenceGap`으로 중립 적재<br>• `ObjectState` 112건, 공간별 `hasEnvironmentCondition` 8건(대로·골목·단성사 실내 구획별 조도/노면/음향) + 기상 365일 1급 RDF 적재 |

---

## 2. 통합 Fact KG 규모 및 1급 RDF 현황

| 출력 파일 | 트리플 수 | 비고 |
|---|---:|---|
| [spatial_facts_kg.ttl](file:///Users/bae/.gemini/antigravity/scratch/historical-space-ax/kg/spatial_facts_kg.ttl) | 1,112 | KOGL-1 고지도 6종, NDL 도로폭 23건, 블록 확인 건축물 5동 + 지구 비교 사례 1동, 무명 필지 8필지, 공간별 환경 조건 8건, 원경 4건 |
| [stats_events_kg.ttl](file:///Users/bae/.gemini/antigravity/scratch/historical-space-ax/kg/stats_events_kg.ttl) | 39,814 | 기상 365일, NDL 전차 승하차 20지점, NDL·KOSIS `StatisticalObservation` 2,358건, 1926 인구집단 4건, 1차 사건 448건 + 단절 사건 8건 + 규칙 2건 + 결호/공백 24건 |
| [archive_evidence_kg.ttl](file:///Users/bae/.gemini/antigravity/scratch/historical-space-ax/kg/archive_evidence_kg.ttl) | 32,469 | `원문확인_목록` 객관 서지 293건(`장면 활용` 차단), 잡지 발행이력 56건 + **`ObjectState` 112건**, e뮤지엄 메타 105건, 사진·유물·도서·국가유산청·신문·유리건판 |
| **[fact_kg_unified.ttl](file:///Users/bae/.gemini/antigravity/scratch/historical-space-ax/kg/fact_kg_unified.ttl)** | **81,001** | **3계층 통합 + 개체 해소 (`skos:altLabel` 4,987 · `owl:sameAs` 108 · 동명이명 경고 0)** |

---

## 3. 검증 결과 요약

| 검증 항목 | 결과 | 세부 근거 |
|---|---|---|
| Stage 1 매니페스트 1차 원천 해소 | **PASS (43/43)** | 누락 0건 |
| `BLIND_GT` 접근 차단 단위 테스트 | **PASS (15/15)** | 모든 2차 정리 문서·팀 장소표시도 접근 차단 |
| 통합 KG 누수 토큰 / JSON 블롭 스캔 | **PASS (0 / 0)** | `deprecated_json_blob_triples = 0`, `leakage_token_hits = []` |
| W3C SHACL — `spatial_facts_kg` (OWL 2 RL 포함) | **CONFORMS** | 위반 0건 |
| W3C SHACL — 전체 `fact_kg_unified.ttl` (81,001 triples) | **CONFORMS** | 위반 0건 |
| W3C OWL 2 RL 자동 추론 | **PASS** | 3,884 → 10,557 triples (**+6,673 추론**; `RequiresDisclosureEntity` 8, `UnverifiedDateSource` 17, `DerivativeProhibitedSource` 15, `spatiallyContains` 107) |
| W3C SHACL 음성 차단 게이트 (기존 10 + v2.1 신규 5) | **PASS (15/15)** | `change_state_without_object_state`, `open_source_non_publishable`, `open_source_pii`, `deprecated_json_blob`, `invalid_stat_obs` 포함 전원 차단 |

### SPARQL 확인 결과 (신규 보강 항목)
- **단성사 150m 블록 필지 정직 분리**: `map_footprint_confirmed` 5동(`theater` 2, `korean_restaurant` 2, `police_box` 1) vs `map_parcel_evidence_gap` **8필지 전부 `unidentified_map_parcel`** (팀 ①~⑥·점선 임의 배치 0건).
- **공간별 환경 조건 (`hso:hasEnvironmentCondition`)**: `종로 대로`(조도·노면), `돈화문로`(노면), `봉익동·돈의동 서측 골목`(조도·노면), `묘동 동측 이면 골목`(노면), `단성사 매표구·현관`(조도), `단성사 1·2층 관람석`(조도·음향) 8건 + 기상 365일(`hasWeatherObservation ⊑ hasEnvironmentCondition`).
- **객체 상태 (`hso:ObjectState`)**: 56개 `Publication` 인스턴스에 `closed_cover` ↔ `opened_spread` 112개 1급 상태 노드 및 전이(`hso:transitionsTo`) 적재 완료.

---

## 4. 다음 단계 (승인 후 진행)

승인해 주시면 **Step 3 (엔진 탈하드코딩 — `reasoning/`, `ax_nodes/` 도메인 상수 0%화 + `epistemic_engine.py` 어휘 버그 수정)**로 진행하겠습니다.
