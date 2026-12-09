"""Scenario snapshot and donor surplus workspace builder for redistribution."""

from __future__ import annotations

import math
from collections import defaultdict
from dataclasses import dataclass

from app.data.records import BatchRecord, ScenarioStore
from app.models.analytics import (
    ExpiryResponse,
    ExpiryRiskBatch,
    ForecastItem,
    ForecastResponse,
)
from app.services.expiry import ExpiryQuery, build_expiry_for_store
from app.services.forecasting import (
    ForecastQuery,
    RiskThresholds,
    build_forecasts_for_store,
)
from app.services.redistribution_models import MatchingWorkspace, RedistributionConfig


@dataclass(frozen=True, slots=True)
class WorkspaceInitInput:
    """Inputs required to snapshot scenario state for redistribution matching."""

    store: ScenarioStore
    cfg: RedistributionConfig
    effective_thresholds: RiskThresholds
    forecast_resp: ForecastResponse | None = None
    expiry_resp: ExpiryResponse | None = None


def _compute_donor_expected_use_until_expiry(
    near_expiry_batches: list[ExpiryRiskBatch],
) -> int:
    return sum(
        max(0, b.projected_usage_before_expiry)
        for b in near_expiry_batches
        if b.days_to_expiry > 0
    )


def _collect_active_batches(store: ScenarioStore, ws: MatchingWorkspace) -> None:
    batches_by_pair: dict[tuple[str, str], list[BatchRecord]] = defaultdict(list)
    pair_stock: dict[tuple[str, str], int] = defaultdict(int)
    for batch in store.batches:
        if batch.quantity <= 0 or (batch.expiry_date - store.as_of_date).days <= 0:
            continue
        pair = (batch.facility_id, batch.medicine_id)
        batches_by_pair[pair].append(batch)
        pair_stock[pair] += batch.quantity
        ws.batch_remaining[(batch.facility_id, batch.medicine_id, batch.batch_id)] = (
            batch.quantity
        )
    for pair_batches in batches_by_pair.values():
        pair_batches.sort(key=lambda b: (b.expiry_date, b.received_date, b.batch_id))
    ws.batches_by_pair = dict(batches_by_pair)
    ws.pair_stock = dict(pair_stock)


def _compute_donor_balances(
    ws: MatchingWorkspace,
    near_expiry_by_pair: dict[tuple[str, str], list[ExpiryRiskBatch]],
    cfg: RedistributionConfig,
) -> None:
    for pair, stock in ws.pair_stock.items():
        fc = ws.fc_by_pair.get(pair)
        avg_daily = fc.avg_daily_consumption if fc else 0.0
        safety_units = math.ceil(cfg.safety_stock_days * avg_daily)
        expected_use = _compute_donor_expected_use_until_expiry(
            near_expiry_by_pair.get(pair, [])
        )
        ws.donor_safety[pair] = safety_units
        ws.donor_surplus[pair] = max(0, stock - safety_units - expected_use)


def _index_expiry_and_batches(
    store: ScenarioStore,
    ws: MatchingWorkspace,
    active_expiry: ExpiryResponse,
    cfg: RedistributionConfig,
) -> None:
    near_expiry_by_pair: dict[tuple[str, str], list[ExpiryRiskBatch]] = defaultdict(list)
    for eb in active_expiry.batches:
        near_expiry_by_pair[(eb.facility_id, eb.medicine_id)].append(eb)
        ws.expiring_units_by_batch[(eb.facility_id, eb.medicine_id, eb.batch_id)] = (
            eb.units_likely_to_expire
        )
    _collect_active_batches(store, ws)
    _compute_donor_balances(ws, near_expiry_by_pair, cfg)


def prepare_matching_workspace(
    params: WorkspaceInitInput,
) -> tuple[MatchingWorkspace, list[ForecastItem]]:
    """Build reusable indexing workspace for greedy donor-recipient matching."""
    active_forecasts = params.forecast_resp or build_forecasts_for_store(
        params.store, ForecastQuery(thresholds=params.effective_thresholds)
    )
    reusable_expiry = (
        params.expiry_resp is not None
        and params.expiry_resp.horizon_days == params.cfg.expiry_horizon_days
    )
    active_expiry = (
        params.expiry_resp
        if reusable_expiry and params.expiry_resp is not None
        else build_expiry_for_store(
            params.store,
            ExpiryQuery(
                horizon_days=params.cfg.expiry_horizon_days,
                thresholds=params.effective_thresholds,
                forecast_resp=active_forecasts,
            ),
        )
    )
    ws = MatchingWorkspace(
        as_of_date=params.store.as_of_date,
        fac_map={fac.facility_id: fac for fac in params.store.facilities},
        facilities_list=list(params.store.facilities),
        medicines_map=params.store.medicines,
        distances=dict(params.store.distances),
        fc_by_pair={
            (fc.facility_id, fc.medicine_id): fc for fc in active_forecasts.forecasts
        },
    )
    _index_expiry_and_batches(params.store, ws, active_expiry, params.cfg)
    return ws, active_forecasts.forecasts
