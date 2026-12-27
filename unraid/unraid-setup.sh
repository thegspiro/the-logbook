#!/bin/bash
# ============================================
# THE LOGBOOK - UNRAID AUTOMATIC SETUP SCRIPT
# ============================================
# This script automates the complete setup process for Unraid
#
# Usage:
#   curl -sSL https://raw.githubusercontent.com/thegspiro/the-logbook/main/unraid/unraid-setup.sh | bash
#
# Or manually:
#   cd /mnt/user/appdata
#   git clone https://github.com/thegspiro/the-logbook.git
#   cd the-logbook/unraid
#   chmod +x unraid-setup.sh
#   ./unraid-setup.sh
# ============================================

set -e  # Exit on error

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m' # No Color

# Configuration
INSTALL_DIR="/mnt/user/appdata/the-logbook"
BACKUP_DIR="/mnt/user/backups/the-logbook"
REPO_URL="https://github.com/thegspiro/the-logbook.git"
# Every container_name in unraid/docker-compose-*.yml.
CONTAINERS="logbook-frontend logbook-backend logbook-backup logbook-clamav logbook-db logbook-redis"

# ============================================
# Helper Functions
# ============================================

print_header() {
    echo ""
    echo -e "${BLUE}============================================${NC}"
    echo -e "${BLUE}$1${NC}"
    echo -e "${BLUE}============================================${NC}"
}

print_success() {
    echo -e "${GREEN}✓ $1${NC}"
}

print_warning() {
    echo -e "${YELLOW}⚠ $1${NC}"
}

print_error() {
    echo -e "${RED}✗ $1${NC}"
}

print_info() {
    echo -e "${BLUE}ℹ $1${NC}"
}

# The documented install is `curl ... | bash`, where bash reads this script
# from stdin. A bare `read` would then take its answer from the next line of
# the script itself instead of from the person at the keyboard, and the
# skipped line would never run. Answers are read from the terminal instead
# whenever stdin is not one; PROMPT_TTY is overridable so the tests can stand
# in for a terminal. Without any terminal (an unattended run) stdin is used,
# as before.
PROMPT_TTY="${PROMPT_TTY:-/dev/tty}"
ask() {
    local __var="$1" __prompt="$2" __reply=""
    if [ ! -t 0 ] && { : < "$PROMPT_TTY"; } 2>/dev/null; then
        read -r -p "$__prompt" __reply < "$PROMPT_TTY"
    else
        read -r -p "$__prompt" __reply
    fi
    printf -v "$__var" '%s' "$__reply"
}

# ============================================
# Pre-flight Checks
# ============================================

print_header "THE LOGBOOK - UNRAID SETUP"
echo "This script will set up The Logbook on your Unraid server"
echo ""

# Check if running as root
if [ "$EUID" -ne 0 ]; then
    print_error "Please run as root (use 'sudo' or log in as root)"
    exit 1
fi

# Detect Unraid IP
UNRAID_IP=$(hostname -I | awk '{print $1}')
print_info "Detected Unraid IP: $UNRAID_IP"

# Detect the compose command. Unraid's Compose Manager plugin provides
# Docker Compose v2 as the `docker compose` subcommand; older installs used
# the standalone `docker-compose` binary (EOL). Support whichever is present.
if docker compose version >/dev/null 2>&1; then
    COMPOSE="docker compose"
elif command -v docker-compose >/dev/null 2>&1; then
    COMPOSE="docker-compose"
else
    print_error "Neither 'docker compose' nor 'docker-compose' is available."
    print_error "Install the Docker Compose Manager plugin from Unraid Community Applications (Apps tab), then re-run this script."
    exit 1
fi
print_info "Using compose command: $COMPOSE"

# ============================================
# Installation Type
# ============================================

print_header "INSTALLATION OPTIONS"
echo "1) Fresh Installation (recommended)"
echo "2) Update Existing Installation"
echo "3) Clean Install (removes all data)"
echo "4) Uninstall / Remove Application"
echo ""
ask INSTALL_TYPE "Choose option [1-4]: "

