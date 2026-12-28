"""FastAPI REST Server exposing the 9-Stage Independent HSO-AX Pipeline, Backward-Compatible Nodes, GeoJSON, World Adapter, and W3C SPARQL."""
from __future__ import annotations

from functools import lru_cache
from pathlib import Path
from typing import Any, Dict, List, Optional

from fastapi import FastAPI, HTTPException
from fastapi.responses import HTMLResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from ax_nodes.gemini_provider import GeminiProviderError
from ax_nodes.nodes import _short_id
from ax_nodes.pipeline import HistoricalSpacePipeline
from ax_nodes.schemas import BlueprintRequest, SpatialBlueprint

PROJECT_ROOT = Path(__file__).resolve().parent.parent
MAPS_DIR = PROJECT_ROOT / "assets" / "maps"

app = FastAPI(
    title="Historical Space Ontology AX API",
    version="2.0.0",
    description="Domain-agnostic 9-Stage OWL 2 RL + W3C SHACL + VirtualLLMClient HSO-AX pipeline for verified historical spatial blueprints, GeoJSON, and PR #8 World Adapter handoffs.",
)
if MAPS_DIR.exists():
    app.mount("/assets/maps", StaticFiles(directory=str(MAPS_DIR)), name="historical_maps")


@lru_cache(maxsize=1)
def get_pipeline() -> HistoricalSpacePipeline:
    return HistoricalSpacePipeline()


class SparqlRequest(BaseModel):
    query: str


class StageInvokeRequest(BaseModel):
    request: BlueprintRequest = Field(default_factory=BlueprintRequest)
    upstream_outputs: Dict[str, Any] = Field(
        default_factory=dict,
        description="Optional precomputed upstream stage outputs to skip recomputation.",
    )


class LLMPingRequest(BaseModel):
    model: Optional[str] = Field(
        None,
        description="Optional Gemini model override (defaults to GEMINI_MODEL env or gemini-4-hydrogen).",
    )


def _serialize_stage_output(val: Any) -> Any:
    if hasattr(val, "model_dump"):
        return val.model_dump()
    if isinstance(val, dict):
        return {k: _serialize_stage_output(v) for k, v in val.items()}
    if isinstance(val, list):
        return [_serialize_stage_output(v) for v in val]
    return val


@app.get("/api/v1/health")
def health() -> Dict[str, Any]:
    pipe = get_pipeline()
    blocks = pipe.engine.sparql.get_available_blocks()
    return {
        "status": "ok",
        "pipeline_version": "HSO-9Stage-2.0",
        "kg_raw_triples": len(pipe.raw_g),
        "kg_inferred_triples": len(pipe.inferred_g),
        "available_spaces": [
            {
                "space_id": _short_id(b["uri"]),
                "label": str(b["label"]),
                "block_size_m": float(b["size"] or 150.0),
                "cultural_context": str(b.get("ctx") or ""),
            }
            for b in blocks
        ],
        "llm_provider": pipe.llm_client.provider_status(),
        "stages": pipe.list_stages(),
    }


@app.get("/api/v1/llm/status")
def llm_provider_status() -> Dict[str, Any]:
    """Return safe Gemini live provider configuration status (never exposes raw API keys)."""
    return get_pipeline().llm_client.provider_status()


@app.post("/api/v1/llm/ping")
def llm_provider_ping(body: LLMPingRequest = LLMPingRequest()) -> Dict[str, Any]:
    """Verify live Gemini API connectivity and API key validity for the configured model."""
    provider = get_pipeline().llm_client.gemini_provider
    try:
        return provider.ping(model=body.model)
    except GeminiProviderError as e:
        code = 503 if e.code == "missing_api_key" else 502
        raise HTTPException(status_code=code, detail=str(e))


@app.get("/api/v1/stages")
def list_stages() -> Dict[str, Any]:
    """List all 9 official pipeline stages, dependencies, and allowed backend modes."""
    return {"stages": get_pipeline().list_stages()}


@app.post("/api/v1/stages/{stage_id}")
def invoke_single_stage(stage_id: str, body: StageInvokeRequest) -> Dict[str, Any]:
    """Independently run a single pipeline stage (computing only missing minimal upstream dependencies)."""
    try:
        res = get_pipeline().run_stage(stage_id, body.request, upstream_outputs=body.upstream_outputs)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except GeminiProviderError as e:
        code = 503 if e.code == "missing_api_key" else 502
        raise HTTPException(status_code=code, detail=str(e))
    return {
        "stage_id": res["stage_id"],
        "backend_mode": res["backend_mode"],
        "executed_stages": res["executed_stages"],
        "skipped_upstream_stages": res["skipped_upstream_stages"],
        "stage_traces": res["stage_traces"],
        "prompt_envelopes": res["prompt_envelopes"],
        "data": _serialize_stage_output(res["output"]),
    }


