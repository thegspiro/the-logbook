#!/bin/bash

# ============================================
# THE LOGBOOK - UNIVERSAL INSTALLATION SCRIPT
# ============================================
# Works on: Linux (Debian/Ubuntu, RHEL/CentOS/Fedora, Alpine, Arch), macOS, WSL
# Architectures: x86_64, ARM64 (Apple Silicon, Raspberry Pi 4/5)
#
# Usage (the public URL is required):
#   curl -sSL https://raw.githubusercontent.com/thegspiro/the-logbook/main/scripts/universal-install.sh \
#     | bash -s -- --public-url https://logbook.example.org
#
# Or with options (each also needs --public-url, or LOGBOOK_PUBLIC_URL set):
#   ./scripts/universal-install.sh --public-url https://logbook.example.org
#                                                       # Address used in emailed links
#   ./scripts/universal-install.sh --profile minimal    # Low memory (3GB RAM; see below)
#   ./scripts/universal-install.sh --profile standard   # Default (4GB RAM)
#   ./scripts/universal-install.sh --profile full       # Adds Elasticsearch and MinIO (8GB+ RAM)
#   ./scripts/universal-install.sh --arm                # Build ARM64 images on another CPU
#   ./scripts/universal-install.sh --no-docker          # Skip Docker installation
#   ./scripts/universal-install.sh --help               # Show help
#
# Every profile runs ClamAV, which scans each uploaded file before it is
# stored and needs roughly 1.5-3 GB of RAM on its own. On a smaller host it is
# killed for memory and uploads are refused until memory is added or an
# administrator sets CLAMAV_ENABLED=false (files are then accepted UNSCANNED,
# behind a standing warning).
# ============================================

set -e

# Colors
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
CYAN='\033[0;36m'
NC='\033[0m'

# Default settings
PROFILE="standard"
INSTALL_DOCKER=true
FORCE_ARM=false
# Empty means "not chosen": resolve_install_dir picks the folder.
INSTALL_DIR="${INSTALL_DIR:-}"
# The address members open the site at. Every link the app emails is built
# from it (FRONTEND_URL). Taken as a flag or environment variable rather than a
# prompt because this script is commonly run as `curl ... | bash`, where stdin
# is the script itself and a prompt cannot be answered. The variable is
# prefixed because a bare PUBLIC_URL is already used by other tooling (Create
# React App among them) and would be picked up from an unrelated shell.
PUBLIC_URL="${LOGBOOK_PUBLIC_URL:-}"

# The production stack is ALWAYS the base file plus the production override.
# COMPOSE_FILE_LIST is what gets pinned into .env (for the operator's later bare
# `docker compose ...` commands); COMPOSE_FILE_ARGS is what this script passes
# on every invocation. The explicit -f flags are the authoritative selection:
# they override COMPOSE_FILE from the environment/.env, so a preserved .env that
# predates the pin (or one an operator wrote by hand) can never downgrade this
# installer to the development-only base file.
COMPOSE_FILE_LIST="docker-compose.yml:docker-compose.prod.yml"
COMPOSE_FILE_ARGS=(-f docker-compose.yml -f docker-compose.prod.yml)

# ============================================
# Helper Functions
# ============================================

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
            log_error "--public-url must start with http:// or https:// (got: $url)"
            return 1
            ;;
    esac
    case "$url" in
        *[[:space:]\"\'\$\`\\#]*)
            log_error "--public-url must not contain spaces, quotes, \$, backticks, backslashes or #"
            return 1
            ;;
    esac
    if frontend_url_is_loopback "$url"; then
        log_error "--public-url $url points at this machine. The backend refuses to start in"
        log_error "production with it, because emailed links would not open anywhere else."
        return 1
    fi
    return 0
}