# Runs before anything is stopped. The database can only be read with the
# passwords and encryption key in the .env it was created with, so writing a
# new .env beside an existing database would lock the department out of it.
check_install_choice() {
    case "$INSTALL_TYPE" in
        1|2|3|4) ;;
        *)
            print_error "'$INSTALL_TYPE' is not one of the options. Nothing was changed."
            exit 1
            ;;
    esac

    if [ -z "$(ls -A "$INSTALL_DIR/mysql" 2>/dev/null)" ]; then
        return 0
    fi
    if [ "$INSTALL_TYPE" = "1" ]; then
        print_error "$INSTALL_DIR already holds a Logbook database. Nothing was changed."
        print_error "Run this script again and choose option 2 to keep using it, or option 3"
        print_error "to move it aside and start with an empty department."
        exit 1
    fi
    if [ "$INSTALL_TYPE" = "2" ] && [ ! -f "$INSTALL_DIR/.env" ]; then
        print_error "$INSTALL_DIR holds a database but its .env file is missing. Nothing was changed."
        print_error "The passwords and encryption key in that file are the only way to read the"
        print_error "data. Put it back (backups are in $BACKUP_DIR), then run this script again."
        exit 1
    fi
}

# ============================================
# Clean Up Existing Containers
# ============================================

cleanup_containers() {
    print_header "CLEANING UP EXISTING CONTAINERS"

    # Stop and remove containers
    if docker ps -a | grep -q "logbook"; then
        print_info "Stopping existing containers..."
        # shellcheck disable=SC2086  # one argument per container
        docker stop $CONTAINERS 2>/dev/null || true

        print_info "Removing existing containers..."
        # shellcheck disable=SC2086
        docker rm -f $CONTAINERS 2>/dev/null || true

        print_success "Existing containers removed"
    else
        print_info "No existing containers found"
    fi

    # Remove old images if clean install
    if [ "$INSTALL_TYPE" == "3" ]; then
        print_info "Removing old images..."
        docker rmi the-logbook-frontend:local 2>/dev/null || true
        docker rmi the-logbook-backend:local 2>/dev/null || true
    fi

    # Remove network if exists
    if docker network ls | grep -q "the-logbook_logbook-internal"; then
        print_info "Removing existing network..."
        docker network rm the-logbook_logbook-internal 2>/dev/null || true
    fi
}

# ============================================
# Backup Existing Data
# ============================================

# Copy the database, stored files and .env into the new folder $1. Returns
# non-zero if any part could not be copied, so a caller never replaces or
# deletes data on the strength of a copy that is not there. -H follows a folder
# that is itself a symlink (uploads kept on another disk), which would
# otherwise be copied as a link.
copy_install_data() {
    local dest="$1" item
    mkdir -p "$dest" || return 1
    # The .env in it holds the key that unlocks the data beside it.
    chmod 700 "$dest" || return 1
    for item in mysql data uploads .env; do
        [ -e "$INSTALL_DIR/$item" ] || continue
        cp -RH --preserve=mode,timestamps "$INSTALL_DIR/$item" "$dest/$item" || return 1
    done
}

backup_existing_data() {
    if [ "$INSTALL_TYPE" == "2" ] || [ "$INSTALL_TYPE" == "3" ]; then
        if [ -d "$INSTALL_DIR" ]; then
            print_header "BACKING UP EXISTING DATA"

            BACKUP_PATH="${BACKUP_DIR}/backup_$(date +%Y%m%d_%H%M%S)"
            print_info "Creating backup at: $BACKUP_PATH"

            if ! copy_install_data "$BACKUP_PATH"; then
                print_error "The backup could not be completed (see the message above; a full disk is"
                print_error "the usual cause). Nothing was updated, and your data is untouched."
                print_error "Delete the partial copy in $BACKUP_PATH, then run this script again."
                print_error "To restart the version you had, run: cd $INSTALL_DIR && $COMPOSE up -d"
                exit 1
            fi

            print_success "Backup created: $BACKUP_PATH"
        fi
    fi
}

# ============================================
# Clone or Update Repository
# ============================================

