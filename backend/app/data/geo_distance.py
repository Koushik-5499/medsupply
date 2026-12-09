"""Geographic haversine distance and transit duration helpers."""

from __future__ import annotations

import math

from app.data.records import FacilityRecord

EARTH_RADIUS_KM = 6371.0
ROAD_DETOUR_FACTOR = 1.25
AVERAGE_ROAD_SPEED_KMH = 35.0
MIN_TRANSIT_HOURS = 0.5


def _haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lng2 - lng1)
    arc = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2.0 * EARTH_RADIUS_KM * math.asin(math.sqrt(arc))


def compute_road_km_and_hours(
    lat1: float, lng1: float, lat2: float, lng2: float
) -> tuple[float, float]:
    """Estimate road distance (1.25x haversine detour factor) and transit hours."""
    road_km = round(_haversine_km(lat1, lng1, lat2, lng2) * ROAD_DETOUR_FACTOR, 1)
    hours = round(max(MIN_TRANSIT_HOURS, road_km / AVERAGE_ROAD_SPEED_KMH), 1)
    return (road_km, hours)


def _resolve_pair_distance(
    src: FacilityRecord,
    dst: FacilityRecord,
    known: dict[tuple[str, str], tuple[float, float]],
) -> tuple[float, float]:
    pair = (src.facility_id, dst.facility_id)
    if pair in known:
        return known[pair]
    if src.facility_id == dst.facility_id:
        return (0.0, 0.0)
    return compute_road_km_and_hours(src.lat, src.lng, dst.lat, dst.lng)


def build_distance_matrix(
    facilities: list[FacilityRecord],
    known_distances: dict[tuple[str, str], tuple[float, float]] | None = None,
) -> dict[tuple[str, str], tuple[float, float]]:
    """Build directional facility distances using known pairs and haversine fallback."""
    known = known_distances or {}
    return {
        (src.facility_id, dst.facility_id): _resolve_pair_distance(src, dst, known)
        for src in facilities
        for dst in facilities
    }
