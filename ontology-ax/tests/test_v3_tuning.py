"""Comprehensive HSO-AX v3 Tuning & Domain-Agnostic Verification Suite.

Verifies:
1. 0% domain constants (zero hardcoding) across reasoning/, ax_nodes/, kg/sparql_queries.py, api/server.py
2. 0% leakage from Stage 9 id_registry.json / world/detail-plans into Stages 1–8
3. Cross-domain generality on an alien synthetic KG (1842 Victorian London Port) with NO registry:
   - 3-tier spatial framing (tier_1_enterable, tier_2_exterior_interactive, tier_3_background_infill, horizon_zone)
   - All 7 official HSO object categories (Furniture, Publication, FoodAndUtensil, EverydayItem, Equipment, Vehicle, AbsentObjectSlot)
   - All 3 placement scopes (interior, exterior_facade, public_street with place_id=None)
   - Automatic AbsentObjectSlot synthesis from recently discontinued KG item + excluded_items
   - Day<->Evening ObjectState transitions & seasonal_diurnal_context
   - Role-differentiated CharacterRole synthesis
   - Stage 8 W3C SHACL + Stage 9 Export SHACL PASS
4. Danseongsa 150x150m PR #20 (sidaegyeong-id-registry-1.1) parity in deterministic mode
5. Grounded live_llm v3 synthesis guardrail (accepts valid 7-category items, rejects invalid category & Tier 3 placement)
6. Stage 8 -> Stage 7c/7d real feedback remediation loop
"""
from __future__ import annotations

import json
import math
from pathlib import Path
from typing import Dict, Optional, Tuple

import pytest
from rdflib import Graph

from ax_nodes.gemini_provider import GeminiLiveProvider
from ax_nodes.pipeline import HistoricalSpacePipeline
from ax_nodes.schemas import (
    BlueprintRequest,
    OFFICIAL_OBJECT_CATEGORIES,
    PreservedEmptyZoneRequest,
    StoryPlaceRequest,
    StreetEventRequest,
)
from ax_nodes.world_adapter import WorldAdapter

PROJECT_ROOT = Path(__file__).resolve().parent.parent


@pytest.fixture(scope="module")
def default_kg_pipeline() -> HistoricalSpacePipeline:
    return HistoricalSpacePipeline()