# The stack runs ENVIRONMENT=production, where the backend refuses to start
# while FRONTEND_URL points at this machine. Checked before anything is
# installed, so a missing address fails here rather than after a full install
# that can never boot. A preserved .env that already names a public address
# needs nothing more.
require_public_url() {
    local current=""
    if [[ -n "$PUBLIC_URL" ]]; then
        return 0
    fi
    if [[ -f "$INSTALL_DIR/.env" ]]; then
        current=$(sed -n 's/^[[:space:]]*FRONTEND_URL=//p' "$INSTALL_DIR/.env" | tail -n 1)
        if ! frontend_url_is_loopback "$current"; then
            return 0
        fi
    fi
    log_error "A public URL is required: the address members open the site at."
    log_error "Every link in outgoing email is built from it, and the backend refuses"
    log_error "to start in production without one. Re-run with"
    log_error "  --public-url https://logbook.example.org   (or set LOGBOOK_PUBLIC_URL)"
    return 1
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
# replaced with --public-url; require_public_url has already refused to run
# when neither exists, so the error branch is a backstop.
reconcile_frontend_url() {
    local env_file="$1" current
    current=$(sed -n 's/^[[:space:]]*FRONTEND_URL=//p' "$env_file" | tail -n 1)
    if [[ -n "$current" ]] && ! frontend_url_is_loopback "$current"; then
        if [[ -n "$PUBLIC_URL" && "$current" != "$PUBLIC_URL" ]]; then
            log_warning "Your .env already sets FRONTEND_URL=$current — keeping it, not --public-url"
        fi
        return 0
    fi
    if [[ -n "$PUBLIC_URL" ]]; then
        write_frontend_url "$env_file" "$PUBLIC_URL"
        log_info "Set FRONTEND_URL=$PUBLIC_URL in your .env"
    else
        log_error "Your .env has no public FRONTEND_URL, and the backend refuses to start in"
        log_error "production without one. Re-run with --public-url <address members use>."
        return 1
    fi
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
    current=$(sed -n 's/^[[:space:]]*ALLOWED_ORIGINS=//p' "$env_file" | tail -n 1)
    local IFS=','
    for entry in $current; do
        entry="${entry#"${entry%%[![:space:]]*}"}"
        entry="${entry%"${entry##*[![:space:]]}"}"
        if [[ -n "$entry" ]] && ! frontend_url_is_loopback "$entry"; then
            return 0
        fi
    done
    unset IFS
    frontend=$(sed -n 's/^[[:space:]]*FRONTEND_URL=//p' "$env_file" | tail -n 1)
    if [[ -z "$frontend" ]] || frontend_url_is_loopback "$frontend"; then
        log_error "Cannot set ALLOWED_ORIGINS: your .env has no public FRONTEND_URL."
        return 1
    fi
    origin=$(url_origin "$frontend")
    tmp=$(mktemp)
    grep -vE '^[[:space:]]*ALLOWED_ORIGINS=' "$env_file" > "$tmp" || true
    printf 'ALLOWED_ORIGINS=%s\n' "${current:+$current,}$origin" >> "$tmp"
    cat "$tmp" > "$env_file"
    rm -f "$tmp"
    log_info "Added $origin to ALLOWED_ORIGINS in your .env"
}

# A container or a minimal server often has root and no sudo.
if [[ $EUID -eq 0 ]] && ! command -v sudo > /dev/null 2>&1; then
    sudo() { "$@"; }
fi

print_banner() {
    echo -e "${CYAN}"
    echo "╔════════════════════════════════════════════════════════════╗"
    echo "║            THE LOGBOOK - Universal Installer               ║"
    echo "║         Fire Department Intranet Platform                  ║"
    echo "╚════════════════════════════════════════════════════════════╝"
    echo -e "${NC}"
}

log_info() { echo -e "${BLUE}[INFO]${NC} $1"; }
log_success() { echo -e "${GREEN}[SUCCESS]${NC} $1"; }
log_warning() { echo -e "${YELLOW}[WARNING]${NC} $1"; }
log_error() { echo -e "${RED}[ERROR]${NC} $1"; }

detect_os() {
    OS="unknown"
    OS_FAMILY="unknown"

    if [[ "$OSTYPE" == "darwin"* ]]; then
        OS="macos"
        OS_FAMILY="darwin"
    elif [[ -f /etc/os-release ]]; then
        . /etc/os-release
        OS="$ID"
        case "$ID" in
            ubuntu|debian|raspbian|pop|linuxmint|elementary)
                OS_FAMILY="debian"
                ;;
            fedora|centos|rhel|rocky|almalinux)
                OS_FAMILY="rhel"
                ;;
            alpine)
                OS_FAMILY="alpine"
                ;;
            arch|manjaro|endeavouros)
                OS_FAMILY="arch"
                ;;
            *)
                OS_FAMILY="unknown"
                ;;
        esac
    elif [[ -f /etc/alpine-release ]]; then
        OS="alpine"
        OS_FAMILY="alpine"
    fi

    log_info "Detected OS: $OS ($OS_FAMILY)"
}

detect_architecture() {
    ARCH=$(uname -m)
    IS_ARM=false

    case "$ARCH" in
        x86_64|amd64)
            DOCKER_ARCH="amd64"
            ;;
        aarch64|arm64)
            DOCKER_ARCH="arm64"
            IS_ARM=true
            ;;
        armv7l|armhf)
            log_error "32-bit ARM ($ARCH) is not supported: the malware scanner every"
            log_error "installation runs is not published for it. Use a 64-bit system."
            exit 1
            ;;
        *)
            log_warning "Unknown architecture: $ARCH, defaulting to amd64"
            DOCKER_ARCH="amd64"
            ;;
    esac

    if [[ "$FORCE_ARM" == "true" ]]; then
        IS_ARM=true
    fi

    log_info "Architecture: $ARCH (Docker: $DOCKER_ARCH, ARM: $IS_ARM)"
}

