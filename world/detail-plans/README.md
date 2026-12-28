# 1926 단성사 네거리 디테일 계획 (`world/detail-plans/`)

[world/layout/](../layout/README.md)의 확정 배치도(건물 204채, 도로·물길·골목 겹침 0.0 m²)와 **PR #8 공통 ID 규격(`docs/common-id-convention.md`, `world/id_registry.json`)**을 바탕으로, 3D 제작(Blender → GLB → Three.js) 및 DB·RAG·온톨로지 연동 전에 **장소별 형태·재질·배치·상호작용·고증 경계**를 정리하는 공간입니다.

- 기준 완성 예시: [01_bookstore.md](./01_bookstore.md) (`place_bookstore` · `#23 대(태)□서림` 책방)

---

## 1. 공통 전제 (모든 장소에 동일 적용)

1. **날짜와 계절**: **1926년 10월 1일** (맑고 선선한 초가을 `秋晴의 十月一日`, 첫서리 10월 8일 전 — 가로수는 아직 초록 잎 위주, 겹옷·가을 옷차림, 난로 미가동).
2. **시간대 (2종 전환 지원)**: **낮(초가을 오후)**과 **저녁(일몰 약 18:15 이후, 19:00~20:30)** 두 상태를 모두 볼 수 있게 설계합니다.
   - 모든 장소 계획에 **고정 요소(공통)**와 **낮 ↔ 저녁 상태 전환 요소(덧문·널문·야외 진열·조명·손님/복장)**를 나눠 적습니다.
3. **좌표·규모 기준**: [world/layout/shops_1924.json](../layout/shops_1924.json), [story_places_1926.json](../layout/story_places_1926.json), [infill_buildings_1926.json](../layout/infill_buildings_1926.json)의 중심 좌표(`center_m`)와 필지 크기(`size_m`)를 그대로 따릅니다.
   - 단, 필지 폭이 큰 상가 줄(예: `#23` 31m)은 실제 점포 체급(2~3칸, `6~8m`)으로 본체를 잡고 양옆 남은 폭은 맞벽 인접 상가로 처리합니다.
4. **구현 범위 원칙**:
   - **Tier 1 (핵심 체험 8곳 + 야외 공용)**: 외관 + 내부/준내부 진입 + 다수 상호작용(`item_*`).
   - **Tier 2 (1924 실존 상점 29곳)**: **외관 중심 구현 + 가게별 외관 상호작용 요소(`item_*` 1~3개)** 필수 포함 (`interactive: true`, `enterable: false`).
   - **Tier 3 (배경 채움 168채 + 공지 3곳 + 원경 2곳)**: 모듈 인스턴싱(비상호작용, `bg_*` / `zone_*`).
5. **1926-10-01 금지 목록 (절대 넣지 않기)**:
   - 1934년 개축 단성사, 1928년 신축 2층 양옥 명월관, 1930년형 전차(363·381호), 정규 라디오(`item_regular_radio_1927`), 시내버스(1928~), 조선인 다방 카카두(1927~), 화신백화점(1931~), 잡지 『별건곤』(`item_byeolgeon_gon`, 1926.11 창간), 시조집 『백팔번뇌』(`item_baekpal_beonnoe`, 1926.12), 국민복·몸뻬, 장옷·쓰개치마, 소방 망루(1926년 존재 미확인), 단성사 옆 토막/빈민굴.
6. **저장소 규칙 (`TEAM.md`)**:
   - 기사 원문, 원본 사진 파일, 사료 DB 파일, OCR, 공공누리 4유형 2차물은 저장소에 커밋하지 않고 **자료번호·기사번호·설명 요약**만 기록합니다.

---

## 2. PR #8 공통 ID & 블렌더(GLB) 인계 규격 (필수 준수)

모든 디테일 계획 문서는 PR #8(`docs/common-id-convention.md`, `world/id_registry.json`)의 단일 ID 체계를 그대로 따릅니다.

