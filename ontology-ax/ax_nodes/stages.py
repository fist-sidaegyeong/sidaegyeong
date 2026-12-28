"""Independent Stage Executors for the Official 9-Stage HSO-AX Forward Pipeline.

Stages 1, 3, 4, 5, 8, 9: hard-locked `local_symbolic` (deterministic RDF/OWL/SHACL/Adapter).
Stages 2, 6, 7a, 7b, 7c, 7d: pluggable `virtual_llm` slots via VirtualLLMClient
(recording auditable PromptEnvelopes while running deterministically offline by default).
"""
from __future__ import annotations

from typing import Any, Dict, List, Tuple

from rdflib import Namespace, RDF

from ax_nodes.base import BaseStageExecutor, ExecutionBackend, NodeContextPacket
from ax_nodes.nodes import AXNodeEngine, _short_id
from ax_nodes.schemas import (
    ActorPersonaOutput,
    BehaviorMovementOutput,
    BlueprintRequest,
    BuildingExteriorOutput,
    BuildingPlacementOutput,
    EnvironmentProfileOutput,
    FunctionInteractionOutput,
    GeographyTerrainOutput,
    IntegrationVerificationOutput,
    InteriorSpaceOutput,
    ObjectCompositionOutput,
    SpatialBlueprint,
    StructureGeneralizationOutput,
    VerificationResult,
)
from ax_nodes.virtual_llm import VirtualLLMClient

HSO = Namespace("https://w3id.org/hso/core#")


class Stage1RawSourcesExecutor(BaseStageExecutor):
    stage_id = "stage_1_raw_sources"

    def __init__(self, engine: AXNodeEngine):
        self.engine = engine

    def execute(self, ctx: NodeContextPacket, backend: ExecutionBackend) -> Tuple[Dict[str, Any], str]:
        rows = self.engine.sparql.get_source_inventory_summary()
        by_type = {_short_id(r["type"]): int(r["cnt"]) for r in rows}
        total = sum(by_type.values())
        payload = {
            "source_counts_by_type": by_type,
            "total_source_nodes": total,
            "kg_triple_count": len(self.engine.raw_g),
        }
        return payload, f"1차 원천 사료 노드 {total}건 ({len(by_type)}유형), 원시 트리플 {len(self.engine.raw_g)}건 확인"


class Stage2EntityExtractionExecutor(BaseStageExecutor):
    stage_id = "stage_2_entity_extraction"

    def __init__(self, engine: AXNodeEngine, llm: VirtualLLMClient):
        self.engine = engine
        self.llm = llm

    def execute(self, ctx: NodeContextPacket, backend: ExecutionBackend) -> Tuple[Dict[str, Any], str]:
        s1 = ctx.get_output("stage_1_raw_sources")

        def _local() -> Dict[str, Any]:
            tracked = [
                "TargetBlock", "Road", "Alley", "Waterway", "Bridge", "TransitTrack",
                "EnterableBuilding", "ExteriorOnlyBuilding", "HorizonLandmark",
                "InteriorSpace", "Roof", "Wall", "Window", "Entrance", "Signboard",
                "Publication", "ObjectState", "DemographicGroup", "MovementPattern",
                "HistoricalEvent", "RegulatoryRule", "EvidenceGap", "StatisticalObservation",
            ]
            counts = {c: sum(1 for _ in self.engine.raw_g.subjects(RDF.type, HSO[c])) for c in tracked}
            counts = {k: v for k, v in counts.items() if v > 0}
            return {
                "extraction_mode": "structured_primary_parser",
                "extracted_entity_counts": counts,
                "total_entities": sum(counts.values()),
            }

        res, env = self.llm.invoke(
            stage_id=self.stage_id,
            backend=backend,
            system_role="Historical Source Entity & Relation Extractor",
            task_instruction="Extract structured spatial entities, buildings, architectural parts, objects, states, actors, and events strictly from primary RAW sources.",
            kg_fact_evidence={"raw_source_summary": s1},
            constraints={"zero_invention": True, "primary_sources_only": True},
            output_schema={"title": "EntityExtractionSummary", "type": "object"},
            local_resolver=_local,
            model_override=ctx.request.llm_model,
            strict_live_llm=ctx.request.strict_live_llm,
        )
        if env:
            ctx.prompt_envelopes.append(env.to_summary_dict())
        return res, f"원천 사료 개체 {res['total_entities']}건 추출 확인 ({len(res['extracted_entity_counts'])}클래스)"


