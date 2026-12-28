# `place_hanok_intellectual` (S5) 3D 어셋 인계서 (`v1`)

> 본 문서는 **1926-10-01 지식인 집 (S5 돈의동 안쪽 골목 · 화강석 줄눈 담장·백열전등 사랑방 서재·나팔 없는 축음기 + 11종 상호작용 소품)**의 배치 기준, PBR 재질 구성, PR #8/#20 노드·메타데이터 규격, Three.js 연동 및 Cloudflare R2 업로드 절차를 정리합니다.
>
> - PR `#33`·`#34`·`#38`·`#40` 규격에 따라 `world/models/place_hanok_intellectual.v1.glb` 바이너리와 `.v1.json` 메타데이터를 저장소에 직접 수록했습니다.
> - 모든 치수·배치·소품은 `world/detail-plans/08_intellectual_house.md` 및 `world/id_registry.json`과 100% 일치합니다.

---

## 1. 산출물 요약

| 항목 | 값 |
|---|---|
| 공통 ID (`id`) | `place_hanok_intellectual` (독립 클릭 `item_*` 11종 PR #20 `extras` 보유) |
| 저장소 경로 (`git_path`) | `world/models/place_hanok_intellectual.v1.glb` |
| R2 오브젝트 키 (`r2_key`) | `models/place_hanok_intellectual.v1.glb` |
| 배치 좌표 (`S5`) | `center_m: [-84.0, 74.0]`, `rot_deg: +6.0°`, 필지 `18.0m × 15.0m` |
| 용량 (Draco ON) | **`392.7 KB` (`0.383 MiB`)** (25 MiB 상한 대비 1.5%) |
| 트라이앵글 / 노드 수 | `18,700 tris` / `36 nodes` (`.001` 접미사 **0건**) |
| 내장 PBR 텍스처 | `46장` (노멀맵 재질 14종, 거칠기맵 재질 14종) |
| SHA-256 | `a0bd7b01de877806caec6c12038b0bde26916dab22752b143b1bca97746b753f` |

---

## 2. 구조 · 상태 전환 · 메타 노드

- **좌표·단위**: `1 BU = 1m`, 바닥 중앙 피벗 `(0, 0, 0)`, `Ctrl+A` 적용 완료, glTF `+Y Up` (남측 돈의동 안쪽 골목 대문 = Blender `-Y` → Three.js `+Z`).

| 노드명 | 역할 | 낮(`day`) | 저녁(`evening`) |
|---|---|---|---|
| `place_hanok_intellectual` | 최상위 루트 Empty (PR #20 `id`, `kind`, `title_ko`, `summary_ko`, `evidence_grade`) | 표시 | 표시 |
| `place_hanok_intellectual__body` | 18.0×15.0m ㄷ·ㅁ자 중상류 한옥·장방형 화강석 줄눈 담장(#30)·매끈한 회벽·안담·벽돌 굴뚝·동북쪽 서재(장판+뇌문 돗자리) | 표시 | 표시 |
| `place_hanok_intellectual__roof` | 격식 있는 높은 기와 지붕·강조 대문 지붕·처마 밑 서까래 | 표시 | 표시 |
| `place_hanok_intellectual__courtyard` | 정돈된 맨흙 마당(잔디 0%)·자갈 배수로·화강석 디딤돌·북측 담장 너머 초가을 나무(녹엽 90%+노란 잎끝 10%) | 표시 | 표시 |
| `place_hanok_intellectual__door_day` | 2짝 목대문 한쪽 반열림·서재 세살 창호지 문 활짝 개방·신발 배치 | **표시** | 숨김 |
| `place_hanok_intellectual__door_evening` | 대문 닫힘·서재 세살 창호지 문 닫힘(2700K 밝고 균일한 백열등 투광) | 숨김 | **표시** |
| `place_hanok_intellectual__lamp_evening` | 서재 천장 백열전구 + 안채/행랑 창호 균일 투광 + 대문 외등 | 숨김 | **표시** |
| `place_hanok_intellectual__collider` | 외벽 충돌 박스 (`visible = false`) | 숨김 | 숨김 |
| `place_hanok_intellectual__focus / __spawn` | 동북쪽 서재 포커스 / 남측 대문 입장 스폰 Empty | 메타 | 메타 |

---

## 3. 독립 상호작용 `item_*` 대응표 (`11 / 11`)

| `id` | `placement_id` | 하위 파츠 | 위치 / 설명 |
|---|---|---|---|
| `item_electric_light` | `item_electric_light_01` | `__shade` | 동북쪽 서재 천장 중앙 — 천장 현수식 백열전등과 흰 법랑 갓 (2700K 균일 조명) |
| `item_hornless_gramophone` | `item_hornless_gramophone_01` | `__body, __records` | 서재 동측 협탁 — 외부 나팔 없는 탁상형 목제 축음기와 SP 음반 18장 (라디오 완전 배제) |
| `item_pocket_watch` | `item_pocket_watch_01` | `__watch_desk, __fountain_pen` | 서재 중앙 — 천 씌운 좌식 책상·회중시계와 줄·뚜껑 연 만년필·잉크병·영한사전 |
| `item_study_abroad_docs` | `item_study_abroad_docs_01` | `__paper, __envelope` | 좌식 책상 위 — 붉은 관인이 찍힌 도항·유학 서류와 갈색 서류 봉투 |
| `item_uraki_vol2` | `item_uraki_vol2_01` | `__mesh` | 좌식 책상 우측 — 1926년 9월 발간 재북미 유학생 잡지 『우라키』 제2호 신간 |
| `item_hidden_shinhanminbo` | `item_hidden_shinhanminbo_01` | `__mesh` | 서측 책장 2단 안쪽 — 두꺼운 양장본 뒤에 숨겨 둔 해외 신문 『신한민보』 |
| `item_intel_bookcase_books` | `item_intel_bookcase_books_01` | `__mesh` | 서재 서벽 — 당초문 투각 박태원식 4단 목제 책장과 1926년 이전 장서 70여 권 |
| `item_intel_four_paintings` | `item_intel_four_paintings_01` | `__art, __frames_cushions` | 서재 북벽 — 수묵 정물화 액자 4폭과 비단 보료·안석 2개·방석·장침 |
| `item_intel_glasses_clock` | `item_intel_glasses_clock_01` | `__mesh` | 책장 상단/책상 — 쌍종 니켈 자명종 시계 + 둥근 금속테 안경과 안경집 |
| `item_intel_coffee_tea_set` | `item_intel_coffee_tea_set_01` | `__mesh` | 책상 옆 — 옻칠 쟁반 위 백자 찻주전자와 찻잔·받침 |
| `item_intel_jangdokdae` | `item_intel_jangdokdae_01` | `__mesh` | 북서쪽 안마당 — 화강석 기단 위 윤기 나는 옹기 장독 11개 (민가 2~3독과 대비) |

---

## 4. Cloudflare R2 업로드 명령 (배포 담당 인계)

```sh
wrangler r2 object put <R2_BUCKET>/models/place_hanok_intellectual.v1.glb \
  --file world/models/place_hanok_intellectual.v1.glb \
  --content-type model/gltf-binary
```

---

## 5. 검수 결과

- Blender 5.3.0 Draco L6 GLB 내보내기 및 PR #8 정규식 / PR #20 필수 `extras` 5종(`id`, `kind`, `title_ko`, `summary_ko`, `evidence_grade`) 전수 통과 (`0 errors`, 1926-10-01 금지 품목 0건)
- 로컬 Three.js 10-GLB 통합 월드(`world_terrain` + Tier 3 5종 + S1/S2/S4/S5)에서 돈의동 `MA1` 골목 좌우 실측 배치(`+6.0°`), 낮/저녁 전환(1900K 석유 호롱 vs 2700K 백열전등), 실내 진입 및 `item_*` 클릭 Raycast 검증 완료 (콘솔 에러 0건)
