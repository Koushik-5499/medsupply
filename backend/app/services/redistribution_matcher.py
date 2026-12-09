"""Constraint-checked donor/recipient scoring & matching engine for redistribution."""

from __future__ import annotations

import math
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import date

from app.data.csv_loader import compute_road_km_and_hours
from app.data.records import BatchRecord, FacilityRecord, MedicineRecord, ScenarioStore
from app.models.analytics import (
    ConstraintCheck,
    ExpiryResponse,
    ExpiryRiskBatch,
    ForecastItem,
    ForecastResponse,
    RedistributionProposal,
)
from app.services.expiry import ExpiryQuery, build_expiry_for_store
from app.services.forecasting import (
    ForecastQuery,
    RiskThresholds,
    build_forecasts_for_store,
)


@dataclass(frozen=True, slots=True)
class RedistributionConfig:
    """Configurable thresholds and operational limits for redistribution planning."""

    target_cover_days: float = 18.0
    safety_stock_days: float = 21.0
    max_vehicle_capacity: int = 120
    min_shelf_life_on_arrival_days: int = 7
    expiry_horizon_days: int = 30
    distance_cost_weight: float = 0.05
    expiry_benefit_weight: float = 3.0


@dataclass(frozen=True, slots=True)
class CandidateTransfer:
    """Scored feasible donor-to-recipient transfer candidate before commitment."""

    score: float
    donor_facility: FacilityRecord
    recipient_facility: FacilityRecord
    batch: BatchRecord
    quantity: int
    distance_km: float
    transit_hours: float
    expiry_benefit: int
    donor_safety_stock: int
    donor_remaining_after: int
    donor_days_remaining_after: float | None
    recipient_days_to_stockout: float
    recipient_need: int
    remaining_shelf_life_days: float


@dataclass(slots=True)
class MatchingWorkspace:
    """Mutable working state tracking batch allocations and surplus across matching rounds."""

    as_of_date: date
    fac_map: dict[str, FacilityRecord]
    facilities_list: list[FacilityRecord]
    medicines_map: dict[str, MedicineRecord]
    distances: dict[tuple[str, str], tuple[float, float]]
    fc_by_pair: dict[tuple[str, str], ForecastItem]
    batches_by_pair: dict[tuple[str, str], list[BatchRecord]] = field(
        default_factory=lambda: defaultdict(list)
    )
    pair_stock: dict[tuple[str, str], int] = field(
        default_factory=lambda: defaultdict(int)
    )
    batch_remaining: dict[tuple[str, str, str], int] = field(default_factory=dict)
    donor_safety: dict[tuple[str, str], int] = field(default_factory=dict)
    donor_surplus: dict[tuple[str, str], int] = field(default_factory=dict)
    expiring_units_by_batch: dict[tuple[str, str, str], int] = field(default_factory=dict)


def _route_distance_and_hours(
    distances: dict[tuple[str, str], tuple[float, float]],
    from_fac: FacilityRecord,
    to_fac: FacilityRecord,
) -> tuple[float, float]:
    pair = (from_fac.facility_id, to_fac.facility_id)
    if pair in distances:
        return distances[pair]
    return compute_road_km_and_hours(from_fac.lat, from_fac.lng, to_fac.lat, to_fac.lng)


def _compute_donor_expected_use_until_expiry(
    near_expiry_batches: list[ExpiryRiskBatch],
) -> int:
    return sum(
        max(0, b.projected_usage_before_expiry)
        for b in near_expiry_batches
        if b.days_to_expiry > 0
    )


