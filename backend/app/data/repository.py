import threading
from datetime import UTC, datetime
from pathlib import Path

from fastapi import status

from app.core.exceptions import AppError
from app.data.csv_loader import (
    DEFAULT_AS_OF_DATE,
    build_uploaded_scenario_store,
    load_scenario_dir,
)
from app.data.csv_validator import (
    parse_uploaded_batches,
    validate_upload_envelope,
)
from app.data.records import (
    ConsumptionRecord,
    FacilityRecord,
    MedicineRecord,
    ScenarioStore,
    SeededMetadataIndex,
)
from app.models.common import ScenarioId
from app.models.inventory import UploadInventoryResponse


class InMemorySupplyRepository:
    """In-memory repository storing seeded and uploaded supply-chain scenarios."""

    def __init__(
        self,
        sample_data_dir: Path,
        default_scenario: ScenarioId = "challenge",
        max_upload_bytes: int = 1024 * 1024,
        max_upload_rows: int = 5000,
    ) -> None:
        self._sample_data_dir = sample_data_dir
        self._default_scenario: ScenarioId = default_scenario
        self._max_upload_bytes = max_upload_bytes
        self._max_upload_rows = max_upload_rows
        self._active_scenario: ScenarioId = default_scenario
        self._stores: dict[ScenarioId, ScenarioStore] = {}
        self._lock = threading.RLock()
        self.reload_seeded()

    def reload_seeded(self) -> None:
        """Load challenge and extended CSV scenarios cleanly into memory."""
        seeded_scenarios: tuple[ScenarioId, ...] = ("challenge", "extended")
        fallback_scenario: ScenarioId = "challenge"
        with self._lock:
            self._stores.clear()
            for sid in seeded_scenarios:
                scenario_dir = self._sample_data_dir / sid
                if scenario_dir.exists():
                    self._stores[sid] = load_scenario_dir(sid, scenario_dir)
            if self._default_scenario in self._stores:
                self._active_scenario = self._default_scenario
            elif self._stores:
                self._active_scenario = next(iter(self._stores))
            else:
                self._active_scenario = fallback_scenario

    @property
    def active_scenario(self) -> ScenarioId:
        """Return the identifier of the currently active scenario."""
        with self._lock:
            return self._active_scenario

    def available_scenarios(self) -> list[ScenarioId]:
        """Return ordered identifiers of all currently loaded scenarios."""
        order: tuple[ScenarioId, ...] = ("challenge", "extended", "uploaded")
        with self._lock:
            return [s for s in order if s in self._stores]

    def get_store(self, scenario: ScenarioId | None = None) -> ScenarioStore:
        """Return the ScenarioStore for the given scenario or raise AppError if unloaded."""
        with self._lock:
            target = scenario or self._active_scenario
            store = self._stores.get(target)
            if store is None:
                message = (
                    "No uploaded CSV dataset is active yet. Upload inventory.csv first."
                    if target == "uploaded"
                    else f"Scenario '{target}' is not loaded."
                )
                raise AppError(
                    status_code=status.HTTP_404_NOT_FOUND,
                    code="INVALID_SCENARIO",
                    message=message,
                    details={"scenario": target},
                )
            return store

    @staticmethod
    def _merge_store_metadata(
        seeded: ScenarioStore,
        facilities: dict[str, FacilityRecord],
        medicines: dict[str, MedicineRecord],
        consumption: dict[tuple[str, str], list[ConsumptionRecord]],
        distances: dict[tuple[str, str], tuple[float, float]],
    ) -> None:
        for fac in seeded.facilities:
            facilities.setdefault(fac.facility_id, fac)
        for med_id, med in seeded.medicines.items():
            medicines.setdefault(med_id, med)
        for key, cons in seeded.consumption.items():
            consumption.setdefault(key, list(cons))
        for pair, dist in seeded.distances.items():
            distances.setdefault(pair, dist)

    def _collect_seeded_metadata(self) -> SeededMetadataIndex:
        facilities: dict[str, FacilityRecord] = {}
        medicines: dict[str, MedicineRecord] = {}
        consumption: dict[tuple[str, str], list[ConsumptionRecord]] = {}
        distances: dict[tuple[str, str], tuple[float, float]] = {}
        reference_date = DEFAULT_AS_OF_DATE
        seeded_scenarios: tuple[ScenarioId, ...] = ("challenge", "extended")

        with self._lock:
            for sid in seeded_scenarios:
                seeded = self._stores.get(sid)
                if not seeded:
                    continue
                reference_date = seeded.as_of_date
                self._merge_store_metadata(
                    seeded, facilities, medicines, consumption, distances
                )

        return SeededMetadataIndex(
            facilities=facilities,
            medicines=medicines,
            consumption=consumption,
            distances=distances,
            reference_date=reference_date,
        )

    def replace_inventory_from_csv(
        self,
        raw_bytes: bytes,
        filename: str,
        scenario_name: ScenarioId = "uploaded",
        content_type: str | None = None,
    ) -> UploadInventoryResponse:
        """Validate uploaded inventory.csv and store/replace the uploaded scenario."""
        if scenario_name != "uploaded":
            raise AppError(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                code="INVALID_QUERY_PARAM",
                message="CSV uploads may only target the 'uploaded' scenario.",
                details={"allowed_scenarios": ["uploaded"]},
            )

        reader = validate_upload_envelope(
            raw_bytes, filename, content_type, self._max_upload_bytes
        )
        metadata = self._collect_seeded_metadata()
        batches, warnings, rows_processed = parse_uploaded_batches(
            reader, metadata, self._max_upload_rows
        )
        uploaded_store = build_uploaded_scenario_store(scenario_name, batches, metadata)

        with self._lock:
            self._stores[scenario_name] = uploaded_store
            self._active_scenario = scenario_name

        return UploadInventoryResponse(
            scenario=scenario_name,
            filename=filename or "inventory.csv",
            rows_processed=rows_processed,
            rows_accepted=len(batches),
            rows_rejected=0,
            facilities_count=len(uploaded_store.facilities),
            medicines_count=len(uploaded_store.medicines),
            total_units=sum(b.quantity for b in batches),
            warnings=warnings,
            uploaded_at=datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ"),
        )
