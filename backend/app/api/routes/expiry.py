"""Expiry simulation and wastage alert HTTP routes."""

from fastapi import APIRouter, Depends, Query

from app.api.dependencies import (
    IdentifierQuery,
    get_app_settings,
    get_repository,
    get_risk_thresholds,
)
from app.core.config import Settings
from app.core.security import verify_api_secret
from app.data.repository import InMemorySupplyRepository
from app.models.analytics import ExpiryResponse
from app.models.common import ScenarioId
from app.services.expiry import ExpiryQuery, build_expiry_for_store
from app.services.forecasting import RiskThresholds

router = APIRouter(tags=["Expiry"], dependencies=[Depends(verify_api_secret)])


@router.get(
    "/expiry",
    response_model=ExpiryResponse,
    summary="Simulate FEFO batch consumption and flag batches nearing expiry",
)
async def get_expiry(
    scenario: ScenarioId | None = Query(default=None),
    facility_id: IdentifierQuery = None,
    medicine_id: IdentifierQuery = None,
    horizon_days: int | None = Query(default=None, ge=1, le=365),
    repo: InMemorySupplyRepository = Depends(get_repository),
    settings: Settings = Depends(get_app_settings),
    thresholds: RiskThresholds = Depends(get_risk_thresholds),
) -> ExpiryResponse:
    """Return FEFO expiry risk simulations and wastage impact summaries."""
    store = repo.get_store(scenario)
    return build_expiry_for_store(
        store,
        ExpiryQuery(
            facility_id=facility_id,
            medicine_id=medicine_id,
            horizon_days=(
                horizon_days if horizon_days is not None else settings.expiry_horizon_days
            ),
            thresholds=thresholds,
        ),
    )
