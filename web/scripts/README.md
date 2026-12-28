# Sidaegyeong Ingest & Revoke CLI (`web/scripts/`)

PR #24(`supabase/migrations/001_init_schema.sql`, `002_rls_and_rpc.sql`) 9개 테이블 스키마와 PR #8 v1.1 · PR #22(`HSO-Blueprint-3.0`) 규격에 맞춘 선별 적재·청크 분할·철회 CLI입니다.

## 안전 기본값
- 기본 모드는 `--dry-run`이며 외부 DB·R2·모델 API를 호출하지 않습니다.
- 임베딩 기본값은 `--embed-provider none`입니다. `--embed-provider gemini`는 `--apply` 및 `GEMINI_API_KEY`가 함께 주어질 때만 동작합니다.
- 권한 필드가 누락되거나 정확히 `review_status === "approved"` 및 boolean `true`가 아니면 모두 차단(fail-closed)합니다.
- `model_ok === false` 또는 `use_in_rag === false`인 자료는 청크 생성과 임베딩 호출이 모두 차단됩니다.
- `--apply`는 `SUPABASE_URL`과 `SUPABASE_SERVICE_INGEST_KEY` 환경변수만 사용합니다. `.env.local`을 자동으로 읽지 않습니다.

## 공통 ID와 출처 원번호 분리
- `source_id`: 소문자 규격 `^src_[a-z0-9_]+$` (`__` 금지, PR #24 CHECK 일치)
- `catalog_id`: 원본 아카이브 번호를 대소문자 그대로 보존 (예: `PS0100202500100000100000`)
- `chunk_id`: `chk_<source_id>_p<page>_<zone>_<part>` (자료·쪽·영역·분할 순번 기반 결정적 생성)
- `origin_type`이 `inferred_owl` 또는 `curated`인 주장에 `evidence_level: "verified_primary"`를 지정하면 거부합니다.

## 로컬 검증 실행 예시
```bash
# 1. 단위·통합 테스트
node --experimental-strip-types --test web/scripts/ingest.test.ts

# 2. 합성 데이터 dry-run
node --experimental-strip-types web/scripts/ingest.ts \
  --input web/scripts/fixtures/pilot-bundle.synthetic.json \
  --dry-run

# 3. 로컬 상태 파일 적재 및 중복 재실행 확인
node --experimental-strip-types web/scripts/ingest.ts \
  --input web/scripts/fixtures/pilot-bundle.synthetic.json \
  --local-state /tmp/sidaegyeong-local-state.json

# 4. 로컬 4단계 철회 시뮬레이션
node --experimental-strip-types web/scripts/revoke.ts \
  --source-id src_emuseum_ps0100202500100000100000 \
  --reason "local_revocation_check" \
  --local-state /tmp/sidaegyeong-local-state.json
```

## Stage 9 `WorldAdapter` JSON 변환 (`--world-adapter`)
```bash
node --experimental-strip-types web/scripts/ingest.ts \
  --input path/to/world_adapter_output.json \
  --world-adapter \
  --registry world/id_registry.json \
  --dry-run
```
- `world/id_registry.json`의 `mapping_status`(`pending_review` 등)를 보존하며 `obj_*`를 자동 확정하지 않습니다.
- 레거시 접미사(`__body`, `__roof`, `__signboard`, `__collider`, `__focus`, `__spawn`)를 v1.1(`__p_*`, `__m_*`)로 정규화합니다.
- Stage 9 원시 출력은 기본적으로 `publish_ok: false`로 변환되어 별도 승인 없이 공개되지 않습니다.

## 원격 적용 (`--apply`, 저장소 밖 전용 환경파일 + `--env-file`)
- 적재·철회 도구는 Next.js의 `web/.env.local`이나 `SUPABASE_SERVICE_READ_KEY`에 의존하지 않습니다.
- 저장소 밖 전용 파일(권장 경로: `~/.config/sidaegyeong/ingest.env`)에 `SUPABASE_URL`, `SUPABASE_SERVICE_INGEST_KEY`(신규 Secret 키 이름 예시: `sidaegyeong-ingest`, `sb_secret_...`), 필요 시 `GEMINI_API_KEY`, `GEMINI_EMBEDDING_MODEL=gemini-embedding-001`을 두고 Node의 `--env-file`로 실행합니다.
- 신규 `sb_secret_` 키는 Supabase REST `apikey` 헤더에만 단일 전달됩니다(`Authorization: Bearer`에 복제하지 않음). `sb_publishable_` 키나 빈 키는 원격 쓰기 전에 즉시 차단됩니다.
- `--apply`와 `--local-state` 또는 `--dry-run`을 동시에 지정하면 오류로 즉시 중단됩니다.

```bash
# ~/.config/sidaegyeong/ingest.env 예시 (저장소 밖에 생성, 절대 커밋 금지)
# SUPABASE_URL="https://YOUR_PROJECT_REF.supabase.co"
# SUPABASE_SERVICE_INGEST_KEY="sb_secret_..."
# GEMINI_API_KEY="YOUR_GEMINI_KEY"
# GEMINI_EMBEDDING_MODEL="gemini-embedding-001"

node --env-file="$HOME/.config/sidaegyeong/ingest.env" \
  --experimental-strip-types web/scripts/ingest.ts \
  --input <approved-bundle.json> \
  --apply
```
- 철회 시 `revoke_source_immediately` RPC 호출 후 영향받은 `entity_cards`를 재구성하며, 삭제가 필요한 `r2_keys_to_delete` 목록을 출력합니다(R2 삭제는 별도 수행).
