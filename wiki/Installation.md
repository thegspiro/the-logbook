# Installation

The Logbook runs as a Docker Compose stack: a React frontend served by nginx, a
FastAPI backend, MySQL 8.0, Redis 7, the ClamAV malware scanner and, in
production, a nightly backup sidecar. This page helps you pick an install path;
each platform's full procedure lives on its own page.

---

## Choose a Method

<!-- video: 01-install-03-platforms.mp4 -->

> **Video:** [Platform-Specific Notes](https://www.youtube.com/watch?v=W3R5FbiBQxg)

<!-- /video -->

| Platform                                | Install with                       | Full guide                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| --------------------------------------- | ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Linux server, VM, macOS, Windows (WSL2) | `scripts/universal-install.sh`     | [Docker Deployment](Deployment-Docker#install-with-a-script)                                                                                                                                                                                                                                                                                                                                                                                                     |
| Ubuntu / Debian server                  | `./install.sh --docker`            | [Docker Deployment](Deployment-Docker#install-with-a-script)                                                                                                                                                                                                                                                                                                                                                                                                     |
| Any Docker host, by hand                | `docker compose`                   | [Docker Deployment](Deployment-Docker#install-manually)                                                                                                                                                                                                                                                                                                                                                                                                          |
| Unraid                                  | `unraid/unraid-setup.sh`           | [Unraid Deployment](Deployment-Unraid)                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Raspberry Pi 4/5, other ARM64           | `docker compose` with ARM override | [Docker → ARM and Raspberry Pi](Deployment-Docker#arm-and-raspberry-pi)                                                                                                                                                                                                                                                                                                                                                                                          |
| AWS (recommended)                       | CDK app, ECS on EC2                | [The Logbook on AWS: ECS on EC2](https://github.com/thegspiro/the-logbook/blob/main/docs/deployment/aws-ecs.md)                                                                                                                                                                                                                                                                                                                                                  |
| AWS, Azure, Google Cloud, DigitalOcean  | A VM running one of the above      | [Production → Cloud Platforms](Deployment-Production#cloud-platforms); step by step for [AWS](https://github.com/thegspiro/the-logbook/blob/main/docs/deployment/aws.md), [Azure](https://github.com/thegspiro/the-logbook/blob/main/docs/deployment/azure.md), [Google Cloud](https://github.com/thegspiro/the-logbook/blob/main/docs/deployment/gcp.md) and [DigitalOcean](https://github.com/thegspiro/the-logbook/blob/main/docs/deployment/digitalocean.md) |
| Synology NAS, Proxmox                   | Docker Compose                     | [Production → Cloud Platforms](Deployment-Production#cloud-platforms)                                                                                                                                                                                                                                                                                                                                                                                            |
| Local development                       | `npm run dev`                      | [Development Setup](#development-setup)                                                                                                                                                                                                                                                                                                                                                                                                                          |

**Several departments on one host** _(2026-12-16)_: each department gets its
own install — its own clone, `.env`, database, backups and hostname — set up
with `./install.sh --docker --department <name> --port <port>` behind the
host's nginx. Follow
[DEPARTMENT_INSTALLS.md](https://github.com/thegspiro/the-logbook/blob/main/docs/DEPARTMENT_INSTALLS.md)
once per department.

**Versions** _(2026-12-15)_. The first published release is **1.0.0-rc.2**, a
release candidate meant for a pilot in one department (1.0.0-rc.1 was named
but never published). Each install serves one
department, with its own data, settings and backups. To run a published
version rather than building from source, see
[Docker → Docker Image Publishing](Deployment-Docker#docker-image-publishing).
After an install or upgrade, `https://<your address>/version.json` names the
version the frontend was built from.

Whatever the platform, a deployment that members will use also needs the steps
in [Production Deployment](Deployment-Production): HTTPS in front of the app,
backups copied off the host, and the encryption keys stored somewhere safe.

### Requirements

- **4 GB RAM** for a standard install; the malware scanner runs on every
  install and sets the floor — see
  [Docker → Memory Profiles](Deployment-Docker#memory-profiles).
- **Docker Compose v2.24.4 or later** — see
  [Docker → Requirements](Deployment-Docker#requirements).
- **A public address** for `FRONTEND_URL`, which every emailed link is built
  from; a production backend will not start with a `localhost` value.
- **HTTPS** in front of the app, because production logins need it — see
  [Production → Startup Security Gate](Deployment-Production#startup-security-gate).

---

## Universal Installer

<!-- video: 01-install-01-quick-install.mp4 -->

> **Video:** [What You Need and the One-Line Install](https://www.youtube.com/watch?v=es-ZGI2Q7f0)

<!-- /video -->

Detects the OS and CPU architecture, installs Docker if needed, generates
secrets, writes `.env` and starts the production stack:

```bash
curl -sSL https://raw.githubusercontent.com/thegspiro/the-logbook/main/scripts/universal-install.sh \
  | bash -s -- --public-url https://logbook.example.org --dir "$HOME/the-logbook"
```

Options, what the script does and does not configure, and the steps to finish
afterwards: [Docker → Install with a Script](Deployment-Docker#install-with-a-script).

## Unraid

```bash
bash <(curl -sSL https://raw.githubusercontent.com/thegspiro/the-logbook/main/unraid/unraid-setup.sh)
```

The script asks for the public HTTPS URL of your reverse proxy, so set that up
first. Full procedure: [Unraid Deployment](Deployment-Unraid).

## Docker Compose

<!-- video: 01-install-02-manual-docker.mp4 -->

> **Video:** [Manual Docker Setup](https://www.youtube.com/watch?v=ScMw6zgsp88)

<!-- /video -->

```bash
git clone https://github.com/thegspiro/the-logbook.git
cd the-logbook
cp .env.example .env
# Replace all CHANGE_ME values using the instructions in .env.
docker compose up -d
```

As written this starts the **development** configuration, which is fine for a
local trial. A production install layers `docker-compose.prod.yml`; see
[Docker → Install Manually](Deployment-Docker#install-manually).

## Raspberry Pi and ARM

Raspberry Pi 4 or 5 with 4 GB or more and a 64-bit OS, using the minimal and
ARM compose overrides: [Docker → ARM and Raspberry Pi](Deployment-Docker#arm-and-raspberry-pi).

## Cloud and Other Platforms

Cloud VMs, Synology and Proxmox run the Docker Compose stack; managed MySQL and
Redis are supported through an override. See
[Production → Cloud Platforms](Deployment-Production#cloud-platforms).

---

## Development Setup

For contributors, running the backend and frontend directly on the host.
Prerequisites: Python 3.13+, Node.js 22.22.1+ with npm 10+, and a MySQL
database and Redis instance reachable from the host. Create the database
and a user with permission to migrate its schema before starting the app.

```bash
git clone https://github.com/thegspiro/the-logbook.git
cd the-logbook
python3.13 -m venv .venv
. .venv/bin/activate
python -m pip install -r backend/requirements.txt
npm ci                    # Install from the root lockfile

# The backend reads .env from its working directory (backend/).
cp .env.example backend/.env
# Set the security keys and actual MySQL and Redis connection settings.

npm run dev               # backend on :3001 (uvicorn --reload), frontend on :3000 (Vite)
```

For MySQL and Redis on the host, set `DB_HOST=127.0.0.1` and
`REDIS_HOST=127.0.0.1` in `backend/.env` instead of the container names from
the template. Use the ports and credentials of the running services, not
the template placeholders.

The backend refuses to start on a name in `backend/.env` it does not know, so a
mistyped setting is caught (_"Extra inputs are not permitted"_, naming it). The
names only Docker Compose reads, and retired settings, are accepted and
ignored.

Open `http://localhost:3000`; Vite proxies `/api` to `http://localhost:3001`.
For a different backend address, set `VITE_BACKEND_URL` in the shell that
starts Vite. API docs are at
`http://localhost:3001/docs` while `ENABLE_DOCS=true`.

Details: [Backend Development](Development-Backend) ·
[Frontend Development](Development-Frontend).

---

## After Installing

1. **Run the onboarding wizard** at your site's URL: organization, first
   administrator, security settings, modules. See [Onboarding](Onboarding).
2. **Store the encryption keys.** Copy `ENCRYPTION_KEY` and `ENCRYPTION_SALT`
   from `.env` to a password manager or sealed record kept away from the server
   and its backups. Without them no backup can be decrypted. The app asks you
   to confirm this during setup.
3. **Enable modules** per organization in the app (Organization/Admin Settings
   → Modules). There are no module switches in `.env`. See
   [Module Configuration](Configuration-Modules).
4. **Check backups** are running and copied off the host. See
   [Production → Backup and Recovery](Deployment-Production#backup-and-recovery).
5. **Review security settings:** [Security Configuration](Configuration-Security)
   and [Security Overview](Security-Overview).
6. **Create users and roles:** [Role System](Role-System).
7. **Public website (optional).** It is served on a port of its own
   (`PUBLIC_SITE_PORT`) and needs a hostname of its own, such as
   `www.yourdepartment.org`; see [Public Website](Public-Website#serving-it-operators).
   A proxy you already run (Nginx Proxy Manager, Traefik, Caddy, a Cloudflare
   Tunnel) just gets a proxy host for that port. With a host-installed nginx
   or the Compose `production` profile, `setup-ssl.sh` neither adds the server
   block nor requests the certificate, so do both by hand _(accepted for 1.0,
   owner decision 2026-12-16)_. For a host-installed nginx:

   ```bash
   # 1. Point the hostname's DNS at this server.
   # 2. Copy the example and set the hostname in it.
   sudo cp infrastructure/nginx/public-site.conf.example \
     /etc/nginx/sites-available/logbook-public-site
   sudo sed -i 's/www\.yourdepartment\.org/www.example.org/g' \
     /etc/nginx/sites-available/logbook-public-site
   # 3. Enable only its port-80 block first (comment out the `listen 443`
   #    server block): nginx refuses a certificate path that does not exist.
   sudo ln -s /etc/nginx/sites-available/logbook-public-site /etc/nginx/sites-enabled/
   sudo nginx -t && sudo systemctl reload nginx
   # 4. Request the certificate through that block's ACME location.
   sudo certbot certonly --webroot -w /var/www/certbot -d www.example.org
   # 5. Uncomment the 443 block, then test and reload.
   sudo nginx -t && sudo systemctl reload nginx
   ```

   The renewal timer `setup-ssl.sh` installed runs `certbot renew`, which
   renews this certificate too. Under the Compose `production` profile, mount
   the file as `/etc/nginx/conf.d/public-site.conf`, change the upstream to
   `server frontend:8080;` and point the certificate paths at
   `/etc/nginx/ssl/`, as the file's header says.

---

## Verification

<!-- video: 01-install-04-verify.mp4 -->

> **Video:** [Verifying Your Installation](https://www.youtube.com/watch?v=KWRS_H_gy4g)

<!-- /video -->

Commands for the standard Docker Compose stack, run from the install directory.
On Unraid use [Unraid → Verify](Deployment-Unraid#verify).

```bash
# Every service Up; those with a healthcheck show (healthy)
docker compose ps

# Backend health, through the frontend's nginx (works in every configuration
# that publishes the frontend port)
curl -s http://localhost:3000/health
# {"status":"healthy","ready":true}

# Recent errors
docker compose logs --tail=50 backend
```

`healthy` is what you want. `degraded` (HTTP 200) means Redis is unavailable
and the app runs without it; `unhealthy` (HTTP 503) means the database or
startup has failed. Details:
[Production → Monitoring](Deployment-Production#monitoring). ClamAV takes a few
minutes to become healthy on first start.

Direct checks of the data services (container environment supplies the
credentials):

```bash
docker compose exec mysql sh -c 'mysql -u"$MYSQL_USER" -p"$MYSQL_PASSWORD" -e "SELECT 1"'
docker compose exec redis sh -c 'redis-cli -a "$REDIS_PASSWORD" --no-auth-warning ping'
```

---

## Troubleshooting

<!-- video: 01-install-04-verify.mp4 -->

> **Video:** [Verifying Your Installation](https://www.youtube.com/watch?v=KWRS_H_gy4g)

<!-- /video -->

- [Troubleshooting Guide](Troubleshooting)
- [Container & Docker diagnostics](Troubleshooting#container--docker-diagnostics)
- [Backend diagnostics](Troubleshooting#backend-service-diagnostics)
- [Frontend diagnostics](Troubleshooting#frontend--browser-diagnostics)
- Unraid-specific: [Unraid → Troubleshooting](Deployment-Unraid#troubleshooting)

---

## Uninstall

Back up first if you might want the data
([Production → Backup and Recovery](Deployment-Production#backup-and-recovery)).

```bash
cd the-logbook

docker compose down              # stop and remove containers, keep data
docker compose down -v           # also delete every volume — ALL DATA
docker compose down --rmi local  # also remove the images the stack built

cd .. && rm -rf the-logbook      # remove the checkout and its .env
```

On Unraid, use the setup script's uninstall option:
[Unraid → Uninstall](Deployment-Unraid#uninstall).

---

**Need help?** [GitHub Issues](https://github.com/thegspiro/the-logbook/issues) | [Discussions](https://github.com/thegspiro/the-logbook/discussions)
