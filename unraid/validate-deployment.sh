#!/bin/bash
# ==================================================
# The Logbook - Deployment Validation Script
# ==================================================
# Validates that the Logbook deployment is working correctly
# Run this after starting containers to verify everything is set up
#
# Usage:
#   ./validate-deployment.sh [FRONTEND_URL] [BACKEND_URL]
#   ./validate-deployment.sh --diagnose-frontend
#   ./validate-deployment.sh --rebuild-frontend
#
# Examples:
#   ./validate-deployment.sh http://192.168.1.10:7880 http://192.168.1.10:7881
#   ./validate-deployment.sh --diagnose-frontend
#   ./validate-deployment.sh --rebuild-frontend
# ==================================================

set -e

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m' # No Color

# Get the script's directory
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(dirname "$SCRIPT_DIR")"

# Compose v2 is a docker subcommand; older installs have the standalone binary.
if docker compose version >/dev/null 2>&1 || ! command -v docker-compose >/dev/null 2>&1; then
    COMPOSE="docker compose"
else
    COMPOSE="docker-compose"
fi

# ==================================================
# Frontend Diagnostics Mode
# ==================================================
diagnose_frontend() {
    echo -e "${BLUE}========================================${NC}"
    echo -e "${BLUE}Frontend Build Configuration Check${NC}"
    echo -e "${BLUE}========================================${NC}"
    echo ""

    if ! docker ps | grep -q "logbook-frontend"; then
        echo -e "${RED}ERROR: logbook-frontend container is not running${NC}"
        echo ""
        echo "Start it with:"
        echo "  cd $PROJECT_ROOT && $COMPOSE up -d frontend"
        exit 1
    fi

    echo "1. Checking built index.html..."
    echo "---"
    docker exec logbook-frontend cat /usr/share/nginx/html/index.html | head -20
    echo ""

    echo "2. Searching for VITE_API_URL in built JavaScript..."
    echo "---"
    docker exec logbook-frontend sh -c "grep -o 'VITE_API_URL[^\"]*' /usr/share/nginx/html/assets/*.js 2>/dev/null || echo 'Not found in plaintext'"
    echo ""

    echo "3. Checking for hardcoded URLs in bundle..."
    echo "---"
    docker exec logbook-frontend sh -c "grep -o 'http[s]*://[^\"]*' /usr/share/nginx/html/assets/*.js | head -10 || echo 'None found'"
    echo ""

    echo "4. Checking nginx configuration..."
    echo "---"
    docker exec logbook-frontend cat /etc/nginx/conf.d/default.conf | grep -A3 "location .*/api {"
    echo ""

    echo "5. Testing API proxy..."
    echo "---"
    docker exec logbook-frontend sh -c "wget -qO- http://localhost:80/api/v1/onboarding/status 2>&1 || echo 'Proxy failed'"
    echo ""

    echo -e "${BLUE}========================================${NC}"
    echo -e "${BLUE}Diagnosis Complete${NC}"
    echo -e "${BLUE}========================================${NC}"
    echo ""
    echo "If you see malformed URLs above, rebuild the frontend:"
    echo "  $0 --rebuild-frontend"
    echo ""
    exit 0
}

# ==================================================
# Frontend Rebuild Mode
# ==================================================
rebuild_frontend() {
    echo -e "${BLUE}========================================${NC}"
    echo -e "${BLUE}Logbook Frontend Rebuild${NC}"
    echo -e "${BLUE}========================================${NC}"
    echo ""

    # The installed docker-compose.yml, not the template in unraid/: Compose
    # looks for .env and the build folders beside the file it is given.
    cd "$PROJECT_ROOT"

    echo -e "${YELLOW}Step 1: Building the frontend...${NC}"
    echo -e "  This will take 2-3 minutes. The site stays up until step 2."
    $COMPOSE build --no-cache frontend
    echo -e "${GREEN}Frontend built successfully${NC}"
    echo ""

    echo -e "${YELLOW}Step 2: Starting the new container...${NC}"
    $COMPOSE up -d
    echo -e "${GREEN}Containers started${NC}"
    echo ""

    echo -e "${YELLOW}Step 3: Waiting for the containers to start...${NC}"
    sleep 5
    echo -e "${GREEN}Ready${NC}"
    echo ""

    echo -e "${YELLOW}Step 4: Checking container status...${NC}"
    docker ps --filter "name=logbook" --format "table {{.Names}}\t{{.Status}}\t{{.Ports}}"
    echo ""

    echo -e "${BLUE}========================================${NC}"
    echo -e "${GREEN}Frontend rebuild complete!${NC}"
    echo -e "${BLUE}========================================${NC}"
    echo ""
    echo -e "${YELLOW}Next steps:${NC}"
    echo -e "  1. Run validation: $0 http://YOUR-UNRAID-IP:7880 http://YOUR-UNRAID-IP:7881"
    echo -e "  2. Clear your browser cache (Ctrl+Shift+Delete)"
    echo -e "  3. Access The Logbook: http://YOUR-UNRAID-IP:7880"
    echo -e "  4. Check browser console (F12) for errors"
    echo ""
    echo -e "If you see any errors, run:"
    echo -e "  docker logs logbook-frontend --tail 50"
    echo -e "  docker logs logbook-backend --tail 50"
    echo ""
    exit 0
}

