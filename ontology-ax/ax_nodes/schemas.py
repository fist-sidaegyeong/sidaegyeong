"""Pydantic v2 Data Contracts for the 9-Stage HSO-AX Pipeline and Section 1-1 Hierarchical Blueprint IR.

Output Boundary Principle (Spec-Only):
- Includes spatial hierarchy, exterior/interior specs, objects (attributes + ObjectState + provenance
  + 7 standard InteractionFunctionType bindings), actors (social attributes + appearance/costume
  + directly-bound behaviors & movement paths), and per-space environmental conditions.
- Strictly excludes runtime animation playback or interactive function execution loops.
"""
from __future__ import annotations

from typing import Any, Dict, List, Literal, Optional
from pydantic import BaseModel, Field

ExecutionBackend = Literal["local_symbolic", "virtual_llm", "live_llm"]

SpatialTier = Literal[
    "tier_1_enterable",
    "tier_2_exterior_interactive",
    "tier_3_background_infill",
    "horizon_zone",
]

PlacementScope = Literal["interior", "exterior_facade", "public_street"]

SynthesisOrigin = Literal[
    "kg_direct",
    "kg_signboard",
    "kg_discontinuity_slot",
    "kg_role_synthesized",
    "llm_grounded_synthesized",
]

OFFICIAL_OBJECT_CATEGORIES: tuple[str, ...] = (
    "Furniture",
    "Publication",
    "FoodAndUtensil",
    "EverydayItem",
    "Equipment",
    "Vehicle",
    "AbsentObjectSlot",
)

InteractionFunctionType = Literal[
    "show_info",
    "open_source",
    "inspect_object",
    "change_state",
    "show_process",
    "compare",
    "trigger_event",
]

STANDARD_INTERACTION_FUNCTIONS: tuple[str, ...] = (
    "show_info",
    "open_source",
    "inspect_object",
    "change_state",
    "show_process",
    "compare",
    "trigger_event",
)


class ProvenanceGuard(BaseModel):
    epistemic_status: str = "Estimated"  # Confirmed | Generalized | Estimated | Conflicted | Prohibited
    tier: str = "L3"  # L1 | L2 | L3 | L0
    confidence_score: float = 0.55
    requires_disclosure: bool = True
    disclosure_badge: Optional[str] = "추정"
    source_ids: List[str] = Field(default_factory=list)
    publish_ok: bool = True
    texture_derivative_allowed: bool = True
    commercial_allowed: bool = True
    pii_flagged: bool = False
    warnings: List[str] = Field(default_factory=list)


class BuildingOverride(BaseModel):
    """User customization for a building/lot (e.g., overriding an unidentified map parcel)."""
    role: Optional[str] = Field(None, description="Functional role token defined in the domain KG")
    label: Optional[str] = None
    enterable: Optional[bool] = Field(None, description="Explicitly toggle interior reconstruction on/off")
    stories: Optional[int] = None
    height_m: Optional[float] = None
    facade_patch: Dict[str, Any] = Field(default_factory=dict)
    interior_patch: Dict[str, Any] = Field(default_factory=dict)
    note: Optional[str] = None


class ObjectOverride(BaseModel):
    """User customization for objects inside an enterable building."""
    add_object_ids: List[str] = Field(default_factory=list, description="Object IDs to add from allowed building-role catalog")
    remove_object_ids: List[str] = Field(default_factory=list, description="Default object IDs to remove")
    replace_object_ids: Optional[List[str]] = Field(None, description="If set, replaces the entire object list for this building")


