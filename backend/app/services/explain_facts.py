"""Fact collection and store fingerprinting for AI & rules explainers."""

from __future__ import annotations

import hashlib
from dataclasses import dataclass
from datetime import date

from app.core.config import Settings
from app.data.records import FacilityRecord, MedicineRecord, ScenarioStore
from app.models.analytics import (
    ExpiryResponse,
    ExplainRequest,
    ForecastResponse,
    ProcurementResponse,
    RedistributionProposal,
)
from app.models.common import ScenarioId
from app.services.expiry import ExpiryQuery, build_expiry_for_store
from app.services.explain_fact_selectors import (
    build_expiry_facts,
    build_forecast_facts,
    build_procurement_facts,
    select_proposals_for_facts,
)
from app.services.explain_focus import resolve_validated_focus, validate_identifier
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
    GroundedFacilityFact,
    GroundedSupplyFacts,
    classify_analysis_focus,
)
from app.services.redistribution import ensure_proposals

__all__ = [
    "collect_grounded_facts",
    "compute_store_fingerprint",
    "validate_identifier",
]

FINGERPRINT_HEX_LEN = 16


@dataclass(frozen=True, slots=True)
class _SupplySnapshotBundle:
    forecast_resp: ForecastResponse
    expiry_resp: ExpiryResponse
    proposals: list[RedistributionProposal]
    procurement_resp: ProcurementResponse
    focus_fac: str | None
    focus_med: str | None
    focus_batch: str | None
    focus_entity: str | None
    analysis_focus: AnalysisFocus
    medicines_map: dict[str, MedicineRecord]
    facilities_list: list[FacilityRecord]
    scenario_id: ScenarioId
    as_of_date: date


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
    return hashlib.sha256("|".join(state_repr).encode("utf-8")).hexdigest()[:FINGERPRINT_HEX_LEN]


def _snapshot_supply_engines(
    store: ScenarioStore,
    request: ExplainRequest,
    settings: Settings,
    thresholds: RiskThresholds,
) -> _SupplySnapshotBundle:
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
        focus_fac, focus_med, focus_batch, focus_entity = resolve_validated_focus(
            store, request, proposals, procurement_resp.recommendations
        )
        return _SupplySnapshotBundle(
            forecast_resp=forecast_resp,
            expiry_resp=expiry_resp,
            proposals=proposals,
            procurement_resp=procurement_resp,
            focus_fac=focus_fac,
            focus_med=focus_med,
            focus_batch=focus_batch,
            focus_entity=focus_entity,
            analysis_focus=classify_analysis_focus(request.context_type, request.question),
            medicines_map=store.medicines,
            facilities_list=list(store.facilities),
            scenario_id=store.scenario,
            as_of_date=store.as_of_date,
        )


def collect_grounded_facts(
    store: ScenarioStore,
    request: ExplainRequest,
    *,
    settings: Settings,
    thresholds: RiskThresholds,
) -> tuple[GroundedSupplyFacts, AnalysisFocus]:
    """Validate enum inputs and collect computed supply-chain facts from all engines."""
    snap = _snapshot_supply_engines(store, request, settings, thresholds)
    rel_recs, rel_skipped = build_procurement_facts(
        snap.procurement_resp.recommendations,
        snap.procurement_resp.skipped_recommendations,
        snap.focus_fac,
        snap.focus_med,
    )
    facts = GroundedSupplyFacts(
        scenario=snap.scenario_id,
        as_of_date=snap.as_of_date.isoformat(),
        context_type=request.context_type,
        analysis_focus=snap.analysis_focus,
        focus_facility_id=snap.focus_fac,
        focus_medicine_id=snap.focus_med,
        focus_batch_id=snap.focus_batch,
        focus_entity_id=snap.focus_entity,
        facilities=[
            GroundedFacilityFact(
                facility_id=f.facility_id,
                name=f.name,
                facility_type=f.facility_type,
                cold_chain=f.cold_chain,
            )
            for f in snap.facilities_list
        ],
        forecasts=build_forecast_facts(
            snap.forecast_resp.forecasts, snap.medicines_map, snap.focus_fac, snap.focus_med
        ),
        expiring_batches=build_expiry_facts(
            snap.expiry_resp.batches, snap.focus_fac, snap.focus_med
        ),
        redistribution_proposals=select_proposals_for_facts(
            snap.proposals,
            focus_fac=snap.focus_fac,
            focus_med=snap.focus_med,
            focus_entity=snap.focus_entity,
        ),
        procurement_recommendations=rel_recs,
        skipped_procurement=rel_skipped,
    )
    return facts, snap.analysis_focus
