"""Shared Pydantic primitives, literal enums, and error envelope contracts."""

import re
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

_CONTROL_CHARS_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]+")


def strip_control_chars(value: str | None) -> str | None:
    """Strip unsafe ASCII control characters from free-text payload fields."""
    if value is None:
        return None
    return _CONTROL_CHARS_RE.sub(" ", value).strip()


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
