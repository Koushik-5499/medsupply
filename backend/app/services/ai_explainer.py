import asyncio
import hashlib
import json
import logging
import math
import re
import threading
import time
from collections import OrderedDict
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any, Literal

from fastapi import status
from google import genai
from google.genai import types
from pydantic import BaseModel, Field, ValidationError

from app.core.config import Settings
from app.core.exceptions import AppError
from app.data.records import ScenarioStore
from app.models.analytics import (
    AffectedFacility,
    ExplainFactor,
    ExplainRequest,
    ExplainResponse,
    RecommendedAction,
)
from app.models.common import FactorImpact
from app.services.expiry import build_expiry_for_store
from app.services.forecasting import RiskThresholds, build_forecasts_for_store
from app.services.procurement import build_procurement_recommendations
from app.services.prompts import (
    SYSTEM_INSTRUCTION,
    AnalysisFocus,
    GroundedExpiryFact,
    GroundedFacilityFact,
    GroundedForecastFact,
    GroundedProcurementFact,
    GroundedProposalFact,
    GroundedSkippedProcurementFact,
    GroundedSupplyFacts,
    build_explain_user_prompt,
    classify_analysis_focus,
)
from app.services.redistribution import ensure_proposals

logger = logging.getLogger("medsupply")

_ID_PATTERN = re.compile(r"^[A-Za-z0-9_.-]{1,64}$")
_EXPLAIN_DISCLAIMER = (
    "Final clinical, transfer, and procurement decisions always belong to "
    "authorised personnel."
)


class _GeminiAffectedFacility(BaseModel):
    facility_id: str
    facility_name: str
    role: str
    impact: str


class _GeminiRecommendedAction(BaseModel):
    action_type: Literal[
        "redistribution", "procurement", "expiry_mitigation", "monitoring"
    ]
    priority: Literal["immediate", "high", "medium"]
    title: str
    detail: str
    reference_id: str | None = None


class _GeminiFactor(BaseModel):
    name: str
    label: str
    value: str
    impact: FactorImpact
    direction: Literal["up", "down", "neutral"]
    weight: float = Field(ge=0.0, le=1.0)


class _GeminiExplainPayload(BaseModel):
    """Strict structured JSON schema requested from Gemini."""

    summary: str = Field(min_length=10, max_length=700)
    why_it_happens: str = Field(min_length=10, max_length=1800)
    affected_facilities: list[_GeminiAffectedFacility]
    recommended_actions: list[_GeminiRecommendedAction] = Field(min_length=1)
    confidence: float = Field(ge=0.0, le=1.0)
    factors: list[_GeminiFactor] = Field(min_length=1)


@dataclass(slots=True)
class _CacheEntry:
    expires_at: float
    value: ExplainResponse


class ExplainMemoryCache:
    """Thread-safe bounded in-memory TTL cache for identical explain requests."""

    def __init__(self, *, max_entries: int = 64) -> None:
        self._max_entries = max(1, max_entries)
        self._entries: OrderedDict[str, _CacheEntry] = OrderedDict()
        self._lock = threading.Lock()

    def get(self, key: str) -> ExplainResponse | None:
        now = time.monotonic()
        with self._lock:
            entry = self._entries.get(key)
            if entry is None:
                return None
            if entry.expires_at <= now:
                del self._entries[key]
                return None
            self._entries.move_to_end(key)
            return entry.value.model_copy(deep=True)

    def set(self, key: str, value: ExplainResponse, ttl_seconds: float) -> None:
        if ttl_seconds <= 0:
            return
        expires_at = time.monotonic() + ttl_seconds
        with self._lock:
            self._entries[key] = _CacheEntry(
                expires_at=expires_at,
                value=value.model_copy(deep=True),
            )
            self._entries.move_to_end(key)
            while len(self._entries) > self._max_entries:
                self._entries.popitem(last=False)

    def clear(self) -> None:
        with self._lock:
            self._entries.clear()


_EXPLAIN_CACHE = ExplainMemoryCache()
_DEPRECATED_MODELS: set[str] = set()
_DEPRECATED_LOCK = threading.Lock()


def clear_explain_cache() -> None:
    """Clear the shared in-memory explanation cache and model fallback memory."""
    _EXPLAIN_CACHE.clear()
    with _DEPRECATED_LOCK:
        _DEPRECATED_MODELS.clear()