class CustomMapLot(BaseModel):
    """User-placed parcel directly clicked on the georeferenced historical map (WGS84 lat/lon)."""
    id: str = Field(..., description="Unique lot ID (e.g. custom_lot_1)")
    label: str = Field("사용자 지정 고지도 필지 (미상)", description="Display label")
    lat: float = Field(..., description="WGS84 latitude")
    lon: float = Field(..., description="WGS84 longitude")
    width_m: float = Field(7.0, gt=1.0, le=50.0)
    depth_m: float = Field(7.0, gt=1.0, le=50.0)
    height_m: float = Field(4.5, gt=1.5, le=30.0)
    orientation_deg: Optional[float] = Field(None, description="Compass bearing; defaults to primary road axis if omitted")
    role: str = Field("unidentified_map_parcel", description="Role setting (defaults to evidence-gap generalized parcel)")
    enterable: bool = Field(False, description="Whether interior space is reconstructed")
    faces_road: Optional[str] = Field(None, description="Optional road ID for historical road-axis bearing verification")


class StoryPlaceRequest(BaseModel):
    """Domain-agnostic inferred/narrative building request placed autonomously into open urban lots."""
    id: str = Field(..., description="Unique identifier (e.g. story_eatery_1)")
    label: str = Field(..., description="Display label")
    role: str = Field(..., description="Functional role token (e.g. eatery, tavern, pawnshop, modest_residence, scholar_residence)")
    width_m: float = Field(11.0, gt=2.0, le=40.0)
    depth_m: float = Field(11.0, gt=2.0, le=40.0)
    height_m: float = Field(4.5, gt=1.8, le=25.0)
    enterable: bool = Field(True, description="Whether interior space reconstruction (Tier 1) is enabled for this place")
    placement_hint: Literal[
        "auto",
        "near_focal_frontage",
        "secondary_back_alley",
        "quiet_interior_alley",
        "contrast_pair",
    ] = Field("auto", description="Urban-morphology placement preference")
    pair_with_id: Optional[str] = Field(None, description="Optional ID of another story place to pair adjacent to for spatial/lighting contrast")
    contrast_tier: Optional[Literal["modest", "affluent"]] = Field(None, description="Optional socioeconomic/lighting contrast tier")
    historical_basis: Optional[str] = Field(None, description="Evidence or rationale note")


class StreetEventRequest(BaseModel):
    """Domain-agnostic time-dependent sidewalk/street event zone (e.g. evening market stalls)."""
    id: str = Field(..., description="Unique event zone ID")
    label: str = Field(..., description="Display label")
    role: str = Field("night_market", description="Functional event role")
    active_window: Literal["day", "evening", "both"] = Field("evening")
    stall_count: int = Field(12, ge=1, le=40)
    preferred_side: Literal["south", "north", "east", "west", "auto"] = Field("auto")
    light_source: str = Field("gas_lamp", description="Evening point light source type")
    historical_basis: Optional[str] = None


class PreservedEmptyZoneRequest(BaseModel):
    """Explicit unbuilt open zone (e.g. courtyard, temple precinct, map blank area) protected from procedural infill."""
    id: str
    label: str
    x_min: float
    x_max: float
    y_min: float
    y_max: float
    reason: str = Field("preserved_unbuilt_zone")


