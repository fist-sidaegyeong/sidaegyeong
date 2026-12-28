"""Stages 1–3: Complete, Zero-Shortcut Primary-Fact RAW -> W3C RDF/OWL Knowledge Graph ETL Pipeline.

Architectural Principles (REFACTORING_DIRECTIVE.md):
1. ZERO DATA LEAKAGE: Every RAW file access passes through `etl.raw_manifest.resolve_fact_path`.
   All BLIND_GT files and interpretation columns ('장면 활용', '읽은 내용', copyrighted full texts) are blocked.
2. ZERO ARBITRARY CUTOFFS: Ingests ALL map catalogs (416 Seoul History Archive maps + 37 museum map artifacts,
   including 서51844 1924 & 서54699 1927 shop-location maps), ALL museum artifacts, ALL heritage & encyclopedia
   indexes, ALL 53k magazine rows aggregated into publication runs, ALL KOSIS & NDL tables, ALL Skydive provenance
   & gap tables, and full Gyeongseong/Jongno/shop-entity scans of 269k 1926 newspapers & 137k books.
3. STAGE 2 VISUAL MAP EXTRACTION & CROSS-SOURCE CONTINUITY: Discovers `unparsed_remote_image` KOGL-1 MapSources
   via SPARQL, extracts shop parcels (`etl.stage2_visual_extractor`), cross-links every extracted shop against
   1926 newspapers/books/artifacts, and preserves multi-layer epistemic granularity (location/signboard vs interior gap).
4. FIRST-CLASS RDF NORMALIZATION: Zero deprecated JSON blobs (*SpecJson = 0).
"""
from __future__ import annotations

import csv
import hashlib
import json
import os
import re
import sys
import unicodedata
from collections import defaultdict
from datetime import datetime
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from rdflib import Graph, Literal, Namespace, OWL, RDF, RDFS, URIRef, XSD
from rdflib.namespace import DCTERMS, PROV, SKOS

PROJECT_ROOT = Path(__file__).resolve().parent.parent
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

from etl.entity_resolution import resolve_entities_in_graph
from etl.georef import (
    HISTORICAL_MAP_CALIBRATIONS,
    SPACE_GEO_CONFIGS,
    local_to_wgs84,
    wgs84_wkt_polygon,
)
from etl.raw_manifest import (
    DEFAULT_RAW_DIR,
    INPUT_FACT_MANIFEST,
    RawDatasetSpec,
    audit_manifest,
    resolve_fact_path,
)
from etl.stage2_visual_extractor import run_stage2_visual_map_extraction

HSO = Namespace("https://w3id.org/hso/core#")
INST = Namespace("https://w3id.org/hso/resource/")
GEO = Namespace("http://www.opengis.net/ont/geosparql#")

KG_DIR = PROJECT_ROOT / "kg"

DEPRECATED_BLOB_PROPS = (
    HSO.facadeSpecJson,
    HSO.interiorSpecJson,
    HSO.costumeSpecJson,
    HSO.behaviorSpecJson,
    HSO.varianceSpecJson,
)

LICENSE_MAP = {
    "KOGL1": HSO.KOGL1,
    "KOGL2": HSO.KOGL2,
    "KOGL4": HSO.KOGL4,
    "PublicDomain": HSO.PublicDomain,
    "CC_BY_NC_Internal": HSO.CC_BY_NC_Internal,
    "CheckRequired": HSO.CheckRequired,
}

DATE_SEM_MAP = {
    "CaptureOrEventDate": HSO.CaptureOrEventDate,
    "PublicationDate": HSO.PublicationDate,
    "RevisionPrintDate": HSO.RevisionPrintDate,
    "SurveyReferenceDate": HSO.SurveyReferenceDate,
    "UnknownPlaceholderRange": HSO.UnknownPlaceholderRange,
}


def make_graph() -> Graph:
    g = Graph()
    g.bind("hso", HSO)
    g.bind("inst", INST)
    g.bind("owl", OWL)
    g.bind("rdfs", RDFS)
    g.bind("xsd", XSD)
    g.bind("skos", SKOS)
    g.bind("prov", PROV)
    g.bind("dcterms", DCTERMS)
    g.bind("geo", GEO)
    return g


def slugify(text: str, prefix: str = "id") -> str:
    h = hashlib.md5(text.encode("utf-8")).hexdigest()[:10]
    clean = re.sub(r"[^a-zA-Z0-9_]+", "_", text).strip("_")[:28]
    return f"{clean}_{h}" if clean else f"{prefix}_{h}"


def parse_license(text: str, default: URIRef = HSO.CheckRequired) -> URIRef:
    t = (text or "").strip()
    if not t:
        return default
    if "4유형" in t or "제4유형" in t or "ND" in t.upper():
        return HSO.KOGL4
    if "2유형" in t or "제2유형" in t:
        return HSO.KOGL2
    if "1유형" in t or "제1유형" in t or "KOSIS" in t or "출처표시" in t or "출처 표시" in t:
        return HSO.KOGL1
    if ("저작권" in t and "만료" in t) or "保護期間満了" in t or "Public" in t:
        return HSO.PublicDomain
    if "네이버" in t or "CC BY-NC" in t or "비영리" in t or "상업 이용 안" in t:
        return HSO.CC_BY_NC_Internal
    return default


def is_publish_ok(policy: URIRef) -> bool:
    return policy in (HSO.KOGL1, HSO.PublicDomain)


def parse_date_semantics(year_basis: str, kind: str = "", default: URIRef = HSO.PublicationDate) -> URIRef:
    b = (year_basis or "").strip()
    if not b:
        return default
    if "미상" in b or "사전의 시대" in b or "1910-1945" in b or "일제강점기" in b:
        return HSO.UnknownPlaceholderRange
    if "수정" in b or "인쇄" in b:
        return HSO.RevisionPrintDate
    if "조사" in b or "현황" in b or "기준" in b or "측량" in b:
        return HSO.SurveyReferenceDate
    if "촬영" in b or "그때의 일" in b or "신문" in kind or re.match(r"^\d{4}-\d{2}-\d{2}$", b):
        return HSO.CaptureOrEventDate
    if "발행" in b or "책" in b or "수록" in b or "간행" in b or "기관 표기" in b or "제목" in b:
        return HSO.PublicationDate
    return default


def parse_decimal(val: str) -> Optional[str]:
    s = (val or "").strip().replace(",", "").replace(" ", "")
    if not s or s in ("-", "…", "...", "미상", "X", "x", "N/A"):
        return None
    try:
        float(s)
        return s
    except ValueError:
        return None


def parse_int(val: str) -> Optional[int]:
    dec = parse_decimal(val)
    if dec is None:
        return None
    try:
        return int(round(float(dec)))
    except ValueError:
        return None


def parse_iso_date(raw: str) -> Optional[str]:
    s = (raw or "").strip()
    m = re.match(r"^(\d{4})[-./](\d{1,2})[-./](\d{1,2})", s)
    if m:
        y, mo, d = int(m.group(1)), int(m.group(2)), int(m.group(3))
        if 1800 <= y <= 2000:
            mo = 1 if (mo == 0 or mo > 12) else mo
            d = 1 if (d == 0 or d > 31) else d
            max_d = 28 if mo == 2 else (30 if mo in (4, 6, 9, 11) else 31)
            return f"{y:04d}-{mo:02d}-{min(d, max_d):02d}"
    m2 = re.match(r"^(\d{4})(\d{2})(\d{2})$", s)
    if m2:
        y, mo, d = int(m2.group(1)), int(m2.group(2)), int(m2.group(3))
        if 1800 <= y <= 2000:
            mo = 1 if (mo == 0 or mo > 12) else mo
            d = 1 if (d == 0 or d > 31) else d
            max_d = 28 if mo == 2 else (30 if mo in (4, 6, 9, 11) else 31)
            return f"{y:04d}-{mo:02d}-{min(d, max_d):02d}"
    m3 = re.match(r"^(\d{4})[-./](\d{1,2})$", s)
    if m3:
        y, mo = int(m3.group(1)), int(m3.group(2))
        if 1800 <= y <= 2000:
            mo = 1 if (mo == 0 or mo > 12) else mo
            return f"{y:04d}-{mo:02d}-01"
    m4 = re.match(r"^(\d{4})$", s)
    if m4:
        y = int(m4.group(1))
        if 1800 <= y <= 2000:
            return f"{y:04d}-01-01"
    return None


def add_source_record(
    g: Graph,
    uri: URIRef,
    rdf_type: URIRef,
    label: str,
    spec: RawDatasetSpec,
    policy: Optional[URIRef] = None,
    date_sem: Optional[URIRef] = None,
    institution: Optional[str] = None,
    archive_id: Optional[str] = None,
    url: Optional[str] = None,
    image_url: Optional[str] = None,
    year_start: Optional[int] = None,
    year_end: Optional[int] = None,
    issue_date: Optional[str] = None,
    topic: Optional[str] = None,
    sha256: Optional[str] = None,
    verification_level: str = "metadata_only",
    publish_ok: Optional[bool] = None,
    pii: bool = False,
    page_ref: Optional[str] = None,
    note: Optional[str] = None,
) -> URIRef:
    pol = policy or LICENSE_MAP[spec.license_policy]
    dsem = date_sem or DATE_SEM_MAP[spec.date_semantics]
    pub = spec.publish_ok if publish_ok is None else publish_ok
    if pii or not is_publish_ok(pol):
        pub = False

    g.add((uri, RDF.type, rdf_type))
    g.add((uri, RDFS.label, Literal(label, lang="ko")))
    g.add((uri, HSO.hasLicensePolicy, pol))
    g.add((uri, HSO.hasDateSemantics, dsem))
    g.add((uri, HSO.publishOk, Literal(pub, datatype=XSD.boolean)))
    g.add((uri, HSO.sourceDataset, Literal(spec.dataset_id)))
    g.add((uri, HSO.sourceInstitution, Literal(institution or spec.institution, lang="ko")))
    g.add((uri, HSO.verificationLevel, Literal(verification_level)))
    if archive_id:
        g.add((uri, HSO.archiveId, Literal(archive_id)))
    if url and url.startswith("http"):
        g.add((uri, HSO.sourceUrl, Literal(url, datatype=XSD.anyURI)))
    if image_url and image_url.startswith("http"):
        g.add((uri, HSO.imageUrl, Literal(image_url, datatype=XSD.anyURI)))
    if year_start is not None:
        g.add((uri, HSO.sourceYearStart, Literal(year_start, datatype=XSD.integer)))
    if year_end is not None:
        g.add((uri, HSO.sourceYearEnd, Literal(year_end, datatype=XSD.integer)))
    if issue_date:
        g.add((uri, HSO.sourceIssueDate, Literal(issue_date, datatype=XSD.date)))
    if topic:
        g.add((uri, HSO.sourceTopic, Literal(topic)))
    if sha256:
        g.add((uri, HSO.sha256, Literal(sha256)))
    if page_ref:
        g.add((uri, HSO.archivePageRef, Literal(page_ref)))
    if pii:
        g.add((uri, HSO.exposesRealPersonPII, Literal(True, datatype=XSD.boolean)))
    if note:
        g.add((uri, HSO.limitationNote, Literal(note, lang="ko")))
    return uri


def _attach_georef(
    g: Graph,
    uri: URIRef,
    space_id: str,
    lx: float,
    ly: float,
    w: float,
    d: float,
    orient: float,
    map_status: str = "map_footprint_confirmed",
) -> None:
    cfg = SPACE_GEO_CONFIGS[space_id]
    lat, lon = local_to_wgs84(space_id, lx, ly)
    g.add((uri, HSO.localX, Literal(str(lx), datatype=XSD.decimal)))
    g.add((uri, HSO.localY, Literal(str(ly), datatype=XSD.decimal)))
    if w > 0:
        g.add((uri, HSO.widthM, Literal(str(w), datatype=XSD.decimal)))
    if d > 0:
        g.add((uri, HSO.depthM, Literal(str(d), datatype=XSD.decimal)))
    g.add((uri, HSO.orientationDeg, Literal(str(orient), datatype=XSD.decimal)))
    g.add((uri, HSO.wgs84Lat, Literal(str(lat), datatype=XSD.decimal)))
    g.add((uri, HSO.wgs84Lon, Literal(str(lon), datatype=XSD.decimal)))
    g.add((uri, HSO.historicalMapId, Literal(cfg.primary_map_id)))
    g.add((uri, HSO.mapVerificationStatus, Literal(map_status)))
    if w > 0 and d > 0:
        wkt = wgs84_wkt_polygon(space_id, lx, ly, w, d, orient)
        g.add((uri, GEO.asWKT, Literal(wkt, datatype=GEO.wktLiteral)))


