"""Deterministic rules-based supply explanation builder (schema-identical Gemini fallback)."""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Literal

from app.models.analytics import (
    AffectedFacility,
    ExplainFactor,
    ExplainResponse,
    RecommendedAction,
)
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


def _select_focus_targets(
    facts: GroundedSupplyFacts,
) -> tuple[
    GroundedForecastFact | None,
    GroundedProposalFact | None,
    GroundedExpiryFact | None,
    GroundedProcurementFact | None,
    list[GroundedSkippedProcurementFact],
]:
    primary_fc = _select_primary_forecast(facts)
    top_prop = _select_top_proposal(facts)
    top_exp = _select_top_expiry(facts)

    procs = [
        r
        for r in facts.procurement_recommendations
        if _matches_target(
            not facts.focus_facility_id or r.facility_id == facts.focus_facility_id,
            r.medicine_id,
            facts.focus_medicine_id,
        )
    ]
    top_proc = procs[0] if procs else (
        facts.procurement_recommendations[0] if facts.procurement_recommendations else None
    )
    skipped = [
        s
        for s in facts.skipped_procurement
        if _matches_target(
            not facts.focus_facility_id or s.facility_id == facts.focus_facility_id,
            s.medicine_id,
            facts.focus_medicine_id,
        )
    ]
    return primary_fc, top_prop, top_exp, top_proc, skipped


