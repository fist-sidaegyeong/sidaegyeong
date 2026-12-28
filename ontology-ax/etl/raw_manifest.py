"""Stage 1: RAW Primary-Source Manifest & Zero-Leakage Enforcer.

Explicitly classifies every source under the RAW data root into:
- INPUT_FACT: 1차 원천 사료 (고지도, 기상, NDL 실측, KOSIS 통계, 신문/잡지 서지·색인, 연표/36년사, 유물/사진/도서 메타, 공백/결호 표)
- BLIND_GT: 맨파워 판단 결론 및 수작업 배치표 (Step 5 블라인드 평가 전용 — ETL 접근 시 즉시 예외 발생!)
- EXCLUDED_RAW: 저작권 본문/KOGL-4·미확인 이미지/대용량 바이너리 (ETL 복사·수집 금지)

All ETL loaders MUST obtain paths through `resolve_fact_path(dataset_id)`.
Attempting to open any `BLIND_GT` or `EXCLUDED_RAW` path raises `LeakageViolationError`.
"""
from __future__ import annotations

import unicodedata
from dataclasses import dataclass
from pathlib import Path
from typing import Dict, List, Optional, Tuple


class LeakageViolationError(RuntimeError):
    """Raised when an ETL loader attempts to read a BLIND_GT or EXCLUDED_RAW file."""


@dataclass(frozen=True)
class RawDatasetSpec:
    dataset_id: str
    rel_path: str
    category: str           # map | weather | ndl | kosis | archive_meta | event | gap | magazine_index | artifact_meta
    license_policy: str     # KOGL1 | KOGL2 | KOGL4 | PublicDomain | CC_BY_NC_Internal | CheckRequired
    date_semantics: str     # CaptureOrEventDate | PublicationDate | RevisionPrintDate | SurveyReferenceDate | UnknownPlaceholderRange
    publish_ok: bool
    institution: str
    forbidden_columns: Tuple[str, ...] = ()
    note: str = ""


DEFAULT_RAW_DIR = Path("/Users/bae/Documents/27-1/해커톤/raw")

# ==============================================================================
# BLOCKLISTED PATH FRAGMENTS (BLIND_GT + EXCLUDED_RAW)
# Zero-leakage enforcement: ETL must NEVER touch any path matching these tokens.
# ==============================================================================
BLIND_GT_BLOCKLIST_PATTERNS: Tuple[str, ...] = (
    "04_정리_문서",
    "1926_단성사_네거리_고증_기준",
    "1926_들어갈_공간과_내부_요소",
    "4_회의_정리",
    "다섯_집_물건_60가지",
    "11_단성사_배치표",
    "12_단성사_건물과_관객_자료",
    "08_팀_사료표",
    "시트_1926배치표",
    "단성사_장면후보",
    "시트_기술문화",
    "시트_연도별사료",
    "1927_경성시가도_팀_장소표시",
    "02_기준_사진",
    "id_registry.json",
)

EXCLUDED_RAW_BLOCKLIST_PATTERNS: Tuple[str, ...] = (
    "신문 글 ",
    "문학 작품.csv",
    "잡지 글.csv",
    "민족문화대백과_본문",
    "사료DB.sqlite",
    "사료.sqlite",
    "사료_전체.xlsx",
    "00_한눈에_보기.xlsx",
)

