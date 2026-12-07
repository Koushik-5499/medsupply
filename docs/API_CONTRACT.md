# MedSupply – API Contract Specification (v1.0)

> **Purpose:** Single source of truth for the frontend (React + Vite + TypeScript) mock layer and the backend (Python FastAPI) implementation. Every endpoint, field name, enum, error envelope, and analytical formula defined here MUST match identically across mock fixtures and live backend responses.

---

## 1. Global Conventions

- **Base URL:** `/api` (proxied to `http://localhost:8000/api` in development).
- **Content Types:**
  - JSON endpoints: `application/json; charset=utf-8`
  - File upload endpoint (`POST /api/upload/inventory`): `multipart/form-data`
- **Date & Time Formats:**
  - Calendar dates (`expiry_date`, `received_date`, `predicted_stockout_date`, `order_by_date`, `as_of_date`): ISO 8601 `YYYY-MM-DD`.
  - Timestamps (`timestamp`, `decided_at`, `generated_at`, `created_at`, `uploaded_at`): ISO 8601 UTC `YYYY-MM-DDTHH:mm:ssZ`.
- **Scenario Switching (`scenario` query/body parameter):**
  - Supported values: `"challenge"` (default), `"extended"`, `"uploaded"`.
  - Seeded scenarios (`challenge`, `extended`) anchor `as_of_date` to `"2026-12-07"` (end of their 60-day `consumption_history.csv`) for deterministic evaluation regardless of wall-clock date.
  - Uploaded scenarios use the explicit `as_of_date` query parameter if provided, or the latest date in active consumption history / current UTC date.
- **Security & AI Boundary (per `docs/PROJECT_RULES.md`):**
  - Gemini API is called **exclusively from the FastAPI backend**. Never call Gemini from the browser or expose API keys in responses.
  - All data is simulated; no PHI/PII is collected or returned.

---

## 2. Analytical Rules & Thresholds

Shared formulas so frontend mock fixtures and backend services stay aligned:

1. **Consumption Rate (`avg_daily_consumption`):**
   - Computed from the active consumption history using an exponentially weighted moving average (EWMA) over up to the trailing `30` days (`alpha = 2 / (n + 1)`), scaled by an automatic weekday multiplier when `>= 28` days of history show significant weekday demand variation (`cv_weekday >= 0.08`).
   - `recent_14d_avg` compares the trailing 14 days against the prior window (`> +12%` → `"increasing"`, `< -12%` → `"decreasing"`, else `"stable"`).
2. **Stockout Horizon (`days_to_stockout` & `risk_level`):**
   - If `current_stock <= 0`: `days_to_stockout = 0.0`, `predicted_stockout_date = as_of_date`, `risk_level = "critical"`.
   - If `avg_daily_consumption == 0` and `current_stock > 0`: `days_to_stockout = null`, `predicted_stockout_date = null`, `risk_level = "low"`.
   - Otherwise: `days_to_stockout = round(current_stock / avg_daily_consumption, 1)`, `predicted_stockout_date = as_of_date + floor(current_stock / avg_daily_consumption) days`.
   - **Risk Level Thresholds (configurable; backend defaults):**
     - `"critical"`: `days_to_stockout <= 4.0`
     - `"high"`: `4.0 < days_to_stockout <= 7.0`
     - `"medium"`: `7.0 < days_to_stockout <= 14.0`
     - `"low"`: `days_to_stockout > 14.0` or `null`
3. **Expiry Wastage (`units_likely_to_expire`):**
   - Batches are consumed FEFO (First Expired, First Out) sequentially across earlier-expiring batches.
   - For each batch with `days_to_expiry <= horizon_days` (default `30` days):
     - `projected_usage_before_expiry = min(batch.quantity, round(max(0, days_to_expiry * avg_daily_consumption - cumulative_consumed_prior)))`.
     - `units_likely_to_expire = max(0, batch.quantity - projected_usage_before_expiry)`.
     - Included in `GET /api/expiry` whenever `units_likely_to_expire > 0` or `days_to_expiry <= 14`.
4. **Redistribution Constraints:**
   - Donor must hold surplus above safety reserve (`safety_stock_days = 21`, minus projected local consumption until batch expiry).
   - Recipient has shortage need below `target_cover_days = 18` with `days_to_stockout <= 14.0`.
   - **Cold-Chain Rule:** If `medicine.cold_chain_required == true`, BOTH `from_facility.cold_chain` and `to_facility.cold_chain` MUST be `true`.
   - **Transit & Shelf-Life Feasibility:** `transit_hours / 24 < recipient_days_to_stockout`, transfer quantity `<= max_vehicle_capacity (120)`, and remaining shelf life upon arrival `>= 7` days.
   - Each proposal carries structured `constraint_checks[]` and decisions append to `audit_log[]`.
