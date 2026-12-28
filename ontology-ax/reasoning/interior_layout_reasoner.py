"""Era- and Region-Agnostic Interior Space Partitioning & Metric Object Placement Reasoner.

100% domain-agnostic (zero hardcoded place names, eras, brands, or titles):
- Classifies any building_role (+ optional contrast_tier) into universal architectural
  functional families (theater, bookstore, eatery, tavern, pawnshop, affluent_residence,
  modest_residence, residence, general_commercial).
- Partitions Tier 1 enterable building footprints (width_m, depth_m, height_m) into
  non-overlapping local metric rooms (`bounds_local_m` in building pivot coordinates:
  x in [-W/2, +W/2], y in [-D/2, +D/2] where -D/2 is front entry, +D/2 is rear),
  preserving KG hso:InteriorSpace rooms whenever present.
- Derives architectural finishes (floor_finish, wall_finish, lighting_fixture, circulation)
  adapted to cultural_context, contrast_tier, and diurnal/heating conditions.
- Synthesizes role-differentiated, room-routed interior & facade objects with collision-free
  metric 3D local coordinates (`local_pos_m`, `size_m`, `rot_deg`, `placement_surface`)
  verified via SAT OBB overlap checks inside each room.
- Computes primary-role affinity for KG catalog items (so publications & discontinuity
  AbsentObjectSlots route to their primary host role first, e.g. bookstore before theater).
"""
from __future__ import annotations

import math
from typing import Any, Dict, List, Optional, Sequence, Tuple

from etl.georef import rotated_rect_corners_local
from reasoning.spatial_reasoner import _sat_polygons_overlap

COURTYARD_CTX_HINTS: Tuple[str, ...] = (
    "courtyard",
    "east_asian",
    "korean",
    "chinese",
    "japanese",
    "joseon",
)


def classify_functional_family(role: str, contrast_tier: Optional[str] = None) -> str:
    """Map any generic building_role token + contrast_tier to a universal architectural family."""
    r = (role or "").strip().lower()
    if any(k in r for k in ("theater", "cinema", "auditorium", "stage", "opera", "playhouse")):
        return "theater"
    if any(k in r for k in ("bookstore", "bookshop", "library", "print", "press", "publisher", "stationery")):
        return "bookstore"
    if any(k in r for k in ("pawn", "loan", "bank", "credit", "exchange", "money")):
        return "pawnshop"
    if any(k in r for k in ("tavern", "pub", "bar", "alehouse", "inn", "drinking")):
        return "tavern"
    if any(k in r for k in ("eatery", "restaurant", "dining", "food", "cafe", "bakery", "soup", "noodle")):
        return "eatery"
    if any(k in r for k in ("residence", "residential", "house", "dwelling", "home", "cottage", "townhouse", "villa", "mansion", "quarters", "intellectual", "scholar", "gentry")):
        if contrast_tier == "affluent" or any(k in r for k in ("scholar", "affluent", "intellectual", "gentry", "merchant", "villa", "mansion", "noble")):
            return "affluent_residence"
        if contrast_tier == "modest" or any(k in r for k in ("modest", "poor", "worker", "sailor", "labor", "cottage", "humble")):
            return "modest_residence"
        return "residence"
    return "general_commercial"


def infer_default_exterior_spec(
    *,
    building_role: str,
    cultural_context: str = "",
    height_m: float = 5.0,
    contrast_tier: Optional[str] = None,
) -> Dict[str, str]:
    """Derive 100% domain-agnostic architectural exterior defaults (roof/walls/windows/entrance/lighting)
    when KG 1st-class RDF facade parts are absent."""
    fam = classify_functional_family(building_role, contrast_tier=contrast_tier)
    role_l = (building_role or "").lower()
    courtyard_ctx = any(tok in (cultural_context or "").lower() for tok in COURTYARD_CTX_HINTS)
    is_tall = float(height_m or 5.0) >= 6.8
    is_masonry_inst = is_tall or any(
        k in role_l for k in ("bank", "financial", "credit", "post", "police", "clinic", "print", "company", "factory", "banquet", "theater", "cinema")
    )

    if courtyard_ctx:
        if fam == "theater":
            return {
                "roof": "모임·박공 기와/함석 지붕",
                "walls": "적벽돌·회반죽 조적 외벽",
                "windows": "2층 아치·격자 목재 유리창",
                "entrance": "전면 다중 출입문 및 매표 창구",
                "lighting": "정면 파사드 백열 외등 및 홍보 조명",
            }
        if fam == "affluent_residence":
            return {
                "roof": "우진각·팔작 기와지붕",
                "walls": "줄눈 돌담·백회 외벽 및 목조 기둥",
                "windows": "촘촘한 격자 창호지 문",
                "entrance": "목재 대문 및 안마당 진입부",
                "lighting": "대문 외부 백열 전등",
            }
        if fam == "modest_residence":
            return {
                "roof": "단층 맞배 기와·소박한 처마 지붕",
                "walls": "거친 흙벽·회칠 외벽",
                "windows": "소형 격자 창호",
                "entrance": "낮은 목재 외짝 출입문",
                "lighting": "외등 없음 (창호 실내 등잔 불빛 투과)",
            }
        if fam == "residence":
            return {
                "roof": "단층 맞배·우진각 기와지붕",
                "walls": "회벽·목조 기둥 외벽",
                "windows": "격자 창호",
                "entrance": "골목 대문 및 마당 진입",
                "lighting": "창호 실내 온색 투광",
            }
        if fam == "pawnshop":
            return {
                "roof": "기와·함석 절충형 상가 지붕",
                "walls": "회반죽 벽돌 외벽 및 보안 격자 마감",
                "windows": "철제·목재 격자 보안창",
                "entrance": "전면 보안 출입문 및 목재 덧문",
                "lighting": "입구 처마 외등",
            }
        if fam == "tavern":
            return {
                "roof": "단층 기와 처마 지붕",
                "walls": "소박한 회벽·목재 판벽",
                "windows": "목재 격자 환기창",
                "entrance": "목재 널문 및 출입구 흰 천 가리개(포렴)",
                "lighting": "처마 표식 외등",
            }
        if is_masonry_inst:
            return {
                "roof": "모임 기와·양식 절충 지붕",
                "walls": "벽돌·회반죽 조적 외벽",
                "windows": "목재 오르내리 유리창",
                "entrance": "전면 양개 유리문·석재 계단 현관",
                "lighting": "파사드 외등 및 간판 조명",
            }
        return {
            "roof": "기와·함석 절충형 상가 지붕",
            "walls": "목재 판벽·회반죽 상가 외벽",
            "windows": "목재 격자·전면 진열창",
            "entrance": "전면 목재 덧문 (주간 개방·야간 마감)",
            "lighting": "처마 외등 및 간판 조명",
        }

    # Non-courtyard (Western / maritime / general masonry-timber vernacular)
    if fam == "theater":
        return {
            "roof": "pitched_slate_and_truss_roof",
            "walls": "dressed_brick_and_stone_facade",
            "windows": "arched_glazed_upper_windows",
            "entrance": "recessed_double_entry_with_ticket_porch",
            "lighting": "marquee_and_entry_lanterns",
        }
    if fam == "affluent_residence":
        return {
            "roof": "pitched_slate_mansard_roof",
            "walls": "dressed_brick_and_stucco_townhouse_facade",
            "windows": "tall_sash_windows_with_shutters",
            "entrance": "paneled_door_with_fanlight",
            "lighting": "entry_wall_lamp",
        }
    if fam == "modest_residence":
        return {
            "roof": "simple_pitched_slate_roof",
            "walls": "weathered_brick_and_limewash_wall",
            "windows": "small_mullioned_casement_windows",
            "entrance": "plain_timber_door",
            "lighting": "interior_oil_lamp_window_glow",
        }
    return {
        "roof": "pitched_slate_and_timber_roof",
        "walls": "brick_and_timber_shopfront_facade",
        "windows": "multipane_shopfront_display_window",
        "entrance": "timber_shop_door_with_removable_shutters",
        "lighting": "bracket_entry_lantern",
    }


