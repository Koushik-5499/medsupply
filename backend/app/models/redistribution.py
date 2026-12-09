"""Redistribution transfer proposal, audit log, and decision request contracts."""

from typing import Literal

from pydantic import Field, field_validator

from app.models.common import (
    ContractModel,
    DecisionAction,
    ProposalStatus,
    ScenarioId,
    strip_control_chars,
)


class ConstraintCheck(ContractModel):
    """Operational safety or logistics check attached to a transfer proposal."""

    id: str
    label: str
    detail: str
    passed: bool


class DecisionAuditEntry(ContractModel):
    """Immutable audit log entry recorded when deciding a transfer proposal."""

    proposal_id: str
    decision: DecisionAction
    decided_by: str
    decided_at: str
    note: str | None = None
    from_facility: str
    to_facility: str
    medicine: str
    quantity: int


class RedistributionProposal(ContractModel):
    """Constraint-checked donor-to-recipient transfer recommendation."""

    id: str
    from_facility: str
    from_facility_name: str
    to_facility: str
    to_facility_name: str
    medicine: str
    medicine_name: str
    batch_id: str
    quantity: int
    distance_km: float
    transit_hours: float
    expiry_benefit: int
    expiry_benefit_summary: str
    cold_chain_required: bool
    cold_chain_verified: bool
    status: ProposalStatus
    priority_score: float
    reasons: list[str]
    constraint_checks: list[ConstraintCheck] = Field(default_factory=list)
    created_at: str
    decided_at: str | None = None
    decision_note: str | None = None


class RedistributionSummary(ContractModel):
    """Aggregate counters and units saved across redistribution proposals."""

    total: int
    pending: int
    approved: int
    rejected: int
    total_units_proposed: int
    total_expiry_units_saved: int


class RedistributionResponse(ContractModel):
    """Redistribution endpoint response envelope."""

    scenario: ScenarioId
    as_of_date: str
    summary: RedistributionSummary
    proposals: list[RedistributionProposal]
    audit_log: list[DecisionAuditEntry] = Field(default_factory=list)


class RedistributionDecisionRequest(ContractModel):
    """Request body for recording an approve/reject redistribution decision."""

    decision: DecisionAction
    decided_by: str | None = Field(default=None, max_length=120)
    note: str | None = Field(default=None, max_length=400)

    @field_validator("decided_by", "note")
    @classmethod
    def sanitize_decision_text(cls, value: str | None) -> str | None:
        """Strip unsafe ASCII control characters from audit text fields."""
        return strip_control_chars(value)


class RedistributionDecisionResponse(ContractModel):
    """Confirmation payload returned after committing a transfer decision."""

    id: str
    status: Literal["approved", "rejected"]
    decided_at: str
    decided_by: str | None = None
    note: str | None = None
    inventory_updated: bool
    proposal: RedistributionProposal
