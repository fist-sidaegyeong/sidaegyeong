"""Implementation of HSO-AX Domain-Agnostic Symbolic & Synthesis Operations.

Backed by W3C OWL 2 RL, SPARQL 1.1 (1st-class RDF only, ZERO JSON blobs), W3C SHACL,
and the domain-agnostic reasoning engines.
"""
from __future__ import annotations

import json
import math
from typing import Any, Dict, List, Optional, Set, Tuple

from rdflib import Graph, Literal, Namespace, RDF, RDFS, URIRef, XSD

from ax_nodes.schemas import (
    ActorBehaviorSpec,
    ActorMovementPathSpec,
    ActorPersonaItem,
    ActorPersonaOutput,
    AllowedCatalogItem,
    BehaviorMovementOutput,
    BlueprintRequest,
    BuildingExteriorOutput,
    BuildingPlacementItem,
    BuildingPlacementOutput,
    EnvironmentProfileOutput,
    ExteriorSpecItem,
    FunctionInteractionOutput,
    GeneralizationItem,
    GeographyTerrainOutput,
    HierarchicalActorNode,
    HierarchicalBuildingNode,
    HierarchicalEnvironmentTree,
    HierarchicalInteriorSpaceNode,
    HierarchicalObjectNode,
    InfraElement,
    IntegrationVerificationOutput,
    InteractionCard,
    InteriorRoomSpec,
    InteriorSpaceItem,
    InteriorSpaceOutput,
    ObjectCompositionOutput,
    ObjectFunctionBinding,
    ObjectStateSpec,
    ObjectStateTransition,
    PlacedObjectItem,
    ProvenanceGuard,
    SpaceEnvironmentNode,
    SpaceHierarchyTree,
    StructureGeneralizationOutput,
    VerificationResult,
)
from ax_nodes.world_adapter import WorldAdapter
from etl.georef import (
    SPACE_GEO_CONFIGS,
    get_space_historical_maps,
    local_to_wgs84,
    rotated_rect_wgs84_ring,
    wgs84_to_local,
    wgs84_wkt_polygon,
)
from kg.sparql_queries import SparqlService
from ontology.reasoner import run_owl2_rl_reasoner, run_shacl_validation
from reasoning.environment_reasoner import EnvironmentReasoner
from reasoning.epistemic_engine import EpistemicEngine
from reasoning.generalization_engine import GeneralizationEngine
from reasoning.spatial_reasoner import SpatialFootprint, SpatialReasoner
from reasoning.temporal_reasoner import TemporalReasoner

HSO = Namespace("https://w3id.org/hso/core#")
INST = Namespace("https://w3id.org/hso/resource/")
GEO = Namespace("http://www.opengis.net/ont/geosparql#")

def _is_unidentified_role(role: str) -> bool:
    r = (role or "").strip().lower()
    return r == "unidentified_map_parcel" or r.startswith("unknown_")


CATEGORY_DEFAULT_STATES: Dict[str, Dict[str, Any]] = {
    "Publication": {
        "initial": "closed_cover",
        "allowed": ["closed_cover", "opened_spread"],
        "descs": {
            "closed_cover": "표지가 덮여 진열·보관된 초기 상태",
            "opened_spread": "표지가 열려 목차와 본문 조판이 드러난 상태",
        },
        "transitions": [
            ("closed_cover", "opened_spread", "표지를 열어 목차·본문 조판 확인"),
            ("opened_spread", "closed_cover", "표지를 닫아 초기 진열 상태로 복귀"),
        ],
    },
    "Equipment": {
        "initial": "standby",
        "allowed": ["standby", "operating"],
        "descs": {"standby": "대기 상태", "operating": "가동·운용 상태"},
        "transitions": [("standby", "operating", "장비 운용 상태 전환")],
    },
    "FoodAndUtensil": {
        "initial": "prepared",
        "allowed": ["prepared", "served"],
        "descs": {"prepared": "조리 준비 상태", "served": "상차림 완료 상태"},
        "transitions": [("prepared", "served", "조리 완료 후 상차림 상태 전환")],
    },
}


def _short_id(uri: Any) -> str:
    s = str(uri or "")
    if "#" in s:
        return s.split("#")[-1]
    return s.rstrip("/").split("/")[-1]


def _parse_allowed_roles(raw: Optional[str]) -> List[str]:
    if not raw:
        return []
    return [r.strip() for r in str(raw).split(",") if r.strip()]


