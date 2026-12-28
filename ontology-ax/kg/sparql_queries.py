"""Standard W3C SPARQL 1.1 & Indexed RDF Query Service over the HSO v2.1 Knowledge Graph.

100% domain-agnostic and 1st-class RDF native (ZERO deprecated *SpecJson blob queries).
Uses O(1) triple-index lookups for hot per-entity/type scans on 400k+ triple KGs while
preserving full W3C SPARQL 1.1 `query_dicts()` for arbitrary queries and `/api/v1/sparql`.
"""
from __future__ import annotations

from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Set

from rdflib import Graph, Namespace, RDF, RDFS, URIRef

PROJECT_ROOT = Path(__file__).resolve().parent.parent
HSO = Namespace("https://w3id.org/hso/core#")
INST = Namespace("https://w3id.org/hso/resource/")
GEO = Namespace("http://www.opengis.net/ont/geosparql#")

PREFIXES = """
PREFIX hso:  <https://w3id.org/hso/core#>
PREFIX inst: <https://w3id.org/hso/resource/>
PREFIX rdf:  <http://www.w3.org/1999/02/22-rdf-syntax-ns#>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
PREFIX owl:  <http://www.w3.org/2002/07/owl#>
PREFIX xsd:  <http://www.w3.org/2001/XMLSchema#>
PREFIX skos: <http://www.w3.org/2004/02/skos/core#>
PREFIX prov: <http://www.w3.org/ns/prov#>
PREFIX dcterms: <http://purl.org/dc/terms/>
PREFIX geo: <http://www.opengis.net/ont/geosparql#>
"""

SOURCE_CLASSES = (
    HSO.HistoricalSource, HSO.MapSource, HSO.PhotoSource,
    HSO.StatisticalSource, HSO.NewspaperSource,
    HSO.LiterarySource, HSO.ArtifactSource,
)
# Order subclasses before superclasses so OWL 2 RL inferred graphs resolve the most specific type
INFRA_CLASSES = (HSO.Alley, HSO.Road, HSO.Waterway, HSO.Bridge, HSO.TransitTrack, HSO.UtilityPole)
BUILDING_CLASSES = (HSO.EnterableBuilding, HSO.ExteriorOnlyBuilding, HSO.OpenAirZone, HSO.HorizonLandmark)
OBJECT_CLASSES = (
    HSO.Furniture, HSO.Publication, HSO.FoodAndUtensil,
    HSO.EverydayItem, HSO.Vehicle, HSO.Equipment, HSO.AbsentObjectSlot,
)
ACTOR_CLASSES = (HSO.DemographicGroup, HSO.CharacterRole)
EVENT_CLASSES = (HSO.HistoricalEvent, HSO.RegulatoryRule)


def _py(val: Any) -> Any:
    return val.toPython() if hasattr(val, "toPython") else val


def _date_in_range(vf: Any, vt: Any, target_date: Optional[str]) -> bool:
    if not target_date:
        return True
    if vf is not None and str(vf) > target_date:
        return False
    if vt is not None and str(vt) < target_date:
        return False
    return True


