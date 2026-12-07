from typing import Literal

from app.models.common import ContractModel, ScenarioId


class AiProviderStatus(ContractModel):
    configured: bool
    model: str | None = None
    fallback_mode: Literal["rules"] = "rules"


class HealthResponse(ContractModel):
    status: Literal["ok", "degraded"]
    service: str
    version: str
    as_of_date: str
    active_scenario: ScenarioId
    available_scenarios: list[ScenarioId]
    data_mode: Literal["simulated"] = "simulated"
    ai_provider: AiProviderStatus
    timestamp: str
