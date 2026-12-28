"""Stage 9 World Adapter (PR #8 / PR #20 `sidaegyeong-id-registry-1.1` & Blender/Three.js GLB Handoff).

Strictly config-driven and 100% domain-agnostic (zero hardcoded place/item/era constants):
- Loads external `id_registry.json` (synced from `fist-sidaegyeong/sidaegyeong` PR #20 v1.1)
  ONLY at Stage 9 output translation time (never fed back into Stages 1–8 reasoning!).
- Translates internal ontology IDs into team canonical IDs (`^[a-z][a-z0-9_]*$`) across the
  7 standard prefixes: `place_`, `item_`, `bg_`, `infra_`, `zone_`, `actor_`, `src_`.
- Emits PR #20 `sidaegyeong-id-registry-1.1`-compatible `places`, `items` (10-field contract
  including `place_id: null` public street items), `excluded_items`, `background_infill`,
  `background_ranges`, `infra`, `zones`, and `actors`.
- Converts local metric tangent-plane coordinates (x=East+, y=North+) into:
  * Blender axes: `+X=East, +Y=North, +Z=Up` (1 unit = 1 meter)
  * Three.js axes (glTF +Y Up): `+X=East, +Y=Up, +Z=South` (`z = -local_y`)
- Emits PR #8/PR #20-compliant GLB asset filenames (`<canonical_id>__v_<variant>.glb` / `<canonical_id>.glb`)
  and `__`-delimited subpart hierarchies (`__body`, `__roof`, `__signboard`, `__shutter_day`,
  `__shutter_evening`, `__lamp_evening`) with independent `item_<slug>` nodes.
- Runs lightweight W3C SHACL export validation (`CanonicalExportIdShape` & `GlbAssetNameShape`).
"""
from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Set, Tuple

from pyshacl import validate as shacl_validate
from rdflib import Graph, Literal, Namespace, RDF, URIRef

PROJECT_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_REGISTRY_PATH = PROJECT_ROOT / "adapters" / "sidaegyeong" / "id_registry.json"
DEFAULT_SHACL_PATH = PROJECT_ROOT / "shacl" / "hso_shapes.ttl"

HSO = Namespace("https://w3id.org/hso/core#")
INST = Namespace("https://w3id.org/hso/resource/")
SH = Namespace("http://www.w3.org/ns/shacl#")

OFFICIAL_ITEM_CATEGORIES: Tuple[str, ...] = (
    "Furniture",
    "Publication",
    "FoodAndUtensil",
    "EverydayItem",
    "Equipment",
    "Vehicle",
    "AbsentObjectSlot",
)

DEFAULT_ID_REGEX = re.compile(r"^[a-z][a-z0-9_]*$")
VALID_PREFIXES: Tuple[str, ...] = ("place_", "item_", "bg_", "infra_", "zone_", "actor_", "src_")
KIND_TO_PREFIX: Dict[str, str] = {
    "place": "place_",
    "building": "place_",
    "item": "item_",
    "object": "item_",
    "bg": "bg_",
    "background": "bg_",
    "infra": "infra_",
    "road": "infra_",
    "waterway": "infra_",
    "bridge": "infra_",
    "track": "infra_",
    "alley": "infra_",
    "zone": "zone_",
    "horizon": "zone_",
    "actor": "actor_",
    "source": "src_",
}
YEAR_SUFFIX_RE = re.compile(r"_(?:1[0-9]{3}|20[0-9]{2})(?:_(?:new|old|orig|v[0-9]+))?$")
MID_YEAR_TOKEN_RE = re.compile(r"_(?:1[0-9]{3}|20[0-9]{2})_")
FORBIDDEN_NESTED_ITEM_RE = re.compile(r"^place_[a-z0-9_]+__item_")


@dataclass
class IdValidationResult:
    valid: bool
    canonical_id: str
    errors: List[str] = field(default_factory=list)


