"""Era- and Region-Agnostic Spatial Topology & Metric Geometry Reasoner."""
from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional, Tuple


@dataclass
class SpatialFootprint:
    uri: str
    label: str
    kind: str  # building | road | waterway | zone | horizon
    x: float
    y: float
    width: float
    depth: float
    height: float = 0.0
    orientation_deg: float = 0.0
    render_zone: str = "walkable_block"


@dataclass
class SpatialValidationReport:
    is_consistent: bool
    block_half_extent_m: float
    walkable_count: int
    horizon_count: int
    boundary_violations: List[str] = field(default_factory=list)
    collision_warnings: List[str] = field(default_factory=list)
    inferred_relations: List[Dict[str, Any]] = field(default_factory=list)


class SpatialReasoner:
    """Validates metric bounds, walkable-vs-horizon separation, clearances, and topological relations."""

    def __init__(self, block_size_m: float = 150.0):
        self.block_size_m = float(block_size_m)
        self.half_extent = self.block_size_m / 2.0

    @staticmethod
    def _aabb(fp: SpatialFootprint) -> Tuple[float, float, float, float]:
        # Approximate rotated bounding box extent
        rad = math.radians(fp.orientation_deg)
        c, s = abs(math.cos(rad)), abs(math.sin(rad))
        eff_w = fp.width * c + fp.depth * s
        eff_d = fp.width * s + fp.depth * c
        return (fp.x - eff_w / 2.0, fp.x + eff_w / 2.0, fp.y - eff_d / 2.0, fp.y + eff_d / 2.0)

    @staticmethod
    def _boxes_overlap(a: Tuple[float, float, float, float], b: Tuple[float, float, float, float], tol: float = 0.2) -> bool:
        return (a[0] + tol < b[1] and a[1] - tol > b[0] and a[2] + tol < b[3] and a[3] - tol > b[2])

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
                # Buildings/zones should stay within block_half_extent (+15m margin for edge-straddling structures)
                if fp.kind in ("building", "zone") and (abs(fp.x) > self.half_extent + 15.0 or abs(fp.y) > self.half_extent + 15.0):
                    boundary_violations.append(
                        f"보행 블록 개체 '{fp.label}' 좌표({fp.x}, {fp.y})가 {self.block_size_m}x{self.block_size_m}m 범위를 이탈함"
                    )

        # Pairwise collision check for solid buildings only
        buildings = [fp for fp in walkables if fp.kind == "building" and fp.width > 0 and fp.depth > 0]
        for i in range(len(buildings)):
            a = buildings[i]
            box_a = self._aabb(a)
            for j in range(i + 1, len(buildings)):
                b = buildings[j]
                box_b = self._aabb(b)
                if self._boxes_overlap(box_a, box_b):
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

        return SpatialValidationReport(
            is_consistent=(len(boundary_violations) == 0 and len(collision_warnings) == 0),
            block_half_extent_m=self.half_extent,
            walkable_count=len(walkables),
            horizon_count=len(horizons),
            boundary_violations=boundary_violations,
            collision_warnings=collision_warnings,
            inferred_relations=inferred_relations,
        )
