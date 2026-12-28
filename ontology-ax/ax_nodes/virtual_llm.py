"""Virtual LLM API Client Slot (local_symbolic | virtual_llm | live_llm).

Design principle:
- Stages 2, 6, and 7 (7a/7b/7c/7d) are wired through VirtualLLMClient so a real LLM provider
  can be plugged into any individual stage later without refactoring pipeline architecture.
- In `virtual_llm` mode (default for deterministic verification), VirtualLLMClient assembles
  the exact structured PromptEnvelope (grounded KG facts, active constraints, forbidden rules,
  target Pydantic JSON schema) and executes the deterministic local symbolic resolver, logging
  the envelope for full auditability.
- In `live_llm` mode, if a caller supplies `live_provider_fn(envelope) -> dict`, its output is
  returned (and verified downstream by the hard-locked Stage 8 W3C SHACL guardrail).
"""
from __future__ import annotations

import hashlib
import json
from dataclasses import asdict, dataclass, field
from typing import Any, Callable, Dict, List, Optional, TypeVar

from ax_nodes.base import ExecutionBackend

T = TypeVar("T")


@dataclass
class PromptEnvelope:
    """Exact contract that will be sent to an external LLM when a stage switches to live_llm."""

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

    def to_summary_dict(self) -> Dict[str, Any]:
        return {
            "envelope_id": self.envelope_id,
            "stage_id": self.stage_id,
            "backend_mode": self.backend_mode,
            "executed_via": self.executed_via,
            "system_role": self.system_role,
            "task_instruction": self.task_instruction,
            "evidence_keys": sorted(self.kg_fact_evidence.keys()),
            "constraint_keys": sorted(self.constraints.keys()),
            "forbidden_rule_count": len(self.forbidden_rules),
            "output_schema_title": self.output_json_schema.get("title", "object"),
        }

    def to_full_dict(self) -> Dict[str, Any]:
        return asdict(self)


class VirtualLLMClient:
    """Pluggable LLM slot supporting local_symbolic, virtual_llm, and live_llm backends."""

    DEFAULT_FORBIDDEN_RULES: List[str] = [
        "1차 원천 사료(Fact KG)에 없는 개체·연도·위치를 임의로 창작하지 말 것",
        "시대착오 객체(validFrom/validTo 구간 외)를 배치하지 말 것",
        "추정·일반화(L2/L3) 항목은 반드시 disclosure_badge를 명시할 것",
        "KOGL4 출처의 3D 파생 텍스처 사용 및 비공개/PII 원문 노출을 금지할 것",
        "출력은 명세 전용(spec-only)이며 런타임 애니메이션/실행 루프 코드를 생성하지 말 것",
    ]

    def __init__(self, live_provider_fn: Optional[Callable[[PromptEnvelope], Any]] = None) -> None:
        self._live_provider_fn = live_provider_fn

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
    ) -> tuple[T, Optional[PromptEnvelope]]:
        """Execute a stage step under the selected backend mode."""
        if backend == "local_symbolic":
            return local_resolver(), None

        forbidden = list(self.DEFAULT_FORBIDDEN_RULES)
        if extra_forbidden_rules:
            forbidden.extend(extra_forbidden_rules)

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
        )

        if backend == "live_llm" and self._live_provider_fn is not None:
            env.executed_via = "live_llm_provider"
            return self._live_provider_fn(env), env

        env.executed_via = (
            "live_llm_unconfigured_local_fallback"
            if backend == "live_llm"
            else "virtual_llm_deterministic_fallback"
        )
        return local_resolver(), env
