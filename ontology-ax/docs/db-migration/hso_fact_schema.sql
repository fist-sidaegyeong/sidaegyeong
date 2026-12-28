-- ============================================================================
-- HSO-AX v4 Standalone Primary-Fact Database Schema (`hso_fact`)
-- ============================================================================
-- Purpose:
--   Decouples all primary historical raw/fact data used by HSO-AX v4
--   (`HSO-Blueprint-4.0`, `HSO Ontology v2.1`, 436,463 RDF triples) from the
--   Python reasoning engine and local filesystem (`/raw`, `fact_kg_unified.ttl`).
--
-- Separation of Concerns:
--   - `hso_fact.*` : Engine-independent primary-source Fact DB (Stages 1–8 input)
--   - `public.*`   : Showcase / RAG / Entity-Card DB (`supabase/migrations/001_init_schema.sql`)
--   - `sidaegyeong-archive` / `sidaegyeong-public` (`schema561/`): Archival review workflow
--
-- Governance & Zero-Leakage Enforced at DB Level:
--   1. No BLIND_GT / EXCLUDED_RAW / copyrighted full-text columns exist here.
--   2. `KOGL4`, `CC_BY_NC_Internal`, `CheckRequired`, `KOGL2`, or PII-flagged
--      sources CANNOT be marked `publish_ok = true` (CHECK constraint).
--   3. `Generalized` / `Estimated` entities MUST carry a non-empty `disclosure_label`
--      (mirrors OWL `hso:RequiresDisclosureEntity` & W3C SHACL).
--   4. Compatible with plain PostgreSQL 15+ (PostGIS optional; WKT stored in `wkt_footprint`).
-- ============================================================================

CREATE SCHEMA IF NOT EXISTS hso_fact;