def _validate_identifier(
    value: str | None,
    *,
    field_name: str,
    allowed_values: set[str],
) -> str | None:
    """Validate optional identifiers against safe character rules and store enums."""
    if value is None:
        return None
    cleaned = value.strip()
    if not cleaned:
        return None
    if not _ID_PATTERN.match(cleaned) or cleaned not in allowed_values:
        raise AppError(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            code="INVALID_QUERY_PARAM",
            message=f"Invalid or unknown {field_name} '{cleaned}'.",
            details={f"allowed_{field_name}s": sorted(allowed_values)},
        )
    return cleaned


def _compute_store_fingerprint(store: ScenarioStore) -> str:
    """Hash current stock & audit state so cache invalidates after mutations/uploads."""
    state_repr = [
        store.scenario,
        store.as_of_date.isoformat(),
        str(len(store.audit_log)),
        *(
            f"{b.facility_id}:{b.medicine_id}:{b.batch_id}:{b.quantity}:{b.expiry_date.isoformat()}"
            for b in sorted(
                store.batches,
                key=lambda item: (item.facility_id, item.medicine_id, item.batch_id),
            )
        ),
    ]
    return hashlib.sha256("|".join(state_repr).encode("utf-8")).hexdigest()[:16]


def _collect_grounded_facts(
    store: ScenarioStore,
    request: ExplainRequest,
    *,
    settings: Settings,
    thresholds: RiskThresholds,
) -> tuple[GroundedSupplyFacts, AnalysisFocus]:
    """Validate enum inputs and collect computed supply-chain facts from all engines."""
    with store.lock:
        known_fac_ids = {f.facility_id for f in store.facilities}
        known_med_ids = set(store.medicines.keys())
        known_batch_ids = {b.batch_id for b in store.batches}

        forecast_resp = build_forecasts_for_store(store, thresholds=thresholds)
        expiry_resp = build_expiry_for_store(
            store,
            horizon_days=settings.expiry_horizon_days,
            thresholds=thresholds,
            forecast_resp=forecast_resp,
        )
        proposals = ensure_proposals(
            store,
            thresholds=thresholds,
            forecast_resp=forecast_resp,
            expiry_resp=expiry_resp,
        )
        procurement_resp = build_procurement_recommendations(
            store,
            thresholds=thresholds,
            forecast_resp=forecast_resp,
            proposals=proposals,
        )

        known_entity_ids = {p.id for p in proposals} | {
            r.id for r in procurement_resp.recommendations
        }

        focus_fac = _validate_identifier(
            request.facility_id, field_name="facility_id", allowed_values=known_fac_ids
        )
        focus_med = _validate_identifier(
            request.medicine_id, field_name="medicine_id", allowed_values=known_med_ids
        )
        focus_batch = _validate_identifier(
            request.batch_id, field_name="batch_id", allowed_values=known_batch_ids
        )
        focus_entity = _validate_identifier(
            request.entity_id, field_name="entity_id", allowed_values=known_entity_ids
        )

        # Infer facility/medicine context when an entity_id or batch_id is referenced directly.
        if focus_entity:
            prop = next((p for p in proposals if p.id == focus_entity), None)
            if prop is not None:
                focus_fac = focus_fac or prop.to_facility
                focus_med = focus_med or prop.medicine
            else:
                proc = next(
                    (r for r in procurement_resp.recommendations if r.id == focus_entity),
                    None,
                )
                if proc is not None:
                    focus_fac = focus_fac or proc.facility_id
                    focus_med = focus_med or proc.medicine_id

        if focus_batch:
            batch_obj = next((b for b in store.batches if b.batch_id == focus_batch), None)
            if batch_obj is not None:
                focus_fac = focus_fac or batch_obj.facility_id
                focus_med = focus_med or batch_obj.medicine_id

        analysis_focus = classify_analysis_focus(request.context_type, request.question)
        medicines_map = store.medicines
        facilities_list = list(store.facilities)
        scenario_id = store.scenario
        as_of_date = store.as_of_date

    # Include matching medicine facts across peer facilities when medicine is known
    # so cross-facility donors and expiring stock appear alongside shortage clinics.
    relevant_forecasts = [
        GroundedForecastFact(
            facility_id=fc.facility_id,
            facility_name=fc.facility_name,
            medicine_id=fc.medicine_id,
            medicine_name=fc.medicine_name,
            current_stock=fc.current_stock,
            avg_daily_consumption=fc.avg_daily_consumption,
            recent_14d_avg=fc.recent_14d_avg,
            consumption_trend=fc.consumption_trend,
            days_to_stockout=fc.days_to_stockout,
            predicted_stockout_date=fc.predicted_stockout_date,
            risk_level=fc.risk_level,
            confidence=fc.confidence,
            lead_time_days=medicines_map[fc.medicine_id].lead_time_days,
            unit_cost_usd=medicines_map[fc.medicine_id].unit_cost_usd,
        )
        for fc in forecast_resp.forecasts
        if fc.medicine_id in medicines_map
        and (not focus_med or fc.medicine_id == focus_med)
        and (
            focus_med
            or not focus_fac
            or fc.facility_id == focus_fac
        )
    ][:12]

    relevant_expiry = [
        GroundedExpiryFact(
            batch_id=eb.batch_id,
            facility_id=eb.facility_id,
            facility_name=eb.facility_name,
            medicine_id=eb.medicine_id,
            medicine_name=eb.medicine_name,
            quantity=eb.quantity,
            expiry_date=eb.expiry_date,
            days_to_expiry=eb.days_to_expiry,
            projected_usage_before_expiry=eb.projected_usage_before_expiry,
            units_likely_to_expire=eb.units_likely_to_expire,
            estimated_wastage_value_usd=eb.estimated_wastage_value_usd,
        )
        for eb in expiry_resp.batches
        if (not focus_med or eb.medicine_id == focus_med)
        and (
            focus_med
            or not focus_fac
            or eb.facility_id == focus_fac
        )
    ][:10]

    relevant_proposals: list[GroundedProposalFact] = []
    for p in proposals:
        if focus_entity and p.id == focus_entity:
            pass
        elif (focus_med and p.medicine != focus_med) or (focus_fac and p.from_facility != focus_fac and p.to_facility != focus_fac):
            continue
        safety_check = next(
            (c.detail for c in p.constraint_checks if c.id == "donor_safety_stock"),
            "Safety stock verified",
        )
        relevant_proposals.append(
            GroundedProposalFact(
                id=p.id,
                from_facility=p.from_facility,
                from_facility_name=p.from_facility_name,
                to_facility=p.to_facility,
                to_facility_name=p.to_facility_name,
                medicine_id=p.medicine,
                medicine_name=p.medicine_name,
                batch_id=p.batch_id,
                quantity=p.quantity,
                distance_km=p.distance_km,
                transit_hours=p.transit_hours,
                expiry_benefit=p.expiry_benefit,
                status=p.status,
                donor_safety_stock=safety_check,
                cold_chain_verified=p.cold_chain_verified,
            )
        )
    relevant_proposals = relevant_proposals[:8]

    relevant_procurement = [
        GroundedProcurementFact(
            id=r.id,
            facility_id=r.facility_id,
            facility_name=r.facility_name,
            medicine_id=r.medicine_id,
            medicine_name=r.medicine_name,
            current_stock=r.current_stock,
            effective_stock_after_transfers=r.effective_stock_after_transfers,
            reorder_point=r.reorder_point,
            recommended_quantity=r.recommended_quantity,
            order_by_date=r.order_by_date,
            lead_time_days=r.lead_time_days,
            urgency=r.urgency,
            urgent=r.urgent,
        )
        for r in procurement_resp.recommendations
        if (not focus_med or r.medicine_id == focus_med)
        and (not focus_fac or r.facility_id == focus_fac)
    ][:8]

    relevant_skipped = [
        GroundedSkippedProcurementFact(
            facility_id=s.facility_id,
            medicine_id=s.medicine_id,
            current_stock=s.current_stock,
            incoming_transfer_units=s.incoming_transfer_units,
            reorder_point=s.reorder_point,
            reason=s.reason,
        )
        for s in procurement_resp.skipped_recommendations
        if (not focus_med or s.medicine_id == focus_med)
        and (not focus_fac or s.facility_id == focus_fac)
    ][:6]

    facts = GroundedSupplyFacts(
        scenario=scenario_id,
        as_of_date=as_of_date.isoformat(),
        context_type=request.context_type,
        analysis_focus=analysis_focus,
        focus_facility_id=focus_fac,
        focus_medicine_id=focus_med,
        focus_batch_id=focus_batch,
        focus_entity_id=focus_entity,
        facilities=[
            GroundedFacilityFact(
                facility_id=f.facility_id,
                name=f.name,
                facility_type=f.facility_type,
                cold_chain=f.cold_chain,
            )
            for f in facilities_list
        ],
        forecasts=relevant_forecasts,
        expiring_batches=relevant_expiry,
        redistribution_proposals=relevant_proposals,
        procurement_recommendations=relevant_procurement,
        skipped_procurement=relevant_skipped,
    )
    return facts, analysis_focus