class AXNodeEngine:
    """Encapsulates all symbolic & synthesis operations over the HSO v2.1 Knowledge Graph."""

    def __init__(self, inferred_graph: Graph, raw_graph: Optional[Graph] = None):
        self.g = inferred_graph
        self.raw_g = raw_graph or inferred_graph
        self.sparql = SparqlService(inferred_graph)
        self.epistemic = EpistemicEngine()
        self.generalizer = GeneralizationEngine(graph=self.raw_g)
        self.env_reasoner = EnvironmentReasoner(graph=self.raw_g)
        self.temporal = TemporalReasoner(inferred_graph)
        self.world_adapter = WorldAdapter()

    def _provenance(
        self,
        entity_uri: str,
        raw_status: Any,
        raw_conf: Any,
        raw_disc: Any,
        override_badge: Optional[str] = None,
    ) -> ProvenanceGuard:
        ev_rows = self.sparql.get_evidence_chain(entity_uri)
        assess = self.epistemic.assess(
            entity_uri=entity_uri,
            raw_status=str(raw_status) if raw_status else None,
            raw_conf=float(raw_conf) if raw_conf is not None else None,
            raw_disclosure=str(raw_disc) if raw_disc else None,
            evidence_rows=ev_rows,
        )
        return ProvenanceGuard(
            epistemic_status=assess.epistemic_status,
            tier=assess.tier,
            confidence_score=assess.confidence_score,
            requires_disclosure=assess.requires_disclosure,
            disclosure_badge=override_badge or assess.disclosure_badge,
            source_ids=assess.source_ids,
            publish_ok=assess.publish_ok,
            texture_derivative_allowed=assess.texture_derivative_allowed,
            commercial_allowed=assess.commercial_allowed,
            pii_flagged=assess.pii_flagged,
            warnings=assess.warnings,
        )

    def resolve_block_id(self, requested_space_id: str) -> str:
        if requested_space_id and requested_space_id.strip():
            return requested_space_id.strip()
        first_blk = next(self.raw_g.subjects(RDF.type, HSO.TargetBlock), None)
        if first_blk is None:
            raise ValueError("No hso:TargetBlock defined in the loaded Knowledge Graph.")
        return _short_id(first_blk)

    # =========================================================================
    # STAGE 7a (Node 1): 지리·지형·도로·수로·교량
    # =========================================================================
    def node_01_geography_terrain(self, block_id: str, era: str) -> GeographyTerrainOutput:
        era_info = self.generalizer.resolve_temporal_anchor(era, self.raw_g)
        resolved_block_id = self.resolve_block_id(block_id)
        block_uri = str(INST[f"space/{resolved_block_id}"])
        meta = self.sparql.get_block_meta(block_uri)
        if not meta:
            # Fallback: search any TargetBlock whose short_id matches resolved_block_id
            for blk in self.raw_g.subjects(RDF.type, HSO.TargetBlock):
                if _short_id(blk) == resolved_block_id:
                    block_uri = str(blk)
                    meta = self.sparql.get_block_meta(block_uri)
                    break
        if not meta:
            raise ValueError(f"Unknown space_id '{resolved_block_id}' in Knowledge Graph.")

        geo_cfg = SPACE_GEO_CONFIGS.get(resolved_block_id)
        origin_lat = float(meta["originLat"]) if meta.get("originLat") is not None else (geo_cfg.origin_lat if geo_cfg else 0.0)
        origin_lon = float(meta["originLon"]) if meta.get("originLon") is not None else (geo_cfg.origin_lon if geo_cfg else 0.0)
        historical_maps = get_space_historical_maps(resolved_block_id) if geo_cfg else []

        infra_rows = self.sparql.get_spatial_infrastructure(block_uri, era_info["ref_date"])
        infra_list: List[InfraElement] = []
        seen: Set[str] = set()
        for r in infra_rows:
            uri = str(r["uri"])
            if uri in seen:
                continue
            seen.add(uri)
            x = float(r["x"] or 0.0)
            y = float(r["y"] or 0.0)
            w = float(r["w"] or 4.0)
            d = float(r["d"] or 10.0)
            orient = float(r["orient"] or 0.0)
            if geo_cfg:
                fallback_lat, fallback_lon = local_to_wgs84(resolved_block_id, x, y)
                ring = rotated_rect_wgs84_ring(resolved_block_id, x, y, w, d, orient)
                wkt = str(r["wkt"]) if r.get("wkt") else wgs84_wkt_polygon(resolved_block_id, x, y, w, d, orient)
            else:
                fallback_lat, fallback_lon = origin_lat, origin_lon
                ring = []
                wkt = str(r["wkt"] or "")
            lat = float(r["lat"]) if r.get("lat") is not None else fallback_lat
            lon = float(r["lon"]) if r.get("lon") is not None else fallback_lon
            infra_list.append(
                InfraElement(
                    id=_short_id(uri),
                    uri=uri,
                    kind=_short_id(r["type"]),
                    label=str(r["label"]),
                    x=x,
                    y=y,
                    wgs84_lat=lat,
                    wgs84_lon=lon,
                    width_m=w,
                    depth_m=d,
                    orientation_deg=orient,
                    surface_material=str(r["mat"] or ""),
                    map_verification_status=str(r["mapStatus"]) if r.get("mapStatus") else None,
                    wkt_footprint=wkt,
                    geojson_ring=ring,
                    provenance=self._provenance(uri, r["ep"], r["conf"], r["disc"]),
                )
            )

        topo_links: List[Dict[str, str]] = []
        for pred_name, pred in [
            ("intersectsWith", HSO.intersectsWith),
            ("spansWaterway", HSO.spansWaterway),
            ("carriesTrack", HSO.carriesTrack),
        ]:
            for s, _, o in self.raw_g.triples((None, pred, None)):
                if str(s) in seen or str(o) in seen:
                    topo_links.append({"source": _short_id(s), "relation": pred_name, "target": _short_id(o)})

        return GeographyTerrainOutput(
            block_id=resolved_block_id,
            block_uri=block_uri,
            block_label=str(meta["label"]),
            block_size_m=float(meta["size"] or 150.0),
            origin_lat=origin_lat,
            origin_lon=origin_lon,
            cultural_context=str(meta["ctx"] or "generic_historical"),
            traffic_side=str(meta["traffic"] or "unregulated"),
            signboard_direction=str(meta["signDir"] or "RTL"),
            parent_district=str(meta["parentLabel"]) if meta.get("parentLabel") else None,
            historical_maps=historical_maps,
            infrastructure=infra_list,
            topology_links=topo_links,
        )

    # =========================================================================
    # STAGE 7b (Node 2): 건축물 배치 (1st-Class RDF Parts & InteriorSpaces)
    # =========================================================================
    def node_02_building_placement(
        self,
        req: BlueprintRequest,
        geo: GeographyTerrainOutput,
    ) -> BuildingPlacementOutput:
        era_info = self.generalizer.resolve_temporal_anchor(req.era, self.raw_g)
        rows = self.sparql.get_buildings_and_zones(geo.block_uri, era_info["ref_date"])
        geo_cfg = SPACE_GEO_CONFIGS.get(geo.block_id)

        by_uri: Dict[str, Dict[str, Any]] = {}
        type_priority = {"EnterableBuilding": 4, "ExteriorOnlyBuilding": 3, "OpenAirZone": 2, "HorizonLandmark": 1}
        for r in rows:
            u = str(r["uri"])
            tname = _short_id(r["type"])
            if u not in by_uri or type_priority.get(tname, 0) > type_priority.get(_short_id(by_uri[u]["type"]), 0):
                by_uri[u] = r

        explicit_enterable = set(req.enterable_building_ids) if req.enterable_building_ids is not None else None
        items: List[BuildingPlacementItem] = []

        for uri, r in by_uri.items():
            bid = _short_id(uri)
            tname = _short_id(r["type"])
            role = str(r.get("role") or "unidentified_map_parcel")
            label = str(r["label"])
            zone = str(r.get("zone") or ("horizon_only" if tname == "HorizonLandmark" else "walkable"))
            is_gap_default = _is_unidentified_role(role)
            default_enterable = (tname == "EnterableBuilding")

            if zone == "horizon_only" or tname in ("HorizonLandmark", "OpenAirZone"):
                is_enterable = False
            elif explicit_enterable is not None:
                is_enterable = bid in explicit_enterable
            else:
                is_enterable = default_enterable

            x = float(r["x"] or 0.0)
            y = float(r["y"] or 0.0)
            w = float(r["w"] or 8.0)
            d = float(r["d"] or 8.0)
            h = float(r["h"] or 4.5)
            stories = int(r["stories"]) if r.get("stories") is not None else None
            orient = float(r["orient"] or 0.0)
            dist = float(r["dist"] or round(math.hypot(x, y), 1))

            # Extract 1st-class RDF architectural parts & interior spaces (ZERO JSON blobs!)
            facade_spec = self.sparql.get_building_parts(uri)
            kg_rooms = self.sparql.get_interior_spaces(uri)
            interior_spec: Optional[Dict[str, Any]] = (
                {"rooms": [rm["room_name"] for rm in kg_rooms], "room_specs": kg_rooms}
                if kg_rooms
                else None
            )
            prov = self._provenance(uri, r["ep"], r["conf"], r["disc"])

            user_overridden = False
            override_note: Optional[str] = None
            if bid in req.building_overrides:
                ov = req.building_overrides[bid]
                user_overridden = True
                override_note = ov.note
                if ov.role:
                    role = ov.role
                    inferred = self.generalizer.infer_typology_from_kg(int(era_info["ref_year"]), geo.cultural_context, role=role)
                    vb = inferred.get("variance_bounds", {})
                    if is_gap_default or not facade_spec:
                        facade_spec = {
                            "roof": (vb.get("roof_types") or [None])[0],
                            "walls": (vb.get("wall_materials") or [None])[0],
                            "windows": (vb.get("window_styles") or [None])[0],
                            "entrance": (vb.get("entrance_types") or [None])[0],
                        }
                        facade_spec = {k: v for k, v in facade_spec.items() if v is not None}
                    if is_gap_default or not interior_spec:
                        interior_spec = {"rooms": vb.get("interior_rooms", []) or ["주 공간"]}
                if ov.label:
                    label = ov.label
                if ov.enterable is not None and zone != "horizon_only":
                    is_enterable = ov.enterable
                if ov.height_m is not None:
                    h = float(ov.height_m)
                elif ov.stories is not None:
                    stories = int(ov.stories)
                    h = round(3.4 * ov.stories + 0.8, 1)
                if ov.facade_patch:
                    facade_spec.update(ov.facade_patch)
                if ov.interior_patch:
                    interior_spec = dict(interior_spec or {})
                    interior_spec.update(ov.interior_patch)
                if prov.epistemic_status == "Confirmed":
                    prov.warnings.append("사료 확정 건물에 사용자 커스텀 오버라이드가 적용됨")
                else:
                    prov.disclosure_badge = f"사용자 세팅 ({role}) · 추정 기반"

            if zone != "horizon_only":
                zone = "walkable" if (is_enterable or tname == "OpenAirZone") else "exterior_only"

            if geo_cfg:
                fallback_lat, fallback_lon = local_to_wgs84(geo.block_id, x, y)
                ring = rotated_rect_wgs84_ring(geo.block_id, x, y, w, d, orient)
                wkt = str(r["wkt"]) if r.get("wkt") else wgs84_wkt_polygon(geo.block_id, x, y, w, d, orient)
            else:
                fallback_lat, fallback_lon = geo.origin_lat, geo.origin_lon
                ring = []
                wkt = str(r["wkt"] or "")
            lat = float(r["lat"]) if r.get("lat") is not None else fallback_lat
            lon = float(r["lon"]) if r.get("lon") is not None else fallback_lon

            items.append(
                BuildingPlacementItem(
                    id=bid,
                    uri=uri,
                    label=label,
                    building_role=role,
                    render_zone=zone,
                    is_enterable=is_enterable,
                    is_evidence_gap_default=is_gap_default,
                    user_overridden=user_overridden,
                    x=x,
                    y=y,
                    wgs84_lat=lat,
                    wgs84_lon=lon,
                    width_m=w,
                    depth_m=d,
                    height_m=h,
                    story_count=stories,
                    orientation_deg=orient,
                    distance_from_center_m=dist,
                    faces_road=_short_id(r["facesRoad"]) if r.get("facesRoad") else None,
                    archetype_uri=str(r["arch"]) if r.get("arch") else None,
                    replaces_structure_uri=str(r["replaces"]) if r.get("replaces") else None,
                    map_verification_status=str(r["mapStatus"]) if r.get("mapStatus") else None,
                    wkt_footprint=wkt,
                    geojson_ring=ring,
                    valid_from=str(r["vf"]) if r.get("vf") else None,
                    valid_to=str(r["vt"]) if r.get("vt") else None,
                    raw_facade_spec=facade_spec,
                    raw_interior_spec=interior_spec,
                    override_note=override_note,
                    provenance=prov,
                )
            )

        # Process user-placed parcels directly clicked on georeferenced historical map
        default_road_orient = next((inf.orientation_deg for inf in geo.infrastructure if inf.kind == "Road"), 0.0)
        for lot in req.custom_map_lots:
            lx, ly = wgs84_to_local(geo.block_id, lot.lat, lot.lon) if geo_cfg else (0.0, 0.0)
            orient = lot.orientation_deg if lot.orientation_deg is not None else default_road_orient
            role = lot.role or "unidentified_map_parcel"
            label = lot.label
            is_ent = lot.enterable
            h = lot.height_m
            inferred = self.generalizer.infer_typology_from_kg(int(era_info["ref_year"]), geo.cultural_context, role=role)
            vb = inferred.get("variance_bounds", {})
            facade_spec = {
                "roof": (vb.get("roof_types") or [None])[0],
                "walls": (vb.get("wall_materials") or [None])[0],
                "windows": (vb.get("window_styles") or [None])[0],
                "entrance": (vb.get("entrance_types") or [None])[0],
            }
            facade_spec = {k: v for k, v in facade_spec.items() if v is not None}
            interior_spec = {"rooms": vb.get("interior_rooms", []) or ["주 공간"]}
            override_note = "고지도 실좌표(WGS84) 사용자 직접 배치 필지"

            if lot.id in req.building_overrides:
                ov = req.building_overrides[lot.id]
                if ov.role:
                    role = ov.role
                    inferred = self.generalizer.infer_typology_from_kg(int(era_info["ref_year"]), geo.cultural_context, role=role)
                    vb = inferred.get("variance_bounds", {})
                    facade_spec = {
                        "roof": (vb.get("roof_types") or [None])[0],
                        "walls": (vb.get("wall_materials") or [None])[0],
                    }
                    facade_spec = {k: v for k, v in facade_spec.items() if v is not None}
                    interior_spec = {"rooms": vb.get("interior_rooms", []) or ["주 공간"]}
                if ov.label:
                    label = ov.label
                if ov.enterable is not None:
                    is_ent = ov.enterable
                if ov.height_m is not None:
                    h = float(ov.height_m)
                if ov.note:
                    override_note = ov.note
            if explicit_enterable is not None:
                is_ent = lot.id in explicit_enterable

            ring = rotated_rect_wgs84_ring(geo.block_id, lx, ly, lot.width_m, lot.depth_m, orient) if geo_cfg else []
            wkt = wgs84_wkt_polygon(geo.block_id, lx, ly, lot.width_m, lot.depth_m, orient) if geo_cfg else ""
            items.append(
                BuildingPlacementItem(
                    id=lot.id,
                    uri=str(INST[f"custom/{lot.id}"]),
                    label=label,
                    building_role=role,
                    render_zone="walkable" if is_ent else "exterior_only",
                    is_enterable=is_ent,
                    is_evidence_gap_default=_is_unidentified_role(role),
                    user_overridden=True,
                    x=lx,
                    y=ly,
                    wgs84_lat=round(lot.lat, 7),
                    wgs84_lon=round(lot.lon, 7),
                    width_m=lot.width_m,
                    depth_m=lot.depth_m,
                    height_m=h,
                    orientation_deg=orient,
                    distance_from_center_m=round(math.hypot(lx, ly), 1),
                    faces_road=lot.faces_road,
                    archetype_uri=None,
                    map_verification_status="user_placed_on_map",
                    wkt_footprint=wkt,
                    geojson_ring=ring,
                    raw_facade_spec=facade_spec,
                    raw_interior_spec=interior_spec,
                    override_note=override_note,
                    provenance=ProvenanceGuard(
                        epistemic_status="Estimated",
                        tier="L3",
                        confidence_score=0.5,
                        requires_disclosure=True,
                        disclosure_badge=f"고지도 사용자 배치 ({role}) · 추정",
                    ),
                )
            )

        items.sort(key=lambda b: (0 if b.is_enterable else (1 if b.render_zone == "exterior_only" else 2), b.id))
        return BuildingPlacementOutput(
            total_footprints=len(items),
            enterable_ids=[b.id for b in items if b.is_enterable],
            exterior_only_ids=[b.id for b in items if not b.is_enterable and b.render_zone != "horizon_only"],
            horizon_landmark_ids=[b.id for b in items if b.render_zone == "horizon_only"],
            evidence_gap_default_ids=[b.id for b in items if b.is_evidence_gap_default],
            buildings=items,
        )

    # =========================================================================
    # STAGE 6 (Node 3): 일반화 및 사료 공백 추론
    # =========================================================================
    def node_03_structure_generalization(
        self,
        era: str,
        geo: GeographyTerrainOutput,
        placement: BuildingPlacementOutput,
    ) -> StructureGeneralizationOutput:
        era_info = self.generalizer.resolve_temporal_anchor(era, self.raw_g)
        target_year = int(era_info["ref_year"])

        arch_rows = self.sparql.get_archetypes(geo.cultural_context)
        arch_map: Dict[str, Dict[str, Any]] = {str(r["uri"]): r for r in arch_rows}
        road_width_by_id = {inf.id: inf.width_m for inf in geo.infrastructure if inf.kind in ("Road", "Alley")}

        gen_items: List[GeneralizationItem] = []
        gap_filled = 0

        for b in placement.buildings:
            needs_gen = (
                b.is_evidence_gap_default
                or b.provenance.epistemic_status in ("Generalized", "Estimated")
                or b.user_overridden
            )
            if not needs_gen or b.render_zone == "horizon_only":
                continue

            rw = road_width_by_id.get(b.faces_road) if b.faces_road else None
            inferred = self.generalizer.infer_typology_from_kg(
                target_year,
                geo.cultural_context,
                role=b.building_role,
                road_width_m=rw,
            )
            arch_row = arch_map.get(b.archetype_uri or "")
            arch_uri = str(arch_row["uri"]) if arch_row else inferred.get("archetype_uri")
            arch_lbl = str(arch_row["label"]) if arch_row else (inferred.get("archetype_label") or b.building_role)
            bounds = inferred.get("variance_bounds", {})

            decision = self.generalizer.evaluate_transferability(
                target_year=target_year,
                target_context=geo.cultural_context,
                source_year=target_year,
                source_context=geo.cultural_context,
                archetype_uri=arch_uri or f"role:{b.building_role}",
                archetype_label=arch_lbl,
                variance_bounds=bounds,
                domain_tag=b.building_role,
                existing_rationale=inferred.get("analogy_rationale"),
            )
            if b.is_evidence_gap_default:
                gap_filled += 1

            derived_facade = {
                "roof": (bounds.get("roof_types") or [None])[0],
                "walls": (bounds.get("wall_materials") or [None])[0],
                "windows": (bounds.get("window_styles") or [None])[0],
                "entrance": (bounds.get("entrance_types") or [None])[0],
            }
            derived_facade = {k: v for k, v in derived_facade.items() if v is not None}

            gen_items.append(
                GeneralizationItem(
                    building_id=b.id,
                    building_label=b.label,
                    building_role=b.building_role,
                    is_evidence_gap_fill=b.is_evidence_gap_default,
                    transferable=decision.transferable,
                    archetype_label=decision.archetype_label,
                    variance_bounds=decision.variance_bounds,
                    default_template={
                        "facade": derived_facade,
                        "interior": {"rooms": bounds.get("interior_rooms", [])},
                        "frontage_class": inferred.get("frontage_class"),
                        "empirical_role_candidates": inferred.get("empirical_role_candidates", []),
                    },
                    checked_conditions=decision.checked_conditions,
                    blocking_reasons=decision.blocking_reasons,
                    analogy_rationale=decision.analogy_rationale,
                    disclosure_badge=b.provenance.disclosure_badge or decision.disclosure_badge,
                )
            )

        return StructureGeneralizationOutput(
            generalized_count=len(gen_items),
            evidence_gap_filled_count=gap_filled,
            items=gen_items,
        )

    # =========================================================================
    # STAGE 7b (Node 4): 건축물 외관 스펙 (1st-Class RDF Parts + Generalized Bounds)
    # =========================================================================
    def node_04_building_exterior(
        self,
        placement: BuildingPlacementOutput,
        generalization: StructureGeneralizationOutput,
    ) -> BuildingExteriorOutput:
        gen_by_id = {g.building_id: g for g in generalization.items}
        exteriors: List[ExteriorSpecItem] = []

        for b in placement.buildings:
            spec = dict(b.raw_facade_spec)
            if b.id in gen_by_id:
                gen_fac = gen_by_id[b.id].default_template.get("facade", {})
                for k, v in gen_fac.items():
                    if k not in spec or spec[k] is None:
                        spec[k] = v

            signboards = spec.get("signboards", [])
            if isinstance(signboards, str):
                signboards = [signboards]
            known_keys = {"roof", "walls", "windows", "entrance", "signboards", "lighting", "setback_m"}
            extra = {k: v for k, v in spec.items() if k not in known_keys}

            exteriors.append(
                ExteriorSpecItem(
                    building_id=b.id,
                    building_label=b.label,
                    building_role=b.building_role,
                    roof=spec.get("roof"),
                    walls=spec.get("walls"),
                    windows=spec.get("windows"),
                    entrance=spec.get("entrance"),
                    signboards=signboards,
                    lighting=spec.get("lighting"),
                    setback_m=float(spec["setback_m"]) if spec.get("setback_m") is not None else None,
                    extra=extra,
                    provenance=b.provenance,
                )
            )
        return BuildingExteriorOutput(exteriors=exteriors)

    # =========================================================================
    # STAGE 7b (Node 5): 내부 공간 구획 (InteriorSpace + Allowed Catalog)
    # =========================================================================
    def node_05_interior_space(
        self,
        era: str,
        geo: GeographyTerrainOutput,
        placement: BuildingPlacementOutput,
        generalization: StructureGeneralizationOutput,
    ) -> InteriorSpaceOutput:
        era_info = self.generalizer.resolve_temporal_anchor(era, self.raw_g)
        catalog_rows = self.sparql.get_allowed_object_catalog(era_info["ref_date"])
        gen_by_id = {g.building_id: g for g in generalization.items}

        catalog_by_id: Dict[str, Dict[str, Any]] = {}
        for r in catalog_rows:
            oid = _short_id(r["uri"])
            if oid not in catalog_by_id:
                catalog_by_id[oid] = r

        interiors: List[InteriorSpaceItem] = []
        for b in placement.buildings:
            if not b.is_enterable:
                continue

            ispec = dict(b.raw_interior_spec or {})
            room_specs: List[InteriorRoomSpec] = []
            for rs in ispec.get("room_specs", []):
                room_specs.append(
                    InteriorRoomSpec(
                        interior_space_id=str(rs["id"]),
                        uri=rs.get("uri"),
                        label=str(rs["label"]),
                        room_name=str(rs["room_name"]),
                        environment_conditions=list(rs.get("environment_conditions", [])),
                    )
                )

            rooms = list(ispec.get("rooms", []))
            if not rooms and b.id in gen_by_id:
                rooms = list(gen_by_id[b.id].default_template.get("interior", {}).get("rooms", []))
            if not rooms:
                inferred = self.generalizer.infer_typology_from_kg(int(era_info["ref_year"]), geo.cultural_context, role=b.building_role)
                rooms = list(inferred.get("variance_bounds", {}).get("interior_rooms", [])) or ["주 공간"]

            if not room_specs:
                for idx, rname in enumerate(rooms, start=1):
                    room_specs.append(
                        InteriorRoomSpec(
                            interior_space_id=f"{b.id}_room_{idx}",
                            uri=None,
                            label=f"{b.label} {rname}",
                            room_name=rname,
                            environment_conditions=[],
                        )
                    )

            allowed_catalog: List[AllowedCatalogItem] = []
            for oid, cr in sorted(catalog_by_id.items()):
                aroles = _parse_allowed_roles(cr.get("allowedRoles"))
                if not aroles or b.building_role in aroles or "general" in aroles:
                    allowed_catalog.append(
                        AllowedCatalogItem(
                            id=oid,
                            label=str(cr["label"]),
                            category=_short_id(cr["type"]),
                            allowed_roles=aroles,
                            price_text=str(cr["price"]) if cr.get("price") else None,
                            epistemic_status=_short_id(cr.get("ep")) or "Estimated",
                            disclosure_badge=str(cr["disc"]) if cr.get("disc") else None,
                        )
                    )

            interiors.append(
                InteriorSpaceItem(
                    building_id=b.id,
                    building_label=b.label,
                    building_role=b.building_role,
                    rooms=rooms,
                    room_specs=room_specs,
                    circulation=ispec.get("circulation"),
                    wall_finish=ispec.get("walls"),
                    epistemic_note=ispec.get("epistemic_note"),
                    allowed_object_scope_roles=[b.building_role],
                    allowed_object_catalog=allowed_catalog,
                    provenance=b.provenance,
                )
            )

        return InteriorSpaceOutput(enterable_count=len(interiors), interiors=interiors)

    # =========================================================================
    # STAGE 7c (Node 6): 객체 구성 + 1st-Class ObjectState + InteriorSpace 귀속
    # =========================================================================
    def node_06_object_composition(
        self,
        req: BlueprintRequest,
        geo: GeographyTerrainOutput,
        placement: BuildingPlacementOutput,
        interiors: Optional[InteriorSpaceOutput] = None,
    ) -> ObjectCompositionOutput:
        era_info = self.generalizer.resolve_temporal_anchor(req.era, self.raw_g)
        b_by_id = {b.id: b for b in placement.buildings}
        room_by_bldg: Dict[str, List[str]] = {}
        if interiors:
            for item in interiors.interiors:
                room_by_bldg[item.building_id] = [rs.interior_space_id for rs in item.room_specs]

        catalog_rows = self.sparql.get_allowed_object_catalog(era_info["ref_date"])
        catalog_by_id: Dict[str, Dict[str, Any]] = {}
        for r in catalog_rows:
            oid = _short_id(r["uri"])
            if oid not in catalog_by_id:
                catalog_by_id[oid] = r

        excluded_rows = self.sparql.get_temporally_excluded_objects(geo.block_uri, era_info["ref_date"])
        temporally_excluded = [
            {
                "id": _short_id(r["uri"]),
                "label": str(r["label"]),
                "valid_from": str(r["vf"] or ""),
                "valid_to": str(r["vt"] or ""),
                "reason": f"요청 시대 기준({era_info['ref_date']})과 시간 구간 불일치",
            }
            for r in excluded_rows
        ]
        excluded_by_id = {e["id"]: e for e in temporally_excluded}

        placed_per_bldg: Dict[str, List[Tuple[str, bool]]] = {b.id: [] for b in placement.buildings if b.is_enterable}
        for oid, r in sorted(catalog_by_id.items()):
            loc_id = _short_id(r.get("loc"))
            if loc_id in placed_per_bldg:
                b = b_by_id[loc_id]
                aroles = _parse_allowed_roles(r.get("allowedRoles"))
                if not aroles or b.building_role in aroles or "general" in aroles:
                    placed_per_bldg[loc_id].append((oid, False))

        # Seed role-matched KG catalog items for enterable buildings that have no directly pinned items
        for bid, obj_list in placed_per_bldg.items():
            if not obj_list:
                b = b_by_id[bid]
                for oid, r in sorted(catalog_by_id.items()):
                    aroles = _parse_allowed_roles(r.get("allowedRoles"))
                    if b.building_role in aroles:
                        obj_list.append((oid, False))

        rejected: List[Dict[str, str]] = []
        for bid, ov in req.object_overrides.items():
            b = b_by_id.get(bid)
            if not b:
                rejected.append({"building_id": bid, "object_id": "*", "reason": f"존재하지 않는 건물 ID '{bid}'"})
                continue
            if not b.is_enterable:
                rejected.append({
                    "building_id": bid,
                    "object_id": ",".join(ov.add_object_ids or ov.replace_object_ids or ["*"]),
                    "reason": f"내부 출입 미지정(exterior_only) 건물 '{b.label}'에는 실내 객체를 배치·변경할 수 없습니다.",
                })
                continue

            current_ids = [oid for oid, _ in placed_per_bldg.get(bid, [])]
            if ov.replace_object_ids is not None:
                candidate_ids = list(ov.replace_object_ids)
                customized_set = set(candidate_ids)
            else:
                candidate_ids = [oid for oid in current_ids if oid not in set(ov.remove_object_ids)]
                customized_set = set()
                for add_id in ov.add_object_ids:
                    if add_id not in candidate_ids:
                        candidate_ids.append(add_id)
                        customized_set.add(add_id)

            validated_list: List[Tuple[str, bool]] = []
            for oid in candidate_ids:
                if oid in excluded_by_id:
                    rejected.append({
                        "building_id": bid,
                        "object_id": oid,
                        "reason": f"시대착오 객체 배치 차단: '{excluded_by_id[oid]['label']}' ({excluded_by_id[oid]['reason']})",
                    })
                    continue
                row = catalog_by_id.get(oid)
                if not row:
                    rejected.append({"building_id": bid, "object_id": oid, "reason": f"지식그래프 카탈로그에 없는 객체 ID '{oid}'"})
                    continue
                aroles = _parse_allowed_roles(row.get("allowedRoles"))
                chk = self.generalizer.validate_object_for_building_setting(
                    object_id=oid,
                    object_label=str(row["label"]),
                    object_allowed_roles=aroles,
                    building_role=b.building_role,
                    building_is_enterable=b.is_enterable,
                )
                if not chk["valid"]:
                    rejected.append({"building_id": bid, "object_id": oid, "reason": chk["reason"]})
                    continue
                validated_list.append((oid, oid in customized_set))
            placed_per_bldg[bid] = validated_list

        placed_items: List[PlacedObjectItem] = []
        absent_count = 0
        for bid, pairs in placed_per_bldg.items():
            b = b_by_id[bid]
            room_ids = room_by_bldg.get(bid, [])
            default_room_id = room_ids[0] if room_ids else f"{bid}_room_1"
            for oid, is_custom in pairs:
                r = catalog_by_id[oid]
                obj_uri = str(r["uri"])
                cat = _short_id(r["type"])
                is_absent = (cat == "AbsentObjectSlot")
                if is_absent:
                    absent_count += 1
                raw_state = self.sparql.get_object_states(obj_uri)
                if not raw_state["allowed_states"] and cat in CATEGORY_DEFAULT_STATES:
                    d_st = CATEGORY_DEFAULT_STATES[cat]
                    raw_state = {
                        "initial_state": d_st["initial"],
                        "allowed_states": list(d_st["allowed"]),
                        "state_descriptions": dict(d_st["descs"]),
                        "transitions": [
                            {
                                "from_state": fr,
                                "to_state": to,
                                "trigger_function": "change_state",
                                "visual_change_spec": vs,
                            }
                            for fr, to, vs in d_st["transitions"]
                        ],
                    }
                state_spec = ObjectStateSpec(
                    initial_state=raw_state["initial_state"],
                    allowed_states=raw_state["allowed_states"],
                    state_descriptions=raw_state["state_descriptions"],
                    transitions=[
                        ObjectStateTransition(
                            from_state=t["from_state"],
                            to_state=t["to_state"],
                            trigger_function="change_state",
                            visual_change_spec=t["visual_change_spec"],
                        )
                        for t in raw_state["transitions"]
                    ],
                )
                pub_status = _short_id(r["pubStatus"]) if r.get("pubStatus") else None
                placed_items.append(
                    PlacedObjectItem(
                        id=oid,
                        uri=obj_uri,
                        label=str(r["label"]),
                        category=cat,
                        building_id=bid,
                        interior_space_id=default_room_id,
                        building_label=b.label,
                        building_role=b.building_role,
                        allowed_roles=_parse_allowed_roles(r.get("allowedRoles")),
                        price_text=str(r["price"]) if r.get("price") else None,
                        publication_status=pub_status,
                        state=state_spec,
                        is_absent_slot=is_absent,
                        user_customized=is_custom,
                        valid_from=str(r["vf"]) if r.get("vf") else None,
                        valid_to=str(r["vt"]) if r.get("vt") else None,
                        provenance=self._provenance(obj_uri, r["ep"], r["conf"], r["disc"]),
                    )
                )

        return ObjectCompositionOutput(
            placed_count=len(placed_items),
            absent_slot_count=absent_count,
            objects=placed_items,
            rejected_object_overrides=rejected,
            temporally_excluded_objects=temporally_excluded,
        )

    # =========================================================================
    # STAGE 7c (Node 7 & Node 8): 인물 + 직접 귀속 행동·이동 경로
    # =========================================================================
    def node_08_behavior_movement(
        self,
        era: str,
        geo: GeographyTerrainOutput,
        placement: BuildingPlacementOutput,
    ) -> BehaviorMovementOutput:
        era_info = self.generalizer.resolve_temporal_anchor(era, self.raw_g)
        events = self.sparql.get_events(geo.block_uri, era_info["ref_date"])
        reg_rules = [
            {"id": _short_id(e["uri"]), "label": str(e["label"]), "note": str(e["note"] or "")}
            for e in events
            if _short_id(e["type"]) == "RegulatoryRule"
        ]

        has_tram = any(i.kind == "TransitTrack" for i in geo.infrastructure)
        transit_stats: List[Dict[str, Any]] = []
        if has_tram:
            for row in self.sparql.get_tram_surveys(limit=10):
                transit_stats.append({
                    "id": _short_id(row["uri"]),
                    "stop": str(row["label"]),
                    "boarded": int(row["boarded"]) if row.get("boarded") is not None else None,
                    "alighted": int(row["alighted"]) if row.get("alighted") is not None else None,
                    "through": int(row["through"]) if row.get("through") is not None else None,
                    "hours_counted": int(row["hours"]) if row.get("hours") is not None else None,
                })

        routes = [
            {
                "route_id": f"route_{inf.id}",
                "corridor_id": inf.id,
                "corridor": inf.label,
                "kind": inf.kind,
                "x": inf.x,
                "y": inf.y,
                "flow_rule": f"{geo.traffic_side} 통행" if geo.traffic_side != "unregulated" else "자유 보행",
            }
            for inf in geo.infrastructure
            if inf.kind in ("Road", "Alley", "Bridge")
        ]

        activities = [
            {
                "building_id": b.id,
                "building_label": b.label,
                "role": b.building_role,
                "enterable": b.is_enterable,
                "typical_behavior": "내부 진입·열람·상호작용 가능" if b.is_enterable else "외부 통행·관찰",
            }
            for b in placement.buildings
            if b.render_zone != "horizon_only"
        ]

        return BehaviorMovementOutput(
            traffic_rule=geo.traffic_side,
            pedestrian_routes=routes,
            transit_hub_stats=transit_stats,
            regulatory_rules=reg_rules,
            space_activities=activities,
        )

    def node_07_actor_persona(
        self,
        geo: GeographyTerrainOutput,
        era: str = "",
        placement: Optional[BuildingPlacementOutput] = None,
        behaviors_out: Optional[BehaviorMovementOutput] = None,
        objects_out: Optional[ObjectCompositionOutput] = None,
    ) -> ActorPersonaOutput:
        era_info = self.generalizer.resolve_temporal_anchor(era, self.raw_g)
        rows = self.sparql.get_actors_for_block(geo.block_uri, era_info["ref_date"])
        if not rows:
            # Fallback without date filter if demographic records use year-span or timeless bindings
            rows = self.sparql.get_actors_for_block(geo.block_uri, None)

        corridor_ids = [r["corridor_id"] for r in (behaviors_out.pedestrian_routes if behaviors_out else [])][:5]
        waypoints = [
            {"space_id": r["corridor_id"], "label": r["corridor"], "x": r["x"], "y": r["y"]}
            for r in (behaviors_out.pedestrian_routes if behaviors_out else [])[:5]
        ]
        transit_ref = (behaviors_out.transit_hub_stats[0] if behaviors_out and behaviors_out.transit_hub_stats else None)
        reg_ids = [rr["id"] for rr in (behaviors_out.regulatory_rules if behaviors_out else [])]
        enterable_bldgs = [b for b in (placement.buildings if placement else []) if b.is_enterable]
        first_obj_id = objects_out.objects[0].id if (objects_out and objects_out.objects) else None

        actors: List[ActorPersonaItem] = []
        seen: Set[str] = set()
        for r in rows:
            uri = str(r["uri"])
            if uri in seen:
                continue
            seen.add(uri)
            aid = _short_id(uri)
            prov = self._provenance(uri, r["ep"], r["conf"], r["disc"])

            # Bind Section 1-1 Behaviors directly to this actor_id
            actor_behaviors: List[ActorBehaviorSpec] = [
                ActorBehaviorSpec(
                    behavior_id=f"{aid}_street_transit",
                    label=f"통행 규범 준수 보행 ({geo.traffic_side})",
                    condition=f"traffic_side={geo.traffic_side}",
                    target_space_id=corridor_ids[0] if corridor_ids else geo.block_id,
                    target_object_id=None,
                    rule_source_ids=reg_ids + prov.source_ids,
                )
            ]
            for eb in enterable_bldgs[:2]:
                actor_behaviors.append(
                    ActorBehaviorSpec(
                        behavior_id=f"{aid}_visit_{eb.id}",
                        label=f"{eb.label} 내부 진입 및 관람·열람",
                        condition=f"enterable={eb.id}",
                        target_space_id=eb.id,
                        target_object_id=first_obj_id,
                        rule_source_ids=prov.source_ids,
                    )
                )

            # Bind Section 1-1 Movement Paths directly to this actor_id
            actor_paths: List[ActorMovementPathSpec] = [
                ActorMovementPathSpec(
                    path_id=f"{aid}_primary_corridor_path",
                    label=f"{geo.block_label} 주요 보행 동선",
                    corridor_ids=corridor_ids,
                    traffic_rule=geo.traffic_side,
                    waypoints=waypoints,
                    transit_reference=transit_ref,
                )
            ]

            actors.append(
                ActorPersonaItem(
                    id=aid,
                    uri=uri,
                    label=str(r["label"]),
                    kind=_short_id(r["type"]),
                    location_id=_short_id(r["loc"]),
                    population_ratio=round(float(r["ratio"] or 0.1), 4),
                    roles=[_short_id(r["type"])],
                    costume_norm="KG 원천 인구·복식 사료 기준 (세부 착장은 출처 사료 확인)",
                    behaviors=actor_behaviors,
                    movement_paths=actor_paths,
                    provenance=prov,
                )
            )
        return ActorPersonaOutput(actors=actors)

    # =========================================================================
    # STAGE 7d (Node 9): 7종 표준 Function 바인딩 (객체 ID 확정 후 실행!)
    # =========================================================================
    def node_09_function_interaction(
        self,
        objects: ObjectCompositionOutput,
        placement: BuildingPlacementOutput,
        geo: Optional[GeographyTerrainOutput] = None,
        era: str = "",
    ) -> FunctionInteractionOutput:
        """Bind the 7 standard hso:InteractionFunctionType functions strictly by confirmed object_id."""
        era_info = self.generalizer.resolve_temporal_anchor(era, self.raw_g)
        events = self.sparql.get_events(geo.block_uri, era_info["ref_date"], limit=10) if geo else []
        discontinuity_barriers = self.generalizer.extract_discontinuity_barriers(self.raw_g)
        b_by_id = {b.id: b for b in placement.buildings}

        bindings: List[ObjectFunctionBinding] = []
        cards: List[InteractionCard] = []
        fn_counts: Dict[str, int] = {}

        def _add_binding(b: ObjectFunctionBinding, target_label: str, building_id: str, category: str, price: Optional[str]) -> None:
            bindings.append(b)
            fn_counts[b.function_type] = fn_counts.get(b.function_type, 0) + 1
            cards.append(
                InteractionCard(
                    target_id=b.object_id,
                    target_label=target_label,
                    building_id=building_id,
                    category=category,
                    interaction_type=b.function_type,
                    display_title=b.title,
                    historical_info=b.payload,
                    price_context=price,
                    target_state_key=b.target_state_key,
                    source_urls=b.source_urls,
                    publish_ok=b.publish_ok,
                    blocked_reason=b.blocked_reason,
                    epistemic_tier=b.epistemic_tier,
                    disclosure_badge=b.disclosure_badge,
                    source_ids=b.source_ids,
                )
            )

        for obj in objects.objects:
            ev_rows = self.sparql.get_evidence_chain(obj.uri)
            parent_b = b_by_id.get(obj.building_id)

            # 1) show_info — always bound to confirmed object_id
            info_parts = [f"분류: {obj.category}", f"소속 공간: {obj.building_label}"]
            if obj.valid_from or obj.valid_to:
                info_parts.append(f"유효 기간: {obj.valid_from or '?'} ~ {obj.valid_to or '?'}")
            if obj.publication_status:
                info_parts.append(f"간행 상태: {obj.publication_status}")
            if obj.price_text:
                info_parts.append(f"가격 사료: {obj.price_text}")
            _add_binding(
                ObjectFunctionBinding(
                    object_id=obj.id,
                    function_type="show_info",
                    title=f"{obj.label} 고증 정보",
                    payload=" · ".join(info_parts),
                    epistemic_tier=obj.provenance.tier,
                    disclosure_badge=obj.provenance.disclosure_badge,
                    source_ids=obj.provenance.source_ids,
                ),
                obj.label,
                obj.building_id,
                obj.category,
                obj.price_text,
            )

            # 2) open_source — strictly gated by publish_ok, LicensePolicy, and PII check!
            allowed_urls: List[str] = []
            blocked_reasons: List[str] = []
            for row in ev_rows:
                lic = self.epistemic.short_name(row.get("lic"), "")
                is_pii = row.get("pii") is True or str(row.get("pii")).lower() == "true"
                is_pub_ok = row.get("publish_ok") is not False and str(row.get("publish_ok")).lower() != "false"
                url = str(row.get("url") or "").strip()
                if is_pii:
                    blocked_reasons.append("실존 인물 PII 포함 출처 원문 노출 차단")
                elif not is_pub_ok or lic in ("KOGL4", "CC_BY_NC_Internal", "CheckRequired", "KOGL2"):
                    blocked_reasons.append(f"라이선스/공개 게이트 차단({lic or 'publish_ok=false'})")
                elif url:
                    allowed_urls.append(url)
            if ev_rows:
                can_open = (len(blocked_reasons) == 0) and obj.provenance.publish_ok and (not obj.provenance.pii_flagged)
                _add_binding(
                    ObjectFunctionBinding(
                        object_id=obj.id,
                        function_type="open_source",
                        title=f"{obj.label} 원천 사료 열람",
                        payload=(
                            f"공개 허용 원천 사료 {len(allowed_urls)}건 연결"
                            if can_open
                            else f"원문 직접 노출 차단: {'; '.join(sorted(set(blocked_reasons)) or ['비공개/권리확인 필요'])}"
                        ),
                        source_urls=allowed_urls if can_open else [],
                        publish_ok=can_open,
                        blocked_reason=None if can_open else "; ".join(sorted(set(blocked_reasons))),
                        epistemic_tier=obj.provenance.tier,
                        disclosure_badge=obj.provenance.disclosure_badge,
                        source_ids=obj.provenance.source_ids,
                    ),
                    obj.label,
                    obj.building_id,
                    obj.category,
                    obj.price_text,
                )

            # 3) inspect_object — bound to physical/tangible objects
            if not obj.is_absent_slot:
                _add_binding(
                    ObjectFunctionBinding(
                        object_id=obj.id,
                        function_type="inspect_object",
                        title=f"{obj.label} 상세 관찰",
                        payload=f"초기 상태={obj.state.initial_state or 'default'}, 상태 수={len(obj.state.allowed_states)}, 세부 재질/외형 관찰 명세",
                        epistemic_tier=obj.provenance.tier,
                        disclosure_badge=obj.provenance.disclosure_badge,
                        source_ids=obj.provenance.source_ids,
                    ),
                    obj.label,
                    obj.building_id,
                    obj.category,
                    obj.price_text,
                )

            # 4) change_state — ONLY bound when 1st-class ObjectState has transitions (satisfies SHACL ChangeStateBindingShape!)
            if obj.state.transitions:
                first_tr = obj.state.transitions[0]
                _add_binding(
                    ObjectFunctionBinding(
                        object_id=obj.id,
                        function_type="change_state",
                        title=f"{obj.label} 상태 전환 ({first_tr.from_state} → {first_tr.to_state})",
                        payload=first_tr.visual_change_spec or f"{first_tr.from_state}에서 {first_tr.to_state}로 상태 전환",
                        target_state_key=first_tr.to_state,
                        epistemic_tier=obj.provenance.tier,
                        disclosure_badge=obj.provenance.disclosure_badge,
                        source_ids=obj.provenance.source_ids,
                    ),
                    obj.label,
                    obj.building_id,
                    obj.category,
                    obj.price_text,
                )

            # 5) show_process — bound to food/craft/equipment objects
            if obj.category in ("FoodAndUtensil", "Equipment"):
                _add_binding(
                    ObjectFunctionBinding(
                        object_id=obj.id,
                        function_type="show_process",
                        title=f"{obj.label} 제작·조리 과정",
                        payload=f"{obj.building_role} 공간 내 {obj.label} 조리/운용 공정 명세",
                        epistemic_tier=obj.provenance.tier,
                        disclosure_badge=obj.provenance.disclosure_badge,
                        source_ids=obj.provenance.source_ids,
                    ),
                    obj.label,
                    obj.building_id,
                    obj.category,
                    obj.price_text,
                )

            # 6) compare — bound when parent building has era-replacement or discontinuity peer comparison
            if parent_b and (parent_b.replaces_structure_uri or discontinuity_barriers):
                _add_binding(
                    ObjectFunctionBinding(
                        object_id=obj.id,
                        function_type="compare",
                        title=f"{obj.label} 시기·유형 비교",
                        payload=f"기준 시점({era_info['ref_year']}년)과 KG 구조 불연속/동시대 비교 사례 대비",
                        epistemic_tier=obj.provenance.tier,
                        disclosure_badge=obj.provenance.disclosure_badge,
                        source_ids=obj.provenance.source_ids,
                    ),
                    obj.label,
                    obj.building_id,
                    obj.category,
                    obj.price_text,
                )

            # 7) trigger_event — bound when publication status is censored/suspended or historical event links exist
            if obj.publication_status in ("StatusSuspended", "StatusConfiscated", "StatusDiscontinued") or events:
                ev_label = (
                    f"간행물 검열/정간 상태({obj.publication_status})"
                    if obj.publication_status in ("StatusSuspended", "StatusConfiscated", "StatusDiscontinued")
                    else str(events[0]["label"])
                )
                _add_binding(
                    ObjectFunctionBinding(
                        object_id=obj.id,
                        function_type="trigger_event",
                        title=f"{obj.label} 연관 역사 사건 호출",
                        payload=f"연계 사건/규범 명세: {ev_label}",
                        epistemic_tier=obj.provenance.tier,
                        disclosure_badge=obj.provenance.disclosure_badge,
                        source_ids=obj.provenance.source_ids,
                    ),
                    obj.label,
                    obj.building_id,
                    obj.category,
                    obj.price_text,
                )

        # Bind show_info & compare cards for horizon landmarks
        for b in placement.buildings:
            if b.render_zone == "horizon_only":
                _add_binding(
                    ObjectFunctionBinding(
                        object_id=b.id,
                        function_type="show_info",
                        title=f"{b.label} 원경 지형 정보",
                        payload=f"원경 랜드마크 ({b.distance_from_center_m}m, 방위 {b.orientation_deg}°)",
                        epistemic_tier=b.provenance.tier,
                        disclosure_badge=b.provenance.disclosure_badge,
                        source_ids=b.provenance.source_ids,
                    ),
                    b.label,
                    b.id,
                    "HorizonLandmark",
                    None,
                )

        return FunctionInteractionOutput(
            total_interactive_items=len(cards),
            function_type_counts=fn_counts,
            bindings=bindings,
            cards=cards,
        )

    # =========================================================================
    # STAGE 7c (Node 10): 공간별 환경 조건 (Per-Space Environment Reasoner)
    # =========================================================================
    def node_10_environment(self, era: str, geo: GeographyTerrainOutput) -> EnvironmentProfileOutput:
        era_info = self.generalizer.resolve_temporal_anchor(era, self.raw_g)
        ctx = geo.cultural_context
        env_res = self.env_reasoner.compute_for_block(geo.block_uri, era_info["ref_date"], self.raw_g)
        climate = {
            "ref_date": era_info["ref_date"],
            "weather_observation": env_res.weather_observation,
            "astronomy": env_res.astronomy,
            "electricity_indicators_count": len(env_res.electricity_indicators),
            "per_space_conditions": {
                sp_id: [
                    {"type": c.condition_type, "label": c.label, "attributes": c.attributes, "source_uris": c.source_uris}
                    for c in conds
                ]
                for sp_id, conds in env_res.per_space_conditions.items()
            },
        }
        return EnvironmentProfileOutput(
            era_label=era_info["label"],
            cultural_context=ctx,
            lighting_profile=env_res.summary_lighting,
            surface_profile=env_res.summary_surface,
            climate_baseline=climate,
            district_contrast_note=f"KG 실측 기상·전력·공간별 환경 조건 {sum(len(v) for v in env_res.per_space_conditions.values())}건 기반 산출",
        )

    # =========================================================================
    # STAGE 8 (Node 11): 고증 검증 가드레일 (W3C OWL 2 RL + SHACL + ObjectState/Function Check)
    # =========================================================================
    def node_11_historical_verification(
        self,
        req: BlueprintRequest,
        geo: GeographyTerrainOutput,
        placement: BuildingPlacementOutput,
        generalization: StructureGeneralizationOutput,
        objects: ObjectCompositionOutput,
        functions: Optional[FunctionInteractionOutput] = None,
    ) -> VerificationResult:
        era_info = self.generalizer.resolve_temporal_anchor(req.era, self.raw_g)
        scene_g = Graph()
        scene_g.bind("hso", HSO)
        scene_g.bind("inst", INST)

        blk_uri = URIRef(geo.block_uri)
        scene_g.add((blk_uri, RDF.type, HSO.TargetBlock))
        scene_g.add((blk_uri, HSO.blockSizeM, Literal(str(geo.block_size_m), datatype=XSD.decimal)))

        sc_uri = INST[f"scene/eval_{geo.block_id}_{era_info['era_id']}"]
        scene_g.add((sc_uri, RDF.type, HSO.SceneContext))
        scene_g.add((sc_uri, HSO.locatedIn, blk_uri))
        scene_g.add((sc_uri, HSO.targetDateTime, Literal(f"{era_info['ref_date']}T12:00:00+00:00", datatype=XSD.dateTime)))

        gen_by_id = {g.building_id: g for g in generalization.items}
        ep_map = {
            "Confirmed": HSO.Confirmed,
            "Generalized": HSO.Generalized,
            "Estimated": HSO.Estimated,
            "Conflicted": HSO.Conflicted,
            "Prohibited": HSO.Prohibited,
        }

        for b in placement.buildings:
            bu = URIRef(b.uri)
            scene_g.add((bu, RDF.type, HSO.EnterableBuilding if b.is_enterable else HSO.ExteriorOnlyBuilding))
            scene_g.add((bu, RDFS.label, Literal(b.label, lang="ko")))
            scene_g.add((bu, HSO.placedInScene, sc_uri))
            scene_g.add((bu, HSO.renderZone, Literal(b.render_zone)))
            scene_g.add((bu, HSO.distanceFromCenterM, Literal(str(b.distance_from_center_m), datatype=XSD.decimal)))
            scene_g.add((bu, HSO.hasEpistemicStatus, ep_map.get(b.provenance.epistemic_status, HSO.Estimated)))
            if b.provenance.disclosure_badge:
                scene_g.add((bu, HSO.disclosureLabel, Literal(b.provenance.disclosure_badge, lang="ko")))
            if b.valid_from:
                scene_g.add((bu, HSO.validFrom, Literal(b.valid_from, datatype=XSD.date)))
            if b.valid_to:
                scene_g.add((bu, HSO.validTo, Literal(b.valid_to, datatype=XSD.date)))
            if b.provenance.epistemic_status == "Generalized":
                rat = gen_by_id[b.id].analogy_rationale if b.id in gen_by_id else "동시대 유형 일반화"
                scene_g.add((bu, HSO.analogyRationale, Literal(rat, lang="ko")))

        obj_uri_by_id: Dict[str, URIRef] = {}
        for obj in objects.objects:
            ou = URIRef(obj.uri)
            obj_uri_by_id[obj.id] = ou
            scene_g.add((ou, RDF.type, HSO[obj.category]))
            scene_g.add((ou, RDFS.label, Literal(obj.label, lang="ko")))
            scene_g.add((ou, HSO.placedInScene, sc_uri))
            scene_g.add((ou, HSO.hasEpistemicStatus, ep_map.get(obj.provenance.epistemic_status, HSO.Estimated)))
            if obj.provenance.disclosure_badge:
                scene_g.add((ou, HSO.disclosureLabel, Literal(obj.provenance.disclosure_badge, lang="ko")))
            if obj.valid_from:
                scene_g.add((ou, HSO.validFrom, Literal(obj.valid_from, datatype=XSD.date)))
            if obj.valid_to:
                scene_g.add((ou, HSO.validTo, Literal(obj.valid_to, datatype=XSD.date)))
            if obj.provenance.epistemic_status == "Generalized":
                scene_g.add((ou, HSO.analogyRationale, Literal("동시대 동일 권역 사료 일반화", lang="ko")))

            # Emit 1st-class ObjectState nodes into scene_g for SHACL ObjectStateShape & ChangeStateBindingShape!
            for idx_st, sk in enumerate(obj.state.allowed_states):
                stu = INST[f"scene_state/{obj.id}_{idx_st}"]
                scene_g.add((stu, RDF.type, HSO.ObjectState))
                scene_g.add((stu, RDFS.label, Literal(obj.state.state_descriptions.get(sk, sk), lang="ko")))
                scene_g.add((stu, HSO.stateKey, Literal(sk)))
                scene_g.add((ou, HSO.hasState, stu))
                if obj.state.initial_state == sk:
                    scene_g.add((ou, HSO.initialState, stu))

        # Emit Stage 7d Function bindings into scene_g for SHACL InteractionFunctionShape & ChangeStateBindingShape!
        if functions:
            for idx_fn, bnd in enumerate(functions.bindings):
                ou = obj_uri_by_id.get(bnd.object_id)
                if ou is None:
                    continue
                fnu = INST[f"scene_fn/{bnd.object_id}_{bnd.function_type}_{idx_fn}"]
                scene_g.add((fnu, RDF.type, HSO.InteractionFunction))
                scene_g.add((fnu, HSO.hasFunctionType, HSO[bnd.function_type]))
                scene_g.add((fnu, HSO.interactionPayload, Literal(bnd.payload, lang="ko")))
                scene_g.add((ou, HSO.hasInteraction, fnu))

        # Optional synthetic violation injection for negative verification testing
        for idx, inj in enumerate(req.injected_test_violations, 1):
            iu = INST[f"injected/test_{idx}"]
            kind = inj.get("type", "anachronism")
            scene_g.add((iu, RDF.type, HSO.EnterableBuilding))
            scene_g.add((iu, RDFS.label, Literal(inj.get("label", f"주입 위반 테스트 {idx}"), lang="ko")))
            scene_g.add((iu, HSO.placedInScene, sc_uri))
            if kind == "anachronism":
                scene_g.add((iu, HSO.hasEpistemicStatus, HSO.Confirmed))
                future_default = f"{int(era_info['ref_year']) + 10}-01-01"
                scene_g.add((iu, HSO.validFrom, Literal(inj.get("valid_from", future_default), datatype=XSD.date)))
            elif kind == "missing_disclosure":
                scene_g.add((iu, HSO.hasEpistemicStatus, HSO.Estimated))
            elif kind == "kogl4_derivative":
                su = INST[f"injected/src_kogl4_{idx}"]
                scene_g.add((su, RDF.type, HSO.PhotoSource))
                scene_g.add((su, RDF.type, HSO.HistoricalSource))
                scene_g.add((su, RDFS.label, Literal("공공누리 4유형 원천 사진", lang="ko")))
                scene_g.add((su, HSO.hasDateSemantics, HSO.CaptureOrEventDate))
                scene_g.add((su, HSO.hasLicensePolicy, HSO.KOGL4))
                scene_g.add((iu, HSO.hasEpistemicStatus, HSO.Confirmed))
                scene_g.add((iu, HSO.supportedBy, su))
                scene_g.add((iu, HSO.usesDerivative3DTexture, Literal(True)))
            elif kind == "walkable_out_of_bounds":
                scene_g.add((iu, HSO.hasEpistemicStatus, HSO.Confirmed))
                scene_g.add((iu, HSO.renderZone, Literal("walkable")))
                scene_g.add((iu, HSO.distanceFromCenterM, Literal(str(inj.get("distance_m", 1500.0)), datatype=XSD.decimal)))
            elif kind == "pii_exposure":
                scene_g.add((iu, HSO.hasEpistemicStatus, HSO.Confirmed))
                scene_g.add((iu, HSO.exposesRealPersonPII, Literal(True)))
            elif kind == "prohibited":
                scene_g.add((iu, HSO.hasEpistemicStatus, HSO.Prohibited))
            elif kind == "change_state_without_state":
                fnu = INST[f"injected/fn_bad_{idx}"]
                scene_g.add((iu, HSO.hasEpistemicStatus, HSO.Confirmed))
                scene_g.add((fnu, RDF.type, HSO.InteractionFunction))
                scene_g.add((fnu, HSO.hasFunctionType, HSO.change_state))
                scene_g.add((fnu, HSO.interactionPayload, Literal("상태 없는 change_state 주입", lang="ko")))
                scene_g.add((iu, HSO.hasInteraction, fnu))

        _, owl_rep = run_owl2_rl_reasoner(scene_g)
        shacl_rep = run_shacl_validation(scene_g, use_owlrl_inference=True)

        ex_rows = self.sparql.get_exclusions_for_space(geo.block_uri, era_info["ref_date"])
        active_exclusions = [
            {
                "id": _short_id(r["uri"]),
                "label": str(r["label"]),
                "category": str(r["cat"] or ""),
                "reason": str(r["reason"] or ""),
                "inherited_from": _short_id(r["scope"]),
            }
            for r in ex_rows
        ]
        gaps = self.temporal.check_evidence_gaps(int(era_info["ref_year"]))

        return VerificationResult(
            passed=shacl_rep.conforms,
            shacl_conforms=shacl_rep.conforms,
            owl_rl_inferred_triples=owl_rep.inferred_triples,
            violations=shacl_rep.violations,
            warnings=shacl_rep.warnings,
            active_exclusions=active_exclusions,
            evidence_gaps_noted=len(gaps),
        )

    # =========================================================================
    # STAGE 8 (Node 12): 통합 정합성 검증
    # =========================================================================
    def node_12_integration_verification(
        self,
        geo: GeographyTerrainOutput,
        placement: BuildingPlacementOutput,
        interiors: InteriorSpaceOutput,
        objects: ObjectCompositionOutput,
        hist_ver: VerificationResult,
    ) -> IntegrationVerificationOutput:
        errors: List[str] = []
        warnings: List[str] = []

        sr = SpatialReasoner(block_size_m=geo.block_size_m)
        kind_map = {
            "Road": "road",
            "Alley": "alley",
            "Waterway": "waterway",
            "Bridge": "bridge",
            "TransitTrack": "track",
            "UtilityPole": "zone",
        }
        footprints = [
            SpatialFootprint(
                uri=inf.uri,
                label=inf.label,
                kind=kind_map.get(inf.kind, "zone"),
                x=inf.x,
                y=inf.y,
                width=inf.width_m,
                depth=inf.depth_m,
                height=0.0,
                orientation_deg=inf.orientation_deg,
                render_zone="walkable",
                map_verification_status=inf.map_verification_status,
            )
            for inf in geo.infrastructure
        ] + [
            SpatialFootprint(
                uri=b.uri,
                label=b.label,
                kind="horizon" if b.render_zone == "horizon_only" else ("zone" if b.building_role == "night_market" else "building"),
                x=b.x,
                y=b.y,
                width=b.width_m,
                depth=b.depth_m,
                height=b.height_m,
                orientation_deg=b.orientation_deg,
                render_zone=b.render_zone,
                faces_road=b.faces_road,
                map_verification_status=b.map_verification_status,
            )
            for b in placement.buildings
        ]
        srep = sr.validate_layout(footprints)
        errors.extend(srep.boundary_violations)
        errors.extend(srep.map_alignment_violations)
        warnings.extend(srep.collision_warnings)

        enterable_set = set(placement.enterable_ids)
        interior_set = {i.building_id for i in interiors.interiors}
        obj_scope_ok = True
        if enterable_set != interior_set:
            obj_scope_ok = False
            errors.append(f"진입 가능 건물({sorted(enterable_set)})과 내부 공간 생성 목록({sorted(interior_set)}) 불일치")

        b_by_id = {b.id: b for b in placement.buildings}
        for obj in objects.objects:
            if obj.building_id not in enterable_set:
                obj_scope_ok = False
                errors.append(f"외부 전용 건물 '{obj.building_id}'에 실내 객체 '{obj.label}'가 잘못 배치됨")
            b = b_by_id.get(obj.building_id)
            if b and obj.allowed_roles and b.building_role not in obj.allowed_roles and "general" not in obj.allowed_roles:
                obj_scope_ok = False
                errors.append(f"객체 '{obj.label}'가 건물 세팅('{b.building_role}') 허용 범위를 벗어남")

        if objects.rejected_object_overrides:
            for rej in objects.rejected_object_overrides:
                warnings.append(f"사용자 객체 오버라이드 거절됨 [{rej['building_id']}/{rej['object_id']}]: {rej['reason']}")

        ctx_ok = len(hist_ver.violations) == 0
        lic_ok = all(
            "License Violation" not in v.get("message", "") and "Privacy Violation" not in v.get("message", "")
            for v in hist_ver.violations
        )
        if not lic_ok:
            errors.append("라이선스(KOGL4 3D 파생) 또는 실존 인물 PII 위반이 고증 검증에서 적발됨")

        return IntegrationVerificationOutput(
            passed=(len(errors) == 0 and hist_ver.passed),
            spatial_consistent=(len(srep.boundary_violations) == 0 and len(srep.map_alignment_violations) == 0),
            map_alignment_consistent=(len(srep.map_alignment_violations) == 0),
            map_aligned_buildings=srep.map_aligned_count,
            object_scope_consistent=obj_scope_ok,
            context_consistent=ctx_ok,
            license_pii_consistent=lic_ok,
            map_alignment_violations=srep.map_alignment_violations,
            errors=errors,
            warnings=warnings,
            inferred_spatial_relations=srep.inferred_relations,
        )

    # =========================================================================
    # STAGE 9 HELPERS: Section 1-1 Hierarchical Tree + GeoJSON + PR #8 World Adapter
    # =========================================================================
    def build_space_hierarchy_tree(
        self,
        era_info: Dict[str, Any],
        geo: GeographyTerrainOutput,
        placement: BuildingPlacementOutput,
        exteriors: BuildingExteriorOutput,
        interiors: InteriorSpaceOutput,
        objects: ObjectCompositionOutput,
        actors: ActorPersonaOutput,
        functions: FunctionInteractionOutput,
        environment: EnvironmentProfileOutput,
    ) -> SpaceHierarchyTree:
        ext_by_bldg = {e.building_id: e for e in exteriors.exteriors}
        int_by_bldg = {i.building_id: i for i in interiors.interiors}
        fn_by_obj: Dict[str, List[ObjectFunctionBinding]] = {}
        for bnd in functions.bindings:
            fn_by_obj.setdefault(bnd.object_id, []).append(bnd)

        objs_by_room: Dict[Tuple[str, str], List[HierarchicalObjectNode]] = {}
        for obj in objects.objects:
            rm_key = (obj.building_id, obj.interior_space_id or f"{obj.building_id}_room_1")
            objs_by_room.setdefault(rm_key, []).append(
                HierarchicalObjectNode(
                    object_id=obj.id,
                    uri=obj.uri,
                    label=obj.label,
                    category=obj.category,
                    building_id=obj.building_id,
                    interior_space_id=rm_key[1],
                    attributes={
                        "allowed_roles": obj.allowed_roles,
                        "price_text": obj.price_text,
                        "publication_status": obj.publication_status,
                        "valid_from": obj.valid_from,
                        "valid_to": obj.valid_to,
                        "is_absent_slot": obj.is_absent_slot,
                    },
                    state=obj.state,
                    provenance=obj.provenance,
                    functions=fn_by_obj.get(obj.id, []),
                )
            )

        hier_buildings: List[HierarchicalBuildingNode] = []
        for b in placement.buildings:
            ext = ext_by_bldg.get(b.id)
            ext_dict = (
                {
                    "roof": ext.roof,
                    "walls": ext.walls,
                    "windows": ext.windows,
                    "entrance": ext.entrance,
                    "signboards": ext.signboards,
                    "lighting": ext.lighting,
                    "setback_m": ext.setback_m,
                    "extra": ext.extra,
                }
                if ext
                else {}
            )
            hier_rooms: List[HierarchicalInteriorSpaceNode] = []
            int_item = int_by_bldg.get(b.id)
            if int_item:
                for rs in int_item.room_specs:
                    hier_rooms.append(
                        HierarchicalInteriorSpaceNode(
                            interior_space_id=rs.interior_space_id,
                            uri=rs.uri,
                            label=rs.label,
                            room_name=rs.room_name,
                            circulation=int_item.circulation,
                            wall_finish=int_item.wall_finish,
                            environment_conditions=rs.environment_conditions,
                            objects=objs_by_room.get((b.id, rs.interior_space_id), []),
                        )
                    )

            hier_buildings.append(
                HierarchicalBuildingNode(
                    building_id=b.id,
                    uri=b.uri,
                    label=b.label,
                    building_role=b.building_role,
                    render_zone=b.render_zone,
                    is_enterable=b.is_enterable,
                    is_evidence_gap_default=b.is_evidence_gap_default,
                    footprint={
                        "x": b.x,
                        "y": b.y,
                        "wgs84_lat": b.wgs84_lat,
                        "wgs84_lon": b.wgs84_lon,
                        "width_m": b.width_m,
                        "depth_m": b.depth_m,
                        "height_m": b.height_m,
                        "story_count": b.story_count,
                        "orientation_deg": b.orientation_deg,
                        "faces_road": b.faces_road,
                    },
                    exterior_structure=ext_dict,
                    interior_spaces=hier_rooms,
                    provenance=b.provenance,
                )
            )

        hier_actors = [
            HierarchicalActorNode(
                actor_id=a.id,
                uri=a.uri,
                label=a.label,
                kind=a.kind,
                social_attributes={
                    "population_ratio": a.population_ratio,
                    "roles": a.roles,
                    "location_id": a.location_id,
                },
                appearance_costume={"costume_norm": a.costume_norm},
                behaviors=a.behaviors,
                movement_paths=a.movement_paths,
                provenance=a.provenance,
            )
            for a in actors.actors
        ]

        raw_per_space = environment.climate_baseline.get("per_space_conditions", {})
        hier_env = HierarchicalEnvironmentTree(
            block_weather_baseline=environment.climate_baseline.get("weather_observation"),
            astronomy=environment.climate_baseline.get("astronomy"),
            electricity_indicators_count=int(environment.climate_baseline.get("electricity_indicators_count", 0)),
            lighting_summary=environment.lighting_profile,
            surface_summary=environment.surface_profile,
            per_space_conditions=[
                SpaceEnvironmentNode(space_id=sp_id, conditions=conds)
                for sp_id, conds in raw_per_space.items()
            ],
        )

        return SpaceHierarchyTree(
            spec_only_boundary=True,
            space_id=geo.block_id,
            space_label=geo.block_label,
            era_id=era_info["era_id"],
            era_ref_year=int(era_info["ref_year"]),
            cultural_context=geo.cultural_context,
            terrain_infrastructure=[
                {
                    "id": inf.id,
                    "kind": inf.kind,
                    "label": inf.label,
                    "x": inf.x,
                    "y": inf.y,
                    "width_m": inf.width_m,
                    "depth_m": inf.depth_m,
                    "orientation_deg": inf.orientation_deg,
                    "surface_material": inf.surface_material,
                }
                for inf in geo.infrastructure
            ],
            buildings=hier_buildings,
            actors=hier_actors,
            environment=hier_env,
        )

    def build_world_adapter_handoff(
        self,
        geo: GeographyTerrainOutput,
        placement: BuildingPlacementOutput,
        objects: ObjectCompositionOutput,
        actors: ActorPersonaOutput,
        functions: FunctionInteractionOutput,
    ) -> Dict[str, Any]:
        fn_types_by_obj: Dict[str, List[str]] = {}
        for bnd in functions.bindings:
            lst = fn_types_by_obj.setdefault(bnd.object_id, [])
            if bnd.function_type not in lst:
                lst.append(bnd.function_type)

        bldg_inputs = [
            {
                "id": b.id,
                "label": b.label,
                "enterable": b.is_enterable,
                "local_x": b.x,
                "local_y": b.y,
                "width_m": b.width_m,
                "depth_m": b.depth_m,
                "height_m": b.height_m,
                "orientation_deg": b.orientation_deg,
            }
            for b in placement.buildings
            if b.render_zone != "horizon_only"
        ]
        zone_inputs = [
            {
                "id": b.id,
                "label": b.label,
                "local_x": b.x,
                "local_y": b.y,
            }
            for b in placement.buildings
            if b.render_zone == "horizon_only"
        ]
        obj_inputs = [
            {
                "id": o.id,
                "label": o.label,
                "building_id": o.building_id,
                "interior_space_id": o.interior_space_id,
                "interaction_functions": fn_types_by_obj.get(o.id, ["show_info"]),
            }
            for o in objects.objects
        ]
        infra_inputs = [
            {
                "id": inf.id,
                "label": inf.label,
                "local_x": inf.x,
                "local_y": inf.y,
            }
            for inf in geo.infrastructure
        ]
        actor_inputs = [
            {"id": a.id, "label": a.label}
            for a in actors.actors
        ]
        return self.world_adapter.adapt_entities(
            buildings=bldg_inputs,
            objects=obj_inputs,
            infra=infra_inputs,
            zones=zone_inputs,
            actors=actor_inputs,
        )

    def node_13_build_geojson(
        self,
        geo: GeographyTerrainOutput,
        placement: BuildingPlacementOutput,
        objects: ObjectCompositionOutput,
    ) -> Dict[str, Any]:
        geo_cfg = SPACE_GEO_CONFIGS.get(geo.block_id)
        obj_counts: Dict[str, int] = {}
        for o in objects.objects:
            obj_counts[o.building_id] = obj_counts.get(o.building_id, 0) + 1

        features: List[Dict[str, Any]] = []
        if geo_cfg:
            block_ring = rotated_rect_wgs84_ring(geo.block_id, 0.0, 0.0, geo.block_size_m, geo.block_size_m, 0.0)
            features.append({
                "type": "Feature",
                "id": geo.block_id,
                "geometry": {"type": "Polygon", "coordinates": [block_ring]},
                "properties": {
                    "layer": "block_boundary",
                    "label": geo.block_label,
                    "block_size_m": geo.block_size_m,
                    "origin_lat": geo.origin_lat,
                    "origin_lon": geo.origin_lon,
                    "cultural_context": geo.cultural_context,
                },
            })

        for inf in geo.infrastructure:
            ring = inf.geojson_ring or (
                rotated_rect_wgs84_ring(geo.block_id, inf.x, inf.y, inf.width_m, inf.depth_m, inf.orientation_deg)
                if geo_cfg
                else []
            )
            geom = {"type": "Polygon", "coordinates": [ring]} if ring else {"type": "Point", "coordinates": [inf.wgs84_lon, inf.wgs84_lat]}
            features.append({
                "type": "Feature",
                "id": inf.id,
                "geometry": geom,
                "properties": {
                    "layer": "infrastructure",
                    "kind": inf.kind,
                    "label": inf.label,
                    "surface_material": inf.surface_material,
                    "orientation_deg": inf.orientation_deg,
                    "wgs84_lat": inf.wgs84_lat,
                    "wgs84_lon": inf.wgs84_lon,
                    "map_verification_status": inf.map_verification_status,
                    "epistemic_status": inf.provenance.epistemic_status,
                },
            })

        for b in placement.buildings:
            if b.render_zone == "horizon_only" or not geo_cfg:
                geom = {"type": "Point", "coordinates": [b.wgs84_lon, b.wgs84_lat]}
                layer = "horizon_landmark" if b.render_zone == "horizon_only" else "building"
            else:
                ring = b.geojson_ring or rotated_rect_wgs84_ring(
                    geo.block_id, b.x, b.y, b.width_m, b.depth_m, b.orientation_deg
                )
                geom = {"type": "Polygon", "coordinates": [ring]}
                layer = "building"

            features.append({
                "type": "Feature",
                "id": b.id,
                "geometry": geom,
                "properties": {
                    "layer": layer,
                    "label": b.label,
                    "building_role": b.building_role,
                    "render_zone": b.render_zone,
                    "is_enterable": b.is_enterable,
                    "is_evidence_gap_default": b.is_evidence_gap_default,
                    "user_overridden": b.user_overridden,
                    "height_m": b.height_m,
                    "orientation_deg": b.orientation_deg,
                    "faces_road": b.faces_road,
                    "wgs84_lat": b.wgs84_lat,
                    "wgs84_lon": b.wgs84_lon,
                    "map_verification_status": b.map_verification_status,
                    "epistemic_status": b.provenance.epistemic_status,
                    "disclosure_badge": b.provenance.disclosure_badge,
                    "placed_object_count": obj_counts.get(b.id, 0),
                },
            })

        return {
            "type": "FeatureCollection",
            "metadata": {
                "crs": "EPSG:4326",
                "space_id": geo.block_id,
                "origin_lat": geo.origin_lat,
                "origin_lon": geo.origin_lon,
                "historical_maps": [m["map_id"] for m in geo.historical_maps],
            },
            "features": features,
        }
