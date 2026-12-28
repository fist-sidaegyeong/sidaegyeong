# `place_yeolbinru.v1.glb` — 3D Model Handoff (#16, Tier 2)

- **Title**: 1926-10-01 지나요리 열빈루 (#16 支那料理 悅賓樓 · 2층 암적갈색 벽돌·목조 절충 + 2층 7칸 연회장 창줄)
- **Schema**: `sidaegyeong-model-handoff-1.0` · **PR #8 v1.1** (`WorldAdapter` 0 errors)
- **File**: `world/models/place_yeolbinru.v1.glb` (`3,096,756 bytes` / `2.95 MiB`, Draco ON)
- **SHA-256**: `f3b72107400efeb771c00f6215c2a9a86b9dded17c3bffb19a7aa5e193a17a1a`
- **Geometry**: `5,130` triangles, `12` nodes, `21` packed textures
- **Placement**: `layout_id=#16`, `center_m=[-58.5, 93.8]`, `rot_deg=-12.0`, `footprint_m=[22.0, 10.5]`, 정면 `-Y (남남서)`
- **Enterable**: `false` (Tier 2 외관 중심 + 얕은 시야 연출), **Interactive**: `true`

## 1926-10-01 고증 요약
200인 연회 규모 2층 암적갈색 벽돌·목조 절충 중화요리집, 2층 7칸 통유리 격자 창줄·난간, 가로·세로 간판(支那料理 悅賓樓)·홍등 2구, 가격 미표기 목패 메뉴판 & 3단 배달 목함, 부엌 벽돌 굴뚝.

## 낮 / 저녁 상태 노드
- **Day**: `place_yeolbinru__exterior_day`
- **Evening**: `place_yeolbinru__exterior_evening, place_yeolbinru__lamp_evening`

## 상호작용 `item_*` 노드 (3/3)
- `item_yeolbinru_banquet_windows__i_01` (`entity_id=item_yeolbinru_banquet_windows`, `place_id=place_yeolbinru`, `interactive=true`, `era_variant=1926`)
- `item_yeolbinru_menu_board__i_01` (`entity_id=item_yeolbinru_menu_board`, `place_id=place_yeolbinru`, `interactive=true`, `era_variant=1926`)
- `item_yeolbinru_sign_lantern__i_01` (`entity_id=item_yeolbinru_sign_lantern`, `place_id=place_yeolbinru`, `interactive=true`, `era_variant=1926`)
