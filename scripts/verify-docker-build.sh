#!/usr/bin/env bash
# ============================================
# Docker Build Verification Script
# ============================================
# Validates that The Logbook can be built and composed in Docker.
# Checks Docker Compose config, Dockerfile syntax, TypeScript compilation,
# and image builds without requiring a running database.
#
# Usage:
#   ./scripts/verify-docker-build.sh           # Every check except image builds
#   ./scripts/verify-docker-build.sh --quick   # The same, without TypeScript
#   ./scripts/verify-docker-build.sh --build   # Include full image builds
#
# Exit codes:
#   0 - All checks passed
#   1 - One or more checks failed
# ============================================

set -uo pipefail

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m' # No Color

# Track results
PASSED=0
FAILED=0
WARNINGS=0
ERRORS=()

# Parse arguments
QUICK=false
FULL_BUILD=false
for arg in "$@"; do
    case $arg in
        --quick) QUICK=true ;;
        --build) FULL_BUILD=true ;;
        --help|-h)
            echo "Usage: $0 [--quick|--build]"
            echo "  --quick  Skip the TypeScript check as well (faster)"
            echo "  --build  Include full image builds (slower but thorough)"
            echo "  (default) Validates config, Dockerfiles, and TypeScript"
            exit 0
            ;;
        *)
            echo "Unknown option: $arg (see --help)" >&2
            exit 1
            ;;
    esac
done

# Find project root
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
cd "$PROJECT_ROOT" || exit 1

echo -e "${BLUE}============================================${NC}"
echo -e "${BLUE}  The Logbook - Docker Build Verification${NC}"
echo -e "${BLUE}============================================${NC}"
echo ""
echo -e "Project root: ${PROJECT_ROOT}"
echo -e "Date: $(date '+%Y-%m-%d %H:%M:%S')"
echo ""

# Helper functions
pass() {
    echo -e "  ${GREEN}PASS${NC} $1"
    ((PASSED++))
}

fail() {
    echo -e "  ${RED}FAIL${NC} $1"
    ((FAILED++))
    ERRORS+=("$1")
}

warn() {
    echo -e "  ${YELLOW}WARN${NC} $1"
    ((WARNINGS++))
}

section() {
    echo ""
    echo -e "${BLUE}--- $1 ---${NC}"
}

# ============================================
# 1. Check Prerequisites
# ============================================
section "1. Prerequisites"

if command -v docker &> /dev/null; then
    DOCKER_VERSION=$(docker --version 2>/dev/null || echo "unknown")
    pass "Docker installed: ${DOCKER_VERSION}"
else
    fail "Docker is not installed"
fi

if COMPOSE_VERSION=$(docker compose version 2>/dev/null); then
    pass "Docker Compose installed: ${COMPOSE_VERSION}"
else
    fail "Docker Compose (the 'docker compose' plugin) is not installed"
fi

# ============================================
# 2. Verify Required Files Exist
# ============================================
section "2. Required Files"

REQUIRED_FILES=(
    "docker-compose.yml"
    "backend/Dockerfile"
    "frontend/Dockerfile"
    ".env.example"
    "backend/requirements.txt"
    "frontend/package.json"
    "frontend/tsconfig.json"
)

for file in "${REQUIRED_FILES[@]}"; do
    if [[ -f "$PROJECT_ROOT/$file" ]]; then
        pass "$file exists"
    else
        fail "$file is missing"
    fi
done

# Check optional compose overrides
OPTIONAL_FILES=(
    "docker-compose.arm.yml"
    "docker-compose.minimal.yml"
    "unraid/docker-compose-unraid.yml"
    "unraid/docker-compose-build-from-source.yml"
)

for file in "${OPTIONAL_FILES[@]}"; do
    if [[ -f "$PROJECT_ROOT/$file" ]]; then
        pass "$file exists (optional override)"
    else
        warn "$file not found (optional)"
    fi
done

# ============================================
# 3. Validate Docker Compose Configuration
# ============================================
section "3. Docker Compose Configuration"

# The files refuse to be read without the secrets .env holds. These checks are
# about the files, so a checkout with no .env gets stand-in values for them.
if [[ ! -f .env ]]; then
    for var in MYSQL_ROOT_PASSWORD DB_PASSWORD REDIS_PASSWORD SECRET_KEY ENCRYPTION_KEY ENCRYPTION_SALT; do
        export "$var=${!var:-placeholder}"
    done
