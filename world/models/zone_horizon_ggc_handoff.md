# `zone_horizon_ggc` 3D 모델 인계서 (`v1`)

> 본 문서는 1926년 10월 1일 대낙성식 당일 **조선총독부 신청사(`zone_horizon_ggc`)** 3D 모델 2종(순간이동 근경 앞마당 + 사거리 원경 LOD)의 확정 스펙, 노드 규격, 보행 구획 좌표, Cloudflare R2 인계 절차를 정리합니다.
>
> - PR `#33`(`.gitignore` 3D 에셋 허용)에 따라 **GLB 바이너리 2종(`world/models/zone_horizon_ggc.v1.glb`, `world/models/zone_horizon_ggc_lod.v1.glb`)을 저장소에 직접 수록**합니다. (R2 배포 시에도 아래 명령으로 그대로 업로드 가능)

---

## 1. 산출물 2종 요약 (동일 마스터 비율 파생)

| 구분 | 근경·순간이동 앞마당 (`hero_plaza`) | 사거리 원경 실루엣 (`horizon_lod`) |
| --- | --- | --- |
| 공통 ID (`entity_id`) | `zone_horizon_ggc` | `zone_horizon_ggc` |
| 배치 ID (`placement_id`) | `zone_horizon_ggc__main` | `zone_horizon_ggc__horizon` |
| 저장소 경로 (`git_path`) | `world/models/zone_horizon_ggc.v1.glb` | `world/models/zone_horizon_ggc_lod.v1.glb` |
| R2 오브젝트 키 (`r2_key`) | `models/zone_horizon_ggc.v1.glb` | `models/zone_horizon_ggc_lod.v1.glb` |
| 용량 (Draco ON) | **`468.9 KB` (`0.458 MiB`)** | **`68.7 KB` (`0.067 MiB`)** |
| 트라이앵글 수 | `76,472 tris` *(1926 군중 55명 포함)* | `722 tris` *(규격 500~900 통과)* |
| 내장 텍스처 | 5장 (`256×256` JPEG) | 0장 (경량 단색 PBR) |
| 노드 명명 / `extras` 5종 | 10노드 전원 통과 / 5종 완비 | 6노드 전원 통과 / 5종 완비 |
| SHA-256 | `b6a34f25c160cc512fd3ad2343f365b7c3f794cbd1302e470ef6e474727347b9` | `c45f1242a4357c3d1309c653a652f60b36b61361796266806aa3afee19bea6f6` |

---

## 2. 노드 구조 및 Three.js 연동 규격

- **좌표·단위**: `1 BU = 1m`, 바닥 중앙 `(0, 0, 0)`, `Ctrl+A` 적용 완료, glTF `+Y Up` 자동 변환
- **필수 `extras` 5종** (`zone_horizon_ggc` 루트 노드에 내장):
  - `entity_id`: `"zone_horizon_ggc"`
  - `placement_id`: `"zone_horizon_ggc__main"` (근경) / `"zone_horizon_ggc__horizon"` (원경)
  - `place_id`: `"zone_horizon_ggc"`
  - `era_variant`: `"1926-10-01"`
  - `interactive`: `true`

### 근경 앞마당(`zone_horizon_ggc.v1.glb`) 노드 목록
| 노드명 | 역할 | Three.js 처리 |
| --- | --- | --- |
| `zone_horizon_ggc` | 루트 Empty (`extras` 5종 보유) | `userData.entity_id` 기준 엔티티 해석 |
| `zone_horizon_ggc__body` | 4층 화강암 본관·코린트 주랑·양측 파일론·중앙 드럼 | 클릭 레이캐스트 대상 |
| `zone_horizon_ggc__roof` | 16리브 청동 돔·쿠폴라·첨탑(`57.4m`)·동판 지붕 | 클릭 레이캐스트 대상 |
| `zone_horizon_ggc__plaza` | 자갈 앞마당·현관 계단·가로등 석주·4문주·외담장·수위실·천막·1920년대 차량/인력거 | 배경 지형·환경 |
| `zone_horizon_ggc__event_arch` | 1926-10-01 대낙성식 상록수 축하 아치·초롱·만국기 | 기본 ON (필요 시 토글 가능) |
| `zone_horizon_ggc__crowd` | 1926 복식 군중 55명 (두루마기+갓·모닝코트+실크햇·중절모·치마저고리) | 기본 ON |
| `zone_horizon_ggc__lamp_evening` | 10.1 저녁 낙성식 점등 파츠(가로등·초롱·창·돔) | **낮 `visible = false` / 저녁 `visible = true`** |
| `zone_horizon_ggc__collider` | 보행 구획 경계 벽 + 본관 클릭 프록시 | **렌더 숨김 (`visible = false`)**, 충돌/클릭용 |
| `zone_horizon_ggc__spawn` | 순간이동 착지점 (`Three.js: [0, 0, 54.5]`, 눈높이 `+1.65m`, `-Z` 본관 정면) | 순간이동 시 카메라 초기 위치 |
| `zone_horizon_ggc__focus` | 카메라 포커스 기준 (`Three.js: [0, 22, 26]`) | `inspect_object` / 시선 타깃 |

### 보행 가능 구획 (앞마당 전용)
- **Three.js 좌표 기준**: `X ∈ [-24.0, +24.0]m`, `Z ∈ [39.0, 56.0]m`, 눈높이 `Y = 1.65m`
- **2단계 인터랙션 분기 (`placement_id` 기준)**:
  1. 사거리 원경(`zone_horizon_ggc__horizon`) 클릭 → 앞마당 씬(`zone_horizon_ggc__main`)의 `__spawn`으로 순간이동
  2. 앞마당에서 본관(`__body` / `__roof` / `__collider`) 클릭 → 컷신 [`media_cutscene_zone_horizon_ggc_v1`](../cutscenes/zone_horizon_ggc_handoff.md) 재생

---

## 3. Cloudflare R2 업로드 명령 (배포 담당 인계)

```sh
wrangler r2 object put <R2_BUCKET>/models/zone_horizon_ggc.v1.glb \
  --file zone_horizon_ggc.v1.glb \
  --content-type model/gltf-binary

wrangler r2 object put <R2_BUCKET>/models/zone_horizon_ggc_lod.v1.glb \
  --file zone_horizon_ggc_lod.v1.glb \
  --content-type model/gltf-binary
```

---

## 4. 검수 결과
- Blender 5.3.0 Draco GLB 출력 및 바이너리 JSON 헤더 자동 검증 통과 (`Bad names: []`, `Missing extras: []`, `< 25 MiB` 통과)
- 로컬 Three.js (`GLTFLoader` + `DRACOLoader`) 1인칭 워크스루 뷰어에서 보행·시선·낮/저녁 점등·`entity_id` 클릭 트리거 실동작 확인 완료