setup_repository() {
    print_header "SETTING UP REPOSITORY"

    if [ "$INSTALL_TYPE" == "3" ]; then
        # Clean install - remove everything
        if [ -d "$INSTALL_DIR" ]; then
            print_warning "Removing existing installation..."
            mv "$INSTALL_DIR" "${INSTALL_DIR}.old.$(date +%Y%m%d_%H%M%S)"
        fi
    fi

    if [ ! -d "$INSTALL_DIR" ]; then
        # Directory doesn't exist - clone fresh
        print_info "Cloning repository..."
        mkdir -p "$(dirname "$INSTALL_DIR")"
        git clone "$REPO_URL" "$INSTALL_DIR"
        print_success "Repository cloned"
    elif [ -d "$INSTALL_DIR/.git" ]; then
        # Directory exists and is a git repo - update it
        print_info "Updating existing repository..."
        cd "$INSTALL_DIR"
        # setup_docker_compose copies the tracked Unraid template over the
        # tracked docker-compose.yml, so every earlier install leaves that file
        # modified and `git pull` would refuse to overwrite it. A copy that
        # still matches the template is our own artifact (and is copied again
        # after the pull), so restore it; anything else is left for the
        # operator, and the pull below reports it.
        if [ -f unraid/docker-compose-unraid.yml ] \
            && ! git diff --quiet -- docker-compose.yml 2>/dev/null \
            && cmp -s docker-compose.yml unraid/docker-compose-unraid.yml; then
            git checkout -- docker-compose.yml
        fi
        git fetch origin
        # Continuing on a failed pull would rebuild the old code and report it
        # as updated, after cleanup_containers has already stopped the app.
        if ! git pull origin main && ! git pull origin master; then
            print_error "Could not update the repository in $INSTALL_DIR from git."
            print_error "Nothing was rebuilt. Run 'git status' there to see what is in the way"
            print_error "(usually local changes to a tracked file), fix it, and run this script again."
            print_error "To restart the version you had, run: cd $INSTALL_DIR && $COMPOSE up -d"
            exit 1
        fi
        print_success "Repository updated"
    else
        # Directory exists but is NOT a git repo - back it up and clone fresh
        print_warning "Directory exists but is not a git repository"
        print_info "Backing up existing directory..."
        mv "$INSTALL_DIR" "${INSTALL_DIR}.old.$(date +%Y%m%d_%H%M%S)"
        print_info "Cloning repository..."
        mkdir -p "$(dirname "$INSTALL_DIR")"
        git clone "$REPO_URL" "$INSTALL_DIR"
        print_success "Repository cloned (previous directory backed up)"
    fi
}

# ============================================
# Create Directory Structure
# ============================================

create_directories() {
    print_header "CREATING DIRECTORY STRUCTURE"

    mkdir -p "$INSTALL_DIR/mysql"
    mkdir -p "$INSTALL_DIR/redis"
    mkdir -p "$INSTALL_DIR/data"
    mkdir -p "$INSTALL_DIR/uploads"
    mkdir -p "$INSTALL_DIR/logs"
    mkdir -p "$BACKUP_DIR"

    # Unraid's nobody:users. MySQL and Redis take ownership of their own
    # folders as they start, and the backup sidecar runs as root.
    chown -R 99:100 "$INSTALL_DIR/mysql"
    chown -R 99:100 "$INSTALL_DIR/redis"
    chown -R 99:100 "$BACKUP_DIR"

    # The backend runs as uid 1000 (backend/Dockerfile), not as Unraid's 99,
    # and writes uploads, log files and the audit archives here; owned by 99
    # they are read-only to it. These three sit in the install folder, which
    # only root writes, so a symlink in place of one is the operator's (uploads
    # on another disk) and is followed: the trailing slash makes chown act on
    # its target. -h keeps chown from following links further down, which
    # the backend could have made. unraid/update.sh's give_backend_folders
    # applies the same ownership to an install set up before this.
    chown -hR 1000:1000 "$INSTALL_DIR/data/"
    chown -hR 1000:1000 "$INSTALL_DIR/uploads/"
    chown -hR 1000:1000 "$INSTALL_DIR/logs/"

    # The backend exports purged audit rows here before deleting them, and
    # only it should read them. Created after the chown of data/ above, so it
    # is given to the backend on its own.
    #
    # data/ belongs to the backend, so whatever runs as it can put a symlink
    # where this folder goes. Refuse one rather than let root's chown and
    # chmod follow it out of the install.
    archive_dir="$INSTALL_DIR/data/audit_archives"
    if [ -L "$archive_dir" ]; then
        print_error "$archive_dir is a symbolic link; remove it and run setup again"
        exit 1
    fi
    mkdir -p "$archive_dir"
    if ! data_real="$(CDPATH='' cd -P -- "$INSTALL_DIR/data" && pwd -P)"; then
        print_error "Could not resolve $INSTALL_DIR/data; check that it is a folder and run setup again"
        exit 1
    fi
    # The check above can be raced: the folder can be swapped for a link
    # before chmod, which follows links. So change it from inside: cd -P lands
    # in the real folder, its resolved path must be data/audit_archives, and
    # "." is that folder whatever the path points to afterwards.
    if ! (CDPATH='' cd -P -- "$archive_dir" \
        && [ "$(pwd -P)" = "$data_real/audit_archives" ] \
        && chown -hR 1000:1000 . && chmod 700 .); then
        print_error "Could not secure $archive_dir; check that it is a folder and run setup again"
        exit 1
    fi

    print_success "Directories created with correct permissions"
}

# ============================================
# Generate .env File
# ============================================

