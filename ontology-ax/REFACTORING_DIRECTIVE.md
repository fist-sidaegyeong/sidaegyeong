# HSO-AX 아키텍처 전면 개편 지침 (Model Purity & RAW Fact 기반 전환)

> 본 지침은 사이드 검수(/btw)에서 확정된 설계 원칙과 구조 개선 요구사항을 본 채팅 작업에 그대로 인계하기 위한 공식 기준서입니다.

---

## 0. 핵심 원칙 (절대 타협 금지)

- **"프로토타입"의 의미**: 검증 대상 **영역만 셀렉(단성사 150×150m)**하는 것이지, **모델 자체를 프로토/하드코딩 수준으로 타협해서는 안 된다.**
- **모델 목표**: 사람(맨파워)이 사료를 분석해 판단·배치한 기획/정리 결과(`04_정리_문서`, `1927_경성시가도_팀_장소표시`, `11_단성사_배치표`, `시트_1926배치표`, 팀의 임의 배치도 등)를 입력이나 전제로 베껴 쓰는 것이 아니라, **오직 1차 원천 사료(Fact)와 순수 고지도 원도만으로 온톨로지·지식그래프·추론 모델이 공간 구성과 배치를 스스로 도출(출력)**하는 것.
- **절대 사용 금지 자료 vs 테스트 요청 에리어 구분**:
  - **테스트 요청 에리어(허용)**: 단성사 네거리 중심 **150×150m 영역(빨간 네모 바운딩 박스)**은 모델에 *"이 영역을 생성하라"*고 넘기는 **검증 요청 범위(Query Area)**로만 사용한다.
  - **절대 사용 금지 (입력·전제·기본 배치 틀 모두 전면 배제)**: `1927_경성시가도_팀_장소표시` 이미지 자체와 그 안에 사람이 찍어 둔 **①~⑥ 번호 표시 및 점선 "우리가 놓을 자리"(⑤설렁탕집·⑥골목 집 한 채 등)**, 그리고 `04_정리_문서`(고증 기준·내부 요소·물건 60가지·회의 정리), `11_단성사_배치표`, `12_단성사_건물과_관객_자료`, `08_팀_사료표`, `시트_1926배치표`, `02_기준_사진` 등 **사람이 가공·선정·배치한 모든 2차 기획/정리 자료를 모델 입력·규칙·기본 슬롯에서 완전 제거**한다.
  - 지도 입력은 반드시 번호·점선 표시가 없는 **순수 1차 원천 고지도 원도**(`1927_경성시가도_종로일대.jpg`, `1920년대초_경성시가도_네거리.jpg`, `1917_경성지형도.jpg` 등)와 원천 사료 Fact만 사용한다.
- **검증 집중 대상**: **단성사 150×150m에만 집중**한다. 억지로 가짜 타 공간·타 시대(본정·육의전 등) 데이터를 수기 제작하는 데 리소스를 쓰지 말고, **엔진 코드 도메인 하드코딩 0%**로 구조적 범용성을 보장하면서 단성사 150×150m의 원천 사료 깊이·추론 정확도·블라인드 평가 완성도에 모든 역량을 집중한다.
- **연산 노드 설계 자유도**: 초안으로 제시된 13개 API 규격에 **기계적으로 국한하지 않는다.** 온톨로지 추론·데이터 흐름상 필요하면 노드를 **추가·분할·통합·재정의**한다(예: 사료 Fact 검색/시간 필터링/사료공백 판정/월드 좌표 어댑터 노드 신설, 얇은 패스스루 노드 통합 등).
- **출력 경계 원칙 (명세 전용 · 실행 분리)**: 최종 블루프린트의 출력 범위는 **`공간 구조 + 객체 정보 + 인물 구성 + 행동 정의 + 상호작용 명세 + 고증 근거`**까지 포함한다. 단, **실제 움직임을 재생하거나 Function을 런타임 실행하는 과정은 후속 구현(렌더링/엔진) 영역으로 분리**하며, 본 생성 모델은 후속 공정이 이를 구현하는 데 필요한 구조화된 명세까지만 생성한다.
- **검수 게이트**: 각 단계가 끝날 때마다 **멈추고 사용자 검수**를 받은 뒤 다음 단계로 넘어간다. (임의로 4차까지 한 번에 밀어붙이지 말 것.)

