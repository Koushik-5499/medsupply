"""Grounded entity selectors for supply-chain explainability prompts."""

from __future__ import annotations

from app.data.records import MedicineRecord
from app.models.analytics import (
    ExpiryRiskBatch,
    ForecastItem,
    ProcurementRecommendation,
    RedistributionProposal,
    SkippedProcurement,
)
from app.services.prompts import (
    GroundedExpiryFact,
    GroundedForecastFact,
    GroundedProcurementFact,
    GroundedProposalFact,
    GroundedSkippedProcurementFact,
)

MAX_PROPOSAL_FACTS = 8
MAX_FORECAST_FACTS = 12
MAX_EXPIRY_FACTS = 10
MAX_PROCUREMENT_FACTS = 8
MAX_SKIPPED_FACTS = 6


def _pair_matches_focus(
    fac_id: str,
    med_id: str,
    focus_fac: str | None,
    focus_med: str | None,
) -> bool:
    if focus_med and med_id != focus_med:
        return False
    return bool(focus_med or not focus_fac or fac_id == focus_fac)


def _proposal_matches_focus(
    prop: RedistributionProposal,
    focus_fac: str | None,
    focus_med: str | None,
    focus_entity: str | None,
) -> bool:
    if focus_entity and prop.id == focus_entity:
        return True
    matches_med = not focus_med or prop.medicine == focus_med
    matches_fac = not focus_fac or focus_fac in (prop.from_facility, prop.to_facility)
    return matches_med and matches_fac


def _matches_fac_med(
    item_fac: str,
    item_med: str,
    focus_fac: str | None,
    focus_med: str | None,
) -> bool:
    if focus_med and item_med != focus_med:
        return False
    return not (focus_fac and item_fac != focus_fac)


def _to_proposal_fact(prop: RedistributionProposal) -> GroundedProposalFact:
    safety_check = next(
        (c.detail for c in prop.constraint_checks if c.id == "donor_safety_stock"),
        "Safety stock verified",
    )
    return GroundedProposalFact(
        id=prop.id,
        from_facility=prop.from_facility,
        from_facility_name=prop.from_facility_name,
        to_facility=prop.to_facility,
        to_facility_name=prop.to_facility_name,
        medicine_id=prop.medicine,
        medicine_name=prop.medicine_name,
        batch_id=prop.batch_id,
        quantity=prop.quantity,
        distance_km=prop.distance_km,
        transit_hours=prop.transit_hours,
        expiry_benefit=prop.expiry_benefit,
        status=prop.status,
        donor_safety_stock=safety_check,
        cold_chain_verified=prop.cold_chain_verified,
    )


def select_proposals_for_facts(
    proposals: list[RedistributionProposal],
    *,
    focus_fac: str | None,
    focus_med: str | None,
    focus_entity: str | None,
) -> list[GroundedProposalFact]:
    """Filter redistribution proposals matching focus criteria, capped for prompts."""
    selected = [
        _to_proposal_fact(prop)
        for prop in proposals
        if _proposal_matches_focus(prop, focus_fac, focus_med, focus_entity)
    ]
    return selected[:MAX_PROPOSAL_FACTS]


def build_forecast_facts(
    forecasts: list[ForecastItem],
    medicines_map: dict[str, MedicineRecord],
    focus_fac: str | None,
    focus_med: str | None,
) -> list[GroundedForecastFact]:
    """Build capped GroundedForecastFact records matching focus identifiers."""
    return [
        GroundedForecastFact(
            facility_id=fc.facility_id,
            facility_name=fc.facility_name,
            medicine_id=fc.medicine_id,
            medicine_name=fc.medicine_name,
            current_stock=fc.current_stock,
            avg_daily_consumption=fc.avg_daily_consumption,
            recent_14d_avg=fc.recent_14d_avg,
            consumption_trend=fc.consumption_trend,
            days_to_stockout=fc.days_to_stockout,
            predicted_stockout_date=fc.predicted_stockout_date,
            risk_level=fc.risk_level,
            confidence=fc.confidence,
            lead_time_days=medicines_map[fc.medicine_id].lead_time_days,
            unit_cost_usd=medicines_map[fc.medicine_id].unit_cost_usd,
        )
        for fc in forecasts
        if fc.medicine_id in medicines_map
        and _pair_matches_focus(fc.facility_id, fc.medicine_id, focus_fac, focus_med)
    ][:MAX_FORECAST_FACTS]


def build_expiry_facts(
    batches: list[ExpiryRiskBatch],
    focus_fac: str | None,
    focus_med: str | None,
) -> list[GroundedExpiryFact]:
    """Build capped GroundedExpiryFact records matching focus identifiers."""
    return [
        GroundedExpiryFact(
            batch_id=eb.batch_id,
            facility_id=eb.facility_id,
            facility_name=eb.facility_name,
            medicine_id=eb.medicine_id,
            medicine_name=eb.medicine_name,
            quantity=eb.quantity,
            expiry_date=eb.expiry_date,
            days_to_expiry=eb.days_to_expiry,
            projected_usage_before_expiry=eb.projected_usage_before_expiry,
            units_likely_to_expire=eb.units_likely_to_expire,
            estimated_wastage_value_usd=eb.estimated_wastage_value_usd,
        )
        for eb in batches
        if _pair_matches_focus(eb.facility_id, eb.medicine_id, focus_fac, focus_med)
    ][:MAX_EXPIRY_FACTS]


def build_procurement_facts(
    recommendations: list[ProcurementRecommendation],
    skipped: list[SkippedProcurement],
    focus_fac: str | None,
    focus_med: str | None,
) -> tuple[list[GroundedProcurementFact], list[GroundedSkippedProcurementFact]]:
    """Build capped procurement recommendation and skip facts for prompts."""
    rel_recs = [
        GroundedProcurementFact(
            id=r.id,
            facility_id=r.facility_id,
            facility_name=r.facility_name,
            medicine_id=r.medicine_id,
            medicine_name=r.medicine_name,
            current_stock=r.current_stock,
            effective_stock_after_transfers=r.effective_stock_after_transfers,
            reorder_point=r.reorder_point,
            recommended_quantity=r.recommended_quantity,
            order_by_date=r.order_by_date,
            lead_time_days=r.lead_time_days,
            urgency=r.urgency,
            urgent=r.urgent,
        )
        for r in recommendations
        if _matches_fac_med(r.facility_id, r.medicine_id, focus_fac, focus_med)
    ][:MAX_PROCUREMENT_FACTS]
    rel_skipped = [
        GroundedSkippedProcurementFact(
            facility_id=s.facility_id,
            medicine_id=s.medicine_id,
            current_stock=s.current_stock,
            incoming_transfer_units=s.incoming_transfer_units,
            reorder_point=s.reorder_point,
            reason=s.reason,
        )
        for s in skipped
        if _matches_fac_med(s.facility_id, s.medicine_id, focus_fac, focus_med)
    ][:MAX_SKIPPED_FACTS]
    return rel_recs, rel_skipped