# Production credentials must never be submitted over the plain-HTTP port
# exposed by the bundled nginx container.  Require the public URL of an
# HTTPS reverse proxy instead of silently turning the startup safety check
# into a no-op.  HTTPS_ORIGIN may be supplied by unattended installers.
prompt_https_origin() {
    while :; do
        if [ -z "${HTTPS_ORIGIN:-}" ]; then
            ask HTTPS_ORIGIN "Public HTTPS URL (for example, https://logbook.example.com): "
        fi
        case "$HTTPS_ORIGIN" in
            https://?*)
                # It also becomes FRONTEND_URL, and the backend refuses to
                # start in production when that points at this machine.
                if [[ "$HTTPS_ORIGIN" != *[[:space:]]* ]] \
                    && ! frontend_url_is_loopback "$HTTPS_ORIGIN"; then
                    return 0
                fi
                ;;
        esac
        print_error "A valid https:// URL that members can reach is required (not localhost or"
        print_error "127.0.0.1). Configure an HTTPS reverse proxy before continuing."
        HTTPS_ORIGIN=""
    done
}

# Mirrors the backend's startup check (_is_loopback_url in
# backend/app/core/config.py): a host only this machine can reach, or none at
# all. Kept in sync by hand because this script runs before the backend image
# exists.
frontend_url_is_loopback() {
    local host="${1#*://}"
    host="${host%%/*}"
    host="${host##*@}"
    case "$host" in
        \[*\]*) host="${host%%]*}]" ;;
        *) host="${host%%:*}" ;;
    esac
    host=$(printf '%s' "$host" | tr '[:upper:]' '[:lower:]')
    case "$host" in
        ""|localhost|*.localhost|127.*|0.0.0.0|"[::1]"|"[::]") return 0 ;;
    esac
    return 1
}

# Every link the app emails is built from FRONTEND_URL, so it must name the
# address members use. Written only when absent or still pointing at this
# machine (and, when replace_http is "yes", when it is plain http:// during an
# HTTPS migration) — an operator's own public value is never rewritten. The
# line is replaced by filtering rather than with sed, whose replacement text
# would misread a "|" or "&" in the URL.
ensure_frontend_url() {
    local origin="$1" replace_http="${2:-no}" current tmp
    # ALLOWED_ORIGINS may be missing, or in the older JSON-array form, on a
    # preserved .env; writing either would replace localhost with garbage.
    case "$origin" in
        http://?*|https://?*) ;;
        *)
            print_warning "Could not derive FRONTEND_URL from ALLOWED_ORIGINS — set it in .env"
            print_warning "to the address members use, or links in outgoing email will not open."
            return 0
            ;;
    esac
    case "$origin" in
        *[[:space:]\"\'\$\`\\#,]*)
            print_warning "Could not derive FRONTEND_URL from ALLOWED_ORIGINS — set it in .env."
            return 0
            ;;
    esac
    current=$(sed -n 's/^[[:space:]]*FRONTEND_URL=//p' "$ENV_FILE" | tail -n 1)
    if [ -n "$current" ] && ! frontend_url_is_loopback "$current"; then
        case "$current" in
            http://*) [ "$replace_http" = "yes" ] || return 0 ;;
            *) return 0 ;;
        esac
    fi
    tmp=$(mktemp)
    grep -vE '^[[:space:]]*FRONTEND_URL=' "$ENV_FILE" > "$tmp" || true
    printf 'FRONTEND_URL=%s\n' "$origin" >> "$tmp"
    cat "$tmp" > "$ENV_FILE"
    rm -f "$tmp"
    print_success "Set FRONTEND_URL=${origin} (links in outgoing email)"
}

# ensure_frontend_url cannot always derive an address (no usable
# ALLOWED_ORIGINS, or an insecure http://localhost one kept on purpose). The
# backend refuses to start in production with a loopback FRONTEND_URL, so stop
# the update here with the fix rather than after the containers restart into
# a boot loop.
require_public_frontend_url() {
    local current
    current=$(sed -n 's/^[[:space:]]*FRONTEND_URL=//p' "$ENV_FILE" | tail -n 1)
    if ! frontend_url_is_loopback "$current"; then
        return 0
    fi
    print_error "FRONTEND_URL in $ENV_FILE is '${current}', which points at this machine."
    print_error "The backend refuses to start in production with it, because every link"
    print_error "in outgoing email is built from it. Set FRONTEND_URL to the address"
    print_error "members use (for example https://logbook.example.com) and re-run."
    exit 1
}

