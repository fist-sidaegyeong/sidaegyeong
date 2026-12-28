# Track B Tier 2 인계서 — 목재상·일반/무표기 상점 8동 (`13_shops_general_lumber.md`)

- **담당:** 시대경 시각화팀 (Track B · 이준엽)
- **기준 시점:** 1926년 10월 1일 초가을(`秋晴`) 낮(오후) / 저녁(19:30)
- **등급·성격:** Tier 2 (`enterable: false`, `interactive: true` — 외관 + 1.2~2.0m 얕은 실내 시야 + 외부 상호작용 소품 16종)

## 1. 배치 및 산출물 목록

| 번호 | 공식 ID (`place_*`) | 중심 좌표 (`center_m`, Blender) | 대지 (`size_m`) | 회전 (`rot_deg`) | GLB 용량 | 독립 `item_*` 노드 |
|---|---|---|---|---|---|---|
| `#22` | `place_lumber_shop` | `36.5, -138.0` | `22.0×14.0m` | `3.0°` | `78.5 KiB` | `item_lumber_frame_saw`, `item_lumber_log_stacks` |
| `#20` | `place_geumseongjong_shop` | `35.5, -17.6` | `18.5×7.6m` | `3.0°` | `75.8 KiB` | `item_geumseongjong_baskets`, `item_geumseongjong_low_stall` |
| `#29` | `place_jinheung_shop` | `-97.0, -26.5` | `18.0×12.0m` | `3.0°` | `82.0 KiB` | `item_jinheung_signboard`, `item_jinheung_window_goods` |
| `#2` | `place_unnamed_shop_02` | `16.5, 24.5` | `16.0×11.5m` | `3.0°` | `66.0 KiB` | `item_shop02_eaves_display`, `item_shop02_folding_shutters` |
| `#3` | `place_unnamed_shop_03` | `37.5, 25.5` | `19.0×11.5m` | `3.0°` | `68.4 KiB` | `item_shop03_hanging_goods`, `item_shop03_weathered_sign` |
| `#17` | `place_unnamed_shop_17` | `-60.0, 109.5` | `22.0×12.0m` | `6.0°` | `72.6 KiB` | `item_shop17_alley_crate`, `item_shop17_blurred_sign` |
| `#21` | `place_unnamed_shop_21` | `29.0, -40.0` | `28.0×15.0m` | `3.0°` | `71.9 KiB` | `item_shop21_trade_crates`, `item_shop21_yanghaeng_sign` |
| `#28` | `place_unnamed_shop_28` | `-67.0, -44.0` | `22.0×14.0m` | `3.0°` | `68.0 KiB` | `item_shop28_alley_shutters`, `item_shop28_goods_shelf` |

## 2. Three.js 배치 및 런타임 전환 규칙

- **좌표 변환:** Blender `(bx, by, bz)` → Three.js `(bx, bz, -by)` (`position.set(cx, 0.02, -cy)`), `rotation.y = THREE.MathUtils.degToRad(rot_deg)`.
- **낮/저녁 전환:** 낮에는 `*__shutter_day` 표시, 저녁에는 `*__shutter_day` 숨김 + `*__shutter_evening`·`*__lamp_evening` 표시.
- **충돌체:** `*__collider` 노드는 로드 직후 `visible = false` 처리.

## 3. 1926-10-01 고증·검증 체크

- **창작 상호 금지:** `#29 鎭興商店`만 4글자 완독 간판, `#22 □□材木店`·`#20 金□□商店`·`#21 □□□三□洋行`은 판독 문자만 남기고 나머지는 닳은 빈칸, `#17`은 흐린 3자 먹물 번짐, `#2`·`#3`·`#28`은 글자 없는 낡은 목판으로 구현.
- **체급·지붕·재료 엄수:** `#20 금□□상점`은 초가 금지(낮은 1층 조선식 기와 + 돌 박힌 흙벽), `#2`·`#3`·`#21`은 적벽돌 양옥 배제 및 처마 높이 차(`5.5m` vs `4.9m`) 적용, `#22`는 도심형 소규모 야적장, `#28`은 관수동 전당포(S3)와 체급 일치.
- **바이너리 검증 PASS:** 8개 전 파일 Draco L6 WebP-PBR, `^[a-z][a-z0-9_]*$`, `.001` 0건, `__spawn` 0건, PR #20 5개 `extras` 완비.