# ==============================================================================
# ALLOWLISTED INPUT_FACT DATASETS (Stage 1 Official Manifest)
# ==============================================================================
INPUT_FACT_MANIFEST: Dict[str, RawDatasetSpec] = {
    # 1) KOGL-1 Historical Maps (metadata & calibration reference; raster stays in raw/ or KOGL1 static)
    "map_1917_gyeongseong": RawDatasetSpec(
        "map_1917_gyeongseong", "시대경_사료모음/03_옛_지도/1917_경성지형도.jpg",
        "map", "KOGL1", "SurveyReferenceDate", True, "서울역사박물관",
    ),
    "map_1920s_negeori": RawDatasetSpec(
        "map_1920s_negeori", "시대경_사료모음/03_옛_지도/1920년대초_경성시가도_네거리.jpg",
        "map", "KOGL1", "SurveyReferenceDate", True, "서울역사아카이브",
    ),
    "map_1920s_dosim": RawDatasetSpec(
        "map_1920s_dosim", "시대경_사료모음/03_옛_지도/1920년대초_경성시가도_도심.jpg",
        "map", "KOGL1", "SurveyReferenceDate", True, "서울역사아카이브",
    ),
    "map_1927_jongno": RawDatasetSpec(
        "map_1927_jongno", "시대경_사료모음/03_옛_지도/1927_경성시가도_종로일대.jpg",
        "map", "KOGL1", "RevisionPrintDate", True, "서울역사아카이브",
    ),
    "map_1930_gyeongseong": RawDatasetSpec(
        "map_1930_gyeongseong", "시대경_사료모음/03_옛_지도/1930년무렵_경성지도.jpg",
        "map", "KOGL1", "SurveyReferenceDate", True, "서울역사박물관",
    ),
    "map_1936_daegyeongseong": RawDatasetSpec(
        "map_1936_daegyeongseong", "시대경_사료모음/03_옛_지도/1936_대경성정도.jpg",
        "map", "KOGL1", "PublicationDate", True, "서울역사박물관",
    ),
    # High-resolution original KOGL-1 maps under 7_시대경 원자료
    "map_1922_gyeongseong_orig": RawDatasetSpec(
        "map_1922_gyeongseong_orig", "7_시대경 원자료 (1925–1930)/1920~1924년/1922_H-TRNS-67479-785.jpg",
        "map", "KOGL1", "SurveyReferenceDate", True, "서울역사아카이브",
    ),
    "map_1925_flood_orig": RawDatasetSpec(
        "map_1925_flood_orig", "7_시대경 원자료 (1925–1930)/1925_H-TRNS-67544-785.jpg",
        "map", "KOGL1", "CaptureOrEventDate", True, "서울역사아카이브",
    ),
    "map_1926_waterpipe_orig": RawDatasetSpec(
        "map_1926_waterpipe_orig", "7_시대경 원자료 (1925–1930)/1926_H-TRNS-67537-785.jpg",
        "map", "KOGL1", "SurveyReferenceDate", True, "서울역사아카이브",
    ),
    "map_1927_gwannae_orig": RawDatasetSpec(
        "map_1927_gwannae_orig", "7_시대경 원자료 (1925–1930)/1927_H-TRNS-67478-785.jpg",
        "map", "KOGL1", "SurveyReferenceDate", True, "서울역사아카이브",
    ),
    "map_1927_sigado_orig": RawDatasetSpec(
        "map_1927_sigado_orig", "7_시대경 원자료 (1925–1930)/1927_H-TRNS-67483-785.jpg",
        "map", "KOGL1", "RevisionPrintDate", True, "서울역사아카이브",
    ),
    "map_1929_annae_orig": RawDatasetSpec(
        "map_1929_annae_orig", "7_시대경 원자료 (1925–1930)/1929_H-TRNS-67554-785.jpg",
        "map", "KOGL1", "PublicationDate", True, "서울역사아카이브",
    ),

    # 2) Weather (KMA 1926 daily)
    "kma_weather_1926": RawDatasetSpec(
        "kma_weather_1926", "1926년 원본 자료/1_출처만 밝히면 되는 것/서울 날씨.csv",
        "weather", "KOGL1", "CaptureOrEventDate", True, "기상청",
    ),

    # 3) NDL Gyeongseong Urban Planning (1927, PublicDomain)
    "ndl_road_widths": RawDatasetSpec(
        "ndl_road_widths", "7_시대경 원자료 (1925–1930)/일본국회도서관/전사_주요도로폭_20-42번.csv",
        "ndl", "PublicDomain", "SurveyReferenceDate", True, "일본 국립국회도서관",
    ),
    "ndl_tram_boarding_1925": RawDatasetSpec(
        "ndl_tram_boarding_1925", "7_시대경 원자료 (1925–1930)/일본국회도서관/전사_전차_주요지점_승하차_1925-10.csv",
        "ndl", "PublicDomain", "CaptureOrEventDate", True, "일본 국립국회도서관",
    ),
    "ndl_tram_ops_1920_1928": RawDatasetSpec(
        "ndl_tram_ops_1920_1928", "7_시대경 원자료 (1925–1930)/일본국회도서관/전사_경성전기_전차운수_1920-1928.csv",
        "ndl", "PublicDomain", "SurveyReferenceDate", True, "일본 국립국회도서관",
    ),
    "ndl_vehicles_1920_1925": RawDatasetSpec(
        "ndl_vehicles_1920_1925", "7_시대경 원자료 (1925–1930)/일본국회도서관/전사_경성부_차량수_1920-1925.csv",
        "ndl", "PublicDomain", "SurveyReferenceDate", True, "일본 국립국회도서관",
    ),
    "ndl_venues_1921_1925": RawDatasetSpec(
        "ndl_venues_1921_1925", "7_시대경 원자료 (1925–1930)/일본국회도서관/전사_경성부_흥행장_1921-1925.csv",
        "ndl", "PublicDomain", "SurveyReferenceDate", True, "일본 국립국회도서관",
    ),

    # 4) KOSIS Official Statistics (1920-1930 + 1926 full table)
    "kosis_pop_housing_25_30": RawDatasetSpec(
        "kosis_pop_housing_25_30", "7_시대경 원자료 (1925–1930)/통계_KOSIS/경성부_인구와_주택_1925-1930_CS010001942.csv",
        "kosis", "KOGL1", "SurveyReferenceDate", True, "통계청 KOSIS",
    ),
    "kosis_pop_housing_21_24": RawDatasetSpec(
        "kosis_pop_housing_21_24", "7_시대경 원자료 (1925–1930)/1920~1924년/통계_KOSIS/경성부_인구와_주택_1921-1924_CS010001942.csv",
        "kosis", "KOGL1", "SurveyReferenceDate", True, "통계청 KOSIS",
    ),
    "kosis_police_businesses_25_30": RawDatasetSpec(
        "kosis_police_businesses_25_30", "7_시대경 원자료 (1925–1930)/통계_KOSIS/경찰관리_영업소와_종사자_1925-1930_CS262001942.csv",
        "kosis", "KOGL1", "SurveyReferenceDate", True, "통계청 KOSIS",
    ),
    "kosis_police_businesses_20_24": RawDatasetSpec(
        "kosis_police_businesses_20_24", "7_시대경 원자료 (1925–1930)/1920~1924년/통계_KOSIS/경찰관리_영업소와_종사자_1920-1924_CS262001942.csv",
        "kosis", "KOGL1", "SurveyReferenceDate", True, "통계청 KOSIS",
    ),
    "kosis_wages_25_30": RawDatasetSpec(
        "kosis_wages_25_30", "7_시대경 원자료 (1925–1930)/통계_KOSIS/경성_직업별_임금_1925-1930_DT_999N_307D2012.csv",
        "kosis", "KOGL1", "SurveyReferenceDate", True, "통계청 KOSIS",
    ),
    "kosis_wages_20_24": RawDatasetSpec(
        "kosis_wages_20_24", "7_시대경 원자료 (1925–1930)/1920~1924년/통계_KOSIS/경성_직업별_임금_1920-1924_DT_999N_307D2012.csv",
        "kosis", "KOGL1", "SurveyReferenceDate", True, "통계청 KOSIS",
    ),
    "kosis_rice_prices_25_30": RawDatasetSpec(
        "kosis_rice_prices_25_30", "7_시대경 원자료 (1925–1930)/통계_KOSIS/정미시세_월별_1925-1930_DT_999N_182035.csv",
        "kosis", "KOGL1", "SurveyReferenceDate", True, "통계청 KOSIS",
    ),
    "kosis_rice_prices_20_24": RawDatasetSpec(
        "kosis_rice_prices_20_24", "7_시대경 원자료 (1925–1930)/1920~1924년/통계_KOSIS/정미시세_월별_1920-1924_DT_999N_182035.csv",
        "kosis", "KOGL1", "SurveyReferenceDate", True, "통계청 KOSIS",
    ),
    "kosis_library_readers_25_30": RawDatasetSpec(
        "kosis_library_readers_25_30", "7_시대경 원자료 (1925–1930)/통계_KOSIS/도서관_열람인원_1925-1930_DT_999N_052I1020.csv",
        "kosis", "KOGL1", "SurveyReferenceDate", True, "통계청 KOSIS",
    ),
    "kosis_library_readers_20_24": RawDatasetSpec(
        "kosis_library_readers_20_24", "7_시대경 원자료 (1925–1930)/1920~1924년/통계_KOSIS/도서관_열람인원_1920-1924_DT_999N_052I1020.csv",
        "kosis", "KOGL1", "SurveyReferenceDate", True, "통계청 KOSIS",
    ),
    "kosis_rail_passengers_25_30": RawDatasetSpec(
        "kosis_rail_passengers_25_30", "7_시대경 원자료 (1925–1930)/통계_KOSIS/사설궤도_여객인원_1925-1930_DT_999N_207E1024.csv",
        "kosis", "KOGL1", "SurveyReferenceDate", True, "통계청 KOSIS",
    ),
    "kosis_rail_passengers_23_24": RawDatasetSpec(
        "kosis_rail_passengers_23_24", "7_시대경 원자료 (1925–1930)/1920~1924년/통계_KOSIS/사설철도와_궤도_여객_1923-1924_DT_999N_207E1024.csv",
        "kosis", "KOGL1", "SurveyReferenceDate", True, "통계청 KOSIS",
    ),
    "kosis_students_japan_25_30": RawDatasetSpec(
        "kosis_students_japan_25_30", "7_시대경 원자료 (1925–1930)/통계_KOSIS/일본유학생_상황_1925-1930_DT_999N_548I1012.csv",
        "kosis", "KOGL1", "SurveyReferenceDate", True, "통계청 KOSIS",
    ),
    "kosis_students_japan_20_24": RawDatasetSpec(
        "kosis_students_japan_20_24", "7_시대경 원자료 (1925–1930)/1920~1924년/통계_KOSIS/일본유학생_상황_1920-1924_DT_999N_548I1012.csv",
        "kosis", "KOGL1", "SurveyReferenceDate", True, "통계청 KOSIS",
    ),
    "kosis_business_suspensions_27_30": RawDatasetSpec(
        "kosis_business_suspensions_27_30", "7_시대경 원자료 (1925–1930)/통계_KOSIS/영업정지와_허가취소_1927-1930_CS263001942.csv",
        "kosis", "KOGL1", "SurveyReferenceDate", True, "통계청 KOSIS",
    ),
    "kosis_stats_1926_all": RawDatasetSpec(
        "kosis_stats_1926_all", "1926년 원본 자료/1_출처만 밝히면 되는 것/통계.csv",
        "kosis", "KOGL1", "SurveyReferenceDate", True, "통계청 KOSIS",
    ),
    "kosis_table_catalog_1926": RawDatasetSpec(
        "kosis_table_catalog_1926", "1926년 원본 자료/1_출처만 밝히면 되는 것/통계표 목록.csv",
        "kosis", "KOGL1", "SurveyReferenceDate", True, "통계청 KOSIS",
    ),

    # 5) Primary Events, Timelines, Documents & Evidence Gaps
    "events_36years_1926": RawDatasetSpec(
        "events_36years_1926", "1926년 원본 자료/1_출처만 밝히면 되는 것/사건_36년사.csv",
        "event", "KOGL1", "CaptureOrEventDate", True, "국사편찬위원회",
    ),
    "timeline_1926": RawDatasetSpec(
        "timeline_1926", "1926년 원본 자료/1_출처만 밝히면 되는 것/연표.csv",
        "event", "KOGL1", "CaptureOrEventDate", True, "국사편찬위원회",
    ),
    "docs_prosecution_1926": RawDatasetSpec(
        "docs_prosecution_1926", "1926년 원본 자료/1_출처만 밝히면 되는 것/문서.csv",
        "event", "KOGL1", "CaptureOrEventDate", True, "국사편찬위원회",
        forbidden_columns=("본문(있는 것만)",),
    ),
    "newspaper_headlines_1926": RawDatasetSpec(
        "newspaper_headlines_1926", "1926년 원본 자료/1_출처만 밝히면 되는 것/신문 제목.csv",
        "archive_meta", "KOGL1", "CaptureOrEventDate", True, "국립중앙도서관 대한민국 신문 아카이브",
    ),
    "verified_primary_25_30": RawDatasetSpec(
        "verified_primary_25_30", "7_시대경 원자료 (1925–1930)/원문확인_목록.csv",
        "archive_meta", "CheckRequired", "CaptureOrEventDate", False, "복수 원천기관",
        forbidden_columns=("장면 활용", "읽은 내용"),
        note="객관 서지 메타(연도·종류·자료명·제목·발행일·제공기관·원문주소·이용조건·sha256)만 수집; '장면 활용' 컬럼은 해석 결론이므로 차단.",
    ),
    "verified_primary_20_24": RawDatasetSpec(
        "verified_primary_20_24", "7_시대경 원자료 (1925–1930)/1920~1924년/원문확인_목록_1920-1924.csv",
        "archive_meta", "CheckRequired", "CaptureOrEventDate", False, "복수 원천기관",
        forbidden_columns=("장면 활용", "읽은 내용"),
        note="객관 서지 메타만 수집; '장면 활용' 컬럼 차단.",
    ),
    "newspaper_gaps_20_24": RawDatasetSpec(
        "newspaper_gaps_20_24", "7_시대경 원자료 (1925–1930)/1920~1924년/신문별_상태와_결호_1920-1924.csv",
        "gap", "KOGL1", "SurveyReferenceDate", True, "국립중앙도서관 대한민국 신문 아카이브",
    ),
    "skydive_gaps_25_30": RawDatasetSpec(
        "skydive_gaps_25_30", "7_시대경 원자료 (1925–1930)/Skydive_1925-1930_연도별_확인과_공백.csv",
        "gap", "KOGL1", "SurveyReferenceDate", True, "원천 아카이브 현황",
    ),
    "skydive_gaps_20_24": RawDatasetSpec(
        "skydive_gaps_20_24", "7_시대경 원자료 (1925–1930)/1920~1924년/Skydive_1920-1924_연도별_확인과_공백.csv",
        "gap", "KOGL1", "SurveyReferenceDate", True, "원천 아카이브 현황",
    ),
    "nl_newspaper_index_25_30": RawDatasetSpec(
        "nl_newspaper_index_25_30", "7_시대경 원자료 (1925–1930)/신문색인_국립중앙도서관_7주제_1925-1930.csv",
        "archive_meta", "KOGL1", "CaptureOrEventDate", True, "국립중앙도서관",
    ),
    "nl_newspaper_index_20_24": RawDatasetSpec(
        "nl_newspaper_index_20_24", "7_시대경 원자료 (1925–1930)/1920~1924년/신문색인_국립중앙도서관_7주제_1920-1924.csv",
        "archive_meta", "KOGL1", "CaptureOrEventDate", True, "국립중앙도서관",
    ),
    "news_1926_oct1_window": RawDatasetSpec(
        "news_1926_oct1_window", "시대경_사료모음/01_표로_보기/10_1926년_10월1일_앞뒤_신문.csv",
        "archive_meta", "KOGL1", "CaptureOrEventDate", True, "국립중앙도서관 대한민국 신문 아카이브",
    ),
    "skydive_map_colophon_ads_26_29": RawDatasetSpec(
        "skydive_map_colophon_ads_26_29", "7_시대경 원자료 (1925–1930)/Skydive_1926-1929_지도_판권과_광고위치.csv",
        "archive_meta", "KOGL1", "PublicationDate", True, "서울역사박물관 서울역사아카이브",
    ),
    "skydive_sources_25_30": RawDatasetSpec(
        "skydive_sources_25_30", "7_시대경 원자료 (1925–1930)/Skydive_1925-1930_원자료와_열람근거.csv",
        "archive_meta", "KOGL1", "SurveyReferenceDate", True, "복수 원천기관",
    ),
    "skydive_sources_20_24": RawDatasetSpec(
        "skydive_sources_20_24", "7_시대경 원자료 (1925–1930)/1920~1924년/Skydive_1920-1924_추가원자료와_열람근거.csv",
        "archive_meta", "KOGL1", "SurveyReferenceDate", True, "복수 원천기관",
    ),
    "skydive_expo_plates_1930": RawDatasetSpec(
        "skydive_expo_plates_1930", "7_시대경 원자료 (1925–1930)/Skydive_1930_조선박람회_도판위치.csv",
        "archive_meta", "PublicDomain", "PublicationDate", True, "일본 국립국회도서관",
    ),

    # 6) Primary Archive Catalogs, Books, Magazine Bibliographic Index, Museum Artifacts & Photos
    "seoul_archive_photos_maps": RawDatasetSpec(
        "seoul_archive_photos_maps", "시대경_사료모음/01_표로_보기/01_서울역사아카이브_사진과지도.csv",
        "archive_meta", "KOGL1", "PublicationDate", True, "서울역사아카이브",
    ),
    "photo_captions_1926": RawDatasetSpec(
        "photo_captions_1926", "1926년 원본 자료/1_출처만 밝히면 되는 것/사진 설명.csv",
        "archive_meta", "KOGL1", "PublicationDate", True, "서울역사아카이브",
    ),
    "seoul_museum_artifacts": RawDatasetSpec(
        "seoul_museum_artifacts", "시대경_사료모음/01_표로_보기/02_서울역사박물관_유물.csv",
        "artifact_meta", "KOGL1", "UnknownPlaceholderRange", True, "서울역사박물관",
    ),
    "emuseum_artifacts_1926": RawDatasetSpec(
        "emuseum_artifacts_1926", "1926년 원본 자료/2_상업 이용 안 되는 것/유물.csv",
        "artifact_meta", "CC_BY_NC_Internal", "PublicationDate", False, "국립중앙박물관 e뮤지엄",
    ),
    "nmk_glass_plates": RawDatasetSpec(
        "nmk_glass_plates", "시대경_사료모음/01_표로_보기/03_국립중앙박물관_유리건판.csv",
        "archive_meta", "KOGL1", "UnknownPlaceholderRange", True, "국립중앙박물관",
    ),
    "nl_book_catalog": RawDatasetSpec(
        "nl_book_catalog", "시대경_사료모음/01_표로_보기/04_국립중앙도서관_책목록.csv",
        "archive_meta", "KOGL1", "PublicationDate", True, "국립중앙도서관",
    ),
    "magazine_article_index": RawDatasetSpec(
        "magazine_article_index", "시대경_사료모음/01_표로_보기/05_잡지_기사목록.csv",
        "magazine_index", "CC_BY_NC_Internal", "PublicationDate", False, "국사편찬위원회 근현대잡지자료",
        note="본문 제외, 잡지별 창간·종간·연도별 발행 이력 집계 메타만 추출.",
    ),
    "heritage_buildings": RawDatasetSpec(
        "heritage_buildings", "시대경_사료모음/01_표로_보기/06_국가유산청.csv",
        "archive_meta", "KOGL1", "SurveyReferenceDate", True, "국가유산청",
    ),
    "encykorea_index": RawDatasetSpec(
        "encykorea_index", "시대경_사료모음/01_표로_보기/07_민족문화대백과_목록.csv",
        "archive_meta", "CheckRequired", "UnknownPlaceholderRange", False, "한국학중앙연구원",
    ),
    "emuseum_print_dir": RawDatasetSpec(
        "emuseum_print_dir", "7_시대경 원자료 (1925–1930)/e뮤지엄_신문·잡지·극장주보_105장",
        "artifact_meta", "CheckRequired", "PublicationDate", False, "국립중앙박물관 e뮤지엄",
        note="바이너리 복사 금지. 파일명 메타(발행일·매체명·한구=KOGL1/구입=KOGL4·PII 플래그)만 추출.",
    ),
}


