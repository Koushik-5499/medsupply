"""Explainable Gemini decision-intelligence orchestrator with deterministic fallback."""

from __future__ import annotations

import logging
from datetime import UTC, datetime

from app.core.config import Settings
from app.data.records import ScenarioStore
from app.models.analytics import ExplainRequest, ExplainResponse
from app.services.explain_cache import ExplainMemoryCache, ExplainOptions
from app.services.explain_facts import (
    collect_grounded_facts,
    compute_store_fingerprint,
)
from app.services.explain_rules import build_rule_based_explanation
from app.services.forecasting import RiskThresholds
from app.services.gemini_client import (
    GeminiAffectedFacility as _GeminiAffectedFacility,
)
from app.services.gemini_client import (
    GeminiExplainPayload as _GeminiExplainPayload,
)
from app.services.gemini_client import (
    GeminiFactor as _GeminiFactor,
)
from app.services.gemini_client import (
    GeminiRecommendedAction as _GeminiRecommendedAction,
)
from app.services.gemini_client import (
    GeminiRequestContext,
    clear_deprecated_models,
    try_gemini_models,
)
from app.services.gemini_client import (
    invoke_gemini_sync as _invoke_gemini_sync,
)
from app.services.prompts import AnalysisFocus, GroundedSupplyFacts

__all__ = [
    "ExplainMemoryCache",
    "ExplainOptions",
    "RiskThresholds",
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

logger = logging.getLogger("medsupply")
_EXPLAIN_CACHE = ExplainMemoryCache()


def clear_explain_cache() -> None:
    """Clear the shared in-memory explanation cache and model fallback memory."""
    _EXPLAIN_CACHE.clear()
    clear_deprecated_models()


def _collect_grounded_facts(
    store: ScenarioStore,
    request: ExplainRequest,
    *,
    settings: Settings,
    thresholds: RiskThresholds,
) -> tuple[GroundedSupplyFacts, AnalysisFocus]:
    return collect_grounded_facts(
        store, request, settings=settings, thresholds=thresholds
    )


def _collect_known_ids(
    store: ScenarioStore, facts: GroundedSupplyFacts
) -> tuple[str, set[str], set[str], str]:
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
        return fingerprint, known_fac_ids, known_ref_ids, store.scenario


def _snapshot_cache_context(
    store: ScenarioStore,
    request: ExplainRequest,
    facts: GroundedSupplyFacts,
    settings: Settings,
) -> tuple[str, set[str], set[str]]:
    fingerprint, known_fac_ids, known_ref_ids, store_scenario = _collect_known_ids(
        store, facts
    )
    provider_mode = "ai" if settings.has_gemini_key else "rules"
    cache_key = "|".join(
        (
            store_scenario,
            fingerprint,
            request.context_type,
            facts.focus_facility_id or "",
            facts.focus_medicine_id or "",
            facts.focus_batch_id or "",
            facts.focus_entity_id or "",
            facts.analysis_focus,
            provider_mode,
            settings.gemini_model,
        )
    )
    return cache_key, known_fac_ids, known_ref_ids


def _resolve_thresholds(
    settings: Settings, override: RiskThresholds | None
) -> RiskThresholds:
    if override is not None:
        return override
    return RiskThresholds(
        critical_days=settings.risk_critical_days,
        high_days=settings.risk_high_days,
        medium_days=settings.risk_medium_days,
    )


async def _run_explanation_models(
    facts: GroundedSupplyFacts,
    request: ExplainRequest,
    settings: Settings,
    id_sets: tuple[set[str], set[str]],
) -> ExplainResponse:
    generated_at = datetime.now(UTC).isoformat().replace("+00:00", "Z")
    known_fac_ids, known_ref_ids = id_sets
    result: ExplainResponse | None = None
    if settings.has_gemini_key:
        result = await try_gemini_models(
            GeminiRequestContext(
                facts=facts,
                request=request,
                settings=settings,
                known_fac_ids=known_fac_ids,
                known_ref_ids=known_ref_ids,
                generated_at=generated_at,
                invoke_fn=_invoke_gemini_sync,
            )
        )
    if result is not None:
        return result

    fallback = build_rule_based_explanation(facts, generated_at=generated_at)
    if not settings.has_gemini_key:
        logger.info(
            "Explain generated via rules (no key configured; context=%s, facility=%s, medicine=%s)",
            request.context_type,
            facts.focus_facility_id,
            facts.focus_medicine_id,
        )
    return fallback


async def generate_explanation(
    store: ScenarioStore,
    request: ExplainRequest,
    settings: Settings,
    options: ExplainOptions | None = None,
) -> ExplainResponse:
    """Generate a Gemini explanation with deterministic rules fallback."""
    opts = options or ExplainOptions()
    active_cache = opts.cache if opts.cache is not None else _EXPLAIN_CACHE
    facts, _focus = _collect_grounded_facts(
        store,
        request,
        settings=settings,
        thresholds=_resolve_thresholds(settings, opts.thresholds),
    )
    cache_key, known_fac_ids, known_ref_ids = _snapshot_cache_context(
        store, request, facts, settings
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

    result = await _run_explanation_models(
        facts, request, settings, (known_fac_ids, known_ref_ids)
    )
    active_cache.set(cache_key, result, settings.ai_cache_ttl_seconds)
    return result
