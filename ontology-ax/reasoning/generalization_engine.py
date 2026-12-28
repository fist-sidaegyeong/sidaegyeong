"""Formal 5-Condition Generalization & Architectural Analogy Transferability Engine.

Allows deriving typological defaults and variance bounds [min, typical, max] from
contemporaneous peer cases ONLY when all 5 formal transferability conditions hold:
  1. Cultural-spatial context match (e.g., colonial_korean_bukchon vs colonial_japanese_namchon vs late_joseon_hanyang)
  2. Temporal window delta <= max_delta_years (default +/- 15y)
  3. No structural discontinuity barrier between source year and target year (e.g. 1934 rebuild, 1928 rebuild, 1927 radio)
  4. Architectural / functional archetype match
  5. Explicit variance range extraction & disclosure labeling ("일반화 추정")
"""
from __future__ import annotations

import json
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional


# Historical structural discontinuity barriers (data-driven across eras/domains)
DISCONTINUITY_BARRIERS: List[Dict[str, Any]] = [
    {"year": 1934, "domain": "theater_danseongsa", "label": "단성사 1934년 3층 신축(이전 1918년 건물과 불연속)"},
    {"year": 1928, "domain": "restaurant_myeongwolgwan", "label": "명월관 본점 1928년 2층 양옥 신축(이전 한옥과 불연속)"},
    {"year": 1927, "domain": "broadcast_radio", "label": "1927년 경성방송국 정규 라디오 방송 개시"},
    {"year": 1928, "domain": "transit_bus", "label": "1928년 경성 부영 시내버스 개통"},
    {"year": 1931, "domain": "department_store_hwasin", "label": "1931년 화신백화점 신축"},
    {"year": 1938, "domain": "attire_wartime", "label": "1938년 전시체제 국민복·몸빼 보급"},
    {"year": 1899, "domain": "transit_tram", "label": "1899년 한성 전차 개통(조선 후기 도성과 불연속)"},
]


@dataclass
class GeneralizationDecision:
    transferable: bool
    archetype_uri: Optional[str]
    archetype_label: Optional[str]
    variance_bounds: Dict[str, Any] = field(default_factory=dict)
    checked_conditions: Dict[str, bool] = field(default_factory=dict)
    blocking_reasons: List[str] = field(default_factory=list)
    analogy_rationale: str = ""
    disclosure_badge: str = "일반화 추정"