# The update path (option 2) keeps the existing .env — but the installs that
# most need the HTTPS migration are exactly the pre-existing plain-HTTP
# configs, so validate rather than silently keeping a plaintext posture the
# summary then claims is HTTPS-protected.
validate_existing_env() {
    print_info ".env file already exists, validating its security posture..."

    local origins insecure=0
    origins=$(sed -n 's/^ALLOWED_ORIGINS=//p' "$ENV_FILE" | tail -n 1)
    case "$origins" in
        *http://*) insecure=1 ;;
    esac
    if grep -qE '^[[:space:]]*COOKIE_SECURE=[Ff][Aa][Ll][Ss][Ee]' "$ENV_FILE"; then
        insecure=1
    fi

    if [ "$insecure" -eq 0 ]; then
        print_success "Existing .env uses an HTTPS origin — keeping configuration"
        ensure_frontend_url "${origins%%,*}"
        return
    fi

    print_warning "Existing .env allows plain-HTTP access (http:// origin and/or Secure"
    print_warning "cookies disabled). Credentials submitted over HTTP are readable by"
    print_warning "anyone on the network path."

    if [ "${ALLOW_INSECURE_HTTP:-no}" = "yes" ]; then
        print_warning "ALLOW_INSECURE_HTTP=yes acknowledged — KEEPING the plaintext"
        print_warning "configuration. Front the app with an HTTPS reverse proxy as soon"
        print_warning "as possible."
        ensure_frontend_url "${origins%%,*}"
        return
    fi

    print_info "Enter the public HTTPS URL to migrate this install to HTTPS."
    print_info "(To keep the insecure config, re-run with ALLOW_INSECURE_HTTP=yes.)"
    prompt_https_origin

    sed -i "s|^ALLOWED_ORIGINS=.*|ALLOWED_ORIGINS=${HTTPS_ORIGIN}|" "$ENV_FILE"
    if grep -qE '^[[:space:]]*SECURITY_ENFORCE_HTTPS=' "$ENV_FILE"; then
        sed -i "s|^[[:space:]]*SECURITY_ENFORCE_HTTPS=.*|SECURITY_ENFORCE_HTTPS=true|" "$ENV_FILE"
    else
        printf '\nSECURITY_ENFORCE_HTTPS=true\n' >> "$ENV_FILE"
    fi
    # Drop any explicit Secure-cookie opt-out so auth cookies are Secure again.
    sed -i -E '/^[[:space:]]*COOKIE_SECURE=/d' "$ENV_FILE"
    ensure_frontend_url "$HTTPS_ORIGIN" yes
    print_success "Migrated .env to HTTPS origin: ${HTTPS_ORIGIN}"
    print_info "Other settings (secrets, passwords, ports) were left untouched."
}