detect_memory() {
    if [[ "$OSTYPE" == "darwin"* ]]; then
        TOTAL_MEM_KB=$(sysctl -n hw.memsize | awk '{print $1/1024}')
    else
        TOTAL_MEM_KB=$(grep MemTotal /proc/meminfo | awk '{print $2}')
    fi
    TOTAL_MEM_GB=$((TOTAL_MEM_KB / 1024 / 1024))

    log_info "Total memory: ${TOTAL_MEM_GB}GB"

    # ClamAV is required on every profile (every upload is scanned before it
    # is stored) and holds its signature database in memory.
    if [[ $TOTAL_MEM_GB -lt 3 ]]; then
        log_warning "This host has ${TOTAL_MEM_GB}GB of RAM. The malware scanner (ClamAV),"
        log_warning "which every installation runs, needs roughly 1.5-3GB on its own."
        log_warning "If it is killed for memory, file uploads are refused until memory"
        log_warning "is added. Setting CLAMAV_ENABLED=false in .env accepts files"
        log_warning "WITHOUT a malware scan, and administrators are warned until it is"
        log_warning "turned back on. Adding memory is the safe fix."
    fi

    # Auto-select profile based on memory if not explicitly set
    if [[ "$PROFILE" == "auto" ]]; then
        # TOTAL_MEM_GB is rounded down, and a machine sold as 8GB reports a
        # little under 8.
        if [[ $TOTAL_MEM_GB -lt 3 ]]; then
            PROFILE="minimal"
        elif [[ $TOTAL_MEM_GB -lt 7 ]]; then
            PROFILE="standard"
        else
            PROFILE="full"
        fi
        log_info "Auto-selected profile: $PROFILE"
    fi
}

check_requirements() {
    log_info "Checking requirements..."

    # Check for curl or wget
    if ! command -v curl &> /dev/null && ! command -v wget &> /dev/null; then
        log_error "curl or wget is required"
        exit 1
    fi

    # Check for git
    if ! command -v git &> /dev/null; then
        log_warning "git not found, will install"
        NEED_GIT=true
    fi

    log_success "Requirements check passed"
}

# ============================================
# Docker Installation (Platform-specific)
# ============================================

# Prints "<distribution> <codename>" for Docker's apt repository. It has one for
# Ubuntu, Debian and Raspbian only, so a derivative (Mint, Pop!_OS, elementary)
# uses the release it is built on.
docker_apt_source() (
    ID="" VERSION_CODENAME="" UBUNTU_CODENAME="" DEBIAN_CODENAME=""
    # shellcheck source=/dev/null
    . "${1:-/etc/os-release}"
    if [[ -n "$UBUNTU_CODENAME" ]]; then
        echo "ubuntu $UBUNTU_CODENAME"
    elif [[ "$ID" == "raspbian" ]]; then
        echo "raspbian $VERSION_CODENAME"
    else
        echo "debian ${DEBIAN_CODENAME:-$VERSION_CODENAME}"
    fi
)

install_docker_debian() {
    local distribution codename
    read -r distribution codename <<< "$(docker_apt_source)"
    log_info "Installing Docker on Debian/Ubuntu..."

    sudo apt-get update
    sudo apt-get install -y \
        apt-transport-https \
        ca-certificates \
        curl \
        gnupg

    # Add Docker GPG key
    sudo mkdir -p /etc/apt/keyrings
    curl -fsSL "https://download.docker.com/linux/$distribution/gpg" | sudo gpg --dearmor --yes -o /etc/apt/keyrings/docker.gpg

    # Add repository
    echo "deb [arch=$DOCKER_ARCH signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/$distribution $codename stable" | \
        sudo tee /etc/apt/sources.list.d/docker.list > /dev/null

    sudo apt-get update
    sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin

    sudo usermod -aG docker "${USER:-$(id -un)}"
    log_success "Docker installed successfully"
}

install_docker_rhel() {
    log_info "Installing Docker on RHEL/Fedora..."

    # Rocky and AlmaLinux are rebuilds of the release CentOS's packages are for.
    local distribution="centos"
    case "$OS" in fedora|rhel) distribution="$OS" ;; esac

    sudo dnf -y install dnf-plugins-core
    sudo dnf config-manager --add-repo "https://download.docker.com/linux/$distribution/docker-ce.repo"
    sudo dnf install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin

    sudo systemctl start docker
    sudo systemctl enable docker
    sudo usermod -aG docker "${USER:-$(id -un)}"

    log_success "Docker installed successfully"
}

install_docker_alpine() {
    log_info "Installing Docker on Alpine..."

    sudo apk add --no-cache docker docker-cli-compose
    sudo rc-update add docker boot
    sudo service docker start
    sudo addgroup "${USER:-$(id -un)}" docker

    log_success "Docker installed successfully"
}

install_docker_arch() {
    log_info "Installing Docker on Arch..."

    sudo pacman -S --noconfirm docker docker-compose
    sudo systemctl start docker
    sudo systemctl enable docker
    sudo usermod -aG docker "${USER:-$(id -un)}"

    log_success "Docker installed successfully"
}

