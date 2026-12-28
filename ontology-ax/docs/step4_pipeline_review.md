# Step 4 (검수 3) — 공식 9단계 독립 파이프라인 & VirtualLLMClient 아키텍처 검수 보고서

> [!IMPORTANT]
> 본 보고서는 [REFACTORING_DIRECTIVE.md](file:///Users/bae/.gemini/antigravity/scratch/historical-space-ax/REFACTORING_DIRECTIVE.md)의 **Step 4 (세 번째 검수 포인트)** 완료 산출물입니다. 검토 승인 후 **Step 5 (단성사 150×150m 집중 블라인드 평가 + `pytest` 전체 검증)**으로 진행합니다.

---

## 1. 핵심 구현 아키텍처

```mermaid
flowchart TD
    S1["Stage 1: 1차 원천 사료 인벤토리\n(local_symbolic 고정)"]
    S2["Stage 2: 개체·속성·관계 추출\n(virtual_llm 슬롯)"]
    S3["Stage 3: RDF Fact KG 확인\n(local_symbolic 고정)"]
    S4["Stage 4: OWL 2 RL 온톨로지 추론\n(local_symbolic 고정)"]
    S5["Stage 5: 공간 제약 및 후보 도출\n(local_symbolic 고정)"]
    S6["Stage 6: 일반화 및 사료 공백 추론\n(virtual_llm 슬롯)"]
    S7a["Stage 7a: 지형·도로·수로·교량\n(virtual_llm 슬롯)"]
    S7b["Stage 7b: 건축물 배치·외관·내부 구획\n(virtual_llm 슬롯)"]
    S7c["Stage 7c: 객체·ObjectState·인물·행동/동선·공간별 환경\n(virtual_llm 슬롯)"]
    S7d["Stage 7d: 7종 표준 Function 바인딩\n(virtual_llm 슬롯 · 객체 ID 확정 후 실행)"]
    S8["Stage 8: 고증·통합 검증 가드레일\n(local_symbolic 강제 잠금 · W3C SHACL)"]
    S9["Stage 9: 블루프린트 출력\n(Section 1-1 표준 트리 + GeoJSON + PR #8 WorldAdapter)"]

    S1 --> S2 --> S3 --> S4 --> S5
    S5 --> S6
    S5 --> S7a
    S6 --> S7b
    S7a --> S7b
    S7b --> S7c --> S7d --> S8
    S8 -- "위반 시 auto_remediate 피드백" --> S6
    S8 -- "PASS" --> S9
```

### 신규·개편 파일 목록

| 파일 | 역할 및 핵심 변경 |
| :--- | :--- |
| [base.py](file:///Users/bae/.gemini/antigravity/scratch/historical-space-ax/ax_nodes/base.py) | `ExecutionBackend`(`local_symbolic` \| `virtual_llm` \| `live_llm`), `STAGE_REGISTRY`(12개 실행 유닛 / 9단계), `NodeContextPacket`, `BaseStageExecutor` 정의. 가드레일 단계(1·3·4·5·8·9)는 `local_symbolic` 강제 잠금. |
| [virtual_llm.py](file:///Users/bae/.gemini/antigravity/scratch/historical-space-ax/ax_nodes/virtual_llm.py) | `VirtualLLMClient` 및 `PromptEnvelope` 도입. Stage 2·6·7a·7b·7c·7d 호출 시 KG 근거·제약·금지규칙·Pydantic JSON Schema가 포함된 감사 가능한 프롬프트 봉투를 조립·기록하고, 초기 검증은 로컬 결정론 리졸버로 실행. |
| [stages.py](file:///Users/bae/.gemini/antigravity/scratch/historical-space-ax/ax_nodes/stages.py) | 공식 9단계 독립 실행기 12종 구현 (`Stage1`~`Stage9`, `7a`/`7b`/`7c`/`7d`, Stage 8→6/7 피드백 루프 포함). |
| [schemas.py](file:///Users/bae/.gemini/antigravity/scratch/historical-space-ax/ax_nodes/schemas.py) | **Section 1-1 표준 계층 트리** (`SpaceHierarchyTree` → `HierarchicalBuildingNode` → `HierarchicalInteriorSpaceNode` → `HierarchicalObjectNode[attributes, ObjectStateSpec, provenance, functions]` / `HierarchicalActorNode[social_attributes, appearance_costume, behaviors, movement_paths]` / `HierarchicalEnvironmentTree[per_space_conditions]`) + `spec_only_boundary=True` + `world_adapter_handoff`. |
| [nodes.py](file:///Users/bae/.gemini/antigravity/scratch/historical-space-ax/ax_nodes/nodes.py) | 1급 RDF 부재(`Roof`/`Wall`/`Window`/`Entrance`/`Signboard`), `InteriorSpace`, `ObjectState`, 인물 직접 귀속 `behaviors`/`movement_paths`, **Stage 7d 7종 표준 Function 바인딩**(`show_info`, `open_source`[`publish_ok`/PII 게이트], `inspect_object`, `change_state`[`ObjectState` 연동], `show_process`, `compare`, `trigger_event`), Stage 9 `WorldAdapter` 연동. |
| [pipeline.py](file:///Users/bae/.gemini/antigravity/scratch/historical-space-ax/ax_nodes/pipeline.py) | `run_stage(stage_id, req, upstream_outputs)` 구현 — 요청한 단일 단계와 미제공 최소 선행 의존성만 토폴로지 실행(하위 단계 미실행). |
| [sparql_queries.py](file:///Users/bae/.gemini/antigravity/scratch/historical-space-ax/kg/sparql_queries.py) | JSON 블롭 조회 0%, `Alley < Road` 서브클래스 우선순위 정합, 436k 트리플 KG 대응 O(1) 트리플 인덱스 조회 + W3C SPARQL 1.1 `query_dicts()` 유지. |
| [reasoner.py](file:///Users/bae/.gemini/antigravity/scratch/historical-space-ax/ontology/reasoner.py) | 436,463 트리플 대용량 Fact KG 대응 벌크 리프 파티셔닝 OWL 2 RL 추론(+56,887 추론 트리플, ~21초). |
| [environment_reasoner.py](file:///Users/bae/.gemini/antigravity/scratch/historical-space-ax/reasoning/environment_reasoner.py) | 명시적 `hasEnvironmentCondition` + 1급 RDF 도로/골목/실내 속성·기상·전력·천문 기반 공간별 환경 조건 산출. |
| [server.py](file:///Users/bae/.gemini/antigravity/scratch/historical-space-ax/api/server.py) | `/api/v1/stages`, `/api/v1/stages/{stage_id}`(단건/부분 재연산), `/api/v1/world-handoff` 추가; `/api/v1/health` 및 `/map`에서 지명·연도 하드코딩 0%화(KG 동적 조회). |

---

## 2. 정적·기능·통합 검증 결과 ([verify_step4_pipeline.py](file:///Users/bae/.gemini/antigravity/brain/9f865e93-7c0e-4c6c-b4a0-a00d853001d7/scratch/verify_step4_pipeline.py))

| 검증 항목 | 결과 | 실측 수치 |
| :--- | :---: | :--- |
| **도메인 상수 0% 정적 감사** (`reasoning/`, `ax_nodes/`, `sparql_queries.py`, `server.py` 총 16파일) | **PASS** | 지명·연도·업종 하드코딩 **0건** (`hit_count: 0`) |
| **기본 9단계 전체 실행** (`space_id=""`, `era=""` 완전 무인자 호출) | **PASS** | KG에서 `danseongsa_150m_block`·최빈연도 `1926` 자동 식별, 12단계 순차 실행 |
| **Stage 8 가드레일 잠금** (`stage_8`에 `live_llm` 강제 요청) | **PASS** | `local_symbolic` 유지 확인 |
| **VirtualLLMClient 프롬프트 봉투 생성** | **PASS** | Stage 2·6·7a·7b·7c·7d 총 **6개** `PromptEnvelope` 기록 |
| **W3C SHACL + 고지도 정합 통합 검증** | **PASS** | `overall_passed: true`, `w3c_shacl_conforms: true`, `map_aligned_buildings: 30/30`, 위반 **0건** |
| **Section 1-1 표준 계층 트리 (`spec_only_boundary=true`)** | **PASS** | 건물 30동(내부 1동·3실), 계층 객체 7건(`ObjectState` 7/7, `change_state` 7/7), 인물 4집단(행동·동선 직접 귀속 4/4), 공간별 환경 조건 9공간 |
| **Stage 7d 7종 Function 바인딩** | **PASS** | `show_info: 7`, `open_source: 7`, `inspect_object: 7`, `change_state: 7`, `compare: 7`, `trigger_event: 7` (`show_process`는 음식/장비 객체 시 자동 활성화) |
| **독립 단일 단계 / 부분 재연산** | **PASS** | `stage_6` 단건 호출 시 1~6만 실행(7~9 미실행); `stage_5` 선행 결과 주입 시 `["stage_6_generalization_inference"]` 1단계만 실행 |
| **SHACL 네거티브 주입 + Stage 8→6/7 피드백 교정** | **PASS** | `anachronism` + `change_state_without_state` 2건 차단(`overall_passed: false`) → `auto_remediate=True` 재검증 `PASS` |
| **Stage 9 PR #8 World Adapter 변환 검증** | **PASS** | `validation.passed: true`, 에러 0건 (`places: 30`, `items: 7`, `infra: 8`, `actors: 4`, `+Z=South` Three.js & GLB 파츠 트리) |
| **FastAPI 엔드포인트 검증** | **PASS** | `/api/v1/health`, `/api/v1/stages`, `/api/v1/stages/{id}`, `/api/v1/nodes/6`, `/api/v1/world-handoff` 전부 정상 응답 |

---

## 3. 다음 단계 (Step 5) 진행 예정 항목

승인해 주시면 **Step 5**를 실행해 전체 개편을 마무리하겠습니다:
1. **단성사 150×150m 집중 블라인드 평가기 구축**: 순수 원천 Fact KG(436,463 트리플) 기반 블루프린트 출력을 `BLIND_GT`(`04_정리_문서` 4편 — 평가기 내부에서만 읽기 전용으로 참조)와 비교해 **재현율(Recall)·정밀도(Precision)·미추론 항목(Gap Analysis)** 리포트 산출.
2. **자동화 테스트 스위트(`tests/`) 전면 정비**: 도메인 상수 0% 정적 테스트, 비한국·비1920년대 합성 KG 범용성 테스트, 9단계 독립 실행·`VirtualLLMClient`·Stage 7d 7종 Function·Stage 8 SHACL 게이트·Stage 9 PR #8 `WorldAdapter` 테스트 추가 후 `pytest` 전체 실행.
3. 최종 `git diff --check` 및 결과 보고.