def _build_victorian_port_1842_kg() -> Graph:
    ttl = """
    @prefix hso:  <https://w3id.org/hso/core#> .
    @prefix inst: <https://w3id.org/hso/resource/> .
    @prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .
    @prefix xsd:  <http://www.w3.org/2001/XMLSchema#> .

    inst:src_port_survey_1842 a hso:MapSource , hso:HistoricalSource ;
        rdfs:label "1842 Thames Dock Survey"@en ;
        hso:hasDateSemantics hso:CaptureOrEventDate ;
        hso:hasLicensePolicy hso:KOGL1 ;
        hso:publishOk true ;
        hso:sourceUrl "https://example.org/thames-1842" .

    inst:src_press_gazette_1842 a hso:NewspaperSource , hso:HistoricalSource ;
        rdfs:label "1842 London Dock Gazette"@en ;
        hso:hasDateSemantics hso:PublicationDate ;
        hso:hasLicensePolicy hso:KOGL1 ;
        hso:publishOk true ;
        hso:sourceUrl "https://example.org/gazette-1842" .

    inst:victorian_port_1842 a hso:TargetBlock ;
        rdfs:label "Thames Wharf 150m Block"@en ;
        hso:blockSizeM "150.0"^^xsd:decimal ;
        hso:originLat "51.5055"^^xsd:decimal ;
        hso:originLon "-0.0754"^^xsd:decimal ;
        hso:culturalContext "victorian_london_port_1840s" ;
        hso:trafficSide "left" ;
        hso:signboardDirection "LTR" ;
        hso:hasWeatherObservation inst:weather_1842_10_15 .

    inst:weather_1842_10_15 a hso:WeatherObservation ;
        rdfs:label "1842-10-15 London Dock Weather"@en ;
        hso:validFrom "1842-10-15"^^xsd:date ;
        hso:tempAvgC "11.2"^^xsd:decimal ;
        hso:tempMinC "6.8"^^xsd:decimal ;
        hso:tempMaxC "14.5"^^xsd:decimal ;
        hso:precipMm "0.5"^^xsd:decimal ;
        hso:supportedBy inst:src_port_survey_1842 .

    inst:stat_gas_lamps_1842 a hso:StatisticalObservation ;
        rdfs:label "Wharf Gas & Electric Lamp Index"@en ;
        hso:statCategory "electricity" ;
        hso:statYear "1842"^^xsd:integer ;
        hso:statValue "42.0"^^xsd:decimal ;
        hso:statUnit "lamps" ;
        hso:supportedBy inst:src_port_survey_1842 .

    inst:wharf_high_street a hso:Road ;
        rdfs:label "Wharf High Street"@en ;
        hso:spatiallyWithin inst:victorian_port_1842 ;
        hso:localX "0.0"^^xsd:decimal ; hso:localY "0.0"^^xsd:decimal ;
        hso:widthM "16.0"^^xsd:decimal ; hso:depthM "140.0"^^xsd:decimal ;
        hso:orientationDeg "0.0"^^xsd:decimal ;
        hso:surfaceMaterial "cobblestone" ;
        hso:hasEpistemicStatus hso:Confirmed ;
        hso:supportedBy inst:src_port_survey_1842 .

    inst:dock_tramway a hso:TransitTrack ;
        rdfs:label "Dockside Horse Tramway"@en ;
        hso:spatiallyWithin inst:victorian_port_1842 ;
        hso:localX "4.0"^^xsd:decimal ; hso:localY "0.0"^^xsd:decimal ;
        hso:widthM "3.0"^^xsd:decimal ; hso:depthM "140.0"^^xsd:decimal ;
        hso:orientationDeg "0.0"^^xsd:decimal ;
        hso:surfaceMaterial "iron_rail" ;
        hso:hasEpistemicStatus hso:Confirmed ;
        hso:supportedBy inst:src_port_survey_1842 .

    inst:port_curfew_1842 a hso:RegulatoryRule ;
        rdfs:label "Port Lantern & Traffic Ordinance"@en ;
        hso:locatedIn inst:victorian_port_1842 ;
        hso:validFrom "1840-01-01"^^xsd:date .

    # Tier 1 Enterable: Tavern
    inst:anchor_tavern_1838 a hso:EnterableBuilding ;
        rdfs:label "The Anchor Tavern"@en ;
        hso:spatiallyWithin inst:victorian_port_1842 ;
        hso:buildingRole "tavern" ;
        hso:renderZone "walkable" ;
        hso:localX "-20.0"^^xsd:decimal ; hso:localY "12.0"^^xsd:decimal ;
        hso:widthM "12.0"^^xsd:decimal ; hso:depthM "10.0"^^xsd:decimal ;
        hso:heightM "7.5"^^xsd:decimal ; hso:orientationDeg "0.0"^^xsd:decimal ;
        hso:distanceFromCenterM "23.3"^^xsd:decimal ;
        hso:validFrom "1838-01-01"^^xsd:date ;
        hso:hasEpistemicStatus hso:Confirmed ;
        hso:supportedBy inst:src_port_survey_1842 ;
        hso:hasPart inst:part_anchor_sign ;
        hso:hasInteriorSpace inst:room_anchor_main_hall .

    inst:part_anchor_sign a hso:Signboard ;
        rdfs:label "Anchor Tavern Signboard"@en ;
        hso:signboardText "THE ANCHOR TAVERN" .

    inst:room_anchor_main_hall a hso:InteriorSpace ;
        rdfs:label "Anchor Main Hall"@en ;
        hso:interiorRoomName "Main Taproom" .

    # Tier 2 Exterior-Interactive: Bookshop, Carriage Garage, Sundries Shop
    inst:thames_bookshop a hso:ExteriorOnlyBuilding ;
        rdfs:label "Thames Maritime Bookshop"@en ;
        hso:spatiallyWithin inst:victorian_port_1842 ;
        hso:buildingRole "bookstore" ;
        hso:renderZone "exterior_only" ;
        hso:localX "22.0"^^xsd:decimal ; hso:localY "15.0"^^xsd:decimal ;
        hso:widthM "8.0"^^xsd:decimal ; hso:depthM "8.0"^^xsd:decimal ;
        hso:heightM "6.0"^^xsd:decimal ; hso:orientationDeg "0.0"^^xsd:decimal ;
        hso:distanceFromCenterM "26.6"^^xsd:decimal ;
        hso:hasEpistemicStatus hso:Confirmed ;
        hso:supportedBy inst:src_port_survey_1842 ;
        hso:hasPart inst:part_bookshop_sign .

    inst:part_bookshop_sign a hso:Signboard ;
        rdfs:label "Bookshop Sign"@en ;
        hso:signboardText "THAMES BOOKS & CHARTS" .

    inst:wharf_carriage_garage a hso:ExteriorOnlyBuilding ;
        rdfs:label "Wharf Carriage Depot"@en ;
        hso:spatiallyWithin inst:victorian_port_1842 ;
        hso:buildingRole "carriage_garage" ;
        hso:renderZone "exterior_only" ;
        hso:localX "25.0"^^xsd:decimal ; hso:localY "-18.0"^^xsd:decimal ;
        hso:widthM "10.0"^^xsd:decimal ; hso:depthM "9.0"^^xsd:decimal ;
        hso:heightM "5.5"^^xsd:decimal ; hso:orientationDeg "0.0"^^xsd:decimal ;
        hso:distanceFromCenterM "30.8"^^xsd:decimal ;
        hso:hasEpistemicStatus hso:Confirmed ;
        hso:supportedBy inst:src_port_survey_1842 ;
        hso:hasPart inst:part_garage_sign .

    inst:part_garage_sign a hso:Signboard ;
        rdfs:label "Garage Sign"@en ;
        hso:signboardText "WHARF CARRIAGE DEPOT" .

    inst:dock_sundries_shop a hso:ExteriorOnlyBuilding ;
        rdfs:label "Dockside Sundries Merchant"@en ;
        hso:spatiallyWithin inst:victorian_port_1842 ;
        hso:buildingRole "general_commercial_shop" ;
        hso:renderZone "exterior_only" ;
        hso:localX "-24.0"^^xsd:decimal ; hso:localY "-20.0"^^xsd:decimal ;
        hso:widthM "7.5"^^xsd:decimal ; hso:depthM "7.5"^^xsd:decimal ;
        hso:heightM "5.0"^^xsd:decimal ; hso:orientationDeg "0.0"^^xsd:decimal ;
        hso:distanceFromCenterM "31.2"^^xsd:decimal ;
        hso:hasEpistemicStatus hso:Confirmed ;
        hso:supportedBy inst:src_port_survey_1842 .

    # Tier 3 Background Infill
    inst:unknown_back_lot_01 a hso:ExteriorOnlyBuilding ;
        rdfs:label "Unidentified Back Alley Parcel"@en ;
        hso:spatiallyWithin inst:victorian_port_1842 ;
        hso:buildingRole "unknown_residential_lot" ;
        hso:renderZone "exterior_only" ;
        hso:localX "-42.0"^^xsd:decimal ; hso:localY "-35.0"^^xsd:decimal ;
        hso:widthM "6.0"^^xsd:decimal ; hso:depthM "6.0"^^xsd:decimal ;
        hso:heightM "4.2"^^xsd:decimal ; hso:orientationDeg "0.0"^^xsd:decimal ;
        hso:distanceFromCenterM "54.7"^^xsd:decimal ;
        hso:hasEpistemicStatus hso:Estimated ;
        hso:disclosureLabel "추정"@ko .

    # Horizon Landmark Zone
    inst:tower_bridge_horizon a hso:HorizonLandmark ;
        rdfs:label "Tower of London Keep"@en ;
        hso:spatiallyWithin inst:victorian_port_1842 ;
        hso:renderZone "horizon_only" ;
        hso:localX "0.0"^^xsd:decimal ; hso:localY "400.0"^^xsd:decimal ;
        hso:distanceFromCenterM "400.0"^^xsd:decimal ;
        hso:orientationDeg "0.0"^^xsd:decimal ;
        hso:hasEpistemicStatus hso:Confirmed ;
        hso:supportedBy inst:src_port_survey_1842 .

    # Publications: 1 active, 1 recently discontinued (triggers AbsentObjectSlot!), 1 future (excluded!)
    inst:maritime_almanac_1842 a hso:Publication ;
        rdfs:label "Maritime Almanac 1842"@en ;
        hso:allowedInBuildingRole "bookstore,tavern" ;
        hso:validFrom "1842-01-01"^^xsd:date ;
        hso:validTo "1842-12-31"^^xsd:date ;
        hso:hasPublicationStatus hso:StatusPublished ;
        hso:hasEpistemicStatus hso:Confirmed ;
        hso:supportedBy inst:src_press_gazette_1842 .

    inst:chartist_broadsheet_1842 a hso:Publication ;
        rdfs:label "Wharf Chartist Broadsheet"@en ;
        hso:allowedInBuildingRole "bookstore,tavern" ;
        hso:validFrom "1841-01-01"^^xsd:date ;
        hso:validTo "1842-06-01"^^xsd:date ;
        hso:hasPublicationStatus hso:StatusDiscontinued ;
        hso:hasEpistemicStatus hso:Confirmed ;
        hso:supportedBy inst:src_press_gazette_1842 .

    inst:future_steam_guide_1845 a hso:Publication ;
        rdfs:label "Future Steamship Guide 1845"@en ;
        hso:allowedInBuildingRole "bookstore" ;
        hso:validFrom "1845-01-01"^^xsd:date ;
        hso:hasPublicationStatus hso:StatusPublished ;
        hso:hasEpistemicStatus hso:Confirmed ;
        hso:supportedBy inst:src_press_gazette_1842 .

    # Demographic actor
    inst:dockworkers_1842 a hso:DemographicGroup ;
        rdfs:label "Thames Dockworkers"@en ;
        hso:locatedIn inst:victorian_port_1842 ;
        hso:populationRatio "0.65"^^xsd:decimal ;
        hso:hasEpistemicStatus hso:Confirmed ;
        hso:supportedBy inst:src_port_survey_1842 .
    """
    g = Graph()
    g.parse(data=ttl, format="turtle")
    return g