1. **ID 문법**: `^[a-z][a-z0-9_]*$` (영문 소문자·숫자·단일 `_`만 허용. 한글·대문자·공백·`-`·`.` 금지, 블렌더 자동 접미사 `.001` 반드시 제거).
   - **기본 `place_id`에 건축 연도(`_1918`, `_1928_new`)를 넣지 않습니다.**
2. **접두사 7종**:
   - `place_` (클릭·입장 주요 장소) · `item_` (클릭·관찰 실내외 소품/게시물) · `bg_` (클릭 무시 배경 건물 `bg_shop_001`~`028`, `bg_house_001`~`140`) · `infra_` (도로·골목·물길·다리·전차선로) · `zone_` (빈터·공지·원경 랜드마크) · `actor_` (인물·군중 NPC) · `src_` (사료 원천).
3. **블렌더 파일명·노드 계층 (`__` 이중 언더스코어 규칙)**:
   - 개별 주요 건물: 파일명 `<공통ID>.glb`, 최상위 루트 Empty명 `<공통ID>`.
   - 구역 묶음 배경: `world_terrain.glb`, `world_bg_ne.glb`, `world_bg_nw.glb`, `world_bg_se.glb`, `world_bg_sw.glb`.
   - 하위 파츠: `<공통ID>__body`, `__roof`, `__signboard`, `__collider`, `__focus`, `__spawn` (낮/저녁 전환 파츠도 `__shutter_day`, `__shutter_evening`, `__lamp_evening` 등 `__` 규칙 사용).
   - **실내외 상호작용 소품(`item_`)**: 부모 ID를 접두사로 붙이지 않고 **독립 `item_<slug>` 노드**(또는 별도 `item_<slug>.glb`)로 배치합니다.
     - 올바른 예: `place_bookstore` 하위 `item_book_nim` (파츠 `item_book_nim__cover`)
     - 잘못된 예: `place_bookstore__item_book_nim`
