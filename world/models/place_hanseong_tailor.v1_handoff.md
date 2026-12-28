# 1926-10-01 한성양복점 (#26 漢城洋服店 · 종로3가 남변 초가을 양복·학생복 상가) (`place_hanseong_tailor.v1.glb`)

- **공식 ID**: `place_hanseong_tailor` (`tier: 2`, `enterable: false`, `interactive: true`, `era_variant: 1926-10-01`)
- **배치도 좌표**: `#26` · `center_m: [-21.0, -22.5]` · `rot_deg: 3.0°` · `footprint_m: [18.0, 12.0]` · 정면 `+Y (북쪽 종로 · 야시장 동선)`
- **파일 용량 / 삼각형 / SHA-256**: `3,811,336 bytes (3.63 MiB)` · `6,130 tris` · `57c317e31ae96059bde3982bf393e81815ff604b14f0a466b45674efe76263d1`
- **세부 설계 근거**: `world/detail-plans/10_shops_fashion_dye.md`

## 상태 전환 노드 (`state_nodes`)
- **낮(오후)**: `place_hanseong_tailor__shutter_day`
- **저녁(19:00~20:30)**: `place_hanseong_tailor__shutter_evening`, `place_hanseong_tailor__lamp_evening`
- **충돌체**: `place_hanseong_tailor__collider` (숨김 처리)

## 상호작용 `item_*` (3종)

| 노드 (`placement_id`) | `entity_id` | 설명 |
|---|---|---|
| `item_hanseong_autumn_suit__i_01` | `item_hanseong_autumn_suit` | 1926 가을 롱컷 양복 & 5단추 검은 학생복 마네킹 |
| `item_hanseong_fabric_rolls__i_01` | `item_hanseong_fabric_rolls` | 서지 옷감 두루마리 & 검은 주철 발틀 재봉틀 |
| `item_hanseong_sign_bike__i_01` | `item_hanseong_sign_bike` | 漢城洋服店 가로 간판(영문 미표기) & 배달 자전거 |

## 고증 및 모델링 메모
- 사진 5(한흥양복점 적벽돌 양옥) 완전 배제. 1926.10.2 매일신보 초가을 긴 양복 유행 및 5단추 학생복 반영, 낮 줄무늬 천 차양/저녁 말아올림 전환.
- 2층 2짝 격자 미닫이 유리창(반투명 반사 유리 + 실내 깊이 + 저녁 창살 실루엣) 및 인접 상가 2층 전통 나무 미닫이 문·저녁 덧문 적용 완료.