def _add_building_with_parts(
    g: Graph,
    bid: str,
    label_ko: str,
    block_uri: URIRef,
    space_id: str,
    lx: float,
    ly: float,
    w: float,
    d: float,
    h: float,
    orient: float,
    role: str,
    status: URIRef,
    sources: List[URIRef],
    faces_road: Optional[URIRef] = None,
    valid_from: Optional[str] = None,
    valid_to: Optional[str] = None,
    enterable: bool = False,
    map_status: str = "map_footprint_confirmed",
    confidence: str = "0.90",
    disclosure: Optional[str] = None,
    analogy_rationale: Optional[str] = None,
    story_count: Optional[int] = None,
    roof_type: Optional[str] = None,
    wall_material: Optional[str] = None,
    window_style: Optional[str] = None,
    entrance_type: Optional[str] = None,
    signboard_script: Optional[str] = None,
    signboard_dir: Optional[str] = None,
    signboard_text: Optional[str] = None,
    interior_rooms: Optional[List[Tuple[str, str]]] = None,
    replaces_uri: Optional[URIRef] = None,
    archetype_uri: Optional[URIRef] = None,
    cultural_context: str = "colonial_korean_commercial_bukchon",
) -> URIRef:
    b_uri = INST[f"building/{bid}"]
    g.add((b_uri, RDF.type, HSO.EnterableBuilding if enterable else HSO.ExteriorOnlyBuilding))
    g.add((b_uri, RDFS.label, Literal(label_ko, lang="ko")))
    g.add((b_uri, HSO.spatiallyWithin, block_uri))
    g.add((b_uri, HSO.buildingRole, Literal(role)))
    g.add((b_uri, HSO.hasEpistemicStatus, status))
    g.add((b_uri, HSO.confidenceScore, Literal(confidence, datatype=XSD.decimal)))
    g.add((b_uri, HSO.culturalContext, Literal(cultural_context)))
    g.add((b_uri, HSO.heightM, Literal(str(h), datatype=XSD.decimal)))
    g.add((b_uri, HSO.distanceFromCenterM, Literal(str(round((lx * lx + ly * ly) ** 0.5, 2)), datatype=XSD.decimal)))
    g.add((b_uri, HSO.renderZone, Literal("walkable")))
    _attach_georef(g, b_uri, space_id, lx, ly, w, d, orient, map_status=map_status)

    if faces_road is not None:
        g.add((b_uri, HSO.facesRoad, faces_road))
    if valid_from:
        g.add((b_uri, HSO.validFrom, Literal(valid_from, datatype=XSD.date)))
    if valid_to:
        g.add((b_uri, HSO.validTo, Literal(valid_to, datatype=XSD.date)))
    if disclosure:
        g.add((b_uri, HSO.disclosureLabel, Literal(disclosure, lang="ko")))
    if analogy_rationale:
        g.add((b_uri, HSO.analogyRationale, Literal(analogy_rationale, lang="ko")))
    if story_count is not None:
        g.add((b_uri, HSO.storyCount, Literal(story_count, datatype=XSD.integer)))
    if replaces_uri is not None:
        g.add((b_uri, HSO.replacesStructure, replaces_uri))
    if archetype_uri is not None:
        g.add((b_uri, HSO.hasArchetype, archetype_uri))
    for src in sources:
        g.add((b_uri, HSO.supportedBy, src))

    if roof_type:
        r_uri = INST[f"part/{bid}_roof"]
        g.add((r_uri, RDF.type, HSO.Roof))
        g.add((r_uri, RDFS.label, Literal(f"{label_ko} 지붕", lang="ko")))
        g.add((r_uri, HSO.roofType, Literal(roof_type)))
        g.add((b_uri, HSO.hasPart, r_uri))
    if wall_material:
        w_uri = INST[f"part/{bid}_wall"]
        g.add((w_uri, RDF.type, HSO.Wall))
        g.add((w_uri, RDFS.label, Literal(f"{label_ko} 외벽", lang="ko")))
        g.add((w_uri, HSO.wallMaterial, Literal(wall_material)))
        g.add((b_uri, HSO.hasPart, w_uri))
    if window_style:
        win_uri = INST[f"part/{bid}_window"]
        g.add((win_uri, RDF.type, HSO.Window))
        g.add((win_uri, RDFS.label, Literal(f"{label_ko} 창호", lang="ko")))
        g.add((win_uri, HSO.windowStyle, Literal(window_style)))
        g.add((b_uri, HSO.hasPart, win_uri))
    if entrance_type:
        e_uri = INST[f"part/{bid}_entrance"]
        g.add((e_uri, RDF.type, HSO.Entrance))
        g.add((e_uri, RDFS.label, Literal(f"{label_ko} 출입구", lang="ko")))
        g.add((e_uri, HSO.entranceType, Literal(entrance_type)))
        g.add((b_uri, HSO.hasPart, e_uri))
    if signboard_script or signboard_text:
        s_uri = INST[f"part/{bid}_signboard"]
        g.add((s_uri, RDF.type, HSO.Signboard))
        g.add((s_uri, RDFS.label, Literal(f"{label_ko} 간판", lang="ko")))
        if signboard_script:
            g.add((s_uri, HSO.signboardScript, Literal(signboard_script)))
        if signboard_dir:
            g.add((s_uri, HSO.signboardDirection, Literal(signboard_dir)))
        if signboard_text:
            g.add((s_uri, HSO.signboardText, Literal(signboard_text, lang="ko")))
        g.add((b_uri, HSO.hasPart, s_uri))
    if interior_rooms and enterable:
        for room_slug, room_name in interior_rooms:
            rm_uri = INST[f"interior/{bid}_{room_slug}"]
            g.add((rm_uri, RDF.type, HSO.InteriorSpace))
            g.add((rm_uri, RDFS.label, Literal(f"{label_ko} {room_name}", lang="ko")))
            g.add((rm_uri, HSO.interiorRoomName, Literal(room_name, lang="ko")))
            g.add((b_uri, HSO.hasInteriorSpace, rm_uri))
    return b_uri


