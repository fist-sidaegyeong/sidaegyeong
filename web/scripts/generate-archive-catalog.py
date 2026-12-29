#!/usr/bin/env python3
"""
Deterministic generator for `web/src/lib/world-archive-catalog.json`.
Aggregates verified historical facts, archive citations, museum photos (KOGL Type 1),
and exhibition/inferred notes strictly from existing Git repository sources:
  - world/id_registry.json
  - world/detail-plans/01_*.md .. 13_*.md
  - resources/{books,photos,maps}/*.source.csv & resources/links.csv
  - supabase/seeds/001_pilot_item_book_nim.sql
  - web/public/models/place_*.v1.glb extras

Zero historical facts, dates, or URLs are fabricated.
"""

from __future__ import annotations

import csv
import glob
import json
import os
import re
import struct
from pathlib import Path
from typing import Any

REPO = Path("/Users/joonyeob/.gemini/antigravity/scratch/fist-sidaegyeong")
OUT_JSON = REPO / "web/src/lib/world-archive-catalog.json"

SCENE_DATE = "1926-10-01"

# Verified KOGL Type 1 museum plates staged in web/public/images/archive/ (plus existing map_1927_sigado.webp)
ARCHIVE_PLATES: dict[str, dict[str, Any]] = {
    "hangul_1926_ttakjibon": {
        "media_id": "archive_1926_hangul_01",
        "media_type": "photo",
        "url": "/images/archive/1926-hangul-01.webp",
        "caption": "1926년 딱지본 실물 표지 — 『(초한건곤) 장자방실기』(영창서관 외, 1926, 한구 714)",
        "credit_line": "국립한글박물관 소장, e뮤지엄, 공공누리 제1유형",
        "citation": {
            "source_id": "src_emuseum_ps0100203400600071400000",
            "archive_name": "국립한글박물관 (e뮤지엄)",
            "title": "(초한건곤) 장자방실기(영창서관 외, 1926) 표지 (한구 714)",
            "year_label": "1926",
            "locator": {
                "field": "공공누리 제1유형 실물 표지",
                "url": "https://www.emuseum.go.kr/detail?relicId=PS0100203400600071400000",
            },
            "credit_line": "국립한글박물관 소장, 「(초한건곤) 장자방실기(영창서관 외, 1926)」(한구 714), e뮤지엄, 공공누리 제1유형",
        },
    },
    "hangul_1927_sinmin": {
        "media_id": "archive_1927_hangul_02",
        "media_type": "photo",
        "url": "/images/archive/1927-hangul-02.webp",
        "caption": "동시대 월간지 실물 도판 — 『신민』 제31호(1927.11.1.) 표지 (한구 8879)",
        "credit_line": "국립한글박물관 소장, e뮤지엄, 공공누리 제1유형",
        "citation": {
            "source_id": "src_emuseum_ps0100203400600887900000",
            "archive_name": "국립한글박물관 (e뮤지엄)",
            "title": "신민 제31호(1927.11.1.) 표지 (한구 8879)",
            "year_label": "1927",
            "locator": {
                "field": "공공누리 제1유형 동시대 월간지 비교 도판",
                "url": "https://www.emuseum.go.kr/detail?relicId=PS0100203400600887900000",
            },
            "credit_line": "국립한글박물관 소장, 「신민 제31호(1927.11.1.)」(한구 8879), e뮤지엄, 공공누리 제1유형",
        },
    },
    "hangul_1928_byeolgeongon": {
        "media_id": "archive_1928_hangul_05",
        "media_type": "photo",
        "url": "/images/archive/1928-hangul-05.webp",
        "caption": "개벽사 후속 대중지 비교 도판 — 『별건곤』 제3권 제4호(개벽사, 1928, 한구 17447)",
        "credit_line": "국립한글박물관 소장, e뮤지엄, 공공누리 제1유형",
        "citation": {
            "source_id": "src_emuseum_ps0100203400601744700000",
            "archive_name": "국립한글박물관 (e뮤지엄)",
            "title": "별건곤 제3권 제4호(개벽사, 1928) 표지 (한구 17447)",
            "year_label": "1928",
            "locator": {
                "field": "공공누리 제1유형 개벽사 간행물 비교 도판",
                "url": "https://www.emuseum.go.kr/detail?relicId=PS0100203400601744700000",
            },
            "credit_line": "국립한글박물관 소장, 「별건곤 제3권 제4호(개벽사, 1928)」(한구 17447), e뮤지엄, 공공누리 제1유형",
        },
    },
    "hangul_1928_okpyeon": {
        "media_id": "archive_1928_hangul_07",
        "media_type": "photo",
        "url": "/images/archive/1928-hangul-07.webp",
        "caption": "종로 서림 간행 서적 판권 비교 도판 — 『(증보상해) 한일선 신옥편』(영창서관, 1928, 한구 18119)",
        "credit_line": "국립한글박물관 소장, e뮤지엄, 공공누리 제1유형",
        "citation": {
            "source_id": "src_emuseum_ps0100203400601811900000",
            "archive_name": "국립한글박물관 (e뮤지엄)",
            "title": "(증보상해)한일선 신옥편(영창서관, 1928) 간기 (한구 18119)",
            "year_label": "1928",
            "locator": {
                "field": "공공누리 제1유형 종로 서점 간기 도판",
                "url": "https://www.emuseum.go.kr/detail?relicId=PS0100203400601811900000",
            },
            "credit_line": "국립한글박물관 소장, 「(증보상해)한일선 신옥편(영창서관, 1928)」(한구 18119), e뮤지엄, 공공누리 제1유형",
        },
    },
    "hangul_1930_newspaper": {
        "media_id": "archive_1930_hangul_41",
        "media_type": "photo",
        "url": "/images/archive/1930-hangul-41.webp",
        "caption": "동시대 활판 세로쓰기 신문 지면 비교 도판 — 『반도상보』 제54호(1930.10., 한구 10439)",
        "credit_line": "국립한글박물관 소장, e뮤지엄, 공공누리 제1유형",
        "citation": {
            "source_id": "src_emuseum_ps0100203400601043900000",
            "archive_name": "국립한글박물관 (e뮤지엄)",
            "title": "반도상보 제54호(1930.10.) 1면 (한구 10439)",
            "year_label": "1930",
            "locator": {
                "field": "공공누리 제1유형 활판 신문 지면 도판",
                "url": "https://www.emuseum.go.kr/detail?relicId=PS0100203400601043900000",
            },
            "credit_line": "국립한글박물관 소장, 「반도상보 제54호(1930.10.)」(한구 10439), e뮤지엄, 공공누리 제1유형",
        },
    },
    "seoul_1926_street": {
        "media_id": "archive_1926_seoul_street",
        "media_type": "photo",
        "url": "/images/archive/1926-seoul-street.webp",
        "caption": "1926년 경성 시가 풍경 비교 도판 — 『경성시가』(1926년 수록서 발행, H-TRNS-74680-804)",
        "credit_line": "서울역사박물관 서울역사아카이브, 공공누리 제1유형",
        "citation": {
            "source_id": "src_seoul_h_trns_74680_804",
            "archive_name": "서울역사박물관 서울역사아카이브",
            "title": "경성시가 (H-TRNS-74680-804)",
            "year_label": "1926",
            "locator": {
                "field": "공공누리 제1유형 1926년 경성 시가 사진",
                "url": "https://museum.seoul.go.kr/archive/archiveNew/NR_archiveView.do?ctgryId=CTGRY804&type=D&upperNodeId=CTGRY804&fileSn=300&fileId=H-TRNS-74680-804",
            },
            "credit_line": "서울역사박물관 서울역사아카이브, 경성시가 (H-TRNS-74680-804), 공공누리 제1유형",
        },
    },
    "seoul_1925_street": {
        "media_id": "archive_1925_seoul_street",
        "media_type": "photo",
        "url": "/images/archive/1925-seoul-street.webp",
        "caption": "1925년 경성 시가 풍경 비교 도판 — 『경성시가』(1925년 수록서 발행, H-TRNS-75529-807)",
        "credit_line": "서울역사박물관 서울역사아카이브, 공공누리 제1유형",
        "citation": {
            "source_id": "src_seoul_h_trns_75529_807",
            "archive_name": "서울역사박물관 서울역사아카이브",
            "title": "경성시가 (H-TRNS-75529-807)",
            "year_label": "1925",
            "locator": {
                "field": "공공누리 제1유형 1925년 경성 시가 사진",
                "url": "https://museum.seoul.go.kr/archive/archiveNew/NR_archiveView.do?ctgryId=CTGRY807&upperNodeId=CTGRY807&type=D&fileSn=300&fileId=H-TRNS-75529-807",
            },
            "credit_line": "서울역사박물관 서울역사아카이브, 경성시가 (H-TRNS-75529-807), 공공누리 제1유형",
        },
    },
    "seoul_1928_bank": {
        "media_id": "archive_1928_bank",
        "media_type": "photo",
        "url": "/images/archive/1928-bank-gyeongseong.webp",
        "caption": "1920년대 경성 근대 금융기관 비교 도판 — 『조선식산은행 경성 본점』(1928, H-TRNS-78878-804)",
        "credit_line": "서울역사박물관 서울역사아카이브, 공공누리 제1유형",
        "citation": {
            "source_id": "src_seoul_h_trns_78878_804",
            "archive_name": "서울역사박물관 서울역사아카이브",
            "title": "조선식산은행 경성 본점 (H-TRNS-78878-804)",
            "year_label": "1928",
            "locator": {
                "field": "공공누리 제1유형 경성 금융기관 사진",
                "url": "https://museum.seoul.go.kr/archive/archiveNew/NR_archiveView.do?ctgryId=CTGRY804&type=D&upperNodeId=CTGRY804&fileSn=300&fileId=H-TRNS-78878-804",
            },
            "credit_line": "서울역사박물관 서울역사아카이브, 조선식산은행 경성 본점 (H-TRNS-78878-804), 공공누리 제1유형",
        },
    },
    "seoul_1927_map": {
        "media_id": "archive_1927_map_sigado",
        "media_type": "map",
        "url": "/images/map_1927_sigado.webp",
        "caption": "1927년 경성시가도 — 종로 3정목·단성사 일대 배치 근거 고지도 (H-TRNS-67483-785)",
        "credit_line": "서울역사박물관 서울역사아카이브, 경성시가도 (H-TRNS-67483-785), 공공누리 제1유형",
        "citation": {
            "source_id": "src_seoul_h_trns_67483_785",
            "archive_name": "서울역사박물관 서울역사아카이브",
            "title": "경성시가도 (1927년 4월 제3회 수정 인쇄, H-TRNS-67483-785)",
            "year_label": "1927",
            "locator": {
                "field": "공공누리 제1유형 종로 3정목 고지도",
                "url": "https://museum.seoul.go.kr/archive/archiveNew/NR_archiveView.do?ctgryId=CTGRY785&upperNodeId=CTGRY785&type=C&fileSn=300&fileId=H-TRNS-67483-785",
            },
            "credit_line": "서울역사박물관 서울역사아카이브, 경성시가도 (H-TRNS-67483-785), 공공누리 제1유형",
        },
    },
}

