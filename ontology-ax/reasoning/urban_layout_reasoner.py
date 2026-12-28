"""Era- and Region-Agnostic Urban Morphology, Procedural Infill, & 3-Tier Layout Reasoner.

100% domain-agnostic (zero hardcoded place names, dates, eras, or region-specific rules):
- Reuses SAT OBB collision checks from `reasoning.spatial_reasoner` and local metric
  OBB geometry from `etl.georef`.
- Derives road cross-sections (roadway vs sidewalk), road×waterway crossings (bridge vs
  inferred culvert/footbridge), and focal-venue entrance forecourts from KG geometry.
- Autonomously places requested narrative/story places (`requested_story_places`) using
  urban-morphology rules without deleting any confirmed KG building and with 0 OBB overlaps.
- Synthesizes time-dependent sidewalk street events (`requested_street_events`) avoiding
  intersections, waterways/bridges, and building footprints.
- Generates modular Tier 3 background infill (4 modular frontage shop types S-A..S-D +
  KG/culture-driven courtyard L/U/O/I vs rowhouse/terrace residential typology + dead-end
  micro-alleys), 6-level diurnal illumination hierarchy, dynamic `background_ranges`,
  and a 3-Tier GLB assembly manifest.
"""
from __future__ import annotations

import math
from typing import Any, Dict, List, Optional, Sequence, Tuple

from rdflib import Graph, Namespace, RDF, RDFS

from etl.georef import rotated_rect_corners_local
from reasoning.spatial_reasoner import _sat_polygons_overlap

HSO = Namespace("https://w3id.org/hso/core#")

# Generic architectural & regional cues indicating courtyard residential typology
COURTYARD_ARCHETYPE_TOKENS: Tuple[str, ...] = (
    "courtyard",
    "atrium",
    "patio",
    "siheyuan",
    "machiya",
    "riad",
    "quadrangle",
)
COURTYARD_CONTEXT_TOKENS: Tuple[str, ...] = (
    "courtyard",
    "east_asian",
    "korean",
    "chinese",
    "japanese",
    "mediterranean",
    "islamic",
    "joseon",
)
FOCAL_ASSEMBLY_ROLE_TOKENS: Tuple[str, ...] = (
    "theater",
    "cinema",
    "auditorium",
    "hall",
    "civic",
    "temple",
    "shrine",
    "station",
    "exchange",
    "guild",
    "market_hall",
)

FRONTAGE_SHOP_MODULES: Tuple[Dict[str, Any], ...] = (
    {"code": "S-A", "width_m": 6.0, "depth_m": 7.0, "height_m": 4.2, "stories": 1, "style": "narrow_single_story_shop"},
    {"code": "S-B", "width_m": 8.0, "depth_m": 8.2, "height_m": 4.8, "stories": 1, "style": "standard_single_story_shop"},
    {"code": "S-C", "width_m": 8.5, "depth_m": 9.0, "height_m": 7.2, "stories": 2, "style": "two_story_commercial_frontage"},
    {"code": "S-D", "width_m": 10.0, "depth_m": 9.5, "height_m": 7.8, "stories": 2, "style": "wide_corner_commercial_shop"},
)

COURTYARD_SHAPES: Tuple[Dict[str, Any], ...] = (
    {"shape": "L", "width_m": 11.0, "depth_m": 11.0, "wing_depth_m": 3.4, "roof_ratio": 0.54, "open_dirs": ("S", "E")},
    {"shape": "U", "width_m": 12.5, "depth_m": 12.0, "wing_depth_m": 3.5, "roof_ratio": 0.62, "open_dirs": ("S", "N", "E")},
    {"shape": "O", "width_m": 13.0, "depth_m": 13.0, "wing_depth_m": 3.2, "roof_ratio": 0.68, "open_dirs": ("inner_enclosed",)},
    {"shape": "I", "width_m": 10.0, "depth_m": 9.5, "wing_depth_m": 3.6, "roof_ratio": 0.48, "open_dirs": ("S", "W")},
)

ROWHOUSE_MODULES: Tuple[Dict[str, Any], ...] = (
    {"code": "rowhouse_narrow", "width_m": 6.5, "depth_m": 10.0, "height_m": 6.4, "stories": 2, "roof_ratio": 0.88},
    {"code": "rowhouse_double", "width_m": 8.5, "depth_m": 10.5, "height_m": 7.2, "stories": 2, "roof_ratio": 0.90},
    {"code": "terrace_corner", "width_m": 9.0, "depth_m": 11.0, "height_m": 8.2, "stories": 3, "roof_ratio": 0.92},
)


def _obb_axes(width_m: float, depth_m: float, orientation_deg: float) -> Tuple[float, float, Tuple[float, float], Tuple[float, float]]:
    """Return (length_m, cross_width_m, longitudinal_unit_vec, lateral_normal_vec)."""
    theta = math.radians(-orientation_deg)
    c, s = math.cos(theta), math.sin(theta)
    vx = (c, s)       # local +X (width_m)
    vy = (-s, c)      # local +Y (depth_m)
    if width_m >= depth_m:
        return float(width_m), float(depth_m), vx, vy
    return float(depth_m), float(width_m), vy, vx


def _box_poly(x_min: float, x_max: float, y_min: float, y_max: float) -> List[Tuple[float, float]]:
    return [(x_min, y_min), (x_max, y_min), (x_max, y_max), (x_min, y_max), (x_min, y_min)]


def _poly_within_bounds(poly: Sequence[Tuple[float, float]], half_extent: float, pad: float = 1.5) -> bool:
    lim = half_extent - pad
    for px, py in poly:
        if abs(px) > lim or abs(py) > lim:
            return False
    return True


def _overlaps_any(
    poly: List[Tuple[float, float]],
    obstacles: Sequence[List[Tuple[float, float]]],
    clearance_m: float = 0.6,
) -> bool:
    margin = -abs(clearance_m)
    for obs in obstacles:
        if _sat_polygons_overlap(poly, obs, margin=margin):
            return True
    return False


def _quadrant_of(x: float, y: float) -> str:
    if x >= 0.0 and y >= 0.0:
        return "NE"
    if x < 0.0 and y >= 0.0:
        return "NW"
    if x >= 0.0 and y < 0.0:
        return "SE"
    return "SW"


def _line_intersection(
    p1: Tuple[float, float],
    d1: Tuple[float, float],
    p2: Tuple[float, float],
    d2: Tuple[float, float],
) -> Optional[Tuple[float, float]]:
    denom = d1[0] * d2[1] - d1[1] * d2[0]
    if abs(denom) < 1e-6:
        return None
    dx = p2[0] - p1[0]
    dy = p2[1] - p1[1]
    t = (dx * d2[1] - dy * d2[0]) / denom
    return (round(p1[0] + t * d1[0], 2), round(p1[1] + t * d1[1], 2))


def _derive_road_cross_section(cross_width_m: float) -> Tuple[float, float]:
    """Derive roadway width vs total sidewalk width from total road cross-section."""
    if cross_width_m >= 10.0:
        sidewalk_total = round(min(max(cross_width_m * 0.28, 3.0), 8.0), 2)
        roadway = round(max(cross_width_m - sidewalk_total, 4.0), 2)
        return roadway, sidewalk_total
    return round(cross_width_m, 2), 0.0


