"""Pydantic v2 Data Contracts for all 13 AX Nodes and Final Spatial Blueprint IR."""
from __future__ import annotations

from typing import Any, Dict, List, Optional
from pydantic import BaseModel, Field


class ProvenanceGuard(BaseModel):
    epistemic_status: str = "Estimated"  # Confirmed | Generalized | Estimated | Prohibited
    tier: str = "L3"  # L1 | L2 | L3 | L0
    confidence_score: float = 0.55
    requires_disclosure: bool = True
    disclosure_badge: Optional[str] = "추정"
    source_ids: List[str] = Field(default_factory=list)
    texture_derivative_allowed: bool = True
    commercial_allowed: bool = True
    warnings: List[str] = Field(default_factory=list)


class BuildingOverride(BaseModel):
    """User customization for a building/lot (e.g., overriding an unknown map footprint default)."""
    role: Optional[str] = Field(None, description="Functional role (e.g. bookstore, seolleongtang_house, pawnshop, hanok_intellectual)")
    label: Optional[str] = None
    enterable: Optional[bool] = Field(None, description="Explicitly toggle interior reconstruction on/off")
    stories: Optional[int] = None
    height_m: Optional[float] = None
    facade_patch: Dict[str, Any] = Field(default_factory=dict)
    interior_patch: Dict[str, Any] = Field(default_factory=dict)
    note: Optional[str] = None


class ObjectOverride(BaseModel):
    """User customization for objects (dishes, books, artifacts) inside an enterable building."""
    add_object_ids: List[str] = Field(default_factory=list, description="Object IDs to add from allowed building-role catalog")
    remove_object_ids: List[str] = Field(default_factory=list, description="Default object IDs to remove")
    replace_object_ids: Optional[List[str]] = Field(None, description="If set, replaces the entire object list for this building")


class BlueprintRequest(BaseModel):
    """Unified generalized spatial model request (era-based, no mandatory time-of-day)."""
    space_id: str = Field("danseongsa_150m_block", description="Target block ID (e.g. danseongsa_150m_block, bonjeong_150m_block, yukuijeon_1790_block)")
    era: str = Field("1920s_mid", description="Generalized era tag (e.g. 1920s_mid, 1920s_late, late_joseon, or 4-digit year)")
    enterable_building_ids: Optional[List[str]] = Field(
        None,
        description="Explicit list of building IDs to reconstruct interiors for. If omitted, uses the space's default enterable buildings.",
    )
    building_overrides: Dict[str, BuildingOverride] = Field(
        default_factory=dict,
        description="Per-building user state overrides (keyed by building ID such as 'unknown_lot_jongno_east').",
    )
    object_overrides: Dict[str, ObjectOverride] = Field(
        default_factory=dict,
        description="Per-enterable-building object overrides (dishes/books/artifacts), validated against building setting scope.",
    )
    injected_test_violations: List[Dict[str, Any]] = Field(
        default_factory=list,
        description="Optional synthetic violation payloads for live SHACL/integration negative testing.",
    )
    auto_remediate: bool = Field(
        False,
        description="If true and verification fails, automatically removes violating items and re-runs verification.",
    )


class InfraElement(BaseModel):
    id: str
    uri: str
    kind: str
    label: str
    x: float
    y: float
    width_m: float
    depth_m: float
    orientation_deg: float
    surface_material: str
    wkt_footprint: str
    provenance: ProvenanceGuard


class GeographyTerrainOutput(BaseModel):
    block_id: str
    block_uri: str
    block_label: str
    block_size_m: float
    cultural_context: str
    traffic_side: str
    signboard_direction: str
    parent_district: Optional[str] = None
    infrastructure: List[InfraElement] = Field(default_factory=list)
    topology_links: List[Dict[str, str]] = Field(default_factory=list)


class BuildingPlacementItem(BaseModel):
    id: str
    uri: str
    label: str
    building_role: str
    render_zone: str  # walkable | exterior_only | horizon_only
    is_enterable: bool
    is_evidence_gap_default: bool = False
    user_overridden: bool = False
    x: float
    y: float
    width_m: float
    depth_m: float
    height_m: float
    orientation_deg: float
    distance_from_center_m: float
    faces_road: Optional[str] = None
    archetype_uri: Optional[str] = None
    wkt_footprint: str
    valid_from: Optional[str] = None
    valid_to: Optional[str] = None
    raw_facade_spec: Dict[str, Any] = Field(default_factory=dict)
    raw_interior_spec: Optional[Dict[str, Any]] = None
    override_note: Optional[str] = None
    provenance: ProvenanceGuard


class BuildingPlacementOutput(BaseModel):
    total_footprints: int
    enterable_ids: List[str]
    exterior_only_ids: List[str]
    horizon_landmark_ids: List[str]
    evidence_gap_default_ids: List[str]
    buildings: List[BuildingPlacementItem]


class GeneralizationItem(BaseModel):
    building_id: str
    building_label: str
    building_role: str
    is_evidence_gap_fill: bool
    transferable: bool
    archetype_label: Optional[str]
    variance_bounds: Dict[str, Any] = Field(default_factory=dict)
    default_template: Dict[str, Any] = Field(default_factory=dict)
    checked_conditions: Dict[str, bool] = Field(default_factory=dict)
    blocking_reasons: List[str] = Field(default_factory=list)
    analogy_rationale: str
    disclosure_badge: str = "일반화 추정"


class StructureGeneralizationOutput(BaseModel):
    generalized_count: int
    evidence_gap_filled_count: int
    items: List[GeneralizationItem]