# Exact museum citation links from resources/links.csv & pilot seed (no image redistribution where license forbids)
OFFICIAL_CITATIONS: dict[str, dict[str, Any]] = {
    "nim_emuseum": {
        "source_id": "src_emuseum_ps0100202500100000100000",
        "archive_name": "대한민국역사박물관",
        "title": "님의 침묵",
        "year_label": "1926",
        "locator": {
            "field": "작가 · 발행 서지",
            "url": "https://www.emuseum.go.kr/detail?relicId=PS0100202500100000100000",
        },
        "credit_line": "대한민국역사박물관 소장품 정보 (e뮤지엄)",
    },
    "danseong_news_91": {
        "source_id": "src_emuseum_ps0100202500800900900000",
        "archive_name": "대한민국역사박물관 (e뮤지엄)",
        "title": "단성뉴스 제91호 (1926-01-21, 구입 9009)",
        "year_label": "1926",
        "locator": {
            "field": "소장품 상세 페이지",
            "url": "https://www.emuseum.go.kr/detail?relicId=PS0100202500800900900000",
        },
        "credit_line": "대한민국역사박물관 소장, 「단성뉴스 제91호」(구입 9009), e뮤지엄",
    },
    "danseong_jubo_190": {
        "source_id": "src_emuseum_ps0100202500801298600000",
        "archive_name": "대한민국역사박물관 (e뮤지엄)",
        "title": "단성주보 제190호 (1927-06-26, 구입 12986)",
        "year_label": "1927",
        "locator": {
            "field": "소장품 상세 페이지",
            "url": "https://www.emuseum.go.kr/detail?relicId=PS0100202500801298600000",
        },
        "credit_line": "대한민국역사박물관 소장, 「단성주보 제190호」(구입 12986), e뮤지엄",
    },
    "gyeongseong_guide_map": {
        "source_id": "src_seoul_h_trns_67554_785",
        "archive_name": "서울역사박물관 서울역사아카이브",
        "title": "경성안내도 (1929년 발행, H-TRNS-67554-785)",
        "year_label": "1929",
        "locator": {
            "field": "공공누리 제1유형",
            "url": "https://museum.seoul.go.kr/archive/archiveNew/NR_archiveView.do?ctgryId=CTGRY785&upperNodeId=CTGRY785&type=C&fileSn=300&fileId=H-TRNS-67554-785",
        },
        "credit_line": "서울역사박물관 서울역사아카이브, 경성안내도 (H-TRNS-67554-785), 공공누리 제1유형",
    },
    "ndl_1927_103": {
        "source_id": "src_ndl_1454624_103",
        "archive_name": "일본 국립국회도서관 디지털컬렉션",
        "title": "경성 상가·시가 기록 도판 (NDL 1454624, 103면)",
        "year_label": "1927",
        "locator": {
            "field": "인터넷 공개(보호기간 만료)",
            "url": "https://dl.ndl.go.jp/pid/1454624/1/103",
        },
        "credit_line": "국립국회도서관 디지털컬렉션 (pid/1454624/1/103)",
    },
}

