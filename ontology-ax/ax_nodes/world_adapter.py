"""Stage 9 World Adapter (PR #8 Common ID Convention & Blender/Three.js GLB Handoff).

Strictly config-driven and 100% domain-agnostic (zero hardcoded place/item/era constants):
- Loads external `id_registry.json` (synced from `fist-sidaegyeong/sidaegyeong` PR #8)
  ONLY at Stage 9 output translation time (never fed back into Stages 1–7 reasoning!).
- Translates internal ontology IDs into team canonical IDs (`^[a-z][a-z0-9_]*$`) across the
  7 standard prefixes: `place_`, `item_`, `bg_`, `infra_`, `zone_`, `actor_`, `src_`.
- Applies year/version stripping and optional `__<variant>` suffixing per PR #8 Section 1.3.
- Converts local metric tangent-plane coordinates (x=East+, y=North+) into:
  * Blender axes: `+X=East, +Y=North, +Z=Up` (1 unit = 1 meter)
  * Three.js axes (glTF +Y Up): `+X=East, +Y=Up, +Z=South` (`z = -local_y`)
- Emits PR #8-compliant GLB asset filenames (`<canonical_id>.glb`) and `__`-delimited subpart
  hierarchies (`__body`, `__roof`, `__signboard`, `__collider`, `__focus`, `__spawn`) with
  independent `item_<slug>` children (strictly disallowing `place_*__item_*` nesting).
"""
from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Tuple

