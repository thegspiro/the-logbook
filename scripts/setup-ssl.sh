#!/bin/bash

# ============================================
# THE LOGBOOK - SSL/HTTPS SETUP SCRIPT
# ============================================
# Automates SSL certificate setup with Let's Encrypt
# Configures Nginx for HTTPS
#
# Usage:
#   ./setup-ssl.sh yourdomain.com admin@yourdomain.com [--docker|--traditional]
#
# The nginx on this host terminates TLS for one of two layouts, detected
# automatically or named with a flag:
#   --docker       the Compose stack: everything goes to the frontend container
#                  on port 3000, which forwards /api itself (the production
#                  override does not publish the backend's 3001)
#   --traditional  install.sh --traditional: the built frontend is served from
#                  frontend/dist on 127.0.0.1:3000 and /api goes to the backend
#                  on 127.0.0.1:3001
#
# Requirements:
#   - Domain name (and www.<domain>) pointing to this server
#   - Nginx installed
#   - Port 80 and 443 open
# ============================================

set -e

# Colors
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m'

print_success() { echo -e "${GREEN}✓ $1${NC}"; }
print_error() { echo -e "${RED}✗ $1${NC}"; }
print_warning() { echo -e "${YELLOW}⚠ $1${NC}"; }
print_info() { echo -e "${BLUE}ℹ $1${NC}"; }

usage() {
    print_error "Usage: $0 <domain> <email> [--docker|--traditional] [--port <port>]"
    echo "Example: $0 yourdomain.com admin@yourdomain.com"
    echo "One install per department, several on one host (docs/DEPARTMENT_INSTALLS.md):"
    echo "  $0 alpha.logbook.example.org admin@example.org --docker --port 3100"
}

# The domain is substituted into nginx config with sed, so it must be a plain
# hostname: letters, digits, dots and hyphens.
valid_domain() {
    [[ "$1" =~ ^[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?)+$ ]]
}

# install.sh --traditional writes this unit; the Compose stack names its
# frontend container intranet-frontend.
detect_mode() {
    if [[ -f /etc/systemd/system/logbook-backend.service ]]; then
        echo traditional
        return 0
    fi
    if command -v docker >/dev/null 2>&1 \
        && docker ps --format '{{.Names}}' 2>/dev/null | grep -qx intranet-frontend; then
        echo docker
        return 0
    fi
    return 1
}

# Port 80 only, answering the ACME challenge, so certbot can issue the
# certificate before the HTTPS server block (which names the certificate
# files) is installed; `nginx -t` rejects that block while they are missing.
render_acme_config() {
    local domain="$1" names="$1 www.$1"
    [[ -n "${2:-}" ]] && names="$domain"
    cat <<EOF
server {
    listen 80;
    listen [::]:80;
    server_name $names;

    location /.well-known/acme-challenge/ {
        root /var/www/certbot;
    }

    location / {
        return 404;
    }
}
EOF
}

# The host config, for either layout. In Docker mode the backend is reachable
# only through the frontend container, whose nginx already forwards /api,
# /health and the docs, so the API upstream points at 3000 as well.
render_site_config() {
    local mode="$1" domain="$2" project_dir="$3"
    local upstream_api="127.0.0.1:3001"
    [[ "$mode" == "docker" ]] && upstream_api="127.0.0.1:3000"
    sed -e "s/yourdomain\.com/$domain/g" \
        -e "s/^    server 127\.0\.0\.1:3001 max_fails/    server $upstream_api max_fails/" \
        "$project_dir/infrastructure/nginx/nginx.conf"
}

# One install per department, several on one host: each department's
# install publishes its frontend on its own loopback port
# (docker-compose.department.yml) and gets its own site file for its own
# hostname. nginx.conf's http-level definitions -- the access-log map and the
# rate-limit zones -- may be declared only once per nginx, so they go into one
# shared file and each department's site carries only the part from its
# upstreams down, with the upstreams renamed after the department's loopback
# port, which no two departments on a host share, so two sites' do not clash. A department's hostname is its own subdomain, so www is not
# added. The rate limits stay per client address across the host's
# departments, which is what they were sized for: one station's members.
DEPARTMENT_MARKER="# Upstream backends"

render_shared_config() {
    local project_dir="$1"
    echo "# The Logbook: http-level definitions shared by every department's site."
    echo "# Written by scripts/setup-ssl.sh --port; do not edit by hand."
    sed -n "1,/^$DEPARTMENT_MARKER\$/p" "$project_dir/infrastructure/nginx/nginx.conf" \
        | sed '$d'
}