5. **Procurement Planning:**
   - Backend defaults: `safety_stock_days = 10`, `review_period_days = 14`, `pack_size = 10`, `soon_slack_days = 5`.
   - `reorder_point = ceil(avg_daily_consumption * (lead_time_days + safety_stock_days))`
   - Pending incoming redistribution transfers adjust effective stock (`effective_stock = current_stock + incoming_transfer_units`); orders already lifted above `reorder_point` appear in `skipped_recommendations[]`.
   - When needed, `recommended_quantity` is rounded up to the nearest `pack_size` multiple and classified into `"immediate"`, `"soon"`, or `"planned"`.

---

## 3. Standard Error Response Envelope

All `4xx` and `5xx` responses return:

```json
{
  "error": {
    "code": "RESOURCE_NOT_FOUND",
    "message": "Redistribution proposal 'RED-999' was not found.",
    "details": {
      "id": "RED-999"
    }
  }
}
```

Standard error codes: `INVALID_SCENARIO`, `INVALID_QUERY_PARAM`, `RESOURCE_NOT_FOUND`, `PROPOSAL_ALREADY_DECIDED`, `INVALID_CSV_FORMAT`, `INTERNAL_ERROR`.

---

## 4. Endpoints

### 4.1 `GET /api/health`

Health check and runtime environment metadata (safe for browser consumption; never exposes secrets).

- **Query Parameters:** None.
- **Response `200 OK`:**

```json
{
  "status": "ok",
  "service": "medsupply-api",
  "version": "1.0.0",
  "as_of_date": "2026-12-07",
  "active_scenario": "challenge",
  "available_scenarios": ["challenge", "extended"],
  "data_mode": "simulated",
  "ai_provider": {
    "configured": false,
    "model": null,
    "fallback_mode": "rules"
  },
  "timestamp": "2026-12-07T23:03:23Z"
}
```

---

### 4.2 `GET /api/facilities`

Returns all healthcare facilities for the selected scenario, including coordinates, cold-chain capability, and pairwise road distances/transit hours.

- **Query Parameters:**
  - `scenario` (optional): `"challenge" | "extended" | "uploaded"` (default: active scenario)
- **Response `200 OK`:**

```json
{
  "scenario": "challenge",
  "as_of_date": "2026-12-07",
  "count": 3,
  "facilities": [
    {
      "facility_id": "FAC-A",
      "name": "Facility A — Primary Health Clinic",
      "facility_type": "clinic",
      "region": "North Sector",
      "lat": 12.9716,
      "lng": 77.5946,
      "cold_chain": false,
      "storage_capacity_units": 500,
      "total_stock_units": 105,
      "critical_alerts": 1,
      "distances_km": {
        "FAC-A": 0.0,
        "FAC-B": 45.9,
        "FAC-C": 61.8
      },
      "transit_hours": {
        "FAC-A": 0.0,
        "FAC-B": 1.5,
        "FAC-C": 2.1
      }
    },
    {
      "facility_id": "FAC-B",
      "name": "Facility B — District Health Hub",
      "facility_type": "health_center",
      "region": "Central Sector",
      "lat": 13.245,
      "lng": 77.785,
      "cold_chain": true,
      "storage_capacity_units": 1200,
      "total_stock_units": 125,
      "critical_alerts": 0,
      "distances_km": {
        "FAC-A": 45.9,
        "FAC-B": 0.0,
        "FAC-C": 78.0
      },
      "transit_hours": {
        "FAC-A": 1.5,
        "FAC-B": 0.0,
        "FAC-C": 2.6
      }
    },
    {
      "facility_id": "FAC-C",
      "name": "Facility C — Sub-District Clinic",
      "facility_type": "clinic",
      "region": "South Sector",
      "lat": 12.712,
      "lng": 77.965,
      "cold_chain": false,
      "storage_capacity_units": 800,
      "total_stock_units": 155,
      "critical_alerts": 0,
      "distances_km": {
        "FAC-A": 61.8,
        "FAC-B": 78.0,
        "FAC-C": 0.0
      },
      "transit_hours": {
        "FAC-A": 2.1,
        "FAC-B": 2.6,
        "FAC-C": 0.0
      }
    }
  ]
}
```

---

### 4.3 `GET /api/inventory`

Returns current inventory grouped per `(facility, medicine)`, with individual FEFO-sorted `batches[]`.