fi

# compose_is_valid PASS_MESSAGE FAIL_MESSAGE FILE...
compose_is_valid() {
    local ok="$1" bad="$2" file output
    local -a args=()
    shift 2
    for file in "$@"; do args+=(-f "$file"); done
    if output=$(docker compose "${args[@]}" config --quiet 2>&1); then
        pass "$ok"
    else
        fail "$bad"
        printf '%s\n' "$output" | sed 's/^/       /'
    fi
}

compose_is_valid "docker-compose.yml is valid" \
    "docker-compose.yml has configuration errors" docker-compose.yml
compose_is_valid "docker-compose.yml + production override is valid" \
    "Production override has configuration errors" docker-compose.yml docker-compose.prod.yml
if [[ -f "docker-compose.minimal.yml" ]]; then
    compose_is_valid "docker-compose.yml + minimal override is valid" \
        "Minimal override has configuration errors" docker-compose.yml docker-compose.minimal.yml
fi
if [[ -f "docker-compose.arm.yml" ]]; then
    compose_is_valid "docker-compose.yml + ARM override is valid" \
        "ARM override has configuration errors" docker-compose.yml docker-compose.arm.yml
fi
if [[ -f "docker-compose.minimal.yml" ]] && [[ -f "docker-compose.arm.yml" ]]; then
    compose_is_valid "docker-compose.yml + minimal + ARM override is valid" \
        "Minimal + ARM override combination has configuration errors" \
        docker-compose.yml docker-compose.minimal.yml docker-compose.arm.yml
fi
for f in unraid/docker-compose-unraid.yml unraid/docker-compose-build-from-source.yml; do
    if [[ -f "$f" ]]; then
        compose_is_valid "$f is valid" "$f has configuration errors" "$f"
    fi
done

