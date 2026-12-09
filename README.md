# MedSupply – Predict · Plan · Prevent

[![CI](https://github.com/Koushik-5499/medsupply/actions/workflows/ci.yml/badge.svg)](https://github.com/Koushik-5499/medsupply/actions/workflows/ci.yml)

An AI-powered medicine supply intelligence platform for the **Last-Mile Healthcare Crisis** challenge, hosted as a single-origin Google Cloud Run container serving a React 19 + Vite frontend and FastAPI analytical backend.

- **Live Production URL (Google Cloud Run, `us-central1`):** https://medsupply-208196944423.us-central1.run.app (canonical service URL: https://medsupply-wut5fprkna-uc.a.run.app)

## Chosen Vertical

**Last-Mile Healthcare Crisis** — Supporting last-mile clinics, community health centers, and regional hospital pharmacies that face fragmented inventory visibility, unexpected essential-medicine stockouts, avoidable expiry wastage, and delayed replenishment.

## Problem

Healthcare facilities often experience simultaneous shortages at one facility and idle or expiring surplus at a nearby facility because inventory tracking, consumption forecasting, and cross-facility coordination are disconnected. Without proactive visibility, facilities react only after stock runs out or expires.

## Approach and Logic

MedSupply combines deterministic operational analytics on a FastAPI backend with schema-constrained Gemini AI explanations so clinics and regional hubs move from reactive firefighting to proactive supply coordination:

- **Predictive Stockout Intelligence (`backend/app/services/forecasting.py` + `forecast_math.py`):** Computes exponentially weighted moving average (EWMA) consumption velocity over up to the trailing 30 days with an automatic weekday adjustment multiplier when multi-week day-of-week variance is significant, derives `days_to_stockout`, `predicted_stockout_date`, trend direction (`increasing` / `stable` / `decreasing`), variance-weighted confidence, and configurable urgency bands (`critical <= 4d`, `high <= 7d`, `medium <= 14d`, `low > 14d`).
- **Medicine Expiry Intelligence (`backend/app/services/expiry.py` + `expiry_simulation.py`):** Simulates First-Expired-First-Out (FEFO) local burn across batches to calculate `units_likely_to_expire` within the lookahead horizon (default 30 days) and suggests wastage-minimizing actions (`Transfer`, `Prioritise use`, `Discount`, or `Return`).
- **Smart Resource Redistribution (`backend/app/services/redistribution.py`, `redistribution_decisions.py`, `redistribution_constraints.py`, `redistribution_candidates.py`):** Matches urgent recipient shortages against donors holding surplus above safety stock (`21` days) plus near-expiry batches, prioritizing expiry rescue and transit speed while recording five auditable constraints per proposal (donor safety stock retention, arrival before stockout, vehicle capacity, remaining shelf life upon arrival, and cold-chain compatibility).
- **Intelligent Procurement Planning (`backend/app/services/procurement.py` + `procurement_planner.py`):** Computes reorder points (`lead_time_days + 10` safety days), rounds order quantities up to supplier pack sizes (`10` units), defers unnecessary orders when pending incoming transfers cover the gap (`skipped_recommendations`), and schedules `order_by_date` across `immediate`, `soon`, and `planned` bands.
- **AI Decision Intelligence (`backend/app/services/ai_explainer.py`, `gemini_client.py`, `gemini_schemas.py`, `explain_facts.py`, `explain_rules.py`):** Calls Google Gemini (`gemini-3.6-flash` primary with `gemini-3.5-flash-lite` fallback and an 8-second timeout) exclusively from the backend using validated ID enums and precomputed engine numbers only—never unvalidated free-text prompts—validates output against strict Pydantic schemas (blocking hallucinated IDs), and falls back deterministically to `source = "rules"` when unconfigured, timed out, or invalid.

## How It Works

1. **Scenario Loading or CSV Upload:** On startup, `InMemorySupplyRepository` (`backend/app/data/repository.py`, `csv_loader.py`, `csv_validator.py`, `csv_row_parser.py`, `csv_errors.py`) loads simulated CSV datasets (`sample_data/challenge/` and `sample_data/extended/`). Operators can also upload a validated CSV file via `POST /api/upload/inventory` to inspect a temporary `uploaded` scenario without modifying seeded datasets.
2. **Thread-Safe Analytical Pipeline:** Requests read locked snapshots of facility inventory batches and consumption histories, evaluate forecasting, expiry, redistribution, and procurement engines, and serve structured JSON responses aligned with [docs/API_CONTRACT.md](docs/API_CONTRACT.md).
3. **Interactive Approval Loop:** Authorized `pharmacist` users review transfer proposals, inspect per-proposal constraint checks, confirm approvals or rejections in an accessible dialog (`ConfirmDialog`), immediately update simulated batch balances and downstream forecasts/expiry/procurement, and inspect live AI or rules-based rationales on `/insights`.

## Architecture

- **Frontend (`frontend/`):** React 19 + Vite + TypeScript client UI compiled to static assets inside the container and served from FastAPI on the same origin (never calls Gemini directly).
- **Backend (`backend/`):** Python FastAPI service hosting supply-chain analytics, SPA static delivery, strict security headers/CSP middleware, and backend-only Gemini AI integration.
- **Container Runtime (`Dockerfile`):** Multi-stage build (`node:24-alpine` frontend bundle + `python:3.12-slim` non-root `appuser` running `uvicorn` on port `8080`).
- **Sample Data (`sample_data/`):** Simulated facility inventory, consumption history, batch expiry records, and supply-chain metadata.
- **Documentation (`docs/`):** Project rules (`docs/PROJECT_RULES.md`) and REST API contract (`docs/API_CONTRACT.md`).

## Assumptions

- All inventory, consumption, facility distance/transport, and supplier lead-time records are simulated for demonstration purposes.
- No real patient data (PHI/PII) or live clinical/physical intervention is involved.
- Transfer and procurement proposals require review and authorization by facility personnel.

## Environment Configuration

Copy templates before local runs (never commit `.env` files or real credentials):
- `backend/.env.example` → `backend/.env`
- `frontend/.env.example` → `frontend/.env`

| Variable | Side | Purpose | Cloud Run Production Setting |
| --- | --- | --- | --- |
| `PORT` | Backend | Listening port | `8080` (Cloud Run managed) |
| `GEMINI_API_KEY` | Backend | Gemini API credential | Injected from Secret Manager `gemini-api-key:latest` |
| `GEMINI_MODEL` | Backend | Primary official model ID | `gemini-3.6-flash` |
| `GEMINI_FALLBACK_MODEL` | Backend | Fallback model on 404/429/503 | `gemini-3.5-flash-lite` |
| `GEMINI_USE_VERTEXAI` | Backend | Enable Vertex AI Express (`enterprise=True`) | `false` (Gemini Developer API) |
| `ALLOWED_ORIGINS` | Backend | Explicit comma-separated CORS origins (no `*`) | Both live `*.run.app` URLs |
| `API_SHARED_SECRET` | Backend | Optional `X-API-Key` enforcement | Unset for public demo |
| `VITE_USE_MOCK` | Frontend build | Use browser mock store vs live API | `false` (baked in `Dockerfile`) |
| `VITE_API_BASE_URL` | Frontend build | Backend origin (`/` resolves same-origin) | `/` (baked in `Dockerfile`) |
| `VITE_USER_ROLE` | Frontend build | Default demo role (`viewer` or `pharmacist`) | `pharmacist` |

## Setup & Google Cloud Run Deployment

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
4. **Local Docker Build & Smoke Run:**
   ```bash
   docker build -t medsupply:local .
   docker run --rm -p 8080:8080 -e PORT=8080 medsupply:local
   ```
5. **Deploy Single-Origin Container on Google Cloud Run (`medsupply-production-2026`, `us-central1`):**
   - **Secret Manager Configuration (interactive masked input — never echo or pass keys in args):**
     ```bash
     read -rsp "Paste GEMINI_API_KEY: " GEMINI_KEY; echo
     gcloud secrets create gemini-api-key --replication-policy=automatic --project=medsupply-production-2026
     printf '%s' "$GEMINI_KEY" | gcloud secrets versions add gemini-api-key --data-file=- --project=medsupply-production-2026
     unset GEMINI_KEY
     gcloud secrets add-iam-policy-binding gemini-api-key \
       --project=medsupply-production-2026 \
       --member="serviceAccount:medsupply-runtime@medsupply-production-2026.iam.gserviceaccount.com" \
       --role="roles/secretmanager.secretAccessor"
     ```
   - **Cloud Build & Cloud Run Deploy (`min=0`, `max=1`, `1 vCPU`, `512 MiB`, request-based billing):**
     ```bash
     gcloud builds submit \
       --project=medsupply-production-2026 \
       --tag=us-central1-docker.pkg.dev/medsupply-production-2026/medsupply/medsupply:latest .

     gcloud run deploy medsupply \
       --project=medsupply-production-2026 \
       --region=us-central1 \
       --platform=managed \
       --image=us-central1-docker.pkg.dev/medsupply-production-2026/medsupply/medsupply:latest \
       --service-account=medsupply-runtime@medsupply-production-2026.iam.gserviceaccount.com \
       --allow-unauthenticated \
       --port=8080 --cpu=1 --memory=512Mi \
       --min-instances=0 --max-instances=1 --cpu-throttling \
       --set-secrets=GEMINI_API_KEY=gemini-api-key:latest \
       --set-env-vars='^|^GEMINI_MODEL=gemini-3.6-flash|GEMINI_FALLBACK_MODEL=gemini-3.5-flash-lite|GEMINI_USE_VERTEXAI=false|ALLOWED_ORIGINS=https://medsupply-208196944423.us-central1.run.app,https://medsupply-wut5fprkna-uc.a.run.app'
     ```

### Cost & Free-Tier Considerations

- **Cloud Run (`min-instances=0`, `max-instances=1`, `--cpu-throttling`):** Scales to zero with no idle instance billing; request-based usage falls under the billing account's monthly Cloud Run Always Free allowance (2M requests, 360,000 GB-s memory, 180,000 vCPU-s, 1 GB North America egress) before standard pay-as-you-go rates apply.
- **Cloud Build & Artifact Registry:** Current image footprint is `64.18 MB` in `us-central1` Artifact Registry (Always Free tier covers `0.5 GB` storage and `2,500` `e2-standard-2` build-minutes/month across the billing account). Clean unused older images regularly if iterating frequently.
- **Secret Manager:** Always Free tier covers `6` active secret versions and `10,000` access operations/month per billing account; only 1 active secret version (`gemini-api-key`) is configured.
- **Gemini API Billing (Separate):** Gemini Developer API usage is metered under the separate AI Studio account owning the API key and is not covered by Google Cloud Run Free Tier credits. Free-tier allowances can change and overages incur charges based on traffic.

## Testing

Run the full automated verification suite from the repository root with `make`, or per component:

- **All tests (backend + frontend):** `make test`
- **Coverage reports (enforces `>= 85%` backend coverage):** `make coverage`
- **Linters & typecheck (`ruff` + `eslint` + `tsc`):** `make lint`
- **Backend tests directly:** `cd backend && .venv/bin/pytest -v` (configured via `backend/pyproject.toml` with `pytest-cov` and `ruff`)
- **Frontend unit/component tests directly:** `cd frontend && npm test` (Vitest + React Testing Library + `jest-axe`)
- **Live Chromium E2E & WCAG 2.2 AA tests:** `cd frontend && npm run test:e2e` (Playwright Chromium + `@axe-core/playwright` against live FastAPI; set `E2E_PREVIEW=true` to test against built `vite preview`)

## Security

MedSupply implements defence-in-depth protections across the FastAPI backend:

- **Backend-Only AI & Secret Management:** Gemini API calls (`gemini-3.6-flash` / `gemini-3.5-flash-lite` fallback) are executed strictly inside the FastAPI backend (`app/services/ai_explainer.py` + `gemini_client.py`); secrets are injected from Google Secret Manager (`gemini-api-key:latest`) in Cloud Run (`backend/.env` is gitignored locally) and are scrubbed from structured logs by `SecretRedactionFilter`.
- **Prompt Injection Defences:** `POST /api/explain` validates `facility_id`, `medicine_id`, `batch_id`, and `entity_id` against loaded store allowlists, excludes arbitrary raw user text from LLM prompts (`app/services/prompts.py`), validates all structured Gemini responses against Pydantic schemas, and falls back deterministically to `source = "rules"` on error or an 8-second timeout.
- **Explicit CORS Allowlist:** `CORSMiddleware` permits only explicitly configured HTTP(S) origins from `ALLOWED_ORIGINS` (`http://localhost:5173,http://127.0.0.1:5173` by default) and rejects wildcard `*` entries at configuration startup.
- **Constant-Time Shared Secret (`X-API-Key`) & Role Check (`X-Role`):** When `API_SHARED_SECRET` is configured, protected endpoints verify `X-API-Key` (or `X-API-Secret` / Bearer token) using constant-time `hmac.compare_digest` and log failed authentication attempts without exposing secrets. Transfer approval/rejection (`POST /api/redistribution/{id}/decision`) additionally enforces `X-Role: pharmacist`, denying and logging `viewer` or missing roles with `403 FORBIDDEN`.
- **Tiered Rate Limiting (`slowapi`):** Enforces global rate limits (default `100/minute`) plus stricter per-endpoint limits on AI explanations (`12/minute` on `/api/explain`), CSV uploads (`6/minute` on `/api/upload/inventory`), and shared-scope transfer decisions (`30/minute` across `/api/redistribution/{id}/decision`), returning `429 RATE_LIMIT_EXCEEDED`.
- **Strict Input Validation & CSV Hardening:** All Pydantic models enforce `extra="forbid"`, enums, numeric ranges, max lengths, and control-character stripping (`question`, `decided_by`, `note`); query/path IDs match `^[A-Za-z0-9_.-]{1,64}$`. `POST /api/upload/inventory` (`csv_validator.py`) enforces `.csv` extension, allowed CSV MIME types, 1 MB byte cap, 5,000-row cap, strict ISO date/integer parsing, and rejects spreadsheet formula injection cells starting with `=`, `+`, `-`, `@` (or control tabs/carriage returns).
- **Security Headers & Generic Errors:** `SecurityHeadersMiddleware` enforces `Strict-Transport-Security`, `Cross-Origin-Opener-Policy: same-origin`, `X-Permitted-Cross-Domain-Policies: none`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, and strict `Content-Security-Policy` headers (`default-src 'none'` + `Cache-Control: no-store` on `/api/*`, explicit CSP on SPA HTML). Global exception handlers strip raw payload echo and omit stack traces from error responses and structured JSON logs.
- **Dependency, Quality & History Hygiene:** Verified clean against known CVEs with `pip-audit` and `npm audit`, statically scanned with `Bandit`, `Ruff`, `Pyright`, `Mypy`, `Complexipy`, `Radon`, `Xenon`, `eslint-plugin-sonarjs`, `eslint-plugin-jsx-a11y`, `jscpd`, and `knip`, and scanned across files and Git history for secrets with `Gitleaks`.

## Accessibility

The React UI implements semantic HTML landmarks, keyboard operability, and WCAG AA contrast across both Dark and Light themes:

- **Landmarks, Route Titles & Focus Management:** Every view renders a skip link (`#main-content`), `<header>`, `<aside>` navigation landmark, `<main tabIndex={-1}>`, dynamically updated `document.title`, polite route-change announcements, and sticky-topbar scroll offsets (`scroll-margin-top`).
- **Full Keyboard Navigation & Focus Containment:** Mobile navigation drawer traps `Tab`/`Shift+Tab` and closes on `Escape`; `ConfirmDialog` traps focus and restores trigger focus; Predictions/Expiry `tablist` supports `ArrowLeft`/`ArrowRight`/`Home`/`End` switching; interactive facility maps pair markers with accessible popups and focusable summary controls.
- **Contrast, Non-Color Indicators & Reduced Motion:** `RiskBadge` and matrix/map statuses combine icons, text labels, and high-contrast theme tokens (`tokens.css` & dark/light Leaflet popup styling), interactive targets maintain accessible hit sizes, charts offer toggleable HTML data tables, and `@media (prefers-reduced-motion: reduce)` disables non-essential motion.
- **Automated Auditing:** Every page suite runs `jest-axe` accessibility checks under Vitest (`npm test`), complemented by real Chromium WCAG 2.2 AA scans via `@axe-core/playwright` across all 7 routes in dark & light themes (`npm run test:e2e`).

## Code Quality

### Architecture Layers

- **Frontend (`frontend/src/`):** Thin route pages (`pages/`) compose stateful domain hooks (`hooks/`) and presentational components (`components/`), backed by typed domain definitions (`types/`), a split HTTP/retry/error transport (`api/http/`), and modular simulation fixtures (`api/mock/`).
- **Backend (`backend/app/`):** FastAPI routers (`api/routes/`) delegate to thread-safe domain orchestrators and pure analytics engines (`services/`), backed by validated CSV ingestion (`data/`), domain exceptions (`core/exceptions.py`, `core/error_handlers.py`), and domain Pydantic models (`models/`).

### Automated Quality Gates & Commands

- **Lint, typecheck, and static analysis (`make lint`):**
  - **Backend:** `ruff check app tests` (enforces `C90` max complexity `8`, `PLR` max args `5`, Google `D` docstrings, `ANN`, `TRY`, `ARG`, `RET`, `PERF`, `N`, plus `E,F,I,B,UP,SIM,PIE,RUF`) and `mypy --strict app`.
  - **Frontend:** `eslint . --max-warnings 0` (`typescript-eslint` `strictTypeChecked` + `stylisticTypeChecked` + `eslint-plugin-sonarjs` + `eslint-plugin-jsx-a11y`, max `50` lines/function, complexity `<= 8`, max `250` lines/file, max `4` params, max depth `3`), `tsc -b --noEmit`, `knip`, and `madge --circular --extensions ts,tsx src`.
- **Tests & coverage (`make test`, `make coverage`):**
  - Run `make lint test coverage` from the repository root, or `cd frontend && npm run knip && npm run dep:circular && npm run build`.
- **CI (`.github/workflows/ci.yml`):** Runs frontend (`lint`, `typecheck`, `knip`, `dep:circular`, `test:coverage`, `build`) and backend (`ruff check`, `mypy --strict`, `pytest` with `>= 85%` coverage gate) on every push and PR to `main`.

### Verified Quality Metrics

| Metric | Before Refactor | After Refactor |
| --- | --- | --- |
| Frontend files > 250 lines | 10 TS/TSX (+ 4 CSS) | **0** (max 249 lines) |
| Backend `app/` files > 250 lines | 10 `app/` (+ 4 `tests/`) | **0** `app/` & **0** `tests/` (max 243 lines) |
| Functions > 50 lines | Multiple across UI & services | **0** (ESLint + Python AST verified) |
| Backend Radon CC >= 9 functions | 13 | **0** (max CC 8 across `app/`) |
| ESLint (`--max-warnings 0`) / Ruff / Mypy | Unenforced strict/sonarjs/mypy gates | **0** findings across frontend & backend |
| `knip` / Circular deps (`madge`) / `jscpd` clones | Unverified | **0** `knip` issues, **0** cycles (117 files), **0.00%** source clones |
| Frontend coverage (`vitest`) | 42 tests, 87.73% Stmts / 89.19% Lines | **42 tests, 89.62% Stmts / 91.01% Lines** |
| Backend coverage (`pytest`, gate 85%+) | 59 tests, 94.09% total | **86 tests, 95.00% total** |