def test_zero_hardcoding_and_zero_leakage_static_audit():
    forbidden_domain_tokens = [
        "danseongsa",
        "단성사",
        "myeongwolgwan",
        "명월관",
        "gaebyeok",
        "개벽",
        "seolleongtang",
        "설렁탕",
        "종로3가",
        "돈화문",
        "1926-10-01",
    ]
    engine_files = (
        list((PROJECT_ROOT / "reasoning").glob("*.py"))
        + list((PROJECT_ROOT / "ax_nodes").glob("*.py"))
        + [PROJECT_ROOT / "kg" / "sparql_queries.py", PROJECT_ROOT / "api" / "server.py"]
    )
    for fp in engine_files:
        text = fp.read_text(encoding="utf-8")
        lower = text.lower()
        for tok in forbidden_domain_tokens:
            assert tok.lower() not in lower, f"Domain constant '{tok}' found in {fp.relative_to(PROJECT_ROOT)}"

    # Extra domain-purity check on urban_layout_reasoner.py & interior_layout_reasoner.py (no regional tokens)
    for rel_path in ("urban_layout_reasoner.py", "interior_layout_reasoner.py"):
        r_text = (PROJECT_ROOT / "reasoning" / rel_path).read_text(encoding="utf-8").lower()
        for reg_tok in ("jongno", "종로", "gyeongseong", "경성", "bukchon", "hanok", "한옥"):
            assert reg_tok not in r_text, f"Regional token '{reg_tok}' found in reasoning/{rel_path}"

    # Zero-leakage check: Stages 1-8 must never import or reference world_adapter registry or detail-plans
    for fp in [
        PROJECT_ROOT / "ax_nodes" / "nodes.py",
        PROJECT_ROOT / "ax_nodes" / "stages.py",
        PROJECT_ROOT / "ax_nodes" / "gemini_provider.py",
        PROJECT_ROOT / "kg" / "sparql_queries.py",
    ]:
        text = fp.read_text(encoding="utf-8")
        assert "id_registry.json" not in text, f"Registry leakage in {fp.name}"
        assert "detail-plans" not in text, f"detail-plans leakage in {fp.name}"
        assert "04_정리_문서" not in text, f"04_정리_문서 leakage in {fp.name}"


def test_cross_domain_alien_kg_produces_pr20_grade_v3_structure():
    kg = _build_victorian_port_1842_kg()
    pipe = HistoricalSpacePipeline(preloaded_graph=kg)
    # Explicitly point Stage 9 WorldAdapter at a non-existent registry to prove 100% zero-registry generality
    pipe.engine.world_adapter = WorldAdapter(registry_path=Path("/tmp/nonexistent_registry_v3_test.json"))

    bp = pipe.run(
        BlueprintRequest(
            space_id="victorian_port_1842",
            era="1842-10-15",
            stage_backends={
                "stage_2_entity_extraction": "virtual_llm",
                "stage_6_generalization_inference": "virtual_llm",
                "stage_7a_terrain_infra": "virtual_llm",
                "stage_7b_buildings_interiors": "virtual_llm",
                "stage_7c_objects_actors_env": "virtual_llm",
                "stage_7d_function_binding": "virtual_llm",
            },
        )
    )

    assert bp.schema_version == "HSO-Blueprint-4.0"
    assert bp.verification_certificate["overall_passed"] is True
    assert bp.verification_certificate["w3c_shacl_conforms"] is True
    assert bp.verification_certificate["world_adapter_id_valid"] is True
    assert bp.verification_certificate["world_adapter_shacl_export_conforms"] is True

    # 3-Tier Spatial Framing
    tc = bp.buildings.tier_counts
    assert tc.get("tier_1_enterable") == 1
    assert tc.get("tier_2_exterior_interactive") == 3
    assert tc.get("tier_3_background_infill") == 1
    assert tc.get("horizon_zone") == 1

    # Seasonal / Diurnal Context
    sd = bp.environment.seasonal_diurnal_context
    assert sd["season_band"] == "autumn"
    assert sd["heating_active"] is True
    assert 16.0 <= sd["diurnal_cycle"]["sunset_hour"] <= 19.0

    # All 7 official HSO object categories synthesized cleanly!
    handoff = bp.world_adapter_handoff
    cats = set(handoff["summary"]["item_category_counts"].keys())
    assert cats == set(OFFICIAL_OBJECT_CATEGORIES), f"Missing categories: {set(OFFICIAL_OBJECT_CATEGORIES) - cats}"

    # All 3 placement scopes including public_street with place_id=None
    scopes = handoff["summary"]["item_scope_counts"]
    assert scopes.get("interior", 0) >= 3
    assert scopes.get("exterior_facade", 0) >= 6
    assert scopes.get("public_street", 0) >= 2
    assert any(it["place_id"] is None for it in handoff["items"])

    # Automatic AbsentObjectSlot + excluded_items
    assert bp.objects.absent_slot_count >= 1
    excl_ids = {e["internal_id"] for e in handoff["excluded_items"]}
    assert "chartist_broadsheet_1842" in excl_ids
    assert "future_steam_guide_1845" in excl_ids
    assert all(it["internal_id"] != "future_steam_guide_1845" for it in handoff["items"])

    # Tier 3 background separated cleanly & NEVER has items attached
    assert len(handoff["background_infill"]) == 1
    bg_ids = {b["internal_id"] for b in handoff["background_infill"]}
    assert all(o.building_id not in bg_ids for o in bp.objects.objects)

    # Role-differentiated CharacterRole synthesized alongside DemographicGroup
    actor_kinds = {a.kind for a in bp.actors.actors}
    assert {"DemographicGroup", "CharacterRole"}.issubset(actor_kinds)


