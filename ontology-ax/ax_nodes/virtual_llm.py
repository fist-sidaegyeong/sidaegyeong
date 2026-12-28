"""Virtual LLM API Client Slot (local_symbolic | virtual_llm | live_llm).

Design principle:
- Stages 2, 6, and 7 (7a/7b/7c/7d) are wired through VirtualLLMClient so a real LLM provider
  (default: GeminiLiveProvider targeting `gemini-4-hydrogen`) can be plugged into any individual
  stage without refactoring pipeline architecture.
- In `virtual_llm` mode (default for deterministic verification), VirtualLLMClient assembles
  the exact structured PromptEnvelope (grounded KG facts, active constraints, forbidden rules,
  target Pydantic JSON schema) and executes the deterministic local symbolic resolver, logging
  the envelope for full auditability.
- In `live_llm` mode:
  1) If a custom `live_provider_fn(envelope)` is supplied, it is invoked directly.
  2) Otherwise, `GeminiLiveProvider` runs Grounded Hybrid refinement over the deterministic KG
     baseline using `GEMINI_API_KEY` (loaded from env or local `.env`) and `gemini-4-hydrogen`
     (or per-request `llm_model`), with safe local fallback unless `strict_live_llm=True`.
  3) All outputs remain verified downstream by the hard-locked Stage 8 W3C SHACL guardrail.
"""
from __future__ import annotations

import hashlib
import json
from dataclasses import asdict, dataclass, field
from typing import Any, Callable, Dict, List, Optional, TypeVar

from ax_nodes.base import ExecutionBackend
from ax_nodes.gemini_provider import GeminiLiveProvider, GeminiProviderError

T = TypeVar("T")


@dataclass
class PromptEnvelope:
    """Exact contract that is sent to an external LLM when a stage switches to live_llm."""

    envelope_id: str
    stage_id: str
    backend_mode: ExecutionBackend
    system_role: str
    task_instruction: str
    kg_fact_evidence: Dict[str, Any] = field(default_factory=dict)
    constraints: Dict[str, Any] = field(default_factory=dict)
    forbidden_rules: List[str] = field(default_factory=list)
    output_json_schema: Dict[str, Any] = field(default_factory=dict)
    executed_via: str = "virtual_llm_deterministic_fallback"
    model_name: Optional[str] = None
    latency_ms: Optional[float] = None
    usage_metadata: Dict[str, Any] = field(default_factory=dict)
    patch_summary: Dict[str, Any] = field(default_factory=dict)
    fallback_reason: Optional[str] = None

    def to_summary_dict(self) -> Dict[str, Any]:
        out: Dict[str, Any] = {
            "envelope_id": self.envelope_id,
            "stage_id": self.stage_id,
            "backend_mode": self.backend_mode,
            "executed_via": self.executed_via,
            "model_name": self.model_name,
            "system_role": self.system_role,
            "task_instruction": self.task_instruction,
            "evidence_keys": sorted(self.kg_fact_evidence.keys()),
            "constraint_keys": sorted(self.constraints.keys()),
            "forbidden_rule_count": len(self.forbidden_rules),
            "output_schema_title": self.output_json_schema.get("title", "object"),
        }
        if self.latency_ms is not None:
            out["latency_ms"] = self.latency_ms
        if self.usage_metadata:
            out["usage_metadata"] = self.usage_metadata
        if self.patch_summary:
            out["patch_summary"] = self.patch_summary
        if self.fallback_reason:
            out["fallback_reason"] = self.fallback_reason
        return out

    def to_full_dict(self) -> Dict[str, Any]:
        return asdict(self)