def _append_forecast_section(
    acc: _RuleExplanationAccumulator,
    facts: GroundedSupplyFacts,
    primary_fc: GroundedForecastFact | None,
) -> None:
    if primary_fc is None:
        acc.summary_parts.append(
            f"Network snapshot as of {facts.as_of_date} across {len(facts.facilities)} "
            f"facilities ({len(facts.redistribution_proposals)} transfer proposals, "
            f"{len(facts.procurement_recommendations)} procurement orders)."
        )
        acc.why_parts.append(
            f"Evaluated {len(facts.forecasts)} facility-medicine pairs as of {facts.as_of_date}."
        )
        return

    days_text = (
        f"{primary_fc.days_to_stockout:.1f} days"
        if primary_fc.days_to_stockout is not None
        else "no near-term stockout"
    )
    horizon_clause = (
        f"stockout in {primary_fc.days_to_stockout:.1f} days ({primary_fc.predicted_stockout_date})."
        if primary_fc.days_to_stockout is not None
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
    direction = (
        "down"
        if primary_fc.days_to_stockout is not None and primary_fc.days_to_stockout <= 7.0
        else _direction_for_trend(primary_fc.consumption_trend)
    )
    acc.factors.append(
        ExplainFactor(
            name=f"{primary_fc.facility_name} Cover Horizon",
            label=f"{primary_fc.facility_name} Cover Horizon",
            value=f"{days_text} ({primary_fc.risk_level})",
            impact="negative" if primary_fc.risk_level in {"critical", "high"} else "neutral",
            direction=direction,
            weight=0.42,
        )
    )


def _append_proposal_section(
    acc: _RuleExplanationAccumulator,
    top_prop: GroundedProposalFact,
) -> None:
    expiry_suffix = (
        f", saving {top_prop.expiry_benefit} expiring units."
        if top_prop.expiry_benefit > 0
        else "."
    )
    expiry_detail = (
        f" and prevents {top_prop.expiry_benefit} units from expiring unused."
        if top_prop.expiry_benefit > 0
        else "."
    )
    acc.summary_parts.append(
        f"Proposal {top_prop.id} transfers {top_prop.quantity} units from "
        f"{top_prop.from_facility_name} to {top_prop.to_facility_name}{expiry_suffix}"
    )
    acc.why_parts.append(
        f"Peer transfer {top_prop.id} moves {top_prop.quantity} units of "
        f"{top_prop.medicine_name} (batch {top_prop.batch_id}) from "
        f"{top_prop.from_facility_name} in {top_prop.transit_hours:.1f}h "
        f"({top_prop.distance_km:.1f} km); {top_prop.donor_safety_stock}{expiry_detail}"
    )
    donor_expiry_note = (
        f", preventing {top_prop.expiry_benefit} expiring units."
        if top_prop.expiry_benefit > 0
        else "."
    )
    acc.add_facility(
        top_prop.from_facility,
        top_prop.from_facility_name,
        "surplus_donor",
        f"Can dispatch {top_prop.quantity} units (batch {top_prop.batch_id}); {top_prop.donor_safety_stock}{donor_expiry_note}",
    )
    acc.add_facility(
        top_prop.to_facility,
        top_prop.to_facility_name,
        "shortage_recipient",
        f"Receives {top_prop.quantity} units via {top_prop.id}.",
    )
    acc.recommended_actions.append(
        RecommendedAction(
            action_type="redistribution",
            priority="immediate",
            title=f"Review transfer {top_prop.id}: {top_prop.quantity} units of {top_prop.medicine_name} ({top_prop.from_facility} -> {top_prop.to_facility})",
            detail=f"{top_prop.transit_hours:.1f}h road transit ({top_prop.distance_km:.1f} km) from batch {top_prop.batch_id}; {top_prop.donor_safety_stock}.",
            reference_id=top_prop.id,
        )
    )
    acc.factors.append(
        ExplainFactor(
            name="Peer Redistribution Benefit",
            label="Peer Redistribution Benefit",
            value=f"{top_prop.quantity} units in {top_prop.transit_hours:.1f}h ({top_prop.expiry_benefit} expiring saved)",
            impact="positive",
            direction="up",
            weight=0.33,
        )
    )


def _append_expiry_section(
    acc: _RuleExplanationAccumulator,
    top_exp: GroundedExpiryFact,
    *,
    has_transfer: bool,
) -> None:
    acc.why_parts.append(
        f"FEFO expiry analysis flags batch {top_exp.batch_id} at "
        f"{top_exp.facility_name} ({top_exp.quantity} units expiring "
        f"{top_exp.expiry_date}, {top_exp.days_to_expiry}d remaining) with "
        f"{top_exp.units_likely_to_expire} units likely to expire unused "
        f"(${top_exp.estimated_wastage_value_usd:.2f} risk)."
    )
    acc.add_facility(
        top_exp.facility_id,
        top_exp.facility_name,
        "expiry_risk_holder",
        f"Batch {top_exp.batch_id} has {top_exp.units_likely_to_expire} units at risk of expiring in {top_exp.days_to_expiry} days.",
    )
    acc.factors.append(
        ExplainFactor(
            name="FEFO Expiry Exposure",
            label="FEFO Expiry Exposure",
            value=f"{top_exp.units_likely_to_expire} units in {top_exp.batch_id} ({top_exp.days_to_expiry}d left)",
            impact="positive" if has_transfer else "negative",
            direction="down",
            weight=0.25,
        )
    )
    if not has_transfer:
        acc.recommended_actions.append(
            RecommendedAction(
                action_type="expiry_mitigation",
                priority="high",
                title=f"Prioritise FEFO usage for batch {top_exp.batch_id} at {top_exp.facility_name}",
                detail=f"{top_exp.units_likely_to_expire} units likely to expire by {top_exp.expiry_date}.",
                reference_id=top_exp.batch_id,
            )
        )


def _append_procurement_section(
    acc: _RuleExplanationAccumulator,
    top_proc: GroundedProcurementFact | None,
    matching_skipped: list[GroundedSkippedProcurementFact],
) -> None:
    if top_proc is not None:
        acc.why_parts.append(
            f"Procurement engine recommends ordering {top_proc.recommended_quantity} units "
            f"of {top_proc.medicine_name} for {top_proc.facility_name} by "
            f"{top_proc.order_by_date} (reorder point {top_proc.reorder_point}, "
            f"lead time {top_proc.lead_time_days}d)."
        )
        acc.recommended_actions.append(
            RecommendedAction(
                action_type="procurement",
                priority="immediate" if top_proc.urgent else "high",
                title=f"Order {top_proc.recommended_quantity} units of {top_proc.medicine_name} for {top_proc.facility_name}",
                detail=f"Order by {top_proc.order_by_date} to cover {top_proc.lead_time_days}d supplier lead time (effective stock {top_proc.effective_stock_after_transfers} < ROP {top_proc.reorder_point}).",
                reference_id=top_proc.id,
            )
        )
        return

    if matching_skipped:
        skip_item = matching_skipped[0]
        acc.why_parts.append(skip_item.reason)
        acc.factors.append(
            ExplainFactor(
                name="Supplier Order Offset",
                label="Supplier Order Offset",
                value=f"+{skip_item.incoming_transfer_units} incoming covers {skip_item.reorder_point} ROP",
                impact="positive",
                direction="up",
                weight=0.2,
            )
        )


def build_rule_based_explanation(
    facts: GroundedSupplyFacts,
    *,
    generated_at: str | None = None,
) -> ExplainResponse:
    """
    Deterministic, schema-identical fallback explanation grounded strictly in
    computed metrics (`source = "rules"`).
    """
    ts_iso = generated_at or datetime.now(UTC).isoformat().replace("+00:00", "Z")
    primary_fc, top_prop, top_exp, top_proc, matching_skipped = _select_focus_targets(facts)

    acc = _RuleExplanationAccumulator()
    _append_forecast_section(acc, facts, primary_fc)
    if top_prop is not None:
        _append_proposal_section(acc, top_prop)
    if top_exp is not None and top_exp.units_likely_to_expire > 0:
        _append_expiry_section(acc, top_exp, has_transfer=top_prop is not None)
    _append_procurement_section(acc, top_proc, matching_skipped)

    if not acc.recommended_actions:
        acc.recommended_actions.append(
            RecommendedAction(
                action_type="monitoring",
                priority="medium",
                title="Continue routine FEFO inventory monitoring",
                detail="Stock levels are covered without immediate stockout or transfer gaps; authorised personnel should review upcoming consumption updates.",
                reference_id=facts.focus_facility_id,
            )
        )
    if not acc.factors:
        acc.factors.append(
            ExplainFactor(
                name="Network Stock Balance",
                label="Network Stock Balance",
                value=f"{len(facts.facilities)} facilities evaluated",
                impact="neutral",
                direction="neutral",
                weight=1.0,
            )
        )

    acc.why_parts.append(EXPLAIN_DISCLAIMER)
    avg_conf = (
        round(sum(f.confidence for f in facts.forecasts[:3]) / max(1, len(facts.forecasts[:3])), 2)
        if facts.forecasts
        else 0.78
    )
    confidence = max(0.0, min(1.0, primary_fc.confidence if primary_fc else avg_conf))
    acc.factors.sort(key=lambda item: -item.weight)

    return ExplainResponse(
        summary=" ".join(acc.summary_parts),
        why_it_happens=" ".join(acc.why_parts),
        affected_facilities=acc.affected_facilities,
        recommended_actions=acc.recommended_actions,
        confidence=confidence,
        factors=acc.factors,
        source="rules",
        generated_at=ts_iso,
    )
