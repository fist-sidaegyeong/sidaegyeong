"""Historical-Spatial Reasoning Engines (100% Domain-Agnostic Symbolic & KG-Driven)."""
from __future__ import annotations

from reasoning.temporal_reasoner import TemporalReasoner, AstronomicalState, TemporalEvaluation
from reasoning.spatial_reasoner import SpatialReasoner, SpatialFootprint, SpatialValidationReport
from reasoning.epistemic_engine import EpistemicEngine, EpistemicAssessment
from reasoning.generalization_engine import GeneralizationEngine, GeneralizationDecision
from reasoning.environment_reasoner import (
    EnvironmentReasoner,
    SpaceEnvironmentCondition,
    EnvironmentSynthesisResult,
)

__all__ = [
    "TemporalReasoner",
    "AstronomicalState",
    "TemporalEvaluation",
    "SpatialReasoner",
    "SpatialFootprint",
    "SpatialValidationReport",
    "EpistemicEngine",
    "EpistemicAssessment",
    "GeneralizationEngine",
    "GeneralizationDecision",
    "EnvironmentReasoner",
    "SpaceEnvironmentCondition",
    "EnvironmentSynthesisResult",
]
