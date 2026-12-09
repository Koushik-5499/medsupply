import math
from collections import defaultdict
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date, timedelta

from app.data.records import (
    ConsumptionRecord,
    FacilityRecord,
    MedicineRecord,
    ScenarioStore,
)
from app.models.analytics import ConsumptionPoint, ForecastItem, ForecastResponse
from app.models.common import ConsumptionTrend, RiskLevel, ScenarioId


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
    """
    Compute an exponentially weighted moving average over up to the trailing 30 points.
    Initialized from the early slice mean so Day-0 outliers do not dominate short series.
    """
    if not values:
        return 0.0
    trailing = [max(0.0, float(v)) for v in values[-30:]]
    n = len(trailing)
    smoothing = alpha if alpha is not None else 2.0 / (n + 1.0)
    seed_len = min(7, n)
    ema = sum(trailing[:seed_len]) / seed_len
    for value in trailing:
        ema = smoothing * value + (1.0 - smoothing) * ema
    return ema


def _compute_weekday_factors(buckets: dict[int, list[int]]) -> dict[int, float] | None:
    if len(buckets) < 7 or any(len(samples) < 3 for samples in buckets.values()):
        return None
    weekday_means = {day: sum(vals) / len(vals) for day, vals in buckets.items()}
    overall_mean = sum(weekday_means.values()) / 7.0
    if overall_mean <= 0:
        return None
    variance = sum((m - overall_mean) ** 2 for m in weekday_means.values()) / 7.0
    if math.sqrt(variance) / overall_mean < 0.08:
        return None
    return {day: max(0.5, min(1.5, mean / overall_mean)) for day, mean in weekday_means.items()}


def compute_weekday_multiplier(
    history: Sequence[ConsumptionRecord],
    as_of_date: date,
    horizon_days: int = 7,
) -> float:
    """
    Return a weekday adjustment multiplier when >=28 days of history exhibit
    a measurable weekday demand pattern (weekday CV >= 0.08); otherwise 1.0.
    """
    if len(history) < 28 or horizon_days <= 0:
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
    return max(0.75, min(1.35, sum(upcoming) / len(upcoming)))


def compute_confidence(history: Sequence[ConsumptionRecord]) -> float:
    """Compute [0.20, 0.98] forecast confidence from data volume and demand stability."""
    n = len(history)
    if n == 0:
        return 0.2

    values = [max(0, p.units_consumed) for p in history]
    volume_score = min(1.0, n / 30.0)
    mean = sum(values) / n

    if mean > 0:
        variance = sum((v - mean) ** 2 for v in values) / n
        cv = math.sqrt(variance) / mean
        stability_score = max(0.35, 1.0 - cv * 0.25)
    else:
        stability_score = 0.85 if n >= 14 else 0.5

    confidence = 0.25 + 0.70 * volume_score * stability_score
    return round(max(0.2, min(0.98, confidence)), 2)


def detect_trend(history: Sequence[ConsumptionRecord]) -> tuple[float, ConsumptionTrend]:
    """Compare trailing 14 days against prior history to classify demand trend."""
    if not history:
        return 0.0, "stable"

    recent = history[-14:]
    recent_avg = round(sum(p.units_consumed for p in recent) / len(recent), 2)
    prior = history[:-14]
    if not prior:
        return recent_avg, "stable"

    prior_avg = sum(p.units_consumed for p in prior) / len(prior)
    if prior_avg <= 0:
        return recent_avg, ("increasing" if recent_avg > 0 else "stable")

    if recent_avg > prior_avg * 1.12:
        return recent_avg, "increasing"
    if recent_avg < prior_avg * 0.88:
        return recent_avg, "decreasing"
    return recent_avg, "stable"


def forecast_pair(
    *,
    facility_id: str,
    facility_name: str,
    medicine_id: str,
    medicine_name: str,
    current_stock: int,
    history: Sequence[ConsumptionRecord],
    as_of_date: date,
    window_days: int = 60,
    thresholds: RiskThresholds | None = None,
    include_history: bool = False,
) -> ForecastItem:
    """Produce a single stockout forecast purely from inputs without any I/O."""
    ordered_history = sorted(history, key=lambda p: p.date)
    scoped_history = (
        ordered_history[-window_days:] if window_days > 0 else ordered_history
    )
    ewma_window = scoped_history[-30:]

    base_ewma = compute_ewma([p.units_consumed for p in ewma_window])
    weekday_mult = compute_weekday_multiplier(scoped_history, as_of_date, horizon_days=7)
    forecast_daily_use = round(base_ewma * weekday_mult, 2)

    recent_14d_avg, trend = detect_trend(scoped_history)
    confidence = compute_confidence(scoped_history)

    if current_stock <= 0:
        days_to_stockout: float | None = 0.0
        predicted_date: str | None = as_of_date.isoformat()
    elif forecast_daily_use <= 0:
        days_to_stockout = None
        predicted_date = None
    else:
        raw_days = current_stock / forecast_daily_use
        days_to_stockout = round(raw_days, 1)
        predicted_date = (
            as_of_date + timedelta(days=math.floor(raw_days))
        ).isoformat()

    risk = classify_risk_level(days_to_stockout, thresholds)

    return ForecastItem(
        facility_id=facility_id,
        facility_name=facility_name,
        medicine_id=medicine_id,
        medicine_name=medicine_name,
        current_stock=current_stock,
        avg_daily_consumption=forecast_daily_use,
        recent_14d_avg=recent_14d_avg,
        consumption_trend=trend,
        days_to_stockout=days_to_stockout,
        predicted_stockout_date=predicted_date,
        risk_level=risk,
        confidence=confidence,
        history_days_used=len(scoped_history),
        projected_consumption_30d=math.ceil(forecast_daily_use * 30),
        history=(
            [
                ConsumptionPoint(date=p.date.isoformat(), units_consumed=p.units_consumed)
                for p in scoped_history
            ]
            if include_history
            else None
        ),
    )


