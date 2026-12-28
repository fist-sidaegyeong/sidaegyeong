# Track B Tier 2 인계서 — 파출소·의원·자동차부 6동 (`12_shops_police_clinic_auto.md`)

- **담당:** 시대경 시각화팀 (Track B · 이준엽)
- **기준 시점:** 1926년 10월 1일 초가을(`秋晴`) 낮(오후) / 저녁(19:30)
- **등급·성격:** Tier 2 (`enterable: false`, `interactive: true` — 외관 + 1.2~2.0m 얕은 실내 시야 + 외부 상호작용 소품 14종)

## 1. 배치 및 산출물 목록

| 번호 | 공식 ID (`place_*`) | 중심 좌표 (`center_m`, Blender) | 대지 (`size_m`) | 회전 (`rot_deg`) | GLB 용량 | 독립 `item_*` 노드 |
|---|---|---|---|---|---|---|
| `#19` | `place_police_box_se` | `19.0, -18.5` | `11.0×7.6m` | `3.0°` | `89.8 KiB` | `item_police_se_constable`, `item_police_se_desk_phone`, `item_police_se_lamp_sign` |
| `#18` | `place_police_box_nw` | `-56.0, 132.0` | `16.0×12.0m` | `6.0°` | `79.2 KiB` | `item_police_nw_duty_window`, `item_police_nw_sign_lamp` |
| `#7` | `place_seongdang_clinic` | `16.5, 105.0` | `22.0×12.0m` | `13.8°` | `85.3 KiB` | `item_clinic_waiting_shelf`, `item_clinic_weathered_sign` |
| `#12` | `place_oseong_auto` | `-62.0, 19.0` | `16.0×9.5m` | `3.0°` | `109.9 KiB` | `item_oseong_ford_taxi`, `item_oseong_garage_phone`, `item_oseong_signboard` |
| `#13` | `place_gyeonggang_auto` | `-84.0, 17.8` | `18.0×9.5m` | `3.0°` | `82.2 KiB` | `item_gyeonggang_garage_tools`, `item_gyeonggang_sign_notice` |
| `#15` | `place_gyeong_auto_15` | `-130.0, 15.5` | `17.0×9.5m` | `3.0°` | `70.9 KiB` | `item_gyeongauto15_garage_bay`, `item_gyeongauto15_weathered_sign` |

## 2. Three.js 배치 및 런타임 전환 규칙

- **좌표 변환:** Blender `(bx, by, bz)` → Three.js `(bx, bz, -by)` (`position.set(cx, 0.02, -cy)`), `rotation.y = THREE.MathUtils.degToRad(rot_deg)`.
- **낮/저녁 전환:** 낮에는 `*__shutter_day` 표시, 저녁에는 `*__shutter_day` 숨김 + `*__shutter_evening`·`*__lamp_evening` 표시.
- **파출소 벽돌 외벽 스왑 (`#19`, `#18`):** 기본값은 목조 비늘판벽(`__wall_brick` 숨김), 필요 시 `*__wall_brick` 토글로 적벽돌 외벽 전환 가능.
- **충돌체:** `*__collider` 노드는 로드 직후 `visible = false` 처리 후 물리/이동 충돌 판정에 사용.

## 3. 1926-10-01 고증·검증 체크

- **창작 상호 금지:** `#7 □誠堂醫院` 첫 글자·`#15 京□自働車部` 둘째 글자는 비바람에 닳아 지워진 흔적 그대로 구현.
- **차량·복장·건축 제한:** 3개 자동차부 통틀어 `#12 오성자동차부`에만 1920년대 캔버스 탑 포드 모델T 대절차 1대 배치(1928 시내버스·1930년대 유선형 택시 배제), 파출소 담장·수배 전단·하복 흰 제복 배제(10월 1일 흑남색 추동복 순사), `#7` 적벽돌·현대 적십자 표식 배제.
- **바이너리 검증 PASS:** 6개 전 파일 Draco L6 WebP-PBR, `^[a-z][a-z0-9_]*$`, `.001` 0건, `__spawn` 0건, PR #20 5개 `extras` 완비.
