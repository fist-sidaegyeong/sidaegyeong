# 1926-10-01 지신/화신양화점 (#27 □□洋靴店 · 1924 지도 판독쟁점 양화점) (`place_jisin_shoes.v1.glb`)

- **공식 ID**: `place_jisin_shoes` (`tier: 2`, `enterable: false`, `interactive: true`, `era_variant: 1926-10-01`)
- **배치도 좌표**: `#27` · `center_m: [-45.0, -23.5]` · `rot_deg: 3.0°` · `footprint_m: [20.0, 12.0]` · 정면 `+Y (북쪽 종로 · 야시장 동선)`
- **파일 용량 / 삼각형 / SHA-256**: `3,700,916 bytes (3.53 MiB)` · `4,574 tris` · `b3e7b511a33af41fea5ad9bcab0669f577cbfd26be2ce237e165351d5bfb09e8`
- **세부 설계 근거**: `world/detail-plans/10_shops_fashion_dye.md`

## 상태 전환 노드 (`state_nodes`)
- **낮(오후)**: `place_jisin_shoes__shutter_day`
- **저녁(19:00~20:30)**: `place_jisin_shoes__shutter_evening`, `place_jisin_shoes__lamp_evening`
- **충돌체**: `place_jisin_shoes__collider` (숨김 처리)

## 상호작용 `item_*` (2종)

| 노드 (`placement_id`) | `entity_id` | 설명 |
|---|---|---|
| `item_jisin_sign_ambiguity__i_01` | `item_jisin_sign_ambiguity` | □□洋靴店 판독불명 마모 간판 & 세로 팻말 (1931 화신백화점 무관) |
| `item_jisin_shoe_calendar__i_01` | `item_jisin_shoe_calendar` | 1926(丙寅年) 파란 단색 달력 & 3단 구두 진열대 |

## 고증 및 모델링 메모
- 1924 원지도 知信/和信 판독 불확실성을 정직하게 반영(洋靴店 선명·앞 2자 풍화 처리). 1920 경신년·종로4가 한성양화점 표기 제거 후 1926 병인년 파란 단색 달력 교체.
- 2층 2짝 격자 미닫이 유리창(반투명 반사 유리 + 실내 깊이 + 저녁 창살 실루엣) 및 인접 상가 2층 전통 나무 미닫이 문·저녁 덧문 적용 완료.
