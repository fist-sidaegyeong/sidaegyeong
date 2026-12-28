"""Standard W3C SPARQL 1.1 Query Service over the HSO Knowledge Graph."""
from __future__ import annotations

from pathlib import Path
from typing import Any, Dict, List, Optional

from rdflib import Graph, Namespace

PROJECT_ROOT = Path(__file__).resolve().parent.parent
HSO = Namespace("https://w3id.org/hso/core#")
INST = Namespace("https://w3id.org/hso/resource/")

PREFIXES = """
PREFIX hso:  <https://w3id.org/hso/core#>
PREFIX inst: <https://w3id.org/hso/resource/>
PREFIX rdf:  <http://www.w3.org/1999/02/22-rdf-syntax-ns#>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
PREFIX owl:  <http://www.w3.org/2002/07/owl#>
PREFIX xsd:  <http://www.w3.org/2001/XMLSchema#>
PREFIX skos: <http://www.w3.org/2004/02/skos/core#>
PREFIX prov: <http://www.w3.org/ns/prov#>
PREFIX dcterms: <http://purl.org/dc/terms/>
"""


class SparqlService:
    """Reusable era/region-agnostic SPARQL 1.1 query layer for all 13 AX nodes."""

    def __init__(self, graph: Graph):
        self.g = graph

    def query_dicts(self, sparql_body: str) -> List[Dict[str, Any]]:
        res = self.g.query(PREFIXES + sparql_body)
        cols = [str(v) for v in res.vars]
        out: List[Dict[str, Any]] = []
        for row in res:
            item = {}
            for c, val in zip(cols, row):
                item[c] = val.toPython() if val is not None else None
            out.append(item)
        return out

    def get_block_meta(self, block_uri: str) -> Optional[Dict[str, Any]]:
        rows = self.query_dicts(f"""
            SELECT ?label ?size ?ctx ?traffic ?signDir ?parent ?parentLabel WHERE {{
                <{block_uri}> rdfs:label ?label .
                OPTIONAL {{ <{block_uri}> hso:blockSizeM ?size . }}
                OPTIONAL {{ <{block_uri}> hso:culturalContext ?ctx . }}
                OPTIONAL {{ <{block_uri}> hso:trafficSide ?traffic . }}
                OPTIONAL {{ <{block_uri}> hso:signboardDirection ?signDir . }}
                OPTIONAL {{ ?parent hso:spatiallyContains <{block_uri}> ; rdfs:label ?parentLabel . }}
            }} LIMIT 1
        """)
        return rows[0] if rows else None

    def get_spatial_infrastructure(self, block_uri: str, target_date: str) -> List[Dict[str, Any]]:
        return self.query_dicts(f"""
            SELECT DISTINCT ?uri ?type ?label ?x ?y ?w ?d ?h ?orient ?dist ?mat ?ep ?conf ?disc ?vf ?vt WHERE {{
                <{block_uri}> hso:spatiallyContains ?uri .
                ?uri a ?type ; rdfs:label ?label .
                FILTER (?type IN (hso:Road, hso:Alley, hso:Waterway, hso:Bridge, hso:TransitTrack, hso:UtilityPole))
                OPTIONAL {{ ?uri hso:localX ?x . }}
                OPTIONAL {{ ?uri hso:localY ?y . }}
                OPTIONAL {{ ?uri hso:widthM ?w . }}
                OPTIONAL {{ ?uri hso:depthM ?d . }}
                OPTIONAL {{ ?uri hso:heightM ?h . }}
                OPTIONAL {{ ?uri hso:orientationDeg ?orient . }}
                OPTIONAL {{ ?uri hso:distanceFromCenterM ?dist . }}
                OPTIONAL {{ ?uri hso:surfaceMaterial ?mat . }}
                OPTIONAL {{ ?uri hso:hasEpistemicStatus ?ep . }}
                OPTIONAL {{ ?uri hso:confidenceScore ?conf . }}
                OPTIONAL {{ ?uri hso:disclosureLabel ?disc . }}
                OPTIONAL {{ ?uri hso:validFrom ?vf . }}
                OPTIONAL {{ ?uri hso:validTo ?vt . }}
                FILTER (!BOUND(?vf) || ?vf <= "{target_date}"^^xsd:date)
                FILTER (!BOUND(?vt) || ?vt >= "{target_date}"^^xsd:date)
            }}
        """)

    def get_buildings_and_zones(self, block_uri: str, target_date: str) -> List[Dict[str, Any]]:
        return self.query_dicts(f"""
            SELECT DISTINCT ?uri ?type ?label ?role ?facesRoad ?x ?y ?w ?d ?h ?orient ?dist ?zone ?ep ?conf ?disc ?arch ?facade ?interior ?season ?hStart ?hEnd ?vf ?vt ?rationale WHERE {{
                {{ <{block_uri}> hso:spatiallyContains ?uri . }}
                UNION
                {{ ?uri hso:locatedIn <{block_uri}> ; a hso:HorizonLandmark . }}
                ?uri a ?type ; rdfs:label ?label .
                FILTER (?type IN (hso:EnterableBuilding, hso:ExteriorOnlyBuilding, hso:OpenAirZone, hso:HorizonLandmark))
                OPTIONAL {{ ?uri hso:buildingRole ?role . }}
                OPTIONAL {{ ?uri hso:facesRoad ?facesRoad . }}
                OPTIONAL {{ ?uri hso:localX ?x . }}
                OPTIONAL {{ ?uri hso:localY ?y . }}
                OPTIONAL {{ ?uri hso:widthM ?w . }}
                OPTIONAL {{ ?uri hso:depthM ?d . }}
                OPTIONAL {{ ?uri hso:heightM ?h . }}
                OPTIONAL {{ ?uri hso:orientationDeg ?orient . }}
                OPTIONAL {{ ?uri hso:distanceFromCenterM ?dist . }}
                OPTIONAL {{ ?uri hso:renderZone ?zone . }}
                OPTIONAL {{ ?uri hso:hasEpistemicStatus ?ep . }}
                OPTIONAL {{ ?uri hso:confidenceScore ?conf . }}
                OPTIONAL {{ ?uri hso:disclosureLabel ?disc . }}
                OPTIONAL {{ ?uri hso:hasArchetype ?arch . }}
                OPTIONAL {{ ?uri hso:facadeSpecJson ?facade . }}
                OPTIONAL {{ ?uri hso:interiorSpecJson ?interior . }}
                OPTIONAL {{ ?uri hso:activeSeasonMonths ?season . }}
                OPTIONAL {{ ?uri hso:activeHourStart ?hStart . }}
                OPTIONAL {{ ?uri hso:activeHourEnd ?hEnd . }}
                OPTIONAL {{ ?uri hso:validFrom ?vf . }}
                OPTIONAL {{ ?uri hso:validTo ?vt . }}
                OPTIONAL {{ ?uri hso:analogyRationale ?rationale . }}
                FILTER (!BOUND(?vf) || STR(?vf) <= "{target_date}")
                FILTER (!BOUND(?vt) || STR(?vt) >= "{target_date}")
            }}
        """)

    def get_objects_for_block(self, block_uri: str, target_date: str) -> List[Dict[str, Any]]:
        return self.query_dicts(f"""
            SELECT DISTINCT ?uri ?type ?label ?loc ?locLabel ?allowedRoles ?ep ?conf ?disc ?price ?itype ?ipayload ?vf ?vt WHERE {{
                <{block_uri}> hso:spatiallyContains ?loc .
                ?uri hso:locatedIn ?loc ; a ?type ; rdfs:label ?label .
                ?loc rdfs:label ?locLabel .
                FILTER (?type IN (hso:Furniture, hso:Publication, hso:FoodAndUtensil, hso:EverydayItem, hso:Vehicle, hso:Equipment, hso:AbsentObjectSlot))
                OPTIONAL {{ ?uri hso:allowedInBuildingRole ?allowedRoles . }}
                OPTIONAL {{ ?uri hso:hasEpistemicStatus ?ep . }}
                OPTIONAL {{ ?uri hso:confidenceScore ?conf . }}
                OPTIONAL {{ ?uri hso:disclosureLabel ?disc . }}
                OPTIONAL {{ ?uri hso:priceText ?price . }}
                OPTIONAL {{ ?uri hso:validFrom ?vf . }}
                OPTIONAL {{ ?uri hso:validTo ?vt . }}
                OPTIONAL {{ ?uri hso:hasInteraction ?fn . ?fn hso:interactionType ?itype ; hso:interactionPayload ?ipayload . }}
                FILTER (!BOUND(?vf) || STR(?vf) <= "{target_date}")
                FILTER (!BOUND(?vt) || STR(?vt) >= "{target_date}")
            }}
        """)

    def get_allowed_object_catalog(self, target_date: str) -> List[Dict[str, Any]]:
        """Retrieve all historically valid catalog objects across the KG for era target_date, with their allowed building roles."""
        return self.query_dicts(f"""
            SELECT DISTINCT ?uri ?type ?label ?loc ?allowedRoles ?ep ?conf ?disc ?price ?itype ?ipayload ?vf ?vt WHERE {{
                ?uri a ?type ; rdfs:label ?label .
                FILTER (?type IN (hso:Furniture, hso:Publication, hso:FoodAndUtensil, hso:EverydayItem, hso:Vehicle, hso:Equipment, hso:AbsentObjectSlot))
                OPTIONAL {{ ?uri hso:locatedIn ?loc . }}
                OPTIONAL {{ ?uri hso:allowedInBuildingRole ?allowedRoles . }}
                OPTIONAL {{ ?uri hso:hasEpistemicStatus ?ep . }}
                OPTIONAL {{ ?uri hso:confidenceScore ?conf . }}
                OPTIONAL {{ ?uri hso:disclosureLabel ?disc . }}
                OPTIONAL {{ ?uri hso:priceText ?price . }}
                OPTIONAL {{ ?uri hso:validFrom ?vf . }}
                OPTIONAL {{ ?uri hso:validTo ?vt . }}
                OPTIONAL {{ ?uri hso:hasInteraction ?fn . ?fn hso:interactionType ?itype ; hso:interactionPayload ?ipayload . }}
                FILTER (!BOUND(?vf) || STR(?vf) <= "{target_date}")
                FILTER (!BOUND(?vt) || STR(?vt) >= "{target_date}")
            }}
        """)

    def get_temporally_excluded_objects(self, block_uri: str, target_date: str) -> List[Dict[str, Any]]:
        """Return objects in the block that were filtered OUT by date (proving anachronism guard works)."""
        return self.query_dicts(f"""
            SELECT DISTINCT ?uri ?label ?vf ?vt WHERE {{
                <{block_uri}> hso:spatiallyContains ?loc .
                ?uri hso:locatedIn ?loc ; rdfs:label ?label .
                OPTIONAL {{ ?uri hso:validFrom ?vf . }}
                OPTIONAL {{ ?uri hso:validTo ?vt . }}
                FILTER ((BOUND(?vf) && ?vf > "{target_date}"^^xsd:date) || (BOUND(?vt) && ?vt < "{target_date}"^^xsd:date))
            }}
        """)

    def get_actors_for_block(self, block_uri: str) -> List[Dict[str, Any]]:
        return self.query_dicts(f"""
            SELECT DISTINCT ?uri ?type ?label ?loc ?ratio ?ep ?conf ?disc ?cspec WHERE {{
                {{ ?uri hso:locatedIn <{block_uri}> . BIND(<{block_uri}> AS ?loc) }}
                UNION
                {{ <{block_uri}> hso:spatiallyContains ?loc . ?uri hso:locatedIn ?loc . }}
                ?uri a ?type ; rdfs:label ?label .
                FILTER (?type IN (hso:DemographicGroup, hso:CharacterRole))
                OPTIONAL {{ ?uri hso:populationRatio ?ratio . }}
                OPTIONAL {{ ?uri hso:hasEpistemicStatus ?ep . }}
                OPTIONAL {{ ?uri hso:confidenceScore ?conf . }}
                OPTIONAL {{ ?uri hso:disclosureLabel ?disc . }}
                OPTIONAL {{ ?uri hso:costumeSpecJson ?cspec . }}
            }}
        """)

    def get_exclusions_for_space(self, block_uri: str, target_date: str) -> List[Dict[str, Any]]:
        """Leverages OWL 2 TransitiveProperty hso:spatiallyContains to inherit MacroRegion/District exclusions!"""
        return self.query_dicts(f"""
            SELECT DISTINCT ?uri ?label ?cat ?reason ?scope WHERE {{
                {{ ?uri hso:appliesToSpace <{block_uri}> . BIND(<{block_uri}> AS ?scope) }}
                UNION
                {{ ?scope hso:spatiallyContains+ <{block_uri}> . ?uri hso:appliesToSpace ?scope . }}
                ?uri a hso:ExclusionConstraint ; rdfs:label ?label .
                OPTIONAL {{ ?uri hso:exclusionCategory ?cat . }}
                OPTIONAL {{ ?uri hso:exclusionReason ?reason . }}
                OPTIONAL {{ ?uri hso:validFrom ?vf . }}
                OPTIONAL {{ ?uri hso:validTo ?vt . }}
                FILTER (!BOUND(?vf) || ?vf <= "{target_date}"^^xsd:date)
                FILTER (!BOUND(?vt) || ?vt >= "{target_date}"^^xsd:date)
            }}
        """)

    def get_weather(self, target_date: str) -> Optional[Dict[str, Any]]:
        rows = self.query_dicts(f"""
            SELECT ?uri ?avg ?min ?max ?precip ?cloud ?wind ?note WHERE {{
                ?uri a hso:WeatherObservation ;
                     hso:validFrom "{target_date}"^^xsd:date .
                OPTIONAL {{ ?uri hso:tempAvgC ?avg . }}
                OPTIONAL {{ ?uri hso:tempMinC ?min . }}
                OPTIONAL {{ ?uri hso:tempMaxC ?max . }}
                OPTIONAL {{ ?uri hso:precipMm ?precip . }}
                OPTIONAL {{ ?uri hso:cloudCoverTenths ?cloud . }}
                OPTIONAL {{ ?uri hso:windSpeedMs ?wind . }}
                OPTIONAL {{ ?uri rdfs:comment ?note . }}
            }} LIMIT 1
        """)
        return rows[0] if rows else None

    def get_events(self, block_uri: str, target_date: str) -> List[Dict[str, Any]]:
        return self.query_dicts(f"""
            SELECT DISTINCT ?uri ?type ?label ?vf ?vt ?note WHERE {{
                {{ ?uri hso:locatedIn <{block_uri}> . }}
                UNION
                {{ <{block_uri}> hso:spatiallyContains ?sub . ?uri hso:locatedIn ?sub . }}
                UNION
                {{ ?parent hso:spatiallyContains+ <{block_uri}> . ?uri hso:locatedIn ?parent . }}
                ?uri a ?type ; rdfs:label ?label .
                FILTER (?type IN (hso:HistoricalEvent, hso:RegulatoryRule))
                OPTIONAL {{ ?uri hso:validFrom ?vf . }}
                OPTIONAL {{ ?uri hso:validTo ?vt . }}
                OPTIONAL {{ ?uri rdfs:comment ?note . }}
                FILTER (!BOUND(?vf) || ?vf <= "{target_date}"^^xsd:date)
                FILTER (!BOUND(?vt) || ?vt >= "{target_date}"^^xsd:date)
            }}
        """)

    def get_archetypes(self, cultural_context: str) -> List[Dict[str, Any]]:
        return self.query_dicts(f"""
            SELECT ?uri ?label ?spec WHERE {{
                ?uri a hso:ArchitecturalArchetype ;
                     hso:culturalContext "{cultural_context}" ;
                     rdfs:label ?label ;
                     hso:varianceSpecJson ?spec .
            }}
        """)

    def get_evidence_chain(self, entity_uri: str) -> List[Dict[str, Any]]:
        return self.query_dicts(f"""
            SELECT DISTINCT ?src ?label ?aid ?lic ?dsem ?lim ?url WHERE {{
                {{ <{entity_uri}> hso:supportedBy ?src . }}
                UNION
                {{ <{entity_uri}> hso:generalizedFrom ?src . }}
                ?src rdfs:label ?label .
                OPTIONAL {{ ?src hso:archiveId ?aid . }}
                OPTIONAL {{ ?src hso:hasLicensePolicy ?lic . }}
                OPTIONAL {{ ?src hso:hasDateSemantics ?dsem . }}
                OPTIONAL {{ ?src hso:limitationNote ?lim . }}
                OPTIONAL {{ ?src hso:sourceUrl ?url . }}
            }}
        """)

    def get_tram_surveys(self) -> List[Dict[str, Any]]:
        return self.query_dicts("""
            SELECT ?uri ?label ?spec WHERE {
                ?uri a hso:MovementPattern ; rdfs:label ?label ; hso:behaviorSpecJson ?spec .
            }
        """)
