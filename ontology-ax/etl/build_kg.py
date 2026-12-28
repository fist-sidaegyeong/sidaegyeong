"""RAW Historical Data -> W3C RDF/OWL Knowledge Graph ETL Pipeline.

Converts real raw datasets from `/Users/bae/Documents/27-1/해커톤/raw` into a 3-Tier Knowledge Graph:
- Tier 0 (Canonical Domain KG): Curated spatial, architectural, interior, object, actor, behavior,
  interaction, weather, road-width, transit, epistemic, exclusion, and evidence-gap graph.
- Tier 1 (Archive Evidence KG): Structured slice from 사료DB.sqlite, 원문확인_목록(293), 사진_출처,
  KOSIS stats, and 1926 events/timelines with full provenance, date-semantics, and license metadata.
- Also builds two additional comparison spaces (1926 Bonjeong/Honmachi & 1790 Joseon Yukuijeon)
  under the EXACT SAME HSO schema to verify era- and region-agnostic generality.
"""
from __future__ import annotations

import csv
import hashlib
import json
import os
import re
import sqlite3
import sys
from pathlib import Path
from typing import Dict, List, Optional

from rdflib import Graph, Literal, Namespace, RDF, RDFS, OWL, XSD, URIRef
from rdflib.namespace import SKOS, PROV, DCTERMS

PROJECT_ROOT = Path(__file__).resolve().parent.parent
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

from etl.entity_resolution import resolve_entities_in_graph, is_gyeongseong_seoul

HSO = Namespace("https://w3id.org/hso/core#")
INST = Namespace("https://w3id.org/hso/resource/")
GEO = Namespace("http://www.opengis.net/ont/geosparql#")

RAW_DIR = Path("/Users/bae/Documents/27-1/해커톤/raw")
KG_DIR = PROJECT_ROOT / "kg"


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


def parse_license(text: str) -> URIRef:
    t = (text or "").strip()
    if "4유형" in t or "제4유형" in t:
        return HSO.KOGL4
    if "2유형" in t or "제2유형" in t:
        return HSO.KOGL2
    if "1유형" in t or "제1유형" in t or "KOSIS" in t:
        return HSO.KOGL1
    if "저작권이 만료" in t or "保護期間満了" in t or "보호기간 만료" in t:
        return HSO.PublicDomain
    if "네이버" in t or "CC BY-NC" in t or "비영리" in t:
        return HSO.CC_BY_NC_Internal
    return HSO.CheckRequired


def parse_date_semantics(year_basis: str, kind: str = "") -> URIRef:
    b = (year_basis or "").strip()
    if "미상" in b or "사전의 시대" in b or not b:
        return HSO.UnknownPlaceholderRange
    if "수정" in b or "인쇄" in b:
        return HSO.RevisionPrintDate
    if "조사" in b or "현황" in b or "기준" in b:
        return HSO.SurveyReferenceDate
    if "발행" in b or "책" in b or "수록" in b:
        return HSO.PublicationDate
    if "촬영" in b or "그때의 일" in b or "신문" in kind or re.match(r"^\d{4}-\d{2}-\d{2}$", b):
        return HSO.CaptureOrEventDate
    return HSO.PublicationDate


def ingest_weather_1926(g: Graph) -> int:
    """Ingest 기상청 서울 날씨.csv (1926 daily observations) into RDF."""
    path = RAW_DIR / "1926년 원본 자료/1_출처만 밝히면 되는 것/서울 날씨.csv"
    if not path.exists():
        return 0
    src_uri = INST["source/kma_seoul_weather_1926"]
    g.add((src_uri, RDF.type, HSO.StatisticalSource))
    g.add((src_uri, RDFS.label, Literal("기상청 1926년 서울 일별 기상 관측 (지점 108)", lang="ko")))
    g.add((src_uri, HSO.sourceInstitution, Literal("기상청", lang="ko")))
    g.add((src_uri, HSO.hasDateSemantics, HSO.CaptureOrEventDate))
    g.add((src_uri, HSO.hasLicensePolicy, HSO.KOGL1))
    g.add((src_uri, HSO.spatialScope, Literal("city")))
    g.add((src_uri, HSO.verificationLevel, Literal("full_text")))

    count = 0
    with open(path, "r", encoding="utf-8-sig") as f:
        for row in csv.DictReader(f):
            dt = (row.get("tm") or "").strip()
            if not dt:
                continue
            w_uri = INST[f"weather/seoul_{dt}"]
            g.add((w_uri, RDF.type, HSO.WeatherObservation))
            g.add((w_uri, RDFS.label, Literal(f"서울 날씨 {dt}", lang="ko")))
            g.add((w_uri, HSO.locatedIn, INST["space/gyeongseong"]))
            g.add((w_uri, HSO.validFrom, Literal(dt, datatype=XSD.date)))
            g.add((w_uri, HSO.validTo, Literal(dt, datatype=XSD.date)))
            g.add((w_uri, HSO.supportedBy, src_uri))
            g.add((w_uri, HSO.hasEpistemicStatus, HSO.Confirmed))
            g.add((w_uri, HSO.confidenceScore, Literal("0.98", datatype=XSD.decimal)))
            for col, prop in [
                ("avgTa", HSO.tempAvgC),
                ("minTa", HSO.tempMinC),
                ("maxTa", HSO.tempMaxC),
                ("sumRn", HSO.precipMm),
                ("avgTca", HSO.cloudCoverTenths),
                ("avgWs", HSO.windSpeedMs),
            ]:
                val = (row.get(col) or "").strip()
                if val:
                    try:
                        float(val)
                        g.add((w_uri, prop, Literal(val, datatype=XSD.decimal)))
                    except ValueError:
                        pass
            iscs = (row.get("iscs") or "").strip()
            if iscs:
                g.add((w_uri, RDFS.comment, Literal(iscs, lang="ko")))
            count += 1
    return count


def ingest_ndl_road_widths_and_transit(g: Graph) -> Dict[str, int]:
    """Ingest transcribed NDL Gyeongseong Urban Planning (1927) tables: road widths, tram boarding, vehicles, theaters."""
    stats = {"roads": 0, "transit_points": 0, "vehicle_years": 0, "theater_years": 0}
    ndl_src = INST["source/ndl_1454624_urban_planning_1927"]
    g.add((ndl_src, RDF.type, HSO.StatisticalSource))
    g.add((ndl_src, RDFS.label, Literal("京城都市計画資料調査書 (京城府, 1927)", lang="ko")))
    g.add((ndl_src, HSO.archiveId, Literal("info:ndljp/pid/1454624")))
    g.add((ndl_src, HSO.sourceInstitution, Literal("일본 국립국회도서관", lang="ko")))
    g.add((ndl_src, HSO.sourceUrl, Literal("https://dl.ndl.go.jp/pid/1454624", datatype=XSD.anyURI)))
    g.add((ndl_src, HSO.hasDateSemantics, HSO.SurveyReferenceDate))
    g.add((ndl_src, HSO.hasLicensePolicy, HSO.PublicDomain))
    g.add((ndl_src, HSO.sourceYearStart, Literal(1920, datatype=XSD.integer)))
    g.add((ndl_src, HSO.sourceYearEnd, Literal(1927, datatype=XSD.integer)))
    g.add((ndl_src, HSO.verificationLevel, Literal("page_image")))

    road_csv = RAW_DIR / "7_시대경 원자료 (1925–1930)/일본국회도서관/전사_주요도로폭_20-42번.csv"
    if road_csv.exists():
        with open(road_csv, "r", encoding="utf-8-sig") as f:
            for row in csv.DictReader(f):
                num = row.get("번호", "").strip()
                name = row.get("길 이름", "").strip()
                wm = row.get("합계(미터, 1간=1.818미터)", "").strip()
                if not name or not wm:
                    continue
                r_uri = INST[f"road_survey/ndl_{num}"]
                g.add((r_uri, RDF.type, HSO.Road))
                g.add((r_uri, RDFS.label, Literal(name, lang="ko")))
                g.add((r_uri, HSO.widthM, Literal(wm, datatype=XSD.decimal)))
                g.add((r_uri, HSO.spatiallyWithin, INST["space/gyeongseong"]))
                g.add((r_uri, HSO.hasEpistemicStatus, HSO.Confirmed))
                g.add((r_uri, HSO.confidenceScore, Literal("0.95", datatype=XSD.decimal)))
                g.add((r_uri, HSO.supportedBy, ndl_src))
                g.add((r_uri, HSO.spatialScope, Literal("district")))
                if "本町" in name or "南大門通" in name:
                    g.add((r_uri, HSO.culturalContext, Literal("colonial_japanese_commercial_namchon")))
                elif "鍾路" in name or "授恩洞" in name or "仁寺洞" in name:
                    g.add((r_uri, HSO.culturalContext, Literal("colonial_korean_commercial_bukchon")))
                stats["roads"] += 1

    tram_csv = RAW_DIR / "7_시대경 원자료 (1925–1930)/일본국회도서관/전사_전차_주요지점_승하차_1925-10.csv"
    if tram_csv.exists():
        with open(tram_csv, "r", encoding="utf-8-sig") as f:
            for row in csv.DictReader(f):
                num = row.get("번호", "").strip()
                pt = row.get("조사 지점", "").strip()
                dt = row.get("조사한 날", "").strip()
                if not pt:
                    continue
                t_uri = INST[f"movement/tram_survey_{num}"]
                g.add((t_uri, RDF.type, HSO.MovementPattern))
                g.add((t_uri, RDFS.label, Literal(f"전차 승하차 조사: {pt} ({dt})", lang="ko")))
                if dt:
                    g.add((t_uri, HSO.validFrom, Literal(dt, datatype=XSD.date)))
                    g.add((t_uri, HSO.validTo, Literal(dt, datatype=XSD.date)))
                g.add((t_uri, HSO.hasEpistemicStatus, HSO.Confirmed))
                g.add((t_uri, HSO.supportedBy, ndl_src))
                spec = {
                    "point": pt,
                    "hours_counted": row.get("센 시간"),
                    "trams_passed": row.get("지나간 전차(대)"),
                    "boarded": row.get("탄 사람"),
                    "alighted": row.get("내린 사람"),
                    "through_passengers": row.get("타고 지나간 사람"),
                    "total": row.get("합계"),
                }
                g.add((t_uri, HSO.behaviorSpecJson, Literal(json.dumps(spec, ensure_ascii=False))))
                stats["transit_points"] += 1

    return stats


def ingest_verified_primary_sources(g: Graph) -> int:
    """Ingest 원문확인_목록 (1925-1930: 199 rows & 1920-1924: 94 rows) = 293 gold-verified primary sources."""
    paths = [
        RAW_DIR / "7_시대경 원자료 (1925–1930)/원문확인_목록.csv",
        RAW_DIR / "7_시대경 원자료 (1925–1930)/1920~1924년/원문확인_목록_1920-1924.csv",
    ]
    count = 0
    for path in paths:
        if not path.exists():
            continue
        with open(path, "r", encoding="utf-8-sig") as f:
            for idx, row in enumerate(csv.DictReader(f), 1):
                title = (row.get("제목") or "").strip()
                if not title:
                    continue
                kind = (row.get("종류") or "").strip()
                pub_date = (row.get("발행일") or "").strip()
                inst = (row.get("제공기관") or "").strip()
                url = (row.get("원문주소") or "").strip()
                lic = (row.get("이용조건") or "").strip()
                lim = (row.get("한계") or "").strip()
                summary = (row.get("읽은 내용") or "").strip()
                usage = (row.get("장면 활용") or "").strip()
                sha = (row.get("sha256") or "").strip()
                topic = (row.get("주제") or "").strip()
                aid = (row.get("기사번호") or "").strip()
                if not aid and "content_id=" in url:
                    aid = url.split("content_id=")[-1].split("&")[0]
                elif not aid and "relicId=" in url:
                    aid = url.split("relicId=")[-1].split("&")[0]

                s_uri = INST[f"verified_source/{slugify(path.stem + '_' + str(idx) + '_' + title)}"]
                cls = HSO.NewspaperSource if "신문" in kind else (
                    HSO.StatisticalSource if "통계" in kind else (
                        HSO.ArtifactSource if "주보" in kind or "책" in kind else HSO.LiterarySource
                    )
                )
                g.add((s_uri, RDF.type, cls))
                g.add((s_uri, RDF.type, HSO.HistoricalSource))
                g.add((s_uri, RDFS.label, Literal(f"[{row.get('자료명','')}] {title}", lang="ko")))
                if inst:
                    g.add((s_uri, HSO.sourceInstitution, Literal(inst, lang="ko")))
                if aid:
                    g.add((s_uri, HSO.archiveId, Literal(aid)))
                if url.startswith("http"):
                    g.add((s_uri, HSO.sourceUrl, Literal(url, datatype=XSD.anyURI)))
                if sha:
                    g.add((s_uri, HSO.sha256, Literal(sha)))
                if lim:
                    g.add((s_uri, HSO.limitationNote, Literal(lim, lang="ko")))
                if summary:
                    g.add((s_uri, RDFS.comment, Literal(f"{summary} | 활용: {usage}", lang="ko")))
                if topic:
                    g.add((s_uri, DCTERMS.subject, Literal(topic, lang="ko")))
                g.add((s_uri, HSO.hasLicensePolicy, parse_license(lic)))
                g.add((s_uri, HSO.verificationLevel, Literal("page_image" if row.get("확인수준") == "지면" else "full_text")))

                m = re.match(r"^(\d{4})-(\d{2})-(\d{2})$", pub_date)
                if m:
                    g.add((s_uri, HSO.validFrom, Literal(pub_date, datatype=XSD.date)))
                    g.add((s_uri, HSO.validTo, Literal(pub_date, datatype=XSD.date)))
                    g.add((s_uri, HSO.sourceYearStart, Literal(int(m.group(1)), datatype=XSD.integer)))
                    g.add((s_uri, HSO.sourceYearEnd, Literal(int(m.group(1)), datatype=XSD.integer)))
                    g.add((s_uri, HSO.hasDateSemantics, HSO.CaptureOrEventDate))
                else:
                    yrs = re.findall(r"19\d{2}", pub_date or row.get("연도", ""))
                    if yrs:
                        g.add((s_uri, HSO.sourceYearStart, Literal(int(yrs[0]), datatype=XSD.integer)))
                        g.add((s_uri, HSO.sourceYearEnd, Literal(int(yrs[-1]), datatype=XSD.integer)))
                    g.add((s_uri, HSO.hasDateSemantics, HSO.SurveyReferenceDate if "통계" in kind else HSO.PublicationDate))
                count += 1
    return count