def _direction_for_trend(trend: str) -> Literal["up", "down", "neutral"]:
    if trend == "increasing":
        return "up"
    if trend == "decreasing":
        return "down"
    return "neutral"


def build_rule_based_explanation(
    facts: GroundedSupplyFacts,
    *,
    generated_at: str | None = None,
) -> ExplainResponse:
    """
    Deterministic, schema-identical fallback explanation grounded strictly in
    computed metrics (`source = "rules"`).
    """
    ts_iso = (
        generated_at
        or datetime.now(UTC).isoformat().replace("+00:00", "Z")
    )

    # Identify primary target forecast (requested focus facility/medicine, or most urgent).
    primary_fc: GroundedForecastFact | None = None
    if facts.focus_facility_id and facts.focus_medicine_id:
        primary_fc = next(
            (
                fc
                for fc in facts.forecasts
                if fc.facility_id == facts.focus_facility_id
                and fc.medicine_id == facts.focus_medicine_id
            ),
            None,
        )
    elif facts.focus_facility_id:
        fac_fcs = [
            fc for fc in facts.forecasts if fc.facility_id == facts.focus_facility_id
        ]
        primary_fc = fac_fcs[0] if fac_fcs else None
    if primary_fc is None and facts.forecasts:
        primary_fc = facts.forecasts[0]

    matching_proposals = [
        p
        for p in facts.redistribution_proposals
        if (
            (not facts.focus_facility_id or p.to_facility == facts.focus_facility_id or p.from_facility == facts.focus_facility_id)
            and (not facts.focus_medicine_id or p.medicine_id == facts.focus_medicine_id)
        )
    ]
    top_prop = matching_proposals[0] if matching_proposals else (
        facts.redistribution_proposals[0] if facts.redistribution_proposals else None
    )

    matching_expiry = [
        eb
        for eb in facts.expiring_batches
        if (
            eb.units_likely_to_expire > 0
            and (not facts.focus_medicine_id or eb.medicine_id == facts.focus_medicine_id)
        )
    ]
    top_exp = matching_expiry[0] if matching_expiry else (
        facts.expiring_batches[0] if facts.expiring_batches else None
    )

    matching_proc = [
        r
        for r in facts.procurement_recommendations
        if (
            (not facts.focus_facility_id or r.facility_id == facts.focus_facility_id)
            and (not facts.focus_medicine_id or r.medicine_id == facts.focus_medicine_id)
        )
    ]
    top_proc = matching_proc[0] if matching_proc else (
        facts.procurement_recommendations[0]
        if facts.procurement_recommendations
        else None
    )
    matching_skipped = [
        s
        for s in facts.skipped_procurement
        if (
            (not facts.focus_facility_id or s.facility_id == facts.focus_facility_id)
            and (not facts.focus_medicine_id or s.medicine_id == facts.focus_medicine_id)
        )
    ]

    affected_facilities: list[AffectedFacility] = []
    seen_fac_ids: set[str] = set()
    recommended_actions: list[RecommendedAction] = []
    factors: list[ExplainFactor] = []

    if primary_fc is not None:
        days_text = (
            f"{primary_fc.days_to_stockout:.1f} days"
            if primary_fc.days_to_stockout is not None
            else "no near-term stockout"
        )
        summary_parts: list[str] = [
            f"{primary_fc.facility_name} holds {primary_fc.current_stock} units of "
            f"{primary_fc.medicine_name} ({days_text} cover at "
            f"{primary_fc.avg_daily_consumption:.2f} units/day, {primary_fc.risk_level} risk)."
        ]
        why_parts: list[str] = [
            f"At {primary_fc.facility_name}, current inventory of {primary_fc.medicine_name} is "
            f"{primary_fc.current_stock} units against an EWMA demand forecast of "
            f"{primary_fc.avg_daily_consumption:.2f} units/day "
            f"(14-day average: {primary_fc.recent_14d_avg:.2f}/day, "
            f"trend: {primary_fc.consumption_trend}), projecting "
            + (
                f"stockout in {primary_fc.days_to_stockout:.1f} days "
                f"({primary_fc.predicted_stockout_date})."
                if primary_fc.days_to_stockout is not None
                else "stable supply above the 14-day threshold."
            )
        ]

        role = (
            "shortage_recipient"
            if primary_fc.risk_level in {"critical", "high", "medium"}
            else "monitored_facility"
        )
        affected_facilities.append(
            AffectedFacility(
                facility_id=primary_fc.facility_id,
                facility_name=primary_fc.facility_name,
                role=role,
                impact=(
                    f"{primary_fc.risk_level.capitalize()} risk ({days_text} remaining) "
                    f"with {primary_fc.current_stock} units on hand."
                ),
            )
        )
        seen_fac_ids.add(primary_fc.facility_id)

        factors.append(
            ExplainFactor(
                name=f"{primary_fc.facility_name} Cover Horizon",
                label=f"{primary_fc.facility_name} Cover Horizon",
                value=f"{days_text} ({primary_fc.risk_level})",
                impact="negative"
                if primary_fc.risk_level in {"critical", "high"}
                else "neutral",
                direction="down"
                if primary_fc.days_to_stockout is not None
                and primary_fc.days_to_stockout <= 7.0
                else _direction_for_trend(primary_fc.consumption_trend),
                weight=0.42,
            )
        )
    else:
        summary_parts = [
            f"Network snapshot as of {facts.as_of_date} across {len(facts.facilities)} "
            f"facilities ({len(facts.redistribution_proposals)} transfer proposals, "
            f"{len(facts.procurement_recommendations)} procurement orders)."
        ]
        why_parts = [
            f"Evaluated {len(facts.forecasts)} facility-medicine pairs as of {facts.as_of_date}."
        ]

    if top_prop is not None:
        summary_parts.append(
            f"Proposal {top_prop.id} transfers {top_prop.quantity} units from "
            f"{top_prop.from_facility_name} to {top_prop.to_facility_name}"
            + (
                f", saving {top_prop.expiry_benefit} expiring units."
                if top_prop.expiry_benefit > 0
                else "."
            )
        )
        why_parts.append(
            f"Peer transfer {top_prop.id} moves {top_prop.quantity} units of "
            f"{top_prop.medicine_name} (batch {top_prop.batch_id}) from "
            f"{top_prop.from_facility_name} in {top_prop.transit_hours:.1f}h "
            f"({top_prop.distance_km:.1f} km); {top_prop.donor_safety_stock}"
            + (
                f" and prevents {top_prop.expiry_benefit} units from expiring unused."
                if top_prop.expiry_benefit > 0
                else "."
            )
        )
        if top_prop.from_facility not in seen_fac_ids:
            affected_facilities.append(
                AffectedFacility(
                    facility_id=top_prop.from_facility,
                    facility_name=top_prop.from_facility_name,
                    role="surplus_donor",
                    impact=(
                        f"Can dispatch {top_prop.quantity} units (batch {top_prop.batch_id}); "
                        f"{top_prop.donor_safety_stock}"
                        + (
                            f", preventing {top_prop.expiry_benefit} expiring units."
                            if top_prop.expiry_benefit > 0
                            else "."
                        )
                    ),
                )
            )
            seen_fac_ids.add(top_prop.from_facility)
        if top_prop.to_facility not in seen_fac_ids:
            affected_facilities.append(
                AffectedFacility(
                    facility_id=top_prop.to_facility,
                    facility_name=top_prop.to_facility_name,
                    role="shortage_recipient",
                    impact=f"Receives {top_prop.quantity} units via {top_prop.id}.",
                )
            )
            seen_fac_ids.add(top_prop.to_facility)

        recommended_actions.append(
            RecommendedAction(
                action_type="redistribution",
                priority="immediate",
                title=(
                    f"Review transfer {top_prop.id}: {top_prop.quantity} units of "
                    f"{top_prop.medicine_name} ({top_prop.from_facility} -> {top_prop.to_facility})"
                ),
                detail=(
                    f"{top_prop.transit_hours:.1f}h road transit ({top_prop.distance_km:.1f} km) "
                    f"from batch {top_prop.batch_id}; {top_prop.donor_safety_stock}."
                ),
                reference_id=top_prop.id,
            )
        )
        factors.append(
            ExplainFactor(
                name="Peer Redistribution Benefit",
                label="Peer Redistribution Benefit",
                value=(
                    f"{top_prop.quantity} units in {top_prop.transit_hours:.1f}h "
                    f"({top_prop.expiry_benefit} expiring saved)"
                ),
                impact="positive",
                direction="up",
                weight=0.33,
            )
        )

    if top_exp is not None and top_exp.units_likely_to_expire > 0:
        why_parts.append(
            f"FEFO expiry analysis flags batch {top_exp.batch_id} at "
            f"{top_exp.facility_name} ({top_exp.quantity} units expiring "
            f"{top_exp.expiry_date}, {top_exp.days_to_expiry}d remaining) with "
            f"{top_exp.units_likely_to_expire} units likely to expire unused "
            f"(${top_exp.estimated_wastage_value_usd:.2f} risk)."
        )
        if top_exp.facility_id not in seen_fac_ids:
            affected_facilities.append(
                AffectedFacility(
                    facility_id=top_exp.facility_id,
                    facility_name=top_exp.facility_name,
                    role="expiry_risk_holder",
                    impact=(
                        f"Batch {top_exp.batch_id} has {top_exp.units_likely_to_expire} "
                        f"units at risk of expiring in {top_exp.days_to_expiry} days."
                    ),
                )
            )
            seen_fac_ids.add(top_exp.facility_id)
        factors.append(
            ExplainFactor(
                name="FEFO Expiry Exposure",
                label="FEFO Expiry Exposure",
                value=(
                    f"{top_exp.units_likely_to_expire} units in {top_exp.batch_id} "
                    f"({top_exp.days_to_expiry}d left)"
                ),
                impact="negative" if top_prop is None else "positive",
                direction="down",
                weight=0.25,
            )
        )
        if top_prop is None:
            recommended_actions.append(
                RecommendedAction(
                    action_type="expiry_mitigation",
                    priority="high",
                    title=(
                        f"Prioritise FEFO usage for batch {top_exp.batch_id} at "
                        f"{top_exp.facility_name}"
                    ),
                    detail=(
                        f"{top_exp.units_likely_to_expire} units likely to expire by "
                        f"{top_exp.expiry_date}."
                    ),
                    reference_id=top_exp.batch_id,
                )
            )

    if top_proc is not None:
        why_parts.append(
            f"Procurement engine recommends ordering {top_proc.recommended_quantity} units "
            f"of {top_proc.medicine_name} for {top_proc.facility_name} by "
            f"{top_proc.order_by_date} (reorder point {top_proc.reorder_point}, "
            f"lead time {top_proc.lead_time_days}d)."
        )
        recommended_actions.append(
            RecommendedAction(
                action_type="procurement",
                priority="immediate" if top_proc.urgent else "high",
                title=(
                    f"Order {top_proc.recommended_quantity} units of "
                    f"{top_proc.medicine_name} for {top_proc.facility_name}"
                ),
                detail=(
                    f"Order by {top_proc.order_by_date} to cover {top_proc.lead_time_days}d "
                    f"supplier lead time (effective stock {top_proc.effective_stock_after_transfers} "
                    f"< ROP {top_proc.reorder_point})."
                ),
                reference_id=top_proc.id,
            )
        )
    elif matching_skipped:
        skip_item = matching_skipped[0]
        why_parts.append(skip_item.reason)
        factors.append(
            ExplainFactor(
                name="Supplier Order Offset",
                label="Supplier Order Offset",
                value=(
                    f"+{skip_item.incoming_transfer_units} incoming covers "
                    f"{skip_item.reorder_point} ROP"
                ),
                impact="positive",
                direction="up",
                weight=0.2,
            )
        )

    if not recommended_actions:
        recommended_actions.append(
            RecommendedAction(
                action_type="monitoring",
                priority="medium",
                title="Continue routine FEFO inventory monitoring",
                detail=(
                    "Stock levels are covered without immediate stockout or transfer gaps; "
                    "authorised personnel should review upcoming consumption updates."
                ),
                reference_id=facts.focus_facility_id,
            )
        )

    if not factors:
        factors.append(
            ExplainFactor(
                name="Network Stock Balance",
                label="Network Stock Balance",
                value=f"{len(facts.facilities)} facilities evaluated",
                impact="neutral",
                direction="neutral",
                weight=1.0,
            )
        )

    why_parts.append(_EXPLAIN_DISCLAIMER)

    avg_conf = (
        round(
            sum(f.confidence for f in facts.forecasts[:3])
            / max(1, len(facts.forecasts[:3])),
            2,
        )
        if facts.forecasts
        else 0.78
    )
    confidence = max(0.0, min(1.0, primary_fc.confidence if primary_fc else avg_conf))

    # Ensure normalized weights & strict order for display
    factors.sort(key=lambda item: -item.weight)

    return ExplainResponse(
        summary=" ".join(summary_parts),
        why_it_happens=" ".join(why_parts),
        affected_facilities=affected_facilities,
        recommended_actions=recommended_actions,
        confidence=confidence,
        factors=factors,
        source="rules",
        generated_at=ts_iso,
    )


