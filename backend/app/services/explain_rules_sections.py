"""Section formatters and focus target selectors for rules-based explanations."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Literal

from app.models.analytics import AffectedFacility, ExplainFactor, RecommendedAction
from app.services.prompts import (
    GroundedExpiryFact,
    GroundedForecastFact,
    GroundedProcurementFact,
    GroundedProposalFact,
    GroundedSkippedProcurementFact,
    GroundedSupplyFacts,
)

EXPLAIN_DISCLAIMER = (
    "Final clinical, transfer, and procurement decisions always belong to "
    "authorised personnel."
)
HIGH_COVER_THRESHOLD_DAYS = 7.0
WEIGHT_COVER_HORIZON = 0.42
WEIGHT_REDIST_BENEFIT = 0.33
WEIGHT_EXPIRY_EXPOSURE = 0.25
WEIGHT_SKIPPED_OFFSET = 0.2


@dataclass(slots=True)
class _RuleExplanationAccumulator:
    summary_parts: list[str] = field(default_factory=list)
    why_parts: list[str] = field(default_factory=list)
    affected_facilities: list[AffectedFacility] = field(default_factory=list)
    seen_fac_ids: set[str] = field(default_factory=set)
    recommended_actions: list[RecommendedAction] = field(default_factory=list)
    factors: list[ExplainFactor] = field(default_factory=list)

    def add_facility(
        self, facility_id: str, facility_name: str, role: str, impact: str
    ) -> None:
        if facility_id in self.seen_fac_ids:
            return
        self.seen_fac_ids.add(facility_id)
        self.affected_facilities.append(
            AffectedFacility(
                facility_id=facility_id,
                facility_name=facility_name,
                role=role,
                impact=impact,
            )
        )


@dataclass(frozen=True, slots=True)
class RuleFocusTargets:
    """Primary grounded facts selected to anchor a deterministic explanation."""

    primary_fc: GroundedForecastFact | None
    top_prop: GroundedProposalFact | None
    top_exp: GroundedExpiryFact | None
    top_proc: GroundedProcurementFact | None
    matching_skipped: list[GroundedSkippedProcurementFact]


def _direction_for_trend(trend: str) -> Literal["up", "down", "neutral"]:
    if trend == "increasing":
        return "up"
    if trend == "decreasing":
        return "down"
    return "neutral"


def _find_exact_forecast(
    forecasts: list[GroundedForecastFact],
    facility_id: str,
    medicine_id: str | None,
) -> GroundedForecastFact | None:
    return next(
        (
            fc
            for fc in forecasts
            if fc.facility_id == facility_id
            and (medicine_id is None or fc.medicine_id == medicine_id)
        ),
        None,
    )


def _select_primary_forecast(facts: GroundedSupplyFacts) -> GroundedForecastFact | None:
    if facts.focus_facility_id and facts.focus_medicine_id:
        match = _find_exact_forecast(
            facts.forecasts, facts.focus_facility_id, facts.focus_medicine_id
        )
        if match is not None:
            return match
    if facts.focus_facility_id:
        fac_match = _find_exact_forecast(facts.forecasts, facts.focus_facility_id, None)
        if fac_match is not None:
            return fac_match
    return facts.forecasts[0] if facts.forecasts else None


def _matches_target(
    fac_match: bool, med_id: str, focus_med: str | None
) -> bool:
    return fac_match and (not focus_med or med_id == focus_med)


def _select_top_proposal(facts: GroundedSupplyFacts) -> GroundedProposalFact | None:
    props = [
        p
        for p in facts.redistribution_proposals
        if _matches_target(
            not facts.focus_facility_id
            or facts.focus_facility_id in (p.to_facility, p.from_facility),
            p.medicine_id,
            facts.focus_medicine_id,
        )
    ]
    if props:
        return props[0]
    return facts.redistribution_proposals[0] if facts.redistribution_proposals else None


def _select_top_expiry(facts: GroundedSupplyFacts) -> GroundedExpiryFact | None:
    exps = [
        eb
        for eb in facts.expiring_batches
        if eb.units_likely_to_expire > 0
        and _matches_target(True, eb.medicine_id, facts.focus_medicine_id)
    ]
    if exps:
        return exps[0]
    return facts.expiring_batches[0] if facts.expiring_batches else None


def _select_top_procurement(
    facts: GroundedSupplyFacts,
) -> GroundedProcurementFact | None:
    for rec in facts.procurement_recommendations:
        fac_ok = not facts.focus_facility_id or rec.facility_id == facts.focus_facility_id
        if _matches_target(fac_ok, rec.medicine_id, facts.focus_medicine_id):
            return rec
    return facts.procurement_recommendations[0] if facts.procurement_recommendations else None


def _select_matching_skipped(
    facts: GroundedSupplyFacts,
) -> list[GroundedSkippedProcurementFact]:
    results: list[GroundedSkippedProcurementFact] = []
    for item in facts.skipped_procurement:
        fac_ok = not facts.focus_facility_id or item.facility_id == facts.focus_facility_id
        if _matches_target(fac_ok, item.medicine_id, facts.focus_medicine_id):
            results.append(item)
    return results


def select_focus_targets(facts: GroundedSupplyFacts) -> RuleFocusTargets:
    """Pick the leading forecast, transfer, expiry, and procurement records."""
    return RuleFocusTargets(
        primary_fc=_select_primary_forecast(facts),
        top_prop=_select_top_proposal(facts),
        top_exp=_select_top_expiry(facts),
        top_proc=_select_top_procurement(facts),
        matching_skipped=_select_matching_skipped(facts),
    )


def _append_network_overview_section(
    acc: _RuleExplanationAccumulator,
    facts: GroundedSupplyFacts,
) -> None:
    acc.summary_parts.append(
        f"Network snapshot as of {facts.as_of_date} across {len(facts.facilities)} "
        f"facilities ({len(facts.redistribution_proposals)} transfer proposals, "
        f"{len(facts.procurement_recommendations)} procurement orders)."
    )
    acc.why_parts.append(
        f"Evaluated {len(facts.forecasts)} facility-medicine pairs as of {facts.as_of_date}."
    )


def _build_cover_factor(
    primary_fc: GroundedForecastFact, days_text: str
) -> ExplainFactor:
    days_to_out = primary_fc.days_to_stockout
    direction = (
        "down"
        if days_to_out is not None and days_to_out <= HIGH_COVER_THRESHOLD_DAYS
        else _direction_for_trend(primary_fc.consumption_trend)
    )
    return ExplainFactor(
        name=f"{primary_fc.facility_name} Cover Horizon",
        label=f"{primary_fc.facility_name} Cover Horizon",
        value=f"{days_text} ({primary_fc.risk_level})",
        impact="negative" if primary_fc.risk_level in {"critical", "high"} else "neutral",
        direction=direction,
        weight=WEIGHT_COVER_HORIZON,
    )


def append_forecast_section(
    acc: _RuleExplanationAccumulator,
    facts: GroundedSupplyFacts,
    primary_fc: GroundedForecastFact | None,
) -> None:
    """Append primary forecast summary, causal explanation, and cover-horizon factor."""
    if primary_fc is None:
        _append_network_overview_section(acc, facts)
        return
    days_to_out = primary_fc.days_to_stockout
    days_text = f"{days_to_out:.1f} days" if days_to_out is not None else "no near-term stockout"
    horizon_clause = (
        f"stockout in {days_to_out:.1f} days ({primary_fc.predicted_stockout_date})."
        if days_to_out is not None
        else "stable supply above the 14-day threshold."
    )
    acc.summary_parts.append(
        f"{primary_fc.facility_name} holds {primary_fc.current_stock} units of "
        f"{primary_fc.medicine_name} ({days_text} cover at "
        f"{primary_fc.avg_daily_consumption:.2f} units/day, {primary_fc.risk_level} risk)."
    )
    acc.why_parts.append(
        f"At {primary_fc.facility_name}, current inventory of {primary_fc.medicine_name} is "
        f"{primary_fc.current_stock} units against an EWMA demand forecast of "
        f"{primary_fc.avg_daily_consumption:.2f} units/day "
        f"(14-day average: {primary_fc.recent_14d_avg:.2f}/day, "
        f"trend: {primary_fc.consumption_trend}), projecting {horizon_clause}"
    )
    role = (
        "shortage_recipient"
        if primary_fc.risk_level in {"critical", "high", "medium"}
        else "monitored_facility"
    )
    acc.add_facility(
        primary_fc.facility_id,
        primary_fc.facility_name,
        role,
        f"{primary_fc.risk_level.capitalize()} risk ({days_text} remaining) with {primary_fc.current_stock} units on hand.",
    )
    acc.factors.append(_build_cover_factor(primary_fc, days_text))