# ==============================================================================
# LAYER 1: SPATIAL FACTS KG (KOGL-1 Maps + NDL Road Widths + Primary Landmarks + Gap Lots)
# ==============================================================================
def build_spatial_facts_kg(raw_dir: Path) -> Tuple[Graph, Dict[str, int]]:
    g = make_graph()
    counts = defaultdict(int)
    space_id = "danseongsa_150m_block"
    cfg = SPACE_GEO_CONFIGS[space_id]

    # 1. ALL 12 Local KOGL-1 Historical Map Sources
    map_uris: Dict[str, URIRef] = {}
    local_map_ids = [
        "map_1917_gyeongseong", "map_1920s_negeori", "map_1920s_dosim",
        "map_1927_jongno", "map_1930_gyeongseong", "map_1936_daegyeongseong",
        "map_1922_gyeongseong_orig", "map_1925_flood_orig", "map_1926_waterpipe_orig",
        "map_1927_gwannae_orig", "map_1927_sigado_orig", "map_1929_annae_orig",
    ]
    for map_ds in local_map_ids:
        p, spec = resolve_fact_path(map_ds, raw_dir)
        cal = HISTORICAL_MAP_CALIBRATIONS.get(map_ds)
        title = cal.title if cal else Path(spec.rel_path).stem
        aid = cal.archive_id if cal else Path(spec.rel_path).stem
        yr_m = re.search(r"(19\d{2})", spec.rel_path)
        yr = int(yr_m.group(1)) if yr_m else None
        m_uri = INST[f"source/{map_ds}"]
        add_source_record(
            g, m_uri, HSO.MapSource, title, spec,
            archive_id=aid, year_start=yr, year_end=yr,
            verification_level="page_image" if p else "metadata_only",
            publish_ok=True,
        )
        map_uris[map_ds] = m_uri
        counts["local_map_sources"] += 1

    # NDL 1927 Urban Planning Survey Source + ALL 23 Road Widths
    ndl_road_path, ndl_road_spec = resolve_fact_path("ndl_road_widths", raw_dir)
    ndl_src = INST["source/ndl_1454624_urban_planning_1927"]
    add_source_record(
        g, ndl_src, HSO.StatisticalSource,
        "京城都市計画資料調査書 (京城府, 1927)", ndl_road_spec,
        archive_id="info:ndljp/pid/1454624",
        url="https://dl.ndl.go.jp/pid/1454624",
        year_start=1920, year_end=1927, verification_level="page_image", publish_ok=True,
    )

    ndl_widths: Dict[str, Tuple[float, Optional[float], Optional[float]]] = {}
    if ndl_road_path and ndl_road_path.exists():
        with open(ndl_road_path, "r", encoding="utf-8-sig") as f:
            for row in csv.DictReader(f):
                num = (row.get("번호") or "").strip()
                name = (row.get("길 이름") or "").strip()
                tot_m = parse_decimal(row.get("합계(미터, 1간=1.818미터)", ""))
                rw_kan = parse_decimal(row.get("차도(간)", ""))
                sw_kan = parse_decimal(row.get("보도(간)", ""))
                if not name or not tot_m:
                    continue
                rw_m = round(float(rw_kan) * 1.818, 2) if rw_kan else None
                sw_m = round(float(sw_kan) * 1.818, 2) if sw_kan else None
                ndl_widths[num] = (float(tot_m), rw_m, sw_m)

                r_uri = INST[f"road_survey/ndl_{num}"]
                g.add((r_uri, RDF.type, HSO.Road))
                g.add((r_uri, RDFS.label, Literal(name, lang="ko")))
                g.add((r_uri, HSO.widthM, Literal(tot_m, datatype=XSD.decimal)))
                g.add((r_uri, HSO.roadWidthM, Literal(tot_m, datatype=XSD.decimal)))
                if rw_m is not None:
                    g.add((r_uri, HSO.roadwayWidthM, Literal(str(rw_m), datatype=XSD.decimal)))
                if sw_m is not None:
                    g.add((r_uri, HSO.sidewalkWidthM, Literal(str(sw_m), datatype=XSD.decimal)))
                g.add((r_uri, HSO.spatiallyWithin, INST["space/gyeongseong"]))
                g.add((r_uri, HSO.hasEpistemicStatus, HSO.Confirmed))
                g.add((r_uri, HSO.confidenceScore, Literal("0.96", datatype=XSD.decimal)))
                g.add((r_uri, HSO.supportedBy, ndl_src))
                g.add((r_uri, HSO.spatialScope, Literal("district")))
                if "本町" in name or "南大門通" in name:
                    g.add((r_uri, HSO.culturalContext, Literal("colonial_japanese_commercial_namchon")))
                elif "鍾路" in name or "授恩洞" in name or "仁寺洞" in name:
                    g.add((r_uri, HSO.culturalContext, Literal("colonial_korean_commercial_bukchon")))
                counts["ndl_surveyed_roads"] += 1

    # 2. Spatial Hierarchy
    gs_uri = INST["space/gyeongseong"]
    g.add((gs_uri, RDF.type, HSO.MacroRegion))
    g.add((gs_uri, RDFS.label, Literal("경성부(京城)", lang="ko")))
    g.add((gs_uri, HSO.spatialScope, Literal("city")))

    dist_uri = INST["space/jongno_district"]
    g.add((dist_uri, RDF.type, HSO.District))
    g.add((dist_uri, RDFS.label, Literal("종로3가 일대 (묘동·봉익동·돈의동·수은동·관수동·장사동)", lang="ko")))
    g.add((dist_uri, HSO.spatiallyWithin, gs_uri))
    g.add((dist_uri, HSO.culturalContext, Literal("colonial_korean_commercial_bukchon")))
    g.add((dist_uri, HSO.spatialScope, Literal("district")))

    blk_uri = INST[f"space/{space_id}"]
    g.add((blk_uri, RDF.type, HSO.TargetBlock))
    g.add((blk_uri, RDFS.label, Literal("단성사 네거리 150×150m 블록", lang="ko")))
    g.add((blk_uri, HSO.spatiallyWithin, dist_uri))
    g.add((blk_uri, HSO.blockSizeM, Literal("150.0", datatype=XSD.decimal)))
    g.add((blk_uri, HSO.originLat, Literal(str(cfg.origin_lat), datatype=XSD.decimal)))
    g.add((blk_uri, HSO.originLon, Literal(str(cfg.origin_lon), datatype=XSD.decimal)))
    g.add((blk_uri, HSO.historicalMapId, Literal(cfg.primary_map_id)))
    g.add((blk_uri, HSO.culturalContext, Literal("colonial_korean_commercial_bukchon")))
    g.add((blk_uri, HSO.spatialScope, Literal("block")))
    g.add((blk_uri, HSO.supportedBy, map_uris["map_1927_jongno"]))
    g.add((blk_uri, HSO.supportedBy, map_uris["map_1920s_negeori"]))

    # 3. Architectural Archetype Concepts
    for slug, lbl in {
        "theater_brick_two_story": "2층 적벽돌 활동사진관·극장",
        "commercial_hanok_row": "단층/2층 기와 상가(목조·회벽)",
        "korean_banquet_hall": "전통·절충 2층 요리점(한옥 기와)",
        "public_police_box": "관공서·파출소 단층 적벽돌",
        "urban_hanok_courtyard": "도시형 중정 한옥",
        "unidentified_map_parcel": "고지도 필지 확인·업종 미상 구획",
    }.items():
        au = INST[f"archetype/{slug}"]
        g.add((au, RDF.type, HSO.ArchitecturalArchetype))
        g.add((au, RDFS.label, Literal(lbl, lang="ko")))

    # 4. Roads, Waterways, Bridge, Tram Track (1927 Map + NDL Measured Widths)
    jongno_w = ndl_widths.get("22", (27.8, 27.8, None))[0]
    donhwa_w, donhwa_rw, donhwa_sw = ndl_widths.get("40", (21.8, 14.54, 7.27))

    road_jongno = INST["road/road_jongno"]
    g.add((road_jongno, RDF.type, HSO.Road))
    g.add((road_jongno, RDFS.label, Literal("종로 (鍾路)", lang="ko")))
    g.add((road_jongno, HSO.spatiallyWithin, blk_uri))
    g.add((road_jongno, HSO.roadWidthM, Literal(str(jongno_w), datatype=XSD.decimal)))
    g.add((road_jongno, HSO.roadBearingDeg, Literal(str(cfg.primary_road_bearing_deg), datatype=XSD.decimal)))
    g.add((road_jongno, HSO.trafficSide, Literal("left")))
    g.add((road_jongno, HSO.surfaceCondition, Literal("macadam_earth")))
    g.add((road_jongno, HSO.hasEpistemicStatus, HSO.Confirmed))
    g.add((road_jongno, HSO.confidenceScore, Literal("0.96", datatype=XSD.decimal)))
    g.add((road_jongno, HSO.supportedBy, map_uris["map_1927_jongno"]))
    g.add((road_jongno, HSO.supportedBy, ndl_src))
    _attach_georef(g, road_jongno, space_id, 0.0, 0.0, 150.0, jongno_w, 357.25, "map_derived_corridor")

    road_donhwa = INST["road/road_donhwamunno"]
    g.add((road_donhwa, RDF.type, HSO.Road))
    g.add((road_donhwa, RDFS.label, Literal("돈화문로 (敦化門路)", lang="ko")))
    g.add((road_donhwa, HSO.spatiallyWithin, blk_uri))
    g.add((road_donhwa, HSO.roadWidthM, Literal(str(donhwa_w), datatype=XSD.decimal)))
    if donhwa_rw is not None:
        g.add((road_donhwa, HSO.roadwayWidthM, Literal(str(donhwa_rw), datatype=XSD.decimal)))
    if donhwa_sw is not None:
        g.add((road_donhwa, HSO.sidewalkWidthM, Literal(str(donhwa_sw), datatype=XSD.decimal)))
    g.add((road_donhwa, HSO.roadBearingDeg, Literal(str(cfg.secondary_road_bearing_deg), datatype=XSD.decimal)))
    g.add((road_donhwa, HSO.trafficSide, Literal("left")))
    g.add((road_donhwa, HSO.surfaceCondition, Literal("macadam_earth")))
    g.add((road_donhwa, HSO.hasEpistemicStatus, HSO.Confirmed))
    g.add((road_donhwa, HSO.confidenceScore, Literal("0.95", datatype=XSD.decimal)))
    g.add((road_donhwa, HSO.supportedBy, map_uris["map_1927_jongno"]))
    g.add((road_donhwa, HSO.supportedBy, ndl_src))
    g.add((road_donhwa, HSO.intersectsWith, road_jongno))
    _attach_georef(g, road_donhwa, space_id, -6.5, 42.0, donhwa_w, 84.0, cfg.secondary_road_bearing_deg, "map_derived_corridor")

    road_supyo = INST["road/road_supyoro"]
    g.add((road_supyo, RDF.type, HSO.Road))
    g.add((road_supyo, RDFS.label, Literal("수표로·관수동 남측 도로", lang="ko")))
    g.add((road_supyo, HSO.spatiallyWithin, blk_uri))
    g.add((road_supyo, HSO.roadWidthM, Literal("12.0", datatype=XSD.decimal)))
    g.add((road_supyo, HSO.roadBearingDeg, Literal("168.0", datatype=XSD.decimal)))
    g.add((road_supyo, HSO.surfaceCondition, Literal("unpaved_earth")))
    g.add((road_supyo, HSO.hasEpistemicStatus, HSO.Confirmed))
    g.add((road_supyo, HSO.confidenceScore, Literal("0.90", datatype=XSD.decimal)))
    g.add((road_supyo, HSO.supportedBy, map_uris["map_1927_jongno"]))
    g.add((road_supyo, HSO.intersectsWith, road_jongno))
    _attach_georef(g, road_supyo, space_id, 6.0, -42.0, 12.0, 68.0, 348.0, "map_derived_corridor")

    alley_bongik = INST["road/alley_bongik_west"]
    g.add((alley_bongik, RDF.type, HSO.Alley))
    g.add((alley_bongik, RDFS.label, Literal("돈의동·봉익동 서측 골목", lang="ko")))
    g.add((alley_bongik, HSO.spatiallyWithin, blk_uri))
    g.add((alley_bongik, HSO.roadWidthM, Literal("3.6", datatype=XSD.decimal)))
    g.add((alley_bongik, HSO.surfaceCondition, Literal("unpaved_earth")))
    g.add((alley_bongik, HSO.hasEpistemicStatus, HSO.Confirmed))
    g.add((alley_bongik, HSO.confidenceScore, Literal("0.88", datatype=XSD.decimal)))
    g.add((alley_bongik, HSO.supportedBy, map_uris["map_1920s_negeori"]))
    _attach_georef(g, alley_bongik, space_id, -45.0, 48.0, 3.6, 46.0, 347.7, "map_derived_corridor")

    alley_myodong = INST["road/alley_myodong_east"]
    g.add((alley_myodong, RDF.type, HSO.Alley))
    g.add((alley_myodong, RDFS.label, Literal("봉익동·묘동 동측 이면 골목", lang="ko")))
    g.add((alley_myodong, HSO.spatiallyWithin, blk_uri))
    g.add((alley_myodong, HSO.roadWidthM, Literal("3.2", datatype=XSD.decimal)))
    g.add((alley_myodong, HSO.surfaceCondition, Literal("unpaved_earth")))
    g.add((alley_myodong, HSO.hasEpistemicStatus, HSO.Confirmed))
    g.add((alley_myodong, HSO.confidenceScore, Literal("0.88", datatype=XSD.decimal)))
    g.add((alley_myodong, HSO.supportedBy, map_uris["map_1920s_negeori"]))
    _attach_georef(g, alley_myodong, space_id, 52.0, 48.0, 3.2, 44.0, 347.7, "map_derived_corridor")

    ww_buk = INST["waterway/waterway_bukyeongcheon"]
    g.add((ww_buk, RDF.type, HSO.Waterway))
    g.add((ww_buk, RDFS.label, Literal("북영천 지류 수로", lang="ko")))
    g.add((ww_buk, HSO.spatiallyWithin, blk_uri))
    g.add((ww_buk, HSO.hasEpistemicStatus, HSO.Confirmed))
    g.add((ww_buk, HSO.confidenceScore, Literal("0.92", datatype=XSD.decimal)))
    g.add((ww_buk, HSO.supportedBy, map_uris["map_1927_jongno"]))
    _attach_georef(g, ww_buk, space_id, 34.0, 0.0, 3.8, 150.0, 347.7, "map_derived_corridor")

    bridge_paja = INST["bridge/bridge_pajagyo"]
    g.add((bridge_paja, RDF.type, HSO.Bridge))
    g.add((bridge_paja, RDFS.label, Literal("파자교 (종로×북영천 교량)", lang="ko")))
    g.add((bridge_paja, HSO.spatiallyWithin, blk_uri))
    g.add((bridge_paja, HSO.spansWaterway, ww_buk))
    g.add((bridge_paja, HSO.adjacentTo, road_jongno))
    g.add((bridge_paja, HSO.hasEpistemicStatus, HSO.Confirmed))
    g.add((bridge_paja, HSO.confidenceScore, Literal("0.90", datatype=XSD.decimal)))
    g.add((bridge_paja, HSO.supportedBy, map_uris["map_1927_jongno"]))
    _attach_georef(g, bridge_paja, space_id, 34.0, 1.6, 8.0, 27.8, 357.25, "map_footprint_confirmed")

    tram_track = INST["track/track_jongno_tram"]
    g.add((tram_track, RDF.type, HSO.TransitTrack))
    g.add((tram_track, RDFS.label, Literal("종로 전차 복선 궤도", lang="ko")))
    g.add((tram_track, HSO.spatiallyWithin, blk_uri))
    g.add((road_jongno, HSO.carriesTrack, tram_track))
    g.add((tram_track, HSO.validFrom, Literal("1899-05-17", datatype=XSD.date)))
    g.add((tram_track, HSO.hasEpistemicStatus, HSO.Confirmed))
    g.add((tram_track, HSO.confidenceScore, Literal("0.98", datatype=XSD.decimal)))
    g.add((tram_track, HSO.supportedBy, map_uris["map_1927_jongno"]))
    g.add((tram_track, HSO.supportedBy, ndl_src))
    _attach_georef(g, tram_track, space_id, 0.0, 0.0, 150.0, 5.2, 357.25, "map_derived_corridor")

    # 5. Primary Landmark Buildings with Lifecycle Replacements (Danseongsa 1918/1934, Myeongwolgwan 1926/1928)
    #    Note: All other Jongno-3ga / Donhwamun-ro commercial buildings are materialized by Stage 2 visual map
    #    extraction from KOGL-1 1924 서51844 (no fake/guessed commercial lots on Jongno main street!).
    b_dan18 = _add_building_with_parts(
        g, "danseongsa_1918", "단성사 (1918년 개축 2층 적벽돌 극장)", blk_uri, space_id,
        lx=15.0, ly=34.5, w=12.5, d=18.5, h=11.5, orient=347.7,
        role="theater", status=HSO.Confirmed,
        sources=[map_uris["map_1927_jongno"], map_uris["map_1920s_negeori"]],
        faces_road=road_donhwa,
        valid_from="1918-10-01", valid_to="1934-03-31",
        enterable=True, confidence="0.96",
        story_count=2, roof_type="hipped", wall_material="red_brick",
        window_style="arched_glass", entrance_type="double_arch_lobby",
        signboard_script="mixed_hanja_hangul", signboard_dir="RTL", signboard_text="團成社",
        interior_rooms=[
            ("ticket_foyer", "매표구 및 현관"),
            ("auditorium_1f_2f", "1·2층 관람석"),
            ("stage_projection", "무대 및 영사실"),
        ],
        archetype_uri=INST["archetype/theater_brick_two_story"],
    )
    _add_building_with_parts(
        g, "danseongsa_1934", "단성사 (1934년 신축 3층 철근콘크리트 극장)", blk_uri, space_id,
        lx=15.0, ly=34.5, w=13.5, d=20.0, h=15.5, orient=347.7,
        role="theater", status=HSO.Confirmed,
        sources=[map_uris["map_1936_daegyeongseong"]],
        faces_road=road_donhwa,
        valid_from="1934-10-01", valid_to="1950-06-25",
        enterable=False, confidence="0.95",
        story_count=3, roof_type="flat", wall_material="reinforced_concrete",
        replaces_uri=b_dan18,
    )

    b_mw26 = _add_building_with_parts(
        g, "myeongwolgwan_1926", "명월관 본점 (돈의동 145)", blk_uri, space_id,
        lx=-41.5, ly=24.5, w=11.0, d=14.0, h=7.5, orient=357.25,
        role="korean_restaurant", status=HSO.Confirmed,
        sources=[map_uris["map_1927_jongno"], map_uris["map_1920s_negeori"]],
        faces_road=road_jongno,
        valid_from="1918-01-01", valid_to="1928-09-30",
        enterable=False, confidence="0.91",
        story_count=2, roof_type="giwa_gable", wall_material="timber_plaster",
        window_style="changhoji_lattice", signboard_script="hanja", signboard_dir="RTL", signboard_text="御料理 明月館",
        archetype_uri=INST["archetype/korean_banquet_hall"],
    )
    _add_building_with_parts(
        g, "myeongwolgwan_1928", "명월관 본점 (1928년 개축)", blk_uri, space_id,
        lx=-41.5, ly=24.5, w=12.0, d=15.0, h=8.0, orient=357.25,
        role="korean_restaurant", status=HSO.Confirmed,
        sources=[map_uris["map_1930_gyeongseong"], map_uris["map_1929_annae_orig"]],
        faces_road=road_jongno,
        valid_from="1928-10-01",
        enterable=False, confidence="0.88",
        story_count=2, roof_type="giwa_gable", wall_material="timber_plaster",
        replaces_uri=b_mw26,
    )
    counts["landmark_buildings"] = 4

    # 6. Genuine Back-Alley Unidentified Parcels (undocumented even on 1924 서51844 — Stage 6 generalization targets!)
    for pid, plbl, lx, ly, w, d, ori, froad in [
        ("parcel_donui_alley_west", "돈의동 이면 골목 주거 필지 A (고지도 필지 확인·상호 미표기)", -57.0, 48.0, 11.0, 10.0, 347.7, alley_bongik),
        ("parcel_bongik_alley_east", "봉익동·묘동 이면 골목 주거 필지 B (고지도 필지 확인·상호 미표기)", 61.0, 48.0, 10.5, 9.5, 347.7, alley_myodong),
    ]:
        p_uri = _add_building_with_parts(
            g, pid, plbl, blk_uri, space_id,
            lx=lx, ly=ly, w=w, d=d, h=4.5, orient=ori,
            role="unknown_residential_lot", status=HSO.Estimated,
            sources=[map_uris["map_1927_jongno"], map_uris["map_1920s_negeori"]],
            faces_road=froad,
            enterable=False, map_status="map_parcel_evidence_gap",
            confidence="0.65",
            disclosure="고지도 이면 필지 확인·거주자/용도 사료 공백(Stage 6 일반화 대상)",
            archetype_uri=INST["archetype/unidentified_map_parcel"],
        )
        gap_uri = INST[f"gap/{pid}_identity_gap"]
        g.add((gap_uri, RDF.type, HSO.EvidenceGap))
        g.add((gap_uri, RDFS.label, Literal(f"{plbl} 개별 사료 공백", lang="ko")))
        g.add((gap_uri, HSO.locatedIn, p_uri))
        g.add((p_uri, HSO.hasEvidenceGap, gap_uri))
        g.add((gap_uri, HSO.gapCause, Literal("1924 서51844 영업안내도 및 1927 경성시가도 모두 이면 골목 개별 거주자·내부 평면 미표기", lang="ko")))
        counts["alley_gap_parcels"] += 1

    # 7. Horizon Landmarks
    for hid, hlbl, lx, ly, dist_m, vf, vt, map_key in [
        ("changdeokgung_donhwamun", "창덕궁 돈화문 (북측 원경)", -95.0, 540.0, 548.0, "1609-01-01", None, "map_1917_gyeongseong"),
        ("jongmyo_outer_wall", "종묘 외대문·궁장 (동측 원경)", 255.0, 35.0, 257.0, "1395-01-01", None, "map_1927_jongno"),
        ("tapgol_park", "탑골공원 (서측 원경)", -315.0, 72.0, 323.0, "1897-01-01", None, "map_1927_jongno"),
        ("ggc_building_1926", "조선총독부 신청사 (서북 원경)", -1410.0, 560.0, 1517.0, "1926-10-01", "1995-08-15", "map_1930_gyeongseong"),
    ]:
        hu = INST[f"horizon/{hid}"]
        g.add((hu, RDF.type, HSO.HorizonLandmark))
        g.add((hu, RDFS.label, Literal(hlbl, lang="ko")))
        g.add((hu, HSO.spatiallyWithin, gs_uri))
        g.add((hu, HSO.distanceFromCenterM, Literal(str(dist_m), datatype=XSD.decimal)))
        g.add((hu, HSO.renderZone, Literal("horizon_only")))
        g.add((hu, HSO.hasEpistemicStatus, HSO.Confirmed))
        g.add((hu, HSO.confidenceScore, Literal("0.97", datatype=XSD.decimal)))
        g.add((hu, HSO.supportedBy, map_uris[map_key]))
        if vf:
            g.add((hu, HSO.validFrom, Literal(vf, datatype=XSD.date)))
        if vt:
            g.add((hu, HSO.validTo, Literal(vt, datatype=XSD.date)))
        _attach_georef(g, hu, space_id, lx, ly, 0.0, 0.0, 0.0, "horizon_sightline")
        counts["horizon_landmarks"] += 1

    return g, dict(counts)