class Stage3KGConstructionExecutor(BaseStageExecutor):
    stage_id = "stage_3_kg_construction"

    def __init__(self, engine: AXNodeEngine):
        self.engine = engine

    def execute(self, ctx: NodeContextPacket, backend: ExecutionBackend) -> Tuple[Dict[str, Any], str]:
        deprecated_preds = [
            HSO.facadeSpecJson, HSO.interiorSpecJson, HSO.costumeSpecJson,
            HSO.behaviorSpecJson, HSO.varianceSpecJson,
        ]
        blob_count = sum(len(list(self.engine.raw_g.triples((None, p, None)))) for p in deprecated_preds)
        blocks = self.engine.sparql.get_available_blocks()
        payload = {
            "raw_triples": len(self.engine.raw_g),
            "deprecated_json_blob_triples": blob_count,
            "first_class_rdf_clean": blob_count == 0,
            "available_blocks": [_short_id(b["uri"]) for b in blocks],
        }
        return payload, f"Fact KG {len(self.engine.raw_g)}트리플, JSON 블롭 {blob_count}건, 대상 블록 {len(blocks)}개"


class Stage4OWLInferenceExecutor(BaseStageExecutor):
    stage_id = "stage_4_owl_inference"

    def __init__(self, engine: AXNodeEngine, kg_reasoning_report: Any):
        self.engine = engine
        self.kg_reasoning_report = kg_reasoning_report

    def execute(self, ctx: NodeContextPacket, backend: ExecutionBackend) -> Tuple[Dict[str, Any], str]:
        payload = {
            "raw_triples": len(self.engine.raw_g),
            "inferred_total_triples": len(self.engine.g),
            "owl2_rl_added_triples": int(getattr(self.kg_reasoning_report, "inferred_triples", 0)),
        }
        return payload, f"OWL 2 RL 추론 완료 (+{payload['owl2_rl_added_triples']} 트리플 -> 총 {payload['inferred_total_triples']})"


class Stage5SpatialConstraintsExecutor(BaseStageExecutor):
    stage_id = "stage_5_spatial_constraints"

    def __init__(self, engine: AXNodeEngine):
        self.engine = engine

    def execute(self, ctx: NodeContextPacket, backend: ExecutionBackend) -> Tuple[Dict[str, Any], str]:
        req: BlueprintRequest = ctx.request
        era_info = self.engine.generalizer.resolve_temporal_anchor(req.era, self.engine.raw_g)
        ctx.era_info = era_info
        geo_preview = self.engine.node_01_geography_terrain(
            req.space_id, req.era, block_size_override_m=req.block_size_override_m
        )
        ctx.block_id = geo_preview.block_id
        ctx.block_uri = geo_preview.block_uri

        placement_candidates = self.engine.node_02_building_placement(req, geo_preview)
        exclusions = self.engine.sparql.get_exclusions_for_space(geo_preview.block_uri, era_info["ref_date"])
        barriers = self.engine.generalizer.extract_discontinuity_barriers(self.engine.raw_g)
        gaps = self.engine.temporal.check_evidence_gaps(int(era_info["ref_year"]))
        allowed_catalog = self.engine.sparql.get_allowed_object_catalog(era_info["ref_date"])

        payload = {
            "block_id": geo_preview.block_id,
            "block_uri": geo_preview.block_uri,
            "era_info": era_info,
            "cultural_context": geo_preview.cultural_context,
            "active_exclusions_count": len(exclusions),
            "discontinuity_barriers_count": len(barriers),
            "evidence_gaps_count": len(gaps),
            "allowed_catalog_count": len(allowed_catalog),
            "candidate_footprint_count": placement_candidates.total_footprints,
            "geo_preview": geo_preview,
            "placement_candidates": placement_candidates,
        }
        return (
            payload,
            f"제약 도출 완료: 기준={era_info['ref_date']}, 배제={len(exclusions)}건, 불연속장벽={len(barriers)}건, 공백={len(gaps)}건, 허용객체={len(allowed_catalog)}건",
        )


