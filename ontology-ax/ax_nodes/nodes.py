"""Implementation of HSO-AX Domain-Agnostic Symbolic & Synthesis Operations.

Backed by W3C OWL 2 RL, SPARQL 1.1 (1st-class RDF only, ZERO JSON blobs), W3C SHACL,
and the domain-agnostic reasoning engines.
"""
from __future__ import annotations

from datetime import date
import json
import math
import re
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
    OFFICIAL_OBJECT_CATEGORIES,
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
from reasoning.interior_layout_reasoner import (
    InteriorLayoutReasoner,
    catalog_role_priority,
    classify_functional_family,
    infer_default_exterior_spec,
)
from reasoning.spatial_reasoner import SpatialFootprint, SpatialReasoner
from reasoning.temporal_reasoner import TemporalReasoner
from reasoning.urban_layout_reasoner import UrbanLayoutReasoner

HSO = Namespace("https://w3id.org/hso/core#")
INST = Namespace("https://w3id.org/hso/resource/")
GEO = Namespace("http://www.opengis.net/ont/geosparql#")

def _is_unidentified_role(role: str) -> bool:
    r = (role or "").strip().lower()
    return r == "unidentified_map_parcel" or r.startswith("unknown_")


def _classify_evidence_tier(epistemic_status: str) -> str:
    if epistemic_status == "Confirmed":
        return "verified_primary"
    if epistemic_status in ("Generalized", "Estimated"):
        return "curated_or_estimated"
    return "general_context"


def _slugify_token(text: str) -> str:
    s = re.sub(r"[^a-z0-9_]+", "_", (text or "").strip().lower())
    s = re.sub(r"_+", "_", s).strip("_")
    return s or "item"


def _build_day_evening_state(
    day_desc: str,
    evening_desc: str,
    sunset_hour: float = 18.0,
) -> Tuple[ObjectStateSpec, Dict[str, str]]:
    h_int = int(sunset_hour)
    m_int = int(round((sunset_hour - h_int) * 60))
    sunset_txt = f"{h_int:02d}:{m_int:02d}"
    spec = ObjectStateSpec(
        initial_state="day",
        allowed_states=["day", "evening"],
        state_descriptions={
            "day": day_desc,
            "evening": evening_desc,
        },
        transitions=[
            ObjectStateTransition(
                from_state="day",
                to_state="evening",
                trigger_function="change_state",
                visual_change_spec=f"일몰({sunset_txt}) 이후 야간 상태 전환: {evening_desc}",
            ),
            ObjectStateTransition(
                from_state="evening",
                to_state="day",
                trigger_function="change_state",
                visual_change_spec=f"주간 상태 복귀: {day_desc}",
            ),
        ],
    )
    return spec, {"day": day_desc, "evening": evening_desc}


