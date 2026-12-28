# 시대경 팀 준비

작업 하나에 브랜치 하나와 PR 하나를 쓴다. 최신 main에서 시작한다. 예를 들어 docs/world-handoff에서 인계 문서만 편집한다. 다른 사람의 브랜치나 main에 직접 쓰지 않는다. 아래 예시에서 파일명과 브랜치명을 본인 작업에 맞춘다. 작업 전 변경과 미추적 파일이 있으면 멈춘다.

```sh
git status --short
git switch main
git pull --ff-only origin main
git switch -c docs/world-handoff
# 편집 후
git add -- TEAM.md
git diff --cached --name-status
git diff --cached -- TEAM.md
git diff --cached --check
```

목록과 diff가 의도한 파일 하나와 일치할 때만 이어 간다. 실패하면 다음 줄을 실행하지 않는다.

```sh
git commit --only -m 'Document world handoff' -- TEAM.md
git log --oneline origin/main..HEAD
git diff --stat origin/main...HEAD
git push -u origin HEAD:refs/heads/docs/world-handoff
gh pr create --base main --head docs/world-handoff --title 'World handoff' --body '범위 — 월드 인계 문서 | 담당 — 작성자 | 할 일 — 노드 대응 확인 | 확인 결과 — diff 검사 통과'
```

PR 본문에 범위·담당·할 일·확인 결과를 기록하고 갱신한다. 후속 수정도 같은 브랜치에서 작업 단위로 커밋하고 `git push`한다. 기존 검사가 통과하고 충돌과 수정 요청을 해결하면 GitHub에서 바로 main에 병합한다. 다음 작업은 최신 main에서 새 브랜치로 시작한다. 배포와 D1 쓰기는 서준 담당이다. schema561/README.md의 세 파일 허용 목록은 심사용 DB 자료에 적용한다. 루트 공통 준비 파일은 별도로 검토한다.

## 개발 환경

Node.js 24와 함께 제공되는 npm을 쓴다. node -v가 v24로 시작하는지, npm -v가 출력되는지 확인한다. Workers, React, TypeScript, Vite, Three.js를 사용한다. 의존성 선언만 준비했다. 첫 담당자가 npm install --package-lock-only --ignore-scripts로 잠금 파일을 만들고 검토해 별도 PR로 공유한다. 이후 npm ci로 맞춘다. 앱 진입점이 생기면 npm run dev와 npm run build로 확인한다. 배포는 서준만 진행한다.

.env.server.example은 빈 서버 설정 예시다. 실제 값과 키, 기사, 원문, OCR, 모델 원본은 저장소 밖에 둔다.

## 월드 인계


팀 전체가 쓰는 월드 GLB 한 벌의 버전, 전달 위치, 단위·축·원점, 시작점과 이동 가능한 경로를 공유한다. 단성사 앞에서 책방 뒤로 이어지는 동선을 확인한다. 각 상호작용 노드 이름과 place_id, item_id를 대응표로 인계한다. 예를 들어 item_book_nim은 장면과 DB에서 같은 ID를 쓴다. 중복 ID와 연결이 빠진 물건을 함께 점검한다. 원본은 별도 전달한다. Workers 정적 자산은 파일 하나당 25 MiB 이하인지 확인한다.

https://nodejs.org/en/about/previous-releases
https://developers.cloudflare.com/workers/platform/limits/

## 첫 배포와 확인

서준이 기존 workers.dev 하위 도메인을 유지하고 본선에서 앱이 생긴 뒤 첫 관람 Worker를 준비한다. 빌드 결과와 진입점, 정적 파일 크기를 확인한다. wrangler.example.json은 바인딩 예시다. 실제 비공개 설정에서 PUBLIC_DB를 기존 sidaegyeong-public에만 연결한다. 빈 ID는 본인 환경에서만 지정한다. 미리보기와 운영 모두 보관 DB와 관리 토큰을 연결하지 않는다. 보관용 sidaegyeong-archive는 로그인과 팀 조회 권한을 검증한 별도 서비스에만 연결한다. 쓰기는 서준만 한다. 기존 DDL을 다시 실행하지 않는다.

첫 배포 후 실제 버전의 바인딩을 확인한다. 관람 DB에서 기존 물건 한 건의 승인 설명과 링크 순서를 읽어 화면과 대조한다. 빈 DB라면 성공한 0행과 연결 오류를 구분한다. 익명 응답에 내부 필드와 원문이 없고 보관 서비스 접근이 차단되는지 확인한다. 실패하면 공개를 멈춘다.

https://developers.cloudflare.com/d1/worker-api/
https://vite.dev/guide/
https://threejs.org/manual/en/installation.html
