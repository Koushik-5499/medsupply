"""Stockout forecast HTTP routes."""

from fastapi import APIRouter, Depends, Query

from app.api.dependencies import IdentifierQuery, get_repository, get_risk_thresholds
from app.core.security import verify_api_secret
from app.data.repository import InMemorySupplyRepository
from app.models.analytics import ForecastResponse
from app.models.common import RiskLevel, ScenarioId
from app.services.forecasting import (
    ForecastQuery,
    RiskThresholds,
    build_forecasts_for_store,
)

router = APIRouter(tags=["Forecast"], dependencies=[Depends(verify_api_secret)])


@router.get(
    "/forecast",
    response_model=ForecastResponse,
    summary="Predict stockout horizons using 30-day EWMA and weekday adjustment",
)
async def get_forecast(
    scenario: ScenarioId | None = Query(default=None),
    facility_id: IdentifierQuery = None,
    medicine_id: IdentifierQuery = None,
    risk_level: RiskLevel | None = Query(default=None),
    window_days: int = Query(default=60, ge=7, le=90),
    include_history: bool = Query(default=False),
    repo: InMemorySupplyRepository = Depends(get_repository),
    thresholds: RiskThresholds = Depends(get_risk_thresholds),
) -> ForecastResponse:
    """Return urgency-sorted stockout horizon predictions per facility and medicine."""
    store = repo.get_store(scenario)
    return build_forecasts_for_store(
        store,
        ForecastQuery(
            facility_id=facility_id,
            medicine_id=medicine_id,
            risk_level=risk_level,
            window_days=window_days,
            include_history=include_history,
            thresholds=thresholds,
        ),
    )
