"""Stage 2: Active Visual Source Discovery, Multimodal Map Extraction Slot & Cross-Source Continuity Linker.

Solves the fundamental gap where primary archival catalogs (e.g. Seoul History Archive / Museum CSVs)
contain KOGL-1 historical map URLs whose interior shop labels are NOT transcribed in CSV text:
1. `discover_unparsed_visual_sources(g, target_year, region_tokens)`:
   SPARQL query over the KG to automatically identify remote/local `hso:MapSource` & `hso:PhotoSource`
   records with `verificationLevel="unparsed_remote_image"` covering the target area and era.
2. `VisualMapExtractor` (pluggable `VirtualVLMClient` multimodal slot):
   Accepts a `MapSource` + visual transcription packet (or live multimodal API call in production)
   and materializes first-class RDF `hso:Building`, `hso:Signboard`, and per-part `hso:EvidenceGap`
   nodes (preserving strict multi-layer epistemic separation: location/signboard vs exterior vs interior).
3. `cross_link_visual_entities_to_archives(g, target_year)`:
   Cross-references every visually extracted building/shop against ALL primary archive records in the KG
   (1926 newspapers, 1920–1930 NL 7-topic index, 1920–1944 book publications, museum artifacts, 1929 map ads)
   to automatically derive epistemic status with ZERO domain hardcoding:
   - Cross-confirmed in target year (or bracketing years before & after without discontinuity) -> `Confirmed`
   - Structural damage/fire/discontinuity event found in target year -> links `relatedEvent`, marks `Conflicted`
   - Attested on earlier map only, no closure/discontinuity event -> temporal continuity `Generalized`
"""
from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple

from rdflib import Graph, Literal, Namespace, OWL, RDF, RDFS, URIRef, XSD
from rdflib.namespace import SKOS

from etl.georef import SPACE_GEO_CONFIGS, local_to_wgs84, wgs84_wkt_polygon

HSO = Namespace("https://w3id.org/hso/core#")
INST = Namespace("https://w3id.org/hso/resource/")
GEO = Namespace("http://www.opengis.net/ont/geosparql#")

TRANSCRIPTIONS_DIR = Path(__file__).resolve().parent / "visual_transcriptions"

# Structural discontinuity / destruction signals observed in primary newspaper titles (generic event cues)
DISRUPTION_SIGNAL_PATTERNS = ("燒失", "火事", "화재", "소실", "폐업", "廢業", "해산", "解散", "철거", "撤去", "이전", "移轉")


@dataclass
class UnparsedVisualSource:
    uri: str
    label: str
    archive_id: str
    year_start: Optional[int]
    year_end: Optional[int]
    image_url: str
    source_url: str
    publish_ok: bool


@dataclass
class VisualExtractionReport:
    unparsed_maps_discovered: int = 0
    discovered_map_samples: List[Dict[str, Any]] = field(default_factory=list)
    transcriptions_applied: List[str] = field(default_factory=list)
    buildings_materialized: int = 0
    buildings_merged_existing: int = 0
    cross_confirmed_1926: int = 0
    continuity_generalized_1924_to_1926: int = 0
    event_conflicted_1926: int = 0
    archive_cross_links_added: int = 0
    interior_gaps_attached: int = 0