- **Query Parameters:**
  - `scenario` (optional): `"challenge" | "extended" | "uploaded"`
  - `facility_id` (optional): Filter by facility ID (e.g. `"FAC-A"`)
  - `medicine_id` (optional): Filter by medicine ID (e.g. `"MED-X"`)
- **Required Fields per Batch:** `batch_id`, `quantity`, `expiry_date` (plus `days_to_expiry`, `received_date`).
- **Response `200 OK` (2 of 9 Challenge Example items shown; all 9 pairs follow this exact schema):**

```json
{
  "scenario": "challenge",
  "as_of_date": "2026-12-07",
  "count": 9,
  "items": [
    {
      "facility_id": "FAC-A",
      "facility_name": "Facility A — Primary Health Clinic",
      "medicine_id": "MED-X",
      "medicine_name": "Medicine X",
      "generic_name": "Amoxicillin 500mg Capsules",
      "category": "Antibiotic",
      "unit": "tablets",
      "cold_chain_required": false,
      "total_quantity": 5,
      "earliest_expiry_date": "2027-06-15",
      "batches": [
        {
          "batch_id": "BAT-AX-01",
          "quantity": 5,
          "expiry_date": "2027-06-15",
          "days_to_expiry": 190,
          "received_date": "2026-10-15"
        }
      ]
    },
    {
      "facility_id": "FAC-B",
      "facility_name": "Facility B — District Health Hub",
      "medicine_id": "MED-X",
      "medicine_name": "Medicine X",
      "generic_name": "Amoxicillin 500mg Capsules",
      "category": "Antibiotic",
      "unit": "tablets",
      "cold_chain_required": false,
      "total_quantity": 100,
      "earliest_expiry_date": "2026-12-22",
      "batches": [
        {
          "batch_id": "BAT-BX-01",
          "quantity": 45,
          "expiry_date": "2026-12-22",
          "days_to_expiry": 15,
          "received_date": "2026-06-22"
        },
        {
          "batch_id": "BAT-BX-02",
          "quantity": 55,
          "expiry_date": "2027-06-05",
          "days_to_expiry": 180,
          "received_date": "2026-11-05"
        }
      ]
    }
  ]
}
```

---

### 4.4 `GET /api/forecast`

Returns predictive stockout forecasts per `(facility, medicine)` pair.

- **Query Parameters:**
  - `scenario` (optional): `"challenge" | "extended" | "uploaded"`
  - `facility_id` (optional): Filter by facility ID
  - `medicine_id` (optional): Filter by medicine ID
  - `risk_level` (optional): `"critical" | "high" | "medium" | "low"`
  - `window_days` (optional): `14 | 30 | 60` (default `60`)
  - `include_history` (optional): `true | false` (default `false`; when `true`, includes `history: Array<{ date: string, units_consumed: number }>` for charting)
- **Required Fields per Item:** `avg_daily_consumption`, `days_to_stockout`, `predicted_stockout_date`, `risk_level` (`critical|high|medium|low`), `confidence`.
- **Response `200 OK` (3 of 9 Challenge Example pairs shown; all 9 pairs follow this exact schema):**

```json
{
  "scenario": "challenge",
  "as_of_date": "2026-12-07",
  "window_days": 60,
  "summary": {
    "critical": 1,
    "high": 2,
    "medium": 3,
    "low": 3
  },
  "forecasts": [
    {
      "facility_id": "FAC-A",
      "facility_name": "Facility A — Primary Health Clinic",
      "medicine_id": "MED-X",
      "medicine_name": "Medicine X",
      "current_stock": 5,
      "avg_daily_consumption": 1.25,
      "recent_14d_avg": 1.29,
      "consumption_trend": "stable",
      "days_to_stockout": 4.0,
      "predicted_stockout_date": "2026-12-11",
      "risk_level": "critical",
      "confidence": 0.9,
      "history_days_used": 60,
      "projected_consumption_30d": 38
    },
    {
      "facility_id": "FAC-B",
      "facility_name": "Facility B — District Health Hub",
      "medicine_id": "MED-Y",
      "medicine_name": "Medicine Y",
      "current_stock": 10,
      "avg_daily_consumption": 1.25,
      "recent_14d_avg": 1.29,
      "consumption_trend": "stable",
      "days_to_stockout": 8.0,
      "predicted_stockout_date": "2026-12-15",
      "risk_level": "high",
      "confidence": 0.9,
      "history_days_used": 60,
      "projected_consumption_30d": 38
    },
    {
      "facility_id": "FAC-B",
      "facility_name": "Facility B — District Health Hub",
      "medicine_id": "MED-X",
      "medicine_name": "Medicine X",
      "current_stock": 100,
      "avg_daily_consumption": 2.0,
      "recent_14d_avg": 2.0,
      "consumption_trend": "stable",
      "days_to_stockout": 50.0,
      "predicted_stockout_date": "2027-01-26",
      "risk_level": "low",
      "confidence": 0.89,
      "history_days_used": 60,
      "projected_consumption_30d": 60
    }
  ]
}
```

