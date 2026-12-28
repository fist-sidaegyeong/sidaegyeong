"""Implementation of all 13 AX API Nodes backed by W3C OWL 2 RL, SPARQL 1.1, SHACL, and Reasoning Engines."""
from __future__ import annotations

import json
import math
from typing import Any, Dict, List, Optional, Set, Tuple

from rdflib import Graph, Literal, Namespace, RDF, RDFS, XSD, URIRef

from ax_nodes.schemas import (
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
    InfraElement,
    IntegrationVerificationOutput,
    InteractionCard,
    InteriorSpaceItem,
    InteriorSpaceOutput,
    ObjectCompositionOutput,
    PlacedObjectItem,
    ProvenanceGuard,
    StructureGeneralizationOutput,
    VerificationResult,
)
from kg.sparql_queries import SparqlService
from ontology.reasoner import run_owl2_rl_reasoner, run_shacl_validation
from reasoning.epistemic_engine import EpistemicEngine
from reasoning.generalization_engine import GeneralizationEngine
from reasoning.spatial_reasoner import SpatialFootprint, SpatialReasoner
from reasoning.temporal_reasoner import TemporalReasoner

HSO = Namespace("https://w3id.org/hso/core#")
INST = Namespace("https://w3id.org/hso/resource/")
GEO = Namespace("http://www.opengis.net/ont/geosparql#")


def _short_id(uri: Any) -> str:
    s = str(uri or "")
    if "#" in s:
        return s.split("#")[-1]
    return s.rstrip("/").split("/")[-1]


def _make_wkt_polygon(x: float, y: float, w: float, d: float, orient_deg: float = 0.0) -> str:
    """Compute local metric GeoSPARQL WKT POLYGON for a footprint centered at (x, y)."""
    hw, hd = max(0.5, w) / 2.0, max(0.5, d) / 2.0
    rad = math.radians(orient_deg)
    c, s = math.cos(rad), math.sin(rad)
    corners = [(-hw, -hd), (hw, -hd), (hw, hd), (-hw, hd), (-hw, -hd)]
    pts = []
    for dx, dy in corners:
        rx = round(x + dx * c - dy * s, 2)
        ry = round(y + dx * s + dy * c, 2)
        pts.append(f"{rx} {ry}")
    return f"POLYGON(({', '.join(pts)}))"


def _safe_json(val: Any) -> Dict[str, Any]:
    if not val:
        return {}
    if isinstance(val, dict):
        return val
    try:
        parsed = json.loads(str(val))
        return parsed if isinstance(parsed, dict) else {"value": parsed}
    except Exception:
        return {"raw": str(val)}


def _parse_allowed_roles(raw: Optional[str]) -> List[str]:
    if not raw:
        return []
    return [r.strip() for r in str(raw).split(",") if r.strip()]


