"""Structured Gemini API client, schema guards, and model-fallback execution."""

from __future__ import annotations

import asyncio
import json
import logging
import math
import threading
import time
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any, Literal

from google import genai
from google.genai import errors as genai_errors
from google.genai import types
from pydantic import BaseModel, Field, ValidationError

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
from app.services.prompts import (
    SYSTEM_INSTRUCTION,
    GroundedSupplyFacts,
    build_explain_user_prompt,
)

logger = logging.getLogger("medsupply")

_DEPRECATED_MODELS: set[str] = set()
_DEPRECATED_LOCK = threading.Lock()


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

    summary: str = Field(min_length=10, max_length=700)
    why_it_happens: str = Field(min_length=10, max_length=1800)
    affected_facilities: list[GeminiAffectedFacility]
    recommended_actions: list[GeminiRecommendedAction] = Field(min_length=1)
    confidence: float = Field(ge=0.0, le=1.0)
    factors: list[GeminiFactor] = Field(min_length=1)


def clear_deprecated_models() -> None:
    """Reset session-cached deprecated Gemini model IDs."""
    with _DEPRECATED_LOCK:
        _DEPRECATED_MODELS.clear()


def is_deprecated_model_not_found(exc: Exception) -> bool:
    """Detect Google 404 deprecation responses recommending a replacement Flash model."""
    text = str(exc).lower()
    return "404" in text and "no longer available" in text


def resolve_candidate_models(settings: Settings) -> list[str]:
    """Return ordered list of active Gemini models skipping deprecated primaries."""
    models_to_try: list[str] = []
    with _DEPRECATED_LOCK:
        if settings.gemini_model not in _DEPRECATED_MODELS:
            models_to_try.append(settings.gemini_model)
    fallback = settings.gemini_fallback_model
    if fallback and fallback not in models_to_try:
        models_to_try.append(fallback)
    return models_to_try


def invoke_gemini_sync(
    *,
    api_key: str,
    model_name: str,
    user_prompt: str,
    server_timeout_ms: int,
) -> GeminiExplainPayload:
    """Execute one structured Gemini generate_content call synchronously."""
    client = genai.Client(
        api_key=api_key,
        http_options=types.HttpOptions(
            timeout=server_timeout_ms,
            retry_options=types.HttpRetryOptions(attempts=1),
        ),
    )
    thinking_cfg = (
        types.ThinkingConfig(thinking_level=types.ThinkingLevel.MINIMAL)
        if model_name.startswith("gemini-3")
        else None
    )
    response = client.models.generate_content(
        model=model_name,
        contents=user_prompt,
        config=types.GenerateContentConfig(
            system_instruction=SYSTEM_INSTRUCTION,
            temperature=0.1,
            response_mime_type="application/json",
            response_schema=GeminiExplainPayload,
            thinking_config=thinking_cfg,
        ),
    )
    if getattr(response, "parsed", None) is not None:
        return GeminiExplainPayload.model_validate(response.parsed)
    raw_text = getattr(response, "text", None)
    if not raw_text:
        raise ValueError("Empty response body returned by Gemini model.")
    parsed_json: Any = json.loads(raw_text)
    return GeminiExplainPayload.model_validate(parsed_json)


def _validate_affected_facilities(
    raw_items: list[GeminiAffectedFacility],
    allowed_facility_ids: set[str],
) -> list[AffectedFacility]:
    clean: list[AffectedFacility] = []
    for af in raw_items:
        if af.facility_id not in allowed_facility_ids:
            raise ValueError(f"Unrecognized facility_id '{af.facility_id}' from model.")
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
            raise ValueError(f"Unrecognized reference_id '{act.reference_id}' from model.")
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


@dataclass(slots=True)
class GeminiAttemptConfig:
    """Bundled configuration for retrying candidate Gemini models under time budget."""

    invoke_fn: Callable[..., GeminiExplainPayload]
    api_key: str
    user_prompt: str
    server_timeout_ms: int
    facts: GroundedSupplyFacts
    request: ExplainRequest
    known_fac_ids: set[str]
    known_ref_ids: set[str]
    generated_at: str


async def _attempt_single_model(
    cfg: GeminiAttemptConfig,
    model_name: str,
    remaining_timeout: float,
    next_model: str | None,
) -> tuple[ExplainResponse | None, bool]:
    """Attempt one Gemini call; returns (response_or_none, should_retry_next_model)."""
    try:
        payload = await asyncio.wait_for(
            asyncio.to_thread(
                cfg.invoke_fn,
                api_key=cfg.api_key,
                model_name=model_name,
                user_prompt=cfg.user_prompt,
                server_timeout_ms=cfg.server_timeout_ms,
            ),
            timeout=remaining_timeout,
        )
        result = to_validated_explain_response(
            payload,
            allowed_facility_ids=cfg.known_fac_ids,
            allowed_reference_ids=cfg.known_ref_ids,
            generated_at=cfg.generated_at,
        )
    except TimeoutError:
        logger.warning(
            "Gemini call exceeded timeout (model=%s, context=%s); falling back to rules",
            model_name,
            cfg.request.context_type,
        )
        return None, False
    except (ValidationError, ValueError, json.JSONDecodeError) as exc:
        logger.warning(
            "Gemini output failed schema validation (error=%s, context=%s); falling back to rules",
            type(exc).__name__,
            cfg.request.context_type,
        )
        return None, False
    except (genai_errors.APIError, OSError, RuntimeError) as exc:
        if next_model and is_deprecated_model_not_found(exc):
            with _DEPRECATED_LOCK:
                _DEPRECATED_MODELS.add(model_name)
            logger.info(
                "Primary Gemini model %s unavailable; retrying fallback %s",
                model_name,
                next_model,
            )
            return None, True
        logger.warning(
            "Gemini call failed (error=%s, context=%s); falling back to rules",
            type(exc).__name__,
            cfg.request.context_type,
        )
        return None, False
    else:
        logger.info(
            "Explain generated via Gemini (model=%s, context=%s, facility=%s, medicine=%s)",
            model_name,
            cfg.request.context_type,
            cfg.facts.focus_facility_id,
            cfg.facts.focus_medicine_id,
        )
        return result, False


async def try_gemini_models(
    *,
    facts: GroundedSupplyFacts,
    request: ExplainRequest,
    settings: Settings,
    known_fac_ids: set[str],
    known_ref_ids: set[str],
    generated_at: str,
    invoke_fn: Callable[..., GeminiExplainPayload] = invoke_gemini_sync,
) -> ExplainResponse | None:
    """Iterate candidate Gemini models within total time budget, returning validated output."""
    cfg = GeminiAttemptConfig(
        invoke_fn=invoke_fn,
        api_key=settings.gemini_api_key.get_secret_value().strip(),
        user_prompt=build_explain_user_prompt(facts),
        server_timeout_ms=max(10_000, math.ceil(settings.ai_timeout_seconds * 1000) + 2000),
        facts=facts,
        request=request,
        known_fac_ids=known_fac_ids,
        known_ref_ids=known_ref_ids,
        generated_at=generated_at,
    )
    deadline = time.monotonic() + settings.ai_timeout_seconds
    models_to_try = resolve_candidate_models(settings)

    for index, model_name in enumerate(models_to_try):
        remaining = deadline - time.monotonic()
        if remaining <= 0.1:
            logger.warning("Gemini explainer timed out (context=%s)", request.context_type)
            return None
        next_model = models_to_try[index + 1] if index + 1 < len(models_to_try) else None
        result, retry = await _attempt_single_model(cfg, model_name, remaining, next_model)
        if result is not None or not retry:
            return result
    return None
