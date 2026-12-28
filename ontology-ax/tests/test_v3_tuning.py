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
from pathlib import Path
from typing import Dict, Optional, Tuple

import pytest
from rdflib import Graph

from ax_nodes.gemini_provider import GeminiLiveProvider
from ax_nodes.pipeline import HistoricalSpacePipeline
from ax_nodes.schemas import BlueprintRequest, OFFICIAL_OBJECT_CATEGORIES
from ax_nodes.world_adapter import WorldAdapter

PROJECT_ROOT = Path(__file__).resolve().parent.parent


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

    assert bp.schema_version == "HSO-Blueprint-3.0"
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


def test_danseongsa_v3_pr20_v1_1_structural_parity_offline():
    pipe = HistoricalSpacePipeline()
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