install_docker_macos() {
    log_info "Installing Docker on macOS..."

    if command -v brew &> /dev/null; then
        brew install --cask docker
        log_success "Docker Desktop installed. Please start it from Applications."
    else
        log_error "Homebrew not found. Please install Docker Desktop manually from https://docker.com"
        exit 1
    fi
}

install_docker() {
    if command -v docker &> /dev/null && docker compose version &> /dev/null; then
        log_success "Docker already installed ($(docker --version | cut -d' ' -f3))"
        return
    fi

    case "$OS_FAMILY" in
        debian)
            install_docker_debian
            ;;
        rhel)
            install_docker_rhel
            ;;
        alpine)
            install_docker_alpine
            ;;
        arch)
            install_docker_arch
            ;;
        darwin)
            install_docker_macos
            ;;
        *)
            log_error "Unsupported OS for automatic Docker installation: $OS"
            log_info "Please install Docker manually: https://docs.docker.com/get-docker/"
            exit 1
            ;;
    esac
}

# Joining the docker group takes effect at the next login, so in the shell that
# just installed Docker its commands still fail. Run them through sudo then.
require_docker() {
    local docker_bin
    if ! docker_bin="$(command -v docker)"; then
        log_error "Docker is not installed. Install it, or run this again without --no-docker."
        return 1
    fi
    DOCKER_BIN="$docker_bin"
    if docker info > /dev/null 2>&1; then
        return 0
    fi
    if [[ "$OSTYPE" != "darwin"* ]] && sudo "$DOCKER_BIN" info > /dev/null 2>&1; then
        docker() { sudo env ${DOCKER_DEFAULT_PLATFORM:+"DOCKER_DEFAULT_PLATFORM=$DOCKER_DEFAULT_PLATFORM"} "$DOCKER_BIN" "$@"; }
        log_info "Using sudo for Docker until you log out and back in"
        return 0
    fi
    log_error "Docker is not running. Start it (on macOS, open Docker Desktop), then run"
    log_error "this installer again."
    return 1
}

install_git() {
    if [[ "$NEED_GIT" != "true" ]]; then
        return
    fi

    log_info "Installing git..."

    case "$OS_FAMILY" in
        debian)
            sudo apt-get install -y git
            ;;
        rhel)
            sudo dnf install -y git
            ;;
        alpine)
            sudo apk add git
            ;;
        arch)
            sudo pacman -S --noconfirm git
            ;;
        darwin)
            xcode-select --install 2>/dev/null || true
            ;;
    esac

    log_success "git installed"
}

# ============================================
# Environment Setup
# ============================================

generate_secrets() {
    # Use openssl if available, otherwise use /dev/urandom
    if command -v openssl &> /dev/null; then
        SECRET_KEY=$(openssl rand -hex 32)
        ENCRYPTION_KEY=$(openssl rand -hex 32)
        ENCRYPTION_SALT=$(openssl rand -hex 16)
        DB_PASSWORD=$(openssl rand -base64 24 | tr -d "=+/" | cut -c1-20)
        MYSQL_ROOT_PASSWORD=$(openssl rand -base64 24 | tr -d "=+/" | cut -c1-20)
        REDIS_PASSWORD=$(openssl rand -base64 24 | tr -d "=+/" | cut -c1-20)
    else
        SECRET_KEY=$(head -c 32 /dev/urandom | xxd -p | tr -d '\n')
        ENCRYPTION_KEY=$(head -c 32 /dev/urandom | xxd -p | tr -d '\n')
        ENCRYPTION_SALT=$(head -c 16 /dev/urandom | xxd -p | tr -d '\n')
        DB_PASSWORD=$(head -c 15 /dev/urandom | base64 | tr -d "=+/" | cut -c1-20)
        MYSQL_ROOT_PASSWORD=$(head -c 15 /dev/urandom | base64 | tr -d "=+/" | cut -c1-20)
        REDIS_PASSWORD=$(head -c 15 /dev/urandom | base64 | tr -d "=+/" | cut -c1-20)
    fi
}