class Stage6GeneralizationExecutor(BaseStageExecutor):
    stage_id = "stage_6_generalization_inference"

    def __init__(self, engine: AXNodeEngine, llm: VirtualLLMClient):
        self.engine = engine
        self.llm = llm

    def execute(self, ctx: NodeContextPacket, backend: ExecutionBackend) -> Tuple[StructureGeneralizationOutput, str]:
        s5 = ctx.get_output("stage_5_spatial_constraints")
        geo: GeographyTerrainOutput = s5["geo_preview"]
        placement: BuildingPlacementOutput = s5["placement_candidates"]
        req: BlueprintRequest = ctx.request

        res, env = self.llm.invoke(
            stage_id=self.stage_id,
            backend=backend,
            system_role="Historical Spatial Generalization & Evidence-Gap Reasoner",
            task_instruction="Derive [min, typical, max] variance bounds and empirical role distributions for unidentified parcels strictly from KG peers and quantitative statistics.",
            kg_fact_evidence={
                "block_id": geo.block_id,
                "cultural_context": geo.cultural_context,
                "evidence_gap_default_ids": placement.evidence_gap_default_ids,
                "discontinuity_barriers_count": s5["discontinuity_barriers_count"],
            },
            constraints={"era_ref_year": s5["era_info"]["ref_year"], "require_disclosure_badge": True},
            output_schema=StructureGeneralizationOutput.model_json_schema(),
            local_resolver=lambda: self.engine.node_03_structure_generalization(req.era, geo, placement),
            model_override=req.llm_model,
            strict_live_llm=req.strict_live_llm,
        )
        if env:
            ctx.prompt_envelopes.append(env.to_summary_dict())
        return res, f"일반화 {res.generalized_count}건 (사료공백 필지 추론 {res.evidence_gap_filled_count}건)"


class Stage7aTerrainInfraExecutor(BaseStageExecutor):
    stage_id = "stage_7a_terrain_infra"

    def __init__(self, engine: AXNodeEngine, llm: VirtualLLMClient):
        self.engine = engine
        self.llm = llm

    def execute(self, ctx: NodeContextPacket, backend: ExecutionBackend) -> Tuple[GeographyTerrainOutput, str]:
        s5 = ctx.get_output("stage_5_spatial_constraints")
        req: BlueprintRequest = ctx.request

        res, env = self.llm.invoke(
            stage_id=self.stage_id,
            backend=backend,
            system_role="Historical Map Terrain & Infrastructure Synthesizer",
            task_instruction="Synthesize map-grounded road axes, alleys, waterways, bridges, transit tracks, and topological connectivity for the target block.",
            kg_fact_evidence={
                "block_uri": s5["block_uri"],
                "era_ref_date": s5["era_info"]["ref_date"],
            },
            constraints={"block_id": s5["block_id"], "map_grounded": True},
            output_schema=GeographyTerrainOutput.model_json_schema(),
            local_resolver=lambda: s5.get("geo_preview")
            or self.engine.node_01_geography_terrain(
                req.space_id, req.era, block_size_override_m=req.block_size_override_m
            ),
            model_override=req.llm_model,
            strict_live_llm=req.strict_live_llm,
        )
        if env:
            ctx.prompt_envelopes.append(env.to_summary_dict())
        return res, f"블록 '{res.block_label}' ({res.block_size_m}m), 인프라 {len(res.infrastructure)}건, 위상 {len(res.topology_links)}건"