@app.post("/api/v1/blueprint", response_model=SpatialBlueprint)
def generate_blueprint(req: BlueprintRequest) -> SpatialBlueprint:
    """Full 9-Stage Blueprint Synthesis (Section 1-1 Hierarchical Tree + GeoJSON + World Adapter)."""
    try:
        return get_pipeline().run(req)
    except ValueError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except GeminiProviderError as e:
        code = 503 if e.code == "missing_api_key" else 502
        raise HTTPException(status_code=code, detail=str(e))


@app.post("/api/v1/world-handoff")
def export_world_handoff(req: BlueprintRequest) -> Dict[str, Any]:
    """Export Stage 9 PR #8 World Adapter payload (canonical IDs, Three.js +Z=South, Blender GLB trees)."""
    try:
        bp = get_pipeline().run(req)
    except ValueError as e:
        raise HTTPException(status_code=404, detail=str(e))
    return {
        "space_id": bp.space_id,
        "era_id": bp.era_id,
        "verification_certificate": bp.verification_certificate,
        "world_adapter_handoff": bp.world_adapter_handoff,
    }


@app.post("/api/v1/nodes/{node_id}")
def invoke_single_node(node_id: int, req: BlueprintRequest) -> Dict[str, Any]:
    """Backward-compatible single-node endpoint routed through minimal partial stage execution."""
    if node_id < 1 or node_id > 13:
        raise HTTPException(status_code=400, detail="node_id must be between 1 and 13.")

    node_to_stage = {
        1: ("geography_terrain_api", "stage_7a_terrain_infra", lambda o: o),
        2: ("building_placement_api", "stage_7b_buildings_interiors", lambda o: o["buildings"]),
        3: ("structure_generalization_api", "stage_6_generalization_inference", lambda o: o),
        4: ("building_exterior_api", "stage_7b_buildings_interiors", lambda o: o["exteriors"]),
        5: ("interior_space_api", "stage_7b_buildings_interiors", lambda o: o["interiors"]),
        6: ("object_composition_api", "stage_7c_objects_actors_env", lambda o: o["objects"]),
        7: ("actor_persona_api", "stage_7c_objects_actors_env", lambda o: o["actors"]),
        8: ("behavior_movement_api", "stage_7c_objects_actors_env", lambda o: o["behaviors"]),
        9: ("function_interaction_api", "stage_7d_function_binding", lambda o: o),
        10: ("environment_api", "stage_7c_objects_actors_env", lambda o: o["environment"]),
        11: ("historical_verification_api", "stage_8_historical_verification", lambda o: o["historical_verification"]),
        12: ("integration_verification_api", "stage_8_historical_verification", lambda o: o["integration_verification"]),
        13: ("blueprint_generator_api", "stage_9_blueprint_output", lambda o: o),
    }
    name, target_stage, extractor = node_to_stage[node_id]
    try:
        res = get_pipeline().run_stage(target_stage, req)
    except ValueError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except GeminiProviderError as e:
        code = 503 if e.code == "missing_api_key" else 502
        raise HTTPException(status_code=code, detail=str(e))

    payload = _serialize_stage_output(extractor(res["output"]))
    return {
        "node_id": node_id,
        "node_name": name,
        "mapped_stage_id": target_stage,
        "executed_stages": res["executed_stages"],
        "data": payload,
    }


@app.post("/api/v1/verify")
def verify_blueprint_configuration(req: BlueprintRequest) -> Dict[str, Any]:
    """Standalone Stage 8 Historical (W3C SHACL) + Integration Verification gate."""
    res = get_pipeline().run_stage("stage_8_historical_verification", req)
    s8 = res["output"]
    return {
        "overall_passed": s8["overall_passed"],
        "executed_stages": res["executed_stages"],
        "historical_verification": s8["historical_verification"].model_dump(),
        "integration_verification": s8["integration_verification"].model_dump(),
    }


@app.post("/api/v1/geojson")
def export_geojson(req: BlueprintRequest) -> Dict[str, Any]:
    """Export RFC 7946 GeoJSON FeatureCollection (EPSG:4326) + calibrated KOGL-1 historical map bounds."""
    try:
        bp = get_pipeline().run(req)
    except ValueError as e:
        raise HTTPException(status_code=404, detail=str(e))
    return {
        "geojson": bp.geojson,
        "historical_maps": bp.geography.historical_maps,
        "verification_certificate": bp.verification_certificate,
    }