---

### 4.5 `GET /api/expiry`

Returns inventory batches projected to expire before full consumption.

- **Query Parameters:**
  - `scenario` (optional): `"challenge" | "extended" | "uploaded"`
  - `facility_id` (optional): Filter by facility ID
  - `medicine_id` (optional): Filter by medicine ID
  - `horizon_days` (optional): Integer days lookahead (default `30`)
- **Required Fields per Batch:** `units_likely_to_expire`, `days_to_expiry`, `suggested_action`.
- **Response `200 OK`:**

```json
{
  "scenario": "challenge",
  "as_of_date": "2026-12-07",
  "horizon_days": 30,
  "summary": {
    "at_risk_batches": 3,
    "total_units_likely_to_expire": 33,
    "estimated_wastage_value_usd": 10.65
  },
  "batches": [
    {
      "batch_id": "BAT-BX-01",
      "facility_id": "FAC-B",
      "facility_name": "Facility B — District Health Hub",
      "medicine_id": "MED-X",
      "medicine_name": "Medicine X",
      "quantity": 45,
      "expiry_date": "2026-12-22",
      "days_to_expiry": 15,
      "avg_daily_consumption": 2.0,
      "projected_usage_before_expiry": 30,
      "units_likely_to_expire": 15,
      "risk_level": "high",
      "estimated_wastage_value_usd": 6.75,
      "suggested_action": "Transfer 15 units from batch BAT-BX-01 to Facility A (critical 4.0-day shortage) before 2026-12-11."
    },
    {
      "batch_id": "BAT-AY-01",
      "facility_id": "FAC-A",
      "facility_name": "Facility A — Primary Health Clinic",
      "medicine_id": "MED-Y",
      "medicine_name": "Medicine Y",
      "quantity": 35,
      "expiry_date": "2026-12-25",
      "days_to_expiry": 18,
      "avg_daily_consumption": 1.5,
      "projected_usage_before_expiry": 27,
      "units_likely_to_expire": 8,
      "risk_level": "medium",
      "estimated_wastage_value_usd": 2.4,
      "suggested_action": "Transfer 10 units from batch BAT-AY-01 to Facility B (high 8.0-day risk) to save all 8 expiring units."
    },
    {
      "batch_id": "BAT-CZ-01",
      "facility_id": "FAC-C",
      "facility_name": "Facility C — Sub-District Clinic",
      "medicine_id": "MED-Z",
      "medicine_name": "Medicine Z",
      "quantity": 50,
      "expiry_date": "2026-12-27",
      "days_to_expiry": 20,
      "avg_daily_consumption": 2.0,
      "projected_usage_before_expiry": 40,
      "units_likely_to_expire": 10,
      "risk_level": "medium",
      "estimated_wastage_value_usd": 1.5,
      "suggested_action": "Transfer 15 units from batch BAT-CZ-01 to Facility B (high 10.0-day risk) to save all 10 expiring units."
    }
  ]
}
```

---

### 4.6 `GET /api/redistribution`

Returns facility-to-facility stock transfer proposals prioritizing shortage mitigation, expiry rescue, and transport/cold-chain feasibility.

- **Query Parameters:**
  - `scenario` (optional): `"challenge" | "extended" | "uploaded"`
  - `status` (optional): `"pending" | "approved" | "rejected"`
  - `medicine_id` (optional): Filter by medicine ID
- **Required Fields per Proposal:** `from_facility`, `to_facility`, `medicine`, `quantity`, `transit_hours`, `expiry_benefit` (integer units rescued from expiry), `status` (`pending|approved|rejected`), `reasons[]`, plus optional `constraint_checks[]` and response-level `audit_log[]`.
- **Response `200 OK`:**