def build_constraint_checks(
    cand: CandidateTransfer,
    med: MedicineRecord,
    cfg: RedistributionConfig,
) -> list[ConstraintCheck]:
    """Construct auditable constraint verification records for a proposal."""
    transit_days = cand.transit_hours / 24.0
    cold_chain_ok = (
        True
        if not med.cold_chain_required
        else (cand.donor_facility.cold_chain and cand.recipient_facility.cold_chain)
    )
    return [
        ConstraintCheck(
            id="donor_safety_stock",
            label="Donor keeps safety stock",
            detail=(
                f"Donor retains {cand.donor_remaining_after} units "
                f"(safety floor: {cand.donor_safety_stock} units)"
            ),
            passed=cand.donor_remaining_after >= cand.donor_safety_stock,
        ),
        ConstraintCheck(
            id="arrives_before_stockout",
            label="Arrives before stockout",
            detail=(
                f"Transit {cand.transit_hours:.1f}h ({transit_days:.2f}d) < "
                f"recipient {cand.recipient_days_to_stockout:.1f}d cover"
            ),
            passed=transit_days < cand.recipient_days_to_stockout,
        ),
        ConstraintCheck(
            id="within_vehicle_capacity",
            label="Within transport capacity",
            detail=f"{cand.quantity} units <= {cfg.max_vehicle_capacity}-unit vehicle limit",
            passed=0 < cand.quantity <= cfg.max_vehicle_capacity,
        ),
        ConstraintCheck(
            id="shelf_life_on_arrival",
            label="Expiry valid on arrival",
            detail=(
                f"{cand.remaining_shelf_life_days:.1f}d remaining on arrival "
                f"(min {cfg.min_shelf_life_on_arrival_days}d)"
            ),
            passed=cand.remaining_shelf_life_days >= float(cfg.min_shelf_life_on_arrival_days),
        ),
        ConstraintCheck(
            id="cold_chain_match",
            label="Cold-chain match",
            detail=(
                "Both source and destination facilities are cold-chain capable"
                if med.cold_chain_required
                else "Ambient temperature stable (cold chain not required)"
            ),
            passed=cold_chain_ok,
        ),
    ]


def build_reasons(cand: CandidateTransfer, med: MedicineRecord) -> list[str]:
    """Generate concise operational justifications ordered by clinical impact."""
    reasons: list[str] = [
        (
            f"{cand.recipient_facility.name} faces shortage in "
            f"{cand.recipient_days_to_stockout:.1f} days (need {cand.recipient_need} "
            f"units for target cover)."
        ),
        (
            f"{cand.donor_facility.name} retains {cand.donor_remaining_after} units "
            f"(above {cand.donor_safety_stock}-unit safety stock floor) after transfer."
        ),
    ]
    if cand.expiry_benefit > 0:
        reasons.append(
            f"Transfers from batch {cand.batch.batch_id} "
            f"(expiring {cand.batch.expiry_date.isoformat()}), saving "
            f"{cand.expiry_benefit} units from wastage."
        )
    cold_note = (
        "cold-chain route verified"
        if med.cold_chain_required
        else "standard courier verified"
    )
    reasons.append(
        f"Road transit is {cand.distance_km:.1f} km ({cand.transit_hours:.1f}h), "
        f"{cold_note}."
    )
    return reasons


def _has_eligible_donor_inventory(
    ws: MatchingWorkspace,
    donor_fac: FacilityRecord,
    rec_fac: FacilityRecord,
    med: MedicineRecord,
    batch_id: str,
    rec_remaining_need: int,
) -> tuple[int, int] | None:
    if donor_fac.facility_id == rec_fac.facility_id or rec_remaining_need <= 0:
        return None
    if med.cold_chain_required and not (donor_fac.cold_chain and rec_fac.cold_chain):
        return None
    donor_pair = (donor_fac.facility_id, med.medicine_id)
    bkey = (donor_fac.facility_id, med.medicine_id, batch_id)
    batch_available = ws.batch_remaining.get(bkey, 0)
    avail_surplus = ws.donor_surplus.get(donor_pair, 0)
    if batch_available <= 0 or avail_surplus <= 0:
        return None
    return batch_available, avail_surplus


def _check_route_and_shelf_constraints(
    ws: MatchingWorkspace,
    donor_fac: FacilityRecord,
    rec_fac: FacilityRecord,
    med: MedicineRecord,
    batch: BatchRecord,
    rec_days_to_stockout: float,
    rec_remaining_need: int,
    config: RedistributionConfig,
) -> tuple[int, float, float, float, int, int] | None:
    eligible = _has_eligible_donor_inventory(
        ws, donor_fac, rec_fac, med, batch.batch_id, rec_remaining_need
    )
    if eligible is None:
        return None
    batch_available, avail_surplus = eligible

    distance_km, transit_hours = _route_distance_and_hours(ws.distances, donor_fac, rec_fac)
    transit_days = transit_hours / 24.0
    remaining_shelf_life = (batch.expiry_date - ws.as_of_date).days - transit_days
    if transit_days >= rec_days_to_stockout or remaining_shelf_life < float(
        config.min_shelf_life_on_arrival_days
    ):
        return None

    donor_pair = (donor_fac.facility_id, med.medicine_id)
    transfer_qty = min(
        rec_remaining_need, avail_surplus, batch_available, config.max_vehicle_capacity
    )
    donor_safety_stock = ws.donor_safety.get(donor_pair, 0)
    donor_remaining_after = ws.pair_stock.get(donor_pair, 0) - transfer_qty
    if transfer_qty <= 0 or donor_remaining_after < donor_safety_stock:
        return None
    return (
        transfer_qty,
        distance_km,
        transit_hours,
        remaining_shelf_life,
        donor_safety_stock,
        donor_remaining_after,
    )