@app.get("/map", response_class=HTMLResponse)
def live_leaflet_gis_map() -> str:
    """Live Leaflet + OpenStreetMap + Georeferenced Historical Map GIS viewer (dynamically loads KG spaces)."""
    return """<!doctype html>
<html lang="ko">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Historical Space AX — Live OSM + Georeferenced Historical Map GIS</title>
  <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" />
  <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
  <style>
    html,body,#map{margin:0;padding:0;width:100%;height:100%;font-family:system-ui,-apple-system,sans-serif}
    .ctrl{position:fixed;top:12px;right:12px;z-index:1000;background:#fff;border:1px solid #d4d4d8;border-radius:10px;padding:12px 14px;box-shadow:0 6px 20px rgba(0,0,0,.12);width:300px;font-size:12px}
    .ctrl h3{margin:0 0 8px;font-size:13px}
    .row{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:6px 0}
    select,input[type=text],input[type=range]{width:165px}
    .badge{display:inline-block;padding:2px 7px;border-radius:999px;font-size:11px;font-weight:600;background:#dcfce7;color:#166534}
  </style>
</head>
<body>
  <div id="map"></div>
  <div class="ctrl">
    <h3>고지도 + 현대 OSM 실측 GIS</h3>
    <div class="row"><span>공간 (KG 자동)</span><select id="spaceSel"></select></div>
    <div class="row"><span>기준 시점</span><input id="eraInp" type="text" placeholder="자동(KG 최빈연도)" /></div>
    <div class="row"><span>고지도 투명도</span><input id="opacityRng" type="range" min="0" max="100" value="78" /></div>
    <div id="cert" class="row"><span class="badge">로딩 중...</span></div>
  </div>
  <script>
    const map = L.map('map', { zoomControl: true }).setView([0, 0], 2);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 20, attribution: '&copy; OpenStreetMap' }).addTo(map);
    let imgOverlay = null, geoLayer = null;
    async function initSpaces() {
      const h = await (await fetch('/api/v1/health')).json();
      const sel = document.getElementById('spaceSel');
      sel.innerHTML = '';
      for (const sp of (h.available_spaces || [])) {
        const opt = document.createElement('option');
        opt.value = sp.space_id;
        opt.textContent = sp.label;
        sel.appendChild(opt);
      }
      await loadSpace();
    }
    async function loadSpace() {
      const space_id = document.getElementById('spaceSel').value;
      const era = document.getElementById('eraInp').value.trim();
      const res = await fetch('/api/v1/geojson', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({space_id, era}) });
      const data = await res.json();
      if (imgOverlay) map.removeLayer(imgOverlay);
      if (geoLayer) map.removeLayer(geoLayer);
      const hm = data.historical_maps && data.historical_maps[0];
      if (hm) {
        imgOverlay = L.imageOverlay('/assets/maps/' + encodeURIComponent(hm.filename), hm.leaflet_bounds, {
          opacity: document.getElementById('opacityRng').value / 100
        }).addTo(map);
      }
      geoLayer = L.geoJSON(data.geojson, {
        style: f => {
          const p = f.properties;
          if (p.layer === 'block_boundary') return { color:'#f59e0b', weight:2, dashArray:'6 4', fillOpacity:0 };
          if (p.layer === 'infrastructure') {
            if (p.kind === 'Waterway') return { color:'#0284c7', weight:1.5, fillColor:'#38bdf8', fillOpacity:0.45 };
            if (p.kind === 'TransitTrack') return { color:'#d97706', weight:1.5, fillOpacity:0.35 };
            return { color:'#64748b', weight:1, fillColor:'#94a3b8', fillOpacity:0.2 };
          }
          if (p.is_enterable) return { color:'#1d4ed8', weight:2.2, fillColor:'#2563eb', fillOpacity:0.42 };
          if (p.is_evidence_gap_default) return { color:'#b45309', weight:2, dashArray:'4 3', fillColor:'#f59e0b', fillOpacity:0.38 };
          return { color:'#475569', weight:1.5, fillColor:'#64748b', fillOpacity:0.28 };
        },
        onEachFeature: (f, layer) => {
          const p = f.properties;
          layer.bindPopup('<b>' + (p.label || f.id) + '</b><br/>' + (p.building_role || p.kind || p.layer) + (p.disclosure_badge ? '<br/>배지: ' + p.disclosure_badge : ''));
        }
      }).addTo(map);
      map.setView([data.geojson.metadata.origin_lat, data.geojson.metadata.origin_lon], 18);
      const c = data.verification_certificate;
      document.getElementById('cert').innerHTML = '<span class="badge">' + (c.overall_passed ? '고증·고지도 정합 PASS' : '위반 감지') + ' · ' + c.map_aligned_buildings + '동 정렬</span>';
    }
    document.getElementById('spaceSel').addEventListener('change', loadSpace);
    document.getElementById('eraInp').addEventListener('change', loadSpace);
    document.getElementById('opacityRng').addEventListener('input', e => { if (imgOverlay) imgOverlay.setOpacity(e.target.value / 100); });
    initSpaces();
  </script>
</body>
</html>"""


@app.post("/api/v1/sparql")
def run_sparql(req: SparqlRequest) -> Dict[str, Any]:
    """Execute standard W3C SPARQL 1.1 SELECT query over the OWL 2 RL-inferred Knowledge Graph."""
    try:
        rows = get_pipeline().engine.sparql.query_dicts(req.query)
        return {"count": len(rows), "rows": rows}
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"SPARQL error: {e}")
