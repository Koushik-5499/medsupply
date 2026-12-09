"""Thread-safe bounded LRU TTL cache and options for explain responses."""

from __future__ import annotations

import threading
import time
from collections import OrderedDict
from dataclasses import dataclass

from app.models.analytics import ExplainResponse
from app.services.forecasting import RiskThresholds


@dataclass(slots=True)
class _CacheEntry:
    expires_at: float
    value: ExplainResponse


@dataclass(frozen=True, slots=True)
class ExplainOptions:
    """Optional threshold and cache overrides for explanation generation."""

    thresholds: RiskThresholds | None = None
    cache: ExplainMemoryCache | None = None


class ExplainMemoryCache:
    """Thread-safe bounded in-memory TTL cache for identical explain requests."""

    def __init__(self, *, max_entries: int = 64) -> None:
        """Initialize bounded LRU cache storage protected by a lock."""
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
