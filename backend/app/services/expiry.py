from collections import defaultdict
from collections.abc import Sequence
from datetime import date

from app.data.records import (
    BatchRecord,
    FacilityRecord,
    MedicineRecord,
    ScenarioStore,
    group_batches_by_pair,
)
from app.models.analytics import (
    ExpiryResponse,
    ExpiryRiskBatch,
    ExpirySummary,
    ForecastItem,
    ForecastResponse,
)
from app.models.common import RiskLevel
from app.services.forecasting import RiskThresholds, build_forecasts_for_store


def suggest_expiry_action(
    *,
    quantity: int,
    units_likely_to_expire: int,
    days_to_expiry: int,
    expiry_date: date,
    avg_daily_consumption: float,
    shortage_recipient: tuple[str, float] | None = None,
) -> str:
    """
    Recommend a concrete wastage-minimizing action based on expiry horizon,
    local burn rate, and compatible peer facility shortage signals.
    """
    if days_to_expiry <= 0:
        return (
            f"Return or quarantine — batch expired on {expiry_date.isoformat()}; "
            "remove from active dispensing immediately."
        )

    if units_likely_to_expire > 0 and shortage_recipient is not None:
        rec_name, rec_days = shortage_recipient
        return (
            f"Transfer {units_likely_to_expire} excess units to {rec_name} "
            f"(shortage risk: {rec_days:.1f}d cover) before {expiry_date.isoformat()}."
        )

    if units_likely_to_expire == 0:
        return (
            f"Prioritise use (FEFO) — dispense all {quantity} units locally within "
            f"{days_to_expiry} days at {avg_daily_consumption:.2f}/day."
        )

    if days_to_expiry <= 14:
        return (
            f"Discount or internal clinic reallocation — {units_likely_to_expire} of "
            f"{quantity} units will remain unused before {expiry_date.isoformat()}."
        )

    return (
        f"Return to supplier or credit-exchange — {units_likely_to_expire} excess "
        f"units exceed local demand before {expiry_date.isoformat()}."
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
    if days_to_expiry <= 7:
        return "critical"
    if days_to_expiry <= 15:
        return "high"
    return "medium"


def simulate_fefo_expiry_for_pair(
    *,
    facility_id: str,
    facility_name: str,
    medicine_id: str,
    medicine_name: str,
    batches: Sequence[BatchRecord],
    avg_daily_consumption: float,
    as_of_date: date,
    unit_cost_usd: float,
    horizon_days: int = 30,
    shortage_recipient: tuple[str, float] | None = None,
) -> list[ExpiryRiskBatch]:
    """
    Simulate First-Expired-First-Out (FEFO) consumption across batches and
    return batches expiring within horizon_days that face expiry or urgency.
    """
    sorted_batches = sorted(batches, key=lambda b: b.expiry_date)
    cumulative_consumed_prior = 0
    flagged: list[ExpiryRiskBatch] = []

    for batch in sorted_batches:
        if batch.quantity <= 0:
            continue
        days_to_expiry = (batch.expiry_date - as_of_date).days
        projected_used, likely_expire, cumulative_consumed_prior = _compute_batch_expiry_usage(
            batch.quantity, days_to_expiry, avg_daily_consumption, cumulative_consumed_prior
        )
        if days_to_expiry > horizon_days or (likely_expire == 0 and days_to_expiry > 14):
            continue

        action = suggest_expiry_action(
            quantity=batch.quantity,
            units_likely_to_expire=likely_expire,
            days_to_expiry=days_to_expiry,
            expiry_date=batch.expiry_date,
            avg_daily_consumption=avg_daily_consumption,
            shortage_recipient=shortage_recipient,
        )
        flagged.append(
            ExpiryRiskBatch(
                batch_id=batch.batch_id,
                facility_id=facility_id,
                facility_name=facility_name,
                medicine_id=medicine_id,
                medicine_name=medicine_name,
                quantity=batch.quantity,
                expiry_date=batch.expiry_date.isoformat(),
                days_to_expiry=days_to_expiry,
                avg_daily_consumption=round(avg_daily_consumption, 2),
                projected_usage_before_expiry=projected_used,
                units_likely_to_expire=likely_expire,
                risk_level=_classify_expiry_risk(days_to_expiry),
                estimated_wastage_value_usd=round(likely_expire * unit_cost_usd, 2),
                suggested_action=action,
            )
        )

    return flagged


def _find_best_shortage_recipient(
    *,
    donor_facility_id: str,
    medicine_id: str,
    cold_chain_required: bool,
    cold_chain_by_fac: dict[str, bool],
    forecasts_by_med: dict[str, list[ForecastItem]],
) -> tuple[str, float] | None:
    candidates = [
        f
        for f in forecasts_by_med.get(medicine_id, [])
        if f.facility_id != donor_facility_id
        and f.days_to_stockout is not None
        and f.days_to_stockout <= 14.0
        and (not cold_chain_required or cold_chain_by_fac.get(f.facility_id, False))
    ]
    if not candidates:
        return None
    candidates.sort(key=lambda f: f.days_to_stockout if f.days_to_stockout is not None else 999.0)
    top = candidates[0]
    return (top.facility_name, float(top.days_to_stockout or 0.0))


def _index_forecasts(
    active_forecasts: ForecastResponse,
) -> tuple[dict[tuple[str, str], ForecastItem], dict[str, list[ForecastItem]]]:
    forecast_by_pair: dict[tuple[str, str], ForecastItem] = {}
    forecasts_by_med: dict[str, list[ForecastItem]] = defaultdict(list)
    for item in active_forecasts.forecasts:
        forecast_by_pair[(item.facility_id, item.medicine_id)] = item
        forecasts_by_med[item.medicine_id].append(item)
    return forecast_by_pair, forecasts_by_med


def _pair_shortage_recipient(
    fac_id: str,
    med_id: str,
    cold_req: bool,
    cold_chain_by_fac: dict[str, bool],
    forecasts_by_med: dict[str, list[ForecastItem]],
) -> tuple[str, float] | None:
    if cold_req and not cold_chain_by_fac.get(fac_id, False):
        return None
    return _find_best_shortage_recipient(
        donor_facility_id=fac_id,
        medicine_id=med_id,
        cold_chain_required=cold_req,
        cold_chain_by_fac=cold_chain_by_fac,
        forecasts_by_med=forecasts_by_med,
    )


def _build_pair_expiry_batches(
    fac_id: str,
    med_id: str,
    pair_batches: list[BatchRecord],
    fac: FacilityRecord | None,
    med: MedicineRecord | None,
    matched_forecast: ForecastItem | None,
    cold_chain_by_fac: dict[str, bool],
    forecasts_by_med: dict[str, list[ForecastItem]],
    as_of_date: date,
    horizon_days: int,
) -> list[ExpiryRiskBatch]:
    fac_name = fac.name if fac else fac_id
    med_name = med.name if med else med_id
    unit_cost = med.unit_cost_usd if med else 1.0
    cold_req = med.cold_chain_required if med else False
    return simulate_fefo_expiry_for_pair(
        facility_id=fac_id,
        facility_name=fac_name,
        medicine_id=med_id,
        medicine_name=med_name,
        batches=pair_batches,
        avg_daily_consumption=(
            matched_forecast.avg_daily_consumption if matched_forecast else 0.0
        ),
        as_of_date=as_of_date,
        unit_cost_usd=unit_cost,
        horizon_days=horizon_days,
        shortage_recipient=_pair_shortage_recipient(
            fac_id, med_id, cold_req, cold_chain_by_fac, forecasts_by_med
        ),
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
    *,
    facility_id: str | None = None,
    medicine_id: str | None = None,
    horizon_days: int = 30,
    thresholds: RiskThresholds | None = None,
    forecast_resp: ForecastResponse | None = None,
) -> ExpiryResponse:
    """Analyze all batches in a store via FEFO simulation without performing I/O."""
    with store.lock:
        fac_map = {f.facility_id: f for f in store.facilities}
        cold_chain_by_fac = {f.facility_id: f.cold_chain for f in store.facilities}
        active_forecasts = forecast_resp or build_forecasts_for_store(
            store, thresholds=thresholds
        )
        batches_by_pair = group_batches_by_pair(
            store.batches, facility_id, medicine_id
        )
        medicines_map = store.medicines
        as_of_date = store.as_of_date
        scenario_id = store.scenario

    forecast_by_pair, forecasts_by_med = _index_forecasts(active_forecasts)
    at_risk_batches: list[ExpiryRiskBatch] = []

    for (fac_id, med_id), pair_batches in sorted(batches_by_pair.items()):
        at_risk_batches.extend(
            _build_pair_expiry_batches(
                fac_id,
                med_id,
                pair_batches,
                fac_map.get(fac_id),
                medicines_map.get(med_id),
                forecast_by_pair.get((fac_id, med_id)),
                cold_chain_by_fac,
                forecasts_by_med,
                as_of_date,
                horizon_days,
            )
        )

    at_risk_batches.sort(
        key=lambda b: (b.days_to_expiry, -b.units_likely_to_expire, b.facility_id, b.batch_id)
    )
    return ExpiryResponse(
        scenario=scenario_id,
        as_of_date=as_of_date.isoformat(),
        horizon_days=horizon_days,
        summary=_summarize_expiry_batches(at_risk_batches),
        batches=at_risk_batches,
    )

