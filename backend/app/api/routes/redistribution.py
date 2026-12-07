from fastapi import APIRouter, Depends, Path, Query

from app.api.dependencies import get_repository, get_risk_thresholds
from app.core.security import require_pharmacist_role, verify_api_secret
from app.data.repository import InMemorySupplyRepository
from app.models.analytics import (
    RedistributionDecisionRequest,
    RedistributionDecisionResponse,
    RedistributionResponse,
)
from app.models.common import ProposalStatus, ScenarioId
from app.services.forecasting import RiskThresholds
from app.services.redistribution import (
    apply_redistribution_decision,
    build_redistribution_response,
)

router = APIRouter(
    tags=["Redistribution"], dependencies=[Depends(verify_api_secret)]
)


@router.get(
    "/redistribution",
    response_model=RedistributionResponse,
    summary="List prioritized medicine redistribution proposals and decision audit log",
)
async def get_redistribution(
    scenario: ScenarioId | None = Query(default=None),
    status_filter: ProposalStatus | None = Query(default=None, alias="status"),
    facility_id: str | None = Query(
        default=None, min_length=1, max_length=64, pattern=r"^[A-Za-z0-9_.-]+$"
    ),
    medicine_id: str | None = Query(
        default=None, min_length=1, max_length=64, pattern=r"^[A-Za-z0-9_.-]+$"
    ),
    repo: InMemorySupplyRepository = Depends(get_repository),
    thresholds: RiskThresholds = Depends(get_risk_thresholds),
) -> RedistributionResponse:
    store = repo.get_store(scenario)
    return build_redistribution_response(
        store,
        status_filter=status_filter,
        facility_id=facility_id,
        medicine_id=medicine_id,
        thresholds=thresholds,
    )


@router.post(
    "/redistribution/{id}/decision",
    response_model=RedistributionDecisionResponse,
    summary="Approve or reject a pending redistribution proposal",
    dependencies=[Depends(require_pharmacist_role)],
)
async def decide_redistribution(
    payload: RedistributionDecisionRequest,
    id: str = Path(..., min_length=1, max_length=64, pattern=r"^[A-Za-z0-9_-]+$"),
    scenario: ScenarioId | None = Query(default=None),
    repo: InMemorySupplyRepository = Depends(get_repository),
    thresholds: RiskThresholds = Depends(get_risk_thresholds),
) -> RedistributionDecisionResponse:
    store = repo.get_store(scenario)
    return apply_redistribution_decision(
        store,
        id,
        payload,
        thresholds=thresholds,
    )