def _evaluate_candidate(
    ws: MatchingWorkspace,
    donor_fac: FacilityRecord,
    rec_fac: FacilityRecord,
    med: MedicineRecord,
    batch: BatchRecord,
    rec_days_to_stockout: float,
    rec_remaining_need: int,
    config: RedistributionConfig,
) -> CandidateTransfer | None:
    checked = _check_route_and_shelf_constraints(
        ws, donor_fac, rec_fac, med, batch, rec_days_to_stockout, rec_remaining_need, config
    )
    if checked is None:
        return None
    (
        transfer_qty,
        distance_km,
        transit_hours,
        remaining_shelf_life,
        donor_safety_stock,
        donor_remaining_after,
    ) = checked

    donor_pair = (donor_fac.facility_id, med.medicine_id)
    bkey = (donor_fac.facility_id, med.medicine_id, batch.batch_id)
    donor_fc = ws.fc_by_pair.get(donor_pair)
    donor_avg = donor_fc.avg_daily_consumption if donor_fc else 0.0
    donor_days_after = round(donor_remaining_after / donor_avg, 1) if donor_avg > 0 else None
    expiry_benefit = min(transfer_qty, max(0, ws.expiring_units_by_batch.get(bkey, 0)))

    score = round(
        max(0.0, 20.0 - rec_days_to_stockout) * 5.0
        + expiry_benefit * config.expiry_benefit_weight
        - distance_km * config.distance_cost_weight,
        2,
    )
    return CandidateTransfer(
        score=score,
        donor_facility=donor_fac,
        recipient_facility=rec_fac,
        batch=batch,
        quantity=transfer_qty,
        distance_km=distance_km,
        transit_hours=transit_hours,
        expiry_benefit=expiry_benefit,
        donor_safety_stock=donor_safety_stock,
        donor_remaining_after=donor_remaining_after,
        donor_days_remaining_after=donor_days_after,
        recipient_days_to_stockout=rec_days_to_stockout,
        recipient_need=rec_remaining_need,
        remaining_shelf_life_days=round(remaining_shelf_life, 1),
    )


def _index_expiry_and_batches(
    store: ScenarioStore,
    ws: MatchingWorkspace,
    active_expiry: ExpiryResponse,
    cfg: RedistributionConfig,
) -> None:
    near_expiry_by_pair: dict[tuple[str, str], list[ExpiryRiskBatch]] = defaultdict(list)
    for eb in active_expiry.batches:
        near_expiry_by_pair[(eb.facility_id, eb.medicine_id)].append(eb)
        ws.expiring_units_by_batch[(eb.facility_id, eb.medicine_id, eb.batch_id)] = (
            eb.units_likely_to_expire
        )
    _collect_active_batches(store, ws)
    _compute_donor_balances(ws, near_expiry_by_pair, cfg)


def _collect_active_batches(store: ScenarioStore, ws: MatchingWorkspace) -> None:
    for batch in store.batches:
        if batch.quantity <= 0 or (batch.expiry_date - store.as_of_date).days <= 0:
            continue
        pair = (batch.facility_id, batch.medicine_id)
        ws.batches_by_pair[pair].append(batch)
        ws.pair_stock[pair] += batch.quantity
        ws.batch_remaining[(batch.facility_id, batch.medicine_id, batch.batch_id)] = batch.quantity
    for pair_batches in ws.batches_by_pair.values():
        pair_batches.sort(key=lambda b: (b.expiry_date, b.received_date, b.batch_id))


def _compute_donor_balances(
    ws: MatchingWorkspace,
    near_expiry_by_pair: dict[tuple[str, str], list[ExpiryRiskBatch]],
    cfg: RedistributionConfig,
) -> None:
    for pair, stock in ws.pair_stock.items():
        fc = ws.fc_by_pair.get(pair)
        avg_daily = fc.avg_daily_consumption if fc else 0.0
        safety_units = math.ceil(cfg.safety_stock_days * avg_daily)
        expected_use = _compute_donor_expected_use_until_expiry(
            near_expiry_by_pair.get(pair, [])
        )
        ws.donor_safety[pair] = safety_units
        ws.donor_surplus[pair] = max(0, stock - safety_units - expected_use)


