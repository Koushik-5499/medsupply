"""Network facility metadata and distance matrix HTTP routes."""

from fastapi import APIRouter, Depends, Query

from app.api.dependencies import get_repository, get_risk_thresholds
from app.core.security import verify_api_secret
from app.data.repository import InMemorySupplyRepository
from app.models.common import ScenarioId
from app.models.facility import FacilitiesResponse
from app.services.forecasting import RiskThresholds
from app.services.inventory_service import list_facilities

router = APIRouter(tags=["Facilities"], dependencies=[Depends(verify_api_secret)])


@router.get(
    "/facilities",
    response_model=FacilitiesResponse,
    summary="List facilities with stock totals, critical alerts, and transit distances",
)
async def get_facilities(
    scenario: ScenarioId | None = Query(default=None),
    repo: InMemorySupplyRepository = Depends(get_repository),
    thresholds: RiskThresholds = Depends(get_risk_thresholds),
) -> FacilitiesResponse:
    """Return network facilities enriched with stock totals, critical counts, and distances."""
    return list_facilities(repo=repo, scenario=scenario, thresholds=thresholds)