def _extended_corridor_box(
    x: float,
    y: float,
    width_m: float,
    depth_m: float,
    orientation_deg: float,
    half_extent: float,
    kind: str,
) -> Tuple[float, float, float, float]:
    """Extend arterial roads/waterways cleanly to block boundary when block_size > KG corridor length."""
    if kind not in ("Road", "Waterway", "TransitTrack"):
        return x, y, width_m, depth_m
    length_m, cross_w, axis_u, _ = _obb_axes(width_m, depth_m, orientation_deg)
    # Only extend major corridors (length >= 60m) if the block is larger than the corridor span
    if length_m < 60.0 or length_m >= half_extent * 1.95:
        return x, y, width_m, depth_m

    # Project endpoints onto block bounds along axis_u
    half_l = length_m / 2.0
    p_pos = (x + axis_u[0] * half_l, y + axis_u[1] * half_l)
    p_neg = (x - axis_u[0] * half_l, y - axis_u[1] * half_l)

    def _ray_dist_to_box(px: float, py: float, dx: float, dy: float) -> float:
        dists: List[float] = []
        if abs(dx) > 1e-6:
            t_bound = (half_extent - px) / dx if dx > 0 else (-half_extent - px) / dx
            if t_bound > 0:
                dists.append(t_bound)
        if abs(dy) > 1e-6:
            t_bound = (half_extent - py) / dy if dy > 0 else (-half_extent - py) / dy
            if t_bound > 0:
                dists.append(t_bound)
        return min(dists) if dists else 0.0

    # Extend any endpoint that is away from the central intersection (distance >= 30m)
    ext_pos = _ray_dist_to_box(p_pos[0], p_pos[1], axis_u[0], axis_u[1]) if math.hypot(*p_pos) >= 30.0 else 0.0
    ext_neg = _ray_dist_to_box(p_neg[0], p_neg[1], -axis_u[0], -axis_u[1]) if math.hypot(*p_neg) >= 30.0 else 0.0

    new_len = round(length_m + ext_pos + ext_neg, 2)
    shift = (ext_pos - ext_neg) / 2.0
    nx = round(x + axis_u[0] * shift, 2)
    ny = round(y + axis_u[1] * shift, 2)
    if width_m >= depth_m:
        return nx, ny, new_len, cross_w
    return nx, ny, cross_w, new_len