# ==============================================================================
# LAYER 2: STATS, WEATHER, EVENTS, DISCONTINUITIES & EVIDENCE GAPS KG (ZERO CUTOFFS!)
# ==============================================================================
def _add_stat_obs(
    g: Graph,
    obs_id: str,
    label_ko: str,
    category: str,
    table_id: str,
    year: int,
    value: str,
    unit: str,
    src_uri: URIRef,
    region: str = "경성부",
    subgroup: Optional[str] = None,
    month: Optional[int] = None,
    space_uri: URIRef = INST["space/gyeongseong"],
) -> URIRef:
    u = INST[f"stat/{obs_id}"]
    g.add((u, RDF.type, HSO.StatisticalObservation))
    g.add((u, RDFS.label, Literal(label_ko, lang="ko")))
    g.add((u, HSO.statCategory, Literal(category)))
    g.add((u, HSO.statTableId, Literal(table_id)))
    g.add((u, HSO.statYear, Literal(year, datatype=XSD.integer)))
    if month is not None:
        g.add((u, HSO.statMonth, Literal(month, datatype=XSD.integer)))
    g.add((u, HSO.statRegion, Literal(region)))
    if subgroup:
        g.add((u, HSO.statSubgroup, Literal(subgroup)))
    g.add((u, HSO.statValue, Literal(value, datatype=XSD.decimal)))
    g.add((u, HSO.statUnit, Literal(unit)))
    g.add((u, HSO.locatedIn, space_uri))
    g.add((space_uri, HSO.hasStatisticalObservation, u))
    g.add((u, HSO.supportedBy, src_uri))
    g.add((u, HSO.hasEpistemicStatus, HSO.Confirmed))
    return u


def _ingest_generic_year_table(
    g: Graph,
    ds_id: str,
    raw_dir: Path,
    category: str,
    table_id: str,
    default_unit: str,
    counts: Dict[str, int],
) -> None:
    """Ingest multi-row KOSIS tables (library readers, rail passengers, students, business suspensions)."""
    p, spec = resolve_fact_path(ds_id, raw_dir)
    if not (p and p.exists()):
        return
    src = add_source_record(
        g, INST[f"source/{ds_id}"], HSO.StatisticalSource,
        f"KOSIS 통계 ({ds_id})", spec, archive_id=table_id,
        verification_level="full_text", publish_ok=True,
    )
    with open(p, "r", encoding="utf-8-sig", errors="replace") as f:
        rows = list(csv.reader(f))
    if len(rows) < 2:
        return
    hdr = rows[0]
    # Detect whether row 1 is a sub-header
    has_sub = len(rows) >= 3 and any(re.match(r"^19\d{2}$", c.strip()) for c in hdr) and not any(parse_decimal(c) for c in rows[1][2:6])
    sub_hdr = rows[1] if has_sub else [""] * len(hdr)
    data_rows = rows[2:] if has_sub else rows[1:]
    for r_i, row in enumerate(data_rows, 1):
        if len(row) < 3:
            continue
        label_parts = [c.strip() for c in row[:2] if c.strip()]
        row_lbl = "|".join(label_parts)
        if not row_lbl:
            continue
        for c_i in range(2, min(len(row), len(hdr))):
            yr_m = re.match(r"^(19\d{2})", hdr[c_i].strip())
            if not yr_m:
                continue
            yr = int(yr_m.group(1))
            dec = parse_decimal(row[c_i])
            if dec is None:
                continue
            sub_lbl = sub_hdr[c_i].strip() if c_i < len(sub_hdr) else ""
            sg = f"{row_lbl}|{sub_lbl}".strip("|")
            _add_stat_obs(
                g, f"{ds_id}_{r_i}_{c_i}_{yr}",
                f"{category} {sg} ({yr})", category, table_id,
                yr, dec, default_unit, src,
                region="경성부" if "경성" in row_lbl else "조선",
                subgroup=sg,
            )
            counts["stat_observations"] += 1


