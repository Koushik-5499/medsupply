"""Deterministic rules-based supply explanation builder (schema-identical Gemini fallback)."""

from __future__ import annotations

from datetime import UTC, datetime

from app.models.analytics import ExplainFactor, ExplainResponse, RecommendedAction
from app.services.explain_rules_sections import (
    EXPLAIN_DISCLAIMER,
    WEIGHT_EXPIRY_EXPOSURE,
    WEIGHT_REDIST_BENEFIT,
    WEIGHT_SKIPPED_OFFSET,
    _RuleExplanationAccumulator,
    append_forecast_section,
    select_focus_targets,
)
from app.services.prompts import (
    GroundedExpiryFact,
    GroundedForecastFact,
    GroundedProcurementFact,
    GroundedProposalFact,
    GroundedSkippedProcurementFact,
    GroundedSupplyFacts,
)

__all__ = [
    "EXPLAIN_DISCLAIMER",
    "_RuleExplanationAccumulator",
    "build_rule_based_explanation",
]

CONFIDENCE_SAMPLE_SIZE = 3
DEFAULT_RULES_CONFIDENCE = 0.78


def _append_proposal_narrative(
    acc: _RuleExplanationAccumulator, top_prop: GroundedProposalFact
) -> None:
    has_benefit = top_prop.expiry_benefit > 0
    expiry_suffix = f", saving {top_prop.expiry_benefit} expiring units." if has_benefit else "."
    expiry_detail = f" and prevents {top_prop.expiry_benefit} units from expiring unused." if has_benefit else "."
    donor_expiry_note = f", preventing {top_prop.expiry_benefit} expiring units." if has_benefit else "."
    acc.summary_parts.append(
        f"Proposal {top_prop.id} transfers {top_prop.quantity} units from {top_prop.from_facility_name} to {top_prop.to_facility_name}{expiry_suffix}"
    )
    acc.why_parts.append(
        f"Peer transfer {top_prop.id} moves {top_prop.quantity} units of {top_prop.medicine_name} (batch {top_prop.batch_id}) from {top_prop.from_facility_name} in {top_prop.transit_hours:.1f}h ({top_prop.distance_km:.1f} km); {top_prop.donor_safety_stock}{expiry_detail}"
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


def _compute_rules_confidence(
    facts: GroundedSupplyFacts, primary_fc: GroundedForecastFact | None
) -> float:
    sample = facts.forecasts[:CONFIDENCE_SAMPLE_SIZE]
    avg_conf = (
        round(sum(f.confidence for f in sample) / max(1, len(sample)), 2)
        if facts.forecasts
        else DEFAULT_RULES_CONFIDENCE
    )
    return max(0.0, min(1.0, primary_fc.confidence if primary_fc else avg_conf))


def _append_proposal_section(
    acc: _RuleExplanationAccumulator,
    top_prop: GroundedProposalFact,
) -> None:
    _append_proposal_narrative(acc, top_prop)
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
            weight=WEIGHT_REDIST_BENEFIT,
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
            weight=WEIGHT_EXPIRY_EXPOSURE,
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
                weight=WEIGHT_SKIPPED_OFFSET,
            )
        )


def _ensure_default_actions_and_factors(
    acc: _RuleExplanationAccumulator,
    facts: GroundedSupplyFacts,
) -> None:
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


def build_rule_based_explanation(
    facts: GroundedSupplyFacts,
    *,
    generated_at: str | None = None,
) -> ExplainResponse:
    """Build deterministic fallback explanation grounded in computed metrics."""
    ts_iso = generated_at or datetime.now(UTC).isoformat().replace("+00:00", "Z")
    targets = select_focus_targets(facts)
    acc = _RuleExplanationAccumulator()

    append_forecast_section(acc, facts, targets.primary_fc)
    if targets.top_prop is not None:
        _append_proposal_section(acc, targets.top_prop)
    if targets.top_exp is not None and targets.top_exp.units_likely_to_expire > 0:
        _append_expiry_section(
            acc, targets.top_exp, has_transfer=targets.top_prop is not None
        )
    _append_procurement_section(acc, targets.top_proc, targets.matching_skipped)

    _ensure_default_actions_and_factors(acc, facts)
    acc.why_parts.append(EXPLAIN_DISCLAIMER)
    acc.factors.sort(key=lambda item: -item.weight)

    return ExplainResponse(
        summary=" ".join(acc.summary_parts),
        why_it_happens=" ".join(acc.why_parts),
        affected_facilities=acc.affected_facilities,
        recommended_actions=acc.recommended_actions,
        confidence=_compute_rules_confidence(facts, targets.primary_fc),
        factors=acc.factors,
        source="rules",
        generated_at=ts_iso,
    )
