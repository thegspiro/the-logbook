# The Logbook - Deployment Guide

This guide provides step-by-step instructions for deploying The Logbook platform. Whether you're a beginner or experienced developer, we've got you covered!

> **Hosting departments yourself?** The Logbook is run as **one install per
> department**, each with its own directory, secrets, database, backups and
> hostname, several of them on one host if you like. Follow
> [DEPARTMENT_INSTALLS.md](DEPARTMENT_INSTALLS.md) for each new department; it
> is the procedure, start to finish. This guide covers a single install and the
> settings both share.

## Table of Contents

1. [Quick Start (Recommended)](#quick-start-docker)
2. [System Requirements](#system-requirements)
3. [Deployment Options](#deployment-options)
4. [Security Checklist](#security-checklist)
5. [Post-Deployment](#post-deployment)
6. [Troubleshooting](#troubleshooting)

---

## Quick Start (Docker)

<!-- video: 01-install-01-quick-install.mp4 -->
<!-- /video -->

**For beginners:** This is the easiest and recommended method!

### Prerequisites

- A server or computer running Ubuntu 20.04+ or Debian 11+
- Sudo/administrative access
- Internet connection

### Installation Steps

1. **Download the Platform**

   ```bash
   git clone https://github.com/thegspiro/the-logbook.git
   cd the-logbook
   ```

2. **Run the Installation Script**

   ```bash
   chmod +x install.sh
   ./install.sh
   ```

3. **Choose Installation Type**
   - Select option `1` for Docker (recommended)
   - The script will automatically:
     - Install Docker and Docker Compose
     - Generate secure passwords
     - Ask for the public URL members will use, and write it to `FRONTEND_URL`
       (every link in outgoing email is built from it; an answer is required,
       and a `localhost` address is refused)
     - Set up the database
     - Start all services

4. **Set Up HTTPS and Open the Application**
   - Put an [HTTPS reverse proxy](../wiki/Deployment-Production.md#https-and-reverse-proxy)
     in front of port 3000.
   - When it writes a new `.env`, the installer adds the public URL's origin
     (scheme, hostname and optional port) to `ALLOWED_ORIGINS`; the backend
     refuses requests under any other hostname. If members reach the site at
     more than one address, add each origin there and run
     `docker compose up -d` to apply it.
   - Open the public HTTPS URL to complete onboarding. The API is at
     `/api/v1` on the same origin; the production override does not publish
     the backend port.

---

## System Requirements

### Minimum Requirements

- **CPU:** 2 cores
- **RAM:** 4 GB
- **Storage:** 20 GB
- **OS:** Ubuntu 20.04+ or Debian 11+

### Recommended for Production

- **CPU:** 4+ cores
- **RAM:** 8+ GB
- **Storage:** 50+ GB SSD
- **OS:** Ubuntu 22.04 LTS

### Software Requirements

All software will be automatically installed by the installation script:

- Docker 20.10+
- Docker Compose v2.24.4+ (`docker-compose.prod.yml` uses the `!override` and
  `!reset` tags, which older Compose rejects)
- Git
- OpenSSL

---

## Deployment Options

### Option 1: Docker Deployment (Recommended)

**Best for:** Most users, easy setup, consistent environments

**Advantages:**

- ✅ One-command setup
- ✅ Isolated environment
- ✅ Easy updates and rollbacks
- ✅ Works on any server
- ✅ Automatic service management

**Steps:**

```bash
./install.sh --docker

# Unattended: give the address members use, for links in outgoing email
./install.sh --docker --public-url https://logbook.example.org
```

`--public-url` (or `LOGBOOK_PUBLIC_URL`) sets `FRONTEND_URL`. Without it the
script asks when run from a terminal and will not accept a blank answer; with
no terminal it stops before installing anything. A `localhost` or `127.0.0.1`
URL is refused. On an existing `.env` it asks only when the value is missing or
still `localhost` — a kept `.env` with a public `FRONTEND_URL` needs nothing.
A production backend refuses to start with a loopback `FRONTEND_URL` — unless `ALLOWED_ORIGINS` names a public address, in which case the first such origin is used for links instead (logged at startup; 2026-09-25); see
[UPGRADING.md](UPGRADING.md#frontend_url-must-be-a-public-address-2026-09-25).

> **Production hardening.** `./install.sh --docker` configures a production
> deployment: it sets `ENVIRONMENT=production` and pins
> `COMPOSE_FILE=docker-compose.yml:docker-compose.prod.yml` in `.env`, so every
> `docker compose ...` command below automatically layers the hardened override
> (no `--reload`, API docs disabled, HTTPS/TLS enforced, backend port not
> published). If you deploy **manually** without the installer, either set that
> same `COMPOSE_FILE` line in your `.env`, or pass the override explicitly:
> `docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d`.
> The base `docker-compose.yml` alone is a **development** configuration and
> skips the startup security gate.

**Managing Services:**

```bash
# Start all services
docker compose up -d

# Stop all services
docker compose down

# View logs
docker compose logs -f

# Restart a service
docker compose restart backend

# Update the application
git pull
docker compose build
docker compose up -d
```

**Run a published release instead of building** _(2026-12-06; updated 2026-12-15)_. From
**1.0.0-rc.2** on (rc.1 was never tagged or published), each approved release tag publishes ready-built backend and
frontend images to GitHub Container Registry
(`ghcr.io/thegspiro/the-logbook-backend` and `-frontend`, amd64 and arm64).
To run one, check out the matching release tag, add the shipped
`docker-compose.release.yml` overlay and name the version in `.env`:

```dotenv
COMPOSE_FILE=docker-compose.yml:docker-compose.prod.yml:docker-compose.release.yml
LOGBOOK_VERSION=1.0.0-rc.2
```

Then `docker compose pull backend frontend`, run the preflight with
`--pull never`, and start with `docker compose up -d --no-build`. Check
`/health` reads `"ready":true` and `/version.json` names the version you
pinned. The overlay only swaps the build for the published image; it does
not change the database or start a second stack. A release candidate is for
a department pilot, not general use. Full procedure, including backup and
rollback: [RELEASING.md](RELEASING.md).

---

### Option 2: Traditional Server Deployment

**Best for:** Advanced users who want full control

**Needs Python 3.13 or newer.** Debian 13 and Ubuntu 25.04 or later include
it. On an older release, install `python3.13` and `python3.13-venv` first (on
Ubuntu, for example, from the deadsnakes PPA). The script checks before it
installs anything and stops with this explanation if no suitable Python is
found; it does not add package sources itself.

**Also needs Node.js 22.22.1 or newer with npm 10 or newer** — the script builds the
frontend with `npm run build`, and `frontend/package.json` declares those
engines. The script installs the distribution's `nodejs` and `npm` packages
without checking their versions, and most distributions ship an older pair, so
install a current Node.js first (for example from NodeSource or with `nvm`) and
confirm with `node --version` and `npm --version`.

**Steps:**

1. **Run Installation Script**

   ```bash
   ./install.sh --traditional
   ```

2. **Verify Services**

   ```bash
   sudo systemctl status logbook-backend
   sudo systemctl status mysql
   sudo systemctl status redis
   ```

3. **Configure Nginx and HTTPS**

   ```bash
   sudo ./scripts/setup-ssl.sh yourdomain.com admin@yourdomain.com --traditional
   ```

   This serves the built frontend from `frontend/dist` on `127.0.0.1:3000`,
   sends `/api` to the backend on `127.0.0.1:3001`, and obtains a Let's Encrypt
   certificate — see [Automatic SSL Setup](#automatic-ssl-setup-lets-encrypt).

---

### Option 3: Cloud Platform Deployment

#### AWS Deployment

The recommended AWS deployment is **ECS on EC2**, built by the CDK app in
`infrastructure/aws/`: follow
[The Logbook on AWS: ECS on EC2](deployment/aws-ecs.md) _(2026-12-21)_.

To run the Docker Compose stack on one EC2 instance instead, follow the
[AWS Deployment Guide](deployment/aws.md) for an EC2 installation,
including DNS and HTTPS. It covers both the bundled database and Redis and
[Amazon RDS with ElastiCache](deployment/aws.md#method-2-ec2--rds--elasticache-production).

#### Azure Deployment

Follow the [Azure Deployment Guide](deployment/azure.md). It covers a single
Azure VM running the whole stack, and a VM backed by Azure Database for MySQL
and Azure Managed Redis through `docker-compose.external-services.yml`, with
private networking, verified TLS, encrypted backups to Blob Storage, moving an
existing installation, and the Azure-specific pitfalls. Read its
[Pitfalls](deployment/azure.md#pitfalls) before you start: among them, the
backend refuses to start on a database that holds data but no
`alembic_version` row.

#### Digital Ocean Deployment

Follow the [DigitalOcean Deployment Guide](deployment/digitalocean.md). It
covers a single Droplet running the whole stack, and a Droplet backed by
DigitalOcean Managed MySQL and Managed Valkey through
`docker-compose.external-services.yml`, with a VPC, a Cloud Firewall, verified
TLS, encrypted backups to Spaces, moving an existing installation, and the
DigitalOcean-specific pitfalls. Read its
[Pitfalls](deployment/digitalocean.md#pitfalls) before you start: among them,
DigitalOcean blocks outbound mail ports on Droplets by default, so the app
sends no email until it uses a relay on another port, and the backend refuses
to start on a database that holds data but no `alembic_version` row.

#### Google Cloud Platform (GCP)

Follow the [Google Cloud Deployment Guide](deployment/gcp.md). It covers a
single Compute Engine VM running the whole stack, and a VM backed by Cloud SQL
for MySQL and Memorystore for Redis through
`docker-compose.external-services.yml`, with a private network, verified TLS,
encrypted backups to Cloud Storage, moving an existing installation, and the
Google Cloud-specific pitfalls. Read its
[Pitfalls](deployment/gcp.md#pitfalls) before you start: among them, the
backend refuses to start on a database that holds data but no
`alembic_version` row, and a VM
created with the default access scopes cannot upload its backups.

---

## HTTPS/SSL Setup

**IMPORTANT:** Always use HTTPS in production!

### Automatic SSL Setup (Let's Encrypt)

1. **Prerequisites**
   - Domain name, and `www.` the same name, pointing to your server
   - Ports 80 and 443 open
   - nginx installed on the host

2. **Run SSL Setup Script**

   ```bash
   sudo ./scripts/setup-ssl.sh yourdomain.com admin@yourdomain.com
   ```

   The script works out how The Logbook is installed and configures nginx to
   match; pass `--docker` or `--traditional` if it cannot tell:

   | Install                     | Detected by                             | nginx sends                                                                                                                    |
   | --------------------------- | --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
   | Docker Compose (`--docker`) | a running `intranet-frontend` container | everything to the frontend container on port 3000, which forwards `/api` itself (the production setup does not open port 3001) |
   | `install.sh --traditional`  | the `logbook-backend` systemd service   | pages to a second nginx site serving `frontend/dist` on `127.0.0.1:3000`, and `/api` to the backend on `127.0.0.1:3001`        |

   It obtains the certificate first, over plain HTTP, and only then installs
   the HTTPS configuration, so it works on a server that has no certificate
   yet. A traditional install's `frontend/dist` must be readable by nginx's
   `www-data` user; the script checks this before changing anything.

3. **Done!** Your site is now accessible at `https://yourdomain.com`

### Manual SSL Setup

If you have your own SSL certificates:

1. Copy certificates to `/etc/nginx/ssl/`
2. Update nginx configuration:
   ```bash
   sudo nano /etc/nginx/sites-available/logbook
   ```
3. Update certificate paths:
   ```nginx
   ssl_certificate /etc/nginx/ssl/your-cert.pem;
   ssl_certificate_key /etc/nginx/ssl/your-key.pem;
   ```
4. Reload Nginx:
   ```bash
   sudo nginx -t
   sudo systemctl reload nginx
   ```

### Docker Compose `production` profile

The stack can run behind its own nginx container, which terminates TLS on port
443, redirects port 80 to HTTPS, and proxies to the `frontend` and `backend`
services. It reads `infrastructure/nginx/docker.conf`; the `nginx.conf` beside
it, and `scripts/setup-ssl.sh` above, are for nginx installed on the host and
are not used here.

Turn it on with `docker-compose.proxy.yml`, after the production override. Pin
the three files in `.env` so every later `docker compose` command uses them:

```bash
COMPOSE_FILE=docker-compose.yml:docker-compose.prod.yml:docker-compose.proxy.yml
```

That file starts nginx and **stops publishing the frontend's port 3000**, so
nginx is the only way in. Port 3000 serves the app over plain HTTP, so a
published one would be a second entrance that skips TLS and every rule in
`docker.conf`. `docker compose --profile production up -d` also starts nginx
but leaves port 3000 published. Use it only when something outside this stack
still has to reach the frontend on that port.

The update command, `git pull && docker compose up -d --build`, reads
`COMPOSE_FILE` and keeps the proxy file. So do the installers (`install.sh`,
`scripts/universal-install.sh`): when `.env` pins it, they add it to the
compose files they always pass. If the certificate is missing, they stop
before building anything, because nginx would not start and the install
would have no way in.

The container reads its certificate from `infrastructure/nginx/ssl/`, as
`fullchain.pem` and `privkey.pem`, and **will not start without both**. Both
names are covered by `.gitignore`, so a key placed there cannot be committed.
Run the commands below from the repository root.

1. **Start with a temporary self-signed certificate.** This gets nginx running
   so it can answer Let's Encrypt's challenge. It is also all you need to try
   the setup out, if the browser warning is acceptable:

   ```bash
   mkdir -p infrastructure/nginx/ssl infrastructure/nginx/certbot
   openssl req -x509 -newkey rsa:2048 -nodes -days 7 -subj "/CN=localhost" \
     -keyout infrastructure/nginx/ssl/privkey.pem \
     -out infrastructure/nginx/ssl/fullchain.pem
   docker compose up -d
   ```

2. **Issue the real certificate.** Certbot writes its challenge into
   `infrastructure/nginx/certbot/`, which the container serves on port 80. The
   `--deploy-hook` copies the result over the temporary certificate and reloads
   nginx. Certbot saves the hook and runs it again after every renewal, so
   renewals need no further steps and no downtime:

   ```bash
   DOMAIN=logbook.yourdept.org
   sudo certbot certonly --webroot -w "$PWD/infrastructure/nginx/certbot" -d "$DOMAIN" \
     --deploy-hook "cp -L /etc/letsencrypt/live/$DOMAIN/fullchain.pem /etc/letsencrypt/live/$DOMAIN/privkey.pem $PWD/infrastructure/nginx/ssl/ && docker exec intranet-nginx nginx -s reload"
   ```

   `cp -L` matters: the files under `live/` are symlinks into
   `/etc/letsencrypt/archive/`, which the container cannot see.

3. **Point the application at the HTTPS address.** Set `FRONTEND_URL` and
   `ALLOWED_ORIGINS` in `.env` to `https://logbook.yourdept.org`, then
   `docker compose up -d` again.

Port 80 redirects to the same host on port 443, so publish HTTPS on 443
(`NGINX_HTTPS_PORT` is `443` by default). The access-log exclusions, the 60 MB
upload limit and the rate limits match the host configuration;
`backend/tests/test_nginx_config_consistency.py` keeps the parts that must
agree with the backend in step.

**Per-address limits** _(2026-10-05)_: both bundled configs
(`infrastructure/nginx/nginx.conf`, `docker.conf`) are sized for a department
whose members share one station address, not for one person: `limit_conn 400`
concurrent requests per address (under HTTP/2 nginx counts every in-flight
request, and a dashboard load is about 20 API calls) and the API zone at 50
requests a second with `burst=600 delay=100` — the first 100 requests of a burst
pass at once and the rest queue at 50/s instead of being refused. They were 10
concurrent and 10/s with burst 20, which turned one member's page load into 503s.
The sign-in limits (`login_limit` 5/minute, burst 3) are brute-force controls and
were not changed. A reverse proxy you run yourself keeps its own limits: size
them the same way. The test above requires both bundled proxies to carry the same
per-address limits and to stay above the floor one member's first page load needs.

---

## Security Checklist

Before going live, complete these security steps:

### Essential Security Steps

- [ ] **Change all default passwords** in `.env`
- [ ] **Enable HTTPS/SSL** using Let's Encrypt or your own certificates
- [ ] **Configure firewall** (UFW, iptables, or cloud firewall)
- [ ] **Update `.env` file** with production values
- [ ] **Set `DEBUG=false`** in `.env`
- [ ] **Set `ENVIRONMENT=production`** in `.env`
- [ ] **Set `ENCRYPTION_KEY` and `ENCRYPTION_SALT`** — required for credential encryption (external training providers, etc.)
- [ ] **Set `MINIO_ROOT_USER` and `MINIO_ROOT_PASSWORD`** in `.env` if using the S3 storage profile (no insecure defaults)
- [ ] **Configure backups** (see [BACKUP.md](./BACKUP.md))
- [ ] **Set up monitoring** and error tracking
- [ ] **Review CORS settings** in `.env`
- [ ] **Enable rate limiting** (`RATE_LIMIT_ENABLED=true`)

### Advanced Security (Recommended)

- [ ] Set up fail2ban for brute force protection
- [ ] Enable automatic security updates
- [ ] Configure intrusion detection (e.g., OSSEC)
- [ ] Set up log monitoring
- [ ] Implement database encryption at rest
- [ ] Configure VPN for administrative access
- [ ] Set up two-factor authentication
- [ ] Regular security audits

### Firewall Configuration

**Ubuntu/Debian (UFW):**

```bash
sudo ufw allow 22/tcp   # SSH
sudo ufw allow 80/tcp   # HTTP
sudo ufw allow 443/tcp  # HTTPS
sudo ufw enable
sudo ufw status
```

**CentOS/RHEL (firewalld):**

```bash
sudo firewall-cmd --permanent --add-service=http
sudo firewall-cmd --permanent --add-service=https
sudo firewall-cmd --reload
```

---

## Configuration

### Environment Variables

All configuration is done through the `.env` file. Important settings:

```bash
# Application
ENVIRONMENT=production  # MUST be 'production' for live deployments
DEBUG=false             # MUST be false in production

# Domain/URLs
ALLOWED_ORIGINS=https://yourdomain.com,https://www.yourdomain.com
FRONTEND_URL=https://yourdomain.com  # builds every link in outgoing email

# Database Passwords (CHANGE THESE!)
DB_PASSWORD=your-secure-password-here
MYSQL_ROOT_PASSWORD=another-secure-password

# Security Keys (CHANGE THESE!)
SECRET_KEY=generate-with-openssl-rand-hex-32
ENCRYPTION_KEY=generate-with-openssl-rand-hex-32   # feeds AES-256-GCM field encryption
ENCRYPTION_SALT=generate-with-openssl-rand-hex-16

# Geo-blocking (optional; platform-wide, applies before auth)
# GEOIP_ENABLED=true
# BLOCKED_COUNTRIES=KP,IR,SY,CU,RU,BY   # deploy-time source of truth for the blocklist
# GEOIP_FAIL_CLOSED=false               # true = block IPs with an unresolvable country (private/allowlisted still allowed)
# GEOIP_ALLOW_COUNTRY_RULE_MANAGEMENT=false  # true = allow runtime block/unblock via the admin API

# Audit-log break-glass (leave off in normal operation)
# AUDIT_ALLOW_CHAIN_REHASH=false        # true only for a one-time legacy-hash chain repair by an operator
```

> The three security-posture flags above default to the secure/backward-compatible
> value, so a standard deployment needs none of them. See `.env.example.full` and
> [Configuration → Security](../wiki/Configuration-Security.md) for the full list.

### Generating Secure Secrets

```bash
# Generate SECRET_KEY (64 hex characters)
openssl rand -hex 32

# Generate ENCRYPTION_KEY (64 hex characters)
openssl rand -hex 32

# Generate ENCRYPTION_SALT (32 hex characters, unique per installation)
openssl rand -hex 16

# Generate Database Password
openssl rand -base64 24 | tr -d '=+/'
```

**Important:** The `ENCRYPTION_SALT` must be unique for each installation and is used for secure key derivation. Never share this value between installations. Never change it once the installation is in use: it invalidates every encryption key, and every registered NFC tag and ID card stops matching, because their UIDs are stored only as hashes peppered with it (see [KEY_ROTATION.md](./KEY_ROTATION.md)).

---

## Post-Deployment

### 1. Initial Setup

1. Access your application at `https://yourdomain.com`
2. Complete the onboarding wizard, including creating the administrator account
   and confirming that the server's encryption key and salt are stored safely
   outside the server and its backups
3. Configure organization settings

### 2. Configure Backups

Set up automated daily backups:

```bash
# Edit crontab
crontab -e

# Add this line (runs daily at 2 AM)
0 2 * * * /path/to/the-logbook/scripts/backup.sh
```

See [BACKUP.md](./BACKUP.md) for detailed backup configuration.

### 3. Set Up Monitoring

**Health Checks:**

- Backend: `https://yourdomain.com/health`. For readiness, require HTTP 200
  and `"ready": true`; the endpoint can return 200 during startup. It answers
  503 with `"status": "unhealthy"` when startup failed, when the
  database is unreachable, or when Redis is unreachable and
  `REDIS_REQUIRED=true`. A lost Redis is otherwise `degraded` with HTTP 200.
  The backend container's Docker healthcheck accepts 503 too, so
  `docker compose ps` is not a readiness check
- Database: `docker compose exec backend alembic current`

**Monitoring Tools:**

- Set up Uptime monitoring (e.g., UptimeRobot, Pingdom)
- Configure log monitoring
- Enable error tracking (Sentry recommended)

### 4. Email Configuration

Configure SMTP in `.env`:

```bash
EMAIL_ENABLED=true
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_USER=your-email@gmail.com
SMTP_PASSWORD=your-app-password
SMTP_FROM_EMAIL=noreply@yourdomain.com
```

**For Gmail:**

1. Enable 2-factor authentication
2. Generate an App Password
3. Use the App Password as SMTP_PASSWORD

### 5. Regular Maintenance

**Weekly:**

- Review error logs
- Check disk space
- Verify backups

**Monthly:**

- Update system packages
- Review security logs
- Test backup restoration
- Review user accounts

**Quarterly:**

- Review who holds the secrets, and rotate one if it may have been exposed
  ([KEY_ROTATION.md](./KEY_ROTATION.md)); never change `ENCRYPTION_SALT`
- Security audit
- Performance review
- Capacity planning

---

## Updating the Application

### Docker Deployment

```bash
# Stop services
docker compose down

# Pull latest code
git pull

# Reconcile the compose build contexts with the Dockerfiles just pulled.
# `docker compose config` never opens the Dockerfile, so a context that no
# longer holds what the build copies passes validation and fails the build.
./scripts/sync-compose-build-context.sh --fix -f docker-compose.yml

# Rebuild images
docker compose build

# Start services (the backend runs migrations during startup)
docker compose up -d
```

Check `docker compose logs backend` if the backend does not become ready.
There is no need to run Alembic separately during a normal Docker upgrade.

### Traditional Deployment

Note the ordering below: `alembic upgrade head` runs while the _old_ backend is
still serving. That is fine for ordinary migrations, but a revision that adds a
uniqueness constraint can be beaten to it by a write from the still-running old
code. Migrations here are written so that such a failure is safe — nothing is
dropped, the revision does not move, and the schema is left exactly as it was —
so the fix is simply to retry with the backend stopped:

```bash
sudo systemctl stop logbook-backend
alembic upgrade head
sudo systemctl start logbook-backend
```

Stop the backend first, rather than retrying, for an upgrade that crosses
`d3cdca675759` (2026-12-06). It replaces every stored session token with its
SHA-256 digest. An old backend still serving after it runs cannot find any
session (so members are signed out), and the raw tokens it writes for each new
sign-in or refresh are never matched by the new backend, so those members are
signed out again once it takes over.

Stop it first, too, for an upgrade that crosses `585c20727398` (2026-12-09).
It encrypts every youth firesetter case's age. A case the old backend saves
after the backfill has read the table keeps a plaintext age until it is next
saved under the new backend.

If the backend will not start after an upgrade because of a schema or
migration error, do not delete the database to "fix" it: follow
[Recover from a failed upgrade](./BACKUP.md#recover-from-a-failed-upgrade).

```bash
# Pull latest code
git pull

# Update backend
cd backend
source venv/bin/activate
pip install -r requirements.txt
alembic upgrade head
sudo systemctl restart logbook-backend

# Update frontend
cd ../frontend
npm install
npm run build
```

---

## Troubleshooting

### Application Won't Start

1. **Check logs:**

   ```bash
   # Docker
   docker compose logs -f

   # Traditional
   sudo systemctl status logbook-backend
   sudo journalctl -u logbook-backend -f
   ```

2. **Verify database connection:**

   ```bash
   docker compose exec mysql sh -c 'mysql -u"$MYSQL_USER" -p"$MYSQL_PASSWORD" -e "SELECT 1;"'
   ```

3. **Check ports:**
   ```bash
   sudo netstat -tulpn | grep -E '(3000|3001|3306|6379)'
   ```

### Database Connection Errors

1. Check `.env` database credentials
2. Verify MySQL is running:
   ```bash
   docker compose ps mysql
   # or
   sudo systemctl status mysql
   ```
3. Test the connection by hand (traditional install only; under Docker the
   database port is not published on the host, so use the command above):
   ```bash
   mysql -h localhost -u intranet_user -p
   ```

### Permission Issues

```bash
# "permission denied" from docker itself
sudo usermod -aG docker $USER
# Log out and back in
```

For uploads that fail with a `PermissionError` in the backend log, see
[Troubleshooting](./TROUBLESHOOTING.md#local-uploads-fail-with-permissionerror-under-appuploads).

### SSL Certificate Issues

```bash
# Verify certificate
sudo certbot certificates

# Force renewal
sudo certbot renew --force-renewal

# Check Nginx configuration
sudo nginx -t
```

### Performance Issues

1. **Check resource usage:**

   ```bash
   htop
   docker stats
   ```

2. **Optimize database:**

   ```bash
   docker compose exec mysql mysqlcheck -u root -p --optimize --all-databases
   ```

3. **Clear Redis cache:**
   ```bash
   docker compose exec redis sh -c 'redis-cli -a "$REDIS_PASSWORD" --no-auth-warning FLUSHALL'
   ```

### Getting Help

- 📖 Read the [Troubleshooting Guide](./TROUBLESHOOTING.md)
- 🐛 Report issues on [GitHub Issues](https://github.com/thegspiro/the-logbook/issues)
- 💬 Ask questions in [GitHub Discussions](https://github.com/thegspiro/the-logbook/discussions)

---

## Advanced Topics

### Load Balancing

For high-traffic deployments, see the scaling notes in the [production deployment wiki page](../wiki/Deployment-Production.md#scaling).

### Multi-Region Deployment

Multi-region deployment is not documented — the platform targets a single-site department deployment. Open an issue if you need guidance.

### Custom Integrations

For API and webhook integrations, see [PUBLIC_API_DOCUMENTATION.md](./PUBLIC_API_DOCUMENTATION.md)

### Compliance

For HIPAA, GDPR, and other compliance requirements, see [COMPLIANCE.md](./COMPLIANCE.md)

---

## Next Steps

- [ ] Complete [Security Checklist](#security-checklist)
- [ ] Configure [Backups](./BACKUP.md)
- [ ] Set up an external uptime check. Sentry is optional and **off by default**; enable it (`SENTRY_ENABLED` in `.env.example.full`) only with a signed Business Associate Agreement (BAA) if the department handles PHI. The built-in Error Monitor page and the weekly security report cover errors without it
- [ ] Review [Security Best Practices](../SECURITY.md) and [Compliance](./COMPLIANCE.md)
- [ ] Train your team on platform usage

**Need help?** Open a [GitHub Issue](https://github.com/thegspiro/the-logbook/issues)
or ask in [Discussions](https://github.com/thegspiro/the-logbook/discussions).