def test_mocked_live_llm_v3_grounded_synthesis_and_guardrail():
    kg = _build_victorian_port_1842_kg()

    def _mock_transport(url: str, headers: Dict[str, str], body: Optional[bytes], timeout_s: float) -> Tuple[int, bytes]:
        req_json = json.loads((body or b"{}").decode("utf-8"))
        user_txt = req_json["contents"][0]["parts"][0]["text"]
        payload = json.loads(user_txt)
        sid = payload.get("stage_id")

        if sid == "stage_7c_objects_actors_env":
            resp_obj = {
                "synthesized_items": [
                    {
                        "slug": "brass_ship_lantern",
                        "label_ko": "항구 황동 선박 등불",
                        "category": "Equipment",
                        "building_id": "anchor_tavern_1838",
                        "placement_scope": "interior",
                        "era_note": "1842-10-15 가을 야간 실내 조명",
                        "analogy_rationale": "항구 주점 실내 조명 일반화",
                        "day_state": "주간 소등 걸이 보관",
                        "evening_state": "일몰 이후 심지 점화 조명",
                    },
                    {
                        "slug": "nautical_chart_rack",
                        "label_ko": "해도 외부 진열대",
                        "category": "Furniture",
                        "building_id": "thames_bookshop",
                        "placement_scope": "exterior_facade",
                        "era_note": "1842-10-15 서점 외부 진열",
                        "analogy_rationale": "항구 서점 전면 진열대 일반화",
                        "day_state": "주간 점두 개방 진열",
                        "evening_state": "야간 실내 반입",
                    },
                    {
                        "slug": "wharf_mooring_bollard",
                        "label_ko": "부두 계선주",
                        "category": "Equipment",
                        "building_id": None,
                        "placement_scope": "public_street",
                        "era_note": "1842-10-15 공공 부두 가로 설비",
                        "analogy_rationale": "항구 도로변 공공 계선 설비",
                        "day_state": "주간 하역 계류",
                        "evening_state": "야간 정박 유지",
                    },
                    # Invalid #1: illegal category -> MUST be rejected!
                    {
                        "slug": "bad_magic_portal",
                        "label_ko": "잘못된 분류 테스트",
                        "category": "IllegalCategory",
                        "building_id": "anchor_tavern_1838",
                        "placement_scope": "interior",
                    },
                    # Invalid #2: Tier 3 background infill placement -> MUST be rejected!
                    {
                        "slug": "illegal_bg_prop",
                        "label_ko": "배경 필지 불법 객체",
                        "category": "Furniture",
                        "building_id": "unknown_back_lot_01",
                        "placement_scope": "exterior_facade",
                    },
                ],
                "actor_costume_refinements": {
                    "dockworkers_1842": "1842년 가을 저온 대응 두꺼운 모직 재킷 및 항만 작업모",
                },
                "environment_note": "1842년 가을 템스 부두 일몰·난방 전환 환경",
            }
        else:
            resp_obj = {}

        envelope = {
            "candidates": [{"content": {"parts": [{"text": json.dumps(resp_obj, ensure_ascii=False)}]}}],
            "usageMetadata": {"promptTokenCount": 100, "candidatesTokenCount": 80, "totalTokenCount": 180},
        }
        return 200, json.dumps(envelope).encode("utf-8")

    provider = GeminiLiveProvider(
        api_key="test-mock-key-1234567890",
        model="gemini-4-hydrogen",
        transport_fn=_mock_transport,
    )
    pipe = HistoricalSpacePipeline(preloaded_graph=kg, gemini_provider=provider)
    pipe.engine.world_adapter = WorldAdapter(registry_path=Path("/tmp/nonexistent_registry_v3_test.json"))

    bp = pipe.run(
        BlueprintRequest(
            space_id="victorian_port_1842",
            era="1842-10-15",
            stage_backends={
                "stage_2_entity_extraction": "virtual_llm",
                "stage_6_generalization_inference": "virtual_llm",
                "stage_7a_terrain_infra": "virtual_llm",
                "stage_7b_buildings_interiors": "virtual_llm",
                "stage_7c_objects_actors_env": "live_llm",
                "stage_7d_function_binding": "virtual_llm",
            },
            strict_live_llm=True,
        )
    )

    assert bp.verification_certificate["overall_passed"] is True
    assert bp.verification_certificate["w3c_shacl_conforms"] is True
    assert bp.verification_certificate["world_adapter_shacl_export_conforms"] is True

    obj_ids = {o.id for o in bp.objects.objects}
    assert "brass_ship_lantern" in obj_ids
    assert "nautical_chart_rack" in obj_ids
    assert "wharf_mooring_bollard" in obj_ids
    assert "bad_magic_portal" not in obj_ids
    assert "illegal_bg_prop" not in obj_ids

    # LLM-synthesized items must be strictly tagged Generalized + disclosure_badge + bound to Stage 7d
    lantern = next(o for o in bp.objects.objects if o.id == "brass_ship_lantern")
    assert lantern.synthesis_origin == "llm_grounded_synthesized"
    assert lantern.provenance.epistemic_status == "Generalized"
    assert lantern.provenance.disclosure_badge == "일반화 추정"
    assert any(b.object_id == "brass_ship_lantern" and b.function_type == "change_state" for b in bp.functions.bindings)