render_department_site_config() {
    local domain="$1" port="$2" project_dir="$3"
    sed -n "/^$DEPARTMENT_MARKER\$/,\$p" "$project_dir/infrastructure/nginx/nginx.conf" \
        | sed -e "s/yourdomain\.com/$domain/g" \
            -e "s/ www\.$domain;/;/" \
            -e "s/^    server 127\.0\.0\.1:300[01]\( \|;\)/    server 127.0.0.1:$port\1/" \
            -e "s/\bbackend_api\b/backend_api_$port/g" \
            -e "s/\bfrontend_app\b/frontend_app_$port/g"
}

# Traditional mode only: the frontend container's own config, run on the host
# so the built app is served on 127.0.0.1:3000 with the same caching, PWA and
# branded-icon rules it has in Docker. The department's public website, the
# config's second listener, moves to 127.0.0.1:3002 the same way: on a host it
# must not open a plaintext port on every interface, and the host's own nginx
# is what faces the public. Three adjustments beyond the addresses:
# the map variable is renamed so each site keeps its own definition rather
# than both sharing the host config's name; the `main` log format exists in the nginx:alpine image but not in a
# Debian/Ubuntu nginx, so the built-in `combined` is used; and it logs to its
# own file, since the public-facing site already logs every request.
render_frontend_config() {
    local project_dir="$1"
    sed -e 's/^    listen 80;/    listen 127.0.0.1:3000;/' \
        -e 's/^    listen 8080;/    listen 127.0.0.1:3002;/' \
        -e "s#root /usr/share/nginx/html;#root $project_dir/frontend/dist;#" \
        -e 's#http://backend:3001#http://127.0.0.1:3001#g' \
        -e 's/\$access_loggable/$frontend_access_loggable/g' \
        -e 's#access_log /var/log/nginx/access.log main #access_log /var/log/nginx/logbook_frontend_access.log combined #' \
        "$project_dir/frontend/nginx.conf"
}

reload_nginx() {
    if nginx -t; then
        print_success "Nginx configuration valid"
    else
        print_error "Nginx configuration invalid"
        exit 1
    fi
    systemctl reload nginx
    print_success "Nginx reloaded"
}

