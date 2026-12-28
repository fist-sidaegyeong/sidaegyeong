# 1926-10-01 삼산화점 (#6 三山靴店 · 돈화문로 동편 양화·고무신 상가) (`place_samsan_shoes.v1.glb`)

- **공식 ID**: `place_samsan_shoes` (`tier: 2`, `enterable: false`, `interactive: true`, `era_variant: 1926-10-01`)
- **배치도 좌표**: `#6` · `center_m: [17.0, 90.0]` · `rot_deg: 13.8°` · `footprint_m: [24.0, 12.0]` · 정면 `-X (서쪽 돈화문로)`
- **파일 용량 / 삼각형 / SHA-256**: `3,646,420 bytes (3.48 MiB)` · `4,832 tris` · `d2d6ca023f38c4add8c7dc44c9c9a1a307970160102189719f1370591c8ad100`
- **세부 설계 근거**: `world/detail-plans/10_shops_fashion_dye.md`

## 상태 전환 노드 (`state_nodes`)
- **낮(오후)**: `place_samsan_shoes__shutter_day`
- **저녁(19:00~20:30)**: `place_samsan_shoes__shutter_evening`, `place_samsan_shoes__lamp_evening`
- **충돌체**: `place_samsan_shoes__collider` (숨김 처리)

## 상호작용 `item_*` (2종)

| 노드 (`placement_id`) | `entity_id` | 설명 |
|---|---|---|
| `item_samsan_shoe_display__i_01` | `item_samsan_shoe_display` | 삼산화점 쇼윈도 3단 양화·고무신 진열대 |
| `item_samsan_foot_chart__i_01` | `item_samsan_foot_chart` | 삼산화점 발 치수 재는 틀 & 신발견양서 본뜨기 대 |

## 고증 및 모델링 메모
- 돈화문로 3칸 1.5~2층 목조 기와 본체 + 좌우 맞벽 인접 상가(2층 나무 미닫이 문) + 뒤뜰 창고. 2층 2짝 격자 미닫이 유리창 및 저녁 덧문·백열등 전환 포함.
- 2층 2짝 격자 미닫이 유리창(반투명 반사 유리 + 실내 깊이 + 저녁 창살 실루엣) 및 인접 상가 2층 전통 나무 미닫이 문·저녁 덧문 적용 완료.
