"""Expiry tracking schemas for FEFO batch projections and wastage summaries."""

from app.models.common import ContractModel, RiskLevel, ScenarioId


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
