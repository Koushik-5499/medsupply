"""Stockout forecasting engine built on trailing EWMA and weekday seasonality."""

from __future__ import annotations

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
from app.models.common import RiskLevel, ScenarioId
from app.services.forecast_math import (
    DAYS_PER_WEEK,
    DEFAULT_FORECAST_WINDOW_DAYS,
    EWMA_WINDOW_POINTS,
    PROJECTED_HORIZON_DAYS,
    RiskThresholds,
    classify_risk_level,
    compute_confidence,
    compute_ewma,
    compute_weekday_multiplier,
    detect_trend,
)

__all__ = [
    "ForecastInputSnapshot",
    "ForecastQuery",
    "PairForecastInput",
    "RiskThresholds",
    "build_forecasts_for_store",
    "classify_risk_level",
    "compute_confidence",
    "compute_ewma",
    "compute_weekday_multiplier",
    "detect_trend",
    "forecast_pair",
]


@dataclass(frozen=True, slots=True)
class PairForecastInput:
    """Inputs required to compute a stockout forecast for one facility-medicine pair."""

    facility_id: str
    facility_name: str
    medicine_id: str
    medicine_name: str
    current_stock: int
    history: Sequence[ConsumptionRecord]
    as_of_date: date
    window_days: int = DEFAULT_FORECAST_WINDOW_DAYS
    thresholds: RiskThresholds | None = None
    include_history: bool = False


@dataclass(frozen=True, slots=True)
class ForecastQuery:
    """Filter and window configuration for scenario-wide stockout forecasting."""

    facility_id: str | None = None
    medicine_id: str | None = None
    risk_level: RiskLevel | None = None
    window_days: int = DEFAULT_FORECAST_WINDOW_DAYS
    include_history: bool = False
    thresholds: RiskThresholds | None = None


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


def _resolve_stockout_horizon(
    current_stock: int,
    forecast_daily_use: float,
    as_of_date: date,
) -> tuple[float | None, str | None]:
    if current_stock <= 0:
        return 0.0, as_of_date.isoformat()
    if forecast_daily_use <= 0:
        return None, None
    raw_days = current_stock / forecast_daily_use
    predicted_date = (as_of_date + timedelta(days=math.floor(raw_days))).isoformat()
    return round(raw_days, 1), predicted_date


def forecast_pair(params: PairForecastInput) -> ForecastItem:
    """Produce a single stockout forecast purely from inputs without any I/O."""
    ordered_history = sorted(params.history, key=lambda p: p.date)
    scoped_history = (
        ordered_history[-params.window_days:]
        if params.window_days > 0
        else ordered_history
    )
    ewma_window = scoped_history[-EWMA_WINDOW_POINTS:]

    base_ewma = compute_ewma([p.units_consumed for p in ewma_window])
    weekday_mult = compute_weekday_multiplier(
        scoped_history, params.as_of_date, horizon_days=DAYS_PER_WEEK
    )
    forecast_daily_use = round(base_ewma * weekday_mult, 2)

    recent_14d_avg, trend = detect_trend(scoped_history)
    confidence = compute_confidence(scoped_history)
    days_to_stockout, predicted_date = _resolve_stockout_horizon(
        params.current_stock, forecast_daily_use, params.as_of_date
    )
    risk = classify_risk_level(days_to_stockout, params.thresholds)

    history_points = (
        [
            ConsumptionPoint(date=p.date.isoformat(), units_consumed=p.units_consumed)
            for p in scoped_history
        ]
        if params.include_history
        else None
    )
    return ForecastItem(
        facility_id=params.facility_id,
        facility_name=params.facility_name,
        medicine_id=params.medicine_id,
        medicine_name=params.medicine_name,
        current_stock=params.current_stock,
        avg_daily_consumption=forecast_daily_use,
        recent_14d_avg=recent_14d_avg,
        consumption_trend=trend,
        days_to_stockout=days_to_stockout,
        predicted_stockout_date=predicted_date,
        risk_level=risk,
        confidence=confidence,
        history_days_used=len(scoped_history),
        projected_consumption_30d=math.ceil(forecast_daily_use * PROJECTED_HORIZON_DAYS),
        history=history_points,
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
    query: ForecastQuery,
) -> ForecastItem:
    fac = snap.fac_map.get(fac_id)
    med = snap.medicines_map.get(med_id)
    return forecast_pair(
        PairForecastInput(
            facility_id=fac_id,
            facility_name=fac.name if fac else fac_id,
            medicine_id=med_id,
            medicine_name=med.name if med else med_id,
            current_stock=snap.stock_by_pair.get((fac_id, med_id), 0),
            history=snap.consumption_copy.get((fac_id, med_id), []),
            as_of_date=snap.as_of_date,
            window_days=query.window_days,
            thresholds=query.thresholds,
            include_history=query.include_history,
        )
    )


def build_forecasts_for_store(
    store: ScenarioStore,
    query: ForecastQuery | None = None,
) -> ForecastResponse:
    """Compute urgency-sorted forecasts across all stocked pairs in an in-memory store."""
    cfg = query or ForecastQuery()
    snap = _snapshot_forecast_inputs(store)
    forecasts = [
        _evaluate_pair_forecast(snap, fac_id, med_id, cfg)
        for fac_id, med_id in _filter_forecast_pairs(
            snap.all_pairs, cfg.facility_id, cfg.medicine_id
        )
    ]
    if cfg.risk_level:
        forecasts = [item for item in forecasts if item.risk_level == cfg.risk_level]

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
        window_days=cfg.window_days,
        summary=_summarize_forecast_risks(forecasts),
        forecasts=forecasts,
    )