-- ----------------------------------------------------------------------------
-- 1. raw_datasets: Stage 1 Allowlisted INPUT_FACT Registry (61 datasets)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS hso_fact.raw_datasets (
  dataset_id               TEXT PRIMARY KEY,
  rel_path                 TEXT NOT NULL,
  category                 TEXT NOT NULL
    CHECK (category IN (
      'map', 'weather', 'ndl', 'kosis', 'archive_meta',
      'event', 'gap', 'magazine_index', 'artifact_meta'
    )),
  institution              TEXT NOT NULL,
  license_policy           TEXT NOT NULL
    CHECK (license_policy IN (
      'KOGL1', 'KOGL2', 'KOGL4', 'PublicDomain', 'CC_BY_NC_Internal', 'CheckRequired'
    )),
  date_semantics           TEXT NOT NULL
    CHECK (date_semantics IN (
      'CaptureOrEventDate', 'PublicationDate', 'RevisionPrintDate',
      'SurveyReferenceDate', 'UnknownPlaceholderRange'
    )),
  publish_ok_default       BOOLEAN NOT NULL DEFAULT false,
  forbidden_columns        TEXT[] NOT NULL DEFAULT '{}'::text[],
  used_directly_in_v4_etl  BOOLEAN NOT NULL DEFAULT true,
  filter_transform_rule    TEXT NOT NULL,
  file_sha256              TEXT,
  ingested_row_count       INTEGER NOT NULL DEFAULT 0 CHECK (ingested_row_count >= 0),
  note                     TEXT,
  last_migrated_at         TIMESTAMPTZ,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ----------------------------------------------------------------------------
-- 2. historical_sources: 1st-Class Primary Archive Records (20,867 baseline)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS hso_fact.historical_sources (
  source_uri               TEXT PRIMARY KEY,
  dataset_id               TEXT NOT NULL REFERENCES hso_fact.raw_datasets (dataset_id) ON DELETE RESTRICT,
  source_class             TEXT NOT NULL
    CHECK (source_class IN (
      'HistoricalSource', 'MapSource', 'PhotoSource',
      'NewspaperSource', 'StatisticalSource', 'LiterarySource', 'ArtifactSource'
    )),
  secondary_classes        TEXT[] NOT NULL DEFAULT '{}'::text[],
  label_ko                 TEXT NOT NULL,
  institution              TEXT NOT NULL,
  archive_id               TEXT,
  source_url               TEXT,
  image_url                TEXT,
  r2_object_key            TEXT,
  license_policy           TEXT NOT NULL
    CHECK (license_policy IN (
      'KOGL1', 'KOGL2', 'KOGL4', 'PublicDomain', 'CC_BY_NC_Internal', 'CheckRequired'
    )),
  date_semantics           TEXT NOT NULL
    CHECK (date_semantics IN (
      'CaptureOrEventDate', 'PublicationDate', 'RevisionPrintDate',
      'SurveyReferenceDate', 'UnknownPlaceholderRange'
    )),
  verification_level       TEXT NOT NULL DEFAULT 'metadata_only'
    CHECK (verification_level IN (
      'page_image', 'visual_transcribed', 'full_text',
      'metadata_only', 'unparsed_remote_image', 'secondary_web'
    )),
  publish_ok               BOOLEAN NOT NULL DEFAULT false,
  exposes_real_person_pii  BOOLEAN NOT NULL DEFAULT false,
  allows_derivative_3d     BOOLEAN GENERATED ALWAYS AS (
    license_policy IN ('KOGL1', 'KOGL2', 'PublicDomain') AND NOT exposes_real_person_pii
  ) STORED,
  source_year_start        INTEGER CHECK (source_year_start IS NULL OR (source_year_start BETWEEN 1300 AND 2100)),
  source_year_end          INTEGER CHECK (source_year_end IS NULL OR (source_year_end BETWEEN 1300 AND 2100)),
  source_issue_date        DATE,
  source_topic             TEXT,
  archive_page_ref         TEXT,
  content_sha256           TEXT,
  limitation_note          TEXT,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_sources_publish_governance CHECK (
    NOT publish_ok
    OR (license_policy IN ('KOGL1', 'PublicDomain') AND NOT exposes_real_person_pii)
  ),
  CONSTRAINT chk_sources_year_order CHECK (
    source_year_start IS NULL OR source_year_end IS NULL OR source_year_start <= source_year_end
  )
);

CREATE INDEX IF NOT EXISTS idx_hs_dataset ON hso_fact.historical_sources (dataset_id);
CREATE INDEX IF NOT EXISTS idx_hs_class_year ON hso_fact.historical_sources (source_class, source_year_start);
CREATE INDEX IF NOT EXISTS idx_hs_archive_id ON hso_fact.historical_sources (archive_id) WHERE archive_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_hs_unparsed_maps
  ON hso_fact.historical_sources (source_year_start)
  WHERE source_class = 'MapSource' AND verification_level = 'unparsed_remote_image';
CREATE INDEX IF NOT EXISTS idx_hs_publish_safe
  ON hso_fact.historical_sources (source_class, source_year_start)
  WHERE publish_ok = true AND exposes_real_person_pii = false;

-- ----------------------------------------------------------------------------
-- 3. source_same_as: Deduplicated Archive IDs & Identical Republished Photos (372 baseline)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS hso_fact.source_same_as (
  duplicate_uri            TEXT NOT NULL,
  canonical_uri            TEXT NOT NULL,
  link_reason              TEXT NOT NULL
    CHECK (link_reason IN ('archive_id_match', 'republished_identical_photo', 'visual_map_duplicate', 'event_cluster')),
  note                     TEXT,
  PRIMARY KEY (duplicate_uri, canonical_uri),
  CHECK (duplicate_uri <> canonical_uri)
);

-- ----------------------------------------------------------------------------
-- 4. map_calibrations: KOGL-1 Historical Map Affine GCP Calibration (3 maps / 15 GCPs)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS hso_fact.map_calibrations (
  map_id                   TEXT PRIMARY KEY,
  source_uri               TEXT REFERENCES hso_fact.historical_sources (source_uri) ON DELETE SET NULL,
  title                    TEXT NOT NULL,
  filename                 TEXT NOT NULL,
  archive_id               TEXT NOT NULL,
  license_policy           TEXT NOT NULL CHECK (license_policy IN ('KOGL1', 'PublicDomain')),
  year_label               TEXT NOT NULL,
  width_px                 INTEGER NOT NULL CHECK (width_px > 0),
  height_px                INTEGER NOT NULL CHECK (height_px > 0),
  gcps_json                JSONB NOT NULL, -- [{name, u_norm, v_norm, lat, lon}, ...]
  affine_rmse_m            NUMERIC(8, 2),
  created_at               TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ----------------------------------------------------------------------------
-- 5. architectural_archetypes: Era/Region-Extensible Typology Concepts (6 baseline)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS hso_fact.architectural_archetypes (
  archetype_uri            TEXT PRIMARY KEY,
  archetype_slug           TEXT NOT NULL UNIQUE,
  label_ko                 TEXT NOT NULL,
  label_en                 TEXT,
  cultural_context         TEXT,
  courtyard_typology       BOOLEAN NOT NULL DEFAULT false,
  notes                    TEXT
);

-- ----------------------------------------------------------------------------
-- 6. spatial_entities: Hierarchy, Infra, Buildings, Horizon Landmarks
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS hso_fact.spatial_entities (
  entity_uri               TEXT PRIMARY KEY,
  entity_slug              TEXT NOT NULL UNIQUE,
  entity_class             TEXT NOT NULL
    CHECK (entity_class IN (
      'MacroRegion', 'District', 'TargetBlock', 'HorizonLandmark',
      'Waterway', 'Road', 'Alley', 'Bridge', 'TransitTrack', 'UtilityPole',
      'EnterableBuilding', 'ExteriorOnlyBuilding', 'OpenAirZone'
    )),
  label_ko                 TEXT NOT NULL,
  parent_space_uri         TEXT REFERENCES hso_fact.spatial_entities (entity_uri) ON DELETE SET NULL,
  spatial_scope            TEXT CHECK (spatial_scope IS NULL OR spatial_scope IN ('block', 'district', 'city', 'province', 'national')),
  cultural_context         TEXT,
  building_role            TEXT,
  archetype_uri            TEXT REFERENCES hso_fact.architectural_archetypes (archetype_uri) ON DELETE SET NULL,
  replaces_structure_uri   TEXT REFERENCES hso_fact.spatial_entities (entity_uri) ON DELETE SET NULL,
  faces_road_uri           TEXT REFERENCES hso_fact.spatial_entities (entity_uri) ON DELETE SET NULL,
  -- TargetBlock georef origin (populated for TargetBlock)
  block_size_m             NUMERIC(8, 2),
  origin_lat               NUMERIC(10, 7),
  origin_lon               NUMERIC(10, 7),
  primary_road_bearing_deg NUMERIC(6, 2),
  secondary_road_bearing_deg NUMERIC(6, 2),
  historical_map_id        TEXT REFERENCES hso_fact.map_calibrations (map_id) ON DELETE SET NULL,
  -- Local tangent-plane & WGS84 coordinates
  local_x_m                NUMERIC(10, 2),
  local_y_m                NUMERIC(10, 2),
  width_m                  NUMERIC(8, 2),
  depth_m                  NUMERIC(8, 2),
  height_m                 NUMERIC(8, 2),
  story_count              INTEGER,
  orientation_deg          NUMERIC(6, 2),
  distance_from_center_m   NUMERIC(10, 2),
  wgs84_lat                NUMERIC(10, 7),
  wgs84_lon                NUMERIC(10, 7),
  wkt_footprint            TEXT,
  -- Road / infra attributes
  road_width_m             NUMERIC(6, 2),
  roadway_width_m          NUMERIC(6, 2),
  sidewalk_width_m         NUMERIC(6, 2),
  road_bearing_deg         NUMERIC(6, 2),
  traffic_side             TEXT CHECK (traffic_side IS NULL OR traffic_side IN ('left', 'right')),
  surface_condition        TEXT,
  surface_material         TEXT,
  signboard_direction      TEXT CHECK (signboard_direction IS NULL OR signboard_direction IN ('RTL', 'LTR', 'TTB')),
  -- Rendering & temporal validity
  render_zone              TEXT CHECK (render_zone IS NULL OR render_zone IN ('walkable', 'exterior_only', 'horizon_only', 'cutscene_only')),
  valid_from               DATE,
  valid_to                 DATE,
  active_season_months     TEXT,
  active_hour_start        INTEGER CHECK (active_hour_start IS NULL OR active_hour_start BETWEEN 0 AND 23),
  active_hour_end          INTEGER CHECK (active_hour_end IS NULL OR active_hour_end BETWEEN 0 AND 24),
  -- Epistemic & provenance
  epistemic_status         TEXT NOT NULL DEFAULT 'Confirmed'
    CHECK (epistemic_status IN ('Confirmed', 'Generalized', 'Estimated', 'Conflicted', 'Prohibited')),
  confidence_score         NUMERIC(4, 3) CHECK (confidence_score IS NULL OR (confidence_score >= 0 AND confidence_score <= 1)),
  disclosure_label         TEXT,
  analogy_rationale        TEXT,
  limitation_note          TEXT,
  map_verification_status  TEXT
    CHECK (map_verification_status IS NULL OR map_verification_status IN (
      'map_footprint_confirmed', 'map_parcel_evidence_gap',
      'map_derived_corridor', 'horizon_sightline', 'autonomous_morphology_placed'
    )),
  extraction_method        TEXT
    CHECK (extraction_method IS NULL OR extraction_method IN (
      'direct_text_parse', 'visual_map_transcription', 'vlm_multimodal_slot', 'cross_source_linked', 'map_calibration_seed'
    )),
  created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_se_valid_dates CHECK (valid_from IS NULL OR valid_to IS NULL OR valid_from <= valid_to),
  CONSTRAINT chk_se_disclosure_required CHECK (
    epistemic_status NOT IN ('Generalized', 'Estimated') OR disclosure_label IS NOT NULL
  )
);

CREATE INDEX IF NOT EXISTS idx_se_parent_class ON hso_fact.spatial_entities (parent_space_uri, entity_class);
CREATE INDEX IF NOT EXISTS idx_se_class_dates ON hso_fact.spatial_entities (entity_class, valid_from, valid_to);
CREATE INDEX IF NOT EXISTS idx_se_role ON hso_fact.spatial_entities (building_role) WHERE building_role IS NOT NULL;

-- ----------------------------------------------------------------------------
-- 7. spatial_relations: Topological & Network Links
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS hso_fact.spatial_relations (
  subject_uri              TEXT NOT NULL REFERENCES hso_fact.spatial_entities (entity_uri) ON DELETE CASCADE,
  predicate                TEXT NOT NULL
    CHECK (predicate IN ('spatiallyContains', 'adjacentTo', 'intersectsWith', 'spansWaterway', 'carriesTrack')),
  object_uri               TEXT NOT NULL REFERENCES hso_fact.spatial_entities (entity_uri) ON DELETE CASCADE,
  PRIMARY KEY (subject_uri, predicate, object_uri)
);

-- ----------------------------------------------------------------------------
-- 8. architectural_parts: First-Class Building Parts (Zero *SpecJson blobs!)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS hso_fact.architectural_parts (
  part_uri                 TEXT PRIMARY KEY,
  building_uri             TEXT NOT NULL REFERENCES hso_fact.spatial_entities (entity_uri) ON DELETE CASCADE,
  part_class               TEXT NOT NULL
    CHECK (part_class IN ('Roof', 'Wall', 'Window', 'Entrance', 'Signboard', 'StructuralFrame', 'InteriorFixture')),
  label_ko                 TEXT NOT NULL,
  roof_type                TEXT,
  wall_material            TEXT,
  window_style             TEXT,
  entrance_type            TEXT,
  signboard_text           TEXT,
  signboard_script         TEXT CHECK (signboard_script IS NULL OR signboard_script IN ('hanja', 'hangul', 'mixed_hanja_hangul', 'japanese_kana_kanji', 'latin')),
  signboard_direction      TEXT CHECK (signboard_direction IS NULL OR signboard_direction IN ('RTL', 'LTR', 'TTB')),
  epistemic_status         TEXT NOT NULL DEFAULT 'Confirmed'
    CHECK (epistemic_status IN ('Confirmed', 'Generalized', 'Estimated', 'Conflicted', 'Prohibited'))
);

CREATE INDEX IF NOT EXISTS idx_ap_building ON hso_fact.architectural_parts (building_uri, part_class);

-- ----------------------------------------------------------------------------
-- 9. interior_spaces: Known Interior Rooms & Per-Space Environment Conditions
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS hso_fact.interior_spaces (
  interior_uri             TEXT PRIMARY KEY,
  building_uri             TEXT NOT NULL REFERENCES hso_fact.spatial_entities (entity_uri) ON DELETE CASCADE,
  room_slug                TEXT NOT NULL,
  room_name_ko             TEXT NOT NULL,
  light_source_type        TEXT,
  lux_baseline             NUMERIC(8, 2),
  surface_condition        TEXT,
  acoustic_note            TEXT,
  thermal_note             TEXT,
  crowd_density_level      TEXT
);

CREATE INDEX IF NOT EXISTS idx_is_building ON hso_fact.interior_spaces (building_uri);

-- ----------------------------------------------------------------------------
-- 10. weather_observations: Daily Historical Weather (365 rows for 1926 Seoul)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS hso_fact.weather_observations (
  weather_uri              TEXT PRIMARY KEY,
  space_uri                TEXT NOT NULL REFERENCES hso_fact.spatial_entities (entity_uri) ON DELETE CASCADE,
  observed_date            DATE NOT NULL,
  temp_avg_c               NUMERIC(5, 2),
  temp_min_c               NUMERIC(5, 2),
  temp_max_c               NUMERIC(5, 2),
  precip_mm                NUMERIC(7, 2),
  cloud_cover_tenths       NUMERIC(4, 2),
  wind_speed_ms            NUMERIC(5, 2),
  source_uri               TEXT REFERENCES hso_fact.historical_sources (source_uri) ON DELETE SET NULL,
  epistemic_status         TEXT NOT NULL DEFAULT 'Confirmed',
  UNIQUE (space_uri, observed_date)
);

CREATE INDEX IF NOT EXISTS idx_weather_space_date ON hso_fact.weather_observations (space_uri, observed_date);

-- ----------------------------------------------------------------------------
-- 11. statistical_observations: Quantitative KOSIS & NDL Tables (6,828 baseline)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS hso_fact.statistical_observations (
  stat_uri                 TEXT PRIMARY KEY,
  space_uri                TEXT NOT NULL REFERENCES hso_fact.spatial_entities (entity_uri) ON DELETE CASCADE,
  label_ko                 TEXT NOT NULL,
  stat_category            TEXT NOT NULL
    CHECK (stat_category IN (
      'population', 'business', 'business_regulation', 'wage', 'price',
      'transit', 'vehicle', 'venue', 'electricity', 'library', 'education', 'municipal_1926'
    )),
  stat_table_id            TEXT NOT NULL,
  stat_year                INTEGER NOT NULL CHECK (stat_year BETWEEN 1300 AND 2100),
  stat_month               INTEGER CHECK (stat_month IS NULL OR stat_month BETWEEN 1 AND 12),
  stat_region              TEXT NOT NULL,
  stat_subgroup            TEXT,
  stat_value               NUMERIC(18, 4) NOT NULL,
  stat_unit                TEXT NOT NULL,
  source_uri               TEXT REFERENCES hso_fact.historical_sources (source_uri) ON DELETE SET NULL,
  epistemic_status         TEXT NOT NULL DEFAULT 'Confirmed'
);

CREATE INDEX IF NOT EXISTS idx_stat_cat_year ON hso_fact.statistical_observations (stat_category, stat_year, stat_region);
CREATE INDEX IF NOT EXISTS idx_stat_table ON hso_fact.statistical_observations (stat_table_id, stat_year);

-- ----------------------------------------------------------------------------
-- 12. demographic_groups: KOSIS-Derived Population Shares & Social Actors (4 baseline)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS hso_fact.demographic_groups (
  actor_uri                TEXT PRIMARY KEY,
  actor_class              TEXT NOT NULL CHECK (actor_class IN ('DemographicGroup', 'CharacterRole')),
  label_ko                 TEXT NOT NULL,
  space_uri                TEXT NOT NULL REFERENCES hso_fact.spatial_entities (entity_uri) ON DELETE CASCADE,
  population_ratio         NUMERIC(6, 4) CHECK (population_ratio IS NULL OR (population_ratio >= 0 AND population_ratio <= 1)),
  valid_from               DATE,
  valid_to                 DATE,
  epistemic_status         TEXT NOT NULL DEFAULT 'Confirmed',
  confidence_score         NUMERIC(4, 3),
  disclosure_label         TEXT,
  source_uri               TEXT REFERENCES hso_fact.historical_sources (source_uri) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_demo_space_dates ON hso_fact.demographic_groups (space_uri, valid_from, valid_to);

-- ----------------------------------------------------------------------------
-- 13. movement_patterns: NDL Transit & Boarding Surveys (20 baseline)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS hso_fact.movement_patterns (
  movement_uri             TEXT PRIMARY KEY,
  space_uri                TEXT NOT NULL REFERENCES hso_fact.spatial_entities (entity_uri) ON DELETE CASCADE,
  label_ko                 TEXT NOT NULL,
  survey_date              DATE,
  hours_counted            INTEGER,
  trams_passed             INTEGER,
  passengers_boarded       INTEGER,
  passengers_alighted      INTEGER,
  passengers_through       INTEGER,
  passengers_total         INTEGER,
  source_uri               TEXT REFERENCES hso_fact.historical_sources (source_uri) ON DELETE SET NULL,
  epistemic_status         TEXT NOT NULL DEFAULT 'Confirmed'
);

-- ----------------------------------------------------------------------------
-- 14. historical_events: Primary Events & Structural Discontinuities (1,945 baseline)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS hso_fact.historical_events (
  event_uri                TEXT PRIMARY KEY,
  space_uri                TEXT NOT NULL REFERENCES hso_fact.spatial_entities (entity_uri) ON DELETE CASCADE,
  label_ko                 TEXT NOT NULL,
  valid_from               DATE,
  valid_to                 DATE,
  archive_id               TEXT,
  is_discontinuity_event   BOOLEAN NOT NULL DEFAULT false,
  discontinuity_domain     TEXT,
  dedup_cluster_key        TEXT,
  source_uri               TEXT REFERENCES hso_fact.historical_sources (source_uri) ON DELETE SET NULL,
  epistemic_status         TEXT NOT NULL DEFAULT 'Confirmed'
);

CREATE INDEX IF NOT EXISTS idx_ev_dates ON hso_fact.historical_events (space_uri, valid_from, valid_to);
CREATE INDEX IF NOT EXISTS idx_ev_discontinuity ON hso_fact.historical_events (discontinuity_domain, valid_from)
  WHERE is_discontinuity_event = true;

-- ----------------------------------------------------------------------------
-- 15. regulatory_rules: Traffic, Censorship & Institutional Rules (2 baseline)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS hso_fact.regulatory_rules (
  rule_uri                 TEXT PRIMARY KEY,
  space_uri                TEXT NOT NULL REFERENCES hso_fact.spatial_entities (entity_uri) ON DELETE CASCADE,
  label_ko                 TEXT NOT NULL,
  valid_from               DATE,
  valid_to                 DATE,
  discontinuity_domain     TEXT,
  traffic_side             TEXT CHECK (traffic_side IS NULL OR traffic_side IN ('left', 'right')),
  rule_note                TEXT,
  source_uri               TEXT REFERENCES hso_fact.historical_sources (source_uri) ON DELETE SET NULL,
  epistemic_status         TEXT NOT NULL DEFAULT 'Confirmed'
);

-- ----------------------------------------------------------------------------
-- 16. evidence_gaps: Archival Missing Issues & Building Interior/Facade Gaps (52 baseline)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS hso_fact.evidence_gaps (
  gap_uri                  TEXT PRIMARY KEY,
  target_entity_uri        TEXT REFERENCES hso_fact.spatial_entities (entity_uri) ON DELETE CASCADE,
  label_ko                 TEXT NOT NULL,
  gap_cause                TEXT NOT NULL,
  valid_from               DATE,
  valid_to                 DATE,
  missing_issues_count     INTEGER CHECK (missing_issues_count IS NULL OR missing_issues_count >= 0),
  source_uri               TEXT REFERENCES hso_fact.historical_sources (source_uri) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_gaps_target ON hso_fact.evidence_gaps (target_entity_uri);

-- ----------------------------------------------------------------------------
-- 17. publications & material_objects & object_states: First-Class Object Catalog (60+ baseline)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS hso_fact.material_objects (
  object_uri               TEXT PRIMARY KEY,
  object_class             TEXT NOT NULL
    CHECK (object_class IN (
      'Furniture', 'Publication', 'FoodAndUtensil',
      'EverydayItem', 'Equipment', 'Vehicle', 'AbsentObjectSlot'
    )),
  label_ko                 TEXT NOT NULL,
  located_in_uri           TEXT REFERENCES hso_fact.spatial_entities (entity_uri) ON DELETE SET NULL,
  allowed_building_roles   TEXT[] NOT NULL DEFAULT '{}'::text[],
  publication_status       TEXT
    CHECK (publication_status IS NULL OR publication_status IN (
      'StatusPublished', 'StatusSuspended', 'StatusConfiscated', 'StatusDiscontinued'
    )),
  price_text               TEXT,
  production_process_note  TEXT,
  valid_from               DATE,
  valid_to                 DATE,
  epistemic_status         TEXT NOT NULL DEFAULT 'Confirmed'
    CHECK (epistemic_status IN ('Confirmed', 'Generalized', 'Estimated', 'Conflicted', 'Prohibited')),
  confidence_score         NUMERIC(4, 3),
  disclosure_label         TEXT,
  source_uri               TEXT REFERENCES hso_fact.historical_sources (source_uri) ON DELETE SET NULL,
  CONSTRAINT chk_mo_valid_dates CHECK (valid_from IS NULL OR valid_to IS NULL OR valid_from <= valid_to),
  CONSTRAINT chk_mo_disclosure CHECK (
    epistemic_status NOT IN ('Generalized', 'Estimated') OR disclosure_label IS NOT NULL
  )
);

CREATE INDEX IF NOT EXISTS idx_mo_class_dates ON hso_fact.material_objects (object_class, valid_from, valid_to);
CREATE INDEX IF NOT EXISTS idx_mo_roles ON hso_fact.material_objects USING GIN (allowed_building_roles);

CREATE TABLE IF NOT EXISTS hso_fact.object_states (
  state_uri                TEXT PRIMARY KEY,
  object_uri               TEXT NOT NULL REFERENCES hso_fact.material_objects (object_uri) ON DELETE CASCADE,
  state_key                TEXT NOT NULL,
  is_initial_state         BOOLEAN NOT NULL DEFAULT false,
  transition_trigger       TEXT NOT NULL DEFAULT 'change_state',
  transitions_to_uri       TEXT REFERENCES hso_fact.object_states (state_uri) ON DELETE SET NULL,
  visual_change_spec       TEXT,
  UNIQUE (object_uri, state_key)
);

-- ----------------------------------------------------------------------------
-- 18. exclusion_constraints: Negative Historical Knowledge (Anachronism Blocks)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS hso_fact.exclusion_constraints (
  constraint_uri           TEXT PRIMARY KEY,
  applies_to_space_uri     TEXT NOT NULL REFERENCES hso_fact.spatial_entities (entity_uri) ON DELETE CASCADE,
  label_ko                 TEXT NOT NULL,
  exclusion_category       TEXT NOT NULL
    CHECK (exclusion_category IN (
      'not_yet_existed', 'already_gone', 'wrong_district',
      'wrong_season', 'wrong_day_event', 'anachronistic_rebuild'
    )),
  exclusion_reason         TEXT NOT NULL,
  valid_from               DATE,
  valid_to                 DATE
);

-- ----------------------------------------------------------------------------
-- 19. entity_aliases: Variant Orthography & Homonym Disambiguation (23,162 baseline)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS hso_fact.entity_aliases (
  alias_id                 BIGSERIAL PRIMARY KEY,
  entity_uri               TEXT NOT NULL,
  pref_label_ko            TEXT,
  pref_label_en            TEXT,
  alt_label                TEXT NOT NULL,
  disjoint_homonyms        TEXT[] NOT NULL DEFAULT '{}'::text[],
  UNIQUE (entity_uri, alt_label)
);

CREATE INDEX IF NOT EXISTS idx_alias_alt ON hso_fact.entity_aliases (alt_label);
CREATE INDEX IF NOT EXISTS idx_alias_entity ON hso_fact.entity_aliases (entity_uri);

-- ----------------------------------------------------------------------------
-- 20. entity_source_links: M:N Provenance & Event Graph (supportedBy / generalizedFrom / relatedEvent)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS hso_fact.entity_source_links (
  entity_uri               TEXT NOT NULL,
  link_type                TEXT NOT NULL
    CHECK (link_type IN ('supportedBy', 'generalizedFrom', 'relatedEvent')),
  target_uri               TEXT NOT NULL,
  PRIMARY KEY (entity_uri, link_type, target_uri)
);

CREATE INDEX IF NOT EXISTS idx_esl_entity ON hso_fact.entity_source_links (entity_uri, link_type);
CREATE INDEX IF NOT EXISTS idx_esl_target ON hso_fact.entity_source_links (target_uri);

-- ----------------------------------------------------------------------------
-- 21. stage9_canonical_bridge: Stage 9 Output-Only Mapping (NEVER read in Stages 1–8!)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS hso_fact.stage9_canonical_bridge (
  canonical_id             TEXT PRIMARY KEY
    CHECK (canonical_id ~ '^(place_|item_|bg_|infra_|zone_|actor_|src_)[a-z0-9_]+$' AND strpos(canonical_id, '__') = 0),
  kind                     TEXT NOT NULL CHECK (kind IN ('place', 'item', 'bg', 'infra', 'zone', 'actor', 'src')),
  hso_uri                  TEXT,
  label_ko                 TEXT NOT NULL,
  default_era_variant      TEXT,
  glb_file                 TEXT,
  mapping_status           TEXT NOT NULL DEFAULT 'confirmed'
    CHECK (mapping_status IN ('confirmed', 'pending_review', 'rejected')),
  registry_version         TEXT NOT NULL DEFAULT 'sidaegyeong-id-registry-1.1'
);

CREATE INDEX IF NOT EXISTS idx_bridge_hso_uri ON hso_fact.stage9_canonical_bridge (hso_uri) WHERE hso_uri IS NOT NULL;
