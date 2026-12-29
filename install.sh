#!/bin/bash

# ============================================
# THE LOGBOOK - AUTOMATED INSTALLATION SCRIPT
# ============================================
# This script automates the installation of The Logbook platform
# on Ubuntu/Debian servers and can also set up Docker-based deployment.
#
# Usage:
#   ./install.sh                 # Interactive installation
#   ./install.sh --docker        # Docker-based installation
#   ./install.sh --traditional   # Traditional server installation
#   ./install.sh --docker --public-url https://logbook.example.org
#                                # Address used in emailed links
#   ./install.sh --help          # Show help
#
# Requirements:
#   - Ubuntu 20.04+ or Debian 11+ (--traditional also needs Python 3.13+,
#     which Debian 13 / Ubuntu 25.04+ ship, and Node.js 22.22.1+ with npm 10+;
#     install what the release does not have first)
#   - Sudo privileges
#   - Internet connection
# ============================================

set -e  # Exit on error

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m' # No Color

# Script directory
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# The address members open the site at. Every link the app emails is built
# from it (FRONTEND_URL). Also asked for interactively when the installer has a
# terminal. The variable is prefixed because a bare PUBLIC_URL is already used
# by other tooling (Create React App among them).
PUBLIC_URL="${LOGBOOK_PUBLIC_URL:-}"

# One install per department (docs/DEPARTMENT_INSTALLS.md): a short name for
# the department, which names its containers, volumes and network, and the
# loopback port its frontend listens on for the host's nginx. The public
# website takes the next port up.
DEPARTMENT="${LOGBOOK_DEPARTMENT:-}"
DEPARTMENT_PORT="${LOGBOOK_PORT:-}"

# ============================================
# Helper Functions
# ============================================

print_header() {
    echo -e "\n${BLUE}========================================${NC}"
    echo -e "${BLUE}$1${NC}"
    echo -e "${BLUE}========================================${NC}\n"
}

print_success() {
    echo -e "${GREEN}✓ $1${NC}"
}

print_error() {
    echo -e "${RED}✗ $1${NC}"
}

print_warning() {
    echo -e "${YELLOW}⚠ $1${NC}"
}