---

## 1. 공식 정방향 추론 파이프라인 (9단계 뼈대)

초안 13개에 얽매이지 않고, 아래 **인과적 추론 파이프라인**을 공식 아키텍처 뼈대로 채택한다:

```text
1. 사료 (RAW 1차 원천 데이터)
     ↓
2. 개체 / 속성 / 관계 추출                 [가상 LLM 슬롯: 비정형 사료 파싱 확장점 / 초기: 로컬 파서]
     ↓
3. 지식그래프 구축 (RDF Fact KG)           [로컬 심볼릭 고정: 정규화 · 동일 개체 식별 · 출처/라이선스 부착]
     ↓
4. 온톨로지 기반 관계 추론 (OWL 2 RL)      [로컬 심볼릭 고정: 포함·인접·불연속·추정표기의무 자동 추론]
     ↓
5. 공간 제약 및 후보 도출                  [로컬 심볼릭 고정: 시공간 필터 · 배제규칙 · 보행/원경 분리 · 허용 후보집합]
     ↓
6. 일반화 및 공백 추론                     [가상 LLM 슬롯 / 초기: KG 동시대 사례 SPARQL 통계 집계]
     ↓
7. 배치 결정 (공간 계층별 합성 서브모듈)   [가상 LLM 슬롯 / 초기: 로컬 결정론 합성]
     ├── 지형·도로·수로·교량
     ├── 건축물 배치·외관·내부 구획
     ├── 객체·인물·행동/이동·환경 배치
     └── Function 바인딩 (내부 공간·객체 생성 완료 후, 객체 ID 기준 7종 기능 유형 부여)
     ↓
8. 고증 검증 (W3C SHACL + 통합 정합성)     [로컬 심볼릭 고정: 시대착오·저작권·PII·공간충돌 차단 가드레일]
     ├── 위반 발생 시 ──→ (6 또는 7로 위반 사유 피드백 재연산)
     ↓ 통과 시
9. 블루프린트 출력 (렌더링 공정용 IR)      [로컬 심볼릭 고정: 팀 world/ 좌표축(+Z=남) + PR #8 공통 ID/GLB 어댑터 포함]
```

---

## 1-1. 온톨로지 및 최종 블루프린트 표준 계층 구조 (목표 출력 계약)

온톨로지(`hso_core.ttl`)와 최종 블루프린트 IR(`schemas.py`)은 단순 공간 배치를 넘어 **공간 안에서 발생할 수 있는 행동과 상호작용 명세까지** 아래 계층 트리 구조로 일관되게 표현해야 한다:

```text
공간 (Space)
 ├─ 건축물 (Building)
 │   ├─ 외부 구조 (Exterior Structure: 지붕·벽체·창문·출입구·간판 등)
 │   └─ 내부 공간 (Interior Space: 실/구역 단위 구획)
 │       └─ 객체 (Object — 반드시 소속 interior_space_id 또는 space_id에 귀속)
 │           ├─ 속성 (Attributes: 분류·재질·치수·가격·유효기간 등)
 │           ├─ 상태 (State: initial_state, allowed_states, 상태 전이 명세)
 │           ├─ 관련 사료 (Provenance: source_ids, 확신 등급 L1~L3, 추정 배지, 라이선스)
 │           └─ Function (객체 ID 기준 바인딩된 7종 상호작용 명세)
 │
 ├─ 인물 (Actor)
 │   ├─ 사회적 속성 (Social Attributes: 계층·직업·민족·연령·인구 비중 등)
 │   ├─ 외형 및 복식 (Appearance & Costume: 복식 규범·착용 요소·계절 변이)
 │   ├─ 행동 (Behaviors: 인물 ID에 직접 귀속된 행동 정의·조건·대상 객체/공간)
 │   └─ 이동 경로 (Movement Paths: 인물 ID에 직접 귀속된 경유 공간·동선 웨이포인트 명세)
 │
 └─ 환경 (Environment)
     └─ 공간별 환경 조건 (Per-Space Conditions: 블록 기상 베이스라인 + 도로/골목/실내 공간별 조도·광원·바닥재·열환경·음향/혼잡도)
```

