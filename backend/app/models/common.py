from typing import Any, Literal

from pydantic import BaseModel, ConfigDict

ScenarioId = Literal["challenge", "extended", "uploaded"]
RiskLevel = Literal["critical", "high", "medium", "low"]
FacilityType = Literal["clinic", "health_center", "hospital"]
ConsumptionTrend = Literal["increasing", "stable", "decreasing"]
ProposalStatus = Literal["pending", "approved", "rejected"]
DecisionAction = Literal["approve", "reject"]
ProcurementUrgency = Literal["immediate", "soon", "planned"]
ExplainContextType = Literal[
    "forecast", "expiry", "redistribution", "procurement", "network"
]
ExplainSource = Literal["ai", "rules"]
FactorImpact = Literal["positive", "negative", "neutral"]

ApiErrorCode = Literal[
    "INVALID_SCENARIO",
    "INVALID_QUERY_PARAM",
    "RESOURCE_NOT_FOUND",
    "PROPOSAL_ALREADY_DECIDED",
    "INVALID_CSV_FORMAT",
    "RATE_LIMIT_EXCEEDED",
    "UNAUTHORIZED",
    "FORBIDDEN",
    "INTERNAL_ERROR",
]


class ContractModel(BaseModel):
    """Base Pydantic model enforcing clean contract validation."""

    model_config = ConfigDict(extra="forbid")


class ErrorDetail(ContractModel):
    """Structured error body conforming to API_CONTRACT.md."""

    code: ApiErrorCode
    message: str
    details: dict[str, Any] | None = None


class ApiErrorEnvelope(ContractModel):
    """Top-level API error envelope wrapper."""

    error: ErrorDetail

