.PHONY: help setup-backend setup-frontend dev-backend dev-frontend test-backend deploy-testnet up down

help:
	@echo "AegisAgent Commands:"
	@echo "  make setup-backend   - Create uv virtualenv and install backend dependencies"
	@echo "  make setup-frontend  - Install Next.js frontend dependencies"
	@echo "  make dev-backend     - Run FastAPI + LangGraph backend on port 8000"
	@echo "  make dev-frontend    - Run Next.js frontend on port 3000"
	@echo "  make test-backend    - Run backend pytest suite"
	@echo "  make deploy-testnet  - Deploy AegisGuardianVault & MockRiskToken to testnet"
	@echo "  make up              - Start full stack with Docker Compose"
	@echo "  make down            - Stop Docker Compose stack"

setup-backend:
	cd backend && uv sync

setup-frontend:
	cd frontend && npm install

dev-backend:
	cd backend && uv run uvicorn app.main:app --reload --host 0.0.0.0 --port 8000

dev-frontend:
	cd frontend && npm run dev

test-backend:
	cd backend && uv run pytest -v

deploy-testnet:
	cd contracts && uv run --with web3 --with eth-account --with py-solc-x python scripts/deploy_testnet.py

up:
	cp -n .env.example .env || true
	docker compose up --build

down:
	docker compose down
