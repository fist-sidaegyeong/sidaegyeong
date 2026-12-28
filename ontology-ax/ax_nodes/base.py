"""Common Stage Execution Architecture for the 9-Stage HSO-AX Forward Pipeline.

Provides:
- ExecutionBackend modes: local_symbolic | virtual_llm | live_llm
- Official 9-Stage Registry (Stages 1..9 with 7a/7b/7c/7d sub-stages)
- NodeContextPacket for true independent single-stage / partial recomputation
- BaseStageExecutor abstract interface
"""
from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass, field
import os
from typing import Any, Dict, List, Literal, Optional, Sequence, Tuple

ExecutionBackend = Literal["local_symbolic", "virtual_llm", "live_llm"]


@dataclass(frozen=True)
class StageSpec:
    stage_id: str
    stage_number: int
    substage: Optional[str]
    name: str
    default_backend: ExecutionBackend
    allowed_backends: Tuple[ExecutionBackend, ...]
    depends_on: Tuple[str, ...]
    description: str


STAGE_REGISTRY: Dict[str, StageSpec] = {
    "stage_1_raw_sources": StageSpec(
        stage_id="stage_1_raw_sources",
        stage_number=1,
        substage=None,
        name="1차 원천 사료 인벤토리 확인",
        default_backend="local_symbolic",
        allowed_backends=("local_symbolic",),
        depends_on=(),
        description="Fact KG에 적재된 1차 원천 사료(지도·통계·유물·문헌·기상) 인벤토리와 권리·PII 메타 요약",
    ),
    "stage_2_entity_extraction": StageSpec(
        stage_id="stage_2_entity_extraction",
        stage_number=2,
        substage=None,
        name="개체·속성·관계 추출",
        default_backend="virtual_llm",
        allowed_backends=("local_symbolic", "virtual_llm", "live_llm"),
        depends_on=("stage_1_raw_sources",),
        description="원천 사료에서 공간·건축물·객체·인물·사건·상태 개체 및 관계를 추출(가상 LLM 슬롯 / 초기 로컬 파서)",
    ),
    "stage_3_kg_construction": StageSpec(
        stage_id="stage_3_kg_construction",
        stage_number=3,
        substage=None,
        name="RDF Fact 지식그래프 구축 확인",
        default_backend="local_symbolic",
        allowed_backends=("local_symbolic",),
        depends_on=("stage_2_entity_extraction",),
        description="1급 RDF 트리플 정규화·출처/라이선스 부착 및 0-JSON-blob Fact KG 상태 검증",
    ),
    "stage_4_owl_inference": StageSpec(
        stage_id="stage_4_owl_inference",
        stage_number=4,
        substage=None,
        name="OWL 2 RL 온톨로지 관계 추론",
        default_backend="local_symbolic",
        allowed_backends=("local_symbolic",),
        depends_on=("stage_3_kg_construction",),
        description="spatiallyContains 이행성, 불연속 장벽, 추정 표기 의무 등 OWL 2 RL 연역 추론",
    ),
    "stage_5_spatial_constraints": StageSpec(
        stage_id="stage_5_spatial_constraints",
        stage_number=5,
        substage=None,
        name="공간 제약 및 후보 집합 도출",
        default_backend="local_symbolic",
        allowed_backends=("local_symbolic",),
        depends_on=("stage_4_owl_inference",),
        description="대상 블록·시점 기준 시간 필터, 배제 규칙, 불연속 장벽, 사료 공백, 허용 객체 카탈로그 산출",
    ),
    "stage_6_generalization_inference": StageSpec(
        stage_id="stage_6_generalization_inference",
        stage_number=6,
        substage=None,
        name="일반화 및 사료 공백 추론",
        default_backend="virtual_llm",
        allowed_backends=("local_symbolic", "virtual_llm", "live_llm"),
        depends_on=("stage_5_spatial_constraints",),
        description="KG 동시대 비교 사례 및 정량 통계 SPARQL 집계를 통한 공백 필지 변이 범위 [min, typical, max] 추론",
    ),
    "stage_7a_terrain_infra": StageSpec(
        stage_id="stage_7a_terrain_infra",
        stage_number=7,
        substage="7a",
        name="배치 결정 — 지형·도로·수로·교량",
        default_backend="virtual_llm",
        allowed_backends=("local_symbolic", "virtual_llm", "live_llm"),
        depends_on=("stage_5_spatial_constraints",),
        description="고지도 정합 기반 블록 좌표계, 도로·골목·수로·교량·궤도 및 위상 연결 합성",
    ),
    "stage_7b_buildings_interiors": StageSpec(
        stage_id="stage_7b_buildings_interiors",
        stage_number=7,
        substage="7b",
        name="배치 결정 — 건축물 배치·외관·내부 구획",
        default_backend="virtual_llm",
        allowed_backends=("local_symbolic", "virtual_llm", "live_llm"),
        depends_on=("stage_6_generalization_inference", "stage_7a_terrain_infra"),
        description="건축물 풋프린트, 1급 RDF 외관 부재(지붕·벽·창·출입구·간판), 내부 진입 건물 InteriorSpace 구획 합성",
    ),
    "stage_7c_objects_actors_env": StageSpec(
        stage_id="stage_7c_objects_actors_env",
        stage_number=7,
        substage="7c",
        name="배치 결정 — 객체·상태·인물·행동/이동·환경",
        default_backend="virtual_llm",
        allowed_backends=("local_symbolic", "virtual_llm", "live_llm"),
        depends_on=("stage_7b_buildings_interiors",),
        description="내부 공간 귀속 객체 + ObjectState 상태 명세, 인물 + 직접 귀속 행동/이동 경로, 공간별 환경 조건 합성",
    ),
    "stage_7d_function_binding": StageSpec(
        stage_id="stage_7d_function_binding",
        stage_number=7,
        substage="7d",
        name="배치 결정 — 7종 Function 바인딩",
        default_backend="virtual_llm",
        allowed_backends=("local_symbolic", "virtual_llm", "live_llm"),
        depends_on=("stage_7c_objects_actors_env",),
        description="내부 공간·객체 확정 후 object_id 기준 7종 표준 InteractionFunctionType 바인딩 (publish_ok/PII·ObjectState 게이트 연동)",
    ),
    "stage_8_historical_verification": StageSpec(
        stage_id="stage_8_historical_verification",
        stage_number=8,
        substage=None,
        name="고증 및 통합 검증 (SHACL 가드레일)",
        default_backend="local_symbolic",
        allowed_backends=("local_symbolic",),
        depends_on=("stage_7d_function_binding",),
        description="W3C SHACL + OWL 2 RL + 고지도 정합 + 객체/상태/권리/PII 통합 검증 및 위반 시 Stage 6/7 피드백 재연산",
    ),
    "stage_9_blueprint_output": StageSpec(
        stage_id="stage_9_blueprint_output",
        stage_number=9,
        substage=None,
        name="블루프린트 출력 (표준 계층 IR + GeoJSON + World Adapter)",
        default_backend="local_symbolic",
        allowed_backends=("local_symbolic",),
        depends_on=("stage_8_historical_verification",),
        description="Section 1-1 표준 계층 트리(명세 전용 경계), RFC 7946 GeoJSON, PR #8 팀 공통 ID/GLB World Adapter 변환 출력",
    ),
}

