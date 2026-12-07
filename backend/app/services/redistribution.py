import math
from collections import defaultdict
from dataclasses import dataclass
from datetime import UTC, datetime

from fastapi import status

from app.core.exceptions import AppError
from app.data.records import BatchRecord, FacilityRecord, MedicineRecord, ScenarioStore
from app.models.analytics import (
    ConstraintCheck,
    DecisionAuditEntry,
    ExpiryResponse,
    ExpiryRiskBatch,
    ForecastItem,
    ForecastResponse,
    RedistributionDecisionRequest,
    RedistributionDecisionResponse,
    RedistributionProposal,
    RedistributionResponse,
    RedistributionSummary,
)
from app.models.common import ProposalStatus
from app.services.expiry import build_expiry_for_store
from app.services.forecasting import RiskThresholds, build_forecasts_for_store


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
class _CandidateTransfer:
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


def _route_distance_and_hours(
    store: ScenarioStore,
    from_fac: FacilityRecord,
    to_fac: FacilityRecord,
) -> tuple[float, float]:
    """Look up precomputed road distance & transit hours or fall back to coordinates."""
    if (from_fac.facility_id, to_fac.facility_id) in store.distances:
        return store.distances[(from_fac.facility_id, to_fac.facility_id)]
    earth_radius_km = 6371.0
    p1, p2 = math.radians(from_fac.lat), math.radians(to_fac.lat)
    dp = math.radians(to_fac.lat - from_fac.lat)
    dl = math.radians(to_fac.lng - from_fac.lng)
    hav = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    road_km = round(2.0 * earth_radius_km * math.asin(math.sqrt(hav)) * 1.25, 1)
    hours = round(max(0.5, road_km / 35.0), 1)
    return (road_km, hours)


def _compute_donor_expected_use_until_expiry(
    near_expiry_batches: list[ExpiryRiskBatch],
) -> int:
    """
    Sum FEFO projected local usage across near-expiry batches so a donor does
    not export stock that its own demand will absorb before expiry.
    """
    return sum(
        max(0, b.projected_usage_before_expiry)
        for b in near_expiry_batches
        if b.days_to_expiry > 0
    )


def _build_constraint_checks(
    *,
    donor_safety_stock: int,
    donor_remaining_after: int,
    transit_hours: float,
    recipient_days_to_stockout: float,
    quantity: int,
    max_vehicle_capacity: int,
    remaining_shelf_life_days: float,
    min_shelf_life_days: int,
    cold_chain_required: bool,
    cold_chain_ok: bool,
) -> list[ConstraintCheck]:
    """Construct auditable constraint verification records for a proposal."""
    transit_days = transit_hours / 24.0
    return [
        ConstraintCheck(
            id="donor_safety_stock",
            label="Donor keeps safety stock",
            detail=(
                f"Donor retains {donor_remaining_after} units "
                f"(safety floor: {donor_safety_stock} units)"
            ),
            passed=donor_remaining_after >= donor_safety_stock,
        ),
        ConstraintCheck(
            id="arrives_before_stockout",
            label="Arrives before stockout",
            detail=(
                f"Transit {transit_hours:.1f}h ({transit_days:.2f}d) < "
                f"recipient {recipient_days_to_stockout:.1f}d cover"
            ),
            passed=transit_days < recipient_days_to_stockout,
        ),
        ConstraintCheck(
            id="within_vehicle_capacity",
            label="Within transport capacity",
            detail=f"{quantity} units <= {max_vehicle_capacity}-unit vehicle limit",
            passed=0 < quantity <= max_vehicle_capacity,
        ),
        ConstraintCheck(
            id="shelf_life_on_arrival",
            label="Expiry valid on arrival",
            detail=(
                f"{remaining_shelf_life_days:.1f}d remaining on arrival "
                f"(min {min_shelf_life_days}d)"
            ),
            passed=remaining_shelf_life_days >= float(min_shelf_life_days),
        ),
        ConstraintCheck(
            id="cold_chain_match",
            label="Cold-chain match",
            detail=(
                "Both source and destination facilities are cold-chain capable"
                if cold_chain_required
                else "Ambient temperature stable (cold chain not required)"
            ),
            passed=cold_chain_ok,
        ),
    ]


