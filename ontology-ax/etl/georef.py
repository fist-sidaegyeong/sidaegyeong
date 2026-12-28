"""Real-World WGS84 (EPSG:4326) & Historical Map Georeferencing Module.

Links three coordinate systems deterministically with zero external dependencies:
1. Real WGS84 Geographic Coordinates (lat, lon, EPSG:4326)
2. Local Tangent-Plane Metric Coordinates (x East+, y North+, meters from block origin)
3. Authentic KOGL-1 Historical Map Raster Coordinates (u, v in [0, 1]) via least-squares affine GCP fit
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional, Tuple

METERS_PER_DEG_LAT = 111_320.0


@dataclass(frozen=True)
class SpaceGeoConfig:
    space_id: str
    origin_lat: float
    origin_lon: float
    primary_road_bearing_deg: float  # compass deg (0=N, 90=E)
    secondary_road_bearing_deg: float
    primary_map_id: str
    secondary_map_id: Optional[str] = None
    historical_neighborhoods: Tuple[str, ...] = ()


@dataclass(frozen=True)
class HistoricalMapCalibration:
    map_id: str
    title: str
    filename: str
    archive_id: str
    license_policy: str
    year_label: str
    width_px: int
    height_px: int
    # List of (name, u_norm, v_norm, lat, lon)
    gcps: Tuple[Tuple[str, float, float, float, float], ...]


SPACE_GEO_CONFIGS: Dict[str, SpaceGeoConfig] = {
    "danseongsa_150m_block": SpaceGeoConfig(
        space_id="danseongsa_150m_block",
        origin_lat=37.57055,
        origin_lon=126.99185,
        primary_road_bearing_deg=87.25,     # 종로 실제 고지도 방위 (WSW->ENE +2.75°)
        secondary_road_bearing_deg=347.70,  # 돈화문로 실제 고지도 방위 (SSE->NNW -12.3°)
        primary_map_id="map_1927_jongno",
        secondary_map_id="map_1920s_negeori",
        historical_neighborhoods=("묘동(廟洞)", "봉익동(鳳翼洞)", "돈의동(敦義洞)", "수은동(授恩洞)", "관수동(觀水洞)", "장사동(長沙洞)"),
    ),
    "bonjeong_150m_block": SpaceGeoConfig(
        space_id="bonjeong_150m_block",
        origin_lat=37.56105,
        origin_lon=126.98115,
        primary_road_bearing_deg=86.0,      # 본정통(충무로) 실제 방위
        secondary_road_bearing_deg=18.0,    # 남대문통 실제 방위
        primary_map_id="map_1917_gyeongseong",
        secondary_map_id=None,
        historical_neighborhoods=("본정1정목(本町一丁目)", "남대문통(南大門通)", "명치정(明治町)"),
    ),
    "yukuijeon_1790_block": SpaceGeoConfig(
        space_id="yukuijeon_1790_block",
        origin_lat=37.57012,
        origin_lon=126.98365,
        primary_road_bearing_deg=88.5,      # 운종가(종로1~2가) 실제 방위
        secondary_road_bearing_deg=178.0,   # 남대문로 축
        primary_map_id="map_1917_gyeongseong",
        secondary_map_id=None,
        historical_neighborhoods=("운종가(雲從街)", "종로1~2가", "서린방(瑞麟坊)", "광통방(廣通坊)"),
    ),
}

# Verified Ground Control Points (GCPs) measured directly on KOGL-1 historical map rasters
HISTORICAL_MAP_CALIBRATIONS: Dict[str, HistoricalMapCalibration] = {
    "map_1927_jongno": HistoricalMapCalibration(
        map_id="map_1927_jongno",
        title="경성시가도 종로일대 (1927년 제3회 수정인쇄 원본)",
        filename="1927_경성시가도_종로일대.jpg",
        archive_id="H-TRNS-67483-785",
        license_policy="KOGL1",
        year_label="1927 (기준측량 1923~1927)",
        width_px=1211,
        height_px=908,
        gcps=(
            ("종로×돈화문로 교차점", 0.524, 0.463, 37.57055, 126.99185),
            ("관수교 (청계천×수표로)", 0.558, 0.785, 37.56878, 126.99225),
            ("탑골공원 중심", 0.168, 0.355, 37.57120, 126.98827),
            ("종묘 외대문 입구 (종로×훈정동)", 0.793, 0.433, 37.57072, 126.99435),
            ("단성사 (묘동 56 흑색 직사각)", 0.545, 0.391, 37.57095, 126.99205),
        ),
    ),
    "map_1920s_negeori": HistoricalMapCalibration(
        map_id="map_1920s_negeori",
        title="1920년대초 경성시가도 단성사 네거리 상세 지적도",
        filename="1920년대초_경성시가도_네거리.jpg",
        archive_id="H-TRNS-67483-785-detail",
        license_policy="KOGL1",
        year_label="1920년대 초",
        width_px=953,
        height_px=1153,
        gcps=(
            ("종로×돈화문로 교차점", 0.506, 0.744, 37.57055, 126.99185),
            ("관수교 (청계천×수표로)", 0.527, 0.946, 37.56878, 126.99225),
            ("탑골공원 중심", 0.155, 0.678, 37.57120, 126.98827),
            ("종묘 외대문 입구", 0.768, 0.725, 37.57072, 126.99435),
            ("돈화문로 북측 (와룡동 방면)", 0.365, 0.080, 37.57645, 126.99035),
        ),
    ),
    "map_1917_gyeongseong": HistoricalMapCalibration(
        map_id="map_1917_gyeongseong",
        title="경성지형도 (1917년 조선총독부 측량 원본)",
        filename="1917_경성지형도.jpg",
        archive_id="SHM-1917-TOPO",
        license_policy="KOGL1",
        year_label="1917",
        width_px=953,
        height_px=1153,
        gcps=(
            ("광화문 네거리", 0.105, 0.514, 37.57002, 126.97690),
            ("종로×돈화문로 교차점", 0.453, 0.509, 37.57055, 126.99185),
            ("흥인지문 (동대문)", 0.895, 0.502, 37.57118, 127.00970),
            ("광화문 (경복궁 정문)", 0.095, 0.340, 37.57595, 126.97685),
            ("조선은행 앞 (본정통 서단)", 0.201, 0.720, 37.56105, 126.98115),
        ),
    ),
}


def meters_per_deg_lon(lat_deg: float) -> float:
    return METERS_PER_DEG_LAT * math.cos(math.radians(lat_deg))


def local_to_wgs84(space_id: str, x_m: float, y_m: float) -> Tuple[float, float]:
    """Convert local metric (x East+, y North+) to real WGS84 (lat, lon)."""
    cfg = SPACE_GEO_CONFIGS.get(space_id, SPACE_GEO_CONFIGS["danseongsa_150m_block"])
    lat = cfg.origin_lat + (y_m / METERS_PER_DEG_LAT)
    lon = cfg.origin_lon + (x_m / meters_per_deg_lon(cfg.origin_lat))
    return (round(lat, 7), round(lon, 7))


def wgs84_to_local(space_id: str, lat: float, lon: float) -> Tuple[float, float]:
    """Convert real WGS84 (lat, lon) to local metric (x East+, y North+)."""
    cfg = SPACE_GEO_CONFIGS.get(space_id, SPACE_GEO_CONFIGS["danseongsa_150m_block"])
    y_m = (lat - cfg.origin_lat) * METERS_PER_DEG_LAT
    x_m = (lon - cfg.origin_lon) * meters_per_deg_lon(cfg.origin_lat)
    return (round(x_m, 2), round(y_m, 2))


def rotated_rect_corners_local(
    cx: float, cy: float, width_m: float, depth_m: float, orientation_deg: float
) -> List[Tuple[float, float]]:
    """Return 4 closed-ring corners in local meters for a box oriented by compass bearing.

    Convention:
    - orientation_deg = 0° (North): width_m spans East-West, depth_m spans North-South.
    - orientation_deg rotates clockwise in compass convention (so 347.7° tilts 12.3° CCW / W of N).
    """
    theta = math.radians(-orientation_deg)  # compass CW -> math CCW
    c, s = math.cos(theta), math.sin(theta)
    hw, hd = width_m / 2.0, depth_m / 2.0
    local_pts = [(-hw, -hd), (hw, -hd), (hw, hd), (-hw, hd), (-hw, -hd)]
    out: List[Tuple[float, float]] = []
    for px, py in local_pts:
        rx = cx + px * c - py * s
        ry = cy + px * s + py * c
        out.append((round(rx, 2), round(ry, 2)))
    return out


def rotated_rect_wgs84_ring(
    space_id: str, cx: float, cy: float, width_m: float, depth_m: float, orientation_deg: float
) -> List[List[float]]:
    """Return GeoJSON exterior ring [[lon, lat], ...] in EPSG:4326."""
    corners = rotated_rect_corners_local(cx, cy, width_m, depth_m, orientation_deg)
    ring: List[List[float]] = []
    for lx, ly in corners:
        lat, lon = local_to_wgs84(space_id, lx, ly)
        ring.append([lon, lat])
    return ring


def wgs84_wkt_polygon(
    space_id: str, cx: float, cy: float, width_m: float, depth_m: float, orientation_deg: float
) -> str:
    """GeoSPARQL WKT POLYGON in EPSG:4326 (lon lat order per OGC CRS84)."""
    ring = rotated_rect_wgs84_ring(space_id, cx, cy, width_m, depth_m, orientation_deg)
    pts = ", ".join(f"{lon:.7f} {lat:.7f}" for lon, lat in ring)
    return f"POLYGON(({pts}))"


def _solve_3x3(A: List[List[float]], b: List[float]) -> List[float]:
    """Tiny Gaussian elimination for 3x3 normal equations (zero numpy dependency)."""
    M = [row[:] + [bv] for row, bv in zip(A, b)]
    for col in range(3):
        piv = max(range(col, 3), key=lambda r: abs(M[r][col]))
        M[col], M[piv] = M[piv], M[col]
        div = M[col][col] or 1e-12
        for j in range(col, 4):
            M[col][j] /= div
        for r in range(3):
            if r != col:
                f = M[r][col]
                for j in range(col, 4):
                    M[r][j] -= f * M[col][j]
    return [M[i][3] for i in range(3)]


def fit_affine_uv_to_wgs84(cal: HistoricalMapCalibration) -> Dict[str, Any]:
    """Least-squares affine fit:
      lon = a0 + a1*u + a2*v
      lat = b0 + b1*u + b2*v
    and exact inverse for mapping WGS84 -> normalized raster (u, v).
    """
    n = len(cal.gcps)
    ATA = [[0.0] * 3 for _ in range(3)]
    AT_lon = [0.0] * 3
    AT_lat = [0.0] * 3
    for _, u, v, lat, lon in cal.gcps:
        vec = [1.0, u, v]
        for i in range(3):
            for j in range(3):
                ATA[i][j] += vec[i] * vec[j]
            AT_lon[i] += vec[i] * lon
            AT_lat[i] += vec[i] * lat

    a = _solve_3x3(ATA, AT_lon)  # lon = a0 + a1*u + a2*v
    b = _solve_3x3(ATA, AT_lat)  # lat = b0 + b1*u + b2*v

    # Compute RMSE in meters across GCPs
    sq_err = 0.0
    for _, u, v, lat, lon in cal.gcps:
        plon = a[0] + a[1] * u + a[2] * v
        plat = b[0] + b[1] * u + b[2] * v
        dy = (plat - lat) * METERS_PER_DEG_LAT
        dx = (plon - lon) * meters_per_deg_lon(lat)
        sq_err += dx * dx + dy * dy
    rmse_m = math.sqrt(sq_err / max(n, 1))

    # Inverse 2x2: [u, v]^T = M^-1 * ([lon - a0, lat - b0]^T)
    det = a[1] * b[2] - a[2] * b[1]
    inv = [
        [b[2] / det, -a[2] / det],
        [-b[1] / det, a[1] / det],
    ]

    # Four raster corners in WGS84
    corners = {}
    for cname, (u, v) in [("nw", (0.0, 0.0)), ("ne", (1.0, 0.0)), ("se", (1.0, 1.0)), ("sw", (0.0, 1.0))]:
        corners[cname] = [round(b[0] + b[1] * u + b[2] * v, 7), round(a[0] + a[1] * u + a[2] * v, 7)]

    lats = [c[0] for c in corners.values()]
    lons = [c[1] for c in corners.values()]

    return {
        "map_id": cal.map_id,
        "title": cal.title,
        "filename": cal.filename,
        "archive_id": cal.archive_id,
        "license_policy": cal.license_policy,
        "year_label": cal.year_label,
        "width_px": cal.width_px,
        "height_px": cal.height_px,
        "uv_to_lon": a,
        "uv_to_lat": b,
        "wgs84_to_uv_offset": [a[0], b[0]],
        "wgs84_to_uv_matrix": inv,
        "rmse_m": round(rmse_m, 2),
        "corners_latlon": corners,
        "leaflet_bounds": [[round(min(lats), 7), round(min(lons), 7)], [round(max(lats), 7), round(max(lons), 7)]],
        "gcps": [
            {"name": name, "u": u, "v": v, "lat": lat, "lon": lon}
            for name, u, v, lat, lon in cal.gcps
        ],
    }


def wgs84_to_map_uv(affine: Dict[str, Any], lat: float, lon: float) -> Tuple[float, float]:
    a0, b0 = affine["wgs84_to_uv_offset"]
    inv = affine["wgs84_to_uv_matrix"]
    dlon = lon - a0
    dlat = lat - b0
    u = inv[0][0] * dlon + inv[0][1] * dlat
    v = inv[1][0] * dlon + inv[1][1] * dlat
    return (u, v)


def local_to_map_uv(space_id: str, affine: Dict[str, Any], x_m: float, y_m: float) -> Tuple[float, float]:
    lat, lon = local_to_wgs84(space_id, x_m, y_m)
    return wgs84_to_map_uv(affine, lat, lon)


def get_space_historical_maps(space_id: str) -> List[Dict[str, Any]]:
    cfg = SPACE_GEO_CONFIGS.get(space_id, SPACE_GEO_CONFIGS["danseongsa_150m_block"])
    out = []
    for mid in [cfg.primary_map_id, cfg.secondary_map_id]:
        if mid and mid in HISTORICAL_MAP_CALIBRATIONS:
            out.append(fit_affine_uv_to_wgs84(HISTORICAL_MAP_CALIBRATIONS[mid]))
    return out


def compute_angular_deviation_deg(angle_a: float, angle_b: float) -> float:
    """Minimum angular difference modulo 90° (orthogonal building edges align with a road axis)."""
    diff = abs((angle_a - angle_b) % 180.0)
    if diff > 90.0:
        diff = 180.0 - diff
    return min(diff, abs(90.0 - diff))
