"""Scenario-wide supplier procurement recommendation builder."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date

from app.data.records import MedicineRecord, ScenarioStore
from app.models.analytics import (
    ForecastItem,
    ForecastResponse,
    ProcurementRecommendation,
    ProcurementResponse,
    ProcurementSummary,
    RedistributionProposal,
    SkippedProcurement,
)
from app.models.common import ProcurementUrgency, ScenarioId
from app.services.forecasting import ForecastQuery, RiskThresholds, build_forecasts_for_store
from app.services.procurement_planner import (
    PairProcurementInput,
    ProcurementConfig,
    ProcurementQuery,
    evaluate_pair_procurement,
    index_pending_incoming,
)
from app.services.redistribution import generate_redistribution_proposals

__all__ = [
    "ProcurementConfig",
    "ProcurementQuery",
    "build_procurement_recommendations",
]

URGENCY_SORT_RANK: dict[ProcurementUrgency, int] = {
    "immediate": 0,
    "soon": 1,
    "planned": 2,
}


@dataclass(frozen=True, slots=True)
class ProcurementSnapshot:
    """Thread-safe immutable snapshot of forecast, proposal, and medicine data."""

    active_forecasts: ForecastResponse
    active_proposals: list[RedistributionProposal]
    medicines_map: dict[str, MedicineRecord]
    as_of_date: date
    scenario_id: ScenarioId


def _snapshot_procurement_inputs(
    store: ScenarioStore,
    effective_thresholds: RiskThresholds,
    query: ProcurementQuery,
) -> ProcurementSnapshot:
    with store.lock:
        active_forecasts = query.forecast_resp or build_forecasts_for_store(
            store, ForecastQuery(thresholds=effective_thresholds)
        )
        if query.proposals is not None:
            active_proposals = query.proposals
        elif store.proposals is not None:
            active_proposals = store.proposals
        else:
            active_proposals = generate_redistribution_proposals(
                store,
                thresholds=effective_thresholds,
                config=query.redistribution_config,
                forecast_resp=active_forecasts,
            )
        return ProcurementSnapshot(
            active_forecasts=active_forecasts,
            active_proposals=active_proposals,
            medicines_map=store.medicines,
            as_of_date=store.as_of_date,
            scenario_id=store.scenario,
        )


def _pair_matches_procurement_filter(
    fc: ForecastItem,
    facility_id: str | None,
    medicine_id: str | None,
) -> bool:
    if fc.avg_daily_consumption <= 0:
        return False
    if facility_id and fc.facility_id != facility_id:
        return False
    return not (medicine_id and fc.medicine_id != medicine_id)


def _finalize_procurement_response(
    scenario_id: ScenarioId,
    as_of_date: date,
    recommendations: list[ProcurementRecommendation],
    skipped_recommendations: list[SkippedProcurement],
) -> ProcurementResponse:
    recommendations.sort(
        key=lambda r: (
            URGENCY_SORT_RANK[r.urgency],
            r.order_by_date,
            -r.recommended_quantity,
            r.facility_id,
            r.medicine_id,
        )
    )
    for index, rec in enumerate(recommendations, start=1):
        rec.id = f"PROC-{index:03d}"

    return ProcurementResponse(
        scenario=scenario_id,
        as_of_date=as_of_date.isoformat(),
        summary=ProcurementSummary(
            total_recommendations=len(recommendations),
            immediate_orders=sum(1 for r in recommendations if r.urgency == "immediate"),
            total_recommended_units=sum(r.recommended_quantity for r in recommendations),
            estimated_total_cost_usd=round(
                sum(r.estimated_cost_usd for r in recommendations), 2
            ),
            skipped_due_to_transfers=len(skipped_recommendations),
        ),
        recommendations=recommendations,
        skipped_recommendations=skipped_recommendations,
    )


def _record_procurement_outcome(
    outcome: ProcurementRecommendation | SkippedProcurement | None,
    recommendations: list[ProcurementRecommendation],
    skipped_recommendations: list[SkippedProcurement],
) -> None:
    if isinstance(outcome, ProcurementRecommendation):
        recommendations.append(outcome)
    elif isinstance(outcome, SkippedProcurement):
        skipped_recommendations.append(outcome)


def build_procurement_recommendations(
    store: ScenarioStore,
    query: ProcurementQuery | None = None,
) -> ProcurementResponse:
    """Build reorder recommendations and transfer-skip notices across pairs."""
    opts = query or ProcurementQuery()
    cfg = opts.config or ProcurementConfig()
    effective_thresholds = opts.thresholds or RiskThresholds()
    snap = _snapshot_procurement_inputs(store, effective_thresholds, opts)
    incoming_by_pair, incoming_sources = index_pending_incoming(snap.active_proposals)
    recommendations: list[ProcurementRecommendation] = []
    skipped_recommendations: list[SkippedProcurement] = []

    for fc in snap.active_forecasts.forecasts:
        med = snap.medicines_map.get(fc.medicine_id)
        if med is None or not _pair_matches_procurement_filter(
            fc, opts.facility_id, opts.medicine_id
        ):
            continue
        pair = (fc.facility_id, fc.medicine_id)
        _record_procurement_outcome(
            evaluate_pair_procurement(
                PairProcurementInput(
                    fc=fc,
                    med=med,
                    incoming_units=incoming_by_pair.get(pair, 0),
                    sources_text=", ".join(incoming_sources[pair]),
                    as_of_date=snap.as_of_date,
                    cfg=cfg,
                    urgency_filter=opts.urgency,
                )
            ),
            recommendations,
            skipped_recommendations,
        )

    return _finalize_procurement_response(
        snap.scenario_id, snap.as_of_date, recommendations, skipped_recommendations
    )