```json
{
  "scenario": "challenge",
  "as_of_date": "2026-12-07",
  "summary": {
    "total": 3,
    "pending": 3,
    "approved": 0,
    "rejected": 0,
    "total_units_proposed": 40,
    "total_expiry_units_saved": 33
  },
  "proposals": [
    {
      "id": "RED-CHAL-001",
      "from_facility": "FAC-B",
      "from_facility_name": "Facility B — District Health Hub",
      "to_facility": "FAC-A",
      "to_facility_name": "Facility A — Primary Health Clinic",
      "medicine": "MED-X",
      "medicine_name": "Medicine X",
      "batch_id": "BAT-BX-01",
      "quantity": 15,
      "distance_km": 45.9,
      "transit_hours": 1.5,
      "expiry_benefit": 15,
      "expiry_benefit_summary": "Rescues 15 units in BAT-BX-01 from expiring on 2026-12-22.",
      "cold_chain_required": false,
      "cold_chain_verified": true,
      "status": "pending",
      "priority_score": 96.0,
      "reasons": [
        "Facility A faces critical stockout of Medicine X in 4.0 days (5 units left at 1.25/day).",
        "Facility B holds 100 units (50.0 days cover) with 15 units in BAT-BX-01 expiring on 2026-12-22.",
        "1.5h road transit (45.9 km) leaves 14+ days of usable shelf life upon arrival.",
        "Transferring 15 units prevents 100% of BAT-BX-01 wastage and extends Facility A cover to 16.0 days."
      ],
      "created_at": "2026-12-07T00:00:00Z",
      "decided_at": null,
      "decision_note": null
    },
    {
      "id": "RED-CHAL-002",
      "from_facility": "FAC-A",
      "from_facility_name": "Facility A — Primary Health Clinic",
      "to_facility": "FAC-B",
      "to_facility_name": "Facility B — District Health Hub",
      "medicine": "MED-Y",
      "medicine_name": "Medicine Y",
      "batch_id": "BAT-AY-01",
      "quantity": 10,
      "distance_km": 45.9,
      "transit_hours": 1.5,
      "expiry_benefit": 8,
      "expiry_benefit_summary": "Rescues 8 units in BAT-AY-01 from expiring on 2026-12-25.",
      "cold_chain_required": false,
      "cold_chain_verified": true,
      "status": "pending",
      "priority_score": 84.0,
      "reasons": [
        "Facility B has only 10 units of Medicine Y (8.0 days cover at 1.25/day, high risk).",
        "Facility A holds 80 units (53.3 days cover) with 8 units in BAT-AY-01 expiring before local consumption.",
        "Return leg can share the Facility A <-> Facility B 1.5h dispatch route."
      ],
      "created_at": "2026-12-07T00:00:00Z",
      "decided_at": null,
      "decision_note": null
    },
    {
      "id": "RED-CHAL-003",
      "from_facility": "FAC-C",
      "from_facility_name": "Facility C — Sub-District Clinic",
      "to_facility": "FAC-B",
      "to_facility_name": "Facility B — District Health Hub",
      "medicine": "MED-Z",
      "medicine_name": "Medicine Z",
      "batch_id": "BAT-CZ-01",
      "quantity": 15,
      "distance_km": 78.0,
      "transit_hours": 2.6,
      "expiry_benefit": 10,
      "expiry_benefit_summary": "Rescues 10 units in BAT-CZ-01 from expiring on 2026-12-27.",
      "cold_chain_required": false,
      "cold_chain_verified": true,
      "status": "pending",
      "priority_score": 81.0,
      "reasons": [
        "Facility B has 15 units of Medicine Z (10.0 days cover at 1.50/day, high risk).",
        "Facility C holds 120 units (60.0 days cover) with 10 units in BAT-CZ-01 likely to expire on 2026-12-27.",
        "2.6h transit (78.0 km) restores Facility B stock to 20.0 days cover."
      ],
      "created_at": "2026-12-07T00:00:00Z",
      "decided_at": null,
      "decision_note": null
    }
  ]
}
```

---

### 4.7 `POST /api/redistribution/{id}/decision`

Approve or reject a pending redistribution proposal. Approving updates simulated in-memory/session batch quantities from `from_facility` to `to_facility`.

- **Path Parameter:** `id` — Proposal ID (e.g. `"RED-CHAL-001"`).
- **Request Body:**

```json
{
  "decision": "approve",
  "decided_by": "District Supply Coordinator",
  "note": "Dispatched on morning clinic shuttle."
}
```

  - `decision` (required): `"approve" | "reject"`
  - `decided_by` (optional): string
  - `note` (optional): string
- **Response `200 OK`:**