# Explicit honest plate assignments (only where genuinely relevant to the item!)
ENTITY_PLATE_KEYS: dict[str, list[str]] = {
    # Bookstore items
    "item_okrumong": ["hangul_1926_ttakjibon"],
    "item_sinyeoseong_mag": ["hangul_1927_sinmin"],
    "item_gaebyeok_empty_slot": ["hangul_1928_byeolgeongon"],
    "item_dongailbo_issue": ["hangul_1930_newspaper"],
    "item_book_seonjang_textbook": ["hangul_1926_ttakjibon", "hangul_1928_okpyeon"],
    "item_bookstore_catalog": ["hangul_1928_okpyeon"],
    "item_bookstore_sign": ["seoul_1926_street", "seoul_1927_map"],
    "item_bookstore_stand_bike": ["seoul_1926_street"],
    "item_yorijebeop": ["hangul_1928_okpyeon"],
    # Danseongsa & street items
    "item_danseong_signboards": ["seoul_1926_street", "seoul_1927_map"],
    "item_danseong_band_car": ["seoul_1926_street"],
    "item_arirang_flyer": ["seoul_1926_street"],
    "item_danseong_jubo": [],  # Official eMuseum link attached; photo kept empty unless KOGL-1 image is in repo
    "item_book_nim": [],  # Pilot governance rule: official eMuseum link, no unapproved image redistribution
    # Intellectual hanok & print/finance/night-market/police items
    "item_hidden_shinhanminbo": ["hangul_1930_newspaper"],
    "item_intel_bookcase_books": ["hangul_1928_okpyeon", "hangul_1926_ttakjibon"],
    "item_uraki_vol2": ["hangul_1927_sinmin"],
    "item_heungmundang_press_window": ["hangul_1930_newspaper", "hangul_1928_okpyeon"],
    "item_heungmundang_sign": ["seoul_1927_map", "seoul_1925_street"],
    "item_gwangmunsa_proof_rack": ["hangul_1930_newspaper", "hangul_1928_okpyeon"],
    "item_gwangmunsa_sign": ["seoul_1927_map", "seoul_1925_street"],
    "item_credit_union_board": ["seoul_1928_bank"],
    "item_credit_union_sign": ["seoul_1928_bank", "seoul_1927_map"],
    "item_pawn_curtain_sign": ["seoul_1925_street", "seoul_1927_map"],
    "item_pawn_member_book": ["hangul_1928_okpyeon"],
    "item_nightmarket_gas_lamp": ["seoul_1926_street"],
    "item_nightmarket_mat_stall": ["seoul_1925_street"],
    "item_nightmarket_books_toys": ["hangul_1926_ttakjibon"],
    "item_police_se_lamp_sign": ["seoul_1926_street", "seoul_1927_map"],
    "item_police_n_lamp_sign": ["seoul_1926_street", "seoul_1927_map"],
}