PROJECT_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_REGISTRY_PATH = PROJECT_ROOT / "adapters" / "sidaegyeong" / "id_registry.json"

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
YEAR_SUFFIX_RE = re.compile(r"_(?:1[0-9]{3}|20[0-9]{2})(?:_[a-z0-9]+)?$")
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
        if self.registry_path.exists():
            self._load_registry(self.registry_path)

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
                for k in keys:
                    self._lookup_by_kind[kind][k] = entry
                    stem = self._strip_year_and_prefix(k)
                    if stem:
                        self._base_stem_lookup[kind].setdefault(stem, entry)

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
    ) -> Tuple[str, Optional[Dict[str, Any]]]:
        """Resolve an internal ontology ID to a PR #8 canonical ID + matched registry entry."""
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

    def adapt_entities(
        self,
        buildings: Sequence[Dict[str, Any]] = (),
        objects: Sequence[Dict[str, Any]] = (),
        infra: Sequence[Dict[str, Any]] = (),
        zones: Sequence[Dict[str, Any]] = (),
        actors: Sequence[Dict[str, Any]] = (),
    ) -> Dict[str, Any]:
        """Adapt Stage 9 blueprint collections into a PR #8-compliant world handoff payload."""
        out_places: List[Dict[str, Any]] = []
        out_items: List[Dict[str, Any]] = []
        out_infra: List[Dict[str, Any]] = []
        out_zones: List[Dict[str, Any]] = []
        out_actors: List[Dict[str, Any]] = []
        validation_errors: List[str] = []

        place_id_map: Dict[str, str] = {}

        for b in buildings:
            internal_id = str(b.get("id", ""))
            cid, entry = self.resolve_id(internal_id, kind="place", variant=b.get("variant"))
            chk = self.validate_id(cid, allow_subpart=bool(b.get("variant")))
            if not chk.valid:
                validation_errors.append(f"{internal_id} -> {cid}: {chk.errors}")
            place_id_map[internal_id] = cid
            lx, ly = float(b.get("local_x", 0.0)), float(b.get("local_y", 0.0))
            parts = b.get("part_suffixes") or ("__body", "__roof", "__signboard")
            out_places.append({
                "canonical_id": cid,
                "internal_id": internal_id,
                "label": b.get("label", ""),
                "enterable": bool(b.get("enterable", entry.get("enterable", False) if entry else False)),
                "position_threejs": self.local_to_threejs(lx, ly),
                "position_blender": self.local_to_blender(lx, ly),
                "dimensions_m": {
                    "width": float(b.get("width_m", 0.0)),
                    "depth": float(b.get("depth_m", 0.0)),
                    "height": float(b.get("height_m", 0.0)),
                },
                "orientation_deg": float(b.get("orientation_deg", 0.0)),
                "glb": self.build_glb_node_tree(cid, part_suffixes=parts),
                "registry_matched": entry is not None,
            })

        for obj in objects:
            internal_id = str(obj.get("id", ""))
            cid, entry = self.resolve_id(internal_id, kind="item")
            chk = self.validate_id(cid, allow_subpart=False)
            if not chk.valid:
                validation_errors.append(f"{internal_id} -> {cid}: {chk.errors}")
            parent_internal = str(obj.get("building_id", ""))
            parent_place_id = place_id_map.get(parent_internal)
            if not parent_place_id and parent_internal:
                parent_place_id, _ = self.resolve_id(parent_internal, kind="place")
            funcs = list(obj.get("interaction_functions", []))
            ok_fn, bad_fn = self.validate_interaction_functions(funcs)
            if not ok_fn:
                validation_errors.append(f"{cid}: unknown interaction_functions {bad_fn}")
            out_items.append({
                "canonical_id": cid,
                "internal_id": internal_id,
                "place_id": parent_place_id,
                "interior_space_id": obj.get("interior_space_id"),
                "label": obj.get("label", ""),
                "glb_file": f"{cid}.glb",
                "interaction_functions": funcs,
                "registry_matched": entry is not None,
            })

        for inf in infra:
            internal_id = str(inf.get("id", ""))
            cid, entry = self.resolve_id(internal_id, kind="infra")
            chk = self.validate_id(cid, allow_subpart=False)
            if not chk.valid:
                validation_errors.append(f"{internal_id} -> {cid}: {chk.errors}")
            lx, ly = float(inf.get("local_x", 0.0)), float(inf.get("local_y", 0.0))
            out_infra.append({
                "canonical_id": cid,
                "internal_id": internal_id,
                "label": inf.get("label", ""),
                "position_threejs": self.local_to_threejs(lx, ly),
                "position_blender": self.local_to_blender(lx, ly),
                "registry_matched": entry is not None,
            })

        for z in zones:
            internal_id = str(z.get("id", ""))
            cid, entry = self.resolve_id(internal_id, kind="zone")
            chk = self.validate_id(cid, allow_subpart=False)
            if not chk.valid:
                validation_errors.append(f"{internal_id} -> {cid}: {chk.errors}")
            lx, ly = float(z.get("local_x", 0.0)), float(z.get("local_y", 0.0))
            out_zones.append({
                "canonical_id": cid,
                "internal_id": internal_id,
                "label": z.get("label", ""),
                "position_threejs": self.local_to_threejs(lx, ly),
                "registry_matched": entry is not None,
            })

        for act in actors:
            internal_id = str(act.get("id", ""))
            cid, entry = self.resolve_id(internal_id, kind="actor")
            chk = self.validate_id(cid, allow_subpart=False)
            if not chk.valid:
                validation_errors.append(f"{internal_id} -> {cid}: {chk.errors}")
            out_actors.append({
                "canonical_id": cid,
                "internal_id": internal_id,
                "label": act.get("label", ""),
                "registry_matched": entry is not None,
            })

        return {
            "schema_version": self.registry.get("meta", {}).get("schema_version", "sidaegyeong-id-registry-1.0"),
            "coordinate_system": {
                "threejs": "+X=East, +Y=Up, +Z=South (1 unit = 1m)",
                "blender": "+X=East, +Y=North, +Z=Up (glTF +Y Up -> Three.js)",
            },
            "places": out_places,
            "items": out_items,
            "infra": out_infra,
            "zones": out_zones,
            "actors": out_actors,
            "validation": {
                "passed": len(validation_errors) == 0,
                "error_count": len(validation_errors),
                "errors": validation_errors,
            },
        }