def _build_reasons(cand: _CandidateTransfer, med: MedicineRecord) -> list[str]:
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


def _evaluate_candidate(
    *,
    store: ScenarioStore,
    donor_fac: FacilityRecord,
    rec_fac: FacilityRecord,
    med: MedicineRecord,
    batch: BatchRecord,
    batch_available: int,
    donor_available_surplus: int,
    donor_current_remaining: int,
    donor_safety_stock: int,
    donor_avg_daily: float,
    rec_days_to_stockout: float,
    rec_remaining_need: int,
    batch_expiring_remaining: int,
    config: RedistributionConfig,
) -> _CandidateTransfer | None:
    """Score a single donor batch -> recipient pair if every hard constraint holds."""
    if donor_fac.facility_id == rec_fac.facility_id:
        return None
    if batch_available <= 0 or donor_available_surplus <= 0 or rec_remaining_need <= 0:
        return None

    # Cold-chain medicines must only move between cold-chain-capable facilities.
    if med.cold_chain_required and (not donor_fac.cold_chain or not rec_fac.cold_chain):
        return None

    distance_km, transit_hours = _route_distance_and_hours(store, donor_fac, rec_fac)
    transit_days = transit_hours / 24.0
    if transit_days >= rec_days_to_stockout:
        return None

    days_to_expiry = (batch.expiry_date - store.as_of_date).days
    remaining_shelf_life = days_to_expiry - transit_days
    if remaining_shelf_life < float(config.min_shelf_life_on_arrival_days):
        return None

    transfer_qty = min(
        rec_remaining_need,
        donor_available_surplus,
        batch_available,
        config.max_vehicle_capacity,
    )
    if transfer_qty <= 0:
        return None

    donor_remaining_after = donor_current_remaining - transfer_qty
    if donor_remaining_after < donor_safety_stock:
        return None

    donor_days_after = (
        round(donor_remaining_after / donor_avg_daily, 1)
        if donor_avg_daily > 0
        else None
    )
    expiry_benefit = min(transfer_qty, max(0, batch_expiring_remaining))

    urgency_score = max(0.0, 20.0 - rec_days_to_stockout) * 5.0
    expiry_score = expiry_benefit * config.expiry_benefit_weight
    transport_cost = distance_km * config.distance_cost_weight
    score = round(urgency_score + expiry_score - transport_cost, 2)

    return _CandidateTransfer(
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


def generate_redistribution_proposals(
    store: ScenarioStore,
    *,
    thresholds: RiskThresholds | None = None,
    config: RedistributionConfig | None = None,
    forecast_resp: ForecastResponse | None = None,
    expiry_resp: ExpiryResponse | None = None,
) -> list[RedistributionProposal]:
    """
    Compute prioritized, constraint-verified redistribution proposals across a store
    using pure greedy urgency matching (no I/O).
    """
    cfg = config or RedistributionConfig()
    effective_thresholds = thresholds or RiskThresholds()
    with store.lock:
        fac_map = {fac.facility_id: fac for fac in store.facilities}

        active_forecasts = forecast_resp or build_forecasts_for_store(
            store, thresholds=effective_thresholds
        )
        active_expiry = (
            expiry_resp
            if expiry_resp is not None and expiry_resp.horizon_days == cfg.expiry_horizon_days
            else build_expiry_for_store(
                store,
                horizon_days=cfg.expiry_horizon_days,
                thresholds=effective_thresholds,
                forecast_resp=active_forecasts,
            )
        )

        fc_by_pair: dict[tuple[str, str], ForecastItem] = {
            (fc.facility_id, fc.medicine_id): fc for fc in active_forecasts.forecasts
        }

        near_expiry_by_pair: dict[tuple[str, str], list[ExpiryRiskBatch]] = defaultdict(list)
        expiring_units_by_batch: dict[tuple[str, str, str], int] = {}
        for eb in active_expiry.batches:
            near_expiry_by_pair[(eb.facility_id, eb.medicine_id)].append(eb)
            expiring_units_by_batch[(eb.facility_id, eb.medicine_id, eb.batch_id)] = (
                eb.units_likely_to_expire
            )

        # Snapshot immutable metadata while holding store.lock; keep lock held
        # across the fast matching pass so concurrent writes cannot skew store state.
        facilities_list = list(store.facilities)
        medicines_map = store.medicines
        as_of_date = store.as_of_date

        # Collect usable (unexpired) batches, stock totals, and per-batch quantities.
        # Expired stock (days_to_expiry <= 0) must not count toward donor safety reserves.
        batches_by_pair: dict[tuple[str, str], list[BatchRecord]] = defaultdict(list)
        pair_stock: dict[tuple[str, str], int] = defaultdict(int)
        batch_remaining: dict[tuple[str, str, str], int] = {}
        for batch in store.batches:
            if batch.quantity <= 0 or (batch.expiry_date - as_of_date).days <= 0:
                continue
            batches_by_pair[(batch.facility_id, batch.medicine_id)].append(batch)
            pair_stock[(batch.facility_id, batch.medicine_id)] += batch.quantity
            batch_remaining[(batch.facility_id, batch.medicine_id, batch.batch_id)] = (
                batch.quantity
            )

        for pair_batches in batches_by_pair.values():
            pair_batches.sort(key=lambda b: (b.expiry_date, b.received_date, b.batch_id))

        # Track remaining donor surplus and expected local use until expiry per donor pair.
        donor_safety: dict[tuple[str, str], int] = {}
        donor_surplus: dict[tuple[str, str], int] = {}
        for pair, stock in pair_stock.items():
            fc = fc_by_pair.get(pair)
            avg_daily = fc.avg_daily_consumption if fc else 0.0
            safety_units = math.ceil(cfg.safety_stock_days * avg_daily)
            expected_use = _compute_donor_expected_use_until_expiry(
                near_expiry_by_pair.get(pair, [])
            )
            surplus = max(0, stock - safety_units - expected_use)
            donor_safety[pair] = safety_units
            donor_surplus[pair] = surplus

        # Identify shortage recipients sorted by urgency (lowest days_to_stockout first).
        recipients: list[tuple[ForecastItem, int]] = []
        for fc in active_forecasts.forecasts:
            if fc.avg_daily_consumption <= 0 or fc.days_to_stockout is None:
                continue
            if fc.days_to_stockout > effective_thresholds.medium_days:
                continue
            need = math.ceil(cfg.target_cover_days * fc.avg_daily_consumption) - fc.current_stock
            if need > 0:
                recipients.append((fc, need))

        recipients.sort(
            key=lambda item: (
                item[0].days_to_stockout if item[0].days_to_stockout is not None else 9999.0,
                -item[1],
                item[0].facility_id,
                item[0].medicine_id,
            )
        )

        proposals: list[RedistributionProposal] = []
        created_at_iso = f"{as_of_date.isoformat()}T08:00:00Z"

        for rec_fc, initial_need in recipients:
            med = medicines_map.get(rec_fc.medicine_id)
            rec_fac = fac_map.get(rec_fc.facility_id)
            if med is None or rec_fac is None or rec_fc.days_to_stockout is None:
                continue

            remaining_need = initial_need
            while remaining_need > 0:
                candidates: list[_CandidateTransfer] = []
                for donor_fac in facilities_list:
                    donor_pair = (donor_fac.facility_id, rec_fc.medicine_id)
                    avail_surplus = donor_surplus.get(donor_pair, 0)
                    if avail_surplus <= 0:
                        continue

                    donor_fc = fc_by_pair.get(donor_pair)
                    donor_avg = donor_fc.avg_daily_consumption if donor_fc else 0.0
                    for batch in batches_by_pair.get(donor_pair, []):
                        bkey = (donor_fac.facility_id, rec_fc.medicine_id, batch.batch_id)
                        cand = _evaluate_candidate(
                            store=store,
                            donor_fac=donor_fac,
                            rec_fac=rec_fac,
                            med=med,
                            batch=batch,
                            batch_available=batch_remaining.get(bkey, 0),
                            donor_available_surplus=avail_surplus,
                            donor_current_remaining=pair_stock.get(donor_pair, 0),
                            donor_safety_stock=donor_safety.get(donor_pair, 0),
                            donor_avg_daily=donor_avg,
                            rec_days_to_stockout=rec_fc.days_to_stockout,
                            rec_remaining_need=remaining_need,
                            batch_expiring_remaining=expiring_units_by_batch.get(bkey, 0),
                            config=cfg,
                        )
                        if cand is not None:
                            candidates.append(cand)

                if not candidates:
                    break

                candidates.sort(
                    key=lambda c: (
                        -c.score,
                        -c.expiry_benefit,
                        c.distance_km,
                        c.donor_facility.facility_id,
                        c.batch.batch_id,
                    )
                )
                best = candidates[0]
                donor_pair = (best.donor_facility.facility_id, med.medicine_id)
                bkey = (best.donor_facility.facility_id, med.medicine_id, best.batch.batch_id)

                donor_surplus[donor_pair] -= best.quantity
                pair_stock[donor_pair] -= best.quantity
                batch_remaining[bkey] -= best.quantity
                if bkey in expiring_units_by_batch:
                    expiring_units_by_batch[bkey] = max(
                        0, expiring_units_by_batch[bkey] - best.expiry_benefit
                    )
                remaining_need -= best.quantity

                prop_idx = len(proposals) + 1
                cold_chain_ok = (
                    True
                    if not med.cold_chain_required
                    else (best.donor_facility.cold_chain and best.recipient_facility.cold_chain)
                )
                checks = _build_constraint_checks(
                    donor_safety_stock=best.donor_safety_stock,
                    donor_remaining_after=best.donor_remaining_after,
                    transit_hours=best.transit_hours,
                    recipient_days_to_stockout=best.recipient_days_to_stockout,
                    quantity=best.quantity,
                    max_vehicle_capacity=cfg.max_vehicle_capacity,
                    remaining_shelf_life_days=best.remaining_shelf_life_days,
                    min_shelf_life_days=cfg.min_shelf_life_on_arrival_days,
                    cold_chain_required=med.cold_chain_required,
                    cold_chain_ok=cold_chain_ok,
                )

                days_to_exp = (best.batch.expiry_date - as_of_date).days
                expiry_summary = (
                    f"Saves {best.expiry_benefit} units from expiring before "
                    f"{best.batch.expiry_date.isoformat()} ({days_to_exp}d left)"
                    if best.expiry_benefit > 0
                    else (
                        f"Balances network stock using batch {best.batch.batch_id} "
                        f"({days_to_exp}d shelf life remaining)"
                    )
                )

                proposals.append(
                    RedistributionProposal(
                        id=f"REDIST-{prop_idx:03d}",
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
                        reasons=_build_reasons(best, med),
                        constraint_checks=checks,
                        created_at=created_at_iso,
                    )
                )

        proposals.sort(key=lambda p: (-p.priority_score, -p.expiry_benefit, p.id))
        return proposals


def ensure_proposals(
    store: ScenarioStore,
    *,
    thresholds: RiskThresholds | None = None,
    config: RedistributionConfig | None = None,
    forecast_resp: ForecastResponse | None = None,
    expiry_resp: ExpiryResponse | None = None,
) -> list[RedistributionProposal]:
    """Lazily compute and cache proposals on the ScenarioStore."""
    with store.lock:
        if store.proposals is None:
            store.proposals = generate_redistribution_proposals(
                store,
                thresholds=thresholds,
                config=config,
                forecast_resp=forecast_resp,
                expiry_resp=expiry_resp,
            )
        return store.proposals


def build_redistribution_response(
    store: ScenarioStore,
    *,
    status_filter: ProposalStatus | None = None,
    facility_id: str | None = None,
    medicine_id: str | None = None,
    thresholds: RiskThresholds | None = None,
    config: RedistributionConfig | None = None,
) -> RedistributionResponse:
    """Return redistribution proposals filtered by optional query params + audit log."""
    with store.lock:
        all_proposals = ensure_proposals(store, thresholds=thresholds, config=config)

        filtered = [
            p
            for p in all_proposals
            if (not status_filter or p.status == status_filter)
            and (
                not facility_id
                or p.from_facility == facility_id
                or p.to_facility == facility_id
            )
            and (not medicine_id or p.medicine == medicine_id)
        ]

        return RedistributionResponse(
            scenario=store.scenario,
            as_of_date=store.as_of_date.isoformat(),
            summary=RedistributionSummary(
                total=len(filtered),
                pending=sum(1 for p in filtered if p.status == "pending"),
                approved=sum(1 for p in filtered if p.status == "approved"),
                rejected=sum(1 for p in filtered if p.status == "rejected"),
                total_units_proposed=sum(p.quantity for p in filtered),
                total_expiry_units_saved=sum(p.expiry_benefit for p in filtered),
            ),
            proposals=filtered,
            audit_log=list(store.audit_log),
        )


def _transfer_batch_in_store(
    store: ScenarioStore,
    proposal: RedistributionProposal,
) -> None:
    """Deduct transfer units from source batch and credit recipient facility in memory."""
    source_batch = next(
        (
            b
            for b in store.batches
            if b.facility_id == proposal.from_facility
            and b.medicine_id == proposal.medicine
            and b.batch_id == proposal.batch_id
        ),
        None,
    )
    if source_batch is None or source_batch.quantity < proposal.quantity:
        raise AppError(
            status_code=status.HTTP_409_CONFLICT,
            code="PROPOSAL_ALREADY_DECIDED",
            message=(
                f"Insufficient stock remaining in source batch '{proposal.batch_id}' "
                f"at {proposal.from_facility} to complete transfer."
            ),
        )

    source_batch.quantity -= proposal.quantity
    expiry_date = source_batch.expiry_date
    if source_batch.quantity <= 0:
        store.batches = [b for b in store.batches if b is not source_batch]

    transfer_batch_id = f"TRF-{proposal.batch_id}"
    existing_target = next(
        (
            b
            for b in store.batches
            if b.facility_id == proposal.to_facility
            and b.medicine_id == proposal.medicine
            and b.batch_id == transfer_batch_id
        ),
        None,
    )
    if existing_target is not None:
        existing_target.quantity += proposal.quantity
    else:
        store.batches.append(
            BatchRecord(
                facility_id=proposal.to_facility,
                medicine_id=proposal.medicine,
                batch_id=transfer_batch_id,
                quantity=proposal.quantity,
                expiry_date=expiry_date,
                received_date=store.as_of_date,
            )
        )


def apply_redistribution_decision(
    store: ScenarioStore,
    proposal_id: str,
    decision_request: RedistributionDecisionRequest,
    *,
    thresholds: RiskThresholds | None = None,
    config: RedistributionConfig | None = None,
    decided_at: datetime | None = None,
) -> RedistributionDecisionResponse:
    """
    Approve or reject a pending redistribution proposal, mutate in-memory batches
    when approved, and append an immutable audit log entry.
    """
    with store.lock:
        proposals = ensure_proposals(store, thresholds=thresholds, config=config)
        proposal = next((p for p in proposals if p.id == proposal_id), None)
        if proposal is None:
            raise AppError(
                status_code=status.HTTP_404_NOT_FOUND,
                code="RESOURCE_NOT_FOUND",
                message=f"Redistribution proposal '{proposal_id}' not found.",
            )

        if proposal.status != "pending":
            raise AppError(
                status_code=status.HTTP_409_CONFLICT,
                code="PROPOSAL_ALREADY_DECIDED",
                message=f"Proposal '{proposal_id}' has already been {proposal.status}.",
                details={"current_status": proposal.status},
            )

        ts = decided_at or datetime.now(UTC)
        decided_iso = ts.astimezone(UTC).isoformat().replace("+00:00", "Z")
        actor = (decision_request.decided_by or "").strip() or "supply-coordinator"

        if decision_request.decision == "approve":
            _transfer_batch_in_store(store, proposal)
            new_status: ProposalStatus = "approved"
            inventory_updated = True
        else:
            new_status = "rejected"
            inventory_updated = False

        proposal.status = new_status
        proposal.decided_at = decided_iso
        proposal.decision_note = decision_request.note

        store.audit_log.append(
            DecisionAuditEntry(
                proposal_id=proposal.id,
                decision=decision_request.decision,
                decided_by=actor,
                decided_at=decided_iso,
                note=decision_request.note,
                from_facility=proposal.from_facility,
                to_facility=proposal.to_facility,
                medicine=proposal.medicine,
                quantity=proposal.quantity,
            )
        )

        return RedistributionDecisionResponse(
            id=proposal.id,
            status=new_status,
            decided_at=decided_iso,
            decided_by=actor,
            note=decision_request.note,
            inventory_updated=inventory_updated,
            proposal=proposal,
        )

