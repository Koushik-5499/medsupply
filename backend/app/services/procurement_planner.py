"""Pure reorder-point calculation, pack rounding, and per-pair procurement evaluation."""

from __future__ import annotations

import math
from collections import defaultdict
from dataclasses import dataclass
from datetime import date, timedelta
from typing import TYPE_CHECKING

from app.data.records import MedicineRecord
from app.models.analytics import (
    ForecastItem,
    ForecastResponse,
    ProcurementRecommendation,
    RedistributionProposal,
    SkippedProcurement,
)
from app.models.common import ProcurementUrgency
from app.services.forecasting import RiskThresholds

if TYPE_CHECKING:
    from app.services.redistribution import RedistributionConfig

PACK_MIN_STEP = 1
LEAD_MIN_DAYS = 1
PROVISIONAL_PROC_ID = "PROC-000"


@dataclass(frozen=True, slots=True)
class ProcurementConfig:
    """Configurable parameters for replenishment and reorder calculation."""

    safety_stock_days: int = 10
    review_period_days: int = 14
    pack_size: int = 10
    soon_slack_days: int = 5


@dataclass(frozen=True, slots=True)
class ProcurementQuery:
    """Filter and model configuration for scenario-wide procurement planning."""

    facility_id: str | None = None
    medicine_id: str | None = None
    urgency: ProcurementUrgency | None = None
    thresholds: RiskThresholds | None = None
    config: ProcurementConfig | None = None
    redistribution_config: RedistributionConfig | None = None
    forecast_resp: ForecastResponse | None = None
    proposals: list[RedistributionProposal] | None = None


@dataclass(frozen=True, slots=True)
class PairProcurementInput:
    """Per-pair stock, demand, and incoming-transfer state for reorder sizing."""

    fc: ForecastItem
    med: MedicineRecord
    incoming_units: int
    sources_text: str
    as_of_date: date
    cfg: ProcurementConfig
    urgency_filter: ProcurementUrgency | None


@dataclass(frozen=True, slots=True)
class _RecommendationMetrics:
    lead_time: int
    target_cover_days: int
    reorder_point: int
    effective_stock: int
    recommended_qty: int
    effective_days_cover: float
    is_urgent: bool
    rec_urgency: ProcurementUrgency
    order_by: str


def round_up_to_pack(quantity: float, pack_size: int) -> int:
    """Round a positive floating-point quantity up to the supplier pack multiple."""
    if quantity <= 0:
        return 0
    step = max(PACK_MIN_STEP, pack_size)
    return int(math.ceil(quantity / step) * step)


