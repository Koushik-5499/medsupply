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

_Setup and run instructions will be added as backend and frontend components are implemented in subsequent phases._

## Testing

_Automated unit, API, and UI verification instructions will be added alongside the test suites._

## Security

- Gemini API calls are strictly isolated to the FastAPI backend; no AI keys or secrets are exposed to the browser.
- Secrets are never committed to version control; `.env.example` templates define required environment variables.
- Inputs, responses, and cross-origin configuration follow least-privilege validation.

## Accessibility

- Planned UI adheres to semantic HTML, keyboard navigation, clear focus states, sufficient color contrast, and screen-reader-friendly status and explanation disclosures.
