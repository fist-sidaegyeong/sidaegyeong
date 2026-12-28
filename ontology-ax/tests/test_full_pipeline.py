"""Comprehensive pytest suite for Historical Space Ontology AX (Stages 1–4)."""
from __future__ import annotations

import pytest
from rdflib import Graph

from api.server import app, generate_blueprint, health, invoke_single_node, run_sparql, SparqlRequest, verify_blueprint_configuration
from ax_nodes.pipeline import HistoricalSpacePipeline
from ax_nodes.schemas import BlueprintRequest, BuildingOverride, ObjectOverride
from evaluation.evaluate_danseongsa import evaluate_danseongsa
from evaluation.evaluate_generality import evaluate_generality
from ontology.reasoner import load_core_ontology, run_owl2_rl_reasoner, run_shacl_validation
from reasoning.generalization_engine import GeneralizationEngine


@pytest.fixture(scope="module")
def pipeline() -> HistoricalSpacePipeline:
    return HistoricalSpacePipeline()


# --- 1차: OWL 2 Core, Reasoner, SHACL ---
def test_owl2_core_reasoner_expansion():
    ont = load_core_ontology()
    _, rep = run_owl2_rl_reasoner(Graph(), ont)
    assert rep.triples_before >= 700
    assert rep.inferred_triples > 1000


@pytest.mark.parametrize("name,ttl", [
    ("temporal_inversion", 'ex:b a hso:EnterableBuilding ; rdfs:label "역전"@ko ; hso:hasEpistemicStatus hso:Confirmed ; hso:validFrom "1930-01-01"^^xsd:date ; hso:validTo "1920-01-01"^^xsd:date .'),
    ("anachronism_future", 'ex:sc a hso:SceneContext ; hso:targetDateTime "1926-10-01T12:00:00+09:00"^^xsd:dateTime . ex:b a hso:EnterableBuilding ; rdfs:label "1934 단성사"@ko ; hso:hasEpistemicStatus hso:Confirmed ; hso:validFrom "1934-01-01"^^xsd:date ; hso:placedInScene ex:sc .'),
    ("anachronism_past", 'ex:sc a hso:SceneContext ; hso:targetDateTime "1926-10-01T12:00:00+09:00"^^xsd:dateTime . ex:m a hso:Publication ; rdfs:label "개벽"@ko ; hso:hasEpistemicStatus hso:Confirmed ; hso:validTo "1926-08-01"^^xsd:date ; hso:placedInScene ex:sc .'),
    ("prohibited_placed", 'ex:sc a hso:SceneContext ; hso:targetDateTime "1926-10-01T12:00:00+09:00"^^xsd:dateTime . ex:b a hso:EnterableBuilding ; rdfs:label "금지"@ko ; hso:hasEpistemicStatus hso:Prohibited ; hso:placedInScene ex:sc .'),
    ("missing_disclosure", 'ex:b a hso:EnterableBuilding ; rdfs:label "추정"@ko ; hso:hasEpistemicStatus hso:Estimated .'),
    ("generalized_no_rationale", 'ex:b a hso:EnterableBuilding ; rdfs:label "일반화"@ko ; hso:hasEpistemicStatus hso:Generalized ; hso:disclosureLabel "일반화 추정"@ko .'),
    ("unknown_date_confirmed", 'ex:src a hso:HistoricalSource ; rdfs:label "미상"@ko ; hso:hasDateSemantics hso:UnknownPlaceholderRange ; hso:hasLicensePolicy hso:KOGL1 . ex:b a hso:EnterableBuilding ; rdfs:label "오판"@ko ; hso:hasEpistemicStatus hso:Confirmed ; hso:supportedBy ex:src .'),
    ("kogl4_derivative", 'ex:src a hso:HistoricalSource ; rdfs:label "KOGL4"@ko ; hso:hasDateSemantics hso:CaptureOrEventDate ; hso:hasLicensePolicy hso:KOGL4 . ex:b a hso:EnterableBuilding ; rdfs:label "파생"@ko ; hso:hasEpistemicStatus hso:Confirmed ; hso:supportedBy ex:src ; hso:usesDerivative3DTexture true .'),
    ("walkable_out_of_bounds", 'ex:blk a hso:TargetBlock ; hso:blockSizeM "150.0"^^xsd:decimal . ex:sc a hso:SceneContext ; hso:locatedIn ex:blk ; hso:targetDateTime "1926-10-01T12:00:00+09:00"^^xsd:dateTime . ex:b a hso:HorizonLandmark ; rdfs:label "총독부"@ko ; hso:hasEpistemicStatus hso:Confirmed ; hso:placedInScene ex:sc ; hso:renderZone "walkable" ; hso:distanceFromCenterM "1500.0"^^xsd:decimal .'),
    ("real_person_pii", 'ex:p a hso:CharacterRole ; rdfs:label "실명"@ko ; hso:exposesRealPersonPII true .'),
])
def test_shacl_negative_constraints(name, ttl):
    g = Graph()
    header = (
        "@prefix hso: <https://w3id.org/hso/core#> .\n"
        "@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .\n"
        "@prefix xsd: <http://www.w3.org/2001/XMLSchema#> .\n"
        "@prefix ex: <https://w3id.org/hso/test/> .\n"
    )
    g.parse(data=header + ttl, format="turtle")
    rep = run_shacl_validation(g, use_owlrl_inference=True)
    assert not rep.conforms, f"SHACL failed to block {name}"
    assert len(rep.violations) >= 1