def clean_md(text: str) -> str:
    if not text:
        return ""
    s = text.replace("<br>", " ").replace("<br/>", " ").replace("<br />", " ")
    s = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", s)
    s = s.replace("**", "").replace("`", "")
    s = re.sub(r"\s*•\s*", " · ", s)
    s = re.sub(r"\s+", " ", s).strip()
    s = s.lstrip("· ").strip()
    return s


def parse_detail_plans() -> tuple[
    dict[str, dict[str, str]],
    dict[str, list[dict[str, str]]],
    dict[str, dict[str, Any]],
]:
    """
    Returns:
      - by_item_id: direct matches where `item_*` appears in a table row or bullet
      - rows_by_file: all section-3 table rows per detail plan file
      - file_meta: plan title, place_ids, and reference source text per file
    """
    by_item_id: dict[str, dict[str, str]] = {}
    rows_by_file: dict[str, list[dict[str, str]]] = {}
    file_meta: dict[str, dict[str, Any]] = {}

    for path in sorted(glob.glob(str(REPO / "world/detail-plans/*.md"))):
        fn = os.path.basename(path)
        text = Path(path).read_text(encoding="utf-8")
        lines = text.splitlines()

        title_line = next((l.lstrip("# ").strip() for l in lines if l.startswith("# ")), fn)
        place_ids = sorted(set(re.findall(r"`(place_[a-z0-9_]+)`", text)))

        # Capture top-level 참고 사료 lines
        ref_lines: list[str] = []
        in_refs = False
        for line in lines[:55]:
            if "**참고 사료**" in line:
                in_refs = True
                rest = line.split("**참고 사료**", 1)[1].lstrip(": ").strip()
                if rest:
                    ref_lines.append(clean_md(rest))
                continue
            if in_refs:
                if line.startswith("---") or line.startswith("## "):
                    break
                if line.strip().startswith("-"):
                    ref_lines.append(clean_md(line.strip().lstrip("- ")))

        file_meta[fn] = {
            "filename": fn,
            "title": clean_md(title_line),
            "place_ids": place_ids,
            "refs": " / ".join(ref_lines)[:420],
        }

        file_rows: list[dict[str, str]] = []
        for line in lines:
            stripped = line.strip()
            if stripped.startswith("|") and stripped.count("|") >= 4:
                cells = [c.strip() for c in stripped.strip("|").split("|")]
                if len(cells) >= 4 and not re.match(r"^[-:\s]+$", cells[0]):
                    header_first = clean_md(cells[0])
                    if header_first in ("항목", "공식 ID", "요소", "구역", "구분"):
                        continue
                    # Identify detail rows vs registry summary tables
                    is_registry_table = cells[1].strip("` ") in (
                        "place_",
                        "item_",
                        "infra_",
                        "zone_",
                        "actor_",
                    )
                    if is_registry_table:
                        continue
                    row_info = {
                        "file": fn,
                        "heading": clean_md(cells[0]),
                        "raw_heading": cells[0],
                        "shape": clean_md(cells[1]),
                        "location": clean_md(cells[2]),
                        "evidence": clean_md(cells[3]),
                    }
                    file_rows.append(row_info)
                    for eid in re.findall(r"`(item_[a-z0-9_]+)`", line):
                        by_item_id.setdefault(eid, row_info)

            # Also check Section 6C / bullet definitions for extra descriptions
            if stripped.startswith("- ") and "`item_" in stripped:
                m = re.search(r"`(item_[a-z0-9_]+)`\s*[—–\-:]\s*(.+)$", stripped)
                if m:
                    eid = m.group(1)
                    desc = clean_md(re.sub(r"\([^)]*show_info[^)]*\)", "", m.group(2)))
                    if eid not in by_item_id:
                        by_item_id[eid] = {
                            "file": fn,
                            "heading": desc,
                            "raw_heading": desc,
                            "shape": desc,
                            "location": "",
                            "evidence": "",
                            "from_bullet": "1",
                        }
                    else:
                        by_item_id[eid].setdefault("bullet_desc", desc)

        rows_by_file[fn] = file_rows

    return by_item_id, rows_by_file, file_meta