create_env_file() {
    # Never clobber (or silently weaken) a config the operator already has:
    # regenerating would replace live DB passwords and secrets. Keep it, but
    # warn when it cannot boot under the pinned production override.
    if [[ -f "$INSTALL_DIR/.env" ]]; then
        log_warning "Existing .env found — keeping it (delete it and re-run to regenerate)"
        # A preserved .env may predate the COMPOSE_FILE pin (or have been
        # hand-written without it). This installer no longer depends on the pin
        # — it passes -f explicitly — but the management commands printed at the
        # end (logs/restart/down/update) are bare `docker compose` calls that do,
        # so append the key when it is ABSENT. Appending only: an existing value
        # is the operator's own and is never rewritten, and no other line in the
        # file is touched (secrets and passwords stay exactly as they are).
        if ! grep -qE '^[[:space:]]*COMPOSE_FILE=' "$INSTALL_DIR/.env"; then
            cat >> "$INSTALL_DIR/.env" << EOF

# Added by the installer: pin the production override so bare
# \`docker compose ...\` commands in this directory layer
# docker-compose.prod.yml on the development base file.
COMPOSE_FILE=$COMPOSE_FILE_LIST
EOF
            log_info "Added COMPOSE_FILE=$COMPOSE_FILE_LIST to your .env"
        elif ! grep -qE '^[[:space:]]*COMPOSE_FILE=.*docker-compose\.prod\.yml' "$INSTALL_DIR/.env"; then
            log_warning "Your .env sets COMPOSE_FILE without docker-compose.prod.yml. This"
            log_warning "installer still deploys the production stack (it passes -f"
            log_warning "explicitly), but your own bare \`docker compose\` commands will"
            log_warning "start the development posture (uvicorn --reload, published backend"
            log_warning "port, docs on). Set COMPOSE_FILE=$COMPOSE_FILE_LIST"
        fi
        if ! grep -qE '^[[:space:]]*SECURITY_REQUIRE_TLS=' "$INSTALL_DIR/.env"; then
            log_warning "Your .env does not set SECURITY_REQUIRE_TLS. docker-compose.prod.yml"
            log_warning "defaults it to TRUE and the backend will REFUSE TO START, because the"
            log_warning "bundled MySQL/Redis do not terminate TLS. Either configure TLS"
            log_warning "(DB_SSL/DB_SSL_CA, REDIS_SSL/REDIS_SSL_CA) or add an explicit"
            log_warning "SECURITY_REQUIRE_TLS=false for the bundled plaintext services."
        fi
        reconcile_frontend_url "$INSTALL_DIR/.env"
        reconcile_allowed_origins "$INSTALL_DIR/.env"
        return
    fi

    log_info "Creating .env file with profile: $PROFILE"

    generate_secrets

    # Set resource limits based on profile
    case "$PROFILE" in
        minimal)
            MYSQL_BUFFER="128M"
            MYSQL_MAX_CONN="100"
            ;;
        standard)
            MYSQL_BUFFER="256M"
            MYSQL_MAX_CONN="200"
            ;;
        full)
            MYSQL_BUFFER="512M"
            MYSQL_MAX_CONN="500"
            ;;
    esac

    cat > "$INSTALL_DIR/.env" << EOF
# ============================================
# THE LOGBOOK - AUTO-GENERATED CONFIGURATION
# ============================================
# Profile: $PROFILE
# Generated: $(date -u +"%Y-%m-%d %H:%M:%S UTC")
# Architecture: $ARCH
# ============================================

# ============================================
# SECURITY KEYS (Auto-generated - DO NOT SHARE)
# ============================================
SECRET_KEY=$SECRET_KEY
ENCRYPTION_KEY=$ENCRYPTION_KEY
ENCRYPTION_SALT=$ENCRYPTION_SALT

# ============================================
# DATABASE
# ============================================
MYSQL_ROOT_PASSWORD=$MYSQL_ROOT_PASSWORD
DB_NAME=the_logbook
DB_USER=logbook_user
DB_PASSWORD=$DB_PASSWORD
DB_HOST=mysql
DB_PORT=3306

# Resource tuning (read by docker-compose.prod.yml)
MYSQL_BUFFER_POOL_SIZE=$MYSQL_BUFFER
MYSQL_MAX_CONNECTIONS=$MYSQL_MAX_CONN

# ============================================
# REDIS
# ============================================
REDIS_HOST=redis
REDIS_PORT=6379
REDIS_PASSWORD=$REDIS_PASSWORD

# ============================================
# APPLICATION
# ============================================
APP_NAME=The Logbook
VERSION=1.0.0
ENVIRONMENT=production
DEBUG=false

# Pin the production compose override so every bare \`docker compose ...\` command
# in this directory (start, update, logs, restart) layers docker-compose.prod.yml
# on top of the development base file — hardened posture (no --reload, docs off,
# HTTPS/TLS enforced, backend port unpublished, trusted-proxy IPs set).
COMPOSE_FILE=$COMPOSE_FILE_LIST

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

# ============================================
# NETWORK
# ============================================
# The public site's origin. The backend accepts requests only for the hosts
# listed here (plus localhost), so this must name the address members use.
ALLOWED_ORIGINS=$(url_origin "$PUBLIC_URL")
# Every link in outgoing email (password resets, ballots, reminders) is built
# from this. Set it to the address members open the site at.
FRONTEND_URL=${PUBLIC_URL}
FRONTEND_PORT=3000
BACKEND_PORT=3001

# ============================================
# TIMEZONE
# ============================================
TZ=${TZ:-UTC}