def ingest_evidence_gaps(g: Graph) -> int:
    """Ingest 신문별_상태와_결호_1920-1924.csv so reasoner distinguishes EvidenceGap vs ConfirmedAbsence."""
    path = RAW_DIR / "7_시대경 원자료 (1925–1930)/1920~1924년/신문별_상태와_결호_1920-1924.csv"
    if not path.exists():
        return 0
    count = 0
    with open(path, "r", encoding="utf-8-sig") as f:
        for idx, row in enumerate(csv.DictReader(f), 1):
            status = (row.get("상태") or "").strip()
            if not any(k in status for k in ["결호", "정간", "빈", "미확인"]):
                continue
            gap_uri = INST[f"evidence_gap/news_{idx}"]
            g.add((gap_uri, RDF.type, HSO.EvidenceGap))
            g.add((gap_uri, RDFS.label, Literal(f"{row.get('자료','')} ({status}: {row.get('시작일','')}~{row.get('끝일','')})", lang="ko")))
            if re.match(r"^\d{4}-\d{2}-\d{2}$", row.get("시작일", "")):
                g.add((gap_uri, HSO.validFrom, Literal(row["시작일"], datatype=XSD.date)))
            if re.match(r"^\d{4}-\d{2}-\d{2}$", row.get("끝일", "")):
                g.add((gap_uri, HSO.validTo, Literal(row["끝일"], datatype=XSD.date)))
            g.add((gap_uri, HSO.limitationNote, Literal(row.get("까닭과 근거", "") or status, lang="ko")))
            count += 1
    return count


def ingest_sqlite_archive_slice(g: Graph) -> int:
    """Ingest curated Tier 1 slice from 사료DB.sqlite (단성사_장면후보, 서울지도/사진 관련 항목, 재수록 중복 사진 등)."""
    db_path = RAW_DIR / "시대경_사료모음-2/05_DB_원본/사료DB.sqlite"
    if not db_path.exists():
        return 0
    conn = sqlite3.connect(str(db_path))
    cur = conn.cursor()
    count = 0

    # 1) All rows of 단성사_장면후보 (31 rows)
    for idx, row in enumerate(cur.execute("SELECT * FROM 단성사_장면후보").fetchall(), 1):
        role, title, visible, year_str, caution, img_url, detail_url, lic, orig_id = row
        s_uri = INST[f"danseongsa_candidate/c_{idx}"]
        cls = HSO.NewspaperSource if "신문" in role or "매일신보" in title else HSO.PhotoSource
        g.add((s_uri, RDF.type, cls))
        g.add((s_uri, RDF.type, HSO.HistoricalSource))
        g.add((s_uri, RDFS.label, Literal(title, lang="ko")))
        g.add((s_uri, DCTERMS.subject, Literal(role, lang="ko")))
        if visible:
            g.add((s_uri, RDFS.comment, Literal(visible, lang="ko")))
        if caution:
            g.add((s_uri, HSO.limitationNote, Literal(caution, lang="ko")))
        if orig_id:
            g.add((s_uri, HSO.archiveId, Literal(orig_id)))
        if detail_url and detail_url.startswith("http"):
            g.add((s_uri, HSO.sourceUrl, Literal(detail_url, datatype=XSD.anyURI)))
        if img_url and img_url.startswith("http"):
            g.add((s_uri, HSO.imageUrl, Literal(img_url, datatype=XSD.anyURI)))
        g.add((s_uri, HSO.hasLicensePolicy, parse_license(lic)))
        if year_str == "미상" or year_str == "일제강점기":
            g.add((s_uri, HSO.hasDateSemantics, HSO.UnknownPlaceholderRange))
        elif re.match(r"^\d{4}-\d{2}-\d{2}$", year_str or ""):
            g.add((s_uri, HSO.hasDateSemantics, HSO.CaptureOrEventDate))
            g.add((s_uri, HSO.validFrom, Literal(year_str, datatype=XSD.date)))
            g.add((s_uri, HSO.sourceYearStart, Literal(int(year_str[:4]), datatype=XSD.integer)))
            g.add((s_uri, HSO.sourceYearEnd, Literal(int(year_str[:4]), datatype=XSD.integer)))
        elif re.match(r"^\d{4}$", year_str or ""):
            g.add((s_uri, HSO.sourceYearStart, Literal(int(year_str), datatype=XSD.integer)))
            g.add((s_uri, HSO.sourceYearEnd, Literal(int(year_str), datatype=XSD.integer)))
            g.add((s_uri, HSO.hasDateSemantics, HSO.PublicationDate if "책" in (caution or "") else HSO.CaptureOrEventDate))
        else:
            g.add((s_uri, HSO.hasDateSemantics, HSO.UnknownPlaceholderRange))
        count += 1

    # 2) Key archival photos & maps from `자료` (including known duplicate photo pair H-TRNS-75529-807 & H-TRNS-74680-804)
    query = """
        SELECT 자료번호, 출처, 원번호, 자료종류, 분야, 제목, 설명, 지역, 시작연도, 끝연도, 연도근거, 이미지주소, 원문주소, 이용조건, 확인상태
        FROM 자료
        WHERE 원번호 IN ('H-TRNS-75529-807','H-TRNS-74680-804','H-TRNS-67483-785','H-TRNS-67537-785',
                        'H-TRNS-67554-785','H-TRNS-67478-785','H-TRNS-75076-881','H-TRNS-98306-889',
                        'H-TRNS-80589-874','H-TRNS-82173-798','H-TRNS-78878-804','H-TRNS-74674-872',
                        '건판004333','건판028861','건판028853','건판028962','건판029256','건판036496')
           OR (자료종류 = '지도·회화' AND 시작연도 BETWEEN 1915 AND 1936 AND 지역 LIKE '%서울%')
           OR (자료종류 = '사진' AND 시작연도 BETWEEN 1918 AND 1930 AND (제목 LIKE '%종로%' OR 제목 LIKE '%본정%' OR 제목 LIKE '%단성사%' OR 제목 LIKE '%전차%' OR 제목 LIKE '%한옥%' OR 제목 LIKE '%가옥%' OR 제목 LIKE '%상점%' OR 제목 LIKE '%돈화문%'))
        LIMIT 250
    """
    for row in cur.execute(query).fetchall():
        zid, src_org, orig_id, kind, field_cat, title, desc, region, sy, ey, ybasis, img_u, orig_u, lic, vstat = row
        s_uri = INST[f"archive_db/item_{zid}"]
        cls = HSO.MapSource if "지도" in (kind or "") else HSO.PhotoSource
        g.add((s_uri, RDF.type, cls))
        g.add((s_uri, RDF.type, HSO.HistoricalSource))
        g.add((s_uri, RDFS.label, Literal(title or f"자료 {zid}", lang="ko")))
        if src_org:
            g.add((s_uri, HSO.sourceInstitution, Literal(src_org, lang="ko")))
        if orig_id:
            g.add((s_uri, HSO.archiveId, Literal(orig_id)))
        if desc:
            g.add((s_uri, RDFS.comment, Literal(desc[:400], lang="ko")))
        if sy:
            g.add((s_uri, HSO.sourceYearStart, Literal(int(sy), datatype=XSD.integer)))
        if ey:
            g.add((s_uri, HSO.sourceYearEnd, Literal(int(ey), datatype=XSD.integer)))
        if ybasis:
            g.add((s_uri, HSO.dateBasisText, Literal(ybasis, lang="ko")))
        g.add((s_uri, HSO.hasDateSemantics, parse_date_semantics(ybasis or "", kind or "")))
        g.add((s_uri, HSO.hasLicensePolicy, parse_license(lic or "")))
        if img_u and img_u.startswith("http"):
            g.add((s_uri, HSO.imageUrl, Literal(img_u, datatype=XSD.anyURI)))
        if orig_u and orig_u.startswith("http"):
            g.add((s_uri, HSO.sourceUrl, Literal(orig_u, datatype=XSD.anyURI)))
        g.add((s_uri, HSO.spatialScope, Literal("city" if is_gyeongseong_seoul(f"{region} {title}") else "unknown")))
        count += 1

    conn.close()
    return count