class Stage7bBuildingsInteriorsExecutor(BaseStageExecutor):
    stage_id = "stage_7b_buildings_interiors"

    def __init__(self, engine: AXNodeEngine, llm: VirtualLLMClient):
        self.engine = engine
        self.llm = llm

    def execute(self, ctx: NodeContextPacket, backend: ExecutionBackend) -> Tuple[Dict[str, Any], str]:
        req: BlueprintRequest = ctx.request
        geo: GeographyTerrainOutput = ctx.get_output("stage_7a_terrain_infra")
        gen: StructureGeneralizationOutput = ctx.get_output("stage_6_generalization_inference")
        s5 = ctx.get_output("stage_5_spatial_constraints")

        def _local() -> Dict[str, Any]:
            placement: BuildingPlacementOutput = s5.get("placement_candidates") or self.engine.node_02_building_placement(req, geo)
            exteriors: BuildingExteriorOutput = self.engine.node_04_building_exterior(placement, gen, geo=geo)
            interiors: InteriorSpaceOutput = self.engine.node_05_interior_space(req.era, geo, placement, gen)
            return {"buildings": placement, "exteriors": exteriors, "interiors": interiors}

        res, env = self.llm.invoke(
            stage_id=self.stage_id,
            backend=backend,
            system_role="Historical Building Footprint, Exterior Structure & Interior Space Synthesizer",
            task_instruction="Synthesize building footprints, 1st-class architectural exterior specs, and enterable InteriorSpace partitions respecting user overrides and Stage 6 bounds.",
            kg_fact_evidence={
                "block_id": geo.block_id,
                "generalized_count": gen.generalized_count,
                "enterable_requested": req.enterable_building_ids,
            },
            constraints={"enterable_only_interiors": True, "era_ref_date": s5["era_info"]["ref_date"]},
            output_schema={
                "title": "Stage7bBuildingsInteriorsBundle",
                "type": "object",
                "properties": {
                    "buildings": BuildingPlacementOutput.model_json_schema(),
                    "exteriors": BuildingExteriorOutput.model_json_schema(),
                    "interiors": InteriorSpaceOutput.model_json_schema(),
                },
            },
            local_resolver=_local,
            model_override=req.llm_model,
            strict_live_llm=req.strict_live_llm,
        )
        if env:
            ctx.prompt_envelopes.append(env.to_summary_dict())
        pl: BuildingPlacementOutput = res["buildings"]
        it: InteriorSpaceOutput = res["interiors"]
        return res, f"필지 {pl.total_footprints}건 (내부재현 {it.enterable_count}동, 사료공백 {len(pl.evidence_gap_default_ids)}건)"