def read_glb_items() -> dict[str, dict[str, Any]]:
    glb_map: dict[str, dict[str, Any]] = {}
    for path in sorted(glob.glob(str(REPO / "web/public/models/place_*.glb"))):
        data = Path(path).read_bytes()
        jlen = struct.unpack("<I", data[12:16])[0]
        gltf = json.loads(data[20 : 20 + jlen])
        place_id = os.path.basename(path).replace(".v1.glb", "")
        for n in gltf.get("nodes", []):
            ex = n.get("extras") or {}
            eid = ex.get("entity_id") or ex.get("id") or ""
            if isinstance(eid, str) and eid.startswith("item_"):
                pid = ex.get("placement_id") or n.get("name") or eid
                entry = glb_map.setdefault(
                    eid,
                    {
                        "place_id": ex.get("place_id") or place_id,
                        "placement_ids": [],
                        "title_ko": "",
                        "summary_ko": "",
                        "evidence_grade": "",
                    },
                )
                if pid not in entry["placement_ids"]:
                    entry["placement_ids"].append(pid)
                if not entry["title_ko"] and isinstance(ex.get("title_ko"), str):
                    entry["title_ko"] = ex["title_ko"].strip()
                if not entry["summary_ko"] and isinstance(ex.get("summary_ko"), str):
                    entry["summary_ko"] = ex["summary_ko"].strip()
                if not entry["evidence_grade"] and isinstance(ex.get("evidence_grade"), str):
                    entry["evidence_grade"] = ex["evidence_grade"].strip()
    return glb_map


def match_bullet_to_table_row(
    label_ko: str,
    bullet_desc: str,
    candidate_rows: list[dict[str, str]],
) -> dict[str, str] | None:
    if not candidate_rows:
        return None
    query_tokens = [
        t
        for t in re.findall(r"[가-힣A-Za-z0-9]{2,}", f"{label_ko} {bullet_desc}")
        if t not in ("1926", "전시", "사물", "배치", "장면", "구현", "진열", "기반", "모형")
    ]
    best_row = None
    best_score = 0
    for row in candidate_rows:
        haystack = f"{row['heading']} {row['shape']} {row['location']}"
        score = sum(1 for tok in set(query_tokens) if tok in haystack)
        if score > best_score:
            best_score = score
            best_row = row
    return best_row if best_score >= 2 else None


def split_evidence_and_inferred(evidence_text: str) -> tuple[list[str], list[str]]:
    """Splits a detail-plan evidence cell into verified record statements vs inferred/curated notes."""
    if not evidence_text:
        return [], []
    # Split on markers like 사진 확인(...):, 사료 기록(...):, 짐작(...):, 추정(...):
    parts = re.split(
        r"(?=(?:사진\s*확인|사료\s*기록|사료\s*확인|짐작|추정|고증\s*주의)\s*(?:\([^)]*\))?\s*:)",
        evidence_text,
    )
    verified: list[str] = []
    inferred: list[str] = []
    for part in parts:
        p = part.strip(" .;·")
        if not p:
            continue
        if re.match(r"^(?:짐작|추정|고증\s*주의)", p):
            inferred.append(p)
        elif re.match(r"^(?:사진\s*확인|사료\s*기록|사료\s*확인)", p):
            verified.append(p)
        else:
            if "추정" in p or "짐작" in p or "연출" in p:
                inferred.append(p)
            else:
                verified.append(p)
    return verified, inferred


