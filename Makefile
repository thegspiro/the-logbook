# Intranet Platform - Makefile
# Common commands for development and deployment

.PHONY: help setup install dev build test clean docker-* db-*

# Default target
.DEFAULT_GOAL := help

# Colors for output. Made by printf because whether echo turns "\033" into an
# escape character depends on which shell /bin/sh is.
BLUE := $(shell printf '\033[0;34m')
GREEN := $(shell printf '\033[0;32m')
YELLOW := $(shell printf '\033[0;33m')
RED := $(shell printf '\033[0;31m')
NC := $(shell printf '\033[0m')

# The production stack is both files, always. docker-compose.yml ALONE is the
# development configuration: it runs uvicorn with --reload, publishes the
# backend port, leaves the API docs on and skips the startup security gate.
# docs/DEPLOYMENT.md expects COMPOSE_FILE to pin this pair in .env, but a
# deploy must not depend on an .env line being present — getting it wrong
# ships the dev config to production, and nothing about the output says so.
COMPOSE_PROD := docker compose -f docker-compose.yml -f docker-compose.prod.yml

## help: Display this help message
help:
	@echo "${BLUE}Intranet Platform - Available Commands${NC}"
	@echo ""
	@grep -E '^## [a-zA-Z_-]+:.*$$' $(MAKEFILE_LIST) | \
		awk 'BEGIN {FS = "## |:"}; {printf "${GREEN}%-20s${NC} %s\n", $$2, $$3}'

## setup: Initial project setup
setup:
	@echo "${BLUE}Setting up project...${NC}"
	@cp .env.example .env 2>/dev/null || true
	@npm install
	@cd backend && pip install -r requirements.txt
	@echo "${GREEN}✓ Setup complete! Edit .env file with your configuration.${NC}"

## install: Install dependencies
install:
	@echo "${BLUE}Installing dependencies...${NC}"
	@npm install
	@echo "${GREEN}✓ Dependencies installed${NC}"

## dev: Start development servers
dev:
	@echo "${BLUE}Starting development servers...${NC}"
	@npm run dev

## build: Build production bundles
build:
	@echo "${BLUE}Building production bundles...${NC}"
	@npm run build
	@echo "${GREEN}✓ Build complete${NC}"

## test: Run all tests
test:
	@echo "${BLUE}Running tests...${NC}"
	@npm test

## test-backend: Run backend tests
test-backend:
	@echo "${BLUE}Running backend tests...${NC}"
	@cd backend && pytest

## test-frontend: Run frontend tests
test-frontend:
	@echo "${BLUE}Running frontend tests...${NC}"
	@cd frontend && npm test

## lint: Lint all code
lint:
	@echo "${BLUE}Linting code...${NC}"
	@npm run lint

## format: Format all code
format:
	@echo "${BLUE}Formatting code...${NC}"
	@npm run format
	@echo "${GREEN}✓ Code formatted${NC}"

## clean: Clean build artifacts and dependencies
clean:
	@echo "${RED}Cleaning project...${NC}"
	@rm -rf node_modules frontend/node_modules
	@rm -rf frontend/dist
	@find backend -type d -name __pycache__ -exec rm -rf {} + 2>/dev/null || true
	@rm -rf backend/.pytest_cache
	@echo "${GREEN}✓ Clean complete${NC}"

## docker-build: Build Docker images
docker-build:
	@echo "${BLUE}Building Docker images...${NC}"
	@docker compose build
	@echo "${GREEN}✓ Docker images built${NC}"

## docker-up: Start Docker containers
docker-up:
	@echo "${BLUE}Starting Docker containers...${NC}"
	@docker compose up -d
	@echo "${GREEN}✓ Containers started${NC}"
	@echo "${YELLOW}Frontend: http://localhost:3000${NC}"
	@echo "${YELLOW}Backend:  http://localhost:3001${NC}"

## docker-down: Stop Docker containers
docker-down:
	@echo "${BLUE}Stopping Docker containers...${NC}"
	@docker compose down
	@echo "${GREEN}✓ Containers stopped${NC}"

## docker-logs: View Docker logs
docker-logs:
	@docker compose logs -f

## docker-clean: Remove Docker containers and volumes
docker-clean:
	@echo "${RED}Removing Docker containers and volumes...${NC}"
	@docker compose down -v
	@echo "${GREEN}✓ Docker cleanup complete${NC}"

## db-migrate: Run database migrations
db-migrate:
	@echo "${BLUE}Running database migrations...${NC}"
	@cd backend && alembic upgrade head
	@echo "${GREEN}✓ Migrations complete${NC}"

## db-rollback: Rollback last migration
db-rollback:
	@echo "${YELLOW}Rolling back last migration...${NC}"
	@cd backend && alembic downgrade -1
	@echo "${GREEN}✓ Rollback complete${NC}"

## db-seed: Explain where seed data comes from (db-migrate applies it)
db-seed:
	@npm run --silent db:seed

## db-reset: Roll back the last migration and run it again (keeps the data)
db-reset:
	@$(MAKE) db-rollback
	@$(MAKE) db-migrate

## logs: View application logs
logs:
	@tail -f backend/logs/*.log

## security-check: Run security audit
security-check:
	@echo "${BLUE}Running security audit...${NC}"
	@npm audit
	@if command -v pip-audit >/dev/null 2>&1; then \
		cd backend && pip-audit -r requirements.txt; \
	else \
		echo "${YELLOW}pip-audit is not installed (pip install pip-audit): the backend was NOT audited${NC}"; \
	fi

## update-deps: Update dependencies
update-deps:
	@echo "${BLUE}Updating dependencies...${NC}"
	@npm update
	@cd backend && pip install --upgrade -r requirements.txt
	@echo "${GREEN}✓ Dependencies updated${NC}"

## generate-keys: Print fresh secrets for .env (writes nothing)
generate-keys:
	@echo "${BLUE}Generating secrets...${NC}"
	@echo ""
	@python3 -c "import secrets; print('SECRET_KEY=' + secrets.token_urlsafe(64))"
	@python3 -c "import secrets; print('ENCRYPTION_KEY=' + secrets.token_hex(32))"
	@python3 -c "import secrets; print('ENCRYPTION_SALT=' + secrets.token_hex(16))"
	@echo ""
	@echo "${YELLOW}Copy these into .env yourself. Nothing was written — rotating${NC}"
	@echo "${YELLOW}ENCRYPTION_KEY on a live install makes existing encrypted${NC}"
	@echo "${YELLOW}fields unreadable, so this must never edit .env for you.${NC}"

## backup: Backup database
backup:
	@echo "${BLUE}Creating database backup...${NC}"
	@./scripts/backup.sh
	@echo "${GREEN}✓ Backup complete${NC}"

## deploy: Build and start the production stack from the current checkout
deploy:
	@echo "${BLUE}Deploying to production...${NC}"
	@echo "${YELLOW}Deploying the checked-out revision. Run 'git pull' first to${NC}"
	@echo "${YELLOW}take the latest, per docs/DEPLOYMENT.md.${NC}"
	@$(COMPOSE_PROD) build
	@$(COMPOSE_PROD) up -d
	@echo "${GREEN}✓ Deployment complete${NC}"
	@echo "${YELLOW}The backend runs 'alembic upgrade head' on startup, so no${NC}"
	@echo "${YELLOW}separate migrate step is needed. Watch it with 'make docker-logs'.${NC}"

## verify-integrity: Verify the audit log hash chain (read-only)
verify-integrity:
	@echo "${BLUE}Verifying audit log integrity...${NC}"
	@cd backend && python scripts/verify_audit_integrity.py
