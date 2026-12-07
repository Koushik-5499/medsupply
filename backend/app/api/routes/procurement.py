from fastapi import APIRouter, Depends, Query

from app.api.dependencies import get_repository, get_risk_thresholds
from app.core.security import verify_api_secret
from app.data.repository import InMemorySupplyRepository
from app.models.analytics import ProcurementResponse
from app.models.common import ProcurementUrgency, ScenarioId
from app.services.forecasting import RiskThresholds
from app.services.procurement import build_procurement_recommendations

router = APIRouter(tags=["Procurement"], dependencies=[Depends(verify_api_secret)])


@router.get(
    "/procurement",
    response_model=ProcurementResponse,
    summary="List reorder recommendations accounting for pending inbound transfers",
)
async def get_procurement(
    scenario: ScenarioId | None = Query(default=None),
    facility_id: str | None = Query(
        default=None, min_length=1, max_length=64, pattern=r"^[A-Za-z0-9_.-]+$"
    ),
    medicine_id: str | None = Query(
        default=None, min_length=1, max_length=64, pattern=r"^[A-Za-z0-9_.-]+$"
    ),
    urgency: ProcurementUrgency | None = Query(default=None),
    repo: InMemorySupplyRepository = Depends(get_repository),
    thresholds: RiskThresholds = Depends(get_risk_thresholds),
) -> ProcurementResponse:
    store = repo.get_store(scenario)
    return build_procurement_recommendations(
        store,
        facility_id=facility_id,
        medicine_id=medicine_id,
        urgency=urgency,
        thresholds=thresholds,
    )