```json
{
  "id": "RED-CHAL-001",
  "status": "approved",
  "decided_at": "2026-12-07T23:10:00Z",
  "decided_by": "District Supply Coordinator",
  "note": "Dispatched on morning clinic shuttle.",
  "inventory_updated": true,
  "proposal": {
    "id": "RED-CHAL-001",
    "from_facility": "FAC-B",
    "from_facility_name": "Facility B — District Health Hub",
    "to_facility": "FAC-A",
    "to_facility_name": "Facility A — Primary Health Clinic",
    "medicine": "MED-X",
    "medicine_name": "Medicine X",
    "batch_id": "BAT-BX-01",
    "quantity": 15,
    "distance_km": 45.9,
    "transit_hours": 1.5,
    "expiry_benefit": 15,
    "expiry_benefit_summary": "Rescues 15 units in BAT-BX-01 from expiring on 2026-12-22.",
    "cold_chain_required": false,
    "cold_chain_verified": true,
    "status": "approved",
    "priority_score": 96.0,
    "reasons": [
      "Facility A faces critical stockout of Medicine X in 4.0 days (5 units left at 1.25/day).",
      "Facility B holds 100 units (50.0 days cover) with 15 units in BAT-BX-01 expiring on 2026-12-22.",
      "1.5h road transit (45.9 km) leaves 14+ days of usable shelf life upon arrival.",
      "Transferring 15 units prevents 100% of BAT-BX-01 wastage and extends Facility A cover to 16.0 days."
    ],
    "created_at": "2026-12-07T00:00:00Z",
    "decided_at": "2026-12-07T23:10:00Z",
    "decision_note": "Dispatched on morning clinic shuttle."
  }
}
```

- **Error Responses:** `404 RESOURCE_NOT_FOUND` (unknown `id`), `409 PROPOSAL_ALREADY_DECIDED` (if no longer `"pending"`), `422` (invalid `decision`).

---

### 4.8 `GET /api/procurement`

Returns supplier reorder recommendations per `(facility, medicine)` where stock approaches or falls below `reorder_point`.

- **Query Parameters:**
  - `scenario` (optional): `"challenge" | "extended" | "uploaded"`
  - `facility_id` (optional): Filter by facility ID
  - `medicine_id` (optional): Filter by medicine ID
  - `urgency` (optional): `"immediate" | "soon" | "planned"`
- **Required Fields per Recommendation:** `reorder_point`, `recommended_quantity`, `order_by_date`, `lead_time_days` (plus optional `skipped_due_to_transfers` and `skipped_recommendations[]` when incoming transfers eliminate an order).
- **Response `200 OK`:**

