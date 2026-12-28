"""Live Gemini API Provider (default: gemini-4-hydrogen) for HSO-AX API Stages.

Security & Architecture Principles:
- 100% domain-constant-free (zero hardcoded place names, eras, or business types).
- API key is read ONLY from environment variables (`GEMINI_API_KEY` or `GOOGLE_API_KEY`)
  or a local gitignored `.env` file, and transmitted via the `x-goog-api-key` HTTP header
  (never in query strings, never logged or returned in API responses).
- Uses Python stdlib `urllib.request` so it runs cleanly with zero extra dependencies
  against Google's official Gemini REST API (`v1beta/models/{model}:generateContent`).
- Grounded Hybrid Refinement: operates over the deterministic Fact KG baseline, merging
  ONLY safe semantic/rationale enrichments while keeping map-grounded coordinates, URIs,
  epistemic disclosure badges, ObjectState sets, and publish_ok/PII gates strictly intact
  for downstream Stage 8 W3C SHACL verification.
"""
from __future__ import annotations

import copy
import json
import os
import re
import socket
import ssl
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple

PROJECT_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_GEMINI_MODEL = "gemini-4-hydrogen"
DEFAULT_GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta"
DEFAULT_TIMEOUT_SECONDS = 90.0

TransportFn = Callable[[str, Dict[str, str], Optional[bytes], float], Tuple[int, bytes]]


class GeminiProviderError(RuntimeError):
    """Structured error raised when live Gemini execution fails."""

    def __init__(self, code: str, message: str, http_status: Optional[int] = None) -> None:
        super().__init__(message)
        self.code = code
        self.http_status = http_status


def _parse_dotenv(path: Path) -> Dict[str, str]:
    parsed: Dict[str, str] = {}
    if not path.is_file():
        return parsed
    for raw_line in path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#"):
            continue
        if line.startswith("export "):
            line = line[len("export ") :].strip()
        if "=" not in line:
            continue
        key, val = line.split("=", 1)
        key = key.strip()
        val = val.strip()
        if len(val) >= 2 and ((val[0] == '"' and val[-1] == '"') or (val[0] == "'" and val[-1] == "'")):
            val = val[1:-1]
        if key:
            parsed[key] = val
    return parsed


def load_local_env(env_file: Optional[Path] = None) -> Tuple[Dict[str, str], Optional[Path]]:
    """Load key-value pairs from a local .env file without mutating existing os.environ keys."""
    candidates: List[Path] = []
    if env_file is not None:
        candidates.append(Path(env_file))
    else:
        candidates.extend([PROJECT_ROOT / ".env", PROJECT_ROOT.parent / ".env"])

    for cand in candidates:
        if cand.is_file():
            return _parse_dotenv(cand), cand
    return {}, None


def mask_api_key(key: Optional[str]) -> Optional[str]:
    if not key:
        return None
    clean = key.strip()
    if len(clean) < 10:
        return "***"
    return f"{clean[:4]}...{clean[-4:]}"


def _build_ssl_context() -> ssl.SSLContext:
    """Build an HTTPS SSLContext preferring certifi CA bundle (macOS Python venv safe)."""
    try:
        import certifi  # type: ignore

        ca_path = certifi.where()
        if ca_path and Path(ca_path).is_file():
            return ssl.create_default_context(cafile=ca_path)
    except Exception:
        pass
    for sys_ca in ("/etc/ssl/cert.pem", "/etc/ssl/certs/ca-certificates.crt"):
        if Path(sys_ca).is_file():
            return ssl.create_default_context(cafile=sys_ca)
    return ssl.create_default_context()


def _default_transport(
    url: str,
    headers: Dict[str, str],
    body: Optional[bytes],
    timeout_s: float,
) -> Tuple[int, bytes]:
    req = urllib.request.Request(
        url=url,
        data=body,
        headers=headers,
        method="POST" if body is not None else "GET",
    )
    ssl_ctx = _build_ssl_context() if url.lower().startswith("https://") else None
    try:
        with urllib.request.urlopen(req, timeout=timeout_s, context=ssl_ctx) as resp:
            return int(resp.status), resp.read()
    except urllib.error.HTTPError as exc:
        err_body = exc.read() if hasattr(exc, "read") else b""
        return int(exc.code), err_body
    except urllib.error.URLError as exc:
        raise GeminiProviderError("network_error", f"Gemini API network error: {exc.reason}") from exc
    except (TimeoutError, socket.timeout) as exc:
        raise GeminiProviderError("timeout", f"Gemini API request timed out after {timeout_s}s") from exc


