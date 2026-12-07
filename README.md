# MedSupply – Predict · Plan · Prevent

An AI-powered medicine supply intelligence platform for the **Last-Mile Healthcare Crisis** challenge, designed to predict stockouts, detect expiry risks, recommend facility-to-facility redistribution, generate procurement plans, and explain every decision using simulated healthcare supply-chain data.

## Chosen Vertical

**Last-Mile Healthcare Crisis** — Supporting last-mile clinics, community health centers, and regional hospital pharmacies that face fragmented inventory visibility, unexpected essential-medicine stockouts, avoidable expiry wastage, and delayed replenishment.

## Problem

Healthcare facilities often experience simultaneous shortages at one facility and idle or expiring surplus at a nearby facility because inventory tracking, consumption forecasting, and cross-facility coordination are disconnected. Without proactive visibility, facilities react only after stock runs out or expires.

## Approach and Logic

_To be detailed as analytical models, redistribution heuristics, procurement planning, and Gemini-backed decision intelligence are implemented across upcoming phases._

- **Predictive Stockout Intelligence:** Forecast days-of-cover from historical consumption and current stock levels.
- **Medicine Expiry Intelligence:** Flag batches nearing expiry before expected consumption.
- **Smart Resource Redistribution:** Match surplus stock with predicted shortages under expiry and transportation constraints.
- **Intelligent Procurement Planning:** Calculate reorder recommendations using demand trends, available stock, and supplier lead times.
- **AI Decision Intelligence:** Provide clear, human-readable explanations for every alert and recommended action via backend Gemini integration.

## How It Works

_To be documented once the backend API, simulated data pipeline, and frontend dashboard are built._

## Architecture

- **Frontend (`frontend/`):** React + Vite + TypeScript client UI (never calls Gemini directly).
- **Backend (`backend/`):** Python FastAPI service hosting supply-chain analytics and backend-only Gemini AI integration.
- **Sample Data (`sample_data/`):** Simulated facility inventory, consumption history, batch expiry records, and supply-chain metadata.
- **Documentation (`docs/`):** Project rules and architecture documentation.

## Assumptions

- All inventory, consumption, facility distance/transport, and supplier lead-time records are simulated for demonstration purposes.
- No real patient data (PHI/PII) or live clinical/physical intervention is involved.
- Transfer and procurement proposals require review and authorization by facility personnel.

## Setup

1. **Backend (`backend/`, port `:8000`):**
   ```bash
   cd backend
   python3 -m venv .venv
   .venv/bin/pip install -r requirements.txt
   cp .env.example .env  # optional local config; never commit .env or secrets
   # Export GEMINI_API_KEY in your shell for live AI explanations (rules fallback activates if unset)
   GEMINI_API_KEY="<your-gemini-api-key>" .venv/bin/uvicorn app.main:app --reload --port 8000
   ```
2. **Frontend (`frontend/`, port `:5173`):**
   ```bash
   cd frontend
   npm install
   cp .env.example .env  # defaults VITE_USE_MOCK=false, VITE_API_BASE_URL=http://localhost:8000
   npm run dev
   ```
   > **Security note on Vite env vars:** Any `VITE_*` variable (`VITE_API_KEY`, `VITE_USER_ROLE`) is compiled into client-side JavaScript and visible in the browser. Use only a low-privilege demo key when `API_SHARED_SECRET` is enabled, and keep `GEMINI_API_KEY` strictly on the backend.
3. **Run both together from repo root:**
   ```bash
   GEMINI_API_KEY="<your-gemini-api-key>" make dev
   # or: GEMINI_API_KEY="<your-gemini-api-key>" bash scripts/run-dev.sh
   ```

## Testing

Run the full automated verification suite from the repository root with `make`, or per component:

- **All tests (backend + frontend):** `make test`
- **Coverage reports (enforces `>= 85%` backend coverage):** `make coverage`
- **Linters & typecheck (`ruff` + `eslint` + `tsc`):** `make lint`
- **Backend tests directly:** `cd backend && .venv/bin/pytest -v` (configured via `backend/pyproject.toml` with `pytest-cov` and `ruff`)
- **Frontend tests directly:** `cd frontend && npm test` (Vitest + React Testing Library + `jest-axe`)

## Security

MedSupply implements defence-in-depth protections across the FastAPI backend:

- **Backend-Only AI & Secret Management:** Gemini API calls (`gemini-2.5-flash` / configured fallback) are executed strictly inside the FastAPI backend (`app/services/ai_explainer.py`); API keys are read from server environment variables (`backend/.env` is gitignored, only `.env.example` templates exist in git) and are scrubbed from structured logs by `SecretRedactionFilter`.
- **Prompt Injection Defences:** `POST /api/explain` validates `facility_id`, `medicine_id`, `batch_id`, and `entity_id` against loaded store allowlists, excludes arbitrary raw user text from LLM prompts (`app/services/prompts.py`), validates all structured Gemini responses against Pydantic schemas, and falls back deterministically to `source = "rules"` on error or an 8-second timeout.
- **Explicit CORS Allowlist:** `CORSMiddleware` permits only explicitly configured HTTP(S) origins from `ALLOWED_ORIGINS` (`http://localhost:5173,http://127.0.0.1:5173` by default) and rejects wildcard `*` entries at configuration startup.
- **Constant-Time Shared Secret (`X-API-Key`) & Role Check (`X-Role`):** When `API_SHARED_SECRET` is configured, protected endpoints verify `X-API-Key` (or `X-API-Secret` / Bearer token) using constant-time `hmac.compare_digest`. Transfer approval/rejection (`POST /api/redistribution/{id}/decision`) additionally enforces `X-Role: pharmacist`, denying `viewer` or missing roles with `403 FORBIDDEN`.
- **Tiered Rate Limiting (`slowapi`):** Enforces global rate limits (default `100/minute`) plus stricter per-endpoint limits on expensive AI explanations (`12/minute` on `/api/explain`) and CSV uploads (`6/minute` on `/api/upload/inventory`), returning `429 RATE_LIMIT_EXCEEDED`.
- **Strict Input Validation & CSV Hardening:** All Pydantic models enforce `extra="forbid"`, enums, numeric ranges, and max lengths; query/path IDs match `^[A-Za-z0-9_.-]{1,64}$`. `POST /api/upload/inventory` enforces `.csv` extension, allowed CSV MIME types, 1 MB byte cap, 5,000-row cap, strict ISO date/integer parsing, and rejects spreadsheet formula injection cells starting with `=`, `+`, `-`, `@` (or control tabs/carriage returns).
- **Security Headers & Generic Errors:** `SecurityHeadersMiddleware` sets `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Permissions-Policy`, and strict `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'` + `Cache-Control: no-store` on `/api/*` responses. Global exception handlers strip raw payload echo and omit stack traces from error responses and structured JSON logs.
- **Dependency & History Hygiene:** Verified clean against known CVEs with `pip-audit` and checked against git history for secret absence.

## Accessibility

- Planned UI adheres to semantic HTML, keyboard navigation, clear focus states, sufficient color contrast, and screen-reader-friendly status and explanation disclosures.