def _generic_role_functional_slots(
    role: str,
    *,
    is_enterable: bool,
    has_electric: bool,
    heating_active: bool,
) -> List[Dict[str, Any]]:
    """Domain-agnostic functional object slot inference from generic building_role tokens.

    ZERO hardcoded place names, eras, or region-specific nouns. Uses only universal
    architectural/functional typology tokens so any era/region KG synthesizes balanced
    7-category interior/exterior interactive objects with Day<->Evening state specs.
    """
    r = (role or "").strip().lower()
    light_term = "전등" if has_electric else "등화"
    slots: List[Dict[str, Any]] = []

    is_hospitality = any(k in r for k in ("restaurant", "eatery", "tavern", "food", "grocery", "dining", "cafe", "inn"))
    is_cultural = any(k in r for k in ("theater", "cinema", "auditorium", "bookstore", "library", "print", "press", "publisher"))
    is_transport = any(k in r for k in ("auto", "garage", "transport", "port", "dock", "station", "carriage", "stable", "warehouse"))
    is_civic = any(k in r for k in ("police", "post", "bank", "finance", "credit", "civic", "office", "hall", "court", "clinic", "medical"))
    is_residential = any(k in r for k in ("residential", "house", "hanok", "dwelling", "home"))

    if is_enterable:
        # Tier 1 enterable: cover core interior & exterior facade categories
        slots.append({
            "slug_suffix": "facade_lighting",
            "label_suffix": f"출입구 {light_term}·셔터 설비",
            "category": "Equipment",
            "placement_scope": "exterior_facade",
            "day_desc": "주간 영업 개방 및 자연광 노출 상태",
            "evening_desc": f"일몰 이후 출입구 {light_term} 점등 및 야간 운영 상태",
        })
        slots.append({
            "slug_suffix": "primary_furniture",
            "label_suffix": "실내 주 집기·좌석/진열대",
            "category": "Furniture",
            "placement_scope": "interior",
            "day_desc": "주간 방문객 이용 배치 상태",
            "evening_desc": "야간 실내 조명 아래 정돈·이용 상태",
        })
        slots.append({
            "slug_suffix": "daily_counter_item",
            "label_suffix": "영업·생활 일상 소품",
            "category": "EverydayItem",
            "placement_scope": "interior",
            "day_desc": "주간 사용 중 배치 상태",
            "evening_desc": "야간 정리·보관 상태",
        })
        if is_hospitality or is_residential:
            slots.append({
                "slug_suffix": "food_utensil_set",
                "label_suffix": "식기·음식 상차림 도구",
                "category": "FoodAndUtensil",
                "placement_scope": "interior",
                "day_desc": "주간 조리·제공 준비 상태",
                "evening_desc": "저녁 식사·접객 상차림 상태",
            })
        if is_cultural or is_civic:
            slots.append({
                "slug_suffix": "posted_notice_print",
                "label_suffix": "게시·안내 인쇄물",
                "category": "Publication",
                "placement_scope": "exterior_facade",
                "day_desc": "주간 외부 게시·열람 상태",
                "evening_desc": f"야간 {light_term} 아래 게시 상태",
            })
        if heating_active:
            slots.append({
                "slug_suffix": "seasonal_heating_fixture",
                "label_suffix": "계절 난방·화기 설비",
                "category": "Equipment",
                "placement_scope": "interior",
                "day_desc": "주간 저온 대비 보온 대기 상태",
                "evening_desc": "야간 기온 하강 대응 난방 가동 상태",
            })
    else:
        # Tier 2 exterior-interactive: 1-2 exterior-facing interactive props (plus KG Signboard = 2-3 total)
        slots.append({
            "slug_suffix": "exterior_shutter_lamp",
            "label_suffix": f"외부 점두 {light_term}·차양 설비",
            "category": "Equipment",
            "placement_scope": "exterior_facade",
            "day_desc": "주간 점두 개방·차양 전개 상태",
            "evening_desc": f"일몰 이후 외부 {light_term} 점등·덧문 전환 상태",
        })
        if is_transport:
            slots.append({
                "slug_suffix": "exterior_service_vehicle",
                "label_suffix": "전면 대기 운송 차량/수레",
                "category": "Vehicle",
                "placement_scope": "exterior_facade",
                "day_desc": "주간 전면 도로변 대기·출입 상태",
                "evening_desc": "야간 차고 입고·등화 점등 상태",
            })
        elif is_hospitality:
            slots.append({
                "slug_suffix": "exterior_service_utensil",
                "label_suffix": "점두 차림·가마/식기 진열",
                "category": "FoodAndUtensil",
                "placement_scope": "exterior_facade",
                "day_desc": "주간 점두 조리·안내 상태",
                "evening_desc": "저녁 영업 호객·점등 상태",
            })
        elif is_cultural or is_civic:
            slots.append({
                "slug_suffix": "exterior_display_stand",
                "label_suffix": "전면 진열·게시 게시판",
                "category": "Furniture",
                "placement_scope": "exterior_facade",
                "day_desc": "주간 외부 열람 개방 상태",
                "evening_desc": "야간 마감·덧문 보호 상태",
            })
        else:
            slots.append({
                "slug_suffix": "exterior_goods_display",
                "label_suffix": "점두 상품·일상 진열품",
                "category": "EverydayItem",
                "placement_scope": "exterior_facade",
                "day_desc": "주간 도로변 진열 상태",
                "evening_desc": "야간 실내 반입·정리 상태",
            })

    return slots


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
        self.interior_layout = InteriorLayoutReasoner()
        self.urban_layout = UrbanLayoutReasoner(graph=self.raw_g)
        self.world_adapter = WorldAdapter()
        self._last_placed_story_places: Dict[str, Dict[str, Any]] = {}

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
    def node_01_geography_terrain(
        self,
        block_id: str,
        era: str,
        block_size_override_m: Optional[float] = None,
    ) -> GeographyTerrainOutput:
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
            block_size_m=(
                float(block_size_override_m)
                if block_size_override_m is not None
                else float(meta["size"] or 150.0)
            ),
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

            vf_str = str(r["vf"]) if r.get("vf") else None
            vt_str = str(r["vt"]) if r.get("vt") else None
            ref_yr_str = str(era_info["ref_year"])
            default_era_variant = (
                vf_str[:4] if (vf_str and len(vf_str) >= 4 and vf_str[:4].isdigit()) else ref_yr_str
            )
            if zone == "horizon_only" or tname in ("HorizonLandmark", "OpenAirZone"):
                spatial_tier = "horizon_zone"
                is_interactive = True
            elif is_enterable:
                spatial_tier = "tier_1_enterable"
                is_interactive = True
            elif not is_gap_default or user_overridden:
                spatial_tier = "tier_2_exterior_interactive"
                is_interactive = True
            else:
                spatial_tier = "tier_3_background_infill"
                is_interactive = False

            day_evening_states: Dict[str, str] = {}
            if spatial_tier in ("tier_1_enterable", "tier_2_exterior_interactive"):
                day_evening_states = {
                    "day": "주간 영업·개방 상태 (자연광·출입구 개방·덧문 해제)",
                    "evening": "일몰 이후 야간 상태 (외부·실내 등화 점등, 일부 점포 덧문·셔터 전환)",
                }

            items.append(
                BuildingPlacementItem(
                    id=bid,
                    uri=uri,
                    label=label,
                    building_role=role,
                    render_zone=zone,
                    spatial_tier=spatial_tier,
                    interactive=is_interactive,
                    is_enterable=is_enterable,
                    is_evidence_gap_default=is_gap_default,
                    user_overridden=user_overridden,
                    default_era_variant=default_era_variant,
                    day_evening_states=day_evening_states,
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
                    valid_from=vf_str,
                    valid_to=vt_str,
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
            custom_tier = (
                "tier_1_enterable"
                if is_ent
                else ("tier_2_exterior_interactive" if not _is_unidentified_role(role) else "tier_3_background_infill")
            )
            items.append(
                BuildingPlacementItem(
                    id=lot.id,
                    uri=str(INST[f"custom/{lot.id}"]),
                    label=label,
                    building_role=role,
                    render_zone="walkable" if is_ent else "exterior_only",
                    spatial_tier=custom_tier,
                    interactive=(custom_tier != "tier_3_background_infill"),
                    is_enterable=is_ent,
                    is_evidence_gap_default=_is_unidentified_role(role),
                    user_overridden=True,
                    default_era_variant=str(era_info["ref_year"]),
                    day_evening_states=(
                        {"day": "주간 영업·개방 상태", "evening": "일몰 이후 야간 등화 상태"}
                        if custom_tier != "tier_3_background_infill"
                        else {}
                    ),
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

        # Autonomously place requested narrative/story places via urban-morphology rules (zero deletions)
        self._last_placed_story_places = {}
        if req.requested_story_places:
            placed_stories = self.urban_layout.place_story_places(
                story_requests=req.requested_story_places,
                geo=geo,
                existing_buildings=items,
                preserved_empty_zones=req.preserved_empty_zones,
                block_size_m=geo.block_size_m,
            )
            for sp_rec in placed_stories:
                sp_id = sp_rec["id"]
                self._last_placed_story_places[sp_id] = sp_rec
                role = sp_rec["role"]
                label = sp_rec["label"]
                is_ent = bool(sp_rec["enterable"])
                h = float(sp_rec["height_m"])
                sx, sy = float(sp_rec["x"]), float(sp_rec["y"])
                sw, sd = float(sp_rec["width_m"]), float(sp_rec["depth_m"])
                orient = float(sp_rec["orientation_deg"])
                inferred = self.generalizer.infer_typology_from_kg(
                    int(era_info["ref_year"]), geo.cultural_context, role=role
                )
                vb = inferred.get("variance_bounds", {})
                facade_spec = {
                    "roof": (vb.get("roof_types") or [None])[0],
                    "walls": (vb.get("wall_materials") or [None])[0],
                    "windows": (vb.get("window_styles") or [None])[0],
                    "entrance": (vb.get("entrance_types") or [None])[0],
                }
                facade_spec = {k: v for k, v in facade_spec.items() if v is not None}
                interior_spec = {"rooms": vb.get("interior_rooms", []) or ["주 공간"]} if is_ent else None

                if sp_id in req.building_overrides:
                    ov = req.building_overrides[sp_id]
                    if ov.role:
                        role = ov.role
                    if ov.label:
                        label = ov.label
                    if ov.enterable is not None:
                        is_ent = ov.enterable
                    if ov.height_m is not None:
                        h = float(ov.height_m)
                    if ov.facade_patch:
                        facade_spec.update(ov.facade_patch)
                    if ov.interior_patch:
                        interior_spec = dict(interior_spec or {})
                        interior_spec.update(ov.interior_patch)

                if geo_cfg:
                    slat, slon = local_to_wgs84(geo.block_id, sx, sy)
                    sring = rotated_rect_wgs84_ring(geo.block_id, sx, sy, sw, sd, orient)
                    swkt = wgs84_wkt_polygon(geo.block_id, sx, sy, sw, sd, orient)
                else:
                    slat, slon = geo.origin_lat, geo.origin_lon
                    sring = []
                    swkt = ""
                sp_tier = "tier_1_enterable" if is_ent else "tier_2_exterior_interactive"
                items.append(
                    BuildingPlacementItem(
                        id=sp_id,
                        uri=str(INST[f"story_place/{sp_id}"]),
                        label=label,
                        building_role=role,
                        render_zone="walkable" if is_ent else "exterior_only",
                        spatial_tier=sp_tier,
                        interactive=True,
                        is_enterable=is_ent,
                        is_evidence_gap_default=False,
                        user_overridden=False,
                        default_era_variant=str(era_info["ref_year"]),
                        day_evening_states={
                            "day": "주간 영업·생활 개방 상태 (자연광·출입구 개방)",
                            "evening": "일몰 이후 야간 상태 (실내·출입구 등화 점등)",
                        },
                        x=sx,
                        y=sy,
                        wgs84_lat=slat,
                        wgs84_lon=slon,
                        width_m=sw,
                        depth_m=sd,
                        height_m=h,
                        orientation_deg=orient,
                        distance_from_center_m=round(math.hypot(sx, sy), 1),
                        faces_road=sp_rec.get("faces_road"),
                        archetype_uri=inferred.get("archetype_uri"),
                        map_verification_status="autonomous_morphology_placed",
                        wkt_footprint=swkt,
                        geojson_ring=sring,
                        raw_facade_spec=facade_spec,
                        raw_interior_spec=interior_spec,
                        override_note=sp_rec.get("placement_rationale"),
                        provenance=ProvenanceGuard(
                            epistemic_status="Generalized",
                            tier="L2",
                            confidence_score=0.65,
                            requires_disclosure=True,
                            disclosure_badge="서사 추정 배치",
                        ),
                    )
                )

        items.sort(key=lambda b: (0 if b.is_enterable else (1 if b.render_zone == "exterior_only" else 2), b.id))
        tier_counts: Dict[str, int] = {}
        for b in items:
            tier_counts[b.spatial_tier] = tier_counts.get(b.spatial_tier, 0) + 1
        return BuildingPlacementOutput(
            total_footprints=len(items),
            enterable_ids=[b.id for b in items if b.is_enterable],
            exterior_only_ids=[b.id for b in items if not b.is_enterable and b.render_zone != "horizon_only"],
            horizon_landmark_ids=[b.id for b in items if b.render_zone == "horizon_only"],
            evidence_gap_default_ids=[b.id for b in items if b.is_evidence_gap_default],
            tier_counts=tier_counts,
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
        geo: Optional[GeographyTerrainOutput] = None,
    ) -> BuildingExteriorOutput:
        gen_by_id = {g.building_id: g for g in generalization.items}
        cultural_ctx = geo.cultural_context if geo else ""
        exteriors: List[ExteriorSpecItem] = []

        for b in placement.buildings:
            spec = dict(b.raw_facade_spec)
            if b.id in gen_by_id:
                gen_fac = gen_by_id[b.id].default_template.get("facade", {})
                for k, v in gen_fac.items():
                    if k not in spec or spec[k] is None:
                        spec[k] = v

            # Fill missing exterior architectural fields domain-agnostically (never overwrite KG triples!)
            if b.spatial_tier != "horizon_zone":
                sp_meta = self._last_placed_story_places.get(b.id, {})
                defaults = infer_default_exterior_spec(
                    building_role=b.building_role,
                    cultural_context=cultural_ctx,
                    height_m=b.height_m,
                    contrast_tier=sp_meta.get("contrast_tier"),
                )
                for k, v in defaults.items():
                    if not spec.get(k):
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
            sp_meta = self._last_placed_story_places.get(b.id, {})
            contrast_tier = sp_meta.get("contrast_tier")
            part = self.interior_layout.partition_building_interior(
                building_id=b.id,
                building_label=b.label,
                building_role=b.building_role,
                width_m=b.width_m,
                depth_m=b.depth_m,
                height_m=b.height_m,
                cultural_context=geo.cultural_context,
                contrast_tier=contrast_tier,
                existing_kg_rooms=ispec.get("room_specs", []),
            )

            room_specs: List[InteriorRoomSpec] = [
                InteriorRoomSpec(
                    interior_space_id=str(rm["interior_space_id"]),
                    uri=rm.get("uri"),
                    label=str(rm["label"]),
                    room_name=str(rm["room_name"]),
                    zone_role=rm.get("zone_role"),
                    bounds_local_m=dict(rm.get("bounds_local_m", {})),
                    floor_finish=rm.get("floor_finish"),
                    wall_finish=rm.get("wall_finish"),
                    lighting_fixture=rm.get("lighting_fixture"),
                    environment_conditions=list(rm.get("environment_conditions", [])),
                )
                for rm in part["rooms"]
            ]
            rooms = [rs.room_name for rs in room_specs]

            allowed_catalog: List[AllowedCatalogItem] = []
            for oid, cr in sorted(catalog_by_id.items()):
                aroles = _parse_allowed_roles(cr.get("allowedRoles"))
                if catalog_role_priority(b.building_role, aroles, item_category=_short_id(cr["type"])) is not None:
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
                    circulation=ispec.get("circulation") or part["circulation"],
                    wall_finish=ispec.get("walls") or part["wall_finish"],
                    floor_finish=part["floor_finish"],
                    interior_envelope_m=part["envelope_m"],
                    epistemic_note=ispec.get("epistemic_note"),
                    allowed_object_scope_roles=[b.building_role],
                    allowed_object_catalog=allowed_catalog,
                    provenance=b.provenance,
                )
            )

        return InteriorSpaceOutput(enterable_count=len(interiors), interiors=interiors)

    # =========================================================================
    # STAGE 7c (Node 6): 객체 구성 + 1st-Class ObjectState + 3-Tier/7-Category 합성
    # =========================================================================
    def node_06_object_composition(
        self,
        req: BlueprintRequest,
        geo: GeographyTerrainOutput,
        placement: BuildingPlacementOutput,
        interiors: Optional[InteriorSpaceOutput] = None,
        environment: Optional[EnvironmentProfileOutput] = None,
        remediation_directives: Optional[Dict[str, Any]] = None,
    ) -> ObjectCompositionOutput:
        era_info = self.generalizer.resolve_temporal_anchor(req.era, self.raw_g)
        ref_date_str = str(era_info["ref_date"])
        ref_date_obj = self.temporal.parse_iso_date(ref_date_str)
        b_by_id = {b.id: b for b in placement.buildings}
        story_tier_by_id = {sp.id: sp.contrast_tier for sp in req.requested_story_places}
        room_specs_by_bldg: Dict[str, List[InteriorRoomSpec]] = {}
        room_by_bldg: Dict[str, List[str]] = {}
        if interiors:
            for item in interiors.interiors:
                room_specs_by_bldg[item.building_id] = list(item.room_specs)
                room_by_bldg[item.building_id] = [rs.interior_space_id for rs in item.room_specs]

        # Per-(building_id, room_id) metric collision & host-surface trackers
        room_floor_polys: Dict[Tuple[str, str], List[List[Tuple[float, float]]]] = {}
        room_host_surfaces: Dict[Tuple[str, str], Dict[str, Tuple[float, float, float]]] = {}
        room_surface_slot_idx: Dict[Tuple[str, str, str], int] = {}

        def _pick_room_and_place(
            bid: str,
            preferred_zone: str,
            size_m: Sequence[float],
            surface: str,
            anchor: str = "center",
        ) -> Tuple[str, List[float], List[float], float]:
            specs = room_specs_by_bldg.get(bid, [])
            b_ref = b_by_id.get(bid)
            chosen_rs: Optional[InteriorRoomSpec] = None
            if specs:
                chosen_rs = next((rs for rs in specs if rs.zone_role == preferred_zone), None)
                if chosen_rs is None and preferred_zone in ("counter", "kitchen"):
                    chosen_rs = next((rs for rs in specs if rs.zone_role == "main"), None)
                if chosen_rs is None:
                    chosen_rs = next((rs for rs in specs if rs.zone_role == "main"), specs[0])
            rm_id = chosen_rs.interior_space_id if chosen_rs else f"{bid}_room_1"
            if chosen_rs and chosen_rs.bounds_local_m:
                rbounds = chosen_rs.bounds_local_m
            else:
                bw = float(b_ref.width_m) if b_ref else 8.0
                bd = float(b_ref.depth_m) if b_ref else 8.0
                rbounds = {
                    "x_min": round(-bw / 2.0 + 0.35, 2),
                    "x_max": round(bw / 2.0 - 0.35, 2),
                    "y_min": round(-bd / 2.0 + 0.35, 2),
                    "y_max": round(bd / 2.0 - 0.35, 2),
                    "ceiling_h_m": round(min(max((float(b_ref.height_m) if b_ref else 4.0) - 0.8, 2.6), 4.0), 2),
                }
            rk = (bid, rm_id)
            polys = room_floor_polys.setdefault(rk, [])
            hosts = room_host_surfaces.setdefault(rk, {})
            sk = (bid, rm_id, surface)
            s_idx = room_surface_slot_idx.get(sk, 0)
            room_surface_slot_idx[sk] = s_idx + 1
            pos, clamped_sz, rot = self.interior_layout.assign_item_placement_in_room(
                room_bounds=rbounds,
                size_m=size_m,
                surface=surface,
                anchor=anchor,
                occupied_floor_polys=polys,
                host_surfaces=hosts,
                slot_index=s_idx,
            )
            return rm_id, pos, clamped_sz, rot

        def _facade_anchor_pos(b_ref: PlacedBuildingItem, size_m: Sequence[float], anchor: str = "front_center") -> List[float]:
            bw = float(b_ref.width_m)
            bd = float(b_ref.depth_m)
            bh = float(b_ref.height_m)
            fx = 0.0
            if anchor == "front_right":
                fx = round(bw * 0.25, 2)
            elif anchor == "left":
                fx = round(-bw * 0.25, 2)
            fy = round(-bd / 2.0 - float(size_m[1]) / 2.0, 2)
            fz = round(min(max(bh * 0.55, 1.8), 3.2), 2)
            return [fx, fy, fz]

        # Extract seasonal/diurnal cues (domain-agnostic, from EnvironmentReasoner)
        sd_ctx = (environment.seasonal_diurnal_context if environment else {}) or {}
        diurnal = sd_ctx.get("diurnal_cycle") or {}
        sunset_hour = float(diurnal.get("sunset_hour", 18.0))
        has_electric = diurnal.get("evening_lighting_mode", "electric_and_lamp") == "electric_and_lamp"
        heating_active = bool(sd_ctx.get("heating_active", False))
        pruned_uris: Set[str] = set((remediation_directives or {}).get("prune_object_uris", []))

        catalog_rows = self.sparql.get_allowed_object_catalog(ref_date_str)
        catalog_by_id: Dict[str, Dict[str, Any]] = {}
        for r in catalog_rows:
            oid = _short_id(r["uri"])
            if oid not in catalog_by_id:
                catalog_by_id[oid] = r

        excluded_rows = self.sparql.get_temporally_excluded_objects(geo.block_uri, ref_date_str)
        temporally_excluded = [
            {
                "id": _short_id(r["uri"]),
                "uri": str(r["uri"]),
                "label": str(r["label"]),
                "category": _short_id(r.get("type")) or "Publication",
                "valid_from": str(r["vf"] or ""),
                "valid_to": str(r["vt"] or ""),
                "reason": f"요청 시대 기준({ref_date_str})과 시간 구간 불일치",
            }
            for r in excluded_rows
        ]
        excluded_by_id = {e["id"]: e for e in temporally_excluded}

        # 1) Layer 1 Routing: KG Direct Objects for Tier 1 Enterable Buildings (primary-role affinity routing!)
        enterable_bldgs = [b for b in placement.buildings if b.is_enterable]
        placed_per_bldg: Dict[str, List[Tuple[str, bool]]] = {b.id: [] for b in enterable_bldgs}
        assigned_kg_oids: Set[str] = set()

        # Pass 1a: Directly pinned KG items (hso:locatedIn an enterable building)
        for oid, r in sorted(catalog_by_id.items()):
            loc_id = _short_id(r.get("loc"))
            if loc_id in placed_per_bldg:
                b = b_by_id[loc_id]
                aroles = _parse_allowed_roles(r.get("allowedRoles"))
                cat = _short_id(r["type"])
                if catalog_role_priority(b.building_role, aroles, item_category=cat) is not None:
                    placed_per_bldg[loc_id].append((oid, False))
                    assigned_kg_oids.add(oid)

        # Pass 1b: Unpinned KG items -> route to the highest-priority (lowest-rank) enterable building
        # (e.g., bookstore beats theater for Publication items instead of alphabetical stealing!)
        for oid, r in sorted(catalog_by_id.items()):
            if oid in assigned_kg_oids:
                continue
            aroles = _parse_allowed_roles(r.get("allowedRoles"))
            cat = _short_id(r["type"])
            best_bid: Optional[str] = None
            best_rank: Optional[Tuple[int, str]] = None
            for b in enterable_bldgs:
                pr = catalog_role_priority(b.building_role, aroles, item_category=cat)
                if pr is None:
                    continue
                cand_key = (pr, b.id)
                if best_rank is None or cand_key < best_rank:
                    best_rank = cand_key
                    best_bid = b.id
            if best_bid is not None:
                placed_per_bldg[best_bid].append((oid, False))
                assigned_kg_oids.add(oid)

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
        seen_obj_ids: Set[str] = set()
        absent_count = 0

        def _append_item(item: PlacedObjectItem) -> None:
            nonlocal absent_count
            if item.uri in pruned_uris or item.id in seen_obj_ids:
                return
            seen_obj_ids.add(item.id)
            if item.is_absent_slot or item.category == "AbsentObjectSlot":
                item.is_absent_slot = True
                absent_count += 1
            placed_items.append(item)

        # 2) Layer 2: 1st-Class RDF Signboard parts -> Exterior Interactive Equipment items (Tier 1 & Tier 2)
        for b in placement.buildings:
            if b.spatial_tier not in ("tier_1_enterable", "tier_2_exterior_interactive"):
                continue
            sb_list = b.raw_facade_spec.get("signboards") or []
            if isinstance(sb_list, str):
                sb_list = [sb_list]
            if not sb_list:
                continue
            sb_text = str(sb_list[0]).strip()
            if not sb_text:
                continue
            sb_id = f"signboard_{_slugify_token(b.id)}"
            st_spec, de_tr = _build_day_evening_state(
                day_desc=f"주간 자연광 아래 '{sb_text}' 간판 판독 상태",
                evening_desc=f"일몰 이후 외부 등화 아래 '{sb_text}' 간판 야간 조명 상태",
                sunset_hour=sunset_hour,
            )
            sb_prov = b.provenance.model_copy(deep=True)
            sb_sz = [round(min(max(b.width_m * 0.45, 1.4), 3.6), 2), 0.18, 0.55]
            _append_item(
                PlacedObjectItem(
                    id=sb_id,
                    uri=str(INST[f"item/{sb_id}"]),
                    label=f"{b.label} 간판 ({sb_text})",
                    category="Equipment",
                    building_id=b.id,
                    interior_space_id=None,
                    placement_scope="exterior_facade",
                    synthesis_origin="kg_signboard",
                    building_label=b.label,
                    building_role=b.building_role,
                    allowed_roles=[b.building_role],
                    evidence_tier=_classify_evidence_tier(sb_prov.epistemic_status),
                    era_note=f"{ref_date_str} 기준 KG 1급 Signboard 부재 귀속 ({geo.signboard_direction} 표기)",
                    analogy_rationale="건물 1급 RDF Signboard 부재로부터 도출된 외부 상호작용 간판",
                    day_evening_transitions=de_tr,
                    state=st_spec,
                    local_pos_m=_facade_anchor_pos(b, sb_sz, "front_center"),
                    size_m=sb_sz,
                    rot_deg=0.0,
                    placement_surface="wall_south",
                    valid_from=b.valid_from,
                    valid_to=b.valid_to,
                    provenance=sb_prov,
                )
            )

        # 3) Layer 4A: Tier 1 Role-Differentiated Architectural Furniture & Equipment FIRST
        # (establishes floor footprints + tabletop/countertop/shelf host surfaces inside each room!)
        for b in enterable_bldgs:
            contrast_tier = story_tier_by_id.get(b.id)
            role_slots = self.interior_layout.get_role_interior_slots(
                building_role=b.building_role,
                contrast_tier=contrast_tier,
                cultural_context=geo.cultural_context,
                has_electric=has_electric,
                heating_active=heating_active,
            )
            for sl in role_slots:
                scope = sl["scope"]
                item_id = f"{_slugify_token(b.id)}_{sl['slug']}"
                st_spec, de_tr = _build_day_evening_state(
                    day_desc=sl["day"],
                    evening_desc=sl["evening"],
                    sunset_hour=sunset_hour,
                )
                synth_prov = ProvenanceGuard(
                    epistemic_status="Generalized",
                    tier="L2",
                    confidence_score=0.66,
                    requires_disclosure=True,
                    disclosure_badge="일반화 추정",
                    source_ids=list(b.provenance.source_ids),
                )
                if scope == "interior":
                    rm_id, lpos, lsz, lrot = _pick_room_and_place(
                        b.id, sl["zone"], sl["size"], sl["surface"], sl.get("anchor", "center")
                    )
                else:
                    rm_id = None
                    lsz = [round(float(v), 2) for v in sl["size"]]
                    lpos = _facade_anchor_pos(b, lsz, sl.get("anchor", "front_center"))
                    lrot = 0.0
                _append_item(
                    PlacedObjectItem(
                        id=item_id,
                        uri=str(INST[f"item/{item_id}"]),
                        label=f"{b.label} {sl['label']}",
                        category=sl["category"],
                        building_id=b.id,
                        interior_space_id=rm_id,
                        placement_scope=scope,
                        synthesis_origin="kg_role_synthesized",
                        building_label=b.label,
                        building_role=b.building_role,
                        allowed_roles=[b.building_role],
                        evidence_tier="curated_or_estimated",
                        era_note=f"{ref_date_str} 기준 {b.building_role} 유형·실내 구획({sl['zone']})·계절/주야 조건 일반화 추론",
                        analogy_rationale=f"건물 역할({b.building_role})·기능 구획({sl['zone']}) 및 계절·조도 맥락({sd_ctx.get('season_band', 'general')}) 기반 범용 실내 객체 배치",
                        day_evening_transitions=de_tr,
                        state=st_spec,
                        local_pos_m=lpos,
                        size_m=lsz,
                        rot_deg=lrot,
                        placement_surface=sl["surface"],
                        provenance=synth_prov,
                    )
                )

        # 4) Layer 1 Placement: Mount routed KG Direct Catalog items onto each Tier 1 room's host furniture!
        for bid, pairs in placed_per_bldg.items():
            b = b_by_id[bid]
            for oid, is_custom in pairs:
                r = catalog_by_id[oid]
                obj_uri = str(r["uri"])
                cat = _short_id(r["type"])
                is_absent = (cat == "AbsentObjectSlot")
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
                prov = self._provenance(obj_uri, r["ep"], r["conf"], r["disc"])
                era_note = f"{ref_date_str} 기준 유효"
                if is_absent:
                    era_note = f"{ref_date_str} 기준 실물 미배치 — 의도적 빈자리(AbsentObjectSlot)"
                surf = "table_top" if cat in ("Publication", "AbsentObjectSlot", "EverydayItem", "FoodAndUtensil") else "floor"
                sz_hint = [0.28, 0.22, 0.05] if cat in ("Publication", "AbsentObjectSlot") else [0.6, 0.5, 0.6]
                rm_id, lpos, lsz, lrot = _pick_room_and_place(bid, "main", sz_hint, surf, "center")
                _append_item(
                    PlacedObjectItem(
                        id=oid,
                        uri=obj_uri,
                        label=str(r["label"]),
                        category=cat,
                        building_id=bid,
                        interior_space_id=rm_id,
                        placement_scope="interior",
                        synthesis_origin="kg_direct",
                        building_label=b.label,
                        building_role=b.building_role,
                        allowed_roles=_parse_allowed_roles(r.get("allowedRoles")),
                        price_text=str(r["price"]) if r.get("price") else None,
                        publication_status=pub_status,
                        evidence_tier=_classify_evidence_tier(prov.epistemic_status),
                        era_note=era_note,
                        analogy_rationale="KG 1차 사료 직접 귀속 객체" if prov.epistemic_status == "Confirmed" else "동시대 동일 권역 KG 카탈로그 일반화",
                        state=state_spec,
                        local_pos_m=lpos,
                        size_m=lsz,
                        rot_deg=lrot,
                        placement_surface=surf,
                        is_absent_slot=is_absent,
                        user_customized=is_custom,
                        valid_from=str(r["vf"]) if r.get("vf") else None,
                        valid_to=str(r["vt"]) if r.get("vt") else None,
                        provenance=prov,
                    )
                )

        # 4b) Curated reading copies for affluent/scholar residences when KG publications went to bookstore
        for b in enterable_bldgs:
            fam = classify_functional_family(b.building_role, contrast_tier=story_tier_by_id.get(b.id))
            if fam != "affluent_residence":
                continue
            existing_pubs = [o for o in placed_items if o.building_id == b.id and o.category == "Publication"]
            if existing_pubs:
                continue
            added_reads = 0
            for oid, r in sorted(catalog_by_id.items()):
                if added_reads >= 2:
                    break
                if _short_id(r["type"]) != "Publication":
                    continue
                aroles = _parse_allowed_roles(r.get("allowedRoles"))
                if catalog_role_priority(b.building_role, aroles, item_category="Publication") is None:
                    continue
                copy_id = f"{_slugify_token(b.id)}_study_{_slugify_token(oid)}"
                st_spec, de_tr = _build_day_evening_state(
                    day_desc="주간 서재 책상·책장 비치 열람 상태",
                    evening_desc="야간 밝은 서재 전등 아래 독서·참고 상태",
                    sunset_hour=sunset_hour,
                )
                p_prov = self._provenance(str(r["uri"]), r["ep"], r["conf"], r["disc"])
                p_prov.epistemic_status = "Generalized"
                p_prov.tier = "L2"
                p_prov.requires_disclosure = True
                p_prov.disclosure_badge = "서재 비치 일반화"
                rm_id, lpos, lsz, lrot = _pick_room_and_place(b.id, "main", [0.26, 0.2, 0.04], "table_top", "center")
                _append_item(
                    PlacedObjectItem(
                        id=copy_id,
                        uri=str(INST[f"item/{copy_id}"]),
                        label=f"{b.label} 서재 비치 {r['label']}",
                        category="Publication",
                        building_id=b.id,
                        interior_space_id=rm_id,
                        placement_scope="interior",
                        synthesis_origin="kg_role_synthesized",
                        building_label=b.label,
                        building_role=b.building_role,
                        allowed_roles=list(dict.fromkeys([b.building_role] + aroles)),
                        price_text=str(r["price"]) if r.get("price") else None,
                        publication_status=_short_id(r["pubStatus"]) if r.get("pubStatus") else None,
                        evidence_tier="curated_or_estimated",
                        era_note=f"{ref_date_str} 기준 동시대 유효 KG 간행물 서재 비치 일반화",
                        analogy_rationale=f"KG 유효 간행물({r['label']})을 지식인/부유 주거 서재 구획에 일반화 배치",
                        day_evening_transitions=de_tr,
                        state=st_spec,
                        local_pos_m=lpos,
                        size_m=lsz,
                        rot_deg=lrot,
                        placement_surface="table_top",
                        valid_from=str(r["vf"]) if r.get("vf") else None,
                        valid_to=str(r["vt"]) if r.get("vt") else None,
                        provenance=p_prov,
                    )
                )
                added_reads += 1

        # 5) Layer 3: Automatic KG Discontinuity AbsentObjectSlot synthesis (primary-role routed!)
        if absent_count == 0 and ref_date_obj is not None:
            active_rules = [
                e for e in self.sparql.get_events(geo.block_uri, ref_date_str, limit=20)
                if _short_id(e["type"]) == "RegulatoryRule"
            ]
            for er in excluded_rows:
                vt_d = self.temporal.parse_iso_date(er.get("vt"))
                if vt_d is None:
                    continue
                delta_days = (ref_date_obj - vt_d).days
                pub_st = _short_id(er.get("pubStatus")) if er.get("pubStatus") else ""
                is_recent_discontinued = (
                    0 < delta_days <= 365
                    and (pub_st in ("StatusDiscontinued", "StatusSuspended", "StatusConfiscated", "StatusBanned") or bool(active_rules))
                )
                if not is_recent_discontinued:
                    continue
                aroles = _parse_allowed_roles(er.get("allowedRoles"))
                ranked_targets: List[Tuple[int, str, PlacedBuildingItem]] = []
                for b in placement.buildings:
                    if b.spatial_tier not in ("tier_1_enterable", "tier_2_exterior_interactive"):
                        continue
                    pr = catalog_role_priority(b.building_role, aroles, item_category="AbsentObjectSlot")
                    if pr is None:
                        continue
                    tier_bias = 0 if b.is_enterable else 100
                    ranked_targets.append((tier_bias + pr, b.id, b))
                ranked_targets.sort(key=lambda t: (t[0], t[1]))
                target_b = (
                    ranked_targets[0][2]
                    if ranked_targets
                    else next((b for b in placement.buildings if b.spatial_tier == "tier_1_enterable"), None)
                )
                if target_b is None:
                    continue
                oid_base = _slugify_token(_short_id(er["uri"]))
                slot_id = f"absent_slot_{oid_base}"
                scope = "interior" if target_b.is_enterable else "exterior_facade"
                if scope == "interior":
                    rm_id, lpos, lsz, lrot = _pick_room_and_place(
                        target_b.id, "main", [0.34, 0.24, 0.06], "table_top", "center"
                    )
                    surf = "table_top"
                else:
                    rm_id = None
                    lsz = [0.34, 0.24, 0.06]
                    lpos = _facade_anchor_pos(target_b, lsz, "front_center")
                    lrot = 0.0
                    surf = "wall_south"
                slot_prov = ProvenanceGuard(
                    epistemic_status="Generalized",
                    tier="L2",
                    confidence_score=0.82,
                    requires_disclosure=True,
                    disclosure_badge="단절 빈자리(AbsentObjectSlot)",
                    source_ids=target_b.provenance.source_ids,
                )
                _append_item(
                    PlacedObjectItem(
                        id=slot_id,
                        uri=str(INST[f"item/{slot_id}"]),
                        label=f"{er['label']} 단절·부재 슬롯 (빈자리)",
                        category="AbsentObjectSlot",
                        building_id=target_b.id,
                        interior_space_id=rm_id,
                        placement_scope=scope,
                        synthesis_origin="kg_discontinuity_slot",
                        building_label=target_b.label,
                        building_role=target_b.building_role,
                        allowed_roles=aroles or [target_b.building_role],
                        publication_status=pub_st or "StatusDiscontinued",
                        evidence_tier="curated_or_estimated",
                        era_note=f"{ref_date_str} 기준 {vt_d.isoformat()} 종료/단절({pub_st or 'ceased'})로 실물 미배치 — 의도적 빈자리(AbsentObjectSlot)",
                        analogy_rationale=f"KG 시간 단절 객체({er['label']}, validTo={vt_d.isoformat()})를 시대착오 없이 부재 슬롯으로 표현",
                        state=ObjectStateSpec(
                            initial_state="absent_marker",
                            allowed_states=["absent_marker"],
                            state_descriptions={"absent_marker": f"{vt_d.isoformat()} 이후 실물 부재 안내 슬롯"},
                        ),
                        local_pos_m=lpos,
                        size_m=lsz,
                        rot_deg=lrot,
                        placement_surface=surf,
                        is_absent_slot=True,
                        provenance=slot_prov,
                    )
                )
                break  # Synthesize primary recent discontinuity slot without over-populating

        # 6) Layer 4B: Tier 2 Exterior-Only Landmark Interactive Items (strictly 0 interior objects, concise <= 3 total)
        for b in placement.buildings:
            if b.spatial_tier != "tier_2_exterior_interactive":
                continue
            existing_for_b = [o for o in placed_items if o.building_id == b.id]
            existing_cats = {o.category for o in existing_for_b}

            if "Publication" not in existing_cats:
                for oid, r in sorted(catalog_by_id.items()):
                    if _short_id(r["type"]) != "Publication":
                        continue
                    aroles = _parse_allowed_roles(r.get("allowedRoles"))
                    if catalog_role_priority(b.building_role, aroles, item_category="Publication") is not None and b.building_role in aroles:
                        ext_pub_id = f"ext_{_slugify_token(b.id)}_{_slugify_token(oid)}"
                        st_spec, de_tr = _build_day_evening_state(
                            day_desc="주간 점두 진열·표지 노출 상태",
                            evening_desc="일몰 이후 실내 반입·덧문 마감 상태",
                            sunset_hour=sunset_hour,
                        )
                        p_prov = self._provenance(str(r["uri"]), r["ep"], r["conf"], r["disc"])
                        if p_prov.epistemic_status == "Confirmed":
                            p_prov.epistemic_status = "Generalized"
                            p_prov.tier = "L2"
                            p_prov.requires_disclosure = True
                            p_prov.disclosure_badge = "일반화 추정"
                        pub_sz = [0.6, 0.35, 0.8]
                        _append_item(
                            PlacedObjectItem(
                                id=ext_pub_id,
                                uri=str(INST[f"item/{ext_pub_id}"]),
                                label=f"{b.label} 점두 진열 {r['label']}",
                                category="Publication",
                                building_id=b.id,
                                interior_space_id=None,
                                placement_scope="exterior_facade",
                                synthesis_origin="kg_role_synthesized",
                                building_label=b.label,
                                building_role=b.building_role,
                                allowed_roles=aroles,
                                price_text=str(r["price"]) if r.get("price") else None,
                                publication_status=_short_id(r["pubStatus"]) if r.get("pubStatus") else None,
                                evidence_tier="curated_or_estimated",
                                era_note=f"{ref_date_str} 기준 업종({b.building_role}) 정합 KG 간행물 점두 배치",
                                analogy_rationale=f"KG 유효 간행물({r['label']})을 동일 업종({b.building_role}) 외부 진열대로 일반화 배치",
                                day_evening_transitions=de_tr,
                                state=st_spec,
                                local_pos_m=_facade_anchor_pos(b, pub_sz, "front_right"),
                                size_m=pub_sz,
                                rot_deg=0.0,
                                placement_surface="wall_south",
                                valid_from=str(r["vf"]) if r.get("vf") else None,
                                valid_to=str(r["vt"]) if r.get("vt") else None,
                                provenance=p_prov,
                            )
                        )
                        existing_cats.add("Publication")
                        break

            slots = _generic_role_functional_slots(
                b.building_role,
                is_enterable=False,
                has_electric=has_electric,
                heating_active=heating_active,
            )
            max_new = max(0, 3 - len([o for o in placed_items if o.building_id == b.id]))
            added_here = 0
            for sl in slots:
                if added_here >= max_new:
                    break
                item_id = f"{_slugify_token(b.id)}_{sl['slug_suffix']}"
                st_spec, de_tr = _build_day_evening_state(
                    day_desc=sl["day_desc"],
                    evening_desc=sl["evening_desc"],
                    sunset_hour=sunset_hour,
                )
                synth_prov = ProvenanceGuard(
                    epistemic_status="Generalized",
                    tier="L2",
                    confidence_score=0.62,
                    requires_disclosure=True,
                    disclosure_badge="일반화 추정",
                    source_ids=list(b.provenance.source_ids),
                )
                ext_sz = [1.2, 0.35, 0.45]
                _append_item(
                    PlacedObjectItem(
                        id=item_id,
                        uri=str(INST[f"item/{item_id}"]),
                        label=f"{b.label} {sl['label_suffix']}",
                        category=sl["category"],
                        building_id=b.id,
                        interior_space_id=None,
                        placement_scope="exterior_facade",
                        synthesis_origin="kg_role_synthesized",
                        building_label=b.label,
                        building_role=b.building_role,
                        allowed_roles=[b.building_role],
                        evidence_tier="curated_or_estimated",
                        era_note=f"{ref_date_str} 기준 {b.building_role} 유형·계절/주야 조건 일반화 추론",
                        analogy_rationale=f"건물 역할({b.building_role}) 및 계절·조도 맥락({sd_ctx.get('season_band', 'general')})에 기반한 범용 외부 기능 객체 일반화",
                        day_evening_transitions=de_tr,
                        state=st_spec,
                        local_pos_m=_facade_anchor_pos(b, ext_sz, "front_center"),
                        size_m=ext_sz,
                        rot_deg=0.0,
                        placement_surface="wall_south",
                        provenance=synth_prov,
                    )
                )
                added_here += 1

        # 5) Layer 5: Public Street / Infrastructure Interactive Objects (building_id=None, placement_scope="public_street")
        infra_kinds = {inf.kind for inf in geo.infrastructure}
        pub_street_specs: List[Dict[str, Any]] = []
        if ("Road" in infra_kinds or "UtilityPole" in infra_kinds) and has_electric:
            pub_street_specs.append({
                "id": "street_wood_pole",
                "label": f"{geo.block_label} 가로 전신주·가등 설비",
                "category": "Equipment",
                "day_desc": "주간 가로 전신주·가선 및 소등 가로등 상태",
                "evening_desc": "일몰 이후 가로등 점등 및 야간 도로 조명 상태",
                "rationale": "KG 도로 인프라 및 동시대 전력 통계 지표 기반 공공 가로 설비 일반화",
            })
        if "TransitTrack" in infra_kinds:
            pub_street_specs.append({
                "id": "street_transit_vehicle",
                "label": f"{geo.block_label} 궤도 노면 전차 차량",
                "category": "Vehicle",
                "day_desc": "주간 궤도 운행 및 정류장 승하차 상태",
                "evening_desc": "일몰 이후 전조등·차내등 점등 야간 운행 상태",
                "rationale": "KG TransitTrack 궤도 및 통행량 관측 사료 기반 공공 교통 차량 일반화",
            })
        active_reg_rules = [
            e for e in self.sparql.get_events(geo.block_uri, ref_date_str, limit=10)
            if _short_id(e["type"]) == "RegulatoryRule"
        ]
        if active_reg_rules and "Road" in infra_kinds:
            pub_street_specs.append({
                "id": "street_regulatory_notice",
                "label": f"{geo.block_label} 가로 통행·규범 게시물 ({active_reg_rules[0]['label']})",
                "category": "Publication",
                "day_desc": "주간 가로변 규범·안내 게시 상태",
                "evening_desc": "야간 가로등 아래 게시 상태",
                "rationale": f"KG 활성 RegulatoryRule({active_reg_rules[0]['label']}) 기반 가로 게시물 일반화",
            })

        # Time-dependent street/sidewalk event zones (e.g. evening stalls) -> public_street objects (building_id=None)
        for ev in req.requested_street_events:
            ev_slug = _slugify_token(ev.id)
            day_active = ev.active_window in ("day", "both")
            eve_active = ev.active_window in ("evening", "both")
            pub_street_specs.append({
                "id": f"{ev_slug}_stall_furniture",
                "label": f"{ev.label} 노점 좌판·진열대 ({ev.stall_count}개소)",
                "category": "Furniture",
                "day_desc": "주간 보도 개방·좌판 전개 상태" if day_active else "주간 좌판 철수·보도 통행 개방 상태",
                "evening_desc": "일몰 이후 보도변 좌판 전개·야간 개장 상태" if eve_active else "야간 철수 상태",
                "rationale": ev.historical_basis or f"요청 가로 행사({ev.role}) 기반 주야 전환 보도 좌판 일반화",
            })
            pub_street_specs.append({
                "id": f"{ev_slug}_evening_lamp",
                "label": f"{ev.label} 가로 행사 조명 ({ev.light_source})",
                "category": "Equipment",
                "day_desc": "주간 소등·철수 대기 상태" if not day_active else "주간 보조 조명 대기 상태",
                "evening_desc": f"일몰 이후 {ev.light_source} 점화·보도변 집중 조명 상태" if eve_active else "야간 소등 상태",
                "rationale": ev.historical_basis or f"요청 가로 행사({ev.role}) 야간 점광원({ev.light_source}) 설비 일반화",
            })
            pub_street_specs.append({
                "id": f"{ev_slug}_street_wares",
                "label": f"{ev.label} 가로 진열·생활 판매품",
                "category": "EverydayItem",
                "day_desc": "주간 판매 진열 상태" if day_active else "주간 미배치(야간 개장 대기) 상태",
                "evening_desc": "야간 노점 진열·호객 판매 상태" if eve_active else "야간 정리·보관 상태",
                "rationale": ev.historical_basis or f"요청 가로 행사({ev.role}) 진열 소품 일반화",
            })

        for ps in pub_street_specs:
            st_spec, de_tr = _build_day_evening_state(
                day_desc=ps["day_desc"],
                evening_desc=ps["evening_desc"],
                sunset_hour=sunset_hour,
            )
            _append_item(
                PlacedObjectItem(
                    id=ps["id"],
                    uri=str(INST[f"item/{ps['id']}"]),
                    label=ps["label"],
                    category=ps["category"],
                    building_id=None,
                    interior_space_id=None,
                    placement_scope="public_street",
                    synthesis_origin="kg_role_synthesized",
                    building_label="공공 가로·인프라",
                    building_role="public_street",
                    allowed_roles=["public_street"],
                    evidence_tier="curated_or_estimated",
                    era_note=f"{ref_date_str} 기준 공공 가로 배치 (place_id=null 허용)",
                    analogy_rationale=ps["rationale"],
                    day_evening_transitions=de_tr,
                    state=st_spec,
                    provenance=ProvenanceGuard(
                        epistemic_status="Generalized",
                        tier="L2",
                        confidence_score=0.72,
                        requires_disclosure=True,
                        disclosure_badge="일반화 추정",
                    ),
                )
            )

        cat_counts: Dict[str, int] = {}
        scope_counts: Dict[str, int] = {}
        for it in placed_items:
            cat_counts[it.category] = cat_counts.get(it.category, 0) + 1
            scope_counts[it.placement_scope] = scope_counts.get(it.placement_scope, 0) + 1

        return ObjectCompositionOutput(
            placed_count=len(placed_items),
            absent_slot_count=absent_count,
            category_counts=cat_counts,
            placement_scope_counts=scope_counts,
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
        environment: Optional[EnvironmentProfileOutput] = None,
    ) -> ActorPersonaOutput:
        era_info = self.generalizer.resolve_temporal_anchor(era, self.raw_g)
        rows = self.sparql.get_actors_for_block(geo.block_uri, era_info["ref_date"])
        if not rows:
            # Fallback without date filter if demographic records use year-span or timeless bindings
            rows = self.sparql.get_actors_for_block(geo.block_uri, None)

        sd_ctx = (environment.seasonal_diurnal_context if environment else {}) or {}
        attire_hint = str(sd_ctx.get("attire_layer_hint", "layered_transitional"))
        season_band = str(sd_ctx.get("season_band", "general"))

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
        seen_roles: Set[str] = set()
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

            kind_tok = _short_id(r["type"])
            seen_roles.add(kind_tok)
            actors.append(
                ActorPersonaItem(
                    id=aid,
                    uri=uri,
                    label=str(r["label"]),
                    kind=kind_tok,
                    location_id=_short_id(r["loc"]),
                    population_ratio=round(float(r["ratio"] or 0.1), 4),
                    roles=[kind_tok],
                    costume_norm=f"KG 원천 인구·복식 사료 기준 (계절={season_band}, 착장단계={attire_hint})",
                    behaviors=actor_behaviors,
                    movement_paths=actor_paths,
                    provenance=prov,
                )
            )

        # Synthesize grounded CharacterRole actors for Tier 1 enterable venues lacking an explicit role actor
        for eb in enterable_bldgs[:3]:
            role_key = f"role_{_slugify_token(eb.building_role)}"
            if role_key in seen_roles:
                continue
            seen_roles.add(role_key)
            role_aid = f"role_{_slugify_token(eb.building_role)}_{_slugify_token(eb.id)}"
            eb_obj = next((o.id for o in (objects_out.objects if objects_out else []) if o.building_id == eb.id), None)
            actors.append(
                ActorPersonaItem(
                    id=role_aid,
                    uri=str(INST[f"actor/{role_aid}"]),
                    label=f"{eb.label} 운영·진행 역할 인물 ({eb.building_role})",
                    kind="CharacterRole",
                    location_id=eb.id,
                    population_ratio=0.05,
                    roles=["CharacterRole", eb.building_role],
                    costume_norm=f"역할({eb.building_role})·계절({season_band}, {attire_hint}) 기반 일반화 복식 명세",
                    behaviors=[
                        ActorBehaviorSpec(
                            behavior_id=f"{role_aid}_venue_duty",
                            label=f"{eb.label} 방문객 안내 및 공간 운영",
                            condition=f"venue={eb.id};diurnal=day_evening",
                            target_space_id=eb.id,
                            target_object_id=eb_obj,
                            rule_source_ids=list(eb.provenance.source_ids),
                        )
                    ],
                    movement_paths=[
                        ActorMovementPathSpec(
                            path_id=f"{role_aid}_venue_loop",
                            label=f"{eb.label} 출입구·내부 동선",
                            corridor_ids=[eb.id] + corridor_ids[:1],
                            traffic_rule=geo.traffic_side,
                            waypoints=[{"space_id": eb.id, "label": eb.label, "x": eb.x, "y": eb.y}],
                            transit_reference=transit_ref,
                        )
                    ],
                    provenance=ProvenanceGuard(
                        epistemic_status="Generalized",
                        tier="L2",
                        confidence_score=0.65,
                        requires_disclosure=True,
                        disclosure_badge="일반화 추정",
                        source_ids=list(eb.provenance.source_ids),
                    ),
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

        def _add_binding(b: ObjectFunctionBinding, target_label: str, building_id: Optional[str], category: str, price: Optional[str]) -> None:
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
            parent_b = b_by_id.get(obj.building_id) if obj.building_id else None

            # 1) show_info — always bound to confirmed object_id
            info_parts = [f"분류: {obj.category}", f"소속 공간: {obj.building_label or '공공 가로·인프라'}", f"배치 범위: {obj.placement_scope}"]
            if obj.valid_from or obj.valid_to:
                info_parts.append(f"유효 기간: {obj.valid_from or '?'} ~ {obj.valid_to or '?'}")
            if obj.publication_status:
                info_parts.append(f"간행 상태: {obj.publication_status}")
            if obj.price_text:
                info_parts.append(f"가격 사료: {obj.price_text}")
            if obj.era_note:
                info_parts.append(f"시기 주석: {obj.era_note}")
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

            # 5) show_process — strictly bound ONLY to FoodAndUtensil or operational craft/cooking/machinery Equipment
            # (never bind cooking/production processes to static signboards, facade shutters, ceiling lamps, or street poles!)
            obj_tok = f"{obj.id} {obj.label}".lower()
            is_operational_equipment = (
                obj.category == "Equipment"
                and obj.synthesis_origin != "kg_signboard"
                and obj.placement_scope == "interior"
                and obj.placement_surface != "ceiling"
                and any(
                    k in obj_tok
                    for k in (
                        "stove", "cauldron", "hearth", "brazier", "grill", "pot", "oven", "furnace",
                        "projection", "scale", "abacus", "phonograph", "press", "loom", "craft", "mill",
                        "화덕", "가마솥", "화로", "석쇠", "아궁이", "솥", "영사", "저울", "유성기", "인쇄", "조리", "제작",
                    )
                )
            )
            if obj.category == "FoodAndUtensil" or is_operational_equipment:
                is_culinary = obj.category == "FoodAndUtensil" or any(
                    k in obj_tok for k in ("stove", "cauldron", "hearth", "brazier", "grill", "pot", "화덕", "가마솥", "화로", "석쇠", "아궁이", "솥", "조리")
                )
                proc_title = f"{obj.label} 조리·배식 과정" if is_culinary else f"{obj.label} 기기 운용·감정 공정"
                proc_payload = (
                    f"{obj.building_role} 공간 내 {obj.label} 조리·제공 단계 명세"
                    if is_culinary
                    else f"{obj.building_role} 공간 내 {obj.label} 작동·운용 절차 명세"
                )
                _add_binding(
                    ObjectFunctionBinding(
                        object_id=obj.id,
                        function_type="show_process",
                        title=proc_title,
                        payload=proc_payload,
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
            seasonal_diurnal_context=env_res.seasonal_diurnal_context,
            district_contrast_note=f"KG 실측 기상·전력·공간별 환경 조건 {sum(len(v) for v in env_res.per_space_conditions.values())}건 기반 산출",
        )

    # =========================================================================
    # STAGE 8 (Node 11): 고증 검증 가드레일 (W3C OWL 2 RL + Full SHACL Scene Graph)
    # =========================================================================
    def node_11_historical_verification(
        self,
        req: BlueprintRequest,
        geo: GeographyTerrainOutput,
        placement: BuildingPlacementOutput,
        generalization: StructureGeneralizationOutput,
        objects: ObjectCompositionOutput,
        functions: Optional[FunctionInteractionOutput] = None,
        actors: Optional[ActorPersonaOutput] = None,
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

        emitted_sources: Set[str] = set()

        def _emit_source_chain(entity_uri: URIRef, kg_uri_str: str) -> List[URIRef]:
            ev_rows = self.sparql.get_evidence_chain(kg_uri_str)
            linked: List[URIRef] = []
            for ev in ev_rows:
                su_str = str(ev["src"])
                su = URIRef(su_str)
                linked.append(su)
                scene_g.add((entity_uri, HSO.supportedBy, su))
                if su_str in emitted_sources:
                    continue
                emitted_sources.add(su_str)
                scene_g.add((su, RDF.type, HSO.HistoricalSource))
                scene_g.add((su, RDFS.label, Literal(str(ev.get("label") or su_str), lang="ko")))
                dsem = ev.get("dsem")
                scene_g.add((su, HSO.hasDateSemantics, URIRef(str(dsem)) if dsem else HSO.CaptureOrEventDate))
                lic = ev.get("lic")
                scene_g.add((su, HSO.hasLicensePolicy, URIRef(str(lic)) if lic else HSO.KOGL1))
                if ev.get("publish_ok") is False or str(ev.get("publish_ok")).lower() == "false":
                    scene_g.add((su, HSO.publishOk, Literal(False)))
                if ev.get("pii") is True or str(ev.get("pii")).lower() == "true":
                    scene_g.add((su, HSO.exposesRealPersonPII, Literal(True)))
            return linked

        for b in placement.buildings:
            bu = URIRef(b.uri)
            b_cls = (
                HSO.HorizonLandmark
                if b.render_zone == "horizon_only"
                else (HSO.EnterableBuilding if b.is_enterable else HSO.ExteriorOnlyBuilding)
            )
            scene_g.add((bu, RDF.type, b_cls))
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
            _emit_source_chain(bu, b.uri)

        obj_uri_by_id: Dict[str, URIRef] = {}
        obj_sources_by_id: Dict[str, List[URIRef]] = {}
        for obj in objects.objects:
            ou = URIRef(obj.uri)
            obj_uri_by_id[obj.id] = ou
            cat_cls = obj.category if obj.category in OFFICIAL_OBJECT_CATEGORIES else "EverydayItem"
            scene_g.add((ou, RDF.type, HSO[cat_cls]))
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
                rat = obj.analogy_rationale or "동시대 동일 권역 사료 일반화"
                scene_g.add((ou, HSO.analogyRationale, Literal(rat, lang="ko")))
            obj_sources_by_id[obj.id] = _emit_source_chain(ou, obj.uri)

            # Emit 1st-class ObjectState nodes into scene_g for SHACL ObjectStateShape & ChangeStateBindingShape!
            for idx_st, sk in enumerate(obj.state.allowed_states):
                stu = INST[f"scene_state/{obj.id}_{idx_st}"]
                scene_g.add((stu, RDF.type, HSO.ObjectState))
                scene_g.add((stu, RDFS.label, Literal(obj.state.state_descriptions.get(sk, sk), lang="ko")))
                scene_g.add((stu, HSO.stateKey, Literal(sk)))
                scene_g.add((ou, HSO.hasState, stu))
                if obj.state.initial_state == sk:
                    scene_g.add((ou, HSO.initialState, stu))

        # Emit Actors into scene_g for SHACL DisclosureMandateShape & PrivacyPIIGateShape!
        if actors:
            for act in actors.actors:
                au = URIRef(act.uri) if act.uri else INST[f"scene_actor/{act.id}"]
                a_cls = HSO.CharacterRole if act.kind == "CharacterRole" else HSO.DemographicGroup
                scene_g.add((au, RDF.type, a_cls))
                scene_g.add((au, RDFS.label, Literal(act.label, lang="ko")))
                scene_g.add((au, HSO.placedInScene, sc_uri))
                scene_g.add((au, HSO.hasEpistemicStatus, ep_map.get(act.provenance.epistemic_status, HSO.Estimated)))
                if act.provenance.disclosure_badge:
                    scene_g.add((au, HSO.disclosureLabel, Literal(act.provenance.disclosure_badge, lang="ko")))
                if act.provenance.epistemic_status == "Generalized":
                    scene_g.add((au, HSO.analogyRationale, Literal(act.costume_norm or "동시대 역할 인물 일반화", lang="ko")))
                if act.provenance.pii_flagged:
                    scene_g.add((au, HSO.exposesRealPersonPII, Literal(True)))
                _emit_source_chain(au, act.uri)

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
                # Link publish_ok=True open_source bindings to their sources so InteractionFunctionShape evaluates live!
                if bnd.function_type == "open_source" and bnd.publish_ok:
                    for su in obj_sources_by_id.get(bnd.object_id, []):
                        scene_g.add((fnu, HSO.supportedBy, su))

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
        exteriors: Optional[BuildingExteriorOutput] = None,
        functions: Optional[FunctionInteractionOutput] = None,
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
        room_bounds_by_key: Dict[Tuple[str, str], Optional[Dict[str, float]]] = {}
        for int_item in interiors.interiors:
            for rs in int_item.room_specs:
                room_bounds_by_key[(int_item.building_id, rs.interior_space_id)] = rs.bounds_local_m
        obj_scope_ok = True
        if enterable_set != interior_set:
            obj_scope_ok = False
            errors.append(f"진입 가능 건물({sorted(enterable_set)})과 내부 공간 생성 목록({sorted(interior_set)}) 불일치")

        b_by_id = {b.id: b for b in placement.buildings}
        interactive_bldg_set = {
            b.id for b in placement.buildings
            if b.spatial_tier in ("tier_1_enterable", "tier_2_exterior_interactive")
        }

        # Guardrail A: Exterior architectural completeness for all Tier 1 & Tier 2 buildings
        if exteriors is not None:
            ext_by_bid = {e.building_id: e for e in exteriors.exteriors}
            for bid in sorted(interactive_bldg_set):
                ext = ext_by_bid.get(bid)
                if ext is None or not ext.roof or not ext.walls:
                    errors.append(f"건물 '{bid}'의 외관 필수 스펙(roof/walls)이 누락됨")

        for obj in objects.objects:
            if obj.category not in OFFICIAL_OBJECT_CATEGORIES:
                obj_scope_ok = False
                errors.append(f"객체 '{obj.label}'의 카테고리 '{obj.category}'가 공식 HSO 7종 객체 범위를 벗어남")
            if obj.placement_scope == "public_street":
                if obj.building_id is not None or obj.interior_space_id is not None:
                    obj_scope_ok = False
                    errors.append(f"공공 가로 객체 '{obj.label}'는 building_id/interior_space_id가 null이어야 합니다.")
                continue
            if obj.placement_scope == "interior":
                if not obj.building_id or obj.building_id not in enterable_set:
                    obj_scope_ok = False
                    errors.append(f"외부 전용 건물 '{obj.building_id}'에 실내 객체 '{obj.label}'가 잘못 배치됨")
                elif not obj.interior_space_id or (obj.building_id, obj.interior_space_id) not in room_bounds_by_key:
                    obj_scope_ok = False
                    errors.append(f"실내 객체 '{obj.label}'의 interior_space_id('{obj.interior_space_id}')가 건물 '{obj.building_id}'의 구획 목록과 불일치")
                else:
                    rb = room_bounds_by_key[(obj.building_id, obj.interior_space_id)]
                    if rb and obj.local_pos_m and len(obj.local_pos_m) >= 2:
                        lx, ly = float(obj.local_pos_m[0]), float(obj.local_pos_m[1])
                        if not (rb["x_min"] - 0.05 <= lx <= rb["x_max"] + 0.05 and rb["y_min"] - 0.05 <= ly <= rb["y_max"] + 0.05):
                            obj_scope_ok = False
                            errors.append(f"실내 객체 '{obj.label}' 좌표({lx},{ly})가 소속 실 '{obj.interior_space_id}' 경계를 벗어남")
            elif obj.placement_scope == "exterior_facade":
                if not obj.building_id or obj.building_id not in interactive_bldg_set:
                    obj_scope_ok = False
                    errors.append(f"비상호작용 배경 필지 '{obj.building_id}'에 외부 상호작용 객체 '{obj.label}'가 잘못 배치됨")
                if obj.interior_space_id is not None:
                    obj_scope_ok = False
                    errors.append(f"외부 파사드 객체 '{obj.label}'는 interior_space_id를 가질 수 없습니다.")
            b = b_by_id.get(obj.building_id) if obj.building_id else None
            if b and obj.allowed_roles and catalog_role_priority(b.building_role, obj.allowed_roles, item_category=obj.category) is None:
                obj_scope_ok = False
                errors.append(f"객체 '{obj.label}'가 건물 세팅('{b.building_role}') 허용 범위를 벗어남")

        # Guardrail B: Static signboards must never receive show_process bindings
        if functions is not None:
            signboard_ids = {o.id for o in objects.objects if o.synthesis_origin == "kg_signboard"}
            for bnd in functions.bindings:
                if bnd.function_type == "show_process" and bnd.object_id in signboard_ids:
                    obj_scope_ok = False
                    errors.append(f"정적 간판 객체 '{bnd.object_id}'에 show_process 함수가 잘못 바인딩됨")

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
        ext_objs_by_bldg: Dict[str, List[HierarchicalObjectNode]] = {}
        public_street_objs: List[HierarchicalObjectNode] = []

        for obj in objects.objects:
            node = HierarchicalObjectNode(
                object_id=obj.id,
                uri=obj.uri,
                label=obj.label,
                category=obj.category,
                building_id=obj.building_id,
                interior_space_id=obj.interior_space_id,
                placement_scope=obj.placement_scope,
                evidence_tier=obj.evidence_tier,
                era_note=obj.era_note,
                attributes={
                    "allowed_roles": obj.allowed_roles,
                    "price_text": obj.price_text,
                    "publication_status": obj.publication_status,
                    "valid_from": obj.valid_from,
                    "valid_to": obj.valid_to,
                    "is_absent_slot": obj.is_absent_slot,
                    "synthesis_origin": obj.synthesis_origin,
                    "day_evening_transitions": obj.day_evening_transitions,
                },
                state=obj.state,
                local_pos_m=obj.local_pos_m,
                size_m=obj.size_m,
                rot_deg=obj.rot_deg,
                placement_surface=obj.placement_surface,
                provenance=obj.provenance,
                functions=fn_by_obj.get(obj.id, []),
            )
            if obj.placement_scope == "public_street" or obj.building_id is None:
                public_street_objs.append(node)
            elif obj.placement_scope == "exterior_facade":
                ext_objs_by_bldg.setdefault(obj.building_id, []).append(node)
            else:
                rm_key = (obj.building_id, obj.interior_space_id or f"{obj.building_id}_room_1")
                objs_by_room.setdefault(rm_key, []).append(node)

        hier_buildings: List[HierarchicalBuildingNode] = []
        hier_zones: List[Dict[str, Any]] = []
        for b in placement.buildings:
            if b.spatial_tier == "horizon_zone":
                hier_zones.append({
                    "id": b.id,
                    "uri": b.uri,
                    "label": b.label,
                    "render_zone": b.render_zone,
                    "x": b.x,
                    "y": b.y,
                    "distance_from_center_m": b.distance_from_center_m,
                    "orientation_deg": b.orientation_deg,
                })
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
                            zone_role=rs.zone_role,
                            bounds_local_m=rs.bounds_local_m,
                            circulation=int_item.circulation,
                            wall_finish=rs.wall_finish or int_item.wall_finish,
                            floor_finish=rs.floor_finish or int_item.floor_finish,
                            lighting_fixture=rs.lighting_fixture,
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
                    spatial_tier=b.spatial_tier,
                    interactive=b.interactive,
                    is_enterable=b.is_enterable,
                    is_evidence_gap_default=b.is_evidence_gap_default,
                    default_era_variant=b.default_era_variant,
                    day_evening_states=b.day_evening_states,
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
                    exterior_objects=ext_objs_by_bldg.get(b.id, []),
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
            zones=hier_zones,
            buildings=hier_buildings,
            public_street_objects=public_street_objs,
            actors=hier_actors,
            environment=hier_env,
            seasonal_diurnal_context=environment.seasonal_diurnal_context,
        )

    def build_world_layout(
        self,
        req: BlueprintRequest,
        geo: GeographyTerrainOutput,
        placement: BuildingPlacementOutput,
        objects: ObjectCompositionOutput,
        environment: EnvironmentProfileOutput,
        world_handoff: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        req_story_ids = {sp.id for sp in req.requested_story_places}
        story_meta: List[Dict[str, Any]] = []
        for sp in req.requested_story_places:
            if sp.id in self._last_placed_story_places:
                story_meta.append(self._last_placed_story_places[sp.id])
            else:
                b_match = next((b for b in placement.buildings if b.id == sp.id), None)
                if b_match is not None:
                    story_meta.append({
                        "id": b_match.id,
                        "label": b_match.label,
                        "role": b_match.building_role,
                        "x": b_match.x,
                        "y": b_match.y,
                        "width_m": b_match.width_m,
                        "depth_m": b_match.depth_m,
                        "height_m": b_match.height_m,
                        "orientation_deg": b_match.orientation_deg,
                        "faces_road": b_match.faces_road,
                        "enterable": b_match.is_enterable,
                        "placement_hint": sp.placement_hint,
                        "pair_with_id": sp.pair_with_id,
                        "contrast_tier": sp.contrast_tier,
                        "placement_rationale": b_match.override_note or "",
                        "historical_basis": sp.historical_basis,
                        "evidence_status": "inferred",
                    })
        # Filter strictly to current request's story places
        story_meta = [s for s in story_meta if s["id"] in req_story_ids]
        return self.urban_layout.synthesize_world_layout(
            req=req,
            geo=geo,
            placement=placement,
            objects=objects,
            environment=environment,
            story_places_meta=story_meta,
            world_handoff=world_handoff,
        )

    def build_world_adapter_handoff(
        self,
        geo: GeographyTerrainOutput,
        placement: BuildingPlacementOutput,
        objects: ObjectCompositionOutput,
        actors: ActorPersonaOutput,
        functions: FunctionInteractionOutput,
        background_ranges_override: Optional[List[Dict[str, Any]]] = None,
    ) -> Dict[str, Any]:
        fn_types_by_obj: Dict[str, List[str]] = {}
        for bnd in functions.bindings:
            lst = fn_types_by_obj.setdefault(bnd.object_id, [])
            if bnd.function_type not in lst:
                lst.append(bnd.function_type)

        bldg_inputs = [
            {
                "id": b.id,
                "uri": b.uri,
                "label": b.label,
                "category": b.building_role,
                "spatial_tier": b.spatial_tier,
                "interactive": b.interactive,
                "enterable": b.is_enterable,
                "default_era_variant": b.default_era_variant,
                "day_evening_states": b.day_evening_states,
                "local_x": b.x,
                "local_y": b.y,
                "width_m": b.width_m,
                "depth_m": b.depth_m,
                "height_m": b.height_m,
                "orientation_deg": b.orientation_deg,
                "epistemic_status": b.provenance.epistemic_status,
                "part_suffixes": (
                    ("__body", "__roof", "__signboard", "__shutter_day", "__shutter_evening", "__lamp_evening")
                    if b.day_evening_states
                    else ("__body", "__roof", "__signboard")
                ),
            }
            for b in placement.buildings
            if b.spatial_tier in ("tier_1_enterable", "tier_2_exterior_interactive")
        ]
        bg_infill_inputs = [
            {
                "id": b.id,
                "uri": b.uri,
                "label": b.label,
                "category": b.building_role,
                "local_x": b.x,
                "local_y": b.y,
                "width_m": b.width_m,
                "depth_m": b.depth_m,
                "height_m": b.height_m,
                "orientation_deg": b.orientation_deg,
            }
            for b in placement.buildings
            if b.spatial_tier == "tier_3_background_infill"
        ]
        zone_inputs = [
            {
                "id": b.id,
                "uri": b.uri,
                "label": b.label,
                "local_x": b.x,
                "local_y": b.y,
            }
            for b in placement.buildings
            if b.spatial_tier == "horizon_zone"
        ]
        obj_inputs = [
            {
                "id": o.id,
                "uri": o.uri,
                "label": o.label,
                "category": o.category,
                "building_id": o.building_id,
                "interior_space_id": o.interior_space_id,
                "placement_scope": o.placement_scope,
                "synthesis_origin": o.synthesis_origin,
                "evidence_tier": o.evidence_tier,
                "era_note": o.era_note,
                "epistemic_status": o.provenance.epistemic_status,
                "disclosure_badge": o.provenance.disclosure_badge,
                "state": o.state.model_dump(),
                "local_pos_m": o.local_pos_m,
                "size_m": o.size_m,
                "rot_deg": o.rot_deg,
                "placement_surface": o.placement_surface,
                "day_evening_transitions": o.day_evening_transitions,
                "interaction_functions": fn_types_by_obj.get(o.id, ["show_info"]),
            }
            for o in objects.objects
        ]
        infra_inputs = [
            {
                "id": inf.id,
                "uri": inf.uri,
                "label": inf.label,
                "kind": inf.kind,
                "local_x": inf.x,
                "local_y": inf.y,
            }
            for inf in geo.infrastructure
        ]
        actor_inputs = [
            {
                "id": a.id,
                "uri": a.uri,
                "label": a.label,
                "kind": a.kind,
                "roles": a.roles,
            }
            for a in actors.actors
        ]
        return self.world_adapter.adapt_entities(
            buildings=bldg_inputs,
            objects=obj_inputs,
            excluded_objects=objects.temporally_excluded_objects,
            background_infill=bg_infill_inputs,
            infra=infra_inputs,
            zones=zone_inputs,
            actors=actor_inputs,
            background_ranges_override=background_ranges_override,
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
            if o.building_id:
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
