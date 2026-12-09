"""Constraint verification, route distance checks, and candidate scoring."""

from __future__ import annotations

from dataclasses import dataclass

from app.data.csv_loader import compute_road_km_and_hours
from app.data.records import FacilityRecord, MedicineRecord
from app.models.analytics import ConstraintCheck
from app.services.redistribution_models import (
    CandidateEvalInput,
    CandidateTransfer,
    RedistributionConfig,
    is_cold_chain_compatible,
)

HOURS_PER_DAY = 24.0
URGENCY_BASE_DAYS = 20.0
URGENCY_SCORE_WEIGHT = 5.0


@dataclass(frozen=True, slots=True)
class _RouteCheckResult:
    transfer_qty: int
    distance_km: float
    transit_hours: float
    remaining_shelf_life: float
    donor_safety_stock: int
    donor_remaining_after: int


def _route_distance_and_hours(
    distances: dict[tuple[str, str], tuple[float, float]],
    from_fac: FacilityRecord,
    to_fac: FacilityRecord,
) -> tuple[float, float]:
    pair = (from_fac.facility_id, to_fac.facility_id)
    if pair in distances:
        return distances[pair]
    return compute_road_km_and_hours(from_fac.lat, from_fac.lng, to_fac.lat, to_fac.lng)


def _core_safety_and_transit_checks(
    cand: CandidateTransfer,
    transit_days: float,
) -> list[ConstraintCheck]:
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
    ]


def _logistics_and_cold_checks(
    cand: CandidateTransfer,
    med: MedicineRecord,
    cfg: RedistributionConfig,
    cold_chain_ok: bool,
) -> list[ConstraintCheck]:
    return [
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


def build_constraint_checks(
    cand: CandidateTransfer,
    med: MedicineRecord,
    cfg: RedistributionConfig,
) -> list[ConstraintCheck]:
    """Construct auditable constraint verification records for a proposal."""
    transit_days = cand.transit_hours / HOURS_PER_DAY
    cold_chain_ok = is_cold_chain_compatible(
        med, cand.donor_facility, cand.recipient_facility
    )
    return [
        *_core_safety_and_transit_checks(cand, transit_days),
        *_logistics_and_cold_checks(cand, med, cfg, cold_chain_ok),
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


def _has_eligible_donor_inventory(params: CandidateEvalInput) -> tuple[int, int] | None:
    if (
        params.donor_fac.facility_id == params.rec_fac.facility_id
        or params.rec_remaining_need <= 0
    ):
        return None
    if not is_cold_chain_compatible(params.med, params.donor_fac, params.rec_fac):
        return None
    donor_pair = (params.donor_fac.facility_id, params.med.medicine_id)
    bkey = (params.donor_fac.facility_id, params.med.medicine_id, params.batch.batch_id)
    batch_available = params.ws.batch_remaining.get(bkey, 0)
    avail_surplus = params.ws.donor_surplus.get(donor_pair, 0)
    if batch_available <= 0 or avail_surplus <= 0:
        return None
    return batch_available, avail_surplus


def _check_route_and_shelf_constraints(params: CandidateEvalInput) -> _RouteCheckResult | None:
    eligible = _has_eligible_donor_inventory(params)
    if eligible is None:
        return None
    batch_available, avail_surplus = eligible
    distance_km, transit_hours = _route_distance_and_hours(
        params.ws.distances, params.donor_fac, params.rec_fac
    )
    transit_days = transit_hours / HOURS_PER_DAY
    remaining_shelf_life = (params.batch.expiry_date - params.ws.as_of_date).days - transit_days
    min_shelf = float(params.config.min_shelf_life_on_arrival_days)
    if transit_days >= params.rec_days_to_stockout or remaining_shelf_life < min_shelf:
        return None

    donor_pair = (params.donor_fac.facility_id, params.med.medicine_id)
    transfer_qty = min(
        params.rec_remaining_need,
        avail_surplus,
        batch_available,
        params.config.max_vehicle_capacity,
    )
    donor_safety_stock = params.ws.donor_safety.get(donor_pair, 0)
    donor_remaining_after = params.ws.pair_stock.get(donor_pair, 0) - transfer_qty
    if transfer_qty <= 0 or donor_remaining_after < donor_safety_stock:
        return None
    return _RouteCheckResult(
        transfer_qty=transfer_qty,
        distance_km=distance_km,
        transit_hours=transit_hours,
        remaining_shelf_life=remaining_shelf_life,
        donor_safety_stock=donor_safety_stock,
        donor_remaining_after=donor_remaining_after,
    )


def evaluate_candidate(params: CandidateEvalInput) -> CandidateTransfer | None:
    """Score one feasible donor-batch candidate, or return None if constrained out."""
    route = _check_route_and_shelf_constraints(params)
    if route is None:
        return None
    donor_pair = (params.donor_fac.facility_id, params.med.medicine_id)
    bkey = (params.donor_fac.facility_id, params.med.medicine_id, params.batch.batch_id)
    donor_fc = params.ws.fc_by_pair.get(donor_pair)
    donor_avg = donor_fc.avg_daily_consumption if donor_fc else 0.0
    donor_days_after = (
        round(route.donor_remaining_after / donor_avg, 1) if donor_avg > 0 else None
    )
    expiry_benefit = min(
        route.transfer_qty, max(0, params.ws.expiring_units_by_batch.get(bkey, 0))
    )
    score = round(
        max(0.0, URGENCY_BASE_DAYS - params.rec_days_to_stockout) * URGENCY_SCORE_WEIGHT
        + expiry_benefit * params.config.expiry_benefit_weight
        - route.distance_km * params.config.distance_cost_weight,
        2,
    )
    return CandidateTransfer(
        score=score,
        donor_facility=params.donor_fac,
        recipient_facility=params.rec_fac,
        batch=params.batch,
        quantity=route.transfer_qty,
        distance_km=route.distance_km,
        transit_hours=route.transit_hours,
        expiry_benefit=expiry_benefit,
        donor_safety_stock=route.donor_safety_stock,
        donor_remaining_after=route.donor_remaining_after,
        donor_days_remaining_after=donor_days_after,
        recipient_days_to_stockout=params.rec_days_to_stockout,
        recipient_need=params.rec_remaining_need,
        remaining_shelf_life_days=round(route.remaining_shelf_life, 1),
    )
