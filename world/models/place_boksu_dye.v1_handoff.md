# 1926-10-01 복수염료점 (#10 福壽染料店 · 종로 북변 아날린 염료·색견본 상가) (`place_boksu_dye.v1.glb`)

- **공식 ID**: `place_boksu_dye` (`tier: 2`, `enterable: false`, `interactive: true`, `era_variant: 1926-10-01`)
- **배치도 좌표**: `#10` · `center_m: [-34.0, 21.0]` · `rot_deg: 3.0°` · `footprint_m: [9.5, 10.5]` · 정면 `-Y (남쪽 종로 · 돈의동 골목 어귀)`
- **파일 용량 / 삼각형 / SHA-256**: `3,271,480 bytes (3.12 MiB)` · `6,148 tris` · `77f3175be7564a1ece2f100f6ab9ca1669456a33d9c389c612ccde1dfce246b1`
- **세부 설계 근거**: `world/detail-plans/10_shops_fashion_dye.md`

## 상태 전환 노드 (`state_nodes`)
- **낮(오후)**: `place_boksu_dye__shutter_day`
- **저녁(19:00~20:30)**: `place_boksu_dye__shutter_evening`, `place_boksu_dye__lamp_evening`
- **충돌체**: `place_boksu_dye__collider` (숨김 처리)

## 상호작용 `item_*` (3종)

| 노드 (`placement_id`) | `entity_id` | 설명 |
|---|---|---|
| `item_boksu_dye_packages__i_01` | `item_boksu_dye_packages` | 복수염료점 네모 상자·둥근 통·가정용 종이봉지·수입통 염료 진열 |
| `item_boksu_dye_poster__i_01` | `item_boksu_dye_poster` | 1926 물감 선전 포스터 & 외벽 팻말 (1928 무진력·타사 상표 배제) |
| `item_boksu_color_swatches__i_01` | `item_boksu_color_swatches` | 6색 염색 무명 천 견본 & 전통 나무 저울대 |

## 고증 및 모델링 메모
- 1926.8.9 일독 염료 수입 타결 반영(외국어 라벨 금속통 포함), 타 구역 복수양행 표기 배제. 2층 격자 유리창·저녁 덧문 전환 포함.
- 2층 2짝 격자 미닫이 유리창(반투명 반사 유리 + 실내 깊이 + 저녁 창살 실루엣) 및 인접 상가 2층 전통 나무 미닫이 문·저녁 덧문 적용 완료.
