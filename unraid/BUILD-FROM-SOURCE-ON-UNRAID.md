# Building The Logbook from Source on Unraid

This guide builds and runs The Logbook on Unraid from a clone of the
repository. The [setup script](./QUICK-START.md) does the same work with fewer
steps; choose this layout when you want `./unraid/update.sh` to handle updates.

## Why Build from Source?

- **Updates by script**: `./unraid/update.sh` takes a database dump, rebuilds and
  checks the result. It works with this layout only.
- **Full control**: change the code and rebuild whenever you like.

## Prerequisites

- Unraid 6.9.0 or later
- Git installed on Unraid (usually pre-installed)
- At least 8GB RAM
- 20GB free disk space, including a week of
  [database logs](UNRAID-INSTALLATION.md#disk-used-by-the-database)

---

## Step 1: Clean Up Previous Attempt

> ⚠️ **This step is for a fresh install only.** The `-v` flag **deletes the
> database volume and all data**. Never run it on a working instance — to
> update an existing install, use `./unraid/update.sh` (see
> [Update The Logbook](#update-the-logbook)).

```bash
# Remove any existing setup (DESTROYS DATA — fresh install only)
cd /mnt/user/appdata/the-logbook
docker compose down -v  # -v also DELETES the database volume
cd /mnt/user/appdata
rm -rf the-logbook
```

---

## Step 2: Clone the Repository on Unraid

```bash
# Navigate to appdata directory
cd /mnt/user/appdata

# Clone the repository (this downloads the source code)
git clone https://github.com/thegspiro/the-logbook.git
cd the-logbook

# Verify files are present
ls -la
# You should see: backend/, frontend/, unraid/, etc.
```

---

## Step 3: Copy the Build-from-Source Docker Compose File

```bash
# Copy the special docker-compose file
cp unraid/docker-compose-build-from-source.yml docker-compose.yml

# Copy the environment template
cp unraid/.env.example .env

# Verify
ls -la docker-compose.yml .env
```

---

## Step 4: Configure Environment Variables

```bash
# Edit the .env file
nano .env
```

**CRITICAL - Update these values:**

```bash
# 1. Generate secrets (open a new terminal/SSH session)
# Run these commands and copy the output:
openssl rand -hex 32  # For SECRET_KEY
openssl rand -hex 32  # For ENCRYPTION_KEY
openssl rand -hex 16  # For ENCRYPTION_SALT (set once; never change it)
openssl rand -base64 32 | tr -d "=+/" | cut -c1-25  # For MYSQL_ROOT_PASSWORD
openssl rand -base64 32 | tr -d "=+/" | cut -c1-25  # For DB_PASSWORD
openssl rand -base64 32 | tr -d "=+/" | cut -c1-25  # For REDIS_PASSWORD

# 2. Back in nano, update these lines:
SECRET_KEY=paste_your_generated_secret_key_here
ENCRYPTION_KEY=paste_your_generated_encryption_key_here
ENCRYPTION_SALT=paste_your_generated_salt_here
MYSQL_ROOT_PASSWORD=paste_first_password_here
DB_PASSWORD=paste_second_password_here
REDIS_PASSWORD=paste_third_password_here

# 3. Set both to the public HTTPS address of your reverse proxy. The stack
#    runs in production mode, and members cannot sign in over plain HTTP:
ALLOWED_ORIGINS=https://logbook.yourdomain.com
FRONTEND_URL=https://logbook.yourdomain.com


# 4. Set timezone (optional):
TZ=America/New_York  # Change to your timezone

# 5. Save and exit:
# Press Ctrl+O, Enter, Ctrl+X
```

**Verify your changes:**

```bash
# Make sure you don't have any "CHANGE_ME" values
grep "=CHANGE_ME" .env
# This should return nothing (no output)

# Make sure SECRET_KEY is set
cat .env | grep SECRET_KEY
# Should show your generated key
```

---

## Step 5: Create Required Directories

```bash
# Create all data directories
mkdir -p /mnt/user/appdata/the-logbook/mysql
mkdir -p /mnt/user/appdata/the-logbook/redis
mkdir -p /mnt/user/appdata/the-logbook/data
mkdir -p /mnt/user/appdata/the-logbook/uploads
mkdir -p /mnt/user/appdata/the-logbook/logs
mkdir -p /mnt/user/backups/the-logbook

# Set proper permissions
chown -R 99:100 /mnt/user/appdata/the-logbook
chown -R 99:100 /mnt/user/backups/the-logbook

# The backend runs as uid 1000, not 99, and writes to data, uploads and logs;
# it writes purged audit rows to data/audit_archives before deleting them
mkdir -p /mnt/user/appdata/the-logbook/data/audit_archives
chown -hR 1000:1000 /mnt/user/appdata/the-logbook/data/ /mnt/user/appdata/the-logbook/uploads/ /mnt/user/appdata/the-logbook/logs/
chmod 700 /mnt/user/appdata/the-logbook/data/audit_archives

# Verify
ls -la /mnt/user/appdata/the-logbook/
```

---

## Step 6: Build the Docker Images

**This is the important step!** Instead of pulling from GitHub, we're building locally.

```bash
# Make sure you're in the right directory
cd /mnt/user/appdata/the-logbook

# Build the images (this will take 15-20 minutes the first time)
docker compose build

# You'll see output like:
# [+] Building backend...
# [+] Building frontend...
# This is normal and may take a while
```

**What's happening:**

- **Backend build**: Downloads Python, installs dependencies, creates API server (~5-10 min)
- **Frontend build**: Downloads Node.js, compiles React app, creates Nginx server (~10-15 min)

**Troubleshooting build errors:**

If you get errors during build:

```bash
# Check Docker has enough space
df -h

# Check memory
free -h

# If low on memory, build one at a time:
docker compose build backend
docker compose build frontend
```

---

## Step 7: Start The Logbook

```bash
# Start all services
docker compose up -d

# Watch the logs to verify startup
docker compose logs -f

# Wait for "✓ Redis connected" and "Server started on port 3001"

# Press Ctrl+C to stop watching logs (containers keep running)
```

---

## Step 8: Verify Everything is Running

```bash
# Check container status (all should show "Up" and "healthy")
docker compose ps

# Expected output:
# NAME                 STATUS                    PORTS
# logbook-backend      Up (healthy)              0.0.0.0:7881->3001/tcp
# logbook-frontend     Up (healthy)              0.0.0.0:7880->80/tcp
# logbook-db           Up (healthy)
# logbook-redis        Up (healthy)

# Test the backend health endpoint
curl http://localhost:7881/health
# Should return: {"status":"healthy"...}

# Test the frontend
curl http://localhost:7880
# Should return HTML
```

---

## Step 9: Access The Logbook

1. **Point your HTTPS reverse proxy** (SWAG, Nginx Proxy Manager or a
   Cloudflare Tunnel) at `http://YOUR-UNRAID-IP:7880`. See
   [HTTPS with Reverse Proxy](../docs/deployment/unraid.md#https-with-reverse-proxy).
2. **Open** `https://logbook.yourdomain.com`. The plain `http://` address shows
   the page, but signing in there fails.
3. **Complete Initial Setup:**
   - Create admin account
   - Set up organization details
   - Configure settings

**Congratulations! The Logbook is running!** 🎉

---

## Management Commands

### View Logs

```bash
cd /mnt/user/appdata/the-logbook

# All services
docker compose logs -f

# Specific service
docker compose logs -f backend
docker compose logs -f frontend
docker compose logs -f db

# Last 100 lines
docker compose logs --tail 100
```

### Stop/Start/Restart

```bash
cd /mnt/user/appdata/the-logbook

# Stop
docker compose stop

# Start
docker compose start

# Restart
docker compose restart

# Stop and remove (keeps data)
docker compose down

# Start from scratch
docker compose up -d
```

### Update The Logbook

When there are code updates, use the safe update script. It takes a
**consistent database dump first**, pulls the latest code (fast-forward
only), **reconciles the compose build contexts with the Dockerfiles it just
pulled**, rebuilds the images, recreates the containers **without touching the
database volume**, and waits for the backend to report healthy. If anything
fails, it prints exact rollback instructions.

```bash
cd /mnt/user/appdata/the-logbook

./unraid/update.sh              # safe update from main
./unraid/update.sh --no-cache   # force a clean rebuild
./unraid/update.sh -y           # skip the confirmation prompt
```

Prefer the script over running the steps by hand — it guards against the two
ways an update can lose data (a live-directory copy that produces a corrupt
backup, and accidentally passing `-v` to `docker compose down`).

If you do run the steps manually, note: use `docker compose` (v2, a
subcommand), preserve the volumes (never `docker compose down -v`), and take
a `mysqldump` backup first — the database persists in the
`/mnt/user/appdata/the-logbook/mysql` bind mount and survives `build`, `up`,
and `down` (without `-v`).

Run the build-context check between the pull and the build as well:

```bash
git pull
./scripts/sync-compose-build-context.sh --fix -f docker-compose.yml
docker compose build
```

A pull can change what a Dockerfile copies out of its build context — the
frontend's moved to the repository root so `npm ci` could reach the workspace
lockfile — and `docker compose config` never opens the Dockerfile, so a stale
`context:` passes validation and then fails the build on
`"/frontend/nginx.conf": not found`. This matters most if you edited your
compose file (different ports, volume paths, or service names): the pull
updates the file in the repository, not the one you are running. Drop `--fix`
to report drift without rewriting anything; with `--fix`, the file is backed up
before it is touched.

### Backup

The database lives in a bind mount and is dumped with `mysqldump` (a
consistent snapshot). Take a manual dump any time:

```bash
cd /mnt/user/appdata/the-logbook

# Consistent dump of the running database, restricted to the current host user
(umask 077
 install -d -m 700 /mnt/user/backups/the-logbook
 docker compose exec -T db sh -c \
   'mysqldump --single-transaction --routines --triggers \
      -uroot -p"$MYSQL_ROOT_PASSWORD" "$MYSQL_DATABASE"' \
   | gzip > /mnt/user/backups/the-logbook/manual_$(date +%Y%m%d_%H%M%S).sql.gz)

# View backups
ls -lh /mnt/user/backups/the-logbook/
```

> The backend production image does **not** include `scripts/backup.sh`, so
> `docker compose exec backend /app/scripts/backup.sh` will not work — use the
> `mysqldump` command above (or `./unraid/update.sh`, which backs up for you).

### Database Access

```bash
# Access MySQL shell
docker compose exec db mysql -u root -p
# Enter MYSQL_ROOT_PASSWORD from .env

# Inside MySQL:
USE the_logbook;
SHOW TABLES;
SELECT COUNT(*) FROM users;
exit;
```

---

## Troubleshooting

### Build fails with "no space left on device"

```bash
# Clean up Docker
docker system prune -a

# Check disk space
df -h
```

### Build fails with "network timeout"

Your internet connection dropped during package download. Just run again:

```bash
docker compose build
```

### Containers fail to start

```bash
# Check logs for errors
docker compose logs backend
docker compose logs db

# Common issues:
# - Wrong password in .env
# - Database not ready (wait 30 seconds and try again)
# - Port conflicts (7880 or 7881 already in use)
```

### "Database connection failed"

```bash
# Verify database is running
docker compose ps db
# Should show "Up (healthy)"

# Check database logs
docker compose logs db

# Verify password matches in .env
cat .env | grep DB_PASSWORD
cat .env | grep MYSQL_ROOT_PASSWORD
```

### Can't access web interface

```bash
# 1. Verify frontend is running
docker compose ps frontend
# Should show "Up (healthy)"

# 2. Check if port is accessible
curl http://localhost:7880
# Should return HTML

# 3. Check firewall (Unraid usually allows all)
# 4. Verify IP address is correct
ip addr show | grep "inet " | grep -v 127.0.0.1
```

### "Permission denied" errors

```bash
# Fix permissions
chown -R 99:100 /mnt/user/appdata/the-logbook
chown -R 99:100 /mnt/user/backups/the-logbook

# The backend runs as uid 1000, not 99, and writes to data, uploads and logs;
# it writes purged audit rows to data/audit_archives before deleting them
mkdir -p /mnt/user/appdata/the-logbook/data/audit_archives
chown -hR 1000:1000 /mnt/user/appdata/the-logbook/data/ /mnt/user/appdata/the-logbook/uploads/ /mnt/user/appdata/the-logbook/logs/
chmod 700 /mnt/user/appdata/the-logbook/data/audit_archives
docker compose restart
```

---

## Performance Tuning

### For Unraid servers with limited RAM (8GB)

Edit `docker-compose.yml`:

```yaml
db:
  command: >
    --innodb_buffer_pool_size=256M  # Down from 512M

redis:
  command: redis-server --maxmemory 128mb # Down from 256mb
```

### For powerful Unraid servers (16GB+ RAM)

```yaml
db:
  command: >
    --innodb_buffer_pool_size=1G  # Up from 512M

redis:
  command: redis-server --maxmemory 512mb # Up from 256mb
```

---

## Pre-Built Images

The project does not publish pre-built images, and no Unraid compose file pulls
them. `unraid/docker-compose-unraid.yml` — the file `unraid-setup.sh` installs —
also builds the backend and frontend locally (tagged
`the-logbook-backend:local` / `the-logbook-frontend:local`), so switching to it
gains nothing over this layout and stops `./unraid/update.sh` from running.

---

## Summary

✅ **Built locally** - No image registry needed
✅ **Running on Unraid** - Reached through your HTTPS reverse proxy, which forwards to port 7880
✅ **Auto-starts on boot** - `restart: unless-stopped` policy
✅ **Auto-backups** - Daily at 2 AM to `/mnt/user/backups/`
✅ **All data persisted** - Survives container restarts

**You're all set!** 🚀