class WorldAdapter:
    """Config-driven Stage 9 output adapter implementing PR #8 common-id-convention."""

    def __init__(self, registry_path: Optional[Path] = None) -> None:
        self.registry_path = Path(registry_path) if registry_path else DEFAULT_REGISTRY_PATH
        self.registry: Dict[str, Any] = {}
        self.id_regex = DEFAULT_ID_REGEX
        self.subpart_delimiter = "__"
        self.reserved_subparts: Tuple[str, ...] = (
            "__body", "__roof", "__signboard", "__collider", "__focus", "__spawn",
        )
        self.allowed_functions: Tuple[str, ...] = (
            "show_info", "open_source", "inspect_object", "change_state",
            "show_process", "compare", "trigger_event",
        )
        self._lookup_by_kind: Dict[str, Dict[str, Dict[str, Any]]] = {
            "place": {},
            "item": {},
            "infra": {},
            "zone": {},
            "actor": {},
        }
        self._base_stem_lookup: Dict[str, Dict[str, Dict[str, Any]]] = {
            "place": {},
            "item": {},
            "infra": {},
            "zone": {},
            "actor": {},
        }
        self._label_lookup: Dict[str, Dict[str, Dict[str, Any]]] = {
            "place": {},
            "item": {},
            "infra": {},
            "zone": {},
            "actor": {},
        }
        if self.registry_path.exists():
            self._load_registry(self.registry_path)

    @staticmethod
    def _normalize_label_key(label: str) -> str:
        s = str(label or "").strip().lower()
        # Strip parenthetical glosses for clean primary-name matching
        s_primary = re.sub(r"\([^)]*\)", "", s)
        s_clean = re.sub(r"[\s·•\-_,./]+", "", s_primary)
        return s_clean

    def _load_registry(self, path: Path) -> None:
        with open(path, "r", encoding="utf-8") as f:
            self.registry = json.load(f)

        meta = self.registry.get("meta", {})
        if meta.get("id_regex"):
            self.id_regex = re.compile(meta["id_regex"])
        if meta.get("subpart_delimiter"):
            self.subpart_delimiter = str(meta["subpart_delimiter"])
        blender = meta.get("blender_rules", {})
        if blender.get("reserved_subpart_suffixes"):
            self.reserved_subparts = tuple(blender["reserved_subpart_suffixes"])
        if self.registry.get("interaction_functions"):
            self.allowed_functions = tuple(self.registry["interaction_functions"])

        section_map = (
            ("places", "place"),
            ("items", "item"),
            ("infra", "infra"),
            ("zones", "zone"),
            ("actors", "actor"),
        )
        for sec_key, kind in section_map:
            for entry in self.registry.get(sec_key, []):
                cid = entry.get("canonical_id", "")
                if not cid:
                    continue
                keys = [cid]
                for alias_field in ("pr5_id", "pr4_id", "team_md_id"):
                    val = entry.get(alias_field)
                    if val and isinstance(val, str):
                        for part in val.split("/"):
                            tok = part.strip()
                            if tok:
                                keys.append(tok)
                pr5_uri = entry.get("pr5_uri")
                if pr5_uri and isinstance(pr5_uri, str):
                    keys.append(pr5_uri)
                    short_u = pr5_uri.rstrip("/").split("/")[-1]
                    if short_u:
                        keys.append(short_u)
                for k in keys:
                    self._lookup_by_kind[kind][k] = entry
                    stem = self._strip_year_and_prefix(k)
                    if stem:
                        self._base_stem_lookup[kind].setdefault(stem, entry)
                lbl_ko = entry.get("label_ko") or entry.get("label")
                if lbl_ko and isinstance(lbl_ko, str):
                    lkey = self._normalize_label_key(lbl_ko)
                    if len(lkey) >= 2:
                        self._label_lookup[kind].setdefault(lkey, entry)

    @staticmethod
    def _strip_year_and_prefix(raw_id: str) -> str:
        s = raw_id.strip().lower()
        for pref in ("place_", "item_", "bg_", "infra_", "zone_", "actor_", "src_", "obj_", "road_", "waterway_", "bridge_", "track_", "horizon_"):
            if s.startswith(pref):
                s = s[len(pref):]
                break
        s = YEAR_SUFFIX_RE.sub("", s)
        return s.strip("_")

    @staticmethod
    def sanitize_slug(raw: str) -> str:
        s = raw.strip().lower()
        s = re.sub(r"[^a-z0-9_]+", "_", s)
        s = re.sub(r"_+", "_", s).strip("_")
        if not s or not s[0].isalpha():
            s = f"e_{s}" if s else "e_unnamed"
        return s

    def validate_id(self, candidate: str, allow_subpart: bool = False) -> IdValidationResult:
        errors: List[str] = []
        if not candidate:
            return IdValidationResult(False, candidate, ["Empty ID"])
        if FORBIDDEN_NESTED_ITEM_RE.match(candidate):
            errors.append("Forbidden nested item naming (place_*__item_*); items must be independent item_<slug> nodes.")
        if "." in candidate:
            errors.append("Dot characters (e.g. Blender .001 suffix) are forbidden.")
        if "-" in candidate:
            errors.append("Hyphens are forbidden; use underscore (_).")
        if any(c.isupper() for c in candidate):
            errors.append("Uppercase letters are forbidden.")
        if any(c.isspace() for c in candidate):
            errors.append("Whitespace is forbidden.")
        if not self.id_regex.match(candidate):
            errors.append(f"Does not match canonical regex {self.id_regex.pattern}.")
        base = candidate.split(self.subpart_delimiter)[0] if allow_subpart else candidate
        if not allow_subpart and self.subpart_delimiter in candidate:
            errors.append(f"Base ID must not contain subpart delimiter '{self.subpart_delimiter}' unless variant/subpart is explicitly enabled.")
        if not base.startswith(VALID_PREFIXES):
            errors.append(f"Base ID '{base}' must start with one of {VALID_PREFIXES}.")
        return IdValidationResult(len(errors) == 0, candidate, errors)

    def resolve_id(
        self,
        internal_id: str,
        kind: str = "place",
        variant: Optional[str] = None,
        label: Optional[str] = None,
    ) -> Tuple[str, Optional[Dict[str, Any]]]:
        """Resolve an internal ontology ID to a PR #8/PR #20 canonical ID + matched registry entry."""
        norm_kind = (
            "place" if kind in ("place", "building") else
            "item" if kind in ("item", "object") else
            "infra" if kind in ("infra", "road", "waterway", "bridge", "track", "alley") else
            "zone" if kind in ("zone", "horizon") else
            "actor" if kind == "actor" else
            kind
        )
        prefix = KIND_TO_PREFIX.get(kind, "place_")
        entry: Optional[Dict[str, Any]] = None

        if norm_kind in self._lookup_by_kind:
            entry = self._lookup_by_kind[norm_kind].get(internal_id)
            if entry is None:
                stem = self._strip_year_and_prefix(internal_id)
                entry = self._base_stem_lookup[norm_kind].get(stem)
            if entry is None and label:
                lkey = self._normalize_label_key(label)
                if len(lkey) >= 2:
                    entry = self._label_lookup[norm_kind].get(lkey)

        if entry is not None:
            canonical = entry["canonical_id"]
        else:
            # Generic year-stripping & prefixing for unmapped / new-era entities
            clean = internal_id.strip().lower()
            if clean.startswith(prefix):
                base_slug = clean[len(prefix):]
            else:
                base_slug = clean
            if norm_kind == "place":
                base_slug = YEAR_SUFFIX_RE.sub("", base_slug)
                base_slug = MID_YEAR_TOKEN_RE.sub("_", base_slug)
            if norm_kind == "item" and base_slug.startswith("obj_"):
                base_slug = base_slug[4:]
            canonical = f"{prefix}{self.sanitize_slug(base_slug)}"

        if variant:
            v_slug = re.sub(r"[^a-z0-9_]+", "_", variant.strip().lower()).strip("_")
            if v_slug:
                canonical = f"{canonical}{self.subpart_delimiter}{v_slug}"
        return canonical, entry

    @staticmethod
    def local_to_threejs(local_x: float, local_y: float, elevation_y: float = 0.0) -> Dict[str, float]:
        """Convert local metric (x=East+, y=North+) -> Three.js (+X=East, +Y=Up, +Z=South)."""
        return {
            "x": round(float(local_x), 3),
            "y": round(float(elevation_y), 3),
            "z": round(-float(local_y), 3),
        }

    @staticmethod
    def local_to_blender(local_x: float, local_y: float, elevation_z: float = 0.0) -> Dict[str, float]:
        """Convert local metric (x=East+, y=North+) -> Blender (+X=East, +Y=North, +Z=Up)."""
        return {
            "x": round(float(local_x), 3),
            "y": round(float(local_y), 3),
            "z": round(float(elevation_z), 3),
        }

    def build_glb_node_tree(
        self,
        canonical_id: str,
        part_suffixes: Sequence[str] = ("__body", "__roof", "__signboard"),
        child_item_ids: Sequence[str] = (),
    ) -> Dict[str, Any]:
        """Construct a PR #8-compliant GLB node hierarchy for a building/place."""
        base_id = canonical_id.split(self.subpart_delimiter)[0]
        subparts = []
        for suf in part_suffixes:
            clean_suf = suf if suf.startswith(self.subpart_delimiter) else f"{self.subpart_delimiter}{suf}"
            subparts.append(f"{base_id}{clean_suf}")

        independent_items = []
        for item_id in child_item_ids:
            chk = self.validate_id(item_id, allow_subpart=False)
            if not chk.valid or not item_id.startswith("item_"):
                raise ValueError(f"Invalid child item ID '{item_id}': {chk.errors}")
            independent_items.append({
                "node_name": item_id,
                "glb_file": f"{item_id}.glb",
            })

        return {
            "root_node": canonical_id,
            "glb_file": f"{base_id}.glb",
            "subpart_nodes": subparts,
            "child_items": independent_items,
            "export_rules": self.registry.get("meta", {}).get("blender_rules", {}),
        }

    def validate_interaction_functions(self, func_types: Sequence[str]) -> Tuple[bool, List[str]]:
        invalid = [f for f in func_types if f not in self.allowed_functions]
        return (len(invalid) == 0, invalid)

    def _ensure_unique_id(self, candidate: str, seen: Set[str]) -> str:
        if candidate not in seen:
            seen.add(candidate)
            return candidate
        idx = 2
        while f"{candidate}_{idx}" in seen:
            idx += 1
        uniq = f"{candidate}_{idx}"
        seen.add(uniq)
        return uniq

    def _validate_export_shacl(
        self,
        export_pairs: Sequence[Tuple[str, str, Optional[str]]],
    ) -> Tuple[bool, List[str]]:
        """Lightweight Stage 9 W3C SHACL check of CanonicalExportIdShape & GlbAssetNameShape."""
        if not DEFAULT_SHACL_PATH.is_file() or not export_pairs:
            return True, []
        g = Graph()
        g.bind("hso", HSO)
        g.bind("inst", INST)
        for idx, (uri_str, cid, glb_file) in enumerate(export_pairs):
            node = URIRef(uri_str) if uri_str.startswith("http") else INST[f"export/{idx}_{cid}"]
            g.add((node, HSO.canonicalExportId, Literal(cid)))
            if glb_file:
                g.add((node, HSO.glbAssetName, Literal(glb_file)))

        shapes_g = Graph()
        shapes_g.parse(str(DEFAULT_SHACL_PATH), format="turtle")
        # Extract ONLY the export ID & GLB shapes for fast deterministic Stage 9 validation
        sub_shapes = Graph()
        for prefix, ns in shapes_g.namespaces():
            sub_shapes.bind(prefix, ns)
        for target_shape in (HSO.CanonicalExportIdShape, HSO.GlbAssetNameShape):
            for s, p, o in shapes_g.triples((target_shape, None, None)):
                sub_shapes.add((s, p, o))
                if not isinstance(o, Literal):
                    for s2, p2, o2 in shapes_g.triples((o, None, None)):
                        sub_shapes.add((s2, p2, o2))

        conforms, res_g, _ = shacl_validate(
            g,
            shacl_graph=sub_shapes,
            inference="none",
            abort_on_first=False,
        )
        errs: List[str] = []
        if not conforms:
            for r in res_g.subjects(RDF.type, SH.ValidationResult):
                focus = str(res_g.value(r, SH.focusNode) or "")
                msg = str(res_g.value(r, SH.resultMessage) or "SHACL Export ID violation")
                errs.append(f"[SHACL Export] {focus}: {msg}")
        return bool(conforms), errs

    def adapt_entities(
        self,
        buildings: Sequence[Dict[str, Any]] = (),
        objects: Sequence[Dict[str, Any]] = (),
        excluded_objects: Sequence[Dict[str, Any]] = (),
        background_infill: Sequence[Dict[str, Any]] = (),
        infra: Sequence[Dict[str, Any]] = (),
        zones: Sequence[Dict[str, Any]] = (),
        actors: Sequence[Dict[str, Any]] = (),
        background_ranges_override: Optional[List[Dict[str, Any]]] = None,
    ) -> Dict[str, Any]:
        """Adapt Stage 9 blueprint collections into a PR #20 `sidaegyeong-id-registry-1.1` world handoff."""
        out_places: List[Dict[str, Any]] = []
        out_items: List[Dict[str, Any]] = []
        out_excluded_items: List[Dict[str, Any]] = []
        out_bg: List[Dict[str, Any]] = []
        out_infra: List[Dict[str, Any]] = []
        out_zones: List[Dict[str, Any]] = []
        out_actors: List[Dict[str, Any]] = []
        validation_errors: List[str] = []
        export_shacl_pairs: List[Tuple[str, str, Optional[str]]] = []

        place_id_map: Dict[str, str] = {}
        seen_place_ids: Set[str] = set()
        seen_item_ids: Set[str] = set()
        seen_bg_ids: Set[str] = set()
        seen_infra_ids: Set[str] = set()
        seen_zone_ids: Set[str] = set()
        seen_actor_ids: Set[str] = set()

        for b in buildings:
            internal_id = str(b.get("id", ""))
            raw_cid, entry = self.resolve_id(
                internal_id,
                kind="place",
                variant=b.get("variant"),
                label=b.get("label"),
            )
            cid = self._ensure_unique_id(raw_cid, seen_place_ids)
            chk = self.validate_id(cid, allow_subpart=bool(b.get("variant")))
            if not chk.valid:
                validation_errors.append(f"{internal_id} -> {cid}: {chk.errors}")
            place_id_map[internal_id] = cid
            lx, ly = float(b.get("local_x", 0.0)), float(b.get("local_y", 0.0))
            parts = b.get("part_suffixes") or ("__body", "__roof", "__signboard")
            era_var = (
                entry.get("default_era_variant") if entry and entry.get("default_era_variant")
                else b.get("default_era_variant")
            )
            glb_file = (
                entry.get("glb_file") if entry and entry.get("glb_file")
                else (f"{cid}__v_{era_var}.glb" if era_var else f"{cid}.glb")
            )
            export_shacl_pairs.append((str(b.get("uri") or ""), cid, glb_file))
            glb_tree = self.build_glb_node_tree(cid, part_suffixes=parts)
            glb_tree["glb_file"] = glb_file
            out_places.append({
                "canonical_id": cid,
                "internal_id": internal_id,
                "label_ko": b.get("label", ""),
                "label": b.get("label", ""),
                "category": (entry.get("category") if entry and entry.get("category") else b.get("category", "commercial")),
                "spatial_tier": b.get("spatial_tier", "tier_1_enterable" if b.get("enterable") else "tier_2_exterior_interactive"),
                "interactive": bool(b.get("interactive", True)),
                "enterable": bool(b.get("enterable", entry.get("enterable", False) if entry else False)),
                "default_era_variant": era_var,
                "glb_file": glb_file,
                "pr5_uri": str(b.get("uri") or (entry.get("pr5_uri") if entry else "")),
                "mapping_status": (entry.get("mapping_status", "pending_review") if entry else "pending_review"),
                "day_evening_states": b.get("day_evening_states", {}),
                "position_threejs": self.local_to_threejs(lx, ly),
                "position_blender": self.local_to_blender(lx, ly),
                "dimensions_m": {
                    "width": float(b.get("width_m", 0.0)),
                    "depth": float(b.get("depth_m", 0.0)),
                    "height": float(b.get("height_m", 0.0)),
                },
                "orientation_deg": float(b.get("orientation_deg", 0.0)),
                "glb": glb_tree,
                "registry_matched": entry is not None,
            })

        for bg in background_infill:
            internal_id = str(bg.get("id", ""))
            raw_cid, entry = self.resolve_id(internal_id, kind="bg")
            cid = self._ensure_unique_id(raw_cid, seen_bg_ids)
            chk = self.validate_id(cid, allow_subpart=False)
            if not chk.valid:
                validation_errors.append(f"{internal_id} -> {cid}: {chk.errors}")
            lx, ly = float(bg.get("local_x", 0.0)), float(bg.get("local_y", 0.0))
            glb_file = f"{cid}.glb"
            export_shacl_pairs.append((str(bg.get("uri") or ""), cid, glb_file))
            out_bg.append({
                "canonical_id": cid,
                "internal_id": internal_id,
                "label_ko": bg.get("label", ""),
                "category": bg.get("category", "background_infill"),
                "interactive": False,
                "enterable": False,
                "glb_file": glb_file,
                "position_threejs": self.local_to_threejs(lx, ly),
                "position_blender": self.local_to_blender(lx, ly),
                "dimensions_m": {
                    "width": float(bg.get("width_m", 0.0)),
                    "depth": float(bg.get("depth_m", 0.0)),
                    "height": float(bg.get("height_m", 0.0)),
                },
                "orientation_deg": float(bg.get("orientation_deg", 0.0)),
            })

        item_cat_counts: Dict[str, int] = {}
        item_scope_counts: Dict[str, int] = {}
        for obj in objects:
            internal_id = str(obj.get("id", ""))
            raw_cid, entry = self.resolve_id(internal_id, kind="item", label=obj.get("label"))
            cid = self._ensure_unique_id(raw_cid, seen_item_ids)
            chk = self.validate_id(cid, allow_subpart=False)
            if not chk.valid:
                validation_errors.append(f"{internal_id} -> {cid}: {chk.errors}")

            scope = str(obj.get("placement_scope") or ("public_street" if obj.get("building_id") is None else "interior"))
            parent_internal = obj.get("building_id")
            if scope == "public_street" or parent_internal is None:
                parent_place_id: Optional[str] = None
            else:
                parent_str = str(parent_internal)
                parent_place_id = place_id_map.get(parent_str)
                if not parent_place_id and parent_str:
                    parent_place_id, _ = self.resolve_id(parent_str, kind="place")

            category = str(obj.get("category") or (entry.get("category") if entry else "EverydayItem"))
            if category not in OFFICIAL_ITEM_CATEGORIES:
                validation_errors.append(f"{cid}: invalid HSO item category '{category}'")

            funcs = list(obj.get("interaction_functions", []))
            ok_fn, bad_fn = self.validate_interaction_functions(funcs)
            if not ok_fn:
                validation_errors.append(f"{cid}: unknown interaction_functions {bad_fn}")

            glb_file = f"{cid}.glb"
            export_shacl_pairs.append((str(obj.get("uri") or ""), cid, glb_file))
            item_cat_counts[category] = item_cat_counts.get(category, 0) + 1
            item_scope_counts[scope] = item_scope_counts.get(scope, 0) + 1

            # Respect obj_to_item_policy: never auto-confirm by prefix replacement; keep pending_review unless confirmed in registry
            mapping_status = (
                entry.get("mapping_status", "pending_review")
                if entry is not None
                else "pending_review"
            )
            out_items.append({
                "canonical_id": cid,
                "internal_id": internal_id,
                "place_id": parent_place_id,
                "interior_space_id": obj.get("interior_space_id"),
                "placement_scope": scope,
                "local_pos_m": obj.get("local_pos_m"),
                "size_m": obj.get("size_m"),
                "rot_deg": obj.get("rot_deg"),
                "placement_surface": obj.get("placement_surface"),
                "label_ko": obj.get("label", ""),
                "label": obj.get("label", ""),
                "category": category,
                "pr5_id": internal_id,
                "pr5_uri": str(obj.get("uri") or (entry.get("pr5_uri") if entry else "")),
                "team_md_id": entry.get("team_md_id") if entry else None,
                "mapping_status": mapping_status,
                "evidence_tier": str(obj.get("evidence_tier") or (entry.get("evidence_tier") if entry else "curated_or_estimated")),
                "era_note": obj.get("era_note") or (entry.get("era_note") if entry else None),
                "synthesis_origin": obj.get("synthesis_origin", "kg_direct"),
                "glb_file": glb_file,
                "state_spec": obj.get("state", {}),
                "day_evening_transitions": obj.get("day_evening_transitions", {}),
                "interaction_functions": funcs,
                "registry_matched": entry is not None,
            })

        seen_excl_ids: Set[str] = set()
        for ex in excluded_objects:
            internal_id = str(ex.get("id", ""))
            raw_cid, entry = self.resolve_id(internal_id, kind="item")
            cid = self._ensure_unique_id(raw_cid, seen_excl_ids)
            out_excluded_items.append({
                "canonical_id": cid,
                "internal_id": internal_id,
                "place_id": None,
                "label_ko": ex.get("label", ""),
                "category": ex.get("category", "Publication"),
                "pr5_id": internal_id,
                "pr5_uri": ex.get("uri", ""),
                "mapping_status": "pending_review",
                "evidence_tier": "verified_primary",
                "era_note": ex.get("reason", "시간 구간 불일치 자동 배제"),
                "valid_from": ex.get("valid_from", ""),
                "valid_to": ex.get("valid_to", ""),
                "registry_matched": entry is not None,
            })

        for inf in infra:
            internal_id = str(inf.get("id", ""))
            raw_cid, entry = self.resolve_id(internal_id, kind="infra", label=inf.get("label"))
            cid = self._ensure_unique_id(raw_cid, seen_infra_ids)
            chk = self.validate_id(cid, allow_subpart=False)
            if not chk.valid:
                validation_errors.append(f"{internal_id} -> {cid}: {chk.errors}")
            export_shacl_pairs.append((str(inf.get("uri") or ""), cid, None))
            lx, ly = float(inf.get("local_x", 0.0)), float(inf.get("local_y", 0.0))
            out_infra.append({
                "canonical_id": cid,
                "internal_id": internal_id,
                "label_ko": inf.get("label", ""),
                "label": inf.get("label", ""),
                "kind": inf.get("kind", ""),
                "pr5_uri": str(inf.get("uri") or (entry.get("pr5_uri") if entry else "")),
                "position_threejs": self.local_to_threejs(lx, ly),
                "position_blender": self.local_to_blender(lx, ly),
                "registry_matched": entry is not None,
            })

        for z in zones:
            internal_id = str(z.get("id", ""))
            raw_cid, entry = self.resolve_id(internal_id, kind="zone", label=z.get("label"))
            cid = self._ensure_unique_id(raw_cid, seen_zone_ids)
            chk = self.validate_id(cid, allow_subpart=False)
            if not chk.valid:
                validation_errors.append(f"{internal_id} -> {cid}: {chk.errors}")
            export_shacl_pairs.append((str(z.get("uri") or ""), cid, None))
            lx, ly = float(z.get("local_x", 0.0)), float(z.get("local_y", 0.0))
            out_zones.append({
                "canonical_id": cid,
                "internal_id": internal_id,
                "label_ko": z.get("label", ""),
                "label": z.get("label", ""),
                "pr5_uri": str(z.get("uri") or (entry.get("pr5_uri") if entry else "")),
                "position_threejs": self.local_to_threejs(lx, ly),
                "registry_matched": entry is not None,
            })

        for act in actors:
            internal_id = str(act.get("id", ""))
            raw_cid, entry = self.resolve_id(internal_id, kind="actor", label=act.get("label"))
            cid = self._ensure_unique_id(raw_cid, seen_actor_ids)
            chk = self.validate_id(cid, allow_subpart=False)
            if not chk.valid:
                validation_errors.append(f"{internal_id} -> {cid}: {chk.errors}")
            export_shacl_pairs.append((str(act.get("uri") or ""), cid, None))
            out_actors.append({
                "canonical_id": cid,
                "internal_id": internal_id,
                "label_ko": act.get("label", ""),
                "label": act.get("label", ""),
                "kind": act.get("kind", ""),
                "roles": act.get("roles", []),
                "pr5_uri": str(act.get("uri") or (entry.get("pr5_uri") if entry else "")),
                "registry_matched": entry is not None,
            })

        shacl_ok, shacl_errs = self._validate_export_shacl(export_shacl_pairs)
        validation_errors.extend(shacl_errs)

        return {
            "schema_version": self.registry.get("meta", {}).get("schema_version", "sidaegyeong-id-registry-1.1"),
            "coordinate_system": {
                "threejs": "+X=East, +Y=Up, +Z=South (1 unit = 1m)",
                "blender": "+X=East, +Y=North, +Z=Up (glTF +Y Up -> Three.js)",
            },
            "summary": {
                "places_count": len(out_places),
                "tier_1_enterable_count": sum(1 for p in out_places if p["enterable"]),
                "tier_2_exterior_interactive_count": sum(1 for p in out_places if not p["enterable"] and p["interactive"]),
                "background_infill_count": len(out_bg),
                "items_count": len(out_items),
                "public_street_items_count": sum(1 for i in out_items if i["place_id"] is None),
                "excluded_items_count": len(out_excluded_items),
                "item_category_counts": item_cat_counts,
                "item_scope_counts": item_scope_counts,
                "infra_count": len(out_infra),
                "zones_count": len(out_zones),
                "actors_count": len(out_actors),
            },
            "places": out_places,
            "items": out_items,
            "excluded_items": out_excluded_items,
            "background_infill": out_bg,
            "background_ranges": (
                background_ranges_override
                if background_ranges_override
                else self.registry.get("background_ranges", [])
            ),
            "infra": out_infra,
            "zones": out_zones,
            "actors": out_actors,
            "interaction_functions": list(self.allowed_functions),
            "validation": {
                "passed": len(validation_errors) == 0,
                "shacl_export_conforms": shacl_ok,
                "error_count": len(validation_errors),
                "errors": validation_errors,
            },
        }