def _extract_json_from_text(text: str) -> Any:
    stripped = text.strip()
    if stripped.startswith("```"):
        stripped = re.sub(r"^```(?:json)?\s*", "", stripped, flags=re.IGNORECASE)
        stripped = re.sub(r"\s*```$", "", stripped)
    return json.loads(stripped)


class GeminiLiveProvider:
    """Official Gemini REST API client (default model: gemini-4-hydrogen)."""

    def __init__(
        self,
        api_key: Optional[str] = None,
        model: Optional[str] = None,
        api_base: Optional[str] = None,
        timeout_s: float = DEFAULT_TIMEOUT_SECONDS,
        temperature: float = 0.2,
        transport_fn: Optional[TransportFn] = None,
        env_file: Optional[Path] = None,
    ) -> None:
        self._explicit_api_key = api_key
        self._explicit_model = model
        self._explicit_api_base = api_base
        self._timeout_s = float(timeout_s)
        self._temperature = float(temperature)
        self._transport_fn: TransportFn = transport_fn or _default_transport
        self._env_file = env_file

    def _resolve_config(self) -> Dict[str, Any]:
        dotenv_vals, dotenv_path = load_local_env(self._env_file)

        key_source = "unset"
        key_val: Optional[str] = None
        if self._explicit_api_key and self._explicit_api_key.strip():
            key_val = self._explicit_api_key.strip()
            key_source = "explicit"
        else:
            for env_name in ("GEMINI_API_KEY", "GOOGLE_API_KEY"):
                val = os.environ.get(env_name, "").strip()
                if val:
                    key_val = val
                    key_source = f"env:{env_name}"
                    break
            if key_val is None:
                for env_name in ("GEMINI_API_KEY", "GOOGLE_API_KEY"):
                    val = dotenv_vals.get(env_name, "").strip()
                    if val:
                        key_val = val
                        key_source = f"dotenv:{env_name}"
                        break

        model_val = (
            (self._explicit_model or "").strip()
            or os.environ.get("GEMINI_MODEL", "").strip()
            or dotenv_vals.get("GEMINI_MODEL", "").strip()
            or DEFAULT_GEMINI_MODEL
        )
        api_base = (
            (self._explicit_api_base or "").strip()
            or os.environ.get("GEMINI_API_BASE", "").strip()
            or dotenv_vals.get("GEMINI_API_BASE", "").strip()
            or DEFAULT_GEMINI_API_BASE
        ).rstrip("/")
        default_backend = (
            os.environ.get("HSO_DEFAULT_LLM_BACKEND", "").strip()
            or dotenv_vals.get("HSO_DEFAULT_LLM_BACKEND", "").strip()
            or "virtual_llm"
        )
        return {
            "api_key": key_val,
            "key_source": key_source,
            "model": model_val,
            "api_base": api_base,
            "default_llm_backend": default_backend,
            "dotenv_path": str(dotenv_path) if dotenv_path else None,
        }

    @property
    def is_configured(self) -> bool:
        return bool(self._resolve_config()["api_key"])

    @property
    def default_model(self) -> str:
        return str(self._resolve_config()["model"])

    def status(self) -> Dict[str, Any]:
        cfg = self._resolve_config()
        return {
            "provider": "gemini",
            "configured": bool(cfg["api_key"]),
            "model": cfg["model"],
            "api_base": cfg["api_base"],
            "key_source": cfg["key_source"],
            "key_preview": mask_api_key(cfg["api_key"]),
            "default_llm_backend": cfg["default_llm_backend"],
            "dotenv_loaded": cfg["dotenv_path"] is not None,
        }

    def generate_json(
        self,
        *,
        system_instruction: str,
        user_payload: Dict[str, Any],
        model: Optional[str] = None,
        temperature: Optional[float] = None,
    ) -> Dict[str, Any]:
        cfg = self._resolve_config()
        api_key = cfg["api_key"]
        if not api_key:
            raise GeminiProviderError(
                "missing_api_key",
                "GEMINI_API_KEY is not configured in environment or local .env file.",
            )

        target_model = (model or "").strip() or cfg["model"]
        url = f"{cfg['api_base']}/models/{target_model}:generateContent"
        headers = {
            "Content-Type": "application/json",
            "x-goog-api-key": api_key,
        }
        request_body = {
            "system_instruction": {
                "parts": [{"text": system_instruction}],
            },
            "contents": [
                {
                    "role": "user",
                    "parts": [{"text": json.dumps(user_payload, ensure_ascii=False, default=str)}],
                }
            ],
            "generationConfig": {
                "temperature": self._temperature if temperature is None else float(temperature),
                "responseMimeType": "application/json",
            },
        }
        raw_req = json.dumps(request_body, ensure_ascii=False).encode("utf-8")

        t0 = time.perf_counter()
        status_code, raw_resp = self._transport_fn(url, headers, raw_req, self._timeout_s)
        latency_ms = round((time.perf_counter() - t0) * 1000.0, 2)

        if status_code >= 400:
            err_msg = f"HTTP {status_code}"
            try:
                err_json = json.loads(raw_resp.decode("utf-8", errors="replace"))
                err_msg = err_json.get("error", {}).get("message", err_msg)
            except Exception:
                snippet = raw_resp.decode("utf-8", errors="replace")[:200]
                if snippet:
                    err_msg = f"{err_msg}: {snippet}"
            raise GeminiProviderError("http_error", f"Gemini API error ({target_model}): {err_msg}", http_status=status_code)

        try:
            resp_json = json.loads(raw_resp.decode("utf-8"))
        except Exception as exc:
            raise GeminiProviderError("invalid_json", f"Non-JSON response from Gemini API: {exc}") from exc

        candidates = resp_json.get("candidates") or []
        if not candidates:
            raise GeminiProviderError("empty_response", f"Gemini API returned no candidates for model '{target_model}'.")

        parts = (candidates[0].get("content") or {}).get("parts") or []
        text_chunks = [p.get("text", "") for p in parts if isinstance(p, dict) and p.get("text")]
        if not text_chunks:
            raise GeminiProviderError("empty_response", f"Gemini API candidate contained no text parts for '{target_model}'.")

        combined_text = "\n".join(text_chunks)
        try:
            parsed = _extract_json_from_text(combined_text)
        except Exception as exc:
            raise GeminiProviderError("invalid_json", f"Gemini output was not valid JSON: {exc}") from exc

        return {
            "data": parsed,
            "model": target_model,
            "latency_ms": latency_ms,
            "usage": resp_json.get("usageMetadata") or {},
        }

    def list_models(self) -> List[str]:
        cfg = self._resolve_config()
        api_key = cfg["api_key"]
        if not api_key:
            raise GeminiProviderError(
                "missing_api_key",
                "GEMINI_API_KEY is not configured in environment or local .env file.",
            )
        url = f"{cfg['api_base']}/models"
        headers = {"x-goog-api-key": api_key}
        status_code, raw_resp = self._transport_fn(url, headers, None, self._timeout_s)
        if status_code >= 400:
            raise GeminiProviderError("http_error", f"Gemini list models failed with HTTP {status_code}", http_status=status_code)
        payload = json.loads(raw_resp.decode("utf-8"))
        return [
            str(m.get("name", "")).removeprefix("models/")
            for m in payload.get("models", [])
            if m.get("name")
        ]

    def ping(self, model: Optional[str] = None) -> Dict[str, Any]:
        res = self.generate_json(
            system_instruction="Return a compact JSON object verifying connectivity.",
            user_payload={"task": "Reply with JSON {\"ok\": true, \"status\": \"ready\"}."},
            model=model,
            temperature=0.0,
        )
        return {
            "ok": True,
            "provider": "gemini",
            "model": res["model"],
            "latency_ms": res["latency_ms"],
            "usage": res["usage"],
            "reply": res["data"],
        }

    # ------------------------------------------------------------------
    # Grounded Hybrid Stage Patch Synthesis & Safe Merge
    # ------------------------------------------------------------------
    def _build_stage_prompt_payload(self, envelope: Any, baseline: Any) -> Tuple[str, Dict[str, Any]]:
        stage_id = envelope.stage_id
        sys_prompt = (
            f"You are the '{envelope.system_role}' node in a verified historical spatial ontology pipeline.\n"
            f"Task: {envelope.task_instruction}\n"
            "STRICT RULES:\n"
            + "\n".join(f"- {r}" for r in envelope.forbidden_rules)
            + "\nReturn ONLY valid JSON matching the requested patch format. Never invent IDs, coordinates, dates, or bypass publish_ok/PII gates."
        )

        compact_baseline: Dict[str, Any] = {}
        patch_contract: Dict[str, Any] = {}

        if stage_id == "stage_2_entity_extraction":
            compact_baseline = baseline if isinstance(baseline, dict) else {}
            patch_contract = {
                "extraction_notes": "string (concise audit summary grounded strictly in counts)",
                "priority_classes": ["string (top entity classes from extracted_entity_counts)"],
            }
        elif stage_id == "stage_6_generalization_inference":
            items = getattr(baseline, "items", [])[:20]
            compact_baseline = {
                "generalized_count": getattr(baseline, "generalized_count", 0),
                "evidence_gap_filled_count": getattr(baseline, "evidence_gap_filled_count", 0),
                "items": [
                    {
                        "building_id": it.building_id,
                        "building_label": it.building_label,
                        "building_role": it.building_role,
                        "is_evidence_gap_fill": it.is_evidence_gap_fill,
                        "variance_bounds": it.variance_bounds,
                        "current_rationale": it.analogy_rationale,
                    }
                    for it in items
                ],
            }
            patch_contract = {
                "rationale_patches": {"<building_id>": "string (refined grounded analogy_rationale)"},
                "stage_note": "string",
            }
        elif stage_id == "stage_7a_terrain_infra":
            compact_baseline = {
                "block_id": getattr(baseline, "block_id", ""),
                "block_label": getattr(baseline, "block_label", ""),
                "block_size_m": getattr(baseline, "block_size_m", 0.0),
                "cultural_context": getattr(baseline, "cultural_context", ""),
                "infrastructure_count": len(getattr(baseline, "infrastructure", [])),
                "topology_link_count": len(getattr(baseline, "topology_links", [])),
            }
            patch_contract = {"spatial_synthesis_note": "string"}
        elif stage_id == "stage_7b_buildings_interiors":
            exteriors = getattr(baseline.get("exteriors"), "exteriors", [])[:20] if isinstance(baseline, dict) else []
            interiors = getattr(baseline.get("interiors"), "interiors", [])[:10] if isinstance(baseline, dict) else []
            compact_baseline = {
                "exterior_ids": [
                    {
                        "building_id": ex.building_id,
                        "label": ex.building_label,
                        "role": ex.building_role,
                        "roof": ex.roof,
                        "walls": ex.walls,
                    }
                    for ex in exteriors
                ],
                "interiors": [
                    {
                        "building_id": it.building_id,
                        "label": it.building_label,
                        "rooms": it.rooms,
                        "epistemic_note": it.epistemic_note,
                    }
                    for it in interiors
                ],
            }
            patch_contract = {
                "exterior_notes": {"<building_id>": "string (concise architectural note)"},
                "interior_notes": {"<building_id>": "string (concise grounded epistemic_note)"},
            }
        elif stage_id == "stage_7c_objects_actors_env" and isinstance(baseline, dict):
            objs = getattr(baseline.get("objects"), "objects", [])
            acts = getattr(baseline.get("actors"), "actors", [])[:12]
            env_out = baseline.get("environment")
            compact_baseline = {
                "existing_objects_sample": [
                    {
                        "id": o.id,
                        "label": o.label,
                        "category": o.category,
                        "building_id": o.building_id,
                        "placement_scope": o.placement_scope,
                        "synthesis_origin": o.synthesis_origin,
                        "allowed_states": o.state.allowed_states,
                    }
                    for o in objs[:35]
                ],
                "category_counts": getattr(baseline.get("objects"), "category_counts", {}),
                "actors": [
                    {
                        "id": a.id,
                        "label": a.label,
                        "kind": a.kind,
                        "roles": a.roles,
                        "costume_norm": a.costume_norm,
                        "behavior_ids": [b.behavior_id for b in a.behaviors],
                    }
                    for a in acts
                ],
                "seasonal_diurnal_context": getattr(env_out, "seasonal_diurnal_context", {}),
                "environment_note": getattr(env_out, "district_contrast_note", ""),
            }
            patch_contract = {
                "synthesized_items_instructions": "Return 10-18 concise, historically grounded items across Tier 1, Tier 2, and public_street (null building_id) that enrich the 7 official HSO categories without duplicating existing KG-direct items.",
                "synthesized_items": [
                    {
                        "slug": "lowercase_snake_case_identifier (no item_ prefix)",
                        "label_ko": "historically grounded display name matching era/role/season",
                        "category": "ONE OF: Furniture | Publication | FoodAndUtensil | EverydayItem | Equipment | Vehicle | AbsentObjectSlot",
                        "building_id": "<existing tier_1 or tier_2 building_id, or null for public_street>",
                        "placement_scope": "interior (ONLY if tier_1_enterable) | exterior_facade (tier_1 or tier_2) | public_street (ONLY if building_id is null)",
                        "era_note": "concise temporal/seasonal grounding note",
                        "analogy_rationale": "concise reason from building_role, cultural_context, weather/season, or KG sources",
                        "day_state": "short daytime state",
                        "evening_state": "short post-sunset evening state",
                    }
                ],
                "item_label_refinements": {
                    "<existing kg_role_synthesized object_id (up to 15 highest-value items)>": {
                        "label_ko": "more historically specific grounded label matching building_role, era, and season",
                        "era_note": "concise grounded era/seasonal note",
                        "day_state": "short daytime description",
                        "evening_state": "short evening description",
                    }
                },
                "actor_costume_refinements": {
                    "<actor_id>": "concise historically grounded seasonal costume note"
                },
                "object_state_descriptions": {"<object_id>": {"<existing_state_key>": "short string"}},
                "environment_note": "string (concise grounded summary incorporating seasonal/diurnal facts)",
            }
        elif stage_id == "stage_7d_function_binding":
            bnds = getattr(baseline, "bindings", [])[:25]
            compact_baseline = {
                "bindings": [
                    {
                        "object_id": b.object_id,
                        "function_type": b.function_type,
                        "title": b.title,
                        "payload": b.payload,
                        "publish_ok": b.publish_ok,
                        "blocked": bool(b.blocked_reason),
                    }
                    for b in bnds
                ],
            }
            patch_contract = {
                "payload_patches": {
                    "<object_id>::<function_type>": "string (refined grounded payload; only for publish_ok=true bindings)"
                }
            }

        user_payload = {
            "stage_id": stage_id,
            "kg_fact_evidence": envelope.kg_fact_evidence,
            "constraints": envelope.constraints,
            "grounded_baseline": compact_baseline,
            "required_json_patch_schema": patch_contract,
        }
        return sys_prompt, user_payload

    def _merge_stage_patch(self, stage_id: str, baseline: Any, patch: Any) -> Tuple[Any, Dict[str, Any]]:
        if not isinstance(patch, dict):
            return baseline, {"applied_patches": 0, "note": "non_dict_patch_ignored"}

        refined = copy.deepcopy(baseline)
        applied = 0
        notes: Dict[str, Any] = {}

        if stage_id == "stage_2_entity_extraction" and isinstance(refined, dict):
            if isinstance(patch.get("extraction_notes"), str) and patch["extraction_notes"].strip():
                refined["llm_extraction_notes"] = patch["extraction_notes"].strip()
                applied += 1
            if isinstance(patch.get("priority_classes"), list):
                valid_cls = set(refined.get("extracted_entity_counts", {}).keys())
                kept = [c for c in patch["priority_classes"] if isinstance(c, str) and c in valid_cls]
                if kept:
                    refined["llm_priority_classes"] = kept
                    applied += 1

        elif stage_id == "stage_6_generalization_inference" and hasattr(refined, "items"):
            patches = patch.get("rationale_patches")
            if isinstance(patches, dict):
                for it in refined.items:
                    new_rat = patches.get(it.building_id)
                    if isinstance(new_rat, str) and new_rat.strip():
                        it.analogy_rationale = new_rat.strip()
                        applied += 1
            if isinstance(patch.get("stage_note"), str) and patch["stage_note"].strip():
                notes["stage_note"] = patch["stage_note"].strip()

        elif stage_id == "stage_7a_terrain_infra":
            if isinstance(patch.get("spatial_synthesis_note"), str) and patch["spatial_synthesis_note"].strip():
                notes["spatial_synthesis_note"] = patch["spatial_synthesis_note"].strip()
                applied += 1

        elif stage_id == "stage_7b_buildings_interiors" and isinstance(refined, dict):
            ext_notes = patch.get("exterior_notes")
            if isinstance(ext_notes, dict) and refined.get("exteriors") is not None:
                for ex in refined["exteriors"].exteriors:
                    txt = ext_notes.get(ex.building_id)
                    if isinstance(txt, str) and txt.strip():
                        ex.extra["llm_synthesis_note"] = txt.strip()
                        applied += 1
            int_notes = patch.get("interior_notes")
            if isinstance(int_notes, dict) and refined.get("interiors") is not None:
                for it in refined["interiors"].interiors:
                    txt = int_notes.get(it.building_id)
                    if isinstance(txt, str) and txt.strip():
                        it.epistemic_note = txt.strip()
                        applied += 1

        elif stage_id == "stage_7c_objects_actors_env" and isinstance(refined, dict):
            from ax_nodes.schemas import (
                OFFICIAL_OBJECT_CATEGORIES,
                ObjectStateSpec,
                ObjectStateTransition,
                PlacedObjectItem,
                ProvenanceGuard,
            )

            obj_out = refined.get("objects")
            if obj_out is not None:
                # 1) Refine existing state descriptions
                st_desc = patch.get("object_state_descriptions")
                if isinstance(st_desc, dict):
                    for obj in obj_out.objects:
                        per_obj = st_desc.get(obj.id)
                        if not isinstance(per_obj, dict):
                            continue
                        allowed = set(obj.state.allowed_states)
                        for sk, desc in per_obj.items():
                            if sk in allowed and isinstance(desc, str) and desc.strip():
                                obj.state.state_descriptions[sk] = desc.strip()
                                applied += 1

                # 2) Refine labels & era_notes of kg_role_synthesized baseline items (NEVER alter kg_direct!)
                lbl_refs = patch.get("item_label_refinements")
                if isinstance(lbl_refs, dict):
                    for obj in obj_out.objects:
                        if obj.synthesis_origin != "kg_role_synthesized":
                            continue
                        ref_data = lbl_refs.get(obj.id)
                        if not isinstance(ref_data, dict):
                            continue
                        new_lbl = ref_data.get("label_ko")
                        if isinstance(new_lbl, str) and new_lbl.strip():
                            obj.label = new_lbl.strip()
                            applied += 1
                        new_note = ref_data.get("era_note")
                        if isinstance(new_note, str) and new_note.strip():
                            obj.era_note = new_note.strip()
                        day_s = ref_data.get("day_state")
                        eve_s = ref_data.get("evening_state")
                        if isinstance(day_s, str) and day_s.strip() and "day" in obj.state.state_descriptions:
                            obj.state.state_descriptions["day"] = day_s.strip()
                            obj.day_evening_transitions["day"] = day_s.strip()
                        if isinstance(eve_s, str) and eve_s.strip() and "evening" in obj.state.state_descriptions:
                            obj.state.state_descriptions["evening"] = eve_s.strip()
                            obj.day_evening_transitions["evening"] = eve_s.strip()

                # 3) Safely ingest LLM-synthesized grounded items under strict structural & epistemic guardrails
                synth_list = patch.get("synthesized_items")
                if isinstance(synth_list, list):
                    # Build lookup of valid buildings & tiers from baseline objects + envelope evidence
                    ev_ctx = getattr(self, "_last_envelope_evidence", {}) or {}
                    bldg_meta: Dict[str, Dict[str, Any]] = {
                        b["id"]: b for b in ev_ctx.get("buildings", []) if isinstance(b, dict) and b.get("id")
                    }
                    room_map: Dict[str, List[str]] = ev_ctx.get("interior_rooms", {}) or {}
                    existing_ids = {o.id for o in obj_out.objects}
                    count_by_bldg: Dict[Optional[str], int] = {}
                    for o in obj_out.objects:
                        count_by_bldg[o.building_id] = count_by_bldg.get(o.building_id, 0) + 1

                    added_synth = 0
                    for cand in synth_list[:40]:
                        if not isinstance(cand, dict):
                            continue
                        cat = str(cand.get("category") or "").strip()
                        if cat not in OFFICIAL_OBJECT_CATEGORIES:
                            continue
                        raw_slug = re.sub(r"[^a-z0-9_]+", "_", str(cand.get("slug") or "").strip().lower()).strip("_")
                        if raw_slug.startswith("item_"):
                            raw_slug = raw_slug[5:]
                        if not raw_slug or not raw_slug[0].isalpha():
                            continue
                        if raw_slug in existing_ids:
                            continue
                        label_ko = str(cand.get("label_ko") or "").strip()
                        if not label_ko:
                            continue
                        bid = cand.get("building_id")
                        if isinstance(bid, str):
                            bid = bid.strip() or None
                        scope = str(cand.get("placement_scope") or "").strip()

                        if bid is None:
                            scope = "public_street"
                            if count_by_bldg.get(None, 0) >= 6:
                                continue
                            b_label = "공공 가로·인프라"
                            b_role = "public_street"
                            room_id = None
                        else:
                            bm = bldg_meta.get(bid)
                            if not bm:
                                continue
                            tier = bm.get("spatial_tier", "tier_3_background_infill")
                            if tier not in ("tier_1_enterable", "tier_2_exterior_interactive"):
                                continue
                            if scope == "interior" and tier != "tier_1_enterable":
                                scope = "exterior_facade"
                            if scope not in ("interior", "exterior_facade"):
                                scope = "interior" if tier == "tier_1_enterable" else "exterior_facade"
                            cap = 14 if tier == "tier_1_enterable" else 3
                            if count_by_bldg.get(bid, 0) >= cap:
                                # Prefer replacing a generic kg_role_synthesized placeholder on the same building
                                # (never overwrite kg_direct, kg_signboard, or kg_discontinuity_slot!)
                                replaceable_idx = next(
                                    (
                                        idx for idx, existing_o in enumerate(obj_out.objects)
                                        if existing_o.building_id == bid
                                        and existing_o.synthesis_origin == "kg_role_synthesized"
                                    ),
                                    None,
                                )
                                if replaceable_idx is None:
                                    continue
                                removed = obj_out.objects.pop(replaceable_idx)
                                existing_ids.discard(removed.id)
                                count_by_bldg[bid] = max(0, count_by_bldg.get(bid, 1) - 1)
                            b_label = str(bm.get("label") or bid)
                            b_role = str(bm.get("building_role") or "commercial")
                            rooms = room_map.get(bid, [])
                            room_id = (rooms[0] if rooms else f"{bid}_room_1") if scope == "interior" else None

                        day_st = str(cand.get("day_state") or "주간 배치·운영 상태").strip()
                        eve_st = str(cand.get("evening_state") or "일몰 이후 야간 전환 상태").strip()
                        rationale = str(cand.get("analogy_rationale") or f"{b_role} 역할·시대 맥락 기반 LLM 일반화 합성").strip()
                        era_note = str(cand.get("era_note") or "기준 시점 일반화 합성 항목").strip()

                        st_spec = ObjectStateSpec(
                            initial_state="absent_marker" if cat == "AbsentObjectSlot" else "day",
                            allowed_states=["absent_marker"] if cat == "AbsentObjectSlot" else ["day", "evening"],
                            state_descriptions=(
                                {"absent_marker": day_st}
                                if cat == "AbsentObjectSlot"
                                else {"day": day_st, "evening": eve_st}
                            ),
                            transitions=(
                                []
                                if cat == "AbsentObjectSlot"
                                else [
                                    ObjectStateTransition(
                                        from_state="day",
                                        to_state="evening",
                                        trigger_function="change_state",
                                        visual_change_spec=eve_st,
                                    ),
                                    ObjectStateTransition(
                                        from_state="evening",
                                        to_state="day",
                                        trigger_function="change_state",
                                        visual_change_spec=day_st,
                                    ),
                                ]
                            ),
                        )

                        new_obj = PlacedObjectItem(
                            id=raw_slug,
                            uri=f"https://w3id.org/hso/resource/item/{raw_slug}",
                            label=label_ko,
                            category=cat,
                            building_id=bid,
                            interior_space_id=room_id,
                            placement_scope=scope,  # type: ignore[arg-type]
                            synthesis_origin="llm_grounded_synthesized",
                            building_label=b_label,
                            building_role=b_role,
                            allowed_roles=[b_role],
                            evidence_tier="curated_or_estimated",
                            era_note=era_note,
                            analogy_rationale=rationale,
                            day_evening_transitions={} if cat == "AbsentObjectSlot" else {"day": day_st, "evening": eve_st},
                            state=st_spec,
                            is_absent_slot=(cat == "AbsentObjectSlot"),
                            provenance=ProvenanceGuard(
                                epistemic_status="Generalized",
                                tier="L2",
                                confidence_score=0.65,
                                requires_disclosure=True,
                                disclosure_badge="일반화 추정",
                            ),
                        )
                        obj_out.objects.append(new_obj)
                        existing_ids.add(raw_slug)
                        count_by_bldg[bid] = count_by_bldg.get(bid, 0) + 1
                        added_synth += 1
                        applied += 1

                    # Recompute summary counts after LLM synthesis merge
                    obj_out.placed_count = len(obj_out.objects)
                    obj_out.absent_slot_count = sum(1 for o in obj_out.objects if o.is_absent_slot)
                    c_cnt: Dict[str, int] = {}
                    s_cnt: Dict[str, int] = {}
                    for o in obj_out.objects:
                        c_cnt[o.category] = c_cnt.get(o.category, 0) + 1
                        s_cnt[o.placement_scope] = s_cnt.get(o.placement_scope, 0) + 1
                    obj_out.category_counts = c_cnt
                    obj_out.placement_scope_counts = s_cnt
                    notes["llm_synthesized_items_added"] = added_synth

            # 4) Refine actor seasonal costume notes
            act_refs = patch.get("actor_costume_refinements")
            if isinstance(act_refs, dict) and refined.get("actors") is not None:
                for act in refined["actors"].actors:
                    new_costume = act_refs.get(act.id)
                    if isinstance(new_costume, str) and new_costume.strip():
                        act.costume_norm = new_costume.strip()
                        applied += 1

            env_note = patch.get("environment_note")
            if isinstance(env_note, str) and env_note.strip() and refined.get("environment") is not None:
                refined["environment"].district_contrast_note = env_note.strip()
                applied += 1

        elif stage_id == "stage_7d_function_binding" and hasattr(refined, "bindings"):
            p_patches = patch.get("payload_patches")
            if isinstance(p_patches, dict):
                updated_cards: Dict[Tuple[str, str], str] = {}
                for bnd in refined.bindings:
                    # Strictly preserve license/PII blocks: LLM may NEVER overwrite blocked bindings
                    if not bnd.publish_ok or bnd.blocked_reason:
                        continue
                    key = f"{bnd.object_id}::{bnd.function_type}"
                    new_payload = p_patches.get(key)
                    if isinstance(new_payload, str) and new_payload.strip():
                        bnd.payload = new_payload.strip()
                        updated_cards[(bnd.object_id, bnd.function_type)] = new_payload.strip()
                        applied += 1
                if hasattr(refined, "cards"):
                    for card in refined.cards:
                        if not card.publish_ok or card.blocked_reason:
                            continue
                        new_info = updated_cards.get((card.target_id, card.interaction_type))
                        if new_info:
                            card.historical_info = new_info

        return refined, {"applied_patches": applied, **notes}

    def refine_stage(
        self,
        envelope: Any,
        baseline: Any,
        model: Optional[str] = None,
    ) -> Tuple[Any, Dict[str, Any]]:
        self._last_envelope_evidence = envelope.kg_fact_evidence
        sys_prompt, user_payload = self._build_stage_prompt_payload(envelope, baseline)
        res = self.generate_json(
            system_instruction=sys_prompt,
            user_payload=user_payload,
            model=model,
        )
        refined, patch_summary = self._merge_stage_patch(envelope.stage_id, baseline, res["data"])
        return refined, {
            "model": res["model"],
            "latency_ms": res["latency_ms"],
            "usage": res["usage"],
            "patch_summary": patch_summary,
        }
