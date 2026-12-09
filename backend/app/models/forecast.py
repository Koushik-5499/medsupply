"""Forecast domain schemas for consumption series and stockout risk predictions."""

from app.models.common import ConsumptionTrend, ContractModel, RiskLevel, ScenarioId


class ConsumptionPoint(ContractModel):
    """Single day observation in a historical consumption series."""

    date: str
    units_consumed: int


class ForecastItem(ContractModel):
    """Projected stockout horizon and EWMA consumption metrics for a pair."""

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
