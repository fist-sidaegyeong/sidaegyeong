# `place_danseongsa` (`#1 단성사 團成社`) 3D 어셋 인계서 (`v1`)

> 본 문서는 **1926년 10월 1일 〈아리랑〉 개봉일 단성사(`place_danseongsa.v1.glb`, `#1 團成社`)**의 1918년 본관 + 1926년 돌출 현관채 및 상영관 내부 배치 기준, PBR 재질 구성, PR #8/#20 노드·메타데이터 규격, Three.js 연동 및 Cloudflare R2 업로드 절차를 정리합니다.
>
> - PR `#33`·`#34` 규격에 따라 `world/models/place_danseongsa.v1.glb` 바이너리와 `.v1.json` 메타데이터를 저장소에 직접 수록했습니다.
> - 모든 치수·배치·소품은 `world/layout/shops_1924.json`(`#1`), `world/detail-plans/02_danseongsa.md`(사진 1·27·29), `world/id_registry.json`과 100% 일치합니다.

---

## 1. 산출물 요약

| 항목 | 값 |
|---|---|
| 공통 ID (`entity_id`) | `place_danseongsa` (하위 클릭 `item_*` 9종 독립 `extras` 보유) |
| 저장소 경로 (`git_path`) | `world/models/place_danseongsa.v1.glb` |
| R2 오브젝트 키 (`r2_key`) | `models/place_danseongsa.v1.glb` |
| 배치 좌표 (`shops_1924.json` `#1`) | `center_m: [21.0, 57.5]`, `rot_deg: +4.0°`, 본관 `21.5m × 13.5m` (+ 남측 현관채 `16.5m × 2.6m`) |
| 용량 (Draco ON) | **`652.3 KB` (`0.637 MiB`)** (25 MiB 상한 대비 2.5%) |
| 트라이앵글 / 노드 수 | `15,680 tris` / `34 nodes` (`.001` 접미사 **0건**) |
| 내장 PBR 텍스처 | `29장` (노멀맵 재질 9종, 거칠기맵 재질 8종, 최대 `1024px`) |
| SHA-256 | `e81bb628466a2d8ee170951af0fad14460dd249d5643f2171b611fc51f300f20` |

---

## 2. 구조 · 상태 전환 · 2층 객석 교체 · 메타 노드

- **좌표·단위**: `1 BU = 1m`, 본관 바닥 중앙 피벗 `(0, 0, 0)`, `Ctrl+A` 적용 완료, glTF `+Y Up` (정면 남향 앞마당 `E3`·종로 방향 = Blender `-Y` → Three.js `+Z`).

| 노드명 | 역할 | 낮(`day`) | 저녁(`evening`) |
|---|---|---|---|
| `place_danseongsa` | 최상위 루트 Empty (`entity_id`, `placement_id`, `place_id`, `era_variant`, `interactive`, `enterable`) | 표시 | 표시 |
| `place_danseongsa__body` | 1918 본관 + 1926 돌출 현관채(아치·인방) + 무대·4:3 스크린·암적색 막·변사석·7인 악대석 | 표시 | 표시 |
| `place_danseongsa__roof` | 1918 2단 꺾임 흑회색 금속 모임지붕 + 중앙 국기대·원형 문양 깃발(`團`) | 표시 | 표시 |
| `place_danseongsa__signboard` | 원형 간판 좌우 수평 몰딩 + 5칸 간판 지지 프레임 | 표시 | 표시 |
| `place_danseongsa__balcony_seats` | **2층 객석 기본안** — 신발 신은 목재 긴 의자 4열 | 기본 ON | 기본 ON |
| `place_danseongsa__balcony_tatami` | **2층 객석 교체안(성동호 회고 사료 충돌 반영)** — 다다미 객석 + 입구 신발 | 기본 OFF (토글) | 기본 OFF (토글) |
| `place_danseongsa__exterior_day` | 낮 입구 안내 기둥 | **표시** | 숨김 |
| `place_danseongsa__exterior_evening` | 저녁 관객 대기 줄 + 발광 무성영화 스크린(〈아리랑〉 타이틀) | 숨김 | **표시** |
| `place_danseongsa__lamp_evening` | 5칸 간판 갓등 5개 + 원형 별장식 전구 16개 + 아치 현관등 + 변사·악대 스탠드등 | 숨김 | **표시** |
| `place_danseongsa__beam_evening` | 2층 영사실 창 → 스크린 반투명 영사 빔 원뿔 (`raycast` 비활성 권장) | 숨김 | **표시** |
| `place_danseongsa__collider` | 비가시 충돌·진입 판정 박스 (`visible = false` 처리) | 숨김 | 숨김 |
| `place_danseongsa__focus` / `__spawn` | 클릭 포커스 / 정면 아치 입장 스폰 Empty | 메타 | 메타 |