def _filter_forecast_pairs(
    all_pairs: list[tuple[str, str]],
    facility_id: str | None,
    medicine_id: str | None,
) -> list[tuple[str, str]]:
    return [
        (fac_id, med_id)
        for fac_id, med_id in all_pairs
        if (not facility_id or fac_id == facility_id)
        and (not medicine_id or med_id == medicine_id)
    ]


@dataclass(frozen=True, slots=True)
class ForecastInputSnapshot:
    """Thread-safe immutable snapshot of scenario inputs for stockout forecasting."""

    fac_map: dict[str, FacilityRecord]
    stock_by_pair: dict[tuple[str, str], int]
    all_pairs: list[tuple[str, str]]
    as_of_date: date
    consumption_copy: dict[tuple[str, str], list[ConsumptionRecord]]
    medicines_map: dict[str, MedicineRecord]
    scenario_id: ScenarioId


def _snapshot_forecast_inputs(store: ScenarioStore) -> ForecastInputSnapshot:
    with store.lock:
        fac_map = {f.facility_id: f for f in store.facilities}
        stock_by_pair: dict[tuple[str, str], int] = defaultdict(int)
        for batch in store.batches:
            stock_by_pair[(batch.facility_id, batch.medicine_id)] += batch.quantity
        all_pairs = sorted(set(stock_by_pair.keys()) | set(store.consumption.keys()))
        return ForecastInputSnapshot(
            fac_map=fac_map,
            stock_by_pair=stock_by_pair,
            all_pairs=all_pairs,
            as_of_date=store.as_of_date,
            consumption_copy={k: list(v) for k, v in store.consumption.items()},
            medicines_map=store.medicines,
            scenario_id=store.scenario,
        )


def _summarize_forecast_risks(forecasts: list[ForecastItem]) -> dict[RiskLevel, int]:
    return {
        level: sum(1 for item in forecasts if item.risk_level == level)
        for level in ("critical", "high", "medium", "low")
    }


def _evaluate_pair_forecast(
    snap: ForecastInputSnapshot,
    fac_id: str,
    med_id: str,
    window_days: int,
    thresholds: RiskThresholds | None,
    include_history: bool,
) -> ForecastItem:
    fac = snap.fac_map.get(fac_id)
    med = snap.medicines_map.get(med_id)
    return forecast_pair(
        facility_id=fac_id,
        facility_name=fac.name if fac else fac_id,
        medicine_id=med_id,
        medicine_name=med.name if med else med_id,
        current_stock=snap.stock_by_pair.get((fac_id, med_id), 0),
        history=snap.consumption_copy.get((fac_id, med_id), []),
        as_of_date=snap.as_of_date,
        window_days=window_days,
        thresholds=thresholds,
        include_history=include_history,
    )


def build_forecasts_for_store(
    store: ScenarioStore,
    *,
    facility_id: str | None = None,
    medicine_id: str | None = None,
    risk_level: RiskLevel | None = None,
    window_days: int = 60,
    include_history: bool = False,
    thresholds: RiskThresholds | None = None,
) -> ForecastResponse:
    """Compute urgency-sorted forecasts across all stocked pairs in an in-memory store."""
    snap = _snapshot_forecast_inputs(store)
    forecasts = [
        _evaluate_pair_forecast(
            snap, fac_id, med_id, window_days, thresholds, include_history
        )
        for fac_id, med_id in _filter_forecast_pairs(
            snap.all_pairs, facility_id, medicine_id
        )
    ]
    if risk_level:
        forecasts = [item for item in forecasts if item.risk_level == risk_level]

    forecasts.sort(
        key=lambda item: (
            item.days_to_stockout if item.days_to_stockout is not None else float("inf"),
            item.facility_id,
            item.medicine_id,
        )
    )
    return ForecastResponse(
        scenario=snap.scenario_id,
        as_of_date=snap.as_of_date.isoformat(),
        window_days=window_days,
        summary=_summarize_forecast_risks(forecasts),
        forecasts=forecasts,
    )

