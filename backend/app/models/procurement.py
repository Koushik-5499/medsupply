"""Supplier procurement recommendation and transfer-offset schemas."""

from pydantic import Field

from app.models.common import ContractModel, ProcurementUrgency, ScenarioId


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