class BlueprintRequest(BaseModel):
    """Unified generalized spatial model request (era/date-based, 100% domain-agnostic)."""
    space_id: str = Field("", description="Target spatial block ID defined in the loaded Fact KG (defaults to first TargetBlock in KG)")
    era: str = Field("", description="Target ISO date (YYYY-MM-DD), 4-digit year, or decade token; derives modal year from KG if omitted")
    block_size_override_m: Optional[float] = Field(
        None,
        gt=40.0,
        le=600.0,
        description="Optional spatial block diameter override in meters (e.g. 300.0 for [-150, +150]). Defaults to KG TargetBlock blockSizeM.",
    )
    enterable_building_ids: Optional[List[str]] = Field(
        None,
        description="Explicit list of building IDs to reconstruct interiors for (Tier 1 compute gating). If omitted, uses KG enterable buildings.",
    )
    requested_story_places: List[StoryPlaceRequest] = Field(
        default_factory=list,
        description="Inferred narrative/functional places placed autonomously via urban-morphology rules without deleting existing real buildings.",
    )
    requested_street_events: List[StreetEventRequest] = Field(
        default_factory=list,
        description="Time-dependent street/sidewalk event zones (e.g. evening stalls with point lights).",
    )
    preserved_empty_zones: List[PreservedEmptyZoneRequest] = Field(
        default_factory=list,
        description="Explicitly preserved unbuilt zones excluded from procedural infill.",
    )
    enable_procedural_urban_infill: bool = Field(
        True,
        description="Synthesize collision-free procedural urban infill (frontage shops + interior residential typology + micro-alleys) in world_layout.",
    )
    building_overrides: Dict[str, BuildingOverride] = Field(
        default_factory=dict,
        description="Per-building user state overrides (keyed by building ID).",
    )
    custom_map_lots: List[CustomMapLot] = Field(
        default_factory=list,
        description="Additional parcels placed directly on the georeferenced historical map via WGS84 lat/lon.",
    )
    object_overrides: Dict[str, ObjectOverride] = Field(
        default_factory=dict,
        description="Per-enterable-building object overrides, validated against building setting scope.",
    )
    stage_backends: Dict[str, ExecutionBackend] = Field(
        default_factory=dict,
        description="Optional per-stage backend mode override (local_symbolic | virtual_llm | live_llm). Guardrail stages 3/4/5/8/9 stay local_symbolic.",
    )
    llm_model: Optional[str] = Field(
        None,
        description="Optional Gemini model ID override for live_llm stages (defaults to GEMINI_MODEL env or gemini-4-hydrogen).",
    )
    strict_live_llm: bool = Field(
        False,
        description="If true, live_llm stages raise an error instead of falling back to local_symbolic when API key is missing or Gemini fails.",
    )
    injected_test_violations: List[Dict[str, Any]] = Field(
        default_factory=list,
        description="Optional synthetic violation payloads for live SHACL/integration negative testing.",
    )
    auto_remediate: bool = Field(
        False,
        description="If true and Stage 8 verification fails, automatically runs feedback remediation loop and re-verifies.",
    )


# ==============================================================================
# 1st-Class Object State & 7-Type Function Binding Contracts (Section 1-1 & Stage 7d)
# ==============================================================================

class ObjectStateTransition(BaseModel):
    from_state: str
    to_state: str
    trigger_function: InteractionFunctionType = "change_state"
    visual_change_spec: str = ""


class ObjectStateSpec(BaseModel):
    initial_state: Optional[str] = None
    allowed_states: List[str] = Field(default_factory=list)
    state_descriptions: Dict[str, str] = Field(default_factory=dict)
    transitions: List[ObjectStateTransition] = Field(default_factory=list)


class ObjectFunctionBinding(BaseModel):
    """Standardized Stage 7d Function binding attached strictly to a confirmed object_id."""
    object_id: str
    function_type: InteractionFunctionType
    title: str
    payload: str
    target_state_key: Optional[str] = None
    source_urls: List[str] = Field(default_factory=list)
    publish_ok: bool = True
    blocked_reason: Optional[str] = None
    epistemic_tier: str = "L2"
    disclosure_badge: Optional[str] = None
    source_ids: List[str] = Field(default_factory=list)


# ==============================================================================
# Stage-Level Payloads (Backward-Compatible + Enriched with 1st-Class RDF)
# ==============================================================================

class InfraElement(BaseModel):
    id: str
    uri: str
    kind: str
    label: str
    x: float
    y: float
    wgs84_lat: float = 0.0
    wgs84_lon: float = 0.0
    width_m: float
    depth_m: float
    orientation_deg: float
    surface_material: str
    map_verification_status: Optional[str] = None
    wkt_footprint: str
    geojson_ring: List[List[float]] = Field(default_factory=list)
    provenance: ProvenanceGuard


class GeographyTerrainOutput(BaseModel):
    block_id: str
    block_uri: str
    block_label: str
    block_size_m: float
    origin_lat: float = 0.0
    origin_lon: float = 0.0
    cultural_context: str
    traffic_side: str
    signboard_direction: str
    parent_district: Optional[str] = None
    historical_maps: List[Dict[str, Any]] = Field(default_factory=list)
    infrastructure: List[InfraElement] = Field(default_factory=list)
    topology_links: List[Dict[str, str]] = Field(default_factory=list)


