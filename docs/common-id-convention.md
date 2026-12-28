# 시대경 공통 ID 규격 및 Blender · API · RAG 통일 가이드

이 문서는 처음부터 새로 구현하는 **3D(Blender/GLB) · 배치(`world/`) · 온톨로지(`ontology-ax`) · RAG · 관람 API/저장소**가 **하나의 공통 ID와 안전 규칙**으로 연결되도록 정한 팀 표준입니다. 특정 DB나 호스팅 벤더에 종속되지 않으며, 기존 PR #3·#4·#5의 원본 이름과 URI는 덮어쓰지 않고 보존합니다.

- 기계 판독용 통합 대응표: [`world/id_registry.json`](../world/id_registry.json)
- 기존 `TEAM.md`의 `place_id`·`item_id`·`source_id` 및 비공개 원문/키 저장소 외부 보관 원칙을 유지합니다.

---

## 1. 공통 ID 문법 및 구분자 규칙 (밑줄 충돌 차단)

1. **기본 ID(`entity_id`)**: `^[a-z][a-z0-9_]*$`
   - **영문 소문자 + 숫자 + 단일 언더스코어(`_`)만 허용**합니다. (기본 ID 안에 `__` 금지)
   - 한글, 대문자, 공백, 하이픈(`-`), 마침표(`.`), 블렌더 복제 접미사(`.001`) 금지.
2. **역할 구분자 (`__<1글자 역할코드>_`)**: 기본 ID의 단일 `_`와 충돌하지 않도록 모든 부가 정보는 고정 토큰으로 분리합니다.

| 구분자 | 역할 | 예시 |
|---|---|---|
| `__v_<버전>` | 시대·외형 변형 (`v`ersion) | `place_danseongsa__v_1918`, `place_myeongwolgwan__v_1926` |
| `__i_<순번>` | 같은 지식 개체의 배치별 인스턴스 (`i`nstance) | `item_book_nim__i_01`, `item_book_nim__i_02` |
| `__p_<파츠>` | 건물·물건의 하위 메시 조각 (`p`art) | `place_danseongsa__v_1918__p_roof`, `item_book_nim__i_01__p_cover` |
| `__m_<보조>` | 비가시 보조 노드 (`m`eta) | `__m_collider`, `__m_focus`, `__m_spawn` |

### 접두사(Prefix) 7종

