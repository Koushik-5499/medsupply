import math
from collections import defaultdict
from dataclasses import dataclass
from datetime import timedelta

from app.data.records import ScenarioStore
from app.models.analytics import (
    ForecastResponse,
    ProcurementRecommendation,
    ProcurementResponse,
    ProcurementSummary,
    RedistributionProposal,
    SkippedProcurement,
)
from app.models.common import ProcurementUrgency
from app.services.forecasting import RiskThresholds, build_forecasts_for_store
from app.services.redistribution import (
    RedistributionConfig,
    generate_redistribution_proposals,
)


@dataclass(frozen=True, slots=True)
class ProcurementConfig:
    """Configurable parameters for replenishment and reorder calculation."""

    safety_stock_days: int = 10
    review_period_days: int = 14
    pack_size: int = 10
    soon_slack_days: int = 5


def _round_up_to_pack(quantity: float, pack_size: int) -> int:
    """Round a positive floating-point quantity up to the supplier pack multiple."""
    if quantity <= 0:
        return 0
    step = max(1, pack_size)
    return int(math.ceil(quantity / step) * step)


def _classify_urgency_and_order_date(
    *,
    effective_days_cover: float,
    lead_time_days: int,
    soon_slack_days: int,
) -> tuple[bool, ProcurementUrgency, int]:
    """Return (urgent, urgency_band, order_offset_days)."""
    if effective_days_cover <= float(lead_time_days):
        return (True, "immediate", 0)
    slack_days = max(0, math.floor(effective_days_cover - float(lead_time_days)))
    if slack_days <= soon_slack_days:
        return (False, "soon", slack_days)
    return (False, "planned", slack_days)


