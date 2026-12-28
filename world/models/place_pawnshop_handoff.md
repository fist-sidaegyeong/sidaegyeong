# `place_pawnshop` — 3D Asset Handoff (1926-10-01)

- **Canonical Entity ID**: `place_pawnshop` (`전당포 · S3 · 典當舖 / 뎐당포`)
- **Detail Plan**: `world/detail-plans/06_pawnshop.md`
- **Era Compliance**: Strict **1926-10-01** (`사진 37` 기반 관수동 이면골목 소박한 단층 돌 기단 + 벽돌벽 + 기와 처마 + 흰 천 가리개 `典當鋪·뎐당포`, `사진 39` 윗알 2개·아랫알 5개 옛 주판, `사진 40` 1922 조합원명부, `사진 69` 1926년 실생활 황금빛 놋그릇).
  - **배제 완료**: 1937년 대형 경성전당포조합 외형, 장롱 가게 전면 전시, 일본식 시치야(質屋)·다다미, 미확인 이자율 숫자 및 1930년 연 84%, 전당표 금액/개인 사연 창작, 1932년형 윗알 1개 주판, 난로/화로/연통, 라디오, 형광등.
- **GLB File**: `place_pawnshop.glb`
  - **Size**: `817,816 bytes` (`0.78 MiB`, Draco compressed, `< 25 MiB` budget)
  - **SHA-256**: `f2702ecc5a7b1a578b872c5a9c5792f693e7fb70b14d6109f6d2f4beb22cbdc3`
  - **Geometry**: `28,520 triangles`, `28 nodes`, `17 meshes`, `42 materials`, `30 packed images`
  - **Extensions**: `KHR_draco_mesh_compression`, `KHR_materials_clearcoat`, `KHR_materials_emissive_strength`
  - **Coordinate System**: `1 BU = 1 m`, pivot at ground center `(0, 0, 0)`, north alley facade faces `+Y` in Blender → `-Z` in glTF/Three.js.

---

## World Terrain Placement (`story_places_1926.json` `S3`)

| Field | Value |
|---|---|
| `layout_id` | `S3` |
| `center_m` | `[-29.0, -43.5]` (관수동 `#26 한성양복점`·`#27 지신양화점` 뒤 첫째·둘째 이면골목 사이) |
| `rot_deg` | `+3.0°` |
| `lot_size_m` | `[15.0, 12.5]` (영업동 `7.6m × 7.0m` + 뒤쪽 안마당·보관 창고 구획) |

---

## Node Hierarchy & Day/Evening State Toggles

| Node Name | Role | Visibility Rule |
|---|---|---|
| `place_pawnshop` | Root Empty (`entity_id`, `placement_id`, `era_variant="1926"`, `interactive=true`, `enterable=true`) | Always |
| `place_pawnshop__body` | 둥근 막돌 기단·어두운 벽돌벽·내부 판벽/회벽·나무 창살 계산대·뒤편 다서랍 보관장·3구역 소나무 선반·안마당 담장·뒤편 보관 창고 | Always |
| `place_pawnshop__roof` | 영업동 & 뒤편 창고 회흑색 기와 맞배지붕 + 노출 서까래 + 용마루 | Always |
| `place_pawnshop__signboard` | 문 위 나무 가로 간판(`鋪 當 典`) + 양쪽 기둥 세로 팻말(풍화 흐림 처리) | Always |
| `place_pawnshop__shutter_day` | 활짝 열어 젖힌 두꺼운 세로 널문(낮 영업 상태) | **Day only** |
| `place_pawnshop__shutter_evening` | 반개방/좁게 연 세로 널문 + 뒤편 창고 한지창 약한 불빛 | **Evening only** |
| `place_pawnshop__lamp_evening` | 처마 저조도 외등 1등(뒷골목 ④~⑤ 위계) + 실내 흰 법랑 갓 백열등 2등 | **Evening only** |
| `place_pawnshop__collider` | `7.8m × 7.2m × 3.6m` 투명 콜라이더 (`hide_render`) | Physics only |
| `place_pawnshop__focus` | `(0.0, 3.20, 1.45)` 포커스 앵커 | Metadata |
| `place_pawnshop__spawn` | `(0.0, 7.60, 0.0)` 관수동 첫째 이면골목 진입 스폰 앵커 | Metadata |

---

## Interactive `item_*` Nodes (`8/8` PR #8 v1.1 + `WorldAdapter` Validated)

| # | `entity_id` | `placement_id` | Key Historical Details |
|---|---|---|---|
| 1 | `item_pawn_curtain_sign` | `item_pawn_curtain_sign__i_01` | 출입구 상단 바랜 흰 무명 천 가리개 (`鋪 當 典` + `뎐당포`, `사진 37`) |
| 2 | `item_pawn_ledger` | `item_pawn_ledger__i_01` | 펼친 한지 대장 + **윗알 2개·아랫알 5개 옛 나무 주판**(`__p_abacus`, `사진 39`) + 먹벼루·먹·붓 |
| 3 | `item_pawned_winter_coat` | `item_pawned_winter_coat__i_01` | 남측 선반 겨울옷·이불 보자기 + 종이 꼬리표 + 창살 앞 대표 보자기 & 1926 `전당표`(`__p_ticket`, 기한 서너 달, 금액 비표기) |
| 4 | `item_pawn_brassware_shelf` | `item_pawn_brassware_shelf__i_01` | 동측 선반 하단/중단 1926년 실생활 따뜻한 황금빛 놋대야·뚜껑 놋주발·놋수저 묶음(`사진 69`) |
| 5 | `item_pawn_valuables_box` | `item_pawn_valuables_box__i_01` | 계산대 안쪽 쇠 잠금장치 작은 나무 상자(반개방: 붉은/푸른 천 주머니, 은·옥 비녀, 가락지) |
| 6 | `item_pawn_interest_notice` | `item_pawn_interest_notice__i_01` | 손님 대기 공간 서쪽 벽 누런 한지 안내문(`典當利子規定 · 個月計算 · 期限參四朔`, 이자율 수치 미표기) |
| 7 | `item_pawn_member_book` | `item_pawn_member_book__i_01` | 계산대 위 1922년 간행 『京城典當舖組合員名簿』 소책자(`사진 40`, 4년 사용감) |
| 8 | `item_pawn_student_goods` | `item_pawn_student_goods__i_01` | 동측 상단 노끈 묶은 선장본/양장 책 묶음, 학생 가죽 가방, 놋촛대, 백자 주전자, 바닥 무쇠 솥 |

---

## Validation

- Validator: `scripts/validate_place_pawnshop_glb.py`
- Result: **0 ERRORS** (`8/8 item_*`, `WorldAdapter.validate_id` 통과, 1926 금지어 0건).