# `config --quiet` above validates YAML and interpolation only — it never opens
# the Dockerfile, so a compose file naming a build context that no longer holds
# what the Dockerfile copies passes it and fails minutes into the build. Check
# the contexts themselves. The unraid templates resolve against the repository
# root because they are copied there before use, not run from ./unraid.
CONTEXT_CHECK="$SCRIPT_DIR/sync-compose-build-context.sh"
if [[ -x "$CONTEXT_CHECK" ]]; then
    ROOT_COMPOSES=(-f docker-compose.yml)
    [[ -f "docker-compose.arm.yml" ]] && ROOT_COMPOSES+=(-f docker-compose.arm.yml)
    if "$CONTEXT_CHECK" "${ROOT_COMPOSES[@]}" >/dev/null 2>&1; then
        pass "Build contexts contain what the Dockerfiles copy"
    else
        fail "A build context is missing files its Dockerfile copies"
        "$CONTEXT_CHECK" "${ROOT_COMPOSES[@]}" || true
    fi

    UNRAID_COMPOSES=()
    for f in unraid/docker-compose-build-from-source.yml unraid/docker-compose-unraid.yml; do
        [[ -f "$f" ]] && UNRAID_COMPOSES+=(-f "$f")
    done
    if [[ ${#UNRAID_COMPOSES[@]} -gt 0 ]]; then
        if "$CONTEXT_CHECK" "${UNRAID_COMPOSES[@]}" --project-directory . >/dev/null 2>&1; then
            pass "Unraid template build contexts contain what the Dockerfiles copy"
        else
            fail "An Unraid template build context is missing files its Dockerfile copies"
            "$CONTEXT_CHECK" "${UNRAID_COMPOSES[@]}" --project-directory . || true
        fi
    fi
else
    warn "scripts/sync-compose-build-context.sh not found (build contexts unchecked)"
fi

# ============================================
# 4. Validate Database Configuration Consistency
# ============================================
section "4. Database Configuration Consistency"

# Check main compose uses MySQL
if grep -q "image: mysql:8.0" docker-compose.yml 2>/dev/null; then
    pass "Main compose uses MySQL 8.0"
else
    fail "Main compose should use mysql:8.0 image"
fi

# Check ARM override uses MariaDB (expected for ARM)
if [[ -f "docker-compose.arm.yml" ]]; then
    if grep -q "image: mariadb:" docker-compose.arm.yml 2>/dev/null; then
        pass "ARM override uses MariaDB (correct for ARM/RPi)"
    else
        warn "ARM override does not use MariaDB"
    fi
fi

# Check Unraid compose uses MySQL (NOT MariaDB)
if [[ -f "unraid/docker-compose-unraid.yml" ]]; then
    if grep -q "image: mysql:8.0" unraid/docker-compose-unraid.yml 2>/dev/null; then
        pass "Unraid compose uses MySQL 8.0"
    else
        fail "Unraid compose should use mysql:8.0 (not MariaDB)"
    fi
fi

# Check build-from-source compose uses MySQL
if [[ -f "unraid/docker-compose-build-from-source.yml" ]]; then
    if grep -q "image: mysql:8.0" unraid/docker-compose-build-from-source.yml 2>/dev/null; then
        pass "Build-from-source compose uses MySQL 8.0"
    else
        fail "Build-from-source compose should use mysql:8.0"
    fi
fi

# ============================================
# 5. Validate Dockerfiles
# ============================================
section "5. Dockerfile Validation"

# Backend Dockerfile
if [[ -f "backend/Dockerfile" ]]; then
    # Check for multi-stage build targets
    BACKEND_STAGES=$(grep -c "^FROM" backend/Dockerfile || true)
    if [[ $BACKEND_STAGES -ge 2 ]]; then
        pass "Backend Dockerfile has multi-stage build ($BACKEND_STAGES stages)"
    else
        warn "Backend Dockerfile has only $BACKEND_STAGES stage(s)"
    fi

    # Check for production target
    if grep -q "AS production" backend/Dockerfile 2>/dev/null || grep -q "as production" backend/Dockerfile 2>/dev/null; then
        pass "Backend Dockerfile has production target"
    else
        warn "Backend Dockerfile missing production target"
    fi

    # Check for healthcheck
    if grep -q "HEALTHCHECK" backend/Dockerfile 2>/dev/null; then
        pass "Backend Dockerfile has HEALTHCHECK"
    else
        warn "Backend Dockerfile missing HEALTHCHECK"
    fi
fi

# Frontend Dockerfile
if [[ -f "frontend/Dockerfile" ]]; then
    FRONTEND_STAGES=$(grep -c "^FROM" frontend/Dockerfile || true)
    if [[ $FRONTEND_STAGES -ge 2 ]]; then
        pass "Frontend Dockerfile has multi-stage build ($FRONTEND_STAGES stages)"
    else
        warn "Frontend Dockerfile has only $FRONTEND_STAGES stage(s)"
    fi

    # Check for production target
    if grep -q "AS production" frontend/Dockerfile 2>/dev/null || grep -q "as production" frontend/Dockerfile 2>/dev/null; then
        pass "Frontend Dockerfile has production target"
    else
        warn "Frontend Dockerfile missing production target"
    fi

    # Check it uses TypeScript compilation (via tsc or vite build)
    if grep -q "tsc\|vite build\|npm run build" frontend/Dockerfile 2>/dev/null; then
        pass "Frontend Dockerfile includes build step"
    else
        warn "Frontend Dockerfile may not include a build step"
    fi
fi

# ============================================
# 6. TypeScript Compilation Check
# ============================================
section "6. TypeScript Compilation"

if [[ "$QUICK" == "true" ]]; then
    echo "  Skipped (--quick mode)"
elif [[ -f "frontend/package.json" ]] && [[ -f "frontend/tsconfig.json" ]]; then
    # Via the package script, not `npx tsc`: `tsc` on PATH is the
    # TypeScript 5.9.3 that typescript-eslint needs, while the project
    # compiles with the 7.0.2 installed under the `typescript-native`
    # alias. See "Two TypeScript installs" in CLAUDE.md.
    echo "  Running npm run typecheck..."
    if (cd frontend && npm run typecheck 2>&1); then
        pass "TypeScript compilation succeeded (no errors)"
    else
        fail "TypeScript compilation failed"
    fi
else
    warn "TypeScript config not found - skipping"
fi

# ============================================
# 7. Backend Python Syntax Check
# ============================================
section "7. Backend Python Syntax"

if command -v python3 &> /dev/null; then
    PYTHON_ERRORS=0
    # One process for the whole tree: it prints each file that does not parse.
    while IFS= read -r pyfile; do
        fail "Python syntax error in: $pyfile"
        ((PYTHON_ERRORS++))
    done < <(python3 -c '
import ast, pathlib
for path in sorted(pathlib.Path("backend").rglob("*.py")):
    if "venv" in path.parts:
        continue
    try:
        ast.parse(path.read_text(encoding="utf-8"))
    except SyntaxError as error:
        print(f"{path}: {error}")
')

    if [[ $PYTHON_ERRORS -eq 0 ]]; then
        pass "Backend Python files have valid syntax"
    fi
else
    warn "Python3 not available - skipping syntax check"
fi

# ============================================
# 8. Environment File Check
# ============================================
section "8. Environment Configuration"

if [[ -f ".env.example" ]]; then
    # Check for required variables in .env.example
    REQUIRED_VARS=("DB_HOST" "DB_NAME" "DB_USER" "DB_PASSWORD" "SECRET_KEY" "ENCRYPTION_KEY" "REDIS_PASSWORD")
    for var in "${REQUIRED_VARS[@]}"; do
        if grep -q "^${var}=" .env.example 2>/dev/null || grep -q "^# *${var}=" .env.example 2>/dev/null; then
            pass ".env.example defines $var"
        else
            warn ".env.example missing $var"
        fi
    done
fi

# Check Unraid .env.example
if [[ -f "unraid/.env.example" ]]; then
    pass "Unraid .env.example exists"
else
    warn "unraid/.env.example not found"
fi

# ============================================
# 9. Docker Image Build (optional)
# ============================================
if [[ "$FULL_BUILD" == "true" ]]; then
    section "9. Docker Image Build"
    echo "  Building Docker images (this may take several minutes)..."

    # Build backend
    echo "  Building backend..."
    if docker compose build backend 2>&1 | tail -5; then
        pass "Backend image built successfully"
    else
        fail "Backend image build failed"
    fi

    # Build frontend
    echo "  Building frontend..."
    if docker compose build frontend 2>&1 | tail -5; then
        pass "Frontend image built successfully"
    else
        fail "Frontend image build failed"
    fi
else
    section "9. Docker Image Build (skipped)"
    echo "  Skipped (use --build to include image builds)"
fi

# ============================================
# 10. Service Naming Consistency
# ============================================
section "10. Service Naming Consistency"

# Check that all compose files use consistent service names
if grep -qx mysql <<<"$(docker compose -f docker-compose.yml config --services 2>/dev/null)"; then
    pass "Main compose uses 'mysql' service name"
else
    fail "Main compose has no 'mysql' service"
fi

if [[ -f "docker-compose.arm.yml" ]]; then
    if grep -qx mysql <<<"$(docker compose -f docker-compose.yml -f docker-compose.arm.yml config --services 2>/dev/null)"; then
        pass "ARM override maintains 'mysql' service name"
    else
        fail "ARM override has no 'mysql' service"
    fi
fi

# ============================================
# Results Summary
# ============================================
echo ""
echo -e "${BLUE}============================================${NC}"
echo -e "${BLUE}  Results Summary${NC}"
echo -e "${BLUE}============================================${NC}"
echo -e "  ${GREEN}Passed:${NC}   $PASSED"
echo -e "  ${RED}Failed:${NC}   $FAILED"
echo -e "  ${YELLOW}Warnings:${NC} $WARNINGS"
echo ""

if [[ $FAILED -gt 0 ]]; then
    echo -e "${RED}VERIFICATION FAILED${NC} - $FAILED check(s) failed:"
    for err in "${ERRORS[@]}"; do
        echo -e "  ${RED}-${NC} $err"
    done
    echo ""
    echo "Fix the issues above before deploying."
    exit 1
else
    echo -e "${GREEN}ALL CHECKS PASSED${NC}"
    if [[ $WARNINGS -gt 0 ]]; then
        echo -e "${YELLOW}($WARNINGS warning(s) - review above)${NC}"
    fi
    echo ""
    echo "The application is ready for Docker deployment."
    exit 0
fi