class Stage7cObjectsActorsEnvExecutor(BaseStageExecutor):
    stage_id = "stage_7c_objects_actors_env"

    def __init__(self, engine: AXNodeEngine, llm: VirtualLLMClient):
        self.engine = engine
        self.llm = llm

    def execute(self, ctx: NodeContextPacket, backend: ExecutionBackend) -> Tuple[Dict[str, Any], str]:
        req: BlueprintRequest = ctx.request
        geo: GeographyTerrainOutput = ctx.get_output("stage_7a_terrain_infra")
        s7b = ctx.get_output("stage_7b_buildings_interiors")
        placement: BuildingPlacementOutput = s7b["buildings"]
        interiors: InteriorSpaceOutput = s7b["interiors"]

        def _local() -> Dict[str, Any]:
            environment: EnvironmentProfileOutput = self.engine.node_10_environment(req.era, geo)
            objects: ObjectCompositionOutput = self.engine.node_06_object_composition(
                req,
                geo,
                placement,
                interiors,
                environment=environment,
                remediation_directives=ctx.remediation_directives,
            )
            behaviors: BehaviorMovementOutput = self.engine.node_08_behavior_movement(req.era, geo, placement)
            actors: ActorPersonaOutput = self.engine.node_07_actor_persona(
                geo,
                req.era,
                placement,
                behaviors,
                objects,
                environment=environment,
            )
            return {
                "objects": objects,
                "behaviors": behaviors,
                "actors": actors,
                "environment": environment,
            }

        s5 = ctx.get_output("stage_5_spatial_constraints")
        ref_date = str(s5["era_info"]["ref_date"])
        kg_source_samples = self.engine.sparql.get_source_samples_for_context(ref_date, limit_per_type=4)

        res, env = self.llm.invoke(
            stage_id=self.stage_id,
            backend=backend,
            system_role="Historical Multi-Tier 7-Category Object, Day-Evening State, Actor & Environment Synthesizer",
            task_instruction=(
                "Synthesize grounded objects across the 7 official HSO categories "
                "(Furniture, Publication, FoodAndUtensil, EverydayItem, Equipment, Vehicle, AbsentObjectSlot) "
                "for Tier 1 enterable buildings (interior + exterior), Tier 2 exterior-interactive buildings "
                "(1-3 exterior facade items each), and public street/infrastructure (building_id=null), "
                "with Day<->Evening ObjectState transitions and seasonal/diurnal-grounded actors."
            ),
            kg_fact_evidence={
                "block_id": geo.block_id,
                "block_label": geo.block_label,
                "cultural_context": geo.cultural_context,
                "era_ref_date": ref_date,
                "enterable_ids": placement.enterable_ids,
                "tier_counts": placement.tier_counts,
                "buildings": [
                    {
                        "id": b.id,
                        "label": b.label,
                        "building_role": b.building_role,
                        "spatial_tier": b.spatial_tier,
                        "signboards": b.raw_facade_spec.get("signboards", []),
                    }
                    for b in placement.buildings
                    if b.spatial_tier in ("tier_1_enterable", "tier_2_exterior_interactive")
                ],
                "infrastructure": [
                    {"id": inf.id, "kind": inf.kind, "label": inf.label}
                    for inf in geo.infrastructure
                ],
                "interior_rooms": {i.building_id: [rs.interior_space_id for rs in i.room_specs] for i in interiors.interiors},
                "kg_source_samples": kg_source_samples,
            },
            constraints={
                "official_object_categories": [
                    "Furniture", "Publication", "FoodAndUtensil", "EverydayItem",
                    "Equipment", "Vehicle", "AbsentObjectSlot",
                ],
                "tier_1_allows_interior_and_exterior": True,
                "tier_2_allows_exterior_facade_only": True,
                "tier_3_background_no_interactive_items": True,
                "public_street_requires_null_building_id": True,
                "bind_behaviors_to_actor_id": True,
            },
            output_schema={
                "title": "Stage7cObjectsActorsEnvBundle",
                "type": "object",
                "properties": {
                    "objects": ObjectCompositionOutput.model_json_schema(),
                    "actors": ActorPersonaOutput.model_json_schema(),
                    "behaviors": BehaviorMovementOutput.model_json_schema(),
                    "environment": EnvironmentProfileOutput.model_json_schema(),
                },
            },
            local_resolver=_local,
            model_override=req.llm_model,
            strict_live_llm=req.strict_live_llm,
        )
        if env:
            ctx.prompt_envelopes.append(env.to_summary_dict())
        objs: ObjectCompositionOutput = res["objects"]
        acts: ActorPersonaOutput = res["actors"]
        per_sp = len(res["environment"].climate_baseline.get("per_space_conditions", {}))
        return (
            res,
            f"객체 {objs.placed_count}건(7카테고리={len(objs.category_counts)}종, 범위={objs.placement_scope_counts}), 인물 {len(acts.actors)}건, 공간별 환경 {per_sp}건",
        )


