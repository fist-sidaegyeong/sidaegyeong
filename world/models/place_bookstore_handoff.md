# `place_bookstore` (`#23 대(태)□서림`) 3D 어셋 인계서 (`v1`)

> 본 문서는 **1926년 10월 1일 종로 3가 남변 책방(`place_bookstore.v1.glb`, `#23 대(태)□서림`)**의 배치 기준, PBR 재질 구성, PR #8/#20 노드·메타데이터 규격, Three.js 연동 및 Cloudflare R2 업로드 절차를 정리합니다.
>
> - PR `#33`·`#34` 규격에 따라 `world/models/place_bookstore.v1.glb` 바이너리와 `.v1.json` 메타데이터를 저장소에 직접 수록했습니다.
> - 모든 치수·배치·소품은 `world/layout/shops_1924.json`(`#23`), `world/detail-plans/01_bookstore.md`, `world/id_registry.json`과 100% 일치합니다.

---

## 1. 산출물 요약

| 항목 | 값 |
|---|---|
| 공통 ID (`entity_id`) | `place_bookstore` (하위 클릭 `item_*` 13종 독립 `extras` 보유) |
| 저장소 경로 (`git_path`) | `world/models/place_bookstore.v1.glb` |
| R2 오브젝트 키 (`r2_key`) | `models/place_bookstore.v1.glb` |
| 배치 좌표 (`shops_1924.json` `#23`) | `center_m: [76.0, -15.4]`, `rot_deg: +3.0°`, 본체 `6.8m × 6.8m` |
| 용량 (Draco ON) | **`1,000.3 KB` (`0.977 MiB`)** (25 MiB 상한 대비 3.9%) |
| 트라이앵글 / 노드 수 | `27,864 tris` / `48 nodes` (`.001` 접미사 **0건**) |
| 내장 PBR 텍스처 | `35장` (노멀맵 재질 11종, 거칠기맵 재질 8종, 최대 `1024px`) |
| SHA-256 | `0d7a7399b0b6ae4395a0c79d5887914cf4e298e9dd628cfb0fa27738dda00246` |

---

## 2. 구조 · 상태 전환 · 메타 노드

- **좌표·단위**: `1 BU = 1m`, 바닥 중앙 피벗 `(0, 0, 0)`, `Ctrl+A` 적용 완료, glTF `+Y Up` (정면 종로 방향 = Blender `+Y` → Three.js `-Z`).

| 노드명 | 역할 | 낮(`day`) | 저녁(`evening`) |
|---|---|---|---|
| `place_bookstore` | 최상위 루트 Empty (`entity_id`, `placement_id`, `place_id`, `era_variant`, `interactive`, `enterable`) | 표시 | 표시 |
| `place_bookstore__body` | 2층 목조 외벽·1층 실내·5단 오픈 서가·중앙 평대·남서쪽 뒷문 | 표시 | 표시 |
| `place_bookstore__roof` | 회흑색 기와 경사지붕·1층 중앙 돌출 삼각 박공 차양 | 표시 | 표시 |
| `place_bookstore__signboard` | 1층 좌측 기둥 세로 팻말(`新刊書籍·古書·文房具`)·지붕 간판 지지대 | 표시 | 표시 |
| `place_bookstore__shutter_day` | 개방된 1층 접이 널문·열린 2층 덧문·처마 밑 소형 경사 선반 | **표시** | 숨김 |
| `place_bookstore__shutter_evening` | 반개방 1층 널문(동측 폐쇄)·닫힌 2층 외곽 덧문 | 숨김 | **표시** |
| `place_bookstore__lamp_evening` | 처마 외등 1등 + 천장 흰 법랑 갓 백열등 3등 + 2층 살림창 불빛 | 숨김 | **표시** |
| `place_bookstore__collider` | 비가시 충돌·진입 판정 박스 (`visible = false` 처리) | 숨김 | 숨김 |
| `place_bookstore__focus` / `__spawn` / `__m_spawn_rear` | 클릭 포커스 / 정면 입장 / 남쪽 골목(`infra_alley_south_eatery`) 뒷문 스폰 Empty | 메타 | 메타 |

