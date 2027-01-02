# Docker Deployment

Install and operate The Logbook with Docker Compose on Linux, macOS or Windows
(WSL2). Unraid has its own compose file and scripts — see
[Unraid Deployment](Deployment-Unraid). HTTPS, backups, monitoring and cloud
hosting are on [Production Deployment](Deployment-Production).

---

## Requirements

- Docker Engine with the Compose plugin, **Compose v2.24.4 or later**
  (`docker compose version`). The production override uses `!override` and
  `!reset`, which older Compose rejects — upgrade Compose rather than editing
  the tags out.
- 4 GB RAM; the floor is set by ClamAV — see [Memory Profiles](#memory-profiles).
- Git, and OpenSSL for generating secrets.

---

## Compose Files

The stack is assembled from a base file plus overrides. Always run `docker
compose` from the repository root.

| File                                   | Purpose                                                                                                                            |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `docker-compose.yml`                   | Base. On its own it is a **development** configuration: `uvicorn --reload`, source bind mount, backend port published, API docs on |
| `docker-compose.prod.yml`              | Production override: backend production image, no `--reload`, docs off, backend port unpublished, backup sidecar                   |
| `docker-compose.proxy.yml`             | Bundled nginx as the only entrance; stops publishing the frontend port                                                             |
| `docker-compose.external-services.yml` | Use a MySQL and Redis outside the stack                                                                                            |
| `docker-compose.minimal.yml`           | Lower memory limits for small hosts                                                                                                |
| `docker-compose.arm.yml`               | ARM64 platform; MariaDB 10.11 in place of MySQL                                                                                    |
| `docker-compose.department.yml`        | One install per department: publishes the frontend and public website on `127.0.0.1` only, for the host's nginx                    |

Pin the files a deployment uses in `.env` so every bare `docker compose ...`
command applies them:

```bash
COMPOSE_FILE=docker-compose.yml:docker-compose.prod.yml
```

Both installers write this line. What the production override enforces at
startup is described in
[Production → Startup Security Gate](Deployment-Production#startup-security-gate).

---

## Install with a Script

### Universal installer

For Debian/Ubuntu/Raspberry Pi OS, Fedora/RHEL/Rocky/Alma, Alpine,
Arch, macOS and WSL2, on x86_64 or ARM64. The stack does not support 32-bit
ARM. The installer has no interactive prompts,
so it can be piped to `bash`:

```bash
curl -sSL https://raw.githubusercontent.com/thegspiro/the-logbook/main/scripts/universal-install.sh \
  | bash -s -- --public-url https://logbook.example.org --dir "$HOME/the-logbook"
```

| Option               | Effect                                                                                                                                                                                                                             |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--public-url <url>` | Required. Written to `FRONTEND_URL`. Also read from `LOGBOOK_PUBLIC_URL`. Must start with `http://` or `https://`; `localhost`/`127.*` is refused. May be omitted only when an existing `.env` already has a public `FRONTEND_URL` |
| `--dir <path>`       | Install directory. Default: the current directory when it is empty or a checkout, otherwise `./the-logbook` in it                                                                                                                  |
| `--profile <name>`   | `minimal`, `standard` (default), `full` or `auto` — see below                                                                                                                                                                      |
| `--arm`              | Build ARM64 images on another kind of machine                                                                                                                                                                                      |
| `--no-docker`        | Do not install Docker                                                                                                                                                                                                              |
| `--help`             | Show usage                                                                                                                                                                                                                         |

What it does:

1. Installs Docker and the Compose plugin if `docker compose` is missing
   (Homebrew's Docker Desktop on macOS — start it, then re-run), and Git.
2. Clones the repository into `--dir`, or pulls it if a checkout is there.
3. Writes `.env` (mode `600`) with generated secrets, `ENVIRONMENT=production`,
   the `COMPOSE_FILE` pin above, `SECURITY_REQUIRE_TLS=false` for the bundled
   plaintext MySQL/Redis, `FRONTEND_URL`, `ALLOWED_ORIGINS` (the origin of
   `--public-url`, e.g. `https://logbook.example.org`) and `TZ` (your shell's,
   or `UTC`). An existing `.env` is kept: the installer only appends a missing
   `COMPOSE_FILE`, fills in a missing or `localhost` `FRONTEND_URL`, and adds
   the `FRONTEND_URL` origin to `ALLOWED_ORIGINS` when that list names only
   `localhost` addresses. A list that already has a public address is left
   alone.
4. Builds and starts the base and production files (plus
   `docker-compose.proxy.yml` when `.env` pins it — and stops first if the
   certificate it needs is missing), then waits for the backend's health
   check. It does not run Alembic itself: the backend applies migrations as it
   starts _(2026-12-16)_.

Profiles:

| Profile    | Effect                                                                                                               |
| ---------- | -------------------------------------------------------------------------------------------------------------------- |
| `minimal`  | Writes smaller MySQL tuning values to `.env`                                                                         |
| `standard` | Default tuning values                                                                                                |
| `full`     | Larger tuning values, and also starts Elasticsearch and MinIO (`COMPOSE_PROFILES` and generated passwords in `.env`) |
| `auto`     | Picks by RAM: under 3 GB `minimal`, under 7 GB `standard`, otherwise `full`                                          |

The tuning values (`MYSQL_BUFFER_POOL_SIZE`, `MYSQL_MAX_CONNECTIONS`) are read
by `docker-compose.prod.yml` and `docker-compose.arm.yml`; the installer does not apply
`docker-compose.minimal.yml` or `docker-compose.arm.yml`. To use them, pin them
in `COMPOSE_FILE` after installing (see [Memory Profiles](#memory-profiles) and
[ARM and Raspberry Pi](#arm-and-raspberry-pi)).

**Finish the install:**

1. Put an HTTPS reverse proxy in front of port 3000 —
   [Production → HTTPS and Reverse Proxy](Deployment-Production#https-and-reverse-proxy).
2. If members will reach the site at an address other than `--public-url`
   (another hostname, or `https://` where you gave `http://`), set
   `FRONTEND_URL` and `ALLOWED_ORIGINS` in `.env` to it and run
   `docker compose up -d`. The backend only answers requests addressed to a
   hostname in `ALLOWED_ORIGINS` (plus `localhost`).
3. Log out and back in if the installer added you to the `docker` group.

If the installer ends with "Services may still be starting", check
`curl -s http://localhost:3000/health` and `docker compose ps`; the first build
and ClamAV's first signature download take several minutes.

### install.sh (Ubuntu/Debian)

Run from a clone, as a regular user with `sudo` (it refuses to run as root):

```bash
git clone https://github.com/thegspiro/the-logbook.git
cd the-logbook
./install.sh --docker --public-url https://logbook.example.org
```

It installs Docker, copies `.env.example` to `.env` with generated secrets,
`ENVIRONMENT=production`, the `COMPOSE_FILE` pin and
`SECURITY_REQUIRE_TLS=false`, then builds and starts the production stack and
waits until the backend, which migrates the database as it starts, is ready. Without `--public-url` (or `LOGBOOK_PUBLIC_URL`) it asks when run from a
terminal. Run with no arguments for an interactive menu.

When it writes a new `.env`, `install.sh` appends the `--public-url` origin
(scheme, hostname and optional port) to `ALLOWED_ORIGINS` _(2026-12-16)_; the
backend derives both its CORS list and its Host-header allowlist from this
value, so requests addressed to any other hostname are refused. An existing
`.env` is kept; a re-run adds the origin only when the list names no public
address, and a `FRONTEND_URL` that is missing or `localhost` is filled in. If members reach the site at more than
one address, add each origin and run `docker compose up -d`. Then add the HTTPS
reverse proxy as above.

**Several departments on one host** _(2026-12-16)_: give each its own clone and
run `./install.sh --docker --department <name> --port <port> --public-url <url>`
there, then `sudo ./scripts/setup-ssl.sh <hostname> <admin-email> --docker --port <port>`
for the host's nginx and certificate. The install's containers, volumes and
network are named `logbook-<name>`, and its frontend and public website listen
on `127.0.0.1:<port>` and `<port>+1` only. The full procedure is
[DEPARTMENT_INSTALLS.md](https://github.com/thegspiro/the-logbook/blob/main/docs/DEPARTMENT_INSTALLS.md);
the variables it writes are in
[Environment → One install per department](Configuration-Environment#one-install-per-department).

`./install.sh --traditional` installs MySQL, Redis, nginx and the backend
directly on the host under systemd instead of Docker. It needs Python 3.13 or
newer (Debian 13, Ubuntu 25.04+, or installed beforehand) and stops before
installing anything if it cannot find one. It also builds the frontend, which
needs Node.js 22.22.1+ and npm 10+; the script stops if they are missing or
older, so install a current Node.js first. It sets up ClamAV, `ffmpeg` and a
Redis password itself.
See
[DEPLOYMENT.md → Traditional Server Deployment](https://github.com/thegspiro/the-logbook/blob/main/docs/DEPLOYMENT.md#option-2-traditional-server-deployment).

---

## Install Manually

<!-- video: 01-install-02-manual-docker.mp4 -->

> **Video:** [Manual Docker Setup](https://www.youtube.com/watch?v=ScMw6zgsp88)

<!-- /video -->

```bash
git clone https://github.com/thegspiro/the-logbook.git
cd the-logbook
cp .env.example .env
```

Replace every `CHANGE_ME` value in `.env`:

```bash
openssl rand -hex 32   # SECRET_KEY
openssl rand -hex 32   # ENCRYPTION_KEY
openssl rand -hex 16   # ENCRYPTION_SALT
openssl rand -base64 24 | tr -d '=+/'   # MYSQL_ROOT_PASSWORD, DB_PASSWORD, REDIS_PASSWORD (one each)
```

**Local trial (development configuration):**

```bash
docker compose up -d
```

Frontend `http://localhost:3000`, backend `http://localhost:3001`, API docs
`http://localhost:3001/docs`.

**Production:** also set these in `.env`, then start:

```bash
ENVIRONMENT=production
DEBUG=false
ENABLE_DOCS=false
ALLOWED_ORIGINS=https://logbook.example.org
FRONTEND_URL=https://logbook.example.org
# The bundled MySQL and Redis do not terminate TLS; the production override
# requires TLS to both unless this records the decision
SECURITY_REQUIRE_TLS=false
COMPOSE_FILE=docker-compose.yml:docker-compose.prod.yml
```

```bash
docker compose up -d --build
docker compose ps
curl -s http://localhost:3000/health
```

The backend is not published in production; the frontend's nginx forwards
`/api` and `/health` to it. Put HTTPS in front of port 3000 —
[Production → HTTPS and Reverse Proxy](Deployment-Production#https-and-reverse-proxy).
The backend applies database migrations itself when it starts.

---

## Configuration

### Environment templates

| Template            | Contents                                                                                                                             |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `.env.example`      | About 60 variables: secrets, database, Redis, CORS, `FRONTEND_URL`, ports, timezone, email. Defaults to `ENVIRONMENT=development`    |
| `.env.example.full` | About 210 variables: adds storage, SSO, SMS, HIPAA and security tuning, and development tools. Defaults to `ENVIRONMENT=development` |

Start from `.env.example` and copy individual settings from
`.env.example.full` as needed. Do not copy `.env.example.full` wholesale for
the bundled stack: its `DB_HOST=localhost` is ignored there (see below), and
would point the backend at its own container if you later add the
external-services override. Every variable is described in
[Environment Variables](Configuration-Environment); check a configuration
before restarting with the
[preflight command](Configuration-Environment#check-the-configuration-before-you-restart-2026-08-18).

### How `.env` reaches the backend

`.env` is read by Docker Compose, not copied into the image. Compose passes the
backend the variables named in the backend service's `environment:` block,
which lists every backend setting with the application's default, so any
backend setting can be set from `.env`.

Exceptions pinned by the compose file: `DB_HOST`, `DB_PORT`, `REDIS_HOST` and
`REDIS_PORT` always point at the bundled `mysql` and `redis` services (use the
[external-services override](#external-database-and-redis) to change them),
and `docker-compose.prod.yml` fixes `ENVIRONMENT`, `DEBUG`, `ENABLE_DOCS` and
`SECURITY_ENFORCE_HTTPS`. Variables that are not backend settings
(`MYSQL_ROOT_PASSWORD`, `MINIO_*`, `ELASTIC_PASSWORD`) go only to their own
services.

Apply a change with `docker compose up -d`, which recreates the containers
whose configuration changed. `docker compose restart` keeps the old
environment. To see what a service will receive:

```bash
docker compose config | grep SMTP_HOST
```

### Frontend build settings

`VITE_API_URL` is passed as a build argument (`/api/v1`) in
`docker-compose.yml`; Vite bakes it into the bundle, so a change needs
`docker compose build frontend`. No `frontend/.env` is needed for Docker.

---

## Services

| Service    | Container           | Port                                    | Notes                                                                      |
| ---------- | ------------------- | --------------------------------------- | -------------------------------------------------------------------------- |
| `frontend` | `intranet-frontend` | `FRONTEND_PORT` (3000) → 80             | nginx (`nginx:1.30-alpine`); serves the app, forwards `/api` and `/health` |
| `frontend` | (same container)    | `PUBLIC_SITE_PORT` (3002) → 8080        | The [public website](Public-Website); 404 until published                  |
| `backend`  | `intranet-backend`  | `BACKEND_PORT` (3001), development only | FastAPI; not published with the production override                        |
| `mysql`    | `intranet-mysql`    | internal                                | MySQL 8.0                                                                  |
| `redis`    | `intranet-redis`    | internal                                | Redis 7, password required                                                 |
| `clamav`   | `intranet-clamav`   | internal (3310)                         | Malware scanner, always started                                            |
| `backup`   | (Compose default)   | —                                       | Production override only; nightly backups                                  |

Container names take the prefix `LOGBOOK_CONTAINER_PREFIX` (default
`intranet`), which a department install sets to `logbook-<name>`.

Optional services, started by profile (`docker compose --profile <name> up -d`):

| Service         | Profile       | Notes                                                                                                                                                                                               |
| --------------- | ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `nginx`         | `production`  | `nginx:1.30-alpine`; TLS on `NGINX_HTTP_PORT`/`NGINX_HTTPS_PORT` (80/443) with post-quantum key exchange; prefer `docker-compose.proxy.yml` — see [Production](Deployment-Production#bundled-nginx) |
| `elasticsearch` | `with-search` | No backend setting connects to it; needs `ELASTIC_PASSWORD`                                                                                                                                         |
| `minio`         | `with-s3`     | S3-compatible storage; set `MINIO_ROOT_USER` and `MINIO_ROOT_PASSWORD`                                                                                                                              |
| `mailhog`       | `development` | Mail catcher; UI on `127.0.0.1:8025`, SMTP on `127.0.0.1:1025`                                                                                                                                      |

**ClamAV** scans every upload before it is stored. It needs 1.5–3 GB of RAM,
keeps signatures in the `clamav_data` volume and takes a few minutes to become
healthy on first start; until then uploads get a retryable 503. Configuration
and the consequences of `CLAMAV_ENABLED=false`:
[Security Configuration → Malware scanning](Configuration-Security#malware-scanning-of-uploads).

Named volumes (prefixed with the Compose project name — `COMPOSE_PROJECT_NAME`,
by default the directory name, e.g. `the-logbook_uploads`): `mysql_data`, `redis_data`,
`uploads`, `clamav_data`; with the production override also `backups` and
`audit_archives`.

The backend runs as `appuser` (uid 1000), and a new `uploads` volume takes its
ownership from the image, which creates `/app/uploads` owned by that user
_(2026-12-06)_. A volume Docker created from an older image can be owned by
`root`, and a document upload then fails with HTTP 500 and a `PermissionError`
in the backend log. Rebuilding does not change an existing volume; the repair,
which keeps the stored files, is in
[Troubleshooting](https://github.com/thegspiro/the-logbook/blob/main/docs/TROUBLESHOOTING.md#local-uploads-fail-with-permissionerror-under-appuploads).

---

## Common Operations

```bash
docker compose up -d                 # start, or apply .env changes
docker compose down                  # stop and remove containers (volumes kept)
docker compose restart backend       # restart one service
docker compose ps                    # status

docker compose logs -f               # follow all logs
docker compose logs --tail=50 backend

docker compose up -d --build         # rebuild images and recreate
docker compose exec backend alembic upgrade head   # migrations by hand (normally run at startup)
```

Backups: [Production → Backup and Recovery](Deployment-Production#backup-and-recovery).

---

## Updating

Back up first ([Production → Backup and Recovery](Deployment-Production#backup-and-recovery)),
then from the install directory:

```bash
git pull

# Repair compose build contexts if a pulled Dockerfile now copies files from
# outside them. `docker compose config` never opens the Dockerfile, so a stale
# context passes validation and fails the build. Needed mainly when you run
# your own compose file; drop --fix to report without changing anything.
./scripts/sync-compose-build-context.sh --fix -f docker-compose.yml

docker compose up -d --build
docker compose ps
```

The backend runs pending migrations when it starts, holding a MySQL lock
(`the_logbook_migrations`) while it does; a hand-run `alembic upgrade head`
waits for that lock, up to 300 seconds, rather than migrating alongside it
_(2026-12-16)_. For a production
deployment, also run the preflight check before the restart —
[Production → Updating in Production](Deployment-Production#updating-in-production).
If it then fails with a schema error, keep the volumes (`down -v` deletes all
data) and follow
[Recover from a failed upgrade](https://github.com/thegspiro/the-logbook/blob/main/docs/BACKUP.md#recover-from-a-failed-upgrade).

---

## Memory Profiles

Memory limits set in the compose files (`deploy.resources.limits`):

| Service    | Base                           | With `docker-compose.minimal.yml`       |
| ---------- | ------------------------------ | --------------------------------------- |
| `mysql`    | 1024 MB                        | 256 MB                                  |
| `backend`  | 768 MB                         | 384 MB (single worker)                  |
| `redis`    | 128 MB                         | 96 MB (64 MB maxmemory, no persistence) |
| `frontend` | 128 MB                         | 128 MB                                  |
| `clamav`   | no limit, 1.5–3 GB in practice | unchanged                               |

The minimal override shrinks the application to about 1 GB, but ClamAV is
unchanged, so plan for at least 3 GB in total. To use it in production:

```bash
COMPOSE_FILE=docker-compose.yml:docker-compose.prod.yml:docker-compose.minimal.yml
```

---

## ARM and Raspberry Pi

<!-- video: 01-install-03-platforms.mp4 -->

> **Video:** [Platform-Specific Notes](https://www.youtube.com/watch?v=W3R5FbiBQxg)

<!-- /video -->

`docker-compose.arm.yml` builds and runs every service for `linux/arm64` and
replaces MySQL with MariaDB 10.11 (tuned by `MYSQL_BUFFER_POOL_SIZE`, default
256M, and `MYSQL_MAX_CONNECTIONS`, default 100). It suits Raspberry Pi 4/5,
Apple Silicon and AWS Graviton.

Raspberry Pi: use a Pi 4 or 5 with 4 GB or more, a **64-bit** OS and, ideally,
a USB 3 SSD instead of the SD card. The overrides target `linux/arm64`, and the
ClamAV image is not published for 32-bit ARM.

```bash
git clone https://github.com/thegspiro/the-logbook.git
cd the-logbook
cp .env.example .env    # complete it as in "Install Manually"

# in .env:
COMPOSE_FILE=docker-compose.yml:docker-compose.prod.yml:docker-compose.minimal.yml:docker-compose.arm.yml

docker compose up -d --build
```

Drop `docker-compose.minimal.yml` on an 8 GB board.

---

## External Database and Redis

To use a MySQL and Redis this stack does not start — Amazon RDS and
ElastiCache, another managed service, or servers elsewhere on your network —
layer `docker-compose.external-services.yml` last (after
`docker-compose.proxy.yml` if you use it):

```bash
COMPOSE_FILE=docker-compose.yml:docker-compose.prod.yml:docker-compose.external-services.yml
```

The override:

- passes `DB_HOST`, `DB_PORT`, `REDIS_HOST` and `REDIS_PORT` from `.env` to
  the backend, with no defaults — a missing one stops `docker compose` with a
  message naming it. Set the real endpoints: `localhost`, `mysql` or `redis`
  would name the backend's own container or services that no longer start;
- drops the backend's dependency on the bundled `mysql` and `redis`;
- keeps `mysql`, `redis` and the production `backup` sidecar from starting.
  Never start them by name (`docker compose up -d mysql`). Back the database up
  with the provider's backups, and the `uploads` and `audit_archives` volumes
  separately ([AWS guide → Backups](https://github.com/thegspiro/the-logbook/blob/main/docs/deployment/aws.md#method-2-rds),
  [Azure guide → Backups](https://github.com/thegspiro/the-logbook/blob/main/docs/deployment/azure.md#method-2-managed-services),
  [Google Cloud guide → Backups](https://github.com/thegspiro/the-logbook/blob/main/docs/deployment/gcp.md#method-2-managed-services),
  [DigitalOcean guide → Backups](https://github.com/thegspiro/the-logbook/blob/main/docs/deployment/digitalocean.md#method-2-managed-services)).

`MYSQL_ROOT_PASSWORD` still needs a value, because Compose reads the unused
`mysql` definition. `REDIS_PASSWORD` is sent to the external Redis, so it must
require one (an AUTH token on ElastiCache). Use TLS to both: `DB_SSL=true`,
`REDIS_SSL=true`, `SECURITY_REQUIRE_TLS=true`, and CA files `DB_SSL_CA` /
`REDIS_SSL_CA` given as container paths under `/etc/ssl/logbook`, which mounts
`./infrastructure/certs` (or `SSL_CERTS_DIR`). The backend migrates the
external database on start with the same TLS settings.

Check what will start with `docker compose config --services`: `backend`,
`frontend` and `clamav`, plus `nginx` if you use the proxy override.

Full walkthroughs:
[AWS Deployment Guide, Method 2](https://github.com/thegspiro/the-logbook/blob/main/docs/deployment/aws.md#method-2-ec2--rds--elasticache-production)
(RDS and ElastiCache),
[Azure Deployment Guide, Method 2](https://github.com/thegspiro/the-logbook/blob/main/docs/deployment/azure.md#method-2-azure-vm--azure-database-for-mysql--azure-managed-redis-production)
(Azure Database for MySQL and Azure Managed Redis),
[Google Cloud Deployment Guide, Method 2](https://github.com/thegspiro/the-logbook/blob/main/docs/deployment/gcp.md#method-2-compute-engine-vm--cloud-sql-for-mysql--memorystore-production)
(Cloud SQL for MySQL and Memorystore for Redis) and
[DigitalOcean Deployment Guide, Method 2](https://github.com/thegspiro/the-logbook/blob/main/docs/deployment/digitalocean.md#method-2-droplet--managed-mysql--managed-valkey-production)
(Managed MySQL and Managed Valkey).

---

## Docker Image Publishing

**Published release images** _(2026-12-06)_. Pushing an approved release tag
(`v1.0.0-rc.2`, …) runs the `Release Image` workflow, which publishes three
images for amd64 and arm64: `ghcr.io/thegspiro/the-logbook-backend`,
`ghcr.io/thegspiro/the-logbook-frontend` and the combined
`ghcr.io/thegspiro/the-logbook` below. Each gets its exact version, its Git tag
and a `sha-<short>` tag; only a stable release also moves `latest` and the
major.minor tag, so a release candidate never replaces `latest`. A tag whose
version does not match `package.json` is refused, and a branch cannot publish.

To run a published version instead of building on the host, check out the
release and add the shipped overlay in `.env`:

```dotenv
COMPOSE_FILE=docker-compose.yml:docker-compose.prod.yml:docker-compose.release.yml
LOGBOOK_VERSION=1.0.0-rc.2
```

```bash
docker compose pull backend frontend
docker compose run --rm --pull never backend python -m app.preflight
docker compose up -d --no-build
curl -fsS https://your-department.example/version.json   # names the version
```

Procedure, upgrade and rollback:
[RELEASING.md](https://github.com/thegspiro/the-logbook/blob/main/docs/RELEASING.md).

To build and push your own images to GitHub Container Registry, log in with a token
that has `write:packages`, then use the script (optional tag argument, default
`latest`):

```bash
echo "$GITHUB_TOKEN" | docker login ghcr.io -u thegspiro --password-stdin
./scripts/build-and-push-images.sh [tag]
```

or build each image by hand, from the repository root:

```bash
docker build --target production -t ghcr.io/thegspiro/the-logbook-backend:latest ./backend
# The frontend's build context is the repository root (it needs the workspace lockfile)
docker build -f frontend/Dockerfile --target production -t ghcr.io/thegspiro/the-logbook-frontend:latest .
docker push ghcr.io/thegspiro/the-logbook-backend:latest
docker push ghcr.io/thegspiro/the-logbook-frontend:latest
```

Full procedure, including making the packages public:
[DOCKER-BUILD-PUBLISH.md](https://github.com/thegspiro/the-logbook/blob/main/docs/DOCKER-BUILD-PUBLISH.md).

### Combined image (`ghcr.io/thegspiro/the-logbook`)

The Unraid Community Applications template runs a third image: nginx and the
API in one container, assembled by `docker-bake.hcl` from the two production
images above (`docker/combined/Dockerfile`). It listens on **3000** — the web
interface, with `/api` and `/health` proxied to uvicorn on `127.0.0.1:3001`
inside the container — runs as uid 1000, and starts migrations the same way
the backend image does. MySQL and Redis stay outside it; give it `DB_*`,
`REDIS_*`, `SECRET_KEY`, `ENCRYPTION_KEY`, `ENCRYPTION_SALT` and, in
production, the startup-gate settings listed in `unraid/the-logbook.xml`.

The `Release Image` workflow publishes it for amd64 and arm64 when a release
tag is pushed, alongside the two separate images. To build it yourself (BuildKit's bake is required; a plain
`docker build` of that Dockerfile cannot supply the two images it starts
from):

```bash
docker buildx bake -f docker-bake.hcl combined --load
```

Name the file with `-f`: without it bake also reads `docker-compose.yml` and
stops on its required secrets.

---

**See also:** [Installation](Installation) | [Unraid Deployment](Deployment-Unraid) | [Production Deployment](Deployment-Production) | [Environment Variables](Configuration-Environment)
