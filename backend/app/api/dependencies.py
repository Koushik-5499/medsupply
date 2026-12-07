from fastapi import Request

from app.core.config import Settings
from app.data.repository import InMemorySupplyRepository


def get_app_settings(request: Request) -> Settings:
    """Resolve Settings stored on application state."""
    return request.app.state.settings


def get_repository(request: Request) -> InMemorySupplyRepository:
    """Resolve InMemorySupplyRepository stored on application state."""
    return request.app.state.repo
