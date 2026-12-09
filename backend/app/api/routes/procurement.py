"""Supplier procurement recommendation HTTP routes."""

from fastapi import APIRouter, Depends, Query

from app.api.dependencies import IdentifierQuery, get_repository, get_risk_thresholds
from app.core.security import verify_api_secret
from app.data.repository import InMemorySupplyRepository
from app.models.analytics import ProcurementResponse
from app.models.common import ProcurementUrgency, ScenarioId
from app.services.forecasting import RiskThresholds
from app.services.procurement import (
    ProcurementQuery,
    build_procurement_recommendations,
)

router = APIRouter(tags=["Procurement"], dependencies=[Depends(verify_api_secret)])


@router.get(
    "/procurement",
    response_model=ProcurementResponse,
    summary="List reorder recommendations accounting for pending inbound transfers",
)
async def get_procurement(
    scenario: ScenarioId | None = Query(default=None),
    facility_id: IdentifierQuery = None,
    medicine_id: IdentifierQuery = None,
    urgency: ProcurementUrgency | None = Query(default=None),
    repo: InMemorySupplyRepository = Depends(get_repository),
    thresholds: RiskThresholds = Depends(get_risk_thresholds),
) -> ProcurementResponse:
    """Return lead-time aware procurement recommendations and transfer-skipped orders."""
    store = repo.get_store(scenario)
    return build_procurement_recommendations(
        store,
        ProcurementQuery(
            facility_id=facility_id,
            medicine_id=medicine_id,
            urgency=urgency,
            thresholds=thresholds,
        ),
    )

