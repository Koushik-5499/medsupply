# MedSupply – Predict · Plan · Prevent — Project Rules

> **Mandatory:** Read this file at the start of every phase before planning or writing code.

## Project Scope & Vertical

- **Project Name:** MedSupply – Predict · Plan · Prevent
- **Challenge Vertical:** Last-Mile Healthcare Crisis
- **Data Policy:** Uses **only simulated data** (digital inventory records, historical consumption data, medicine expiry information, and simulated supply-chain parameters). No physical intervention is performed.
- **Core Capabilities:**
  1. **Predictive Stockout Intelligence** — Predict which medicines are likely to run out and when.
  2. **Medicine Expiry Intelligence** — Detect medicines nearing expiry and recommend wastage-minimizing actions.
  3. **Smart Resource Redistribution** — Recommend stock transfers from surplus facilities to shortage-risk facilities while respecting expiry dates and transport constraints.
  4. **Intelligent Procurement Planning** — Generate purchase recommendations based on consumption trends, available stock, expected demand, and replenishment lead times.
  5. **AI Decision Intelligence** — Explain every decision clearly (why a shortage/expiry risk occurs, which facilities are affected, and which action reduces risk).

## Non-Negotiable Engineering Rules

1. **Evaluation Focus:**
   - Code Quality
   - Security
   - Efficiency
   - Testing
   - Accessibility
   - Problem Statement Alignment
2. **Tech Stack & AI Boundary:**
   - **Frontend:** React + Vite + TypeScript.
   - **Backend:** Python FastAPI.
   - **AI:** Gemini API called **ONLY from the backend**, never from the browser.
3. **Secrets & Environment Configuration:**
   - **No secrets in the repository** (no `.env` files, API keys, passwords, or tokens).
   - Use `.env.example` files only as configuration templates.
4. **Repository Size & Cleanliness:**
   - Repository size must stay **under 10 MB**.
   - Never commit `node_modules`, Python virtual environments (`venv`, `.venv`), build output (`dist`, `build`), large datasets, or large images.
5. **Git Branching Discipline:**
   - **Only ONE git branch (`main`).** Do not create feature branches.
6. **Code Quality Standards:**
   - Clean, strictly typed code across frontend and backend.
   - Small, single-purpose functions with meaningful names.
   - Comments only where logic is non-obvious (explain *why*, not *what*).
7. **Phase Completion Checklist:**
   - Every phase ends with:
     1. **What was built**
     2. **How to run it**
     3. **A short commit message**