# --- 2차 & 3차: KG, Discontinuity Barriers & Object Scope ---
def test_generalization_discontinuity_barrier_and_scope():
    ge = GeneralizationEngine()
    ok = ge.evaluate_transferability(
        1926, "colonial_korean_commercial_bukchon",
        1916, "colonial_korean_commercial_bukchon",
        "arch/eatery", "설렁탕집", '{"stories":[1]}',
    )
    assert ok.transferable

    blocked_barrier = ge.evaluate_transferability(
        1926, "colonial_korean_commercial_bukchon",
        1934, "colonial_korean_commercial_bukchon",
        "arch/theater", "단성사", "{}", domain_tag="theater_danseongsa",
    )
    assert not blocked_barrier.transferable

    blocked_ctx = ge.evaluate_transferability(
        1926, "colonial_korean_commercial_bukchon",
        1926, "colonial_japanese_commercial_namchon",
        "arch/shop", "본정상점", "{}",
    )
    assert not blocked_ctx.transferable


# --- 4차: 13-Node AX Pipeline, Overrides, Remediation & Generality ---
def test_danseongsa_scorecard_100_percent(pipeline: HistoricalSpacePipeline):
    scorecard = evaluate_danseongsa(pipeline)
    assert scorecard["pass_rate_pct"] == 100.0


def test_user_override_enterable_and_building_setting_object_scope(pipeline: HistoricalSpacePipeline):
    bp = pipeline.run(
        BlueprintRequest(
            space_id="danseongsa_150m_block",
            era="1920s_mid",
            enterable_building_ids=["danseongsa_1918", "bookstore_jongno", "unknown_lot_jongno_east"],
            building_overrides={
                "unknown_lot_jongno_east": BuildingOverride(
                    role="seolleongtang_house",
                    label="커스텀 종로 설렁탕집",
                    enterable=True,
                ),
            },
            object_overrides={
                "unknown_lot_jongno_east": ObjectOverride(add_object_ids=["obj_suyuk_plate"]),
                "bookstore_jongno": ObjectOverride(add_object_ids=["obj_dongailbo_issue", "obj_ttukbaegi"]),
                "police_box_danseongsa": ObjectOverride(add_object_ids=["obj_dongailbo_issue"]),
            },
        )
    )
    assert bp.verification_certificate["overall_passed"] is True
    assert set(bp.buildings.enterable_ids) == {"danseongsa_1918", "bookstore_jongno", "unknown_lot_jongno_east"}
    # Valid override accepted
    assert any(o.id == "obj_suyuk_plate" and o.building_id == "unknown_lot_jongno_east" for o in bp.objects.objects)
    # Cross-role dish inside bookstore rejected
    assert any(r["building_id"] == "bookstore_jongno" and r["object_id"] == "obj_ttukbaegi" for r in bp.objects.rejected_object_overrides)
    # Exterior-only building object injection rejected
    assert any(r["building_id"] == "police_box_danseongsa" for r in bp.objects.rejected_object_overrides)


def test_negative_verification_and_auto_remediation(pipeline: HistoricalSpacePipeline):
    blocked = pipeline.run(
        BlueprintRequest(
            space_id="danseongsa_150m_block",
            era="1920s_mid",
            injected_test_violations=[
                {"type": "anachronism", "label": "1934 신축 단성사", "valid_from": "1934-01-01"},
                {"type": "kogl4_derivative", "label": "KOGL4 파생"},
            ],
            auto_remediate=False,
        )
    )
    assert blocked.verification_certificate["overall_passed"] is False
    assert len(blocked.historical_verification.violations) >= 2

    healed = pipeline.run(
        BlueprintRequest(
            space_id="danseongsa_150m_block",
            era="1920s_mid",
            injected_test_violations=[{"type": "anachronism", "label": "1934 신축 단성사", "valid_from": "1934-01-01"}],
            auto_remediate=True,
        )
    )
    assert healed.verification_certificate["overall_passed"] is True
    assert healed.remediation_applied is True


def test_cross_space_and_cross_era_generality(pipeline: HistoricalSpacePipeline):
    report = evaluate_generality(pipeline)
    assert report["all_scenarios_verified"] is True
    assert report["code_or_rule_modifications"] == 0
    assert report["scenario_count"] == 4


def test_fastapi_endpoints():
    schema = app.openapi()
    assert "/api/v1/blueprint" in schema["paths"]
    assert "/api/v1/nodes/{node_id}" in schema["paths"]
    assert "/api/v1/verify" in schema["paths"]
    assert "/api/v1/sparql" in schema["paths"]

    r_health = health()
    assert r_health["status"] == "ok"

    r_node = invoke_single_node(5, BlueprintRequest(space_id="danseongsa_150m_block", era="1920s_mid"))
    assert r_node["node_name"] == "interior_space_api"

    r_bp = generate_blueprint(BlueprintRequest(space_id="yukuijeon_1790_block", era="late_joseon"))
    assert r_bp.verification_certificate["overall_passed"] is True

    r_ver = verify_blueprint_configuration(BlueprintRequest(space_id="bonjeong_150m_block", era="1920s_mid"))
    assert r_ver["certificate"]["overall_passed"] is True

    r_sp = run_sparql(SparqlRequest(query="SELECT ?s ?l WHERE { ?s a hso:TargetBlock ; rdfs:label ?l . }"))
    assert r_sp["count"] >= 3
