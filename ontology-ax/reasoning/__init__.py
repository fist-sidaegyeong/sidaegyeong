"""Historical-Spatial Reasoning Engines (3차 — 시간·공간·고증신뢰도·일반화 추론)."""
from __future__ import annotations

from reasoning.temporal_reasoner import TemporalReasoner, AstronomicalState, TemporalEvaluation
from reasoning.spatial_reasoner import SpatialReasoner, SpatialValidationReport
from reasoning.epistemic_engine import EpistemicEngine, EpistemicAssessment
from reasoning.generalization_engine import GeneralizationEngine, GeneralizationDecision

__all__ = [
    "TemporalReasoner",
    "AstronomicalState",
    "TemporalEvaluation",
    "SpatialReasoner",
    "SpatialValidationReport",
    "EpistemicEngine",
    "EpistemicAssessment",
    "GeneralizationEngine",
    "GeneralizationDecision",
]