def _nfc(s: str) -> str:
    return unicodedata.normalize("NFC", s)


def assert_not_blocklisted(path: Path | str) -> None:
    """Enforce zero-leakage guardrail: raise LeakageViolationError on any BLIND_GT or EXCLUDED_RAW path."""
    norm = _nfc(str(path))
    for pat in BLIND_GT_BLOCKLIST_PATTERNS:
        if _nfc(pat) in norm:
            raise LeakageViolationError(
                f"ZERO-LEAKAGE BLOCK: Attempted to access BLIND_GT path matching '{pat}': {norm}"
            )
    for pat in EXCLUDED_RAW_BLOCKLIST_PATTERNS:
        if _nfc(pat) in norm:
            raise LeakageViolationError(
                f"EXCLUDED-RAW BLOCK: Attempted to access EXCLUDED_RAW path matching '{pat}': {norm}"
            )


def _resolve_unicode_path(raw_dir: Path, rel_path: str) -> Optional[Path]:
    """Resolve NFC/NFD path differences transparently on macOS HFS+/APFS."""
    for form in ("NFC", "NFD"):
        cand = raw_dir / unicodedata.normalize(form, rel_path)
        if cand.exists():
            return cand
    # Segment-by-segment fallback for mixed NFC/NFD directory trees
    cur = raw_dir
    for seg in Path(rel_path).parts:
        seg_nfc = _nfc(seg)
        matched = None
        if cur.is_dir():
            for child in cur.iterdir():
                if _nfc(child.name) == seg_nfc:
                    matched = child
                    break
        if matched is None:
            return None
        cur = matched
    return cur if cur.exists() else None