def _is_deprecated_model_not_found(exc: Exception) -> bool:
    """Detect Google 404 deprecation responses recommending a replacement Flash model."""
    text = str(exc).lower()
    return "404" in text and "no longer available" in text


def _invoke_gemini_sync(
    *,
    api_key: str,
    model_name: str,
    user_prompt: str,
    server_timeout_ms: int,
) -> _GeminiExplainPayload:
    """Execute one structured Gemini generate_content call synchronously."""
    client = genai.Client(
        api_key=api_key,
        http_options=types.HttpOptions(
            timeout=server_timeout_ms,
            retry_options=types.HttpRetryOptions(attempts=1),
        ),
    )
    thinking_cfg = (
        types.ThinkingConfig(thinking_level="MINIMAL")
        if model_name.startswith("gemini-3")
        else None
    )
    response = client.models.generate_content(
        model=model_name,
        contents=user_prompt,
        config=types.GenerateContentConfig(
            system_instruction=SYSTEM_INSTRUCTION,
            temperature=0.1,
            response_mime_type="application/json",
            response_schema=_GeminiExplainPayload,
            thinking_config=thinking_cfg,
        ),
    )
    if getattr(response, "parsed", None) is not None:
        return _GeminiExplainPayload.model_validate(response.parsed)
    raw_text = getattr(response, "text", None)
    if not raw_text:
        raise ValueError("Empty response body returned by Gemini model.")
    parsed_json: Any = json.loads(raw_text)
    return _GeminiExplainPayload.model_validate(parsed_json)


