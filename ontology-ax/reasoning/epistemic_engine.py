"""Epistemic Confidence, Evidence Hierarchy, Disclosure Badge & License/Ethics Engine."""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional


EPISTEMIC_META = {
    "Confirmed": {"tier": "L1", "default_conf": 0.90, "requires_disclosure": False, "default_badge": None},
    "Generalized": {"tier": "L2", "default_conf": 0.72, "requires_disclosure": True, "default_badge": "일반화 추정"},
    "Estimated": {"tier": "L3", "default_conf": 0.55, "requires_disclosure": True, "default_badge": "추정"},
    "Prohibited": {"tier": "L0", "default_conf": 0.0, "requires_disclosure": False, "default_badge": "금지"},
}

DATE_SEMANTICS_PENALTY = {
    "ExactCaptureDate": 0.0,
    "PublicationDate": -0.15,
    "CreationRange": -0.10,
    "UnknownPlaceholderRange": -0.45,
}


@dataclass
class EpistemicAssessment:
    entity_uri: str
    epistemic_status: str
    tier: str
    confidence_score: float
    requires_disclosure: bool
    disclosure_badge: Optional[str]
    source_ids: List[str] = field(default_factory=list)
    texture_derivative_allowed: bool = True
    commercial_allowed: bool = True
    warnings: List[str] = field(default_factory=list)


class EpistemicEngine:
    """Computes evidence-backed confidence, disclosure badges, and license/PII governance flags."""

    @staticmethod
    def short_name(uri_or_str: Optional[str], default: str = "Estimated") -> str:
        if not uri_or_str:
            return default
        s = str(uri_or_str)
        if "#" in s:
            return s.split("#")[-1]
        if "/" in s:
            return s.split("/")[-1]
        return s

    def assess(
        self,
        entity_uri: str,
        raw_status: Optional[str],
        raw_conf: Optional[float],
        raw_disclosure: Optional[str],
        evidence_rows: List[Dict[str, Any]],
    ) -> EpistemicAssessment:
        status = self.short_name(raw_status, "Estimated")
        if status not in EPISTEMIC_META:
            status = "Estimated"
        meta = EPISTEMIC_META[status]

        conf = float(raw_conf) if raw_conf is not None else float(meta["default_conf"])
        warnings: List[str] = []
        source_ids: List[str] = []
        texture_allowed = True
        commercial_allowed = True

        date_penalties: List[float] = []
        for row in evidence_rows:
            aid = row.get("aid") or row.get("label") or row.get("src")
            if aid:
                source_ids.append(str(aid))
            dsem = self.short_name(row.get("dsem"), "")
            if dsem in DATE_SEMANTICS_PENALTY:
                date_penalties.append(DATE_SEMANTICS_PENALTY[dsem])
                if dsem == "UnknownPlaceholderRange" and status == "Confirmed":
                    warnings.append("촬영연도 미상(UnknownPlaceholderRange) 사료만으로 Confirmed 판정 불가 — 하향 조정")
                    status = "Estimated"
                    meta = EPISTEMIC_META[status]
            lic = self.short_name(row.get("lic"), "")
            if lic == "KOGL4":
                texture_allowed = False
                commercial_allowed = False
                warnings.append("공공누리 4유형(KOGL4) 출처 포함 — 3D 텍스처·이미지 직접 파생 금지(참고용 한정)")
            elif lic == "CC_BY_NC":
                commercial_allowed = False
                warnings.append("CC BY-NC 출처 포함 — 상업적 배포 제외(내부 연구·고증 참고 한정)")

        # Apply lightest date penalty among supporting sources (if at least one ExactCaptureDate exists, penalty = 0)
        if date_penalties:
            best_penalty = max(date_penalties)  # closest to 0
            conf = max(0.1, min(1.0, conf + best_penalty))

        # Slight corroboration bonus when multiple independent sources agree
        if len(set(source_ids)) >= 2 and status != "Prohibited":
            conf = min(0.99, conf + 0.03)

        requires_disc = bool(meta["requires_disclosure"])
        badge = raw_disclosure if raw_disclosure else meta["default_badge"]
        if requires_disc and not badge:
            badge = meta["default_badge"] or "추정"

        return EpistemicAssessment(
            entity_uri=entity_uri,
            epistemic_status=status,
            tier=str(meta["tier"]),
            confidence_score=round(conf, 3),
            requires_disclosure=requires_disc,
            disclosure_badge=badge,
            source_ids=sorted(set(source_ids)),
            texture_derivative_allowed=texture_allowed,
            commercial_allowed=commercial_allowed,
            warnings=warnings,
        )
