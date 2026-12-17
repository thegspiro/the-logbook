# One Install per Department

The Logbook is hosted for departments by its operator, with **one install per
department**: each department gets its own directory, `.env`, secrets,
encryption key, database, uploads, backups, hostname and certificate. Nothing
is shared between departments except the host and its nginx, so one
department's data, outage, upgrade or restore never touches another's.

The application code stays multi-tenant (every table is scoped by
`organization_id`); an install simply holds one organization, the one its
onboarding wizard creates. Nothing in this guide changes or removes that code.

This is the procedure for standing up a new department. Follow it top to
bottom; a step that needs correcting is a documentation defect.

| What                                                             | Per host (once) | Per department |
| ---------------------------------------------------------------- | --------------- | -------------- |
| Docker, nginx, certbot, firewall                                 | yes             |                |
| Directory, `.env`, secrets, encryption key                       |                 | yes            |
| Compose project, containers, volumes, network (`logbook-<name>`) |                 | yes            |
| Loopback ports (`--port` and the one above it)                   |                 | yes            |
| Hostname, DNS record, certificate, nginx site                    |                 | yes            |
| Onboarding, admin account, email settings, offsite backups       |                 | yes            |

Several departments can share a host, or each can have a host of its own; the
procedure is the same. Size the host for the departments on it: each install
runs its own MySQL, Redis, backend, frontend and backup containers, about
2 GB of memory and 10 GB of disk for a department of around 100 members
(see "System Requirements" in [DEPLOYMENT.md](DEPLOYMENT.md)).

---

## 1. Prepare the host (once per host)

Ubuntu 22.04 or 24.04, with a user that has sudo. The installer installs
Docker itself; the host also needs nginx (it terminates TLS for every
department) and certbot.

```bash
sudo apt-get update
sudo apt-get install -y git nginx certbot
sudo ufw allow OpenSSH && sudo ufw allow 'Nginx Full' && sudo ufw enable
sudo mkdir -p /srv/logbook && sudo chown "$USER": /srv/logbook
```

Keep a register of the departments on the host, `/srv/logbook/DEPARTMENTS.md`,
so names and ports are never reused:

```text
| Name      | Hostname                        | Port pair  | Installed  |
|-----------|---------------------------------|------------|------------|
| station12 | station12.logbook.example.org   | 3100-3101  | 2026-12-06 |
```

## 2. Choose the department's values

| Value       | Example                         | Rule                                                                                                                                                                                                               |
| ----------- | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Name        | `station12`                     | Lowercase letters, digits, hyphens; at most 30 characters. Names the containers, volumes and network `logbook-station12`. Never change it after install: the data volumes are named after it.                      |
| Port        | `3100`                          | A free port from 1024 up; the install also takes the next one (`3101`, the department's public website). Pick the next unused pair from the register, for example 3100, 3110, 3120. Both listen on 127.0.0.1 only. |
| Hostname    | `station12.logbook.example.org` | The address members open. Every emailed link is built from it.                                                                                                                                                     |
| Admin email | `you@example.org`               | For Let's Encrypt expiry notices.                                                                                                                                                                                  |

## 3. Point DNS at the host

Create an `A` (and `AAAA`, if the host has IPv6) record for the hostname, and
wait until it resolves:

```bash
dig +short station12.logbook.example.org
```

## 4. Get the code into the department's directory

```bash
git clone https://github.com/thegspiro/the-logbook.git /srv/logbook/station12
cd /srv/logbook/station12
git checkout <release tag>      # the release you are deploying
```

## 5. Install

```bash
./install.sh --docker --department station12 --port 3100 \
    --public-url https://station12.logbook.example.org
```

The installer generates the department's secrets in `.env` (readable by its
owner only), and writes:

| Setting                                            | Value                                                                      |
| -------------------------------------------------- | -------------------------------------------------------------------------- |
| `FRONTEND_URL`                                     | `https://station12.logbook.example.org`                                    |
| `ALLOWED_ORIGINS`                                  | the same origin (the backend refuses other hostnames)                      |
| `COMPOSE_PROJECT_NAME`, `LOGBOOK_CONTAINER_PREFIX` | `logbook-station12`                                                        |
| `FRONTEND_PORT`, `PUBLIC_SITE_PORT`                | `3100`, `3101`                                                             |
| `COMPOSE_FILE`                                     | `docker-compose.yml:docker-compose.prod.yml:docker-compose.department.yml` |