def build_stats_events_kg(raw_dir: Path) -> Tuple[Graph, Dict[str, int]]:
    g = make_graph()
    counts = defaultdict(int)
    gs_uri = INST["space/gyeongseong"]

    # 1. KMA 1926 Daily Weather (ALL 365 days)
    wp, wspec = resolve_fact_path("kma_weather_1926", raw_dir)
    if wp and wp.exists():
        w_src = add_source_record(
            g, INST["source/kma_seoul_weather_1926"], HSO.StatisticalSource,
            "기상청 1926년 서울 일별 기상 관측 (지점 108)", wspec,
            year_start=1926, year_end=1926, verification_level="full_text", publish_ok=True,
        )
        with open(wp, "r", encoding="utf-8-sig") as f:
            for row in csv.DictReader(f):
                dt = parse_iso_date(row.get("tm", ""))
                if not dt:
                    continue
                wu = INST[f"weather/seoul_{dt}"]
                g.add((wu, RDF.type, HSO.WeatherObservation))
                g.add((wu, RDFS.label, Literal(f"서울 일별 기상관측 {dt}", lang="ko")))
                g.add((wu, HSO.locatedIn, gs_uri))
                g.add((gs_uri, HSO.hasWeatherObservation, wu))
                g.add((wu, HSO.validFrom, Literal(dt, datatype=XSD.date)))
                g.add((wu, HSO.validTo, Literal(dt, datatype=XSD.date)))
                g.add((wu, HSO.supportedBy, w_src))
                g.add((wu, HSO.hasEpistemicStatus, HSO.Confirmed))
                for col, prop in [
                    ("avgTa", HSO.tempAvgC), ("minTa", HSO.tempMinC), ("maxTa", HSO.tempMaxC),
                    ("sumRn", HSO.precipMm), ("avgTca", HSO.cloudCoverTenths), ("avgWs", HSO.windSpeedMs),
                ]:
                    dec = parse_decimal(row.get(col, ""))
                    if dec is not None:
                        g.add((wu, prop, Literal(dec, datatype=XSD.decimal)))
                counts["weather_days"] += 1

    # 2. NDL Tram Boarding (ALL 20), Vehicles (ALL), Venues (ALL), Tram Ops (ALL)
    ndl_src = INST["source/ndl_1454624_urban_planning_1927"]
    tp, tspec = resolve_fact_path("ndl_tram_boarding_1925", raw_dir)
    if tp and tp.exists():
        add_source_record(
            g, ndl_src, HSO.StatisticalSource,
            "京城都市計画資料調査書 (京城府, 1927)", tspec,
            archive_id="info:ndljp/pid/1454624",
            url="https://dl.ndl.go.jp/pid/1454624",
            year_start=1920, year_end=1927, verification_level="page_image", publish_ok=True,
        )
        with open(tp, "r", encoding="utf-8-sig") as f:
            for row in csv.DictReader(f):
                num = (row.get("번호") or "").strip()
                pt = (row.get("조사 지점") or "").strip()
                dt = parse_iso_date(row.get("조사한 날", ""))
                if not pt:
                    continue
                tu = INST[f"movement/tram_survey_{num}"]
                g.add((tu, RDF.type, HSO.MovementPattern))
                g.add((tu, RDFS.label, Literal(f"전차 승하차 실측: {pt}", lang="ko")))
                g.add((tu, HSO.locatedIn, gs_uri))
                if dt:
                    g.add((tu, HSO.validFrom, Literal(dt, datatype=XSD.date)))
                    g.add((tu, HSO.validTo, Literal(dt, datatype=XSD.date)))
                g.add((tu, HSO.hasEpistemicStatus, HSO.Confirmed))
                g.add((tu, HSO.supportedBy, ndl_src))
                for col, prop in [
                    ("센 시간", HSO.transitHoursCounted), ("지나간 전차(대)", HSO.transitTramsPassed),
                    ("탄 사람", HSO.transitBoarded), ("내린 사람", HSO.transitAlighted),
                    ("타고 지나간 사람", HSO.transitThrough), ("합계", HSO.transitTotal),
                ]:
                    iv = parse_int(row.get(col, ""))
                    if iv is not None:
                        g.add((tu, prop, Literal(iv, datatype=XSD.integer)))
                counts["tram_survey_points"] += 1

    vp, _ = resolve_fact_path("ndl_vehicles_1920_1925", raw_dir)
    if vp and vp.exists():
        with open(vp, "r", encoding="utf-8-sig") as f:
            for row in csv.DictReader(f):
                yr = parse_int(row.get("해", ""))
                if not yr:
                    continue
                for col in ["자동차", "사이드카", "전차", "자전거", "인력거", "객마차", "짐마차", "손수레", "합계"]:
                    dec = parse_decimal(row.get(col, ""))
                    if dec is not None:
                        _add_stat_obs(g, f"ndl_veh_{yr}_{slugify(col)}", f"경성부 차량수 {col} ({yr})", "vehicle", "NDL_1454624_VEHICLES", yr, dec, "대", ndl_src, subgroup=col)
                        counts["stat_observations"] += 1

    ven_p, _ = resolve_fact_path("ndl_venues_1921_1925", raw_dir)
    if ven_p and ven_p.exists():
        with open(ven_p, "r", encoding="utf-8-sig") as f:
            for row in csv.DictReader(f):
                yr = parse_int(row.get("해", ""))
                if not yr:
                    continue
                for col, unit in [
                    ("흥행장 수 연극장", "개소"), ("흥행장 수 활동사진관", "개소"),
                    ("흥행장 수 요세", "개소"), ("흥행장 수 합계", "개소"),
                    ("들어온 사람 연극장", "명"), ("들어온 사람 활동사진관", "명"), ("들어온 사람 합계", "명"),
                ]:
                    dec = parse_decimal(row.get(col, ""))
                    if dec is not None:
                        _add_stat_obs(g, f"ndl_venue_{yr}_{slugify(col)}", f"경성부 {col} ({yr})", "venue", "NDL_1454624_VENUES", yr, dec, unit, ndl_src, subgroup=col)
                        counts["stat_observations"] += 1

    ops_p, _ = resolve_fact_path("ndl_tram_ops_1920_1928", raw_dir)
    if ops_p and ops_p.exists():
        with open(ops_p, "r", encoding="utf-8-sig") as f:
            for row in csv.DictReader(f):
                yr = parse_int(row.get("해", ""))
                half = (row.get("반기") or "").strip()
                if not yr:
                    continue
                for col, unit in [("객차(대)", "대"), ("하루 평균(명)", "명"), ("승차구 인원(명)", "명")]:
                    dec = parse_decimal(row.get(col, ""))
                    if dec is not None:
                        _add_stat_obs(g, f"ndl_tram_ops_{yr}_{slugify(half + '_' + col)}", f"경성전기 전차운수 {yr} {half} {col}", "transit", "NDL_TRAM_OPS", yr, dec, unit, ndl_src, subgroup=f"{half}_{col}")
                        counts["stat_observations"] += 1

    # 3. KOSIS Population & Housing (1921-1930) + Dynamic 1926 DemographicGroup Ratios
    for ds_id in ("kosis_pop_housing_25_30", "kosis_pop_housing_21_24"):
        p, spec = resolve_fact_path(ds_id, raw_dir)
        if not (p and p.exists()):
            continue
        k_src = add_source_record(
            g, INST[f"source/{ds_id}"], HSO.StatisticalSource,
            f"KOSIS 경성부 인구와 주택 ({ds_id})", spec,
            archive_id="CS010001942", verification_level="full_text", publish_ok=True,
        )
        with open(p, "r", encoding="utf-8-sig") as f:
            rows = list(csv.reader(f))
        if len(rows) < 3:
            continue
        years_hdr, sub_hdr = rows[0], rows[1]
        pop_1926: Dict[str, float] = {}
        for row in rows[2:]:
            if len(row) < 3 or "경성" not in row[0]:
                continue
            nat = row[1].strip()
            for idx in range(2, min(len(row), len(years_hdr), len(sub_hdr))):
                yr = parse_int(years_hdr[idx])
                metric = sub_hdr[idx].strip()
                dec = parse_decimal(row[idx])
                if not yr or dec is None:
                    continue
                if "인구수" in metric or "주택수 (" in metric:
                    unit = "명" if "인구" in metric else "호"
                    _add_stat_obs(g, f"kosis_pop_{yr}_{slugify(nat + '_' + metric)}", f"경성부 {nat} {metric} ({yr})", "population", "CS010001942", yr, dec, unit, k_src, subgroup=f"{nat}:{metric}")
                    counts["stat_observations"] += 1
                    if yr == 1926 and "인구수" in metric:
                        pop_1926[nat] = float(dec)
        tot = pop_1926.get("합계", 0.0)
        if tot > 0:
            for nat_key, val_pop in pop_1926.items():
                if nat_key in ("합계", "총계") or val_pop <= 0:
                    continue
                ratio = round(val_pop / tot, 4)
                du = INST[f"demographic/gyeongseong_{slugify(nat_key)}_1926"]
                g.add((du, RDF.type, HSO.DemographicGroup))
                g.add((du, RDFS.label, Literal(f"1926년 경성부 {nat_key} 인구 집단 (KOSIS 실측)", lang="ko")))
                g.add((du, HSO.locatedIn, gs_uri))
                g.add((du, HSO.populationRatio, Literal(str(ratio), datatype=XSD.decimal)))
                g.add((du, HSO.validFrom, Literal("1926-01-01", datatype=XSD.date)))
                g.add((du, HSO.validTo, Literal("1926-12-31", datatype=XSD.date)))
                g.add((du, HSO.supportedBy, k_src))
                g.add((du, HSO.hasEpistemicStatus, HSO.Confirmed))
                counts["demographic_groups"] += 1

    # 4. KOSIS Police-Regulated Businesses (1920-1930 ALL rows) & Wages (1920-1930 ALL rows)
    for ds_id in ("kosis_police_businesses_25_30", "kosis_police_businesses_20_24"):
        p, spec = resolve_fact_path(ds_id, raw_dir)
        if not (p and p.exists()):
            continue
        k_src = add_source_record(g, INST[f"source/{ds_id}"], HSO.StatisticalSource, f"KOSIS 경찰관리 영업소와 종사자 ({ds_id})", spec, archive_id="CS262001942", verification_level="full_text", publish_ok=True)
        with open(p, "r", encoding="utf-8-sig") as f:
            reader = csv.DictReader(f)
            yr_cols = [c for c in (reader.fieldnames or []) if re.match(r"^19\d{2}$", c.strip())]
            for row in reader:
                biz = (row.get("취체대상별") or "").strip()
                nat = (row.get("경찰관리국적별") or "").strip()
                if not biz:
                    continue
                for yc in yr_cols:
                    dec = parse_decimal(row.get(yc, ""))
                    if dec is not None:
                        _add_stat_obs(g, f"kosis_biz_{yc}_{slugify(biz + '_' + nat)}", f"경찰관리 영업소 {biz} [{nat}] ({yc})", "business", "CS262001942", int(yc), dec, "개소", k_src, region="조선", subgroup=f"{biz}|{nat}")
                        counts["stat_observations"] += 1

    for ds_id in ("kosis_wages_25_30", "kosis_wages_20_24"):
        p, spec = resolve_fact_path(ds_id, raw_dir)
        if not (p and p.exists()):
            continue
        k_src = add_source_record(g, INST[f"source/{ds_id}"], HSO.StatisticalSource, f"KOSIS 경성 직업별 임금 ({ds_id})", spec, archive_id="DT_999N_307D2012", verification_level="full_text", publish_ok=True)
        with open(p, "r", encoding="utf-8-sig") as f:
            reader = csv.DictReader(f)
            yr_cols = [c for c in (reader.fieldnames or []) if re.match(r"^19\d{2}$", c.strip())]
            for row in reader:
                if "경성" not in (row.get("지방별(물가)") or ""):
                    continue
                occ = (row.get("직업별3(임금)") or "").strip()
                nat = (row.get("국적별(조,일,중)") or "").strip()
                for yc in yr_cols:
                    dec = parse_decimal(row.get(yc, ""))
                    if dec is not None:
                        _add_stat_obs(g, f"kosis_wage_{yc}_{slugify(occ + '_' + nat)}", f"경성 일당 임금 {occ} [{nat}] ({yc})", "wage", "DT_999N_307D2012", int(yc), dec, "원", k_src, region="경성부", subgroup=f"{occ}|{nat}")
                        counts["stat_observations"] += 1

    # 5. KOSIS Rice Prices (1920-1930), Library Readers (1920-1930), Rail Passengers, Students, Suspensions
    for ds_id in ("kosis_rice_prices_25_30", "kosis_rice_prices_20_24"):
        rp, rspec = resolve_fact_path(ds_id, raw_dir)
        if not (rp and rp.exists()):
            continue
        r_src = add_source_record(g, INST[f"source/{ds_id}"], HSO.StatisticalSource, f"KOSIS 월별 정미시세 ({ds_id})", rspec, archive_id="DT_999N_182035", verification_level="full_text", publish_ok=True)
        with open(rp, "r", encoding="utf-8-sig") as f:
            rows = list(csv.reader(f))
        if len(rows) >= 3:
            ym_hdr, grade_hdr = rows[0], rows[1]
            for row in rows[2:]:
                city = (row[0] or "").strip()
                if "경성" not in city and "평균" not in city:
                    continue
                for idx in range(1, min(len(row), len(ym_hdr), len(grade_hdr))):
                    if grade_hdr[idx].strip() != "중":
                        continue
                    m = re.match(r"^(\d{4})\.(\d{2})$", ym_hdr[idx].strip())
                    dec = parse_decimal(row[idx])
                    if m and dec is not None:
                        yr, mo = int(m.group(1)), int(m.group(2))
                        _add_stat_obs(g, f"kosis_rice_{yr}_{mo:02d}_{slugify(city)}", f"{city} 정미시세(중품) {yr}-{mo:02d}", "price", "DT_999N_182035", yr, dec, "원", r_src, region=city, subgroup="정미_중품", month=mo)
                        counts["stat_observations"] += 1

    for ds_id, cat, tbl, unit in [
        ("kosis_library_readers_25_30", "library", "DT_999N_052I1020", "명"),
        ("kosis_library_readers_20_24", "library", "DT_999N_052I1020", "명"),
        ("kosis_rail_passengers_25_30", "transit", "DT_999N_207E1024", "명"),
        ("kosis_rail_passengers_23_24", "transit", "DT_999N_207E1024", "명"),
        ("kosis_students_japan_25_30", "education", "DT_999N_548I1012", "명"),
        ("kosis_students_japan_20_24", "education", "DT_999N_548I1012", "명"),
        ("kosis_business_suspensions_27_30", "business_regulation", "CS263001942", "건"),
    ]:
        _ingest_generic_year_table(g, ds_id, raw_dir, cat, tbl, unit, counts)

    # ALL Gyeongseong / urban-relevant 1926 rows from 통계.csv (ZERO 450 cutoff!)
    sp26, sspec26 = resolve_fact_path("kosis_stats_1926_all", raw_dir)
    if sp26 and sp26.exists():
        s26_src = add_source_record(g, INST["source/kosis_stats_1926_all"], HSO.StatisticalSource, "KOSIS 1926년 조선총독부 통계연보 통합표", sspec26, year_start=1926, year_end=1926, verification_level="full_text", publish_ok=True)
        wanted_tables = ("전기", "전등", "수도", "소매물가", "도매물가", "경찰", "극장", "흥행", "신문", "도서관", "음식", "인구", "주택", "전차", "철도", "우편", "전화", "임금", "학교", "병원", "의사")
        with open(sp26, "r", encoding="utf-8-sig") as f:
            for idx, row in enumerate(csv.DictReader(f), 1):
                tbl = (row.get("표") or "").strip()
                what = (row.get("무엇(가로줄 이름)") or "").strip()
                item = (row.get("항목(세로줄 이름)") or "").strip()
                val = parse_decimal(row.get("값", ""))
                unit = (row.get("단위") or "").strip() or "건"
                if val is None:
                    continue
                if any(k in tbl for k in wanted_tables) and any(r in what for r in ("경성", "경기도", "합계", "총계", "전국")):
                    cat = "electricity" if ("전기" in tbl or "전등" in tbl) else ("price" if "물가" in tbl else "municipal_1926")
                    _add_stat_obs(g, f"kosis1926_{idx}", f"1926 {tbl}: {what} ({item})", cat, slugify(tbl, "tbl"), 1926, val, unit, s26_src, region="경성부" if "경성" in what else "조선", subgroup=f"{what}|{item}")
                    counts["stat_observations"] += 1

    # 6. Primary Events (ALL relevant Gyeongseong/Jongno/urban/cultural/economic/legal records — ZERO 220 cutoff!)
    event_keywords = (
        "경성", "京城", "서울", "단성사", "團成社", "종로", "鍾路", "아리랑", "개벽", "開闢",
        "전차", "電車", "총독부", "낙성식", "라디오", "방송", "버스", "자동차", "검열", "활동사진",
        "명월관", "明月館", "서점", "서관", "야시장", "만세", "순종", "국장", "가갸날",
        "전당포", "설렁탕", "도로", "파출소", "경성전기", "전등", "동양염직", "열빈루", "인쇄", "은행", "화재", "극장", "영화", "신문", "잡지", "도서관",
    )
    for ds_id, date_col, text_col, id_col in [
        ("events_36years_1926", "날짜", "한글 읽기", "자료 번호"),
        ("timeline_1926", "날짜", "한글 읽기", "자료 번호"),
        ("docs_prosecution_1926", "날짜", "제목 한글 읽기", "자료 번호"),
    ]:
        ep, espec = resolve_fact_path(ds_id, raw_dir)
        if not (ep and ep.exists()):
            continue
        ev_src = add_source_record(g, INST[f"source/{ds_id}"], HSO.HistoricalSource, f"1차 원천 연표·사건 기록 ({ds_id})", espec, year_start=1926, year_end=1926, verification_level="full_text", publish_ok=True)
        with open(ep, "r", encoding="utf-8-sig") as f:
            for idx, row in enumerate(csv.DictReader(f), 1):
                for fc in espec.forbidden_columns:
                    row.pop(fc, None)
                txt = (row.get(text_col) or "").strip()
                if not txt or not any(k in txt for k in event_keywords):
                    continue
                iso = parse_iso_date(row.get(date_col, ""))
                aid = (row.get(id_col) or f"{ds_id}_{idx}").strip()
                eu = INST[f"event/{ds_id}_{slugify(aid)}"]
                g.add((eu, RDF.type, HSO.HistoricalEvent))
                g.add((eu, RDFS.label, Literal(txt[:180], lang="ko")))
                if iso:
                    g.add((eu, HSO.validFrom, Literal(iso, datatype=XSD.date)))
                    g.add((eu, HSO.validTo, Literal(iso, datatype=XSD.date)))
                g.add((eu, HSO.locatedIn, gs_uri))
                g.add((eu, HSO.supportedBy, ev_src))
                g.add((eu, HSO.hasEpistemicStatus, HSO.Confirmed))
                if aid:
                    g.add((eu, HSO.archiveId, Literal(aid)))
                if "활동사진" in txt and "검열" in txt:
                    g.add((eu, HSO.isDiscontinuityEvent, Literal(True, datatype=XSD.boolean)))
                    g.add((eu, HSO.discontinuityDomain, Literal("film_censorship")))
                elif ("개벽" in txt or "開闢" in txt) and ("금지" in txt or "폐간" in txt or "정간" in txt):
                    g.add((eu, HSO.isDiscontinuityEvent, Literal(True, datatype=XSD.boolean)))
                    g.add((eu, HSO.discontinuityDomain, Literal("magazine_gaebyeok")))
                elif "총독부" in txt and "낙성" in txt:
                    g.add((eu, HSO.isDiscontinuityEvent, Literal(True, datatype=XSD.boolean)))
                    g.add((eu, HSO.discontinuityDomain, Literal("horizon_ggc")))
                counts["historical_events"] += 1

    # Structural Discontinuity Anchor Events & Regulatory Rules
    for did, dlbl, ddate, ddom, dsrc in [
        ("disc_1899_tram_opening", "한성전기 종로 전차 개통", "1899-05-17", "transit", ndl_src),
        ("disc_1921_left_traffic_rule", "조선총독부 도로취체규칙 좌측통행 시행", "1921-01-01", "traffic_rule", ndl_src),
        ("disc_1926_08_film_censorship", "활동사진 필름 검열규칙 시행 (총독부령)", "1926-08-01", "film_censorship", INST["source/timeline_1926"]),
        ("disc_1926_08_gaebyeok_ban", "『개벽』 발행금지 처분", "1926-08-01", "magazine_gaebyeok", INST["source/events_36years_1926"]),
        ("disc_1927_02_jodk_radio", "경성방송국(JODK) 정규 라디오 방송 개시", "1927-02-16", "broadcasting", INST["source/timeline_1926"]),
        ("disc_1928_04_city_bus", "경성부영 시내버스 운행 개시", "1928-04-01", "urban_bus", ndl_src),
        ("disc_1928_10_myeongwolgwan_rebuild", "명월관 본점 개축", "1928-10-01", "korean_restaurant", INST["source/map_1930_gyeongseong"]),
        ("disc_1934_10_danseongsa_rebuild", "단성사 3층 철근콘크리트 신축 개관", "1934-10-01", "theater", INST["source/map_1936_daegyeongseong"]),
    ]:
        du = INST[f"event/{did}"]
        g.add((du, RDF.type, HSO.HistoricalEvent))
        g.add((du, RDFS.label, Literal(dlbl, lang="ko")))
        g.add((du, HSO.validFrom, Literal(ddate, datatype=XSD.date)))
        g.add((du, HSO.validTo, Literal(ddate, datatype=XSD.date)))
        g.add((du, HSO.isDiscontinuityEvent, Literal(True, datatype=XSD.boolean)))
        g.add((du, HSO.discontinuityDomain, Literal(ddom)))
        g.add((du, HSO.locatedIn, gs_uri))
        g.add((du, HSO.supportedBy, dsrc))
        g.add((du, HSO.hasEpistemicStatus, HSO.Confirmed))
        counts["discontinuity_events"] += 1

    for rid, rlbl, vf, ddom, rsrc in [
        ("rule_left_traffic_1921", "도로취체규칙 좌측통행 규정", "1921-01-01", "traffic_rule", ndl_src),
        ("rule_film_censorship_1926", "활동사진 필름 검열규칙 (1926-08-01 시행)", "1926-08-01", "film_censorship", INST["source/timeline_1926"]),
    ]:
        ru = INST[f"rule/{rid}"]
        g.add((ru, RDF.type, HSO.RegulatoryRule))
        g.add((ru, RDFS.label, Literal(rlbl, lang="ko")))
        g.add((ru, HSO.validFrom, Literal(vf, datatype=XSD.date)))
        g.add((ru, HSO.discontinuityDomain, Literal(ddom)))
        g.add((ru, HSO.locatedIn, gs_uri))
        g.add((ru, HSO.supportedBy, rsrc))
        g.add((ru, HSO.hasEpistemicStatus, HSO.Confirmed))
        if rid == "rule_left_traffic_1921":
            g.add((ru, HSO.trafficSide, Literal("left")))
        counts["regulatory_rules"] += 1

    # 7. ALL Evidence Gaps (Newspaper gaps + Skydive gaps)
    gp, gspec = resolve_fact_path("newspaper_gaps_20_24", raw_dir)
    if gp and gp.exists():
        g_src = add_source_record(g, INST["source/newspaper_gaps_20_24"], HSO.HistoricalSource, "신문별 상태와 결호 조사표 (1920-1924)", gspec, year_start=1920, year_end=1924, verification_level="full_text", publish_ok=True)
        with open(gp, "r", encoding="utf-8-sig") as f:
            for idx, row in enumerate(csv.DictReader(f), 1):
                paper = (row.get("자료") or "").strip()
                status_txt = (row.get("상태") or "").strip()
                cause = (row.get("까닭과 근거") or "").strip()
                if not paper or ("결호" not in status_txt and "정간" not in status_txt and not cause):
                    continue
                gu = INST[f"gap/newspaper_gap_{idx}_{slugify(paper)}"]
                g.add((gu, RDF.type, HSO.EvidenceGap))
                g.add((gu, RDFS.label, Literal(f"{paper} 결호/정간 공백 ({row.get('연도', '')})", lang="ko")))
                g.add((gu, HSO.gapCause, Literal(cause or status_txt, lang="ko")))
                if (vf := parse_iso_date(row.get("시작일", ""))):
                    g.add((gu, HSO.validFrom, Literal(vf, datatype=XSD.date)))
                if (vt := parse_iso_date(row.get("끝일", ""))):
                    g.add((gu, HSO.validTo, Literal(vt, datatype=XSD.date)))
                if (mn := parse_int(row.get("그중 자료에 없는 호", ""))) is not None:
                    g.add((gu, HSO.gapMissingIssues, Literal(mn, datatype=XSD.integer)))
                g.add((gu, HSO.supportedBy, g_src))
                counts["evidence_gaps"] += 1

    for sk_id in ("skydive_gaps_25_30", "skydive_gaps_20_24"):
        sp, sspec = resolve_fact_path(sk_id, raw_dir)
        if not (sp and sp.exists()):
            continue
        sk_src = add_source_record(g, INST[f"source/{sk_id}"], HSO.HistoricalSource, f"원천 아카이브 연도별 확인과 공백 현황 ({sk_id})", sspec, verification_level="full_text", publish_ok=True)
        with open(sp, "r", encoding="utf-8-sig") as f:
            for idx, row in enumerate(csv.DictReader(f), 1):
                yr = (row.get("연도") or "").strip()
                gap_txt = (row.get("해당 연도의 공백·주의점") or "").strip()
                all_gap = (row.get("전 연도에 걸쳐 미확인") or "").strip()
                if not yr or not (gap_txt or all_gap):
                    continue
                gu = INST[f"gap/{sk_id}_{yr}_{idx}"]
                g.add((gu, RDF.type, HSO.EvidenceGap))
                g.add((gu, RDFS.label, Literal(f"{yr}년 원천 사료 공백 현황", lang="ko")))
                g.add((gu, HSO.gapCause, Literal(f"{gap_txt} | 전연도 미확인: {all_gap}".strip(" |"), lang="ko")))
                if re.match(r"^\d{4}$", yr):
                    g.add((gu, HSO.validFrom, Literal(f"{yr}-01-01", datatype=XSD.date)))
                    g.add((gu, HSO.validTo, Literal(f"{yr}-12-31", datatype=XSD.date)))
                g.add((gu, HSO.supportedBy, sk_src))
                counts["evidence_gaps"] += 1

    return g, dict(counts)


