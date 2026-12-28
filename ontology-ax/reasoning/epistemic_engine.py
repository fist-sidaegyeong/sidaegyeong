"""Epistemic Confidence, Evidence Hierarchy, Disclosure Badge & License/Ethics Engine.

100% domain-agnostic and strictly aligned with HSO v2.1 controlled vocabularies:
- hso:EpistemicStatus: Confirmed | Generalized | Estimated | Conflicted | Prohibited
- hso:DateSemantics: CaptureOrEventDate | SurveyReferenceDate | RevisionPrintDate | PublicationDate | UnknownPlaceholderRange
- hso:LicensePolicy: KOGL1 | PublicDomain | KOGL2 | KOGL4 | CC_BY_NC_Internal | CheckRequired
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional


EPISTEMIC_META: Dict[str, Dict[str, Any]] = {
    "Confirmed": {"tier": "L1", "default_conf": 0.90, "requires_disclosure": False, "default_badge": None},
    "Generalized": {"tier": "L2", "default_conf": 0.72, "requires_disclosure": True, "default_badge": "일반화 추정"},
    "Estimated": {"tier": "L3", "default_conf": 0.55, "requires_disclosure": True, "default_badge": "추정"},
    "Conflicted": {"tier": "L3", "default_conf": 0.40, "requires_disclosure": True, "default_badge": "사료 상충(검토 필요)"},
    "Prohibited": {"tier": "L0", "default_conf": 0.0, "requires_disclosure": False, "default_badge": "금지"},
}

DATE_SEMANTICS_PENALTY: Dict[str, float] = {
    "CaptureOrEventDate": 0.0,
    "SurveyReferenceDate": -0.05,
    "RevisionPrintDate": -0.10,
    "PublicationDate": -0.15,
    "UnknownPlaceholderRange": -0.45,
}

LICENSE_GOVERNANCE: Dict[str, Dict[str, Any]] = {
    "KOGL1": {"publish_ok": True, "derivative_ok": True, "commercial_ok": True, "warning": None},
    "PublicDomain": {"publish_ok": True, "derivative_ok": True, "commercial_ok": True, "warning": None},
    "KOGL2": {
        "publish_ok": False,
        "derivative_ok": True,
        "commercial_ok": False,
        "warning": "공공누리 2유형(KOGL2) 출처 포함 — 비상업적 활용 한정",
    },
    "KOGL4": {
        "publish_ok": False,
        "derivative_ok": False,
        "commercial_ok": False,
        "warning": "공공누리 4유형(KOGL4) 출처 포함 — 3D 텍스처·이미지 직접 파생 및 공개 원문 노출 금지",
    },
    "CC_BY_NC_Internal": {
        "publish_ok": False,
        "derivative_ok": False,
        "commercial_ok": False,
        "warning": "CC_BY_NC_Internal 출처 포함 — 내부 연구·고증 참고 한정(공개·상업 배포 제외)",
    },
    "CheckRequired": {
        "publish_ok": False,
        "derivative_ok": False,
        "commercial_ok": False,
        "warning": "이용조건 미확인(CheckRequired) 출처 포함 — 권리 확인 전 공개 노출 보류",
    },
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
    publish_ok: bool = True
    texture_derivative_allowed: bool = True
    commercial_allowed: bool = True
    pii_flagged: bool = False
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
        publish_ok = True
        texture_allowed = True
        commercial_allowed = True
        pii_flagged = False

        date_penalties: List[float] = []
        has_verified_date = False
        has_unknown_date = False

        for row in evidence_rows:
            aid = row.get("aid") or row.get("label") or row.get("src")
            if aid:
                source_ids.append(str(aid))

            dsem = self.short_name(row.get("dsem"), "")
            if dsem in DATE_SEMANTICS_PENALTY:
                date_penalties.append(DATE_SEMANTICS_PENALTY[dsem])
                if dsem == "UnknownPlaceholderRange":
                    has_unknown_date = True
                else:
                    has_verified_date = True

            lic = self.short_name(row.get("lic"), "")
            gov = LICENSE_GOVERNANCE.get(lic)
            if gov:
                if not gov["publish_ok"]:
                    publish_ok = False
                if not gov["derivative_ok"]:
                    texture_allowed = False
                if not gov["commercial_ok"]:
                    commercial_allowed = False
                if gov["warning"] and gov["warning"] not in warnings:
                    warnings.append(gov["warning"])

            if row.get("publish_ok") is False or str(row.get("publish_ok")).lower() == "false":
                publish_ok = False
            if row.get("pii") is True or str(row.get("pii")).lower() == "true":
                pii_flagged = True
                publish_ok = False
                texture_allowed = False
                msg = "실존 인물 개인정보(PII) 플래그 사료 포함 — 공개 노출 및 직접 파생 전면 금지"
                if msg not in warnings:
                    warnings.append(msg)

        # Downgrade Confirmed if ALL supporting sources have UnknownPlaceholderRange
        if has_unknown_date and not has_verified_date and status == "Confirmed":
            warnings.append("연도 미상 임시 범위(UnknownPlaceholderRange) 사료만으로 Confirmed 판정 불가 — Estimated로 하향 조정")
            status = "Estimated"
            meta = EPISTEMIC_META[status]

        # Apply lightest date penalty among supporting sources (CaptureOrEventDate => 0.0)
        if date_penalties:
            best_penalty = max(date_penalties)
            conf = max(0.1, min(1.0, conf + best_penalty))

        # Slight corroboration bonus when multiple independent sources agree
        if len(set(source_ids)) >= 2 and status not in ("Prohibited", "Conflicted"):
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
            publish_ok=publish_ok,
            texture_derivative_allowed=texture_allowed,
            commercial_allowed=commercial_allowed,
            pii_flagged=pii_flagged,
            warnings=warnings,
        )