```json
{
  "scenario": "challenge",
  "as_of_date": "2026-12-07",
  "summary": {
    "total_recommendations": 6,
    "immediate_orders": 3,
    "total_recommended_units": 160,
    "estimated_total_cost_usd": 48.6
  },
  "recommendations": [
    {
      "id": "PROC-CHAL-001",
      "facility_id": "FAC-A",
      "facility_name": "Facility A — Primary Health Clinic",
      "medicine_id": "MED-X",
      "medicine_name": "Medicine X",
      "current_stock": 5,
      "effective_stock_after_transfers": 20,
      "avg_daily_consumption": 1.25,
      "reorder_point": 18,
      "recommended_quantity": 42,
      "order_by_date": "2026-12-07",
      "lead_time_days": 7,
      "safety_stock_days": 7,
      "target_cover_days": 30,
      "urgency": "immediate",
      "estimated_cost_usd": 18.9,
      "notes": "Stock (5) is below reorder point (18). Pending 15-unit transfer from Facility B bridges the 7-day lead time while supplier replenishment restores 30-day cover."
    },
    {
      "id": "PROC-CHAL-002",
      "facility_id": "FAC-B",
      "facility_name": "Facility B — District Health Hub",
      "medicine_id": "MED-Y",
      "medicine_name": "Medicine Y",
      "current_stock": 10,
      "effective_stock_after_transfers": 20,
      "avg_daily_consumption": 1.25,
      "reorder_point": 15,
      "recommended_quantity": 34,
      "order_by_date": "2026-12-07",
      "lead_time_days": 5,
      "safety_stock_days": 7,
      "target_cover_days": 30,
      "urgency": "immediate",
      "estimated_cost_usd": 10.2,
      "notes": "Stock (10) is below reorder point (15) with 5-day supplier lead time."
    },
    {
      "id": "PROC-CHAL-003",
      "facility_id": "FAC-B",
      "facility_name": "Facility B — District Health Hub",
      "medicine_id": "MED-Z",
      "medicine_name": "Medicine Z",
      "current_stock": 15,
      "effective_stock_after_transfers": 30,
      "avg_daily_consumption": 1.5,
      "reorder_point": 20,
      "recommended_quantity": 39,
      "order_by_date": "2026-12-07",
      "lead_time_days": 6,
      "safety_stock_days": 7,
      "target_cover_days": 30,
      "urgency": "immediate",
      "estimated_cost_usd": 5.85,
      "notes": "Stock (15) is below reorder point (20) with 6-day supplier lead time."
    },
    {
      "id": "PROC-CHAL-004",
      "facility_id": "FAC-C",
      "facility_name": "Facility C — Sub-District Clinic",
      "medicine_id": "MED-X",
      "medicine_name": "Medicine X",
      "current_stock": 20,
      "effective_stock_after_transfers": 20,
      "avg_daily_consumption": 1.0,
      "reorder_point": 14,
      "recommended_quantity": 17,
      "order_by_date": "2026-12-13",
      "lead_time_days": 7,
      "safety_stock_days": 7,
      "target_cover_days": 30,
      "urgency": "soon",
      "estimated_cost_usd": 7.65,
      "notes": "Stock will reach reorder point (14) in 6 days."
    },
    {
      "id": "PROC-CHAL-005",
      "facility_id": "FAC-A",
      "facility_name": "Facility A — Primary Health Clinic",
      "medicine_id": "MED-Z",
      "medicine_name": "Medicine Z",
      "current_stock": 20,
      "effective_stock_after_transfers": 20,
      "avg_daily_consumption": 1.0,
      "reorder_point": 13,
      "recommended_quantity": 16,
      "order_by_date": "2026-12-14",
      "lead_time_days": 6,
      "safety_stock_days": 7,
      "target_cover_days": 30,
      "urgency": "soon",
      "estimated_cost_usd": 2.4,
      "notes": "Stock will reach reorder point (13) in 7 days."
    },
    {
      "id": "PROC-CHAL-006",
      "facility_id": "FAC-C",
      "facility_name": "Facility C — Sub-District Clinic",
      "medicine_id": "MED-Y",
      "medicine_name": "Medicine Y",
      "current_stock": 15,
      "effective_stock_after_transfers": 15,
      "avg_daily_consumption": 0.75,
      "reorder_point": 9,
      "recommended_quantity": 12,
      "order_by_date": "2026-12-15",
      "lead_time_days": 5,
      "safety_stock_days": 7,
      "target_cover_days": 30,
      "urgency": "soon",
      "estimated_cost_usd": 3.6,
      "notes": "Stock will reach reorder point (9) in 8 days."
    }
  ]
}
```

---

### 4.9 `POST /api/explain`

Generates a human-readable, evidence-backed decision explanation for any stockout, expiry alert, redistribution proposal, procurement recommendation, or general network query. Uses Gemini AI on the backend when configured (`source: "ai"`), with deterministic rule-based synthesis (`source: "rules"`) as fallback and in frontend mock mode.

- **Request Body:**

```json
{
  "scenario": "challenge",
  "context_type": "redistribution",
  "entity_id": "RED-CHAL-001",
  "facility_id": "FAC-A",
  "medicine_id": "MED-X",
  "batch_id": "BAT-BX-01",
  "question": "Why should Facility B transfer 15 units of Medicine X to Facility A?"
}
```

  - `scenario` (optional): `"challenge" | "extended" | "uploaded"`
  - `context_type` (required): `"forecast" | "expiry" | "redistribution" | "procurement" | "network"`
  - `entity_id` (optional): ID of proposal (`RED-...`) or procurement item (`PROC-...`)
  - `facility_id` (optional): Facility ID context
  - `medicine_id` (optional): Medicine ID context
  - `batch_id` (optional): Batch ID context
  - `question` (optional): Free-text user question (max 500 chars)
- **Required Response Fields:** `summary`, `why_it_happens`, `affected_facilities`, `recommended_actions`, `confidence`, `factors[]`, `source` (`"ai" | "rules"`).
- **Response `200 OK`:**