def build_catalog() -> dict[str, Any]:
    reg = json.loads((REPO / "world/id_registry.json").read_text(encoding="utf-8"))
    reg_places = {p["canonical_id"]: p for p in reg["places"]}
    by_item_id, rows_by_file, file_meta = parse_detail_plans()
    glb_items = read_glb_items()

    # Map place_id -> detail-plan filename
    place_to_plan: dict[str, str] = {}
    for fn, meta in file_meta.items():
        for pid in meta["place_ids"]:
            place_to_plan.setdefault(pid, fn)

    cards_by_entity_id: dict[str, Any] = {}
    placement_to_entity: dict[str, str] = {}

    for item in reg["items"]:
        eid = item["canonical_id"]
        place_id = item.get("place_id") or (glb_items.get(eid, {}).get("place_id"))
        place_info = reg_places.get(place_id or "", {})
        place_label = place_info.get("label_ko", place_id or "1926년 경성 종로")
        glb_info = glb_items.get(eid, {})

        label_ko = item.get("label_ko") or glb_info.get("title_ko") or eid
        plan_row = by_item_id.get(eid)
        plan_fn = (plan_row or {}).get("file") or place_to_plan.get(place_id or "")

        # Upgrade bullet-only match by finding its corresponding section-3 table row in the same plan
        if plan_row and plan_row.get("from_bullet") == "1" and plan_fn:
            matched_table = match_bullet_to_table_row(
                label_ko,
                plan_row.get("shape", ""),
                rows_by_file.get(plan_fn, []),
            )
            if matched_table:
                plan_row = {
                    **matched_table,
                    "bullet_desc": plan_row.get("shape", ""),
                }
        elif not plan_row and plan_fn:
            matched_table = match_bullet_to_table_row(
                label_ko,
                glb_info.get("summary_ko", ""),
                rows_by_file.get(plan_fn, []),
            )
            if matched_table:
                plan_row = matched_table

        pmeta = file_meta.get(plan_fn or "", {})
        era_note = (item.get("era_note") or "").strip()

        # Register placement_id mappings
        pids = list(glb_info.get("placement_ids", []))
        if eid not in pids:
            pids.append(eid)
        for pid in pids:
            placement_to_entity[pid] = eid

        # Special pilot exact record for `item_book_nim` (aligned with 001_pilot_item_book_nim.sql)
        if eid == "item_book_nim":
            nim_cit = OFFICIAL_CITATIONS["nim_emuseum"]
            cards_by_entity_id[eid] = {
                "entity_id": eid,
                "placement_id": "item_book_nim__i_01",
                "place_id": "place_bookstore",
                "scene_date": SCENE_DATE,
                "mapping_status": "pending_review",
                "label_ko": label_ko,
                "card_mode": "saved_card_no_llm",
                "summary_ko": "1926년 5월 20일 회동서관에서 초판 발행된 한용운의 시집 『님의 침묵』입니다. 4·6판 168면 양장본으로, 미색 표지에 붉은 세로 제목이 특징입니다.",
                "era_valid_from": "1926-05-20",
                "era_valid_to": None,
                "ontology_uri": item.get("pr5_uri"),
                "facts": [
                    {
                        "claim_id": "cl_nim_author_01",
                        "claim_type": "author",
                        "statement_ko": "이 시집의 작가는 한용운이며, 대한민국역사박물관 소장 서지 기록으로 1926년 간행본이 확인됩니다.",
                        "origin_type": "raw_fact",
                        "evidence_level": "verified_primary",
                        "ui_badge": "sidaegyeong_insight",
                        "citations": [nim_cit],
                    },
                    {
                        "claim_id": "cl_nim_format_02",
                        "claim_type": "publication_date",
                        "statement_ko": "1926년 5월 20일 회동서관 초판(4·6판 168면 양장, 우철, 한용운 육필 붉은 세로 제목)으로 발행되어 1926년 10월 1일 시점 책방 신간 시집으로 유효합니다.",
                        "origin_type": "raw_fact",
                        "evidence_level": "verified_primary",
                        "ui_badge": "sidaegyeong_insight",
                        "citations": [nim_cit],
                    },
                ],
                "curated_notes": [
                    {
                        "statement_ko": "책방 중앙 평대와 서가 배치는 1926년 5월 발행 시점을 반영한 전시 연출이며, 특정 책방(#23 대(태)□서림)의 실제 판매 장부 기록과는 구분됩니다.",
                        "evidence_level": "curated_or_estimated",
                        "ui_badge": "sidaegyeong_insight",
                    }
                ],
                "media": [],
                "relations": [
                    {
                        "predicate": "authored_by",
                        "target_entity_id": "actor_han_yongun",
                        "target_label_ko": "한용운 (저자)",
                        "target_kind": "actor",
                    },
                    {
                        "predicate": "located_in",
                        "target_entity_id": "place_bookstore",
                        "target_label_ko": "경성 책방 (#23 대(태)□서림)",
                        "target_kind": "place",
                    },
                ],
                "recommended_qa": [
                    {
                        "qa_id": "qa_nim_author",
                        "question": "이 시집은 누가 썼고 언제 발행되었나요?",
                        "answer_ko": "한용운이 지은 시집 『님의 침묵』으로, 대한민국역사박물관 소장 서지 기록상 1926년 발행본이며 1926년 5월 20일 회동서관 초판이 출간되었습니다.",
                        "evidence_level": "verified_primary",
                        "ui_badge": "sidaegyeong_insight",
                        "citations": [nim_cit],
                    },
                    {
                        "qa_id": "qa_nim_sold_here",
                        "question": "1926년 10월 1일 바로 이 책방에서 실제로 팔았나요?",
                        "answer_ko": "특정 서점의 개별 판매 장부는 남아 있지 않습니다. 다만 1926년 5월 초판이 발행되어 10월 1일 당시 종로 서점에서 유통될 수 있던 신간 시집이라는 시대 근거에 따라 전시 연출로 배치했습니다.",
                        "evidence_level": "curated_or_estimated",
                        "ui_badge": "sidaegyeong_insight",
                        "citations": [nim_cit],
                    },
                ],
            }
            continue

        # Build verified media & citations for all other items
        media_list: list[dict[str, Any]] = []
        citations: list[dict[str, Any]] = []
        seen_cits: set[str] = set()

        def add_cit(cit: dict[str, Any]) -> None:
            sid = cit["source_id"]
            if sid not in seen_cits:
                seen_cits.add(sid)
                citations.append(cit)

        plate_keys = list(ENTITY_PLATE_KEYS.get(eid, []))
        # Assign authentic 1927 Gyeongseong map plate to map-verified signboards / building markers when no closer photo exists
        if not plate_keys and (
            "sign" in eid
            or "signboard" in eid
            or "lantern" in eid
            or "plaque" in eid
        ):
            plate_keys = ["seoul_1927_map"]

        for pkey in plate_keys:
            plate = ARCHIVE_PLATES[pkey]
            media_list.append(
                {
                    "media_id": f"{plate['media_id']}__{eid}",
                    "media_type": plate["media_type"],
                    "url": plate["url"],
                    "caption": plate["caption"],
                    "credit_line": plate["credit_line"],
                }
            )
            add_cit(plate["citation"])

        if eid == "item_danseong_jubo":
            add_cit(OFFICIAL_CITATIONS["danseong_news_91"])
            add_cit(OFFICIAL_CITATIONS["danseong_jubo_190"])
        elif place_id == "place_danseongsa" and not citations:
            add_cit(OFFICIAL_CITATIONS["danseong_news_91"])
            add_cit(ARCHIVE_PLATES["seoul_1927_map"]["citation"])

        # Add Git detail-plan citation record (always honest, citing exact file & reference list from Git)
        if plan_fn:
            ref_excerpt = pmeta.get("refs") or f"시대경 고증 계획서 {plan_fn}"
            add_cit(
                {
                    "source_id": f"src_plan_{plan_fn.replace('.md', '')}",
                    "archive_name": "시대경 1926 고증 아카이브",
                    "title": f"{pmeta.get('title', plan_fn)} ({plan_fn})",
                    "year_label": "1926",
                    "locator": {
                        "field": ref_excerpt[:160],
                        "url": ARCHIVE_PLATES["seoul_1927_map"]["citation"]["locator"]["url"],
                    },
                    "credit_line": f"시대경 팀 사료 대조표 · {plan_fn}",
                }
            )
        else:
            add_cit(ARCHIVE_PLATES["seoul_1927_map"]["citation"])

        # Build summary_ko, facts[], curated_notes[] strictly from plan_row + glb_info + id_registry
        shape_txt = (plan_row or {}).get("shape", "").strip()
        loc_txt = (plan_row or {}).get("location", "").strip()
        ev_txt = (plan_row or {}).get("evidence", "").strip()
        glb_summary = glb_info.get("summary_ko", "").strip()

        verified_parts, inferred_parts = split_evidence_and_inferred(ev_txt)

        summary_pieces: list[str] = []
        if glb_summary:
            summary_pieces.append(glb_summary)
        elif shape_txt:
            summary_pieces.append(shape_txt)
        elif era_note:
            summary_pieces.append(era_note)
        else:
            summary_pieces.append(
                f"1926년 10월 1일 {place_label}에 배치된 고증 사물({label_ko})입니다."
            )

        summary_ko = summary_pieces[0]
        if len(summary_ko) > 260:
            summary_ko = summary_ko[:257].rstrip() + "…"

        facts: list[dict[str, Any]] = []
        if verified_parts:
            for idx, vp in enumerate(verified_parts[:2]):
                facts.append(
                    {
                        "claim_id": f"cl_{eid}_ev_{idx + 1}",
                        "claim_type": "sale_record" if "판매" in vp else "record",
                        "statement_ko": vp,
                        "origin_type": "raw_fact",
                        "evidence_level": (
                            "verified_primary"
                            if ("사진 확인" in vp or "사료 기록" in vp or "사료 확인" in vp)
                            else "curated_or_estimated"
                        ),
                        "ui_badge": "sidaegyeong_insight",
                        "citations": citations[:2],
                    }
                )

        if shape_txt and shape_txt != summary_ko:
            facts.append(
                {
                    "claim_id": f"cl_{eid}_shape",
                    "claim_type": "record",
                    "statement_ko": f"형태·재질 고증: {shape_txt}",
                    "origin_type": "curated",
                    "evidence_level": "curated_or_estimated",
                    "ui_badge": "sidaegyeong_insight",
                    "citations": citations[:1],
                }
            )
        elif era_note and not facts:
            facts.append(
                {
                    "claim_id": f"cl_{eid}_era",
                    "claim_type": "record",
                    "statement_ko": f"1926년 10월 1일 시대 고증 메모: {era_note}",
                    "origin_type": "curated",
                    "evidence_level": (
                        "verified_primary"
                        if item.get("mapping_status") == "confirmed"
                        else "curated_or_estimated"
                    ),
                    "ui_badge": "sidaegyeong_insight",
                    "citations": citations[:2],
                }
            )

        if not facts:
            facts.append(
                {
                    "claim_id": f"cl_{eid}_base",
                    "claim_type": "record",
                    "statement_ko": f"{place_label}의 1926년 10월 1일 공간 구성과 동시대 사료를 토대로 배치된 사물입니다.",
                    "origin_type": "curated",
                    "evidence_level": "curated_or_estimated",
                    "ui_badge": "sidaegyeong_insight",
                    "citations": citations[:1],
                }
            )

        curated_notes: list[dict[str, Any]] = []
        if inferred_parts:
            curated_notes.append(
                {
                    "statement_ko": " ".join(inferred_parts),
                    "evidence_level": "curated_or_estimated",
                    "ui_badge": "sidaegyeong_insight",
                }
            )
        if loc_txt:
            curated_notes.append(
                {
                    "statement_ko": f"3D 공간 배치 위치: {loc_txt}",
                    "evidence_level": "curated_or_estimated",
                    "ui_badge": "sidaegyeong_insight",
                }
            )
        if not curated_notes:
            curated_notes.append(
                {
                    "statement_ko": "실물 사진이 남아 있지 않은 세부 치수·배치와 색조는 동시대 사진·지도·신문 사료를 참고한 전시 연출(고증 추정)입니다.",
                    "evidence_level": "curated_or_estimated",
                    "ui_badge": "sidaegyeong_insight",
                }
            )

        relations: list[dict[str, Any]] = []
        if place_id:
            relations.append(
                {
                    "predicate": "located_in",
                    "target_entity_id": place_id,
                    "target_label_ko": place_label,
                    "target_kind": "place",
                }
            )

        recommended_qa: list[dict[str, Any]] = [
            {
                "qa_id": f"qa_{eid}_evidence",
                "question": "이 사물은 어떤 사료를 근거로 재현했나요?",
                "answer_ko": (
                    verified_parts[0]
                    if verified_parts
                    else (era_note or f"{place_label}의 1926년 동시대 사료와 고증 계획서를 근거로 재현했습니다.")
                ),
                "evidence_level": (
                    "verified_primary" if verified_parts else "curated_or_estimated"
                ),
                "ui_badge": "sidaegyeong_insight",
                "citations": citations[:2],
            }
        ]
        if inferred_parts or loc_txt:
            recommended_qa.append(
                {
                    "qa_id": f"qa_{eid}_inferred",
                    "question": "실제 확인된 부분과 추정 연출의 경계는 무엇인가요?",
                    "answer_ko": (
                        " ".join(inferred_parts)
                        if inferred_parts
                        else f"배치 위치({loc_txt})와 세부 마감 색조는 1926년 동시대 유물·지도 맥락을 따른 전시 연출입니다."
                    ),
                    "evidence_level": "curated_or_estimated",
                    "ui_badge": "sidaegyeong_insight",
                    "citations": citations[:1],
                }
            )

        cards_by_entity_id[eid] = {
            "entity_id": eid,
            "placement_id": pids[0],
            "place_id": place_id,
            "scene_date": SCENE_DATE,
            "mapping_status": item.get("mapping_status", "pending_review"),
            "label_ko": label_ko,
            "card_mode": "saved_card_no_llm",
            "summary_ko": summary_ko,
            "era_valid_from": "1926-01-01",
            "era_valid_to": None,
            "ontology_uri": item.get("pr5_uri"),
            "facts": facts,
            "curated_notes": curated_notes,
            "media": media_list,
            "relations": relations,
            "recommended_qa": recommended_qa,
        }

    return {
        "schema_version": "sidaegyeong-archive-catalog-1.0",
        "scene_date": SCENE_DATE,
        "entity_count": len(cards_by_entity_id),
        "placement_count": len(placement_to_entity),
        "placement_to_entity": placement_to_entity,
        "entities": cards_by_entity_id,
    }


def main() -> None:
    catalog = build_catalog()
    OUT_JSON.write_text(
        json.dumps(catalog, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    media_count = sum(
        1 for card in catalog["entities"].values() if len(card.get("media", [])) > 0
    )
    print(
        f"Wrote {OUT_JSON.relative_to(REPO)}: "
        f"{catalog['entity_count']} entities, "
        f"{catalog['placement_count']} placements, "
        f"{media_count} entities with KOGL-1 archive plates."
    )


if __name__ == "__main__":
    main()
