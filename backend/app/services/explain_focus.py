"""Focus query validation and implied facility/medicine focus resolution."""

from __future__ import annotations

import re

from app.core.exceptions import InvalidQueryParamError
from app.data.records import BatchRecord, ScenarioStore
from app.models.analytics import (
    ExplainRequest,
    ProcurementRecommendation,
    RedistributionProposal,
)

_ID_PATTERN = re.compile(r"^[A-Za-z0-9_.-]{1,64}$")


def validate_identifier(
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
        raise InvalidQueryParamError.invalid_identifier(
            field_name, cleaned, allowed_values
        )
    return cleaned


def _resolve_entity_focus(
    entity_id: str | None,
    proposals: list[RedistributionProposal],
    recommendations: list[ProcurementRecommendation],
) -> tuple[str | None, str | None]:
    if not entity_id:
        return None, None
    prop = next((p for p in proposals if p.id == entity_id), None)
    if prop is not None:
        return prop.to_facility, prop.medicine
    proc = next((r for r in recommendations if r.id == entity_id), None)
    if proc is not None:
        return proc.facility_id, proc.medicine_id
    return None, None


def _resolve_batch_focus(
    batch_id: str | None,
    batches: list[BatchRecord],
) -> tuple[str | None, str | None]:
    if not batch_id:
        return None, None
    batch_obj = next((b for b in batches if b.batch_id == batch_id), None)
    if batch_obj is None:
        return None, None
    return batch_obj.facility_id, batch_obj.medicine_id


def _first_present(*candidates: str | None) -> str | None:
    return next((item for item in candidates if item is not None), None)


def resolve_validated_focus(
    store: ScenarioStore,
    request: ExplainRequest,
    proposals: list[RedistributionProposal],
    recommendations: list[ProcurementRecommendation],
) -> tuple[str | None, str | None, str | None, str | None]:
    """Validate optional focus query fields and resolve implied facility/medicine IDs."""
    focus_fac = validate_identifier(
        request.facility_id,
        field_name="facility_id",
        allowed_values={f.facility_id for f in store.facilities},
    )
    focus_med = validate_identifier(
        request.medicine_id,
        field_name="medicine_id",
        allowed_values=set(store.medicines.keys()),
    )
    focus_batch = validate_identifier(
        request.batch_id,
        field_name="batch_id",
        allowed_values={b.batch_id for b in store.batches},
    )
    focus_entity = validate_identifier(
        request.entity_id,
        field_name="entity_id",
        allowed_values={p.id for p in proposals} | {r.id for r in recommendations},
    )
    ent_fac, ent_med = _resolve_entity_focus(focus_entity, proposals, recommendations)
    bat_fac, bat_med = _resolve_batch_focus(focus_batch, store.batches)
    return (
        _first_present(focus_fac, ent_fac, bat_fac),
        _first_present(focus_med, ent_med, bat_med),
        focus_batch,
        focus_entity,
    )