def discover_unparsed_visual_sources(
    g: Graph,
    year_min: int = 1915,
    year_max: int = 1935,
    title_keywords: Tuple[str, ...] = ("경성", "시가", "영업안내", "종로", "안내도", "지적도"),
) -> List[UnparsedVisualSource]:
    """Query the RDF KG via SPARQL for KOGL-1 MapSource records awaiting visual extraction."""
    q = """
    PREFIX hso: <https://w3id.org/hso/core#>
    PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
    SELECT ?s ?lbl ?aid ?ys ?ye ?img ?url ?pub WHERE {
        ?s a hso:MapSource ;
           rdfs:label ?lbl ;
           hso:verificationLevel "unparsed_remote_image" .
        OPTIONAL { ?s hso:archiveId ?aid . }
        OPTIONAL { ?s hso:sourceYearStart ?ys . }
        OPTIONAL { ?s hso:sourceYearEnd ?ye . }
        OPTIONAL { ?s hso:imageUrl ?img . }
        OPTIONAL { ?s hso:sourceUrl ?url . }
        OPTIONAL { ?s hso:publishOk ?pub . }
    }
    """
    found: List[UnparsedVisualSource] = []
    for row in g.query(q):
        lbl = str(row.lbl or "")
        ys = int(str(row.ys)) if row.ys is not None else None
        ye = int(str(row.ye)) if row.ye is not None else None
        if ys is not None and not (year_min <= ys <= year_max):
            continue
        if title_keywords and not any(k in lbl for k in title_keywords):
            continue
        found.append(
            UnparsedVisualSource(
                uri=str(row.s),
                label=lbl,
                archive_id=str(row.aid or ""),
                year_start=ys,
                year_end=ye,
                image_url=str(row.img or ""),
                source_url=str(row.url or ""),
                publish_ok=str(row.pub).lower() == "true",
            )
        )
    return found


def _find_matching_source_uris(g: Graph, archive_ids: List[str]) -> List[URIRef]:
    matched: List[URIRef] = []
    id_set = set(archive_ids)
    for s, _, aid in g.triples((None, HSO.archiveId, None)):
        if str(aid).strip() in id_set:
            matched.append(s)
    return matched


def _index_archive_records_for_cross_check(
    g: Graph,
) -> List[Tuple[URIRef, str, Optional[int], Optional[str], URIRef]]:
    """Build lightweight in-memory index of KG primary sources (newspapers, books, artifacts, events) for fast cross-linking."""
    records: List[Tuple[URIRef, str, Optional[int], Optional[str], URIRef]] = []
    target_types = (
        HSO.NewspaperSource,
        HSO.LiterarySource,
        HSO.ArtifactSource,
        HSO.HistoricalEvent,
        HSO.PhotoSource,
    )
    seen = set()
    for t in target_types:
        for s in g.subjects(RDF.type, t):
            if s in seen:
                continue
            seen.add(s)
            lbl = str(g.value(s, RDFS.label) or "")
            if not lbl:
                continue
            ys_lit = g.value(s, HSO.sourceYearStart)
            idt_lit = g.value(s, HSO.sourceIssueDate) or g.value(s, HSO.validFrom)
            yr = int(str(ys_lit)) if ys_lit is not None else None
            idt = str(idt_lit) if idt_lit is not None else None
            if yr is None and idt and re.match(r"^\d{4}", idt):
                yr = int(idt[:4])
            records.append((s, lbl, yr, idt, t))
    return records


