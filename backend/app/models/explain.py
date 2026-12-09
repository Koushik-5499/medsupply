"""AI decision explanation request and structured output contracts."""

from typing import Literal

from pydantic import Field, field_validator

from app.models.common import (
    ContractModel,
    ExplainContextType,
    ExplainSource,
    FactorImpact,
    ScenarioId,
    strip_control_chars,
)


class ExplainRequest(ContractModel):
    """Request payload scoping an AI or rule-based supply-chain explanation."""

    scenario: ScenarioId | None = None
    context_type: ExplainContextType
    entity_id: str | None = Field(default=None, max_length=64)
    facility_id: str | None = Field(default=None, max_length=64)
    medicine_id: str | None = Field(default=None, max_length=64)
    batch_id: str | None = Field(default=None, max_length=64)
    question: str | None = Field(default=None, max_length=500)

    @field_validator("question")
    @classmethod
    def sanitize_question(cls, value: str | None) -> str | None:
        """Strip unsafe ASCII control characters from natural-language questions."""
        return strip_control_chars(value)


class AffectedFacility(ContractModel):
    """Facility impacted by the explained supply-chain event."""

    facility_id: str
    facility_name: str
    role: str
    impact: str


class RecommendedAction(ContractModel):
    """Prioritized next operational step surfaced by the explanation."""

    action_type: Literal[
        "redistribution", "procurement", "expiry_mitigation", "monitoring"
    ]
    priority: Literal["immediate", "high", "medium"]
    title: str
    detail: str
    reference_id: str | None = None


class ExplainFactor(ContractModel):
    """Weighted quantitative driver underlying an explanation brief."""

    label: str
    value: str
    impact: FactorImpact
    weight: float = Field(ge=0.0, le=1.0)
    name: str | None = None
    direction: Literal["up", "down", "neutral"] | None = None


class ExplainResponse(ContractModel):
    """Structured explainable intelligence response from Gemini or rules."""

    summary: str
    why_it_happens: str
    affected_facilities: list[AffectedFacility]
    recommended_actions: list[RecommendedAction]
    confidence: float = Field(ge=0.0, le=1.0)
    factors: list[ExplainFactor]
    source: ExplainSource
    generated_at: str