- **현재 프로토타입 대비 필수 구조 보완 5가지**:
  1. **계층 연결 일관성**: `건축물 → 내부 공간 → 객체`가 평면 리스트로 흩어지지 않도록 명시적 계층 트리(또는 엄격한 `building_id → interior_space_id → object_id` 트리 매핑)로 출력.
  2. **객체 `상태(State)` 모델 신설**: `hso:ObjectState`, `hso:hasState`를 온톨로지에 추가하고, 객체 스키마에 `initial_state`·`allowed_states`·`state_transitions`를 포함해 `change_state` Function 명세와 직결.
  3. **인물 ↔ 행동·이동 경로 직접 귀속**: 전역 도로/활동 덤프에서 벗어나, 각 `인물(actor_id)` 하위에 `behaviors`와 `movement_paths` 명세를 직접 연결.
  4. **공간별 환경 조건 세분화**: 블록 전체 단일 프로파일 1개에서 벗어나 `hso:hasEnvironmentCondition`으로 **공간별(`space_id`: 야외 대로, 골목, 개별 내부 공간)** 환경 조건을 명세.
  5. **PR #8 팀 공통 ID·블렌더(GLB) 출력 계약 연동 (`docs/common-id-convention.md`, `world/id_registry.json` v1.0)**:
     - **문법 및 7종 접두사**: 모든 팀 출력 ID는 `^[a-z][a-z0-9_]*$` 준수 (`.001`, 대문자, 공백, 하이픈, 한글 금지). 접두사 7종: `place_`(주요 건물/가게/야외장소), `item_`(실내외 상호작용 객체), `bg_`(`bg_shop_001..028`, `bg_house_001..140`), `infra_`(도로·골목·수로·교량·궤도), `zone_`(공지·원경), `actor_`(인물/NPC), `src_`(사료 원천).
     - **연도/판본 분리**: 기본 `place_id`에 건축 연도(`_1918`, `_1928_new`)를 넣지 않고 메타데이터로 관리. 동일 필지에 두 시대 외형을 교체 배치할 때만 `__<variant>` 사용.
     - **GLB 하위 파츠 & 실내 소품 규칙**: 건물 하위 파츠는 이중 언더스코어(`<canonical_id>__body`, `__roof`, `__signboard`, `__collider`, `__focus`, `__spawn`) 사용. 실내 소품은 부모 ID를 접두로 붙이지 않고 독립 `item_<slug>` 노드로 귀속 (`place_bookstore__item_book_nim` 금지).
     - **좌표계 & 에셋 규격**: `1 unit = 1m`, Blender(`+X=동, +Y=북, +Z=위`) → glTF `+Y Up` → Three.js(`+X=동, +Z=남, +Y=위`, 즉 `z = -local_y`). Draco 압축, 텍스처 최대 `1024px`, 단일 GLB `< 25 MiB` (`<canonical_id>.glb`).
     - **Zero-Leakage 경계 준수**: `world/id_registry.json`은 **오직 Stage 9 World Adapter의 외부 ID/GLB 매핑 설정 파일로만 사용**하며, 레지스트리 내 이야기 장소(`S1~S5`)나 물건 30종 목록을 Stage 1~7 입력 KG·추론 규칙에 절대 역주입하지 않는다.

---

## 2. 현재 구현에서 반드시 걷어내야 할 구조적 문제 5가지