class ExteriorSpecItem(BaseModel):
    building_id: str
    building_label: str
    building_role: str
    roof: Optional[str] = None
    walls: Optional[str] = None
    windows: Optional[str] = None
    entrance: Optional[str] = None
    signboards: List[str] = Field(default_factory=list)
    lighting: Optional[str] = None
    setback_m: Optional[float] = None
    extra: Dict[str, Any] = Field(default_factory=dict)
    provenance: ProvenanceGuard


class BuildingExteriorOutput(BaseModel):
    exteriors: List[ExteriorSpecItem]


class AllowedCatalogItem(BaseModel):
    id: str
    label: str
    category: str
    allowed_roles: List[str]
    price_text: Optional[str] = None
    epistemic_status: str
    disclosure_badge: Optional[str] = None


class InteriorSpaceItem(BaseModel):
    building_id: str
    building_label: str
    building_role: str
    rooms: List[str] = Field(default_factory=list)
    circulation: Optional[str] = None
    wall_finish: Optional[str] = None
    epistemic_note: Optional[str] = None
    allowed_object_scope_roles: List[str] = Field(default_factory=list)
    allowed_object_catalog: List[AllowedCatalogItem] = Field(default_factory=list)
    provenance: ProvenanceGuard


class InteriorSpaceOutput(BaseModel):
    enterable_count: int
    interiors: List[InteriorSpaceItem]


class PlacedObjectItem(BaseModel):
    id: str
    uri: str
    label: str
    category: str  # Furniture | Publication | FoodAndUtensil | EverydayItem | Equipment | Vehicle | AbsentObjectSlot
    building_id: str
    building_label: str
    building_role: str
    allowed_roles: List[str] = Field(default_factory=list)
    price_text: Optional[str] = None
    is_absent_slot: bool = False
    user_customized: bool = False
    valid_from: Optional[str] = None
    valid_to: Optional[str] = None
    provenance: ProvenanceGuard


class ObjectCompositionOutput(BaseModel):
    placed_count: int
    absent_slot_count: int
    objects: List[PlacedObjectItem]
    rejected_object_overrides: List[Dict[str, str]] = Field(default_factory=list)
    temporally_excluded_objects: List[Dict[str, str]] = Field(default_factory=list)


class ActorPersonaItem(BaseModel):
    id: str
    label: str
    kind: str
    location_id: str
    population_ratio: float
    roles: List[str] = Field(default_factory=list)
    costume_norm: str = ""
    provenance: ProvenanceGuard


class ActorPersonaOutput(BaseModel):
    actors: List[ActorPersonaItem]


class BehaviorMovementOutput(BaseModel):
    traffic_rule: str
    pedestrian_routes: List[Dict[str, Any]] = Field(default_factory=list)
    transit_hub_stats: List[Dict[str, Any]] = Field(default_factory=list)
    regulatory_rules: List[Dict[str, Any]] = Field(default_factory=list)
    space_activities: List[Dict[str, Any]] = Field(default_factory=list)


class InteractionCard(BaseModel):
    target_id: str
    target_label: str
    building_id: str
    category: str
    interaction_type: str
    display_title: str
    historical_info: str
    price_context: Optional[str] = None
    epistemic_tier: str
    disclosure_badge: Optional[str] = None
    source_ids: List[str] = Field(default_factory=list)


class FunctionInteractionOutput(BaseModel):
    total_interactive_items: int
    cards: List[InteractionCard]


class EnvironmentProfileOutput(BaseModel):
    era_label: str
    cultural_context: str
    lighting_profile: str
    surface_profile: str
    climate_baseline: Dict[str, Any] = Field(default_factory=dict)
    district_contrast_note: str


class VerificationResult(BaseModel):
    passed: bool
    shacl_conforms: bool = True
    owl_rl_inferred_triples: int = 0
    violations: List[Dict[str, str]] = Field(default_factory=list)
    warnings: List[Dict[str, str]] = Field(default_factory=list)
    active_exclusions: List[Dict[str, str]] = Field(default_factory=list)
    evidence_gaps_noted: int = 0


class IntegrationVerificationOutput(BaseModel):
    passed: bool
    spatial_consistent: bool
    object_scope_consistent: bool
    context_consistent: bool
    license_pii_consistent: bool
    errors: List[str] = Field(default_factory=list)
    warnings: List[str] = Field(default_factory=list)
    inferred_spatial_relations: List[Dict[str, Any]] = Field(default_factory=list)


class NodeExecutionTrace(BaseModel):
    stage: int
    node_id: int
    node_name: str
    duration_ms: float
    status: str
    summary: str


class SpatialBlueprint(BaseModel):
    schema_version: str = "HSO-Blueprint-1.0"
    space_id: str
    space_label: str
    era_id: str
    era_label: str
    era_ref_year: int
    block_size_m: float
    cultural_context: str
    verification_certificate: Dict[str, Any]
    remediation_applied: bool = False
    remediation_log: List[str] = Field(default_factory=list)
    execution_trace: List[NodeExecutionTrace] = Field(default_factory=list)
    geography: GeographyTerrainOutput
    buildings: BuildingPlacementOutput
    generalization: StructureGeneralizationOutput
    exteriors: BuildingExteriorOutput
    interiors: InteriorSpaceOutput
    objects: ObjectCompositionOutput
    actors: ActorPersonaOutput
    behaviors: BehaviorMovementOutput
    functions: FunctionInteractionOutput
    environment: EnvironmentProfileOutput
    historical_verification: VerificationResult
    integration_verification: IntegrationVerificationOutput