It then builds and starts the stack and runs the database migrations. It
refuses a name another install on the host already uses, a port that is
already taken, and a different name for a directory that already has one.

## 6. Store the department's encryption key

Copy `ENCRYPTION_KEY` and `ENCRYPTION_SALT` from `/srv/logbook/station12/.env`
into the password manager entry for this department, somewhere other than the
host and its backups. Each department has its own pair; without it none of
that department's backups can be read. See [BACKUP.md](BACKUP.md).

## 7. Put it on its public address with TLS

```bash
sudo ./scripts/setup-ssl.sh station12.logbook.example.org you@example.org --docker --port 3100
```

This obtains the certificate for the hostname (no `www.`), writes the
department's own nginx site, `/etc/nginx/sites-available/logbook-<hostname>`,
proxying to `127.0.0.1:3100`, writes the http-level definitions every
department's site shares to `/etc/nginx/conf.d/logbook-shared.conf`, and sets
up automatic renewal.

## 8. Check it

```bash
cd /srv/logbook/station12
docker compose ps                                     # every service Up / healthy
curl -fsS https://station12.logbook.example.org/health
```

## 9. Onboard the department

Open `https://station12.logbook.example.org`. The onboarding wizard creates
the department's organization and its first administrator; it runs once per
install. Then, in **Settings → Email**, configure the department's email (or set
`EMAIL_ENABLED` and the `SMTP_*` values in `.env` and run
`docker compose up -d`); see [EMAIL_DELIVERABILITY.md](EMAIL_DELIVERABILITY.md).

## 10. Back it up offsite

The `backup` container in each install writes nightly, self-verifying
archives to that install's own volume, `logbook-station12_backups`. They are
encrypted only once the install has backup keys, so create them first, in the
department's directory, and keep the private key off this host (see "Set it
up (once)" in [BACKUP.md](BACKUP.md)):

```bash
./scripts/backup-keygen.sh
```

Until then the sidecar logs that its archives are not encrypted: do not sync
those offsite. Then sync each department's volume offsite, the same way for
every department; see "Automated: the backup sidecar" in
[BACKUP.md](BACKUP.md). Add the department to the register.

---

## Running the departments

Every command runs in the department's directory, where `.env` selects the
project and its Compose files, so bare `docker compose` addresses that
department and no other:

```bash
cd /srv/logbook/station12
docker compose ps
docker compose logs -f backend
docker compose exec backend alembic current
```

`docker compose ls` lists every department's stack on the host.

- **Upgrade** one department at a time, in its directory, following
  [UPGRADING.md](UPGRADING.md): `git fetch && git checkout <new tag>`, then
  `./install.sh --docker --department station12 --port 3100 --public-url https://station12.logbook.example.org`
  rebuilds and migrates it with its `.env` preserved. Upgrade a quiet
  department first.
- **Scripts that address containers by name** (`scripts/backup.sh`,
  `scripts/tls-enforce.sh`) look for the single-install names
  (`intranet-mysql`, `intranet-backend`). For a department install pass the
  department's names: `BACKEND_CONTAINER=logbook-station12-backend`,
  `--db-container logbook-station12-mysql`. Prefer the backup sidecar, which
  needs neither.
- **Retire a department**: take a final backup and copy it offsite, then in its
  directory `docker compose down` (add `-v` only once the backup is verified;
  it deletes the department's data), remove its nginx site from
  `/etc/nginx/sites-enabled/` and reload nginx, and mark it in the register.

## A single install on its own host

An install without `--department` keeps the original layout
(`intranet-*` containers, the frontend on port 3000) described in
[DEPLOYMENT.md](DEPLOYMENT.md). It cannot share a host's nginx with
department installs: `setup-ssl.sh --port` refuses while the single-install
site `/etc/nginx/sites-enabled/logbook` is enabled.
