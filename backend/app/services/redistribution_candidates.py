"""Recipient shortage ranking, best-donor selection, and proposal commitment."""

from __future__ import annotations

import math
from dataclasses import dataclass

from app.data.records import FacilityRecord, MedicineRecord
from app.models.analytics import ForecastItem, RedistributionProposal
from app.services.forecasting import RiskThresholds
from app.services.redistribution_constraints import (
    build_constraint_checks,
    build_reasons,
    evaluate_candidate,
)
from app.services.redistribution_models import (
    CandidateEvalInput,
    CandidateTransfer,
    MatchingWorkspace,
    RedistributionConfig,
    is_cold_chain_compatible,
)

UNRANKED_STOCKOUT_DAYS = 9999.0


@dataclass(frozen=True, slots=True)
class RecipientCandidateLookup:
    """Search criteria to find the best donor batch for a shortage recipient."""

    ws: MatchingWorkspace
    rec_fac: FacilityRecord
    med: MedicineRecord
    rec_days: float
    remaining_need: int
    cfg: RedistributionConfig


@dataclass(frozen=True, slots=True)
class ProposalCommitInput:
    """Committed transfer selection and metadata to emit a RedistributionProposal."""

    ws: MatchingWorkspace
    best: CandidateTransfer
    med: MedicineRecord
    proposal_idx: int
    cfg: RedistributionConfig
    created_at_iso: str


def _need_deficit_if_eligible(
    fc: ForecastItem,
    cfg: RedistributionConfig,
    thresholds: RiskThresholds,
) -> int:
    if fc.avg_daily_consumption <= 0 or fc.days_to_stockout is None:
        return 0
    if fc.days_to_stockout > thresholds.medium_days:
        return 0
    return max(
        0,
        math.ceil(cfg.target_cover_days * fc.avg_daily_consumption) - fc.current_stock,
    )


def rank_shortage_recipients(
    forecasts: list[ForecastItem],
    cfg: RedistributionConfig,
    thresholds: RiskThresholds,
) -> list[tuple[ForecastItem, int]]:
    """Sort shortage pairs by earliest stockout horizon and deficit volume."""
    recipients = [
        (fc, need)
        for fc in forecasts
        if (need := _need_deficit_if_eligible(fc, cfg, thresholds)) > 0
    ]
    recipients.sort(
        key=lambda item: (
            item[0].days_to_stockout
            if item[0].days_to_stockout is not None
            else UNRANKED_STOCKOUT_DAYS,
            -item[1],
            item[0].facility_id,
            item[0].medicine_id,
        )
    )
    return recipients


def find_best_candidate(lookup: RecipientCandidateLookup) -> CandidateTransfer | None:
    """Select the highest-scoring feasible donor batch transfer for a recipient need."""
    candidates: list[CandidateTransfer] = []
    for donor_fac in lookup.ws.facilities_list:
        pair = (donor_fac.facility_id, lookup.med.medicine_id)
        if lookup.ws.donor_surplus.get(pair, 0) <= 0:
            continue
        for batch in lookup.ws.batches_by_pair.get(pair, []):
            cand = evaluate_candidate(
                CandidateEvalInput(
                    ws=lookup.ws,
                    donor_fac=donor_fac,
                    rec_fac=lookup.rec_fac,
                    med=lookup.med,
                    batch=batch,
                    rec_days_to_stockout=lookup.rec_days,
                    rec_remaining_need=lookup.remaining_need,
                    config=lookup.cfg,
                )
            )
            if cand is not None:
                candidates.append(cand)
    if not candidates:
        return None
    return min(
        candidates,
        key=lambda c: (
            -c.score,
            -c.expiry_benefit,
            c.distance_km,
            c.donor_facility.facility_id,
            c.batch.batch_id,
        ),
    )


def commit_proposal(params: ProposalCommitInput) -> RedistributionProposal:
    """Deduct committed units from workspace balances and construct proposal model."""
    best = params.best
    ws = params.ws
    med = params.med
    donor_pair = (best.donor_facility.facility_id, med.medicine_id)
    bkey = (best.donor_facility.facility_id, med.medicine_id, best.batch.batch_id)
    ws.donor_surplus[donor_pair] -= best.quantity
    ws.pair_stock[donor_pair] -= best.quantity
    ws.batch_remaining[bkey] -= best.quantity
    if bkey in ws.expiring_units_by_batch:
        ws.expiring_units_by_batch[bkey] = max(
            0, ws.expiring_units_by_batch[bkey] - best.expiry_benefit
        )

    cold_chain_ok = is_cold_chain_compatible(
        med, best.donor_facility, best.recipient_facility
    )
    days_to_exp = (best.batch.expiry_date - ws.as_of_date).days
    expiry_summary = (
        f"Saves {best.expiry_benefit} units from expiring before "
        f"{best.batch.expiry_date.isoformat()} ({days_to_exp}d left)"
        if best.expiry_benefit > 0
        else (
            f"Balances network stock using batch {best.batch.batch_id} "
            f"({days_to_exp}d shelf life remaining)"
        )
    )
    return RedistributionProposal(
        id=f"REDIST-{params.proposal_idx:03d}",
        from_facility=best.donor_facility.facility_id,
        from_facility_name=best.donor_facility.name,
        to_facility=best.recipient_facility.facility_id,
        to_facility_name=best.recipient_facility.name,
        medicine=med.medicine_id,
        medicine_name=med.name,
        batch_id=best.batch.batch_id,
        quantity=best.quantity,
        distance_km=best.distance_km,
        transit_hours=best.transit_hours,
        expiry_benefit=best.expiry_benefit,
        expiry_benefit_summary=expiry_summary,
        cold_chain_required=med.cold_chain_required,
        cold_chain_verified=cold_chain_ok,
        status="pending",
        priority_score=best.score,
        reasons=build_reasons(best, med),
        constraint_checks=build_constraint_checks(best, med, params.cfg),
        created_at=params.created_at_iso,
    )