class VirtualLLMClient:
    """Pluggable LLM slot supporting local_symbolic, virtual_llm, and live_llm (Gemini) backends."""

    DEFAULT_FORBIDDEN_RULES: List[str] = [
        "1차 원천 사료(Fact KG)에 없는 개체·연도·위치를 임의로 창작하지 말 것",
        "시대착오 객체(validFrom/validTo 구간 외)를 배치하지 말 것",
        "추정·일반화(L2/L3) 항목은 반드시 disclosure_badge를 명시할 것",
        "KOGL4 출처의 3D 파생 텍스처 사용 및 비공개/PII 원문 노출을 금지할 것",
        "출력은 명세 전용(spec-only)이며 런타임 애니메이션/실행 루프 코드를 생성하지 말 것",
    ]

    def __init__(
        self,
        live_provider_fn: Optional[Callable[[PromptEnvelope], Any]] = None,
        gemini_provider: Optional[GeminiLiveProvider] = None,
    ) -> None:
        self._live_provider_fn = live_provider_fn
        self._gemini_provider = gemini_provider if gemini_provider is not None else GeminiLiveProvider()

    @property
    def gemini_provider(self) -> GeminiLiveProvider:
        return self._gemini_provider

    def provider_status(self) -> Dict[str, Any]:
        info = self._gemini_provider.status()
        info["custom_live_provider_attached"] = self._live_provider_fn is not None
        return info

    @staticmethod
    def _make_envelope_id(stage_id: str, evidence: Dict[str, Any], constraints: Dict[str, Any]) -> str:
        raw = json.dumps(
            {"stage": stage_id, "ev": evidence, "c": constraints},
            ensure_ascii=False,
            sort_keys=True,
            default=str,
        )
        digest = hashlib.sha256(raw.encode("utf-8")).hexdigest()[:12]
        return f"env_{stage_id}_{digest}"

    def invoke(
        self,
        *,
        stage_id: str,
        backend: ExecutionBackend,
        system_role: str,
        task_instruction: str,
        kg_fact_evidence: Dict[str, Any],
        constraints: Dict[str, Any],
        output_schema: Dict[str, Any],
        local_resolver: Callable[[], T],
        extra_forbidden_rules: Optional[List[str]] = None,
        model_override: Optional[str] = None,
        strict_live_llm: bool = False,
    ) -> tuple[T, Optional[PromptEnvelope]]:
        """Execute a stage step under the selected backend mode."""
        if backend == "local_symbolic":
            return local_resolver(), None

        forbidden = list(self.DEFAULT_FORBIDDEN_RULES)
        if extra_forbidden_rules:
            forbidden.extend(extra_forbidden_rules)

        resolved_model = (model_override or "").strip() or self._gemini_provider.default_model
        env = PromptEnvelope(
            envelope_id=self._make_envelope_id(stage_id, kg_fact_evidence, constraints),
            stage_id=stage_id,
            backend_mode=backend,
            system_role=system_role,
            task_instruction=task_instruction,
            kg_fact_evidence=kg_fact_evidence,
            constraints=constraints,
            forbidden_rules=forbidden,
            output_json_schema=output_schema,
            model_name=resolved_model,
        )

        if backend == "live_llm":
            if self._live_provider_fn is not None:
                env.executed_via = "live_llm_provider"
                return self._live_provider_fn(env), env

            baseline = local_resolver()
            if not self._gemini_provider.is_configured:
                if strict_live_llm:
                    raise GeminiProviderError(
                        "missing_api_key",
                        "GEMINI_API_KEY is not configured in environment or local .env file.",
                    )
                env.executed_via = "gemini_key_missing_local_fallback"
                env.fallback_reason = "GEMINI_API_KEY not configured (set in .env or environment)"
                return baseline, env

            try:
                refined, meta = self._gemini_provider.refine_stage(env, baseline, model=resolved_model)
                env.executed_via = "gemini_live_api"
                env.model_name = meta.get("model", resolved_model)
                env.latency_ms = meta.get("latency_ms")
                env.usage_metadata = meta.get("usage") or {}
                env.patch_summary = meta.get("patch_summary") or {}
                return refined, env
            except GeminiProviderError as exc:
                if strict_live_llm:
                    raise
                env.executed_via = "gemini_error_local_fallback"
                env.fallback_reason = f"{exc.code}: {exc}"
                return baseline, env

        env.executed_via = "virtual_llm_deterministic_fallback"
        return local_resolver(), env
