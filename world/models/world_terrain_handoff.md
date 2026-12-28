# `world_terrain` 3D 공용 지형 인계서 (`v1`)

> 본 문서는 **1926년 10월 1일 단성사 네거리 사방 300×300m 공용 지형(`world_terrain.v1.glb`)**의 배치 기준, PBR 재질 구성, PR #8/#20 노드·메타데이터 규격, Three.js 연동 및 Cloudflare R2 업로드 절차를 정리합니다.
>
> - PR `#33`에 따라 `world/models/world_terrain.v1.glb` 바이너리를 저장소에 직접 수록했습니다.
> - 모든 좌표는 `world/layout/roads_water_1927.json` 및 `world/layout/infill_buildings_1926.json`(`E1~E3`, `MA1~MA7`)과 100% 일치합니다.

---

## 1. 산출물 요약

| 항목 | 값 |
|---|---|
| 공통 ID (`entity_id`) | `world_terrain` (하위 클릭 대상 12종 독립 `extras` 보유) |
| 저장소 경로 (`git_path`) | `world/models/world_terrain.v1.glb` |
| R2 오브젝트 키 (`r2_key`) | `models/world_terrain.v1.glb` |
| 용량 (Draco ON) | **`1233.1 KB` (`1.2 MiB`)** (25 MiB 상한 대비 4.8%) |
| 트라이앵글 / 노드 수 | `78,504 tris` / `38 nodes` (`.001` 접미사 **0건**) |
| 내장 PBR 텍스처 | `24장` (`192×192` 심리스 8종 × Albedo sRGB / Roughness / Sobel Normal Map) |
| SHA-256 | `41d72becae01d8654a89be60b56125c8104e6192bade50a908623978bfca780d` |

---

## 2. 노드 구조 및 Three.js 연동 규격

- **좌표·단위**: `1 BU = 1m`, 원점 `(0, 0, 0)` = 종로 × 돈화문로 교차점 중심, 범위 `X, Y ∈ [-150, +150]m`, `Ctrl+A` 적용 완료, glTF `+Y Up` (Three.js `+X=동, +Z=남, +Y=위` 직결).
- **필수 `extras` 5종** (`entity_id`, `placement_id`, `place_id`, `era_variant: "1926-10-01"`, `interactive`): 루트 `world_terrain` 및 아래 12개 클릭 대상 노드에 모두 내장되어 있습니다.

| 노드명 (`entity_id`) | 하위 메시 | 내용 | Three.js 처리 |
|---|---|---|---|
| `infra_road_jongno` | `__surface`, `__poles` | 종로 30.0m(차도 21.6m+보도 4.2m×2·화강석 연석) + 남쪽 관수교 대로 19.5m + 통나무 전봇대·다단 완금·사기 애자·처진 전선 | 클릭 시 `entity_id` 조회 |
| `infra_road_donhwamunro` | `__surface` | 돈화문로 21.8m(차도 14.5m + 양측 보도 3.65m×2) | 클릭 시 `entity_id` 조회 |
| `infra_track_jongno_tram` | `__setts`, `__rails`, `__overhead` | 종로 복선 강철 궤도(표준궤 1.067m×2)·화강석 깔돌·서측 교행/정류장(`-34, -0.5`, `20×6.4m`)·가공 전차선 | 클릭 시 `entity_id` 조회 |
| `infra_water_bukyeongcheon` | `__channel`, `__water`, `__trees` | 동쪽 개천 본류 6.5m + 동측 꺾임 4.5m 석축 호안·합류 수조·반투명 잔물결 수면·초가을 초록 우세 수목 | 클릭 시 `entity_id` 조회 |
| `infra_water_jongno_north_ditch` | `__channel`, `__water` | 종로 북변 배수로 2.6m(동·서 구간) 석축·수면 + 돈의동 골목 돌다리 | 클릭 시 `entity_id` 조회 |
| `infra_bridge_pajagyo` | `__deck` | 돈화문로 하부 파자교 복개 상판·낮은 화강석 난간 연석·동서 암거 입구 | 클릭 시 `entity_id` 조회 |
| `infra_alley_north_hanok` | `__surface` | 북동·북서 한옥 실선 골목(3.2m) + 막다른 세골목 `MA1~MA4`(2.6m) | 클릭 시 `entity_id` 조회 |
| `infra_alley_south_eatery` | `__surface` | 남동(책방 뒷골목 4.4m 포함)·남서 실선 골목(3.2m) + 세골목 `MA5~MA7`(2.6m) | 클릭 시 `entity_id` 조회 |
| `zone_danseongsa_lot` | `__ground` | `E3` 단성사 앞마당 진입 공지(`[7..38, 40.8..51]`) | 클릭 시 `entity_id` 조회 |
| `zone_empty_donuidong` | `__ground`, `__trees` | `E1` 돈의동 103번지 일대 흰 공지(`[-105..-65, 121..150]`) | 클릭 시 `entity_id` 조회 |
| `zone_empty_gwansudong_temple` | `__ground`, `__trees` | `E2` 관수동 사찰 경내 흰 공지(`[-99..-65, -150..-131]`) | 클릭 시 `entity_id` 조회 |
| `item_street_wood_pole` | `__body` | 종로×돈화문로 북서 코너 대표 관찰용 나무 전봇대(타르 하단·발판·3단 완금·사기 애자 12개·주상변압기·전등 브래킷) | `show_info` / `open_source` |
| `world_terrain__lamp_evening` | — | 네거리 주요 전봇대 소수 백열 가로등 발광구(1926년 절제 배치) | **낮 `visible=false` / 저녁 `visible=true`** |
| `world_terrain__collider` | — | 300×300m 보행 레이캐스트용 단순 평면 | **렌더 숨김(`visible=false`)** |
| `world_terrain__spawn` / `__focus` | — | 네거리 남측 보행 시작점(Three.js `[0, 0, 16]`) / 시선 기준점 | 초기 카메라 기준 |

---

## 3. 1926-10-01 고증 & PBR 적용 요약

- **고증 배제 준수**: 아스팔트·보도블록 0건, 콘크리트 전봇대 0건, 1930년형 전차(363·381호) 0건, 현대 가로등 열식 0건, 붉은 단풍 절정 0건(10월 8일 첫서리 이전 초록 90% + 끝만 약간 노란 초가을).
- **비포장 노면 질감**: 전날(`1926-09-30`) 강수 `39.5mm` 뒤 맑은 초가을 오후(`秋晴`)를 반영해 마른 흙(`Roughness 0.94`)과 그늘 습기 얼룩(`0.55`)·바퀴 자국(`0.78`)을 픽셀별 거칠기 맵과 Sobel 노멀맵으로 구현했습니다.

---

## 4. Cloudflare R2 업로드 명령 (배포 담당 인계)

```sh
wrangler r2 object put <R2_BUCKET>/models/world_terrain.v1.glb \
  --file world/models/world_terrain.v1.glb \
  --content-type model/gltf-binary
```

---

## 5. 검수 결과

- Blender 5.3.0 Draco GLB 내보내기 및 바이너리 JSON 헤더 전수 검증 통과 (`Bad names: []`, `Missing extras: []`, `normalTexture` 8종, `metallicRoughnessTexture` 8종, `< 25 MiB`)
- 로컬 Three.js (`GLTFLoader` + `DRACOLoader` + `ACESFilmicToneMapping` + `RoomEnvironment`) 워크스루 뷰어에서 보행·자유비행·낮/저녁 전환·`entity_id` 클릭 레이캐스트 실동작 확인 완료
