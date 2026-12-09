"""Pydantic schemas and strict ID-grounding validators for Gemini outputs."""

from __future__ import annotations

import os
from collections.abc import Callable
from dataclasses import dataclass
from typing import Literal, Self

from pydantic import BaseModel, Field

from app.core.config import Settings
from app.models.analytics import (
    AffectedFacility,
    ExplainFactor,
    ExplainRequest,
    ExplainResponse,
    RecommendedAction,
)
from app.models.common import FactorImpact
from app.services.explain_rules import EXPLAIN_DISCLAIMER
from app.services.prompts import GroundedSupplyFacts

MIN_SUMMARY_LEN = 10
MAX_SUMMARY_LEN = 700
MIN_WHY_LEN = 10
MAX_WHY_LEN = 1800


class GeminiValidationError(ValueError):
    """Domain validation error when Gemini emits empty or ungrounded identifiers."""

    @classmethod
    def empty_response_body(cls) -> Self:
        """Build an error when Gemini returns neither parsed JSON nor text."""
        return cls("Empty response body returned by Gemini model.")

    @classmethod
    def unrecognized_facility(cls, facility_id: str) -> Self:
        """Build an error when Gemini fabricates an unknown facility_id."""
        return cls(f"Unrecognized facility_id '{facility_id}' from model.")

    @classmethod
    def unrecognized_reference(cls, reference_id: str) -> Self:
        """Build an error when Gemini emits an ungrounded action reference_id."""
        return cls(f"Unrecognized reference_id '{reference_id}' from model.")


class GeminiAffectedFacility(BaseModel):
    """Structured affected-facility item returned by Gemini."""

    facility_id: str
    facility_name: str
    role: str
    impact: str


class GeminiRecommendedAction(BaseModel):
    """Structured recommended-action item returned by Gemini."""

    action_type: Literal[
        "redistribution", "procurement", "expiry_mitigation", "monitoring"
    ]
    priority: Literal["immediate", "high", "medium"]
    title: str
    detail: str
    reference_id: str | None = None


class GeminiFactor(BaseModel):
    """Structured explanatory factor weight returned by Gemini."""

    name: str
    label: str
    value: str
    impact: FactorImpact
    direction: Literal["up", "down", "neutral"]
    weight: float = Field(ge=0.0, le=1.0)


class GeminiExplainPayload(BaseModel):
    """Strict structured JSON schema requested from Gemini."""

    summary: str = Field(min_length=MIN_SUMMARY_LEN, max_length=MAX_SUMMARY_LEN)
    why_it_happens: str = Field(min_length=MIN_WHY_LEN, max_length=MAX_WHY_LEN)
    affected_facilities: list[GeminiAffectedFacility]
    recommended_actions: list[GeminiRecommendedAction] = Field(min_length=1)
    confidence: float = Field(ge=0.0, le=1.0)
    factors: list[GeminiFactor] = Field(min_length=1)


@dataclass(frozen=True, slots=True)
class GeminiRequestContext:
    """Inputs and dependencies needed to attempt Gemini models under timeout."""

    facts: GroundedSupplyFacts
    request: ExplainRequest
    settings: Settings
    known_fac_ids: set[str]
    known_ref_ids: set[str]
    generated_at: str
    invoke_fn: Callable[..., GeminiExplainPayload]


@dataclass(slots=True)
class GeminiAttemptConfig:
    """Internal prepared attempt config shared across candidate Gemini retries."""

    invoke_fn: Callable[..., GeminiExplainPayload]
    api_key: str
    user_prompt: str
    server_timeout_ms: int
    facts: GroundedSupplyFacts
    request: ExplainRequest
    known_fac_ids: set[str]
    known_ref_ids: set[str]
    generated_at: str


def _validate_affected_facilities(
    raw_items: list[GeminiAffectedFacility],
    allowed_facility_ids: set[str],
) -> list[AffectedFacility]:
    clean: list[AffectedFacility] = []
    for af in raw_items:
        if af.facility_id not in allowed_facility_ids:
            raise GeminiValidationError.unrecognized_facility(af.facility_id)
        clean.append(
            AffectedFacility(
                facility_id=af.facility_id,
                facility_name=af.facility_name,
                role=af.role,
                impact=af.impact,
            )
        )
    return clean


def _validate_recommended_actions(
    raw_actions: list[GeminiRecommendedAction],
    allowed_reference_ids: set[str],
) -> list[RecommendedAction]:
    clean: list[RecommendedAction] = []
    for act in raw_actions:
        if act.reference_id and act.reference_id not in allowed_reference_ids:
            raise GeminiValidationError.unrecognized_reference(act.reference_id)
        clean.append(
            RecommendedAction(
                action_type=act.action_type,
                priority=act.priority,
                title=act.title.strip(),
                detail=act.detail.strip(),
                reference_id=act.reference_id,
            )
        )
    return clean


def _normalize_explain_factors(raw_factors: list[GeminiFactor]) -> list[ExplainFactor]:
    return sorted(
        (
            ExplainFactor(
                label=(f.label or f.name).strip(),
                name=(f.name or f.label).strip(),
                value=f.value.strip(),
                impact=f.impact,
                direction=f.direction,
                weight=round(max(0.0, min(1.0, float(f.weight))), 2),
            )
            for f in raw_factors
        ),
        key=lambda item: -item.weight,
    )


def to_validated_explain_response(
    payload: GeminiExplainPayload,
    *,
    allowed_facility_ids: set[str],
    allowed_reference_ids: set[str],
    generated_at: str,
) -> ExplainResponse:
    """Convert and verify structured Gemini output against known IDs & safety rules."""
    why_text = payload.why_it_happens.strip()
    lower_why = why_text.lower()
    if "authorised personnel" not in lower_why and "authorized personnel" not in lower_why:
        why_text = f"{why_text.rstrip('. ')}. {EXPLAIN_DISCLAIMER}"

    return ExplainResponse(
        summary=payload.summary.strip(),
        why_it_happens=why_text,
        affected_facilities=_validate_affected_facilities(
            payload.affected_facilities, allowed_facility_ids
        ),
        recommended_actions=_validate_recommended_actions(
            payload.recommended_actions, allowed_reference_ids
        ),
        confidence=round(max(0.0, min(1.0, float(payload.confidence))), 2),
        factors=_normalize_explain_factors(payload.factors),
        source="ai",
        generated_at=generated_at,
    )


def resolve_use_vertexai(
    api_key: str,
    explicit_override: bool | None = None,
) -> bool:
    """Return True only when Vertex AI Express endpoint mode is explicitly enabled."""
    del api_key
    if explicit_override is not None:
        return explicit_override
    env_flag = os.environ.get("GEMINI_USE_VERTEXAI", "").strip().lower()
    return env_flag in {"true", "1", "yes"}