# ============================================
# MODULES
# ============================================
# Modules are enabled per organization at runtime (organization settings →
# enabled_modules); there are no MODULE_*_ENABLED deployment flags.
EOF

    # The file holds every secret the installation has, the encryption key
    # among them: readable by its owner only.
    chmod 600 "$INSTALL_DIR/.env"
    log_success ".env file created"
    log_warning "SECURITY_REQUIRE_TLS=false written to .env: the bundled MySQL/Redis do"
    log_warning "not terminate TLS, so DB/cache traffic on the internal Docker network is"
    log_warning "NOT encrypted. If you use external data services, enable DB_SSL/REDIS_SSL"
    log_warning "(+ CA certs) and set SECURITY_REQUIRE_TLS=true."
}

random_password() {
    head -c 32 /dev/urandom | base64 | tr -d "=+/\n" | cut -c1-24
}

# The full profile's services are recorded in .env, so the plain
# `docker compose` commands printed at the end include them too, and each gets
# a password: neither has a default one. Values already there are kept.
enable_full_profile() {
    local env_file="$INSTALL_DIR/.env" profiles tmp name
    [[ "$PROFILE" == "full" ]] || return 0
    profiles=$(sed -n 's/^[[:space:]]*COMPOSE_PROFILES=//p' "$env_file" | tail -n 1)
    for name in with-search with-s3; do
        case ",$profiles," in
            *",$name,"*) ;;
            *) profiles="${profiles:+$profiles,}$name" ;;
        esac
    done
    tmp=$(mktemp)
    grep -vE '^[[:space:]]*COMPOSE_PROFILES=' "$env_file" > "$tmp" || true
    printf 'COMPOSE_PROFILES=%s\n' "$profiles" >> "$tmp"
    for name in ELASTIC_PASSWORD MINIO_ROOT_USER MINIO_ROOT_PASSWORD; do
        if ! grep -qE "^[[:space:]]*$name=." "$tmp"; then
            if [[ "$name" == "MINIO_ROOT_USER" ]]; then
                echo "$name=logbook" >> "$tmp"
            else
                echo "$name=$(random_password)" >> "$tmp"
            fi
        fi
    done
    cat "$tmp" > "$env_file"
    rm -f "$tmp"
}

# ============================================
# Docker Compose Selection
# ============================================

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
    local ssl_dir="$INSTALL_DIR/infrastructure/nginx/ssl"
    if [[ ! -f "$INSTALL_DIR/docker-compose.proxy.yml" ]]; then
        log_error "Your .env pins docker-compose.proxy.yml, but this checkout has no such file."
        return 1
    fi
    if [[ ! -s "$ssl_dir/fullchain.pem" || ! -s "$ssl_dir/privkey.pem" ]]; then
        log_error "Your .env pins docker-compose.proxy.yml, which puts the bundled nginx"
        log_error "in front of the app as the only way in, but $ssl_dir"
        log_error "does not hold fullchain.pem and privkey.pem. nginx will not start"
        log_error "without them. Nothing has been built or started. See \"Docker Compose"
        log_error "production profile\" in docs/DEPLOYMENT.md, or remove the file from COMPOSE_FILE."
        return 1
    fi
    return 0
}

select_compose_file() {
    # Every `docker compose` call below passes COMPOSE_FILE_ARGS (-f base -f
    # prod) rather than relying on COMPOSE_FILE from .env: CLI -f flags win over
    # the environment, so the selection holds even for a preserved .env that
    # never had the key. The .env pin (see create_env_file) exists only for the
    # operator's later bare `docker compose ...` commands.
    # A native ARM host already picks its own images. Forcing the platform is
    # only for --arm on another kind of machine.
    if [[ "$FORCE_ARM" == "true" && "$DOCKER_ARCH" != "arm64" ]]; then
        log_info "Building for ARM (--arm)"
        export DOCKER_DEFAULT_PLATFORM="linux/arm64"
    fi

    # The -f list above is authoritative and ignores COMPOSE_FILE, so an
    # operator who opted into the bundled proxy there would otherwise get
    # port 3000 published again by every re-run of this script.
    PROXY_MODE=false
    if env_pins_proxy_override "$INSTALL_DIR/.env"; then
        require_proxy_certificates || exit 1
        COMPOSE_FILE_ARGS+=(-f docker-compose.proxy.yml)
        PROXY_MODE=true
    fi

    log_info "Compose files: ${COMPOSE_FILE_ARGS[*]}, Profile: $PROFILE"
}

# ============================================
# Installation
# ============================================