class AXNodeEngine:
    """Encapsulates all 13 AX APIs operating over the inferred Knowledge Graph."""

    def __init__(self, inferred_graph: Graph, raw_graph: Optional[Graph] = None):
        self.g = inferred_graph
        self.raw_g = raw_graph or inferred_graph
        self.sparql = SparqlService(inferred_graph)
        self.epistemic = EpistemicEngine()
        self.generalizer = GeneralizationEngine()
        self.temporal = TemporalReasoner(inferred_graph)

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
            texture_derivative_allowed=assess.texture_derivative_allowed,
            commercial_allowed=assess.commercial_allowed,
            warnings=assess.warnings,
        )

    # =========================================================================
    # NODE 1: 지리·지형 API (Map-grounded Spatial Base)
    # =========================================================================
    def node_01_geography_terrain(self, block_id: str, era: str) -> GeographyTerrainOutput:
        era_info = self.generalizer.resolve_era_reference(era)
        block_uri = str(INST[f"space/{block_id}"])
        meta = self.sparql.get_block_meta(block_uri)
        if not meta:
            raise ValueError(f"Unknown space_id '{block_id}' in Knowledge Graph.")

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
            infra_list.append(
                InfraElement(
                    id=_short_id(uri),
                    uri=uri,
                    kind=_short_id(r["type"]),
                    label=str(r["label"]),
                    x=x,
                    y=y,
                    width_m=w,
                    depth_m=d,
                    orientation_deg=orient,
                    surface_material=str(r["mat"] or ""),
                    wkt_footprint=_make_wkt_polygon(x, y, w, d, orient),
                    provenance=self._provenance(uri, r["ep"], r["conf"], r["disc"]),
                )
            )

        # Extract explicit topological links (intersectsWith, spansWaterway, carriesTrack)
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
            block_id=block_id,
            block_uri=block_uri,
            block_label=str(meta["label"]),
            block_size_m=float(meta["size"] or 150.0),
            cultural_context=str(meta["ctx"] or "generic_historical"),
            traffic_side=str(meta["traffic"] or "unregulated"),
            signboard_direction=str(meta["signDir"] or "RTL"),
            parent_district=str(meta["parentLabel"]) if meta.get("parentLabel") else None,
            infrastructure=infra_list,
            topology_links=topo_links,
        )

    # =========================================================================
    # NODE 2: 건축물 배치 API (Map Footprints + User Enterable & Role Overrides)
    # =========================================================================
    def node_02_building_placement(
        self,
        req: BlueprintRequest,
        geo: GeographyTerrainOutput,
    ) -> BuildingPlacementOutput:
        era_info = self.generalizer.resolve_era_reference(req.era)
        rows = self.sparql.get_buildings_and_zones(geo.block_uri, era_info["ref_date"])

        # Deduplicate by URI (SPARQL can return multiple types if inferred)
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
            role = str(r.get("role") or "unknown_commercial_lot")
            label = str(r["label"])
            zone = str(r.get("zone") or ("horizon_only" if tname == "HorizonLandmark" else "walkable"))
            is_gap_default = (role == "unknown_commercial_lot")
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
            orient = float(r["orient"] or 0.0)
            dist = float(r["dist"] or round(math.hypot(x, y), 1))

            facade_spec = _safe_json(r.get("facade"))
            interior_spec = _safe_json(r.get("interior")) if r.get("interior") else None
            prov = self._provenance(uri, r["ep"], r["conf"], r["disc"])

            # Apply user BuildingOverride if present!
            user_overridden = False
            override_note: Optional[str] = None
            if bid in req.building_overrides:
                ov = req.building_overrides[bid]
                user_overridden = True
                override_note = ov.note
                if ov.role:
                    role = ov.role
                    tmpl = self.generalizer.default_setting_for_role(role, geo.cultural_context)
                    # Blend role defaults for facade/interior if originally unknown or empty
                    if is_gap_default or not facade_spec:
                        facade_spec = dict(tmpl["facade"])
                    if is_gap_default or not interior_spec:
                        interior_spec = dict(tmpl["interior"])
                if ov.label:
                    label = ov.label
                if ov.enterable is not None and zone != "horizon_only":
                    is_enterable = ov.enterable
                if ov.height_m is not None:
                    h = float(ov.height_m)
                elif ov.stories is not None:
                    h = round(3.4 * ov.stories + 0.8, 1)
                if ov.facade_patch:
                    facade_spec.update(ov.facade_patch)
                if ov.interior_patch:
                    interior_spec = dict(interior_spec or {})
                    interior_spec.update(ov.interior_patch)
                # User-overridden unknown lots remain transparently disclosed as customized/estimated
                if prov.epistemic_status == "Confirmed":
                    prov.warnings.append("사료 확정 건물에 사용자 커스텀 오버라이드가 적용됨")
                else:
                    prov.disclosure_badge = f"사용자 세팅 ({role}) · 추정 기반"

            if zone != "horizon_only":
                zone = "walkable" if (is_enterable or tname == "OpenAirZone") else "exterior_only"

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
                    width_m=w,
                    depth_m=d,
                    height_m=h,
                    orientation_deg=orient,
                    distance_from_center_m=dist,
                    faces_road=_short_id(r["facesRoad"]) if r.get("facesRoad") else None,
                    archetype_uri=str(r["arch"]) if r.get("arch") else None,
                    wkt_footprint=_make_wkt_polygon(x, y, w, d, orient),
                    valid_from=str(r["vf"]) if r.get("vf") else None,
                    valid_to=str(r["vt"]) if r.get("vt") else None,
                    raw_facade_spec=facade_spec,
                    raw_interior_spec=interior_spec,
                    override_note=override_note,
                    provenance=prov,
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
    # NODE 3: 구조물 일반화 API (EvidenceGap Defaulting & Archetype Bounds)
    # =========================================================================
    def node_03_structure_generalization(
        self,
        era: str,
        geo: GeographyTerrainOutput,
        placement: BuildingPlacementOutput,
    ) -> StructureGeneralizationOutput:
        era_info = self.generalizer.resolve_era_reference(era)
        target_year = int(era_info["ref_year"])

        # Index all archetypes in KG for the space's cultural context
        arch_rows = self.sparql.get_archetypes(geo.cultural_context)
        arch_map: Dict[str, Dict[str, Any]] = {str(r["uri"]): r for r in arch_rows}
        arch_by_id: Dict[str, Dict[str, Any]] = {_short_id(r["uri"]): r for r in arch_rows}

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

            tmpl = self.generalizer.default_setting_for_role(b.building_role, geo.cultural_context)
            arch_row = arch_map.get(b.archetype_uri or "") or arch_by_id.get(tmpl["archetype"])
            arch_uri = str(arch_row["uri"]) if arch_row else None
            arch_lbl = str(arch_row["label"]) if arch_row else tmpl["archetype"]
            var_json = str(arch_row["spec"]) if arch_row else json.dumps(tmpl, ensure_ascii=False)

            spec_dict = _safe_json(var_json)
            era_rng = spec_dict.get("era_range", [target_year - 5, target_year + 5])
            src_year = int((era_rng[0] + era_rng[1]) // 2) if isinstance(era_rng, list) and len(era_rng) == 2 else target_year
            src_ctx = str(spec_dict.get("cultural_context", geo.cultural_context))

            decision = self.generalizer.evaluate_transferability(
                target_year=target_year,
                target_context=geo.cultural_context,
                source_year=src_year,
                source_context=src_ctx,
                archetype_uri=arch_uri,
                archetype_label=arch_lbl,
                variance_spec_json=var_json,
                existing_rationale=(
                    f"지도 필지 확인·업종 사료 공백 → '{arch_lbl}' 유형으로 보편 디폴트({b.building_role}) 구축"
                    if b.is_evidence_gap_default
                    else None
                ),
            )
            if b.is_evidence_gap_default:
                gap_filled += 1

            gen_items.append(
                GeneralizationItem(
                    building_id=b.id,
                    building_label=b.label,
                    building_role=b.building_role,
                    is_evidence_gap_fill=b.is_evidence_gap_default,
                    transferable=decision.transferable,
                    archetype_label=decision.archetype_label,
                    variance_bounds=decision.variance_bounds,
                    default_template=tmpl,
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
    # NODE 4: 건축물 외관 API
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
            if not spec and b.id in gen_by_id:
                spec = dict(gen_by_id[b.id].default_template.get("facade", {}))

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
    # NODE 5: 내부 공간 API (Restricted to User-Selected Enterable Buildings + Allowed Object Catalog!)
    # =========================================================================
    def node_05_interior_space(
        self,
        era: str,
        geo: GeographyTerrainOutput,
        placement: BuildingPlacementOutput,
        generalization: StructureGeneralizationOutput,
    ) -> InteriorSpaceOutput:
        era_info = self.generalizer.resolve_era_reference(era)
        catalog_rows = self.sparql.get_allowed_object_catalog(era_info["ref_date"])
        gen_by_id = {g.building_id: g for g in generalization.items}

        # Deduplicate catalog rows by object ID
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
            if not ispec and b.id in gen_by_id:
                ispec = dict(gen_by_id[b.id].default_template.get("interior", {}))
            if not ispec:
                tmpl = self.generalizer.default_setting_for_role(b.building_role, geo.cultural_context)
                ispec = dict(tmpl.get("interior", {}))

            # Build allowed object catalog dynamically governed by this building's current role setting!
            allowed_catalog: List[AllowedCatalogItem] = []
            for oid, cr in sorted(catalog_by_id.items()):
                aroles = _parse_allowed_roles(cr.get("allowedRoles"))
                if b.building_role in aroles:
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
                    rooms=list(ispec.get("rooms", ["주 공간"])),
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
    # NODE 6: 객체 구성 API (Artifacts/Dishes/Books + User Overrides Governed by Building Setting!)
    # =========================================================================
    def node_06_object_composition(
        self,
        req: BlueprintRequest,
        geo: GeographyTerrainOutput,
        placement: BuildingPlacementOutput,
    ) -> ObjectCompositionOutput:
        era_info = self.generalizer.resolve_era_reference(req.era)
        b_by_id = {b.id: b for b in placement.buildings}

        # 1) All era-valid objects in the KG catalog
        catalog_rows = self.sparql.get_allowed_object_catalog(era_info["ref_date"])
        catalog_by_id: Dict[str, Dict[str, Any]] = {}
        for r in catalog_rows:
            oid = _short_id(r["uri"])
            if oid not in catalog_by_id:
                catalog_by_id[oid] = r

        # 2) Temporally excluded objects (proving era anachronism filter!)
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

        # 3) Default objects placed in enterable buildings
        placed_per_bldg: Dict[str, List[Tuple[str, bool]]] = {b.id: [] for b in placement.buildings if b.is_enterable}
        for oid, r in sorted(catalog_by_id.items()):
            loc_id = _short_id(r.get("loc"))
            if loc_id in placed_per_bldg:
                # Only auto-place if compatible with the building's (possibly overridden) role!
                b = b_by_id[loc_id]
                aroles = _parse_allowed_roles(r.get("allowedRoles"))
                if not aroles or b.building_role in aroles:
                    placed_per_bldg[loc_id].append((oid, False))

        # For enterable buildings that were overridden from unknown lot (so no native KG objects), seed role-matched catalog defaults!
        for bid, obj_list in placed_per_bldg.items():
            if not obj_list:
                b = b_by_id[bid]
                for oid, r in sorted(catalog_by_id.items()):
                    aroles = _parse_allowed_roles(r.get("allowedRoles"))
                    if b.building_role in aroles:
                        obj_list.append((oid, False))

        # 4) Apply user object_overrides strictly governed by building setting & enterability!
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

        # 5) Materialize PlacedObjectItem list
        placed_items: List[PlacedObjectItem] = []
        absent_count = 0
        for bid, pairs in placed_per_bldg.items():
            b = b_by_id[bid]
            for oid, is_custom in pairs:
                r = catalog_by_id[oid]
                cat = _short_id(r["type"])
                is_absent = (cat == "AbsentObjectSlot")
                if is_absent:
                    absent_count += 1
                placed_items.append(
                    PlacedObjectItem(
                        id=oid,
                        uri=str(r["uri"]),
                        label=str(r["label"]),
                        category=cat,
                        building_id=bid,
                        building_label=b.label,
                        building_role=b.building_role,
                        allowed_roles=_parse_allowed_roles(r.get("allowedRoles")),
                        price_text=str(r["price"]) if r.get("price") else None,
                        is_absent_slot=is_absent,
                        user_customized=is_custom,
                        valid_from=str(r["vf"]) if r.get("vf") else None,
                        valid_to=str(r["vt"]) if r.get("vt") else None,
                        provenance=self._provenance(str(r["uri"]), r["ep"], r["conf"], r["disc"]),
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
    # NODE 7: 인물 API
    # =========================================================================
    def node_07_actor_persona(self, geo: GeographyTerrainOutput) -> ActorPersonaOutput:
        rows = self.sparql.get_actors_for_block(geo.block_uri)
        actors: List[ActorPersonaItem] = []
        seen: Set[str] = set()
        for r in rows:
            uri = str(r["uri"])
            if uri in seen:
                continue
            seen.add(uri)
            cspec = _safe_json(r.get("cspec"))
            roles = cspec.get("roles", [])
            if isinstance(roles, str):
                roles = [roles]
            costume = cspec.get("costume_autumn") or cspec.get("dominant") or json.dumps(cspec, ensure_ascii=False)
            actors.append(
                ActorPersonaItem(
                    id=_short_id(uri),
                    label=str(r["label"]),
                    kind=_short_id(r["type"]),
                    location_id=_short_id(r["loc"]),
                    population_ratio=float(r["ratio"] or 0.1),
                    roles=roles,
                    costume_norm=str(costume),
                    provenance=self._provenance(uri, r["ep"], r["conf"], r["disc"]),
                )
            )
        return ActorPersonaOutput(actors=actors)

    # =========================================================================
    # NODE 8: 행동·이동 API
    # =========================================================================
    def node_08_behavior_movement(
        self,
        era: str,
        geo: GeographyTerrainOutput,
        placement: BuildingPlacementOutput,
    ) -> BehaviorMovementOutput:
        era_info = self.generalizer.resolve_era_reference(era)
        events = self.sparql.get_events(geo.block_uri, era_info["ref_date"])
        reg_rules = [
            {"id": _short_id(e["uri"]), "label": str(e["label"]), "note": str(e["note"] or "")}
            for e in events
            if _short_id(e["type"]) == "RegulatoryRule"
        ]

        # NDL transit survey (relevant only for colonial Gyeongseong blocks with tram tracks)
        has_tram = any(i.kind == "TransitTrack" for i in geo.infrastructure)
        transit_stats: List[Dict[str, Any]] = []
        if has_tram or "colonial" in geo.cultural_context:
            for row in self.sparql.get_tram_surveys()[:8]:
                transit_stats.append({"stop": str(row["label"]), "survey": _safe_json(row.get("spec"))})

        routes = [
            {
                "route_id": f"route_{inf.id}",
                "corridor": inf.label,
                "kind": inf.kind,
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

    # =========================================================================
    # NODE 9: Function API (Interactive Information Display Cards for Artifacts/Dishes/Books)
    # =========================================================================
    def node_09_function_interaction(
        self,
        objects: ObjectCompositionOutput,
        placement: BuildingPlacementOutput,
    ) -> FunctionInteractionOutput:
        # Query all interaction payloads from KG
        fn_map: Dict[str, Tuple[str, str]] = {}
        rows = self.sparql.query_dicts("""
            SELECT ?obj ?itype ?ipayload WHERE {
                ?obj hso:hasInteraction ?fn .
                ?fn hso:interactionType ?itype ; hso:interactionPayload ?ipayload .
            }
        """)
        for r in rows:
            fn_map[_short_id(r["obj"])] = (str(r["itype"]), str(r["ipayload"]))

        cards: List[InteractionCard] = []
        for obj in objects.objects:
            itype, ipayload = fn_map.get(obj.id, ("inspect_artifact", f"{obj.label} 역사 고증 정보 표시"))
            cards.append(
                InteractionCard(
                    target_id=obj.id,
                    target_label=obj.label,
                    building_id=obj.building_id,
                    category=obj.category,
                    interaction_type=itype,
                    display_title=obj.label,
                    historical_info=ipayload,
                    price_context=obj.price_text,
                    epistemic_tier=obj.provenance.tier,
                    disclosure_badge=obj.provenance.disclosure_badge,
                    source_ids=obj.provenance.source_ids,
                )
            )

        # Also bind horizon landmark info cards
        for b in placement.buildings:
            if b.render_zone == "horizon_only":
                cards.append(
                    InteractionCard(
                        target_id=b.id,
                        target_label=b.label,
                        building_id=b.id,
                        category="HorizonLandmark",
                        interaction_type="inspect_horizon_landmark",
                        display_title=b.label,
                        historical_info=json.dumps(b.raw_facade_spec, ensure_ascii=False),
                        epistemic_tier=b.provenance.tier,
                        disclosure_badge=b.provenance.disclosure_badge,
                        source_ids=b.provenance.source_ids,
                    )
                )

        return FunctionInteractionOutput(total_interactive_items=len(cards), cards=cards)

    # =========================================================================
    # NODE 10: 환경 API (Generalized Canonical Environmental Baseline — Era/District Level)
    # =========================================================================
    def node_10_environment(self, era: str, geo: GeographyTerrainOutput) -> EnvironmentProfileOutput:
        era_info = self.generalizer.resolve_era_reference(era)
        ctx = geo.cultural_context
        if "bukchon" in ctx:
            lighting = "전반적 저조도(어두운 종로·골목) + 극장(단성사) 및 상점 전등 국부 대비; 남촌보다 어두움"
            surface = "비포장 흙길(종로·돈화문로·골목), 북편향 전차 복선 궤도, 노출 개천·물길"
            contrast = "북촌 조선인 상권(저층 한옥·어두운 가로) vs 남촌 본정(일본식 2~3층 연와·밝은 가로등)"
        elif "namchon" in ctx:
            lighting = "고조도 상업가(밝은 가로등·대형 유리 쇼윈도 야간 조명)"
            surface = "정비된 보도·가로수·전차 교차 광장"
            contrast = "남촌 일본인 중심 상권으로 북촌(종로) 대비 조명·건축 높이·보도 정비 수준이 월등히 높음"
        else:
            lighting = "자연광 및 청사초롱·기름등잔 (전기 가로등·전등 전면 부재)"
            surface = "비포장 황토 대로 및 자연 배수로 (전차·전신주 전면 부재)"
            contrast = "개항 이전 조선 후기 도성 상업가(육의전 시전 행랑) 일반화 환경"

        return EnvironmentProfileOutput(
            era_label=era_info["label"],
            cultural_context=ctx,
            lighting_profile=lighting,
            surface_profile=surface,
            climate_baseline={"mode": "generalized_canonical_model", "note": "특정 일시·날씨 종속 없이 시대·권역 대표 환경 프로파일 적용"},
            district_contrast_note=contrast,
        )

    # =========================================================================
    # NODE 11: 고증 검증 API (Live W3C OWL 2 RL + SHACL Validation on Scene Graph!)
    # =========================================================================
    def node_11_historical_verification(
        self,
        req: BlueprintRequest,
        geo: GeographyTerrainOutput,
        placement: BuildingPlacementOutput,
        generalization: StructureGeneralizationOutput,
        objects: ObjectCompositionOutput,
    ) -> VerificationResult:
        era_info = self.generalizer.resolve_era_reference(req.era)
        scene_g = Graph()
        scene_g.bind("hso", HSO)
        scene_g.bind("inst", INST)

        blk_uri = URIRef(geo.block_uri)
        scene_g.add((blk_uri, RDF.type, HSO.TargetBlock))
        scene_g.add((blk_uri, HSO.blockSizeM, Literal(str(geo.block_size_m), datatype=XSD.decimal)))

        sc_uri = INST[f"scene/eval_{geo.block_id}_{era_info['era_id']}"]
        scene_g.add((sc_uri, RDF.type, HSO.SceneContext))
        scene_g.add((sc_uri, HSO.locatedIn, blk_uri))
        scene_g.add((sc_uri, HSO.targetDateTime, Literal(f"{era_info['ref_date']}T12:00:00+09:00", datatype=XSD.dateTime)))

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

        for obj in objects.objects:
            ou = URIRef(obj.uri)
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
                scene_g.add((ou, HSO.analogyRationale, Literal("동시대 동일 권역 생활사료 일반화", lang="ko")))

        # Optional synthetic violation injection for live negative verification tests
        for idx, inj in enumerate(req.injected_test_violations, 1):
            iu = INST[f"injected/test_{idx}"]
            kind = inj.get("type", "anachronism")
            scene_g.add((iu, RDF.type, HSO.EnterableBuilding))
            scene_g.add((iu, RDFS.label, Literal(inj.get("label", f"주입 위반 테스트 {idx}"), lang="ko")))
            scene_g.add((iu, HSO.placedInScene, sc_uri))
            if kind == "anachronism":
                scene_g.add((iu, HSO.hasEpistemicStatus, HSO.Confirmed))
                scene_g.add((iu, HSO.validFrom, Literal(inj.get("valid_from", "1934-01-01"), datatype=XSD.date)))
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

        _, owl_rep = run_owl2_rl_reasoner(scene_g)
        shacl_rep = run_shacl_validation(scene_g, use_owlrl_inference=True)

        # Inherited exclusions via OWL 2 TransitiveProperty spatiallyContains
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
    # NODE 12: 통합 검증 API (Cross-API Spatial, Role-Object Scope & Governance Consistency)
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

        # 1) Spatial metric bounds & pairwise building collision validation
        sr = SpatialReasoner(block_size_m=geo.block_size_m)
        footprints = [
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
            )
            for b in placement.buildings
        ]
        srep = sr.validate_layout(footprints)
        errors.extend(srep.boundary_violations)
        warnings.extend(srep.collision_warnings)

        # 2) Enterable building <-> Interior <-> Object consistency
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

        # 3) Era / cultural-context sanity check (e.g., no tram tracks in late_joseon)
        ctx_ok = True
        if "late_joseon" in geo.cultural_context:
            if any(i.kind == "TransitTrack" for i in geo.infrastructure):
                ctx_ok = False
                errors.append("조선 후기 공간에 근대 전차 궤도가 혼입됨")

        # 4) License / PII governance check
        lic_ok = all("License Violation" not in v.get("message", "") and "Privacy Violation" not in v.get("message", "") for v in hist_ver.violations)
        if not lic_ok:
            errors.append("라이선스(KOGL4 3D 파생) 또는 실존 인물 PII 위반이 고증 검증에서 적발됨")

        return IntegrationVerificationOutput(
            passed=(len(errors) == 0 and hist_ver.passed),
            spatial_consistent=(len(srep.boundary_violations) == 0),
            object_scope_consistent=obj_scope_ok,
            context_consistent=ctx_ok,
            license_pii_consistent=lic_ok,
            errors=errors,
            warnings=warnings,
            inferred_spatial_relations=srep.inferred_relations,
        )
