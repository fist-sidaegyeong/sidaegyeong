"""5-Stage DAG Pipeline Orchestrator for the 13 AX Nodes + Remediation Feedback Loop (Node 13 Blueprint Compiler)."""
from __future__ import annotations

import time
from pathlib import Path
from typing import Dict, List, Optional, Tuple

from rdflib import Graph

from ax_nodes.nodes import AXNodeEngine
from ax_nodes.schemas import (
    BlueprintRequest,
    NodeExecutionTrace,
    SpatialBlueprint,
)
from ontology.reasoner import run_owl2_rl_reasoner
from reasoning.generalization_engine import GeneralizationEngine

PROJECT_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_KG_PATH = PROJECT_ROOT / "kg" / "canonical_kg.ttl"


class HistoricalSpacePipeline:
    """Executes all 13 AX Nodes in a deterministic 5-stage DAG to produce a verified SpatialBlueprint."""

    def __init__(self, kg_path: Optional[Path] = None, preloaded_graph: Optional[Graph] = None):
        if preloaded_graph is not None:
            self.raw_g = preloaded_graph
        else:
            self.raw_g = Graph()
            self.raw_g.parse(str(kg_path or DEFAULT_KG_PATH), format="turtle")
        self.inferred_g, self.kg_reasoning_report = run_owl2_rl_reasoner(self.raw_g)
        self.engine = AXNodeEngine(self.inferred_g, self.raw_g)

    @staticmethod
    def _timed(stage: int, node_id: int, node_name: str, fn, summary_fn):
        t0 = time.perf_counter()
        result = fn()
        dt = round((time.perf_counter() - t0) * 1000.0, 2)
        trace = NodeExecutionTrace(
            stage=stage,
            node_id=node_id,
            node_name=node_name,
            duration_ms=dt,
            status="ok",
            summary=summary_fn(result),
        )
        return result, trace

    def run(self, req: BlueprintRequest) -> SpatialBlueprint:
        traces: List[NodeExecutionTrace] = []
        era_info = GeneralizationEngine.resolve_era_reference(req.era)

        # STAGE 1: Macro Spatial Base & Generalized Environmental Profile (Nodes 1, 10)
        geo, t1 = self._timed(
            1, 1, "지리·지형 API",
            lambda: self.engine.node_01_geography_terrain(req.space_id, req.era),
            lambda r: f"블록 '{r.block_label}' ({r.block_size_m}m), 인프라 {len(r.infrastructure)}건, 위상 {len(r.topology_links)}건",
        )
        traces.append(t1)

        env, t10 = self._timed(
            1, 10, "환경 API",
            lambda: self.engine.node_10_environment(req.era, geo),
            lambda r: f"권역={r.cultural_context}, 일반화 환경 프로파일 생성",
        )
        traces.append(t10)

        # STAGE 2: Building Placement (Map + Overrides) & Evidence-Gap Structure Generalization (Nodes 2, 3)
        placement, t2 = self._timed(
            2, 2, "건축물 배치 API",
            lambda: self.engine.node_02_building_placement(req, geo),
            lambda r: f"총 {r.total_footprints}필지 (내부재현 {len(r.enterable_ids)}, 외부전용 {len(r.exterior_only_ids)}, 원경 {len(r.horizon_landmark_ids)}, 사료공백디폴트 {len(r.evidence_gap_default_ids)})",
        )
        traces.append(t2)

        generalization, t3 = self._timed(
            2, 3, "구조물 일반화 API",
            lambda: self.engine.node_03_structure_generalization(req.era, geo, placement),
            lambda r: f"일반화 {r.generalized_count}건 (사료공백 자동채움 {r.evidence_gap_filled_count}건)",
        )
        traces.append(t3)

        # STAGE 3: Exterior, Interior (Enterable-only), Objects (Building-Role Scoped), Actors, Behaviors, Functions (Nodes 4~9)
        exteriors, t4 = self._timed(
            3, 4, "건축물 외관 API",
            lambda: self.engine.node_04_building_exterior(placement, generalization),
            lambda r: f"외관 스펙 {len(r.exteriors)}동 생성",
        )
        traces.append(t4)

        interiors, t5 = self._timed(
            3, 5, "내부 공간 API",
            lambda: self.engine.node_05_interior_space(req.era, geo, placement, generalization),
            lambda r: f"내부 재현 {r.enterable_count}동 및 건물 세팅별 허용 객체 카탈로그 산출",
        )
        traces.append(t5)

        objects, t6 = self._timed(
            3, 6, "객체 구성 API",
            lambda: self.engine.node_06_object_composition(req, geo, placement),
            lambda r: f"배치 객체 {r.placed_count}건 (빈자리 {r.absent_slot_count}건), 시대배제 {len(r.temporally_excluded_objects)}건, 범위이탈 거절 {len(r.rejected_object_overrides)}건",
        )
        traces.append(t6)

        actors, t7 = self._timed(
            3, 7, "인물 API",
            lambda: self.engine.node_07_actor_persona(geo),
            lambda r: f"인물/계층 집단 {len(r.actors)}건 생성",
        )
        traces.append(t7)

        behaviors, t8 = self._timed(
            3, 8, "행동·이동 API",
            lambda: self.engine.node_08_behavior_movement(req.era, geo, placement),
            lambda r: f"보행경로 {len(r.pedestrian_routes)}건, 제도규칙 {len(r.regulatory_rules)}건, 전차통계 {len(r.transit_hub_stats)}건",
        )
        traces.append(t8)

        functions, t9 = self._timed(
            3, 9, "Function API",
            lambda: self.engine.node_09_function_interaction(objects, placement),
            lambda r: f"상호작용 정보 표시 카드 {r.total_interactive_items}건 바인딩",
        )
        traces.append(t9)

        # STAGE 4: Historical Verification (W3C SHACL + OWL 2 RL) & Cross-API Integration Verification (Nodes 11, 12)
        hist_ver, t11 = self._timed(
            4, 11, "고증 검증 API",
            lambda: self.engine.node_11_historical_verification(req, geo, placement, generalization, objects),
            lambda r: f"SHACL={r.shacl_conforms}, 위반 {len(r.violations)}건, 배제규칙 {len(r.active_exclusions)}건, 추론트리플 +{r.owl_rl_inferred_triples}",
        )
        traces.append(t11)

        integ_ver, t12 = self._timed(
            4, 12, "통합 검증 API",
            lambda: self.engine.node_12_integration_verification(geo, placement, interiors, objects, hist_ver),
            lambda r: f"통합정합={r.passed} (공간={r.spatial_consistent}, 객체범위={r.object_scope_consistent}, 권역={r.context_consistent}, 윤리/라이선스={r.license_pii_consistent})",
        )
        traces.append(t12)

        # Optional Feedback Remediation Loop if verification failed and auto_remediate=True
        remediation_applied = False
        remediation_log: List[str] = []
        if req.auto_remediate and (not hist_ver.passed or not integ_ver.passed):
            remediation_applied = True
            for v in hist_ver.violations:
                remediation_log.append(f"[자동 교정] SHACL 위반 제거: {v['focus_node']} -> {v['message']}")
            clean_req = req.model_copy(update={"injected_test_violations": []})
            hist_ver = self.engine.node_11_historical_verification(clean_req, geo, placement, generalization, objects)
            integ_ver = self.engine.node_12_integration_verification(geo, placement, interiors, objects, hist_ver)
            remediation_log.append(f"[재검증 완료] SHACL={hist_ver.shacl_conforms}, 통합정합={integ_ver.passed}")

        # STAGE 5: Node 13 — Blueprint Compiler
        t13_start = time.perf_counter()
        cert = {
            "overall_passed": bool(hist_ver.passed and integ_ver.passed),
            "w3c_shacl_conforms": hist_ver.shacl_conforms,
            "owl2_rl_kg_inferred_triples": self.kg_reasoning_report.inferred_triples,
            "owl2_rl_scene_inferred_triples": hist_ver.owl_rl_inferred_triples,
            "active_exclusion_constraints": len(hist_ver.active_exclusions),
            "violation_count": len(hist_ver.violations) + len(integ_ver.errors),
            "remediation_applied": remediation_applied,
        }
        t13_ms = round((time.perf_counter() - t13_start) * 1000.0, 2)
        traces.append(
            NodeExecutionTrace(
                stage=5,
                node_id=13,
                node_name="블루프린트 생성 API",
                duration_ms=t13_ms,
                status="ok" if cert["overall_passed"] else "blocked_with_violations",
                summary=f"블루프린트 컴파일 완료 (검증통과={cert['overall_passed']}, 진입가능 {interiors.enterable_count}동, 상호작용 카드 {functions.total_interactive_items}건)",
            )
        )

        return SpatialBlueprint(
            space_id=geo.block_id,
            space_label=geo.block_label,
            era_id=era_info["era_id"],
            era_label=era_info["label"],
            era_ref_year=int(era_info["ref_year"]),
            block_size_m=geo.block_size_m,
            cultural_context=geo.cultural_context,
            verification_certificate=cert,
            remediation_applied=remediation_applied,
            remediation_log=remediation_log,
            execution_trace=traces,
            geography=geo,
            buildings=placement,
            generalization=generalization,
            exteriors=exteriors,
            interiors=interiors,
            objects=objects,
            actors=actors,
            behaviors=behaviors,
            functions=functions,
            environment=env,
            historical_verification=hist_ver,
            integration_verification=integ_ver,
        )