# The one-line command runs in whatever folder the shell is in, often a home
# folder, and git only clones into an empty one.
resolve_install_dir() {
    local chosen="$INSTALL_DIR"
    INSTALL_DIR="${chosen:-$(pwd)}"
    if [[ -f "$INSTALL_DIR/docker-compose.yml" ]] || [[ -z "$(ls -A "$INSTALL_DIR" 2>/dev/null)" ]]; then
        return 0
    fi
    if [[ -z "$chosen" && "$INSTALL_DIR" != */the-logbook ]]; then
        INSTALL_DIR="$INSTALL_DIR/the-logbook"
        if [[ -f "$INSTALL_DIR/docker-compose.yml" ]] || [[ -z "$(ls -A "$INSTALL_DIR" 2>/dev/null)" ]]; then
            return 0
        fi
    fi
    log_error "$INSTALL_DIR has other files in it. Choose an empty or new folder"
    log_error "with --dir <path>."
    return 1
}

clone_or_update_repo() {
    if [[ -f "$INSTALL_DIR/docker-compose.yml" ]]; then
        log_info "Repository already exists, pulling latest changes..."
        cd "$INSTALL_DIR"
        git pull origin main || log_warning "Could not pull latest changes"
    else
        log_info "Cloning The Logbook repository..."
        git clone https://github.com/thegspiro/the-logbook.git "$INSTALL_DIR"
        cd "$INSTALL_DIR"
    fi
}