class BuildingPlacementItem(BaseModel):
    id: str
    uri: str
    label: str
    building_role: str
    render_zone: str  # walkable | exterior_only | horizon_only
    spatial_tier: SpatialTier = "tier_2_exterior_interactive"
    interactive: bool = True
    is_enterable: bool
    is_evidence_gap_default: bool = False
    user_overridden: bool = False
    default_era_variant: Optional[str] = None
    day_evening_states: Dict[str, str] = Field(default_factory=dict)
    x: float
    y: float
    wgs84_lat: float = 0.0
    wgs84_lon: float = 0.0
    width_m: float
    depth_m: float
    height_m: float
    story_count: Optional[int] = None
    orientation_deg: float
    distance_from_center_m: float
    faces_road: Optional[str] = None
    archetype_uri: Optional[str] = None
    replaces_structure_uri: Optional[str] = None
    map_verification_status: Optional[str] = None
    wkt_footprint: str
    geojson_ring: List[List[float]] = Field(default_factory=list)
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
    tier_counts: Dict[str, int] = Field(default_factory=dict)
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


class InteriorRoomSpec(BaseModel):
    interior_space_id: str
    uri: Optional[str] = None
    label: str
    room_name: str
    zone_role: Optional[str] = None
    bounds_local_m: Dict[str, float] = Field(default_factory=dict)
    floor_finish: Optional[str] = None
    wall_finish: Optional[str] = None
    lighting_fixture: Optional[str] = None
    environment_conditions: List[Dict[str, Any]] = Field(default_factory=list)


class InteriorSpaceItem(BaseModel):
    building_id: str
    building_label: str
    building_role: str
    rooms: List[str] = Field(default_factory=list)
    room_specs: List[InteriorRoomSpec] = Field(default_factory=list)
    circulation: Optional[str] = None
    wall_finish: Optional[str] = None
    floor_finish: Optional[str] = None
    interior_envelope_m: Dict[str, float] = Field(default_factory=dict)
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
    building_id: Optional[str] = None
    interior_space_id: Optional[str] = None
    placement_scope: PlacementScope = "interior"
    local_pos_m: Optional[List[float]] = None
    size_m: Optional[List[float]] = None
    rot_deg: Optional[float] = None
    placement_surface: Optional[str] = None
    synthesis_origin: SynthesisOrigin = "kg_direct"
    building_label: str = ""
    building_role: str = "public_street"
    allowed_roles: List[str] = Field(default_factory=list)
    price_text: Optional[str] = None
    publication_status: Optional[str] = None
    evidence_tier: str = "verified_primary"  # verified_primary | curated_or_estimated | general_context
    era_note: Optional[str] = None
    analogy_rationale: Optional[str] = None
    day_evening_transitions: Dict[str, str] = Field(default_factory=dict)
    state: ObjectStateSpec = Field(default_factory=ObjectStateSpec)
    is_absent_slot: bool = False
    user_customized: bool = False
    valid_from: Optional[str] = None
    valid_to: Optional[str] = None
    provenance: ProvenanceGuard


class ObjectCompositionOutput(BaseModel):
    placed_count: int
    absent_slot_count: int
    category_counts: Dict[str, int] = Field(default_factory=dict)
    placement_scope_counts: Dict[str, int] = Field(default_factory=dict)
    objects: List[PlacedObjectItem]
    rejected_object_overrides: List[Dict[str, str]] = Field(default_factory=list)
    temporally_excluded_objects: List[Dict[str, str]] = Field(default_factory=list)


class ActorBehaviorSpec(BaseModel):
    behavior_id: str
    label: str
    condition: str = ""
    target_space_id: Optional[str] = None
    target_object_id: Optional[str] = None
    rule_source_ids: List[str] = Field(default_factory=list)


class ActorMovementPathSpec(BaseModel):
    path_id: str
    label: str
    corridor_ids: List[str] = Field(default_factory=list)
    traffic_rule: str = "unregulated"
    waypoints: List[Dict[str, Any]] = Field(default_factory=list)
    transit_reference: Optional[Dict[str, Any]] = None