generate_env() {
    print_header "CONFIGURING ENVIRONMENT"

    ENV_FILE="$INSTALL_DIR/.env"

    # Check if .env already exists
    if [ -f "$ENV_FILE" ] && [ "$INSTALL_TYPE" == "2" ]; then
        validate_existing_env
        require_public_frontend_url
        return
    fi

    print_info "Generating new .env file..."

    prompt_https_origin

    # An uninstall leaves the old .env behind. Its key is what opens the
    # backups made with it, so keep it. .gitignore names this pattern.
    if [ -f "$ENV_FILE" ]; then
        old_env="$ENV_FILE.old.$(date +%Y%m%d_%H%M%S)"
        mv "$ENV_FILE" "$old_env"
        chmod 600 "$old_env"
        print_info "The previous settings and encryption key are kept in $old_env"
    fi

    # Generate secrets
    SECRET_KEY=$(openssl rand -hex 32)
    ENCRYPTION_KEY=$(openssl rand -hex 32)
    ENCRYPTION_SALT=$(openssl rand -hex 16)
    MYSQL_ROOT_PASSWORD=$(openssl rand -base64 32 | tr -d "=+/" | cut -c1-25)
    DB_PASSWORD=$(openssl rand -base64 32 | tr -d "=+/" | cut -c1-25)
    REDIS_PASSWORD=$(openssl rand -base64 32 | tr -d "=+/" | cut -c1-25)

    # Create .env file from template
    cat > "$ENV_FILE" << EOF
# ============================================
# THE LOGBOOK - UNRAID ENVIRONMENT
# Auto-generated on $(date)
# ============================================

# Application Secrets (auto-generated)
SECRET_KEY=$SECRET_KEY
ENCRYPTION_KEY=$ENCRYPTION_KEY
ENCRYPTION_SALT=$ENCRYPTION_SALT

# Database Passwords (auto-generated)
MYSQL_ROOT_PASSWORD=$MYSQL_ROOT_PASSWORD
DB_PASSWORD=$DB_PASSWORD
REDIS_PASSWORD=$REDIS_PASSWORD

# Database Configuration
DB_NAME=the_logbook
DB_USER=logbook_user

# Network Configuration
ALLOWED_ORIGINS=${HTTPS_ORIGIN}
# Every link in outgoing email (password resets, ballots, reminders) is built
# from this, so it is the same public HTTPS origin members use.
FRONTEND_URL=${HTTPS_ORIGIN}

# Application Settings
APP_NAME=The Logbook
VERSION=1.0.0
ENVIRONMENT=production
DEBUG=false

# ---- Security posture -----------------------------------------------------
# Requests must arrive through the HTTPS reverse proxy named above.
SECURITY_ENFORCE_HTTPS=true

# Transport TLS to data services — EXPLICIT OPT-OUT. The bundled MySQL and
# Redis containers speak PLAINTEXT on the compose-internal Docker network and
# do not terminate TLS. The backend defaults SECURITY_REQUIRE_TLS to true in
# production and REFUSES TO START without DB_SSL/REDIS_SSL, so this explicit
# false keeps the bundled Unraid stack bootable. If you move MySQL/Redis
# off-host (or add TLS termination), set DB_SSL=true + DB_SSL_CA and
# REDIS_SSL=true + REDIS_SSL_CA, then flip SECURITY_REQUIRE_TLS=true.
SECURITY_REQUIRE_TLS=false
DB_SSL=false
REDIS_SSL=false

# Ports
FRONTEND_PORT=7880
BACKEND_PORT=7881
PUBLIC_SITE_PORT=7882

# Timezone
TZ=America/New_York

# Unraid User/Group IDs
PUID=99
PGID=100

# Email Configuration (disabled by default)
EMAIL_ENABLED=false

# Backup Configuration (consumed by the backup sidecar service)
BACKUP_TIME=02:00
BACKUP_RETENTION_DAYS=30
BACKUP_RETENTION_MONTHS=12
VERIFY_EVERY_N_BACKUPS=7

# Modules are enabled per organization at runtime (organization settings →
# enabled_modules); there are no MODULE_*_ENABLED deployment flags.

# Monitoring & Logging
# API docs OFF by default — production blocks startup if enabled; enable only
# on a trusted network.
ENABLE_DOCS=false
LOG_LEVEL=INFO
SENTRY_ENABLED=false
EOF

    chmod 600 "$ENV_FILE"
    print_success ".env file created with secure auto-generated secrets"
}

# ============================================
# Copy Docker Compose File
# ============================================

setup_docker_compose() {
    print_header "SETTING UP DOCKER COMPOSE"

    cd "$INSTALL_DIR"

    # Copy Unraid-specific docker-compose file
    if [ -f "unraid/docker-compose-unraid.yml" ]; then
        cp unraid/docker-compose-unraid.yml docker-compose.yml
        print_success "Docker Compose file configured"
    else
        print_error "Docker Compose template not found"
        exit 1
    fi
}

# ============================================
# Build and Start Services
# ============================================

start_services() {
    print_header "BUILDING AND STARTING SERVICES"

    cd "$INSTALL_DIR"

    print_info "This may take 5-10 minutes for first-time build..."

    # Pull base images first
    print_info "Pulling base images..."
    docker pull mysql:8.0
    docker pull redis:7-alpine

    # Build and start
    print_info "Building application containers..."
    $COMPOSE build --no-cache

    print_info "Starting services..."
    $COMPOSE up -d

    print_success "Services started!"
}

# ============================================
# Verify Deployment
# ============================================

# Asks docker for the state rather than searching `docker ps` text, which
# prints the name after the status.
report_container() {
    if [ -n "$(docker ps -q --filter "status=running" --filter "name=^$1\$" 2>/dev/null)" ]; then
        print_success "$2 container is running"
    else
        print_warning "$2 container may not be running correctly"
    fi
}