def classify_urgency_and_order_date(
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


def index_pending_incoming(
    proposals: list[RedistributionProposal],
) -> tuple[dict[tuple[str, str], int], dict[tuple[str, str], list[str]]]:
    """Aggregate pending incoming transfer quantities and donor labels by pair."""
    incoming_by_pair: dict[tuple[str, str], int] = defaultdict(int)
    incoming_sources: dict[tuple[str, str], list[str]] = defaultdict(list)
    for proposal in proposals:
        if proposal.status == "pending":
            key = (proposal.to_facility, proposal.medicine)
            incoming_by_pair[key] += proposal.quantity
            incoming_sources[key].append(
                f"{proposal.from_facility_name} (+{proposal.quantity})"
            )
    return incoming_by_pair, incoming_sources


def _maybe_skipped_procurement(
    params: PairProcurementInput,
    reorder_point: int,
) -> SkippedProcurement | None:
    fc = params.fc
    if params.incoming_units <= 0 or fc.current_stock >= reorder_point:
        return None
    return SkippedProcurement(
        facility_id=fc.facility_id,
        facility_name=fc.facility_name,
        medicine_id=fc.medicine_id,
        medicine_name=fc.medicine_name,
        current_stock=fc.current_stock,
        incoming_transfer_units=params.incoming_units,
        reorder_point=reorder_point,
        reason=(
            f"Skipped supplier order: pending incoming transfer of "
            f"{params.incoming_units} units ({params.sources_text}) raises effective "
            f"stock to {fc.current_stock + params.incoming_units} units, above the "
            f"{reorder_point}-unit reorder point."
        ),
    )


def _assemble_recommendation(
    params: PairProcurementInput,
    m: _RecommendationMetrics,
) -> ProcurementRecommendation:
    fc = params.fc
    cfg = params.cfg
    transfer_clause = (
        f" + {params.incoming_units} pending incoming"
        if params.incoming_units > 0
        else ""
    )
    lead_clause = (
        f"URGENT: effective cover ({m.effective_days_cover:.1f}d) runs out "
        f"before {m.lead_time}d supplier lead time."
        if m.is_urgent
        else f"Order by {m.order_by} ahead of {m.lead_time}d supplier lead time ({m.effective_days_cover:.1f}d effective cover)."
    )
    return ProcurementRecommendation(
        id=PROVISIONAL_PROC_ID,
        facility_id=fc.facility_id,
        facility_name=fc.facility_name,
        medicine_id=fc.medicine_id,
        medicine_name=fc.medicine_name,
        current_stock=fc.current_stock,
        effective_stock_after_transfers=m.effective_stock,
        avg_daily_consumption=fc.avg_daily_consumption,
        reorder_point=m.reorder_point,
        recommended_quantity=m.recommended_qty,
        order_by_date=m.order_by,
        lead_time_days=m.lead_time,
        safety_stock_days=cfg.safety_stock_days,
        target_cover_days=m.target_cover_days,
        urgency=m.rec_urgency,
        urgent=m.is_urgent,
        estimated_cost_usd=round(m.recommended_qty * params.med.unit_cost_usd, 2),
        notes=(
            f"Stock {fc.current_stock}{transfer_clause} is below reorder point "
            f"{m.reorder_point} at {fc.avg_daily_consumption:.2f}/day. {lead_clause} "
            f"Quantity covers {m.target_cover_days}d cycle rounded to {cfg.pack_size}-unit packs."
        ),
    )


def evaluate_pair_procurement(
    params: PairProcurementInput,
) -> ProcurementRecommendation | SkippedProcurement | None:
    """Evaluate whether a facility-medicine pair needs a supplier reorder or skip notice."""
    fc = params.fc
    cfg = params.cfg
    lead_time = max(LEAD_MIN_DAYS, params.med.lead_time_days)
    target_cover_days = lead_time + cfg.review_period_days
    reorder_point = math.ceil(fc.avg_daily_consumption * (lead_time + cfg.safety_stock_days))
    effective_stock = fc.current_stock + params.incoming_units

    if effective_stock >= reorder_point:
        return _maybe_skipped_procurement(params, reorder_point)

    recommended_qty = round_up_to_pack(
        fc.avg_daily_consumption * target_cover_days - effective_stock, cfg.pack_size
    )
    if recommended_qty <= 0:
        return None

    effective_days_cover = effective_stock / fc.avg_daily_consumption
    is_urgent, rec_urgency, offset_days = classify_urgency_and_order_date(
        effective_days_cover=effective_days_cover,
        lead_time_days=lead_time,
        soon_slack_days=cfg.soon_slack_days,
    )
    if params.urgency_filter and rec_urgency != params.urgency_filter:
        return None

    metrics = _RecommendationMetrics(
        lead_time=lead_time,
        target_cover_days=target_cover_days,
        reorder_point=reorder_point,
        effective_stock=effective_stock,
        recommended_qty=recommended_qty,
        effective_days_cover=effective_days_cover,
        is_urgent=is_urgent,
        rec_urgency=rec_urgency,
        order_by=(params.as_of_date + timedelta(days=offset_days)).isoformat(),
    )
    return _assemble_recommendation(params, metrics)
