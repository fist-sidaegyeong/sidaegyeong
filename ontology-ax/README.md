# Historical Space Ontology AX (HSO-AX)

시대와 지역을 바꿔도 **동일한 OWL 2 온톨로지·표준 추론기·SHACL 검증 규칙·13개 AX 연산 노드**로 역사 공간을 판단하고, 후속 3D 렌더링 공정이 바로 사용할 수 있는 **검증 완료된 결정론적 공간 블루프린트(Spatial Blueprint IR)**를 출력하는 프로토타입입니다.

## 아키텍처 (4단계 로드맵 구현)

1. **1차 — 온톨로지 코어 구축**
   - [ontology/hso_core.ttl](ontology/hso_core.ttl): W3C OWL 2 RL 프로파일 (72 클래스, 31 ObjectProperty, 61 DatatypeProperty, `owl:propertyChainAxiom`, `Transitive`/`Symmetric`/`Functional`/`inverseOf`, `AllDisjointClasses`, `AllDifferent`, 자동추론 클래스 3종, CIDOC-CRM·GeoSPARQL·OWL-Time·PROV-O·ODRL·SKOS 정렬)
   - [shacl/hso_shapes.ttl](shacl/hso_shapes.ttl): W3C SHACL Core + SHACL-SPARQL 7개 NodeShape (10종 위반 차단 검증 완료)
   - [ontology/reasoner.py](ontology/reasoner.py): 표준 OWL 2 RL 추론기(`owlrl`) 및 SHACL 검증기(`pyshacl`)
   - [visualization/visualize_ontology.py](visualization/visualize_ontology.py): Mermaid & 인터랙티브 HTML TBox 시각화
2. **2차 — 지식그래프 전환**
   - [etl/build_kg.py](etl/build_kg.py) & [etl/entity_resolution.py](etl/entity_resolution.py): RAW 사료(경성시가도, NDL 도로폭/전차 조사, 기상 관측, 결호 사료 공백, 1차 원문확인 293건, `사료DB.sqlite`) → RDF/Turtle 변환 + 이표기(`skos:altLabel`)·동일 개체(`owl:sameAs`)·동명이인(`京城` vs `鏡城`) 해결
   - [kg/sparql_queries.py](kg/sparql_queries.py): 시대·지역 비종속 W3C SPARQL 1.1 조회 계층
3. **3차 — 역사·공간 추론 고도화**
   - [reasoning/temporal_reasoner.py](reasoning/temporal_reasoner.py): Allen 시간 구간 검증 및 `EvidenceGap` vs `ConfirmedAbsence` 구분
   - [reasoning/spatial_reasoner.py](reasoning/spatial_reasoner.py): 150×150m 로컬 미터 좌표계, 보행 블록 vs 원경 랜드마크 분리, 풋프린트 충돌 및 위상 추론
   - [reasoning/epistemic_engine.py](reasoning/epistemic_engine.py): L0~L3 고증 확신 등급, 연도 의미(`DateSemantics`) 감점, 추정 표기 배지, 라이선스(`KOGL4` 3D 파생 금지)/PII 윤리 게이트
   - [reasoning/generalization_engine.py](reasoning/generalization_engine.py): 사료 공백 미상 필지 자동 디폴트 생성, 5대 전이 조건·불연속 장벽(1934 단성사/1928 명월관/1927 라디오 등), 건물 세팅별 허용 객체(요리·서적·유물) 범위 검증
4. **4차 — AX 통합 (13개 API 노드 + 블루프린트 + 범용성 검증)**
   - [ax_nodes/schemas.py](ax_nodes/schemas.py), [ax_nodes/nodes.py](ax_nodes/nodes.py), [ax_nodes/pipeline.py](ax_nodes/pipeline.py): 5단계 DAG 13개 AX API + 사용자 내부 출입 건물 지정(`enterable_building_ids`) + 미상 필지/건물 상태 오버라이드(`building_overrides`) + 건물 세팅별 요리·서적·유물 커스텀 변경(`object_overrides`) + 자가 교정 피드백 루프
   - [api/server.py](api/server.py): FastAPI REST 서버 (`/api/v1/blueprint`, `/api/v1/nodes/{1..13}`, `/api/v1/verify`, `/api/v1/sparql`)
   - [evaluation/evaluate_danseongsa.py](evaluation/evaluate_danseongsa.py) & [evaluation/evaluate_generality.py](evaluation/evaluate_generality.py): 단성사 150×150m 채점 및 본정(남촌)·한양 육의전(조선 후기) 범용성 검증

## 실행 방법

```bash
cd /Users/bae/.gemini/antigravity/scratch/historical-space-ax

# 1) 전체 테스트 실행 (OWL 2 RL, SHACL 10종 음성 테스트, 13개 API, 오버라이드, 범용성, FastAPI)
.venv/bin/pytest -v

# 2) 단성사 150×150m 평가 및 블루프린트 생성
.venv/bin/python -m evaluation.evaluate_danseongsa

# 3) 타 공간·타 시대 범용성 검증
.venv/bin/python -m evaluation.evaluate_generality

# 4) FastAPI 서버 기동 (Swagger UI: http://127.0.0.1:8000/docs)
.venv/bin/uvicorn api.server:app --reload --port 8000
```
