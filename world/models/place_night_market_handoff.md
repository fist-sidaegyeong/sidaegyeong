# `place_night_market` — 3D Asset Handoff (1926-10-01)

- **Canonical Entity ID**: `place_night_market` (`종로 야시장 — 종로 남측 인도 돗자리 좌판 + 가스등 띠`)
- **Detail Plan**: `world/detail-plans/05_street_nightmarket.md`
- **Era Compliance**: Strict **1926-10-01** (`자료 241025` 순수 왕골 돗자리 노점 + 점포당 카바이드 가스등 1개). 1930년대 4주 목재 가건물 천막·지붕·전구줄(`자료 241049`) 전면 배제.
- **GLB File**: `place_night_market.glb`
  - **Size**: `605,716 bytes` (`0.58 MiB`, Draco compressed, `< 25 MiB` budget)
  - **SHA-256**: `9804661c00afb4208d026d11681588412a5b1659b757d7cc0575be854a656ec0`
  - **Geometry**: `18,672 triangles`, `28 nodes`, `20 meshes`, `35 materials`, `21 packed textures`
  - **Extensions**: `KHR_draco_mesh_compression`, `KHR_materials_clearcoat`, `KHR_materials_emissive_strength`
  - **Coordinate System**: `1 BU = 1 m`, pivot at strip ground center `(0, 0, 0)`, stalls face `-Y` in Blender → `+Z` (south pedestrian walkway) in glTF/Three.js.

---

## World Terrain Placement (`world_terrain.v1.glb`)

| Field | Value |
|---|---|
| `layout_id` | `night_market_west_ribbon` |
| `center_m` | `[-46.0, -13.9]` (종로 남측 인도 서편 `x ∈ [-62, -30]`) |
| `rot_deg` | `+3.0°` |
| `footprint_m` | `[32.0, 2.8]` |
| Interference Check | 단성사 네거리 교차로(`x ≈ 0`), 파출소(`#19`), 책방(`#23`) 간섭 없음 |

---

## Node Hierarchy & Day/Evening State Toggles

| Node Name | Role | Visibility Rule |
|---|---|---|
| `place_night_market` | Root Empty (`entity_id`, `placement_id`, `era_variant="1926"`, `interactive=true`, `enterable=true`) | Always |
| `place_night_market__curb` | 32m 화강암 도로 경계석 16블록 | Always |
| `place_night_market__day_withdrawn` | 낮 철수 상태 말아둔 왕골 돗자리 2롤 + 빈 나무 상자 | **Day only** (13:30~17:30) |
| `place_night_market__stall_evening` | 좌우 5개 보조 돗자리 좌판 (가을 과일·사기그릇·비누/수건·과자병·고무신/옹기) | **Evening only** (19:00~20:30) |
| `place_night_market__lamp_evening` | 보조 좌판 카바이드 가스등 7기 | **Evening only** (19:00~20:30) |
| `place_night_market__collider` | `32.0m × 2.8m × 1.1m` 단순 박스 콜라이더 (`hide_render`) | Physics only |
| `place_night_market__focus` | `(0.0, -0.2, 0.55)` 포커스 앵커 | Metadata |
| `place_night_market__spawn` | `(0.0, -2.2, 0.0)` 보행자 스폰/진입 앵커 | Metadata |

---

## Interactive `item_*` Nodes (`5/5` PR #8 v1.1 + `WorldAdapter` Validated)

| # | `entity_id` | `placement_id` | Visibility | Key Historical Details |
|---|---|---|---|---|
| 1 | `item_nightmarket_mat_stall` | `item_nightmarket_mat_stall__i_01` | Evening | 왕골 돗자리, `定價 五錢·十錢 / 鐘路夜市` 붓글씨 가격표, 청화·백자 사기그릇, 유리 과자병, 비누·면수건, 가을 배·밤 대바구니 |
| 2 | `item_nightmarket_gas_lamp` | `item_nightmarket_gas_lamp__i_01` | Evening | 나무 받침대 위 황동/철 카바이드 탱크, 밸브, 가스 파이프, 유리 호야, 백열 카바이드 불꽃(`emission=32`), 흰 법랑 갓 |
| 3 | `item_nightmarket_brassware` | `item_nightmarket_brassware__i_01` | Evening | 사진 69 기반 **1926년 신품 황금빛** 뚜껑 놋주발 15점, 놋수저 묶음, 놋대야 2단/3단 적재 |
| 4 | `item_nightmarket_books_toys` | `item_nightmarket_books_toys__i_01` | Evening | 소박한 기울임 나무 진열판 위 컬러 딱지본 8권 + 팽이·접은 딱지·나무 수레 장난감 쟁반 |
| 5 | `item_street_yeot_vendor` | `item_street_yeot_vendor__i_01` | **Day & Evening** | 접이식 X자 나무 받침, 목걸이 천끈 달린 나무 엿판, 가락엿 14개, 무거운 철제 엿가위, 대나무 큰 삿갓 |

---

## Validation

- Validator: `scripts/validate_place_night_market_glb.py`
- Result: **0 ERRORS** (`5/5 item_*`, `WorldAdapter.validate_id` 통과, `1930s/tent/canopy/electric_pole/neon/asphalt` 금지어 0건).