> **낮 한정 소품**: `item_danseong_band_car__i_01`(선전 자동차·큰북·나팔·깃발 2개)은 저녁 상영 시간(`evening`)에는 숨김 처리합니다.

---

## 3. 독립 상호작용 `item_*` 대응표 (`9 / 9` · `WorldAdapter` 0에러)

| `entity_id` | `placement_id` | 하위 메시 파츠 | 위치 / 설명 |
|---|---|---|---|
| `item_danseong_signboards` | `item_danseong_signboards__i_01` | `__p_panels`, `__p_medallion` | 현관채 2층 정면 — 5칸 그림 간판(團成社·아리랑·活動寫眞) + 상단 원형 별장식 간판(`團成社`) |
| `item_danseong_ticket_booth` | `item_danseong_ticket_booth__i_01` | `__p_window` | 현관채 좌우 대칭 賣票所 창구 + 황동 창살 |
| `item_danseong_jubo` | `item_danseong_jubo__i_01` | `__p_pages` | 로비 서쪽 탁자 — 단색 소책자 『團成社週報』 2뭉치 |
| `item_censorship_notice` | `item_censorship_notice__i_01` | `__p_frame` | 로비 내벽 — 1926.8.1 시행 활동사진 검열 규칙 고시 액자 |
| `item_arirang_flyer` | `item_arirang_flyer__i_01` | `__p_intact`, `__p_cut` | 앞마당 계단·흙바닥 — 온전한 전단 4장 + **가위로 오려낸 구멍 난 선전지 3장**(이구영 회고) |
| `item_danseong_band_car` | `item_danseong_band_car__i_01` | `__p_vehicle`, `__p_band_props` | 앞마당 동쪽(**낮 한정**) — 1920년대 클래식 선전 자동차 + 큰북·나팔·깃발 2개 |
| `item_danseong_seating` | `item_danseong_seating__i_01` | `__p_benches` | 1층 상영관 중앙 — 등받이 낮은 목재 긴 의자 9열(좌우 18조) |
| `item_danseong_projector` | `item_danseong_projector__i_01` | `__p_booth` | 2층 뒤벽 중앙 — 영사실 투사창 + 황동 렌즈 배럴 |
| `item_danseong_police_seat` | `item_danseong_police_seat__i_01` | `__p_dais` | 1층 뒷벽 동쪽 — 높인 단상 + 난간 책상 + 임검 순사 의자 |

---

## 4. 1926-10-01 고증 금지 준수 확인

- 1934년 개축(백색 모던 파사드·원형 창·첨탑) 요소 **0건**
- 1926.1.24 재개관 화환·한겨울 목도리/두루마기·망루(불구경탑) **0건**
- 확인되지 않은 영화 장면 일러스트/전단 본문 문구 창작 **0건** (절제된 실루엣·블러 처리)
- 악대 7인 석(의자 7 + 악보대 7 + 큰북) 반영 완료

---

## 5. Cloudflare R2 업로드 명령 (배포 담당 인계)

```sh
wrangler r2 object put <R2_BUCKET>/models/place_danseongsa.v1.glb \
  --file world/models/place_danseongsa.v1.glb \
  --content-type model/gltf-binary
```

---

## 6. 검수 결과

- Blender 4.5.18 LTS Draco GLB 내보내기 및 `WorldAdapter.validate_id` + PR #8 v1.1 전수 검증 통과 (`0 errors`, `9/9 item_*`)
- 로컬 Three.js (`GLTFLoader` + `DRACOLoader` + `ACESFilmicToneMapping` + `RoomEnvironment`) 뷰어에서 낮/저녁 전환, 2층 의자↔다다미 전환, 9종 `extras` 클릭 실동작 확인 완료