1. **[P1] 정답지 입력 순환 (Data Leakage)**
   - `etl/build_kg.py`의 `build_canonical_spaces_and_rules`(약 900줄)가 `04_정리_문서`(고증 기준·내부 요소·물건 60가지)의 결론을 수기 입력해 그대로 출력하고 있음.
   - 반면 실제 RAW에서 파싱한 `kg/archive_evidence_kg.ttl`(386개 사료 노드)은 `ax_nodes/pipeline.py`(`DEFAULT_KG_PATH = canonical_kg.ttl`)에서 아예 로딩되지 않음.
2. **[P2] 엔진 코드 내 도메인 하드코딩 + 어휘 버그**
   - `reasoning/generalization_engine.py`: `DISCONTINUITY_BARRIERS` 7건, `default_setting_for_role` 10개 업종 템플릿, `resolve_era_reference` 시대 프리셋이 Python 상수(`list`/`dict`)로 하드코딩됨.
   - `ax_nodes/nodes.py`: Node 10 환경 API의 `if "bukchon" in ctx / elif "namchon" in ctx`, Node 12의 `if "late_joseon" in geo.cultural_context` 분기 하드코딩.
   - `reasoning/epistemic_engine.py`: `ExactCaptureDate` / `CC_BY_NC` 어휘명이 `hso_core.ttl`의 실제 어휘(`CaptureOrEventDate` / `CC_BY_NC_Internal`)와 불일치.
3. **[P3] TBox–ABox 단절 (JSON 블롭 우회)**
   - `hso_core.ttl`에 정의된 `Roof`, `Wall`, `Window`, `Entrance`, `Signboard`, `LightingProfile`, `SurfaceProfile`, `isDiscontinuityEvent` 등의 ABox 인스턴스가 0개이며, 세부 정보가 `facadeSpecJson`/`interiorSpecJson`/`costumeSpecJson` 문자열 블롭으로 뭉쳐 있어 OWL 추론기·SHACL·SPARQL이 세부 속성까지 닿지 못함.
4. **[P4] 연산 노드의 경직된 13개 고정·비독립 실행 & 가상 LLM API 슬롯 부재**
   - 초안 13개에 억지로 끼워 맞추다 보니 일부 노드(외관·Function·환경 등)가 얇은 패스스루가 됐고, `/api/v1/nodes/{id}`도 단건 독립 실행이 아니라 매번 전체 파이프라인 재실행 후 슬라이싱 반환.
   - 추후 LLM API를 꽂을 가상 인터페이스/계약이 구조에 분리되어 있지 않음.
5. **[P5] RAW 커버리지 공백 & 팀 저장소(`world/`) 좌표 어댑터 분리**
   - `raw/`의 대부분(KOSIS 통계 14,611행, NDL 전체 전사표, 사료DB, 유물·사진·연표·36년사 등)이 미가공·미연동.
   - 팀이 수작업으로 미리 배치해 둔 기획 배치안(①~⑥ 팀 장소표시도 등)을 모델 입력으로 끌어오지 않되, Stage 9 **출력 어댑터 단계에서만** `sidaegyeong` 저장소의 좌표축(`+z=남쪽`) 및 `TEAM.md`의 `place_id`/`item_id` 포맷 변환을 선택적으로 지원하도록 분리.

---

## 3. 필수 구현 요구사항 (5단계 — 단계별 검수 후 진행)

### Step 1 — RAW 전수 분석 & Fact / 정답지 분리 (첫 번째 검수 포인트)
- `/Users/bae/Documents/27-1/해커톤/raw` 전체 파일 인벤토리 작성.
- 모든 파일을 3분류로 명확히 확정:
  1. **입력 Fact (1차 원천 사료·지도·통계·유물·사진 메타·기상·결호)**
  2. **블라인드 평가 정답지 (`04_정리_문서` 4편 — 입력 KG에서 완전 배제)**
  3. **저장소 제외 (기사 원문/OCR/저작권 미확인 이미지 — 필요 시 비식별 메타·구조화 통계만 추출)**
- `RAW 파일 ↔ 온톨로지 클래스 ↔ 연산 노드` 매핑표 및 **재설계된 연산 노드 구성안(초안 13개에 국한하지 않고 실제 연산 경계 기준 제안)** 작성 후 **사용자 검수 대기**.