class ActorPersonaItem(BaseModel):
    id: str
    uri: str = ""
    label: str
    kind: str
    location_id: str
    population_ratio: float
    roles: List[str] = Field(default_factory=list)
    costume_norm: str = ""
    behaviors: List[ActorBehaviorSpec] = Field(default_factory=list)
    movement_paths: List[ActorMovementPathSpec] = Field(default_factory=list)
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
    building_id: Optional[str] = None
    category: str
    interaction_type: InteractionFunctionType
    display_title: str
    historical_info: str
    price_context: Optional[str] = None
    target_state_key: Optional[str] = None
    source_urls: List[str] = Field(default_factory=list)
    publish_ok: bool = True
    blocked_reason: Optional[str] = None
    epistemic_tier: str
    disclosure_badge: Optional[str] = None
    source_ids: List[str] = Field(default_factory=list)


class FunctionInteractionOutput(BaseModel):
    total_interactive_items: int
    function_type_counts: Dict[str, int] = Field(default_factory=dict)
    bindings: List[ObjectFunctionBinding] = Field(default_factory=list)
    cards: List[InteractionCard] = Field(default_factory=list)


class EnvironmentProfileOutput(BaseModel):
    era_label: str
    cultural_context: str
    lighting_profile: str
    surface_profile: str
    climate_baseline: Dict[str, Any] = Field(default_factory=dict)
    seasonal_diurnal_context: Dict[str, Any] = Field(default_factory=dict)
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
    map_alignment_consistent: bool = True
    map_aligned_buildings: int = 0
    object_scope_consistent: bool
    context_consistent: bool
    license_pii_consistent: bool
    map_alignment_violations: List[str] = Field(default_factory=list)
    errors: List[str] = Field(default_factory=list)
    warnings: List[str] = Field(default_factory=list)
    inferred_spatial_relations: List[Dict[str, Any]] = Field(default_factory=list)


# ==============================================================================
# Section 1-1 Target Blueprint Standard Hierarchy Tree (Spec-Only Boundary)
# ==============================================================================

class HierarchicalObjectNode(BaseModel):
    object_id: str
    uri: str
    label: str
    category: str
    building_id: Optional[str] = None
    interior_space_id: Optional[str] = None
    placement_scope: PlacementScope = "interior"
    local_pos_m: Optional[List[float]] = None
    size_m: Optional[List[float]] = None
    rot_deg: Optional[float] = None
    placement_surface: Optional[str] = None
    evidence_tier: str = "verified_primary"
    era_note: Optional[str] = None
    attributes: Dict[str, Any] = Field(default_factory=dict)
    state: ObjectStateSpec = Field(default_factory=ObjectStateSpec)
    provenance: ProvenanceGuard
    functions: List[ObjectFunctionBinding] = Field(default_factory=list)


class HierarchicalInteriorSpaceNode(BaseModel):
    interior_space_id: str
    uri: Optional[str] = None
    label: str
    room_name: str
    zone_role: Optional[str] = None
    bounds_local_m: Dict[str, float] = Field(default_factory=dict)
    circulation: Optional[str] = None
    floor_finish: Optional[str] = None
    wall_finish: Optional[str] = None
    lighting_fixture: Optional[str] = None
    environment_conditions: List[Dict[str, Any]] = Field(default_factory=list)
    objects: List[HierarchicalObjectNode] = Field(default_factory=list)


class HierarchicalBuildingNode(BaseModel):
    building_id: str
    uri: str
    label: str
    building_role: str
    render_zone: str
    spatial_tier: SpatialTier = "tier_2_exterior_interactive"
    interactive: bool = True
    is_enterable: bool
    is_evidence_gap_default: bool = False
    default_era_variant: Optional[str] = None
    day_evening_states: Dict[str, str] = Field(default_factory=dict)
    footprint: Dict[str, Any] = Field(default_factory=dict)
    exterior_structure: Dict[str, Any] = Field(default_factory=dict)
    exterior_objects: List[HierarchicalObjectNode] = Field(default_factory=list)
    interior_spaces: List[HierarchicalInteriorSpaceNode] = Field(default_factory=list)
    provenance: ProvenanceGuard