class SparqlService:
    """Reusable era/region-agnostic SPARQL 1.1 & indexed RDF query layer for the 9-stage HSO-AX pipeline."""

    def __init__(self, graph: Graph):
        self.g = graph

    def query_dicts(self, sparql_body: str, init_bindings: Optional[Dict[str, Any]] = None) -> List[Dict[str, Any]]:
        res = self.g.query(PREFIXES + sparql_body, initBindings=init_bindings or {})
        cols = [str(v) for v in res.vars]
        out: List[Dict[str, Any]] = []
        for row in res:
            item = {}
            for c, val in zip(cols, row):
                item[c] = val.toPython() if val is not None else None
            out.append(item)
        return out

    def _val(self, subj: URIRef, pred: URIRef) -> Any:
        v = self.g.value(subj, pred)
        return _py(v) if v is not None else None

    def _ancestors(self, space_uri: URIRef) -> List[URIRef]:
        """Walk spatiallyContains / spatiallyWithin upward without full-graph SPARQL+ scans."""
        found: List[URIRef] = []
        seen: Set[URIRef] = {space_uri}
        frontier: List[URIRef] = [space_uri]
        for _ in range(6):
            nxt: List[URIRef] = []
            for cur in frontier:
                for p in self.g.subjects(HSO.spatiallyContains, cur):
                    if p not in seen:
                        seen.add(p)
                        found.append(p)
                        nxt.append(p)
                for p in self.g.objects(cur, HSO.spatiallyWithin):
                    if p not in seen:
                        seen.add(p)
                        found.append(p)
                        nxt.append(p)
            if not nxt:
                break
            frontier = nxt
        return found

    def get_available_blocks(self) -> List[Dict[str, Any]]:
        rows: List[Dict[str, Any]] = []
        for blk in sorted(set(self.g.subjects(RDF.type, HSO.TargetBlock)), key=str):
            lbl = self._val(blk, RDFS.label)
            if lbl is None:
                continue
            rows.append({
                "uri": str(blk),
                "label": lbl,
                "size": self._val(blk, HSO.blockSizeM),
                "ctx": self._val(blk, HSO.culturalContext),
                "originLat": self._val(blk, HSO.originLat),
                "originLon": self._val(blk, HSO.originLon),
            })
        return rows

    def get_source_inventory_summary(self) -> List[Dict[str, Any]]:
        out: List[Dict[str, Any]] = []
        for cls in SOURCE_CLASSES:
            cnt = len(set(self.g.subjects(RDF.type, cls)))
            if cnt > 0:
                out.append({"type": str(cls), "cnt": cnt})
        out.sort(key=lambda x: x["cnt"], reverse=True)
        return out

    def get_block_meta(self, block_uri: str) -> Optional[Dict[str, Any]]:
        bu = URIRef(block_uri)
        lbl = self._val(bu, RDFS.label)
        if lbl is None:
            return None
        parent = next(self.g.subjects(HSO.spatiallyContains, bu), None)
        if parent is None:
            parent = next(self.g.objects(bu, HSO.spatiallyWithin), None)
        return {
            "label": lbl,
            "size": self._val(bu, HSO.blockSizeM),
            "ctx": self._val(bu, HSO.culturalContext),
            "traffic": self._val(bu, HSO.trafficSide),
            "signDir": self._val(bu, HSO.signboardDirection),
            "originLat": self._val(bu, HSO.originLat),
            "originLon": self._val(bu, HSO.originLon),
            "mapId": self._val(bu, HSO.historicalMapId),
            "parent": str(parent) if parent else None,
            "parentLabel": self._val(parent, RDFS.label) if parent else None,
        }

    def get_spatial_infrastructure(self, block_uri: str, target_date: str) -> List[Dict[str, Any]]:
        bu = URIRef(block_uri)
        contained = set(self.g.objects(bu, HSO.spatiallyContains)) | set(self.g.subjects(HSO.spatiallyWithin, bu))
        out: List[Dict[str, Any]] = []
        for u in contained:
            utypes = set(self.g.objects(u, RDF.type))
            matched = [c for c in INFRA_CLASSES if c in utypes]
            if not matched:
                continue
            vf = self._val(u, HSO.validFrom)
            vt = self._val(u, HSO.validTo)
            if not _date_in_range(vf, vt, target_date):
                continue
            lbl = self._val(u, RDFS.label)
            if lbl is None:
                continue
            out.append({
                "uri": str(u),
                "type": str(matched[0]),
                "label": lbl,
                "x": self._val(u, HSO.localX),
                "y": self._val(u, HSO.localY),
                "w": self._val(u, HSO.widthM),
                "d": self._val(u, HSO.depthM),
                "h": self._val(u, HSO.heightM),
                "orient": self._val(u, HSO.orientationDeg),
                "dist": self._val(u, HSO.distanceFromCenterM),
                "mat": self._val(u, HSO.surfaceMaterial),
                "ep": self._val(u, HSO.hasEpistemicStatus),
                "conf": self._val(u, HSO.confidenceScore),
                "disc": self._val(u, HSO.disclosureLabel),
                "vf": vf,
                "vt": vt,
                "lat": self._val(u, HSO.wgs84Lat),
                "lon": self._val(u, HSO.wgs84Lon),
                "wkt": self._val(u, GEO.asWKT),
                "mapStatus": self._val(u, HSO.mapVerificationStatus),
            })
        return out

    def get_buildings_and_zones(self, block_uri: str, target_date: str) -> List[Dict[str, Any]]:
        bu = URIRef(block_uri)
        candidates = (
            set(self.g.objects(bu, HSO.spatiallyContains))
            | set(self.g.subjects(HSO.spatiallyWithin, bu))
            | set(self.g.subjects(HSO.locatedIn, bu))
        )
        # HorizonLandmarks sit outside the 150m TargetBlock within its ancestor District/MacroRegion
        ancestor_set = set(self._ancestors(bu))
        if ancestor_set:
            for hl in self.g.subjects(RDF.type, HSO.HorizonLandmark):
                parent_links = (
                    set(self.g.objects(hl, HSO.spatiallyWithin))
                    | set(self.g.objects(hl, HSO.locatedIn))
                    | set(self.g.subjects(HSO.spatiallyContains, hl))
                )
                if parent_links & ancestor_set:
                    candidates.add(hl)
        out: List[Dict[str, Any]] = []
        for u in candidates:
            utypes = set(self.g.objects(u, RDF.type))
            matched = [c for c in BUILDING_CLASSES if c in utypes]
            if not matched:
                continue
            vf = self._val(u, HSO.validFrom)
            vt = self._val(u, HSO.validTo)
            if not _date_in_range(vf, vt, target_date):
                continue
            lbl = self._val(u, RDFS.label)
            if lbl is None:
                continue
            out.append({
                "uri": str(u),
                "type": str(matched[0]),
                "label": lbl,
                "role": self._val(u, HSO.buildingRole),
                "facesRoad": self._val(u, HSO.facesRoad),
                "x": self._val(u, HSO.localX),
                "y": self._val(u, HSO.localY),
                "w": self._val(u, HSO.widthM),
                "d": self._val(u, HSO.depthM),
                "h": self._val(u, HSO.heightM),
                "stories": self._val(u, HSO.storyCount),
                "orient": self._val(u, HSO.orientationDeg),
                "dist": self._val(u, HSO.distanceFromCenterM),
                "zone": self._val(u, HSO.renderZone),
                "ep": self._val(u, HSO.hasEpistemicStatus),
                "conf": self._val(u, HSO.confidenceScore),
                "disc": self._val(u, HSO.disclosureLabel),
                "arch": self._val(u, HSO.hasArchetype),
                "replaces": self._val(u, HSO.replacesStructure),
                "season": self._val(u, HSO.activeSeasonMonths),
                "hStart": self._val(u, HSO.activeHourStart),
                "hEnd": self._val(u, HSO.activeHourEnd),
                "vf": vf,
                "vt": vt,
                "rationale": self._val(u, HSO.analogyRationale),
                "lat": self._val(u, HSO.wgs84Lat),
                "lon": self._val(u, HSO.wgs84Lon),
                "wkt": self._val(u, GEO.asWKT),
                "mapStatus": self._val(u, HSO.mapVerificationStatus),
            })
        return out

    def get_building_parts(self, building_uri: str) -> Dict[str, Any]:
        bu = URIRef(building_uri)
        spec: Dict[str, Any] = {}
        signboards: List[str] = []
        sb_meta: List[Dict[str, str]] = []
        for part in self.g.objects(bu, HSO.hasPart):
            ptypes = set(self.g.objects(part, RDF.type))
            if HSO.Roof in ptypes:
                rt = self._val(part, HSO.roofType)
                if rt:
                    spec["roof"] = str(rt)
            if HSO.Wall in ptypes:
                wm = self._val(part, HSO.wallMaterial)
                if wm:
                    spec["walls"] = str(wm)
            if HSO.Window in ptypes:
                ws = self._val(part, HSO.windowStyle)
                if ws:
                    spec["windows"] = str(ws)
            if HSO.Entrance in ptypes:
                et = self._val(part, HSO.entranceType)
                if et:
                    spec["entrance"] = str(et)
            if HSO.Signboard in ptypes:
                txt = str(self._val(part, HSO.signboardText) or self._val(part, RDFS.label) or "")
                if txt and txt not in signboards:
                    signboards.append(txt)
                sb_meta.append({
                    "text": txt,
                    "script": str(self._val(part, HSO.signboardScript) or ""),
                    "direction": str(self._val(part, HSO.signboardDirection) or ""),
                })
        if signboards:
            spec["signboards"] = signboards
            spec["signboard_details"] = sb_meta
        return spec

    def get_interior_spaces(self, building_uri: str) -> List[Dict[str, Any]]:
        bu = URIRef(building_uri)
        rooms: List[Dict[str, Any]] = []
        for room in sorted(set(self.g.objects(bu, HSO.hasInteriorSpace)), key=str):
            conds: List[Dict[str, Any]] = []
            seen_env: Set[URIRef] = set()
            for ep in (HSO.hasEnvironmentCondition, HSO.hasLightingProfile, HSO.hasSurfaceProfile):
                for env in self.g.objects(room, ep):
                    if env in seen_env:
                        continue
                    seen_env.add(env)
                    c = {
                        "uri": str(env),
                        "label": str(self._val(env, RDFS.label) or ""),
                        "light_source": self._val(env, HSO.lightSourceType),
                        "lux_baseline": float(v) if (v := self._val(env, HSO.luxBaseline)) is not None else None,
                        "acoustic_note": self._val(env, HSO.acousticNote),
                        "surface_condition": self._val(env, HSO.surfaceCondition),
                        "crowd_density": self._val(env, HSO.crowdDensityLevel),
                    }
                    conds.append({k: v for k, v in c.items() if v is not None})
            rname = str(self._val(room, HSO.interiorRoomName) or self._val(room, RDFS.label) or "주 공간")
            rooms.append({
                "uri": str(room),
                "id": str(room).split("/")[-1].split("#")[-1],
                "label": str(self._val(room, RDFS.label) or rname),
                "room_name": rname,
                "environment_conditions": conds,
            })
        return rooms

    def get_object_states(self, object_uri: str) -> Dict[str, Any]:
        ou = URIRef(object_uri)
        states = list(self.g.objects(ou, HSO.hasState))
        if not states:
            return {"initial_state": None, "allowed_states": [], "state_descriptions": {}, "transitions": []}

        init_ref = self.g.value(ou, HSO.initialState)
        allowed: List[str] = []
        descs: Dict[str, str] = {}
        transitions: List[Dict[str, str]] = []
        seen_tr: Set[tuple[str, str]] = set()
        initial_state: Optional[str] = None

        for st in sorted(set(states), key=str):
            sk = self._val(st, HSO.stateKey)
            if not sk:
                continue
            sk_s = str(sk)
            if sk_s not in allowed:
                allowed.append(sk_s)
            vspec = self._val(st, HSO.visualChangeSpec) or self._val(st, RDFS.label)
            if vspec:
                descs[sk_s] = str(vspec)
            if self._val(st, HSO.isInitialState) is True or (init_ref is not None and st == init_ref):
                initial_state = sk_s
            trig = str(self._val(st, HSO.transitionTrigger) or "change_state")
            for nxt in self.g.objects(st, HSO.transitionsTo):
                nkey = self._val(nxt, HSO.stateKey)
                if nkey:
                    pair = (sk_s, str(nkey))
                    if pair not in seen_tr:
                        seen_tr.add(pair)
                        transitions.append({
                            "from_state": sk_s,
                            "to_state": str(nkey),
                            "trigger_function": trig,
                            "visual_change_spec": str(self._val(nxt, HSO.visualChangeSpec) or vspec or ""),
                        })

        if initial_state is None and allowed:
            initial_state = allowed[0]
        return {
            "initial_state": initial_state,
            "allowed_states": allowed,
            "state_descriptions": descs,
            "transitions": transitions,
        }

    def get_allowed_object_catalog(self, target_date: str) -> List[Dict[str, Any]]:
        out: List[Dict[str, Any]] = []
        seen: Set[URIRef] = set()
        for cls in OBJECT_CLASSES:
            for u in self.g.subjects(RDF.type, cls):
                if u in seen:
                    continue
                vf = self._val(u, HSO.validFrom)
                vt = self._val(u, HSO.validTo)
                if not _date_in_range(vf, vt, target_date):
                    continue
                lbl = self._val(u, RDFS.label)
                if lbl is None:
                    continue
                seen.add(u)
                out.append({
                    "uri": str(u),
                    "type": str(cls),
                    "label": lbl,
                    "loc": self._val(u, HSO.locatedIn),
                    "allowedRoles": self._val(u, HSO.allowedInBuildingRole),
                    "ep": self._val(u, HSO.hasEpistemicStatus),
                    "conf": self._val(u, HSO.confidenceScore),
                    "disc": self._val(u, HSO.disclosureLabel),
                    "price": self._val(u, HSO.priceText),
                    "pubStatus": self._val(u, HSO.hasPublicationStatus),
                    "vf": vf,
                    "vt": vt,
                })
        return out

    def get_temporally_excluded_objects(self, block_uri: str, target_date: str) -> List[Dict[str, Any]]:
        out: List[Dict[str, Any]] = []
        seen: Set[URIRef] = set()
        for cls in OBJECT_CLASSES:
            for u in self.g.subjects(RDF.type, cls):
                if u in seen:
                    continue
                vf = self._val(u, HSO.validFrom)
                vt = self._val(u, HSO.validTo)
                if _date_in_range(vf, vt, target_date):
                    continue
                lbl = self._val(u, RDFS.label)
                if lbl is None:
                    continue
                seen.add(u)
                out.append({
                    "uri": str(u),
                    "type": str(cls),
                    "label": lbl,
                    "vf": vf,
                    "vt": vt,
                    "allowedRoles": self._val(u, HSO.allowedInBuildingRole),
                    "pubStatus": self._val(u, HSO.hasPublicationStatus),
                    "ep": self._val(u, HSO.hasEpistemicStatus),
                    "conf": self._val(u, HSO.confidenceScore),
                    "disc": self._val(u, HSO.disclosureLabel),
                })
        return out

    def get_source_samples_for_context(self, target_date: str, limit_per_type: int = 8) -> Dict[str, List[Dict[str, Any]]]:
        """Retrieve temporally valid, publish-safe KG source samples grouped by source class for grounded synthesis."""
        samples: Dict[str, List[Dict[str, Any]]] = {}
        for cls in (HSO.ArtifactSource, HSO.PhotoSource, HSO.NewspaperSource, HSO.LiterarySource):
            cls_name = str(cls).split("#")[-1]
            bucket: List[Dict[str, Any]] = []
            for u in self.g.subjects(RDF.type, cls):
                vf = self._val(u, HSO.validFrom)
                vt = self._val(u, HSO.validTo)
                if not _date_in_range(vf, vt, target_date):
                    continue
                pii = self._val(u, HSO.exposesRealPersonPII)
                if pii is True or str(pii).lower() == "true":
                    continue
                lbl = self._val(u, RDFS.label)
                if not lbl:
                    continue
                bucket.append({
                    "uri": str(u),
                    "label": str(lbl)[:140],
                    "archive_id": str(self._val(u, HSO.archiveId) or ""),
                    "valid_from": str(vf or ""),
                    "publish_ok": self._val(u, HSO.publishOk) is not False,
                })
                if len(bucket) >= limit_per_type:
                    break
            if bucket:
                samples[cls_name] = bucket
        return samples

    def get_actors_for_block(self, block_uri: str, target_date: Optional[str] = None) -> List[Dict[str, Any]]:
        bu = URIRef(block_uri)
        scopes: Set[URIRef] = (
            {bu}
            | set(self.g.objects(bu, HSO.spatiallyContains))
            | set(self._ancestors(bu))
        )
        out: List[Dict[str, Any]] = []
        seen: Set[URIRef] = set()
        for cls in ACTOR_CLASSES:
            for u in self.g.subjects(RDF.type, cls):
                if u in seen:
                    continue
                loc = self.g.value(u, HSO.locatedIn)
                if loc not in scopes:
                    continue
                vf = self._val(u, HSO.validFrom)
                vt = self._val(u, HSO.validTo)
                if not _date_in_range(vf, vt, target_date):
                    continue
                lbl = self._val(u, RDFS.label)
                if lbl is None:
                    continue
                seen.add(u)
                out.append({
                    "uri": str(u),
                    "type": str(cls),
                    "label": lbl,
                    "loc": str(loc),
                    "ratio": self._val(u, HSO.populationRatio),
                    "ep": self._val(u, HSO.hasEpistemicStatus),
                    "conf": self._val(u, HSO.confidenceScore),
                    "disc": self._val(u, HSO.disclosureLabel),
                    "vf": vf,
                    "vt": vt,
                })
        return out

    def get_exclusions_for_space(self, block_uri: str, target_date: str) -> List[Dict[str, Any]]:
        bu = URIRef(block_uri)
        scopes: Set[URIRef] = {bu} | set(self._ancestors(bu))
        out: List[Dict[str, Any]] = []
        for u in self.g.subjects(RDF.type, HSO.ExclusionConstraint):
            matched_scope = next((s for s in self.g.objects(u, HSO.appliesToSpace) if s in scopes), None)
            if matched_scope is None:
                continue
            vf = self._val(u, HSO.validFrom)
            vt = self._val(u, HSO.validTo)
            if not _date_in_range(vf, vt, target_date):
                continue
            out.append({
                "uri": str(u),
                "label": str(self._val(u, RDFS.label) or ""),
                "cat": self._val(u, HSO.exclusionCategory),
                "reason": self._val(u, HSO.exclusionReason),
                "scope": str(matched_scope),
            })
        return out

    def get_events(self, block_uri: str, target_date: str, limit: int = 50) -> List[Dict[str, Any]]:
        bu = URIRef(block_uri)
        scopes: Set[URIRef] = (
            {bu}
            | set(self.g.objects(bu, HSO.spatiallyContains))
            | set(self._ancestors(bu))
        )
        out: List[Dict[str, Any]] = []
        seen: Set[URIRef] = set()
        # Prioritize RegulatoryRule first, then HistoricalEvent
        for cls in (HSO.RegulatoryRule, HSO.HistoricalEvent):
            for u in self.g.subjects(RDF.type, cls):
                if u in seen:
                    continue
                loc = self.g.value(u, HSO.locatedIn)
                if loc not in scopes:
                    continue
                vf = self._val(u, HSO.validFrom)
                vt = self._val(u, HSO.validTo)
                if not _date_in_range(vf, vt, target_date):
                    continue
                lbl = self._val(u, RDFS.label)
                if lbl is None:
                    continue
                seen.add(u)
                out.append({
                    "uri": str(u),
                    "type": str(cls),
                    "label": lbl,
                    "vf": vf,
                    "vt": vt,
                    "note": self._val(u, RDFS.comment),
                    "isDisc": self._val(u, HSO.isDiscontinuityEvent),
                    "discDom": self._val(u, HSO.discontinuityDomain),
                })
                if len(out) >= limit:
                    return out
        return out

    def get_archetypes(self, cultural_context: Optional[str] = None) -> List[Dict[str, Any]]:
        out: List[Dict[str, Any]] = []
        for u in self.g.subjects(RDF.type, HSO.ArchitecturalArchetype):
            ctx = self._val(u, HSO.culturalContext)
            if cultural_context and ctx is not None and str(ctx) != cultural_context:
                continue
            lbl = self._val(u, RDFS.label)
            if lbl is None:
                continue
            out.append({"uri": str(u), "label": lbl, "ctx": ctx})
        return out

    def get_evidence_chain(self, entity_uri: str) -> List[Dict[str, Any]]:
        eu = URIRef(entity_uri)
        sources = set(self.g.objects(eu, HSO.supportedBy)) | set(self.g.objects(eu, HSO.generalizedFrom))
        out: List[Dict[str, Any]] = []
        for src in sorted(sources, key=str):
            out.append({
                "src": str(src),
                "label": str(self._val(src, RDFS.label) or str(src)),
                "aid": self._val(src, HSO.archiveId),
                "lic": self._val(src, HSO.hasLicensePolicy),
                "dsem": self._val(src, HSO.hasDateSemantics),
                "lim": self._val(src, HSO.limitationNote),
                "url": self._val(src, HSO.sourceUrl),
                "publish_ok": self._val(src, HSO.publishOk),
                "pii": self._val(src, HSO.exposesRealPersonPII),
            })
        return out

    def get_tram_surveys(self, limit: int = 20) -> List[Dict[str, Any]]:
        rows: List[Dict[str, Any]] = []
        for u in self.g.subjects(RDF.type, HSO.MovementPattern):
            lbl = self._val(u, RDFS.label)
            if lbl is None:
                continue
            rows.append({
                "uri": str(u),
                "label": lbl,
                "boarded": self._val(u, HSO.transitBoarded),
                "alighted": self._val(u, HSO.transitAlighted),
                "through": self._val(u, HSO.transitThrough),
                "hours": self._val(u, HSO.transitHoursCounted),
            })
        rows.sort(key=lambda r: int(r["boarded"] or 0), reverse=True)
        return rows[:limit]
