"""Facility metadata and network summary response contracts."""

from app.models.common import ContractModel, FacilityType, ScenarioId


class Facility(ContractModel):
    """Facility status, capacity, and peer distance summary."""

    facility_id: str
    name: str
    facility_type: FacilityType
    region: str
    lat: float
    lng: float
    cold_chain: bool
    storage_capacity_units: int
    total_stock_units: int
    critical_alerts: int
    distances_km: dict[str, float]
    transit_hours: dict[str, float]


class FacilitiesResponse(ContractModel):
    """Response payload listing facilities and network distances."""

    scenario: ScenarioId
    as_of_date: str
    count: int
    facilities: list[Facility]
