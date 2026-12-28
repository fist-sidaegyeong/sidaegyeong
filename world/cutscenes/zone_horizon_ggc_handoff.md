# `zone_horizon_ggc` 원경 클릭 컷신 인계서 (`v1`)

> 본 문서는 1926년 10월 1일 단성사 네거리 3D 월드에서 서북서 원경 **조선총독부 새 청사(`zone_horizon_ggc`)**를 클릭(`trigger_event`)했을 때 재생되는 AI 재현 타임랩스 컷신 **〈그 터의 백 년〉**의 확정 스펙과 R2/Supabase 인계 규격을 정리합니다.
>
> - 팀 아키텍처(PR `#24` `public_media` · PR `#26` `r2-signer`) 및 `TEAM.md` 원칙에 따라 **MP4 바이너리 본체는 Git에 커밋하지 않고 Cloudflare R2 업로드용으로 별도 전달**합니다.

---

## 1. 핵심 식별자 & R2 인계 규격

| 항목 | 값 |
| --- | --- |
| 공통 엔티티 ID (`entity_id`) | `zone_horizon_ggc` ([world/id_registry.json](../id_registry.json) 등록 완료) |
| 미디어 ID (`media_id`) | `media_cutscene_zone_horizon_ggc_v1` |
| 미디어 유형 (`media_type`) | `cutscene` |
| R2 오브젝트 키 (`r2_key`) | `cutscene/zone_horizon_ggc.v1.mp4` |
| 버전 (`asset_version`) | `v1` |
| 접근 모드 (`access_mode`) | `public_cdn` (또는 정책상 필요 시 `signed_url`) |
| 담당 | 이준엽 (시각화팀 · Track B) |
| 전달 파일명 | `zone_horizon_ggc.v1.mp4` |

---

## 2. 확정 영상 기술 스펙 & 규칙 준수 확인

| 항목 | 실측 값 | 비고 |
| --- | --- | --- |
| 해상도 / 프레임률 | `1920 × 1080`, `30 fps` (`487 frames`) | 16:9 데스크톱 웹 최적화 |
| 재생 길이 | `16.23초` (`16.233s`) | 5개 시대 구간 타임랩스 |
| 코덱 / 픽셀 포맷 | `H.264 (High@L4.1)`, `yuv420p`, `+faststart` | 전 브라우저 즉시 스트리밍 재생 |
| 용량 / 비트레이트 | **`12.15 MiB`** (`12,737,716 bytes`, `6.28 Mbps`) | 25 MiB 상한 대비 여유 확보 |
| 오디오 트랙 | **`0개` (완전 무음, `-an`)** | `AGENTS.md` 소리 제외 규칙 준수 |
| AI 재현 고지 | 좌상단 **`AI로 재현한 영상`** 상시 배지 인코딩 완료 | `AGENTS.md` 필수 고지 준수 |
| 연도 HUD | 우측 상단 클래식 다크 스플릿플랩(`1910 → 1916..25 → 1926 → 1995 → 2026`) | 자릿수별 플립 전환 |
| SHA-256 체크섬 | `a37a2e835b4e78b21e8bd7b65ecb7481034e7284b0ded0b3108d119ede506dd8` | R2 업로드 무결성 검증용 |

### 포함 구간 (5단계 사실 기반 자막)
1. **1910년대**: 광화문과 육조거리, 조선 궁궐의 정면이 열려 있던 시절
2. **1916–1925**: 1916년, 경복궁 앞마당에 조선총독부 청사가 착공되었다
3. **1926. 10. 01.**: 1926년 10월 1일, 조선총독부 청사 완공 (단성사 〈아리랑〉 개봉 당일과 동일 시점)
4. **1995. 08. 15.**: 1995년 8월 15일, 광복 50주년 중앙 돔 철거
5. **2026**: 광화문과 월대, 흥례문이 제자리를 되찾은 오늘

---

## 3. R2 업로드 및 Supabase `public_media` 등록 예시 (배포 담당 인계)

### ① Cloudflare R2 업로드 (`Content-Type: video/mp4`)
```sh
wrangler r2 object put <R2_BUCKET>/cutscene/zone_horizon_ggc.v1.mp4 \
  --file zone_horizon_ggc.v1.mp4 \
  --content-type video/mp4
```

### ② Supabase `public.public_media` 등록 SQL (PR `#24` 스키마 기준)
```sql
INSERT INTO public.public_media (
  media_id, entity_id, source_id, media_type, r2_key,
  asset_version, access_mode, caption, credit_line, sort_order, publish_ok
) VALUES (
  'media_cutscene_zone_horizon_ggc_v1',
  'zone_horizon_ggc',
  NULL,
  'cutscene',
  'cutscene/zone_horizon_ggc.v1.mp4',
  'v1',
  'public_cdn',
  '1910년대 광화문에서 1926년 10월 1일 조선총독부 완공, 1995년 중앙 돔 철거, 2026년 복원까지 한 자리의 100년 (AI로 재현한 영상 · 무음)',
  '시대경 시각화팀 (Track B · 이준엽)',
  0,
  true
)
ON CONFLICT (media_id) DO UPDATE SET
  r2_key = EXCLUDED.r2_key,
  asset_version = EXCLUDED.asset_version,
  caption = EXCLUDED.caption,
  publish_ok = EXCLUDED.publish_ok;
```

### ③ 프론트엔드 재생 가이드 (`<video>` 모달)
- `zone_horizon_ggc__collider` 클릭(`trigger_event`) 시 모달 플레이어로 `public_media`에서 조회한 `media_type = 'cutscene'` URL을 재생합니다.
- 권장 `<video>` 속성: `autoPlay muted playsInline controls preload="metadata"`, 닫기 버튼(`×`) 및 `Esc` 키로 즉시 3D 시점으로 복귀합니다.