def build_canonical_spaces_and_rules(g: Graph) -> None:
    """Build Tier 0 Canonical KG:
    1) Primary demo space: Danseongsa 150x150m (1926-10-01 evening, Jongno/Donhwamun-ro, Bukchon)
    2) Comparison space A (Space Shift): Honmachi/Bonjeong & Bank of Chosen Plaza 150x150m (1926-10-01)
    3) Comparison space B (Era & Region Shift): 1790 Late Joseon Hanyang Yukuijeon 150x150m
    All three share the EXACT SAME HSO OWL 2 ontology & reasoning rules!
    """
    # --- Shared Curated Rule Sources ---
    src_criteria = INST["source/curated_danseongsa_criteria_1926"]
    g.add((src_criteria, RDF.type, HSO.CuratedRuleSource))
    g.add((src_criteria, RDF.type, HSO.HistoricalSource))
    g.add((src_criteria, RDFS.label, Literal("1926 단성사 네거리 고증 기준 (2026-12-26)", lang="ko")))
    g.add((src_criteria, HSO.hasDateSemantics, HSO.SurveyReferenceDate))
    g.add((src_criteria, HSO.hasLicensePolicy, HSO.KOGL1))
    g.add((src_criteria, HSO.verificationLevel, Literal("full_text")))

    src_interiors = INST["source/curated_interiors_60items_1926"]
    g.add((src_interiors, RDF.type, HSO.CuratedRuleSource))
    g.add((src_interiors, RDF.type, HSO.HistoricalSource))
    g.add((src_interiors, RDFS.label, Literal("1926 들어갈 공간과 내부 요소 & 다섯 집 물건 60가지", lang="ko")))
    g.add((src_interiors, HSO.hasDateSemantics, HSO.SurveyReferenceDate))
    g.add((src_interiors, HSO.hasLicensePolicy, HSO.KOGL1))
    g.add((src_interiors, HSO.verificationLevel, Literal("full_text")))

    src_map_1927 = INST["source/map_1927_gyeongseong_sigado"]
    g.add((src_map_1927, RDF.type, HSO.MapSource))
    g.add((src_map_1927, RDF.type, HSO.HistoricalSource))
    g.add((src_map_1927, RDFS.label, Literal("경성시가도 (1927년 제3회 수정인쇄, 서울역사박물관)", lang="ko")))
    g.add((src_map_1927, HSO.archiveId, Literal("H-TRNS-67483-785")))
    g.add((src_map_1927, HSO.hasDateSemantics, HSO.RevisionPrintDate))
    g.add((src_map_1927, HSO.hasLicensePolicy, HSO.KOGL1))
    g.add((src_map_1927, HSO.sourceYearStart, Literal(1923, datatype=XSD.integer)))
    g.add((src_map_1927, HSO.sourceYearEnd, Literal(1927, datatype=XSD.integer)))
    g.add((src_map_1927, HSO.limitationNote, Literal("점선 도로(未成道路) 및 점선 건물은 미완공이므로 1926~27년 완성물로 배치 금지", lang="ko")))

    src_danseong_1918 = INST["source/news_maeil_1918_12_21_danseongsa"]
    g.add((src_danseong_1918, RDF.type, HSO.NewspaperSource))
    g.add((src_danseong_1918, RDF.type, HSO.HistoricalSource))
    g.add((src_danseong_1918, RDFS.label, Literal("매일신보 1918-12-21 단성사 신축 낙성 광고 & 1926-01-24 단성사 외관 사진", lang="ko")))
    g.add((src_danseong_1918, HSO.archiveId, Literal("CNTS-00094271742")))
    g.add((src_danseong_1918, HSO.hasDateSemantics, HSO.CaptureOrEventDate))
    g.add((src_danseong_1918, HSO.hasLicensePolicy, HSO.PublicDomain))
    g.add((src_danseong_1918, HSO.sourceYearStart, Literal(1918, datatype=XSD.integer)))
    g.add((src_danseong_1918, HSO.sourceYearEnd, Literal(1926, datatype=XSD.integer)))

    src_danseong_interior_1925 = INST["source/news_sidae_1925_07_30_danseongsa_hall"]
    g.add((src_danseong_interior_1925, RDF.type, HSO.NewspaperSource))
    g.add((src_danseong_interior_1925, RDF.type, HSO.HistoricalSource))
    g.add((src_danseong_interior_1925, RDFS.label, Literal("시대일보 1925-07-30 단성사 객석 사진(2층 난간·1층 출입구) & 1914년 객석 기록", lang="ko")))
    g.add((src_danseong_interior_1925, HSO.archiveId, Literal("CNTS-00093375880")))
    g.add((src_danseong_interior_1925, HSO.hasDateSemantics, HSO.CaptureOrEventDate))
    g.add((src_danseong_interior_1925, HSO.hasLicensePolicy, HSO.PublicDomain))
    g.add((src_danseong_interior_1925, HSO.sourceYearStart, Literal(1925, datatype=XSD.integer)))
    g.add((src_danseong_interior_1925, HSO.sourceYearEnd, Literal(1925, datatype=XSD.integer)))

    src_gaeseong_kitchen = INST["source/photo_1916_gaeseong_kitchen"]
    g.add((src_gaeseong_kitchen, RDF.type, HSO.PhotoSource))
    g.add((src_gaeseong_kitchen, RDF.type, HSO.HistoricalSource))
    g.add((src_gaeseong_kitchen, RDFS.label, Literal("1916년 개성 음식점 부엌 유리건판 (건판004333)", lang="ko")))
    g.add((src_gaeseong_kitchen, HSO.archiveId, Literal("건판004333")))
    g.add((src_gaeseong_kitchen, HSO.hasDateSemantics, HSO.CaptureOrEventDate))
    g.add((src_gaeseong_kitchen, HSO.hasLicensePolicy, HSO.KOGL1))
    g.add((src_gaeseong_kitchen, HSO.sourceYearStart, Literal(1916, datatype=XSD.integer)))
    g.add((src_gaeseong_kitchen, HSO.sourceYearEnd, Literal(1916, datatype=XSD.integer)))
    g.add((src_gaeseong_kitchen, HSO.culturalContext, Literal("colonial_korean_commercial_bukchon")))

    src_hanok_paper = INST["source/study_donhwamun_urban_hanok_1920s"]
    g.add((src_hanok_paper, RDF.type, HSO.CuratedRuleSource))
    g.add((src_hanok_paper, RDF.type, HSO.HistoricalSource))
    g.add((src_hanok_paper, RDFS.label, Literal("1920년대 돈화문로 일대 도시형 한옥 필지 분할 및 콘 와지로 민가 스케치 연구", lang="ko")))
    g.add((src_hanok_paper, HSO.hasDateSemantics, HSO.SurveyReferenceDate))
    g.add((src_hanok_paper, HSO.hasLicensePolicy, HSO.KOGL1))
    g.add((src_hanok_paper, HSO.sourceYearStart, Literal(1920, datatype=XSD.integer)))
    g.add((src_hanok_paper, HSO.sourceYearEnd, Literal(1930, datatype=XSD.integer)))

    src_furniture_1920 = INST["source/photo_1920_furniture_shop"]
    g.add((src_furniture_1920, RDF.type, HSO.PhotoSource))
    g.add((src_furniture_1920, RDF.type, HSO.HistoricalSource))
    g.add((src_furniture_1920, RDFS.label, Literal("1920년 경성 장롱 가게 사진 (H-TRNS-79888-880)", lang="ko")))
    g.add((src_furniture_1920, HSO.archiveId, Literal("H-TRNS-79888-880")))
    g.add((src_furniture_1920, HSO.hasDateSemantics, HSO.PublicationDate))
    g.add((src_furniture_1920, HSO.hasLicensePolicy, HSO.KOGL1))
    g.add((src_furniture_1920, HSO.sourceYearStart, Literal(1920, datatype=XSD.integer)))
    g.add((src_furniture_1920, HSO.sourceYearEnd, Literal(1920, datatype=XSD.integer)))

    # --- Spatial Hierarchy (Macro -> District -> Block) ---
    gyeongseong = INST["space/gyeongseong"]
    g.add((gyeongseong, RDF.type, HSO.MacroRegion))
    g.add((gyeongseong, RDFS.label, Literal("경성부(京城)", lang="ko")))
    g.add((gyeongseong, HSO.spatialScope, Literal("city")))

    bukchon_jongno = INST["space/jongno_bukchon"]
    g.add((bukchon_jongno, RDF.type, HSO.District))
    g.add((bukchon_jongno, RDFS.label, Literal("종로3가·수은동·돈의동 일대 (북촌 조선인 번화가)", lang="ko")))
    g.add((gyeongseong, HSO.spatiallyContains, bukchon_jongno))
    g.add((bukchon_jongno, HSO.culturalContext, Literal("colonial_korean_commercial_bukchon")))
    g.add((bukchon_jongno, HSO.trafficSide, Literal("left")))
    g.add((bukchon_jongno, HSO.signboardDirection, Literal("RTL")))

    block_danseongsa = INST["space/danseongsa_150m_block"]
    g.add((block_danseongsa, RDF.type, HSO.TargetBlock))
    g.add((block_danseongsa, RDFS.label, Literal("단성사 네거리 150×150m 시연 공간", lang="ko")))
    g.add((bukchon_jongno, HSO.spatiallyContains, block_danseongsa))
    g.add((block_danseongsa, HSO.blockSizeM, Literal("150.0", datatype=XSD.decimal)))
    g.add((block_danseongsa, HSO.spatialScope, Literal("block")))
    g.add((block_danseongsa, HSO.culturalContext, Literal("colonial_korean_commercial_bukchon")))
    g.add((block_danseongsa, HSO.trafficSide, Literal("left")))
    g.add((block_danseongsa, HSO.signboardDirection, Literal("RTL")))
    g.add((block_danseongsa, HSO.hasEpistemicStatus, HSO.Confirmed))
    g.add((block_danseongsa, HSO.supportedBy, src_map_1927))
    g.add((block_danseongsa, HSO.supportedBy, src_criteria))

    # --- Architectural Archetypes (for Generalization API) ---
    archetypes = [
        ("urban_hanok_shop_1920s", "1920년대 종로 한옥·2층 목조 상점", {
            "stories": [1, 2], "height_m": [4.2, 6.5, 8.2], "roof": "기와 팔작/맞배",
            "facade_materials": ["목재 판벽", "회벽", "유리 진열창"], "signboard_dir": "RTL",
            "cultural_context": "colonial_korean_commercial_bukchon", "era_range": [1915, 1935],
        }),
        ("urban_small_hanok_1920s", "1920년대 도시형 소규모 한옥 (10~40평형)", {
            "stories": [1], "height_m": [3.4, 3.8, 4.3], "footprint_m2": [33, 65, 110],
            "layout": ["대문", "작은 마당", "온돌방", "대청/마루", "부엌(아궁이·부뚜막)", "장독대"],
            "roof": "기와", "cultural_context": "colonial_korean_commercial_bukchon", "era_range": [1918, 1938],
        }),
        ("korean_theater_1918_1933", "1918~1933년 조선인 상설 활동사진관 (개량 목조·벽돌 혼용)", {
            "stories": [2], "width_m": [18, 21, 24], "depth_m": [14, 16, 20], "height_m": [9.0, 11.0, 13.0],
            "roof": "박공지붕", "facade": ["반원 아치 정면 입구", "처마 아래 그림 간판 5면", "세로 장창"],
            "interior": ["1층 긴 나무 의자", "2층 다다미·낮은 난간(남녀 구분/부인석)", "영사막", "변사 단상", "악대석"],
            "cultural_context": "colonial_korean_commercial_bukchon", "era_range": [1918, 1933],
        }),
        ("seolleongtang_alley_eatery_1920s", "1920년대 경성 골목 서민 음식점(설렁탕집/선술집)", {
            "stories": [1], "width_m": [5.5, 7.0, 9.0], "depth_m": [6.0, 8.0, 10.0], "height_m": [3.5, 4.0, 4.6],
            "interior": ["입구 가마솥·부뚜막", "긴 목로상·걸상", "신문을 바른 흙벽"],
            "cultural_context": "colonial_korean_commercial_bukchon", "era_range": [1916, 1932],
        }),
        ("japanese_brick_shop_namchon_1920s", "1920년대 남촌(본정) 일본식 2~3층 연와·마치야 상점", {
            "stories": [2, 3], "height_m": [7.0, 9.5, 13.0], "roof": "일식 기와/평지붕",
            "facade_materials": ["적벽돌", "석재 몰딩", "대형 쇼윈도", "밝은 가스등/아크등 가로등"],
            "cultural_context": "colonial_japanese_commercial_namchon", "era_range": [1915, 1938],
        }),
        ("late_joseon_sijeon_haengnang_1790", "18세기 말 한양 육의전 시전 행랑", {
            "stories": [1, 2], "height_m": [4.0, 5.2, 6.8], "roof": "기와 우진각/맞배",
            "facade_materials": ["목조 기둥", "판문(여닫이 널문)", "좌판 평상"],
            "cultural_context": "late_joseon_hanyang_sijeon", "era_range": [1750, 1850],
        }),
    ]
    for aid, label, spec in archetypes:
        u = INST[f"archetype/{aid}"]
        g.add((u, RDF.type, HSO.ArchitecturalArchetype))
        g.add((u, RDFS.label, Literal(label, lang="ko")))
        g.add((u, HSO.culturalContext, Literal(spec["cultural_context"])))
        g.add((u, HSO.varianceSpecJson, Literal(json.dumps(spec, ensure_ascii=False))))

    # --- Danseongsa 150x150m Macro Infrastructure (Roads, Waterways, Bridge, Tram Tracks) ---
    # Local coordinates: origin (0, 0) = Jongno x Donhwamun-ro intersection center; X=East(+), Y=North(+)
    infra_items = [
        ("road_jongno", HSO.Road, "종로 (큰길)", 0.0, 0.0, 150.0, 33.0, 0.0, 90.0,
         "흙길(비포장), 좌측통행, 남촌보다 어두움", HSO.Confirmed, 0.96, None, "1910-01-01", "1945-08-15",
         [src_map_1927, src_criteria]),
        ("road_donhwamunno", HSO.Road, "돈화문로", 0.0, 37.5, 19.0, 75.0, 0.0, 0.0,
         "흙길, 낮은 가게가 이어진 길, 전차 선로 없음, 북쪽 끝에 돈화문 조망", HSO.Confirmed, 0.95, None, "1910-01-01", "1945-08-15",
         [src_map_1927, src_criteria]),
        ("track_jongno_tram", HSO.TransitTrack, "종로 전차 복선 궤도 (북편향)", 0.0, 7.5, 150.0, 5.0, 0.0, 90.0,
         "선로 두 쌍(복선), 종로 북쪽으로 치우쳐 부설(중앙 이전은 1940년), 가공 전차선 및 전봇대", HSO.Confirmed, 0.95, None, "1899-05-17", "1940-01-01",
         [src_map_1927, src_criteria]),
        ("waterway_bukyeongcheon", HSO.Waterway, "북영천 (단성사 동측 개천)", 42.0, 38.0, 4.5, 76.0, 0.0, 0.0,
         "단성사 동쪽 약 20m 지점을 남북으로 흐르는 개천", HSO.Confirmed, 0.92, None, "1910-01-01", "1945-08-15",
         [src_map_1927, src_criteria]),
        ("waterway_jongno_north_ditch", HSO.Waterway, "종로 북쪽 가게 뒤 동서 물길", 0.0, 25.0, 150.0, 2.5, 0.0, 90.0,
         "종로 북쪽 얇은 가게 1열 바로 뒤를 따라 동서로 흐르는 물길", HSO.Confirmed, 0.88, None, "1910-01-01", "1945-08-15",
         [src_map_1927, src_criteria]),
        ("bridge_pajagyo", HSO.Bridge, "파자교 (돈화문로×물길 교차)", 0.0, 25.0, 19.0, 4.0, 0.0, 0.0,
         "돈화문로와 동서 물길이 만나는 지점의 다리. 1926년 외관(노출교 vs 복개)은 미상", HSO.Estimated, 0.60, "추정", "1910-01-01", "1945-08-15",
         [src_map_1927, src_criteria]),
        ("alley_north_hanok", HSO.Alley, "단성사 북쪽 한옥 골목", 18.0, 66.0, 3.2, 35.0, 0.0, 90.0,
         "좁고 어두운 흙길 골목, 도시형 한옥 밀집", HSO.Generalized, 0.78, "일반화 추정", "1920-01-01", "1945-08-15",
         [src_hanok_paper, src_criteria]),
        ("alley_south_eatery", HSO.Alley, "종로 남쪽 뒷골목", 22.0, -34.0, 3.5, 45.0, 0.0, 90.0,
         "종로 큰길 남쪽 얇은 상가 뒤편 서민 음식점 골목", HSO.Estimated, 0.70, "추정", "1910-01-01", "1945-08-15",
         [src_criteria, src_interiors]),
    ]
    for sid, cls, label, lx, ly, w, d, h, orient, mat, ep, conf, disc, vf, vt, srcs in infra_items:
        u = INST[f"infra/{sid}"]
        g.add((u, RDF.type, cls))
        g.add((u, RDFS.label, Literal(label, lang="ko")))
        g.add((block_danseongsa, HSO.spatiallyContains, u))
        g.add((u, HSO.localX, Literal(str(lx), datatype=XSD.decimal)))
        g.add((u, HSO.localY, Literal(str(ly), datatype=XSD.decimal)))
        g.add((u, HSO.widthM, Literal(str(w), datatype=XSD.decimal)))
        g.add((u, HSO.depthM, Literal(str(d), datatype=XSD.decimal)))
        g.add((u, HSO.heightM, Literal(str(h), datatype=XSD.decimal)))
        g.add((u, HSO.orientationDeg, Literal(str(orient), datatype=XSD.decimal)))
        g.add((u, HSO.distanceFromCenterM, Literal(str(round((lx**2 + ly**2)**0.5, 1)), datatype=XSD.decimal)))
        g.add((u, HSO.surfaceMaterial, Literal(mat, lang="ko")))
        g.add((u, HSO.hasEpistemicStatus, ep))
        g.add((u, HSO.confidenceScore, Literal(str(conf), datatype=XSD.decimal)))
        g.add((u, HSO.validFrom, Literal(vf, datatype=XSD.date)))
        g.add((u, HSO.validTo, Literal(vt, datatype=XSD.date)))
        g.add((u, HSO.renderZone, Literal("walkable")))
        g.add((u, HSO.culturalContext, Literal("colonial_korean_commercial_bukchon")))
        if disc:
            g.add((u, HSO.disclosureLabel, Literal(disc, lang="ko")))
        if ep == HSO.Generalized:
            g.add((u, HSO.analogyRationale, Literal("1920년대 돈화문로 일대 도시형 한옥 필지 분할 연구 사례 기반 일반화", lang="ko")))
            g.add((u, HSO.generalizedFrom, src_hanok_paper))
        for s in srcs:
            g.add((u, HSO.supportedBy, s))

    # Topological & Specific Domain Relations (v1.0.1)
    g.add((INST["infra/road_jongno"], HSO.intersectsWith, INST["infra/road_donhwamunno"]))
    g.add((INST["infra/road_jongno"], HSO.carriesTrack, INST["infra/track_jongno_tram"]))
    g.add((INST["infra/bridge_pajagyo"], HSO.intersectsWith, INST["infra/waterway_jongno_north_ditch"]))
    g.add((INST["infra/bridge_pajagyo"], HSO.spansWaterway, INST["infra/waterway_jongno_north_ditch"]))
    g.add((INST["infra/bridge_pajagyo"], HSO.intersectsWith, INST["infra/road_donhwamunno"]))

    # --- 10 Danseongsa Block Buildings/Zones (7 Enterable + 3 Exterior-Only) + 2 Horizon Landmarks ---
    buildings = [
        {
            "id": "danseongsa_1918", "entity_slug": "danseongsa", "cls": HSO.EnterableBuilding,
            "label": "단성사 (1918년 신축 건물)", "x": 19.5, "y": 55.0, "w": 21.0, "d": 16.0, "h": 11.0, "orient": 270.0,
            "zone": "walkable", "ep": HSO.Confirmed, "conf": 0.94, "disc": None,
            "vf": "1918-12-21", "vt": "1933-12-31", "arch": "korean_theater_1918_1933",
            "srcs": [src_danseong_1918, src_danseong_interior_1925, src_map_1927, src_criteria],
            "facade": {
                "roof": "박공지붕 (뒤 큰 어두운 지붕 + 앞 밝은 처마 지붕)",
                "entrance": "정면 중앙 반원 아치 출입구, 양옆 네모 창구(매표구)",
                "windows": "둥근 아치 아래 세로 장창, 측면 창 줄",
                "signboards": ["처마 아래 그림 간판 5면(우→좌, 한자+한글 혼용)", "앞 지붕 위 15각 별 장식 원판"],
                "lighting": "밝은 백열 전등(어두운 종로 골목과 강한 대비)",
                "setback_m": 9.0,
            },
            "interior": {
                "rooms": ["매표소·입구 로비", "1층 객석(긴 나무 의자)", "2층 객석(다다미·낮은 가로대 난간·부인석 구분)", "무대·영사막", "변사 단상", "악대석(서너 명)"],
                "circulation": "정면 아치 입구 → 로비(단성사 주보 배포) → 1층 통로 / 2층 신발 벗고 계단 이동",
                "epistemic_note": "1925-07-30 객석 사진 + 1914년 객석 기록 결합(내부 세부 추정 표기)",
            },
        },
        {
            "id": "myeongwolgwan_1926", "entity_slug": "myeongwolgwan", "cls": HSO.ExteriorOnlyBuilding,
            "label": "명월관 본점 대문 (1928년 신축 이전)", "x": -18.0, "y": 46.0, "w": 16.0, "d": 14.0, "h": 5.5, "orient": 90.0,
            "zone": "exterior_only", "ep": HSO.Estimated, "conf": 0.65, "disc": "추정 (대문·외관 미확인, 1928년 2층 양옥 사용 금지)",
            "vf": "1919-01-01", "vt": "1927-12-31", "arch": "urban_hanok_shop_1920s",
            "srcs": [src_criteria, src_map_1927],
            "facade": {
                "roof": "전통 기와 대문 (2층 양옥 금지)",
                "entrance": "불 켠 대문, 대기하는 인력거, 출입하는 기생·고관·문인",
                "signboards": ["明月館本店 (우→좌)"],
                "lighting": "대문 전등",
            },
            "interior": None,
        },
        {
            "id": "myeongwolgwan_1928_new", "entity_slug": "myeongwolgwan_new", "cls": HSO.ExteriorOnlyBuilding,
            "label": "명월관 본점 2층 양옥 (1928년 1월 신축)", "x": -18.0, "y": 46.0, "w": 18.0, "d": 15.0, "h": 9.5, "orient": 90.0,
            "zone": "exterior_only", "ep": HSO.Confirmed, "conf": 0.90, "disc": None,
            "vf": "1928-01-15", "vt": "1945-08-15", "arch": "japanese_brick_shop_namchon_1920s",
            "srcs": [src_criteria],
            "facade": {"roof": "2층 양옥", "entrance": "양식 정면 현관", "signboards": ["明月館本店"]},
            "interior": None,
        },
        {
            "id": "danseongsa_1934_new", "entity_slug": "danseongsa_new", "cls": HSO.EnterableBuilding,
            "label": "단성사 신축 건물 (1934년 흰 벽·둥근 창·650석)", "x": 19.5, "y": 55.0, "w": 24.0, "d": 20.0, "h": 14.0, "orient": 270.0,
            "zone": "walkable", "ep": HSO.Confirmed, "conf": 0.95, "disc": None,
            "vf": "1934-01-01", "vt": "1945-08-15", "arch": "japanese_brick_shop_namchon_1920s",
            "srcs": [src_criteria],
            "facade": {"roof": "모더니즘 평지붕·옥상 첨탑", "walls": "흰 벽", "windows": "둥근 창"},
            "interior": {"rooms": ["650석 유성영화 상영관"]},
        },
        {
            "id": "seolleongtang_house", "entity_slug": "seolleongtang_house", "cls": HSO.EnterableBuilding,
            "label": "종로 남쪽 골목 설렁탕집", "x": 24.0, "y": -32.0, "w": 7.5, "d": 8.0, "h": 4.0, "orient": 0.0,
            "zone": "walkable", "ep": HSO.Generalized, "conf": 0.74, "disc": "추정 (가게 자리·부엌은 1916 개성 사진·1929 글 일반화)",
            "vf": "1916-01-01", "vt": "1935-12-31", "arch": "seolleongtang_alley_eatery_1920s",
            "srcs": [src_interiors, src_criteria], "gen_from": src_gaeseong_kitchen,
            "analogy": "직접 내부 사진 부재로 동시대 조선인 서민 음식점(1916 개성 부엌 건판004333 + 1926 신문 + 1929 상차림 묘사) 일반화",
            "facade": {
                "roof": "낮은 한옥 기와지붕", "entrance": "목조 미닫이문, 문 앞 배달 자전거 거치",
                "signboards": ["雪濃湯 (우→좌, 실제 특정 상호 단정 금지)"], "lighting": "실내 백열구 1~2등",
            },
            "interior": {
                "rooms": ["입구 부뚜막·가마솥 조리 공간", "홀(좁고 긴 목로상·나무 걸상)"],
                "walls": "1926년 1월 바랜 신문지(도부조합 기사) 도배",
                "circulation": "입구 → 가마솥 옆 통과 → 목로 걸상 착석",
            },
        },
        {
            "id": "bookstore_jongno", "entity_slug": "bookstore_jongno", "cls": HSO.EnterableBuilding,
            "label": "종로 큰길가 책방 (영창서관 유형)", "x": -32.0, "y": 21.0, "w": 8.5, "d": 6.5, "h": 5.2, "orient": 180.0,
            "zone": "walkable", "ep": HSO.Generalized, "conf": 0.78, "disc": "추정 (영창서관 유형 참고, 150m 내 번지 미확정으로 상호 미단정)",
            "vf": "1920-01-01", "vt": "1935-12-31", "arch": "urban_hanok_shop_1920s",
            "srcs": [src_interiors, src_criteria], "gen_from": src_interiors,
            "analogy": "종로 2정목 84 영창서관·박문서관 신문광고 및 동시대 종로 서점 묘사 기반 일반화",
            "facade": {
                "roof": "한옥 상점 기와지붕", "entrance": "문 앞 좌판(책을 벌여 놓고 방울로 호객)",
                "signboards": ["書林 / 新舊書籍 (우→좌, 영창서관 단정 금지)"], "lighting": "실내 전등",
            },
            "interior": {
                "rooms": ["목제 책장 진열 공간", "계산대", "벽면 경성시가도·조선민력 게시벽"],
                "circulation": "앞 좌판 → 실내 책장 회람(『개벽』 폐간 빈칸 포함)",
            },
        },
        {
            "id": "hanok_modest", "entity_slug": "hanok_modest", "cls": HSO.EnterableBuilding,
            "label": "골목 한옥 A: 빠듯한 살림 집", "x": 14.0, "y": 68.0, "w": 9.0, "d": 8.0, "h": 3.8, "orient": 180.0,
            "zone": "walkable", "ep": HSO.Generalized, "conf": 0.72, "disc": "추정 (1920년대 돈화문로 도시형 한옥 일반화)",
            "vf": "1920-01-01", "vt": "1938-12-31", "arch": "urban_small_hanok_1920s",
            "srcs": [src_interiors, src_criteria], "gen_from": src_hanok_paper,
            "analogy": "1920년대 돈화문로 일대 도시형 소규모 한옥 필지 개발 및 콘 와지로 민가 스케치 기반 일반화",
            "facade": {"roof": "소규모 기와 한옥", "entrance": "좁은 나무 대문", "lighting": "어두움(등잔불)"},
            "interior": {
                "rooms": ["작은 마당·장독대(빈 김장독)", "온돌방(등잔·화로·밥상)", "부엌(아궁이·부뚜막·물독)"],
                "circulation": "골목 대문 → 마당·댓돌(고무신·짚신) → 온돌방 / 부엌",
            },
        },
        {
            "id": "hanok_intellectual", "entity_slug": "hanok_intellectual", "cls": HSO.EnterableBuilding,
            "label": "골목 한옥 B: 미국 유학파 지식인의 집", "x": 24.0, "y": 68.0, "w": 9.5, "d": 8.5, "h": 4.0, "orient": 180.0,
            "zone": "walkable", "ep": HSO.Generalized, "conf": 0.72, "disc": "추정 (빠듯한 살림 집과 이웃 비교용, 1920년대 도시형 한옥 일반화)",
            "vf": "1920-01-01", "vt": "1938-12-31", "arch": "urban_small_hanok_1920s",
            "srcs": [src_interiors, src_criteria], "gen_from": src_hanok_paper,
            "analogy": "이웃 도시형 한옥 평면 공유 + 1926년 동아·조선일보 유학생 서류/『우라키』/전등 기사 기반 내부 차별화",
            "facade": {"roof": "소규모 기와 한옥", "entrance": "나무 대문", "lighting": "실내 전등 점등(빠듯한 집과 밝기 대비)"},
            "interior": {
                "rooms": ["작은 마당·장독대", "서재 겸 온돌방(전등·책상·유성기·한 식탁)", "부엌"],
                "circulation": "골목 대문 → 마당 → 서재/온돌방 (소품 5종 내외 자연 배치)",
            },
        },
        {
            "id": "pawnshop_sueundong", "entity_slug": "pawnshop", "cls": HSO.EnterableBuilding,
            "label": "수은동 큰길가 전당포", "x": -16.0, "y": 21.0, "w": 7.0, "d": 6.5, "h": 4.8, "orient": 180.0,
            "zone": "walkable", "ep": HSO.Generalized, "conf": 0.70, "disc": "추정 (1926-10-27 수은동 전당포 기사 확인, 번지·내부 1920 장롱가게 사진 일반화)",
            "vf": "1920-01-01", "vt": "1935-12-31", "arch": "urban_hanok_shop_1920s",
            "srcs": [src_interiors], "gen_from": src_furniture_1920,
            "analogy": "수은동 큰길가 전당포 존재 확인 + 1920년 경성 장롱가게 사진(H-TRNS-79888-880)으로 서랍장·계산대 일반화",
            "facade": {"roof": "한옥 상점 기와", "entrance": "목조 출입문", "signboards": ["典當舖 (우→좌, 사건 실상호 배제)"]},
            "interior": {"rooms": ["계산대·철창/격자 카운터", "서랍 많은 장(전당물 보관)"], "circulation": "출입구 → 카운터"},
        },
        {
            "id": "tavern_seonsuljip", "entity_slug": "tavern", "cls": HSO.EnterableBuilding,
            "label": "골목 선술집", "x": 12.0, "y": -32.0, "w": 6.0, "d": 6.5, "h": 3.8, "orient": 0.0,
            "zone": "walkable", "ep": HSO.Estimated, "conf": 0.62, "disc": "추정 (심훈 소설「탈춤」묘사 기반, 거리 위치 미확인)",
            "vf": "1920-01-01", "vt": "1935-12-31", "arch": "seolleongtang_alley_eatery_1920s",
            "srcs": [src_interiors],
            "facade": {"roof": "낮은 기와", "entrance": "열린 문 너머 숯불 석쇠 연기"},
            "interior": {"rooms": ["서서 마시는 긴 상", "술독", "석쇠 화덕"], "circulation": "입구 → 입식 바"},
        },
        {
            "id": "police_box_danseongsa", "entity_slug": "police_box", "cls": HSO.ExteriorOnlyBuilding,
            "label": "단성사 앞 순사 파출소", "x": 16.0, "y": 21.0, "w": 4.5, "d": 4.5, "h": 3.6, "orient": 180.0,
            "zone": "exterior_only", "ep": HSO.Estimated, "conf": 0.72, "disc": "추정 (1926-07-29 매일신보 존재 확인, 건물 모양은 1925 파출소 사진 참고 추정)",
            "vf": "1920-01-01", "vt": "1945-08-15", "arch": "urban_hanok_shop_1920s",
            "srcs": [src_interiors, src_criteria],
            "facade": {"roof": "목조 소형 파출소", "entrance": "붉은 등/경찰 표지, 순사 1~2명 경계", "signboards": ["巡査派出所"]},
            "interior": None,
        },
        {
            "id": "jongno_night_market", "entity_slug": "night_market", "cls": HSO.OpenAirZone,
            "label": "종로 남쪽 길 야시장", "x": -10.0, "y": -14.0, "w": 90.0, "d": 6.0, "h": 2.2, "orient": 90.0,
            "zone": "walkable", "ep": HSO.Confirmed, "conf": 0.85, "disc": None,
            "vf": "1924-04-01", "vt": "1940-10-31", "arch": None,
            "season": "4-10", "h_start": 19, "h_end": 24,
            "srcs": [src_criteria, src_interiors],
            "facade": {"stalls": "종로 남쪽 길변 돗자리 노점 + 가스등 조명(북쪽/단성사 앞 배치 금지)"},
            "interior": None,
        },
        # Map-confirmed footprints with UNKNOWN building identity (EvidenceGap -> Generalization Default!)
        {
            "id": "unknown_lot_jongno_east", "entity_slug": "unknown_lot_east", "cls": HSO.ExteriorOnlyBuilding,
            "label": "종로 북측 미상 필지 A (지도상 존재 확인·업종 사료 공백)", "x": 32.0, "y": 21.0, "w": 8.0, "d": 6.5, "h": 5.0, "orient": 180.0,
            "zone": "exterior_only", "ep": HSO.Generalized, "conf": 0.68,
            "disc": "일반화 추정 (1927 경성시가도 건물 필지 확인, 업종·외관 미상으로 동시대 종로 한옥 상가 디폴트 적용)",
            "vf": "1915-01-01", "vt": "1935-12-31", "arch": "urban_hanok_shop_1920s",
            "role": "unknown_commercial_lot", "faces": "road_jongno",
            "srcs": [src_map_1927], "gen_from": src_map_1927,
            "analogy": "고지도 필지 확인·업종 사료 공백으로 1920년대 종로 한옥 상점 유형(urban_hanok_shop_1920s) 보편 디폴트 추론",
            "facade": {"roof": "기와 팔작/맞배 (디폴트)", "walls": "목재 판벽·회벽 (디폴트)", "signboards": ["미상 상점 (일반화 디폴트)"]},
            "interior": None,
        },
        {
            "id": "unknown_lot_donhwamun_west", "entity_slug": "unknown_lot_west", "cls": HSO.ExteriorOnlyBuilding,
            "label": "돈화문로 서측 미상 필지 B (지도상 존재 확인·업종 사료 공백)", "x": -18.0, "y": 32.0, "w": 7.5, "d": 7.0, "h": 4.5, "orient": 90.0,
            "zone": "exterior_only", "ep": HSO.Generalized, "conf": 0.66,
            "disc": "일반화 추정 (1927 경성시가도 건물 필지 확인, 업종 미상으로 동시대 돈화문로 낮은 가게 디폴트 적용)",
            "vf": "1915-01-01", "vt": "1935-12-31", "arch": "urban_hanok_shop_1920s",
            "role": "unknown_commercial_lot", "faces": "road_donhwamunno",
            "srcs": [src_map_1927], "gen_from": src_map_1927,
            "analogy": "고지도 필지 확인·업종 사료 공백으로 1920년대 돈화문로 1층 한옥 상가 보편 디폴트 추론",
            "facade": {"roof": "낮은 기와지붕 (디폴트)", "walls": "목조 판벽 (디폴트)", "signboards": ["미상 상점 (일반화 디폴트)"]},
            "interior": None,
        },
        # Horizon landmarks (outside 150m block -> horizon_only!)
        {
            "id": "horizon_donhwamun", "entity_slug": "donhwamun", "cls": HSO.HorizonLandmark,
            "label": "창덕궁 돈화문 & 북악산", "x": 0.0, "y": 420.0, "w": 24.0, "d": 12.0, "h": 15.0, "orient": 180.0,
            "zone": "horizon_only", "ep": HSO.Confirmed, "conf": 0.99, "disc": None,
            "vf": "1609-01-01", "vt": "1945-08-15", "arch": None,
            "srcs": [src_map_1927, src_criteria],
            "facade": {"sightline": "돈화문로 북쪽 끝 직선 조망"},
            "interior": None,
        },
        {
            "id": "horizon_ggc_building", "entity_slug": "ggc_building", "cls": HSO.HorizonLandmark,
            "label": "조선총독부 새 청사 (1926-10-01 준공, 드론뷰 지평선)", "x": -1350.0, "y": 650.0, "w": 131.0, "d": 68.0, "h": 54.7, "orient": 180.0,
            "zone": "horizon_only", "ep": HSO.Confirmed, "conf": 0.99, "disc": None,
            "vf": "1926-10-01", "vt": "1945-08-15", "arch": None,
            "srcs": [src_criteria],
            "facade": {"height_body_m": 23.3, "spire_m": 54.7, "length_m": 131.0, "note": "직선 1.5km, 드론뷰에서만 노출·클릭 시 오전 낙성식 컷신"},
            "interior": None,
        },
    ]

    role_by_id = {
        "danseongsa_1918": "theater",
        "danseongsa_1934_new": "theater",
        "myeongwolgwan_1926": "korean_restaurant",
        "myeongwolgwan_1928_new": "korean_restaurant",
        "seolleongtang_house": "seolleongtang_house",
        "bookstore_jongno": "bookstore",
        "hanok_modest": "hanok_modest",
        "hanok_intellectual": "hanok_intellectual",
        "pawnshop_sueundong": "pawnshop",
        "tavern_seonsuljip": "seonsuljip",
        "police_box_danseongsa": "police_box",
        "jongno_night_market": "night_market",
        "unknown_lot_jongno_east": "unknown_commercial_lot",
        "unknown_lot_donhwamun_west": "unknown_commercial_lot",
        "horizon_donhwamun": "horizon_landmark",
        "horizon_ggc_building": "horizon_landmark",
    }
    faces_by_id = {
        "danseongsa_1918": "road_donhwamunno",
        "myeongwolgwan_1926": "road_donhwamunno",
        "bookstore_jongno": "road_jongno",
        "pawnshop_sueundong": "road_jongno",
        "police_box_danseongsa": "road_jongno",
        "unknown_lot_jongno_east": "road_jongno",
        "unknown_lot_donhwamun_west": "road_donhwamunno",
        "seolleongtang_house": "alley_south_eatery",
        "tavern_seonsuljip": "alley_south_eatery",
        "hanok_modest": "alley_north_hanok",
        "hanok_intellectual": "alley_north_hanok",
    }

    for b in buildings:
        u = INST[f"building/{b['id']}"]
        g.add((u, RDF.type, b["cls"]))
        g.add((u, RDFS.label, Literal(b["label"], lang="ko")))
        b_role = b.get("role") or role_by_id.get(b["id"], "unknown_commercial_lot")
        g.add((u, HSO.buildingRole, Literal(b_role)))
        faces_road = b.get("faces") or faces_by_id.get(b["id"])
        if faces_road:
            g.add((u, HSO.facesRoad, INST[f"infra/{faces_road}"]))
        if b["zone"] != "horizon_only":
            g.add((block_danseongsa, HSO.spatiallyContains, u))
        else:
            g.add((gyeongseong, HSO.spatiallyContains, u))
            g.add((u, HSO.locatedIn, block_danseongsa))
        g.add((u, HSO.localX, Literal(str(b["x"]), datatype=XSD.decimal)))
        g.add((u, HSO.localY, Literal(str(b["y"]), datatype=XSD.decimal)))
        g.add((u, HSO.widthM, Literal(str(b["w"]), datatype=XSD.decimal)))
        g.add((u, HSO.depthM, Literal(str(b["d"]), datatype=XSD.decimal)))
        g.add((u, HSO.heightM, Literal(str(b["h"]), datatype=XSD.decimal)))
        g.add((u, HSO.orientationDeg, Literal(str(b["orient"]), datatype=XSD.decimal)))
        dist = round((b["x"]**2 + b["y"]**2)**0.5, 1)
        g.add((u, HSO.distanceFromCenterM, Literal(str(dist), datatype=XSD.decimal)))
        g.add((u, HSO.renderZone, Literal(b["zone"])))
        g.add((u, HSO.hasEpistemicStatus, b["ep"]))
        g.add((u, HSO.confidenceScore, Literal(str(b["conf"]), datatype=XSD.decimal)))
        g.add((u, HSO.validFrom, Literal(b["vf"], datatype=XSD.date)))
        g.add((u, HSO.validTo, Literal(b["vt"], datatype=XSD.date)))
        g.add((u, HSO.culturalContext, Literal("colonial_korean_commercial_bukchon")))
        if b.get("disc"):
            g.add((u, HSO.disclosureLabel, Literal(b["disc"], lang="ko")))
        if b.get("arch"):
            g.add((u, HSO.hasArchetype, INST[f"archetype/{b['arch']}"]))
        if b.get("gen_from"):
            g.add((u, HSO.generalizedFrom, b["gen_from"]))
            g.add((u, HSO.analogyRationale, Literal(b["analogy"], lang="ko")))
        if b.get("season"):
            g.add((u, HSO.activeSeasonMonths, Literal(b["season"])))
            g.add((u, HSO.activeHourStart, Literal(b["h_start"], datatype=XSD.integer)))
            g.add((u, HSO.activeHourEnd, Literal(b["h_end"], datatype=XSD.integer)))
        if b.get("facade"):
            g.add((u, HSO.facadeSpecJson, Literal(json.dumps(b["facade"], ensure_ascii=False))))
        if b.get("interior"):
            g.add((u, HSO.interiorSpecJson, Literal(json.dumps(b["interior"], ensure_ascii=False))))
        for s in b["srcs"]:
            g.add((u, HSO.supportedBy, s))

    # --- Material Objects & Interactions (grounded in 다섯_집_물건_60가지 & 1926_들어갈_공간과_내부_요소) ---
    objects = [
        # Danseongsa
        ("obj_danseong_jubo", HSO.Publication, "단성사 주보 (단색 무료 소책자)", "danseongsa_1918", HSO.Confirmed, 0.95, None, "1920-01-01", "1933-12-31", "무료", "inspect_document", "1926년 단성사 상영 안내 소책자 열람"),
        ("obj_maeil_19261001", HSO.Publication, "매일신보 1926년 10월 1일자 3면 (〈아리랑〉 상영 기사)", "danseongsa_1918", HSO.Confirmed, 0.99, None, "1926-10-01", "1926-10-03", "구독", "inspect_newspaper", "〈아리랑〉 상영 소식·배우 사진·당일 날씨·전등 무료 공사 기사 열람"),
        ("obj_censorship_notice", HSO.Publication, "활동사진 필름 검열 규칙 알림", "danseongsa_1918", HSO.Estimated, 0.72, "추정 (8월 1일 규칙 시행은 확인, 극장 게시 여부는 추정)", "1926-08-01", "1945-08-15", "", "inspect_rule", "1926년 8월 1일 시행 필름 사전검열 규칙 설명"),
        ("obj_arirang_flyer", HSO.Publication, "〈아리랑〉 전단 (압수 사건 설명 병기)", "danseongsa_1918", HSO.Estimated, 0.75, "복원 (10월 3일 압수 기사 근거, 자유 배포 금지)", "1926-10-01", "1926-10-03", "", "inspect_document", "불온 내용으로 압수된 전단 1만 장 사건 해설"),
        # Seolleongtang house
        ("obj_ttukbaegi", HSO.FoodAndUtensil, "뚝배기와 설렁탕 (검붉고 거친 질그릇)", "seolleongtang_house", HSO.Confirmed, 0.94, None, "1910-01-01", "1945-08-15", "10~15전", "inspect_artifact", "사기·유리그릇 아닌 질그릇 뚝배기 고증 및 가격 비교(명월관 1원50전 vs 설렁탕 10~15전)"),
        ("obj_gamasot", HSO.Equipment, "가마솥과 부뚜막", "seolleongtang_house", HSO.Generalized, 0.80, "추정 (솥 확인, 부엌 형태는 1916 개성 사진 일반화)", "1916-01-01", "1945-08-15", "", "inspect_artifact", "하루 종일 끓는 큰 솥(동아 1926-08-24)"),
        ("obj_kkakdugi", HSO.FoodAndUtensil, "깍두기 접시·파·고춧가루·소금", "seolleongtang_house", HSO.Generalized, 0.76, "추정 (1929년 상차림 기록 일반화)", "1920-01-01", "1945-08-15", "", "inspect_artifact", "손님이 직접 간을 맞추는 상차림"),
        ("obj_delivery_bike", HSO.Vehicle, "설렁탕집 배달 자전거", "seolleongtang_house", HSO.Confirmed, 0.88, None, "1926-01-01", "1945-08-15", "", "inspect_artifact", "1926-07-27 조선일보 인사동 설렁탕집 배달 자전거 기사"),
        ("obj_wall_newspaper_butcher", HSO.Publication, "벽에 바른 1월 바랜 신문 (도부조합 다툼 기사)", "seolleongtang_house", HSO.Confirmed, 0.90, None, "1926-01-09", "1926-12-31", "", "inspect_newspaper", "조선일보 1926-01-09·13 경성 도부조합 기사"),
        # Bookstore
        ("obj_nimui_chimmuk", HSO.Publication, "한용운 시집 『님의 침묵』 (1926년 5월)", "bookstore_jongno", HSO.Confirmed, 0.98, None, "1926-05-20", "1936-12-31", "1원 50전", "read_excerpt", "『님의 침묵』 「독자에게」 및 시편 읽기"),
        ("obj_gaebyeok_empty_slot", HSO.AbsentObjectSlot, "『개벽』 진열대의 빈자리 (1926년 8월 발행금지)", "bookstore_jongno", HSO.Confirmed, 0.99, None, "1926-08-01", "1934-10-31", "", "inspect_absence", "1926년 8월 1일 발행금지(72호 중 33회 압수) 사유 열람"),
        ("obj_yorijebeop", HSO.Publication, "이용기 『조선무쌍신식요리제법』", "bookstore_jongno", HSO.Confirmed, 0.95, None, "1924-01-01", "1945-08-15", "", "cross_link", "설렁탕집 음식 문화와 교차 연결"),
        ("obj_okrumong", HSO.Publication, "딱지본 얘기책 『옥루몽』·『옥중화』", "bookstore_jongno", HSO.Confirmed, 0.90, None, "1926-01-01", "1936-12-31", "1원50전 / 45전", "inspect_document", "박문서관 발행 채색 표지 대중소설"),
        ("obj_gyeongseong_map_wall", HSO.Publication, "벽면 경성시가도 & 조선민력(달력)", "bookstore_jongno", HSO.Confirmed, 0.96, None, "1926-01-01", "1926-12-31", "10전", "zoom_out_map", "클릭 시 150m 블록에서 경성 전체 드론뷰로 줌아웃"),
        # Modest Hanok
        ("obj_oil_lamp_news", HSO.EverydayItem, "등잔과 10월 1일자 '전등 공사비 무료' 신문", "hanok_modest", HSO.Confirmed, 0.90, None, "1926-10-01", "1926-10-15", "", "toggle_comparison", "전등 없는 빠듯한 살림과 지식인 집 전등 비교"),
        ("obj_muljige", HSO.EverydayItem, "물지게와 물독", "hanok_modest", HSO.Confirmed, 0.88, None, "1910-01-01", "1940-12-31", "", "inspect_artifact", "1926-07-10 물장수 300여 명 조합 기사"),
        ("obj_dadeumi", HSO.EverydayItem, "다듬잇돌과 방망이", "hanok_modest", HSO.Confirmed, 0.92, None, "1910-01-01", "1945-08-15", "", "inspect_artifact", "1926-01-29 나혜석 글: 삯다듬이 살림"),
        ("obj_rubber_straw_shoes", HSO.EverydayItem, "댓돌 위 고무신과 짚신", "hanok_modest", HSO.Confirmed, 0.92, None, "1922-01-01", "1945-08-15", "", "inspect_artifact", "1926-03-03 별표 고무신 광고 & 짚신 혼용"),
        ("obj_empty_kimjangdok", HSO.EverydayItem, "빈 김장독 (10월 초 김장 전)", "hanok_modest", HSO.Estimated, 0.80, "추정 (계절 고증: 11월 김장 전이라 비어 있음)", "1910-01-01", "1945-08-15", "", "inspect_artifact", "10월 초 계절성 반영"),
        # Intellectual Hanok
        ("obj_electric_light", HSO.EverydayItem, "실내 백열 전등", "hanok_intellectual", HSO.Estimated, 0.78, "추정 (계층 대비용)", "1920-01-01", "1945-08-15", "", "toggle_comparison", "빠듯한 집 등잔과 동일 공간 밝기 비교"),
        ("obj_study_abroad_docs", HSO.Publication, "미국 유학 서류 일체 (여행권·입학승낙서·학비증명서)", "hanok_intellectual", HSO.Confirmed, 0.96, None, "1926-08-27", "1935-12-31", "", "inspect_document", "조선일보 1926-08-27 유학 수속 서류 기사"),
        ("obj_uraki_vol2", HSO.Publication, "미국 유학생회 잡지 『우라키』 제2호 (1926년 9월)", "hanok_intellectual", HSO.Confirmed, 0.97, None, "1926-09-25", "1936-12-31", "55전", "inspect_document", "동아일보 1926-09-25 광고 확인"),
        ("obj_hornless_gramophone", HSO.EverydayItem, "나팔 없는 유성기와 소리판 20장", "hanok_intellectual", HSO.Confirmed, 0.93, None, "1926-01-22", "1945-08-15", "15~18원", "play_info", "동아 1926-01-22: 나팔 없는 모델(나팔 유성기 금지)"),
        ("obj_hidden_shinhanminbo", HSO.Publication, "책 뒤에 숨겨 둔 『신한민보』", "hanok_intellectual", HSO.Estimated, 0.76, "추정 (신문 존재 확인, 숨긴 위치 추정)", "1926-01-17", "1935-12-31", "", "inspect_hidden", "미주 한인 신문 소개 기사(조선 1926-01-17)"),
        # Pawnshop & Tavern
        ("obj_pawned_winter_coat", HSO.EverydayItem, "전당포에 맡긴 겨울옷·전당표", "pawnshop_sueundong", HSO.Estimated, 0.72, "추정 (1926-07 이자 인하 기사 확인, 개별 사연 추정)", "1926-01-01", "1935-12-31", "", "cross_link", "빠듯한 살림 집 빈 옷걸이와 서사 연결"),
        ("obj_grilled_neobiani", HSO.FoodAndUtensil, "석쇠 너비아니와 약주·막걸리 사발", "tavern_seonsuljip", HSO.Generalized, 0.72, "추정 (심훈 소설「탈춤」및 철원 기사 일반화)", "1920-01-01", "1935-12-31", "", "inspect_artifact", "설렁탕집과 구별되는 선술집 음식"),
        # Temporally-sensitive items (EXIST in KG with exact dates so Time-Shift test automatically toggles them!)
        ("obj_byeolgeon_gon", HSO.Publication, "『별건곤』 창간호 (1926년 11월 1일)", "bookstore_jongno", HSO.Confirmed, 0.98, None, "1926-11-01", "1934-06-01", "", "inspect_document", "『개벽』 폐간 후 창간된 대중잡지 (10월 1일에는 출간 전이므로 자동 배제!)"),
        ("obj_baekpal_beonnoe", HSO.Publication, "최남선 시조집 『백팔번뇌』 (1926년 12월)", "bookstore_jongno", HSO.Confirmed, 0.97, None, "1926-12-18", "1936-12-31", "80전", "inspect_document", "12월 출간 (10월 1일 자동 배제)"),
        ("obj_bingsu_summer", HSO.FoodAndUtensil, "얼음과 빙수 (여름 한정)", "seolleongtang_house", HSO.Confirmed, 0.90, None, "1926-06-01", "1926-08-31", "", "inspect_artifact", "여름철 한정 (10월 1일 자동 배제)"),
        ("obj_june10_flyers", HSO.Publication, "6·10 만세 태극기와 격문 6천 장", "hanok_intellectual", HSO.Confirmed, 0.98, None, "1926-06-05", "1926-06-10", "", "cutscene_trigger", "6월 10일 시점에만 활성화 / 10월 1일은 컷신으로만"),
        ("obj_regular_radio_1927", HSO.EverydayItem, "경성방송국 정규 라디오 수신기", "hanok_intellectual", HSO.Confirmed, 0.98, None, "1927-02-16", "1945-08-15", "", "play_info", "1927-02-16 개국 이후에만 배치 가능 (1926년 자동 차단!)"),
        ("obj_city_bus_1928", HSO.Vehicle, "경성부영 시내버스", "road_jongno", HSO.Confirmed, 0.98, None, "1928-04-01", "1945-08-15", "5전", "inspect_vehicle", "1928년 부영버스 개통 이후에만 배치 가능 (1926년 자동 차단!)"),
        # Additional swappable catalog items (for user object customization within building setting scope!)
        ("obj_suyuk_plate", HSO.FoodAndUtensil, "수육 접시와 소주 한 잔 (추가 선택 가능 요리)", "seolleongtang_house", HSO.Generalized, 0.76, "일반화 추정 (1920년대 설렁탕집 안주 기록)", "1916-01-01", "1945-08-15", "20~30전", "inspect_artifact", "설렁탕 외 선택 가능한 1920년대 국밥집 수육·소주 상차림"),
        ("obj_dongailbo_issue", HSO.Publication, "『동아일보』·『조선일보』 가판 묶음", "bookstore_jongno", HSO.Confirmed, 0.95, None, "1920-04-01", "1940-08-10", "5전", "inspect_newspaper", "1920년대 종로 서점·가판대 대표 민족지 열람"),
        ("obj_sinyeoseong_mag", HSO.Publication, "월간지 『신여성』·『어린이』 (개벽사 간행)", "bookstore_jongno", HSO.Confirmed, 0.94, None, "1923-03-20", "1934-06-01", "20전", "inspect_document", "『개벽』 폐간 후에도 서점에 진열 가능한 동시대 잡지"),
        ("obj_bindaetteok_plate", HSO.FoodAndUtensil, "빈대떡·파전과 탁주 주전자", "tavern_seonsuljip", HSO.Generalized, 0.74, "일반화 추정 (1920년대 경성 선술집 안주)", "1916-01-01", "1945-08-15", "10~20전", "inspect_artifact", "선술집에서 너비아니와 교체/병행 가능한 대표 안주"),
        ("obj_pawn_ledger", HSO.EverydayItem, "전당포 대장·주판·먹벼루", "pawnshop_sueundong", HSO.Generalized, 0.78, "일반화 추정 (1920년대 전당포 영업 비품)", "1915-01-01", "1945-08-15", "", "inspect_artifact", "전당물 감정·이자(월 3~4푼) 기록 장부 및 주판"),
        ("obj_pocket_watch", HSO.EverydayItem, "회중시계와 영한사전·만년필", "hanok_intellectual", HSO.Generalized, 0.79, "일반화 추정 (1920년대 지식인 서재 소품)", "1918-01-01", "1945-08-15", "12원", "inspect_artifact", "유학파 지식인 서재에 교체/추가 가능한 근대 문방구"),
    ]
    allowed_roles_by_loc = {
        "danseongsa_1918": "theater",
        "seolleongtang_house": "seolleongtang_house,seonsuljip",
        "bookstore_jongno": "bookstore,hanok_intellectual",
        "hanok_modest": "hanok_modest,hanok_intellectual",
        "hanok_intellectual": "hanok_intellectual",
        "pawnshop_sueundong": "pawnshop",
        "tavern_seonsuljip": "seonsuljip,seolleongtang_house",
        "road_jongno": "road",
    }
    for oid, ocls, olabel, loc_id, ep, conf, disc, vf, vt, price, itype, ipayload in objects:
        u = INST[f"object/{oid}"]
        g.add((u, RDF.type, ocls))
        g.add((u, RDFS.label, Literal(olabel, lang="ko")))
        loc_uri = INST[f"building/{loc_id}"] if not loc_id.startswith("road_") else INST[f"infra/{loc_id}"]
        g.add((u, HSO.locatedIn, loc_uri))
        g.add((u, HSO.allowedInBuildingRole, Literal(allowed_roles_by_loc.get(loc_id, "general"))))
        g.add((u, HSO.hasEpistemicStatus, ep))
        g.add((u, HSO.confidenceScore, Literal(str(conf), datatype=XSD.decimal)))
        g.add((u, HSO.validFrom, Literal(vf, datatype=XSD.date)))
        g.add((u, HSO.validTo, Literal(vt, datatype=XSD.date)))
        g.add((u, HSO.supportedBy, src_interiors))
        if price:
            g.add((u, HSO.priceText, Literal(price, lang="ko")))
        if disc:
            g.add((u, HSO.disclosureLabel, Literal(disc, lang="ko")))
        if ep == HSO.Generalized:
            g.add((u, HSO.analogyRationale, Literal("동시대(1916~1929) 동일 문화권 조선인 생활사료 일반화", lang="ko")))
            g.add((u, HSO.generalizedFrom, src_gaeseong_kitchen))
        # Interaction function
        fn_u = INST[f"interaction/fn_{oid}"]
        g.add((fn_u, RDF.type, HSO.InteractionFunction))
        g.add((fn_u, HSO.interactionType, Literal(itype)))
        g.add((fn_u, HSO.interactionPayload, Literal(ipayload, lang="ko")))
        g.add((u, HSO.hasInteraction, fn_u))

    # --- Social Actors / Demographic Profiles (Danseongsa Bukchon vs Bonjeong Namchon) ---
    actors = [
        ("actor_korean_general", HSO.DemographicGroup, "조선인 거리 행인·관객 (학생·노동자·상인·지식인·기생)",
         "space/danseongsa_150m_block", 0.93, "colonial_korean_commercial_bukchon", HSO.Estimated, 0.82,
         "추정 (종로 북쪽 조선인 중심지 기록 바탕 비율 제안)",
         {"roles": ["학생", "노동자/지게꾼", "상인", "지식인", "기생", "인력거꾼"],
          "costume_autumn": "한복(두루마기·치마저고리)과 양복, 갓과 중절모, 짚신·고무신·구두 혼재; 10월 초 얇은 가을옷(겨울 목도리·흰 상복 금지)",
          "night_market_note": "야시장 여성 손님 다수('여시' 농담 반영)"}),
        ("actor_japanese_minority", HSO.DemographicGroup, "일본인 소수 (순사·관리·통행 상인)",
         "space/danseongsa_150m_block", 0.05, "colonial_korean_commercial_bukchon", HSO.Estimated, 0.80,
         "추정 (역할 기반 소수 배치)",
         {"roles": ["파출소 순사", "임석 경찰", "관리/통행 상인"],
          "costume_autumn": "순사 제복(검·모자), 양복/일부 하오리",
          "behavior": "무기 도난 경계 순찰 및 단성사 변사 해설 감시"}),
        ("actor_modern_woman", HSO.CharacterRole, "양장 단발 신여성 (극장 앞·종로 1~2명)",
         "space/danseongsa_150m_block", 0.015, "colonial_korean_commercial_bukchon", HSO.Estimated, 0.78,
         "추정 (인원 소수 제안)",
         {"roles": ["신여성 관객"], "costume_autumn": "양장·단발·구두 (1~2명 한정)"}),
        ("actor_byeonsa_band", HSO.CharacterRole, "단성사 변사 및 악대 (3~4명)",
         "building/danseongsa_1918", 0.005, "colonial_korean_commercial_bukchon", HSO.Confirmed, 0.90,
         None,
         {"roles": ["변사(성동호 등 유형, 실명 직접 노출 자제)", "악대 3~4명"],
          "costume_autumn": "양복", "behavior": "무성영화 〈아리랑〉 화면 옆 해설 및 반주"}),
    ]
    for aid, acls, alabel, loc_path, ratio, ctx, ep, conf, disc, cspec in actors:
        u = INST[f"actor/{aid}"]
        g.add((u, RDF.type, acls))
        g.add((u, RDFS.label, Literal(alabel, lang="ko")))
        g.add((u, HSO.locatedIn, INST[loc_path]))
        g.add((u, HSO.populationRatio, Literal(str(ratio), datatype=XSD.decimal)))
        g.add((u, HSO.culturalContext, Literal(ctx)))
        g.add((u, HSO.hasEpistemicStatus, ep))
        g.add((u, HSO.confidenceScore, Literal(str(conf), datatype=XSD.decimal)))
        g.add((u, HSO.supportedBy, src_criteria))
        g.add((u, HSO.costumeSpecJson, Literal(json.dumps(cspec, ensure_ascii=False))))
        if disc:
            g.add((u, HSO.disclosureLabel, Literal(disc, lang="ko")))

    # --- Regulatory & Daily Events ---
    events = [
        ("ev_left_traffic_1921", HSO.RegulatoryRule, "조선 좌측통행 시행 (1921-12-01~)", "1921-12-01", "1945-08-15", "space/gyeongseong", "좌측통행 규칙"),
        ("ev_film_censorship_1926", HSO.RegulatoryRule, "활동사진 필름 검열 규칙 시행 (1926-08-01~)", "1926-08-01", "1945-08-15", "space/gyeongseong", "전국 필름 사전검열"),
        ("ev_arirang_premiere", HSO.HistoricalEvent, "단성사 〈아리랑〉 개봉 상영 (1926-10-01 저녁)", "1926-10-01", "1926-10-10", "building/danseongsa_1918", "무성영화 개봉"),
        ("ev_ggc_inauguration", HSO.HistoricalEvent, "조선총독부 새 청사 낙성식 (1926-10-01 오전 10:30, 1,560명)", "1926-10-01", "1926-10-01", "building/horizon_ggc_building", "오전 행사→드론뷰 컷신·대화"),
        ("ev_police_alert_19261001", HSO.HistoricalEvent, "무기 도난 사건 종로서·본정서 경계", "1926-10-01", "1926-10-03", "space/danseongsa_150m_block", "순사 1~2명 경계 자연스러움"),
        ("ev_june10_manse", HSO.HistoricalEvent, "6·10 만세운동 (순종 인산일 단성사 앞 중앙고보생 시위)", "1926-06-10", "1926-06-10", "space/danseongsa_150m_block", "6월 10일 현장/10월 1일은 컷신"),
        ("ev_gagyanal_1926", HSO.HistoricalEvent, "첫 가갸날 기념식 (식도원, 1926-11-04)", "1926-11-04", "1926-11-04", "space/gyeongseong", "1.1km 밖·11월→컷신"),
        ("ev_joseon_expo_1929", HSO.HistoricalEvent, "조선박람회 개최 (경복궁, 1929-09-12~10-31)", "1929-09-12", "1929-10-31", "space/gyeongseong", "1929년 시점 전환 시 활성화"),
    ]
    for eid, ecls, elabel, vf, vt, loc_path, note in events:
        u = INST[f"event/{eid}"]
        g.add((u, RDF.type, ecls))
        g.add((u, RDFS.label, Literal(elabel, lang="ko")))
        g.add((u, HSO.validFrom, Literal(vf, datatype=XSD.date)))
        g.add((u, HSO.validTo, Literal(vt, datatype=XSD.date)))
        g.add((u, HSO.locatedIn, INST[loc_path]))
        g.add((u, HSO.hasEpistemicStatus, HSO.Confirmed))
        g.add((u, HSO.supportedBy, src_criteria))
        g.add((u, RDFS.comment, Literal(note, lang="ko")))

    # --- Formal Negative Knowledge (Exclusion Constraints) ---
    exclusions = [
        ("ex_radio_pre1927", "정규 라디오 방송 (1927-02-16 이전 금지)", "not_yet_existed", "1910-01-01", "1927-02-15", "space/gyeongseong", "정규 경성방송국 개국은 1927-02-16"),
        ("ex_bus_pre1928", "시내버스 (1928년 이전 금지)", "not_yet_existed", "1910-01-01", "1928-03-31", "space/gyeongseong", "경성 부영버스는 1928년 시작"),
        ("ex_dabang_pre1927", "조선인 다방 (1927년 이전 금지)", "not_yet_existed", "1910-01-01", "1926-12-31", "space/gyeongseong", "첫 조선인 다방 카카듀는 1927년"),
        ("ex_hwasin_pre1931", "화신백화점 (1931년 이전 금지)", "not_yet_existed", "1910-01-01", "1930-12-31", "space/jongno_bukchon", "화신백화점은 1931년부터 종로 위치"),
        ("ex_neon_pre1937", "종로 네온사인 (1937년 이전 금지)", "not_yet_existed", "1910-01-01", "1936-12-31", "space/jongno_bukchon", "종로 네온사인 확인은 1937년 화신부터"),
        ("ex_danseongsa_1934_pre", "단성사 1934년 흰 벽·둥근 창 신축 외관", "anachronistic_rebuild", "1910-01-01", "1933-12-31", "space/danseongsa_150m_block", "1934년 신축 건물이므로 1926년 사용 금지"),
        ("ex_myeongwol_1928_pre", "명월관 1928년 2층 양옥 외관", "anachronistic_rebuild", "1910-01-01", "1927-12-31", "space/danseongsa_150m_block", "1928년 1월 준공 건물이므로 1926년 사용 금지"),
        ("ex_tram_1930_models", "1930년형 전차 363호·381호", "not_yet_existed", "1910-01-01", "1929-12-31", "space/gyeongseong", "1930년 도입 차량"),
        ("ex_gungminbok_pre1938", "국민복·몸뻬 (1938년 이전 금지)", "not_yet_existed", "1910-01-01", "1937-12-31", "space/gyeongseong", "전시체제 1938년 이후 복식"),
        ("ex_bright_jongno", "본정식 밝은 가로등 및 일본식 상점가 양식", "wrong_district", "1910-01-01", "1935-12-31", "space/jongno_bukchon", "종로는 남촌(본정)보다 어둡고 조선인 상권임"),
        ("ex_asphalt_jongno", "매끈한 아스팔트 포장도로", "wrong_district", "1910-01-01", "1930-12-31", "space/danseongsa_150m_block", "1920년대 종로는 비포장 흙길"),
        ("ex_right_traffic", "우측통행", "wrong_district", "1921-12-01", "1945-08-15", "space/gyeongseong", "1921-12-01부터 좌측통행 시행"),
        ("ex_north_nightmarket", "종로 북쪽/단성사 앞 야시장 배치", "wrong_district", "1924-01-01", "1940-12-31", "space/danseongsa_150m_block", "야시장은 종로 남쪽 길에 배치"),
        ("ex_mourning_crowd_oct1", "흰 상복 군중 (6월 순종 국장 모습)", "wrong_day_event", "1926-07-01", "1926-12-31", "space/danseongsa_150m_block", "1926년 6월 국장 특수 장면으로 10월 일상 거리 금지"),
        ("ex_rain_fullmoon_oct1", "비 오는 밤·보름달", "wrong_day_event", "1926-10-01", "1926-10-01", "space/gyeongseong", "1926-10-01 맑음, 일몰 18:15, 저녁 무월"),
    ]
    for exid, label, cat, vf, vt, sp_path, reason in exclusions:
        u = INST[f"exclusion/{exid}"]
        g.add((u, RDF.type, HSO.ExclusionConstraint))
        g.add((u, RDFS.label, Literal(label, lang="ko")))
        g.add((u, HSO.exclusionCategory, Literal(cat)))
        g.add((u, HSO.validFrom, Literal(vf, datatype=XSD.date)))
        g.add((u, HSO.validTo, Literal(vt, datatype=XSD.date)))
        g.add((u, HSO.appliesToSpace, INST[sp_path]))
        g.add((u, HSO.exclusionReason, Literal(reason, lang="ko")))
        g.add((u, HSO.supportedBy, src_criteria))

    # ==========================================================================
    # COMPARISON SPACE A (SPACE SHIFT): 1926 Bonjeong / Bank of Chosen Plaza (Namchon)
    # ==========================================================================
    namchon = INST["space/bonjeong_namchon"]
    g.add((namchon, RDF.type, HSO.District))
    g.add((namchon, RDFS.label, Literal("본정·남대문통 조선은행 앞 (남촌 일본인 중심 상권)", lang="ko")))
    g.add((gyeongseong, HSO.spatiallyContains, namchon))
    g.add((namchon, HSO.culturalContext, Literal("colonial_japanese_commercial_namchon")))
    g.add((namchon, HSO.trafficSide, Literal("left")))
    g.add((namchon, HSO.signboardDirection, Literal("RTL")))

    block_bonjeong = INST["space/bonjeong_150m_block"]
    g.add((block_bonjeong, RDF.type, HSO.TargetBlock))
    g.add((block_bonjeong, RDFS.label, Literal("본정·조선은행 앞 150×150m 비교 공간", lang="ko")))
    g.add((namchon, HSO.spatiallyContains, block_bonjeong))
    g.add((block_bonjeong, HSO.blockSizeM, Literal("150.0", datatype=XSD.decimal)))
    g.add((block_bonjeong, HSO.culturalContext, Literal("colonial_japanese_commercial_namchon")))
    g.add((block_bonjeong, HSO.trafficSide, Literal("left")))
    g.add((block_bonjeong, HSO.signboardDirection, Literal("RTL")))
    g.add((block_bonjeong, HSO.hasEpistemicStatus, HSO.Confirmed))
    g.add((block_bonjeong, HSO.supportedBy, src_map_1927))

    b_road = INST["infra/road_namdaemuntong_bonjeong"]
    g.add((b_road, RDF.type, HSO.Road))
    g.add((b_road, RDFS.label, Literal("남대문통(폭 27.3m·보도·가로수) 및 본정통(폭 5.8~7.3m)", lang="ko")))
    g.add((block_bonjeong, HSO.spatiallyContains, b_road))
    g.add((b_road, HSO.localX, Literal("0.0", datatype=XSD.decimal)))
    g.add((b_road, HSO.localY, Literal("0.0", datatype=XSD.decimal)))
    g.add((b_road, HSO.widthM, Literal("27.3", datatype=XSD.decimal)))
    g.add((b_road, HSO.depthM, Literal("150.0", datatype=XSD.decimal)))
    g.add((b_road, HSO.surfaceMaterial, Literal("정비된 보도·가로수·밝은 가로등·전차 교차 광장", lang="ko")))
    g.add((b_road, HSO.hasEpistemicStatus, HSO.Confirmed))
    g.add((b_road, HSO.confidenceScore, Literal("0.94", datatype=XSD.decimal)))
    g.add((b_road, HSO.validFrom, Literal("1915-01-01", datatype=XSD.date)))
    g.add((b_road, HSO.validTo, Literal("1945-08-15", datatype=XSD.date)))
    g.add((b_road, HSO.renderZone, Literal("walkable")))
    g.add((b_road, HSO.culturalContext, Literal("colonial_japanese_commercial_namchon")))
    g.add((b_road, HSO.supportedBy, INST["source/ndl_1454624_urban_planning_1927"]))

    b_bank = INST["building/bank_of_chosen_1912"]
    g.add((b_bank, RDF.type, HSO.ExteriorOnlyBuilding))
    g.add((b_bank, RDFS.label, Literal("조선은행 본점 (석조 르네상스 양식)", lang="ko")))
    g.add((block_bonjeong, HSO.spatiallyContains, b_bank))
    g.add((b_bank, HSO.localX, Literal("-25.0", datatype=XSD.decimal)))
    g.add((b_bank, HSO.localY, Literal("30.0", datatype=XSD.decimal)))
    g.add((b_bank, HSO.widthM, Literal("45.0", datatype=XSD.decimal)))
    g.add((b_bank, HSO.depthM, Literal("30.0", datatype=XSD.decimal)))
    g.add((b_bank, HSO.heightM, Literal("18.0", datatype=XSD.decimal)))
    g.add((b_bank, HSO.distanceFromCenterM, Literal("39.1", datatype=XSD.decimal)))
    g.add((b_bank, HSO.renderZone, Literal("exterior_only")))
    g.add((b_bank, HSO.hasEpistemicStatus, HSO.Confirmed))
    g.add((b_bank, HSO.confidenceScore, Literal("0.96", datatype=XSD.decimal)))
    g.add((b_bank, HSO.validFrom, Literal("1912-01-01", datatype=XSD.date)))
    g.add((b_bank, HSO.validTo, Literal("1945-08-15", datatype=XSD.date)))
    g.add((b_bank, HSO.culturalContext, Literal("colonial_japanese_commercial_namchon")))
    g.add((b_bank, HSO.hasArchetype, INST["archetype/japanese_brick_shop_namchon_1920s"]))
    g.add((b_bank, HSO.supportedBy, src_map_1927))
    g.add((b_bank, HSO.buildingRole, Literal("bank")))
    g.add((b_bank, HSO.facesRoad, b_road))
    g.add((b_bank, HSO.facadeSpecJson, Literal(json.dumps({"style": "화강석 네오르네상스", "lighting": "광장 밝은 가로등"}, ensure_ascii=False))))

    b_shop = INST["building/bonjeong_shop_row"]
    g.add((b_shop, RDF.type, HSO.EnterableBuilding))
    g.add((b_shop, RDFS.label, Literal("본정통 일본식 2층 상점가 (쇼윈도·야경)", lang="ko")))
    g.add((block_bonjeong, HSO.spatiallyContains, b_shop))
    g.add((b_shop, HSO.localX, Literal("22.0", datatype=XSD.decimal)))
    g.add((b_shop, HSO.localY, Literal("-18.0", datatype=XSD.decimal)))
    g.add((b_shop, HSO.widthM, Literal("28.0", datatype=XSD.decimal)))
    g.add((b_shop, HSO.depthM, Literal("10.0", datatype=XSD.decimal)))
    g.add((b_shop, HSO.heightM, Literal("9.5", datatype=XSD.decimal)))
    g.add((b_shop, HSO.distanceFromCenterM, Literal("28.4", datatype=XSD.decimal)))
    g.add((b_shop, HSO.renderZone, Literal("walkable")))
    g.add((b_shop, HSO.hasEpistemicStatus, HSO.Generalized))
    g.add((b_shop, HSO.confidenceScore, Literal("0.82", datatype=XSD.decimal)))
    g.add((b_shop, HSO.disclosureLabel, Literal("일반화 추정 (남촌 본정 상점가 사진·야간경관 연구 기반)", lang="ko")))
    g.add((b_shop, HSO.analogyRationale, Literal("1920년대 본정·남대문통 일본인 상점가 사진 및 야간조명 논문 일반화", lang="ko")))
    g.add((b_shop, HSO.generalizedFrom, src_criteria))
    g.add((b_shop, HSO.validFrom, Literal("1915-01-01", datatype=XSD.date)))
    g.add((b_shop, HSO.validTo, Literal("1945-08-15", datatype=XSD.date)))
    g.add((b_shop, HSO.culturalContext, Literal("colonial_japanese_commercial_namchon")))
    g.add((b_shop, HSO.hasArchetype, INST["archetype/japanese_brick_shop_namchon_1920s"]))
    g.add((b_shop, HSO.supportedBy, src_criteria))
    g.add((b_shop, HSO.buildingRole, Literal("japanese_shop")))
    g.add((b_shop, HSO.facesRoad, b_road))
    g.add((b_shop, HSO.facadeSpecJson, Literal(json.dumps({"style": "적벽돌·목조 2층 쇼윈도 상점", "lighting": "종로보다 월등히 밝은 상점가 조명"}, ensure_ascii=False))))
    g.add((b_shop, HSO.interiorSpecJson, Literal(json.dumps({"rooms": ["유리 쇼윈도 진열실", "다다미 계산 공간", "2층 창고"]}, ensure_ascii=False))))

    b_obj1 = INST["object/obj_bonjeong_porcelain"]
    g.add((b_obj1, RDF.type, HSO.EverydayItem))
    g.add((b_obj1, RDFS.label, Literal("본정 잡화점 일제 양품·시계 진열품", lang="ko")))
    g.add((b_obj1, HSO.locatedIn, b_shop))
    g.add((b_obj1, HSO.allowedInBuildingRole, Literal("japanese_shop")))
    g.add((b_obj1, HSO.hasEpistemicStatus, HSO.Generalized))
    g.add((b_obj1, HSO.confidenceScore, Literal("0.80", datatype=XSD.decimal)))
    g.add((b_obj1, HSO.disclosureLabel, Literal("일반화 추정", lang="ko")))
    g.add((b_obj1, HSO.analogyRationale, Literal("1920년대 본정 잡화점·백화점 쇼윈도 사료 일반화", lang="ko")))
    g.add((b_obj1, HSO.validFrom, Literal("1915-01-01", datatype=XSD.date)))
    g.add((b_obj1, HSO.validTo, Literal("1945-08-15", datatype=XSD.date)))
    g.add((b_obj1, HSO.supportedBy, src_criteria))
    b_fn1 = INST["interaction/fn_obj_bonjeong_porcelain"]
    g.add((b_fn1, RDF.type, HSO.InteractionFunction))
    g.add((b_fn1, HSO.interactionType, Literal("inspect_artifact")))
    g.add((b_fn1, HSO.interactionPayload, Literal("남촌 본정통 상점가 고급 양품 진열 문화 및 북촌 상권과의 소비 격차 해설", lang="ko")))
    g.add((b_obj1, HSO.hasInteraction, b_fn1))

    b_unknown = INST["building/unknown_lot_bonjeong_01"]
    g.add((b_unknown, RDF.type, HSO.ExteriorOnlyBuilding))
    g.add((b_unknown, RDFS.label, Literal("본정통 미상 필지 (지도상 확인·업종 공백)", lang="ko")))
    g.add((block_bonjeong, HSO.spatiallyContains, b_unknown))
    g.add((b_unknown, HSO.buildingRole, Literal("unknown_commercial_lot")))
    g.add((b_unknown, HSO.facesRoad, b_road))
    g.add((b_unknown, HSO.localX, Literal("22.0", datatype=XSD.decimal)))
    g.add((b_unknown, HSO.localY, Literal("12.0", datatype=XSD.decimal)))
    g.add((b_unknown, HSO.widthM, Literal("12.0", datatype=XSD.decimal)))
    g.add((b_unknown, HSO.depthM, Literal("10.0", datatype=XSD.decimal)))
    g.add((b_unknown, HSO.heightM, Literal("9.0", datatype=XSD.decimal)))
    g.add((b_unknown, HSO.distanceFromCenterM, Literal("25.1", datatype=XSD.decimal)))
    g.add((b_unknown, HSO.renderZone, Literal("exterior_only")))
    g.add((b_unknown, HSO.hasEpistemicStatus, HSO.Generalized))
    g.add((b_unknown, HSO.confidenceScore, Literal("0.72", datatype=XSD.decimal)))
    g.add((b_unknown, HSO.disclosureLabel, Literal("일반화 추정 (남촌 본정 일본식 상가 디폴트)", lang="ko")))
    g.add((b_unknown, HSO.analogyRationale, Literal("남촌 본정 권역 동일 문화권 유형(japanese_brick_shop_namchon_1920s)에서 자동 디폴트 추론", lang="ko")))
    g.add((b_unknown, HSO.generalizedFrom, src_criteria))
    g.add((b_unknown, HSO.validFrom, Literal("1915-01-01", datatype=XSD.date)))
    g.add((b_unknown, HSO.validTo, Literal("1945-08-15", datatype=XSD.date)))
    g.add((b_unknown, HSO.culturalContext, Literal("colonial_japanese_commercial_namchon")))
    g.add((b_unknown, HSO.hasArchetype, INST["archetype/japanese_brick_shop_namchon_1920s"]))
    g.add((b_unknown, HSO.supportedBy, src_map_1927))

    b_actor = INST["actor/namchon_crowd"]
    g.add((b_actor, RDF.type, HSO.DemographicGroup))
    g.add((b_actor, RDFS.label, Literal("남촌 본정 행인 (일본인 상인·거주민 다수 + 구경 온 조선인 학생·여성)", lang="ko")))
    g.add((b_actor, HSO.locatedIn, block_bonjeong))
    g.add((b_actor, HSO.populationRatio, Literal("0.70", datatype=XSD.decimal)))
    g.add((b_actor, HSO.culturalContext, Literal("colonial_japanese_commercial_namchon")))
    g.add((b_actor, HSO.hasEpistemicStatus, HSO.Generalized))
    g.add((b_actor, HSO.disclosureLabel, Literal("일반화 추정", lang="ko")))
    g.add((b_actor, HSO.analogyRationale, Literal("경성부 남촌(본정) 일본인 밀집 상권 및 본정 구경 풍속 사료 기반", lang="ko")))
    g.add((b_actor, HSO.costumeSpecJson, Literal(json.dumps({"dominant": "기모노·양복 다수, 구경 온 조선인 한복·학생복 혼재"}, ensure_ascii=False))))
    g.add((b_actor, HSO.supportedBy, src_criteria))

    # ==========================================================================
    # COMPARISON SPACE B (ERA & REGION SHIFT): 1790 Late Joseon Hanyang Yukuijeon
    # ==========================================================================
    src_yukuijeon = INST["source/curated_joseon_1790_sijeon"]
    g.add((src_yukuijeon, RDF.type, HSO.CuratedRuleSource))
    g.add((src_yukuijeon, RDF.type, HSO.HistoricalSource))
    g.add((src_yukuijeon, RDFS.label, Literal("1790년(정조 14년) 한양 운종가 육의전 시전 행랑 고증 모델 (범용성 검증용)", lang="ko")))
    g.add((src_yukuijeon, HSO.hasDateSemantics, HSO.SurveyReferenceDate))
    g.add((src_yukuijeon, HSO.hasLicensePolicy, HSO.KOGL1))
    g.add((src_yukuijeon, HSO.sourceYearStart, Literal(1750, datatype=XSD.integer)))
    g.add((src_yukuijeon, HSO.sourceYearEnd, Literal(1850, datatype=XSD.integer)))

    hanyang = INST["space/hanyang_1790"]
    g.add((hanyang, RDF.type, HSO.MacroRegion))
    g.add((hanyang, RDFS.label, Literal("한성부(한양, 조선 후기)", lang="ko")))
    block_yukuijeon = INST["space/yukuijeon_1790_block"]
    g.add((block_yukuijeon, RDF.type, HSO.TargetBlock))
    g.add((block_yukuijeon, RDFS.label, Literal("운종가 육의전 150×150m (1790년 범용성 검증 공간)", lang="ko")))
    g.add((hanyang, HSO.spatiallyContains, block_yukuijeon))
    g.add((block_yukuijeon, HSO.blockSizeM, Literal("150.0", datatype=XSD.decimal)))
    g.add((block_yukuijeon, HSO.culturalContext, Literal("late_joseon_hanyang_sijeon")))
    g.add((block_yukuijeon, HSO.trafficSide, Literal("unregulated")))
    g.add((block_yukuijeon, HSO.signboardDirection, Literal("TTB")))
    g.add((block_yukuijeon, HSO.hasEpistemicStatus, HSO.Generalized))
    g.add((block_yukuijeon, HSO.disclosureLabel, Literal("일반화 추정", lang="ko")))
    g.add((block_yukuijeon, HSO.analogyRationale, Literal("조선 후기 도성도 및 시전 행랑 고증 연구 기반", lang="ko")))
    g.add((block_yukuijeon, HSO.supportedBy, src_yukuijeon))

    y_road = INST["infra/road_unjongga_1790"]
    g.add((y_road, RDF.type, HSO.Road))
    g.add((y_road, RDFS.label, Literal("운종가 대로 (황토 흙길·배수로)", lang="ko")))
    g.add((block_yukuijeon, HSO.spatiallyContains, y_road))
    g.add((y_road, HSO.localX, Literal("0.0", datatype=XSD.decimal)))
    g.add((y_road, HSO.localY, Literal("0.0", datatype=XSD.decimal)))
    g.add((y_road, HSO.widthM, Literal("18.0", datatype=XSD.decimal)))
    g.add((y_road, HSO.depthM, Literal("150.0", datatype=XSD.decimal)))
    g.add((y_road, HSO.surfaceMaterial, Literal("비포장 황토길, 전차·전신주 없음", lang="ko")))
    g.add((y_road, HSO.hasEpistemicStatus, HSO.Confirmed))
    g.add((y_road, HSO.confidenceScore, Literal("0.90", datatype=XSD.decimal)))
    g.add((y_road, HSO.validFrom, Literal("1412-01-01", datatype=XSD.date)))
    g.add((y_road, HSO.validTo, Literal("1898-12-31", datatype=XSD.date)))
    g.add((y_road, HSO.renderZone, Literal("walkable")))
    g.add((y_road, HSO.culturalContext, Literal("late_joseon_hanyang_sijeon")))
    g.add((y_road, HSO.supportedBy, src_yukuijeon))

    y_bldg = INST["building/yukuijeon_sijeon_haengnang"]
    g.add((y_bldg, RDF.type, HSO.EnterableBuilding))
    g.add((y_bldg, RDFS.label, Literal("육의전 시전 행랑 (선전·면포전)", lang="ko")))
    g.add((block_yukuijeon, HSO.spatiallyContains, y_bldg))
    g.add((y_bldg, HSO.localX, Literal("15.0", datatype=XSD.decimal)))
    g.add((y_bldg, HSO.localY, Literal("18.0", datatype=XSD.decimal)))
    g.add((y_bldg, HSO.widthM, Literal("36.0", datatype=XSD.decimal)))
    g.add((y_bldg, HSO.depthM, Literal("8.0", datatype=XSD.decimal)))
    g.add((y_bldg, HSO.heightM, Literal("5.2", datatype=XSD.decimal)))
    g.add((y_bldg, HSO.distanceFromCenterM, Literal("23.4", datatype=XSD.decimal)))
    g.add((y_bldg, HSO.renderZone, Literal("walkable")))
    g.add((y_bldg, HSO.hasEpistemicStatus, HSO.Generalized))
    g.add((y_bldg, HSO.confidenceScore, Literal("0.84", datatype=XSD.decimal)))
    g.add((y_bldg, HSO.disclosureLabel, Literal("일반화 추정", lang="ko")))
    g.add((y_bldg, HSO.analogyRationale, Literal("18세기 한양 시전 행랑 발굴 및 회화 사료 기반", lang="ko")))
    g.add((y_bldg, HSO.generalizedFrom, src_yukuijeon))
    g.add((y_bldg, HSO.validFrom, Literal("1700-01-01", datatype=XSD.date)))
    g.add((y_bldg, HSO.validTo, Literal("1898-12-31", datatype=XSD.date)))
    g.add((y_bldg, HSO.culturalContext, Literal("late_joseon_hanyang_sijeon")))
    g.add((y_bldg, HSO.hasArchetype, INST["archetype/late_joseon_sijeon_haengnang_1790"]))
    g.add((y_bldg, HSO.supportedBy, src_yukuijeon))
    g.add((y_bldg, HSO.buildingRole, Literal("sijeon_haengnang")))
    g.add((y_bldg, HSO.facesRoad, y_road))
    g.add((y_bldg, HSO.facadeSpecJson, Literal(json.dumps({"roof": "기와 행랑", "entrance": "판문 개방 좌판", "lighting": "청사초롱·기름등잔(전등 없음)"}, ensure_ascii=False))))
    g.add((y_bldg, HSO.interiorSpecJson, Literal(json.dumps({"rooms": ["비단·면포 진열 마루", "안방/창고"]}, ensure_ascii=False))))

    y_obj = INST["object/obj_sangpyeong_tongbo"]
    g.add((y_obj, RDF.type, HSO.EverydayItem))
    g.add((y_obj, RDFS.label, Literal("상평통보 엽전 꾸러미 & 비단 필", lang="ko")))
    g.add((y_obj, HSO.locatedIn, y_bldg))
    g.add((y_obj, HSO.allowedInBuildingRole, Literal("sijeon_haengnang")))
    g.add((y_obj, HSO.hasEpistemicStatus, HSO.Confirmed))
    g.add((y_obj, HSO.confidenceScore, Literal("0.95", datatype=XSD.decimal)))
    g.add((y_obj, HSO.validFrom, Literal("1678-01-01", datatype=XSD.date)))
    g.add((y_obj, HSO.validTo, Literal("1894-12-31", datatype=XSD.date)))
    g.add((y_obj, HSO.supportedBy, src_yukuijeon))
    y_fn = INST["interaction/fn_obj_sangpyeong_tongbo"]
    g.add((y_fn, RDF.type, HSO.InteractionFunction))
    g.add((y_fn, HSO.interactionType, Literal("inspect_artifact")))
    g.add((y_fn, HSO.interactionPayload, Literal("18세기 말 한양 육의전 상평통보 화폐 거래 및 비단·면포 시전 물가 해설", lang="ko")))
    g.add((y_obj, HSO.hasInteraction, y_fn))

    y_obj2 = INST["object/obj_sijeon_measure"]
    g.add((y_obj2, RDF.type, HSO.EverydayItem))
    g.add((y_obj2, RDFS.label, Literal("포백척(布帛尺)과 목제 저울", lang="ko")))
    g.add((y_obj2, HSO.locatedIn, y_bldg))
    g.add((y_obj2, HSO.allowedInBuildingRole, Literal("sijeon_haengnang")))
    g.add((y_obj2, HSO.hasEpistemicStatus, HSO.Generalized))
    g.add((y_obj2, HSO.confidenceScore, Literal("0.82", datatype=XSD.decimal)))
    g.add((y_obj2, HSO.disclosureLabel, Literal("일반화 추정", lang="ko")))
    g.add((y_obj2, HSO.analogyRationale, Literal("조선 후기 시전 도량형 유물 기반 일반화", lang="ko")))
    g.add((y_obj2, HSO.validFrom, Literal("1700-01-01", datatype=XSD.date)))
    g.add((y_obj2, HSO.validTo, Literal("1898-12-31", datatype=XSD.date)))
    g.add((y_obj2, HSO.supportedBy, src_yukuijeon))
    y_fn2 = INST["interaction/fn_obj_sijeon_measure"]
    g.add((y_fn2, RDF.type, HSO.InteractionFunction))
    g.add((y_fn2, HSO.interactionType, Literal("inspect_artifact")))
    g.add((y_fn2, HSO.interactionPayload, Literal("시전에서 옷감 길이를 재던 조선 후기 포백척 및 도량형 설명", lang="ko")))
    g.add((y_obj2, HSO.hasInteraction, y_fn2))

    y_actor = INST["actor/yukuijeon_merchants"]
    g.add((y_actor, RDF.type, HSO.DemographicGroup))
    g.add((y_actor, RDFS.label, Literal("조선 시전 상인·양반·보부상·가마꾼", lang="ko")))
    g.add((y_actor, HSO.locatedIn, block_yukuijeon))
    g.add((y_actor, HSO.populationRatio, Literal("1.0", datatype=XSD.decimal)))
    g.add((y_actor, HSO.culturalContext, Literal("late_joseon_hanyang_sijeon")))
    g.add((y_actor, HSO.hasEpistemicStatus, HSO.Confirmed))
    g.add((y_actor, HSO.confidenceScore, Literal("0.92", datatype=XSD.decimal)))
    g.add((y_actor, HSO.costumeSpecJson, Literal(json.dumps({"dominant": "갓·도포·저고리·치마·짚신·미투리 (양복·고무신·전등 없음)"}, ensure_ascii=False))))
    g.add((y_actor, HSO.supportedBy, src_yukuijeon))

    y_ex = INST["exclusion/ex_electricity_1790"]
    g.add((y_ex, RDF.type, HSO.ExclusionConstraint))
    g.add((y_ex, RDFS.label, Literal("전등·전차·양복·고무신 (1790년 조선 후기 금지)", lang="ko")))
    g.add((y_ex, HSO.exclusionCategory, Literal("not_yet_existed")))
    g.add((y_ex, HSO.validFrom, Literal("1392-01-01", datatype=XSD.date)))
    g.add((y_ex, HSO.validTo, Literal("1875-12-31", datatype=XSD.date)))
    g.add((y_ex, HSO.appliesToSpace, hanyang))
    g.add((y_ex, HSO.exclusionReason, Literal("개항 이전 근대 문물 전면 금지", lang="ko")))
    g.add((y_ex, HSO.supportedBy, src_yukuijeon))


