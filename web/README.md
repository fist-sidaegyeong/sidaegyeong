# Sidaegyeong Web (`web/`)

1926년 10월 1일 경성 단성사 네거리 3D 웹 시각화 · 사료 카드 · 하이브리드 RAG 질문 서비스입니다.

## 빠른 시작

```bash
cd web
cp .env.example .env.local
# .env.local에 팀 비공개 채널로 공유된 키를 입력 (절대 Git 커밋 금지)
npm install
npm run typecheck
npm test
npm run dev
```

## 진입 경로
- `/`: 랜딩 진입 지점 (랜딩 디자인은 별도 PR 6에서 연결)
- `/world`: 3D 월드 껍데기 진입 지점 (PR 7에서 R3F + `item_book_nim.glb` 연결)

## 환경변수 분리 원칙
- **`SUPABASE_SERVICE_READ_KEY`** (예시 키 이름: `sidaegyeong-web`, 신규 `sb_secret_` 키): Next.js/Vercel 서버 API(`GET /api/world/manifest`, `GET /api/entities/[id]`, `POST /api/chat`)에서만 사용합니다. `web/.env.local`에는 웹 변수만 둡니다.
- **`SUPABASE_SERVICE_INGEST_KEY`** (예시 키 이름: `sidaegyeong-ingest`, 신규 `sb_secret_` 키): 팀 공용 적재·철회 CLI(`web/scripts/ingest.ts`, `revoke.ts`)에서만 사용하며, 저장소 밖 전용 파일(`~/.config/sidaegyeong/ingest.env`)과 `node --env-file=...`으로 주입합니다.
- 두 키 모두 `service_role` 권한(RLS 우회)을 가지므로 웹 코드에는 쓰기 경로나 철회 RPC 호출을 두지 않습니다.
- **`GEMINI_API_KEY`**, **`R2_SECRET_ACCESS_KEY`**, **`SUPABASE_SERVICE_READ_KEY`**: 서버 전용이며 `NEXT_PUBLIC_` 변수·클라이언트 컴포넌트·응답·로그에 절대 노출하지 않습니다.

## 검증 명령
```bash
npm run typecheck
npm test
npm run build
```