class HierarchicalActorNode(BaseModel):
    actor_id: str
    uri: str
    label: str
    kind: str
    social_attributes: Dict[str, Any] = Field(default_factory=dict)
    appearance_costume: Dict[str, Any] = Field(default_factory=dict)
    behaviors: List[ActorBehaviorSpec] = Field(default_factory=list)
    movement_paths: List[ActorMovementPathSpec] = Field(default_factory=list)
    provenance: ProvenanceGuard


class SpaceEnvironmentNode(BaseModel):
    space_id: str
    conditions: List[Dict[str, Any]] = Field(default_factory=list)


class HierarchicalEnvironmentTree(BaseModel):
    block_weather_baseline: Optional[Dict[str, Any]] = None
    astronomy: Optional[Dict[str, Any]] = None
    electricity_indicators_count: int = 0
    lighting_summary: str = ""
    surface_summary: str = ""
    per_space_conditions: List[SpaceEnvironmentNode] = Field(default_factory=list)


class SpaceHierarchyTree(BaseModel):
    """Section 1-1 Target Blueprint Standard Hierarchy (Spec-Only, No Runtime Execution)."""
    spec_only_boundary: bool = True
    space_id: str
    space_label: str
    era_id: str
    era_ref_year: int
    cultural_context: str
    terrain_infrastructure: List[Dict[str, Any]] = Field(default_factory=list)
    zones: List[Dict[str, Any]] = Field(default_factory=list)
    buildings: List[HierarchicalBuildingNode] = Field(default_factory=list)
    public_street_objects: List[HierarchicalObjectNode] = Field(default_factory=list)
    actors: List[HierarchicalActorNode] = Field(default_factory=list)
    environment: HierarchicalEnvironmentTree = Field(default_factory=HierarchicalEnvironmentTree)
    seasonal_diurnal_context: Dict[str, Any] = Field(default_factory=dict)


class NodeExecutionTrace(BaseModel):
    stage: int
    node_id: int
    node_name: str
    duration_ms: float
    status: str
    summary: str


class StageExecutionRecord(BaseModel):
    stage_id: str
    stage_number: int
    substage: Optional[str] = None
    stage_name: str
    backend_mode: ExecutionBackend
    duration_ms: float
    status: str
    prompt_envelope_id: Optional[str] = None
    summary: str


class SpatialBlueprint(BaseModel):
    schema_version: str = "HSO-Blueprint-4.0"
    pipeline_version: str = "HSO-9Stage-3.0"
    spec_only_boundary: bool = True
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
    backend_config: Dict[str, str] = Field(default_factory=dict)
    stage_traces: List[StageExecutionRecord] = Field(default_factory=list)
    virtual_llm_envelopes: List[Dict[str, Any]] = Field(default_factory=list)
    execution_trace: List[NodeExecutionTrace] = Field(default_factory=list)
    # Section 1-1 Official Standard Hierarchy Tree
    space_tree: SpaceHierarchyTree
    # Stage 9 PR #8 World Adapter Handoff (Three.js +Z=South, Blender GLB subparts, canonical IDs)
    world_adapter_handoff: Dict[str, Any] = Field(default_factory=dict)
    # World-Aligned Spatial Layout, Procedural Infill, 6-Level Illumination & 3-Tier GLB Assembly Plan
    world_layout: Dict[str, Any] = Field(
        default_factory=dict,
        description="Domain-agnostic 2D/3D spatial blueprint matching world/layout + 3-Tier GLB assembly + 6-level diurnal illumination.",
    )
    geojson: Dict[str, Any] = Field(
        default_factory=dict,
        description="RFC 7946 GeoJSON FeatureCollection (EPSG:4326) of the verified block, roads, waterways, and building footprints.",
    )
    # Detailed Stage Artifacts (Backward-Compatible Flat Views)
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
