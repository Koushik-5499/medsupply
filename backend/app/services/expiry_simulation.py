"""FEFO batch consumption simulation, action guidance, and recipient lookup."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date

from app.data.records import BatchRecord, FacilityRecord, MedicineRecord
from app.models.analytics import ExpiryRiskBatch, ForecastItem, ForecastResponse
from app.models.common import RiskLevel
from app.services.forecasting import RiskThresholds

DEFAULT_EXPIRY_HORIZON_DAYS = 30
IMMEDIATE_EXPIRY_ACTION_DAYS = 14
CRITICAL_EXPIRY_DAYS = 7
HIGH_EXPIRY_DAYS = 15
SHORTAGE_RECIPIENT_MAX_DAYS = 14.0
SORT_SENTINEL_DAYS = 999.0


@dataclass(frozen=True, slots=True)
class ExpiryActionContext:
    """Inputs used to recommend a wastage-minimizing expiry intervention."""

    quantity: int
    units_likely_to_expire: int
    days_to_expiry: int
    expiry_date: date
    avg_daily_consumption: float
    shortage_recipient: tuple[str, float] | None = None


@dataclass(frozen=True, slots=True)
class FefoSimulationInput:
    """Inputs for simulating FEFO consumption across one pair's batches."""

    facility_id: str
    facility_name: str
    medicine_id: str
    medicine_name: str
    batches: Sequence[BatchRecord]
    avg_daily_consumption: float
    as_of_date: date
    unit_cost_usd: float
    horizon_days: int = DEFAULT_EXPIRY_HORIZON_DAYS
    shortage_recipient: tuple[str, float] | None = None


@dataclass(frozen=True, slots=True)
class ShortageRecipientLookup:
    """Parameters for finding the highest-urgency shortage peer for excess stock."""

    donor_facility_id: str
    medicine_id: str
    cold_chain_required: bool
    cold_chain_by_fac: dict[str, bool]
    forecasts_by_med: dict[str, list[ForecastItem]]


@dataclass(frozen=True, slots=True)
class ExpiryQuery:
    """Filter and horizon options for scenario-wide expiry analysis."""

    facility_id: str | None = None
    medicine_id: str | None = None
    horizon_days: int = DEFAULT_EXPIRY_HORIZON_DAYS
    thresholds: RiskThresholds | None = None
    forecast_resp: ForecastResponse | None = None


@dataclass(frozen=True, slots=True)
class PairExpiryBuildInput:
    """Contextual metadata and forecast slice needed to analyze one pair's batches."""

    fac_id: str
    med_id: str
    pair_batches: list[BatchRecord]
    fac: FacilityRecord | None
    med: MedicineRecord | None
    matched_forecast: ForecastItem | None
    cold_chain_by_fac: dict[str, bool]
    forecasts_by_med: dict[str, list[ForecastItem]]
    as_of_date: date
    horizon_days: int


def suggest_expiry_action(ctx: ExpiryActionContext) -> str:
    """Recommend a wastage-minimizing action from expiry horizon and peer shortages."""
    if ctx.days_to_expiry <= 0:
        return (
            f"Return or quarantine — batch expired on {ctx.expiry_date.isoformat()}; "
            "remove from active dispensing immediately."
        )
    if ctx.units_likely_to_expire > 0 and ctx.shortage_recipient is not None:
        rec_name, rec_days = ctx.shortage_recipient
        return (
            f"Transfer {ctx.units_likely_to_expire} excess units to {rec_name} "
            f"(shortage risk: {rec_days:.1f}d cover) before {ctx.expiry_date.isoformat()}."
        )
    if ctx.units_likely_to_expire == 0:
        return (
            f"Prioritise use (FEFO) — dispense all {ctx.quantity} units locally within "
            f"{ctx.days_to_expiry} days at {ctx.avg_daily_consumption:.2f}/day."
        )
    if ctx.days_to_expiry <= IMMEDIATE_EXPIRY_ACTION_DAYS:
        return (
            f"Discount or internal clinic reallocation — {ctx.units_likely_to_expire} of "
            f"{ctx.quantity} units will remain unused before {ctx.expiry_date.isoformat()}."
        )
    return (
        f"Return to supplier or credit-exchange — {ctx.units_likely_to_expire} excess "
        f"units exceed local demand before {ctx.expiry_date.isoformat()}."
    )


