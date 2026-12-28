# `place_gugilgwan.v1.glb` — 3D Model Handoff (#31, Tier 2)

- **Title**: 1926-10-01 요리 국일관 (#31 料理 國一館 · 동서 장방형 솟을대문·행랑채·안쪽 팔작 연회채 + 인력거 2대)
- **Schema**: `sidaegyeong-model-handoff-1.0` · **PR #8 v1.1** (`WorldAdapter` 0 errors)
- **File**: `world/models/place_gugilgwan.v1.glb` (`3,676,168 bytes` / `3.51 MiB`, Draco ON)
- **SHA-256**: `3f68bd23ee0b355c55ecd891952cc6b4c435cbfd3279cdabb029e6694d155798`
- **Geometry**: `8,562` triangles, `12` nodes, `22` packed textures
- **Placement**: `layout_id=#31`, `center_m=[-85.0, -138.0]`, `rot_deg=3.0`, `footprint_m=[22.0, 15.0]`, 정면 `+Y (북)`
- **Enterable**: `false` (Tier 2 외관 중심 + 얕은 시야 연출), **Interactive**: `true`

## 1926-10-01 고증 요약
명월관과 차별화된 동서 장방형 솟을대문·좌우 행랑채·안쪽 ㄷ자 팔작 연회채(1926.5 인접 화재 피해 없음), 솟을대문 현판(料理 國一館)·철제 브래킷 외등 2구, 좁은 관수동 골목 인력거 2대(자동차 배제).

## 낮 / 저녁 상태 노드
- **Day**: `place_gugilgwan__gate_day`
- **Evening**: `place_gugilgwan__gate_evening, place_gugilgwan__lamp_evening`

## 상호작용 `item_*` 노드 (3/3)
- `item_gugilgwan_banquet_windows__i_01` (`entity_id=item_gugilgwan_banquet_windows`, `place_id=place_gugilgwan`, `interactive=true`, `era_variant=1926`)
- `item_gugilgwan_gate_sign__i_01` (`entity_id=item_gugilgwan_gate_sign`, `place_id=place_gugilgwan`, `interactive=true`, `era_variant=1926`)
- `item_gugilgwan_rickshaw_stand__i_01` (`entity_id=item_gugilgwan_rickshaw_stand`, `place_id=place_gugilgwan`, `interactive=true`, `era_variant=1926`)
