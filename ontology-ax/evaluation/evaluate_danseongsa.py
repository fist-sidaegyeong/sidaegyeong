"""Step 6: Danseongsa 150x150m Generalized Spatial Model Evaluation & Scorecard."""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Dict, List

from ax_nodes.pipeline import HistoricalSpacePipeline
from ax_nodes.schemas import BlueprintRequest, BuildingOverride, ObjectOverride

PROJECT_ROOT = Path(__file__).resolve().parent.parent
OUTPUTS_DIR = PROJECT_ROOT / "outputs"


def evaluate_danseongsa(pipe: HistoricalSpacePipeline | None = None) -> Dict[str, Any]:
    OUTPUTS_DIR.mkdir(exist_ok=True)
    pipe = pipe or HistoricalSpacePipeline()

    # 1) Default Generalized Danseongsa 150x150m Model (1920s_mid)
    bp_default = pipe.run(BlueprintRequest(space_id="danseongsa_150m_block", era="1920s_mid"))
    (OUTPUTS_DIR / "danseongsa_generalized_blueprint.json").write_text(
        bp_default.model_dump_json(indent=2), encoding="utf-8"
    )

    # 2) User-Customized Danseongsa Model:
    #    - Restrict enterable buildings to 4 chosen buildings
    #    - Override map-confirmed unknown lot ('unknown_lot_jongno_east') -> 'seolleongtang_house' (enterable!)
    #    - Customize dishes/books within allowed building setting scope (+ verify out-of-scope rejection)
    bp_custom = pipe.run(
        BlueprintRequest(
            space_id="danseongsa_150m_block",
            era="1920s_mid",
            enterable_building_ids=[
                "danseongsa_1918",
                "bookstore_jongno",
                "hanok_intellectual",
                "unknown_lot_jongno_east",
            ],
            building_overrides={
                "unknown_lot_jongno_east": BuildingOverride(
                    role="seolleongtang_house",
                    label="사용자 세팅: 종로 북측 설렁탕집",
                    enterable=True,
                    stories=1,
                    note="사료 공백 미상 필지를 사용자가 설렁탕집(내부 출입 가능)으로 커스텀 세팅",
                ),
            },
            object_overrides={
                "unknown_lot_jongno_east": ObjectOverride(add_object_ids=["obj_suyuk_plate"]),
                "bookstore_jongno": ObjectOverride(
                    add_object_ids=["obj_dongailbo_issue", "obj_sinyeoseong_mag", "obj_ttukbaegi"],
                    remove_object_ids=["obj_okrumong"],
                ),
            },
        )
    )
    (OUTPUTS_DIR / "danseongsa_custom_blueprint.json").write_text(
        bp_custom.model_dump_json(indent=2), encoding="utf-8"
    )

    # Build formal scorecard against curated Danseongsa historical criteria
    infra_ids = {i.id for i in bp_default.geography.infrastructure}
    bldg_ids = {b.id for b in bp_default.buildings.buildings}
    obj_ids = {o.id for o in bp_default.objects.objects}
    excl_ids = {e["id"] for e in bp_default.objects.temporally_excluded_objects}
    card_targets = {c.target_id for c in bp_default.functions.cards}

    checks: List[Dict[str, Any]] = [
        {
            "criterion": "지도 기반 핵심 인프라 배치 (종로 33m·돈화문로 19m·북편 전차복선·북영천·파자교)",
            "passed": {"road_jongno", "road_donhwamunno", "track_jongno_tram", "waterway_bukyeongcheon", "bridge_pajagyo"}.issubset(infra_ids),
        },
        {
            "criterion": "통행·간판 규범 (좌측통행 + 간판 우→좌 RTL)",
            "passed": bp_default.geography.traffic_side == "left" and bp_default.geography.signboard_direction == "RTL",
        },
        {
            "criterion": "1918년 단성사 배치 및 1934년 신축 단성사 자동 배제",
            "passed": "danseongsa_1918" in bldg_ids and "danseongsa_1934_new" not in bldg_ids,
        },
        {
            "criterion": "1926년 명월관 대문 배치 및 1928년 2층 양옥 자동 배제",
            "passed": "myeongwolgwan_1926" in bldg_ids and "myeongwolgwan_1928_new" not in bldg_ids,
        },
        {
            "criterion": "보행 150m 블록 vs 원경 랜드마크(돈화문·총독부 horizon_only) 분리",
            "passed": {"horizon_donhwamun", "horizon_ggc_building"}.issubset(set(bp_default.buildings.horizon_landmark_ids)),
        },
        {
            "criterion": "사료 공백 미상 필지 자동 일반화 디폴트 채움 및 추정 표기 배지 부여",
            "passed": bp_default.generalization.evidence_gap_filled_count >= 2
            and all(
                b.provenance.disclosure_badge
                for b in bp_default.buildings.buildings
                if b.is_evidence_gap_default
            ),
        },
        {
            "criterion": "『개벽』 폐간 의도적 빈자리(AbsentObjectSlot) 및 Function API 정보 카드 바인딩",
            "passed": "obj_gaebyeok_empty_slot" in obj_ids and "obj_gaebyeok_empty_slot" in card_targets and bp_default.functions.total_interactive_items >= 20,
        },
        {
            "criterion": "시대착오 객체 자동 배제 (1927 라디오·1928 버스·11월 별건곤·12월 백팔번뇌)",
            "passed": {"obj_regular_radio_1927", "obj_city_bus_1928", "obj_byeolgeon_gon", "obj_baekpal_beonnoe"}.issubset(excl_ids),
        },
        {
            "criterion": "W3C OWL 2 RL + SHACL 고증 검증 및 12번 통합 검증 100% 통과",
            "passed": bp_default.verification_certificate["overall_passed"] and bp_default.historical_verification.shacl_conforms,
        },
        {
            "criterion": "사용자 커스텀 세팅 (내부 출입 제한 + 미상 필지 업종 오버라이드 + 건물 세팅별 객체 범위 차단)",
            "passed": (
                bp_custom.verification_certificate["overall_passed"]
                and bp_custom.interiors.enterable_count == 4
                and any(o.id == "obj_suyuk_plate" and o.building_id == "unknown_lot_jongno_east" for o in bp_custom.objects.objects)
                and any(r["object_id"] == "obj_ttukbaegi" and r["building_id"] == "bookstore_jongno" for r in bp_custom.objects.rejected_object_overrides)
            ),
        },
    ]

    passed_n = sum(1 for c in checks if c["passed"])
    scorecard = {
        "space_id": bp_default.space_id,
        "era": bp_default.era_label,
        "score": f"{passed_n}/{len(checks)}",
        "pass_rate_pct": round(100.0 * passed_n / len(checks), 1),
        "checks": checks,
        "default_summary": {
            "total_footprints": bp_default.buildings.total_footprints,
            "enterable_count": bp_default.interiors.enterable_count,
            "evidence_gap_defaults": bp_default.buildings.evidence_gap_default_ids,
            "placed_objects": bp_default.objects.placed_count,
            "interactive_info_cards": bp_default.functions.total_interactive_items,
            "active_exclusions": len(bp_default.historical_verification.active_exclusions),
        },
        "custom_override_summary": {
            "enterable_ids": bp_custom.buildings.enterable_ids,
            "overridden_lot_objects": [o.label for o in bp_custom.objects.objects if o.building_id == "unknown_lot_jongno_east"],
            "rejected_out_of_scope_overrides": bp_custom.objects.rejected_object_overrides,
        },
    }
    (OUTPUTS_DIR / "danseongsa_scorecard.json").write_text(
        json.dumps(scorecard, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    return scorecard


if __name__ == "__main__":
    res = evaluate_danseongsa()
    print(json.dumps(res, ensure_ascii=False, indent=2))