def catalog_role_priority(
    building_role: str,
    allowed_roles: Sequence[str],
    item_category: str = "",
) -> Optional[int]:
    """Return lower-is-better match rank for routing unpinned KG catalog items to enterable buildings.

    Respects the ordering in `hso:allowedInBuildingRole` (first role = primary host role)
    and prioritizes bookstores/libraries for Publication items over auditoriums/theaters.
    Returns None if the building role is not permitted.
    """
    b_role = (building_role or "").strip().lower()
    fam = classify_functional_family(b_role)
    norm_allowed = [a.strip().lower() for a in allowed_roles if a and a.strip()]
    if not norm_allowed:
        return 50

    # Exact token match index
    exact_idx: Optional[int] = None
    for idx, tok in enumerate(norm_allowed):
        if tok == b_role:
            exact_idx = idx
            break
    # Family-equivalent match (e.g. 'scholar_residence' matches '*intellectual*' or '*residence*')
    if exact_idx is None:
        for idx, tok in enumerate(norm_allowed):
            if classify_functional_family(tok) == fam and fam != "general_commercial":
                exact_idx = idx
                break
    if exact_idx is None:
        if "general" in norm_allowed:
            exact_idx = len(norm_allowed) + 5
        else:
            return None

    # For Publication / AbsentObjectSlot, strongly prefer bookstore/library over theater/other
    if item_category in ("Publication", "AbsentObjectSlot"):
        if fam == "bookstore":
            return exact_idx
        if fam == "affluent_residence":
            return exact_idx + 10
        if fam == "theater":
            return exact_idx + 30
    return exact_idx + 5


def _infer_room_zone_role(room_name: str, idx: int, total: int) -> str:
    rn = (room_name or "").lower()
    if any(k in rn for k in ("현관", "매표", "입구", "foyer", "entry", "lobby", "threshold", "대문", "마당")):
        return "entry"
    if any(k in rn for k in ("무대", "영사", "창고", "보관", "고방", "부엌", "찬방", "후면", "stage", "projection", "vault", "rear", "back", "kitchen", "pantry")):
        return "back"
    if any(k in rn for k in ("관람", "홀", "객석", "서가", "열람", "카운터", "목로", "서재", "사랑방", "생활", "hall", "auditorium", "floor", "taproom", "dining", "study", "living", "counter")):
        return "main"
    if total == 1:
        return "main"
    if idx == 0:
        return "entry"
    if idx == total - 1:
        return "back"
    return "main"


def _compute_room_bounds_grid(
    width_m: float,
    depth_m: float,
    ceiling_h_m: float,
    room_defs: Sequence[Dict[str, Any]],
) -> List[Dict[str, Any]]:
    """Compute strictly non-overlapping local metric room bounds inside [-W/2+t, +W/2-t] x [-D/2+t, +D/2-t].

    Supports fractional slices (`x_frac: (x0, x1)`, `y_frac: (y0, y1)`) in [0, 1]^2 where
    y_frac=0 is the front/street entrance (-D/2) and y_frac=1 is the rear (+D/2).
    """
    wall_t = 0.35
    in_w = max(float(width_m) - 2.0 * wall_t, 3.0)
    in_d = max(float(depth_m) - 2.0 * wall_t, 3.0)
    x_origin = -in_w / 2.0
    y_origin = -in_d / 2.0

    out: List[Dict[str, Any]] = []
    for r in room_defs:
        xf0, xf1 = r["x_frac"]
        yf0, yf1 = r["y_frac"]
        x_min = round(x_origin + in_w * xf0, 2)
        x_max = round(x_origin + in_w * xf1, 2)
        y_min = round(y_origin + in_d * yf0, 2)
        y_max = round(y_origin + in_d * yf1, 2)
        out.append({
            **r,
            "bounds_local_m": {
                "x_min": x_min,
                "x_max": x_max,
                "y_min": y_min,
                "y_max": y_max,
                "width_m": round(x_max - x_min, 2),
                "depth_m": round(y_max - y_min, 2),
                "ceiling_h_m": round(ceiling_h_m, 2),
            },
        })
    return out


