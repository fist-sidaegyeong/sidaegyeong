# `place_hanok_modest` (S4) 3D 어셋 인계서 (`v1`)

> 본 문서는 **1926-10-01 형편이 빠듯한 민가 (S4 돈의동 막다른 골목 서편 · 낡은 기와 ㄱ자 민가·석유 호롱·부뚜막 + 9종 상호작용 소품)**의 배치 기준, PBR 재질 구성, PR #8/#20 노드·메타데이터 규격, Three.js 연동 및 Cloudflare R2 업로드 절차를 정리합니다.
>
> - PR `#33`·`#34`·`#38`·`#40` 규격에 따라 `world/models/place_hanok_modest.v1.glb` 바이너리와 `.v1.json` 메타데이터를 저장소에 직접 수록했습니다.
> - 모든 치수·배치·소품은 `world/detail-plans/07_poor_house.md` 및 `world/id_registry.json`과 100% 일치합니다.

---

## 1. 산출물 요약

| 항목 | 값 |
|---|---|
| 공통 ID (`id`) | `place_hanok_modest` (독립 클릭 `item_*` 9종 PR #20 `extras` 보유) |
| 저장소 경로 (`git_path`) | `world/models/place_hanok_modest.v1.glb` |
| R2 오브젝트 키 (`r2_key`) | `models/place_hanok_modest.v1.glb` |
| 배치 좌표 (`S4`) | `center_m: [-104.0, 76.5]`, `rot_deg: +6.0°`, 필지 `12.0m × 10.5m` |
| 용량 (Draco ON) | **`304.5 KB` (`0.297 MiB`)** (25 MiB 상한 대비 1.2%) |
| 트라이앵글 / 노드 수 | `10,166 tris` / `31 nodes` (`.001` 접미사 **0건**) |
| 내장 PBR 텍스처 | `39장` (노멀맵 재질 13종, 거칠기맵 재질 13종) |
| SHA-256 | `5632e4f370af2d6e5b7cb133587ba530ea60d790b8c410ff2e1a262063450592` |

---

## 2. 구조 · 상태 전환 · 메타 노드

- **좌표·단위**: `1 BU = 1m`, 바닥 중앙 피벗 `(0, 0, 0)`, `Ctrl+A` 적용 완료, glTF `+Y Up` (돈의동 MA1 골목 방향 = Blender `+X` → Three.js `+X`).

| 노드명 | 역할 | 낮(`day`) | 저녁(`evening`) |
|---|---|---|---|
| `place_hanok_modest` | 최상위 루트 Empty (PR #20 `id`, `kind`, `title_ko`, `summary_ko`, `evidence_grade`) | 표시 | 표시 |
| `place_hanok_modest__body` | 12.0×10.5m ㄱ자 도시 민가·거친 흙벽·낮은 기와 담장·온돌방(아랫목 그을림)·부엌·굴뚝 | 표시 | 표시 |
| `place_hanok_modest__roof` | 낮고 낡은 회흑 기와 지붕·쪽대문 작은 지붕·처마 밑 서까래 (초가·토막 배제) | 표시 | 표시 |
| `place_hanok_modest__courtyard` | 맨흙 마당(잔디 0%)·디딤돌·소박한 장독대(2독)·서측 처마 밑 장작 | 표시 | 표시 |
| `place_hanok_modest__door_day` | 쪽대문 반열림·창호지 문 개방·마당 빨래 4점·댓돌 신발 1켤레 | **표시** | 숨김 |
| `place_hanok_modest__door_evening` | 쪽대문 거의 닫힘·창호지 문 닫힘(1900K 은은한 불빛)·남은 빨래 1점·가족 3인 신발 3켤레 | 숨김 | **표시** |
| `place_hanok_modest__lamp_evening` | 1900K 석유 호롱 불꽃·부뚜막 아궁이 잔불·창호 은은한 투광 (전등 0개) | 숨김 | **표시** |
| `place_hanok_modest__smoke_evening` | 서측 흙굴뚝에서 남동쪽으로 흐르는 저녁 밥 짓는 연기 | 숨김 | **표시** |
| `place_hanok_modest__collider` | 외벽 충돌 박스 (`visible = false`) | 숨김 | 숨김 |
| `place_hanok_modest__focus / __spawn` | 클릭 포커스 / 동측 MA1 골목 쪽대문 입장 스폰 Empty | 메타 | 메타 |

---

## 3. 독립 상호작용 `item_*` 대응표 (`9 / 9`)

| `id` | `placement_id` | 하위 파츠 | 위치 / 설명 |
|---|---|---|---|
| `item_dadeumi` | `item_dadeumi_01` | `__stone, __sticks` | 툇마루 서측 — 화강암 다듬잇돌·박달나무 방망이 1쌍·개어 둔 흰 광목 빨래 |
| `item_empty_kimjangdok` | `item_empty_kimjangdok_01` | `__mesh` | 남서쪽 장독대 — 10월 1일 김장 전 깨끗이 씻어 엎어 말린 빈 김장독 2개 |
| `item_muljige` | `item_muljige_01` | `__carrier, __jar` | 부엌 입구 앞 — 나무 물지게·찌그러진 석유통 물통 2개 + 갈색 큰 물독·바가지 |
| `item_rubber_straw_shoes` | `item_rubber_straw_shoes_01` | `__mesh` | 행랑마루 앞 댓돌 — 1926년 서민층 고무신과 짚신 공존 일상 |
| `item_modest_kitchen_hearth` | `item_modest_kitchen_hearth_01` | `__mesh` | 북동쪽 부엌 — 흙 부뚜막·그을음 아궁이·무쇠 가마솥 2개·나무 선반과 막사발 |
| `item_modest_oil_lamp` | `item_modest_oil_lamp_01` | `__mesh` | 안방(온돌방) 서북쪽 — 낮은 나무 등경·석유 호롱(종지)·벽면 그을음 (전등 완전 배제) |
| `item_modest_alley_well` | `item_modest_alley_well_01` | `__mesh` | 남동쪽 MA1 골목 모퉁이 — 돌우물·물 젖은 바닥석·밧줄 나무 두레박 |
| `item_modest_table_clothes` | `item_modest_table_clothes_01` | `__mesh` | 안방(온돌방) — 개다리소반·막사발 3그릇·개어 둔 무명 이불·벽걸이 흰옷 |
| `item_modest_laundry_line` | `item_modest_laundry_line_01` | `__mesh` | 중앙 맨흙마당 — 나무 기둥 2개·새끼줄 빨랫줄·버팀 장대 |

---

## 4. Cloudflare R2 업로드 명령 (배포 담당 인계)

```sh
wrangler r2 object put <R2_BUCKET>/models/place_hanok_modest.v1.glb \
  --file world/models/place_hanok_modest.v1.glb \
  --content-type model/gltf-binary
```

---

## 5. 검수 결과

- Blender 5.3.0 Draco L6 GLB 내보내기 및 PR #8 정규식 / PR #20 필수 `extras` 5종(`id`, `kind`, `title_ko`, `summary_ko`, `evidence_grade`) 전수 통과 (`0 errors`, 1926-10-01 금지 품목 0건)
- 로컬 Three.js 10-GLB 통합 월드(`world_terrain` + Tier 3 5종 + S1/S2/S4/S5)에서 돈의동 `MA1` 골목 좌우 실측 배치(`+6.0°`), 낮/저녁 전환(1900K 석유 호롱 vs 2700K 백열전등), 실내 진입 및 `item_*` 클릭 Raycast 검증 완료 (콘솔 에러 0건)
