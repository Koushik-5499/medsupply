"""Fact collection and enum validation helpers for AI & rules explainers."""

from __future__ import annotations

import hashlib
import re

from fastapi import status

from app.core.config import Settings
from app.core.exceptions import AppError
from app.data.records import BatchRecord, ScenarioStore
from app.models.analytics import (
    ExpiryRiskBatch,
    ExplainRequest,
    ForecastItem,
    ProcurementRecommendation,
    RedistributionProposal,
    SkippedProcurement,
)
from app.services.expiry import ExpiryQuery, build_expiry_for_store
from app.services.forecasting import (
    ForecastQuery,
    RiskThresholds,
    build_forecasts_for_store,
)
from app.services.procurement import (
    ProcurementQuery,
    build_procurement_recommendations,
)
from app.services.prompts import (
    AnalysisFocus,
    GroundedExpiryFact,
    GroundedFacilityFact,
    GroundedForecastFact,
    GroundedProcurementFact,
    GroundedProposalFact,
    GroundedSkippedProcurementFact,
    GroundedSupplyFacts,
    classify_analysis_focus,
)
from app.services.redistribution import ensure_proposals

_ID_PATTERN = re.compile(r"^[A-Za-z0-9_.-]{1,64}$")


def validate_identifier(
    value: str | None,
    *,
    field_name: str,
    allowed_values: set[str],
) -> str | None:
    """Validate optional identifiers against safe character rules and store enums."""
    if value is None:
        return None
    cleaned = value.strip()
    if not cleaned:
        return None
    if not _ID_PATTERN.match(cleaned) or cleaned not in allowed_values:
        raise AppError(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            code="INVALID_QUERY_PARAM",
            message=f"Invalid or unknown {field_name} '{cleaned}'.",
            details={f"allowed_{field_name}s": sorted(allowed_values)},
        )
    return cleaned


def compute_store_fingerprint(store: ScenarioStore) -> str:
    """Hash current stock & audit state so cache invalidates after mutations/uploads."""
    state_repr = [
        store.scenario,
        store.as_of_date.isoformat(),
        str(len(store.audit_log)),
        *(
            f"{b.facility_id}:{b.medicine_id}:{b.batch_id}:{b.quantity}:{b.expiry_date.isoformat()}"
            for b in sorted(
                store.batches,
                key=lambda item: (item.facility_id, item.medicine_id, item.batch_id),
            )
        ),
    ]
    return hashlib.sha256("|".join(state_repr).encode("utf-8")).hexdigest()[:16]


def _resolve_entity_focus(
    entity_id: str | None,
    proposals: list[RedistributionProposal],
    recommendations: list[ProcurementRecommendation],
) -> tuple[str | None, str | None]:
    if not entity_id:
        return None, None
    prop = next((p for p in proposals if p.id == entity_id), None)
    if prop is not None:
        return prop.to_facility, prop.medicine
    proc = next((r for r in recommendations if r.id == entity_id), None)
    if proc is not None:
        return proc.facility_id, proc.medicine_id
    return None, None


def _resolve_batch_focus(
    batch_id: str | None,
    batches: list[BatchRecord],
) -> tuple[str | None, str | None]:
    if not batch_id:
        return None, None
    batch_obj = next((b for b in batches if b.batch_id == batch_id), None)
    if batch_obj is None:
        return None, None
    return batch_obj.facility_id, batch_obj.medicine_id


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


def _select_proposals_for_facts(
    proposals: list[RedistributionProposal],
    *,
    focus_fac: str | None,
    focus_med: str | None,
    focus_entity: str | None,
) -> list[GroundedProposalFact]:
    selected = [
        _to_proposal_fact(prop)
        for prop in proposals
        if _proposal_matches_focus(prop, focus_fac, focus_med, focus_entity)
    ]
    return selected[:8]


def _build_forecast_facts(
    forecasts: list[ForecastItem],
    medicines_map: dict,
    focus_fac: str | None,
    focus_med: str | None,
) -> list[GroundedForecastFact]:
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
    ][:12]


def _build_expiry_facts(
    batches: list[ExpiryRiskBatch],
    focus_fac: str | None,
    focus_med: str | None,
) -> list[GroundedExpiryFact]:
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
    ][:10]


def _matches_fac_med(
    item_fac: str,
    item_med: str,
    focus_fac: str | None,
    focus_med: str | None,
) -> bool:
    if focus_med and item_med != focus_med:
        return False
    return not (focus_fac and item_fac != focus_fac)


