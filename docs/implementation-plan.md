# 1926 단성사 네거리(시대경) 구현 계획서

확정된 2D 배치도([`world/layout/`](../world/layout/README.md)), 14개 장소 디테일 계획([`world/detail-plans/`](../world/detail-plans/README.md)), 공통 ID 규격([`docs/common-id-convention.md`](./common-id-convention.md)), 레지스트리([`world/id_registry.json`](../world/id_registry.json))를 기준으로 **데스크톱 웹 3D 관람 앱(React/Three.js) · 3D 월드(GLB) · 관람 API/D1/RAG(Cloudflare Workers)**를 구현하기 위한 단계별 기술 계획입니다.

---

## 1. 현재 완료 기준선 (Baseline)

| 영역 | 상태 | 핵심 산출물 · 수치 |
|---|---|---|
| **2D 배치도 (`world/layout/`)** | 완료 (`main`) | 300×300m (`X, Y ∈ [-150, +150]m`), 건물 204채(실존 31 + 이야기 5 + 배경 168), 도로·물길·골목 겹침 `0.0 m²` |
| **디테일 계획 (`world/detail-plans/`)** | 완료 (`main`, PR #18·#19) | 14/14 문서 완성 (Tier 1 8곳 + Tier 2 29곳 + Tier 3 168채·공지 3·원경 2), 낮/저녁 전환·5대 고증 검수 완료 |
| **공통 ID 레지스트리 (`world/id_registry.json`)** | 선등록 PR #20 오픈 | `places` 37 · `infra` 8 · `zones` 5 · `actors` 4 · `items` 147(활성 144 + 자동배제 3) · `bg_*` 168 (`WorldAdapter` 검증 0에러) |
| **DB 스키마 · 스택 선언** | 준비 완료 | `schema561/` (`sidaegyeong-archive`, `sidaegyeong-public`), `package.json`(React 19, Three.js 0.180, Vite 7.1, TS 5.9, Wrangler 4, Node 24) |
| **온톨로지 머신 (`ontology-ax/`)** | 독립 구축 완료 | 9-Stage OWL 2 RL + W3C SHACL + Stage 9 `WorldAdapter` (`POST /api/v1/world-handoff`) |

---

## 2. 핵심 UX · 사료 카드 규격 (데스크톱 전용)

모든 공간(내부·외부·거리)에서 **건물(`place_*`) · 사람(`actor_*`) · 물건(`item_*`) · 클릭 허용 거리/마당(`infra_*`/`zone_*`)**을 누르면 동일한 공용 `<ArchiveCard />`가 열립니다. *(모바일 UI는 범위 제외)*

### ① 3D 조작 · 클릭 감지 · 시각적 어포던스
- **드래그 vs 클릭 구분**: `pointerdown` ↔ `pointerup` 이동 거리가 **`5px` 초과**이면 화면 회전(드래그)으로 처리해 사료 카드를 열지 않습니다.
- **클릭 가능 대상 티 내기 (Desktop)**:
  - 마우스 오버(Hover) 시 커서 `pointer` 변경 + 대상 외곽선/은은한 하이라이트 + 미니 이름·유형 툴팁(건물/사람/물건/거리).
  - 원거리에서도 클릭 대상을 쉽게 찾을 수 있도록 은은한 3D 인터랙션 포인트 마커(On/Off 토글 가능) 제공.

### ② 책갈피 2탭 사료 카드 (`<ArchiveCard />`)
- **레이아웃**: 데스크톱 화면 **우측 사이드 드로어** + 카드 왼쪽 바깥으로 **책갈피처럼 튀어나온 탭 2개** + 상단 닫기 버튼(`×`) 및 `Esc` 닫기 지원.
- **1번 탭 (사진 · 설명 · 추가 탐색 — 기본 열림)**:
  1. **사료 사진 슬라이드**: 여러 장일 경우 좌우 화살표·인디케이터(`1 / N`)·키보드 `←`/`→`로 넘기기, 사진 클릭 시 **라이트박스 확대 보기**(라이트박스 내 좌우 이동도 카드 인덱스와 동기화).
     - *저작권/보안 규칙 (`TEAM.md`)*: 원본 사진은 Git 저장소 밖에 두고, 공개 허가(`publish=1`) 이미지만 외부 정적 스토리지/승인 URL로 표시합니다. 직접 표시가 불가한 사료(공공누리 4유형 등)는 이미지 자리에 **"권리 정책상 원문 링크에서 열람" 대체 카드 + 원문 링크 바로가기**로 fallback 처리합니다.
  2. **사료 총합본 전용 설명 영역 (AI 생성 0%)**:
     - 오직 사료 총합본 및 승인 DB에 있는 내용만 표시하며, **설명이나 출처를 절대 지어내지 않습니다.**
     - **`[사료 확인]`**(사진 확인·사료 기록)과 **`[고증 추정]`**(추정·짐작) 영역을 배지·블록으로 즉시 구분 표시합니다.
     - 누락된 항목은 화면에 **`확인 필요`**로 표시하고, 빌드/검증 시 **누락 항목 리포트(`missing_archive_fields.md`)**를 자동 집계합니다.
  3. **하단 LLM 추가 탐색 타이핑 란 (시각적 구분선 아래 격리)**:
     - 현재 선택된 `entity_id`(+ 현재 슬라이드/장소 문맥)를 컨텍스트로 사용자가 원하는 내용을 직접 타이핑해 질문(`POST /api/v1/qa`).
     - 위쪽 "사료 총합본 영역(생성 0%)"과 섞이지 않도록 별도 박스로 분리하고, LLM 응답마다 **3단계 근거 배지(`evidence_level`)**를 강제 표시합니다:
       - `verified_primary` (검증 사료 근거 · `review='approved' AND model=1` 청크 기반)
       - `curated_or_estimated` (고증 정리 · 추정)
       - `general_context` (일반 역사 참고 · 시대경 출처 없음 명시, 출처 날조·미확인 수치 단정 차단)
- **2번 탭 (출처 — 현재 사진 슬라이드와 1:1 연동)**:
  - 1번 탭에서 사진을 넘길 때마다 현재 사진 인덱스(`slides[i]`)에 맞는 **소장처(`institution`), 연도(`year`), 원문 링크(`source_url`)**로 즉시 전환됩니다.
  - 비어 있는 메타데이터는 임의 추정 없이 **`확인 필요`**로 표시합니다.

### ③ 슬라이드 연동 응답 스키마 (`GET /api/v1/entities/:entity_id`)
심사용 고정 DDL(`schema561/public.sql`)은 재실행·변경하지 않고, 관람 API 응답(및 로컬 개발용 전시 JSON)에서 슬라이드 단위 배열을 반환합니다.

```json
{
  "entity_id": "item_book_nim",
  "entity_type": "item",
  "place_id": "place_bookstore",
  "label_ko": "『님의 침묵』 (한용운, 1926)",
  "slides": [
    {
      "slide_index": 0,
      "source_id": "src_031",
      "image_url": "https://.../approved-image.webp",
      "image_rights_mode": "embed_allowed | link_only | missing",
      "short_caption": "사료 총합본 요약 문구 (없으면 null -> UI '확인 필요')",
      "verified_facts": ["사료·사진으로 확인된 사실"],
      "estimated_notes": ["고증 추정 사항"],
      "source": {
        "institution": "소장처 (없으면 null -> '확인 필요')",
        "year": "1926",
        "url": "https://..."
      },
      "missing_fields": []
    }
  ]
}
```

---

## 3. 온톨로지 머신(`ontology-ax/`)과의 경계 및 충돌 방지 규격

**기존 `ontology-ax/` 엔진 보호 3대 원칙**

1. **단방향 Stage 9 인터페이스 유지**: `ontology-ax`의 Stages 1–7(`ontology/`, `kg/`, `reasoning/`, `ax_nodes/`)에는 팀 디테일 계획(`world/detail-plans/*`)이나 도메인 상수를 절대 역유입하지 않습니다(**Zero Leakage · Model Purity**). 접점은 **Stage 9 `WorldAdapter` (`world/id_registry.json` ↔ `/api/v1/world-handoff`)**로만 제한합니다.
2. **스키마 호환 검증 완료**: `world/id_registry.json`(v1.1, `items: 147`)을 `ontology-ax/ax_nodes/world_adapter.py`로 직접 검증해 **에러 0건**을 확인했습니다. `ontology-ax/adapters/sidaegyeong/id_registry.json` 동기화는 `ontology-ax` 전용 브랜치에서 별도 진행합니다.
3. **파츠 접미사 v1.0 / v1.1 양방향 호환**: 웹 3D 로더·검증기는 **1차 `glTF extras.entity_id`**, **2차 `node.name.replace(/\.\d+$/, '').split('__')[0]`**로 ID를 해석하고, 보조 노드 접미사 v1.0(`__body`, `__collider`, `__focus`, `__spawn`)과 v1.1(`__p_body`, `__m_collider`, `__m_focus`, `__m_spawn`)을 모두 인식합니다.

```mermaid
flowchart LR
    subgraph WorldSpec["확정 설계 기준 (world/)"]
        L["world/layout/*.json"]
        D["world/detail-plans/01~14"]
        R["world/id_registry.json (v1.1)"]
    end

    subgraph Onto["독립 온톨로지 머신 (ontology-ax/)"]
        S17["Stages 1-7 (OWL 2 RL / SHACL / Fact KG)"]
        S9["Stage 9 WorldAdapter (/api/v1/world-handoff)"]
        S17 --> S9
    end

    subgraph Pipeline3D["3D 파이프라인"]
        MAN["world/manifest.json + bpy 그레이박스"]
        GLB["Blender GLB (Draco, extras, < 25 MiB)"]
        MAN --> GLB
    end

    subgraph WebApp["데스크톱 웹 3D 앱 (Vite + React + Three.js)"]
        VIEW["씬 로더 · 이동/충돌 · 낮↔저녁 · 호버/드래그 구분"]
        CARD["공용 사료 카드 (책갈피 2탭 + 라이트박스 + 하단 LLM 입력)"]
        VIEW --> CARD
    end

    subgraph API["관람 API / 저장소 (Cloudflare Workers)"]
        PUB["sidaegyeong-public D1 (publish=1, confirmed)"]
        QA["RAG / LLM (model=1) + 3단계 evidence_level"]
    end

    R -. "단방향 동기화 (Stage 9 전용)" .-> S9
    L --> MAN
    D --> GLB
    R --> GLB
    R --> API
    S9 -. "선택적 검증 / 블루프린트" .-> MAN
    GLB --> VIEW
    CARD --> PUB
    CARD --> QA
```

---

## 4. 단계별 구현 로드맵 (Vertical Slice 우선)

> 37개 건물·144개 소품을 모두 모델링한 뒤 통합하지 않고, **단성사 앞 → 책방 뒤 `item_book_nim` 클릭 → 책갈피 2탭 사료 카드(사진·확인/추정 구분·출처 연동·하단 LLM 입력) + 낮↔저녁 전환**을 **Phase 1에서 먼저 끝까지 관통**시킨 뒤 전체 공간으로 확장합니다.

### Phase 0: 사전 게이트 확정 및 앱 스캐폴딩
1. **레지스트리 및 미합의 항목 정리**
   - PR #20(`world/id_registry.json` 신규 `item_*` 117종) 검토·병합 및 Tier 1 우선 `confirmed` 승격 기준 확정.
   - PR #8 미합의 2건 확정: `place_bookstore` 위치(`#23` 유지 여부), `place_jisin_shoes`(`#27` 명칭).
2. **데스크톱 앱 스캐폴딩 (`TEAM.md` 준수)**
   - Node 24 확인 후 `npm install --package-lock-only --ignore-scripts`로 `package-lock.json` 생성(별도 PR).
   - 기본 진입점·모듈 구성: `index.html`, `vite.config.ts`, `src/scene/`, `src/components/ArchiveCard/`, `src/interactions/`, `src/api/`, `worker/`.
3. **좌표 → 3D 자동화 & 누락 검수 스크립트 (`scripts/`)**
   - `world/layout/*.json` + `world/id_registry.json` → **`world/manifest.json`** 자동 생성(Three.js 좌표 `[x, 0, -y]`, 회전각, GLB 경로, `interactive`/`enterable`).
   - Blender `bpy` 배치 스크립트 작성: 204채 풋프린트·도로·물길·전차선로·루트 Empty(`<entity_id>`, `extras`)를 1:1 미터 축척으로 자동 생성.
   - 사료 카드 누락 필드 집계 스크립트(`scripts/report_missing_archive.mjs`): 사진·설명·소장처·연도·원문 링크 중 비어 있는 항목을 `missing_archive_fields.md`로 자동 출력.
- **완료 검증**: `npm run build` 통과, `world/manifest.json` 204채 좌표 오차 `0.0m`.

### Phase 1: Vertical Slice MVP (단성사 → 종로 네거리 → 책방 + 공용 사료 카드)
1. **지형 + 전체 그레이박스 (`world_terrain.glb`, 임시 `world_bg_*.glb`)**
   - `roads_water_1927.json` 기반 도로·전차선로·북영천·파자교·골목 지형 및 202채 경량 그레이박스 배치.
2. **파일럿 2곳 정밀 GLB 제작**
   - `place_danseongsa.glb` (`02_danseongsa.md`: 앞마당·변사악대·포스터·주보 등)
   - `place_bookstore.glb` (`01_bookstore.md`: `item_book_nim__i_01`, `item_book_gaebyeok`, 낮/저녁 덧문·백열등 파츠)
   - 클릭 루트 Empty에 `extras`(`entity_id`, `placement_id`, `place_id`, `era_variant`, `interactive`) 기입 및 `Include → Custom Properties` 출력.
3. **웹 3D 코어 + 공용 사료 카드 (`<ArchiveCard />`) 완성**
   - `GLTFLoader` + `DRACOLoader` + `world/manifest.json` 동적 로딩, 보행 이동 + 충돌(`__collider`/`__m_collider`), 시작점(`__spawn`/`__m_spawn`).
   - **낮 ↔ 저녁 상태 전환**: 초가을 오후 직사광 ↔ 일몰 후(19:00~20:30) 야간 조명 + `__shutter_day`/`__shutter_evening`/`__lamp_evening` 파츠 일괄 토글.
   - **드래그(`>5px`) 클릭 차단 + 호버 외곽선/커서/툴팁 + 3D 마커 토글**.
   - **우측 사이드 `<ArchiveCard />`**: 책갈피 2탭(1번: 사진 슬라이드·라이트박스·확인/추정 분리 설명·하단 LLM 타이핑 란 / 2번: 현재 사진 연동 소장처·연도·원문 링크), 누락 항목 `"확인 필요"` 표시, 닫기 버튼/`Esc`.
- **완료 검증**: 단성사 앞 → 책방 진입 → `item_book_nim` 클릭 → 사진 넘길 때 출처 탭 동기화 + 확대 보기 + 확인/추정 구분 + 하단 LLM 질의(Mock) + 드래그 시 오동작 0건.

### Phase 2: Tier 1 핵심 체험 8곳 & 7종 상호작용 함수 완성
1. **Tier 1 8곳 GLB 완성** (`<entity_id>.glb` 단위 교체):
   - `place_bookstore`, `place_danseongsa`, `place_seolleongtang`, `place_seonsuljip`, `place_night_market`(+거리 공용 `infra_*`·`actor_*`), `place_pawnshop`, `place_hanok_modest`, `place_hanok_intellectual`.
2. **7종 `interaction_functions` 핸들러 연동 (`src/interactions/`)**:
   - `show_info` · `open_source` (책갈피 1·2탭 직결), `inspect_object` (`__focus` 카메라 트윈/확대), `change_state` (덧문·조명 토글), `show_process` (조리·인쇄·염색 단계 안내), `compare` (민가 vs 지식인 집 / 낮 vs 저녁 비교), `trigger_event` (개봉 악대·야시장 개장 연출).
- **완료 검증**: Tier 1 8곳 내부 진입·충돌·낮/저녁 전환·클릭 대상(건물·사람·물건·거리) 사료 카드 누락 0건.

### Phase 3: Tier 2 실존 상점 29곳 · Tier 3 배경 168채 · 성능 최적화
1. **Tier 2 실존 상점 29곳 (`interactive: true, enterable: false`)**: 디테일 계획 `09`~`13` 기준 외관 + 가게별 외관 `item_*` 1~3개, 공통 텍스처 아틀라스 공유.
2. **Tier 3 배경 168채 + 공지 3곳 + 원경 2곳 (`14_background_modules.md`)**: 상가 28채(`bg_shop_*`) + 한옥 140채(`L/U/O/I` 4유형) 사분면(`world_bg_ne/nw/se/sw.glb`) 인스턴싱, 공지 3곳 비움 유지, 원경 2곳 배치.
3. **성능·용량 규격**: 핵심 축 우선 로드 후 사분면 점진적 로딩, Draco 압축 ON, 텍스처 `≤ 1024px`, 주요 건물 `0.8~2.0 MB`, **단일 파일 `< 25 MiB`**.
- **완료 검증**: 204채 전체 로드 비충돌·공지 보존, 25 MiB 초과 파일 0건, 데스크톱 안정 프레임 유지.

### Phase 4: 관람 API · D1 (`sidaegyeong-public`) · LLM/RAG 실연동
1. **관람 API (`worker/`) — `PUBLIC_DB` (`sidaegyeong-public`) 단독 바인딩**
   - `GET /api/v1/entities/:entity_id?place_id=...&scene_date=1926-10-01`: 승인된 `slides[]`(이미지·확인/추정 설명·사진별 출처) 반환. `sidaegyeong-archive` 및 관리 토큰 절대 미연결, 빈 DB(0행)와 연결 오류(5xx) 구분.
   - `POST /api/v1/qa`: 사료 카드 1번 탭 하단 타이핑 란과 직결. `review='approved' AND model=1` 청크(`chk_<source_id>_p<page>_<zone>_<part>`) 우선 검색 후 3단계 `evidence_level` 배지와 출처 반환.
2. **노출 차단 게이트**: `review='approved' AND publish=1 AND relation='confirmed'` 통과 항목만 관람 노출, 1926-10-01 자동 배제 3종(`item_regular_radio_1927`, `item_byeolgeon_gon`, `item_baekpal_beonnoe`) 및 미검토(`mapping_status != "confirmed"`) 항목 이중 차단.
- **완료 검증**: 실 `PUBLIC_DB` 바인딩에서 대표 물건 설명·링크 순서 일치, 익명 응답 내 내부 필드·원문 0건, 누락 항목 `"확인 필요"` 및 `missing_archive_fields.md` 일치.

### Phase 5: 자동 무결성 검증 · 5분 체크리스트 · 첫 배포
1. **자동 검증 (`scripts/validate_world.mjs`)**: GLB `extras`/노드명 규칙(`^[a-z][a-z0-9_]*$`, `.001`·`place_*__item_*` 0건) ↔ `world/id_registry.json` ↔ `world/manifest.json` ↔ API 고아 참조·중복 ID·`< 25 MiB` 전수 검사 + `npm run build`.
2. **배포 전 5분 체크리스트 (`docs/common-id-convention.md` Section 5 + `TEAM.md`)** 통과 후 `workers.dev` 첫 배포 및 E2E 시연 확인.

---

## 5. 착수 전 확인 사항

1. **PR #20 (`world/id_registry.json` 117종 선등록)**: `main` 병합 시점 및 Tier 1 `confirmed` 승격 기준 확정.
2. **GLB·사료 이미지 정적 호스팅**: 전체 GLB(예상 40~60 MB)와 승인 사료 이미지를 Cloudflare Workers Static Assets로 둘지, 별도 R2 정적 버킷으로 분리할지 결정(단일 파일 `< 25 MiB` 및 원본 저장소 외부 보관 원칙 공통).