# ==================================================
# Handle subcommand flags
# ==================================================
case "${1:-}" in
    --diagnose-frontend)
        diagnose_frontend
        ;;
    --rebuild-frontend)
        rebuild_frontend
        ;;
esac

# Default URLs (can be overridden)
FRONTEND_URL="${1:-http://localhost:7880}"
BACKEND_URL="${2:-http://localhost:7881}"

echo -e "${BLUE}========================================${NC}"
echo -e "${BLUE}The Logbook - Deployment Validation${NC}"
echo -e "${BLUE}========================================${NC}"
echo ""
echo -e "Frontend URL: ${YELLOW}$FRONTEND_URL${NC}"
echo -e "Backend URL:  ${YELLOW}$BACKEND_URL${NC}"
echo ""

# Counter for passed/failed tests
PASSED=0
FAILED=0
WARNINGS=0

# The tests below record a failure in FAILED and return 0: under set -e a
# non-zero return would end the script at the first failed check. The counters
# are assigned, not ((X++)), for the same reason: that is false when X is 0.

# Function to test endpoint
test_endpoint() {
    local name="$1"
    local url="$2"
    local expected_code="${3:-200}"

    echo -n "Testing $name... "

    response=$(curl -s -o /dev/null -w "%{http_code}" "$url" 2>&1 || echo "000")

    if [ "$response" = "$expected_code" ]; then
        echo -e "${GREEN}✓ PASS${NC} (HTTP $response)"
        PASSED=$((PASSED + 1))
        return 0
    else
        echo -e "${RED}✗ FAIL${NC} (Expected HTTP $expected_code, got $response)"
        FAILED=$((FAILED + 1))
        return 0
    fi
}

# Function to test JSON response
test_json_endpoint() {
    local name="$1"
    local url="$2"
    local key="$3"

    echo -n "Testing $name... "

    response=$(curl -s "$url" 2>&1)
    http_code=$(curl -s -o /dev/null -w "%{http_code}" "$url" 2>&1 || echo "000")

    if [ "$http_code" != "200" ]; then
        echo -e "${RED}✗ FAIL${NC} (HTTP $http_code)"
        FAILED=$((FAILED + 1))
        return 0
    fi

    if echo "$response" | grep -q "\"$key\""; then
        echo -e "${GREEN}✓ PASS${NC} (Contains \"$key\")"
        PASSED=$((PASSED + 1))
        return 0
    else
        echo -e "${RED}✗ FAIL${NC} (Missing \"$key\" in response)"
        echo -e "${YELLOW}Response: $response${NC}"
        FAILED=$((FAILED + 1))
        return 0
    fi
}

echo -e "${BLUE}========================================${NC}"
echo -e "${BLUE}1. Container Health Checks${NC}"
echo -e "${BLUE}========================================${NC}"

# Check if containers are running
echo -n "Checking Docker containers... "
CONTAINERS=$(docker ps --filter "name=logbook" --format "{{.Names}}" | wc -l)
if [ "$CONTAINERS" -ge 3 ]; then
    echo -e "${GREEN}✓ PASS${NC} ($CONTAINERS containers running)"
    PASSED=$((PASSED + 1))
else
    echo -e "${RED}✗ FAIL${NC} (Expected 4 containers: frontend, backend, db, redis. Found $CONTAINERS)"
    FAILED=$((FAILED + 1))
fi

# Check individual container status
for container in logbook-frontend logbook-backend logbook-db logbook-redis; do
    echo -n "Checking $container... "
    if docker ps --filter "name=$container" --filter "status=running" | grep -q "$container"; then
        health=$(docker inspect --format='{{.State.Health.Status}}' "$container" 2>/dev/null || echo "no-healthcheck")
        if [ "$health" = "healthy" ] || [ "$health" = "no-healthcheck" ]; then
            echo -e "${GREEN}✓ PASS${NC} (running, $health)"
            PASSED=$((PASSED + 1))
        else
            echo -e "${YELLOW}⚠ WARNING${NC} (running, but health: $health)"
            WARNINGS=$((WARNINGS + 1))
        fi
    else
        echo -e "${RED}✗ FAIL${NC} (not running)"
        FAILED=$((FAILED + 1))
    fi