### Step 2 — 원천 Fact 중심 ETL 재구축 & RDF 정규화 (두 번째 검수 포인트)
- `build_kg.py`의 수기 결론 900줄 제거 → 원천 RAW 파일(및 외부 구조화 지도/배치 파일)에서 자동 파싱하는 Fact ETL로 재편.
- `archive_evidence_kg`를 파이프라인 KG에 정식 통합 (대용량 사료는 인덱싱/레이어 분리하되 SPARQL로 실제 조회·증거 연결되도록 구성).
- 추론·검증·일반화 대상 속성(불연속 사건 `isDiscontinuityEvent`, 환경 지표 `LightingProfile`/`SurfaceProfile`/`WeatherObservation` 및 공간별 환경 연결 `hasEnvironmentCondition`, 객체 상태 `ObjectState`/`hasState`, 건축 핵심 부재 `Roof`/`Wall`/`Signboard`/층수/재질, 간행물 발행·금지 시점, 업종 사례 분포)을 JSON 블롭이 아닌 **1급 RDF 트리플/노드**로 정규화.

### Step 3 — 엔진 탈하드코딩 (Domain Constants = 0%)
- `reasoning/`, `ax_nodes/` 전체에서 특정 지명(`bukchon`, `namchon`, `late_joseon`, `danseongsa`, `bonjeong`, `yukuijeon`), 연도(`1926`, `1928`, `1934` 등), 업종 템플릿 문자열 상수 **전면 삭제**.
- **Node 3 / Stage 6 (구조물 일반화 및 공백 추론)**: 팀의 수작업 배치표나 임의 슬롯(점선 ⑤설렁탕집·⑥골목집 등)을 전제하지 않고, KG의 **1차 원천 사료(KOSIS 영업소/인구/주택 통계, NDL 도로·흥행장·차량 실측, 원천 신문/아카이브/유물 메타)에서 SPARQL 집계로 최빈 유형과 변이 범위(`[min, typical, max]`)를 직접 산출**.
- **Node 10 (환경)**: 기상 관측 + 전력/가로등/도로/건축 밀도 Fact에서 **환경 프로파일을 계산**.
- **불연속 장벽 & 배제 규칙**: Python 상수 리스트 및 `if "late_joseon"` 삭제 → KG의 `replacesStructure` / `isDiscontinuityEvent` / `ExclusionConstraint` / `validFrom`·`validTo`에서 **OWL/SPARQL 추론으로 도출**.
- `reasoning/epistemic_engine.py` 어휘명 불일치(`ExactCaptureDate`/`CC_BY_NC` → `CaptureOrEventDate`/`CC_BY_NC_Internal`) 수정.

### Step 4 — 9단계 파이프라인 독립 실행화 + 가상 LLM API 슬롯 구조 도입 (세 번째 검수 포인트)
- Section 1의 **공식 9단계 파이프라인**을 기준으로 연산 노드를 재구성 (필요 시 Stage 7 내부에 공간 계층별 서브모듈 배치).
- 공통 노드 실행 아키텍처 도입 (`BaseNodeExecutor` + `NodeContextPacket` + `VirtualLLMClient` + `node_registry` 설정):
  - **로컬 심볼릭 고정 단계 (3·4·5·8·9)**: 지식그래프 구축, OWL 2 RL 추론, 시공간 제약·후보 도출, W3C SHACL·통합 고증 검증(LLM 환각 차단 가드레일), 블루프린트 출력.
  - **가상 LLM 슬롯 부여 단계 (2·6·7)**: 개체/속성/관계 추출, 일반화 및 공백 추론, 배치 결정(세부 외관·내부·객체·인물·행동·기능·환경 합성).
    - 백엔드 모드: `local_symbolic` | `virtual_llm` | `live_llm` (단계/서브노드별 독립 설정 가능)
    - `virtual_llm` 모드: 추후 실제 LLM에 전달할 **정확한 Prompt Envelope (KG Fact 근거 + 허용 제약 + 금지 규칙 + 출력 JSON Schema)**을 조립·기록하되, **초기 검증 단계에서는 외부 호출 없이 로컬 판단기로 결정론적 실행**.