# ==============================================================================
# LAYER 3: COMPLETE ARCHIVE EVIDENCE KG (ZERO ARBITRARY CUTOFFS!)
# ==============================================================================
def build_archive_evidence_kg(raw_dir: Path) -> Tuple[Graph, Dict[str, int]]:
    g = make_graph()
    counts = defaultdict(int)

    # 1. ALL 293 Verified Primary Sources (objective bibliographic cols ONLY)
    for ds_id in ("verified_primary_25_30", "verified_primary_20_24"):
        p, spec = resolve_fact_path(ds_id, raw_dir)
        if not (p and p.exists()):
            continue
        with open(p, "r", encoding="utf-8-sig") as f:
            for idx, row in enumerate(csv.DictReader(f), 1):
                for fc in spec.forbidden_columns:
                    row.pop(fc, None)
                title = (row.get("제목") or "").strip()
                if not title:
                    continue
                kind = (row.get("종류") or "").strip()
                media = (row.get("자료명") or "").strip()
                pub_dt = parse_iso_date(row.get("발행일", ""))
                yr = parse_int(row.get("연도", ""))
                inst = (row.get("제공기관") or "").strip() or spec.institution
                url = (row.get("원문주소") or "").strip()
                lvl = (row.get("확인수준") or "").strip()
                topic = (row.get("주제") or "").strip()
                lic = parse_license(row.get("이용조건", ""), default=HSO.CheckRequired)
                sha = (row.get("sha256") or "").strip()
                page_ref = (row.get("면·쪽") or "").strip()
                lim = (row.get("한계") or "").strip()

                rdf_t = (
                    HSO.NewspaperSource if "신문" in kind else
                    HSO.PhotoSource if "사진" in kind else
                    HSO.MapSource if "지도" in kind else
                    HSO.LiterarySource if "잡지" in kind or "책" in kind else
                    HSO.ArtifactSource if "유물" in kind or "주보" in kind else
                    HSO.HistoricalSource
                )
                dsem = HSO.CaptureOrEventDate if pub_dt and ("신문" in kind or "사진" in kind) else HSO.PublicationDate
                if "미상" in lim:
                    dsem = HSO.UnknownPlaceholderRange
                vlevel = "page_image" if "지면" in lvl or "사진" in lvl else ("full_text" if "전문" in lvl else "metadata_only")

                su = INST[f"verified/{ds_id}_{idx}_{slugify(title)}"]
                lbl = f"[{media}] {title}" if media else title
                add_source_record(
                    g, su, rdf_t, lbl[:200], spec,
                    policy=lic, date_sem=dsem, institution=inst,
                    url=url, year_start=yr, year_end=yr, issue_date=pub_dt,
                    topic=topic, sha256=sha or None, verification_level=vlevel,
                    page_ref=page_ref or None, note=lim or None,
                )
                counts["verified_primary_sources"] += 1

    # 2. ALL 53,628 Magazine Index Rows -> Aggregated Publication Runs
    mp, mspec = resolve_fact_path("magazine_article_index", raw_dir)
    if mp and mp.exists():
        mag_src = add_source_record(g, INST["source/magazine_article_index"], HSO.LiterarySource, "국사편찬위원회 근현대잡지 기사목록 (53,628건 발행이력 집계)", mspec, verification_level="metadata_only", publish_ok=False)
        mag_dates: Dict[str, List[str]] = defaultdict(list)
        with open(mp, "r", encoding="utf-8-sig", errors="replace") as f:
            for row in csv.DictReader(f):
                desc = (row.get("설명") or "").strip()
                m = re.match(r"^([^\s(]+).*?\((\d{4}-\d{2}-\d{2}|\d{4}-\d{2}|\d{4})\)", desc)
                if m:
                    iso = parse_iso_date(m.group(2))
                    if iso:
                        mag_dates[m.group(1)].append(iso)
        for mname, dlist in sorted(mag_dates.items()):
            uniq = sorted(set(dlist))
            if len(uniq) < 2:
                continue
            runs: List[Tuple[str, str]] = []
            run_start, prev = uniq[0], uniq[0]
            for cur in uniq[1:]:
                gap_months = (int(cur[:4]) - int(prev[:4])) * 12 + (int(cur[5:7]) - int(prev[5:7]))
                if gap_months >= 24:
                    runs.append((run_start, prev))
                    run_start = cur
                prev = cur
            runs.append((run_start, prev))
            for r_idx, (r_vf, r_vt) in enumerate(runs, 1):
                suffix = f"_run{r_idx}" if len(runs) > 1 else ""
                pu = INST[f"publication/mag_{slugify(mname)}{suffix}"]
                g.add((pu, RDF.type, HSO.Publication))
                g.add((pu, RDFS.label, Literal(f"잡지 『{mname}』" + (f" (제{r_idx}기)" if len(runs) > 1 else ""), lang="ko")))
                g.add((pu, HSO.validFrom, Literal(r_vf, datatype=XSD.date)))
                g.add((pu, HSO.validTo, Literal(r_vt, datatype=XSD.date)))
                g.add((pu, HSO.hasPublicationStatus, HSO.StatusDiscontinued if r_idx < len(runs) else HSO.StatusPublished))
                g.add((pu, HSO.allowedInBuildingRole, Literal("bookstore,hanok_intellectual,theater")))
                g.add((pu, HSO.supportedBy, mag_src))
                g.add((pu, HSO.hasEpistemicStatus, HSO.Confirmed))
                g.add((pu, HSO.confidenceScore, Literal("0.95", datatype=XSD.decimal)))
                counts["magazine_publications"] += 1

    # 3. ALL 105 e뮤지엄 Print Artifacts Metadata (KOGL1 vs KOGL4 vs PII)
    ep_dir, espec = resolve_fact_path("emuseum_print_dir", raw_dir)
    if ep_dir and ep_dir.is_dir():
        for fn in sorted(os.listdir(ep_dir)):
            if not fn.lower().endswith((".jpg", ".jpeg", ".png")):
                continue
            stem = Path(unicodedata.normalize("NFC", fn)).stem
            is_kogl1 = "한구" in stem
            pol = HSO.KOGL1 if is_kogl1 else HSO.KOGL4
            has_pii = ("어린이" in stem and "7권" in stem and "70쪽" in stem)
            dt = parse_iso_date(stem[:10])
            yr = int(dt[:4]) if dt else (int(m.group(1)) if (m := re.search(r"(19\d{2})", stem)) else None)
            add_source_record(
                g, INST[f"emuseum_print/{slugify(stem)}"], HSO.ArtifactSource,
                f"e뮤지엄 인쇄물: {stem}", espec,
                policy=pol, date_sem=HSO.PublicationDate,
                year_start=yr, year_end=yr, issue_date=dt,
                verification_level="metadata_only",
                publish_ok=(is_kogl1 and not has_pii), pii=has_pii,
                note="실명·아동 얼굴 노출(공개 금지)" if has_pii else ("KOGL-4 변경금지(직접 가공 금지)" if not is_kogl1 else None),
            )
            counts["emuseum_print_meta"] += 1

    # 4. ALL 416 Maps & ALL 1910-1935 Photos from 01_서울역사아카이브_사진과지도.csv (ZERO 250 CUTOFF!)
    #    Includes 서51844 (1924 최신색인부영업안내) & 서54699 (1927 점포위치게재최신색인부영업안내) as MapSource!
    p_sha, spec_sha = resolve_fact_path("seoul_archive_photos_maps", raw_dir)
    if p_sha and p_sha.exists():
        with open(p_sha, "r", encoding="utf-8-sig", errors="replace") as f:
            for idx, row in enumerate(csv.DictReader(f), 1):
                title = (row.get("제목") or "").strip()
                kind = (row.get("자료종류") or "").strip()
                if not title:
                    continue
                ys = parse_int(row.get("시작연도", ""))
                ye = parse_int(row.get("끝연도", ""))
                is_map = ("지도" in kind or "지도" in title or "시가도" in title or "안내도" in title)
                # Keep 100% of ALL maps (all 416+) AND 100% of 1910-1935 photos!
                if not is_map and ys is not None and not (1910 <= ys <= 1935):
                    continue
                aid = (row.get("원번호") or f"sha_{idx}").strip()
                url = (row.get("원문주소") or "").strip()
                img = (row.get("이미지주소") or "").strip()
                note_col = (row.get("비고") or "").strip()
                dsem = parse_date_semantics(row.get("연도근거", ""), kind=kind, default=HSO.PublicationDate)
                pol = parse_license(row.get("이용조건", ""), default=HSO.KOGL1)
                rdf_t = HSO.MapSource if is_map else HSO.PhotoSource
                vlevel = "unparsed_remote_image" if (is_map and img.startswith("http")) else "metadata_only"
                su = INST[f"{'archive_map' if is_map else 'archive_photo'}/{slugify(aid)}"]
                add_source_record(
                    g, su, rdf_t, title[:180], spec_sha,
                    policy=pol, date_sem=dsem, archive_id=aid,
                    url=url, image_url=img, year_start=ys, year_end=ye,
                    topic=(row.get("분야") or "").strip() or None,
                    verification_level=vlevel, note=note_col or None,
                )
                counts["archive_maps_all" if is_map else "archive_photos_1910_1935"] += 1

    # ALL 232 rows of 1926 Photo Captions
    p_cap, spec_cap = resolve_fact_path("photo_captions_1926", raw_dir)
    if p_cap and p_cap.exists():
        with open(p_cap, "r", encoding="utf-8-sig", errors="replace") as f:
            for idx, row in enumerate(csv.DictReader(f), 1):
                title = (row.get("제목") or "").strip()
                if not title:
                    continue
                aid = (row.get("자료 번호") or f"cap26_{idx}").strip()
                add_source_record(
                    g, INST[f"photo_1926/{slugify(aid)}"], HSO.PhotoSource, title[:180], spec_cap,
                    policy=HSO.KOGL1, date_sem=HSO.PublicationDate, archive_id=aid,
                    url=(row.get("보는 곳") or "").strip(), image_url=(row.get("작은 그림 주소") or "").strip(),
                    year_start=1926, year_end=1926, verification_level="metadata_only",
                )
                counts["photo_captions_1926"] += 1

    # 5. ALL 1,862 Seoul Museum of History Artifacts + ALL 256 e뮤지엄 1926 Artifacts (ZERO CUTOFF!)
    #    Map artifacts like 서울역사051844 (경성시가지도) are explicitly typed as BOTH MapSource & ArtifactSource!
    p_sm, spec_sm = resolve_fact_path("seoul_museum_artifacts", raw_dir)
    if p_sm and p_sm.exists():
        with open(p_sm, "r", encoding="utf-8-sig", errors="replace") as f:
            for idx, row in enumerate(csv.DictReader(f), 1):
                title = (row.get("제목") or "").strip()
                desc = (row.get("설명") or "").strip()
                if not title:
                    continue
                aid = (row.get("원번호") or f"sm_{idx}").strip()
                ys = parse_int(row.get("시작연도", ""))
                ye = parse_int(row.get("끝연도", ""))
                pol = parse_license(row.get("이용조건", ""), default=HSO.KOGL1)
                dsem = parse_date_semantics(row.get("연도근거", ""), default=HSO.UnknownPlaceholderRange)
                img = (row.get("이미지주소") or "").strip()
                is_map = ("지도" in title or "시가도" in title or "지적도" in title or "안내도" in title)
                rdf_t = HSO.MapSource if is_map else HSO.ArtifactSource
                vlevel = "unparsed_remote_image" if (is_map and img.startswith("http")) else "metadata_only"
                su = INST[f"museum_artifact/{slugify(aid + '_' + str(idx))}"]
                add_source_record(
                    g, su, rdf_t, title[:180], spec_sm,
                    policy=pol, date_sem=dsem, archive_id=aid[:100],
                    url=(row.get("원문주소") or "").strip(), image_url=img,
                    year_start=ys, year_end=ye, topic=(row.get("분야") or "").strip() or None,
                    verification_level=vlevel,
                    note=desc[:180] if is_map else None,
                )
                if is_map:
                    g.add((su, RDF.type, HSO.ArtifactSource))
                    counts["museum_map_artifacts"] += 1
                counts["seoul_museum_artifacts_all"] += 1

    p_em, spec_em = resolve_fact_path("emuseum_artifacts_1926", raw_dir)
    if p_em and p_em.exists():
        with open(p_em, "r", encoding="utf-8-sig", errors="replace") as f:
            for idx, row in enumerate(csv.DictReader(f), 1):
                title = (row.get("이름") or "").strip()
                if not title:
                    continue
                aid = (row.get("링크 또는 번호") or f"em26_{idx}").strip()
                add_source_record(
                    g, INST[f"emuseum_1926/{idx}_{slugify(title)}"], HSO.ArtifactSource, title[:180], spec_em,
                    policy=HSO.CC_BY_NC_Internal, date_sem=HSO.PublicationDate,
                    archive_id=aid[:100], url=aid if aid.startswith("http") else None,
                    institution=(row.get("박물관") or "").strip() or spec_em.institution,
                    year_start=1926, year_end=1926, verification_level="metadata_only",
                )
                counts["emuseum_artifacts_1926_all"] += 1

    # 6. ALL Skydive Colophon/Map Ads (1929 경성안내도), Raw Provenance & Expo Plates
    p_ads, spec_ads = resolve_fact_path("skydive_map_colophon_ads_26_29", raw_dir)
    if p_ads and p_ads.exists():
        with open(p_ads, "r", encoding="utf-8-sig") as f:
            for idx, row in enumerate(csv.DictReader(f), 1):
                item = (row.get("항목") or "").strip()
                mname = (row.get("지도·도면") or "").strip()
                raw_read = (row.get("원문 판독 부분") or "").strip()
                yr = parse_int(row.get("자료 연도", ""))
                if not item:
                    continue
                su = INST[f"skydive_map_ad/{idx}_{slugify(mname + '_' + item)}"]
                add_source_record(
                    g, su, HSO.MapSource, f"[{yr} {mname}] {item}: {raw_read[:100]}", spec_ads,
                    policy=HSO.KOGL1, date_sem=HSO.PublicationDate,
                    archive_id=(row.get("원자료 파일명") or "").strip() or None,
                    url=(row.get("개별 원문 주소") or "").strip(),
                    year_start=yr, year_end=yr, verification_level="visual_transcribed",
                    note=(row.get("적용 한계") or "").strip() or None,
                )
                counts["skydive_map_colophon_ads"] += 1

    for sk_s in ("skydive_sources_25_30", "skydive_sources_20_24", "skydive_expo_plates_1930"):
        ps, ss = resolve_fact_path(sk_s, raw_dir)
        if not (ps and ps.exists()):
            continue
        with open(ps, "r", encoding="utf-8-sig") as f:
            for idx, row in enumerate(csv.DictReader(f), 1):
                title = (row.get("자료명") or row.get("표제") or "").strip()
                if not title:
                    continue
                yr = parse_int(row.get("분류 연도") or row.get("연도") or "1930")
                add_source_record(
                    g, INST[f"skydive_src/{sk_s}_{idx}"], HSO.HistoricalSource, title[:180], ss,
                    year_start=yr, year_end=yr, verification_level="page_image",
                )
                counts["skydive_source_records"] += 1

    # 7. ALL Heritage Buildings (1,359) & ALL Encyclopedia Index Entries (2,247) — ZERO CUTOFF!
    hp, hspec = resolve_fact_path("heritage_buildings", raw_dir)
    if hp and hp.exists():
        with open(hp, "r", encoding="utf-8-sig", errors="replace") as f:
            for idx, row in enumerate(csv.DictReader(f), 1):
                title = (row.get("제목") or "").strip()
                if not title:
                    continue
                aid = (row.get("원번호") or f"cha_{idx}").strip()
                ys = parse_int(row.get("시작연도", ""))
                ye = parse_int(row.get("끝연도", ""))
                add_source_record(
                    g, INST[f"heritage/{slugify(aid + '_' + str(idx))}"], HSO.HistoricalSource, title[:180], hspec,
                    policy=HSO.KOGL1, date_sem=parse_date_semantics(row.get("연도근거", ""), default=HSO.SurveyReferenceDate),
                    archive_id=aid, url=(row.get("원문주소") or "").strip(),
                    year_start=ys, year_end=ye, topic=(row.get("분야") or "").strip() or None,
                    verification_level="metadata_only",
                )
                counts["heritage_all"] += 1

    ep_enc, enc_spec = resolve_fact_path("encykorea_index", raw_dir)
    if ep_enc and ep_enc.exists():
        with open(ep_enc, "r", encoding="utf-8-sig", errors="replace") as f:
            for idx, row in enumerate(csv.DictReader(f), 1):
                title = (row.get("제목") or "").strip()
                if not title:
                    continue
                aid = (row.get("원번호") or f"enc_{idx}").strip()
                add_source_record(
                    g, INST[f"encykorea/{slugify(aid)}"], HSO.HistoricalSource, title[:180], enc_spec,
                    policy=HSO.CheckRequired, date_sem=HSO.UnknownPlaceholderRange,
                    archive_id=aid, url=(row.get("원문주소") or "").strip(),
                    year_start=parse_int(row.get("시작연도", "")), year_end=parse_int(row.get("끝연도", "")),
                    topic=(row.get("분야") or "").strip() or None, verification_level="metadata_only",
                    publish_ok=False,
                )
                counts["encykorea_index_all"] += 1

    # 8. ALL Seoul/Gyeongseong NMK Glass Plates (1,526 rows — ZERO 80 CUTOFF!)
    gp3, gspec3 = resolve_fact_path("nmk_glass_plates", raw_dir)
    if gp3 and gp3.exists():
        with open(gp3, "r", encoding="utf-8-sig", errors="replace") as f:
            for idx, row in enumerate(csv.DictReader(f), 1):
                title = (row.get("제목") or "").strip()
                reg = (row.get("지역") or "").strip()
                if not title or not any(k in f"{reg} {title}" for k in ("서울", "경성", "京城", "종로", "鍾路")):
                    continue
                aid = (row.get("원번호") or f"nmk_{idx}").strip()
                add_source_record(
                    g, INST[f"glass_plate/{slugify(aid)}"], HSO.PhotoSource, title[:180], gspec3,
                    policy=HSO.KOGL1, date_sem=HSO.UnknownPlaceholderRange,
                    archive_id=aid, url=(row.get("원문주소") or "").strip(), image_url=(row.get("이미지주소") or "").strip(),
                    year_start=1910, year_end=1945, topic=(row.get("분야") or "").strip() or None,
                    verification_level="metadata_only",
                    note="국립중앙박물관 유리건판 1910-1945 임시 범위(단독 연도 확정 불가)",
                )
                counts["nmk_glass_plates_seoul_all"] += 1

    # 9. National Library Book Catalog (ALL 1920-1927 Seoul/Korean books + ALL Jongno/서51844 printer/bookstore books!)
    printer_shop_kw = ("永昌", "영창", "興文堂", "흥문당", "中央印刷", "중앙인쇄", "中央書林", "중앙서림", "大東書林", "대동서림", "廣大印刷", "광대인쇄", "博文", "박문", "匯東", "회동", "漢城圖書", "朝鮮圖書", "道誠堂", "도성당")
    bp, bspec = resolve_fact_path("nl_book_catalog", raw_dir)
    if bp and bp.exists():
        with open(bp, "r", encoding="utf-8-sig", errors="replace") as f:
            for idx, row in enumerate(csv.DictReader(f), 1):
                ys = parse_int(row.get("시작연도", ""))
                reg = (row.get("지역") or "").strip()
                title = (row.get("제목") or "").strip()
                maker = (row.get("만든이") or "").strip()
                blob = f"{reg} {title} {maker}"
                if not title:
                    continue
                is_shop_printer = any(k in blob for k in printer_shop_kw)
                is_1924_27_seoul = (ys in (1924, 1925, 1926, 1927)) and any(k in blob for k in ("京城", "경성", "서울", "鍾路", "종로"))
                if not (is_shop_printer or is_1924_27_seoul):
                    continue
                aid = (row.get("원번호") or f"nlbook_{idx}").strip()
                lbl = f"{title[:140]} ({maker[:40]})" if maker else title[:180]
                add_source_record(
                    g, INST[f"book/{slugify(aid)}"], HSO.LiterarySource, lbl, bspec,
                    policy=HSO.KOGL1, date_sem=HSO.PublicationDate,
                    archive_id=aid, url=(row.get("원문주소") or "").strip(),
                    year_start=ys, year_end=ys, topic=(row.get("분야") or "").strip() or None,
                    verification_level="metadata_only",
                )
                counts["nl_books_seoul_and_printers"] += 1

    # 10. Newspaper Indexes (ALL 단성사, ALL 서51844 shop hits, ALL 1926 7-topic index + Oct 1 window + full 269k headline scan!)
    target_entities_kw = (
        "단성사", "團成社", "단셩사", "아리랑", "종로", "鍾路", "명월관", "明月館",
        "영창서관", "永昌書館", "설렁탕", "선술집", "전당포", "개벽", "開闢", "야시장",
        "정옥양품", "正屋洋品", "복수염물", "福壽染物", "오성자동차", "五星自動車",
        "경강자동차", "京江自動車", "종로금융조합", "鍾路金融組合", "중앙서림", "中央書林",
        "팔진옥", "八珍屋", "경성석검", "京城石鹼", "흥문당", "興文堂", "서흥상점", "瑞興商店",
        "광대인쇄", "廣大印刷", "도성당", "道誠堂", "삼산화점", "三山靴店", "열빈루", "悅賓樓",
        "한성양화", "漢城洋靴", "가신양화", "加信洋靴", "진흥상점", "鎭興商店", "용산자동차", "龍山自動車",
        "대동서림", "大東書林", "동양염직", "東洋染織", "중앙인쇄", "中央印刷", "총독부 낙성", "검열규칙",
    )

    seen_news_ids = set()
    # 10a. Full scan of 269,612 1926 Newspaper Headlines (ZERO 350 cutoff!)
    np26, nspec26 = resolve_fact_path("newspaper_headlines_1926", raw_dir)
    if np26 and np26.exists():
        with open(np26, "r", encoding="utf-8-sig", errors="replace") as f:
            for idx, row in enumerate(csv.DictReader(f), 1):
                title = (row.get("제목") or "").strip()
                sub = (row.get("나머지 제목") or "").strip()
                full_t = f"{title} {sub}".strip()
                if not title or not any(k in full_t for k in target_entities_kw):
                    continue
                aid = (row.get("기사 번호") or f"news26_{idx}").strip()
                if aid in seen_news_ids:
                    continue
                seen_news_ids.add(aid)
                paper = (row.get("신문") or "").strip()
                dt = parse_iso_date(row.get("날짜", ""))
                add_source_record(
                    g, INST[f"news1926/{slugify(aid)}"], HSO.NewspaperSource, f"[{paper}] {full_t[:160]}", nspec26,
                    policy=HSO.KOGL1, date_sem=HSO.CaptureOrEventDate,
                    archive_id=aid, year_start=1926, year_end=1926, issue_date=dt,
                    topic=(row.get("주제") or "").strip() or None,
                    page_ref=(row.get("실린 자리") or "").strip() or None,
                    verification_level="metadata_only",
                )
                counts["newspaper_headlines_1926_matched"] += 1

    # 10b. NL 7-Topic Newspaper Index (1920-1924 & 1925-1930): ALL 단성사 + ALL 서51844 shop hits + ALL 1926 Jongno/bookstore/food/tram
    for ds_id in ("nl_newspaper_index_25_30", "nl_newspaper_index_20_24"):
        nlp, nlspec = resolve_fact_path(ds_id, raw_dir)
        if not (nlp and nlp.exists()):
            continue
        with open(nlp, "r", encoding="utf-8-sig", errors="replace") as f:
            for idx, row in enumerate(csv.DictReader(f), 1):
                topic = (row.get("주제") or "").strip()
                dt_raw = (row.get("발행일") or "").strip()
                paper = (row.get("신문") or "").strip()
                page_ref = (row.get("면단") or "").strip()
                title = (row.get("제목") or "").strip()
                sub = (row.get("부제") or "").strip()
                aid = (row.get("국중자료ID") or f"{ds_id}_{idx}").strip()
                full_t = f"{title} {sub}".strip()
                if not title or aid in seen_news_ids:
                    continue
                is_danseongsa = ("단성사" in topic)
                is_shop_hit = any(k in full_t for k in target_entities_kw)
                is_1926_core = dt_raw.startswith("1926") and any(t in topic for t in ("종로", "책방", "설렁탕", "단성사"))
                if not (is_danseongsa or is_shop_hit or is_1926_core):
                    continue
                seen_news_ids.add(aid)
                dt = parse_iso_date(dt_raw)
                yr = int(dt[:4]) if dt else None
                add_source_record(
                    g, INST[f"nl_index/{slugify(aid)}"], HSO.NewspaperSource, f"[{paper}] {full_t[:160]}", nlspec,
                    policy=HSO.KOGL1, date_sem=HSO.CaptureOrEventDate,
                    archive_id=aid, year_start=yr, year_end=yr, issue_date=dt,
                    topic=topic, page_ref=page_ref, verification_level="metadata_only",
                )
                counts["nl_newspaper_index_matched"] += 1

    return g, dict(counts)


