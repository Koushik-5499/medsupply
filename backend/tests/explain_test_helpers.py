from __future__ import annotations

from app.services.ai_explainer import (
    _GeminiAffectedFacility,
    _GeminiExplainPayload,
    _GeminiFactor,
    _GeminiRecommendedAction,
)


def make_valid_gemini_payload() -> _GeminiExplainPayload:
    return _GeminiExplainPayload(
        summary=(
            "Facility A faces critical 3.9-day Medicine X stockout; "
            "Facility B can transfer 19 units."
        ),
        why_it_happens=(
            "Facility A holds 5 units at 1.28/day while Facility B holds 100 units "
            "with 14 units expiring in BAT-BX-01. Final decisions belong to authorised personnel."
        ),
        affected_facilities=[
            _GeminiAffectedFacility(
                facility_id="FAC-A",
                facility_name="Facility A — Primary Health Clinic",
                role="shortage_recipient",
                impact="3.9 days cover remains.",
            )
        ],
        recommended_actions=[
            _GeminiRecommendedAction(
                action_type="redistribution",
                priority="immediate",
                title="Review REDIST-001 transfer from Facility B to Facility A",
                detail="19 units arrive in 1.5 hours and rescue 14 expiring units.",
                reference_id="REDIST-001",
            )
        ],
        confidence=0.91,
        factors=[
            _GeminiFactor(
                name="Facility A Stock Cover",
                label="Facility A Stock Cover",
                value="3.9 days (5 units)",
                impact="negative",
                direction="down",
                weight=0.55,
            ),
            _GeminiFactor(
                name="Facility B Expiring Surplus",
                label="Facility B Expiring Surplus",
                value="14 units expiring",
                impact="positive",
                direction="up",
                weight=0.45,
            ),
        ],
    )


def make_single_action_payload(
    *,
    facility_id: str,
    facility_name: str,
    reference_id: str | None = None,
    why_text: str = "Final decisions belong to authorised personnel.",
) -> _GeminiExplainPayload:
    return _GeminiExplainPayload(
        summary=f"{facility_name} supply risk evaluation.",
        why_it_happens=why_text,
        affected_facilities=[
            _GeminiAffectedFacility(
                facility_id=facility_id,
                facility_name=facility_name,
                role="shortage_recipient",
                impact="Low stock.",
            )
        ],
        recommended_actions=[
            _GeminiRecommendedAction(
                action_type="redistribution" if reference_id else "monitoring",
                priority="immediate" if reference_id else "medium",
                title="Action",
                detail="Grounded action detail.",
                reference_id=reference_id,
            )
        ],
        confidence=0.88,
        factors=[
            _GeminiFactor(
                name="Stock",
                label="Stock",
                value="5 units",
                impact="negative",
                direction="down",
                weight=0.8,
            )
        ],
    )

