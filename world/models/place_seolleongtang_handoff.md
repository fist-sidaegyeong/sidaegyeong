# `place_seolleongtang` (S1) 3D 어셋 인계서 (`v1`)

> 본 문서는 **1926-10-01 설렁탕집 (S1 돈화문로 서측 · 개방 가마솥 부뚜막·목로/긴 걸상 홀 + 9종 상호작용 소품)**의 배치 기준, PBR 재질 구성, PR #8/#20 노드·메타데이터 규격, Three.js 연동 및 Cloudflare R2 업로드 절차를 정리합니다.
>
> - PR `#33`·`#34`·`#38` 규격에 따라 `world/models/place_seolleongtang.v1.glb` 바이너리와 `.v1.json` 메타데이터를 저장소에 직접 수록했습니다.
> - 모든 치수·배치·소품은 `world/detail-plans/03_seolleongtang.md` 및 `world/id_registry.json`과 100% 일치합니다.

---

## 1. 산출물 요약

| 항목 | 값 |
|---|---|
| 공통 ID (`entity_id`) | `place_seolleongtang` (독립 클릭 `item_*` 9종 `extras` 보유) |
| 저장소 경로 (`git_path`) | `world/models/place_seolleongtang.v1.glb` |
| R2 오브젝트 키 (`r2_key`) | `models/place_seolleongtang.v1.glb` |
| 배치 좌표 (`S1`) | `center_m: [-28.5, 45.0]`, `rot_deg: +13.0°`, 본체 `7.6m × 8.4m` |
| 용량 (Draco ON) | **`1,465.7 KB` (`1.431 MiB`)** (25 MiB 상한 대비 5.7%) |
| 트라이앵글 / 노드 수 | `14,848 tris` / `26 nodes` (`.001` 접미사 **0건**) |
| 내장 PBR 텍스처 | `75장` (노멀맵 재질 24종, 거칠기맵 재질 25종) |
| SHA-256 | `2dbd66a7731a951cd977b74646f465811b5963633eaec6fec675feb63e45fa9a` |

---

## 2. 구조 · 상태 전환 · 메타 노드

- **좌표·단위**: `1 BU = 1m`, 바닥 중앙 피벗 `(0, 0, 0)`, `Ctrl+A` 적용 완료, glTF `+Y Up` (정면 돈화문로 방향 = Blender `+X` → Three.js `+X`).

| 노드명 | 역할 | 낮(`day`) | 저녁(`evening`) |
|---|---|---|---|
| `place_seolleongtang` | 최상위 루트 Empty (`entity_id`, `place_id`, `era_variant`, `interactive`, `placement_id`) | 표시 | 표시 |
| `place_seolleongtang__body` | 7.6×8.4m 기와 단층 본체·맨흙 바닥·안쪽 마루·소반·목로 탁자 3조·뒤뜰 옹기/장작·출입구 흰 천 가리개 | 표시 | 표시 |
| `place_seolleongtang__roof` | 곡선 한식 회흑 기와 경사지붕·용마루·내림마루·처마 밑 서까래 | 표시 | 표시 |
| `place_seolleongtang__signboard` | 처마 아래 간판 지지대 브래킷 | 표시 | 표시 |
| `place_seolleongtang__shutter_day` | 북측 기둥 옆에 세워둔 세로 널문 4짝 (전면 완전 개방) | **표시** | 숨김 |
| `place_seolleongtang__shutter_evening` | 북측 1칸 널문 반닫힘 (중앙·가마솥 입구 개방) | 숨김 | **표시** |
| `place_seolleongtang__lamp_evening` | 실내 흰 법랑 갓 백열등 3등 + 전면 처마 외등 1등 | 숨김 | **표시** |
| `place_seolleongtang__steam_effect` | 가마솥 위 반투명 뽀얀 국물 김 연출 카드 | 표시 | 표시 |
| `place_seolleongtang__collider` | 외벽 충돌 박스 (전면 출입구 개방, `visible = false`) | 숨김 | 숨김 |
| `place_seolleongtang__focus / __spawn` | 클릭 포커스 / 정면 돈화문로 입장 스폰 Empty | 메타 | 메타 |

---

## 3. 독립 상호작용 `item_*` 대응표 (`9 / 9`)

| `entity_id` | `placement_id` | 하위 파츠 | 위치 / 설명 |
|---|---|---|---|
| `item_gamasot` | `item_gamasot_01` | `__lid, __firewood` | 남동쪽 개방 주방 — 회칠 사각 부뚜막·무쇠 가마솥·토렴 솥·나무 뚜껑·장작·도마·국자 |
| `item_ttukbaegi` | `item_ttukbaegi_01` | `__spoon` | 전면 목로 1번 상 — 검정 뚝배기(뽀얀 국물·수육·파)·사기그릇·유기 숟가락·나무젓가락 |
| `item_kkakdugi` | `item_kkakdugi_01` | `__seasonings` | 전면 목로 1번 상 — 사기 접시 위 붉은 깍두기 + 다진 파·고춧가루·굵은 소금 종지 3종 |
| `item_suyuk_plate` | `item_suyuk_plate_01` | `__soju_cup` | 전면 목로 1번 상 — 삶은 쇠고기 수육 접시 + 사기 술잔·갈색 질그릇 술병(초록 소주병 배제) |
| `item_delivery_bike` | `item_delivery_bike_01` | `__tray` | 정면 남측 처마 밖 — 1920년대 검은 철제 다이아몬드 프레임 자전거 + 뚝배기 3그릇 실은 배달 나무쟁반 |
| `item_seolleongtang_sign` | `item_seolleongtang_sign_01` | `-` | 정면 처마 아래 — 붓글씨 설렁탕 가로 목재 간판 + 남측 기둥 세로 판자 |
| `item_seolleongtang_bench` | `item_seolleongtang_bench_01` | `-` | 전면 목로 1번 상 양옆 — 선술집과 대비되는 설렁탕집 긴 나무 걸상(벤치) |
| `item_seolleongtang_wall_paper` | `item_seolleongtang_wall_paper_01` | `-` | 북측 실내 벽면 — 바람·기름막이용 누런 1926년 이전 신문지 |
| `item_seolleongtang_shelf` | `item_seolleongtang_shelf_01` | `-` | 남측 주방 벽면 — 3단 소나무 찬장(사기그릇·뚝배기·옹기 항아리·나무 돈궤) |

---

## 4. Cloudflare R2 업로드 명령 (배포 담당 인계)

```sh
wrangler r2 object put <R2_BUCKET>/models/place_seolleongtang.v1.glb \
  --file world/models/place_seolleongtang.v1.glb \
  --content-type model/gltf-binary
```

---

## 5. 검수 결과

- Blender 5.3.0 Draco L6 GLB 내보내기 및 PR #8 정규식 / PR #20 필수 `extras` 5종 전수 통과 (`0 errors`, 1926-10-01 금지 품목 0건)
- 로컬 Three.js 8-GLB 통합 월드(`world_terrain` + Tier 3 5종 + S1/S2)에서 돈화문로 서측 실측 배치(`+13°`), 낮/저녁 전환, 실내 진입 및 `item_*` 클릭 Raycast 검증 완료 (콘솔 에러 0건)
