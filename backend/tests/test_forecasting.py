from datetime import date, timedelta

from fastapi.testclient import TestClient

from app.core.config import Settings
from app.data.records import ConsumptionRecord
from app.main import create_app
from app.services.forecasting import (
    PairForecastInput,
    RiskThresholds,
    classify_risk_level,
    compute_confidence,
    compute_ewma,
    compute_weekday_multiplier,
    forecast_pair,
)


def _make_history(
    values: list[int],
    end_date: date = date(2026, 12, 7),
    facility_id: str = "FAC-T",
    medicine_id: str = "MED-T",
) -> list[ConsumptionRecord]:
    start = end_date - timedelta(days=len(values) - 1)
    return [
        ConsumptionRecord(
            date=start + timedelta(days=i),
            facility_id=facility_id,
            medicine_id=medicine_id,
            units_consumed=val,
        )
        for i, val in enumerate(values)
    ]


def test_ewma_weights_recent_30_days_more_heavily() -> None:
    # 30 early days at 1/day followed by 30 days ramping to 5/day
    series = [1.0] * 30 + [1.0] * 20 + [5.0] * 10
    ewma_val = compute_ewma(series)
    assert ewma_val > 2.0
    assert ewma_val < 5.0


def test_weekday_adjustment_applies_only_when_pattern_supported() -> None:
    # Flat daily values should yield neutral 1.0 multiplier
    flat = _make_history([2] * 35)
    assert compute_weekday_multiplier(flat, date(2026, 12, 7)) == 1.0

    # Short history (< 28 days) falls back to 1.0
    short = _make_history([1, 5, 2, 2, 2, 1, 0] * 2)
    assert compute_weekday_multiplier(short, date(2026, 12, 7)) == 1.0

    # Strong weekday pattern across 5 weeks yields non-1.0 short-horizon adjustment
    # Build 35 days with heavy Mondays (weekday 0 -> 8) and light Sundays (weekday 6 -> 0)
    start = date(2026, 11, 3)
    pattern: list[ConsumptionRecord] = []
    for i in range(35):
        cur = start + timedelta(days=i)
        units = 8 if cur.weekday() == 0 else (0 if cur.weekday() == 6 else 2)
        pattern.append(
            ConsumptionRecord(
                date=cur,
                facility_id="FAC-T",
                medicine_id="MED-T",
                units_consumed=units,
            )
        )
    # 3-day horizon starting Monday 2026-12-07 (Tue, Wed, Thu -> all 2 vs global mean ~2.57)
    mult = compute_weekday_multiplier(pattern, date(2026, 12, 7), horizon_days=3)
    assert mult < 1.0


def test_configurable_risk_thresholds() -> None:
    default = RiskThresholds()
    assert classify_risk_level(4.0, default) == "critical"
    assert classify_risk_level(6.5, default) == "high"
    assert classify_risk_level(14.0, default) == "medium"
    assert classify_risk_level(20.0, default) == "low"
    assert classify_risk_level(None, default) == "low"

    strict = RiskThresholds(critical_days=7.0, high_days=14.0, medium_days=21.0)
    assert classify_risk_level(6.5, strict) == "critical"


