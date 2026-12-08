"""Explainable Gemini decision-intelligence orchestrator with deterministic fallback."""

from __future__ import annotations

import asyncio
import json
import logging
import math
import threading
import time
from collections import OrderedDict
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any, Literal

from google import genai
from google.genai import types
from pydantic import BaseModel, Field, ValidationError

from app.core.config import Settings
from app.data.records import ScenarioStore
from app.models.analytics import (
    AffectedFacility,
    ExplainFactor,
    ExplainRequest,
    ExplainResponse,
    RecommendedAction,
)
from app.models.common import FactorImpact
from app.services.explain_facts import (
    collect_grounded_facts,
    compute_store_fingerprint,
)
from app.services.explain_rules import (
    EXPLAIN_DISCLAIMER,
    build_rule_based_explanation,
)
from app.services.forecasting import RiskThresholds
from app.services.prompts import (
    SYSTEM_INSTRUCTION,
    AnalysisFocus,
    GroundedSupplyFacts,
    build_explain_user_prompt,
)

logger = logging.getLogger("medsupply")


class _GeminiAffectedFacility(BaseModel):
    facility_id: str
    facility_name: str
    role: str
    impact: str


class _GeminiRecommendedAction(BaseModel):
    action_type: Literal[
        "redistribution", "procurement", "expiry_mitigation", "monitoring"
    ]
    priority: Literal["immediate", "high", "medium"]
    title: str
    detail: str
    reference_id: str | None = None


class _GeminiFactor(BaseModel):
    name: str
    label: str
    value: str
    impact: FactorImpact
    direction: Literal["up", "down", "neutral"]
    weight: float = Field(ge=0.0, le=1.0)


class _GeminiExplainPayload(BaseModel):
    """Strict structured JSON schema requested from Gemini."""

    summary: str = Field(min_length=10, max_length=700)
    why_it_happens: str = Field(min_length=10, max_length=1800)
    affected_facilities: list[_GeminiAffectedFacility]
    recommended_actions: list[_GeminiRecommendedAction] = Field(min_length=1)
    confidence: float = Field(ge=0.0, le=1.0)
    factors: list[_GeminiFactor] = Field(min_length=1)


@dataclass(slots=True)
class _CacheEntry:
    expires_at: float
    value: ExplainResponse


class ExplainMemoryCache:
    """Thread-safe bounded in-memory TTL cache for identical explain requests."""

    def __init__(self, *, max_entries: int = 64) -> None:
        self._max_entries = max(1, max_entries)
        self._entries: OrderedDict[str, _CacheEntry] = OrderedDict()
        self._lock = threading.Lock()

    def get(self, key: str) -> ExplainResponse | None:
        now = time.monotonic()
        with self._lock:
            entry = self._entries.get(key)
            if entry is None:
                return None
            if entry.expires_at <= now:
                del self._entries[key]
                return None
            self._entries.move_to_end(key)
            return entry.value.model_copy(deep=True)

    def set(self, key: str, value: ExplainResponse, ttl_seconds: float) -> None:
        if ttl_seconds <= 0:
            return
        expires_at = time.monotonic() + ttl_seconds
        with self._lock:
            self._entries[key] = _CacheEntry(
                expires_at=expires_at,
                value=value.model_copy(deep=True),
            )
            self._entries.move_to_end(key)
            while len(self._entries) > self._max_entries:
                self._entries.popitem(last=False)

    def clear(self) -> None:
        with self._lock:
            self._entries.clear()


_EXPLAIN_CACHE = ExplainMemoryCache()
_DEPRECATED_MODELS: set[str] = set()
_DEPRECATED_LOCK = threading.Lock()


def clear_explain_cache() -> None:
    """Clear the shared in-memory explanation cache and model fallback memory."""
    _EXPLAIN_CACHE.clear()
    with _DEPRECATED_LOCK:
        _DEPRECATED_MODELS.clear()


