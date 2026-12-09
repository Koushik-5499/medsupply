"""Explainable Gemini decision-intelligence orchestrator with deterministic fallback."""

from __future__ import annotations

import logging
import threading
import time
from collections import OrderedDict
from dataclasses import dataclass
from datetime import UTC, datetime

from app.core.config import Settings
from app.data.records import ScenarioStore
from app.models.analytics import ExplainRequest, ExplainResponse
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
    clear_deprecated_models,
    try_gemini_models,
)
from app.services.gemini_client import (
    invoke_gemini_sync as _invoke_gemini_sync,
)
from app.services.prompts import AnalysisFocus, GroundedSupplyFacts

logger = logging.getLogger("medsupply")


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
        """Return deep copy of cached response if present and unexpired."""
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
        """Store deep copy of response under key with LRU eviction and TTL."""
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
        """Clear all cached entries."""
        with self._lock:
            self._entries.clear()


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
    """Collect validated supply facts for the requested explanation context."""
    return collect_grounded_facts(
        store, request, settings=settings, thresholds=thresholds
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
        result = await try_gemini_models(
            facts=facts,
            request=request,
            settings=settings,
            known_fac_ids=known_fac_ids,
            known_ref_ids=known_ref_ids,
            generated_at=generated_at,
            invoke_fn=_invoke_gemini_sync,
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
