"""FastAPI dependency providers for settings, repository state, and thresholds."""

from typing import Annotated, cast

from fastapi import Depends, Query, Request

from app.core.config import Settings
from app.data.repository import InMemorySupplyRepository
from app.services.forecasting import RiskThresholds

IdentifierQuery = Annotated[
    str | None,
    Query(min_length=1, max_length=64, pattern=r"^[A-Za-z0-9_.-]+$"),
]


def get_app_settings(request: Request) -> Settings:
    """Resolve Settings stored on application state."""
    return cast(Settings, request.app.state.settings)


def get_repository(request: Request) -> InMemorySupplyRepository:
    """Resolve InMemorySupplyRepository stored on application state."""
    return cast(InMemorySupplyRepository, request.app.state.repo)


def get_risk_thresholds(
    settings: Settings = Depends(get_app_settings),
) -> RiskThresholds:
    """Build configurable stockout risk thresholds from application settings."""
    return RiskThresholds(
        critical_days=settings.risk_critical_days,
        high_days=settings.risk_high_days,
        medium_days=settings.risk_medium_days,
    )