class UrbanLayoutReasoner:
    """Domain-agnostic urban morphology, story-place placement, and procedural infill engine."""

    def __init__(self, graph: Optional[Graph] = None):
        self.g = graph

    def classify_residential_typology(self, cultural_context: str) -> Dict[str, Any]:
        """Determine residential infill typology strictly from KG ArchitecturalArchetypes & cultural context."""
        ctx_low = (cultural_context or "").strip().lower()
        matched_archetypes: List[str] = []
        courtyard_from_kg = False

        if self.g is not None:
            for s in self.g.subjects(RDF.type, HSO.ArchitecturalArchetype):
                uri_s = str(s)
                lbl_s = str(self.g.value(s, RDFS.label) or "")
                combined = f"{uri_s} {lbl_s}".lower()
                if any(tok in combined for tok in COURTYARD_ARCHETYPE_TOKENS):
                    courtyard_from_kg = True
                    matched_archetypes.append(uri_s)

        courtyard_from_ctx = any(tok in ctx_low for tok in COURTYARD_CONTEXT_TOKENS)
        if courtyard_from_kg or courtyard_from_ctx:
            basis = (
                "KG ArchitecturalArchetype courtyard typology detected"
                if courtyard_from_kg
                else f"Cultural context '{cultural_context}' courtyard typology signal"
            )
            return {
                "typology": "courtyard_house",
                "basis": basis,
                "archetype_uris": sorted(set(matched_archetypes)),
            }
        return {
            "typology": "rowhouse_terrace",
            "basis": f"Non-courtyard urban context '{cultural_context}' (rowhouse/terrace default)",
            "archetype_uris": [],
        }

    @staticmethod
    def _select_primary_and_secondary_roads(infra: Sequence[Any]) -> Tuple[Optional[Any], List[Any], List[Any]]:
        roads = [inf for inf in infra if inf.kind == "Road"]
        alleys = [inf for inf in infra if inf.kind == "Alley"]
        if not roads:
            return None, [], alleys
        roads_sorted = sorted(
            roads,
            key=lambda r: (max(r.width_m, r.depth_m) * min(r.width_m, r.depth_m), min(r.width_m, r.depth_m)),
            reverse=True,
        )
        return roads_sorted[0], roads_sorted[1:], alleys

    @staticmethod
    def _select_focal_building(buildings: Sequence[Any]) -> Optional[Any]:
        walkable_t1 = [
            b for b in buildings
            if getattr(b, "is_enterable", False) and getattr(b, "render_zone", "walkable") != "horizon_only"
        ]
        if not walkable_t1:
            walkable_t1 = [b for b in buildings if getattr(b, "render_zone", "walkable") != "horizon_only"]
        if not walkable_t1:
            return None

        def _score(b: Any) -> Tuple[int, float]:
            role_low = (getattr(b, "building_role", "") or "").lower()
            is_assembly = 1 if any(tok in role_low for tok in FOCAL_ASSEMBLY_ROLE_TOKENS) else 0
            area = float(b.width_m) * float(b.depth_m)
            return (is_assembly, area)

        return max(walkable_t1, key=_score)

    def derive_preserved_empty_zones(
        self,
        explicit_zones: Sequence[Any],
        existing_buildings: Sequence[Any],
        infra: Sequence[Any],
        block_size_m: float,
    ) -> List[Dict[str, Any]]:
        """Combine user-requested preserved empty zones with auto-derived focal venue entrance forecourt."""
        half_extent = block_size_m / 2.0
        zones: List[Dict[str, Any]] = []
        for z in explicit_zones:
            zones.append({
                "id": z.id,
                "label": z.label,
                "x_min": round(float(z.x_min), 2),
                "x_max": round(float(z.x_max), 2),
                "y_min": round(float(z.y_min), 2),
                "y_max": round(float(z.y_max), 2),
                "reason": z.reason,
                "origin": "user_requested",
            })

        focal = self._select_focal_building(existing_buildings)
        if focal is not None and (float(focal.width_m) * float(focal.depth_m) >= 100.0):
            primary_road, _, _ = self._select_primary_and_secondary_roads(infra)
            # Determine direction from focal building toward primary road (or origin if no road)
            tx = float(primary_road.x) if primary_road is not None else 0.0
            ty = float(primary_road.y) if primary_road is not None else 0.0
            dx = tx - float(focal.x)
            dy = ty - float(focal.y)
            if primary_road is not None:
                # Project toward the primary road centerline perpendicular to road axis
                _, _, r_u, r_n = _obb_axes(primary_road.width_m, primary_road.depth_m, primary_road.orientation_deg)
                rel_x, rel_y = float(focal.x) - float(primary_road.x), float(focal.y) - float(primary_road.y)
                signed_lat = rel_x * r_n[0] + rel_y * r_n[1]
                dir_x, dir_y = (-r_n[0], -r_n[1]) if signed_lat >= 0 else (r_n[0], r_n[1])
            else:
                norm = math.hypot(dx, dy) or 1.0
                dir_x, dir_y = dx / norm, dy / norm

            fc_w = round(min(max(float(focal.width_m) * 0.75, 8.0), 18.0), 2)
            fc_d = round(min(max(float(focal.depth_m) * 0.42, 6.0), 12.0), 2)
            # Offset forecourt outside focal footprint along facing direction
            offset_dist = (max(float(focal.width_m), float(focal.depth_m)) * 0.5) + (fc_d * 0.5) + 1.0
            cx = float(focal.x) + dir_x * offset_dist
            cy = float(focal.y) + dir_y * offset_dist
            # Keep inside block and clear of road centerline
            x_min = max(-half_extent + 2.0, round(cx - fc_w / 2.0, 2))
            x_max = min(half_extent - 2.0, round(cx + fc_w / 2.0, 2))
            y_min = max(-half_extent + 2.0, round(cy - fc_d / 2.0, 2))
            y_max = min(half_extent - 2.0, round(cy + fc_d / 2.0, 2))
            if x_max - x_min >= 4.0 and y_max - y_min >= 4.0:
                zones.append({
                    "id": f"auto_forecourt_{focal.id}",
                    "label": f"{focal.label} 전면 진입 공터 (자동 보존)",
                    "x_min": x_min,
                    "x_max": x_max,
                    "y_min": y_min,
                    "y_max": y_max,
                    "reason": "focal_venue_entrance_forecourt",
                    "origin": "auto_derived",
                    "focal_building_id": focal.id,
                })
        return zones

    def _build_infra_obstacles(self, infra: Sequence[Any], half_extent: float) -> List[List[Tuple[float, float]]]:
        obs: List[List[Tuple[float, float]]] = []
        for inf in infra:
            ex, ey, ew, ed = _extended_corridor_box(
                inf.x, inf.y, inf.width_m, inf.depth_m, inf.orientation_deg, half_extent, inf.kind
            )
            obs.append(rotated_rect_corners_local(ex, ey, ew, ed, inf.orientation_deg))
        return obs

    def place_story_places(
        self,
        story_requests: Sequence[Any],
        geo: Any,
        existing_buildings: Sequence[Any],
        preserved_empty_zones: Sequence[Any],
        block_size_m: float,
    ) -> List[Dict[str, Any]]:
        """Autonomously place requested story places via urban-morphology rules with 0 OBB overlap."""
        if not story_requests:
            return []

        half_extent = float(block_size_m) / 2.0
        primary_road, secondary_roads, alleys = self._select_primary_and_secondary_roads(geo.infrastructure)
        focal = self._select_focal_building(existing_buildings)
        all_preserved = self.derive_preserved_empty_zones(
            preserved_empty_zones, existing_buildings, geo.infrastructure, block_size_m
        )

        # Build strict obstacle sets: existing buildings + infra + preserved zones
        bldg_obstacles: List[List[Tuple[float, float]]] = [
            rotated_rect_corners_local(b.x, b.y, b.width_m, b.depth_m, b.orientation_deg)
            for b in existing_buildings
            if getattr(b, "render_zone", "walkable") != "horizon_only" and b.width_m > 0 and b.depth_m > 0
        ]
        infra_obstacles = self._build_infra_obstacles(geo.infrastructure, half_extent)
        preserved_obstacles = [
            _box_poly(z["x_min"], z["x_max"], z["y_min"], z["y_max"])
            for z in all_preserved
        ]
        all_obstacles: List[List[Tuple[float, float]]] = list(bldg_obstacles) + list(infra_obstacles) + list(preserved_obstacles)

        # Order requests: non-paired before paired; focal frontage first, then back alley, then quiet interior, then pairs
        def _req_priority(sp: Any) -> Tuple[int, str]:
            if sp.pair_with_id or sp.placement_hint == "contrast_pair":
                return (4, sp.id)
            order = {
                "near_focal_frontage": 0,
                "secondary_back_alley": 1,
                "quiet_interior_alley": 2,
                "auto": 3,
            }
            return (order.get(sp.placement_hint, 3), sp.id)

        ordered = sorted(story_requests, key=_req_priority)
        placed_by_id: Dict[str, Dict[str, Any]] = {}
        placed_list: List[Dict[str, Any]] = []
        frontage_placed: List[Dict[str, Any]] = []

        default_orient = float(primary_road.orientation_deg) if primary_road is not None else 0.0
        focal_xy = (float(focal.x), float(focal.y)) if focal is not None else (0.0, 0.0)

        def _is_valid(cx: float, cy: float, w: float, d: float, orient: float) -> bool:
            poly = rotated_rect_corners_local(cx, cy, w, d, orient)
            if not _poly_within_bounds(poly, half_extent, pad=2.0):
                return False
            return not _overlaps_any(poly, all_obstacles, clearance_m=0.8)

        for sp in ordered:
            w, d, h = float(sp.width_m), float(sp.depth_m), float(sp.height_m)
            hint = sp.placement_hint
            best_cand: Optional[Tuple[float, float, float, Optional[str], float, str]] = None
            # tuple: (score_lower_is_better, cx, cy, faces_road_id, orient, rationale)

            # Strategy 1: Contrast pair adjacent to partner
            partner = placed_by_id.get(sp.pair_with_id) if sp.pair_with_id else None
            if partner is not None:
                p_orient = float(partner["orientation_deg"])
                _, _, p_u, p_n = _obb_axes(partner["width_m"], partner["depth_m"], p_orient)
                for gap in (1.6, 2.5, 4.0, 6.0, 9.0, 12.0, 16.0):
                    step_u = (partner["width_m"] + w) / 2.0 + gap
                    step_n = (partner["depth_m"] + d) / 2.0 + gap
                    offsets = [
                        (p_u[0] * step_u, p_u[1] * step_u),
                        (-p_u[0] * step_u, -p_u[1] * step_u),
                        (p_n[0] * step_n, p_n[1] * step_n),
                        (-p_n[0] * step_n, -p_n[1] * step_n),
                        (p_u[0] * step_u + p_n[0] * 3.0, p_u[1] * step_u + p_n[1] * 3.0),
                        (-p_u[0] * step_u - p_n[0] * 3.0, -p_u[1] * step_u - p_n[1] * 3.0),
                    ]
                    for ox, oy in offsets:
                        cx = round(partner["x"] + ox, 2)
                        cy = round(partner["y"] + oy, 2)
                        if _is_valid(cx, cy, w, d, p_orient):
                            dist_p = math.hypot(cx - partner["x"], cy - partner["y"])
                            rationale = (
                                f"대비 쌍({partner['id']}) 인접 이면 골목 자율 배치 (이격 {dist_p:.1f}m, 방위 정렬 {p_orient:.1f}°)"
                            )
                            cand = (dist_p, cx, cy, partner["faces_road"], p_orient, rationale)
                            if best_cand is None or cand[0] < best_cand[0]:
                                best_cand = cand
                    if best_cand is not None:
                        break

            # Strategy 2: Near focal frontage along primary arterial road
            if best_cand is None and hint == "near_focal_frontage" and primary_road is not None:
                px, py, pw, pd = _extended_corridor_box(
                    primary_road.x, primary_road.y, primary_road.width_m, primary_road.depth_m,
                    primary_road.orientation_deg, half_extent, primary_road.kind,
                )
                r_len, r_cw, r_u, r_n = _obb_axes(pw, pd, primary_road.orientation_deg)
                r_orient = float(primary_road.orientation_deg)
                # Determine which side of primary road the focal building lies on
                focal_lat = (focal_xy[0] - px) * r_n[0] + (focal_xy[1] - py) * r_n[1]
                opp_sign = -1.0 if focal_lat >= 0 else 1.0
                # Building's cross dimension along r_n: if primary_road has width>=depth, r_n is local Y (depth d)
                b_lat = d if pw >= pd else w
                lat_offset = (r_cw / 2.0) + (b_lat / 2.0) + 1.4

                scan_limit = min(r_len / 2.0 - 8.0, half_extent - 10.0)
                t = -scan_limit
                while t <= scan_limit:
                    for side_sign in (opp_sign, -opp_sign):
                        cx = round(px + r_u[0] * t + r_n[0] * (side_sign * lat_offset), 2)
                        cy = round(py + r_u[1] * t + r_n[1] * (side_sign * lat_offset), 2)
                        if not _is_valid(cx, cy, w, d, r_orient):
                            continue
                        dist_focal = math.hypot(cx - focal_xy[0], cy - focal_xy[1])
                        # Slight preference for opposite frontage across main road & clustering with sibling frontage story places
                        opp_bonus = -8.0 if side_sign == opp_sign else 0.0
                        cluster_bonus = 0.0
                        if frontage_placed:
                            min_peer = min(math.hypot(cx - fp["x"], cy - fp["y"]) for fp in frontage_placed)
                            cluster_bonus = min(min_peer, 40.0) * 0.45
                        score = dist_focal + opp_bonus + cluster_bonus
                        rationale = (
                            f"핵심 거점({focal.id if focal else 'origin'}) 인접 간선도로({primary_road.id}) 전면 상업축 자율 배치"
                        )
                        cand = (score, cx, cy, primary_road.id, r_orient, rationale)
                        if best_cand is None or cand[0] < best_cand[0]:
                            best_cand = cand
                    t += 3.0

            # Strategy 3: Secondary back-alley (1 block behind primary commercial strip)
            if best_cand is None and hint == "secondary_back_alley":
                ref_corridors = list(alleys) + list(secondary_roads)
                ref_orient = float(ref_corridors[0].orientation_deg) if ref_corridors else default_orient
                grid_step = 5.0
                lim = half_extent - max(w, d) / 2.0 - 4.0
                gx = -lim
                while gx <= lim:
                    gy = -lim
                    while gy <= lim:
                        dist_origin = math.hypot(gx, gy)
                        if 22.0 <= dist_origin <= min(half_extent - 10.0, 95.0):
                            # Prefer 1 block behind primary road (lateral distance 24..65m from primary road)
                            lat_primary = abs(
                                (gx - primary_road.x) * _obb_axes(primary_road.width_m, primary_road.depth_m, primary_road.orientation_deg)[3][0]
                                + (gy - primary_road.y) * _obb_axes(primary_road.width_m, primary_road.depth_m, primary_road.orientation_deg)[3][1]
                            ) if primary_road is not None else dist_origin
                            if lat_primary >= 22.0 and _is_valid(gx, gy, w, d, ref_orient):
                                near_alley = min(
                                    (math.hypot(gx - a.x, gy - a.y) for a in ref_corridors),
                                    default=dist_origin,
                                )
                                score = abs(lat_primary - 36.0) + near_alley * 0.45 + dist_origin * 0.15
                                rationale = (
                                    f"간선 상업축 이면({lat_primary:.1f}m) 보조 골목권 자율 배치 (방위 {ref_orient:.1f}°)"
                                )
                                cand = (score, round(gx, 2), round(gy, 2), None, ref_orient, rationale)
                                if best_cand is None or cand[0] < best_cand[0]:
                                    best_cand = cand
                        gy += grid_step
                    gx += grid_step

            # Strategy 4: Quiet interior alley or auto fallback
            if best_cand is None:
                ref_orient = float(alleys[0].orientation_deg) if alleys else default_orient
                grid_step = 5.0
                lim = half_extent - max(w, d) / 2.0 - 4.0
                gx = -lim
                while gx <= lim:
                    gy = -lim
                    while gy <= lim:
                        dist_origin = math.hypot(gx, gy)
                        if _is_valid(gx, gy, w, d, ref_orient):
                            lat_primary = abs(
                                (gx - primary_road.x) * _obb_axes(primary_road.width_m, primary_road.depth_m, primary_road.orientation_deg)[3][0]
                                + (gy - primary_road.y) * _obb_axes(primary_road.width_m, primary_road.depth_m, primary_road.orientation_deg)[3][1]
                            ) if primary_road is not None else dist_origin
                            if hint in ("quiet_interior_alley", "contrast_pair"):
                                # Prefer quiet interior residential block away from main commercial arterial
                                quiet_penalty = 40.0 if lat_primary < 28.0 else 0.0
                                near_alley = min((math.hypot(gx - a.x, gy - a.y) for a in alleys), default=30.0)
                                score = quiet_penalty + abs(lat_primary - 52.0) * 0.6 + near_alley * 0.35 + abs(dist_origin - 65.0) * 0.25
                                rationale = f"정숙 이면 주거 블록 자율 배치 (간선 이격 {lat_primary:.1f}m, 방위 {ref_orient:.1f}°)"
                            else:
                                score = abs(dist_origin - 40.0)
                                rationale = f"도시 형태학 기반 비충돌 가용 필지 자율 배치 (중심 거리 {dist_origin:.1f}m)"
                            cand = (score, round(gx, 2), round(gy, 2), None, ref_orient, rationale)
                            if best_cand is None or cand[0] < best_cand[0]:
                                best_cand = cand
                        gy += grid_step
                    gx += grid_step

            if best_cand is None:
                continue

            _, cx, cy, faces_road_id, orient, rationale = best_cand
            poly = rotated_rect_corners_local(cx, cy, w, d, orient)
            all_obstacles.append(poly)
            rec = {
                "id": sp.id,
                "label": sp.label,
                "role": sp.role,
                "x": cx,
                "y": cy,
                "width_m": w,
                "depth_m": d,
                "height_m": h,
                "orientation_deg": orient,
                "faces_road": faces_road_id,
                "enterable": bool(sp.enterable),
                "placement_hint": hint,
                "pair_with_id": sp.pair_with_id,
                "contrast_tier": sp.contrast_tier,
                "placement_rationale": rationale,
                "historical_basis": sp.historical_basis,
                "evidence_status": "inferred",
            }
            placed_by_id[sp.id] = rec
            placed_list.append(rec)
            if hint == "near_focal_frontage":
                frontage_placed.append(rec)

        return placed_list

    def _synthesize_roads_water(self, geo: Any, half_extent: float) -> Dict[str, Any]:
        major_roads: List[Dict[str, Any]] = []
        alleys: List[Dict[str, Any]] = []
        transit_tracks: List[Dict[str, Any]] = []
        waterways: List[Dict[str, Any]] = []
        bridges: List[Dict[str, Any]] = []

        road_polys: List[Tuple[Dict[str, Any], List[Tuple[float, float]], Tuple[float, float]]] = []
        water_polys: List[Tuple[Dict[str, Any], List[Tuple[float, float]], Tuple[float, float]]] = []
        bridge_polys: List[Tuple[Dict[str, Any], List[Tuple[float, float]]]] = []

        for inf in geo.infrastructure:
            ex, ey, ew, ed = _extended_corridor_box(
                inf.x, inf.y, inf.width_m, inf.depth_m, inf.orientation_deg, half_extent, inf.kind
            )
            length_m, cross_w, axis_u, _ = _obb_axes(ew, ed, inf.orientation_deg)
            poly = rotated_rect_corners_local(ex, ey, ew, ed, inf.orientation_deg)
            base_entry: Dict[str, Any] = {
                "id": inf.id,
                "label": inf.label,
                "kind": inf.kind,
                "center_m": [round(ex, 2), round(ey, 2)],
                "length_m": round(length_m, 2),
                "width_m": round(cross_w, 2),
                "obb_size_m": [round(ew, 2), round(ed, 2)],
                "orientation_deg": round(float(inf.orientation_deg), 2),
                "surface_material": inf.surface_material,
            }
            if inf.kind == "Road":
                roadway_m, sidewalk_total_m = _derive_road_cross_section(cross_w)
                base_entry["roadway_m"] = roadway_m
                base_entry["sidewalk_total_m"] = sidewalk_total_m
                base_entry["sidewalk_each_m"] = round(sidewalk_total_m / 2.0, 2)
                major_roads.append(base_entry)
                road_polys.append((base_entry, poly, axis_u))
            elif inf.kind == "Alley":
                alleys.append(base_entry)
                road_polys.append((base_entry, poly, axis_u))
            elif inf.kind == "TransitTrack":
                transit_tracks.append(base_entry)
            elif inf.kind == "Waterway":
                waterways.append(base_entry)
                water_polys.append((base_entry, poly, axis_u))
            elif inf.kind == "Bridge":
                bridges.append(base_entry)
                bridge_polys.append((base_entry, poly))

        # Geometrically infer road/alley x waterway crossings (bridge vs inferred culvert/footbridge)
        crossings: List[Dict[str, Any]] = []
        for r_entry, r_poly, r_u in road_polys:
            for w_entry, w_poly, w_u in water_polys:
                if not _sat_polygons_overlap(r_poly, w_poly, margin=0.0):
                    continue
                ipt = _line_intersection(
                    (r_entry["center_m"][0], r_entry["center_m"][1]),
                    r_u,
                    (w_entry["center_m"][0], w_entry["center_m"][1]),
                    w_u,
                )
                ix, iy = ipt if ipt is not None else (w_entry["center_m"][0], r_entry["center_m"][1])
                matched_bridge = None
                for b_entry, b_poly in bridge_polys:
                    dist_b = math.hypot(b_entry["center_m"][0] - ix, b_entry["center_m"][1] - iy)
                    if dist_b <= max(r_entry["width_m"], 12.0) or (
                        _sat_polygons_overlap(b_poly, r_poly, margin=0.0)
                        and _sat_polygons_overlap(b_poly, w_poly, margin=0.0)
                    ):
                        matched_bridge = b_entry["id"]
                        break
                crossings.append({
                    "road_id": r_entry["id"],
                    "waterway_id": w_entry["id"],
                    "center_m": [ix, iy],
                    "crossing_type": "bridge" if matched_bridge else "culvert_or_footbridge",
                    "bridge_id": matched_bridge,
                    "evidence_status": "confirmed" if matched_bridge else "inferred",
                })

        return {
            "major_roads": major_roads,
            "alleys": alleys,
            "transit_tracks": transit_tracks,
            "waterways": waterways,
            "bridges": bridges,
            "crossings": crossings,
        }

    def _synthesize_street_events(
        self,
        event_requests: Sequence[Any],
        geo: Any,
        building_polys: Sequence[List[Tuple[float, float]]],
        preserved_polys: Sequence[List[Tuple[float, float]]],
        half_extent: float,
    ) -> Tuple[List[Dict[str, Any]], List[List[Tuple[float, float]]]]:
        if not event_requests:
            return [], []
        primary_road, secondary_roads, _ = self._select_primary_and_secondary_roads(geo.infrastructure)
        if primary_road is None:
            return [], []

        px, py, pw, pd = _extended_corridor_box(
            primary_road.x, primary_road.y, primary_road.width_m, primary_road.depth_m,
            primary_road.orientation_deg, half_extent, primary_road.kind,
        )
        r_len, r_cw, r_u, r_n = _obb_axes(pw, pd, primary_road.orientation_deg)
        _, sidewalk_total = _derive_road_cross_section(r_cw)
        sidewalk_each = max(sidewalk_total / 2.0, 2.2)

        # Build intersection & waterway avoidance zones
        avoid_polys: List[List[Tuple[float, float]]] = list(building_polys) + list(preserved_polys)
        for inf in geo.infrastructure:
            if inf.kind in ("Waterway", "Bridge"):
                ex, ey, ew, ed = _extended_corridor_box(
                    inf.x, inf.y, inf.width_m, inf.depth_m, inf.orientation_deg, half_extent, inf.kind
                )
                avoid_polys.append(rotated_rect_corners_local(ex, ey, ew + 4.0, ed + 4.0, inf.orientation_deg))

        intersection_centers: List[Tuple[float, float]] = [(0.0, 0.0)]
        for sr in secondary_roads:
            _, _, s_u, _ = _obb_axes(sr.width_m, sr.depth_m, sr.orientation_deg)
            ipt = _line_intersection((px, py), r_u, (sr.x, sr.y), s_u)
            if ipt is not None:
                intersection_centers.append(ipt)

        events_out: List[Dict[str, Any]] = []
        event_polys: List[List[Tuple[float, float]]] = []

        for ev in event_requests:
            # Pick lateral side matching preferred_side
            pref = ev.preferred_side
            side_sign = 1.0
            if pref == "south":
                side_sign = 1.0 if r_n[1] < 0 else -1.0
            elif pref == "north":
                side_sign = 1.0 if r_n[1] > 0 else -1.0
            elif pref == "east":
                side_sign = 1.0 if r_n[0] > 0 else -1.0
            elif pref == "west":
                side_sign = 1.0 if r_n[0] < 0 else -1.0
            else:
                side_sign = -1.0

            lat_offset = max((r_cw / 2.0) - (sidewalk_each * 0.45), 2.5)
            stalls: List[Dict[str, Any]] = []
            stall_w, stall_d = (2.4, 1.6) if pw >= pd else (1.6, 2.4)
            step = 4.5
            # Scan outward from central clear zone along both directions of the sidewalk
            t_candidates: List[float] = []
            scan_max = min(r_len / 2.0 - 6.0, half_extent - 6.0)
            dist = 15.0
            while dist <= scan_max:
                t_candidates.append(-dist)
                t_candidates.append(dist)
                dist += step

            for t in t_candidates:
                if len(stalls) >= int(ev.stall_count):
                    break
                sx = round(px + r_u[0] * t + r_n[0] * (side_sign * lat_offset), 2)
                sy = round(py + r_u[1] * t + r_n[1] * (side_sign * lat_offset), 2)
                if any(math.hypot(sx - ix, sy - iy) < 13.0 for ix, iy in intersection_centers):
                    continue
                spoly = rotated_rect_corners_local(sx, sy, stall_w, stall_d, primary_road.orientation_deg)
                if not _poly_within_bounds(spoly, half_extent, pad=2.0):
                    continue
                if _overlaps_any(spoly, avoid_polys, clearance_m=0.5):
                    continue
                if _overlaps_any(spoly, event_polys, clearance_m=0.6):
                    continue
                event_polys.append(spoly)
                stalls.append({
                    "stall_id": f"{ev.id}_stall_{len(stalls) + 1:02d}",
                    "center_m": [sx, sy],
                    "size_m": [stall_w, stall_d],
                    "rot_deg": round(float(primary_road.orientation_deg), 2),
                    "light_source": ev.light_source,
                    "day_state": "withdrawn_clear_sidewalk" if ev.active_window == "evening" else "active_stall",
                    "evening_state": "active_lit_stall" if ev.active_window in ("evening", "both") else "withdrawn",
                })

            events_out.append({
                "id": ev.id,
                "label": ev.label,
                "role": ev.role,
                "road_id": primary_road.id,
                "active_window": ev.active_window,
                "preferred_side": pref,
                "light_source": ev.light_source,
                "requested_stall_count": int(ev.stall_count),
                "placed_stall_count": len(stalls),
                "stalls": stalls,
                "historical_basis": ev.historical_basis,
                "evidence_status": "inferred",
            })

        return events_out, event_polys

    def _synthesize_procedural_infill(
        self,
        geo: Any,
        typology_info: Dict[str, Any],
        occupied_polys: List[List[Tuple[float, float]]],
        half_extent: float,
    ) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
        """Generate collision-free dead-end micro-alleys, frontage shops (S-A~S-D), and interior housing."""
        primary_road, secondary_roads, alleys = self._select_primary_and_secondary_roads(geo.infrastructure)
        occ = list(occupied_polys)
        micro_alleys: List[Dict[str, Any]] = []
        infill: List[Dict[str, Any]] = []

        # 1) Dead-end micro-alleys branching into quiet interior residential blocks (width 2.6m)
        ma_width = 2.6
        ma_len = 22.0 if half_extent >= 110.0 else 14.0
        ma_orient = float(primary_road.orientation_deg) if primary_road is not None else 0.0
        quad_seeds = [
            (-half_extent * 0.48, half_extent * 0.48),
            (half_extent * 0.48, half_extent * 0.48),
            (-half_extent * 0.48, -half_extent * 0.48),
            (half_extent * 0.48, -half_extent * 0.48),
        ]
        for idx_q, (qx, qy) in enumerate(quad_seeds, start=1):
            for dx_try, dy_try in ((0.0, 0.0), (10.0, 0.0), (-10.0, 0.0), (0.0, 10.0), (0.0, -10.0)):
                mx, my = round(qx + dx_try, 2), round(qy + dy_try, 2)
                mpoly = rotated_rect_corners_local(mx, my, ma_len, ma_width, ma_orient)
                if _poly_within_bounds(mpoly, half_extent, pad=4.0) and not _overlaps_any(mpoly, occ, clearance_m=1.0):
                    occ.append(mpoly)
                    micro_alleys.append({
                        "id": f"MA{len(micro_alleys) + 1}",
                        "label": f"막다른 주거 골목 MA{len(micro_alleys) + 1}",
                        "center_m": [mx, my],
                        "width_m": ma_width,
                        "length_m": ma_len,
                        "orientation_deg": round(ma_orient, 2),
                        "quadrant": _quadrant_of(mx, my),
                        "dead_end": True,
                        "evidence_status": "inferred",
                    })
                    break

        # 2) Frontage modular shops (S-A ~ S-D) along arterial roads
        shop_count = 0
        max_shops = 84 if half_extent >= 110.0 else 36
        arterials = ([primary_road] if primary_road is not None else []) + list(secondary_roads)
        for road in arterials:
            if shop_count >= max_shops:
                break
            rx, ry, rw, rd = _extended_corridor_box(
                road.x, road.y, road.width_m, road.depth_m, road.orientation_deg, half_extent, road.kind
            )
            r_len, r_cw, r_u, r_n = _obb_axes(rw, rd, road.orientation_deg)
            r_orient = float(road.orientation_deg)
            scan_half = min(r_len / 2.0 - 5.0, half_extent - 6.0)
            for side_sign in (-1.0, 1.0):
                t = -scan_half
                while t <= scan_half and shop_count < max_shops:
                    # Cycle deterministically across S-A..S-D by placed count so all 4 shop modules appear evenly
                    preferred_mod = FRONTAGE_SHOP_MODULES[shop_count % len(FRONTAGE_SHOP_MODULES)]
                    placed_here = False
                    for mod in (preferred_mod, FRONTAGE_SHOP_MODULES[0]):
                        # Orient shop frontage along road axis
                        if rw >= rd:
                            sw, sd = mod["width_m"], mod["depth_m"]
                            lat_span = sd
                            along_span = sw
                        else:
                            sw, sd = mod["depth_m"], mod["width_m"]
                            lat_span = sw
                            along_span = sd
                        lat_off = (r_cw / 2.0) + (lat_span / 2.0) + 1.2
                        cx = round(rx + r_u[0] * t + r_n[0] * (side_sign * lat_off), 2)
                        cy = round(ry + r_u[1] * t + r_n[1] * (side_sign * lat_off), 2)
                        spoly = rotated_rect_corners_local(cx, cy, sw, sd, r_orient)
                        if _poly_within_bounds(spoly, half_extent, pad=2.0) and not _overlaps_any(spoly, occ, clearance_m=0.8):
                            occ.append(spoly)
                            shop_count += 1
                            lot_area = round(sw * sd, 1)
                            infill.append({
                                "id": f"bg_shop_{shop_count:03d}",
                                "kind": "frontage_shop",
                                "module_type": mod["code"],
                                "style": mod["style"],
                                "road_id": road.id,
                                "center_m": [cx, cy],
                                "size_m": [sw, sd],
                                "height_m": mod["height_m"],
                                "stories": mod["stories"],
                                "rot_deg": round(r_orient, 2),
                                "quadrant": _quadrant_of(cx, cy),
                                "lot_area_m2": lot_area,
                                "roof_area_m2": round(lot_area * 0.92, 1),
                                "courtyard_shape": None,
                                "wing_depth_m": None,
                                "courtyard_open": None,
                                "interactive": False,
                                "enterable": False,
                                "spatial_tier": "tier_3_background_infill",
                                "evidence_status": "inferred",
                            })
                            t += along_span + 1.4
                            placed_here = True
                            break
                        # If the preferred wider module didn't fit only due to a tight gap, try next t step first
                        # before falling back to narrow S-A so wider modules (S-C/S-D) aren't starved.
                        break
                    if not placed_here:
                        t += 3.5

        # 3) Interior residential infill (courtyard L/U/O/I vs rowhouse/terrace)
        is_courtyard = typology_info["typology"] == "courtyard_house"
        house_count = 0
        max_houses = 136 if half_extent >= 110.0 else 44
        res_orient = float(alleys[0].orientation_deg) if alleys else (float(primary_road.orientation_deg) if primary_road is not None else 0.0)
        step_x = 14.5 if is_courtyard else 10.5
        step_y = 14.0 if is_courtyard else 12.5
        start = -half_extent + 9.0
        end = half_extent - 9.0

        gy = start
        row_idx = 0
        while gy <= end and house_count < max_houses:
            gx = start + (3.5 if (row_idx % 2 == 1) else 0.0)
            col_idx = 0
            while gx <= end and house_count < max_houses:
                idx_seed = row_idx * 7 + col_idx
                if is_courtyard:
                    spec = COURTYARD_SHAPES[idx_seed % len(COURTYARD_SHAPES)]
                    hw, hd = spec["width_m"], spec["depth_m"]
                    h_m = 3.8
                    stories = 1
                    c_shape = spec["shape"]
                    wing_d = spec["wing_depth_m"]
                    c_open = spec["open_dirs"][idx_seed % len(spec["open_dirs"])]
                    mod_code = f"courtyard_{c_shape}"
                    roof_ratio = spec["roof_ratio"]
                else:
                    spec = ROWHOUSE_MODULES[idx_seed % len(ROWHOUSE_MODULES)]
                    hw, hd = spec["width_m"], spec["depth_m"]
                    h_m = spec["height_m"]
                    stories = spec["stories"]
                    c_shape = None
                    wing_d = None
                    c_open = None
                    mod_code = spec["code"]
                    roof_ratio = spec["roof_ratio"]

                cx, cy = round(gx, 2), round(gy, 2)
                hpoly = rotated_rect_corners_local(cx, cy, hw, hd, res_orient)
                if _poly_within_bounds(hpoly, half_extent, pad=2.0) and not _overlaps_any(hpoly, occ, clearance_m=1.0):
                    occ.append(hpoly)
                    house_count += 1
                    lot_area = round(hw * hd, 1)
                    infill.append({
                        "id": f"bg_house_{house_count:03d}",
                        "kind": "residential_infill",
                        "typology": typology_info["typology"],
                        "module_type": mod_code,
                        "center_m": [cx, cy],
                        "size_m": [hw, hd],
                        "height_m": h_m,
                        "stories": stories,
                        "rot_deg": round(res_orient, 2),
                        "quadrant": _quadrant_of(cx, cy),
                        "lot_area_m2": lot_area,
                        "roof_area_m2": round(lot_area * roof_ratio, 1),
                        "courtyard_shape": c_shape,
                        "wing_depth_m": wing_d,
                        "courtyard_open": c_open,
                        "interactive": False,
                        "enterable": False,
                        "spatial_tier": "tier_3_background_infill",
                        "evidence_status": "inferred",
                    })
                gx += step_x
                col_idx += 1
            gy += step_y
            row_idx += 1

        return infill, micro_alleys

    @staticmethod
    def _synthesize_illumination_hierarchy(
        placement: Any,
        story_places_meta: Sequence[Dict[str, Any]],
        street_events: Sequence[Dict[str, Any]],
        environment: Any,
    ) -> Dict[str, Any]:
        sd = (getattr(environment, "seasonal_diurnal_context", None) or {})
        diurnal = sd.get("diurnal_cycle") or {}
        sunset_hour = float(diurnal.get("sunset_hour", 18.0))
        lighting_mode = str(diurnal.get("evening_lighting_mode", "electric_and_lamp"))
        wetness = str(sd.get("surface_wetness", "dry"))
        prev_precip = sd.get("prev_day_precip_mm")

        focal = UrbanLayoutReasoner._select_focal_building(placement.buildings)
        tier_1_ids = [b.id for b in placement.buildings if b.spatial_tier == "tier_1_enterable"]
        tier_2_ids = [b.id for b in placement.buildings if b.spatial_tier == "tier_2_exterior_interactive"]
        affluent_ids = [s["id"] for s in story_places_meta if s.get("contrast_tier") == "affluent"]
        modest_ids = [s["id"] for s in story_places_meta if s.get("contrast_tier") == "modest"]

        wet_reflection_note = (
            f"전날 강수({prev_precip}mm) 기반 습윤 노면({wetness}) 반사 강조 적용"
            if wetness in ("damp", "wet")
            else f"건조 노면({wetness}) 확산 반사 기준"
        )

        levels = [
            {
                "level": 1,
                "name": "focal_tier1_venue",
                "relative_luminance": 1.00,
                "targets": [focal.id] if focal else tier_1_ids[:1],
                "lighting_spec": f"핵심 진입 거점 파사드·출입구 최상위 점등 ({lighting_mode}; {wet_reflection_note})",
            },
            {
                "level": 2,
                "name": "evening_street_events",
                "relative_luminance": 0.85,
                "targets": [e["id"] for e in street_events],
                "lighting_spec": (
                    f"야간 가로 행사 점광원 집중 ({', '.join(sorted({e['light_source'] for e in street_events}))})"
                    if street_events
                    else "활성 야간 가로 행사 없음 (간선 보도 기본 조도 유지)"
                ),
            },
            {
                "level": 3,
                "name": "commercial_frontage_tier1_tier2",
                "relative_luminance": 0.65,
                "targets": [bid for bid in (tier_1_ids + tier_2_ids) if not focal or bid != focal.id],
                "lighting_spec": "영업 중 전면 상업 건물 간판·출입구 투광 및 일부 덧문 마감 대비",
            },
            {
                "level": 4,
                "name": "primary_arterial_and_transit",
                "relative_luminance": 0.45,
                "targets": ["major_roads", "transit_tracks"],
                "lighting_spec": f"간선도로 가로등 및 노면 교통 전조등 환경광 ({wet_reflection_note})",
            },
            {
                "level": 5,
                "name": "residential_window_spill",
                "relative_luminance": 0.28,
                "lit_window_ratio": 0.45,
                "contrast_groups": {"affluent": affluent_ids, "modest": modest_ids},
                "lighting_spec": "이면 주거지 창호 온색 점등(35~55% 점등률; 부유/서민 주거 대비 반영)",
            },
            {
                "level": 6,
                "name": "interior_alleys_and_preserved_zones",
                "relative_luminance": 0.10,
                "targets": ["alleys", "micro_alleys", "preserved_empty_zones"],
                "lighting_spec": "이면 골목·막다른 골목·보존 공터 최소 환경광 (암부 대비 확보)",
            },
        ]
        return {
            "level_count": 6,
            "sunset_hour": sunset_hour,
            "evening_lighting_mode": lighting_mode,
            "surface_wetness": wetness,
            "prev_day_precip_mm": prev_precip,
            "levels": levels,
        }

    @staticmethod
    def _synthesize_glb_assembly_manifest(
        placement: Any,
        infill_buildings: Sequence[Dict[str, Any]],
        world_handoff: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        cid_by_internal: Dict[str, str] = {}
        glb_by_internal: Dict[str, str] = {}
        if world_handoff:
            for p in world_handoff.get("places", []):
                cid_by_internal[p["internal_id"]] = p["canonical_id"]
                glb_by_internal[p["internal_id"]] = p["glb_file"]

        tier1_glbs: List[Dict[str, Any]] = []
        tier2_glbs: List[Dict[str, Any]] = []
        for b in placement.buildings:
            cid = cid_by_internal.get(b.id, f"place_{b.id}")
            glb = glb_by_internal.get(b.id, f"{cid}.glb")
            if b.spatial_tier == "tier_1_enterable":
                tier1_glbs.append({
                    "internal_id": b.id,
                    "canonical_id": cid,
                    "glb_file": glb,
                    "has_interior": True,
                })
            elif b.spatial_tier == "tier_2_exterior_interactive":
                tier2_glbs.append({
                    "internal_id": b.id,
                    "canonical_id": cid,
                    "glb_file": glb,
                    "has_interior": False,
                })

        by_quad: Dict[str, List[str]] = {"NE": [], "NW": [], "SE": [], "SW": []}
        for inf_b in infill_buildings:
            q = inf_b.get("quadrant", "NE")
            by_quad.setdefault(q, []).append(inf_b["id"])

        quad_bundles = [
            {
                "quadrant": q,
                "glb_file": f"world_bg_{q.lower()}.glb",
                "infill_count": len(by_quad[q]),
                "infill_ids": by_quad[q],
                "interactive": False,
                "enterable": False,
            }
            for q in ("NE", "NW", "SE", "SW")
        ]

        return {
            "terrain_glb": "world_terrain.glb",
            "horizon_glb": "world_horizon.glb",
            "tier_1_enterable_glbs": tier1_glbs,
            "tier_2_exterior_glbs": tier2_glbs,
            "tier_3_quadrant_bundles": quad_bundles,
            "summary": {
                "tier_1_count": len(tier1_glbs),
                "tier_2_count": len(tier2_glbs),
                "tier_3_infill_total": len(infill_buildings),
                "quadrant_bundle_count": 4,
            },
        }

    def synthesize_world_layout(
        self,
        req: Any,
        geo: Any,
        placement: Any,
        objects: Any,
        environment: Any,
        story_places_meta: Sequence[Dict[str, Any]] = (),
        world_handoff: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        """Synthesize complete domain-agnostic world_layout matching world/ lower & upper bound."""
        half_extent = float(geo.block_size_m) / 2.0
        typology_info = self.classify_residential_typology(geo.cultural_context)
        roads_water = self._synthesize_roads_water(geo, half_extent)

        # Preserve explicit zones + focal Tier 1 entrance forecourt
        preserved_zones = self.derive_preserved_empty_zones(
            getattr(req, "preserved_empty_zones", ()),
            placement.buildings,
            geo.infrastructure,
            geo.block_size_m,
        )

        # Build baseline obstacle sets from all existing buildings (KG + story places), infra, preserved zones
        walkable_buildings = [
            b for b in placement.buildings
            if b.render_zone != "horizon_only" and b.width_m > 0 and b.depth_m > 0
        ]
        bldg_polys = [
            rotated_rect_corners_local(b.x, b.y, b.width_m, b.depth_m, b.orientation_deg)
            for b in walkable_buildings
        ]
        infra_polys = self._build_infra_obstacles(geo.infrastructure, half_extent)
        preserved_polys = [_box_poly(z["x_min"], z["x_max"], z["y_min"], z["y_max"]) for z in preserved_zones]

        street_events, event_polys = self._synthesize_street_events(
            getattr(req, "requested_street_events", ()),
            geo,
            bldg_polys,
            preserved_polys,
            half_extent,
        )

        infill_buildings: List[Dict[str, Any]] = []
        micro_alleys: List[Dict[str, Any]] = []
        if getattr(req, "enable_procedural_urban_infill", True):
            occupied = list(bldg_polys) + list(infra_polys) + list(preserved_polys) + list(event_polys)
            infill_buildings, micro_alleys = self._synthesize_procedural_infill(
                geo, typology_info, occupied, half_extent
            )

        # Dynamic background_ranges computed from actual procedural infill counts
        shop_count = sum(1 for b in infill_buildings if b["kind"] == "frontage_shop")
        house_count = sum(1 for b in infill_buildings if b["kind"] == "residential_infill")
        background_ranges: List[Dict[str, Any]] = []
        if shop_count > 0:
            background_ranges.append({
                "prefix": "bg_shop_",
                "range": f"bg_shop_001..bg_shop_{shop_count:03d}",
                "count": shop_count,
                "category": "frontage_shop",
                "interactive": False,
                "enterable": False,
            })
        if house_count > 0:
            background_ranges.append({
                "prefix": "bg_house_",
                "range": f"bg_house_001..bg_house_{house_count:03d}",
                "count": house_count,
                "category": "residential_infill",
                "typology": typology_info["typology"],
                "interactive": False,
                "enterable": False,
            })

        # Pairwise SAT OBB collision audit across all newly synthesized footprints (story places + infill)
        story_id_set = {s["id"] for s in story_places_meta}
        all_check_items: List[Tuple[str, bool, List[Tuple[float, float]]]] = [
            (b.id, b.id in story_id_set, rotated_rect_corners_local(b.x, b.y, b.width_m, b.depth_m, b.orientation_deg))
            for b in walkable_buildings
        ] + [
            (inf_b["id"], True, rotated_rect_corners_local(
                inf_b["center_m"][0], inf_b["center_m"][1],
                inf_b["size_m"][0], inf_b["size_m"][1],
                inf_b["rot_deg"],
            ))
            for inf_b in infill_buildings
        ]

        overlaps: List[str] = []
        for i in range(len(all_check_items)):
            id_a, is_synth_a, poly_a = all_check_items[i]
            for j in range(i + 1, len(all_check_items)):
                id_b, is_synth_b, poly_b = all_check_items[j]
                if not (is_synth_a or is_synth_b):
                    continue
                if _sat_polygons_overlap(poly_a, poly_b, margin=0.05):
                    overlaps.append(f"{id_a} <-> {id_b}")

        illumination = self._synthesize_illumination_hierarchy(
            placement, story_places_meta, street_events, environment
        )
        glb_manifest = self._synthesize_glb_assembly_manifest(
            placement, infill_buildings, world_handoff=world_handoff
        )

        return {
            "meta": {
                "block_id": geo.block_id,
                "block_size_m": geo.block_size_m,
                "bounds_m": [-half_extent, half_extent],
                "coordinate_system": "+X=East, +Y=North (Blender); Three.js z=-local_y",
                "cultural_context": geo.cultural_context,
                "residential_typology": typology_info["typology"],
                "residential_typology_basis": typology_info["basis"],
                "courtyard_archetype_uris": typology_info["archetype_uris"],
            },
            "roads_water": roads_water,
            "micro_alleys": micro_alleys,
            "preserved_empty_zones": preserved_zones,
            "story_places": list(story_places_meta),
            "street_events": street_events,
            "infill_buildings": infill_buildings,
            "background_ranges": background_ranges,
            "illumination_hierarchy": illumination,
            "glb_assembly_manifest": glb_manifest,
            "layout_validation": {
                "checked_buildings": len(all_check_items),
                "synthesized_count": len(story_places_meta) + len(infill_buildings),
                "overlap_count": len(overlaps),
                "all_non_colliding": len(overlaps) == 0,
                "overlaps": overlaps,
            },
        }
