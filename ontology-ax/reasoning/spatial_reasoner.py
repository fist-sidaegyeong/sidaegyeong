"""Era- and Region-Agnostic Spatial Topology, OBB Collision, & Historical Map Alignment Reasoner."""
from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional, Tuple

from etl.georef import compute_angular_deviation_deg, rotated_rect_corners_local


@dataclass
class SpatialFootprint:
    uri: str
    label: str
    kind: str  # building | road | alley | waterway | bridge | track | zone | horizon
    x: float
    y: float
    width: float
    depth: float
    height: float = 0.0
    orientation_deg: float = 0.0
    render_zone: str = "walkable"
    faces_road: Optional[str] = None
    map_verification_status: Optional[str] = None


@dataclass
class SpatialValidationReport:
    is_consistent: bool
    block_half_extent_m: float
    walkable_count: int
    horizon_count: int
    map_aligned_count: int = 0
    boundary_violations: List[str] = field(default_factory=list)
    collision_warnings: List[str] = field(default_factory=list)
    map_alignment_violations: List[str] = field(default_factory=list)
    inferred_relations: List[Dict[str, Any]] = field(default_factory=list)


def _sat_polygons_overlap(poly_a: List[Tuple[float, float]], poly_b: List[Tuple[float, float]], margin: float = 0.25) -> bool:
    """Separating Axis Theorem (SAT) overlap test for two convex 2D polygons (closed rings)."""
    pts_a = poly_a[:-1] if len(poly_a) > 4 else poly_a
    pts_b = poly_b[:-1] if len(poly_b) > 4 else poly_b

    def axes(pts: List[Tuple[float, float]]) -> List[Tuple[float, float]]:
        out = []
        n = len(pts)
        for i in range(n):
            x1, y1 = pts[i]
            x2, y2 = pts[(i + 1) % n]
            ex, ey = x2 - x1, y2 - y1
            length = math.hypot(ex, ey)
            if length > 1e-9:
                out.append((-ey / length, ex / length))
        return out

    for ax, ay in axes(pts_a) + axes(pts_b):
        proj_a = [px * ax + py * ay for px, py in pts_a]
        proj_b = [px * ax + py * ay for px, py in pts_b]
        if max(proj_a) - margin <= min(proj_b) or max(proj_b) - margin <= min(proj_a):
            return False
    return True