def test_forecast_edge_cases_missing_zero_and_negative_stock() -> None:
    as_of = date(2026, 12, 7)

    # 1. Missing history with positive stock
    missing_hist = forecast_pair(
        PairForecastInput(
            facility_id="F1",
            facility_name="Facility 1",
            medicine_id="M1",
            medicine_name="Med 1",
            current_stock=20,
            history=[],
            as_of_date=as_of,
        )
    )
    assert missing_hist.avg_daily_consumption == 0.0
    assert missing_hist.days_to_stockout is None
    assert missing_hist.predicted_stockout_date is None
    assert missing_hist.risk_level == "low"
    assert missing_hist.confidence == 0.2

    # 2. Zero consumption over 30 days
    zero_cons = forecast_pair(
        PairForecastInput(
            facility_id="F1",
            facility_name="Facility 1",
            medicine_id="M1",
            medicine_name="Med 1",
            current_stock=20,
            history=_make_history([0] * 30, as_of),
            as_of_date=as_of,
        )
    )
    assert zero_cons.avg_daily_consumption == 0.0
    assert zero_cons.days_to_stockout is None
    assert zero_cons.risk_level == "low"

    # 3. Zero stock
    zero_stock = forecast_pair(
        PairForecastInput(
            facility_id="F1",
            facility_name="Facility 1",
            medicine_id="M1",
            medicine_name="Med 1",
            current_stock=0,
            history=_make_history([2] * 30, as_of),
            as_of_date=as_of,
        )
    )
    assert zero_stock.days_to_stockout == 0.0
    assert zero_stock.predicted_stockout_date == "2026-12-07"
    assert zero_stock.risk_level == "critical"

    # 4. Negative stock anomaly
    neg_stock = forecast_pair(
        PairForecastInput(
            facility_id="F1",
            facility_name="Facility 1",
            medicine_id="M1",
            medicine_name="Med 1",
            current_stock=-4,
            history=_make_history([2] * 30, as_of),
            as_of_date=as_of,
        )
    )
    assert neg_stock.days_to_stockout == 0.0
    assert neg_stock.predicted_stockout_date == "2026-12-07"
    assert neg_stock.risk_level == "critical"

    # Confidence scales with sample size and inverse variance
    low_var = compute_confidence(_make_history([3] * 45, as_of))
    high_var = compute_confidence(_make_history([0, 10, 0, 10, 0] * 9, as_of))
    assert low_var > high_var


def test_api_forecast_challenge_facility_a_runs_out_in_about_4_days(
    client: TestClient,
) -> None:
    res = client.get("/api/forecast?scenario=challenge&include_history=true")
    assert res.status_code == 200
    payload = res.json()

    assert payload["scenario"] == "challenge"
    assert len(payload["forecasts"]) == 9

    # Most urgent entry is FAC-A / MED-X (~4 days, critical)
    top = payload["forecasts"][0]
    assert top["facility_id"] == "FAC-A"
    assert top["medicine_id"] == "MED-X"
    assert top["current_stock"] == 5
    assert 3.5 <= top["days_to_stockout"] <= 4.3
    assert top["risk_level"] == "critical"
    assert len(top["history"]) == 60

    # Configurable risk thresholds via Settings
    strict_app = create_app(Settings(risk_critical_days=10.0))
    with TestClient(strict_app) as strict_client:
        strict_res = strict_client.get("/api/forecast?scenario=challenge&risk_level=critical")
        assert strict_res.status_code == 200
        assert len(strict_res.json()["forecasts"]) >= 3


def test_api_forecast_extended_scenario(client: TestClient) -> None:
    res = client.get("/api/forecast?scenario=extended")
    assert res.status_code == 200
    data = res.json()
    assert len(data["forecasts"]) == 58
    assert data["summary"]["critical"] >= 1


def test_consumption_spike_is_smoothed_by_ewma() -> None:
    as_of = date(2026, 12, 7)
    # 27 days steady 2/day followed by a sharp 3-day spike at 20/day
    history = _make_history(([2] * 27) + ([20] * 3), as_of)
    spike_forecast = forecast_pair(
        PairForecastInput(
            facility_id="FAC-S",
            facility_name="Spike Clinic",
            medicine_id="MED-S",
            medicine_name="Med Spike",
            current_stock=30,
            history=history,
            as_of_date=as_of,
        )
    )
    # EWMA rises above baseline (2.0) while smoothing out the 20/day outlier peak
    assert 2.5 < spike_forecast.avg_daily_consumption < 15.0
    assert spike_forecast.consumption_trend == "increasing"
    assert spike_forecast.days_to_stockout is not None
    assert spike_forecast.days_to_stockout > 1.5

