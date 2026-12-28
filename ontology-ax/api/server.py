"""FastAPI REST Server exposing all 13 AX APIs, Unified Blueprint Endpoint, and W3C SPARQL Endpoint."""
from __future__ import annotations

from functools import lru_cache
from typing import Any, Dict, List

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel

from ax_nodes.pipeline import HistoricalSpacePipeline
from ax_nodes.schemas import BlueprintRequest, SpatialBlueprint

app = FastAPI(
    title="Historical Space Ontology AX API",
    version="1.0.0",
    description="Era- and region-agnostic OWL 2 + SHACL + 13-Node AX pipeline for verified historical spatial blueprints.",
)


@lru_cache(maxsize=1)
def get_pipeline() -> HistoricalSpacePipeline:
    return HistoricalSpacePipeline()


class SparqlRequest(BaseModel):
    query: str


@app.get("/api/v1/health")
def health() -> Dict[str, Any]:
    pipe = get_pipeline()
    return {
        "status": "ok",
        "kg_raw_triples": len(pipe.raw_g),
        "kg_inferred_triples": len(pipe.inferred_g),
        "available_spaces": ["danseongsa_150m_block", "bonjeong_150m_block", "yukuijeon_1790_block"],
        "available_eras": ["1920s_mid", "1920s_late", "late_joseon"],
    }


@app.post("/api/v1/blueprint", response_model=SpatialBlueprint)
def generate_blueprint(req: BlueprintRequest) -> SpatialBlueprint:
    """Node 13 Unified Blueprint Synthesis (runs full 13-node 5-stage DAG)."""
    try:
        return get_pipeline().run(req)
    except ValueError as e:
        raise HTTPException(status_code=404, detail=str(e))


@app.post("/api/v1/nodes/{node_id}")
def invoke_single_node(node_id: int, req: BlueprintRequest) -> Dict[str, Any]:
    """Invoke any individual AX node (1..13) directly."""
    if node_id < 1 or node_id > 13:
        raise HTTPException(status_code=400, detail="node_id must be between 1 and 13.")
    try:
        bp = get_pipeline().run(req)
    except ValueError as e:
        raise HTTPException(status_code=404, detail=str(e))

    node_map = {
        1: ("geography_terrain_api", bp.geography.model_dump()),
        2: ("building_placement_api", bp.buildings.model_dump()),
        3: ("structure_generalization_api", bp.generalization.model_dump()),
        4: ("building_exterior_api", bp.exteriors.model_dump()),
        5: ("interior_space_api", bp.interiors.model_dump()),
        6: ("object_composition_api", bp.objects.model_dump()),
        7: ("actor_persona_api", bp.actors.model_dump()),
        8: ("behavior_movement_api", bp.behaviors.model_dump()),
        9: ("function_interaction_api", bp.functions.model_dump()),
        10: ("environment_api", bp.environment.model_dump()),
        11: ("historical_verification_api", bp.historical_verification.model_dump()),
        12: ("integration_verification_api", bp.integration_verification.model_dump()),
        13: ("blueprint_generator_api", bp.model_dump()),
    }
    name, payload = node_map[node_id]
    return {"node_id": node_id, "node_name": name, "data": payload}


@app.post("/api/v1/verify")
def verify_blueprint_configuration(req: BlueprintRequest) -> Dict[str, Any]:
    """Standalone Historical (SHACL) + Integration Verification gate."""
    bp = get_pipeline().run(req)
    return {
        "certificate": bp.verification_certificate,
        "historical_verification": bp.historical_verification.model_dump(),
        "integration_verification": bp.integration_verification.model_dump(),
        "rejected_object_overrides": bp.objects.rejected_object_overrides,
        "remediation_log": bp.remediation_log,
    }


@app.post("/api/v1/sparql")
def run_sparql(req: SparqlRequest) -> Dict[str, Any]:
    """Execute standard W3C SPARQL 1.1 SELECT query over the OWL 2 RL-inferred Knowledge Graph."""
    try:
        rows = get_pipeline().engine.sparql.query_dicts(req.query)
        return {"count": len(rows), "rows": rows}
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"SPARQL error: {e}")
