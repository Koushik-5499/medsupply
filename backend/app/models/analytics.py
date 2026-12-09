import re
from typing import Literal

from pydantic import Field, field_validator

from app.models.common import (
    ConsumptionTrend,
    ContractModel,
    DecisionAction,
    ExplainContextType,
    ExplainSource,
    FactorImpact,
    ProcurementUrgency,
    ProposalStatus,
    RiskLevel,
    ScenarioId,
)


class ConsumptionPoint(ContractModel):
    """Single day observation in a historical consumption series."""

    date: str
    units_consumed: int


class ForecastItem(ContractModel):
    """Projected stockout horizon and EWMA consumption metrics for a facility-medicine pair."""

    facility_id: str
    facility_name: str
    medicine_id: str
    medicine_name: str
    current_stock: int
    avg_daily_consumption: float
    recent_14d_avg: float
    consumption_trend: ConsumptionTrend
    days_to_stockout: float | None = None
    predicted_stockout_date: str | None = None
    risk_level: RiskLevel
    confidence: float
    history_days_used: int
    projected_consumption_30d: int
    history: list[ConsumptionPoint] | None = None


class ForecastResponse(ContractModel):
    """Forecast endpoint response envelope."""

    scenario: ScenarioId
    as_of_date: str
    window_days: int
    summary: dict[RiskLevel, int]
    forecasts: list[ForecastItem]


class ExpiryRiskBatch(ContractModel):
    """FEFO expiry risk simulation outcome for an individual inventory batch."""

    batch_id: str
    facility_id: str
    facility_name: str
    medicine_id: str
    medicine_name: str
    quantity: int
    expiry_date: str
    days_to_expiry: int
    avg_daily_consumption: float
    projected_usage_before_expiry: int
    units_likely_to_expire: int
    risk_level: RiskLevel
    estimated_wastage_value_usd: float
    suggested_action: str


class ExpirySummary(ContractModel):
    """Aggregated wastage impact across at-risk batches."""

    at_risk_batches: int
    total_units_likely_to_expire: int
    estimated_wastage_value_usd: float


class ExpiryResponse(ContractModel):
    """Expiry endpoint response envelope."""

    scenario: ScenarioId
    as_of_date: str
    horizon_days: int
    summary: ExpirySummary
    batches: list[ExpiryRiskBatch]


class ConstraintCheck(ContractModel):
    """Operational safety or logistics verification result attached to a transfer proposal."""

    id: str
    label: str
    detail: str
    passed: bool


class DecisionAuditEntry(ContractModel):
    """Immutable audit log entry recorded when approving or rejecting a transfer proposal."""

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


_CONTROL_CHARS_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]+")


def _strip_control_chars(value: str | None) -> str | None:
    if value is None:
        return None
    return _CONTROL_CHARS_RE.sub(" ", value).strip()


class RedistributionDecisionRequest(ContractModel):
    """Request body for recording an approve/reject redistribution decision."""

    decision: DecisionAction
    decided_by: str | None = Field(default=None, max_length=120)
    note: str | None = Field(default=None, max_length=400)

    @field_validator("decided_by", "note")
    @classmethod
    def sanitize_decision_text(_cls, value: str | None) -> str | None:
        """Strip unsafe ASCII control characters from audit text fields."""
        return _strip_control_chars(value)


class RedistributionDecisionResponse(ContractModel):
    """Confirmation payload returned after committing a redistribution decision."""

    id: str
    status: Literal["approved", "rejected"]
    decided_at: str
    decided_by: str | None = None
    note: str | None = None
    inventory_updated: bool
    proposal: RedistributionProposal


class ProcurementRecommendation(ContractModel):
    """Lead-time aware supplier reorder recommendation for a facility-medicine pair."""

    id: str
    facility_id: str
    facility_name: str
    medicine_id: str
    medicine_name: str
    current_stock: int
    effective_stock_after_transfers: int
    avg_daily_consumption: float
    reorder_point: int
    recommended_quantity: int
    order_by_date: str
    lead_time_days: int
    safety_stock_days: int
    target_cover_days: int
    urgency: ProcurementUrgency
    urgent: bool = False
    estimated_cost_usd: float
    notes: str


class SkippedProcurement(ContractModel):
    """Notice explaining a supplier order avoided by pending inbound transfers."""

    facility_id: str
    facility_name: str
    medicine_id: str
    medicine_name: str
    current_stock: int
    incoming_transfer_units: int
    reorder_point: int
    reason: str


class ProcurementSummary(ContractModel):
    """Aggregate reorder volumes, cost, and transfer-offset counts."""

    total_recommendations: int
    immediate_orders: int
    total_recommended_units: int
    estimated_total_cost_usd: float
    skipped_due_to_transfers: int = 0


class ProcurementResponse(ContractModel):
    """Procurement endpoint response envelope."""

    scenario: ScenarioId
    as_of_date: str
    summary: ProcurementSummary
    recommendations: list[ProcurementRecommendation]
    skipped_recommendations: list[SkippedProcurement] = Field(default_factory=list)


class ExplainRequest(ContractModel):
    """Request payload scoping an AI or rule-based supply-chain explanation."""

    scenario: ScenarioId | None = None
    context_type: ExplainContextType
    entity_id: str | None = Field(default=None, max_length=64)
    facility_id: str | None = Field(default=None, max_length=64)
    medicine_id: str | None = Field(default=None, max_length=64)
    batch_id: str | None = Field(default=None, max_length=64)
    question: str | None = Field(default=None, max_length=500)

    @field_validator("question")
    @classmethod
    def sanitize_question(_cls, value: str | None) -> str | None:
        """Strip unsafe ASCII control characters from natural-language questions."""
        return _strip_control_chars(value)


class AffectedFacility(ContractModel):
    """Facility impacted by the explained supply-chain event."""

    facility_id: str
    facility_name: str
    role: str
    impact: str


class RecommendedAction(ContractModel):
    """Prioritized next operational step surfaced by the explanation."""

    action_type: Literal[
        "redistribution", "procurement", "expiry_mitigation", "monitoring"
    ]
    priority: Literal["immediate", "high", "medium"]
    title: str
    detail: str
    reference_id: str | None = None


class ExplainFactor(ContractModel):
    """Weighted quantitative driver underlying an explanation brief."""

    label: str
    value: str
    impact: FactorImpact
    weight: float = Field(ge=0.0, le=1.0)
    name: str | None = None
    direction: Literal["up", "down", "neutral"] | None = None


class ExplainResponse(ContractModel):
    """Structured explainable intelligence response returned by Gemini or rules."""

    summary: str
    why_it_happens: str
    affected_facilities: list[AffectedFacility]
    recommended_actions: list[RecommendedAction]
    confidence: float = Field(ge=0.0, le=1.0)
    factors: list[ExplainFactor]
    source: ExplainSource
    generated_at: str

