"""Redistribution proposal generation, querying, and stateful approval/rejection."""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Literal

from fastapi import status

from app.core.exceptions import AppError
from app.data.records import BatchRecord, ScenarioStore
from app.models.analytics import (
    DecisionAuditEntry,
    ExpiryResponse,
    ForecastItem,
    ForecastResponse,
    RedistributionDecisionRequest,
    RedistributionDecisionResponse,
    RedistributionProposal,
    RedistributionResponse,
    RedistributionSummary,
)
from app.models.common import ProposalStatus
from app.services.forecasting import RiskThresholds
from app.services.redistribution_matcher import (
    MatchingWorkspace,
    RedistributionConfig,
    commit_proposal,
    find_best_candidate,
    prepare_matching_workspace,
    rank_shortage_recipients,
)

__all__ = [
    "RedistributionConfig",
    "apply_redistribution_decision",
    "build_redistribution_response",
    "ensure_proposals",
    "generate_redistribution_proposals",
]


def _allocate_recipient_transfers(
    ws: MatchingWorkspace,
    rec_fc: ForecastItem,
    initial_need: int,
    cfg: RedistributionConfig,
    proposals: list[RedistributionProposal],
    created_at_iso: str,
) -> None:
    med = ws.medicines_map.get(rec_fc.medicine_id)
    rec_fac = ws.fac_map.get(rec_fc.facility_id)
    if med is None or rec_fac is None or rec_fc.days_to_stockout is None:
        return

    remaining_need = initial_need
    while remaining_need > 0:
        best = find_best_candidate(
            ws, rec_fac, med, rec_fc.days_to_stockout, remaining_need, cfg
        )
        if best is None:
            break
        remaining_need -= best.quantity
        proposals.append(
            commit_proposal(ws, best, med, len(proposals) + 1, cfg, created_at_iso)
        )


def generate_redistribution_proposals(
    store: ScenarioStore,
    *,
    thresholds: RiskThresholds | None = None,
    config: RedistributionConfig | None = None,
    forecast_resp: ForecastResponse | None = None,
    expiry_resp: ExpiryResponse | None = None,
) -> list[RedistributionProposal]:
    """Compute prioritized, constraint-verified redistribution proposals across a store."""
    cfg = config or RedistributionConfig()
    effective_thresholds = thresholds or RiskThresholds()
    with store.lock:
        ws, forecasts = prepare_matching_workspace(
            store, cfg, effective_thresholds, forecast_resp, expiry_resp
        )
        recipients = rank_shortage_recipients(forecasts, cfg, effective_thresholds)
        proposals: list[RedistributionProposal] = []
        created_at_iso = f"{ws.as_of_date.isoformat()}T08:00:00Z"

        for rec_fc, initial_need in recipients:
            _allocate_recipient_transfers(
                ws, rec_fc, initial_need, cfg, proposals, created_at_iso
            )

        proposals.sort(key=lambda p: (-p.priority_score, -p.expiry_benefit, p.id))
        return proposals


def ensure_proposals(
    store: ScenarioStore,
    *,
    thresholds: RiskThresholds | None = None,
    config: RedistributionConfig | None = None,
    forecast_resp: ForecastResponse | None = None,
    expiry_resp: ExpiryResponse | None = None,
) -> list[RedistributionProposal]:
    """Lazily compute and cache proposals on the ScenarioStore."""
    with store.lock:
        if store.proposals is None:
            store.proposals = generate_redistribution_proposals(
                store,
                thresholds=thresholds,
                config=config,
                forecast_resp=forecast_resp,
                expiry_resp=expiry_resp,
            )
        return store.proposals


def _matches_proposal_filter(
    proposal: RedistributionProposal,
    status_filter: ProposalStatus | None,
    facility_id: str | None,
    medicine_id: str | None,
) -> bool:
    if status_filter and proposal.status != status_filter:
        return False
    if facility_id and facility_id not in (proposal.from_facility, proposal.to_facility):
        return False
    return not (medicine_id and proposal.medicine != medicine_id)


def _summarize_proposals(filtered: list[RedistributionProposal]) -> RedistributionSummary:
    return RedistributionSummary(
        total=len(filtered),
        pending=sum(1 for p in filtered if p.status == "pending"),
        approved=sum(1 for p in filtered if p.status == "approved"),
        rejected=sum(1 for p in filtered if p.status == "rejected"),
        total_units_proposed=sum(p.quantity for p in filtered),
        total_expiry_units_saved=sum(p.expiry_benefit for p in filtered),
    )