class SpatialReasoner:
    """Validates metric bounds, walkable-vs-horizon separation, OBB collisions, and historical map alignment."""

    def __init__(self, block_size_m: float = 150.0, max_road_angle_dev_deg: float = 8.0):
        self.block_size_m = float(block_size_m)
        self.half_extent = self.block_size_m / 2.0
        self.max_road_angle_dev_deg = max_road_angle_dev_deg

    @staticmethod
    def _poly(fp: SpatialFootprint) -> List[Tuple[float, float]]:
        return rotated_rect_corners_local(fp.x, fp.y, fp.width, fp.depth, fp.orientation_deg)

    @staticmethod
    def cardinal_direction(dx: float, dy: float) -> str:
        if abs(dx) < 1e-6 and abs(dy) < 1e-6:
            return "same_origin"
        angle = math.degrees(math.atan2(dx, dy)) % 360.0  # 0=North (+Y), 90=East (+X)
        dirs = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"]
        idx = int(((angle + 22.5) % 360.0) // 45.0)
        return dirs[idx]

    def validate_layout(self, footprints: List[SpatialFootprint]) -> SpatialValidationReport:
        boundary_violations: List[str] = []
        collision_warnings: List[str] = []
        map_alignment_violations: List[str] = []
        inferred_relations: List[Dict[str, Any]] = []

        walkables: List[SpatialFootprint] = []
        horizons: List[SpatialFootprint] = []

        for fp in footprints:
            dist = math.hypot(fp.x, fp.y)
            if fp.render_zone == "horizon_only" or fp.kind == "horizon":
                horizons.append(fp)
                if dist <= self.half_extent:
                    boundary_violations.append(
                        f"원경 랜드마크 '{fp.label}'이 보행 블록 반경({self.half_extent}m) 내부(거리 {dist:.1f}m)에 배치됨"
                    )
                else:
                    inferred_relations.append(
                        {
                            "subject": fp.uri,
                            "predicate": "sightlineDirectionFromOrigin",
                            "object": self.cardinal_direction(fp.x, fp.y),
                            "distance_m": round(dist, 1),
                        }
                    )
            else:
                walkables.append(fp)
                if fp.kind in ("building", "zone") and (abs(fp.x) > self.half_extent + 15.0 or abs(fp.y) > self.half_extent + 15.0):
                    boundary_violations.append(
                        f"보행 블록 개체 '{fp.label}' 좌표({fp.x}, {fp.y})가 {self.block_size_m}x{self.block_size_m}m 범위를 이탈함"
                    )

        buildings = [fp for fp in walkables if fp.kind == "building" and fp.width > 0 and fp.depth > 0]
        roads = [fp for fp in walkables if fp.kind == "road" and fp.width > 0 and fp.depth > 0]
        waterways = [fp for fp in walkables if fp.kind == "waterway" and fp.width > 0 and fp.depth > 0]
        road_by_id = {r.uri.split("/")[-1]: r for r in roads + [fp for fp in walkables if fp.kind == "alley"]}

        bldg_polys = [self._poly(b) for b in buildings]
        road_polys = [(r, self._poly(r)) for r in roads]
        water_polys = [(w, self._poly(w)) for w in waterways]

        # 1) Building <-> Building OBB collision check
        for i in range(len(buildings)):
            a, pa = buildings[i], bldg_polys[i]
            for j in range(i + 1, len(buildings)):
                b, pb = buildings[j], bldg_polys[j]
                if _sat_polygons_overlap(pa, pb, margin=0.25):
                    collision_warnings.append(
                        f"건축물 풋프린트 중첩 감지: '{a.label}'({a.x},{a.y}) ↔ '{b.label}'({b.x},{b.y})"
                    )
                else:
                    dist = math.hypot(b.x - a.x, b.y - a.y)
                    if dist <= 35.0:
                        inferred_relations.append(
                            {
                                "subject": a.uri,
                                "predicate": "adjacentTo",
                                "object": b.uri,
                                "direction": self.cardinal_direction(b.x - a.x, b.y - a.y),
                                "distance_m": round(dist, 1),
                            }
                        )

        # 2) Historical Map Alignment Checks (Road/Waterway Encroachment + Road-Bearing Alignment)
        map_aligned_count = 0
        for b, pb in zip(buildings, bldg_polys):
            b_ok = True
            for r, pr in road_polys:
                if _sat_polygons_overlap(pb, pr, margin=0.6):
                    map_alignment_violations.append(
                        f"고지도 도로 침범: 건물 '{b.label}'이 고지도 도로 '{r.label}' 구역을 침범함"
                    )
                    b_ok = False
            for w, pw in water_polys:
                if _sat_polygons_overlap(pb, pw, margin=0.4):
                    map_alignment_violations.append(
                        f"고지도 수로 침범: 건물 '{b.label}'이 고지도 수로 '{w.label}' 위를 침범함"
                    )
                    b_ok = False
            if b.faces_road and b.faces_road in road_by_id:
                ref_road = road_by_id[b.faces_road]
                dev = compute_angular_deviation_deg(b.orientation_deg, ref_road.orientation_deg)
                if dev > self.max_road_angle_dev_deg:
                    map_alignment_violations.append(
                        f"고지도 도로축 방위 불일치: '{b.label}'({b.orientation_deg:.1f}°) vs 접면 도로 '{ref_road.label}'({ref_road.orientation_deg:.1f}°, 편차 {dev:.1f}°)"
                    )
                    b_ok = False
                else:
                    inferred_relations.append(
                        {
                            "subject": b.uri,
                            "predicate": "alignedWithHistoricalRoadAxis",
                            "object": ref_road.uri,
                            "angular_deviation_deg": round(dev, 2),
                        }
                    )
            if b_ok:
                map_aligned_count += 1

        return SpatialValidationReport(
            is_consistent=(
                len(boundary_violations) == 0
                and len(collision_warnings) == 0
                and len(map_alignment_violations) == 0
            ),
            block_half_extent_m=self.half_extent,
            walkable_count=len(walkables),
            horizon_count=len(horizons),
            map_aligned_count=map_aligned_count,
            boundary_violations=boundary_violations,
            collision_warnings=collision_warnings,
            map_alignment_violations=map_alignment_violations,
            inferred_relations=inferred_relations,
        )