```json
{
  "summary": "Transferring 15 units of Medicine X from Facility B to Facility A resolves a critical 4.0-day stockout while rescuing 15 units in batch BAT-BX-01 from expiring unused.",
  "why_it_happens": "Facility A holds only 5 units of Medicine X against steady demand of 1.25 units/day, giving just 4.0 days of cover before stockout on 2026-12-11. Meanwhile, Facility B holds 100 units (50.0 days cover) including 45 units in batch BAT-BX-01 expiring on 2026-12-22; at 2.0 units/day, Facility B can consume only 30 units before expiry, leaving 15 units at risk of wastage.",
  "affected_facilities": [
    {
      "facility_id": "FAC-A",
      "facility_name": "Facility A — Primary Health Clinic",
      "role": "shortage_recipient",
      "impact": "Critical 4.0-day stockout risk averted; cover increases from 4.0 to 16.0 days."
    },
    {
      "facility_id": "FAC-B",
      "facility_name": "Facility B — District Health Hub",
      "role": "surplus_donor",
      "impact": "Eliminates 15 expiring units ($6.75 wastage) while retaining 42.5 days of safe cover."
    }
  ],
  "recommended_actions": [
    {
      "action_type": "redistribution",
      "priority": "immediate",
      "title": "Approve 15-unit transfer (BAT-BX-01) from Facility B to Facility A",
      "detail": "1.5h road transport (45.9 km) delivers stock well ahead of the 2026-12-11 stockout date.",
      "reference_id": "RED-CHAL-001"
    },
    {
      "action_type": "procurement",
      "priority": "high",
      "title": "Order 42 units of Medicine X for Facility A",
      "detail": "Supplier lead time is 7 days; place order by 2026-12-07 to restore 30-day target buffer.",
      "reference_id": "PROC-CHAL-001"
    }
  ],
  "confidence": 0.91,
  "factors": [
    {
      "label": "Facility A Days to Stockout",
      "value": "4.0 days (critical)",
      "impact": "negative",
      "weight": 0.4
    },
    {
      "label": "Facility B Expiring Surplus",
      "value": "15 units expiring in 15 days",
      "impact": "positive",
      "weight": 0.35
    },
    {
      "label": "Road Transit Time",
      "value": "1.5 hours (45.9 km)",
      "impact": "positive",
      "weight": 0.25
    }
  ],
  "source": "rules",
  "generated_at": "2026-12-07T23:12:00Z"
}
```

---

### 4.10 `POST /api/upload/inventory`

Uploads a CSV file matching the `inventory.csv` schema to populate or replace the `"uploaded"` scenario inventory dataset.

- **Request:** `multipart/form-data`
  - `file` (required): `.csv` file (max 1 MB / 5,000 rows) with header `facility_id,medicine_id,batch_id,quantity,expiry_date` and optional `received_date`.
  - `scenario_name` (optional form field): Defaults to `"uploaded"` (only `"uploaded"` is accepted; seeded scenarios `"challenge"` and `"extended"` cannot be overwritten).
- **Validation Rules:**
  - Must be valid UTF-8 CSV with `.csv` extension, allowed CSV MIME type, non-empty unique column headers, required columns (`facility_id`, `medicine_id`, `batch_id`, `quantity`, `expiry_date`), no extra unmapped overflow columns, and unique `(facility_id, medicine_id, batch_id)` keys.
  - Rejects spreadsheet formula-injection prefixes (`=`, `+`, `-`, `@`) and control characters in any cell.
  - `quantity` must be a non-negative integer.
  - `expiry_date` must be valid `YYYY-MM-DD`.
  - Unknown `facility_id` or `medicine_id` values generate structured warnings or `422 INVALID_CSV_FORMAT` if no baseline metadata matches.
- **Response `200 OK`:**

```json
{
  "scenario": "uploaded",
  "filename": "inventory.csv",
  "rows_processed": 12,
  "rows_accepted": 12,
  "rows_rejected": 0,
  "facilities_count": 3,
  "medicines_count": 3,
  "total_units": 385,
  "warnings": [],
  "uploaded_at": "2026-12-07T23:15:00Z"
}
```

- **Error Response `422 Unprocessable Entity`:**

```json
{
  "error": {
    "code": "INVALID_CSV_FORMAT",
    "message": "Uploaded CSV is missing required column(s): expiry_date.",
    "details": {
      "missing_columns": ["expiry_date"],
      "row_errors": []
    }
  }
}
```

---

## 5. Sample Data Mapping

Both seeded scenarios live under `sample_data/`:

| Scenario ID | Directory | Facilities | Medicines | Cold-Chain Medicines | History Days |
| :--- | :--- | ---: | ---: | ---: | ---: |
| `"challenge"` | `sample_data/challenge/` | 3 (`FAC-A`..`FAC-C`) | 3 (`MED-X`..`MED-Z`) | 0 | 60 (`2026-10-09`..`2026-12-07`) |
| `"extended"` | `sample_data/extended/` | 5 (`FAC-01`..`FAC-05`) | 12 (`MED-01`..`MED-12`) | 1 (`MED-06` Insulin) | 60 (`2026-10-09`..`2026-12-07`) |