verify_deployment() {
    print_header "VERIFYING DEPLOYMENT"

    cd "$INSTALL_DIR"

    # Wait for services to start
    print_info "Waiting for services to initialize (30 seconds)..."
    sleep 30

    # Check container status
    print_info "Checking container status..."
    $COMPOSE ps

    # Check if containers are healthy
    report_container logbook-frontend Frontend
    report_container logbook-backend Backend
    report_container logbook-db Database
    report_container logbook-redis Redis
    report_container logbook-backup Backup
    report_container logbook-clamav "Malware scanner"

    # Test connectivity
    print_info "Testing application connectivity..."
    sleep 10

    # Local container probes only prove the containers answer on the host —
    # they say nothing about the HTTPS origin users must actually log in
    # through, so label them as such and probe the real origin separately.
    FRONTEND_PORT_CFG=$(sed -n 's/^FRONTEND_PORT=//p' "$INSTALL_DIR/.env" | tail -n 1)
    BACKEND_PORT_CFG=$(sed -n 's/^BACKEND_PORT=//p' "$INSTALL_DIR/.env" | tail -n 1)
    FRONTEND_PORT_CFG=${FRONTEND_PORT_CFG:-7880}
    BACKEND_PORT_CFG=${BACKEND_PORT_CFG:-7881}

    if curl -s -o /dev/null -w "%{http_code}" "http://localhost:${FRONTEND_PORT_CFG}" | grep -q "200\|301\|302"; then
        print_success "Frontend container responds locally (port ${FRONTEND_PORT_CFG})"
    else
        print_warning "Frontend container may not be running correctly"
    fi

    if curl -s "http://localhost:${BACKEND_PORT_CFG}/health" | grep -q "ok\|healthy"; then
        print_success "Backend container is healthy (port ${BACKEND_PORT_CFG})"
    else
        print_warning "Backend may not be healthy yet"
    fi

    # Probe the origin users will actually use (first ALLOWED_ORIGINS entry).
    PUBLIC_ORIGIN=$(sed -n 's/^ALLOWED_ORIGINS=//p' "$INSTALL_DIR/.env" | tail -n 1 | cut -d, -f1)
    if [ -n "$PUBLIC_ORIGIN" ]; then
        ORIGIN_CODE=$(curl -s -o /dev/null -w "%{http_code}" --max-time 15 "$PUBLIC_ORIGIN" 2>/dev/null || echo "000")
        if echo "$ORIGIN_CODE" | grep -qE "^(200|301|302)$"; then
            print_success "Configured origin is reachable: $PUBLIC_ORIGIN"
        else
            print_warning "Configured origin is NOT reachable yet: $PUBLIC_ORIGIN (HTTP $ORIGIN_CODE)"
            print_warning "The containers run, but until your HTTPS reverse proxy serves this"
            print_warning "URL, users cannot log in. See docs/deployment/unraid.md"
            print_warning "(HTTPS with Reverse Proxy)."
        fi
    fi
}

# ============================================
# Display Summary
# ============================================

display_summary() {
    PUBLIC_ORIGIN=$(sed -n 's/^ALLOWED_ORIGINS=//p' "$INSTALL_DIR/.env" | head -n 1)
    BACKEND_PORT_CFG=$(sed -n 's/^BACKEND_PORT=//p' "$INSTALL_DIR/.env" | tail -n 1)
    print_header "INSTALLATION COMPLETE!"

    echo ""
    echo -e "${GREEN}The Logbook has been successfully installed!${NC}"
    echo ""
    echo -e "${BLUE}Access Information:${NC}"
    echo -e "  Frontend:  ${GREEN}${PUBLIC_ORIGIN}${NC}"
    echo -e "  Backend:   ${GREEN}http://${UNRAID_IP}:${BACKEND_PORT_CFG:-7881}/health${NC}"
    echo "  (API docs are disabled in production; enabling them blocks startup)"
    echo ""
    echo -e "${BLUE}Useful Commands:${NC}"
    echo "  View logs:       cd $INSTALL_DIR && $COMPOSE logs -f"
    echo "  Restart:         cd $INSTALL_DIR && $COMPOSE restart"
    echo "  Stop:            cd $INSTALL_DIR && $COMPOSE down"
    echo "  Start:           cd $INSTALL_DIR && $COMPOSE up -d"
    echo "  Rebuild:         cd $INSTALL_DIR && $COMPOSE build --no-cache && $COMPOSE up -d"
    echo ""
    echo -e "${BLUE}Configuration:${NC}"
    echo "  Install Dir:     $INSTALL_DIR"
    echo "  Backup Dir:      $BACKUP_DIR"
    echo "  Config File:     $INSTALL_DIR/.env"
    echo ""
    echo -e "${YELLOW}Next Steps:${NC}"
    echo "  1. Open ${PUBLIC_ORIGIN} in your browser"
    echo "  2. Complete the onboarding wizard"
    echo "  3. Configure your organization settings"
    echo ""
    echo -e "${YELLOW}⚠ ENCRYPTION KEY — do this now:${NC}"
    echo "  Every stored file and sensitive field is encrypted with ENCRYPTION_KEY and"
    echo "  ENCRYPTION_SALT in $INSTALL_DIR/.env. Copy both to a password manager or a"
    echo "  sealed record, somewhere other than this server and the backups in"
    echo "  $BACKUP_DIR. Lose them and no backup can be read; keep them with the"
    echo "  backups and anyone holding a backup can read it. Setup asks you to"
    echo "  confirm this. See docs/BACKUP.md."
    echo ""
    echo -e "${YELLOW}⚠ SECURITY:${NC}"
    echo "  Onboarding and login must use the HTTPS URL above. Do not expose or"
    echo "  use the plain-HTTP ports for browser access."
    echo "  Guide: docs/deployment/unraid.md (HTTPS with Reverse Proxy)"
    echo ""
    echo -e "${BLUE}Support:${NC}"
    echo "  Documentation:   $INSTALL_DIR/README.md"
    echo "  GitHub:          https://github.com/thegspiro/the-logbook"
    echo ""
}