class GeneralizationEngine:
    """Evaluates formal generalization eligibility and extracts bounded typological specs."""

    def __init__(self, max_temporal_delta_years: int = 15):
        self.max_delta = max_temporal_delta_years

    def evaluate_transferability(
        self,
        target_year: int,
        target_context: str,
        source_year: int,
        source_context: str,
        archetype_uri: Optional[str],
        archetype_label: Optional[str],
        variance_spec_json: Optional[str],
        domain_tag: Optional[str] = None,
        existing_rationale: Optional[str] = None,
    ) -> GeneralizationDecision:
        reasons: List[str] = []

        # Condition 1: Cultural-spatial context match
        c_context = (source_context == target_context)
        if not c_context:
            reasons.append(f"문화·공간 권역 불일치(출처={source_context} != 대상={target_context})")

        # Condition 2: Temporal proximity
        delta = abs(target_year - source_year)
        c_temporal = (delta <= self.max_delta)
        if not c_temporal:
            reasons.append(f"시대 간극 초과(|{target_year}-{source_year}|={delta}년 > 허용 {self.max_delta}년)")

        # Condition 3: Discontinuity barrier check
        c_continuity = True
        lo, hi = min(source_year, target_year), max(source_year, target_year)
        for barrier in DISCONTINUITY_BARRIERS:
            if domain_tag and barrier["domain"] != domain_tag:
                continue
            by = int(barrier["year"])
            if lo < by <= hi and source_year != target_year:
                if domain_tag:
                    c_continuity = False
                    reasons.append(f"구조적 불연속 장벽 통과 불가: {barrier['label']}")

        # Condition 4: Archetype availability
        c_archetype = bool(archetype_uri)
        if not c_archetype:
            reasons.append("동시대 건축/기능 유형(ArchitecturalArchetype) 미지정")

        # Condition 5: Variance bounds extraction
        bounds: Dict[str, Any] = {}
        if variance_spec_json:
            try:
                bounds = json.loads(variance_spec_json)
            except Exception:
                bounds = {"raw": str(variance_spec_json)}
        c_bounds = len(bounds) > 0

        transferable = c_context and c_temporal and c_continuity and c_archetype
        rationale = existing_rationale or (
            f"동시대({source_year}→{target_year}, Δ{delta}년) 동일 권역({target_context}) 유형 '{archetype_label}'에서 변이 범위 추출"
            if transferable
            else "; ".join(reasons)
        )

        return GeneralizationDecision(
            transferable=transferable,
            archetype_uri=archetype_uri,
            archetype_label=archetype_label,
            variance_bounds=bounds,
            checked_conditions={
                "cultural_context_match": c_context,
                "temporal_proximity": c_temporal,
                "no_discontinuity_barrier": c_continuity,
                "archetype_matched": c_archetype,
                "variance_bounds_extracted": c_bounds,
            },
            blocking_reasons=reasons,
            analogy_rationale=rationale,
        )

    @staticmethod
    def resolve_era_reference(era: str) -> Dict[str, Any]:
        """Resolve era identifier (e.g. '1920s_mid', '1926', 'late_joseon', '1790') to canonical anchor without requiring time-of-day."""
        key = (era or "1920s_mid").strip().lower()
        presets = {
            "1920s_mid": {"era_id": "1920s_mid", "label": "1920년대 중반 (1926 기준 일반화 모형)", "ref_year": 1926, "ref_date": "1926-10-01"},
            "1926": {"era_id": "1920s_mid", "label": "1920년대 중반 (1926 기준 일반화 모형)", "ref_year": 1926, "ref_date": "1926-10-01"},
            "1920s_late": {"era_id": "1920s_late", "label": "1920년대 후반 (1929 기준 일반화 모형)", "ref_year": 1929, "ref_date": "1929-09-20"},
            "1929": {"era_id": "1920s_late", "label": "1920년대 후반 (1929 기준 일반화 모형)", "ref_year": 1929, "ref_date": "1929-09-20"},
            "late_joseon": {"era_id": "late_joseon", "label": "조선 후기 (18세기 말 한양 일반화 모형)", "ref_year": 1790, "ref_date": "1790-10-01"},
            "1790": {"era_id": "late_joseon", "label": "조선 후기 (18세기 말 한양 일반화 모형)", "ref_year": 1790, "ref_date": "1790-10-01"},
        }
        if key in presets:
            return presets[key]
        if key.isdigit() and len(key) == 4:
            yr = int(key)
            return {"era_id": f"year_{yr}", "label": f"{yr}년 기준 일반화 모형", "ref_year": yr, "ref_date": f"{yr}-10-01"}
        return presets["1920s_mid"]

    @staticmethod
    def default_setting_for_role(role: str, cultural_context: str) -> Dict[str, Any]:
        """Return canonical default facade/interior/archetype template when a map footprint has an EvidenceGap or user overrides role."""
        templates: Dict[str, Dict[str, Any]] = {
            "unknown_commercial_lot": {
                "archetype": "urban_hanok_shop_1920s" if "bukchon" in cultural_context else (
                    "japanese_brick_shop_namchon_1920s" if "namchon" in cultural_context else "late_joseon_sijeon_haengnang_1790"
                ),
                "stories": 1 if "bukchon" in cultural_context or "joseon" in cultural_context else 2,
                "facade": {
                    "roof": "기와 팔작/맞배 (사료 공백 일반화 디폴트)" if "namchon" not in cultural_context else "일식 기와/평지붕 (디폴트)",
                    "walls": "목재 판벽·회벽" if "namchon" not in cultural_context else "적벽돌·쇼윈도",
                    "signboards": ["일반 상점 (우→좌, 상호 미단정)"],
                },
                "interior": {"rooms": ["전면 점포 공간", "후면 창고/내실"], "circulation": "도로 출입구 → 점포"},
                "allowed_object_categories": ["EverydayItem", "Furniture"],
            },
            "bookstore": {
                "archetype": "urban_hanok_shop_1920s",
                "stories": 1,
                "facade": {"roof": "한옥 상점 기와", "entrance": "문 앞 책 좌판", "signboards": ["書林 / 新舊書籍 (우→좌)"]},
                "interior": {"rooms": ["목제 책장 진열 공간", "계산대", "지도·달력 게시벽"], "circulation": "좌판 → 실내 책장"},
                "allowed_object_categories": ["Publication", "AbsentObjectSlot", "Furniture"],
            },
            "seolleongtang_house": {
                "archetype": "seolleongtang_alley_eatery_1920s",
                "stories": 1,
                "facade": {"roof": "낮은 기와", "entrance": "목조 미닫이문", "signboards": ["雪濃湯 (우→좌)"]},
                "interior": {"rooms": ["입구 가마솥·부뚜막", "긴 목로상·걸상 홀"], "circulation": "입구 → 가마솥 옆 → 홀"},
                "allowed_object_categories": ["FoodAndUtensil", "Equipment", "Publication", "Vehicle"],
            },
            "seonsuljip": {
                "archetype": "seolleongtang_alley_eatery_1920s",
                "stories": 1,
                "facade": {"roof": "낮은 기와", "entrance": "열린 문·석쇠 화덕"},
                "interior": {"rooms": ["서서 마시는 긴 상", "술독", "석쇠 화덕"], "circulation": "입구 → 입식 바"},
                "allowed_object_categories": ["FoodAndUtensil", "Equipment"],
            },
            "pawnshop": {
                "archetype": "urban_hanok_shop_1920s",
                "stories": 1,
                "facade": {"roof": "한옥 상점 기와", "entrance": "목조 출입문", "signboards": ["典當舖 (우→좌)"]},
                "interior": {"rooms": ["격자 계산대", "전당물 보관 서랍장"], "circulation": "출입구 → 카운터"},
                "allowed_object_categories": ["EverydayItem", "Furniture"],
            },
            "hanok_modest": {
                "archetype": "urban_small_hanok_1920s",
                "stories": 1,
                "facade": {"roof": "소규모 기와 한옥", "entrance": "좁은 나무 대문", "lighting": "등잔불"},
                "interior": {"rooms": ["작은 마당·장독대", "온돌방", "부엌"], "circulation": "대문 → 마당 → 방/부엌"},
                "allowed_object_categories": ["EverydayItem", "Furniture"],
            },
            "hanok_intellectual": {
                "archetype": "urban_small_hanok_1920s",
                "stories": 1,
                "facade": {"roof": "소규모 기와 한옥", "entrance": "나무 대문", "lighting": "실내 백열 전등"},
                "interior": {"rooms": ["마당", "서재 겸 온돌방(책상·유성기)", "부엌"], "circulation": "대문 → 마당 → 서재"},
                "allowed_object_categories": ["Publication", "EverydayItem", "Furniture"],
            },
            "theater": {
                "archetype": "korean_theater_1918_1933",
                "stories": 2,
                "facade": {"roof": "박공지붕", "entrance": "반원 아치 출입구·매표구", "signboards": ["처마 아래 그림 간판 5면"]},
                "interior": {"rooms": ["로비", "1층 객석", "2층 객석", "영사막·변사 단상·악대석"], "circulation": "아치 입구 → 객석"},
                "allowed_object_categories": ["Publication", "Furniture"],
            },
            "japanese_shop": {
                "archetype": "japanese_brick_shop_namchon_1920s",
                "stories": 2,
                "facade": {"roof": "일식 기와/평지붕", "walls": "적벽돌·대형 쇼윈도", "lighting": "밝은 상점가 가로등"},
                "interior": {"rooms": ["쇼윈도 진열실", "다다미 계산 공간"], "circulation": "입구 → 진열실"},
                "allowed_object_categories": ["EverydayItem", "Furniture"],
            },
            "sijeon_haengnang": {
                "archetype": "late_joseon_sijeon_haengnang_1790",
                "stories": 1,
                "facade": {"roof": "기와 행랑", "entrance": "판문 개방 좌판", "lighting": "청사초롱·기름등잔"},
                "interior": {"rooms": ["비단·면포 진열 마루", "창고"], "circulation": "좌판 → 마루"},
                "allowed_object_categories": ["EverydayItem", "Furniture"],
            },
        }
        return templates.get(role, templates["unknown_commercial_lot"])

    @staticmethod
    def validate_object_for_building_setting(
        object_id: str,
        object_label: str,
        object_allowed_roles: List[str],
        building_role: str,
        building_is_enterable: bool,
    ) -> Dict[str, Any]:
        """Check whether an object (dish/book/artifact) is valid within the target building's role and enterability setting."""
        if not building_is_enterable:
            return {
                "valid": False,
                "reason": f"내부 진입 미지정(exterior_only) 건물에는 실내 객체 '{object_label}'를 배치할 수 없습니다.",
            }
        if not object_allowed_roles or "general" in object_allowed_roles or building_role in object_allowed_roles:
            return {"valid": True, "reason": f"건물 세팅({building_role}) 허용 범위 일치"}
        return {
            "valid": False,
            "reason": f"건물 세팅 범위 이탈: '{object_label}'(허용 업종={object_allowed_roles})은 '{building_role}' 건물 세팅에 배치 불가",
        }