| 접두사 | 대상 | 클릭 대상 | 예시 |
|---|---|---|---|
| `place_` | 클릭·입장 가능한 주요 건물·가게·야외 장소 | O | `place_danseongsa`, `place_bookstore`, `place_seolleongtang` |
| `item_` | 클릭·관찰 가능한 실내외 물건·소품·게시물 | O | `item_book_nim`, `item_danseong_jubo` |
| `bg_` | 클릭 불필요한 배경 채움 건물 (PR #3 168채 등) | X | `bg_shop_001`~`bg_shop_028`, `bg_house_001`~`bg_house_140` |
| `infra_` | 도로·골목·물길·다리·전차선로 | X | `infra_road_jongno`, `infra_bridge_pajagyo`, `infra_track_jongno_tram` |
| `zone_` | 빈터·공지·원경(지평선) 랜드마크 | X | `zone_danseongsa_lot`, `zone_horizon_donhwamun`, `zone_horizon_ggc` |
| `actor_` | 인물·군중 NPC | 선택 | `actor_korean_general`, `actor_byeonsa_band` |
| `src_` | 사료 원천 (`source_id`) | 비노출 | `src_001` (기관 원번호 `H-TRNS-*` 등은 메타 필드에 별도 보존) |

---

## 2. Blender(GLB) 네이밍 · 다중 배치 · 불변 키 규칙

### ① 같은 물건 여러 개 배치하기 (배치별 ID vs 공통 지식 ID)
예를 들어 책방(`place_bookstore`) 앞 좌판과 뒤쪽 책장에 같은 책 두 권을 놓을 때:
- **공통 지식 ID(`entity_id`)**는 둘 다 `item_book_nim`으로 통일 (API·RAG에서 같은 지식 조회)
- **배치별 ID(`placement_id`)**만 `__i_01`, `__i_02`로 분리

```text
place_bookstore__v_1926                          # 루트 Empty
├── place_bookstore__v_1926__p_body              # 건물 본체 메시
├── place_bookstore__v_1926__p_roof              # 지붕 메시
├── place_bookstore__v_1926__m_focus             # (선택) 카메라 포커스 빈 Empty
├── item_book_nim__i_01                          # [배치 1] 앞 좌판 Empty (클릭 기준)
│   ├── item_book_nim__i_01__p_cover             # 표지 메시
│   └── item_book_nim__i_01__p_pages             # 내지 메시
└── item_book_nim__i_02                          # [배치 2] 뒤쪽 책장 Empty (클릭 기준)
    ├── item_book_nim__i_02__p_cover
    └── item_book_nim__i_02__p_pages
```

- 실내 물건은 부모 ID를 앞에 붙이지 않고 독립된 `item_<slug>__i_<순번>` 노드로 둡니다.

### ② 재수출·하위 메시 클릭에도 유지할 불변 키 (2중 보호)
1. **1차 불변 키: glTF `extras` (Blender Object Custom Properties)**
   - 클릭 대상 루트 Empty에 아래 Custom Properties를 넣고, 내보내기 시 **`Include → Custom Properties` 필수 체크**합니다.
   ```json
   {
     "entity_id": "item_book_nim",
     "placement_id": "item_book_nim__i_01",
     "place_id": "place_bookstore",
     "era_variant": "1926",
     "interactive": true
   }
   ```
2. **2차 Fallback 키: 부모 체인 탐색 + 노드명 파싱**
   - 하위 메시(`item_book_nim__i_01__p_cover`)가 클릭되면 부모 노드로 올라가 최초의 `extras.entity_id`를 읽고, 누락 시 `node.name.replace(/\.\d+$/, '').split('__')[0]`로 `entity_id`를 복원합니다.

### ③ 내보내기 체크리스트 (점진적 로딩 대응)

| 항목 | 확정 규칙 | 비고 |
|---|---|---|
| 파일 분할 | 핵심 건물/소품: `<entity_id>.glb` (변형 분리 시 `<entity_id>__v_<코드>.glb`) | 배경 구역 묶음은 `world_terrain.glb`, `world_bg_ne.glb` 등 |
| 스케일 단위 | `1 Blender Unit = 1 meter` | `Scene Properties → Units → Metric` |
| 축 방향 | 블렌더 `+X = 동`, `+Y = 북`, `+Z = 위` | glTF `+Y Up` 내보내기 시 Three.js(`+X = 동`, `+Z = 남`, `+Y = 위`)와 자동 일치 |
| 피벗 & 변환 | 바닥면(또는 정문 바닥) 중앙 `(0, 0, 0)`, **`Ctrl+A → Rotation & Scale`** 필수 | 음수 스케일·`.001` 접미사 금지 |
| 압축 & 용량 | **Draco 압축 ON**, 텍스처 최대 `1024px`(WebP/JPEG) | 주요 건물 목표 `0.8~2 MB`, 단일 파일 `25 MiB` 미만 (`TEAM.md`) |

---

## 3. 기존 PR #3·#4·#5 원본 보존 및 `obj_` 수동 검토 원칙

- 기존 PR #3(`#1`~`#31`, `S1`~`S5`, `U_S*`/`U_H*`), PR #4(`danseongsa` 등), PR #5 `ontology-ax/kg/unified_kg.ttl`의 **원본 ID와 RDF URI(`https://w3id.org/hso/resource/...`)는 변경하지 않고 `world/id_registry.json`에 그대로 보존**합니다.
- **`obj_*` → `item_*` 자동 치환 금지**:
  - 온톨로지 `obj_*`는 다수 장소 허용 개념(`bookstore,hanok_intellectual`), 빈자리(`hso:AbsentObjectSlot`), 또는 1926-10-01 제외 시점 개체를 포함합니다.
  - 따라서 접두사만 바꿔 자동 확정하지 않고 `mapping_status: "pending_review"`로 등록한 뒤, 사람 검토를 거쳐 `"confirmed"`로 승격합니다.
- **배치 전 `place_id` 허용**: 사료·소장 정보를 먼저 등록할 때는 `item_*`의 `place_id`가 `null`일 수 있으며, 3D 장면 배치 또는 관람 공개 승격 시점에만 `place_id`를 필수로 검증합니다.
- **GLB·manifest 수령 시 등록**: 책방 GLB 및 3D `manifest` 파일은 현재 저장소에 없으므로, 산출물이 준비되면 `world/id_registry.json`의 `entity_id`·`placement_id`와 대조해 반영합니다.

---

## 4. API · RAG 연동 규격 및 안전 규칙 (DB·호스팅 중립)

### ① 표준 연동 흐름 (클릭 → 관람 API → 자유 질문 RAG)
1. **클릭**: 3D 하위 메시 클릭 → `extras`에서 `entity_id`, `placement_id`, `place_id` 추출.
2. **관람 카드 조회 (`GET /api/v1/entities/{entity_id}?place_id=...&scene_date=1926-10-01`)**:
   - 사전 저장된 `title`, `era_period`, `epistemic_status`, `summary`, `holding_institution`, `sources[]`(승인된 출처·URL·표시 순서), `ontology_uri` 반환.
3. **자유 질문 (`POST /api/v1/qa`)**:
   - 요청: `{ entity_id, placement_id, place_id, scene_date, question }`
   - 응답: `{ answer, evidence_level, citations[], external_refs[] }` 형태로 답변과 함께 **근거 수준(`evidence_level`)**을 반드시 구분해 반환합니다.

### ② 권한 게이트 · 청크 기준 · 3단계 출처 구분 표시
- **AI/RAG 투입 게이트**: `review='approved' AND model=1` 조건을 통과한 자료만 임베딩·RAG 색인에 넣습니다. (`model=0` 격리 자료 및 비공개 원문·키 전송 금지)
- **관람 노출 게이트**: `review='approved' AND publish=1 AND relation='confirmed'` 조건을 통과한 요약·발췌·승인 링크만 외부 API로 응답합니다.
- **청크 ID 분할 기준**: 원문 검수·권한 추적이 끊어지지 않도록 1차 분할 단위를 **`source_id + page + zone`**(기사·광고·도판 단위)으로 두고, 영역이 길 때만 `part`로 2차 분할합니다.
  - 형식: `chk_<source_id>_p<page>_<zone>_<part>` (예: `chk_src_001_p02_z01_01`)
- **3단계 출처 구분 (`evidence_level`) — 무조건 거절 대신 출처 경계 투명화**:

| `evidence_level` | 적용 기준 | UI 배지 및 답변 원칙 |
|---|---|---|
| `verified_primary` | 우리 RAG에 검증된 1차 원사료 청크(`primary_verified`)가 있을 때 | `검증 사료 근거` — 승인 발췌(1~2문장) + 출처·소장처 링크 제시 |
| `curated_or_estimated` | 1차 원사료 연결은 없으나 팀 고증 정리(`CuratedRuleSource`)·온톨로지 일반화가 있을 때 | `고증 정리 · 추정` — 직접 원사료 미연결임을 밝히고 고증/추정 맥락 안내 |
| `general_context` | 우리 아카이브에 직접 자료가 없을 때 (LLM 일반 배경지식 또는 웹 검색 Grounding 활용) | `일반 역사 참고 (시대경 출처 없음)` — 아카이브 출처 부재를 명시하고 일반 역사 배경 설명 |

- **단정 금지 예외**: 우리 자료에 없는 출처를 지어내거나, 특정 장면의 미확인 세부 사실·수치(예: 1926-10-01 당시 실제 진열 권수)를 아카이브 검증 사실처럼 단정하는 것만 금지합니다.

---

## 5. 담당별 필수 필드 및 5분 체크리스트

### 담당별 등록 책임

| 담당 | 책임 역할 | 필수 관리 필드 |
|---|---|---|
| **공통 레지스트리** | 데이터·스키마 총괄 | `entity_id`, `mapping_status`, 원본 ID/URI 보존, 중복 승인 |
| **Blender / 3D** | 3D·시각화 담당 | `entity_id`, `placement_id`, `place_id`, `era_variant`, `glb_file`, `extras` |
| **배치 (`world/`)** | 배치 담당 | `entity_id`, `placement_id`, 좌표·회전·크기, `epistemic_status` |
| **온톨로지 (`ontology-ax`)** | 온톨로지 담당 | `ontology_uri`, `valid_from/to`, `source_tier`, Stage 9 어댑터 매핑 |
| **RAG / 색인** | RAG 담당 | `chunk_id`, `entity_id`, `source_id`, `source_tier`, `model=1` 필터 |
| **관람 API / 저장소** | 백엔드·DB 쓰기 담당 | `entity_id`, `place_id`, `summary`, `holding_institution`, `sources[]` |

### 병합·배포 전 5분 체크리스트
1. **형식·충돌 (1분)**: 모든 `entity_id`가 `^[a-z][a-z0-9_]*$`를 만족하고 기본 ID 내부에 `__`·`.001`이 없는지 검사.
2. **중복 검사 (1분)**: 레지스트리 `entity_id`, GLB `placement_id`, 관람 출처 `(entity_id, position)` 중복 0건 확인.
3. **고아 참조 (1분)**: GLB 클릭 노드의 `entity_id`가 관람 API에 존재하는지, 장면 배치·공개 대상 `item_*`의 `place_id`가 유효한지 확인.
4. **미검토 자동치환 차단 (1분)**: `mapping_status != "confirmed"`인 `obj_*`↔`item_*` 항목이 공개 관람 API·프로덕션 GLB에 섞이지 않았는지 확인.
5. **권한·출처 경계 (1분)**: 관람 API 응답에 비공개 원문·키·내부 검수 필드가 없고, 우리 출처가 없는 질문이 `verified_primary`로 섞이지 않고 `curated_or_estimated` 또는 `general_context`로 정확히 라벨링되는지 확인.