# Docker creates a missing bind-mount folder as root, which leaves the login
# user unable to run scripts/backup-keygen.sh or scripts/tls-setup.sh later.
# Mode 755 whatever the umask: the containers read these as other users.
create_mount_folders() {
    local folder tls_dir
    tls_dir=$(sed -n 's/^[[:space:]]*TLS_DIR=//p' "$INSTALL_DIR/.env" 2>/dev/null | tail -n 1 | tr -d "\"'\r")
    tls_dir="${tls_dir:-./tls}"
    [[ "$tls_dir" == /* ]] || tls_dir="$INSTALL_DIR/$tls_dir"
    for folder in "$INSTALL_DIR/backup-keys" "$tls_dir" "$tls_dir/mysql" "$tls_dir/redis" "$tls_dir/backend" "$tls_dir/backup"; do
        [[ -d "$folder" ]] || install -d -m 755 "$folder"
    done
}

start_services() {
    log_info "Starting services..."

    cd "$INSTALL_DIR"
    create_mount_folders

    docker compose "${COMPOSE_FILE_ARGS[@]}" build
    docker compose "${COMPOSE_FILE_ARGS[@]}" up -d

    log_success "Services started"
}

wait_for_services() {
    log_info "Waiting for services to be healthy..."

    local max_attempts=30
    local attempt=0

    while [[ $attempt -lt $max_attempts ]]; do
        # The same probe as the backend image's own HEALTHCHECK
        # (backend/Dockerfile): the image has no curl, so a curl here failed
        # on every attempt and every install waited out the full timeout.
        # Requests is a backend dependency, and a non-200 answer is not ready.
        if docker compose "${COMPOSE_FILE_ARGS[@]}" exec -T backend python -c "import requests; r = requests.get('http://localhost:3001/health', timeout=5); exit(0 if r.status_code == 200 else 1)" > /dev/null 2>&1; then
            log_success "Backend is healthy"
            break
        fi
        attempt=$((attempt + 1))
        echo -n "."
        sleep 5
    done
    echo

    if [[ $attempt -eq $max_attempts ]]; then
        log_warning "Services may still be starting. Check logs with: docker compose logs -f"
    fi
}

print_success_message() {
    echo
    echo -e "${GREEN}╔════════════════════════════════════════════════════════════╗${NC}"
    echo -e "${GREEN}║           Installation Complete!                            ║${NC}"
    echo -e "${GREEN}╚════════════════════════════════════════════════════════════╝${NC}"
    echo
    echo -e "${CYAN}Access your installation:${NC}"
    if [[ "$PROXY_MODE" == "true" ]]; then
        echo -e "  Frontend:  ${GREEN}https://<your domain>${NC} (through the bundled nginx; port 3000 is not published)"
    else
        echo -e "  On this machine: ${GREEN}http://localhost:3000${NC}"
        echo -e "  For members:     ${GREEN}$(sed -n 's/^[[:space:]]*FRONTEND_URL=//p' "$INSTALL_DIR/.env" | tail -n 1)${NC}"
        echo "  The members' address works once an HTTPS reverse proxy in front of port"
        echo "  3000 answers on it; signing in needs HTTPS. See docs/DEPLOYMENT.md."
    fi
    echo -e "  The backend and its API docs are not published in the production configuration."
    echo
    echo -e "${CYAN}Useful commands:${NC}"
    echo -e "  View logs:       ${YELLOW}docker compose logs -f${NC}"
    echo -e "  Stop services:   ${YELLOW}docker compose down${NC}"
    echo -e "  Restart:         ${YELLOW}docker compose restart${NC}"
    echo -e "  Update:          ${YELLOW}git pull && docker compose up -d --build${NC}"
    echo
    echo -e "${CYAN}Configuration:${NC}"
    echo -e "  Profile:         ${GREEN}$PROFILE${NC}"
    echo -e "  Architecture:    ${GREEN}$ARCH${NC}"
    echo -e "  Config file:     ${GREEN}$INSTALL_DIR/.env${NC}"
    echo
    echo -e "${YELLOW}Encryption key — do this now:${NC}"
    echo "  Every stored file and sensitive field is encrypted with ENCRYPTION_KEY and"
    echo "  ENCRYPTION_SALT in $INSTALL_DIR/.env. Copy both to a password manager or a"
    echo "  sealed record, somewhere other than this server and its backups. Lose them"
    echo "  and no backup can be read; keep them with the backups and anyone holding a"
    echo "  backup can read it. Setup asks you to confirm this. See docs/BACKUP.md."
    echo
    if [[ "$INSTALL_DOCKER" == "true" ]] && [[ "$OS_FAMILY" != "darwin" ]]; then
        echo -e "${YELLOW}Note: You may need to log out and back in for Docker group changes.${NC}"
        echo
    fi
}

show_help() {
    cat << EOF
The Logbook - Universal Installation Script

USAGE:
    $0 [OPTIONS]

OPTIONS:
    --profile <name>    Resource profile: minimal, standard (default), full, auto
                        - minimal: 3GB RAM (small VPS)
                        - standard: 4GB RAM (typical deployment)
                        - full: 8GB+ RAM (also starts Elasticsearch and MinIO)
                        - auto: Auto-detect based on available memory

    --arm               Build ARM64 images on another kind of machine
    --no-docker         Skip Docker installation
    --dir <path>        Installation directory (default: the current directory when
                        it is empty or a checkout, otherwise ./the-logbook)
    --public-url <url>  Required. Address members open the site at (for
                        example https://logbook.example.org). Written to
                        FRONTEND_URL, which every link in outgoing email is
                        built from; the backend refuses to start in production
                        while it points at this machine. Also read from the
                        LOGBOOK_PUBLIC_URL environment variable. May be omitted
                        only when an existing .env already sets a public
                        FRONTEND_URL.
    --help              Show this help message

EXAMPLES:
    # Standard installation
    $0 --public-url https://logbook.example.org

    # Minimal profile for a small server
    $0 --public-url https://logbook.example.org --profile minimal

    # With the Elasticsearch and MinIO services
    $0 --public-url https://logbook.example.org --profile full

    # Custom directory
    $0 --public-url https://logbook.example.org --dir /opt/the-logbook

    # A LAN-only install still needs an address other machines can reach
    $0 --public-url http://192.168.1.50:3000

SUPPORTED PLATFORMS:
    - Linux: Ubuntu, Debian, Fedora, CentOS, RHEL, Rocky, AlmaLinux, Alpine, Arch
    - macOS: Intel and Apple Silicon
    - Windows: WSL2 (Windows Subsystem for Linux)
    - Architectures: x86_64, ARM64

For more information: https://github.com/thegspiro/the-logbook
EOF
}

# ============================================
# Main
# ============================================

parse_args() {
    while [[ $# -gt 0 ]]; do
        case "$1" in
            --profile)
                case "${2:-}" in
                    minimal|standard|full|auto) ;;
                    *)
                        log_error "--profile must be minimal, standard, full or auto (got: ${2:-nothing})"
                        exit 1
                        ;;
                esac
                PROFILE="$2"
                shift 2
                ;;
            --arm)
                FORCE_ARM=true
                shift
                ;;
            --no-docker)
                INSTALL_DOCKER=false
                shift
                ;;
            --dir)
                if [[ $# -lt 2 || -z "$2" ]]; then
                    log_error "--dir needs a folder, for example --dir /opt/the-logbook"
                    exit 1
                fi
                INSTALL_DIR="$2"
                shift 2
                ;;
            --public-url)
                if [[ $# -lt 2 || -z "$2" ]]; then
                    log_error "--public-url needs a value, for example --public-url https://logbook.example.org"
                    exit 1
                fi
                PUBLIC_URL="$2"
                shift 2
                ;;
            --help|-h)
                show_help
                exit 0
                ;;
            *)
                log_error "Unknown option: $1"
                show_help
                exit 1
                ;;
        esac
    done
}

main() {
    parse_args "$@"
    resolve_install_dir || exit 1

    # Validated before anything is installed, so a mistyped address fails fast.
    PUBLIC_URL="${PUBLIC_URL%/}"
    if [[ -n "$PUBLIC_URL" ]]; then
        validate_public_url "$PUBLIC_URL" || exit 1
    fi
    require_public_url || exit 1

    print_banner

    # Detection
    detect_os
    detect_architecture
    detect_memory
    check_requirements

    # Installation
    if [[ "$INSTALL_DOCKER" == "true" ]]; then
        install_docker
    fi
    require_docker || exit 1
    install_git

    # Setup
    clone_or_update_repo
    create_env_file
    enable_full_profile
    select_compose_file

    # Start
    start_services
    wait_for_services

    print_success_message
}

main "$@"
