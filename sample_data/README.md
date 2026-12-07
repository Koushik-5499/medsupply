# MedSupply Sample Data (`sample_data/`)

All data in this directory is **100% simulated** for the **Last-Mile Healthcare Crisis** vertical. No real patient data (PHI/PII) or live clinical inventory is used.

- **Snapshot Reference Date (`as_of_date`):** `2026-12-07`
- **Consumption History Window:** `60` consecutive days (`2026-10-09` through `2026-12-07`)
- **Total CSV Payload Size:** `~112 KB` across both scenarios (well below the `500 KB` cap)

## Directory Layout

### 1. `sample_data/challenge/` — Challenge Example Scenario (3 Facilities × 3 Medicines)

Reproduces the canonical Challenge Example stock matrix exactly:

| Medicine | Facility A (`FAC-A`) | Facility B (`FAC-B`) | Facility C (`FAC-C`) |
| :--- | ---: | ---: | ---: |
| **Medicine X (`MED-X`)** | 5 | 100 | 20 |
| **Medicine Y (`MED-Y`)** | 80 | 10 | 15 |
| **Medicine Z (`MED-Z`)** | 20 | 15 | 120 |

Key embedded supply-chain patterns:
- **Facility A (`MED-X`)**: `5` units at `1.25` units/day → **`4.0` days to stockout** (`critical` risk, projected stockout `2026-12-11`).
- **Facility B (`MED-X`)**: `100` units (`50.0` days total cover), with batch `BAT-BX-01` (`45` units) expiring on `2026-12-22` (`15` days). At `2.0` units/day, Facility B consumes `30` units before expiry, leaving **`15` units likely to expire** — an ideal `15`-unit redistribution from `FAC-B` to `FAC-A` (`1.5h` transit).
- **Facility A (`MED-Y`)**: `80` units, with batch `BAT-AY-01` (`35` units) expiring on `2026-12-25` (`18` days, `8` units likely to expire) while Facility B (`10` units, `8.0` days cover) faces `high` shortage risk.
- **Facility C (`MED-Z`)**: `120` units, with batch `BAT-CZ-01` (`50` units) expiring on `2026-12-27` (`20` days, `10` units likely to expire) while Facility B (`15` units, `10.0` days cover) faces `high` shortage risk.

### 2. `sample_data/extended/` — Extended Scenario (5 Facilities × 12 Essential Medicines)

Simulates a regional last-mile healthcare network with:
- **5 facilities:** District General Hospital (`FAC-01`, cold-chain), North Valley Health Center (`FAC-02`, cold-chain), East Ridge Rural Clinic (`FAC-03`, no cold-chain), South Plains Community Clinic (`FAC-04`, no cold-chain), and West River Sub-District Hub (`FAC-05`, cold-chain).
- **12 essential medicines** including **1 cold-chain medicine (`MED-06`, Insulin Glargine 100 IU/mL)** stocked and redistributed strictly across cold-chain-capable facilities (`FAC-01`, `FAC-02`, `FAC-05`).
- Multi-pattern dynamics: rural clinic critical stockouts (`FAC-03` Amoxicillin/ORS, `FAC-04` Antimalarial, `FAC-05` Insulin), hub near-expiry surpluses, and network-wide respiratory inhaler shortages (`MED-10`) requiring supplier procurement rather than local transfers.

## CSV Schemas

| File | Columns |
| :--- | :--- |
| `facilities.csv` | `facility_id, name, facility_type, region, lat, lng, cold_chain, storage_capacity_units` |
| `medicines.csv` | `medicine_id, name, generic_name, category, unit, cold_chain_required, lead_time_days, unit_cost_usd` |
| `inventory.csv` | `facility_id, medicine_id, batch_id, quantity, expiry_date, received_date` |
| `consumption_history.csv` | `date, facility_id, medicine_id, units_consumed` |
| `distance_matrix.csv` | `from_facility_id, to_facility_id, distance_km, transit_hours` |

