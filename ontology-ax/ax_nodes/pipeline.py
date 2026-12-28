"""Official 9-Stage Forward Pipeline Orchestrator with Independent Single-Stage Execution & VirtualLLMClient.

Supports:
- Full 9-stage run (`run(req)`) producing a verified Section 1-1 Hierarchical SpatialBlueprint + PR #8 World Handoff
- True independent single-stage / partial recomputation (`run_stage(stage_id, req, upstream_outputs=None)`),
  computing ONLY missing upstream dependencies without executing downstream stages
- Per-stage backend configuration (`local_symbolic` | `virtual_llm` | `live_llm`), with guardrail stages
  (3, 4, 5, 8, 9) hard-locked to `local_symbolic`
"""
from __future__ import annotations

import time
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Set

from rdflib import Graph

from ax_nodes.base import (
    BaseStageExecutor,
    ExecutionBackend,
    NodeContextPacket,
    ORDERED_STAGE_IDS,
    STAGE_REGISTRY,
)
from ax_nodes.nodes import AXNodeEngine
from ax_nodes.schemas import (
    BlueprintRequest,
    NodeExecutionTrace,
    SpatialBlueprint,
    StageExecutionRecord,
)
from ax_nodes.stages import (
    Stage1RawSourcesExecutor,
    Stage2EntityExtractionExecutor,
    Stage3KGConstructionExecutor,
    Stage4OWLInferenceExecutor,
    Stage5SpatialConstraintsExecutor,
    Stage6GeneralizationExecutor,
    Stage7aTerrainInfraExecutor,
    Stage7bBuildingsInteriorsExecutor,
    Stage7cObjectsActorsEnvExecutor,
    Stage7dFunctionBindingExecutor,
    Stage8VerificationExecutor,
    Stage9BlueprintOutputExecutor,
)
from ax_nodes.gemini_provider import GeminiLiveProvider
from ax_nodes.virtual_llm import PromptEnvelope, VirtualLLMClient
from ontology.reasoner import run_owl2_rl_reasoner

PROJECT_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_KG_PATH = PROJECT_ROOT / "kg" / "fact_kg_unified.ttl"


