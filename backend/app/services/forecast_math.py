"""Pure mathematical primitives for EWMA demand, trend, confidence, and risk classification."""

from __future__ import annotations

import math
from collections import defaultdict
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date, timedelta

from app.data.records import ConsumptionRecord
from app.models.common import ConsumptionTrend, RiskLevel

DEFAULT_FORECAST_WINDOW_DAYS = 60
EWMA_WINDOW_POINTS = 30
EWMA_SEED_MAX_DAYS = 7
DAYS_PER_WEEK = 7
MIN_WEEKDAY_SAMPLES = 3
MIN_WEEKDAY_HISTORY_DAYS = 28
MIN_WEEKDAY_CV = 0.08
MIN_DAILY_FACTOR = 0.5
MAX_DAILY_FACTOR = 1.5
MIN_HORIZON_MULT = 0.75
MAX_HORIZON_MULT = 1.35
CONFIDENCE_FLOOR = 0.2
CONFIDENCE_CEIL = 0.98
CONFIDENCE_BASE = 0.25
CONFIDENCE_WEIGHT = 0.70
CONFIDENCE_VOLUME_DAYS = 30.0
CONFIDENCE_STABILITY_FLOOR = 0.35
CONFIDENCE_CV_PENALTY = 0.25
CONFIDENCE_STABILITY_DAYS = 14
CONFIDENCE_ZERO_HIGH = 0.85
CONFIDENCE_ZERO_LOW = 0.5
TREND_RECENT_DAYS = 14
TREND_INCREASE_RATIO = 1.12
TREND_DECREASE_RATIO = 0.88
PROJECTED_HORIZON_DAYS = 30


@dataclass(frozen=True, slots=True)
class RiskThresholds:
    """Configurable stockout-horizon risk thresholds in days."""

    critical_days: float = 4.0
    high_days: float = 7.0
    medium_days: float = 14.0


def classify_risk_level(
    days_to_stockout: float | None,
    thresholds: RiskThresholds | None = None,
) -> RiskLevel:
    """Map predicted days of cover to critical/high/medium/low risk."""
    cfg = thresholds or RiskThresholds()
    if days_to_stockout is None:
        return "low"
    if days_to_stockout <= cfg.critical_days:
        return "critical"
    if days_to_stockout <= cfg.high_days:
        return "high"
    if days_to_stockout <= cfg.medium_days:
        return "medium"
    return "low"


def compute_ewma(values: Sequence[float], alpha: float | None = None) -> float:
    """Compute an EWMA over up to the trailing 30 points seeded from early days."""
    if not values:
        return 0.0
    trailing = [max(0.0, float(v)) for v in values[-EWMA_WINDOW_POINTS:]]
    n = len(trailing)
    smoothing = alpha if alpha is not None else 2.0 / (n + 1.0)
    seed_len = min(EWMA_SEED_MAX_DAYS, n)
    ema = sum(trailing[:seed_len]) / seed_len
    for value in trailing:
        ema = smoothing * value + (1.0 - smoothing) * ema
    return ema


def _has_sufficient_weekday_samples(buckets: dict[int, list[int]]) -> bool:
    if len(buckets) < DAYS_PER_WEEK:
        return False
    return all(len(samples) >= MIN_WEEKDAY_SAMPLES for samples in buckets.values())


def _compute_weekday_factors(buckets: dict[int, list[int]]) -> dict[int, float] | None:
    if not _has_sufficient_weekday_samples(buckets):
        return None
    weekday_means = {day: sum(vals) / len(vals) for day, vals in buckets.items()}
    overall_mean = sum(weekday_means.values()) / float(DAYS_PER_WEEK)
    if overall_mean <= 0:
        return None
    variance = sum((m - overall_mean) ** 2 for m in weekday_means.values()) / float(DAYS_PER_WEEK)
    if math.sqrt(variance) / overall_mean < MIN_WEEKDAY_CV:
        return None
    return {
        day: max(MIN_DAILY_FACTOR, min(MAX_DAILY_FACTOR, mean / overall_mean))
        for day, mean in weekday_means.items()
    }


def compute_weekday_multiplier(
    history: Sequence[ConsumptionRecord],
    as_of_date: date,
    horizon_days: int = DAYS_PER_WEEK,
) -> float:
    """Compute a weekday adjustment factor when >=28 days show weekly seasonality."""
    if len(history) < MIN_WEEKDAY_HISTORY_DAYS or horizon_days <= 0:
        return 1.0
    buckets: dict[int, list[int]] = defaultdict(list)
    for point in history:
        buckets[point.date.weekday()].append(max(0, point.units_consumed))
    factors = _compute_weekday_factors(buckets)
    if factors is None:
        return 1.0
    upcoming = [
        factors[(as_of_date + timedelta(days=offset)).weekday()]
        for offset in range(1, horizon_days + 1)
    ]
    return max(MIN_HORIZON_MULT, min(MAX_HORIZON_MULT, sum(upcoming) / len(upcoming)))


def _compute_stability_score(values: list[int], mean: float, count: int) -> float:
    if mean <= 0:
        return CONFIDENCE_ZERO_HIGH if count >= CONFIDENCE_STABILITY_DAYS else CONFIDENCE_ZERO_LOW
    variance = sum((v - mean) ** 2 for v in values) / count
    cv = math.sqrt(variance) / mean
    return max(CONFIDENCE_STABILITY_FLOOR, 1.0 - cv * CONFIDENCE_CV_PENALTY)


def compute_confidence(history: Sequence[ConsumptionRecord]) -> float:
    """Compute [0.20, 0.98] forecast confidence from data volume and demand stability."""
    count = len(history)
    if count == 0:
        return CONFIDENCE_FLOOR
    values = [max(0, p.units_consumed) for p in history]
    volume_score = min(1.0, count / CONFIDENCE_VOLUME_DAYS)
    mean = sum(values) / count
    stability_score = _compute_stability_score(values, mean, count)
    confidence = CONFIDENCE_BASE + CONFIDENCE_WEIGHT * volume_score * stability_score
    return round(max(CONFIDENCE_FLOOR, min(CONFIDENCE_CEIL, confidence)), 2)


def _classify_ratio_trend(recent_avg: float, prior_avg: float) -> ConsumptionTrend:
    if prior_avg <= 0:
        return "increasing" if recent_avg > 0 else "stable"
    if recent_avg > prior_avg * TREND_INCREASE_RATIO:
        return "increasing"
    if recent_avg < prior_avg * TREND_DECREASE_RATIO:
        return "decreasing"
    return "stable"


def detect_trend(history: Sequence[ConsumptionRecord]) -> tuple[float, ConsumptionTrend]:
    """Compare trailing 14 days against prior history to classify demand trend."""
    if not history:
        return 0.0, "stable"
    recent = history[-TREND_RECENT_DAYS:]
    recent_avg = round(sum(p.units_consumed for p in recent) / len(recent), 2)
    prior = history[:-TREND_RECENT_DAYS]
    if not prior:
        return recent_avg, "stable"
    prior_avg = sum(p.units_consumed for p in prior) / len(prior)
    return recent_avg, _classify_ratio_trend(recent_avg, prior_avg)