def run_etl() -> Dict:
    KG_DIR.mkdir(exist_ok=True)
    g_canon = make_graph()
    build_canonical_spaces_and_rules(g_canon)
    weather_n = ingest_weather_1926(g_canon)
    ndl_stats = ingest_ndl_road_widths_and_transit(g_canon)
    gap_n = ingest_evidence_gaps(g_canon)

    g_archive = make_graph()
    verified_n = ingest_verified_primary_sources(g_archive)
    sqlite_n = ingest_sqlite_archive_slice(g_archive)

    # Merge into unified KG and run Entity Resolution
    g_merged = make_graph()
    for t in g_canon:
        g_merged.add(t)
    for t in g_archive:
        g_merged.add(t)

    er_report = resolve_entities_in_graph(g_merged)

    g_canon.serialize(destination=str(KG_DIR / "canonical_kg.ttl"), format="turtle")
    g_archive.serialize(destination=str(KG_DIR / "archive_evidence_kg.ttl"), format="turtle")
    g_merged.serialize(destination=str(KG_DIR / "unified_kg.ttl"), format="turtle")

    summary = {
        "canonical_triples": len(g_canon),
        "archive_triples": len(g_archive),
        "unified_triples": len(g_merged),
        "weather_days": weather_n,
        "ndl_stats": ndl_stats,
        "evidence_gaps": gap_n,
        "verified_primary_sources": verified_n,
        "sqlite_archive_items": sqlite_n,
        "entity_resolution": {
            "alias_links_added": er_report.alias_links_added,
            "archive_id_merges": er_report.archive_id_merges,
            "same_as_links_added": er_report.same_as_links_added,
            "event_clusters_merged": er_report.event_clusters_merged,
            "merged_pairs_sample": er_report.merged_pairs[:10],
            "homonym_warnings": er_report.homonym_warnings,
        },
    }
    (KG_DIR / "etl_summary.json").write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8")
    return summary


if __name__ == "__main__":
    res = run_etl()
    print(json.dumps(res, ensure_ascii=False, indent=2))