def build_redistribution_response(
    store: ScenarioStore,
    *,
    status_filter: ProposalStatus | None = None,
    facility_id: str | None = None,
    medicine_id: str | None = None,
    thresholds: RiskThresholds | None = None,
    config: RedistributionConfig | None = None,
) -> RedistributionResponse:
    """Return redistribution proposals filtered by optional query params + audit log."""
    with store.lock:
        all_proposals = ensure_proposals(store, thresholds=thresholds, config=config)
        filtered = [
            p
            for p in all_proposals
            if _matches_proposal_filter(p, status_filter, facility_id, medicine_id)
        ]
        return RedistributionResponse(
            scenario=store.scenario,
            as_of_date=store.as_of_date.isoformat(),
            summary=_summarize_proposals(filtered),
            proposals=filtered,
            audit_log=list(store.audit_log),
        )


def _find_batch(
    batches: list[BatchRecord],
    facility_id: str,
    medicine_id: str,
    batch_id: str,
) -> BatchRecord | None:
    return next(
        (
            b
            for b in batches
            if b.facility_id == facility_id
            and b.medicine_id == medicine_id
            and b.batch_id == batch_id
        ),
        None,
    )


def _transfer_batch_in_store(
    store: ScenarioStore,
    proposal: RedistributionProposal,
) -> None:
    """Deduct transfer units from source batch and credit recipient facility in memory."""
    source_batch = _find_batch(
        store.batches, proposal.from_facility, proposal.medicine, proposal.batch_id
    )
    if source_batch is None or source_batch.quantity < proposal.quantity:
        raise AppError(
            status_code=status.HTTP_409_CONFLICT,
            code="PROPOSAL_ALREADY_DECIDED",
            message=(
                f"Insufficient stock remaining in source batch '{proposal.batch_id}' "
                f"at {proposal.from_facility} to complete transfer."
            ),
        )

    source_batch.quantity -= proposal.quantity
    expiry_date = source_batch.expiry_date
    if source_batch.quantity <= 0:
        store.batches = [b for b in store.batches if b is not source_batch]

    transfer_batch_id = f"TRF-{proposal.batch_id}"
    existing_target = _find_batch(
        store.batches, proposal.to_facility, proposal.medicine, transfer_batch_id
    )
    if existing_target is not None:
        existing_target.quantity += proposal.quantity
    else:
        store.batches.append(
            BatchRecord(
                facility_id=proposal.to_facility,
                medicine_id=proposal.medicine,
                batch_id=transfer_batch_id,
                quantity=proposal.quantity,
                expiry_date=expiry_date,
                received_date=store.as_of_date,
            )
        )


def apply_redistribution_decision(
    store: ScenarioStore,
    proposal_id: str,
    decision_request: RedistributionDecisionRequest,
    *,
    thresholds: RiskThresholds | None = None,
    config: RedistributionConfig | None = None,
    decided_at: datetime | None = None,
) -> RedistributionDecisionResponse:
    """Approve or reject a pending proposal, updating inventory and audit log."""
    with store.lock:
        proposals = ensure_proposals(store, thresholds=thresholds, config=config)
        proposal = next((p for p in proposals if p.id == proposal_id), None)
        if proposal is None:
            raise AppError(
                status_code=status.HTTP_404_NOT_FOUND,
                code="RESOURCE_NOT_FOUND",
                message=f"Redistribution proposal '{proposal_id}' not found.",
            )
        if proposal.status != "pending":
            raise AppError(
                status_code=status.HTTP_409_CONFLICT,
                code="PROPOSAL_ALREADY_DECIDED",
                message=f"Proposal '{proposal_id}' has already been {proposal.status}.",
                details={"current_status": proposal.status},
            )

        ts = decided_at or datetime.now(UTC)
        decided_iso = ts.astimezone(UTC).isoformat().replace("+00:00", "Z")
        actor = (decision_request.decided_by or "").strip() or "supply-coordinator"

        if decision_request.decision == "approve":
            _transfer_batch_in_store(store, proposal)
            new_status: Literal["approved", "rejected"] = "approved"
            inventory_updated = True
        else:
            new_status = "rejected"
            inventory_updated = False

        proposal.status = new_status
        proposal.decided_at = decided_iso
        proposal.decision_note = decision_request.note
        store.audit_log.append(
            DecisionAuditEntry(
                proposal_id=proposal.id,
                decision=decision_request.decision,
                decided_by=actor,
                decided_at=decided_iso,
                note=decision_request.note,
                from_facility=proposal.from_facility,
                to_facility=proposal.to_facility,
                medicine=proposal.medicine,
                quantity=proposal.quantity,
            )
        )
        return RedistributionDecisionResponse(
            id=proposal.id,
            status=new_status,
            decided_at=decided_iso,
            decided_by=actor,
            note=decision_request.note,
            inventory_updated=inventory_updated,
            proposal=proposal,
        )
