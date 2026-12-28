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
- **`SUPABASE_SERVICE_READ_KEY`**: Vercel 서버 API(`GET /api/world/manifest`, `GET /api/entities/[id]`, `POST /api/chat`)의 읽기 전용 접근에 사용
- **`SUPABASE_SERVICE_INGEST_KEY`**: 팀 공용 CLI(`scripts/ingest.ts`, `scripts/revoke.ts`, PR 3)의 선별 적재·비상 철회에만 사용
- **`GEMINI_API_KEY`**, **`R2_SECRET_ACCESS_KEY`**: 서버·CLI 전용이며 브라우저 번들에 노출하지 않음 (`NEXT_PUBLIC_` 접두사 금지)

## 검증 명령
```bash
npm run typecheck
npm test
npm run build
```