def prepare_matching_workspace(
    store: ScenarioStore,
    cfg: RedistributionConfig,
    effective_thresholds: RiskThresholds,
    forecast_resp: ForecastResponse | None,
    expiry_resp: ExpiryResponse | None,
) -> tuple[MatchingWorkspace, list[ForecastItem]]:
    """Build reusable indexing workspace for greedy donor-recipient matching."""
    active_forecasts = forecast_resp or build_forecasts_for_store(
        store, ForecastQuery(thresholds=effective_thresholds)
    )
    active_expiry = (
        expiry_resp
        if expiry_resp is not None and expiry_resp.horizon_days == cfg.expiry_horizon_days
        else build_expiry_for_store(
            store,
            ExpiryQuery(
                horizon_days=cfg.expiry_horizon_days,
                thresholds=effective_thresholds,
                forecast_resp=active_forecasts,
            ),
        )
    )
    ws = MatchingWorkspace(
        as_of_date=store.as_of_date,
        fac_map={fac.facility_id: fac for fac in store.facilities},
        facilities_list=list(store.facilities),
        medicines_map=store.medicines,
        distances=dict(store.distances),
        fc_by_pair={(fc.facility_id, fc.medicine_id): fc for fc in active_forecasts.forecasts},
    )
    _index_expiry_and_batches(store, ws, active_expiry, cfg)
    return ws, active_forecasts.forecasts


def _need_deficit_if_eligible(
    fc: ForecastItem,
    cfg: RedistributionConfig,
    thresholds: RiskThresholds,
) -> int:
    if fc.avg_daily_consumption <= 0 or fc.days_to_stockout is None:
        return 0
    if fc.days_to_stockout > thresholds.medium_days:
        return 0
    return max(0, math.ceil(cfg.target_cover_days * fc.avg_daily_consumption) - fc.current_stock)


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
            item[0].days_to_stockout if item[0].days_to_stockout is not None else 9999.0,
            -item[1],
            item[0].facility_id,
            item[0].medicine_id,
        )
    )
    return recipients


def find_best_candidate(
    ws: MatchingWorkspace,
    rec_fac: FacilityRecord,
    med: MedicineRecord,
    rec_days: float,
    remaining_need: int,
    cfg: RedistributionConfig,
) -> CandidateTransfer | None:
    """Select the highest-scoring feasible donor batch transfer for a recipient need."""
    candidates = [
        cand
        for donor_fac in ws.facilities_list
        if ws.donor_surplus.get((donor_fac.facility_id, med.medicine_id), 0) > 0
        for batch in ws.batches_by_pair.get((donor_fac.facility_id, med.medicine_id), [])
        if (
            cand := _evaluate_candidate(
                ws, donor_fac, rec_fac, med, batch, rec_days, remaining_need, cfg
            )
        )
        is not None
    ]
    if not candidates:
        return None
    candidates.sort(
        key=lambda c: (
            -c.score,
            -c.expiry_benefit,
            c.distance_km,
            c.donor_facility.facility_id,
            c.batch.batch_id,
        )
    )
    return candidates[0]


def commit_proposal(
    ws: MatchingWorkspace,
    best: CandidateTransfer,
    med: MedicineRecord,
    proposal_idx: int,
    cfg: RedistributionConfig,
    created_at_iso: str,
) -> RedistributionProposal:
    """Deduct committed units from workspace balances and construct proposal model."""
    donor_pair = (best.donor_facility.facility_id, med.medicine_id)
    bkey = (best.donor_facility.facility_id, med.medicine_id, best.batch.batch_id)
    ws.donor_surplus[donor_pair] -= best.quantity
    ws.pair_stock[donor_pair] -= best.quantity
    ws.batch_remaining[bkey] -= best.quantity
    if bkey in ws.expiring_units_by_batch:
        ws.expiring_units_by_batch[bkey] = max(
            0, ws.expiring_units_by_batch[bkey] - best.expiry_benefit
        )

    cold_chain_ok = (
        True
        if not med.cold_chain_required
        else (best.donor_facility.cold_chain and best.recipient_facility.cold_chain)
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
        id=f"REDIST-{proposal_idx:03d}",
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
        constraint_checks=build_constraint_checks(best, med, cfg),
        created_at=created_at_iso,
    )