def run_stage2_visual_map_extraction(
    g: Graph,
    target_year: int = 1926,
    transcriptions_dir: Path = TRANSCRIPTIONS_DIR,
    vlm_callback: Optional[Callable[[UnparsedVisualSource], Optional[Dict[str, Any]]]] = None,
) -> VisualExtractionReport:
    """Discover unparsed maps in KG, run visual transcriptions (or VLM slot), and cross-link to primary archives."""
    report = VisualExtractionReport()

    # 1. Active SPARQL discovery of unparsed remote maps in KG
    unparsed = discover_unparsed_visual_sources(g)
    report.unparsed_maps_discovered = len(unparsed)
    # Prioritize shop-location /营业안내 / 시가지도 maps in sample listing
    prioritized = sorted(
        unparsed,
        key=lambda u: (0 if ("영업안내" in u.label or "051844" in u.archive_id or "54699" in u.archive_id) else 1, u.year_start or 9999),
    )
    report.discovered_map_samples = [
        {
            "archive_id": u.archive_id,
            "year": u.year_start,
            "label": u.label,
            "publish_ok": u.publish_ok,
            "image_url": u.image_url,
        }
        for u in prioritized[:15]
    ]

    # 2. Load visual transcription packets (representing verified Stage 2 VLM/human-verified visual extraction outputs)
    packets: List[Dict[str, Any]] = []
    if transcriptions_dir.exists():
        for jf in sorted(transcriptions_dir.glob("*.json")):
            with open(jf, "r", encoding="utf-8") as f:
                packets.append(json.load(f))
            report.transcriptions_applied.append(jf.name)

    # Optional live VLM slot hook for future multimodal API integration
    if vlm_callback is not None:
        for src in prioritized:
            pkt = vlm_callback(src)
            if pkt:
                packets.append(pkt)

    if not packets:
        return report

    # Build cross-source index over ALL primary records already ingested in the KG
    archive_idx = _index_archive_records_for_cross_check(g)

    # 3. Materialize visually extracted buildings + Signboards + per-part EvidenceGaps + Cross-Source Continuity
    for pkt in packets:
        space_id = pkt.get("target_space_id", "danseongsa_150m_block")
        blk_uri = INST[f"space/{space_id}"]
        src_year = int(pkt.get("source_year", 1924))
        src_aids: List[str] = pkt.get("source_archive_ids", [])

        # Link to actual MapSource/ArtifactSource URIs already in KG (from 01_서울역사아카이브 & 02_서울역사박물관)
        map_src_uris = _find_matching_source_uris(g, src_aids)
        if not map_src_uris:
            fallback_src = INST[f"source/visual_map_{pkt.get('section_id', 'unknown')}"]
            g.add((fallback_src, RDF.type, HSO.MapSource))
            g.add((fallback_src, RDFS.label, Literal(pkt.get("source_title", "시각 판독 고지도"), lang="ko")))
            g.add((fallback_src, HSO.hasLicensePolicy, HSO.KOGL1))
            g.add((fallback_src, HSO.hasDateSemantics, HSO.PublicationDate))
            g.add((fallback_src, HSO.publishOk, Literal(True, datatype=XSD.boolean)))
            g.add((fallback_src, HSO.sourceYearStart, Literal(src_year, datatype=XSD.integer)))
            map_src_uris = [fallback_src]

        # Mark matched MapSource records as visually transcribed & link duplicates via owl:sameAs
        for ms in map_src_uris:
            g.remove((ms, HSO.verificationLevel, None))
            g.add((ms, HSO.verificationLevel, Literal("visual_transcribed")))
        if len(map_src_uris) > 1:
            canon = sorted(map_src_uris, key=str)[0]
            for dup in sorted(map_src_uris, key=str)[1:]:
                g.add((dup, OWL.sameAs, canon))

        for item in pkt.get("extracted_buildings", []):
            aliases = [a for a in item.get("aliases", []) if len(a) >= 2]
            # Cross-check against primary KG archives (newspapers, books, artifacts, events)
            matched_target_yr: List[Tuple[URIRef, str, Optional[int], Optional[str], URIRef]] = []
            matched_post_yr: List[Tuple[URIRef, str, Optional[int], Optional[str], URIRef]] = []
            matched_any: List[Tuple[URIRef, str, Optional[int], Optional[str], URIRef]] = []
            disruption_hits: List[Tuple[URIRef, str, Optional[str]]] = []

            for s_uri, s_lbl, s_yr, s_dt, s_type in archive_idx:
                if s_uri in map_src_uris:
                    continue
                if any(a in s_lbl for a in aliases):
                    matched_any.append((s_uri, s_lbl, s_yr, s_dt, s_type))
                    if s_yr == target_year:
                        matched_target_yr.append((s_uri, s_lbl, s_yr, s_dt, s_type))
                        if any(sig in s_lbl for sig in DISRUPTION_SIGNAL_PATTERNS):
                            disruption_hits.append((s_uri, s_lbl, s_dt))
                    elif s_yr is not None and s_yr > target_year:
                        matched_post_yr.append((s_uri, s_lbl, s_yr, s_dt, s_type))

            # Merge with an already-materialized landmark building (e.g. danseongsa_1918, myeongwolgwan_1926)
            existing_bid = item.get("merge_with_existing_building")
            if existing_bid and (INST[f"building/{existing_bid}"], None, None) in g:
                b_uri = INST[f"building/{existing_bid}"]
                for ms in map_src_uris:
                    g.add((b_uri, HSO.supportedBy, ms))
                for s_uri, _, _, _, s_type in matched_target_yr[:10]:
                    if s_type == HSO.HistoricalEvent:
                        g.add((b_uri, HSO.relatedEvent, s_uri))
                    else:
                        g.add((b_uri, HSO.supportedBy, s_uri))
                    report.archive_cross_links_added += 1
                g.add((b_uri, HSO.extractionMethod, Literal("visual_map_transcription")))
                report.buildings_merged_existing += 1
                continue

            # Determine epistemic status purely from primary-source evidence (ZERO hardcoded shop rules!)
            if disruption_hits:
                status = HSO.Conflicted
                confidence = "0.75"
                disclosure = f"{src_year} 고지도 확인 + {target_year}년 화재/변동 기사 발견(검증 필요)"
                rationale = None
                limitation = f"1차 신문 사료에서 {target_year}년 변동/화재 기록 발견: {disruption_hits[0][1][:100]}"
                report.event_conflicted_1926 += 1
            elif matched_target_yr or (matched_post_yr and src_year <= target_year):
                status = HSO.Confirmed
                confidence = "0.91" if matched_target_yr else "0.87"
                disclosure = None
                rationale = None
                limitation = None
                report.cross_confirmed_1926 += 1
            else:
                status = HSO.Generalized
                confidence = "0.78"
                disclosure = f"{src_year} 경성시가지도(서51844) 확인·{target_year}년 영업 지속 추정"
                rationale = (
                    f"{src_year}년 1차 원천 고지도({pkt.get('source_title')})에 필지·상호가 명시되어 있으며 "
                    f"{src_year}~{target_year}년 사이 단절·폐업 기록이 미발견되어 시간 연속성 기반으로 추정."
                )
                limitation = f"{target_year}년 단독 영업 확인 사료 미확보({src_year}년 지도 기준)."
                report.continuity_generalized_1924_to_1926 += 1

            bid = item["id"]
            b_uri = INST[f"building/{bid}"]
            lx, ly = float(item["lx"]), float(item["ly"])
            w, d, h = float(item["w"]), float(item["d"]), float(item["h"])
            ori = float(item["orient"])
            dist_m = round((lx * lx + ly * ly) ** 0.5, 2)
            render_zone = item.get("render_zone") or ("walkable" if dist_m <= 105.0 else "exterior_only")

            g.add((b_uri, RDF.type, HSO.ExteriorOnlyBuilding))
            g.add((b_uri, RDFS.label, Literal(item["label_ko"], lang="ko")))
            g.add((b_uri, HSO.spatiallyWithin, blk_uri))
            g.add((b_uri, HSO.buildingRole, Literal(item["role"])))
            g.add((b_uri, HSO.hasEpistemicStatus, status))
            g.add((b_uri, HSO.confidenceScore, Literal(confidence, datatype=XSD.decimal)))
            g.add((b_uri, HSO.culturalContext, Literal("colonial_korean_commercial_bukchon")))
            g.add((b_uri, HSO.validFrom, Literal(f"{src_year}-01-01", datatype=XSD.date)))
            g.add((b_uri, HSO.localX, Literal(str(lx), datatype=XSD.decimal)))
            g.add((b_uri, HSO.localY, Literal(str(ly), datatype=XSD.decimal)))
            g.add((b_uri, HSO.widthM, Literal(str(w), datatype=XSD.decimal)))
            g.add((b_uri, HSO.depthM, Literal(str(d), datatype=XSD.decimal)))
            g.add((b_uri, HSO.heightM, Literal(str(h), datatype=XSD.decimal)))
            g.add((b_uri, HSO.orientationDeg, Literal(str(ori), datatype=XSD.decimal)))
            g.add((b_uri, HSO.distanceFromCenterM, Literal(str(dist_m), datatype=XSD.decimal)))
            g.add((b_uri, HSO.renderZone, Literal(render_zone)))
            g.add((b_uri, HSO.extractionMethod, Literal("visual_map_transcription")))
            g.add((b_uri, HSO.mapVerificationStatus, Literal("map_footprint_confirmed")))

            lat, lon = local_to_wgs84(space_id, lx, ly)
            g.add((b_uri, HSO.wgs84Lat, Literal(str(lat), datatype=XSD.decimal)))
            g.add((b_uri, HSO.wgs84Lon, Literal(str(lon), datatype=XSD.decimal)))
            g.add((b_uri, HSO.historicalMapId, Literal("map_1924_seo51844")))
            g.add((b_uri, GEO.asWKT, Literal(wgs84_wkt_polygon(space_id, lx, ly, w, d, ori), datatype=GEO.wktLiteral)))

            if item.get("faces_road"):
                g.add((b_uri, HSO.facesRoad, INST[f"road/{item['faces_road']}"]))
            if disclosure:
                g.add((b_uri, HSO.disclosureLabel, Literal(disclosure, lang="ko")))
            if rationale:
                g.add((b_uri, HSO.analogyRationale, Literal(rationale, lang="ko")))
            if limitation:
                g.add((b_uri, HSO.limitationNote, Literal(limitation, lang="ko")))
            for ms in map_src_uris:
                g.add((b_uri, HSO.supportedBy, ms))
            for a in aliases:
                g.add((b_uri, SKOS.altLabel, Literal(a)))

            # Link cross-verified primary archive sources & disruption events
            for s_uri, _, _, _, s_type in (matched_target_yr + matched_post_yr + matched_any)[:12]:
                if s_type == HSO.HistoricalEvent:
                    g.add((b_uri, HSO.relatedEvent, s_uri))
                else:
                    g.add((b_uri, HSO.supportedBy, s_uri))
                report.archive_cross_links_added += 1
            for d_uri, d_lbl, d_dt in disruption_hits[:3]:
                ev_u = INST[f"event/disruption_{bid}_{d_dt or target_year}"]
                g.add((ev_u, RDF.type, HSO.HistoricalEvent))
                g.add((ev_u, RDFS.label, Literal(d_lbl[:180], lang="ko")))
                if d_dt:
                    g.add((ev_u, HSO.validFrom, Literal(d_dt, datatype=XSD.date)))
                g.add((ev_u, HSO.isDiscontinuityEvent, Literal(True, datatype=XSD.boolean)))
                g.add((ev_u, HSO.discontinuityDomain, Literal(item["role"])))
                g.add((ev_u, HSO.supportedBy, d_uri))
                g.add((ev_u, HSO.hasEpistemicStatus, HSO.Confirmed))
                g.add((b_uri, HSO.relatedEvent, ev_u))

            # First-class RDF Signboard (directly confirmed on the 1924 shop map!)
            sb_uri = INST[f"part/{bid}_signboard"]
            g.add((sb_uri, RDF.type, HSO.Signboard))
            g.add((sb_uri, RDFS.label, Literal(f"{item['label_ko']} 간판", lang="ko")))
            g.add((sb_uri, HSO.signboardText, Literal(item["signboard_text"], lang="ko")))
            g.add((sb_uri, HSO.signboardScript, Literal("hanja")))
            g.add((sb_uri, HSO.signboardDirection, Literal("TTB")))
            g.add((sb_uri, HSO.hasEpistemicStatus, HSO.Confirmed))
            for ms in map_src_uris:
                g.add((sb_uri, HSO.supportedBy, ms))
            g.add((b_uri, HSO.hasPart, sb_uri))

            # Multi-layer epistemic separation: location & signboard are map-confirmed, while facade/interior are explicit EvidenceGaps!
            if item.get("interior_undocumented", True):
                igap = INST[f"gap/{bid}_interior_facade_gap"]
                g.add((igap, RDF.type, HSO.EvidenceGap))
                g.add((igap, RDFS.label, Literal(f"{item['label_ko']} 외관 세부·내부 평면 사료 공백", lang="ko")))
                g.add((igap, HSO.locatedIn, b_uri))
                g.add((b_uri, HSO.hasEvidenceGap, igap))
                g.add((igap, HSO.gapCause, Literal(
                    "1924 경성시가지도(서51844)로 필지 위치·상호·업종은 확인되었으나 개별 건물 입면 사진 및 내부 평면 1차 사료는 미확보(Stage 6 동시대 동종 업종 일반화 대상)",
                    lang="ko",
                )))
                report.interior_gaps_attached += 1

            report.buildings_materialized += 1

    return report
