# `place_seonsuljip` (S2) 3D 어셋 인계서 (`v1`)

> 본 문서는 **1926-10-01 선술집 (S2 돈화문로 서측 · 서서 마시는 목로·의자 0개·酒종이등/장대등 + 8종 상호작용 소품)**의 배치 기준, PBR 재질 구성, PR #8/#20 노드·메타데이터 규격, Three.js 연동 및 Cloudflare R2 업로드 절차를 정리합니다.
>
> - PR `#33`·`#34`·`#38` 규격에 따라 `world/models/place_seonsuljip.v1.glb` 바이너리와 `.v1.json` 메타데이터를 저장소에 직접 수록했습니다.
> - 모든 치수·배치·소품은 `world/detail-plans/04_seonsuljip.md` 및 `world/id_registry.json`과 100% 일치합니다.

---

## 1. 산출물 요약

| 항목 | 값 |
|---|---|
| 공통 ID (`entity_id`) | `place_seonsuljip` (독립 클릭 `item_*` 8종 `extras` 보유) |
| 저장소 경로 (`git_path`) | `world/models/place_seonsuljip.v1.glb` |
| R2 오브젝트 키 (`r2_key`) | `models/place_seonsuljip.v1.glb` |
| 배치 좌표 (`S2`) | `center_m: [-32.0, 60.5]`, `rot_deg: +13.0°`, 본체 `6.4m × 7.2m` |
| 용량 (Draco ON) | **`1,382.4 KB` (`1.35 MiB`)** (25 MiB 상한 대비 5.4%) |
| 트라이앵글 / 노드 수 | `14,116 tris` / `25 nodes` (`.001` 접미사 **0건**) |
| 내장 PBR 텍스처 | `77장` (노멀맵 재질 24종, 거칠기맵 재질 26종) |
| SHA-256 | `efdfbdbc2113c17ec127f353e05fa1291c057a856a56885576e7a58a0c0f4710` |

---

## 2. 구조 · 상태 전환 · 메타 노드

- **좌표·단위**: `1 BU = 1m`, 바닥 중앙 피벗 `(0, 0, 0)`, `Ctrl+A` 적용 완료, glTF `+Y Up` (정면 돈화문로 방향 = Blender `+X` → Three.js `+X`).

| 노드명 | 역할 | 낮(`day`) | 저녁(`evening`) |
|---|---|---|---|
| `place_seonsuljip` | 최상위 루트 Empty (`entity_id`, `place_id`, `era_variant`, `interactive`, `placement_id`) | 표시 | 표시 |
| `place_seonsuljip__body` | 6.4×7.2m 3칸 기와 단층 목조·맨흙 바닥(마루 없음)·뒤뜰 술독/장작·포렴 가로대 | 표시 | 표시 |
| `place_seonsuljip__roof` | 곡선 한식 회흑 기와 경사지붕·용마루·내림마루·처마 밑 서까래 | 표시 | 표시 |
| `place_seonsuljip__signboard` | 酒 종이등 걸이대 + 남측 기둥 세로 나무 팻말 | 표시 | 표시 |
| `place_seonsuljip__shutter_day` | 남측에 세워둔 널문 3짝 + 기둥 양옆으로 묶어 올린 포렴 | **표시** | 숨김 |
| `place_seonsuljip__shutter_evening` | 가슴 높이로 길게 내린 2폭 백색 무명 포렴(하단으로 불빛 누출) | 숨김 | **표시** |
| `place_seonsuljip__lamp_evening` | 실내 법랑 갓 백열등 2등 + 처마 외등 1등 + 酒 종이등·지붕 장대등 발광 셸 | 숨김 | **표시** |
| `place_seonsuljip__smoke_effect` | 입구 숯불 화덕 구이 연기 + 부뚜막 국솥/양푼 김 연출 카드 | 표시 | 표시 |
| `place_seonsuljip__collider` | 외벽 충돌 박스 (북측 2칸 출입구 개방, `visible = false`) | 숨김 | 숨김 |
| `place_seonsuljip__focus / __spawn` | 클릭 포커스 / 정면 돈화문로 입장 스폰 Empty | 메타 | 메타 |

---

## 3. 독립 상호작용 `item_*` 대응표 (`8 / 8`)

| `entity_id` | `placement_id` | 하위 파츠 | 위치 / 설명 |
|---|---|---|---|
| `item_mokro_counter` | `item_mokro_counter_01` | `__coins` | 중앙 서서 마시는 폭 좁은 소나무 목로 + 5전 동전·대나무 젓가락통 (손님 의자 0개, 주인측 궤짝 1개) |
| `item_bindaetteok_plate` | `item_bindaetteok_plate_01` | `__kettle` | 목로 위 — 노릇한 빈대떡·파전 접시·간장 종지 + 찌그러진 놋/양은 주전자·막걸리 사발 |
| `item_grilled_neobiani` | `item_grilled_neobiani_01` | `__brazier` | 입구 우측 통풍구 — 숯불 화덕(화로)·석쇠 위 너비아니·번철·약주 잔 |
| `item_warming_pot_cauldron` | `item_warming_pot_cauldron_01` | `__ladle` | 좌측 남벽 — 회칠 2구 부뚜막·추어탕/선짓국 솥·끓는 물 위 술 데우는 양푼·술구기·장작 |
| `item_anju_cabinet` | `item_anju_cabinet_01` | `-` | 우측 북벽 — 3단 소나무 안주장(제육·너비아니·통북어·빈대떡·사기 사발·옹기) |
| `item_tavern_lantern_curtain` | `item_tavern_lantern_curtain_01` | `__pole_lamp` | 처마 아래 酒 사각 한지등 + 북측 지붕 위 대나무 장대 둥근등 |
| `item_tavern_liquor_jars` | `item_tavern_liquor_jars_01` | `__bowls` | 목로 뒤편 서벽 — 대형 갈색 유약 옹기 술독 4기(새끼줄 목띠) + 사기 사발 시렁 |
| `item_tavern_wall_notes` | `item_tavern_wall_notes_01` | `-` | 서벽 상단 — 모서리가 살짝 들뜬 누런 벽지와 옅은 먹물 외상 흔적(고정 가격표 배제) |

---

## 4. Cloudflare R2 업로드 명령 (배포 담당 인계)

```sh
wrangler r2 object put <R2_BUCKET>/models/place_seonsuljip.v1.glb \
  --file world/models/place_seonsuljip.v1.glb \
  --content-type model/gltf-binary
```

---

## 5. 검수 결과

- Blender 5.3.0 Draco L6 GLB 내보내기 및 PR #8 정규식 / PR #20 필수 `extras` 5종 전수 통과 (`0 errors`, 1926-10-01 금지 품목 0건)
- 로컬 Three.js 8-GLB 통합 월드(`world_terrain` + Tier 3 5종 + S1/S2)에서 돈화문로 서측 실측 배치(`+13°`), 낮/저녁 전환, 실내 진입 및 `item_*` 클릭 Raycast 검증 완료 (콘솔 에러 0건)
