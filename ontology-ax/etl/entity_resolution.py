"""Entity Resolution & Variant Orthography Canonicalization for Historical Knowledge Graphs.

Handles:
1. Multilingual / Hanja / Archaic Korean orthography normalization (skos:altLabel)
2. Toponym disambiguation (e.g., 京城 Gyeongseong/Seoul vs 鏡城 Gyeongseong/Hamgyeongbuk-do)
3. Cross-source archive ID deduplication (H-TRNS-*, CNTS-*, 건판*, E00*)
4. Republished duplicate photo linking (owl:sameAs, e.g. 1925_75529-807 == 1926_74680-804)
5. Event deduplication across 36년사 / 연표 / 주요 사건 56
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Dict, List, Optional, Set, Tuple

from rdflib import Graph, Literal, Namespace, RDF, RDFS, OWL, URIRef
from rdflib.namespace import SKOS

HSO = Namespace("https://w3id.org/hso/core#")
INST = Namespace("https://w3id.org/hso/resource/")

# Canonical entity alias dictionary (era-extensible via config/KG)
CANONICAL_ALIASES: Dict[str, Dict[str, object]] = {
    "danseongsa": {
        "pref_ko": "단성사",
        "pref_en": "Danseongsa Theater",
        "alts": ["團成社", "단셩사", "단성사 극장", "Tansungsa", "Tansung Cinema"],
    },
    "myeongwolgwan": {
        "pref_ko": "명월관 본점",
        "pref_en": "Myeongwolgwan Main Branch",
        "alts": ["明月館", "明月館本店", "명월관"],
    },
    "jongno": {
        "pref_ko": "종로",
        "pref_en": "Jongno Street",
        "alts": ["鍾路", "종로통", "鍾路通", "종로 큰길"],
    },
    "donhwamunno": {
        "pref_ko": "돈화문로",
        "pref_en": "Donhwamun-ro",
        "alts": ["敦化門路", "돈화문 앞길", "창덕궁 입구 길"],
    },
    "seolleongtang": {
        "pref_ko": "설렁탕",
        "pref_en": "Seolleongtang",
        "alts": ["설넝탕", "설농탕", "雪濃湯"],
    },
    "tram": {
        "pref_ko": "전차",
        "pref_en": "Streetcar / Tram",
        "alts": ["電車", "뎐차", "전기궤도", "電氣軌道"],
    },
    "yeongchang_seogwan": {
        "pref_ko": "영창서관",
        "pref_en": "Yeongchang Seogwan Bookstore",
        "alts": ["永昌書館", "永昌書舘"],
    },
    "gyeongseong_seoul": {
        "pref_ko": "경성부(京城)",
        "pref_en": "Gyeongseong (Seoul)",
        "alts": ["京城", "京城府", "서울", "한성"],
        "disjoint_from": ["鏡城", "함경북도 경성"],
    },
    "bonjeong": {
        "pref_ko": "본정(충무로)",
        "pref_en": "Honmachi / Bonjeong",
        "alts": ["本町", "혼마찌", "본정통", "남촌"],
    },
    "arirang_film": {
        "pref_ko": "아리랑(1926 영화)",
        "pref_en": "Arirang (1926 Silent Film)",
        "alts": ["新映畵 아리랑", "〈아리랑〉", "아리랑 활동사진"],
    },
    "gaebyeok": {
        "pref_ko": "개벽",
        "pref_en": "Gaebyeok Magazine",
        "alts": ["開闢", "『개벽』"],
    },
}

# Verified republished identical photographs (from 0_출처 목록.xlsx forensic audit)
KNOWN_IDENTICAL_SOURCES: List[Tuple[str, str, str]] = [
    (
        "H-TRNS-75529-807",
        "H-TRNS-74680-804",
        "1925년『朝鮮』과 1926년『半島の翠綠』에 재수록된 동일 사진(전차·자전거·행인 위치 완전 일치)",
    ),
]


@dataclass
class ResolutionReport:
    alias_links_added: int = 0
    archive_id_merges: int = 0
    same_as_links_added: int = 0
    event_clusters_merged: int = 0
    homonym_warnings: List[str] = field(default_factory=list)
    merged_pairs: List[Dict[str, str]] = field(default_factory=list)


def normalize_text(text: str) -> str:
    """Normalize whitespace and punctuation for matching."""
    return re.sub(r"[\s·ㆍ・\-_「」『』〈〉《》\[\]()（）\"']", "", (text or "")).lower()


def is_gyeongseong_seoul(text: str) -> bool:
    """Disambiguate 京城(Seoul) from 鏡城(Hamgyeongbuk-do)."""
    if not text:
        return False
    if "鏡城" in text or "함경북도" in text:
        return False
    return any(tok in text for tok in ["京城", "경성부", "서울", "종로", "鍾路", "수은동", "授恩洞", "돈의동", "敦義洞", "본정", "本町"])


def resolve_entities_in_graph(g: Graph) -> ResolutionReport:
    """Run entity resolution on an RDF graph: attach skos:altLabel, link owl:sameAs duplicates, cluster events."""
    report = ResolutionReport()

    # 1. Attach canonical skos:prefLabel & skos:altLabel to matching resources in the KG
    #    Match against rdfs:label (excluding HistoricalSource / EvidenceGap so aliases attach to domain entities)
    domain_subjects: List[Tuple[URIRef, str]] = []
    for s, _, lbl in g.triples((None, RDFS.label, None)):
        if (s, RDF.type, HSO.HistoricalSource) in g or (s, RDF.type, HSO.EvidenceGap) in g:
            continue
        domain_subjects.append((s, str(lbl)))

    for slug, info in CANONICAL_ALIASES.items():
        disjoint_terms: List[str] = info.get("disjoint_from", [])  # type: ignore[assignment]
        match_tokens = [info["pref_ko"]] + list(info["alts"])  # type: ignore[arg-type]
        matched_uris: Set[URIRef] = set()

        direct_uri = INST[f"entity/{slug}"]
        if (direct_uri, None, None) in g:
            matched_uris.add(direct_uri)

        for subj, lbl in domain_subjects:
            if any(dt in lbl for dt in disjoint_terms):
                continue
            if any(tok in lbl for tok in match_tokens if len(str(tok)) >= 2):
                matched_uris.add(subj)

        for uri in matched_uris:
            g.add((uri, SKOS.prefLabel, Literal(info["pref_ko"], lang="ko")))
            g.add((uri, SKOS.prefLabel, Literal(info["pref_en"], lang="en")))
            for alt in info["alts"]:  # type: ignore[union-attr]
                g.add((uri, SKOS.altLabel, Literal(alt)))
                report.alias_links_added += 1

    # 2. Index sources by archiveId to detect duplicate representations
    by_archive_id: Dict[str, List[URIRef]] = {}
    for s, _, aid in g.triples((None, HSO.archiveId, None)):
        key = str(aid).strip()
        if not key or key in ("해당 없음", "페이지에 없음"):
            continue
        by_archive_id.setdefault(key, []).append(s)

    for aid, uris in by_archive_id.items():
        if len(uris) > 1:
            canonical = sorted(uris, key=str)[0]
            for dup in sorted(uris, key=str)[1:]:
                g.add((dup, OWL.sameAs, canonical))
                report.archive_id_merges += 1
                report.same_as_links_added += 1
                report.merged_pairs.append({"type": "archive_id", "id": aid, "dup": str(dup), "canonical": str(canonical)})

    # 3. Link known republished identical photographs (e.g. H-TRNS-75529-807 == H-TRNS-74680-804)
    for id_a, id_b, note in KNOWN_IDENTICAL_SOURCES:
        uris_a = by_archive_id.get(id_a, [])
        uris_b = by_archive_id.get(id_b, [])
        if uris_a and uris_b:
            g.add((uris_b[0], OWL.sameAs, uris_a[0]))
            g.add((uris_b[0], HSO.limitationNote, Literal(note, lang="ko")))
            report.same_as_links_added += 1
            report.merged_pairs.append({"type": "republished_photo", "a": id_a, "b": id_b, "note": note})

    # 4. Event deduplication by (validFrom date + canonical keyword signature)
    event_buckets: Dict[Tuple[str, str], List[URIRef]] = {}
    key_signatures = [
        ("아리랑", "arirang"),
        ("낙성식", "ggc_inauguration"),
        ("총독부", "ggc_inauguration"),
        ("만세", "june10_movement"),
        ("6·10", "june10_movement"),
        ("가갸날", "gagyanal"),
        ("개벽", "gaebyeok_ban"),
        ("전단", "arirang_flyer_seizure"),
        ("선전지", "arirang_flyer_seizure"),
    ]
    for ev in g.subjects(RDF.type, HSO.HistoricalEvent):
        dt = g.value(ev, HSO.validFrom)
        lbl = str(g.value(ev, RDFS.label) or "")
        if not dt:
            continue
        sig = None
        for kw, code in key_signatures:
            if kw in lbl:
                sig = code
                break
        if sig:
            event_buckets.setdefault((str(dt), sig), []).append(ev)

    for (dt_str, sig), evs in event_buckets.items():
        if len(evs) > 1:
            canonical = sorted(evs, key=str)[0]
            for dup in sorted(evs, key=str)[1:]:
                g.add((dup, OWL.sameAs, canonical))
                report.event_clusters_merged += 1
                report.same_as_links_added += 1
                report.merged_pairs.append({"type": "event_cluster", "date": dt_str, "sig": sig, "dup": str(dup), "canonical": str(canonical)})

    # 5. Homonym audit (flag any source mentioning 鏡城 mistakenly linked to Seoul)
    for src in g.subjects(RDF.type, HSO.HistoricalSource):
        lbl = str(g.value(src, RDFS.label) or "")
        if "鏡城" in lbl:
            report.homonym_warnings.append(f"Homonym detected (鏡城 vs 京城): {src} ({lbl})")

    return report
