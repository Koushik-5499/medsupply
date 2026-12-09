.PHONY: dev test test-backend test-frontend coverage lint

dev:
	bash scripts/run-dev.sh

test: test-backend test-frontend

test-backend:
	cd backend && .venv/bin/pytest -v

test-frontend:
	cd frontend && npm test

coverage:
	cd backend && .venv/bin/pytest --cov=app --cov-report=term-missing --cov-fail-under=85
	cd frontend && npm run test:coverage

lint:
	cd backend && .venv/bin/ruff check app tests ../api/index.py && .venv/bin/mypy --strict app
	cd frontend && npm run lint && npm run typecheck