def _build_procurement_facts(
    recommendations: list[ProcurementRecommendation],
    skipped: list[SkippedProcurement],
    focus_fac: str | None,
    focus_med: str | None,
) -> tuple[list[GroundedProcurementFact], list[GroundedSkippedProcurementFact]]:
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
    ][:8]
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
    ][:6]
    return rel_recs, rel_skipped


def _resolve_validated_focus(
    store: ScenarioStore,
    request: ExplainRequest,
    proposals: list[RedistributionProposal],
    recommendations: list[ProcurementRecommendation],
) -> tuple[str | None, str | None, str | None, str | None]:
    focus_fac = validate_identifier(
        request.facility_id,
        field_name="facility_id",
        allowed_values={f.facility_id for f in store.facilities},
    )
    focus_med = validate_identifier(
        request.medicine_id,
        field_name="medicine_id",
        allowed_values=set(store.medicines.keys()),
    )
    focus_batch = validate_identifier(
        request.batch_id,
        field_name="batch_id",
        allowed_values={b.batch_id for b in store.batches},
    )
    focus_entity = validate_identifier(
        request.entity_id,
        field_name="entity_id",
        allowed_values={p.id for p in proposals} | {r.id for r in recommendations},
    )
    ent_fac, ent_med = _resolve_entity_focus(focus_entity, proposals, recommendations)
    bat_fac, bat_med = _resolve_batch_focus(focus_batch, store.batches)
    return (
        focus_fac or ent_fac or bat_fac,
        focus_med or ent_med or bat_med,
        focus_batch,
        focus_entity,
    )


def collect_grounded_facts(
    store: ScenarioStore,
    request: ExplainRequest,
    *,
    settings: Settings,
    thresholds: RiskThresholds,
) -> tuple[GroundedSupplyFacts, AnalysisFocus]:
    """Validate enum inputs and collect computed supply-chain facts from all engines."""
    with store.lock:
        forecast_resp = build_forecasts_for_store(
            store, ForecastQuery(thresholds=thresholds)
        )
        expiry_resp = build_expiry_for_store(
            store,
            ExpiryQuery(
                horizon_days=settings.expiry_horizon_days,
                thresholds=thresholds,
                forecast_resp=forecast_resp,
            ),
        )
        proposals = ensure_proposals(
            store,
            thresholds=thresholds,
            forecast_resp=forecast_resp,
            expiry_resp=expiry_resp,
        )
        procurement_resp = build_procurement_recommendations(
            store,
            ProcurementQuery(
                thresholds=thresholds,
                forecast_resp=forecast_resp,
                proposals=proposals,
            ),
        )
        focus_fac, focus_med, focus_batch, focus_entity = _resolve_validated_focus(
            store, request, proposals, procurement_resp.recommendations
        )
        analysis_focus = classify_analysis_focus(request.context_type, request.question)
        medicines_map = store.medicines
        facilities_list = list(store.facilities)
        scenario_id = store.scenario
        as_of_date = store.as_of_date

    rel_recs, rel_skipped = _build_procurement_facts(
        procurement_resp.recommendations,
        procurement_resp.skipped_recommendations,
        focus_fac,
        focus_med,
    )
    facts = GroundedSupplyFacts(
        scenario=scenario_id,
        as_of_date=as_of_date.isoformat(),
        context_type=request.context_type,
        analysis_focus=analysis_focus,
        focus_facility_id=focus_fac,
        focus_medicine_id=focus_med,
        focus_batch_id=focus_batch,
        focus_entity_id=focus_entity,
        facilities=[
            GroundedFacilityFact(
                facility_id=f.facility_id,
                name=f.name,
                facility_type=f.facility_type,
                cold_chain=f.cold_chain,
            )
            for f in facilities_list
        ],
        forecasts=_build_forecast_facts(
            forecast_resp.forecasts, medicines_map, focus_fac, focus_med
        ),
        expiring_batches=_build_expiry_facts(
            expiry_resp.batches, focus_fac, focus_med
        ),
        redistribution_proposals=_select_proposals_for_facts(
            proposals,
            focus_fac=focus_fac,
            focus_med=focus_med,
            focus_entity=focus_entity,
        ),
        procurement_recommendations=rel_recs,
        skipped_procurement=rel_skipped,
    )
    return facts, analysis_focus