---

## 3. 독립 상호작용 `item_*` 대응표 (`13 / 13` · `WorldAdapter` 0에러)

| `entity_id` | `placement_id` | 하위 메시 파츠 | 위치 / 설명 |
|---|---|---|---|
| `item_book_nim` | `item_book_nim__i_01` | `__p_cover`, `__p_spine`, `__p_pages` | 중앙 평대 — 한용운 『님의 침묵』 (1926.5 초판) |
| `item_book_jindallae` | `item_book_jindallae__i_01` | `__p_cover`, `__p_pages` | 중앙 평대 — 김소월 『진달래꽃』 (1925.12 초판) |
| `item_okrumong` | `item_okrumong__i_01` | `__p_books`, `__p_price_tag` | 중앙 평대 앞줄 — 1926 새 책 딱지본 『옥루몽』·『옥중화』 |
| `item_gaebyeok_empty_slot` | `item_gaebyeok_empty_slot__i_01` | `__p_tray`, `__p_label` | 동쪽 벽 눈높이 — 『개벽』 진열대 빈자리 + `開闢` 쪽지 |
| `item_sinyeoseong_mag` | `item_sinyeoseong_mag__i_01` | `__p_stack` | 동쪽 벽 눈높이 — 『신여성』·『어린이』·『동광 6호』·『신민 18호』 |
| `item_yorijebeop` | `item_yorijebeop__i_01` | `__p_book` | 동쪽 벽 중단 — 이용기 『조선무쌍신식요리제법』 |
| `item_dongailbo_issue` | `item_dongailbo_issue__i_01` | `__p_stand`, `__p_bundle` | 입구 안쪽 우측 — 『동아일보』·『조선일보』 1926-10-01 가판 |
| `item_book_seonjang_textbook` | `item_book_seonjang_textbook__i_01` | `__p_seonjang`, `__p_textbook` | 서쪽 벽 — 5침 선장본(새 책/헌책 분리) & 조선어독본 권4 |
| `item_bookstore_sign` | `item_bookstore_sign__i_01` | `__p_board`, `__p_frame` | 2층 처마 위 — `林 書 □ 大` 가로 간판 (18° 기울임) |
| `item_bookstore_stand_bike` | `item_bookstore_stand_bike__i_01` | `__p_stand`, `__p_bicycle` | 정면 우측 바깥 — 『님의 침묵』 흰 입간판 & 검은 철제 자전거 |
| `item_bookstore_calendar` | `item_bookstore_calendar__i_01` | `__p_sheet` | 계산대 뒤 남쪽 벽 — 1926 병인년 파란 단색 월일표 |
| `item_bookstore_catalog` | `item_bookstore_catalog__i_01` | `__p_sheet` | 계산대 옆 동쪽 벽 — 갱지 신구서적목록 |
| `item_bookstore_counter` | `item_bookstore_counter__i_01` | `__p_desk`, `__p_abacus`, `__p_stationery` | 남쪽 우측 — 판자 계산대·윗알 2개 주판·장부·소형 문방구 선반 |

---

## 4. Cloudflare R2 업로드 명령 (배포 담당 인계)

```sh
wrangler r2 object put <R2_BUCKET>/models/place_bookstore.v1.glb \
  --file world/models/place_bookstore.v1.glb \
  --content-type model/gltf-binary
```

---

## 5. 검수 결과

- Blender 4.5.18 LTS Draco GLB 내보내기 및 `WorldAdapter.validate_id` + PR #8 v1.1 전수 검증 통과 (`0 errors`, `13/13 item_*`, 1926-10-01 금지 품목 0건)
- 로컬 Three.js (`GLTFLoader` + `DRACOLoader` + `ACESFilmicToneMapping` + `RoomEnvironment`) 뷰어에서 낮/저녁 전환 및 13종 `extras` 클릭 실동작 확인 완료
