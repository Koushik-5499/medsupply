"""Service readiness and runtime capability HTTP routes."""

from fastapi import APIRouter, Depends

from app.api.dependencies import get_app_settings, get_repository
from app.core.config import Settings
from app.data.repository import InMemorySupplyRepository
from app.models.health import HealthResponse
from app.services.health_service import build_health_response

router = APIRouter(tags=["Health"])


@router.get(
    "/health",
    response_model=HealthResponse,
    summary="Service health and runtime capability metadata",
)
async def get_health(
    repo: InMemorySupplyRepository = Depends(get_repository),
    settings: Settings = Depends(get_app_settings),
) -> HealthResponse:
    """Return service readiness, active scenario metadata, and AI provider status."""
    return build_health_response(repo=repo, settings=settings)