class HistoricalSpacePipeline:
    """Orchestrates the 9-stage HSO-AX forward pipeline with independent stage execution."""

    def __init__(
        self,
        kg_path: Optional[Path] = None,
        preloaded_graph: Optional[Graph] = None,
        live_llm_provider: Optional[Callable[[PromptEnvelope], Any]] = None,
        gemini_provider: Optional[GeminiLiveProvider] = None,
    ):
        if preloaded_graph is not None:
            self.raw_g = preloaded_graph
        else:
            self.raw_g = Graph()
            self.raw_g.parse(str(kg_path or DEFAULT_KG_PATH), format="turtle")

        self.inferred_g, self.kg_reasoning_report = run_owl2_rl_reasoner(self.raw_g)
        self.engine = AXNodeEngine(self.inferred_g, self.raw_g)
        self.llm_client = VirtualLLMClient(
            live_provider_fn=live_llm_provider,
            gemini_provider=gemini_provider,
        )

        self.executors: Dict[str, BaseStageExecutor] = {
            "stage_1_raw_sources": Stage1RawSourcesExecutor(self.engine),
            "stage_2_entity_extraction": Stage2EntityExtractionExecutor(self.engine, self.llm_client),
            "stage_3_kg_construction": Stage3KGConstructionExecutor(self.engine),
            "stage_4_owl_inference": Stage4OWLInferenceExecutor(self.engine, self.kg_reasoning_report),
            "stage_5_spatial_constraints": Stage5SpatialConstraintsExecutor(self.engine),
            "stage_6_generalization_inference": Stage6GeneralizationExecutor(self.engine, self.llm_client),
            "stage_7a_terrain_infra": Stage7aTerrainInfraExecutor(self.engine, self.llm_client),
            "stage_7b_buildings_interiors": Stage7bBuildingsInteriorsExecutor(self.engine, self.llm_client),
            "stage_7c_objects_actors_env": Stage7cObjectsActorsEnvExecutor(self.engine, self.llm_client),
            "stage_7d_function_binding": Stage7dFunctionBindingExecutor(self.engine, self.llm_client),
            "stage_8_historical_verification": Stage8VerificationExecutor(self.engine),
            "stage_9_blueprint_output": Stage9BlueprintOutputExecutor(self.engine, self.kg_reasoning_report),
        }

    def list_stages(self) -> List[Dict[str, Any]]:
        return [
            {
                "stage_id": sid,
                "stage_number": STAGE_REGISTRY[sid].stage_number,
                "substage": STAGE_REGISTRY[sid].substage,
                "name": STAGE_REGISTRY[sid].name,
                "default_backend": STAGE_REGISTRY[sid].default_backend,
                "allowed_backends": list(STAGE_REGISTRY[sid].allowed_backends),
                "depends_on": list(STAGE_REGISTRY[sid].depends_on),
                "description": STAGE_REGISTRY[sid].description,
            }
            for sid in ORDERED_STAGE_IDS
        ]

    def _resolve_minimal_plan(self, target_stage_id: str, supplied_keys: Set[str]) -> List[str]:
        """Compute topological execution order for ONLY the target stage and missing upstream dependencies."""
        if target_stage_id not in STAGE_REGISTRY:
            raise ValueError(f"Unknown stage_id '{target_stage_id}'. Valid stages: {list(ORDERED_STAGE_IDS)}")

        needed: List[str] = []
        visited: Set[str] = set()

        def _visit(sid: str) -> None:
            if sid in visited:
                return
            visited.add(sid)
            if sid != target_stage_id and sid in supplied_keys:
                return
            for dep in STAGE_REGISTRY[sid].depends_on:
                _visit(dep)
            needed.append(sid)

        _visit(target_stage_id)
        return needed

    def _execute_one(self, sid: str, ctx: NodeContextPacket) -> Any:
        executor = self.executors[sid]
        spec = executor.spec
        backend: ExecutionBackend = ctx.resolve_backend(sid)
        env_before = len(ctx.prompt_envelopes)

        t0 = time.perf_counter()
        result, summary = executor.execute(ctx, backend)
        dt = round((time.perf_counter() - t0) * 1000.0, 2)

        env_id = (
            ctx.prompt_envelopes[-1]["envelope_id"]
            if len(ctx.prompt_envelopes) > env_before
            else None
        )
        status = "ok"
        if sid == "stage_9_blueprint_output" and isinstance(result, SpatialBlueprint):
            if not result.verification_certificate.get("overall_passed", True):
                status = "blocked_with_violations"

        rec = StageExecutionRecord(
            stage_id=sid,
            stage_number=spec.stage_number,
            substage=spec.substage,
            stage_name=spec.name,
            backend_mode=backend,
            duration_ms=dt,
            status=status,
            prompt_envelope_id=env_id,
            summary=summary,
        )
        ctx.stage_traces.append(rec)
        ctx.stage_outputs[sid] = result

        # Keep Stage 9's embedded stage_traces & execution_trace synchronized with its own final record
        if sid == "stage_9_blueprint_output" and isinstance(result, SpatialBlueprint):
            result.stage_traces = list(ctx.stage_traces)
            result.execution_trace = [
                NodeExecutionTrace(
                    stage=tr.stage_number,
                    node_id=idx,
                    node_name=tr.stage_name,
                    duration_ms=tr.duration_ms,
                    status=tr.status,
                    summary=tr.summary,
                )
                for idx, tr in enumerate(ctx.stage_traces, start=1)
            ]
        return result

    def run_stage(
        self,
        stage_id: str,
        req: BlueprintRequest,
        upstream_outputs: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        """Independently execute a single stage (and only its missing minimal upstream dependencies)."""
        supplied = dict(upstream_outputs or {})
        raw_def = str(self.llm_client.provider_status().get("default_llm_backend", "virtual_llm"))
        default_backend: Optional[ExecutionBackend] = (
            raw_def if raw_def in ("local_symbolic", "virtual_llm", "live_llm") else None  # type: ignore[assignment]
        )
        ctx = NodeContextPacket(
            request=req,
            backend_overrides=dict(req.stage_backends),
            default_llm_backend=default_backend,
            stage_outputs=supplied,
        )
        plan = self._resolve_minimal_plan(stage_id, set(supplied.keys()))
        for sid in plan:
            self._execute_one(sid, ctx)

        return {
            "stage_id": stage_id,
            "executed_stages": plan,
            "skipped_upstream_stages": sorted(set(supplied.keys())),
            "backend_mode": ctx.resolve_backend(stage_id),
            "stage_traces": [tr.model_dump() for tr in ctx.stage_traces],
            "prompt_envelopes": list(ctx.prompt_envelopes),
            "output": ctx.stage_outputs[stage_id],
        }

    def run(self, req: BlueprintRequest) -> SpatialBlueprint:
        """Execute the full official 9-stage forward pipeline end-to-end."""
        res = self.run_stage("stage_9_blueprint_output", req)
        return res["output"]
