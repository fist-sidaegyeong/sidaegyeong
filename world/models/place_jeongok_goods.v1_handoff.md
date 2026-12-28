# 1926-10-01 정옥양품점 (#9 □□洋品店 · 종로-돈화문로 북서 코너 양품점) (`place_jeongok_goods.v1.glb`)

- **공식 ID**: `place_jeongok_goods` (`tier: 2`, `enterable: false`, `interactive: true`, `era_variant: 1926-10-01`)
- **배치도 좌표**: `#9` · `center_m: [-23.5, 21.5]` · `rot_deg: 3.0°` · `footprint_m: [10.0, 10.5]` · 정면 `-Y (남쪽 종로) + +X (동쪽 네거리 코너)`
- **파일 용량 / 삼각형 / SHA-256**: `3,269,896 bytes (3.12 MiB)` · `5,264 tris` · `3311d8919d3b382308578a7de9e32a9496c425a9f5adcf6234f86f0f7cbdb961`
- **세부 설계 근거**: `world/detail-plans/10_shops_fashion_dye.md`

## 상태 전환 노드 (`state_nodes`)
- **낮(오후)**: `place_jeongok_goods__shutter_day`
- **저녁(19:00~20:30)**: `place_jeongok_goods__shutter_evening`, `place_jeongok_goods__lamp_evening`
- **충돌체**: `place_jeongok_goods__collider` (숨김 처리)

## 상호작용 `item_*` (2종)

| 노드 (`placement_id`) | `entity_id` | 설명 |
|---|---|---|
| `item_jeongok_window_goods__i_01` | `item_jeongok_window_goods` | 정옥양품점 남·동 2면 코너 쇼윈도 양품 진열 |
| `item_jeongok_catalog_poster__i_01` | `item_jeongok_catalog_poster` | 1926 녹색 단색 영업목록 & 고무신 벽보 (타사 상호 배제) |

## 고증 및 모델링 메모
- 1924 원지도 첫 글자 불명확성을 반영해 간판은 洋品店 중심·앞 2자 풍화 공란 처리. 남·동 양면 코너 쇼윈도 및 2층 격자 미닫이 유리창 4칸 구성.
- 2층 2짝 격자 미닫이 유리창(반투명 반사 유리 + 실내 깊이 + 저녁 창살 실루엣) 및 인접 상가 2층 전통 나무 미닫이 문·저녁 덧문 적용 완료.
