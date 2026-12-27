# Unraid Setup Guide

Complete guide for installing and running The Logbook on Unraid.

> **This is the canonical Unraid guide** for the Docker Compose deployment —
> the supported install path today. The condensed
> [Quick Start](../../unraid/QUICK-START.md) and the wiki pages defer to this
> document; the separate [UNRAID-INSTALLATION.md](../../unraid/UNRAID-INSTALLATION.md)
> covers the Community Applications template, which is not yet published to
> the CA catalog.

## Table of Contents

- [Requirements](#requirements)
- [Installation](#installation)
  - [Automated Install (Recommended)](#automated-install-recommended)
  - [Manual Install](#manual-install)
- [Post-Install Setup](#post-install-setup)
- [Configuration](#configuration)
- [HTTPS with Reverse Proxy](#https-with-reverse-proxy)
- [Backup and Restore](#backup-and-restore)
- [Updating](#updating)
- [Performance](#performance)
- [Troubleshooting](#troubleshooting)
- [Common Commands](#common-commands)

---

## Requirements

| Component | Minimum   | Recommended |
| --------- | --------- | ----------- |
| Unraid    | 6.9.0+    | 6.12.0+     |
| RAM       | 4 GB free | 8 GB free   |
| Disk      | 20 GB     | 50 GB+      |
| CPU       | 2 cores   | 4+ cores    |

Docker must be enabled on your Unraid server (Settings > Docker > Enable
Docker: Yes), and Docker Compose must be available — install the **Docker
Compose Manager** plugin from Community Applications (Apps tab), which
provides the `docker compose` command. The setup script detects either
`docker compose` (v2) or a legacy standalone `docker-compose` binary.

---

## Installation

### Automated Install (Recommended)

SSH into your Unraid server and run the setup script:

```bash
ssh root@YOUR-UNRAID-IP

curl -sSL https://raw.githubusercontent.com/thegspiro/the-logbook/main/unraid/unraid-setup.sh | bash
```

The script will:

- Clone the repository to `/mnt/user/appdata/the-logbook`
- Generate secure passwords and encryption keys
- Create the directory structure with correct Unraid permissions
- Build and start all containers (frontend, backend, MySQL, Redis, nightly backup sidecar, ClamAV malware scanner)
- Verify the deployment

When prompted, choose:

- **1** for a fresh installation
- **2** to update an existing installation
- **3** for a clean install (removes all data)
- **4** to uninstall / remove the application

### Manual Install

```bash
ssh root@YOUR-UNRAID-IP

# Clone the repository
cd /mnt/user/appdata
git clone https://github.com/thegspiro/the-logbook.git
cd the-logbook

# Copy the Unraid-specific docker-compose file
cp unraid/docker-compose-unraid.yml docker-compose.yml

# Create environment file
cp unraid/.env.example .env
```

Generate and set security keys:

```bash
# Generate keys
openssl rand -hex 32   # Use for SECRET_KEY
openssl rand -hex 32   # Use for ENCRYPTION_KEY
openssl rand -hex 16   # Use for ENCRYPTION_SALT

# Edit .env with the generated values
nano .env
```

Required `.env` values to change:

```bash
SECRET_KEY=<paste generated value>
ENCRYPTION_KEY=<paste generated value>
ENCRYPTION_SALT=<paste generated value>
MYSQL_ROOT_PASSWORD=<strong password>
DB_PASSWORD=<strong password>
REDIS_PASSWORD=<strong password>
# The public HTTPS URL of your reverse proxy (see "HTTPS with Reverse
# Proxy" below). Production marks auth cookies Secure, and browsers refuse
# to send Secure cookies over plain http:// — so logins only work through
# the HTTPS origin named here.
ALLOWED_ORIGINS=https://logbook.example.com
# Every link in outgoing email is built from this — use the same HTTPS origin.
# The setup script writes it from the HTTPS URL you give it; the Community
# Apps template calls it "Public Site Address". Left blank or localhost, the
# first public ALLOWED_ORIGINS entry is used instead (2026-09-25).
FRONTEND_URL=https://logbook.example.com
TZ=America/New_York  # The container's clock, not the department's
```

`TZ` is the container's clock only. The times the application prints in
emails, PDFs and exports, and the date it calls "today", come from the
department's timezone in **Settings → Organization → Profile → Timezone**
(since 2026-09-25) — set that in the app, not here.

Create directories and start:

```bash
mkdir -p mysql redis data/audit_archives uploads logs
mkdir -p /mnt/user/backups/the-logbook
chown -R 99:100 mysql redis
# The backend runs as uid 1000; data/audit_archives holds the weekly audit
# purge's archive files, the only copy of the rows it deletes (2026-12-12)
chown -hR 1000:1000 data/ uploads/ logs/
chmod 700 data/audit_archives

docker compose build
docker compose up -d
```

---

## Post-Install Setup

Once the containers are running, open your browser:

- **Frontend:** your public HTTPS URL (e.g. `https://logbook.example.com`) —
  browser access must go through the reverse proxy; logins over the plain-HTTP
  port fail because auth cookies are marked `Secure`
- **Health Check:** `http://YOUR-UNRAID-IP:7881/health`
- **API Docs:** `http://YOUR-UNRAID-IP:7881/docs` — **off by default** (the
  production security gate blocks startup with docs enabled). Set
  `ENABLE_DOCS=true` only to view them temporarily on a trusted network.

Complete the onboarding wizard to configure your organization, create the admin account, and enable the modules you need.

---

## Configuration

All settings live in `/mnt/user/appdata/the-logbook/.env`. After editing, apply
them with:

```bash
cd /mnt/user/appdata/the-logbook
docker compose up -d
```

`up -d` recreates the containers whose configuration changed; `docker compose
restart` keeps the environment they were created with, so an edit to `.env`
does not take effect.

Since 2026-10-06 the backend's `environment:` block in
`unraid/docker-compose-unraid.yml` and `unraid/docker-compose-build-from-source.yml`
passes every backend setting through from `.env`, each defaulting to the
application's own default. Before that, a setting missing from the block —
`SMTP_FROM_NAME`, `GOOGLE_*`, `CAPTCHA_*` and most others — was silently
ignored. Read the matching entry in `docs/UPGRADING.md` before upgrading an
existing install. `DB_HOST`, `DB_PORT`, `REDIS_HOST`, `REDIS_PORT` and `PORT`
stay pinned to the bundled containers. A compose file kept by the Compose
Manager plugin is your own copy and is not updated by this change.

The Community Apps template (`the-logbook.xml`) works differently: Unraid passes
every variable on the template to the container directly, with no allowlist, so
any backend setting can be added there as a Variable.

### Ports

| Service     | Default Port    | Purpose                        |
| ----------- | --------------- | ------------------------------ |
| Frontend    | 7880            | Web interface                  |
| Backend API | 7881            | API endpoint                   |
| MySQL       | 3306 (internal) | Database (not exposed to host) |
| Redis       | 6379 (internal) | Cache (not exposed to host)    |

To change ports, edit `FRONTEND_PORT` and `BACKEND_PORT` in `.env` and update `ALLOWED_ORIGINS` to match.

### Modules

Modules are enabled or disabled per organization from inside the app, under Organization/Admin Settings > Modules (`enabled_modules`) — not through `.env`. There are no deployment-level module flags to set here.

### Email Notifications

```bash
EMAIL_ENABLED=true
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_USER=your-email@gmail.com
SMTP_PASSWORD=your-app-password
SMTP_FROM_EMAIL=noreply@yourdomain.com
```

### Malware Scanning

Every uploaded file is scanned with ClamAV before it is stored. The Unraid
compose file starts a `clamav` service with the rest of the stack — there is
no profile to turn on — and `CLAMAV_ENABLED` defaults to `true`, so a plain
`docker compose up -d` is all it takes.

Turning scanning off (`CLAMAV_ENABLED=false` in `.env`) makes the app accept
files unscanned and shows administrators a standing warning; read
[Security Configuration → Malware scanning](../../wiki/Configuration-Security.md#malware-scanning-of-uploads)
before doing that.

Budget 1.5–3 GB of RAM for clamd. Its signatures live in a Docker-managed
`clamav_data` volume rather than under `appdata`, because the image's own
`clamav` user must own them. First start takes a few minutes; until clamd is
healthy, certificate uploads are refused with a "try again in a few minutes"
message rather than stored unscanned. If you use the single-container Community
Apps template instead, run the official `clamav/clamav` image as its own
container on the same network and set **ClamAV Host** to its name or IP.

### Data Directories

```
/mnt/user/appdata/the-logbook/
  mysql/       Database files
  redis/       Cache data
  data/        Application data
  uploads/     User-uploaded files
  logs/        Application logs
  .env         Configuration

/mnt/user/backups/the-logbook/
               Automated backups
```

---

## HTTPS with Reverse Proxy

> **Required for real use — logins depend on it.** Two separate mechanisms are
> at work:
>
> 1. **The startup gate.** The Unraid compose runs with
>    `ENVIRONMENT=production`, and the app refuses to boot unless strong
>    secrets are set, `DEBUG=false`, API docs are disabled, and
>    `SECURITY_ENFORCE_HTTPS=true`.
> 2. **Secure cookies.** In production the app marks auth cookies `Secure`,
>    and browsers refuse to send `Secure` cookies over plain `http://` — so
>    without HTTPS, **logins fail silently** even on a booted stack.
>
> The setup script therefore **requires the public HTTPS URL of a reverse
> proxy** before it will generate `.env`, writes it into `ALLOWED_ORIGINS`,
> and never disables secure cookies — there is no plain-HTTP trial mode,
> because session cookies over cleartext HTTP are readable by anyone on the
> network path. Set the proxy up first (either option below), then run the
> installer. Two related settings: **API docs (`/docs`) are OFF by default**
> (enabling them blocks boot), and **`TRUSTED_PROXY_IPS`** defaults
> to `172.16.0.0/12`, Docker's own range, so each member's real address is
> recorded; add the address of a reverse proxy that runs on another machine.

### Using Swag

1. Install Swag from Community Apps.
2. Create `/mnt/user/appdata/swag/nginx/proxy-confs/logbook.subdomain.conf`:

```nginx
server {
    listen 443 ssl http2;
    listen [::]:443 ssl http2;
    server_name logbook.*;

    include /config/nginx/ssl.conf;

    location / {
        include /config/nginx/proxy.conf;
        proxy_pass http://YOUR-UNRAID-IP:7880;
    }

    location /api {
        include /config/nginx/proxy.conf;
        proxy_pass http://YOUR-UNRAID-IP:7881;
    }
}
```

3. Restart Swag. Access at `https://logbook.yourdomain.com`.

> **Embedded forms.** A department can show a public form inside its own
> website from `/embed/f/<slug>`. If your proxy is set to add `X-Frame-Options`
> or a `Content-Security-Policy` to every response, exclude `/embed/` from
> those headers, or every embedded form shows as a blank box. See
> [Configuration — Security Headers](../../wiki/Configuration-Security.md#security-headers).

### Using Nginx Proxy Manager

1. Add a Proxy Host.
2. Domain: `logbook.yourdomain.com`
3. Forward to: `YOUR-UNRAID-IP:7880`
4. Enable SSL with Let's Encrypt.

### Post-quantum key exchange

Whichever proxy terminates HTTPS decides whether browsers get quantum-resistant
key exchange. A Cloudflare Tunnel gets it from Cloudflare when the tunnel runs
over QUIC; Swag and Nginx Proxy Manager need OpenSSL 3.5 or later inside their
container. How to check each:
[POST_QUANTUM_TLS.md](../POST_QUANTUM_TLS.md).

---

## Backup and Restore

### Automated Backups

The Unraid compose file includes a `backup` sidecar service that runs a
nightly `mysqldump` + uploads archive at `BACKUP_TIME` (default 02:00, in the
container's `TZ`), writing `logbook_backup_TIMESTAMP.tar.gz` archives directly
to `/mnt/user/backups/the-logbook/`. There is no on/off env flag — backups run
whenever that service is up.

Configure in `.env`:

```bash
BACKUP_TIME=02:00            # Daily run time, HH:MM in the container's TZ
BACKUP_RETENTION_DAYS=30     # Prune archives older than this
BACKUP_RETENTION_MONTHS=12   # Also keep one archive a month this long; 0 disables
VERIFY_EVERY_N_BACKUPS=7     # Automated restore-drill cadence; 0 disables
```

Every seventh backup runs an automated restore drill: the fresh dump is loaded
into a throwaway schema, verified, and dropped. Check `docker compose logs
backup` — a failed drill repeats loudly every night until fixed. Remember to
sync the backups share off the array, and keep
`ENCRYPTION_KEY`/`ENCRYPTION_SALT` somewhere separate: a backup without its
era's keys cannot decrypt encrypted fields. _(2026-07-31)_

### Manual Backup

`backup.sh` is a host-side script (it is not shipped inside the backend
image) — run it from the install directory:

```bash
cd /mnt/user/appdata/the-logbook
./scripts/backup.sh
```

### Restore

```bash
cd /mnt/user/appdata/the-logbook

# List available archives
./scripts/backup.sh --list
ls -lh /mnt/user/backups/the-logbook/

# Restore (verifies the checksum, then restores database + uploads)
./scripts/backup.sh --restore /mnt/user/backups/the-logbook/logbook_backup_TIMESTAMP.tar.gz

docker compose restart
```

To restore the database by hand instead, extract the archive and pipe the dump
through the DB container (MySQL's port is not published to the host):

```bash
tar -xzf logbook_backup_TIMESTAMP.tar.gz
gunzip < logbook_backup_TIMESTAMP/database.sql.gz | \
  docker exec -i logbook-db mysql -u logbook_user -p the_logbook
```

---

## Updating

### Using the Setup Script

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

# Reconcile the compose build contexts with the Dockerfiles that were just
# pulled. Skipping this is what produces `"/frontend/nginx.conf": not found`
# minutes into the rebuild, with the stack already down.
./scripts/sync-compose-build-context.sh --fix -f docker-compose.yml

docker compose down
docker compose build --no-cache
docker compose up -d
```

> **Why the extra step:** a pull can change what a Dockerfile copies out of its
> build context, and `docker compose config` never opens the Dockerfile — so a
> stale context passes validation and fails the build. If you maintain your own
> compose file (custom volume paths, service names, pinned tags), the pull does
> not correct it for you. `./unraid/update.sh` runs this automatically, but
> only for the build-from-source layout
> (`unraid/docker-compose-build-from-source.yml` copied to `docker-compose.yml`);
> it refuses to run on an install made by `unraid-setup.sh`.

Back up before updating:

```bash
./scripts/backup.sh   # host-side script, run from the install directory
```

---

## Performance

### Resource Limits

To cap container resource usage on a busy Unraid server, add under each
service in `docker-compose.yml`:

```yaml
deploy:
  resources:
    limits:
      cpus: "2"
      memory: 2G
    reservations:
      cpus: "1"
      memory: 512M
```

### Database

The Unraid compose file already tunes MySQL: 512MB buffer pool, UTF8MB4
encoding, 200 max connections, 256MB max packet size.

---

## Troubleshooting

### Container Conflicts

If you see `Error: The container name "/logbook-redis" is already in use`:

```bash
cd /mnt/user/appdata/the-logbook
docker compose down --remove-orphans
docker compose up -d
```

Or remove containers manually:

```bash
docker stop logbook-frontend logbook-backend logbook-db logbook-redis 2>/dev/null
docker rm -f logbook-frontend logbook-backend logbook-db logbook-redis 2>/dev/null
docker compose up -d
```

### Port Conflicts

```bash
# Check what is using a port
netstat -tuln | grep 7880

# Change ports in .env
nano /mnt/user/appdata/the-logbook/.env
# Update FRONTEND_PORT, BACKEND_PORT, and ALLOWED_ORIGINS

docker compose down
docker compose up -d
```

### Frontend Not Loading

```bash
docker ps | grep logbook-frontend
docker compose logs frontend

# Rebuild if needed
docker compose build --no-cache frontend
docker compose up -d frontend
```

### Backend Errors

```bash
curl http://localhost:7881/health
docker compose logs backend
docker compose restart backend
```

### Database Connection Issues

```bash
docker ps | grep logbook-db
docker compose logs db

# Access the database directly
docker exec -it logbook-db mysql -u logbook_user -p
```

If the database does not exist:

```sql
CREATE DATABASE the_logbook CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER 'logbook_user'@'%' IDENTIFIED BY 'your_password';
GRANT ALL PRIVILEGES ON the_logbook.* TO 'logbook_user'@'%';
FLUSH PRIVILEGES;
```

### Docker Not Running

```bash
/etc/rc.d/rc.docker start
```

### Full Rebuild

```bash
cd /mnt/user/appdata/the-logbook
docker compose down
docker system prune -a
docker compose build --no-cache
docker compose up -d
```

---

## Common Commands

```bash
cd /mnt/user/appdata/the-logbook

# Status
docker compose ps

# Logs (all services)
docker compose logs -f

# Logs (single service)
docker compose logs -f backend

# Restart
docker compose restart

# Stop
docker compose down

# Start
docker compose up -d

# Rebuild
docker compose build --no-cache && docker compose up -d

# Database shell
docker exec -it logbook-db mysql -u logbook_user -p

# Resource usage
docker stats --filter name=logbook
```

---

## More Information

- [Unraid Quick Start](../../unraid/QUICK-START.md) - condensed setup steps
- [Unraid Docker Compose](../../unraid/docker-compose-unraid.yml) - the Unraid-optimized compose file
- [Full Installation Guide](../../unraid/UNRAID-INSTALLATION.md) - Community Apps template details
- [Main README](../../README.md) - project overview
- [GitHub Issues](https://github.com/thegspiro/the-logbook/issues) - bug reports and support
