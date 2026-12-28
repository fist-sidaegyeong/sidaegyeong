# 시대경 공통 ID 규격 및 블렌더(GLB) 인계 가이드

이 문서는 **DB(`schema561` 및 3단 스키마)**, **온톨로지(`ontology-ax`, PR #5)**, **2D/3D 배치도(`world/`, PR #3·#4)**, **블렌더(Blender → GLB)**, **프론트엔드(Three.js)**가 **하나의 공통 ID**로 연결되도록 정한 표준 규격입니다.

- 기계 판독용 통합 대응표: [`world/id_registry.json`](../world/id_registry.json)
- 기존 `TEAM.md`의 `place_id`·`item_id`(`item_book_nim`)·`source_id` 원칙을 그대로 유지하고 확장합니다.

---

## 1. 공통 ID 핵심 문법 (전 팀 공통)

1. **허용 문자**: `^[a-z][a-z0-9_]*$`
   - **영문 소문자 + 숫자 + 단일 언더스코어(`_`)만 사용**합니다.
   - 한글, 대문자, 공백, 하이픈(`-`), 마침표(`.`)는 금지합니다.
   - 특히 블렌더 복제 시 자동 생성되는 `.001`, `.002` 접미사는 내보내기 전 반드시 제거합니다.
2. **구조**: `<접두사>_<고유명칭>`
   - 하나의 대상은 DB·RAG·온톨로지·GLB에서 **정확히 같은 ID 1개**를 씁니다.
3. **연도/판본 분리 원칙**:
   - 기본 `place_id`에는 건축 연도(`_1918`, `_1928_new`)를 넣지 않습니다.
   - 시기/버전 차이는 DB와 온톨로지 메타데이터로 관리하며, 같은 위치에 두 시대의 외형을 동시에 교체해야 할 때만 `__<variant>`를 붙입니다.

### 접두사(Prefix) 7종 규격

| 접두사 | 대상 | DB 키 대응 | 프론트 클릭(Raycasting) | 예시 |
|---|---|---|---|---|
| `place_` | 클릭·입장 가능한 주요 건물·가게·야외 장소 | `place_id` / `entity_id` | 클릭 대상 | `place_danseongsa`, `place_bookstore`, `place_seolleongtang` |
| `item_` | 클릭·관찰 가능한 실내외 물건·소품·게시물 | `item_id` / `entity_id` | 클릭 대상 | `item_book_nim`, `item_danseong_jubo`, `item_gaebyeok_empty_slot` |
| `bg_` | 클릭 불필요한 배경 채움 건물 (PR #3 168채 등) | 참조용(비노출) | 클릭 무시 | `bg_shop_001`~`bg_shop_028`, `bg_house_001`~`bg_house_140` |
| `infra_` | 도로·골목·물길·다리·전차선로 | `entity_id` (선택) | 기본 무시 | `infra_road_jongno`, `infra_bridge_pajagyo`, `infra_track_jongno_tram` |
| `zone_` | 빈터·공지·원경(지평선) 랜드마크 | `entity_id` (선택) | 기본 무시 | `zone_danseongsa_lot`, `zone_horizon_donhwamun`, `zone_horizon_ggc` |
| `actor_` | 인물·군중 NPC | `entity_id` (선택) | 선택적 클릭 | `actor_korean_general`, `actor_byeonsa_band` |
| `src_` | 사료 원천 (`archive.sql` / `private_raw`) | `source_id` | 비노출(승인 링크만) | `src_001` (아카이브 원번호 `H-TRNS-*`는 메타 컬럼에 저장) |

---

## 2. 블렌더(Blender) 네이밍·계층·GLB 내보내기 규격

### ① 파일명과 최상위 노드명 통일 (2단계 점진적 로딩 대응)

- **핵심 건물/소품을 개별 GLB로 분할 전달할 때 (권장)**
  - 파일명: `<공통ID>.glb` (예: `place_danseongsa.glb`, `place_bookstore.glb`, `item_book_nim.glb`)
  - GLB 내부 최상위 루트 Empty(또는 Mesh) 이름도 동일하게 `<공통ID>`로 맞춥니다.
- **지형·배경 건물을 구역 묶음 GLB로 전달할 때**
  - 파일명 예시: `world_terrain.glb`, `world_bg_ne.glb`, `world_bg_nw.glb`, `world_bg_se.glb`, `world_bg_sw.glb`
  - 묶음 내부 개별 채움 건물 루트 노드명: `bg_shop_001`~`bg_shop_028`, `bg_house_001`~`bg_house_140`

### ② 하위 파츠 및 보조 노드: 이중 언더스코어(`__`) 규칙

건물 하나가 지붕·벽·간판 등 여러 메시로 나뉘어도 최상위 Empty에 `<공통ID>`를 두고, 하위 파츠는 **`<공통ID>__<파츠명>`**으로 이름 짓습니다.

```text
place_danseongsa                 ← 최상위 Empty (공통 ID, 클릭 기준)
├── place_danseongsa__body       ← 건물 본체
├── place_danseongsa__roof       ← 지붕
├── place_danseongsa__signboard  ← 간판
├── place_danseongsa__collider   ← (선택) 클릭 판정용 단순 투명 박스
└── place_danseongsa__focus      ← (선택) 클릭 시 카메라가 바라볼 빈 Empty
```

- Three.js에서는 어느 하위 메시가 클릭되어도 `node.name.split('__')[0]` 또는 상위 노드 탐색으로 즉시 `place_danseongsa`를 식별합니다.
- **금지 예시**: `place_danseongsa.001`, `단성사_지붕`, `place-danseongsa`, `Cube.014`

### ③ 실내 소품(`item_`) 배치 규칙

- 건물 내부의 상호작용 물건은 부모 ID를 앞에 붙이지 않고 **독립된 `item_<slug>` 노드**(또는 별도 `item_<slug>.glb`)로 둡니다.
  - 올바른 예: `place_bookstore` 하위에 `item_book_nim` (세부 파츠는 `item_book_nim__cover`)
  - 잘못된 예: `place_bookstore__item_book_nim`

### ④ 좌표계·피벗·용량 체크리스트 (내보내기 전 필수 확인)

| 항목 | 확정 규칙 | 비고 |
|---|---|---|
| 스케일 단위 | `1 Blender Unit = 1 meter` | `Scene Properties → Units → Metric` |
| 축 방향 | 블렌더 `+X = 동`, `+Y = 북`, `+Z = 위` | glTF Export `+Y Up` 적용 시 Three.js(`+X = 동`, `+Z = 남`, `+Y = 위`)와 자동 일치 |
| 건물 피벗(Origin) | 바닥면 중앙(또는 정문 바닥 중앙) `(0, 0, 0)` | 배치 좌표 기준과 일치 필요 |
| 변환 적용 | `Ctrl+A → Rotation & Scale` 적용 필수 | 음수 스케일(`-1`)·비균일 스케일 금지 |
| 압축 & 텍스처 | Draco 압축 ON, 텍스처 최대 `1024px`(WebP/JPEG) | 주요 건물 목표 `0.8~2 MB`, 단일 파일 `25 MiB` 미만 (`TEAM.md` 기준) |
| 시대 고증 주의 | `world/id_registry.json`의 `era_note` 확인 | 예: 1926-10-01 장면에 1927년 라디오(`item_regular_radio_1927`)·1926년 11~12월 간행물 기본 비배치 |

> **좌표계 참고**: 현재 PR #3(`world/layout/*.json`)은 2D 수학 좌표(`+Y = 북`), PR #4(`world/layout.json`)는 Three.js 좌표(`+Z = 남`)를 씁니다. 블렌더에서 `+Y = 북, +Z = 위`로 작업하고 glTF `+Y Up`으로 내보내면 PR #4 Three.js 좌표와 자동으로 맞습니다.

---

## 3. 기존 PR #3·#4·#5 핵심 ID 통합 대응 요약

전체 목록(1924 실존 가게 31곳, 이야기 장소 5곳, 실내 물건 30종, 인프라, 구역, NPC)은 [`world/id_registry.json`](../world/id_registry.json)에 정리했습니다.

### 핵심 상호작용 장소 (`place_*`)

| 공통 ID (`place_id`) | 한글명 | 입장 가능 | PR #3 (`world/layout/`) | PR #4 (`layout.json`) | PR #5 (`ontology-ax`) |
|---|---|---|---|---|---|
| `place_danseongsa` | 단성사 | O | `#1` | `danseongsa` | `danseongsa_1918` |
| `place_myeongwolgwan` | 명월관 본점 | X (외관) | `#11` | `myeongwolgwan` | `myeongwolgwan_1928_new` |
| `place_bookstore` | 종로 책방 (영창서관 유형) | O | `#23` (위치 합의 필요) | `bookstore` | `bookstore_jongno` |
| `place_seolleongtang` | 설렁탕집 | O | `S1` | `seolleongtang` | `seolleongtang_house` |
| `place_seonsuljip` | 선술집 | O | `S2` | `seonsuljip` | `tavern_seonsuljip` |
| `place_pawnshop` | 전당포 | O | `S3` | `jeondangpo` | `pawnshop_sueundong` |
| `place_hanok_modest` | 형편이 빠듯한 민가 | O | `S4` | `minga` | `hanok_modest` |
| `place_hanok_intellectual` | 지식인 집 | O | `S5` | `jishikin_house` | `hanok_intellectual` |
| `place_police_box_nw` | 경관파출소 (단성사 앞/북서) | X (외관) | `#18` | `pachulso` | `police_box_danseongsa` |
| `place_police_box_se` | 경관파출소 (남동) | X (외관) | `#19` | — | — |
| `place_night_market` | 종로 야시장 | O (야외) | — | `night_market` | `jongno_night_market` |

### 대표 상호작용 물건 (`item_*`)

| 공통 ID (`item_id`) | 소속 `place_id` | 물건명 | `TEAM.md` / PR #5 대응 |
|---|---|---|---|
| `item_book_nim` | `place_bookstore` | 한용운 시집 『님의 침묵』 (1926년 5월) | `item_book_nim` / `obj_nimui_chimmuk` |
| `item_gaebyeok_empty_slot` | `place_bookstore` | 『개벽』 진열대의 빈자리 (1926년 8월 발행금지) | `obj_gaebyeok_empty_slot` |
| `item_danseong_jubo` | `place_danseongsa` | 단성사 주보 | `obj_danseong_jubo` |
| `item_censorship_notice` | `place_danseongsa` | 활동사진 필름 검열 규칙 알림 | `obj_censorship_notice` |
| `item_hidden_shinhanminbo` | `place_hanok_intellectual` | 책 뒤에 숨겨 둔 『신한민보』 | `obj_hidden_shinhanminbo` |
| `item_hornless_gramophone` | `place_hanok_intellectual` | 나팔 없는 유성기와 소리판 | `obj_hornless_gramophone` |
| `item_ttukbaegi` | `place_seolleongtang` | 뚝배기와 설렁탕 | `obj_ttukbaegi` |
| `item_pawn_ledger` | `place_pawnshop` | 전당포 대장·주판·먹벼루 | `obj_pawn_ledger` |

---

## 4. DB · RAG · 온톨로지 연동 원칙

1. **DB (`public_view` / `schema561`)**: `place_id`와 `item_id`에 위 공통 ID를 그대로 기본키(PK)로 사용합니다.
2. **RAG (`rag_index`)**: 문서 청크와 지식그래프 노드·엣지의 `entity_id`에 동일한 `place_*` / `item_*` ID를 기록해, 프론트에서 클릭한 ID 하나로 요약·원문 발췌·그래프 이웃·RAG 채팅 컨텍스트를 즉시 조회합니다.
3. **온톨로지 (`ontology-ax`, PR #5)**: 기존 `ontology-ax/` 내부 ID(`danseongsa_1918`, `obj_*`)를 즉시 전부 변경하지 않아도 되며, **Stage 9 World Adapter**가 `world/id_registry.json`을 읽어 `place_*` / `item_*`로 자동 변환해 출력합니다.
4. **신규 ID 추가 절차**: 새 건물·물건을 추가할 때는 반드시 `world/id_registry.json`에 먼저 등록(PR)한 뒤 블렌더·DB·RAG에 반영합니다.
