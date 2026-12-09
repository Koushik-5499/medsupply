"""Compatibility barrel re-exporting analytics domain contract models."""

from app.models.expiry import ExpiryResponse, ExpiryRiskBatch, ExpirySummary
from app.models.explain import (
    AffectedFacility,
    ExplainFactor,
    ExplainRequest,
    ExplainResponse,
    RecommendedAction,
)
from app.models.forecast import ConsumptionPoint, ForecastItem, ForecastResponse
from app.models.procurement import (
    ProcurementRecommendation,
    ProcurementResponse,
    ProcurementSummary,
    SkippedProcurement,
)
from app.models.redistribution import (
    ConstraintCheck,
    DecisionAuditEntry,
    RedistributionDecisionRequest,
    RedistributionDecisionResponse,
    RedistributionProposal,
    RedistributionResponse,
    RedistributionSummary,
)

__all__ = [
    "AffectedFacility",
    "ConstraintCheck",
    "ConsumptionPoint",
    "DecisionAuditEntry",
    "ExpiryResponse",
    "ExpiryRiskBatch",
    "ExpirySummary",
    "ExplainFactor",
    "ExplainRequest",
    "ExplainResponse",
    "ForecastItem",
    "ForecastResponse",
    "ProcurementRecommendation",
    "ProcurementResponse",
    "ProcurementSummary",
    "RecommendedAction",
    "RedistributionDecisionRequest",
    "RedistributionDecisionResponse",
    "RedistributionProposal",
    "RedistributionResponse",
    "RedistributionSummary",
    "SkippedProcurement",
]