def _to_validated_explain_response(
    payload: _GeminiExplainPayload,
    *,
    allowed_facility_ids: set[str],
    allowed_reference_ids: set[str],
    generated_at: str,
) -> ExplainResponse:
    """Convert and verify structured Gemini output against known IDs & safety rules."""
    clean_affected: list[AffectedFacility] = []
    for af in payload.affected_facilities:
        if af.facility_id not in allowed_facility_ids:
            raise ValueError(f"Unrecognized facility_id '{af.facility_id}' from model.")
        clean_affected.append(
            AffectedFacility(
                facility_id=af.facility_id,
                facility_name=af.facility_name,
                role=af.role,
                impact=af.impact,
            )
        )

    why_text = payload.why_it_happens.strip()
    if "authorised personnel" not in why_text.lower() and "authorized personnel" not in why_text.lower():
        why_text = f"{why_text.rstrip('. ')}. {_EXPLAIN_DISCLAIMER}"

    actions: list[RecommendedAction] = []
    for act in payload.recommended_actions:
        if act.reference_id and act.reference_id not in allowed_reference_ids:
            raise ValueError(f"Unrecognized reference_id '{act.reference_id}' from model.")
        actions.append(
            RecommendedAction(
                action_type=act.action_type,
                priority=act.priority,
                title=act.title.strip(),
                detail=act.detail.strip(),
                reference_id=act.reference_id,
            )
        )
    factors = [
        ExplainFactor(
            label=(f.label or f.name).strip(),
            name=(f.name or f.label).strip(),
            value=f.value.strip(),
            impact=f.impact,
            direction=f.direction,
            weight=round(max(0.0, min(1.0, float(f.weight))), 2),
        )
        for f in payload.factors
    ]
    factors.sort(key=lambda item: -item.weight)

    return ExplainResponse(
        summary=payload.summary.strip(),
        why_it_happens=why_text,
        affected_facilities=clean_affected,
        recommended_actions=actions,
        confidence=round(max(0.0, min(1.0, float(payload.confidence))), 2),
        factors=factors,
        source="ai",
        generated_at=generated_at,
    )