print_info() {
    echo -e "${BLUE}ℹ $1${NC}"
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

# The value lands verbatim in .env, where Docker Compose interpolates `$` and
# treats `#` as a comment, so anything beyond a plain URL is refused rather
# than written into a file that would then mean something else.
validate_public_url() {
    local url="$1"
    case "$url" in
        http://?*|https://?*) ;;
        *)
            print_error "The public URL must start with http:// or https:// (got: $url)"
            return 1
            ;;
    esac
    case "$url" in
        *[[:space:]\"\'\$\`\\#]*)
            print_error "The public URL must not contain spaces, quotes, \$, backticks, backslashes or #"
            return 1
            ;;
    esac
    if frontend_url_is_loopback "$url"; then
        print_error "$url points at this machine. The backend refuses to start in production"
        print_error "with it, because emailed links would not open anywhere else."
        return 1
    fi
    return 0
}

# Whether $1 is an existing .env whose FRONTEND_URL is already public.
env_has_public_frontend_url() {
    local current
    [[ -f "$1" ]] || return 1
    current=$(sed -n 's/^[[:space:]]*FRONTEND_URL=//p' "$1" | tail -n 1)
    ! frontend_url_is_loopback "$current"
}

# Both deployment paths write ENVIRONMENT=production, where the backend refuses
# to start while FRONTEND_URL points at this machine. Without a terminal to
# ask from, a missing address is refused before anything is installed rather
# than after a full install that can never boot.
require_public_url() {
    if [[ -n "$PUBLIC_URL" || -t 0 ]] || env_has_public_frontend_url "$SCRIPT_DIR/.env"; then
        return 0
    fi
    print_error "A public URL is required: the address members open the site at."
    print_error "Every link in outgoing email is built from it, and the backend refuses"
    print_error "to start in production without one. Re-run with"
    print_error "  --public-url https://logbook.example.org   (or set LOGBOOK_PUBLIC_URL)"
    return 1
}

# Asked only when nobody supplied one and there is a terminal to answer from.
# There is no "set it later": production will not start until it is set.
prompt_public_url() {
    local answer
    if [[ -n "$PUBLIC_URL" || ! -t 0 ]]; then
        return 0
    fi
    while :; do
        read -r -p "Public URL members will use (e.g. https://logbook.example.org): " answer
        answer="${answer%/}"
        if [[ -z "$answer" ]]; then
            print_error "A public URL is required; the backend will not start without one."
            continue
        fi
        if validate_public_url "$answer"; then
            PUBLIC_URL="$answer"
            return 0
        fi
    done
}

# Replaces the line by filtering rather than with sed, whose replacement text
# would misread a "|" or "&" in the URL.
write_frontend_url() {
    local env_file="$1" url="$2" tmp
    tmp=$(mktemp)
    grep -vE '^[[:space:]]*FRONTEND_URL=' "$env_file" > "$tmp" || true
    printf 'FRONTEND_URL=%s\n' "$url" >> "$tmp"
    cat "$tmp" > "$env_file"
    rm -f "$tmp"
}

# A preserved .env is the operator's, so an existing public FRONTEND_URL is
# never rewritten. One that is absent or still points at this machine is
# replaced with the public URL, and refused when there is none.
reconcile_frontend_url() {
    local env_file="$1" current
    current=$(sed -n 's/^[[:space:]]*FRONTEND_URL=//p' "$env_file" | tail -n 1)
    if [[ -n "$current" ]] && ! frontend_url_is_loopback "$current"; then
        if [[ -n "$PUBLIC_URL" && "$current" != "$PUBLIC_URL" ]]; then
            print_warning "Your .env already sets FRONTEND_URL=$current — keeping it"
        fi
        return 0
    fi
    if [[ -n "$PUBLIC_URL" ]]; then
        write_frontend_url "$env_file" "$PUBLIC_URL"
        print_info "Set FRONTEND_URL=$PUBLIC_URL in .env"
        return 0
    fi
    print_error "Your .env has no public FRONTEND_URL, and the backend refuses to start in"
    print_error "production without one. Re-run with --public-url <address members use>."
    return 1
}

# The origin (scheme://host[:port]) of a URL: what CORS and the browser
# compare, and what the backend derives its Host allowlist from.
url_origin() {
    local url="$1" scheme rest hostport
    scheme="${url%%://*}"
    rest="${url#*://}"
    hostport="${rest%%/*}"
    hostport="${hostport##*@}"
    printf '%s://%s' "$scheme" "$hostport"
}

# In production the backend builds its Host allowlist from ALLOWED_ORIGINS'
# hostnames (Settings.get_trusted_hosts), plus localhost for health checks.
# Left at the localhost defaults, every request that arrives under the public
# hostname is refused with 400, so a finished install answers nothing. A
# preserved .env that already lists a public origin is the operator's and is
# kept; one with no public origin gets the public site's origin appended, taken
# from FRONTEND_URL, which reconcile_frontend_url has already settled. Existing
# entries are kept: only an addition, never a rewrite.
reconcile_allowed_origins() {
    local env_file="$1" current frontend entry origin tmp
    current=$(env_value "$env_file" ALLOWED_ORIGINS)
    local IFS=','
    for entry in $current; do
        entry="${entry#"${entry%%[![:space:]]*}"}"
        entry="${entry%"${entry##*[![:space:]]}"}"
        if [[ -n "$entry" ]] && ! frontend_url_is_loopback "$entry"; then
            return 0
        fi
    done
    unset IFS
    frontend=$(env_value "$env_file" FRONTEND_URL)
    if [[ -z "$frontend" ]] || frontend_url_is_loopback "$frontend"; then
        print_error "Cannot set ALLOWED_ORIGINS: your .env has no public FRONTEND_URL."
        return 1
    fi
    origin=$(url_origin "$frontend")
    tmp=$(mktemp)
    grep -vE '^[[:space:]]*ALLOWED_ORIGINS=' "$env_file" > "$tmp" || true
    printf 'ALLOWED_ORIGINS=%s\n' "${current:+$current,}$origin" >> "$tmp"
    cat "$tmp" > "$env_file"
    rm -f "$tmp"
    print_info "Added $origin to ALLOWED_ORIGINS in your .env"
}

# The value Compose would read for $2 from the .env at $1: the last
# assignment wins, and quotes and an inline comment are stripped.
env_value() {
    local value
    value=$(sed -n "s/^[[:space:]]*$2=//p" "$1" | tail -n 1)
    value="${value%$'\r'}"
    value="${value%%[[:space:]]#*}"
    value="${value#\"}"; value="${value%\"}"
    value="${value#\'}"; value="${value%\'}"
    printf '%s' "$value"
}

set_env_value() {
    local env_file="$1" key="$2" value="$3" tmp
    tmp=$(mktemp)
    grep -vE "^[[:space:]]*$key=" "$env_file" > "$tmp" || true
    printf '%s=%s\n' "$key" "$value" >> "$tmp"
    cat "$tmp" > "$env_file"
    rm -f "$tmp"
}

port_in_use() {
    ss -Hltn "( sport = :$1 )" 2>/dev/null | grep -q .
}

# Checked before anything is installed. The name becomes part of Docker
# container, volume and network names, so it is kept to what all three accept.
validate_department_args() {
    if [[ -z "$DEPARTMENT" && -z "$DEPARTMENT_PORT" ]]; then
        return 0
    fi
    if [[ ! "$DEPARTMENT" =~ ^[a-z0-9]([a-z0-9-]{0,28}[a-z0-9])?$ ]]; then
        print_error "--department needs a short name: lowercase letters, digits and hyphens,"
        print_error "at most 30 characters, for example --department station12"
        return 1
    fi
    if [[ ! "$DEPARTMENT_PORT" =~ ^[0-9]+$ ]] || (( DEPARTMENT_PORT < 1024 || DEPARTMENT_PORT > 65534 )); then
        print_error "--department needs --port: a free port from 1024 to 65534 that no other"
        print_error "install on this host uses (the next port up is taken as well)."
        return 1
    fi
    return 0
}

# Gives this directory's install its own Compose project, container names,
# loopback ports and the department override. The project name is what the
# database, uploads and backup volumes are named after, so an install that
# already has one is never moved to another: it would come up empty beside its
# own data. Two directories with the same name would share those volumes, and
# that is refused too.
configure_department() {
    local env_file="$1" name="logbook-$DEPARTMENT" current_name current_port owner port
    current_name=$(env_value "$env_file" COMPOSE_PROJECT_NAME)
    current_port=$(env_value "$env_file" FRONTEND_PORT)
    if [[ -n "$current_name" && "$current_name" != "$name" ]]; then
        print_error "This directory's .env belongs to the install named $current_name, not $name."
        print_error "Its data volumes are named after it. Re-run with its own --department, or"
        print_error "install the new department in a directory of its own."
        return 1
    fi
    if command -v docker >/dev/null 2>&1; then
        owner=$(docker ps -a --filter "label=com.docker.compose.project=$name" \
            --format '{{.Label "com.docker.compose.project.working_dir"}}' 2>/dev/null | head -n 1)
        if [[ -n "$owner" && "$owner" != "$SCRIPT_DIR" ]]; then
            print_error "Another install on this host, in $owner, is already named $name."
            print_error "Pick a different --department for this one."
            return 1
        fi
        if [[ -z "$owner" && "$current_name" != "$name" ]] &&
           [[ -n "$(docker volume ls -q --filter "label=com.docker.compose.project=$name" 2>/dev/null)" ]]; then
            print_error "Data volumes named $name already exist on this host, kept from an"
            print_error "install that was removed. This install would mount that data. Pick a"
            print_error "different --department, or remove those volumes first."
            return 1
        fi
    fi
    if [[ "$current_name" != "$name" || "$current_port" != "$DEPARTMENT_PORT" ]]; then
        for port in "$DEPARTMENT_PORT" "$((DEPARTMENT_PORT + 1))"; do
            if port_in_use "$port"; then
                print_error "Port $port is already in use on this host. Each department needs"
                print_error "two free ports, --port and the one above it."
                return 1
            fi
        done
    fi
    set_env_value "$env_file" COMPOSE_PROJECT_NAME "$name"
    set_env_value "$env_file" LOGBOOK_CONTAINER_PREFIX "$name"
    set_env_value "$env_file" FRONTEND_PORT "$DEPARTMENT_PORT"
    set_env_value "$env_file" PUBLIC_SITE_PORT "$((DEPARTMENT_PORT + 1))"
    set_env_value "$env_file" COMPOSE_FILE "docker-compose.yml:docker-compose.prod.yml:docker-compose.department.yml"
    print_success "Configured as department install $name on 127.0.0.1:$DEPARTMENT_PORT"
}

# Whether the .env at $1 lists the Compose file $2 in COMPOSE_FILE.
env_compose_file_has() {
    local entry value
    [[ -f "$1" ]] || return 1
    value=$(env_value "$1" COMPOSE_FILE)
    local IFS=':'
    for entry in $value; do
        entry="${entry//[[:space:]]/}"
        [[ "${entry##*/}" == "$2" ]] && return 0
    done
    return 1
}

check_root() {
    if [[ $EUID -eq 0 ]]; then
        print_error "This script should NOT be run as root"
        print_info "Please run as a regular user with sudo privileges"
        exit 1
    fi
}

check_sudo() {
    if ! sudo -v; then
        print_error "Sudo privileges required"
        exit 1
    fi
}

check_os() {
    if [[ ! -f /etc/os-release ]]; then
        print_error "Cannot detect OS. This script supports Ubuntu/Debian only."
        exit 1
    fi

    . /etc/os-release
    if [[ "$ID" != "ubuntu" && "$ID" != "debian" ]]; then
        print_error "This script supports Ubuntu/Debian only. Detected: $ID"
        exit 1
    fi

    print_success "OS detected: $PRETTY_NAME"
}

# ============================================
# Installation Methods
# ============================================

# Joining the docker group takes effect at the next login, so in the shell that
# just installed Docker its commands still fail. Run them through sudo then.
use_sudo_for_docker_if_needed() {
    DOCKER_BIN="$(command -v docker)"
    if ! docker info >/dev/null 2>&1 && sudo "$DOCKER_BIN" info >/dev/null 2>&1; then
        docker() { sudo "$DOCKER_BIN" "$@"; }
        print_info "Using sudo for Docker until you log out and back in"
    fi
}

install_docker() {
    print_header "Installing Docker"

    if command -v docker &> /dev/null; then
        print_success "Docker already installed ($(docker --version))"
    else
        print_info "Installing Docker..."

        # Update packages
        sudo apt-get update

        # Install dependencies
        sudo apt-get install -y \
            apt-transport-https \
            ca-certificates \
            curl \
            gnupg \
            lsb-release

        # Add Docker GPG key
        sudo mkdir -p /etc/apt/keyrings
        # check_os has read /etc/os-release and allows only the two IDs Docker
        # publishes a repository for.
        curl -fsSL "https://download.docker.com/linux/$ID/gpg" | sudo gpg --yes --dearmor -o /etc/apt/keyrings/docker.gpg

        # Add Docker repository
        echo \
          "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/$ID \
          $(lsb_release -cs) stable" | sudo tee /etc/apt/sources.list.d/docker.list > /dev/null

        # Install Docker
        sudo apt-get update
        sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin

        # Add current user to docker group
        sudo usermod -aG docker "$USER"

        print_success "Docker installed successfully"
        print_warning "You may need to log out and back in for group changes to take effect"
    fi
}

install_docker_compose() {
    print_header "Installing Docker Compose"

    if docker compose version &> /dev/null; then
        print_success "Docker Compose already installed"
    else
        print_info "Installing Docker Compose..."

        # Docker's own repository calls it docker-compose-plugin; Ubuntu's,
        # which a docker.io install comes from, calls it docker-compose-v2.
        sudo apt-get update
        sudo apt-get install -y docker-compose-plugin \
            || sudo apt-get install -y docker-compose-v2
        if ! docker compose version &> /dev/null; then
            print_error "Docker Compose could not be installed. See https://docs.docker.com/compose/install/"
            exit 1
        fi

        print_success "Docker Compose installed successfully"
    fi
}

# The secrets in a replaced .env still open the data made with them, so it is
# kept beside the new one.
keep_old_env() {
    local kept
    kept="$SCRIPT_DIR/.env.old.$(date +%Y%m%d_%H%M%S)"
    cp "$SCRIPT_DIR/.env" "$kept"
    chmod 600 "$kept"
    print_warning "The previous settings are in $kept. An existing database and"
    print_warning "existing files can be opened only with the passwords and keys in it."
}

# Sets $1 to $2 on its own line only, leaving comments that mention it alone.
replace_env_value() {
    sed -i "s|^$1=.*|$1=$2|" "$SCRIPT_DIR/.env"
}

setup_environment() {
    print_header "Setting Up Environment"

    if [[ -f "$SCRIPT_DIR/.env" ]]; then
        print_warning ".env file already exists"
        local REPLY=""
        # With no terminal there is nobody to ask, and keeping it is the answer
        # that loses nothing.
        if [[ -t 0 ]]; then
            print_warning "Overwriting it makes new passwords and a new encryption key. A"
            print_warning "database you already have will not open with them."
            read -p "Do you want to overwrite it? (y/N): " -n 1 -r
            echo
        fi
        if [[ ! $REPLY =~ ^[Yy]$ ]]; then
            print_info "Keeping existing .env file"
            # The deployment below is safe either way — it passes -f for both
            # compose files explicitly — but the management commands the
            # operator runs afterwards (logs/restart/down/update) are bare
            # `docker compose` calls that read COMPOSE_FILE from .env. A
            # preserved .env may predate that pin, so append it when ABSENT.
            # Append-only: an existing value is the operator's and is never
            # rewritten, and no other line (secrets included) is touched.
            if ! grep -qE '^[[:space:]]*COMPOSE_FILE=' "$SCRIPT_DIR/.env"; then
                cat >> "$SCRIPT_DIR/.env" <<'EOF'

# Added by the installer: pin the production override so bare
# `docker compose ...` commands in this directory layer
# docker-compose.prod.yml on the development base file.
COMPOSE_FILE=docker-compose.yml:docker-compose.prod.yml
EOF
                print_info "Added COMPOSE_FILE=docker-compose.yml:docker-compose.prod.yml to .env"
            elif ! grep -qE '^[[:space:]]*COMPOSE_FILE=.*docker-compose\.prod\.yml' "$SCRIPT_DIR/.env"; then
                print_warning "Your .env sets COMPOSE_FILE without docker-compose.prod.yml."
                print_warning "This installer still deploys the production stack (it passes -f"
                print_warning "explicitly), but your own bare \`docker compose\` commands will"
                print_warning "start the development posture (uvicorn --reload, published"
                print_warning "backend port, docs on)."
            fi
            # Never modify a config the operator already customized — but do
            # tell them when it cannot boot: docker-compose.prod.yml defaults
            # SECURITY_REQUIRE_TLS to true, and the backend refuses to start
            # in production when TLS to MySQL/Redis is required but not
            # configured. The bundled services do not terminate TLS.
            if ! grep -qE '^[[:space:]]*SECURITY_REQUIRE_TLS=' "$SCRIPT_DIR/.env"; then
                print_warning "Your existing .env does not set SECURITY_REQUIRE_TLS."
                print_warning "The production override defaults it to TRUE, and the backend"
                print_warning "will REFUSE TO START because the bundled MySQL/Redis do not"
                print_warning "terminate TLS. Either configure TLS (DB_SSL/DB_SSL_CA and"
                print_warning "REDIS_SSL/REDIS_SSL_CA, then SECURITY_REQUIRE_TLS=true) or add"
                print_warning "an explicit SECURITY_REQUIRE_TLS=false to .env for the bundled"
                print_warning "plaintext services (traffic stays on the internal Docker network)."
            fi
            prompt_public_url
            reconcile_frontend_url "$SCRIPT_DIR/.env" || exit 1
            reconcile_allowed_origins "$SCRIPT_DIR/.env" || exit 1
            if [[ -n "$DEPARTMENT" ]]; then
                configure_department "$SCRIPT_DIR/.env" || exit 1
            fi
            return
        fi
        keep_old_env
    fi

    print_info "Copying .env.example to .env..."
    cp "$SCRIPT_DIR/.env.example" "$SCRIPT_DIR/.env"
    # Restricted before any secret is written, so an install that stops
    # part-way never leaves them readable.
    chmod 600 "$SCRIPT_DIR/.env"

    print_info "Generating secure secrets..."

    # Generate SECRET_KEY (64 characters)
    SECRET_KEY=$(openssl rand -hex 32)
    replace_env_value SECRET_KEY "$SECRET_KEY"

    # Generate ENCRYPTION_KEY (32 bytes hex = 64 characters)
    ENCRYPTION_KEY=$(openssl rand -hex 32)
    replace_env_value ENCRYPTION_KEY "$ENCRYPTION_KEY"

    # Generate ENCRYPTION_SALT (16 bytes hex = 32 characters)
    ENCRYPTION_SALT=$(openssl rand -hex 16)
    replace_env_value ENCRYPTION_SALT "$ENCRYPTION_SALT"

    # Generate DB_PASSWORD
    DB_PASSWORD=$(openssl rand -base64 32 | tr -d "=+/" | cut -c1-25)
    replace_env_value DB_PASSWORD "$DB_PASSWORD"

    # Generate MYSQL_ROOT_PASSWORD
    MYSQL_ROOT_PASSWORD=$(openssl rand -base64 32 | tr -d "=+/" | cut -c1-25)
    replace_env_value MYSQL_ROOT_PASSWORD "$MYSQL_ROOT_PASSWORD"

    # Generate REDIS_PASSWORD
    REDIS_PASSWORD=$(openssl rand -base64 32 | tr -d "=+/" | cut -c1-25)
    replace_env_value REDIS_PASSWORD "$REDIS_PASSWORD"

    # Set environment to production
    replace_env_value ENVIRONMENT production
    replace_env_value DEBUG false

    # Pin the production compose override in .env so that every bare
    # `docker compose ...` invocation (this installer AND the management
    # commands in the docs — logs/restart/down/update) automatically layers
    # docker-compose.prod.yml. Without this, a plain `docker compose up -d`
    # would silently apply the base file's development posture.
    if ! grep -q '^COMPOSE_FILE=' "$SCRIPT_DIR/.env"; then
        echo "COMPOSE_FILE=docker-compose.yml:docker-compose.prod.yml" >> "$SCRIPT_DIR/.env"
    else
        sed -i "s|^COMPOSE_FILE=.*|COMPOSE_FILE=docker-compose.yml:docker-compose.prod.yml|" "$SCRIPT_DIR/.env"
    fi

    # Transport TLS posture. docker-compose.prod.yml fails closed
    # (SECURITY_REQUIRE_TLS defaults to true) and the backend then refuses to
    # start unless DB_SSL/REDIS_SSL are configured — but the bundled MySQL and
    # Redis containers do NOT terminate TLS, so a fresh bundled install could
    # never boot. Write the opt-out explicitly and loudly instead of shipping
    # an unbootable config. This only runs on a freshly generated .env — an
    # existing operator-customized .env is never modified (see above).
    if ! grep -qE '^[[:space:]]*SECURITY_REQUIRE_TLS=' "$SCRIPT_DIR/.env"; then
        cat >> "$SCRIPT_DIR/.env" <<'EOF'

# ============================================
# TRANSPORT TLS TO DATA SERVICES — EXPLICIT OPT-OUT
# ============================================
# The bundled MySQL and Redis containers speak PLAINTEXT on the internal
# Docker network; they do not terminate TLS. With SECURITY_REQUIRE_TLS unset,
# docker-compose.prod.yml defaults it to true and the backend REFUSES TO
# START. This explicit false keeps the bundled stack bootable: database and
# cache traffic stays on the compose-internal network but is NOT encrypted.
# If you move MySQL/Redis off-host (or add TLS termination), set
# DB_SSL=true + DB_SSL_CA and REDIS_SSL=true + REDIS_SSL_CA, then flip
# SECURITY_REQUIRE_TLS=true to keep it that way.
SECURITY_REQUIRE_TLS=false
DB_SSL=false
REDIS_SSL=false
EOF
        print_warning "SECURITY_REQUIRE_TLS=false written to .env: the bundled MySQL/Redis"
        print_warning "do not terminate TLS, so DB/cache traffic on the internal Docker"
        print_warning "network is NOT encrypted. If you use external data services, enable"
        print_warning "DB_SSL/REDIS_SSL (+ CA certs) and set SECURITY_REQUIRE_TLS=true."
    fi

    # Every link the app emails is built from FRONTEND_URL; .env.example ships
    # it as localhost, which production refuses to start with.
    prompt_public_url
    reconcile_frontend_url "$SCRIPT_DIR/.env" || exit 1
    reconcile_allowed_origins "$SCRIPT_DIR/.env" || exit 1
    if [[ -n "$DEPARTMENT" ]]; then
        configure_department "$SCRIPT_DIR/.env" || exit 1
    fi

    # The file holds every secret the installation has, the encryption key
    # among them: readable by its owner only.
    chmod 600 "$SCRIPT_DIR/.env"

    print_success "Environment configured with secure secrets"
    print_warning "Please review and update .env file with your specific settings"
    print_warning "ENCRYPTION KEY: every stored file and sensitive field is encrypted with"
    print_warning "ENCRYPTION_KEY and ENCRYPTION_SALT in $SCRIPT_DIR/.env. Copy both to a"
    print_warning "password manager or sealed record NOW, somewhere other than this server"
    print_warning "and its backups: lose them and no backup can be read; store them with"
    print_warning "the backups and anyone holding a backup can read it. Setup asks you to"
    print_warning "confirm this. See docs/BACKUP.md."
}

# True when the .env at $1 pins docker-compose.proxy.yml in COMPOSE_FILE: the
# operator's opt-in to the bundled nginx as the only way in (see "Docker
# Compose production profile" in docs/DEPLOYMENT.md). Read the way Compose
# reads it: the last assignment wins, quotes and an inline comment are
# stripped, and a commented-out line does not count. Kept identical in
# install.sh and scripts/universal-install.sh; a test compares the two.
env_pins_proxy_override() {
    local env_file="$1" value entry
    [[ -f "$env_file" ]] || return 1
    value=$(sed -n 's/^[[:space:]]*COMPOSE_FILE=//p' "$env_file" | tail -n 1)
    value="${value%$'\r'}"
    value="${value%%[[:space:]]#*}"
    value="${value#\"}"; value="${value%\"}"
    value="${value#\'}"; value="${value%\'}"
    local IFS=':'
    for entry in $value; do
        entry="${entry//[[:space:]]/}"
        [[ "${entry##*/}" == "docker-compose.proxy.yml" ]] && return 0
    done
    return 1
}

# nginx refuses to start without these, and in proxy mode it is the only way
# in, so a missing pair would leave an install nobody can reach.
require_proxy_certificates() {
    local ssl_dir="$SCRIPT_DIR/infrastructure/nginx/ssl"
    if [[ ! -f "$SCRIPT_DIR/docker-compose.proxy.yml" ]]; then
        print_error "Your .env pins docker-compose.proxy.yml, but this checkout has no such file."
        return 1
    fi
    if [[ ! -s "$ssl_dir/fullchain.pem" || ! -s "$ssl_dir/privkey.pem" ]]; then
        print_error "Your .env pins docker-compose.proxy.yml, which puts the bundled nginx"
        print_error "in front of the app as the only way in, but $ssl_dir"
        print_error "does not hold fullchain.pem and privkey.pem. nginx will not start"
        print_error "without them. Nothing has been built or started. See \"Docker Compose"
        print_error "production profile\" in docs/DEPLOYMENT.md, or remove the file from COMPOSE_FILE."
        return 1
    fi
    return 0
}

# The backend image's own health check (backend/Dockerfile).
HEALTH_PROBE="import requests; r = requests.get('http://localhost:3001/health', timeout=5); exit(0 if r.status_code == 200 else 1)"

# Runs the command in the arguments until it succeeds, for up to ten minutes.
wait_until_ready() {
    local attempt
    for ((attempt = 0; attempt < 120; attempt++)); do
        if "$@" >/dev/null 2>&1; then
            print_success "The backend is ready"
            return 0
        fi
        sleep 5
    done
    return 1
}

# Docker creates a missing bind-mount folder as root, which leaves the login
# user unable to run scripts/backup-keygen.sh or scripts/tls-setup.sh later.
# Mode 755 whatever the umask: the containers read these as other users.
create_mount_folders() {
    local folder tls_dir
    tls_dir=$(env_value "$SCRIPT_DIR/.env" TLS_DIR)
    tls_dir="${tls_dir:-./tls}"
    [[ "$tls_dir" == /* ]] || tls_dir="$SCRIPT_DIR/$tls_dir"
    for folder in "$SCRIPT_DIR/backup-keys" "$tls_dir" "$tls_dir/mysql" "$tls_dir/redis" "$tls_dir/backend" "$tls_dir/backup"; do
        [[ -d "$folder" ]] || install -d -m 755 "$folder"
    done
}

docker_deployment() {
    print_header "Docker Deployment"

    install_docker
    install_docker_compose
    setup_environment

    print_info "Building and starting containers..."
    cd "$SCRIPT_DIR"

    # setup_environment writes ENVIRONMENT=production to .env, so deploy with the
    # production override layered on top of the base file. Without it the base
    # file's development posture (uvicorn --reload, published backend port, docs
    # enabled, no HTTPS/TLS enforcement) would apply and the startup security
    # gate would be skipped. The override disables --reload/docs and enforces
    # HTTPS/TLS for a hardened install.
    local COMPOSE_FILES="-f docker-compose.yml -f docker-compose.prod.yml"

    # These -f flags ignore COMPOSE_FILE, so an operator who opted into the
    # bundled proxy there would otherwise get port 3000 published again by
    # every re-run of this script.
    local proxy_mode=false
    if env_pins_proxy_override "$SCRIPT_DIR/.env"; then
        require_proxy_certificates || exit 1
        COMPOSE_FILES="$COMPOSE_FILES -f docker-compose.proxy.yml"
        proxy_mode=true
    fi

    # A department install is reached through the host's nginx on its own
    # loopback port; the bundled nginx would claim 80 and 443 for itself.
    local department_mode=false
    if env_compose_file_has "$SCRIPT_DIR/.env" docker-compose.department.yml; then
        if [[ "$proxy_mode" == "true" ]]; then
            print_error "Your .env pins both docker-compose.proxy.yml and docker-compose.department.yml."
            print_error "A department install is served by the host's nginx; remove the proxy file from COMPOSE_FILE."
            exit 1
        fi
        COMPOSE_FILES="$COMPOSE_FILES -f docker-compose.department.yml"
        department_mode=true
    fi

    create_mount_folders

    # Build images
    use_sudo_for_docker_if_needed
    docker compose $COMPOSE_FILES build

    # Start services
    docker compose $COMPOSE_FILES up -d

    print_success "Docker containers started"

    # The backend builds and migrates its own database as it starts. Running
    # Alembic here as well would only compete with it for the migration lock.
    print_info "Waiting for the backend to be ready (the first start takes a few minutes)..."
    if ! wait_until_ready docker compose $COMPOSE_FILES exec -T backend python -c "$HEALTH_PROBE"; then
        print_warning "The backend is not ready yet. Check it with: docker compose logs -f backend"
    fi

    print_success "Installation complete!"
    if [[ "$proxy_mode" == "true" ]]; then
        print_info "Access the application at your HTTPS address, through the bundled"
        print_info "nginx (port 3000 is not published)."
    elif [[ "$department_mode" == "true" ]]; then
        local port host
        port=$(env_value "$SCRIPT_DIR/.env" FRONTEND_PORT)
        host=$(env_value "$SCRIPT_DIR/.env" FRONTEND_URL)
        host="${host#*://}"; host="${host%%/*}"; host="${host%%:*}"
        print_info "This department's install listens on 127.0.0.1:$port only. Put it on"
        print_info "the public address with the host's nginx and a certificate:"
        print_info "  sudo ./scripts/setup-ssl.sh $host <admin-email> --docker --port $port"
        print_info "Then open https://$host to run the onboarding wizard (docs/DEPARTMENT_INSTALLS.md)."
    else
        print_info "The application listens on http://localhost:3000. Put HTTPS in front of"
        print_info "it (step 2 below), then open $(env_value "$SCRIPT_DIR/.env" FRONTEND_URL)"
    fi
    print_info "(The backend sits behind the frontend/reverse proxy and is not"
    print_info " published to the host in the production configuration.)"

    print_warning "\nIMPORTANT: Please complete the following steps:"
    print_info "1. Review and update .env file with your organization settings"
    print_info "2. Configure SSL/HTTPS for production (see docs/DEPLOYMENT.md)"
    print_info "3. Set up automated backups (see docs/BACKUP.md)"
    print_info "4. Review security settings in .env"
}

# The backend is tested on Python 3.13 (CI) and its image runs 3.14; an older
# interpreter fails partway through `pip install -r requirements.txt`, after
# MySQL, Redis and nginx are already installed. Prints the first interpreter
# on PATH that is new enough.
BACKEND_PYTHON_MIN="3.13"

find_backend_python() {
    local candidate
    for candidate in python3 python3.14 python3.13; do
        if command -v "$candidate" >/dev/null 2>&1 \
            && "$candidate" -c 'import sys; sys.exit(0 if sys.version_info >= (3, 13) else 1)' 2>/dev/null; then
            echo "$candidate"
            return 0
        fi
    done
    return 1
}

# frontend/package.json's engines. No supported release packages a Node.js
# this new, and the build fails partway on an older one.
FRONTEND_NODE_MIN="22.22.1"

require_frontend_node() {
    local found="none" npm_found="none"
    if command -v node >/dev/null 2>&1; then found="$(node --version)"; found="${found#v}"; fi
    if command -v npm >/dev/null 2>&1; then npm_found="$(npm --version)"; fi
    if [[ "$found" != "none" && "$npm_found" != "none" ]] \
        && [[ "$(printf '%s\n' "$FRONTEND_NODE_MIN" "$found" | sort -V | head -n 1)" == "$FRONTEND_NODE_MIN" ]] \
        && (( ${npm_found%%.*} >= 10 )); then
        return 0
    fi
    print_error "Building the screens needs Node.js $FRONTEND_NODE_MIN or newer with npm 10 or newer"
    print_error "(found: Node.js $found, npm $npm_found). Install a current Node.js, for example"
    print_error "from https://nodejs.org or NodeSource, and run this again, or use:"
    print_error "./install.sh --docker"
    return 1
}

# .env.example is written for Compose. On the host the services are on this
# machine rather than under their container names, and systemd passes an inline
# comment on as part of the value, which the backend then refuses.
adapt_env_for_host() {
    local env_file="$1" key
    sed -i -E '/^[[:space:]]*[A-Za-z_][A-Za-z0-9_]*=[^"'"'"']*$/ s/[[:space:]]+#.*$//' "$env_file"
    for key in DB_HOST REDIS_HOST CLAMAV_HOST; do
        case "$(env_value "$env_file" "$key")" in
            ""|mysql|db|redis|clamav) set_env_value "$env_file" "$key" localhost ;;
        esac
    done
}

# The backend sends every upload to clamd over TCP and refuses the upload when
# it cannot; the packaged clamd listens on a Unix socket only. Its socket is
# opened by systemd, so the port has to be named there as well.
configure_clamd() {
    local conf=/etc/clamav/clamd.conf
    sudo sed -i -E '/^(TCPSocket|TCPAddr|StreamMaxLength)[[:space:]]/d' "$conf"
    # The same limit as docker-compose.yml: above the largest accepted upload.
    printf 'TCPSocket 3310\nTCPAddr 127.0.0.1\nStreamMaxLength 60M\n' | sudo tee -a "$conf" > /dev/null
    sudo mkdir -p /etc/systemd/system/clamav-daemon.socket.d
    printf '[Socket]\nListenStream=\nListenStream=/run/clamav/clamd.ctl\nListenStream=127.0.0.1:3310\n' \
        | sudo tee /etc/systemd/system/clamav-daemon.socket.d/logbook.conf > /dev/null
    sudo systemctl daemon-reload
    # clamd does not start without signatures, and nothing starts it once the
    # background updater has fetched them.
    sudo systemctl stop clamav-freshclam
    sudo freshclam || print_warning "Virus signatures could not be downloaded; uploads are refused until they are"
    sudo systemctl start clamav-freshclam
    sudo systemctl stop clamav-daemon.service clamav-daemon.socket
    sudo systemctl enable --now clamav-daemon.socket clamav-daemon.service \
        || print_warning "ClamAV did not start; uploads are refused until it does (sudo systemctl status clamav-daemon)"
}

# The packaged Redis has no password; production refuses to run without one.
configure_redis_password() {
    local conf=/etc/redis/redis.conf
    sudo sed -i -E '/^requirepass[[:space:]]/d' "$conf"
    printf 'requirepass %s\n' "$1" | sudo tee -a "$conf" > /dev/null
    sudo systemctl restart redis-server
}

traditional_deployment() {
    print_header "Traditional Server Deployment"

    # Checked before anything is installed, so a refusal leaves the server
    # untouched. The script does not add package sources on its own.
    local python_bin venv_pkg
    if ! python_bin="$(find_backend_python)"; then
        local found="none"
        command -v python3 >/dev/null 2>&1 && found="$(python3 --version 2>&1)"
        print_error "The backend needs Python $BACKEND_PYTHON_MIN or newer (found: $found)."
        print_error "Debian 13 and Ubuntu 25.04 or later include it. On an older release,"
        print_error "install python$BACKEND_PYTHON_MIN and its venv package (for example from the"
        print_error "deadsnakes PPA on Ubuntu) and run this again, or use: ./install.sh --docker"
        exit 1
    fi
    print_success "Using $python_bin ($("$python_bin" --version 2>&1))"
    # The system python3 gets its venv module from python3-venv; a versioned
    # interpreter such as python3.13 needs python3.13-venv.
    if [[ "$python_bin" == "python3" ]]; then
        venv_pkg="python3-venv"
    else
        venv_pkg="${python_bin}-venv"
    fi
    require_frontend_node || exit 1

    print_info "Installing system dependencies..."
    sudo apt-get update
    # Debian packages MariaDB in MySQL's place, under this name.
    local database_pkg=mysql-server
    apt-cache show mysql-server >/dev/null 2>&1 || database_pkg=default-mysql-server
    sudo apt-get install -y \
        python3-pip \
        "$venv_pkg" \
        "$database_pkg" \
        redis-server \
        nginx \
        certbot \
        python3-certbot-nginx \
        clamav-daemon \
        clamav-freshclam \
        curl \
        git
    # Without its recommended desktop packages; needed for History audio/video.
    sudo apt-get install -y --no-install-recommends ffmpeg

    setup_environment
    local env_file="$SCRIPT_DIR/.env"
    adapt_env_for_host "$env_file"
    configure_redis_password "$(env_value "$env_file" REDIS_PASSWORD)"
    configure_clamd
    # Uploaded files are kept at this fixed path, as in the container.
    sudo install -d -m 750 -o "$USER" /app /app/uploads

    # Setup Python virtual environment
    print_info "Setting up Python virtual environment..."
    cd "$SCRIPT_DIR/backend"
    "$python_bin" -m venv venv
    source venv/bin/activate
    pip install --upgrade pip
    pip install -r requirements.txt

    # Setup database
    print_info "Setting up MySQL database..."
    local db_client=mysql db_name db_user db_password
    command -v mysql >/dev/null 2>&1 || db_client=mariadb
    db_name="$(env_value "$env_file" DB_NAME)"
    db_user="$(env_value "$env_file" DB_USER)"
    db_password="$(env_value "$env_file" DB_PASSWORD)"
    # ALTER USER as well: a user left by an earlier install keeps its old
    # password, and .env holds the new one.
    sudo "$db_client" <<EOF
CREATE DATABASE IF NOT EXISTS \`$db_name\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER IF NOT EXISTS '$db_user'@'localhost' IDENTIFIED BY '$db_password';
ALTER USER '$db_user'@'localhost' IDENTIFIED BY '$db_password';
GRANT ALL PRIVILEGES ON \`$db_name\`.* TO '$db_user'@'localhost';
FLUSH PRIVILEGES;
EOF

    # Setup frontend
    print_info "Building frontend..."
    cd "$SCRIPT_DIR"
    npm ci
    npm run build --workspace frontend

    # Setup systemd services
    print_info "Setting up systemd services..."

    # Backend service
    sudo tee /etc/systemd/system/logbook-backend.service > /dev/null <<EOF
[Unit]
Description=The Logbook Backend API
After=network.target mysql.service mariadb.service redis-server.service clamav-daemon.service

[Service]
Type=simple
User=$USER
WorkingDirectory=$SCRIPT_DIR/backend
Environment="PATH=$SCRIPT_DIR/backend/venv/bin:/usr/local/bin:/usr/bin:/bin"
EnvironmentFile=$SCRIPT_DIR/.env
ExecStart=$SCRIPT_DIR/backend/venv/bin/uvicorn main:app --host 127.0.0.1 --port 3001
Restart=always
RestartSec=10
# The HEIC decoder runs in a child process that makes itself the kernel's
# first choice when memory runs out; that kill must not stop the service.
OOMPolicy=continue

[Install]
WantedBy=multi-user.target
EOF

    # Start services
    sudo systemctl daemon-reload
    sudo systemctl enable logbook-backend
    sudo systemctl restart logbook-backend

    # The backend builds and migrates its own database as it starts.
    print_info "Waiting for the backend to be ready (the first start takes a few minutes)..."
    if ! wait_until_ready curl -fsS http://127.0.0.1:3001/health; then
        print_error "The backend did not become ready. See: sudo journalctl -u logbook-backend"
        exit 1
    fi

    print_success "Installation complete!"
    print_warning "\nNext steps:"
    print_info "1. Configure Nginx and HTTPS: sudo ./scripts/setup-ssl.sh yourdomain.com you@example.org --traditional"
    print_info "2. Configure firewall"
    print_info "3. Set up automated backups"
}

show_help() {
    cat << EOF
The Logbook - Automated Installation Script

Usage:
    ./install.sh [OPTIONS]

Options:
    --docker            Install using Docker (recommended for beginners)
    --traditional       Install directly on server
    --public-url <url>  Address members open the site at (for example
                        https://logbook.example.org). Written to FRONTEND_URL,
                        which every link in outgoing email is built from; the
                        backend refuses to start in production while it points
                        at this machine. Also read from LOGBOOK_PUBLIC_URL;
                        asked for interactively when neither is given, and
                        required when there is no terminal to ask from.
    --department <name> One install per department, several on one host
                        (docs/DEPARTMENT_INSTALLS.md): names this install's
                        containers, volumes and network logbook-<name>. Docker
                        only; needs --port. Also read from LOGBOOK_DEPARTMENT.
    --port <port>       With --department: the loopback port the host's nginx
                        reaches this install on. The next port up is taken
                        for the public website. Also read from LOGBOOK_PORT.
    --help              Show this help message

Interactive Mode:
    Run without options for interactive installation

Examples:
    ./install.sh                    # Interactive mode
    ./install.sh --docker           # Docker installation
    ./install.sh --traditional      # Traditional installation
    ./install.sh --docker --public-url https://logbook.example.org
    ./install.sh --docker --department station12 --port 3100 \\
        --public-url https://station12.logbook.example.org

For more information, see docs/DEPLOYMENT.md
EOF
}

# ============================================
# Main Script
# ============================================

# --public-url may appear anywhere; everything else is passed on unchanged so
# the mode handling below keeps its existing one-argument behaviour.
MODE_ARGS=()
extract_public_url_arg() {
    while [[ $# -gt 0 ]]; do
        case "$1" in
            --public-url)
                if [[ $# -lt 2 || -z "$2" ]]; then
                    print_error "--public-url needs a value, for example --public-url https://logbook.example.org"
                    exit 1
                fi
                PUBLIC_URL="$2"
                shift 2
                ;;
            --department|--port)
                if [[ $# -lt 2 || -z "$2" ]]; then
                    print_error "$1 needs a value, for example --department station12 --port 3100"
                    exit 1
                fi
                if [[ "$1" == "--department" ]]; then DEPARTMENT="$2"; else DEPARTMENT_PORT="$2"; fi
                shift 2
                ;;
            *)
                MODE_ARGS+=("$1")
                shift
                ;;
        esac
    done
}

main() {
    extract_public_url_arg "$@"
    set -- "${MODE_ARGS[@]}"

    # Validated before anything is installed, so a mistyped address fails fast.
    PUBLIC_URL="${PUBLIC_URL%/}"
    if [[ -n "$PUBLIC_URL" ]]; then
        validate_public_url "$PUBLIC_URL" || exit 1
    fi
    case "${1:-}" in
        --help|-h)
            show_help
            exit 0
            ;;
        *) require_public_url || exit 1 ;;
    esac
    validate_department_args || exit 1
    if [[ -n "$DEPARTMENT" && "${1:-}" != "--docker" ]]; then
        print_error "--department installs run the Compose stack: use ./install.sh --docker --department ..."
        exit 1
    fi

    print_header "THE LOGBOOK - INSTALLATION"

    check_root
    check_sudo
    check_os

    # Parse arguments
    if [[ $# -eq 0 ]]; then
        # Interactive mode
        echo "Choose installation method:"
        echo "1) Docker (Recommended - Easy setup, containerized)"
        echo "2) Traditional (Direct installation on server)"
        echo "3) Exit"
        read -p "Enter choice [1-3]: " choice

        case $choice in
            1)
                docker_deployment
                ;;
            2)
                traditional_deployment
                ;;
            3)
                exit 0
                ;;
            *)
                print_error "Invalid choice"
                exit 1
                ;;
        esac
    else
        # Command-line mode
        case "$1" in
            --docker)
                docker_deployment
                ;;
            --traditional)
                traditional_deployment
                ;;
            *)
                print_error "Unknown option: $1"
                show_help
                exit 1
                ;;
        esac
    fi
}

# Tests source this file for its functions with LOGBOOK_INSTALL_SOURCE_ONLY=1.
if [[ "${LOGBOOK_INSTALL_SOURCE_ONLY:-}" != "1" ]]; then
    main "$@"
fi
