# 1926-10-01 Tier 3 배경·원경 패키지 3D 인계서 (`world_bg_ne/nw/se/sw` + `world_horizon` v1)

- **담당:** 시각화팀 Track B (이준엽 / `J00nyeob`)
- **기준 배치도:** `world/layout/infill_buildings_1926.json` (`0.0 m²` 겹침 검증 168동) · `world/detail-plans/14_background_modules.md`
- **좌표·스케일:** `1 BU = 1m`, Blender `+X=동, +Y=북, +Z=위` → glTF `+Y Up` (Three.js `+X=동, +Z=남, +Y=위`), 모든 파일 원점 `[0, 0, 0]` 기준 `world_terrain.v1.glb`와 자동 정합.

## 1. 포함 파일 및 용량 요약 (총 5종 GLB · Draco ON · 전체 3.5 MiB 미만)

| 파일 (Git 경로) | 포함 내용 | 용량 | 노드 수 | 포함 엔티티 (`PR #20 extras`) | SHA-256 (앞 12자리) |
|---|---|---:|---:|---|---|
| `world/models/world_bg_ne.v1.glb` | `world_bg_ne` + `world_bg_ne.v1.json` | 0.74 MiB (776,028 B) | 8 | `world_bg_ne` | `d3aae6ff1094` |
| `world/models/world_bg_nw.v1.glb` | `world_bg_nw` + `world_bg_nw.v1.json` | 0.64 MiB (668,260 B) | 12 | `world_bg_nw, zone_empty_donuidong` | `f73c3466b7fe` |
| `world/models/world_bg_se.v1.glb` | `world_bg_se` + `world_bg_se.v1.json` | 0.73 MiB (764,436 B) | 8 | `world_bg_se` | `61cab3f85335` |
| `world/models/world_bg_sw.v1.glb` | `world_bg_sw` + `world_bg_sw.v1.json` | 0.76 MiB (796,720 B) | 12 | `world_bg_sw, zone_empty_gwansudong_temple` | `854b574ea4b7` |
| `world/models/world_horizon.v1.glb` | `world_horizon` + `world_horizon.v1.json` | 0.65 MiB (680,520 B) | 8 | `world_horizon, zone_horizon_donhwamun` | `e19e6a0d072f` |

## 2. 주·야간(낮 / 19:30 저녁) 전환 규칙 (Three.js / R3F)
- **낮(오후) 기본 상태:**
  - `*_shutter_day` (`__shops_shutter_day`): `visible = true`
  - `*_shutter_evening` (`__shops_shutter_evening`), `*__lamp_evening`: `visible = false`
- **저녁(19:30) 전환 상태:**
  - `*_shutter_day`: `visible = false`
  - `*_shutter_evening`, `*__lamp_evening`: `visible = true` (한옥 창호지 약 46% 비균일 호롱/백열 2단 점등 + 상가 야간 덧문·내부 광원)
- **충돌체:** `*__collider` 노드는 렌더 시 `visible = false` 처리하고 클릭/보행 충돌에만 사용.

## 3. 조선총독부(`zone_horizon_ggc`) 연동 규격 (중복 방지)
- `world_horizon.v1.glb`에는 **돈화문(`zone_horizon_donhwamun`) + 360° 초가을 산능선 + 외곽 기와 스커트(461동)**만 포함됩니다.
- 조선총독부 원경 실루엣은 **PR #32에서 머지된 독립 에셋** `world/models/zone_horizon_ggc_lod.v1.glb` (`placement_id: zone_horizon_ggc__horizon`, `[-1320, 420, 0]`)를 그대로 로드하고, 클릭 시 근경 앞마당 `world/models/zone_horizon_ggc.v1.glb` (`zone_horizon_ggc__main`, `__spawn`)로 씬 전환합니다.

## 4. 1926-10-01 고증 체크리스트
- 초가집/토막 0동 (140동 전원 한식 기와지붕, 3단 명도 변화)
- 마당 잔디 0건 (전원 맨흙 마당 + 기와 담장 + 대문 + 댓돌 + 장독대/굴뚝)
- 무명 상가 28동 임의 상호명 0건 (흐릿한 무명 간판만 배치)
- 보존 공지 `E1` (`zone_empty_donuidong`), `E2` (`zone_empty_gwansudong_temple`) 건물/법당/불상 0건 (`E2` 담장은 `#31 국일관` 완전 회피)
- 단풍 절정 붉은 산 0건 (초가을 소나무 녹색 + 대기 원근감)