class Stage7dFunctionBindingExecutor(BaseStageExecutor):
    stage_id = "stage_7d_function_binding"

    def __init__(self, engine: AXNodeEngine, llm: VirtualLLMClient):
        self.engine = engine
        self.llm = llm

    def execute(self, ctx: NodeContextPacket, backend: ExecutionBackend) -> Tuple[FunctionInteractionOutput, str]:
        req: BlueprintRequest = ctx.request
        geo: GeographyTerrainOutput = ctx.get_output("stage_7a_terrain_infra")
        s7b = ctx.get_output("stage_7b_buildings_interiors")
        s7c = ctx.get_output("stage_7c_objects_actors_env")
        placement: BuildingPlacementOutput = s7b["buildings"]
        objects: ObjectCompositionOutput = s7c["objects"]

        res, env = self.llm.invoke(
            stage_id=self.stage_id,
            backend=backend,
            system_role="Historical Interaction Function Spec Binder (7 Standard Types)",
            task_instruction="Bind standardized InteractionFunctionType specs (show_info, open_source, inspect_object, change_state, show_process, compare, trigger_event) strictly by confirmed object_id, enforcing publish_ok/PII and ObjectState gates.",
            kg_fact_evidence={
                "confirmed_object_ids": [o.id for o in objects.objects],
                "objects_with_state_transitions": [o.id for o in objects.objects if o.state.transitions],
            },
            constraints={
                "run_after_interior_and_objects": True,
                "enforce_open_source_publish_ok_gate": True,
                "enforce_change_state_requires_object_state": True,
                "spec_only_no_runtime_code": True,
            },
            output_schema=FunctionInteractionOutput.model_json_schema(),
            local_resolver=lambda: self.engine.node_09_function_interaction(objects, placement, geo, req.era),
            model_override=req.llm_model,
            strict_live_llm=req.strict_live_llm,
        )
        if env:
            ctx.prompt_envelopes.append(env.to_summary_dict())
        return res, f"7종 표준 Function {res.total_interactive_items}건 바인딩 ({res.function_type_counts})"


class Stage8VerificationExecutor(BaseStageExecutor):
    stage_id = "stage_8_historical_verification"

    def __init__(self, engine: AXNodeEngine):
        self.engine = engine

    def execute(self, ctx: NodeContextPacket, backend: ExecutionBackend) -> Tuple[Dict[str, Any], str]:
        req: BlueprintRequest = ctx.request
        geo: GeographyTerrainOutput = ctx.get_output("stage_7a_terrain_infra")
        gen: StructureGeneralizationOutput = ctx.get_output("stage_6_generalization_inference")
        s7b = ctx.get_output("stage_7b_buildings_interiors")
        s7c = ctx.get_output("stage_7c_objects_actors_env")
        functions: FunctionInteractionOutput = ctx.get_output("stage_7d_function_binding")

        placement: BuildingPlacementOutput = s7b["buildings"]
        interiors: InteriorSpaceOutput = s7b["interiors"]
        objects: ObjectCompositionOutput = s7c["objects"]
        actors: ActorPersonaOutput = s7c["actors"]

        hist_ver: VerificationResult = self.engine.node_11_historical_verification(
            req, geo, placement, gen, objects, functions, actors=actors
        )
        integ_ver: IntegrationVerificationOutput = self.engine.node_12_integration_verification(
            geo, placement, interiors, objects, hist_ver, exteriors=s7b["exteriors"], functions=functions
        )

        # Real Stage 8 -> Stage 7c/7d feedback remediation loop (max 2 rounds) when auto_remediate=True
        max_rounds = 2
        round_idx = 0
        while req.auto_remediate and (not hist_ver.passed or not integ_ver.passed) and round_idx < max_rounds:
            round_idx += 1
            ctx.remediation_applied = True
            prune_uris: List[str] = list(ctx.remediation_directives.get("prune_object_uris", []))
            obj_uri_set = {o.uri for o in objects.objects}

            for v in hist_ver.violations:
                focus = v.get("focus_node", "")
                msg = v.get("message", "")
                if focus in obj_uri_set and focus not in prune_uris:
                    prune_uris.append(focus)
                    ctx.remediation_log.append(
                        f"[Round {round_idx} Stage 8→7c 피드백 교정] 위반 객체 제거 지시: {focus} -> {msg}"
                    )
                else:
                    ctx.remediation_log.append(
                        f"[Round {round_idx} Stage 8→6/7 피드백 교정] SHACL 위반 제거: {focus} -> {msg}"
                    )

            for err in integ_ver.errors:
                ctx.remediation_log.append(f"[Round {round_idx} Stage 8→7c 통합 교정] {err}")

            # Prune violating objects and re-synthesize Stage 7c/7d deterministically when real object violations occurred
            if prune_uris:
                ctx.remediation_directives["prune_object_uris"] = prune_uris
                objects = self.engine.node_06_object_composition(
                    req,
                    geo,
                    placement,
                    interiors,
                    environment=s7c["environment"],
                    remediation_directives=ctx.remediation_directives,
                )
                s7c["objects"] = objects
                functions = self.engine.node_09_function_interaction(objects, placement, geo, req.era)
                ctx.stage_outputs["stage_7d_function_binding"] = functions

            clean_req = req.model_copy(update={"injected_test_violations": []})
            hist_ver = self.engine.node_11_historical_verification(
                clean_req, geo, placement, gen, objects, functions, actors=actors
            )
            integ_ver = self.engine.node_12_integration_verification(
                geo, placement, interiors, objects, hist_ver, exteriors=s7b["exteriors"], functions=functions
            )
            ctx.remediation_log.append(
                f"[Round {round_idx} 재검증 완료] SHACL={hist_ver.shacl_conforms}, 통합정합={integ_ver.passed}, 잔여위반={len(hist_ver.violations)}"
            )

        # Surface any silent live_llm fallback transparently as Stage 8 warnings
        for env_dict in ctx.prompt_envelopes:
            if env_dict.get("backend_mode") == "live_llm" and env_dict.get("fallback_reason"):
                integ_ver.warnings.append(
                    f"LLM 폴백 감지 [{env_dict.get('stage_id')}]: {env_dict.get('fallback_reason')}"
                )

        payload = {
            "historical_verification": hist_ver,
            "integration_verification": integ_ver,
            "overall_passed": bool(hist_ver.passed and integ_ver.passed),
        }
        return (
            payload,
            f"SHACL={hist_ver.shacl_conforms}(위반 {len(hist_ver.violations)}건), 통합정합={integ_ver.passed}(고지도정렬 {integ_ver.map_aligned_buildings}동)",
        )


