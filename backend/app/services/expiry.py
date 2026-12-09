"""Scenario-wide expiry risk orchestrator built on pure FEFO simulation."""

from __future__ import annotations

from collections import defaultdict

from app.data.records import ScenarioStore, group_batches_by_pair
from app.models.analytics import (
    ExpiryResponse,
    ExpiryRiskBatch,
    ExpirySummary,
    ForecastItem,
    ForecastResponse,
)
from app.services.expiry_simulation import (
    ExpiryActionContext,
    ExpiryQuery,
    FefoSimulationInput,
    PairExpiryBuildInput,
    ShortageRecipientLookup,
    find_best_shortage_recipient,
    simulate_fefo_expiry_for_pair,
    suggest_expiry_action,
)
from app.services.forecasting import ForecastQuery, build_forecasts_for_store

__all__ = [
    "ExpiryActionContext",
    "ExpiryQuery",
    "FefoSimulationInput",
    "build_expiry_for_store",
    "simulate_fefo_expiry_for_pair",
    "suggest_expiry_action",
]


def _index_forecasts(
    active_forecasts: ForecastResponse,
) -> tuple[dict[tuple[str, str], ForecastItem], dict[str, list[ForecastItem]]]:
    forecast_by_pair: dict[tuple[str, str], ForecastItem] = {}
    forecasts_by_med: dict[str, list[ForecastItem]] = defaultdict(list)
    for item in active_forecasts.forecasts:
        forecast_by_pair[(item.facility_id, item.medicine_id)] = item
        forecasts_by_med[item.medicine_id].append(item)
    return forecast_by_pair, forecasts_by_med


def _pair_shortage_recipient(params: PairExpiryBuildInput, cold_req: bool) -> tuple[str, float] | None:
    if cold_req and not params.cold_chain_by_fac.get(params.fac_id, False):
        return None
    return find_best_shortage_recipient(
        ShortageRecipientLookup(
            donor_facility_id=params.fac_id,
            medicine_id=params.med_id,
            cold_chain_required=cold_req,
            cold_chain_by_fac=params.cold_chain_by_fac,
            forecasts_by_med=params.forecasts_by_med,
        )
    )


def _build_pair_expiry_batches(params: PairExpiryBuildInput) -> list[ExpiryRiskBatch]:
    fac_name = params.fac.name if params.fac else params.fac_id
    med_name = params.med.name if params.med else params.med_id
    unit_cost = params.med.unit_cost_usd if params.med else 1.0
    cold_req = params.med.cold_chain_required if params.med else False
    daily_use = (
        params.matched_forecast.avg_daily_consumption if params.matched_forecast else 0.0
    )
    return simulate_fefo_expiry_for_pair(
        FefoSimulationInput(
            facility_id=params.fac_id,
            facility_name=fac_name,
            medicine_id=params.med_id,
            medicine_name=med_name,
            batches=params.pair_batches,
            avg_daily_consumption=daily_use,
            as_of_date=params.as_of_date,
            unit_cost_usd=unit_cost,
            horizon_days=params.horizon_days,
            shortage_recipient=_pair_shortage_recipient(params, cold_req),
        )
    )


def _summarize_expiry_batches(at_risk_batches: list[ExpiryRiskBatch]) -> ExpirySummary:
    return ExpirySummary(
        at_risk_batches=len(at_risk_batches),
        total_units_likely_to_expire=sum(
            b.units_likely_to_expire for b in at_risk_batches
        ),
        estimated_wastage_value_usd=round(
            sum(b.estimated_wastage_value_usd for b in at_risk_batches), 2
        ),
    )


def build_expiry_for_store(
    store: ScenarioStore,
    query: ExpiryQuery | None = None,
) -> ExpiryResponse:
    """Analyze all batches in a store via FEFO simulation without performing I/O."""
    cfg = query or ExpiryQuery()
    with store.lock:
        fac_map = {f.facility_id: f for f in store.facilities}
        cold_chain_by_fac = {f.facility_id: f.cold_chain for f in store.facilities}
        active_forecasts = cfg.forecast_resp or build_forecasts_for_store(
            store, ForecastQuery(thresholds=cfg.thresholds)
        )
        batches_by_pair = group_batches_by_pair(
            store.batches, cfg.facility_id, cfg.medicine_id
        )
        medicines_map = store.medicines
        as_of_date = store.as_of_date
        scenario_id = store.scenario

    forecast_by_pair, forecasts_by_med = _index_forecasts(active_forecasts)
    at_risk_batches: list[ExpiryRiskBatch] = []

    for (fac_id, med_id), pair_batches in sorted(batches_by_pair.items()):
        at_risk_batches.extend(
            _build_pair_expiry_batches(
                PairExpiryBuildInput(
                    fac_id=fac_id,
                    med_id=med_id,
                    pair_batches=pair_batches,
                    fac=fac_map.get(fac_id),
                    med=medicines_map.get(med_id),
                    matched_forecast=forecast_by_pair.get((fac_id, med_id)),
                    cold_chain_by_fac=cold_chain_by_fac,
                    forecasts_by_med=forecasts_by_med,
                    as_of_date=as_of_date,
                    horizon_days=cfg.horizon_days,
                )
            )
        )

    at_risk_batches.sort(
        key=lambda b: (b.days_to_expiry, -b.units_likely_to_expire, b.facility_id, b.batch_id)
    )
    return ExpiryResponse(
        scenario=scenario_id,
        as_of_date=as_of_date.isoformat(),
        horizon_days=cfg.horizon_days,
        summary=_summarize_expiry_batches(at_risk_batches),
        batches=at_risk_batches,
    )
