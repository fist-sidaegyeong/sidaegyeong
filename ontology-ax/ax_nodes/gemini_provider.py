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
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple

PROJECT_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_GEMINI_MODEL = "gemini-4-hydrogen"
DEFAULT_GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta"
DEFAULT_TIMEOUT_SECONDS = 30.0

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
    try:
        with urllib.request.urlopen(req, timeout=timeout_s) as resp:
            return int(resp.status), resp.read()
    except urllib.error.HTTPError as exc:
        err_body = exc.read() if hasattr(exc, "read") else b""
        return int(exc.code), err_body
    except urllib.error.URLError as exc:
        raise GeminiProviderError("network_error", f"Gemini API network error: {exc.reason}") from exc
    except TimeoutError as exc:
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
        elif stage_id == "stage_7c_objects_actors_env":
            objs = getattr(baseline.get("objects"), "objects", [])[:20] if isinstance(baseline, dict) else []
            acts = getattr(baseline.get("actors"), "actors", [])[:12] if isinstance(baseline, dict) else []
            env_out = baseline.get("environment") if isinstance(baseline, dict) else None
            compact_baseline = {
                "objects": [
                    {
                        "id": o.id,
                        "label": o.label,
                        "category": o.category,
                        "allowed_states": o.state.allowed_states,
                    }
                    for o in objs
                ],
                "actors": [
                    {
                        "id": a.id,
                        "label": a.label,
                        "roles": a.roles,
                        "behavior_ids": [b.behavior_id for b in a.behaviors],
                    }
                    for a in acts
                ],
                "environment_note": getattr(env_out, "district_contrast_note", ""),
            }
            patch_contract = {
                "object_state_descriptions": {"<object_id>": {"<existing_state_key>": "string"}},
                "environment_note": "string (concise grounded summary)",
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
            st_desc = patch.get("object_state_descriptions")
            if isinstance(st_desc, dict) and refined.get("objects") is not None:
                for obj in refined["objects"].objects:
                    per_obj = st_desc.get(obj.id)
                    if not isinstance(per_obj, dict):
                        continue
                    allowed = set(obj.state.allowed_states)
                    for sk, desc in per_obj.items():
                        if sk in allowed and isinstance(desc, str) and desc.strip():
                            obj.state.state_descriptions[sk] = desc.strip()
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