def test_real_stage8_feedback_remediation_loop():
    kg = _build_victorian_port_1842_kg()
    pipe = HistoricalSpacePipeline(preloaded_graph=kg)
    pipe.engine.world_adapter = WorldAdapter(registry_path=Path("/tmp/nonexistent_registry_v3_test.json"))

    healed = pipe.run(
        BlueprintRequest(
            space_id="victorian_port_1842",
            era="1842-10-15",
            stage_backends={
                "stage_2_entity_extraction": "virtual_llm",
                "stage_6_generalization_inference": "virtual_llm",
                "stage_7a_terrain_infra": "virtual_llm",
                "stage_7b_buildings_interiors": "virtual_llm",
                "stage_7c_objects_actors_env": "virtual_llm",
                "stage_7d_function_binding": "virtual_llm",
            },
            injected_test_violations=[
                {"type": "anachronism", "label": "Future Steam Crane", "valid_from": "1880-01-01"},
                {"type": "change_state_without_state", "label": "Broken State Binding"},
            ],
            auto_remediate=True,
        )
    )
    assert healed.verification_certificate["overall_passed"] is True
    assert healed.remediation_applied is True
    assert any("Round 1" in line for line in healed.remediation_log)


def test_alien_kg_urban_morphology_3tier_gating_and_rowhouse_infill():
    kg = _build_victorian_port_1842_kg()
    pipe = HistoricalSpacePipeline(preloaded_graph=kg)
    pipe.engine.world_adapter = WorldAdapter(registry_path=Path("/tmp/nonexistent_registry_v3_test.json"))

    bp = pipe.run(
        BlueprintRequest(
            space_id="victorian_port_1842",
            era="1842-10-15",
            block_size_override_m=200.0,
            enterable_building_ids=["anchor_tavern_1838"],
            requested_story_places=[
                StoryPlaceRequest(
                    id="dock_pie_shop",
                    label="Wharf Eel & Pie Shop",
                    role="eatery",
                    width_m=9.0,
                    depth_m=8.0,
                    height_m=5.5,
                    enterable=True,
                    placement_hint="near_focal_frontage",
                ),
                StoryPlaceRequest(
                    id="dock_sailor_cottage",
                    label="Sailor Back-Lane Cottage",
                    role="modest_residence",
                    width_m=8.5,
                    depth_m=8.5,
                    height_m=5.0,
                    enterable=True,
                    placement_hint="quiet_interior_alley",
                    contrast_tier="modest",
                ),
                StoryPlaceRequest(
                    id="dock_merchant_townhouse",
                    label="Shipping Merchant Townhouse",
                    role="affluent_residence",
                    width_m=10.0,
                    depth_m=9.5,
                    height_m=7.8,
                    enterable=False,
                    placement_hint="contrast_pair",
                    pair_with_id="dock_sailor_cottage",
                    contrast_tier="affluent",
                ),
            ],
            requested_street_events=[
                StreetEventRequest(
                    id="wharf_evening_market",
                    label="Wharf Lantern Night Stalls",
                    role="night_market",
                    active_window="evening",
                    stall_count=6,
                    preferred_side="east",
                    light_source="oil_lantern",
                )
            ],
            preserved_empty_zones=[
                PreservedEmptyZoneRequest(
                    id="wharf_loading_yard",
                    label="Open Cargo Loading Yard",
                    x_min=55.0,
                    x_max=85.0,
                    y_min=-75.0,
                    y_max=-45.0,
                    reason="preserved_cargo_open_space",
                )
            ],
            enable_procedural_urban_infill=True,
        )
    )

    assert bp.verification_certificate["overall_passed"] is True
    assert bp.verification_certificate["w3c_shacl_conforms"] is True
    assert bp.verification_certificate["world_adapter_id_valid"] is True
    assert bp.verification_certificate["world_adapter_shacl_export_conforms"] is True
    assert bp.block_size_m == 200.0

    # Strict 3-Tier compute gating: ONLY anchor_tavern_1838 + 2 enterable story places have interiors
    expected_tier1 = {"anchor_tavern_1838", "dock_pie_shop", "dock_sailor_cottage"}
    assert set(bp.buildings.enterable_ids) == expected_tier1
    assert {i.building_id for i in bp.interiors.interiors} == expected_tier1
    # Every Tier 1 interior has structured metric room bounds & finishes, and interior items sit strictly inside rooms
    room_bounds_map = {}
    for int_item in bp.interiors.interiors:
        assert int_item.circulation and int_item.wall_finish and int_item.floor_finish
        assert int_item.rooms != ["주 공간"]
        if int_item.building_id != "anchor_tavern_1838":
            assert len(int_item.room_specs) >= 2
        for rs in int_item.room_specs:
            assert rs.bounds_local_m and rs.zone_role
            room_bounds_map[(int_item.building_id, rs.interior_space_id)] = rs.bounds_local_m
    for o in bp.objects.objects:
        if o.placement_scope == "interior":
            assert o.local_pos_m is not None and o.size_m is not None and o.placement_surface is not None
            rb = room_bounds_map[(o.building_id, o.interior_space_id)]
            assert rb["x_min"] - 0.05 <= o.local_pos_m[0] <= rb["x_max"] + 0.05
            assert rb["y_min"] - 0.05 <= o.local_pos_m[1] <= rb["y_max"] + 0.05
    pie_labels = {o.label for o in bp.objects.objects if o.building_id == "dock_pie_shop" and o.placement_scope == "interior"}
    cottage_labels = {o.label for o in bp.objects.objects if o.building_id == "dock_sailor_cottage" and o.placement_scope == "interior"}
    assert len(pie_labels) >= 5 and len(cottage_labels) >= 5
    assert pie_labels.isdisjoint(cottage_labels)

    # Tier 2 buildings (including dock_merchant_townhouse with enterable=False) have ZERO interior objects
    tier2_ids = {b.id for b in bp.buildings.buildings if b.spatial_tier == "tier_2_exterior_interactive"}
    assert "dock_merchant_townhouse" in tier2_ids
    assert all(
        not (o.building_id in tier2_ids and o.placement_scope == "interior")
        for o in bp.objects.objects
    )

    # Non-courtyard rowhouse/terrace typology inferred for Victorian London context
    wl = bp.world_layout
    assert wl["meta"]["bounds_m"] == [-100.0, 100.0]
    assert wl["meta"]["residential_typology"] == "rowhouse_terrace"
    assert wl["layout_validation"]["all_non_colliding"] is True
    assert wl["layout_validation"]["overlap_count"] == 0

    res_infill = [b for b in wl["infill_buildings"] if b["kind"] == "residential_infill"]
    shop_infill = [b for b in wl["infill_buildings"] if b["kind"] == "frontage_shop"]
    assert len(res_infill) >= 10
    assert len(shop_infill) >= 6
    assert all(b["courtyard_shape"] is None and b["courtyard_open"] is None for b in res_infill)
    assert all(b["interactive"] is False and b["enterable"] is False for b in wl["infill_buildings"])

    # Contrast pair placed cleanly near partner
    sp_by_id = {s["id"]: s for s in wl["story_places"]}
    assert set(sp_by_id.keys()) == {"dock_pie_shop", "dock_sailor_cottage", "dock_merchant_townhouse"}
    pair_dist = math.hypot(
        sp_by_id["dock_merchant_townhouse"]["x"] - sp_by_id["dock_sailor_cottage"]["x"],
        sp_by_id["dock_merchant_townhouse"]["y"] - sp_by_id["dock_sailor_cottage"]["y"],
    )
    assert pair_dist <= 28.0

    # Preserved empty zones include user zone + auto-derived focal entrance forecourt
    pz_ids = {z["id"] for z in wl["preserved_empty_zones"]}
    assert "wharf_loading_yard" in pz_ids
    assert any(z["origin"] == "auto_derived" for z in wl["preserved_empty_zones"])

    # Street event stalls + public_street items (place_id=None) + 6-level illumination + 3-Tier GLB manifest
    assert len(wl["street_events"]) == 1
    assert wl["street_events"][0]["placed_stall_count"] == 6
    assert any(
        it["place_id"] is None and "wharf_evening_market" in it["internal_id"]
        for it in bp.world_adapter_handoff["items"]
    )
    assert wl["illumination_hierarchy"]["level_count"] == 6
    assert len(wl["glb_assembly_manifest"]["tier_3_quadrant_bundles"]) == 4
    assert bp.world_adapter_handoff["background_ranges"] == wl["background_ranges"]