# ============================================
# Uninstall / Remove Application
# ============================================

uninstall_application() {
    print_header "UNINSTALL THE LOGBOOK"

    echo -e "${YELLOW}This will stop and remove all The Logbook containers and networks.${NC}"
    echo ""
    echo "1) Remove containers only (keep data for reinstall)"
    echo "2) Remove everything (containers, images, and all data)"
    echo ""
    ask UNINSTALL_TYPE "Choose option [1-2]: "
    case "$UNINSTALL_TYPE" in
        1|2) ;;
        *)
            print_error "'$UNINSTALL_TYPE' is not one of the options. Nothing was removed."
            exit 1
            ;;
    esac

    # Stop and remove containers via compose if available
    if [ -f "$INSTALL_DIR/docker-compose.yml" ]; then
        print_info "Stopping all services via compose..."
        cd "$INSTALL_DIR"
        $COMPOSE down --remove-orphans 2>/dev/null || true
        print_success "Docker Compose stack stopped and removed"
    fi

    # Force-remove any remaining containers by name
    print_info "Removing any remaining containers..."
    # shellcheck disable=SC2086  # one argument per container
    docker stop $CONTAINERS 2>/dev/null || true
    # shellcheck disable=SC2086
    docker rm -f $CONTAINERS 2>/dev/null || true

    # Remove the docker network
    for net in $(docker network ls --filter "name=logbook" -q 2>/dev/null); do
        docker network rm "$net" 2>/dev/null || true
    done
    print_success "Containers and networks removed"

    if [ "$UNINSTALL_TYPE" == "2" ]; then
        # Create a final backup before deleting data
        print_info "Creating final backup before removal..."
        BACKUP_PATH="${BACKUP_DIR}/backup_final_$(date +%Y%m%d_%H%M%S)"
        if ! copy_install_data "$BACKUP_PATH"; then
            print_error "The final backup could not be completed (see the message above), so no data"
            print_error "was deleted. It is still in $INSTALL_DIR. Free some space, delete the"
            print_error "partial copy in $BACKUP_PATH, and run this script again."
            exit 1
        fi
        print_success "Final backup saved to: $BACKUP_PATH"

        # Remove images
        print_info "Removing Docker images..."
        docker rmi the-logbook-frontend:local 2>/dev/null || true
        docker rmi the-logbook-backend:local 2>/dev/null || true
        print_success "Images removed"

        # Remove data directories
        print_warning "Removing application data..."
        rm -rf "$INSTALL_DIR/mysql"
        rm -rf "$INSTALL_DIR/redis"
        rm -rf "$INSTALL_DIR/data"
        rm -rf "$INSTALL_DIR/uploads"
        rm -rf "$INSTALL_DIR/logs"
        print_success "Application data removed"
    fi

    echo ""
    print_success "The Logbook has been uninstalled."
    if [ "$UNINSTALL_TYPE" == "1" ]; then
        echo -e "  Your data is preserved in: ${BLUE}$INSTALL_DIR${NC}"
        echo "  You can reinstall at any time: run this script again and choose option 2."
    else
        echo -e "  A final backup was saved to: ${BLUE}$BACKUP_PATH${NC}"
        echo "  Your settings and encryption key are still in $INSTALL_DIR/.env."
    fi
    echo ""
}

# ============================================
# Main Execution
# ============================================

main() {
    check_install_choice

    # Handle uninstall separately
    if [ "$INSTALL_TYPE" == "4" ]; then
        uninstall_application
        exit 0
    fi

    # Run setup steps
    cleanup_containers
    backup_existing_data
    setup_repository
    create_directories
    generate_env
    setup_docker_compose
    start_services
    verify_deployment
    display_summary
}

# Execute main function
main