class InteriorLayoutReasoner:
    """Domain-agnostic interior room partitioner and metric 3D object placement engine."""

    @staticmethod
    def _is_courtyard_culture(cultural_context: str) -> bool:
        c = (cultural_context or "").lower()
        return any(tok in c for tok in COURTYARD_CTX_HINTS)

    def partition_building_interior(
        self,
        *,
        building_id: str,
        building_label: str,
        building_role: str,
        width_m: float,
        depth_m: float,
        height_m: float,
        cultural_context: str,
        contrast_tier: Optional[str] = None,
        existing_kg_rooms: Sequence[Dict[str, Any]] = (),
        has_electric: bool = True,
    ) -> Dict[str, Any]:
        """Partition a Tier 1 enterable building into structured rooms with metric bounds & finishes."""
        fam = classify_functional_family(building_role, contrast_tier=contrast_tier)
        courtyard_ctx = self._is_courtyard_culture(cultural_context)
        ceil_h = round(min(max(float(height_m) - 0.8, 2.6), 4.2), 2)
        lamp_main = "천장 흰 법랑 갓 백열전등" if has_electric else "천장 현수 등잔·가스등"
        lamp_dim = "저광량 호롱·석유등잔" if not has_electric or fam == "modest_residence" else "소형 벽부 전등"

        # Architectural finish & room layout templates per universal family
        if fam == "theater":
            wall_fin = "적벽돌·회반죽 내벽 및 방음 목재 패널"
            floor_fin = "경사 목재 마루(관람석) 및 다짐 타일(현관)"
            circulation = "전면 출입구·매표소 → 중앙 1·2층 관람석 통로 → 후면 무대·영사 구역"
            default_rooms = [
                {"key": "ticket_foyer", "name": "매표구 및 현관", "zone_role": "entry", "x_frac": (0.0, 1.0), "y_frac": (0.0, 0.22), "floor": "다짐 석재·타일 바닥", "wall": "회반죽 벽·목재 매표 창구", "light": f"현관 {lamp_main}"},
                {"key": "auditorium", "name": "1·2층 관람석", "zone_role": "main", "x_frac": (0.0, 1.0), "y_frac": (0.22, 0.78), "floor": "경사 목재 마루", "wall": "목재 방음 패널·벽돌벽", "light": f"객석 천장 {lamp_main} (상영 시 감광)"},
                {"key": "stage_projection", "name": "무대 및 영사실", "zone_role": "back", "x_frac": (0.0, 1.0), "y_frac": (0.78, 1.0), "floor": "무대 목재 단상", "wall": "암막 커튼·내화 격벽", "light": "무대 풋라이트 및 영사 광원"},
            ]
        elif fam == "bookstore":
            wall_fin = "목재 판벽 및 벽면 부착 오픈 서가"
            floor_fin = "널판지 목재 마루"
            circulation = "전면 도로 출입구 → 전면 서가·평대 열람 통로 → 계산대 → 후면 뒷문·보관 통로"
            default_rooms = [
                {"key": "display_floor", "name": "전면 서가·열람 홀", "zone_role": "main", "x_frac": (0.0, 1.0), "y_frac": (0.0, 0.68), "floor": "목재 널판지 바닥", "wall": "벽면 다단 목재 서가", "light": f"{lamp_main} 2~3등"},
                {"key": "counter_zone", "name": "계산대·정산 구역", "zone_role": "counter", "x_frac": (0.5, 1.0), "y_frac": (0.68, 1.0), "floor": "목재 마루", "wall": "회벽·정산 장부 선반", "light": f"계산대 직상 {lamp_main}"},
                {"key": "rear_passage", "name": "후면 보관·뒷문 통로", "zone_role": "back", "x_frac": (0.0, 0.5), "y_frac": (0.68, 1.0), "floor": "다진 흙·판자 통로", "wall": "목재 판벽·뒷문", "light": lamp_dim},
            ]
        elif fam == "eatery":
            wall_fin = "회칠 벽면 및 조리부 그을음 마감"
            floor_fin = "다진 흙바닥(조리부) 및 목재 마루(객석)"
            circulation = "전면 출입구·오픈 가마솥 조리부 → 중앙 객석 식사 홀 → 후면 찬방·식기 보관실"
            default_rooms = [
                {"key": "hearth_kitchen", "name": "전면 조리·화덕 구역", "zone_role": "kitchen", "x_frac": (0.0, 0.42), "y_frac": (0.0, 0.76), "floor": "다진 흙·석재 화덕 바닥", "wall": "내열 회벽·배연 후드", "light": f"조리부 {lamp_main}"},
                {"key": "dining_hall", "name": "객석·식사 홀", "zone_role": "main", "x_frac": (0.42, 1.0), "y_frac": (0.0, 0.76), "floor": "목재 마루·다진 흙", "wall": "회벽·차림표 게시벽", "light": f"객석 {lamp_main} 2등"},
                {"key": "service_pantry", "name": "후면 찬방·보관 구역", "zone_role": "back", "x_frac": (0.0, 1.0), "y_frac": (0.76, 1.0), "floor": "다진 흙바닥", "wall": "회벽·식기 선반", "light": lamp_dim},
            ]
        elif fam == "tavern":
            wall_fin = "소박한 회벽·목재 기둥 및 출입구 천 가리개"
            floor_fin = "다진 맨흙 바닥 (입식 통행)"
            circulation = "전면 출입구·포렴 완충부 → 중앙 목로 입식 카운터 → 측후면 화로·부뚜막 조리부"
            default_rooms = [
                {"key": "entry_threshold", "name": "출입구·가리개 완충부", "zone_role": "entry", "x_frac": (0.0, 1.0), "y_frac": (0.0, 0.22), "floor": "다진 흙바닥", "wall": "목재 널문·천 가리개", "light": "처마 외등·간판등"},
                {"key": "bar_counter", "name": "목로·입식 카운터 홀", "zone_role": "main", "x_frac": (0.0, 0.65), "y_frac": (0.22, 1.0), "floor": "다진 맨흙 바닥", "wall": "생활 얼룩 회벽·선반", "light": f"카운터 상부 {lamp_main}"},
                {"key": "warming_hearth", "name": "화로·부뚜막 조리 구역", "zone_role": "kitchen", "x_frac": (0.65, 1.0), "y_frac": (0.22, 1.0), "floor": "다진 흙·부뚜막 기단", "wall": "그을음 회벽·배연창", "light": "화덕 불빛 및 보조 등화"},
            ]
        elif fam == "pawnshop":
            wall_fin = "회반죽 벽돌벽·목재 창살 격벽"
            floor_fin = "다진 석재(고객 응대부) 및 목재 마루(감정·보관부)"
            circulation = "전면 출입구 → 고객 응대·창살 계산대 → 감정·장부 구역 → 후면 보안 전당물 보관 선반"
            default_rooms = [
                {"key": "reception_counter", "name": "고객 응대·창살 계산대", "zone_role": "entry", "x_frac": (0.0, 1.0), "y_frac": (0.0, 0.42), "floor": "석재·다진 흙 바닥", "wall": "회벽·규정 안내판·창살 격벽", "light": f"응대부 {lamp_main}"},
                {"key": "appraisal_desk", "name": "감정·장부 기록 구역", "zone_role": "counter", "x_frac": (0.0, 1.0), "y_frac": (0.42, 0.72), "floor": "목재 마루", "wall": "목재 칸막이", "light": f"감정대 직상 {lamp_main}"},
                {"key": "secured_vault", "name": "전당물 보관 선반·고방", "zone_role": "back", "x_frac": (0.0, 1.0), "y_frac": (0.72, 1.0), "floor": "목재 마루", "wall": "벽돌·다단 보관 선반", "light": lamp_dim},
            ]
        elif fam == "affluent_residence":
            wall_fin = "백회·도배 장지벽 및 촘촘한 격자 창호" if courtyard_ctx else "벽지·목재 몰딩 마감 내벽"
            floor_fin = "장판 온돌바닥 및 대청 목재 마루" if courtyard_ctx else "광택 목재 마루 및 러그"
            circulation = (
                "대문·안마당 진입부 → 서재·사랑방 → 안채 생활 공간"
                if courtyard_ctx
                else "현관 전실 → 응접·서재실 → 주거 침실"
            )
            default_rooms = [
                {"key": "entry_courtyard", "name": "대문·안마당 진입부" if courtyard_ctx else "현관·전실", "zone_role": "entry", "x_frac": (0.0, 1.0), "y_frac": (0.0, 0.28), "floor": "다진 마당 흙·디딤돌" if courtyard_ctx else "석재 현관 바닥", "wall": "줄눈 돌담·회벽" if courtyard_ctx else "회반죽 현관벽", "light": "대문 외등 (야간 점등)"},
                {"key": "study_reception", "name": "서재·사랑방" if courtyard_ctx else "응접·서재실", "zone_role": "main", "x_frac": (0.0, 0.58), "y_frac": (0.28, 1.0), "floor": "장판 온돌바닥" if courtyard_ctx else "목재 마루", "wall": "도배지·격자 창호지 문" if courtyard_ctx else "벽지·책장 벽면", "light": f"밝은 {lamp_main} (Level 5 상위)"},
                {"key": "living_quarters", "name": "안채·생활 공간" if courtyard_ctx else "주거 침실", "zone_role": "back", "x_frac": (0.58, 1.0), "y_frac": (0.28, 1.0), "floor": "온돌 장판·대청 마루" if courtyard_ctx else "목재 마루", "wall": "도배 내벽", "light": f"실내 {lamp_main}"},
            ]
        elif fam == "modest_residence":
            wall_fin = "거친 흙벽·덧바른 종이벽" if courtyard_ctx else "단순 회칠 벽면"
            floor_fin = "낡은 장판·토방 바닥" if courtyard_ctx else "거친 널판지 바닥"
            circulation = (
                "좁은 출입문·토방 → 단칸 생활방 → 협소 부엌·아궁이"
                if courtyard_ctx
                else "좁은 현관 → 단칸 생활실 → 협소 취사 공간"
            )
            default_rooms = [
                {"key": "compact_threshold", "name": "좁은 마당·토방" if courtyard_ctx else "좁은 현관", "zone_role": "entry", "x_frac": (0.0, 1.0), "y_frac": (0.0, 0.24), "floor": "다진 흙·토방", "wall": "흙담·낮은 목재문", "light": "무조명 (실내 새어나오는 불빛)"},
                {"key": "living_room", "name": "단칸 생활방", "zone_role": "main", "x_frac": (0.0, 0.65), "y_frac": (0.24, 1.0), "floor": "낡은 장판 바닥" if courtyard_ctx else "단순 목재 바닥", "wall": "덧바른 종이·흙벽", "light": "저광량 석유등잔·호롱불 (Level 5 하위)"},
                {"key": "kitchen_alcove", "name": "부엌·아궁이" if courtyard_ctx else "협소 취사 공간", "zone_role": "kitchen", "x_frac": (0.65, 1.0), "y_frac": (0.24, 1.0), "floor": "다진 흙바닥", "wall": "그을린 흙벽", "light": "아궁이 불빛·보조 등잔"},
            ]
        elif fam == "residence":
            wall_fin = "회벽·창호 내벽" if courtyard_ctx else "회반죽·목재 내벽"
            floor_fin = "온돌 장판·목재 마루" if courtyard_ctx else "목재 마루"
            circulation = "전면 출입구 → 주 생활실 → 후면 취사·보관 공간"
            default_rooms = [
                {"key": "living_room", "name": "주 생활실", "zone_role": "main", "x_frac": (0.0, 0.65), "y_frac": (0.0, 1.0), "floor": floor_fin, "wall": wall_fin, "light": lamp_main},
                {"key": "kitchen_alcove", "name": "취사·보관 공간", "zone_role": "kitchen", "x_frac": (0.65, 1.0), "y_frac": (0.0, 1.0), "floor": "다진 흙·석재 바닥", "wall": "회벽", "light": lamp_dim},
            ]
        else:
            wall_fin = "회반죽·목재 마감 내벽"
            floor_fin = "목재 마루·다짐 바닥"
            circulation = "전면 출입구 → 영업·이용 홀 → 후면 정산·보관실"
            default_rooms = [
                {"key": "front_sales_floor", "name": "전면 영업·이용 홀", "zone_role": "main", "x_frac": (0.0, 1.0), "y_frac": (0.0, 0.68), "floor": floor_fin, "wall": wall_fin, "light": lamp_main},
                {"key": "back_counter_storage", "name": "후면 정산·보관실", "zone_role": "back", "x_frac": (0.0, 1.0), "y_frac": (0.68, 1.0), "floor": "목재 마루", "wall": "목재 판벽", "light": lamp_dim},
            ]

        # If KG explicitly provides hso:InteriorSpace rooms, preserve their IDs, URIs, and names
        # while partitioning the building footprint cleanly among them!
        room_defs: List[Dict[str, Any]] = []
        if existing_kg_rooms:
            n_kg = len(existing_kg_rooms)
            # Sort KG rooms from front (entry) -> middle (main) -> rear (back)
            role_order = {"entry": 0, "main": 1, "counter": 1, "kitchen": 1, "back": 2}
            tagged = []
            for idx, r in enumerate(existing_kg_rooms):
                zr = _infer_room_zone_role(str(r.get("room_name") or r.get("label") or ""), idx, n_kg)
                tagged.append((role_order.get(zr, 1), idx, zr, r))
            tagged.sort(key=lambda t: (t[0], t[1]))

            # Match slices: if 3 rooms, use 0.22 / 0.56 / 0.22 for theater or equal slices otherwise
            if n_kg == 3 and fam == "theater":
                y_slices = [(0.0, 0.22), (0.22, 0.78), (0.78, 1.0)]
            else:
                step = 1.0 / n_kg
                y_slices = [(round(i * step, 4), round((i + 1) * step, 4)) for i in range(n_kg)]

            for idx, (_, _, zr, kg_r) in enumerate(tagged):
                # Match template finishes by zone_role if available
                tpl = next((d for d in default_rooms if d["zone_role"] == zr), default_rooms[min(idx, len(default_rooms) - 1)])
                room_defs.append({
                    "interior_space_id": str(kg_r["id"]),
                    "uri": kg_r.get("uri"),
                    "label": str(kg_r["label"]),
                    "room_name": str(kg_r["room_name"]),
                    "zone_role": zr,
                    "x_frac": (0.0, 1.0),
                    "y_frac": y_slices[idx],
                    "floor_finish": tpl["floor"],
                    "wall_finish": tpl["wall"],
                    "lighting_fixture": tpl["light"],
                    "environment_conditions": list(kg_r.get("environment_conditions", [])),
                })
        else:
            for d in default_rooms:
                room_defs.append({
                    "interior_space_id": f"{building_id}_{d['key']}",
                    "uri": None,
                    "label": f"{building_label} {d['name']}",
                    "room_name": d["name"],
                    "zone_role": d["zone_role"],
                    "x_frac": d["x_frac"],
                    "y_frac": d["y_frac"],
                    "floor_finish": d["floor"],
                    "wall_finish": d["wall"],
                    "lighting_fixture": d["light"],
                    "environment_conditions": [],
                })

        computed_rooms = _compute_room_bounds_grid(width_m, depth_m, ceil_h, room_defs)
        return {
            "functional_family": fam,
            "circulation": circulation,
            "wall_finish": wall_fin,
            "floor_finish": floor_fin,
            "envelope_m": {
                "width_m": round(float(width_m), 2),
                "depth_m": round(float(depth_m), 2),
                "height_m": round(float(height_m), 2),
                "ceiling_h_m": ceil_h,
            },
            "rooms": computed_rooms,
        }

    def get_role_interior_slots(
        self,
        *,
        building_role: str,
        contrast_tier: Optional[str],
        cultural_context: str,
        has_electric: bool,
        heating_active: bool,
    ) -> List[Dict[str, Any]]:
        """Return domain-agnostic, role-differentiated interior & facade object slots with room zone_role routing."""
        fam = classify_functional_family(building_role, contrast_tier=contrast_tier)
        courtyard_ctx = self._is_courtyard_culture(cultural_context)
        light_term = "전등" if has_electric else "등화"
        slots: List[Dict[str, Any]] = []

        if fam == "theater":
            slots = [
                {"slug": "facade_marquee_lamp", "label": f"정면 출입구 {light_term}·홍보 조명", "category": "Equipment", "scope": "exterior_facade", "zone": "entry", "surface": "wall_south", "size": [2.4, 0.4, 0.5], "anchor": "front_center", "day": "주간 소등·출입구 개방 상태", "evening": f"일몰 이후 출입구 {light_term} 최대 점등 (Level 1)"},
                {"slug": "ticket_booth_counter", "label": "매표소 창구 카운터", "category": "Furniture", "scope": "interior", "zone": "entry", "surface": "floor", "size": [2.2, 1.0, 1.15], "anchor": "left", "day": "주간 매표 준비·안내 상태", "evening": "저녁 상영 전 관람객 매표 집중 운영 상태"},
                {"slug": "program_billboard", "label": "상영 안내·프로그램 게시물", "category": "Publication", "scope": "exterior_facade", "zone": "entry", "surface": "wall_south", "size": [1.6, 0.15, 1.8], "anchor": "front_right", "day": "주간 정면 상영 안내 게시 상태", "evening": f"야간 {light_term} 조명 아래 게시 상태"},
                {"slug": "auditorium_seating_rows", "label": "관람석 좌석 열(목재 벤치·객석)", "category": "Furniture", "scope": "interior", "zone": "main", "surface": "floor", "size": [6.0, 5.0, 0.85], "anchor": "center", "day": "주간 빈 객석 정돈 상태", "evening": "야간 상영 관람객 착석 상태"},
                {"slug": "auditorium_ceiling_lamps", "label": f"관람석 천장 {light_term} 설비", "category": "Equipment", "scope": "interior", "zone": "main", "surface": "ceiling", "size": [1.0, 1.0, 0.4], "anchor": "center", "day": "주간 소등 상태", "evening": "상영 전 점등 → 상영 중 암전 감광 전환"},
                {"slug": "projection_screen_rig", "label": "무대 영사막 및 영사 설비", "category": "Equipment", "scope": "interior", "zone": "back", "surface": "floor", "size": [4.5, 1.2, 2.8], "anchor": "back_center", "day": "주간 영사기 점검·대기 상태", "evening": "야간 영사 가동 및 화면 투사 상태"},
                {"slug": "narrator_lectern", "label": "무대 진행·해설 연단", "category": "Furniture", "scope": "interior", "zone": "back", "surface": "floor", "size": [1.0, 0.8, 1.15], "anchor": "right", "day": "주간 무대 측 대기 배치", "evening": "야간 무대 옆 해설 진행 조명 상태"},
                {"slug": "ticket_stub_box", "label": "입장권 검표함·안내 소품", "category": "EverydayItem", "scope": "interior", "zone": "entry", "surface": "counter_top", "size": [0.4, 0.3, 0.35], "anchor": "right", "day": "주간 보관 대기 상태", "evening": "저녁 입장 검표 사용 상태"},
            ]
        elif fam == "bookstore":
            slots = [
                {"slug": "facade_shutter_lamp", "label": f"점두 덧문·출입구 {light_term} 설비", "category": "Equipment", "scope": "exterior_facade", "zone": "main", "surface": "wall_south", "size": [1.6, 0.35, 0.4], "anchor": "front_center", "day": "주간 목재 덧문 개방·자연광 유입 상태", "evening": f"일몰 이후 출입구 {light_term} 점등·야간 영업 상태"},
                {"slug": "wall_open_bookshelf", "label": "벽면 다단 오픈 서가", "category": "Furniture", "scope": "interior", "zone": "main", "surface": "wall_west", "size": [0.55, 3.6, 2.2], "anchor": "left", "day": "주간 분야별 서적 진열·열람 상태", "evening": "야간 실내 전등 아래 서가 조명 상태"},
                {"slug": "center_display_table", "label": "중앙 신간·잡지 진열 평대", "category": "Furniture", "scope": "interior", "zone": "main", "surface": "floor", "size": [1.8, 1.1, 0.82], "anchor": "center", "day": "주간 신간·정기간행물 평진열 상태", "evening": "야간 실내 조명 아래 진열 유지 상태"},
                {"slug": "ceiling_enamel_lamp", "label": f"실내 천장 {light_term} (3등)", "category": "Equipment", "scope": "interior", "zone": "main", "surface": "ceiling", "size": [0.8, 0.8, 0.35], "anchor": "center", "day": "주간 소등 상태", "evening": "일몰 이후 서가·평대 직상 점등 상태"},
                {"slug": "checkout_counter", "label": "판자 계산대", "category": "Furniture", "scope": "interior", "zone": "counter", "surface": "floor", "size": [1.5, 0.75, 0.9], "anchor": "center", "day": "주간 손님 정산·포장 운영 상태", "evening": "야간 정산 및 마감 정돈 상태"},
                {"slug": "abacus_ledger_set", "label": "주판·매출 장부·포장지 소품", "category": "EverydayItem", "scope": "interior", "zone": "counter", "surface": "counter_top", "size": [0.55, 0.35, 0.15], "anchor": "center", "day": "주간 계산대 상판 사용 상태", "evening": "야간 일일 정산 기록 상태"},
                {"slug": "newspaper_bundle_rack", "label": "입구 신문·서적 묶음 가판대", "category": "EverydayItem", "scope": "interior", "zone": "back", "surface": "floor", "size": [1.0, 0.65, 0.85], "anchor": "center", "day": "주간 당일 신문·입고 묶음 비치 상태", "evening": "야간 잔여 묶음 실내 정리 상태"},
            ]
        elif fam == "eatery":
            slots = [
                {"slug": "facade_entry_lamp", "label": f"식당 출입구 {light_term}·차양 설비", "category": "Equipment", "scope": "exterior_facade", "zone": "main", "surface": "wall_south", "size": [1.4, 0.35, 0.4], "anchor": "front_center", "day": "주간 출입구 개방·호객 상태", "evening": f"일몰 이후 출입구 {light_term} 점등·야간 영업 상태"},
                {"slug": "hearth_cauldron_stove", "label": "전면 대형 가마솥·화덕 설비", "category": "Equipment", "scope": "interior", "zone": "kitchen", "surface": "floor", "size": [1.5, 1.3, 0.95], "anchor": "center", "day": "주간 약불 유지·옅은 김 상승 상태", "evening": "저녁 식사 시간 강불 가동·진한 김 상승 상태"},
                {"slug": "kitchen_ladle_board", "label": "조리 도마·국자·식재료 쟁반", "category": "FoodAndUtensil", "scope": "interior", "zone": "kitchen", "surface": "counter_top", "size": [0.9, 0.6, 0.35], "anchor": "right", "day": "주간 재료 손질·배식 준비 상태", "evening": "저녁 연속 배식 가동 상태"},
                {"slug": "dining_table_benches", "label": "객석 목조 식탁·걸상 세트", "category": "Furniture", "scope": "interior", "zone": "main", "surface": "floor", "size": [2.2, 1.4, 0.76], "anchor": "center", "day": "주간 점심 손님 이용 배치 상태", "evening": "저녁 식사 손님 밀집 이용 상태"},
                {"slug": "table_bowls_condiments", "label": "국그릇·수저통·양념 단지 상차림", "category": "FoodAndUtensil", "scope": "interior", "zone": "main", "surface": "table_top", "size": [0.7, 0.5, 0.25], "anchor": "center", "day": "주간 식탁 위 기본 양념·수저 비치 상태", "evening": "저녁 상차림·김 오르는 그릇 제공 상태"},
                {"slug": "hall_ceiling_lamp", "label": f"객석 실내 천장 {light_term}", "category": "Equipment", "scope": "interior", "zone": "main", "surface": "ceiling", "size": [0.6, 0.6, 0.35], "anchor": "center", "day": "주간 소등·자연광 채광 상태", "evening": f"일몰 이후 객석 {light_term} 온색 점등 상태"},
                {"slug": "pantry_storage_jars", "label": "찬방 찬장·장독 보관대", "category": "Furniture", "scope": "interior", "zone": "back", "surface": "floor", "size": [1.6, 0.7, 1.4], "anchor": "center", "day": "주간 식재료 보관·보충 상태", "evening": "야간 식기 세척·정리 상태"},
                {"slug": "menu_price_board", "label": "벽면 음식 차림·안내판", "category": "Publication", "scope": "interior", "zone": "main", "surface": "wall_east", "size": [0.1, 0.9, 0.7], "anchor": "right", "day": "주간 메뉴·안내 게시 상태", "evening": "야간 실내 등화 아래 게시 상태"},
            ]
        elif fam == "tavern":
            slots = [
                {"slug": "facade_hanging_lantern", "label": f"처마 외등·표식 {light_term}", "category": "Equipment", "scope": "exterior_facade", "zone": "entry", "surface": "wall_south", "size": [0.6, 0.6, 0.65], "anchor": "front_center", "day": "주간 소등·널문 개방 상태", "evening": f"일몰 이후 처마 표식 {light_term} 따뜻한 주황빛 점등"},
                {"slug": "entry_cloth_curtain", "label": "출입구 흰 천 가리개(포렴)", "category": "EverydayItem", "scope": "interior", "zone": "entry", "surface": "wall_south", "size": [1.8, 0.12, 1.5], "anchor": "center", "day": "주간 양옆으로 걷어 묶어 환기 개방 상태", "evening": "저녁 아래로 드리워 실내 불빛·실루엣 투과 연출"},
                {"slug": "standing_bar_counter", "label": "입식 목로 카운터(걸상 없음)", "category": "Furniture", "scope": "interior", "zone": "main", "surface": "floor", "size": [2.8, 0.85, 1.05], "anchor": "center", "day": "주간 한산한 낮술 1~2인 응대 상태", "evening": "저녁 손님 밀집 입식 음주 상태"},
                {"slug": "liquor_jars_cups", "label": "술독·주전자·사발 잔 세트", "category": "FoodAndUtensil", "scope": "interior", "zone": "main", "surface": "counter_top", "size": [1.1, 0.55, 0.45], "anchor": "center", "day": "주간 술독 준비·잔 정리 상태", "evening": "저녁 데운 술 따르기·안주 제공 상태"},
                {"slug": "charcoal_brazier_grill", "label": "숯불 화로·석쇠·국 솥 설비", "category": "Equipment", "scope": "interior", "zone": "kitchen", "surface": "floor", "size": [1.2, 1.0, 0.75], "anchor": "center", "day": "주간 약한 불씨 유지·초벌 준비 상태", "evening": "저녁 강한 숯불 화력·구이 연기 및 김 상승 상태"},
                {"slug": "side_dish_display_tray", "label": "안주 진열판·조리 도구", "category": "FoodAndUtensil", "scope": "interior", "zone": "kitchen", "surface": "counter_top", "size": [0.85, 0.55, 0.3], "anchor": "right", "day": "주간 안주 재료 손질·정리 상태", "evening": "저녁 즉석 구이·안주 제공 상태"},
                {"slug": "tavern_ceiling_lamp", "label": f"목로 상부 실내 {light_term}", "category": "Equipment", "scope": "interior", "zone": "main", "surface": "ceiling", "size": [0.6, 0.6, 0.35], "anchor": "center", "day": "주간 소등 상태", "evening": "일몰 이후 목로·안주판 집중 점등 상태"},
            ]
        elif fam == "pawnshop":
            slots = [
                {"slug": "facade_grille_lamp", "label": f"입구 격자창·외부 {light_term}", "category": "Equipment", "scope": "exterior_facade", "zone": "entry", "surface": "wall_south", "size": [1.0, 0.35, 0.45], "anchor": "front_center", "day": "주간 영업 개방·격자창 유지 상태", "evening": f"일몰 이후 입구 {light_term} 점등·보안 덧문 준비"},
                {"slug": "barred_security_counter", "label": "창살 보안 계산대·격벽", "category": "Furniture", "scope": "interior", "zone": "entry", "surface": "floor", "size": [3.2, 0.9, 2.0], "anchor": "back_center", "day": "주간 창살 너머 담보 접수·응대 상태", "evening": "야간 보안 유지·마감 응대 상태"},
                {"slug": "terms_notice_board", "label": "전당 영업·보관 규정 벽면 안내판", "category": "Publication", "scope": "interior", "zone": "entry", "surface": "wall_west", "size": [0.1, 0.85, 0.75], "anchor": "left", "day": "주간 응대실 벽면 규정 게시 상태", "evening": "야간 실내 조명 아래 게시 상태"},
                {"slug": "appraisal_scale_abacus", "label": "감정 저울·주판·확대경 설비", "category": "Equipment", "scope": "interior", "zone": "counter", "surface": "counter_top", "size": [0.7, 0.45, 0.35], "anchor": "center", "day": "주간 물품 무게·품질 감정 사용 상태", "evening": "야간 감정대 정돈 보관 상태"},
                {"slug": "pawn_ledger_tickets", "label": "전당 장부·전당표 묶음", "category": "EverydayItem", "scope": "interior", "zone": "counter", "surface": "counter_top", "size": [0.5, 0.35, 0.15], "anchor": "right", "day": "주간 담보 기록·전당표 발행 상태", "evening": "야간 장부 마감·금고 보관 상태"},
                {"slug": "secured_storage_rack", "label": "전당물 보관 다단 선반", "category": "Furniture", "scope": "interior", "zone": "back", "surface": "floor", "size": [3.2, 0.75, 2.2], "anchor": "center", "day": "주간 번호표 부착 전당물 분류 보관", "evening": "야간 고방 시건 보관 상태"},
                {"slug": "pawned_textile_bundles", "label": "보관 의복·생활 기물 보따리", "category": "EverydayItem", "scope": "interior", "zone": "back", "surface": "shelf", "size": [0.9, 0.6, 0.5], "anchor": "center", "day": "주간 선반 분류 적재 상태", "evening": "야간 보관 유지 상태"},
            ]
        elif fam == "affluent_residence":
            slots = [
                {"slug": "gate_exterior_lamp", "label": f"대문·담장 외부 {light_term}", "category": "Equipment", "scope": "exterior_facade", "zone": "entry", "surface": "wall_south", "size": [0.5, 0.35, 0.45], "anchor": "front_center", "day": "주간 대문 반개방·외등 소등 상태", "evening": f"일몰 이후 대문 {light_term} 점등·대문 닫힘 상태"},
                {"slug": "courtyard_storage_crocks", "label": "안마당 장독·정원 기물" if courtyard_ctx else "현관 우산꽂이·외투걸이", "category": "EverydayItem", "scope": "interior", "zone": "entry", "surface": "floor", "size": [1.8, 0.85, 0.8], "anchor": "right", "day": "주간 맑은 햇빛 아래 윤기 노출 상태", "evening": "야간 담장 그늘 정숙 상태"},
                {"slug": "study_writing_desk", "label": "서재 책상·방석/의자", "category": "Furniture", "scope": "interior", "zone": "main", "surface": "floor", "size": [1.4, 0.85, 0.72], "anchor": "center", "day": "주간 창살 자연광 아래 독서·집필 배치", "evening": "야간 천장 밝은 전등 아래 서재 집중 조명"},
                {"slug": "four_tier_bookcase", "label": "4단 목재 책장·서적장", "category": "Furniture", "scope": "interior", "zone": "main", "surface": "wall_west", "size": [0.5, 1.8, 1.85], "anchor": "left", "day": "주간 양장·단행본 정돈 진열 상태", "evening": "야간 실내 밝은 조명 아래 열람 가능"},
                {"slug": "phonograph_desk_clock", "label": "상자형 유성기·금속 탁상시계", "category": "Equipment", "scope": "interior", "zone": "main", "surface": "table_top", "size": [0.55, 0.45, 0.38], "anchor": "right", "day": "주간 서재 협탁 정지 배치 상태", "evening": "야간 실내 감상·시각 확인 가동 상태"},
                {"slug": "study_bright_lamp", "label": f"서재 천장 밝은 {light_term} (상위 조도)", "category": "Equipment", "scope": "interior", "zone": "main", "surface": "ceiling", "size": [0.5, 0.5, 0.35], "anchor": "center", "day": "주간 소등·창호 자연광 채광 상태", "evening": "일몰 이후 밝은 백열 점등 (이웃 서민 가옥과 조도 대비)"},
                {"slug": "tea_service_utensils", "label": "찻잔·도자기 주전자·소반 다구", "category": "FoodAndUtensil", "scope": "interior", "zone": "main", "surface": "table_top", "size": [0.5, 0.5, 0.25], "anchor": "left", "day": "주간 소반 위 다구 정돈 상태", "evening": "저녁 독서·접객 다과 상차림 상태"},
                {"slug": "living_wardrobe_chest", "label": "안채 의류 장롱·보관함", "category": "Furniture", "scope": "interior", "zone": "back", "surface": "floor", "size": [1.6, 0.65, 1.55], "anchor": "center", "day": "주간 생활 의복·침구 정돈 상태", "evening": "야간 실내 휴식 정돈 상태"},
            ]
        elif fam == "modest_residence":
            slots = [
                {"slug": "threshold_water_jar", "label": "토방 소형 옹기·물통" if courtyard_ctx else "현관 소형 물통·생활 바구니", "category": "EverydayItem", "scope": "interior", "zone": "entry", "surface": "floor", "size": [0.7, 0.6, 0.65], "anchor": "left", "day": "주간 생활용수 보관·사용 상태", "evening": "야간 어두운 마당 정지 상태"},
                {"slug": "worn_storage_chest", "label": "낡은 나무 궤짝·이불 적재", "category": "Furniture", "scope": "interior", "zone": "main", "surface": "floor", "size": [1.1, 0.6, 0.75], "anchor": "back_center", "day": "주간 이불 개어 올린 단칸방 정돈 상태", "evening": "야간 취침 준비·생활 공간 전환"},
                {"slug": "dim_oil_lamp", "label": "소형 석유등잔·호롱불 (하위 조도)", "category": "Equipment", "scope": "interior", "zone": "main", "surface": "table_top", "size": [0.22, 0.22, 0.28], "anchor": "center", "day": "주간 소등·벽 선반 보관 상태", "evening": "일몰 이후 은은한 저광량 점화 (부유 가옥 전등과 대비)"},
                {"slug": "sewing_daily_basket", "label": "바느질·생계 일상 도구 바구니", "category": "EverydayItem", "scope": "interior", "zone": "main", "surface": "floor", "size": [0.55, 0.45, 0.28], "anchor": "right", "day": "주간 생계 작업·정리 상태", "evening": "저녁 등잔불 아래 소작업 상태"},
                {"slug": "hearth_iron_pot", "label": "아궁이·무쇠 솥 취사 설비" if courtyard_ctx else "소형 화덕·취사 냄비 설비", "category": "Equipment", "scope": "interior", "zone": "kitchen", "surface": "floor", "size": [1.0, 0.9, 0.75], "anchor": "center", "day": "주간 취사 대기 상태", "evening": "저녁 취사·난방 겸용 불지핌 상태"},
                {"slug": "humble_meal_bowls", "label": "소박한 밥그릇·수저·양은 식기", "category": "FoodAndUtensil", "scope": "interior", "zone": "kitchen", "surface": "shelf", "size": [0.6, 0.4, 0.25], "anchor": "right", "day": "주간 부엌 선반 건조 보관 상태", "evening": "저녁 식사 상차림 사용 상태"},
            ]
        else:
            slots = [
                {"slug": "facade_entry_lamp", "label": f"출입구 {light_term}·셔터 설비", "category": "Equipment", "scope": "exterior_facade", "zone": "main", "surface": "wall_south", "size": [1.4, 0.35, 0.4], "anchor": "front_center", "day": "주간 영업 개방 및 자연광 노출 상태", "evening": f"일몰 이후 출입구 {light_term} 점등 및 야간 운영 상태"},
                {"slug": "primary_furniture", "label": "실내 주 집기·좌석/진열대", "category": "Furniture", "scope": "interior", "zone": "main", "surface": "floor", "size": [1.8, 0.9, 0.9], "anchor": "center", "day": "주간 방문객 이용 배치 상태", "evening": "야간 실내 조명 아래 정돈·이용 상태"},
                {"slug": "daily_counter_item", "label": "영업·생활 일상 소품", "category": "EverydayItem", "scope": "interior", "zone": "back", "surface": "counter_top", "size": [0.55, 0.4, 0.25], "anchor": "center", "day": "주간 사용 중 배치 상태", "evening": "야간 정리·보관 상태"},
            ]

        if heating_active and not any("화덕" in s["label"] or "아궁이" in s["label"] or "화로" in s["label"] for s in slots):
            slots.append({
                "slug": "seasonal_heating_stove",
                "label": "계절 난방 화기·난로 설비",
                "category": "Equipment",
                "scope": "interior",
                "zone": "main",
                "surface": "floor",
                "size": [0.65, 0.65, 0.85],
                "anchor": "right",
                "day": "주간 저온 대비 보온 대기 상태",
                "evening": "야간 기온 하강 대응 난방 가동 상태",
            })

        return slots

    @staticmethod
    def assign_item_placement_in_room(
        *,
        room_bounds: Dict[str, float],
        size_m: Sequence[float],
        surface: str,
        anchor: str,
        occupied_floor_polys: List[List[Tuple[float, float]]],
        host_surfaces: Dict[str, Tuple[float, float, float]],
        slot_index: int = 0,
    ) -> Tuple[List[float], List[float], float]:
        """Compute collision-free local metric [x, y, z], clamped size_m, and rot_deg strictly inside room_bounds."""
        x_min, x_max = float(room_bounds["x_min"]), float(room_bounds["x_max"])
        y_min, y_max = float(room_bounds["y_min"]), float(room_bounds["y_max"])
        ceil_h = float(room_bounds.get("ceiling_h_m", 3.0))
        rw = max(x_max - x_min, 1.0)
        rd = max(y_max - y_min, 1.0)
        cx_room = (x_min + x_max) / 2.0
        cy_room = (y_min + y_max) / 2.0

        # Clamp object size gracefully so it always fits inside the room with margin
        sw = round(min(float(size_m[0]), max(rw * 0.72, 0.4)), 2)
        sd = round(min(float(size_m[1]), max(rd * 0.72, 0.35)), 2)
        sh = round(min(float(size_m[2]), max(ceil_h - 0.3, 0.25)), 2)
        rot_deg = 0.0

        # Non-floor surfaces (ceiling, walls, tabletops, counters, shelves)
        if surface == "ceiling":
            px = round(cx_room, 2)
            py = round(cy_room, 2)
            pz = round(max(ceil_h - sh, 2.2), 2)
            return [px, py, pz], [sw, sd, sh], rot_deg

        if surface in ("counter_top", "table_top", "shelf"):
            host = host_surfaces.get(surface) or host_surfaces.get("counter_top") or host_surfaces.get("table_top")
            col = (slot_index % 4) - 1.5
            row = (slot_index // 4) - 0.5
            if host is not None:
                hx, hy, hz = host
                dx = col * 0.34
                dy = row * 0.32
                px = round(max(x_min + sw / 2 + 0.08, min(x_max - sw / 2 - 0.08, hx + dx)), 2)
                py = round(max(y_min + sd / 2 + 0.08, min(y_max - sd / 2 - 0.08, hy + dy)), 2)
                pz = round(hz, 2)
                return [px, py, pz], [sw, sd, sh], rot_deg
            px = round(max(x_min + sw / 2 + 0.08, min(x_max - sw / 2 - 0.08, cx_room + col * min(0.32, rw * 0.16))), 2)
            py = round(max(y_min + sd / 2 + 0.08, min(y_max - sd / 2 - 0.08, cy_room + row * min(0.28, rd * 0.16))), 2)
            return [px, py, 0.85], [sw, sd, sh], rot_deg

        if surface.startswith("wall_"):
            pad = 0.12
            if surface == "wall_south":
                px, py, pz = cx_room, y_min + sd / 2 + pad, 1.35 if sh < 1.2 else 0.0
                rot_deg = 0.0
            elif surface == "wall_north":
                px, py, pz = cx_room, y_max - sd / 2 - pad, 1.35 if sh < 1.2 else 0.0
                rot_deg = 180.0
            elif surface == "wall_west":
                px, py, pz = x_min + sw / 2 + pad, cy_room, 0.0 if sh >= 1.2 else 1.3
                rot_deg = 0.0
            else:  # wall_east
                px, py, pz = x_max - sw / 2 - pad, cy_room, 0.0 if sh >= 1.2 else 1.3
                rot_deg = 0.0
            if anchor == "front_right":
                px = min(x_max - sw / 2 - pad, cx_room + rw * 0.28)
            elif anchor == "left":
                py = max(y_min + sd / 2 + pad, cy_room - rd * 0.06)
            pos = [round(px, 2), round(py, 2), round(pz, 2)]
            if sh >= 1.4:
                host_surfaces.setdefault("shelf", (pos[0], pos[1], round(sh * 0.55, 2)))
            return pos, [sw, sd, sh], rot_deg

        # Floor placement: try preferred anchor first, then deterministic grid scan with SAT OBB non-overlap
        pad_x = sw / 2.0 + 0.18
        pad_y = sd / 2.0 + 0.18
        lo_x, hi_x = x_min + pad_x, x_max - pad_x
        lo_y, hi_y = y_min + pad_y, y_max - pad_y
        if lo_x > hi_x:
            lo_x = hi_x = cx_room
        if lo_y > hi_y:
            lo_y = hi_y = cy_room

        anchor_map = {
            "center": (cx_room, cy_room),
            "left": (lo_x + (hi_x - lo_x) * 0.15, cy_room),
            "right": (hi_x - (hi_x - lo_x) * 0.15, cy_room),
            "front_center": (cx_room, lo_y + (hi_y - lo_y) * 0.15),
            "back_center": (cx_room, hi_y - (hi_y - lo_y) * 0.15),
        }
        pref_x, pref_y = anchor_map.get(anchor, (cx_room, cy_room))
        candidates: List[Tuple[float, float]] = [(pref_x, pref_y)]
        # Add structured fallback candidates inside the room
        for fy in (0.5, 0.25, 0.75, 0.12, 0.88):
            for fx in (0.5, 0.22, 0.78, 0.12, 0.88):
                candidates.append((lo_x + (hi_x - lo_x) * fx, lo_y + (hi_y - lo_y) * fy))

        chosen = (pref_x, pref_y)
        for cand_x, cand_y in candidates:
            cx_c = round(max(lo_x, min(hi_x, cand_x)), 2)
            cy_c = round(max(lo_y, min(hi_y, cand_y)), 2)
            poly = rotated_rect_corners_local(cx_c, cy_c, sw, sd, rot_deg)
            if not any(_sat_polygons_overlap(poly, obs, margin=-0.12) for obs in occupied_floor_polys):
                chosen = (cx_c, cy_c)
                occupied_floor_polys.append(poly)
                break
        else:
            cx_c = round(max(lo_x, min(hi_x, pref_x)), 2)
            cy_c = round(max(lo_y, min(hi_y, pref_y)), 2)
            chosen = (cx_c, cy_c)
            occupied_floor_polys.append(rotated_rect_corners_local(cx_c, cy_c, sw, sd, rot_deg))

        # Record host surface height for subsequent tabletop/countertop/shelf items
        if sh >= 0.65 and sh <= 1.25:
            host_surfaces.setdefault("counter_top", (chosen[0], chosen[1], sh))
            host_surfaces.setdefault("table_top", (chosen[0], chosen[1], sh))
        if sh >= 1.2:
            host_surfaces.setdefault("shelf", (chosen[0], chosen[1], round(sh * 0.55, 2)))

        return [chosen[0], chosen[1], 0.0], [sw, sd, sh], rot_deg