ORDERED_STAGE_IDS: Tuple[str, ...] = (
    "stage_1_raw_sources",
    "stage_2_entity_extraction",
    "stage_3_kg_construction",
    "stage_4_owl_inference",
    "stage_5_spatial_constraints",
    "stage_6_generalization_inference",
    "stage_7a_terrain_infra",
    "stage_7b_buildings_interiors",
    "stage_7c_objects_actors_env",
    "stage_7d_function_binding",
    "stage_8_historical_verification",
    "stage_9_blueprint_output",
)


@dataclass
class NodeContextPacket:
    """Mutable shared context for executing one or more stages in the 9-stage pipeline."""

    request: Any
    era_info: Dict[str, Any] = field(default_factory=dict)
    block_id: str = ""
    block_uri: str = ""
    backend_overrides: Dict[str, ExecutionBackend] = field(default_factory=dict)
    default_llm_backend: Optional[ExecutionBackend] = None
    stage_outputs: Dict[str, Any] = field(default_factory=dict)
    stage_traces: List[Any] = field(default_factory=list)
    prompt_envelopes: List[Dict[str, Any]] = field(default_factory=list)
    remediation_applied: bool = False
    remediation_log: List[str] = field(default_factory=list)
    remediation_directives: Dict[str, Any] = field(default_factory=dict)

    def resolve_backend(self, stage_id: str) -> ExecutionBackend:
        spec = STAGE_REGISTRY[stage_id]
        if stage_id in self.backend_overrides:
            requested = self.backend_overrides[stage_id]
        else:
            env_default = (self.default_llm_backend or os.environ.get("HSO_DEFAULT_LLM_BACKEND", "")).strip()
            if env_default in ("local_symbolic", "virtual_llm", "live_llm") and spec.default_backend != "local_symbolic":
                requested = env_default  # type: ignore[assignment]
            else:
                requested = spec.default_backend
        if requested not in spec.allowed_backends:
            # Guardrail stages (1, 3, 4, 5, 8, 9) are hard-locked to local_symbolic
            return spec.default_backend
        return requested

    def has_output(self, stage_id: str) -> bool:
        return stage_id in self.stage_outputs

    def get_output(self, stage_id: str) -> Any:
        if stage_id not in self.stage_outputs:
            raise KeyError(f"Required upstream stage '{stage_id}' output is missing from NodeContextPacket.")
        return self.stage_outputs[stage_id]


class BaseStageExecutor(ABC):
    """Abstract base executor for an independently runnable HSO-AX pipeline stage."""

    stage_id: str

    @property
    def spec(self) -> StageSpec:
        return STAGE_REGISTRY[self.stage_id]

    @abstractmethod
    def execute(self, ctx: NodeContextPacket, backend: ExecutionBackend) -> Tuple[Any, str]:
        """Run this stage and return (stage_payload, human_readable_summary)."""
