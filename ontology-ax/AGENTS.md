---
description: Per-turn GitHub sync directive and Model Purity guardrails for ontology-ax (historical-space-ax)
---

# `ontology-ax` 작업 지침 (Workspace Rules)

## 1. 매 작업 턴 종료 시 GitHub 자동 반영 (필수)

- 코드, 온톨로지, SHACL, Fact KG, 평가 스크립트, 테스트, 문서 등 **파일 변경이 발생한 모든 작업 턴이 끝날 때마다**, 사용자에게 응답하기 전에 변경분을 GitHub 저장소에 커밋·푸시한다.
  - **대상 저장소**: `fist-sidaegyeong/sidaegyeong` (하위 디렉터리: `ontology-ax/`)
  - **대상 브랜치**: 현재 활성 피처 브랜치 (기본: `feat/ontology-ax-v2-engine`, PR #15). **`main` 브랜치에는 절대 직접 푸시하지 않는다.**
  - **보고 형식**: 응답 말미에 반영된 **브랜치명, 커밋 SHA, 변경 파일 수, PR URL**을 함께 남긴다.
- 변경 사항이 없는 단순 질의응답·조사 턴에서는 불필요한 빈 커밋을 만들지 않는다.

### 푸시 방법 (인증 환경)
- 로컬 `git` 자격 증명이 없는 환경에서는 연결된 GitHub 플러그인 CLI(`.../plugins/github/skills/github/scripts/gh api`)를 직접 호출하여 반영한다.
  - 단일 파일 수정: `PUT repos/fist-sidaegyeong/sidaegyeong/contents/ontology-ax/<path>`
  - 다중 파일 추가·수정·삭제: Git Data API (`git/blobs` → `git/trees` → `git/commits` → `PATCH git/refs/heads/<branch>`)
- `GH_TOKEN` 출력·로깅 금지.

## 2. 커밋 전 필수 가드레일

- **Zero Leakage**: `04_정리_문서`, `1927_경성시가도_팀_장소표시`, 레거시 누출 KG(`canonical_kg.ttl`, `unified_kg.ttl`, `etl_summary.json`), 원천 저작권 이미지/원본 데이터는 절대 커밋하지 않는다.
- **Model Purity (도메인 상수 0%)**: `reasoning/`, `ax_nodes/`, `kg/sparql_queries.py`, `api/server.py`에 특정 지명·연도·업종·고유명사 하드코딩을 넣지 않는다.
- **검증 우선**: 핵심 엔진/스키마/ETL 변경 시 관련 검증 스크립트 또는 `pytest` 통과를 확인한 뒤 푸시한다.