async def generate_explanation(
    store: ScenarioStore,
    request: ExplainRequest,
    *,
    settings: Settings,
    thresholds: RiskThresholds | None = None,
    cache: ExplainMemoryCache | None = None,
) -> ExplainResponse:
    """
    Generate an explainable supply-chain decision brief backed by Gemini when
    configured and healthy, falling back deterministically to `source="rules"`.
    """
    effective_thresholds = thresholds or RiskThresholds(
        critical_days=settings.risk_critical_days,
        high_days=settings.risk_high_days,
        medium_days=settings.risk_medium_days,
    )
    active_cache = cache if cache is not None else _EXPLAIN_CACHE

    facts, analysis_focus = _collect_grounded_facts(
        store,
        request,
        settings=settings,
        thresholds=effective_thresholds,
    )

    with store.lock:
        fingerprint = _compute_store_fingerprint(store)
        known_fac_ids = {f.facility_id for f in store.facilities}
        known_ref_ids = (
            known_fac_ids
            | set(store.medicines.keys())
            | {b.batch_id for b in store.batches}
            | {p.id for p in facts.redistribution_proposals}
            | {r.id for r in facts.procurement_recommendations}
        )
        store_scenario = store.scenario

    cache_key = "|".join(
        [
            store_scenario,
            fingerprint,
            request.context_type,
            facts.focus_facility_id or "",
            facts.focus_medicine_id or "",
            facts.focus_batch_id or "",
            facts.focus_entity_id or "",
            analysis_focus,
            "ai" if settings.has_gemini_key else "rules",
            settings.gemini_model,
        ]
    )

    cached = active_cache.get(cache_key)
    if cached is not None:
        logger.info(
            "Explain cache hit (scenario=%s, context=%s, facility=%s, medicine=%s, source=%s)",
            store_scenario,
            request.context_type,
            facts.focus_facility_id,
            facts.focus_medicine_id,
            cached.source,
        )
        return cached

    generated_at = datetime.now(UTC).isoformat().replace("+00:00", "Z")

    if not settings.has_gemini_key:
        result = build_rule_based_explanation(facts, generated_at=generated_at)
        active_cache.set(cache_key, result, settings.ai_cache_ttl_seconds)
        logger.info(
            "Explain generated via rules (no key configured; context=%s, facility=%s, medicine=%s)",
            request.context_type,
            facts.focus_facility_id,
            facts.focus_medicine_id,
        )
        return result

    api_key = settings.gemini_api_key.get_secret_value().strip()
    user_prompt = build_explain_user_prompt(facts)
    # Google's REST backend rejects X-Server-Timeout < 10s, so keep server header >= 10s
    # while enforcing the exact configured 8.0s wall-clock deadline client-side.
    server_timeout_ms = max(10_000, math.ceil(settings.ai_timeout_seconds * 1000) + 2000)
    deadline = time.monotonic() + settings.ai_timeout_seconds
    models_to_try: list[str] = []
    with _DEPRECATED_LOCK:
        if settings.gemini_model not in _DEPRECATED_MODELS:
            models_to_try.append(settings.gemini_model)
    if (
        settings.gemini_fallback_model
        and settings.gemini_fallback_model not in models_to_try
    ):
        models_to_try.append(settings.gemini_fallback_model)

    for index, model_name in enumerate(models_to_try):
        remaining = deadline - time.monotonic()
        if remaining <= 0.1:
            logger.warning(
                "Gemini explainer timed out (budget=%.1fs, context=%s, facility=%s, medicine=%s)",
                settings.ai_timeout_seconds,
                request.context_type,
                facts.focus_facility_id,
                facts.focus_medicine_id,
            )
            break

        try:
            payload = await asyncio.wait_for(
                asyncio.to_thread(
                    _invoke_gemini_sync,
                    api_key=api_key,
                    model_name=model_name,
                    user_prompt=user_prompt,
                    server_timeout_ms=server_timeout_ms,
                ),
                timeout=remaining,
            )
            result = _to_validated_explain_response(
                payload,
                allowed_facility_ids=known_fac_ids,
                allowed_reference_ids=known_ref_ids,
                generated_at=generated_at,
            )
            active_cache.set(cache_key, result, settings.ai_cache_ttl_seconds)
            logger.info(
                "Explain generated via Gemini (model=%s, context=%s, facility=%s, medicine=%s)",
                model_name,
                request.context_type,
                facts.focus_facility_id,
                facts.focus_medicine_id,
            )
            return result
        except TimeoutError:
            logger.warning(
                "Gemini call exceeded %.1fs timeout (model=%s, context=%s); falling back to rules",
                settings.ai_timeout_seconds,
                model_name,
                request.context_type,
            )
            break
        except (ValidationError, ValueError, json.JSONDecodeError) as exc:
            logger.warning(
                "Gemini output failed schema validation (error=%s, context=%s); falling back to rules",
                type(exc).__name__,
                request.context_type,
            )
            break
        except Exception as exc:
            has_next = index + 1 < len(models_to_try)
            if has_next and _is_deprecated_model_not_found(exc):
                with _DEPRECATED_LOCK:
                    _DEPRECATED_MODELS.add(model_name)
                logger.info(
                    "Primary Gemini model %s returned 404 unavailable; retrying configured fallback model %s",
                    model_name,
                    models_to_try[index + 1],
                )
                continue
            logger.warning(
                "Gemini call failed (error=%s, context=%s); falling back to rules",
                type(exc).__name__,
                request.context_type,
            )
            break

    fallback_result = build_rule_based_explanation(facts, generated_at=generated_at)
    active_cache.set(cache_key, fallback_result, settings.ai_cache_ttl_seconds)
    return fallback_result