4. **좌표계·피벗·내보내기 체크리스트**:
   - 스케일 `1 Blender Unit = 1 meter` (`Metric`), 축 **블렌더 `+X = 동, +Y = 북, +Z = 위`** → glTF Export `+Y Up` 시 Three.js(`+X = 동, +Z = 남, +Y = 위`)와 자동 일치 (PR #3 2D 좌표 `+Y = 북`이 블렌더 `+Y = 북`과 직결됨).
   - 피벗은 건물 바닥면 중앙 `(0, 0, 0)`, 내보내기 전 `Ctrl+A → Rotation & Scale` 필수(음수/비균일 스케일 금지).
   - Draco 압축 ON, 텍스처 최대 `1024px`(WebP/JPEG), 주요 건물 목표 `0.8~2.0 MB`, 단일 파일 `25 MiB` 미만.
5. **상호작용 함수 (`interaction_functions` 7종)** 및 **신규 ID 등록 절차**:
   - 허용 함수: `show_info`, `open_source`, `inspect_object`, `change_state`, `show_process`, `compare`, `trigger_event`.
   - `world/id_registry.json`에 **이미 등록된 ID를 최우선으로 그대로 사용**합니다. 새 `item_*` 등 신규 ID가 필요할 때는 문서에 **"신규 등록 제안 (`world/id_registry.json` PR 선등록 필요)"**으로 구분 표기하고, 실제 블렌더·DB 반영 전에 `world/id_registry.json`에 먼저 등록합니다.
6. **PR #8 미합의 확인 항목 (팀 확인 중)**:
   - `place_bookstore`: PR #3 `#23 대(태)□서림`(종로 3정목 남변)과 PR #4/#5 종로 책방 최종 위치 일치 여부.
   - `place_jisin_shoes` (`#27`): PR #3(`지신양화점`) vs PR #4(`화신양화점`) 원지도 한자 판독 확인.

---

## 3. 디테일 계획 작성 절차 (책방과 동일하게 진행)

각 장소를 작성할 때 아래 4단계를 빠짐없이 밟습니다.

1. **간단판·원본 표 전수 확인**: 팀 사료 문서(`1926_단성사_디테일과_사료_간단판.pdf` 및 `원본_최신.pdf`)의 해당 장소 항목과 연결된 사진·유물·신문·잡지 목록을 빠짐없이 확인합니다.
2. **사진·사료 직접 열람 및 빈틈 보강**: 연결된 사진에서 실제 형태·색·재질을 육안으로 확인하고, 간단판에 빠진 요소(실내 평면·가구·저녁 조명·계절감·앞뒤 동선 등)는 사료 DB(`자료`, `신문기사_1926`)에서 같은 맥락의 근거를 찾아 보강합니다.
3. **3단 분리 작성 (`[사진 확인]` / `[사료 기록]` / `[짐작/추정]`)**: 모든 제작 항목을 **"무엇을 · 어떤 모양과 재질로 · 어디에 둘지"** 형식으로 적고, 사진에서 직접 본 것과 기록에 나온 것, 추정한 것을 반드시 분리합니다.
4. **5대 고증 자가 검수 및 수정 반영**:
   - **① 다른 해·발행월 불일치**: 1926년 10월 1일보다 뒤거나 너무 앞선 사진·기사를 그대로 옮기지 않았는가?
   - **② 다른 동네·다른 업종 불일치**: 골목 고서점·가정집 사랑방·타 업종 사진을 종로 3가 점포에 그대로 복붙하지 않았는가?
   - **③ 계절·시간대 불일치**: 초가을 맑은 날씨(10.1)·낮과 저녁 각각의 개폐/조명/인물 상태가 자연스러운가?
   - **④ 가게 규모·체급 불일치**: 대형 본점 품목을 중형 점포 한 곳에 과밀하게 욱여넣지 않았는가?
   - **⑤ 100년 유물 착시**: 박물관 유물 사진의 바랜 색·얼룩을 1926년 새 물건에 그대로 옮기지 않았는가? (새 물건 vs 헌 물건 재질 분리)

---

## 4. 2인 장소 분담표 (권성윤 · 팀원, PR #8 공식 ID 반영)

> **파일 번호(`01`~`14`)를 완전히 분리해 두었으므로, 두 사람이 동시에 작업해도 파일 충돌이 나지 않습니다.**
> **권장 순서**: 1차로 **Tier 1(핵심 7곳)**을 먼저 완성해 전체 체험 축을 확정하고, 2차로 **Tier 2(실존 상점 29곳)**와 **Tier 3(배경 모듈)**을 마무리합니다.

### Track A · 권성윤 (문화·먹거리·상점가 메인 축)

| 순위 | 파일명 | 구분 | 담당 장소 | PR #8 공식 ID (`world/id_registry.json`) / 배치도 ID | 상태 |
|---|---|---|---|---|---|
| 기준 | [01_bookstore.md](./01_bookstore.md) | Tier 1 | **책방 (`대(태)□서림`)** | `place_bookstore`, `infra_alley_south_eatery` / `#23` | **완료** |
| 1차 | [02_danseongsa.md](./02_danseongsa.md) | Tier 1 | **단성사 + 앞마당** | `place_danseongsa`, `zone_danseongsa_lot`, `actor_byeonsa_band` / `#1`, `E3` | **완료** |
| 1차 | [03_seolleongtang.md](./03_seolleongtang.md) | Tier 1 | **설렁탕집** | `place_seolleongtang` / `S1` | **완료** |
| 1차 | [04_seonsuljip.md](./04_seonsuljip.md) | Tier 1 | **선술집** | `place_seonsuljip` / `S2` | **완료** |
| 2차 | [09_shops_dining.md](./09_shops_dining.md) | Tier 2 (3곳) | **요리집·중국요리** (`명월관`·`열빈루`·`국일관`) | `place_myeongwolgwan`, `place_yeolbinru`, `place_gugilgwan` / `#11, #16, #31` | **완료** |
| 2차 | [10_shops_fashion_dye.md](./10_shops_fashion_dye.md) | Tier 2 (6곳) | **양복·양화·양품·염료** | `place_samsan_shoes`, `place_jeongok_goods`, `place_boksu_dye`, `place_hanseong_tailor`, `place_jisin_shoes`, `place_yusin_goods` / `#6, #9, #10, #26, #27, #30` | **완료** |
| 2차 | [11_shops_print_industry.md](./11_shops_print_industry.md) | Tier 2 (6곳) | **인쇄소·제조·염직·금융** | `place_gyeongseong_soap`, `place_heungmundang_print`, `place_gwangmunsa_print`, `place_jongno_credit_union`, `place_dongyang_dyeing`, `place_jungang_print` / `#4, #5, #8, #14, #24, #25` | **완료** |

- **Track A 분량**: Tier 1 **4곳** + Tier 2 **15곳** (**전원 완료**)

### Track B · 이준엽 (거리 공용·북서 생활권·치안/일반상점·배경 모듈 축)

| 순위 | 파일명 | 구분 | 담당 장소 | PR #8 공식 ID (`world/id_registry.json`) / 배치도 ID | 상태 |
|---|---|---|---|---|---|
| 1차 | [05_street_nightmarket.md](./05_street_nightmarket.md) | Tier 1 | **종로·돈화문로 네거리 + 종로 야시장 + 개천 + 거리 인물/복장** | `place_night_market`, `infra_road_jongno`, `infra_road_donhwamunro`, `infra_track_jongno_tram`, `infra_water_bukyeongcheon`, `infra_water_jongno_north_ditch`, `infra_bridge_pajagyo`, `infra_alley_north_hanok`, `actor_korean_general`, `actor_japanese_minority`, `actor_modern_woman` | **완료** |
| 1차 | [06_pawnshop.md](./06_pawnshop.md) | Tier 1 | **전당포** | `place_pawnshop` / `S3` | **완료** |
| 1차 | [07_poor_house.md](./07_poor_house.md) | Tier 1 | **형편이 빠듯한 민가** | `place_hanok_modest` / `S4` | **완료** |
| 1차 | [08_intellectual_house.md](./08_intellectual_house.md) | Tier 1 | **지식인 집** | `place_hanok_intellectual` / `S5` | **완료** |
| 2차 | [12_shops_police_clinic_auto.md](./12_shops_police_clinic_auto.md) | Tier 2 (6곳) | **파출소·의원·자동차부** | `place_seongdang_clinic`, `place_oseong_auto`, `place_gyeonggang_auto`, `place_gyeong_auto_15`, `place_police_box_nw`, `place_police_box_se` / `#7, #12, #13, #15, #18, #19` | **완료** |
| 2차 | [13_shops_general_lumber.md](./13_shops_general_lumber.md) | Tier 2 (8곳) | **목재상·일반/판독 흐림 상점** | `place_unnamed_shop_02`, `place_unnamed_shop_03`, `place_unnamed_shop_17`, `place_geumseongjong_shop`, `place_unnamed_shop_21`, `place_lumber_shop`, `place_unnamed_shop_28`, `place_jinheung_shop` / `#2, #3, #17, #20, #21, #22, #28, #29` | **완료** |
| 2차 | [14_background_modules.md](./14_background_modules.md) | Tier 3 | **무명 대로변 상가(28채)·마당형 한옥(140채) 모듈 + 공지 + 원경** | `bg_shop_001`~`028`, `bg_house_001`~`140`, `zone_empty_donuidong`, `zone_empty_gwansudong_temple`, `zone_horizon_donhwamun`, `zone_horizon_ggc` / `U_S*`, `U_H*`, `E1~E2` | **완료** |

- **Track B 분량**: Tier 1 **4곳**(`S4·S5` 민가 사료 공유) + Tier 2 **14곳**(경량 일반상점 8곳 포함) + Tier 3 **1묶음**(`S4·S5` 한옥 사료 연계) (**전원 완료**)
- **전체 통합 검수 결과 (Track A + Track B, 14/14 완료)**:
  - `world/id_registry.json` 기준 **37개 주요 장소(`place_*`) · 27개 활성 소품(`item_*`, 1926-10-01 자동 배제 3종 준수) · 8개 인프라(`infra_*`) · 5개 구역(`zone_*`) · 4개 인물(`actor_*`) · 168채 배경(`bg_*`)** 100% 커버 및 블렌더 GLB 노드 트리 반영 완료.
  - 상호작용 소품 총 **144개** 활성 `item_*` 독립 노드 (기등록 27 + 신규 등록 제안 117 — Track A 65 / Track B 52, 전 문서 간 ID 중복 0건).
  - 신규 제안 `item_*` 117종도 `world/id_registry.json`에 `mapping_status: "pending_review"`로 일괄 선등록 완료(총 147종 = 1926-10-01 활성 144종 + 자동 배제 3종; 팀 레지스트리 최종 검토 후 `confirmed` 승격).

---

## 5. 문서 작성 표준 템플릿

새 파일(예: `06_pawnshop.md`)을 만들 때 아래 목차를 그대로 따릅니다.

```markdown
# [번호] [장소명] 디테일 계획

- **PR #8 공식 ID / GLB**: `place_...` (`place_....glb`, `interactive: true`, `enterable: true/false`)
- **배치도 ID / 좌표**: `...` (`center_m`, `size_m`, `rot_deg` — 블렌더 `+X=동, +Y=북, +Z=위` 직결)
- **담당**: 작성자 이름
- **구현 단계**: Tier 1 (외관+내부) / Tier 2 (외관+상호작용)
- **참고 사료**: 간단판 `#번호`, DB `자료번호`, `신문기사_1926` 번호

## 1. 간단판 검토 및 사료 보강 요약
- 간단판에 있는 핵심 항목 + 부족해서 DB에서 보강한 내용

## 2. 공간 틀과 크기·동선
- 실제 구현 치수(가로×세로×층고), 피벗 `(0,0,0)` 위치, 정면/이면 연결 동선

## 3. 세부 항목 (모양 · 재질 · 위치 · 고증 분리)
| 항목 | 모양과 재질 | 놓을 위치 | 사진 확인 / 사료 기록 / 짐작(추정) |
|---|---|---|---|

## 4. 낮 vs 저녁 상태 전환 (1926-10-01 맑은 초가을)
| 요소 | 낮 (오후) | 저녁 (일몰 후 19:00~20:30) |
|---|---|---|

## 5. 5대 고증 검수 및 수정 사항
- 다른 해 / 다른 동네·업종 / 계절·시간대 / 가게 체급 / 100년 유물 착시 점검 결과

## 6. 금지 요소 · 공식 ID 대응 (`world/id_registry.json`) · 블렌더(GLB) 계층
- **금지 및 자동 배제**: 1926-10-01 장면에서 넣지 않을 요소
- **기등록 공식 ID (`world/id_registry.json`)**: `place_*`, `item_*`, `infra_*`, `zone_*`, `actor_*` + `interaction_functions`
- **신규 등록 제안 ID (`world/id_registry.json` PR 선등록 필요)**: 추가 `item_*` 후보
- **블렌더(GLB) 노드 트리**: `<공통ID>` 루트 Empty, `__body`/`__roof`/`__signboard`/`__collider`/`__focus`/`__spawn`, 독립 `item_*` 노드
```

---

## 6. 팀원 이어하기 Git 절차

1. 현재 배치도와 책방 기준본이 올라온 브랜치를 받습니다. (PR #3·#8이 `main`에 병합된 뒤에는 `main`에서 시작합니다.)
   ```sh
   git fetch origin
   git switch feat/danseongsa-layout
   git pull --ff-only origin feat/danseongsa-layout
   git switch -c docs/detail-plans-track-b
   ```
2. [01_bookstore.md](./01_bookstore.md)와 [02_danseongsa.md](./02_danseongsa.md)를 기준으로 본인 담당 파일(`05_...` ~ `14_...`)만 작성합니다. (`README.md`의 상태 열은 PR 병합 시점에 갱신합니다.)
3. 커밋 전 점검 후 푸시·PR을 올립니다 (`TEAM.md` 규칙 준수).
   ```sh
   git status --short
   git diff --check
   git add -- world/detail-plans/05_street_nightmarket.md
   git commit -m "Add detail plan for street and night market"
   git push -u origin HEAD
   ```
