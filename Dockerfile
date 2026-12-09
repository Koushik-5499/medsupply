# syntax=docker/dockerfile:1

FROM node:24-alpine AS frontend-builder
WORKDIR /build/frontend

COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --ignore-scripts

COPY frontend/ ./
# Empty / same-origin base URL routes API calls cleanly to the Cloud Run service host.
ENV VITE_USE_MOCK=false
ENV VITE_API_BASE_URL=/
ENV VITE_USER_ROLE=pharmacist
RUN npm run build


FROM python:3.12-slim AS runtime
WORKDIR /app/backend

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PORT=8080 \
    ALLOWED_ORIGINS=http://localhost:8080,http://127.0.0.1:8080

COPY backend/requirements.txt ./requirements.txt
RUN grep -vE '^(pytest|pytest-cov|ruff)==' requirements.txt > requirements-runtime.txt \
    && pip install --no-cache-dir -r requirements-runtime.txt \
    && rm -f requirements-runtime.txt

COPY backend/app ./app
COPY sample_data /app/sample_data
COPY --from=frontend-builder /build/frontend/dist /app/frontend/dist

RUN useradd --create-home --uid 10001 appuser \
    && chown -R appuser:appuser /app
USER appuser

EXPOSE 8080
CMD ["sh", "-c", "exec uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8080} --proxy-headers --forwarded-allow-ips='*'"]
