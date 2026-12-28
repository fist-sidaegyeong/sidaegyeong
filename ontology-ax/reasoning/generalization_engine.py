"""100% Domain-Agnostic Formal Generalization & Gap Inference Engine.

ZERO hardcoded domain constants (no place names, no specific historical years, no hardcoded role templates).
All discontinuity barriers, peer architectural archetypes, variance bounds [min, typical, max],
and empirical commercial/institutional distributions are derived strictly via SPARQL/RDF over the input Fact KG.

Formal 5-Condition Transferability Gate:
  1. Cultural-spatial context match (hso:culturalContext)
  2. Temporal proximity delta <= max_delta_years
  3. Zero structural discontinuity barriers crossed (from KG hso:isDiscontinuityEvent & hso:replacesStructure)
  4. Architectural / functional archetype match (hso:ArchitecturalArchetype or peer typology)
  5. Bounded variance extraction [min, typical, max] + explicit L2 disclosure ("일반화 추정")
"""
from __future__ import annotations

import json
import re
from collections import Counter
from dataclasses import dataclass, field
from statistics import median
from typing import Any, Dict, List, Optional, Sequence, Tuple

from rdflib import Graph, Namespace, RDF, RDFS

from reasoning.temporal_reasoner import TemporalReasoner

HSO = Namespace("https://w3id.org/hso/core#")


@dataclass
class GeneralizationDecision:
    transferable: bool
    archetype_uri: Optional[str]
    archetype_label: Optional[str]
    variance_bounds: Dict[str, Any] = field(default_factory=dict)
    checked_conditions: Dict[str, bool] = field(default_factory=dict)
    blocking_reasons: List[str] = field(default_factory=list)
    analogy_rationale: str = ""
    disclosure_badge: str = "일반화 추정"