def test_danseongsa_v3_pr20_v1_1_structural_parity_offline(default_kg_pipeline: HistoricalSpacePipeline):
    pipe = default_kg_pipeline
    bp = pipe.run(
        BlueprintRequest(
            space_id="danseongsa_150m_block",
            era="1926-10-01",
            stage_backends={
                "stage_2_entity_extraction": "virtual_llm",
                "stage_6_generalization_inference": "virtual_llm",
                "stage_7a_terrain_infra": "virtual_llm",
                "stage_7b_buildings_interiors": "virtual_llm",
                "stage_7c_objects_actors_env": "virtual_llm",
                "stage_7d_function_binding": "virtual_llm",
            },
        )
    )
    assert bp.verification_certificate["overall_passed"] is True
    assert bp.verification_certificate["w3c_shacl_conforms"] is True
    assert bp.verification_certificate["world_adapter_id_valid"] is True
    assert bp.verification_certificate["world_adapter_shacl_export_conforms"] is True

    handoff = bp.world_adapter_handoff
    assert handoff["schema_version"] == "sidaegyeong-id-registry-1.1"
    summary = handoff["summary"]
    assert summary["places_count"] >= 25
    assert summary["items_count"] >= 70
    assert summary["public_street_items_count"] >= 2
    assert summary["excluded_items_count"] >= 10
    assert summary["zones_count"] >= 4
    assert summary["actors_count"] >= 4
    assert set(summary["item_category_counts"].keys()) == set(OFFICIAL_OBJECT_CATEGORIES)

    # Verify PR #20 10-field item contract
    required_item_fields = {
        "canonical_id", "place_id", "label_ko", "category", "pr5_id",
        "pr5_uri", "team_md_id", "mapping_status", "evidence_tier", "era_note",
    }
    for it in handoff["items"]:
        assert required_item_fields.issubset(set(it.keys()))
        assert it["canonical_id"].startswith("item_")
        assert "__item_" not in it["canonical_id"]

    # Verify Day<->Evening GLB subparts emitted on interactive places
    assert any(
        any(s.endswith("__lamp_evening") for s in p["glb"]["subpart_nodes"])
        for p in handoff["places"]
    )