- **Function API 기능 유형화 규격 (필수 반영)**:
  - 실행 순서: **내부 공간과 객체가 생성된 이후, 확정된 `객체 ID`를 기준으로** 기능을 부여한다.
  - 온톨로지(`hso:InteractionFunctionType`)에 아래 **7종 표준 기능 유형**을 제어 어휘(`owl:NamedIndividual`)로 정의하고, KG의 객체 유형·출처·사건·비교 관계에서 자동 바인딩(및 가상 LLM 슬롯 보강)한다:
    1. `show_info` — 관련 정보 표시
    2. `open_source` — 사료 원문 열람 *(라이선스·`publish_ok` 게이트 연동: 비공개/재배포 금지 원문은 직접 노출 차단, 허용 범위 내 링크만 제공)*
    3. `inspect_object` — 객체 상세 관찰
    4. `change_state` — 객체의 상태 및 외형 변경
    5. `show_process` — 제조·조리 과정 표시
    6. `compare` — 계층별·시기별 차이 비교
    7. `trigger_event` — 특정 사건이나 상황 호출
- 각 단계·노드가 전체 파이프라인을 매번 통실행하지 않고, **의존하는 최소 선행 산출물 또는 직접 전달된 입력만으로 독립 실행/부분 재연산** 가능하도록 분리.
- **최종 블루프린트 IR 계약 준수**: Stage 9 출력은 Section 1-1의 표준 트리(`건축물[외부구조/내부공간→객체(속성/상태/사료/Function)]`, `인물[사회적속성/외형복식/행동/이동경로]`, `환경[공간별 환경 조건]`)와 명세 전용 경계 원칙을 충족해야 한다.

### Step 5 — 단성사 150×150m 집중 블라인드 평가 & 팀 월드(`world/`) 연동 검증
- **단성사 150×150m 집중 블라인드 평가**: 타 공간·타 시대(본정·육의전 등) 수기 데이터 확장은 생략하고, `04_정리_문서`를 입력에서 완전 제외한 **단성사 원천 Fact KG**만으로 블루프린트를 생성 → `04_정리_문서`와 비교해 **재현율(Recall)·정밀도(Precision)·미추론 항목(Gap Analysis)** 리포트 출력.
- **구조적 범용성 검증**: 별도 타 공간 수기 데이터 대신, 엔진 코드 내 **도메인 상수 0개 정적 검사 + 스키마 기반 합성 테스트**로 시대·지역 비종속성을 검증.
- **팀 연동 어댑터 (PR #8 규격 준수)**: Stage 9 출력 어댑터(`ax_nodes/world_adapter.py`)가 외부 설정(`adapters/sidaegyeong/id_registry.json`, PR #8 `world/id_registry.json` 동기화본)을 읽어 내부 온톨로지 ID를 팀 공통 ID(`place_*`/`item_*`/`bg_*`/`infra_*`/`zone_*`/`actor_*`/`src_*`, 정규식 `^[a-z][a-z0-9_]*$`) + Three.js 좌표계(`+X=동, +Y=위, +Z=남`) + Blender GLB 파츠 트리(`<id>.glb`, `<id>__body`/`__roof`/`__signboard`)로 자동 변환 출력.
  - 미합의/유의 항목 연동 메모: `place_myeongwolgwan`은 1926-10-01 기준 `myeongwolgwan_1926`(1928 개축 이전)과 `myeongwolgwan_1928`을 연도 메타로 구분하되 어댑터 출력은 공통 `place_myeongwolgwan`(필요 시 `__1928` variant)로 통합; `place_bookstore` 위치 및 `place_jisin_shoes`(지신/화신양화점) 표기는 팀 합의 결과 반영 가능하도록 레지스트리 설정 분리 유지.
- 완료 후 `pytest` 전체 통과 및 `git diff --check` 검증 후 `feat/ontology-ax-prototype` 브랜치(PR #5) 업데이트.