main() {
    local mode=""
    local port=""
    local positional=()
    while [[ $# -gt 0 ]]; do
        case "$1" in
            --docker) mode="docker" ;;
            --traditional) mode="traditional" ;;
            --port) [[ $# -ge 2 ]] || { usage; exit 1; }; port="$2"; shift ;;
            --port=*) port="${1#--port=}" ;;
            -*) usage; exit 1 ;;
            *) positional+=("$1") ;;
        esac
        shift
    done
    if [[ ${#positional[@]} -ne 2 ]]; then
        usage
        exit 1
    fi

    DOMAIN="${positional[0]}"
    EMAIL="${positional[1]}"
    SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
    PROJECT_DIR="$(dirname "$SCRIPT_DIR")"

    if ! valid_domain "$DOMAIN"; then
        print_error "'$DOMAIN' is not a valid domain name (example: logbook.yourdept.org)"
        exit 1
    fi

    local site="logbook"
    if [[ -n "$port" ]]; then
        if [[ ! "$port" =~ ^[0-9]+$ ]] || (( port < 1024 || port > 65535 )); then
            print_error "--port must be the install's FRONTEND_PORT, 1024-65535"
            exit 1
        fi
        if [[ "$mode" == "traditional" ]]; then
            print_error "--port is for department installs, which run the Compose stack (--docker)"
            exit 1
        fi
        mode="docker"
        site="logbook-$DOMAIN"
    fi

    # Everything from here on changes the host.
    if [[ $EUID -ne 0 ]]; then
        print_error "This script must be run with sudo"
        exit 1
    fi

    if [[ -n "$port" && -e /etc/nginx/sites-enabled/logbook ]]; then
        print_error "/etc/nginx/sites-enabled/logbook is a single-install site; it would clash with department sites."
        print_error "Move that install to its own department site first (docs/DEPARTMENT_INSTALLS.md)."
        exit 1
    fi

    if [[ -z "$mode" ]] && ! mode="$(detect_mode)"; then
        print_error "Could not tell how The Logbook is installed on this server."
        print_error "Run again with --docker (Compose stack) or --traditional (install.sh --traditional)."
        exit 1
    fi
    print_info "Configuring nginx for the $mode installation"

    if [[ "$mode" == "traditional" ]]; then
        local dist="$PROJECT_DIR/frontend/dist"
        if [[ ! -f "$dist/index.html" ]]; then
            print_error "$dist/index.html not found. Build the frontend first:"
            print_error "  cd $PROJECT_DIR/frontend && npm run build"
            exit 1
        fi
        # nginx's workers run as www-data and must be able to read the build,
        # which a home directory's default permissions often prevent.
        if id www-data >/dev/null 2>&1 \
            && ! runuser -u www-data -- test -r "$dist/index.html"; then
            print_error "nginx (www-data) cannot read $dist."
            print_error "Give it access to the directories above it (e.g. chmod o+x on each), or move the install."
            exit 1
        fi
    fi

    print_info "Setting up SSL for $DOMAIN..."

    # Install certbot if not installed
    if ! command -v certbot &> /dev/null; then
        print_info "Installing certbot..."
        apt-get update
        apt-get install -y certbot
        print_success "Certbot installed"
    else
        print_success "Certbot already installed"
    fi

    mkdir -p /var/www/certbot

    # Obtain the certificate first, over a port-80-only site.
    if [[ ! -f "/etc/letsencrypt/live/$DOMAIN/fullchain.pem" ]]; then
        print_info "Obtaining SSL certificate from Let's Encrypt..."
        local cert_names=(-d "$DOMAIN" -d "www.$DOMAIN")
        [[ -n "$port" ]] && cert_names=(-d "$DOMAIN")
        print_warning "Make sure DNS records for ${cert_names[*]//-d /} point to this server"
        read -r -p "Press Enter to continue..."

        render_acme_config "$DOMAIN" "$port" > "/etc/nginx/sites-available/$site"
        ln -sf "/etc/nginx/sites-available/$site" /etc/nginx/sites-enabled/
        reload_nginx

        certbot certonly --webroot \
            -w /var/www/certbot \
            "${cert_names[@]}" \
            --non-interactive \
            --agree-tos \
            --email "$EMAIL"
        print_success "SSL certificate obtained"
    else
        print_success "Certificate for $DOMAIN already present"
    fi

    # Install the full configuration, now that the certificate exists.
    print_info "Updating Nginx configuration..."
    if [[ -n "$port" ]]; then
        render_shared_config "$PROJECT_DIR" > /etc/nginx/conf.d/logbook-shared.conf
        render_department_site_config "$DOMAIN" "$port" "$PROJECT_DIR" > "/etc/nginx/sites-available/$site"
    else
        render_site_config "$mode" "$DOMAIN" "$PROJECT_DIR" > /etc/nginx/sites-available/logbook
    fi
    ln -sf "/etc/nginx/sites-available/$site" /etc/nginx/sites-enabled/
    if [[ "$mode" == "traditional" ]]; then
        render_frontend_config "$PROJECT_DIR" > /etc/nginx/sites-available/logbook-frontend
        ln -sf /etc/nginx/sites-available/logbook-frontend /etc/nginx/sites-enabled/
    else
        rm -f /etc/nginx/sites-enabled/logbook-frontend
    fi
    reload_nginx

    # Set up automatic renewal
    print_info "Setting up automatic certificate renewal..."

    # Create systemd timer for renewal
    cat > /etc/systemd/system/certbot-renewal.service <<'EOF'
[Unit]
Description=Certbot Renewal

[Service]
Type=oneshot
ExecStart=/usr/bin/certbot renew --quiet --post-hook "systemctl reload nginx"
EOF

    cat > /etc/systemd/system/certbot-renewal.timer <<'EOF'
[Unit]
Description=Run certbot renewal twice daily

[Timer]
OnCalendar=*-*-* 00,12:00:00
RandomizedDelaySec=3600
Persistent=true

[Install]
WantedBy=timers.target
EOF

    # Enable and start timer
    systemctl daemon-reload
    systemctl enable certbot-renewal.timer
    systemctl start certbot-renewal.timer

    print_success "Automatic renewal configured"

    # Test certificate
    print_info "Testing SSL configuration..."

    if openssl s_client -connect "$DOMAIN:443" -servername "$DOMAIN" </dev/null 2>/dev/null | grep -q "Verify return code: 0"; then
        print_success "SSL certificate is valid and properly installed"
    else
        print_warning "SSL certificate validation returned warnings (this may be normal initially)"
    fi

    # Display certificate info
    certbot certificates

    print_success "SSL setup complete!"
    print_info "Your site is now accessible at: https://$DOMAIN"
    print_info "Certificate will auto-renew before expiration"

    # Security recommendations
    echo -e "\n${BLUE}========================================${NC}"
    echo -e "${BLUE}Security Recommendations${NC}"
    echo -e "${BLUE}========================================${NC}"
    cat <<EOF

1. Test your SSL configuration:
   https://www.ssllabs.com/ssltest/analyze.html?d=$DOMAIN

2. Enable HSTS preloading:
   https://hstspreload.org/

3. Configure firewall:
   sudo ufw allow 80/tcp
   sudo ufw allow 443/tcp
   sudo ufw enable

4. Set up monitoring:
   - Monitor certificate expiration
   - Set up log monitoring
   - Enable intrusion detection

5. Regular maintenance:
   - Update system packages regularly
   - Review nginx logs
   - Monitor for suspicious activity

For more information, see SECURITY.md in the repository root
EOF
}

# Run only when executed, so the functions above can be sourced by tests.
if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
    main "$@"
fi