def resolve_fact_path(dataset_id: str, raw_dir: Path = DEFAULT_RAW_DIR) -> Tuple[Optional[Path], RawDatasetSpec]:
    """Return verified Path + RawDatasetSpec for an allowlisted INPUT_FACT dataset."""
    if dataset_id not in INPUT_FACT_MANIFEST:
        raise LeakageViolationError(f"Dataset '{dataset_id}' is not in INPUT_FACT_MANIFEST.")
    spec = INPUT_FACT_MANIFEST[dataset_id]
    assert_not_blocklisted(spec.rel_path)
    resolved = _resolve_unicode_path(raw_dir, spec.rel_path)
    if resolved is not None:
        assert_not_blocklisted(resolved)
    return resolved, spec


def audit_manifest(raw_dir: Path = DEFAULT_RAW_DIR) -> Dict[str, object]:
    """Verify every manifest entry resolves cleanly and zero blocklisted entries exist in INPUT_FACT."""
    found: List[str] = []
    missing: List[str] = []
    for ds_id in INPUT_FACT_MANIFEST:
        p, _ = resolve_fact_path(ds_id, raw_dir)
        if p is not None:
            found.append(ds_id)
        else:
            missing.append(ds_id)
    return {
        "total_manifest_datasets": len(INPUT_FACT_MANIFEST),
        "found_count": len(found),
        "missing_count": len(missing),
        "missing_datasets": missing,
        "blind_gt_blocklist_count": len(BLIND_GT_BLOCKLIST_PATTERNS),
        "excluded_raw_blocklist_count": len(EXCLUDED_RAW_BLOCKLIST_PATTERNS),
    }
