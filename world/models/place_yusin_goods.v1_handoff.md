# 1926-10-01 양품유신상회 (#30 洋品維新商會 · 종로대로 중대형 2층 양품 상회) (`place_yusin_goods.v1.glb`)

- **공식 ID**: `place_yusin_goods` (`tier: 2`, `enterable: false`, `interactive: true`, `era_variant: 1926-10-01`)
- **배치도 좌표**: `#30` · `center_m: [-120.0, -27.5]` · `rot_deg: 3.0°` · `footprint_m: [20.0, 12.0]` · 정면 `+Y (북쪽 종로 · 종로2가 인접 상권)`
- **파일 용량 / 삼각형 / SHA-256**: `4,190,844 bytes (4.00 MiB)` · `6,568 tris` · `7b8b81be2622aa956c3913f81f1e6be8f231b96b28f43feeb1a3a87afc8e01e4`
- **세부 설계 근거**: `world/detail-plans/10_shops_fashion_dye.md`

## 상태 전환 노드 (`state_nodes`)
- **낮(오후)**: `place_yusin_goods__shutter_day`
- **저녁(19:00~20:30)**: `place_yusin_goods__shutter_evening`, `place_yusin_goods__lamp_evening`
- **충돌체**: `place_yusin_goods__collider` (숨김 처리)

## 상호작용 `item_*` (3종)

| 노드 (`placement_id`) | `entity_id` | 설명 |
|---|---|---|
| `item_yusin_signboard__i_01` | `item_yusin_signboard` | 洋品維新商會 6자 가로 간판 & 2칸 줄무늬 차양 |
| `item_yusin_window_display__i_01` | `item_yusin_window_display` | 좌·우 대형 쇼윈도 모자·와이셔츠·인조견·화장품 진열 |
| `item_yusin_hat_umbrella_rack__i_01` | `item_yusin_hat_umbrella_rack` | 처마 아래 중절모·박쥐우산·종이우산 스탠드 |

## 고증 및 모델링 메모
- 4칸 2층 격자 미닫이 유리창 + 6자 洋品維新商會 경사 간판 + 좌우 맞벽 상가(2층 나무 미닫이 문). 낮 차양 전개/저녁 말아올림 및 점등 전환.
- 2층 2짝 격자 미닫이 유리창(반투명 반사 유리 + 실내 깊이 + 저녁 창살 실루엣) 및 인접 상가 2층 전통 나무 미닫이 문·저녁 덧문 적용 완료.