def build_procurement_recommendations(
    store: ScenarioStore,
    *,
    facility_id: str | None = None,
    medicine_id: str | None = None,
    urgency: ProcurementUrgency | None = None,
    thresholds: RiskThresholds | None = None,
    config: ProcurementConfig | None = None,
    redistribution_config: RedistributionConfig | None = None,
    forecast_resp: ForecastResponse | None = None,
    proposals: list[RedistributionProposal] | None = None,
) -> ProcurementResponse:
    """
    Generate supplier reorder recommendations and skip notices where pending
    incoming transfers already restore inventory above the reorder point.
    Pure function (no I/O or mutation).
    """
    cfg = config or ProcurementConfig()
    effective_thresholds = thresholds or RiskThresholds()

    with store.lock:
        active_forecasts = forecast_resp or build_forecasts_for_store(
            store, thresholds=effective_thresholds
        )

        # Pending proposals represent incoming stock not yet committed into store.batches.
        # Approved proposals have already updated store.batches and must not be double-counted.
        active_proposals = (
            proposals
            if proposals is not None
            else (
                store.proposals
                if store.proposals is not None
                else generate_redistribution_proposals(
                    store,
                    thresholds=effective_thresholds,
                    config=redistribution_config,
                    forecast_resp=active_forecasts,
                )
            )
        )
        medicines_map = store.medicines
        as_of_date = store.as_of_date
        scenario_id = store.scenario

    incoming_by_pair: dict[tuple[str, str], int] = defaultdict(int)
    incoming_sources: dict[tuple[str, str], list[str]] = defaultdict(list)
    for proposal in active_proposals:
        if proposal.status == "pending":
            key = (proposal.to_facility, proposal.medicine)
            incoming_by_pair[key] += proposal.quantity
            incoming_sources[key].append(
                f"{proposal.from_facility_name} (+{proposal.quantity})"
            )

    recommendations: list[ProcurementRecommendation] = []
    skipped_recommendations: list[SkippedProcurement] = []

    urgency_rank: dict[ProcurementUrgency, int] = {
        "immediate": 0,
        "soon": 1,
        "planned": 2,
    }

    for fc in active_forecasts.forecasts:
        if facility_id and fc.facility_id != facility_id:
            continue
        if medicine_id and fc.medicine_id != medicine_id:
            continue
        if fc.avg_daily_consumption <= 0:
            continue

        med = medicines_map.get(fc.medicine_id)
        if med is None:
            continue

        lead_time = max(1, med.lead_time_days)
        target_cover_days = lead_time + cfg.review_period_days
        safety_stock_units = fc.avg_daily_consumption * cfg.safety_stock_days
        reorder_point = math.ceil(
            fc.avg_daily_consumption * lead_time + safety_stock_units
        )

        pair = (fc.facility_id, fc.medicine_id)
        incoming_units = incoming_by_pair.get(pair, 0)
        effective_stock = fc.current_stock + incoming_units

        if effective_stock >= reorder_point:
            if incoming_units > 0 and fc.current_stock < reorder_point:
                sources_text = ", ".join(incoming_sources[pair])
                skipped_recommendations.append(
                    SkippedProcurement(
                        facility_id=fc.facility_id,
                        facility_name=fc.facility_name,
                        medicine_id=fc.medicine_id,
                        medicine_name=fc.medicine_name,
                        current_stock=fc.current_stock,
                        incoming_transfer_units=incoming_units,
                        reorder_point=reorder_point,
                        reason=(
                            f"Skipped supplier order: pending incoming transfer of "
                            f"{incoming_units} units ({sources_text}) raises effective "
                            f"stock to {effective_stock} units, above the {reorder_point}-unit "
                            f"reorder point."
                        ),
                    )
                )
            continue

        raw_recommended = (
            fc.avg_daily_consumption * (lead_time + cfg.review_period_days)
            - fc.current_stock
            - incoming_units
        )
        recommended_qty = _round_up_to_pack(raw_recommended, cfg.pack_size)
        if recommended_qty <= 0:
            continue

        effective_days_cover = effective_stock / fc.avg_daily_consumption
        is_urgent, rec_urgency, offset_days = _classify_urgency_and_order_date(
            effective_days_cover=effective_days_cover,
            lead_time_days=lead_time,
            soon_slack_days=cfg.soon_slack_days,
        )
        if urgency and rec_urgency != urgency:
            continue

        order_by = (as_of_date + timedelta(days=offset_days)).isoformat()
        estimated_cost = round(recommended_qty * med.unit_cost_usd, 2)

        transfer_clause = (
            f" + {incoming_units} pending incoming"
            if incoming_units > 0
            else ""
        )
        lead_clause = (
            f"URGENT: effective cover ({effective_days_cover:.1f}d) runs out before "
            f"{lead_time}d supplier lead time."
            if is_urgent
            else (
                f"Order by {order_by} ahead of {lead_time}d supplier lead time "
                f"({effective_days_cover:.1f}d effective cover)."
            )
        )
        notes = (
            f"Stock {fc.current_stock}{transfer_clause} is below reorder point "
            f"{reorder_point} at {fc.avg_daily_consumption:.2f}/day. {lead_clause} "
            f"Quantity covers {target_cover_days}d cycle rounded to {cfg.pack_size}-unit packs."
        )

        rec_id = f"PROC-{len(recommendations) + 1:03d}"
        recommendations.append(
            ProcurementRecommendation(
                id=rec_id,
                facility_id=fc.facility_id,
                facility_name=fc.facility_name,
                medicine_id=fc.medicine_id,
                medicine_name=fc.medicine_name,
                current_stock=fc.current_stock,
                effective_stock_after_transfers=effective_stock,
                avg_daily_consumption=fc.avg_daily_consumption,
                reorder_point=reorder_point,
                recommended_quantity=recommended_qty,
                order_by_date=order_by,
                lead_time_days=lead_time,
                safety_stock_days=cfg.safety_stock_days,
                target_cover_days=target_cover_days,
                urgency=rec_urgency,
                urgent=is_urgent,
                estimated_cost_usd=estimated_cost,
                notes=notes,
            )
        )

    recommendations.sort(
        key=lambda r: (
            urgency_rank[r.urgency],
            r.order_by_date,
            -r.recommended_quantity,
            r.facility_id,
            r.medicine_id,
        )
    )

    # Reassign stable sequential IDs after urgency sorting for clean API ordering.
    for index, rec in enumerate(recommendations, start=1):
        rec.id = f"PROC-{index:03d}"

    return ProcurementResponse(
        scenario=scenario_id,
        as_of_date=as_of_date.isoformat(),
        summary=ProcurementSummary(
            total_recommendations=len(recommendations),
            immediate_orders=sum(1 for r in recommendations if r.urgency == "immediate"),
            total_recommended_units=sum(
                r.recommended_quantity for r in recommendations
            ),
            estimated_total_cost_usd=round(
                sum(r.estimated_cost_usd for r in recommendations), 2
            ),
            skipped_due_to_transfers=len(skipped_recommendations),
        ),
        recommendations=recommendations,
        skipped_recommendations=skipped_recommendations,
    )