def _collect_grounded_facts(
    store: ScenarioStore,
    request: ExplainRequest,
    *,
    settings: Settings,
    thresholds: RiskThresholds,
) -> tuple[GroundedSupplyFacts, AnalysisFocus]:
    """Collect validated supply facts for the requested explanation context."""
    return collect_grounded_facts(
        store, request, settings=settings, thresholds=thresholds
    )


def _is_deprecated_model_not_found(exc: Exception) -> bool:
    """Detect Google 404 deprecation responses recommending a replacement Flash model."""
    text = str(exc).lower()
    return "404" in text and "no longer available" in text


def _invoke_gemini_sync(
    *,
    api_key: str,
    model_name: str,
    user_prompt: str,
    server_timeout_ms: int,
) -> _GeminiExplainPayload:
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
            response_schema=_GeminiExplainPayload,
            thinking_config=thinking_cfg,
        ),
    )
    if getattr(response, "parsed", None) is not None:
        return _GeminiExplainPayload.model_validate(response.parsed)
    raw_text = getattr(response, "text", None)
    if not raw_text:
        raise ValueError("Empty response body returned by Gemini model.")
    parsed_json: Any = json.loads(raw_text)
    return _GeminiExplainPayload.model_validate(parsed_json)


def _validate_affected_facilities(
    raw_items: list[Any],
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
    raw_actions: list[Any],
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


def _normalize_explain_factors(raw_factors: list[Any]) -> list[ExplainFactor]:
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


def _to_validated_explain_response(
    payload: _GeminiExplainPayload,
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


def _snapshot_cache_context(
    store: ScenarioStore,
    request: ExplainRequest,
    facts: GroundedSupplyFacts,
    analysis_focus: AnalysisFocus,
    settings: Settings,
) -> tuple[str, set[str], set[str]]:
    with store.lock:
        fingerprint = compute_store_fingerprint(store)
        known_fac_ids = {f.facility_id for f in store.facilities}
        known_ref_ids = (
            known_fac_ids
            | set(store.medicines.keys())
            | {b.batch_id for b in store.batches}
            | {p.id for p in facts.redistribution_proposals}
            | {r.id for r in facts.procurement_recommendations}
        )
        store_scenario = store.scenario

    cache_key = "|".join(
        [
            store_scenario,
            fingerprint,
            request.context_type,
            facts.focus_facility_id or "",
            facts.focus_medicine_id or "",
            facts.focus_batch_id or "",
            facts.focus_entity_id or "",
            analysis_focus,
            "ai" if settings.has_gemini_key else "rules",
            settings.gemini_model,
        ]
    )
    return cache_key, known_fac_ids, known_ref_ids


def _resolve_candidate_models(settings: Settings) -> list[str]:
    models_to_try: list[str] = []
    with _DEPRECATED_LOCK:
        if settings.gemini_model not in _DEPRECATED_MODELS:
            models_to_try.append(settings.gemini_model)
    if settings.gemini_fallback_model and settings.gemini_fallback_model not in models_to_try:
        models_to_try.append(settings.gemini_fallback_model)
    return models_to_try


async def _try_gemini_models(
    *,
    facts: GroundedSupplyFacts,
    request: ExplainRequest,
    settings: Settings,
    known_fac_ids: set[str],
    known_ref_ids: set[str],
    generated_at: str,
) -> ExplainResponse | None:
    api_key = settings.gemini_api_key.get_secret_value().strip()
    user_prompt = build_explain_user_prompt(facts)
    server_timeout_ms = max(10_000, math.ceil(settings.ai_timeout_seconds * 1000) + 2000)
    deadline = time.monotonic() + settings.ai_timeout_seconds
    models_to_try = _resolve_candidate_models(settings)

    for index, model_name in enumerate(models_to_try):
        remaining = deadline - time.monotonic()
        if remaining <= 0.1:
            logger.warning(
                "Gemini explainer timed out (budget=%.1fs, context=%s, facility=%s, medicine=%s)",
                settings.ai_timeout_seconds,
                request.context_type,
                facts.focus_facility_id,
                facts.focus_medicine_id,
            )
            return None

        try:
            payload = await asyncio.wait_for(
                asyncio.to_thread(
                    _invoke_gemini_sync,
                    api_key=api_key,
                    model_name=model_name,
                    user_prompt=user_prompt,
                    server_timeout_ms=server_timeout_ms,
                ),
                timeout=remaining,
            )
            result = _to_validated_explain_response(
                payload,
                allowed_facility_ids=known_fac_ids,
                allowed_reference_ids=known_ref_ids,
                generated_at=generated_at,
            )
            logger.info(
                "Explain generated via Gemini (model=%s, context=%s, facility=%s, medicine=%s)",
                model_name,
                request.context_type,
                facts.focus_facility_id,
                facts.focus_medicine_id,
            )
            return result
        except TimeoutError:
            logger.warning(
                "Gemini call exceeded %.1fs timeout (model=%s, context=%s); falling back to rules",
                settings.ai_timeout_seconds,
                model_name,
                request.context_type,
            )
            return None
        except (ValidationError, ValueError, json.JSONDecodeError) as exc:
            logger.warning(
                "Gemini output failed schema validation (error=%s, context=%s); falling back to rules",
                type(exc).__name__,
                request.context_type,
            )
            return None
        except Exception as exc:
            has_next = index + 1 < len(models_to_try)
            if has_next and _is_deprecated_model_not_found(exc):
                with _DEPRECATED_LOCK:
                    _DEPRECATED_MODELS.add(model_name)
                logger.info(
                    "Primary Gemini model %s returned 404 unavailable; retrying configured fallback model %s",
                    model_name,
                    models_to_try[index + 1],
                )
                continue
            logger.warning(
                "Gemini call failed (error=%s, context=%s); falling back to rules",
                type(exc).__name__,
                request.context_type,
            )
            return None
    return None


async def generate_explanation(
    store: ScenarioStore,
    request: ExplainRequest,
    *,
    settings: Settings,
    thresholds: RiskThresholds | None = None,
    cache: ExplainMemoryCache | None = None,
) -> ExplainResponse:
    """
    Generate an explainable supply-chain decision brief backed by Gemini when
    configured and healthy, falling back deterministically to `source="rules"`.
    """
    effective_thresholds = thresholds or RiskThresholds(
        critical_days=settings.risk_critical_days,
        high_days=settings.risk_high_days,
        medium_days=settings.risk_medium_days,
    )
    active_cache = cache if cache is not None else _EXPLAIN_CACHE
    facts, analysis_focus = _collect_grounded_facts(
        store,
        request,
        settings=settings,
        thresholds=effective_thresholds,
    )
    cache_key, known_fac_ids, known_ref_ids = _snapshot_cache_context(
        store, request, facts, analysis_focus, settings
    )

    cached = active_cache.get(cache_key)
    if cached is not None:
        logger.info(
            "Explain cache hit (scenario=%s, context=%s, facility=%s, medicine=%s, source=%s)",
            store.scenario,
            request.context_type,
            facts.focus_facility_id,
            facts.focus_medicine_id,
            cached.source,
        )
        return cached

    generated_at = datetime.now(UTC).isoformat().replace("+00:00", "Z")
    result: ExplainResponse | None = None
    if settings.has_gemini_key:
        result = await _try_gemini_models(
            facts=facts,
            request=request,
            settings=settings,
            known_fac_ids=known_fac_ids,
            known_ref_ids=known_ref_ids,
            generated_at=generated_at,
        )

    if result is None:
        result = build_rule_based_explanation(facts, generated_at=generated_at)
        if not settings.has_gemini_key:
            logger.info(
                "Explain generated via rules (no key configured; context=%s, facility=%s, medicine=%s)",
                request.context_type,
                facts.focus_facility_id,
                facts.focus_medicine_id,
            )

    active_cache.set(cache_key, result, settings.ai_cache_ttl_seconds)
    return result


__all__ = [
    "ExplainMemoryCache",
    "_GeminiAffectedFacility",
    "_GeminiExplainPayload",
    "_GeminiFactor",
    "_GeminiRecommendedAction",
    "_collect_grounded_facts",
    "_invoke_gemini_sync",
    "build_rule_based_explanation",
    "clear_explain_cache",
    "generate_explanation",
]