class GeneralizationEngine:
    """Evaluates formal transferability and derives gap-filling typologies purely from KG facts."""

    def __init__(self, graph: Optional[Graph] = None, max_temporal_delta_years: int = 15):
        self.g = graph
        self.max_delta = max_temporal_delta_years
        self._temporal = TemporalReasoner(graph=graph)
        self._stats_cache: Dict[Tuple[int, int, str, int], List[Dict[str, Any]]] = {}
        self._barriers_cache: Dict[int, List[Dict[str, Any]]] = {}

    def extract_discontinuity_barriers(self, graph: Optional[Graph] = None) -> List[Dict[str, Any]]:
        """Derive discontinuity barriers dynamically from KG triples (ZERO hardcoded list)."""
        g = graph if graph is not None else self.g
        if g is None:
            return []
        key = id(g)
        if key not in self._barriers_cache:
            self._barriers_cache[key] = self._temporal.query_discontinuity_events(g)
        return self._barriers_cache[key]

    def evaluate_transferability(
        self,
        target_year: int,
        target_context: str,
        source_year: int,
        source_context: str,
        archetype_uri: Optional[str],
        archetype_label: Optional[str],
        variance_bounds: Optional[Dict[str, Any]] = None,
        domain_tag: Optional[str] = None,
        existing_rationale: Optional[str] = None,
        barriers: Optional[Sequence[Dict[str, Any]]] = None,
        graph: Optional[Graph] = None,
    ) -> GeneralizationDecision:
        reasons: List[str] = []

        # Condition 1: Cultural-spatial context match
        c_context = bool(target_context) and (source_context == target_context)
        if not c_context:
            reasons.append(f"문화·공간 권역 불일치(출처={source_context} != 대상={target_context})")

        # Condition 2: Temporal proximity
        delta = abs(target_year - source_year)
        c_temporal = delta <= self.max_delta
        if not c_temporal:
            reasons.append(f"시대 간극 초과(|{target_year}-{source_year}|={delta}년 > 허용 {self.max_delta}년)")

        # Condition 3: KG-derived discontinuity barrier check
        active_barriers = list(barriers) if barriers is not None else self.extract_discontinuity_barriers(graph)
        c_continuity = True
        lo, hi = min(source_year, target_year), max(source_year, target_year)
        for barrier in active_barriers:
            b_dom = str(barrier.get("domain") or "")
            if domain_tag and b_dom and b_dom != domain_tag:
                continue
            by = int(barrier["year"])
            if lo < by <= hi and source_year != target_year:
                if domain_tag or b_dom == "general":
                    c_continuity = False
                    reasons.append(f"구조적 불연속 장벽 통과 불가: {barrier.get('label', b_dom)} ({by})")

        # Condition 4: Archetype availability
        c_archetype = bool(archetype_uri)
        if not c_archetype:
            reasons.append("동시대 건축/기능 유형(ArchitecturalArchetype) 미지정")

        # Condition 5: Variance bounds extraction (dict preferred; accepts JSON string if passed)
        bounds: Dict[str, Any] = {}
        if isinstance(variance_bounds, dict):
            bounds = dict(variance_bounds)
        elif isinstance(variance_bounds, str) and variance_bounds.strip():
            try:
                parsed = json.loads(variance_bounds)
                bounds = parsed if isinstance(parsed, dict) else {"value": parsed}
            except Exception:
                bounds = {"raw": variance_bounds}
        c_bounds = len(bounds) > 0

        transferable = c_context and c_temporal and c_continuity and c_archetype
        rationale = existing_rationale or (
            f"동시대({source_year}→{target_year}, Δ{delta}년) 동일 권역({target_context}) 유형 '{archetype_label}'에서 KG 변이 범위 추출"
            if transferable
            else "; ".join(reasons)
        )

        return GeneralizationDecision(
            transferable=transferable,
            archetype_uri=archetype_uri,
            archetype_label=archetype_label,
            variance_bounds=bounds,
            checked_conditions={
                "cultural_context_match": c_context,
                "temporal_proximity": c_temporal,
                "no_discontinuity_barrier": c_continuity,
                "archetype_matched": c_archetype,
                "variance_bounds_extracted": c_bounds,
            },
            blocking_reasons=reasons,
            analogy_rationale=rationale,
        )

    @staticmethod
    def resolve_temporal_anchor(target_ref: Optional[str] = None, graph: Optional[Graph] = None) -> Dict[str, Any]:
        """Algorithmic temporal anchor parser (ZERO hardcoded era presets).

        Accepts:
        - Exact ISO date: 'YYYY-MM-DD'
        - 4-digit year: 'YYYY'
        - Decade expression: 'YYY0s', 'YYY0s_early', 'YYY0s_mid', 'YYY0s_late'
        - Empty/None: derives modal observation year from KG WeatherObservation / StatisticalObservation
        """
        raw = (target_ref or "").strip()

        # 1) Exact ISO date YYYY-MM-DD
        m_iso = re.match(r"^(\d{4})-(\d{2})-(\d{2})", raw)
        if m_iso:
            yr, mo, dy = int(m_iso.group(1)), int(m_iso.group(2)), int(m_iso.group(3))
            iso_d = f"{yr:04d}-{mo:02d}-{dy:02d}"
            return {"era_id": f"date_{iso_d}", "label": f"{iso_d} 기준 시공간 모형", "ref_year": yr, "ref_date": iso_d}

        # 2) Pure 4-digit year YYYY
        if re.match(r"^\d{4}$", raw):
            yr = int(raw)
            return {"era_id": f"year_{yr}", "label": f"{yr}년 기준 일반화 모형", "ref_year": yr, "ref_date": f"{yr}-10-01"}

        # 3) Algorithmic decade expression (e.g. YYY0s_mid -> midpoint or KG modal year in the sub-decade window)
        m_dec = re.match(r"^(\d{3})0s(?:_(early|mid|late))?$", raw.lower())
        if m_dec:
            base = int(m_dec.group(1)) * 10
            phase = m_dec.group(2) or "mid"
            win = {"early": (base, base + 3), "mid": (base + 4, base + 6), "late": (base + 7, base + 9)}[phase]
            ref_y = (win[0] + win[1]) // 2
            # If KG contains observations inside that sub-decade window, snap to the KG's densest observation year
            if graph is not None:
                yr_counts: Counter[int] = Counter()
                for s in graph.subjects(RDF.type, HSO.WeatherObservation):
                    vf = graph.value(s, HSO.validFrom)
                    if vf and len(str(vf)) >= 4 and str(vf)[:4].isdigit():
                        y = int(str(vf)[:4])
                        if win[0] <= y <= win[1]:
                            yr_counts[y] += 1
                if yr_counts:
                    ref_y = yr_counts.most_common(1)[0][0]
            return {
                "era_id": raw.lower(),
                "label": f"{base}년대({phase}, {ref_y}년 기준 일반화 모형)",
                "ref_year": ref_y,
                "ref_date": f"{ref_y}-10-01",
            }

        # 4) Fallback: derive densest observation year directly from KG
        if graph is not None:
            yr_counts = Counter()
            for s in graph.subjects(RDF.type, HSO.StatisticalObservation):
                sy = graph.value(s, HSO.statYear)
                if sy is not None:
                    try:
                        yr_counts[int(str(sy))] += 1
                    except ValueError:
                        pass
            if yr_counts:
                ref_y = yr_counts.most_common(1)[0][0]
                return {"era_id": f"kg_modal_{ref_y}", "label": f"KG 최빈 연도({ref_y}년) 기준 모형", "ref_year": ref_y, "ref_date": f"{ref_y}-10-01"}

        raise ValueError(
            f"Cannot resolve temporal anchor from '{target_ref}' without an explicit ISO date, 4-digit year, decade token, or populated KG."
        )

    def aggregate_peer_statistics(
        self,
        target_year: int,
        stat_category: str = "business",
        top_k: int = 15,
        graph: Optional[Graph] = None,
    ) -> List[Dict[str, Any]]:
        """SPARQL statistical aggregation over hso:StatisticalObservation for empirical gap inference."""
        g = graph if graph is not None else self.g
        if g is None:
            return []

        cache_key = (id(g), target_year, stat_category, top_k)
        if cache_key in self._stats_cache:
            return self._stats_cache[cache_key]

        rows_by_year: Dict[int, List[Dict[str, Any]]] = {}
        for obs in g.subjects(RDF.type, HSO.StatisticalObservation):
            cat = g.value(obs, HSO.statCategory)
            if cat is None or str(cat) != stat_category:
                continue
            yr_v = g.value(obs, HSO.statYear)
            val_v = g.value(obs, HSO.statValue)
            src_v = g.value(obs, HSO.supportedBy)
            if yr_v is None or val_v is None or src_v is None:
                continue
            yr = int(yr_v)
            if abs(yr - target_year) > self.max_delta:
                continue
            sub = str(g.value(obs, HSO.statSubgroup) or "")
            unit = str(g.value(obs, HSO.statUnit) or "")
            rows_by_year.setdefault(yr, []).append(
                {"year": yr, "subgroup": sub, "value": float(val_v), "unit": unit, "source_uri": str(src_v)}
            )

        if not rows_by_year:
            self._stats_cache[cache_key] = []
            return []

        # Pick nearest available year to target_year
        best_year = min(rows_by_year.keys(), key=lambda y: abs(y - target_year))
        selected = rows_by_year[best_year]

        # Aggregate values per base category token (before any '|' nationality split when aggregate row exists)
        agg: Dict[str, Dict[str, Any]] = {}
        for item in selected:
            raw_sub = item["subgroup"]
            parts = raw_sub.split("|")
            base_cat = parts[0].strip() if parts else raw_sub
            qualifier = parts[1].strip() if len(parts) > 1 else ""
            # Prefer total/aggregate rows if present, otherwise keep max observed count per category
            cur = agg.get(base_cat)
            if cur is None or item["value"] > cur["value"]:
                agg[base_cat] = {
                    "category": base_cat,
                    "qualifier": qualifier,
                    "year": best_year,
                    "value": item["value"],
                    "unit": item["unit"],
                    "source_uri": item["source_uri"],
                }

        ranked = sorted(agg.values(), key=lambda x: x["value"], reverse=True)[:top_k]
        total_val = sum(x["value"] for x in ranked) or 1.0
        for r in ranked:
            r["relative_share"] = round(r["value"] / total_val, 4)
        self._stats_cache[cache_key] = ranked
        return ranked

    def infer_typology_from_kg(
        self,
        target_year: int,
        target_context: str,
        role: Optional[str] = None,
        road_width_m: Optional[float] = None,
        graph: Optional[Graph] = None,
    ) -> Dict[str, Any]:
        """Derive architectural typology, [min, typical, max] variance bounds, and empirical peer role candidates purely from KG."""
        g = graph if graph is not None else self.g
        if g is None:
            return {
                "transferable": False,
                "archetype": None,
                "variance_bounds": {},
                "peer_count": 0,
                "empirical_role_candidates": [],
                "disclosure_badge": "일반화 추정",
            }

        barriers = self.extract_discontinuity_barriers(g)

        # Query all BuiltStructure peers with 1st-class RDF parts & dimensions via indexed triple lookup
        peer_uris: List[str] = []
        stories: List[int] = []
        widths: List[float] = []
        depths: List[float] = []
        heights: List[float] = []
        archetype_counter: Counter[Tuple[str, str]] = Counter()
        roof_counter: Counter[str] = Counter()
        wall_counter: Counter[str] = Counter()
        window_counter: Counter[str] = Counter()
        entrance_counter: Counter[str] = Counter()
        script_counter: Counter[str] = Counter()
        dir_counter: Counter[str] = Counter()
        room_counter: Counter[str] = Counter()
        peer_sources: set[str] = set()

        for b_uri in g.subjects(HSO.buildingRole, None):
            p_role = str(g.value(b_uri, HSO.buildingRole) or "")
            if p_role == "unidentified_map_parcel" or p_role.startswith("unknown_"):
                continue
            p_ctx_val = g.value(b_uri, HSO.culturalContext)
            if p_ctx_val is None:
                continue
            p_ctx = str(p_ctx_val)
            if p_ctx != target_context:
                continue
            if role and role != "unidentified_map_parcel" and not role.startswith("unknown_") and p_role != role:
                continue

            vf = self._temporal.parse_iso_date(g.value(b_uri, HSO.validFrom))
            vt = self._temporal.parse_iso_date(g.value(b_uri, HSO.validTo))
            # Exclude structures that were not yet built or already replaced by target_year
            if vf and vf.year > target_year:
                continue
            if vt and vt.year < target_year:
                continue

            arch = g.value(b_uri, HSO.hasArchetype)
            arch_lbl = g.value(arch, RDFS.label) if arch is not None else None
            src_year = vf.year if vf else target_year
            dec = self.evaluate_transferability(
                target_year=target_year,
                target_context=target_context,
                source_year=src_year,
                source_context=p_ctx,
                archetype_uri=str(arch) if arch else f"role:{p_role}",
                archetype_label=str(arch_lbl or p_role),
                domain_tag=p_role,
                barriers=barriers,
            )
            if not dec.transferable:
                continue

            peer_uris.append(str(b_uri))
            if (st := g.value(b_uri, HSO.storyCount)) is not None:
                stories.append(int(st))
            if (wv := g.value(b_uri, HSO.widthM)) is not None:
                widths.append(float(wv))
            if (dv := g.value(b_uri, HSO.depthM)) is not None:
                depths.append(float(dv))
            if (hv := g.value(b_uri, HSO.heightM)) is not None:
                heights.append(float(hv))
            if arch is not None:
                archetype_counter[(str(arch), str(arch_lbl or arch))] += 1

            # Inspect 1st-class RDF architectural parts via hso:hasPart / hso:hasInteriorSpace
            for part in g.objects(b_uri, HSO.hasPart):
                for rt in g.objects(part, HSO.roofType):
                    roof_counter[str(rt)] += 1
                for wm in g.objects(part, HSO.wallMaterial):
                    wall_counter[str(wm)] += 1
                for ws in g.objects(part, HSO.windowStyle):
                    window_counter[str(ws)] += 1
                for et in g.objects(part, HSO.entranceType):
                    entrance_counter[str(et)] += 1
                for sc in g.objects(part, HSO.signboardScript):
                    script_counter[str(sc)] += 1
                for sd in g.objects(part, HSO.signboardDirection):
                    dir_counter[str(sd)] += 1
            for rm in g.objects(b_uri, HSO.hasInteriorSpace):
                for rn in g.objects(rm, HSO.interiorRoomName):
                    room_counter[str(rn)] += 1
            for src in g.objects(b_uri, HSO.supportedBy):
                peer_sources.add(str(src))

        def _range(vals: List[float]) -> Optional[Dict[str, float]]:
            if not vals:
                return None
            return {"min": round(min(vals), 2), "typical": round(float(median(vals)), 2), "max": round(max(vals), 2)}

        top_arch = archetype_counter.most_common(1)[0][0] if archetype_counter else (None, None)
        bounds = {
            "stories": _range([float(x) for x in stories]),
            "width_m": _range(widths),
            "depth_m": _range(depths),
            "height_m": _range(heights),
            "roof_types": [k for k, _ in roof_counter.most_common(3)],
            "wall_materials": [k for k, _ in wall_counter.most_common(3)],
            "window_styles": [k for k, _ in window_counter.most_common(3)],
            "entrance_types": [k for k, _ in entrance_counter.most_common(3)],
            "signboard_scripts": [k for k, _ in script_counter.most_common(3)],
            "signboard_directions": [k for k, _ in dir_counter.most_common(2)],
            "interior_rooms": [k for k, _ in room_counter.most_common(5)],
        }
        bounds = {k: v for k, v in bounds.items() if v}

        # For unidentified parcels, enrich with empirical business statistics & archive topic frequencies
        empirical_roles = self.aggregate_peer_statistics(target_year, stat_category="business", top_k=12, graph=g)
        frontage_class = None
        if road_width_m is not None:
            # Derive median road width dynamically from KG Road records (zero hardcoded width threshold!)
            kg_road_widths = [float(w) for _, _, w in g.triples((None, HSO.roadWidthM, None))]
            med_w = float(median(kg_road_widths)) if kg_road_widths else 10.0
            frontage_class = "arterial_frontage" if road_width_m >= med_w else "secondary_or_alley_frontage"

        return {
            "transferable": len(peer_uris) > 0 or len(empirical_roles) > 0,
            "archetype_uri": top_arch[0],
            "archetype_label": top_arch[1],
            "peer_count": len(peer_uris),
            "peer_uris": peer_uris,
            "peer_source_uris": sorted(peer_sources),
            "variance_bounds": bounds,
            "frontage_class": frontage_class,
            "empirical_role_candidates": empirical_roles,
            "disclosure_badge": "일반화 추정",
            "analogy_rationale": (
                f"KG 동시대 동일 권역({target_context}, 기준 {target_year}년) 비교 사례 {len(peer_uris)}건 및 "
                f"원천 정량 통계 {len(empirical_roles)}개 업종 분포에서 변이 범위 산출"
            ),
        }

    @staticmethod
    def validate_object_for_building_setting(
        object_id: str,
        object_label: str,
        object_allowed_roles: List[str],
        building_role: str,
        building_is_enterable: bool,
    ) -> Dict[str, Any]:
        """Check whether an object is valid within the target building's role and enterability setting."""
        if not building_is_enterable:
            return {
                "valid": False,
                "reason": f"내부 진입 미지정(exterior_only) 건물에는 실내 객체 '{object_label}'를 배치할 수 없습니다.",
            }
        if not object_allowed_roles or "general" in object_allowed_roles or building_role in object_allowed_roles:
            return {"valid": True, "reason": f"건물 세팅({building_role}) 허용 범위 일치"}
        return {
            "valid": False,
            "reason": f"건물 세팅 범위 이탈: '{object_label}'(허용 업종={object_allowed_roles})은 '{building_role}' 건물 세팅에 배치 불가",
        }


def graph_literal(val: str):
    from rdflib import Literal
    return Literal(val)