# ==============================================================================
# ZERO-LEAKAGE & 1ST-CLASS RDF AUDIT
# ==============================================================================
def audit_unified_fact_kg(g: Graph, raw_dir: Path) -> Dict[str, Any]:
    blob_count = sum(1 for p in DEPRECATED_BLOB_PROPS for _ in g.triples((None, p, None)))
    leakage_tokens = (
        "04_정리_문서",
        "11_단성사_배치표",
        "12_단성사_건물과_관객_자료",
        "08_팀_사료표",
        "다섯_집_물건_60가지",
        "bonjeong_150m_block",
        "yukuijeon_1790_block",
        "CuratedRuleSource",
    )
    serialized = g.serialize(format="turtle")
    leak_hits = [tok for tok in leakage_tokens if tok in serialized]

    class_counts: Dict[str, int] = {}
    for cls_name in (
        "TargetBlock", "Road", "Alley", "Waterway", "Bridge", "TransitTrack",
        "EnterableBuilding", "ExteriorOnlyBuilding", "HorizonLandmark",
        "Roof", "Wall", "Window", "Entrance", "Signboard", "InteriorSpace",
        "WeatherObservation", "StatisticalObservation", "MovementPattern", "DemographicGroup",
        "HistoricalEvent", "RegulatoryRule", "EvidenceGap", "Publication",
        "MapSource", "PhotoSource", "NewspaperSource", "StatisticalSource", "LiterarySource", "ArtifactSource",
    ):
        class_counts[cls_name] = len(set(g.subjects(RDF.type, HSO[cls_name])))

    # Verify 서51844 (1924) and 서54699 (1927) are genuinely in the KG!
    has_seo51844 = any(str(a) in ("서울역사051844", "27c60294-3065-4188-9f1a-51ad5d90bca8") for _, _, a in g.triples((None, HSO.archiveId, None)))
    has_seo54699 = any(str(a) == "2510544c-42e1-4188-a093-e245328cd76e" for _, _, a in g.triples((None, HSO.archiveId, None)))

    return {
        "total_triples": len(g),
        "deprecated_json_blob_triples": blob_count,
        "leakage_token_hits": leak_hits,
        "zero_leakage_verified": len(leak_hits) == 0,
        "zero_json_blobs_verified": blob_count == 0,
        "has_1924_shop_map_seo51844": has_seo51844,
        "has_1927_shop_map_seo54699": has_seo54699,
        "class_instance_counts": class_counts,
        "replaces_structure_links": len(list(g.triples((None, HSO.replacesStructure, None)))),
        "discontinuity_events_flagged": len(list(g.triples((None, HSO.isDiscontinuityEvent, Literal(True, datatype=XSD.boolean))))),
        "governance_counts": {
            "kogl4_sources": len(list(g.triples((None, HSO.hasLicensePolicy, HSO.KOGL4)))),
            "unknown_date_placeholder_sources": len(list(g.triples((None, HSO.hasDateSemantics, HSO.UnknownPlaceholderRange)))),
            "pii_flagged_sources": len(list(g.triples((None, HSO.exposesRealPersonPII, Literal(True, datatype=XSD.boolean))))),
            "unparsed_remote_maps_remaining": len(list(g.triples((None, HSO.verificationLevel, Literal("unparsed_remote_image"))))),
            "visual_transcribed_sources": len(list(g.triples((None, HSO.verificationLevel, Literal("visual_transcribed"))))),
            "publish_ok_true": len(list(g.triples((None, HSO.publishOk, Literal(True, datatype=XSD.boolean))))),
            "publish_ok_false": len(list(g.triples((None, HSO.publishOk, Literal(False, datatype=XSD.boolean))))),
        },
        "manifest_audit": audit_manifest(raw_dir),
    }