def test_danseongsa_1926_world_parity_benchmark_zero_hardcoding(default_kg_pipeline: HistoricalSpacePipeline):
    """Benchmark matching fist-sidaegyeong/sidaegyeong main world/ via request injection ONLY (0% engine hardcoding)."""
    pipe = default_kg_pipeline
    bp = pipe.run(
        BlueprintRequest(
            space_id="danseongsa_150m_block",
            era="1926-10-01",
            block_size_override_m=300.0,
            enterable_building_ids=["danseongsa_1918", "shop_1924_daedong_seorim"],
            requested_story_places=[
                StoryPlaceRequest(
                    id="story_eatery_frontage",
                    label="종로 설렁탕집",
                    role="eatery",
                    width_m=11.0,
                    depth_m=10.0,
                    height_m=4.5,
                    enterable=True,
                    placement_hint="near_focal_frontage",
                    historical_basis="1926년 종로3가 대중 식음 공간 서사 배치",
                ),
                StoryPlaceRequest(
                    id="story_tavern_frontage",
                    label="종로 선술집",
                    role="tavern",
                    width_m=10.5,
                    depth_m=9.5,
                    height_m=4.3,
                    enterable=True,
                    placement_hint="near_focal_frontage",
                    historical_basis="1926년 단성사 건너편 야간 주점 서사 배치",
                ),
                StoryPlaceRequest(
                    id="story_back_alley_pawnshop",
                    label="이면 골목 전당포",
                    role="pawnshop",
                    width_m=11.0,
                    depth_m=10.0,
                    height_m=4.6,
                    enterable=True,
                    placement_hint="secondary_back_alley",
                    historical_basis="상업 간선 한 블록 뒤 이면 전당포 서사 배치",
                ),
                StoryPlaceRequest(
                    id="story_scholar_residence",
                    label="부유 지식인 가옥",
                    role="scholar_residence",
                    width_m=12.5,
                    depth_m=12.0,
                    height_m=4.4,
                    enterable=True,
                    placement_hint="quiet_interior_alley",
                    contrast_tier="affluent",
                    historical_basis="정숙 이면 골목 부유층 주거 대비 배치",
                ),
                StoryPlaceRequest(
                    id="story_modest_residence",
                    label="서민 가옥",
                    role="modest_residence",
                    width_m=10.5,
                    depth_m=10.0,
                    height_m=3.9,
                    enterable=True,
                    placement_hint="contrast_pair",
                    pair_with_id="story_scholar_residence",
                    contrast_tier="modest",
                    historical_basis="부유 가옥 인접 서민 주거 대비 쌍 배치",
                ),
            ],
            requested_street_events=[
                StreetEventRequest(
                    id="jongno_south_night_market",
                    label="종로 남측 보도 야시장",
                    role="night_market",
                    active_window="evening",
                    stall_count=12,
                    preferred_side="south",
                    light_source="gas_lamp",
                    historical_basis="1926년 종로 남측 보도 야시장 점광원 및 주야 전환",
                )
            ],
            preserved_empty_zones=[
                PreservedEmptyZoneRequest(
                    id="preserved_blank_nw",
                    label="서북측 미건축 보존 공터",
                    x_min=-135.0,
                    x_max=-105.0,
                    y_min=100.0,
                    y_max=135.0,
                    reason="historical_map_blank_zone",
                ),
                PreservedEmptyZoneRequest(
                    id="preserved_blank_se",
                    label="동남측 미건축 보존 공터",
                    x_min=95.0,
                    x_max=130.0,
                    y_min=-130.0,
                    y_max=-95.0,
                    reason="historical_map_blank_zone",
                ),
            ],
            enable_procedural_urban_infill=True,
        )
    )

    assert bp.verification_certificate["overall_passed"] is True
    assert bp.verification_certificate["w3c_shacl_conforms"] is True
    assert bp.verification_certificate["world_adapter_id_valid"] is True
    assert bp.verification_certificate["world_adapter_shacl_export_conforms"] is True
    assert bp.block_size_m == 300.0

    # 1) Strict 3-Tier Compute Gating: exactly 7 Tier 1 enterable buildings (2 KG + 5 story places)
    expected_tier1 = {
        "danseongsa_1918",
        "shop_1924_daedong_seorim",
        "story_eatery_frontage",
        "story_tavern_frontage",
        "story_back_alley_pawnshop",
        "story_scholar_residence",
        "story_modest_residence",
    }
    assert set(bp.buildings.enterable_ids) == expected_tier1
    assert {i.building_id for i in bp.interiors.interiors} == expected_tier1
    tier2_ids = {b.id for b in bp.buildings.buildings if b.spatial_tier == "tier_2_exterior_interactive"}
    assert len(tier2_ids) >= 20
    assert all(
        not (o.building_id in tier2_ids and o.placement_scope == "interior")
        for o in bp.objects.objects
    )

    # 2) Antecedent-day precipitation (1926-09-30 39.5mm in KG) -> surface_wetness == "damp"
    sd = bp.environment.seasonal_diurnal_context
    assert sd["prev_day_precip_mm"] == pytest.approx(39.5, abs=0.1)
    assert sd["surface_wetness"] == "damp"

    # 3) World layout structural parity (300m block, courtyard typology, crossings, 0 collisions)
    wl = bp.world_layout
    assert wl["meta"]["bounds_m"] == [-150.0, 150.0]
    assert wl["meta"]["residential_typology"] == "courtyard_house"
    assert len(wl["meta"]["courtyard_archetype_uris"]) >= 1
    assert wl["layout_validation"]["all_non_colliding"] is True
    assert wl["layout_validation"]["overlap_count"] == 0

    # Road x waterway crossing detected with bridge_pajagyo
    assert any(c["crossing_type"] == "bridge" for c in wl["roads_water"]["crossings"])

    # Preserved empty zones: 2 explicit + 1 auto-derived focal entrance forecourt
    pz_ids = {z["id"] for z in wl["preserved_empty_zones"]}
    assert {"preserved_blank_nw", "preserved_blank_se", "auto_forecourt_danseongsa_1918"}.issubset(pz_ids)

    # 5 story places placed + contrast pair adjacent
    sp_by_id = {s["id"]: s for s in wl["story_places"]}
    assert len(sp_by_id) == 5
    pair_dist = math.hypot(
        sp_by_id["story_modest_residence"]["x"] - sp_by_id["story_scholar_residence"]["x"],
        sp_by_id["story_modest_residence"]["y"] - sp_by_id["story_scholar_residence"]["y"],
    )
    assert pair_dist <= 28.0

    # Sidewalk night market: 12 stalls + public_street items (place_id=None)
    assert len(wl["street_events"]) == 1
    assert wl["street_events"][0]["placed_stall_count"] == 12
    assert any(
        it["place_id"] is None and "jongno_south_night_market" in it["internal_id"]
        for it in bp.world_adapter_handoff["items"]
    )

    # Modular S-A~S-D frontage shops + courtyard L/U/O/I houses + dead-end micro_alleys
    shop_infill = [b for b in wl["infill_buildings"] if b["kind"] == "frontage_shop"]
    house_infill = [b for b in wl["infill_buildings"] if b["kind"] == "residential_infill"]
    assert len(shop_infill) >= 20
    assert len(house_infill) >= 40
    assert {"S-A", "S-B", "S-C", "S-D"}.issubset({b["module_type"] for b in shop_infill})
    assert {"L", "U", "O", "I"}.issubset({b["courtyard_shape"] for b in house_infill})
    assert all(3.0 <= b["wing_depth_m"] <= 4.0 and b["roof_area_m2"] < b["lot_area_m2"] for b in house_infill)
    assert len(wl["micro_alleys"]) >= 2

    # 6-level diurnal illumination hierarchy + 3-Tier GLB manifest + dynamic background_ranges
    illum = wl["illumination_hierarchy"]
    assert illum["level_count"] == 6
    assert illum["surface_wetness"] == "damp"
    manifest = wl["glb_assembly_manifest"]
    assert manifest["terrain_glb"] == "world_terrain.glb"
    assert manifest["horizon_glb"] == "world_horizon.glb"
    assert manifest["summary"]["tier_1_count"] == 7
    assert len(manifest["tier_3_quadrant_bundles"]) == 4
    assert {q["glb_file"] for q in manifest["tier_3_quadrant_bundles"]} == {
        "world_bg_ne.glb", "world_bg_nw.glb", "world_bg_se.glb", "world_bg_sw.glb"
    }
    assert bp.world_adapter_handoff["background_ranges"] == wl["background_ranges"]

    # 4) Structured Tier 1 interior partitioning, metric placement, primary-role routing & contrast
    int_by_id = {i.building_id: i for i in bp.interiors.interiors}
    room_bounds_map = {}
    for bid in expected_tier1:
        it = int_by_id[bid]
        assert len(it.room_specs) >= 3, f"{bid} should have >=3 structured rooms, got {it.rooms}"
        assert it.rooms != ["주 공간"]
        assert it.circulation and it.wall_finish and it.floor_finish and it.interior_envelope_m
        for rs in it.room_specs:
            assert rs.bounds_local_m and rs.zone_role and rs.floor_finish and rs.lighting_fixture
            assert rs.bounds_local_m["width_m"] > 0 and rs.bounds_local_m["depth_m"] > 0
            room_bounds_map[(bid, rs.interior_space_id)] = rs.bounds_local_m

    # Verify every Tier 1 interior object has valid metric 3D coordinates strictly inside its room
    tier1_interior_objs = [o for o in bp.objects.objects if o.placement_scope == "interior"]
    assert len(tier1_interior_objs) >= 45
    for o in tier1_interior_objs:
        assert o.building_id in expected_tier1
        assert o.local_pos_m is not None and len(o.local_pos_m) == 3
        assert o.size_m is not None and len(o.size_m) == 3
        assert o.placement_surface is not None
        rb = room_bounds_map[(o.building_id, o.interior_space_id)]
        assert rb["x_min"] - 0.05 <= o.local_pos_m[0] <= rb["x_max"] + 0.05, f"{o.id} x out of room bounds"
        assert rb["y_min"] - 0.05 <= o.local_pos_m[1] <= rb["y_max"] + 0.05, f"{o.id} y out of room bounds"

    # Primary-role routing: bookstore receives KG Publications & AbsentObjectSlot (NOT theater!)
    bookstore_objs = [o for o in bp.objects.objects if o.building_id == "shop_1924_daedong_seorim"]
    theater_objs = [o for o in bp.objects.objects if o.building_id == "danseongsa_1918"]
    bookstore_kg_pubs = [o for o in bookstore_objs if o.category == "Publication" and o.synthesis_origin == "kg_direct"]
    theater_kg_pubs = [o for o in theater_objs if o.category == "Publication" and o.synthesis_origin == "kg_direct"]
    assert len(bookstore_kg_pubs) >= 5
    assert len(theater_kg_pubs) == 0
    assert any(o.is_absent_slot for o in bookstore_objs)
    assert not any(o.is_absent_slot for o in theater_objs)

    # Socioeconomic contrast: scholar (affluent) vs modest residence have distinct rooms, lighting & objects
    scholar_int = int_by_id["story_scholar_residence"]
    modest_int = int_by_id["story_modest_residence"]
    assert scholar_int.rooms != modest_int.rooms
    scholar_lights = " ".join(rs.lighting_fixture or "" for rs in scholar_int.room_specs)
    modest_lights = " ".join(rs.lighting_fixture or "" for rs in modest_int.room_specs)
    assert "Level 5 상위" in scholar_lights
    assert "Level 5 하위" in modest_lights
    scholar_obj_slugs = {o.id.replace("story_scholar_residence_", "") for o in bp.objects.objects if o.building_id == "story_scholar_residence"}
    modest_obj_slugs = {o.id.replace("story_modest_residence_", "") for o in bp.objects.objects if o.building_id == "story_modest_residence"}
    assert "study_writing_desk" in scholar_obj_slugs and "four_tier_bookcase" in scholar_obj_slugs
    assert "worn_storage_chest" in modest_obj_slugs and "dim_oil_lamp" in modest_obj_slugs
    assert scholar_obj_slugs.isdisjoint(modest_obj_slugs)
    # Scholar residence gets curated contemporary reading copies on study desk/bookcase
    assert any(o.category == "Publication" for o in bp.objects.objects if o.building_id == "story_scholar_residence")

    # Forwarded metric coordinates present in Stage 9 handoff items for interior items
    handoff_interior = [it for it in bp.world_adapter_handoff["items"] if it["placement_scope"] == "interior"]
    assert len(handoff_interior) >= 45
    assert all(it.get("local_pos_m") and it.get("size_m") and it.get("placement_surface") for it in handoff_interior)

    # 5) Exterior architectural completeness (0 roof/walls nulls across all Tier 1 & Tier 2 buildings)
    ext_by_bid = {e.building_id: e for e in bp.exteriors.exteriors}
    for b in bp.buildings.buildings:
        if b.spatial_tier in ("tier_1_enterable", "tier_2_exterior_interactive"):
            ext = ext_by_bid[b.id]
            assert ext.roof and ext.walls, f"{b.id} missing roof/walls: {ext.roof}, {ext.walls}"

    # 6) show_process precision: NEVER bound to static signboards or exterior facade lamps; bound to culinary/operational equipment
    obj_by_id = {o.id: o for o in bp.objects.objects}
    proc_obj_ids = [bnd.object_id for bnd in bp.functions.bindings if bnd.function_type == "show_process"]
    assert len(proc_obj_ids) >= 6
    for oid in proc_obj_ids:
        o = obj_by_id[oid]
        assert o.synthesis_origin != "kg_signboard", f"Signboard {oid} should not have show_process"
        assert o.placement_surface != "ceiling", f"Ceiling lamp {oid} should not have show_process"
        if o.category == "Equipment":
            assert o.placement_scope == "interior", f"Non-interior equipment {oid} should not have show_process"

    # 7) Transparent LLM execution certificate fields
    cert = bp.verification_certificate
    assert "live_llm_used" in cert and "llm_fallback_stages" in cert
    assert isinstance(cert["llm_fallback_stages"], list)