class Stage9BlueprintOutputExecutor(BaseStageExecutor):
    stage_id = "stage_9_blueprint_output"

    def __init__(self, engine: AXNodeEngine, kg_reasoning_report: Any):
        self.engine = engine
        self.kg_reasoning_report = kg_reasoning_report

    def execute(self, ctx: NodeContextPacket, backend: ExecutionBackend) -> Tuple[SpatialBlueprint, str]:
        s5 = ctx.get_output("stage_5_spatial_constraints")
        era_info = s5["era_info"]
        geo: GeographyTerrainOutput = ctx.get_output("stage_7a_terrain_infra")
        gen: StructureGeneralizationOutput = ctx.get_output("stage_6_generalization_inference")
        s7b = ctx.get_output("stage_7b_buildings_interiors")
        s7c = ctx.get_output("stage_7c_objects_actors_env")
        functions: FunctionInteractionOutput = ctx.get_output("stage_7d_function_binding")
        s8 = ctx.get_output("stage_8_historical_verification")

        placement: BuildingPlacementOutput = s7b["buildings"]
        exteriors: BuildingExteriorOutput = s7b["exteriors"]
        interiors: InteriorSpaceOutput = s7b["interiors"]
        objects: ObjectCompositionOutput = s7c["objects"]
        actors: ActorPersonaOutput = s7c["actors"]
        behaviors: BehaviorMovementOutput = s7c["behaviors"]
        environment: EnvironmentProfileOutput = s7c["environment"]
        hist_ver: VerificationResult = s8["historical_verification"]
        integ_ver: IntegrationVerificationOutput = s8["integration_verification"]

        space_tree = self.engine.build_space_hierarchy_tree(
            era_info=era_info,
            geo=geo,
            placement=placement,
            exteriors=exteriors,
            interiors=interiors,
            objects=objects,
            actors=actors,
            functions=functions,
            environment=environment,
        )
        geojson = self.engine.node_13_build_geojson(geo, placement, objects)
        world_layout = self.engine.build_world_layout(
            req=ctx.request,
            geo=geo,
            placement=placement,
            objects=objects,
            environment=environment,
        )
        world_handoff = self.engine.build_world_adapter_handoff(
            geo,
            placement,
            objects,
            actors,
            functions,
            background_ranges_override=world_layout.get("background_ranges"),
        )
        # Re-bind GLB assembly manifest to Stage 9 canonical IDs & filenames
        world_layout["glb_assembly_manifest"] = self.engine.urban_layout._synthesize_glb_assembly_manifest(
            placement,
            world_layout.get("infill_buildings", []),
            world_handoff=world_handoff,
        )

        live_req_stages = [
            e["stage_id"] for e in ctx.prompt_envelopes if e.get("backend_mode") == "live_llm"
        ]
        llm_fallbacks = [
            {"stage_id": e["stage_id"], "executed_via": e.get("executed_via"), "reason": e.get("fallback_reason")}
            for e in ctx.prompt_envelopes
            if e.get("backend_mode") == "live_llm" and e.get("fallback_reason")
        ]
        live_ok_stages = [
            e["stage_id"]
            for e in ctx.prompt_envelopes
            if e.get("backend_mode") == "live_llm" and not e.get("fallback_reason")
        ]
        cert = {
            "overall_passed": bool(hist_ver.passed and integ_ver.passed),
            "w3c_shacl_conforms": hist_ver.shacl_conforms,
            "map_alignment_consistent": integ_ver.map_alignment_consistent,
            "map_aligned_buildings": integ_ver.map_aligned_buildings,
            "historical_map_ids": [m["map_id"] for m in geo.historical_maps],
            "owl2_rl_kg_inferred_triples": int(getattr(self.kg_reasoning_report, "inferred_triples", 0)),
            "owl2_rl_scene_inferred_triples": hist_ver.owl_rl_inferred_triples,
            "active_exclusion_constraints": len(hist_ver.active_exclusions),
            "violation_count": len(hist_ver.violations) + len(integ_ver.errors),
            "world_adapter_id_valid": bool(world_handoff.get("validation", {}).get("passed", False)),
            "world_adapter_shacl_export_conforms": bool(world_handoff.get("validation", {}).get("shacl_export_conforms", False)),
            "world_adapter_schema_version": world_handoff.get("schema_version", ""),
            "remediation_applied": ctx.remediation_applied,
            "live_llm_used": len(live_ok_stages) > 0,
            "live_llm_requested_stages": live_req_stages,
            "live_llm_succeeded_stages": live_ok_stages,
            "llm_fallback_stages": llm_fallbacks,
        }

        backend_cfg = {tr.stage_id: tr.backend_mode for tr in ctx.stage_traces}
        backend_cfg[self.stage_id] = backend

        bp = SpatialBlueprint(
            space_id=geo.block_id,
            space_label=geo.block_label,
            era_id=era_info["era_id"],
            era_label=era_info["label"],
            era_ref_year=int(era_info["ref_year"]),
            block_size_m=geo.block_size_m,
            cultural_context=geo.cultural_context,
            verification_certificate=cert,
            remediation_applied=ctx.remediation_applied,
            remediation_log=list(ctx.remediation_log),
            backend_config=backend_cfg,
            stage_traces=list(ctx.stage_traces),
            virtual_llm_envelopes=list(ctx.prompt_envelopes),
            execution_trace=[],
            space_tree=space_tree,
            world_adapter_handoff=world_handoff,
            world_layout=world_layout,
            geojson=geojson,
            geography=geo,
            buildings=placement,
            generalization=gen,
            exteriors=exteriors,
            interiors=interiors,
            objects=objects,
            actors=actors,
            behaviors=behaviors,
            functions=functions,
            environment=environment,
            historical_verification=hist_ver,
            integration_verification=integ_ver,
        )
        return (
            bp,
            f"표준계층 트리(건물 {len(space_tree.buildings)}, 인물 {len(space_tree.actors)}) + GeoJSON({len(geojson.get('features', []))}) + WorldAdapter(valid={cert['world_adapter_id_valid']}) 완료",
        )