done

echo ""
echo -e "${BLUE}========================================${NC}"
echo -e "${BLUE}2. Backend API Tests${NC}"
echo -e "${BLUE}========================================${NC}"

# Test backend endpoints
test_json_endpoint "Backend Health Check" "$BACKEND_URL/health" "status"
test_endpoint "Backend Onboarding Status" "$BACKEND_URL/api/v1/onboarding/status" "200"

echo ""
echo -e "${BLUE}========================================${NC}"
echo -e "${BLUE}3. Frontend Tests${NC}"
echo -e "${BLUE}========================================${NC}"

# Test frontend
test_endpoint "Frontend Root" "$FRONTEND_URL/" "200"
test_endpoint "Frontend Onboarding" "$FRONTEND_URL/onboarding" "200"

# Check if frontend can reach backend through proxy
echo -n "Testing Frontend → Backend Proxy... "
PROXY_TEST=$(curl -s -o /dev/null -w "%{http_code}" "$FRONTEND_URL/api/v1/onboarding/status" 2>&1 || echo "000")
if [ "$PROXY_TEST" = "200" ]; then
    echo -e "${GREEN}✓ PASS${NC} (Nginx proxy working)"
    PASSED=$((PASSED + 1))
else
    echo -e "${RED}✗ FAIL${NC} (Nginx proxy not working - got HTTP $PROXY_TEST)"
    echo -e "${YELLOW}This is the CRITICAL issue! Frontend cannot reach backend.${NC}"
    FAILED=$((FAILED + 1))
fi

echo ""
echo -e "${BLUE}========================================${NC}"
echo -e "${BLUE}4. Network Connectivity${NC}"
echo -e "${BLUE}========================================${NC}"

# /health reports only these two fields once startup is over. "ready" is false
# while the database is unreachable; "status" is "healthy" only when Redis
# answers too.
HEALTH=$(curl -s "$BACKEND_URL/health" 2>/dev/null || true)

echo -n "Testing Backend → Database... "
if echo "$HEALTH" | grep -Eq '"ready"[[:space:]]*:[[:space:]]*true'; then
    echo -e "${GREEN}✓ PASS${NC} (Backend ready, database connected)"
    PASSED=$((PASSED + 1))
else
    echo -e "${RED}✗ FAIL${NC} (Backend not ready: ${HEALTH:-no answer})"
    FAILED=$((FAILED + 1))
fi

echo -n "Testing Backend → Redis... "
if echo "$HEALTH" | grep -Eq '"status"[[:space:]]*:[[:space:]]*"healthy"'; then
    echo -e "${GREEN}✓ PASS${NC} (All services connected)"
    PASSED=$((PASSED + 1))
else
    echo -e "${RED}✗ FAIL${NC} (Health: ${HEALTH:-no answer})"
    FAILED=$((FAILED + 1))
fi

echo ""
echo -e "${BLUE}========================================${NC}"
echo -e "${BLUE}Validation Summary${NC}"
echo -e "${BLUE}========================================${NC}"
echo -e "Tests Passed:    ${GREEN}$PASSED${NC}"
echo -e "Tests Failed:    ${RED}$FAILED${NC}"
echo -e "Warnings:        ${YELLOW}$WARNINGS${NC}"
echo ""

if [ "$FAILED" -eq 0 ]; then
    echo -e "${GREEN}✓ ALL TESTS PASSED!${NC}"
    echo -e "${GREEN}Your Logbook instance is ready to use at: $FRONTEND_URL${NC}"
    echo ""
    exit 0
else
    echo -e "${RED}✗ VALIDATION FAILED${NC}"
    echo -e "${YELLOW}Please fix the issues above before using The Logbook.${NC}"
    echo ""
    echo -e "${BLUE}Common Fixes:${NC}"
    echo "1. If frontend cannot reach backend:"
    echo "   - Check docker-compose.yml frontend port mapping (should be :80 not :3000)"
    echo "   - Rebuild frontend: $0 --rebuild-frontend"
    echo "   - Restart: cd $PROJECT_ROOT && $COMPOSE up -d --force-recreate"
    echo ""
    echo "2. If database/redis connection fails:"
    echo "   - Check .env file has correct passwords"
    echo "   - Verify containers are on the same network: docker network ls"
    echo ""
    echo "3. For detailed logs:"
    echo "   - Backend: docker logs logbook-backend"
    echo "   - Frontend: docker logs logbook-frontend"
    echo ""
    exit 1
fi
