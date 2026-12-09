"""Service health and AI capability summary builder."""

from datetime import UTC, datetime

from app.core.config import Settings
from app.data.repository import InMemorySupplyRepository
from app.models.health import AiProviderStatus, HealthResponse


def build_health_response(
    repo: InMemorySupplyRepository, settings: Settings
) -> HealthResponse:
    """Build API health response without exposing sensitive configuration."""
    store = repo.get_store(repo.active_scenario)
    return HealthResponse(
        status="ok",
        service=settings.app_name,
        version=settings.app_version,
        as_of_date=store.as_of_date.isoformat(),
        active_scenario=repo.active_scenario,
        available_scenarios=repo.available_scenarios(),
        data_mode="simulated",
        ai_provider=AiProviderStatus(
            configured=settings.has_gemini_key,
            model=settings.gemini_model if settings.has_gemini_key else None,
            fallback_mode="rules",
        ),
        timestamp=datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ"),
    )

