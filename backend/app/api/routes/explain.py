"""Explainable AI supply-chain decision support routes."""

from fastapi import APIRouter, Depends, Request

from app.api.dependencies import get_app_settings, get_repository, get_risk_thresholds
from app.core.config import Settings
from app.core.security import explain_rate_limit, limiter, verify_api_secret
from app.data.repository import InMemorySupplyRepository
from app.models.analytics import ExplainRequest, ExplainResponse
from app.services.ai_explainer import ExplainOptions, generate_explanation
from app.services.forecasting import RiskThresholds

router = APIRouter(tags=["AI Insights"], dependencies=[Depends(verify_api_secret)])


@router.post(
    "/explain",
    response_model=ExplainResponse,
    summary="Generate a grounded AI or rule-based supply-chain explanation",
)
@limiter.limit(explain_rate_limit)
async def explain_decision(
    request: Request,
    payload: ExplainRequest,
    repo: InMemorySupplyRepository = Depends(get_repository),
    settings: Settings = Depends(get_app_settings),
    thresholds: RiskThresholds = Depends(get_risk_thresholds),
) -> ExplainResponse:
    """Return a grounded AI or deterministic rule-based decision explanation."""
    store = repo.get_store(payload.scenario)
    return await generate_explanation(
        store,
        payload,
        settings,
        ExplainOptions(thresholds=thresholds),
    )