def build_all(raw_dir: Path = DEFAULT_RAW_DIR, output_dir: Path = KG_DIR) -> Dict[str, Any]:
    output_dir.mkdir(parents=True, exist_ok=True)

    for stale in ("canonical_kg.ttl", "unified_kg.ttl", "etl_summary.json"):
        sp = output_dir / stale
        if sp.exists():
            sp.unlink()

    g_spatial, c_spatial = build_spatial_facts_kg(raw_dir)
    g_stats, c_stats = build_stats_events_kg(raw_dir)
    g_archive, c_archive = build_archive_evidence_kg(raw_dir)

    # Merge into Unified Fact KG BEFORE Stage 2 Visual Extraction so SPARQL discovers remote MapSources
    # AND cross-links extracted shops against ALL 1926 newspapers, books, and artifacts!
    g_unified = make_graph()
    for sub_g in (g_spatial, g_stats, g_archive):
        for triple in sub_g:
            g_unified.add(triple)

    # Stage 2: Active Visual Source Discovery + Multimodal Map Extraction (서51844) + Cross-Source Continuity
    vis_report = run_stage2_visual_map_extraction(g_unified, target_year=1926)

    # Sync newly materialized spatial buildings/signboards/gaps back into g_spatial so spatial_facts_kg.ttl is complete
    for s in set(g_unified.subjects(HSO.extractionMethod, Literal("visual_map_transcription"))):
        for t in g_unified.triples((s, None, None)):
            g_spatial.add(t)
        for part in g_unified.objects(s, HSO.hasPart):
            for t in g_unified.triples((part, None, None)):
                g_spatial.add(t)
        for gap in g_unified.objects(s, HSO.hasEvidenceGap):
            for t in g_unified.triples((gap, None, None)):
                g_spatial.add(t)
        for ev in g_unified.objects(s, HSO.relatedEvent):
            for t in g_unified.triples((ev, None, None)):
                g_spatial.add(t)
            for ev_src in g_unified.objects(ev, HSO.supportedBy):
                for t in g_unified.triples((ev_src, None, None)):
                    g_spatial.add(t)
        for src in g_unified.objects(s, HSO.supportedBy):
            for t in g_unified.triples((src, None, None)):
                g_spatial.add(t)

    er_report = resolve_entities_in_graph(g_unified)

    g_spatial.serialize(destination=str(output_dir / "spatial_facts_kg.ttl"), format="turtle")
    g_stats.serialize(destination=str(output_dir / "stats_events_kg.ttl"), format="turtle")
    g_archive.serialize(destination=str(output_dir / "archive_evidence_kg.ttl"), format="turtle")
    g_unified.serialize(destination=str(output_dir / "fact_kg_unified.ttl"), format="turtle")

    audit = audit_unified_fact_kg(g_unified, raw_dir)
    report = {
        "generated_at": datetime.now().isoformat(timespec="seconds"),
        "raw_dir": str(raw_dir),
        "outputs": {
            "spatial_facts_kg": {"path": str(output_dir / "spatial_facts_kg.ttl"), "triples": len(g_spatial), "counts": c_spatial},
            "stats_events_kg": {"path": str(output_dir / "stats_events_kg.ttl"), "triples": len(g_stats), "counts": c_stats},
            "archive_evidence_kg": {"path": str(output_dir / "archive_evidence_kg.ttl"), "triples": len(g_archive), "counts": c_archive},
            "fact_kg_unified": {"path": str(output_dir / "fact_kg_unified.ttl"), "triples": len(g_unified)},
        },
        "stage2_visual_extraction": {
            "unparsed_maps_discovered": vis_report.unparsed_maps_discovered,
            "discovered_map_samples": vis_report.discovered_map_samples[:10],
            "transcriptions_applied": vis_report.transcriptions_applied,
            "buildings_materialized": vis_report.buildings_materialized,
            "buildings_merged_existing": vis_report.buildings_merged_existing,
            "cross_confirmed_1926": vis_report.cross_confirmed_1926,
            "continuity_generalized_1924_to_1926": vis_report.continuity_generalized_1924_to_1926,
            "event_conflicted_1926": vis_report.event_conflicted_1926,
            "archive_cross_links_added": vis_report.archive_cross_links_added,
            "interior_gaps_attached": vis_report.interior_gaps_attached,
        },
        "entity_resolution": {
            "alias_links_added": er_report.alias_links_added,
            "archive_id_merges": er_report.archive_id_merges,
            "same_as_links_added": er_report.same_as_links_added,
            "event_clusters_merged": er_report.event_clusters_merged,
            "homonym_warnings": er_report.homonym_warnings,
        },
        "audit": audit,
    }
    with open(output_dir / "fact_kg_build_report.json", "w", encoding="utf-8") as f:
        json.dump(report, f, ensure_ascii=False, indent=2)
    return report


if __name__ == "__main__":
    rep = build_all()
    print(json.dumps(rep, ensure_ascii=False, indent=2))