def _compute_batch_expiry_usage(
    quantity: int,
    days_to_expiry: int,
    avg_daily_consumption: float,
    cumulative_consumed_prior: int,
) -> tuple[int, int, int]:
    if days_to_expiry <= 0:
        return 0, quantity, cumulative_consumed_prior
    total_demand_by_exp = max(0.0, days_to_expiry * avg_daily_consumption)
    remaining_demand = max(0.0, total_demand_by_exp - cumulative_consumed_prior)
    projected_used = min(quantity, round(remaining_demand))
    likely_expire = max(0, quantity - projected_used)
    return projected_used, likely_expire, cumulative_consumed_prior + projected_used


def _classify_expiry_risk(days_to_expiry: int) -> RiskLevel:
    if days_to_expiry <= CRITICAL_EXPIRY_DAYS:
        return "critical"
    if days_to_expiry <= HIGH_EXPIRY_DAYS:
        return "high"
    return "medium"


def _build_flagged_batch(
    params: FefoSimulationInput,
    batch: BatchRecord,
    days_to_expiry: int,
    projected_used: int,
    likely_expire: int,
) -> ExpiryRiskBatch:
    action = suggest_expiry_action(
        ExpiryActionContext(
            quantity=batch.quantity,
            units_likely_to_expire=likely_expire,
            days_to_expiry=days_to_expiry,
            expiry_date=batch.expiry_date,
            avg_daily_consumption=params.avg_daily_consumption,
            shortage_recipient=params.shortage_recipient,
        )
    )
    return ExpiryRiskBatch(
        batch_id=batch.batch_id,
        facility_id=params.facility_id,
        facility_name=params.facility_name,
        medicine_id=params.medicine_id,
        medicine_name=params.medicine_name,
        quantity=batch.quantity,
        expiry_date=batch.expiry_date.isoformat(),
        days_to_expiry=days_to_expiry,
        avg_daily_consumption=round(params.avg_daily_consumption, 2),
        projected_usage_before_expiry=projected_used,
        units_likely_to_expire=likely_expire,
        risk_level=_classify_expiry_risk(days_to_expiry),
        estimated_wastage_value_usd=round(likely_expire * params.unit_cost_usd, 2),
        suggested_action=action,
    )


def simulate_fefo_expiry_for_pair(params: FefoSimulationInput) -> list[ExpiryRiskBatch]:
    """Simulate FEFO consumption and return batches nearing expiry or wastage."""
    sorted_batches = sorted(params.batches, key=lambda b: b.expiry_date)
    cumulative_consumed_prior = 0
    flagged: list[ExpiryRiskBatch] = []

    for batch in sorted_batches:
        if batch.quantity <= 0:
            continue
        days_to_expiry = (batch.expiry_date - params.as_of_date).days
        projected_used, likely_expire, cumulative_consumed_prior = _compute_batch_expiry_usage(
            batch.quantity, days_to_expiry, params.avg_daily_consumption, cumulative_consumed_prior
        )
        should_skip = days_to_expiry > params.horizon_days or (
            likely_expire == 0 and days_to_expiry > IMMEDIATE_EXPIRY_ACTION_DAYS
        )
        if should_skip:
            continue
        flagged.append(
            _build_flagged_batch(
                params, batch, days_to_expiry, projected_used, likely_expire
            )
        )
    return flagged


def _is_shortage_candidate(
    item: ForecastItem,
    lookup: ShortageRecipientLookup,
) -> bool:
    if item.facility_id == lookup.donor_facility_id:
        return False
    if item.days_to_stockout is None or item.days_to_stockout > SHORTAGE_RECIPIENT_MAX_DAYS:
        return False
    return not lookup.cold_chain_required or lookup.cold_chain_by_fac.get(item.facility_id, False)


def _recipient_sort_key(item: ForecastItem) -> float:
    return item.days_to_stockout if item.days_to_stockout is not None else SORT_SENTINEL_DAYS


def find_best_shortage_recipient(
    lookup: ShortageRecipientLookup,
) -> tuple[str, float] | None:
    """Locate the highest-urgency compatible facility facing a shortage."""
    candidates = [
        item
        for item in lookup.forecasts_by_med.get(lookup.medicine_id, [])
        if _is_shortage_candidate(item, lookup)
    ]
    if not candidates:
        return None
    top = min(candidates, key=_recipient_sort_key)
    return (top.facility_name, float(top.days_to_stockout or 0.0))
