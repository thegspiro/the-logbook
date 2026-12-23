# The Logbook - Unraid Installation Guide

Complete guide for installing The Logbook on Unraid using Community Applications.

> **Status:** the template ([the-logbook.xml](./the-logbook.xml)) runs one
> combined container, `ghcr.io/thegspiro/the-logbook`, which the `Release
Image` workflow publishes when a `v*.*.*` release tag is pushed. **Until the
> first release is published, the pull fails with "manifest unknown".** The
> template is not yet listed in Community Applications either, so searching the
> Apps tab will not find it; add it by URL (Step 2 below). Maintainers, see
> [COMMUNITY-APP-SUBMISSION.md](./COMMUNITY-APP-SUBMISSION.md). The Docker
> Compose path — [QUICK-START.md](./QUICK-START.md), or
> [docs/deployment/unraid.md](../docs/deployment/unraid.md) for the full guide —
> also runs MySQL, Redis, ClamAV and the nightly backup for you.
>
> **The container holds the web interface and the API only.** MySQL 8.0 and
> Redis run as separate containers you install first.

## Table of Contents

1. [Prerequisites](#prerequisites)
2. [Quick Installation](#quick-installation)
3. [Detailed Setup](#detailed-setup)
4. [Configuration](#configuration)
5. [Security Hardening](#security-hardening)
6. [Port Conflicts](#port-conflicts)
7. [Database Setup](#database-setup-mysql)
8. [Troubleshooting](#troubleshooting)
9. [Backup Configuration](#backup-configuration)
10. [Updates](#updates)

---

## Prerequisites

### Required

- **Unraid 6.9.0 or later**
- **Community Applications plugin installed**
- **MySQL 8.0 database** (can use existing Unraid MySQL instance)
- **Redis** — production startup requires a Redis password to be set
- **Appdata folders writable by uid 1000** — the container runs as uid 1000,
  not `nobody:users`. Create them before the first start:

  ```bash
  mkdir -p /mnt/user/appdata/the-logbook/uploads /mnt/user/appdata/the-logbook/logs \
    /mnt/user/appdata/the-logbook/audit_archives
  chown -R 1000:1000 /mnt/user/appdata/the-logbook
  ```

  If they are not writable, the container exits at once and its log names the
  folder.

- **An HTTPS reverse proxy** (SWAG, Nginx Proxy Manager or a Cloudflare
  Tunnel): production will not start without HTTPS declared, and members
  cannot sign in over plain HTTP
- **8GB RAM minimum** (16GB recommended for production)
- **20GB free disk space** (50GB+ recommended), including a week of
  [database logs](#disk-used-by-the-database)

### Recommended (Optional)

- **Backup destination** (a share for database dumps; see
  [Backup Configuration](#backup-configuration))

---

## Quick Installation

### Step 1: Install Community Applications Plugin

If not already installed:

1. Go to **Apps** tab in Unraid
2. Install **Community Applications** plugin
3. Restart Unraid (if prompted)

### Step 2: Add the template

Once the listing is live: **Apps** tab, search for "The Logbook", **Install**.

Until then, add the template by hand from the Unraid terminal, then open
**Docker → Add Container** and pick **TheLogbook** from the template list:

```bash
curl -fsSL -o /boot/config/plugins/dockerMan/templates-user/my-TheLogbook.xml \
  https://raw.githubusercontent.com/thegspiro/the-logbook/main/unraid/the-logbook.xml
```

### Step 3: Configure Required Settings

**IMPORTANT - Set these before clicking Apply:**

| Setting                 | Value                                                                     | Notes                                                                                                                                                                  |
| ----------------------- | ------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **WebUI Port**          | 7880                                                                      | Or any available port                                                                                                                                                  |
| **Database Host**       | Your Unraid IP or MySQL container name                                    |                                                                                                                                                                        |
| **Database Name**       | the_logbook                                                               | Create this database first                                                                                                                                             |
| **Database User**       | logbook_user                                                              | Create this user first                                                                                                                                                 |
| **Database Password**   | _strong password_                                                         | **REQUIRED**                                                                                                                                                           |
| **Secret Key**          | Generate with: `openssl rand -hex 32`                                     | **REQUIRED**                                                                                                                                                           |
| **Encryption Key**      | Generate with: `openssl rand -hex 32`                                     | **REQUIRED**                                                                                                                                                           |
| **Encryption Salt**     | Generate with: `openssl rand -hex 16`                                     | **REQUIRED.** Set once; never change it                                                                                                                                |
| **Redis Password**      | Your Redis container's password                                           | **REQUIRED** in production                                                                                                                                             |
| **Served Over HTTPS**   | `true` once an HTTPS reverse proxy is in front                            | Production will not start while it is `false` — see [HTTPS reverse proxy](#https-reverse-proxy-is-required-production)                                                 |
| **Public Site Address** | The address members open the site at, e.g. `https://logbook.yourdept.org` | Every link in outgoing email is built from it. Leave blank to use the first address in **Allowed Origins** (an advanced field — set it to the same `https://` address) |

### Step 4: Generate Security Keys

Open Unraid terminal and run:

```bash
# Generate Secret Key
openssl rand -hex 32

# Generate Encryption Key
openssl rand -hex 32

# Generate Encryption Salt
openssl rand -hex 16
```

Copy these values into the template fields.

### Step 5: Click Apply

Unraid will download and start The Logbook!

### Step 6: Access The Logbook

Open your reverse proxy's address, e.g. `https://logbook.yourdomain.com`. The
plain `http://YOUR-UNRAID-IP:7880` address shows the page, but signing in there
fails.

Complete the onboarding wizard to set up your organization.

**Done!** 🎉

---

## Detailed Setup

### Database Setup (MySQL)

If you don't have MySQL installed or need to create a new database:

#### Option 1: Use Existing MySQL Container

1. **Open MySQL Terminal**

   ```bash
   docker exec -it logbook-db mysql -u root -p
   ```

2. **Create Database**

   ```sql
   CREATE DATABASE the_logbook CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
   ```

3. **Create User**
   ```sql
   CREATE USER 'logbook_user'@'%' IDENTIFIED BY 'your_strong_password';
   GRANT ALL PRIVILEGES ON the_logbook.* TO 'logbook_user'@'%';
   FLUSH PRIVILEGES;
   EXIT;
   ```

#### Option 2: Install MySQL from Community Apps

1. Search for **MySQL** in Community Apps
2. Install with these settings:
   - Port: 3306 (default)
   - Root password: Set a strong password
   - AppData: `/mnt/user/appdata/mysql`
3. After installation, follow Option 1 steps to create database

#### Option 3: Use Separate Database Stack

If you want a dedicated database for The Logbook:

1. Create `/mnt/user/appdata/the-logbook/docker-compose.yml`:

```yaml
services:
  db:
    image: mysql:8.0
    container_name: logbook-db
    restart: unless-stopped
    environment:
      MYSQL_ROOT_PASSWORD: change_me_root_password
      MYSQL_DATABASE: the_logbook
      MYSQL_USER: logbook_user
      MYSQL_PASSWORD: change_me_user_password
    volumes:
      - /mnt/user/appdata/the-logbook/mysql:/var/lib/mysql
    ports:
      - "3307:3306" # Use non-standard port to avoid conflicts
    networks:
      - logbook

  redis:
    image: redis:7-alpine
    container_name: logbook-redis
    restart: unless-stopped
    command: redis-server --requirepass change_me_redis_password
    volumes:
      - /mnt/user/appdata/the-logbook/redis:/data
    ports:
      - "6380:6379" # Use non-standard port
    networks:
      - logbook

networks:
  logbook:
    driver: bridge
```

2. Start the stack:

   ```bash
   cd /mnt/user/appdata/the-logbook
   docker compose up -d
   ```

3. Use these settings in The Logbook template:
   - DB_HOST: 192.168.1.X (your Unraid IP)
   - DB_PORT: 3307
   - REDIS_HOST: 192.168.1.X
   - REDIS_PORT: 6380

---

## Configuration

### Port Configuration

**Default Port** (conflict-free):

- **WebUI:** 7880, mapped to 3000 in the container. The API is served on the
  same port under `/api`; it has no port of its own (inside the container it
  listens on 127.0.0.1:3001 only).

**If Ports Are In Use:**

Check what's using a port:

```bash
netstat -tuln | grep 7880
```

Alternative ports you can use:

- 8880, 8881 (common alternatives)
- 9880, 9881
- Any high port (10000-65535)

**Update Template:**

1. Stop The Logbook container
2. Edit container
3. Change port mappings
4. Point your reverse proxy at the new port
5. Start container

### Path Configuration

**Recommended Unraid Paths:**

| Container Path      | Host Path                                    | Purpose                                                      |
| ------------------- | -------------------------------------------- | ------------------------------------------------------------ |
| /app/uploads        | /mnt/user/appdata/the-logbook/uploads        | User uploads                                                 |
| /backups            | /mnt/user/backups/the-logbook                | Backups                                                      |
| /app/logs           | /mnt/user/appdata/the-logbook/logs           | Application logs                                             |
| /app/audit_archives | /mnt/user/appdata/the-logbook/audit_archives | Audit log archives (the only copy after a purge; back it up) |

Each host folder must be writable by uid 1000 (`chown -R 1000:1000` it); the
container refuses to start otherwise.

**Use Cache Drive:**

For best performance:

1. Set share to **Use cache: Yes**
2. Mover will move data to array during scheduled times
3. Uploads stay on cache for fast access

**Use Array Only:**

For maximum reliability:

1. Set share to **Use cache: No**
2. All data written directly to array
3. Slower but more redundant

### Environment Variables

**Essential Settings:**

```bash
ENVIRONMENT=production          # Always production for Unraid
DEBUG=false                     # MUST be false in production
TZ=America/New_York            # Containers' clock; the department's dates follow Settings → General → Profile → Timezone

# Database (REQUIRED)
DB_HOST=192.168.1.10           # Your Unraid IP or container name
DB_PORT=3306
DB_NAME=the_logbook
DB_USER=logbook_user
DB_PASSWORD=strong_password_here

# Security Keys (REQUIRED - generate unique keys!)
SECRET_KEY=generate_with_openssl_rand_hex_32
ENCRYPTION_KEY=generate_with_openssl_rand_hex_32
ENCRYPTION_SALT=generate_with_openssl_rand_hex_16

# Redis (REQUIRED)
REDIS_HOST=192.168.1.10
REDIS_PORT=6379
REDIS_PASSWORD=your_redis_password

# HTTPS (REQUIRED; true once your reverse proxy is in place)
SECURITY_ENFORCE_HTTPS=true

# The address members open the site at
ALLOWED_ORIGINS=https://logbook.yourdomain.com
FRONTEND_URL=https://logbook.yourdomain.com
```

**Optional Settings:**

```bash
# Email Notifications
EMAIL_ENABLED=true
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_USER=your-email@gmail.com
SMTP_PASSWORD=your-app-password
SMTP_FROM_EMAIL=noreply@yourdomain.com

# Backups (run by the `backup` service in docker-compose-unraid.yml;
# there is no on/off env flag — they run whenever that service is up)
BACKUP_TIME=02:00              # Daily run time, HH:MM in the backup container's TZ
BACKUP_RETENTION_DAYS=30       # Prune archives older than this
VERIFY_EVERY_N_BACKUPS=7       # Automated restore-drill cadence; 0 disables

# Modules are enabled per organization inside the app (Organization/Admin
# Settings > Modules); there are no MODULE_*_ENABLED environment variables.
```

---

## Security Hardening

The Unraid compose files run in **production posture** (`ENVIRONMENT=production`).
This section covers the security behavior you need to know before your stack
will boot and run safely.

### Production security gate (the app refuses to boot unless hardened)

On startup the backend runs a security gate. In production it **refuses to
start** unless ALL of the following are true:

- Strong, non-default secrets are set: `SECRET_KEY`, `ENCRYPTION_KEY`,
  `ENCRYPTION_SALT`, `DB_PASSWORD`, `REDIS_PASSWORD`
- `DEBUG=false`
- API docs are disabled (`ENABLE_DOCS=false`)
- HTTPS is enforced (`SECURITY_ENFORCE_HTTPS=true`)

**A plain-HTTP LAN install will not boot in production posture.** This is not a
new requirement — it is the existing production gate, now documented clearly.

### HTTPS reverse proxy is required (production)

Because HTTPS is enforced, you must front The Logbook with an HTTPS reverse
proxy. On Unraid the common choices are **SWAG**, **Nginx Proxy Manager**, or a
**Cloudflare Tunnel** (see [SSL/HTTPS Setup](#sslhttps-setup-with-reverse-proxy)
below for the proxy config). Once your proxy is in place:

1. Set `ALLOWED_ORIGINS` to your `https://` origin (e.g.
   `https://logbook.yourdomain.com`).
2. Set `SECURITY_ENFORCE_HTTPS=true`.

### API docs are OFF by default

`ENABLE_DOCS` now defaults to `false`, and the production gate **blocks boot**
if docs are enabled. Leave it disabled. Set `ENABLE_DOCS=true` only to view
`/docs` temporarily on a trusted network — expect the app to refuse to start in
production until you set it back to `false`.

### Reverse proxy and client IP (`TRUSTED_PROXY_IPS`)

Members' browsers reach the API through the web container, which passes on each
member's address. The Unraid compose trusts Docker's own range,
`172.16.0.0/12`, by default, so sign-in history, rate limits and country rules
see the member and not the container. A blank value in `.env` means the same
default.

- **Reverse proxy on this machine** (SWAG, Nginx Proxy Manager in a container):
  nothing to change.
- **Reverse proxy on another machine:** add its address, for example
  `TRUSTED_PROXY_IPS=172.16.0.0/12,192.168.1.20`. Without it every member is
  recorded under the proxy's address.
- **Docker networks outside `172.16.0.0/12`:** Docker can hand out
  `192.168.x.x` networks once its first range is used up. If sign-in history
  shows one container address for everyone, add that network's range
  (`docker network inspect` shows it).

Never list your whole LAN. Anyone connecting from a listed address can claim to
be any address, and so avoid country rules and rate limits. For the same reason
set `BIND_ADDRESS` once your HTTPS proxy works, so nobody reaches the published
ports directly.

**Community Applications container:** set `TRUSTED_PROXY_IPS` (the template's
**Trusted Proxy IPs**) to your reverse proxy's address when one is in front of
the container; leave it empty when members connect to the WebUI port directly.
The container's own nginx is trusted already. `*` is refused.

### Host-header allowlist (`TRUSTED_HOSTS`)

`TRUSTED_HOSTS` is a Host-header allowlist. If left empty, it is derived
automatically from the hostnames in `ALLOWED_ORIGINS` plus localhost. A request
carrying a spoofed or unknown `Host` header is rejected with HTTP 400. Set it
explicitly only if you need to allow additional hostnames.

### Emailed links (`FRONTEND_URL`)

Set `FRONTEND_URL` to your real, externally reachable site URL. Emailed links
(for example, election ballot links) are now built from `FRONTEND_URL` rather
than from the incoming request URL, so leaving it unset or wrong produces
broken links in emails.

`unraid-setup.sh` writes `FRONTEND_URL` from the HTTPS URL it asks for, the
same origin it writes to `ALLOWED_ORIGINS`. On an update (option 2) it keeps
your `.env`, but fills `FRONTEND_URL` in when it is missing or still points at
`localhost`, and replaces a plain `http://` value when it migrates the install
to HTTPS. A public value you set yourself is never rewritten. If you change your
public address later, update both lines:

```bash
ALLOWED_ORIGINS=https://logbook.yourdomain.com
FRONTEND_URL=https://logbook.yourdomain.com
```

If `FRONTEND_URL` still points at `localhost` (or any loopback address), the
backend uses the first address other than localhost in `ALLOWED_ORIGINS` for
email links instead and logs that it did; a LAN address counts. In production
it **stops the backend from starting** only when `ALLOWED_ORIGINS` has no
address other than localhost either: it logs
`CRITICAL: FRONTEND_URL ...` and appears under "BLOCKING" in
`python -m app.preflight`. The Community Apps template's **Public Site
Address** field sets `FRONTEND_URL`; leaving it blank uses the first **Allowed
Origins** address. A LAN address (`http://192.168.1.10:7880`, a `.local` name)
starts, but with email on the log warns that links will not open for members
reading mail away from the station.

The address emails are actually using is shown on **Settings → Email → Email
link address**, and an IT Manager can override it there without a restart. The setup script refuses a `localhost` HTTPS origin,
and its update path (option 2) stops before restarting anything when the kept
`.env` still has a loopback `FRONTEND_URL`. See
[UPGRADING.md](../docs/UPGRADING.md#frontend_url-must-be-a-public-address-2026-09-25).

### Database / Redis TLS (`DB_SSL` / `REDIS_SSL`)

If you enable `DB_SSL` or `REDIS_SSL`, also set the matching CA path
(`DB_SSL_CA` / `REDIS_SSL_CA`). Without the CA, the connection is encrypted but
the server certificate is **not verified** (the app logs a startup warning).

### Applied automatically — no action needed

These hardening changes are on by default and require no configuration:

- Cross-tenant foreign-key validation
- Host-header hardening
- The inventory WebSocket honors session revocation
- CSV exports are formula-injection-safe

---

## Port Conflicts

### Common Unraid Port Conflicts

These ports are commonly used by Unraid and should be avoided:

| Port | Typical Use | Conflict            |
| ---- | ----------- | ------------------- |
| 80   | HTTP        | Unraid WebUI, nginx |
| 443  | HTTPS       | Unraid WebUI, nginx |
| 3000 | Various     | Grafana, many apps  |
| 3306 | MySQL       | MySQL               |
| 5432 | PostgreSQL  | PostgreSQL          |
| 6379 | Redis       | Redis               |
| 8080 | HTTP Alt    | Many apps           |
| 8443 | HTTPS Alt   | Many apps           |
| 9000 | Various     | Portainer           |

### Recommended Safe Ports

**The Logbook Defaults (Safe):**

- 7880 - Frontend WebUI
- 7881 - Backend API (Docker Compose stack only; the Community Applications
  container serves the API on the WebUI port)

**If These Conflict:**

- 10880, 10881
- 11880, 11881
- Any 5-digit port above 10000

### Checking Port Availability

```bash
# Check if port is in use
netstat -tuln | grep :7880

# List all listening ports
netstat -tuln | grep LISTEN

# Check from Unraid terminal
lsof -i :7880
```

---

## Database Setup Details

### Creating Database and User

**Method 1: Command Line**

```bash
# Access MySQL
docker exec -it logbook-db mysql -u root -p

# In MySQL prompt:
CREATE DATABASE the_logbook CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER 'logbook_user'@'%' IDENTIFIED BY 'YourStrongPasswordHere';
GRANT ALL PRIVILEGES ON the_logbook.* TO 'logbook_user'@'%';
FLUSH PRIVILEGES;
SHOW GRANTS FOR 'logbook_user'@'%';
EXIT;
```

**Method 2: phpMyAdmin** (if installed)

1. Login to phpMyAdmin
2. Go to **Databases**
3. Create new database: `the_logbook`
   - Collation: `utf8mb4_unicode_ci`
4. Go to **User accounts**
5. Add user account:
   - Username: `logbook_user`
   - Host: `%` (any host)
   - Password: Strong password
   - Grant all privileges on `the_logbook.*`

### Disk Used by the Database

`docker-compose-unraid.yml` and `docker-compose-build-from-source.yml` write
every change to disk before confirming it, and keep MySQL's binary logs for 7
days. The logs let you recover to a moment before a mistake, and they sit
beside the database in `/mnt/user/appdata/the-logbook/mysql`
(`binlog.000001`, `binlog.000002`, …). They hold a copy of everything written,
so a department that imports a lot in one week uses more space that week.

```bash
du -ch /mnt/user/appdata/the-logbook/mysql/binlog.* | tail -1
```

To keep fewer days, set `MYSQL_BINLOG_EXPIRE_SECONDS` in `.env` (259200 is 3
days) and run `docker compose up -d`. MySQL deletes older logs itself. Do not
delete the files by hand. If you use your own MySQL container, its settings
apply instead.

### Database Connection Testing

```bash
# Test connection from Unraid terminal
docker exec -it TheLogbook python -c "
from app.core.database import database_manager
import asyncio
async def test():
    try:
        await database_manager.connect()
        print('✓ Database connection successful')
    except Exception as e:
        print(f'✗ Connection failed: {e}')
asyncio.run(test())
"
```

### Common Database Issues

**Issue: Can't connect to database**

```bash
# Check MySQL is running
docker ps | grep logbook-db

# Check MySQL logs
docker logs logbook-db

# Verify credentials
docker exec -it logbook-db mysql -h localhost -u logbook_user -p
```

**Issue: Access denied for user**

```sql
-- Recreate user with correct permissions
DROP USER IF EXISTS 'logbook_user'@'%';
CREATE USER 'logbook_user'@'%' IDENTIFIED BY 'password';
GRANT ALL PRIVILEGES ON the_logbook.* TO 'logbook_user'@'%';
FLUSH PRIVILEGES;
```

**Issue: Table doesn't exist**

```bash
# Run database migrations
docker exec -it TheLogbook alembic upgrade head
```

---

## Troubleshooting

### Container Won't Start

**Check Logs:**

```bash
docker logs TheLogbook
```

**Common Issues:**

1. **Port Already in Use**

   ```bash
   # Find what's using the port
   netstat -tuln | grep :7880

   # Solution: Change to different port in template
   ```

2. **Database Connection Failed**

   ```bash
   # Verify database is running
   docker ps | grep logbook-db

   # Test connection
   docker exec -it logbook-db mysql -u logbook_user -p

   # Check DB_HOST is correct (Unraid IP or container name)
   ```

3. **Missing Environment Variables**

   ```bash
   # Check container environment
   docker inspect TheLogbook | grep -A 20 "Env"

   # Ensure SECRET_KEY and DB_PASSWORD are set
   ```

### WebUI Not Accessible

1. **Check Container Status:**

   ```bash
   docker ps | grep TheLogbook
   ```

2. **Verify Port Mapping:**

   ```bash
   docker port TheLogbook
   ```

3. **Check Firewall:**

   ```bash
   # Unraid should allow by default, but verify:
   iptables -L -n | grep 7880
   ```

4. **Test Directly:**
   ```bash
   curl http://localhost:7880
   ```

### Performance Issues

**Slow Loading:**

1. **Check Resource Usage:**

   ```bash
   docker stats TheLogbook
   ```

2. **Increase Container Resources:**
   - Stop container
   - Edit template
   - Add: `--memory=4g --cpus=2` to Extra Parameters

**Database Slow:**

```sql
-- Optimize database
docker exec -it logbook-db mysqlcheck -u root -p --optimize the_logbook

-- Check table sizes
docker exec -it logbook-db mysql -u root -p -e "
SELECT table_schema, table_name,
       ROUND((data_length + index_length) / 1024 / 1024, 2) as 'Size (MB)'
FROM information_schema.tables
WHERE table_schema = 'the_logbook'
ORDER BY (data_length + index_length) DESC;
"
```

### Can't Access from Other Devices

1. **Check Unraid Settings:**
   - Settings → Network Settings
   - Ensure network bridge is properly configured

2. **Check ALLOWED_ORIGINS** names every `https://` address members use:

   ```bash
   # In container template, set:
   ALLOWED_ORIGINS=https://logbook.yourdomain.com
   ```

3. **Check Router/Firewall:**
   - Ensure port 7880 is not blocked
   - Check any VLANs or network isolation

### SSL/HTTPS Setup (with Reverse Proxy)

**Using Swag (Recommended):**

1. Install **Swag** from Community Apps

2. Create proxy conf: `/mnt/user/appdata/swag/nginx/proxy-confs/logbook.subdomain.conf`

```nginx
# Keep anonymous suggestion-box submissions out of the access log: a line with
# the client IP and the exact second would identify the member. SWAG includes
# *.subdomain.conf at http level, so the map can live in this file.
map $request_uri $access_loggable {
    "~^/api/v1/suggestions/(boxes/[^/?]+/submissions(\?|$)|follow-up/)" 0;
    default 1;
}

server {
    listen 443 ssl http2;
    listen [::]:443 ssl http2;
    server_name logbook.*;

    include /config/nginx/ssl.conf;

    access_log /config/log/nginx/access.log combined if=$access_loggable;

    location / {
        include /config/nginx/proxy.conf;
        resolver 127.0.0.11 valid=30s;
        set $upstream_app TheLogbook;
        set $upstream_port 3000;
        set $upstream_proto http;
        proxy_pass $upstream_proto://$upstream_app:$upstream_port;
    }
}
```

3. Restart Swag container

4. Access via: `https://logbook.yourdomain.com`

**Using Nginx Proxy Manager:**

1. Add Proxy Host
2. Domain: `logbook.yourdomain.com`
3. Forward Hostname/IP: `192.168.1.X` (Unraid IP)
4. Forward Port: `7880`
5. Enable SSL with Let's Encrypt
6. Save

Nginx Proxy Manager keeps its own access log for each proxy host, which would
record the client IP and exact second of every anonymous suggestion-box
submission. Add the `$access_loggable` map shown for Swag through NPM's custom
nginx configuration, or turn access logging off for this host.

---

## Backup Configuration

### Automated Backups

> **The Community Applications container does not back itself up.** It has no
> backup service, and nothing writes to its `/backups` folder. On that install,
> schedule a `mysqldump` of your MySQL container (User Scripts plugin) and copy
> the uploads folder yourself. The rest of this section describes the Docker
> Compose stack.

Backups run automatically at `BACKUP_TIME` (default: 02:00 daily, in the backup container's `TZ` — `America/New_York` unless you change it).

Every `VERIFY_EVERY_N_BACKUPS` runs (default 7), the service performs an
automated **restore drill** — it loads the fresh dump into a throwaway schema,
confirms the tables restored, and drops it. Check `docker compose logs backup`;
a failed drill repeats loudly every night until resolved. Sync the backup share
off the array, and store `ENCRYPTION_KEY`/`ENCRYPTION_SALT` separately — a
backup without its era's keys cannot decrypt encrypted fields. _(2026-07-31)_

**Backup Location:**

```
/mnt/user/backups/the-logbook/
```

**Backup Contents:**

- Database dump (compressed)
- Uploaded files
- Configuration (sanitized)
- Backup metadata

### Manual Backup

`backup.sh` is a host-side script (it is not shipped inside the container
image) — run it from a clone of the repository on the Unraid host. If your
stack runs under the Compose Manager plugin, this script does not reach it; see
[Stacks run by the Compose Manager plugin](#stacks-run-by-the-compose-manager-plugin)
for the backup command to use instead.

```bash
# Create backup
cd /mnt/user/appdata/the-logbook && ./scripts/backup.sh

# List backups
ls -lh /mnt/user/backups/the-logbook/

# Restore backup
cd /mnt/user/appdata/the-logbook && \
  ./scripts/backup.sh --restore /mnt/user/backups/the-logbook/logbook_backup_20260120_020000.tar.gz
```

### Unraid Backup Best Practices

1. **Use Array for Backups:**
   - Set backup path to array: `/mnt/user/backups/`
   - Ensures redundancy if cache fails

2. **Enable Appdata Backup Plugin:**
   - Backs up entire appdata folder
   - Includes The Logbook configuration

3. **Test Restores:** read the drill result in `docker compose logs backup`, and
   once in a while restore a backup on a spare install. Do not try
   `backup.sh --restore` on the live server: it replaces the current database
   and uploads with the backup's.

---

## Updates

### Updating The Logbook

**Installed with Docker Compose — every install today.** No pre-built image is
published yet, so an update pulls the latest code and rebuilds the images on
your server. From the Unraid terminal, on an install made by
`unraid-setup.sh`, run it again and choose **2** (update):

```bash
cd /mnt/user/appdata/the-logbook/unraid && ./unraid-setup.sh
```

On a [build-from-source](./BUILD-FROM-SOURCE-ON-UNRAID.md) install, run the
update script, which refuses any other layout:

```bash
cd /mnt/user/appdata/the-logbook && ./unraid/update.sh
```

`update.sh` takes a verified database dump first, rebuilds, recreates the
containers and waits for the backend to report healthy; on a failure it prints
the exact rollback steps. See [QUICK-START.md](./QUICK-START.md#updating-the-logbook)
for the manual equivalent.

### Stacks run by the Compose Manager plugin

`update.sh` and `backup.sh` drive the stack defined by the compose file in
`/mnt/user/appdata/the-logbook`. A stack created in Unraid's Compose Manager
plugin is defined by the plugin's own file on the flash drive instead, so
neither script can see it. `update.sh` then stops with "The 'db' service isn't
running" even though `logbook-db` is up and healthy. Nothing has been changed
when it stops there.

**Check which one you have** (read-only):

```bash
docker inspect logbook-backend --format \
  '{{index .Config.Labels "com.docker.compose.project.working_dir"}}'
```

A path under `/boot/config/plugins/compose.manager/projects/` means the plugin
runs your stack, and the rest of this section applies. A path of
`/mnt/user/appdata/the-logbook` means the scripts above are the right tools.

**Do not run `docker compose` from `/mnt/user/appdata/the-logbook`** on such an
install. That folder's compose file is not the one your containers came from,
and without the stack's `.env` it either fails with "must be set in .env"
errors or, worse, starts a second, empty stack beside yours.

**Back up before any update** by dumping the running database directly:

```bash
mkdir -p /mnt/user/backups/the-logbook
docker exec logbook-db sh -c 'exec mysqldump --single-transaction --routines --triggers -uroot -p"$MYSQL_ROOT_PASSWORD" "$MYSQL_DATABASE"' \
  | gzip > /mnt/user/backups/the-logbook/preupdate_$(date +%Y%m%d_%H%M%S).sql.gz
```

The credentials come from the container's own environment, so no password is
typed on the command line. Keep `ENCRYPTION_KEY` and `ENCRYPTION_SALT` from the
plugin's `.env` somewhere off the server as well: a dump cannot be decrypted
without them.

**Update** from the plugin (**Docker → Compose**, the stack's gear icon). If
the stack's `compose.yaml` builds from a repository clone (it has `build:`
entries; `grep -n "context:"` on the file shows where), run `git pull` in that
clone first, then **Compose Up** so the images are rebuilt. The backend applies
database migrations when it starts. Confirm they landed:

```bash
docker exec logbook-backend alembic heads     # must print exactly one revision
docker exec logbook-backend alembic current   # must show that revision with (head)
```

**Settings live in the plugin's files, not in this repository.** The compose
file and `.env` under `/boot/config/plugins/compose.manager/projects/<name>/`
are the only copies, and pulling the repository never updates them, so a
setting added upstream has to be added there by hand. A setting reaches the
backend only if the backend's `environment:` block lists it; adding it to
`.env` alone does nothing. To set the public address used in email links, for
example, add this line to that block, indented to match the lines around it:

```yaml
FRONTEND_URL: https://your-logbook.example.org
```

[UPGRADING.md](../docs/UPGRADING.md#unraid-compose-manager) shows how to find
every setting the plugin's file is missing before an upgrade starts requiring
it.

**Installed from the Community Applications template.** The three methods
below pull `ghcr.io/thegspiro/the-logbook`. `:latest` moves only when a
release tag is published; until the first one, they fail with "manifest
unknown" (see the status note at the top of this guide). Migrations run when
the new container starts, as they do in the compose stack.

**Method 1: Community Applications (Recommended)**

1. Go to **Apps** tab
2. Click **Check for Updates**
3. If update available, click **Update**
4. Unraid will pull new image and restart container

**Method 2: Docker Command**

```bash
# Stop container
docker stop TheLogbook

# Pull latest image
docker pull ghcr.io/thegspiro/the-logbook:latest

# Remove old container
docker rm TheLogbook

# Recreate from template (Unraid does this automatically)
```

**Method 3: Force Update**

```bash
# From Unraid terminal
docker pull ghcr.io/thegspiro/the-logbook:latest
# then Docker tab > TheLogbook > Edit > Apply, to recreate the container.
# `docker restart` alone keeps running the old image.
```

### Update Best Practices

1. **Backup First:**

   ```bash
   cd /mnt/user/appdata/the-logbook && ./scripts/backup.sh
   ```

2. **Check Release Notes:**
   - Visit GitHub releases page
   - Review breaking changes
   - Note any migration steps

3. **Update During Low Usage:**
   - Updates typically take 2-5 minutes
   - Schedule during off-hours

4. **Verify After Update:**

   ```bash
   # Check container is running
   docker ps | grep TheLogbook

   # Check logs for errors
   docker logs TheLogbook --tail 50

   # Test WebUI
   curl http://localhost:7880/health
   ```

### Rollback to Previous Version

A Docker Compose install rolls back by restoring the dump `update.sh` took and
checking out the previous commit; the script prints both commands when an
update fails. The steps below are for the Community Applications image.

```bash
# Stop container
docker stop TheLogbook

# In Docker > TheLogbook > Edit, set Repository to the exact version, e.g.
#   ghcr.io/thegspiro/the-logbook:v1.0.0
# and click Apply. Unraid pulls that version and recreates the container.
```

### Running maintenance commands

The upgrade, key-rotation and file-encryption guides give commands like
`docker exec -it intranet-backend python scripts/<name>.py`. `intranet-backend`
is the container name in the standard Docker Compose files. In the Unraid
compose stack the backend container is **`logbook-backend`** (on a
Community Applications install it will be `TheLogbook`), so use:

```bash
docker exec -it logbook-backend python scripts/relocate_uploads.py
```

Run them from the Unraid terminal (the `>_` icon at the top right of the web
UI). Images built before 2026-10-12 do not contain `scripts/`; rebuild the
stack after updating, or copy the folder in for a one-off run:

```bash
docker cp /mnt/user/appdata/the-logbook/backend/scripts logbook-backend:/app/
```

---

## Advanced Configuration

### Custom Network (Docker Bridge)

If you want The Logbook on a custom network:

```bash
# Create network
docker network create logbook-network

# Add to template Extra Parameters:
--network=logbook-network

# Update DB_HOST to use container name if MySQL is on same network
DB_HOST=logbook-db
```

### Resource Limits

Add to Extra Parameters:

```bash
--memory=4g --memory-swap=4g --cpus=2 --cpu-shares=1024
```

### Health Checks

The Logbook includes built-in health checks. Monitor with:

```bash
# Check health status
docker inspect TheLogbook --format='{{.State.Health.Status}}'

# View health check logs
docker inspect TheLogbook --format='{{range .State.Health.Log}}{{.Output}}{{end}}'
```

---

## Support

### Getting Help

1. **Check Logs:**

   ```bash
   docker logs TheLogbook --tail 100
   ```

2. **Visit Support Forum:**
   - [Unraid Forums - The Logbook Thread](https://forums.unraid.net)
   - [GitHub Issues](https://github.com/thegspiro/the-logbook/issues)

3. **Community Support:**
   - Post in Unraid Community Applications support thread
   - Include:
     - Unraid version
     - Container logs
     - Template configuration (sanitized)

### Diagnostics

```bash
# Generate diagnostic report
docker exec TheLogbook python -c "
import platform, psutil, os
print(f'OS: {platform.platform()}')
print(f'Python: {platform.python_version()}')
print(f'CPU: {psutil.cpu_percent()}%')
print(f'RAM: {psutil.virtual_memory().percent}%')
print(f'Disk: {psutil.disk_usage(\"/\").percent}%')
"

```

---

## Security Best Practices

1. **Use Strong Passwords:**
   - Database password: 20+ characters
   - Generate with: `openssl rand -base64 32`

2. **Generate Unique Keys:**
   - Never use default keys
   - Generate new keys: `openssl rand -hex 32`

3. **Enable HTTPS:**
   - Use Swag or Nginx Proxy Manager
   - Let's Encrypt for free SSL certificates

4. **Regular Updates:**
   - Enable auto-updates in Community Apps
   - Check for updates weekly

5. **Backup Regularly:**
   - Daily automated backups
   - Test restores monthly
   - Store backups off-server

6. **Limit Access:**
   - Use Unraid VPN for remote access
   - Don't expose ports to internet directly
   - Reach the site only through your HTTPS reverse proxy

7. **Monitor Logs:**
   ```bash
   # Check for suspicious activity
   docker logs TheLogbook | grep -i "error\|failed\|unauthorized"
   ```

---

## Unraid-Specific Tips

### Dashboard Integration

Add to Unraid dashboard:

1. Install **Organizr** or **Heimdall** from Community Apps
2. Add The Logbook as a tile
3. Icon URL: `https://raw.githubusercontent.com/thegspiro/the-logbook/main/static/logo.png`

### User Scripts

Create custom scripts in: `/boot/config/plugins/user.scripts/scripts/`

**Example: Daily Health Check**

```bash
#!/bin/bash
# The image has no curl; host-side curl against the WebUI port reaches the
# API's /health through the container's nginx.
HEALTH=$(curl -s http://localhost:7880/health | grep -o '"status":"[^"]*"')
if [[ "$HEALTH" != *"healthy"* ]]; then
    echo "The Logbook health check failed!"
    # Send notification
fi
```

### Working With Other Unraid Apps

- **Authentik:** members can sign in with it; see the `AUTHENTIK_*` settings in
  [Environment Variables](../wiki/Configuration-Environment.md#oauth-sign-in).
  LDAP sign-in is not available.
- **Uptime Kuma:** monitor `http://YOUR-UNRAID-IP:7880/health`.

---

## FAQ

**Q: Can I use an existing MySQL instance?**
A: Yes! Just create a new database and user in your existing MySQL instance.

**Q: Does this work with PostgreSQL?**
A: MySQL 8.0 is the supported database. MariaDB is used as a lightweight alternative for ARM/Raspberry Pi deployments.

**Q: Can I change ports after installation?**
A: Yes, stop container, edit template, change ports, restart.

**Q: How much RAM does it need?**
A: The stack as a whole needs about 3 GB at minimum (ClamAV alone uses 1.5–3 GB) and 4 GB or more is recommended; the per-container figures are in [Memory Profiles](../wiki/Deployment-Docker.md#memory-profiles). There is no 2 GB-per-container requirement.

**Q: Can I run multiple instances?**
A: Yes, one per department. Give each its own port, database, Redis and data folders.

**Q: Is there a mobile app?**
A: Members can install the site to their phone's home screen, where it works like an app. There is no app store version.

**Q: Does it support ARM (Raspberry Pi)?**
A: ARM/Raspberry Pi deployments are supported using the `docker-compose.arm.yml` override, which uses MariaDB instead of MySQL 8.0 as a lightweight alternative. Unraid itself is x86_64 and uses MySQL 8.0.

**Q: Can I use with Cloudflare Tunnel?**
A: Yes! Configure tunnel to point to your Unraid IP:7880.

---

## Docker Compose Installation (Alternative)

If you prefer Docker Compose over Community Applications, see:

- **[Quick Start Guide](./QUICK-START.md)** - Automated one-liner setup or step-by-step manual installation
- **[Build from Source](./BUILD-FROM-SOURCE-ON-UNRAID.md)** - Build locally without GitHub Container Registry
- **[docker-compose-unraid.yml](./docker-compose-unraid.yml)** - Compose file the setup script installs (builds images locally)
- **[docker-compose-build-from-source.yml](./docker-compose-build-from-source.yml)** - Local build compose file

---

## Deployment Validation

After installation, validate your deployment:

```bash
# Full validation
./unraid/validate-deployment.sh http://YOUR-UNRAID-IP:7880 http://YOUR-UNRAID-IP:7881

# Diagnose frontend build issues
./unraid/validate-deployment.sh --diagnose-frontend

# Rebuild frontend with correct settings
./unraid/validate-deployment.sh --rebuild-frontend
```

---

## Next Steps

1. Install The Logbook from Community Apps
2. Complete initial setup wizard
3. Configure automated backups
4. Invite team members
5. Customize organization settings
6. Explore modules and features

**Welcome to The Logbook!**
