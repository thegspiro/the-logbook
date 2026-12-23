# 🚀 The Logbook - Unraid Quick Start

> The wiki's full Unraid page is
> [`wiki/Deployment-Unraid.md`](../wiki/Deployment-Unraid.md). The two are not
> synced automatically — if you change install steps here, update that page
> too.

## One-Line Installation

Set up an [HTTPS reverse proxy](../wiki/Deployment-Unraid.md#https-reverse-proxy)
first. Then SSH into your Unraid server and run:

```bash
curl -sSL https://raw.githubusercontent.com/thegspiro/the-logbook/main/unraid/unraid-setup.sh | bash
```

Prefer to read scripts before running them? Download and inspect first:

```bash
curl -sSLO https://raw.githubusercontent.com/thegspiro/the-logbook/main/unraid/unraid-setup.sh
less unraid-setup.sh
bash unraid-setup.sh
```

The script will:

- ✅ Clean up any existing containers (fixes the conflict error)
- ✅ Clone the repository
- ✅ Generate secure passwords
- ✅ Build and start all containers
- ✅ Verify deployment

> **Requires Docker Compose** — install the **Docker Compose Manager** plugin
> from Community Applications first (the script detects `docker compose` or a
> legacy `docker-compose` binary and tells you if neither is present).

## Manual Installation (Step by Step)

### 1. SSH into Unraid

```bash
ssh root@YOUR-UNRAID-IP
```

### 2. Clone Repository

```bash
cd /mnt/user/appdata
git clone https://github.com/thegspiro/the-logbook.git
cd the-logbook
```

### 3. Run Setup Script

```bash
cd unraid
chmod +x unraid-setup.sh
./unraid-setup.sh
```

Choose option:

- **1** - Fresh Installation (recommended for first time)
- **2** - Update Existing Installation
- **3** - Clean Install (removes all data)
- **4** - Uninstall / Remove Application

### 4. Access Application

Open the public HTTPS URL you entered during setup. Configure your reverse
proxy to forward to `http://YOUR-UNRAID-IP:7880`; signing in directly over
plain HTTP does not work. See [Unraid deployment](../wiki/Deployment-Unraid.md#https-reverse-proxy).

---

## Fixing Container Conflicts

If you get the error:

```
Error: The container name "/logbook-redis" is already in use
```

**Quick Fix:**

```bash
cd /mnt/user/appdata/the-logbook
docker compose down --remove-orphans
docker compose up -d
```

**Or use the cleanup script:**

```bash
cd /mnt/user/appdata/the-logbook/unraid
./unraid-setup.sh
# Choose option 2 (Update)
```

---

## Manual Cleanup (if needed)

```bash
# Stop all containers
docker stop logbook-frontend logbook-backend logbook-db logbook-redis 2>/dev/null || true

# Remove all containers
docker rm -f logbook-frontend logbook-backend logbook-db logbook-redis 2>/dev/null || true

# Remove network
docker network rm the-logbook_logbook-internal 2>/dev/null || true

# Now rebuild
cd /mnt/user/appdata/the-logbook
docker compose build --no-cache
docker compose up -d
```

---

## What's Included

The setup script automatically:

### 🔐 Security

- Generates unique `SECRET_KEY` and `ENCRYPTION_KEY`
- Creates strong database passwords
- Sets folder ownership: `data/`, `uploads/` and `logs/` to uid 1000, which the backend runs as; `mysql/`, `redis/` and backups to `nobody:users` (99:100)

### 📦 Containers

- **Frontend** - React/Vite app (Port 7880)
- **Backend** - FastAPI (Port 7881)
- **Database** - MySQL 8.0
- **Cache** - Redis 7
- **Backup** - nightly database + uploads archives with restore drills
- **ClamAV** - virus scanning for uploaded files

### 📁 Directory Structure

```
/mnt/user/appdata/the-logbook/
├── mysql/           # Database files
├── redis/           # Cache data
├── data/            # Application data
├── uploads/         # File uploads
├── logs/            # Application logs
└── .env             # Configuration (auto-generated)

/mnt/user/backups/the-logbook/
└── logbook_backup_YYYYMMDD_HHMMSS.tar.gz  # Nightly backup archives
```

---

## Configuration

All settings are in `.env` file at: `/mnt/user/appdata/the-logbook/.env`

### Important Settings

```bash
# The public HTTPS address of your reverse proxy (asked for by the setup script)
ALLOWED_ORIGINS=https://logbook.yourdomain.com

# Public site URL for links in emails (the setup script writes the same address)
FRONTEND_URL=https://logbook.yourdomain.com

# Ports (change if needed)
FRONTEND_PORT=7880
BACKEND_PORT=7881

# The containers' clock. The department's own dates (due dates, "today",
# times in emails and exports) come from Settings → General → Profile → Timezone.
TZ=America/New_York
```

**Direct label printing** to a network printer needs
`LABEL_PRINTER_ALLOWED_NETWORKS` (printer IPs or CIDR ranges, e.g.
`192.168.10.0/24`), and the Unraid compose files do not pass it through. Add
`LABEL_PRINTER_ALLOWED_NETWORKS: ${LABEL_PRINTER_ALLOWED_NETWORKS:-}` to the
backend service's `environment:` block and set the value in `.env`. Left
empty, direct printing stays off; browser and PDF printing are unaffected.

After changing `.env`, restart:

```bash
docker compose restart
```

---

## Security Note

This stack runs in **production posture**, and logins depend on HTTPS:

- The setup script **asks for the public HTTPS URL of a reverse proxy** (SWAG /
  Nginx Proxy Manager / Cloudflare Tunnel) and writes it into
  `ALLOWED_ORIGINS`; set the proxy up first. Unattended installs can pass it
  via the `HTTPS_ORIGIN` environment variable.
- **Updates are validated too** (option 2): if your existing `.env` still has
  an `http://` origin or secure cookies disabled, the script runs the same
  HTTPS migration prompt. To knowingly keep a plaintext LAN trial for now,
  re-run with `ALLOW_INSECURE_HTTP=yes` — and for such a trial, add
  `COOKIE_SECURE=false` to `.env`, or uncomment it if you built `.env` from
  `unraid/.env.example` (browsers refuse to send the app's `Secure`
  auth cookies over plain `http://`, so logins fail without it). Delete that
  line again once your proxy is live: session cookies over cleartext HTTP are
  readable by anyone on the network path.
- **`FRONTEND_URL`** is the address every link in outgoing email (password
  resets, ballots, reminders) is built from. The setup script writes it from
  the HTTPS URL you give it, and on an update fills it in when it is missing or
  still `localhost`; if you change your public address later, change it here
  too. Left at `localhost`, email links use the first non-localhost address in
  `ALLOWED_ORIGINS` instead (a LAN address is accepted, with a startup
  warning). The backend refuses to start (`CRITICAL: FRONTEND_URL ...`) only
  if neither names anything but localhost, and
  the update path stops before restarting anything in that case. The address
  in use is shown on **Settings → Email → Email link address**.
- The compose **publishes ports `7880`/`7881` in plaintext on all host
  interfaces** so your proxy can forward to them. Once HTTPS works, set
  `BIND_ADDRESS` in `.env` (e.g. `127.0.0.1` if the proxy runs on the same
  host) so LAN clients cannot bypass the proxy.
- **API docs (`/docs`) are OFF by default** and enabling them blocks boot in
  production.
- **`TRUSTED_PROXY_IPS`** defaults to `172.16.0.0/12`, Docker's own range, so
  each member's real address is recorded. If your reverse proxy runs on another
  machine, add its address after a comma.

See [HTTPS with Reverse Proxy](../docs/deployment/unraid.md#https-with-reverse-proxy)
in the full guide for proxy configuration examples.

---

## Common Commands

```bash
# Navigate to app directory
cd /mnt/user/appdata/the-logbook

# View all logs
docker compose logs -f

# View specific service logs
docker compose logs -f backend
docker compose logs -f frontend

# Restart services
docker compose restart

# Stop everything
docker compose down

# Start everything
docker compose up -d

# Rebuild after updates
docker compose build --no-cache
docker compose up -d

# Check status
docker compose ps

# Access database
docker exec -it logbook-db mysql -u logbook_user -p
```

---

## Updating The Logbook

### Automatic Update

```bash
cd /mnt/user/appdata/the-logbook/unraid
./unraid-setup.sh
# Choose option 2 (Update)
```

### Manual Update

```bash
cd /mnt/user/appdata/the-logbook

# docker-compose.yml is a copy of the Unraid template over a tracked file;
# restore the tracked file so the pull cannot conflict, then re-copy it
git checkout -- docker-compose.yml
git pull origin main
cp unraid/docker-compose-unraid.yml docker-compose.yml

# Repair the build contexts if a pulled Dockerfile outgrew them
./scripts/sync-compose-build-context.sh --fix -f docker-compose.yml

# Rebuild containers
docker compose down
docker compose build --no-cache
docker compose up -d
```

> `./unraid/update.sh` (a verified database dump plus rollback instructions)
> applies only to the build-from-source layout, where
> `unraid/docker-compose-build-from-source.yml` was copied to
> `docker-compose.yml`. It refuses to run on an install made by
> `unraid-setup.sh` — use the setup script's option 2 or the manual sequence
> above for those.

---

## Troubleshooting, Backups & Everything Else

This quick start deliberately stops here. Deeper topics are covered once, in
the **[full Unraid guide](../docs/deployment/unraid.md)**:

- [Troubleshooting](../docs/deployment/unraid.md#troubleshooting) — frontend
  not loading, backend errors, database connection issues, port conflicts,
  full rebuild
- [Backup and Restore](../docs/deployment/unraid.md#backup-and-restore) —
  automated daily backups with restore drills, manual backup and restore
- [HTTPS with Reverse Proxy](../docs/deployment/unraid.md#https-with-reverse-proxy)
  — required in production; Swag and Nginx Proxy Manager examples
- [Performance](../docs/deployment/unraid.md#performance) — container resource
  limits

---

## Unraid Community App

The Community Applications template ([the-logbook.xml](./the-logbook.xml))
runs a single combined container (web interface and API) from
`ghcr.io/thegspiro/the-logbook`, published by the `Release Image` workflow on
each release tag. It is not yet listed in the Apps tab, and the image exists
only once the first release has been published; MySQL and Redis are separate
containers you install yourself. The Docker Compose method on this page runs
the whole stack and remains the fuller install. See
[UNRAID-INSTALLATION.md](./UNRAID-INSTALLATION.md) and
[README.md](./README.md) for status.

---

## Getting Help

### Check Logs First

```bash
docker compose logs -f
```

### Documentation

These live inside your appdata share on the server, not on this site:

- Full Unraid Guide — `/mnt/user/appdata/the-logbook/docs/deployment/unraid.md`
- Troubleshooting Guide — `/mnt/user/appdata/the-logbook/docs/TROUBLESHOOTING.md`
- Main README — `/mnt/user/appdata/the-logbook/README.md`

### Support

- **GitHub Issues**: https://github.com/thegspiro/the-logbook/issues
- **Unraid Forums**: Post in Docker Support

### Diagnostic Info for Support

When asking for help, include:

```bash
# System info
uname -a
docker --version

# Container status
docker compose ps

# Recent logs
docker compose logs --tail=50

# Config (redact passwords!)
cat .env | grep -v PASSWORD | grep -v KEY
```

---

## Quick Reference Card

```bash
# Installation
curl -sSL https://raw.githubusercontent.com/thegspiro/the-logbook/main/unraid/unraid-setup.sh | bash

# Access
http://YOUR-UNRAID-IP:7880

# Logs
cd /mnt/user/appdata/the-logbook && docker compose logs -f

# Restart
cd /mnt/user/appdata/the-logbook && docker compose restart

# Update
cd /mnt/user/appdata/the-logbook/unraid && ./unraid-setup.sh   # choose option 2

# Stop
cd /mnt/user/appdata/the-logbook && docker compose down

# Start
cd /mnt/user/appdata/the-logbook && docker compose up -d

# Cleanup conflicts
cd /mnt/user/appdata/the-logbook && docker compose down --remove-orphans && docker compose up -d
```

---

## Success Checklist

After installation, verify:

- [ ] All 6 containers running (frontend, backend, db, redis, backup, clamav): `docker compose ps`
- [ ] Frontend accessible: `http://YOUR-IP:7880`
- [ ] Backend healthy: `curl http://localhost:7881/health`
- [ ] API docs are OFF by default (`/docs` disabled in production; see Security Note)
- [ ] No errors in logs: `docker compose logs --tail=50`
- [ ] Can complete onboarding wizard
- [ ] Database persists after restart

---

**Questions?** Check the [Troubleshooting Guide](../docs/TROUBLESHOOTING.md) or open a GitHub issue!

🚒 **Happy logging!**
