"""Stateful proposal approval/rejection execution and audit log helpers."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Literal

from app.core.exceptions import ProposalAlreadyDecidedError, ResourceNotFoundError
from app.data.records import BatchRecord, ScenarioStore
from app.models.analytics import (
    DecisionAuditEntry,
    RedistributionDecisionRequest,
    RedistributionDecisionResponse,
    RedistributionProposal,
)
from app.services.forecasting import RiskThresholds
from app.services.redistribution_matcher import RedistributionConfig

DEFAULT_DECISION_ACTOR = "supply-coordinator"


@dataclass(frozen=True, slots=True)
class ProposalDecisionOptions:
    """Optional configuration and clock overrides when applying a decision."""

    thresholds: RiskThresholds | None = None
    config: RedistributionConfig | None = None
    decided_at: datetime | None = None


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
        raise ProposalAlreadyDecidedError.insufficient_source_stock(
            proposal.batch_id, proposal.from_facility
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


def _require_pending_proposal(
    proposals: list[RedistributionProposal],
    proposal_id: str,
) -> RedistributionProposal:
    proposal = next((p for p in proposals if p.id == proposal_id), None)
    if proposal is None:
        raise ResourceNotFoundError.proposal_not_found(proposal_id)
    if proposal.status != "pending":
        raise ProposalAlreadyDecidedError.already_decided(proposal_id, proposal.status)
    return proposal


def execute_proposal_decision(
    store: ScenarioStore,
    proposals: list[RedistributionProposal],
    proposal_id: str,
    decision_request: RedistributionDecisionRequest,
    decided_at: datetime | None,
) -> RedistributionDecisionResponse:
    """Execute validated approve/reject mutation and record the audit entry."""
    proposal = _require_pending_proposal(proposals, proposal_id)
    ts = decided_at or datetime.now(UTC)
    decided_iso = ts.astimezone(UTC).isoformat().replace("+00:00", "Z")
    actor = (decision_request.decided_by or "").strip() or DEFAULT_DECISION_ACTOR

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
