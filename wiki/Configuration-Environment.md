# Environment Variables

Reference for the `.env` settings an operator is likely to change. Every
setting the backend reads is in
[`.env.example.full`](https://github.com/thegspiro/the-logbook/blob/main/.env.example.full)
and `backend/app/core/config.py`.

---

## Check the configuration before you restart _(2026-08-18)_

A configuration problem is normally discovered when the container refuses to
boot — which means finding it by losing the service. Ask first:

```bash
docker compose -f docker-compose.yml -f docker-compose.prod.yml \
  run --rm --build backend python -m app.preflight
```

| Exit code | Meaning                                    |
| --------- | ------------------------------------------ |
| `0`       | The configuration starts                   |
| `1`       | It does not; the blocking items are listed |
| `2`       | A value is malformed                       |

Two details of that command are load-bearing:

- **`--build`.** `run` uses the image that already exists; it does not build
  first. Without this you are checking the version you are replacing rather
  than the one you are deploying — and before the first upgrade that carries
  this tool, the old image has no `app.preflight` module at all.
- **The same `-f` files the deployment uses.** Compose merges values from every
  file given, so a bare `docker compose run` evaluates only the base development
  configuration: different `SECURITY_ENFORCE_HTTPS`, different `ENABLE_DOCS`,
  and an answer about a configuration nobody runs.

**`python -m app.preflight --compose PATH`** goes further and names the settings
a compose file **drops** — a value present in `.env` that never reaches the
container because nothing passes it through. Previously those silently became
defaults, which is the failure mode where production runs with a development
setting and nothing says so.

Items listed under **"Advisory, does not prevent startup"** boot normally but
name something that works worse than intended. _(2026-09-25)_ A
`FRONTEND_URL` still pointing at `localhost` used to be one of these; in
production it is now a blocking item that stops startup — see
[Application Settings](#application-settings).

Full procedure: [`docs/UPGRADING.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/UPGRADING.md).

---

## Required Variables

These must be set before the application will start in production mode.

| Variable          | Description                                                                        | Example                                              |
| ----------------- | ---------------------------------------------------------------------------------- | ---------------------------------------------------- |
| `SECRET_KEY`      | Application secret key (min 32 chars)                                              | `openssl rand -hex 32`                               |
| `ENCRYPTION_KEY`  | AES-256 encryption key (64 hex chars)                                              | `openssl rand -hex 32`                               |
| `ENCRYPTION_SALT` | Encryption salt (32 hex chars)                                                     | `openssl rand -hex 16`                               |
| `DB_PASSWORD`     | MySQL database password                                                            | Strong random password                               |
| `REDIS_PASSWORD`  | Redis cache password                                                               | Strong random password                               |
| `ALLOWED_ORIGINS` | CORS allowed origins — comma-separated (what the installers write) or a JSON array | `http://localhost:3000,https://intranet.example.org` |

### Generate All Secrets at Once

```bash
echo "SECRET_KEY=$(openssl rand -hex 32)"
echo "ENCRYPTION_KEY=$(openssl rand -hex 32)"
echo "ENCRYPTION_SALT=$(openssl rand -hex 16)"
echo "DB_PASSWORD=$(openssl rand -base64 32 | tr -d '=+/' | cut -c1-25)"
echo "REDIS_PASSWORD=$(openssl rand -base64 32 | tr -d '=+/' | cut -c1-25)"
```

---

## Application Settings

| Variable       | Description                                                                                                   | Default                              |
| -------------- | ------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| `ENVIRONMENT`  | Runtime environment                                                                                           | `development`                        |
| `DEBUG`        | Enable debug mode                                                                                             | `false`                              |
| `TZ`           | The bundled MySQL container's clock only (Compose default `UTC`); the department's timezone is set in the app | `America/New_York` in `.env.example` |
| `LOG_LEVEL`    | Logging verbosity                                                                                             | `INFO`                               |
| `FRONTEND_URL` | Public site URL used to build every link in outgoing email                                                    | `http://localhost:3000`              |

> **`FRONTEND_URL`** _(2026-09-24)_: password resets, ballots, approvals,
> reminders and applicant status links are all built from this value — never
> from the address a request arrived on, because that comes from the
> client-controlled `Host` header. Set it to the address members actually use
> (e.g. `https://logbook.yourdept.org`). Left at the default, every emailed link
> points at `localhost` and opens for nobody. _(2026-09-25)_ In `production`
> the backend **refuses to start** — `CRITICAL: FRONTEND_URL ...`, listed as
> blocking by preflight — when the host is `localhost`, `*.localhost`, a
> loopback address (`127.x.x.x`, `::1`), `0.0.0.0`, or cannot be parsed —
> **and** `ALLOWED_ORIGINS` has no public address either. When it has one, the
> first non-loopback origin is used for every link instead, and a startup log
> line says so (2026-09-25); an explicitly public `FRONTEND_URL` always wins.
> Settings → Email shows the address in use and where it came from.
> Staging and development are not checked, and there is no waiver flag; for a
> single-machine trial use `ENVIRONMENT=development` (where, with
> `EMAIL_ENABLED=true`, a localhost value logs a warning). A LAN address such
> as `http://192.168.1.50:7880` starts, but with email on it logs a warning:
> its links open only on the station network.
> `unraid/unraid-setup.sh` writes it from the HTTPS URL it asks for.
> `install.sh` and `scripts/universal-install.sh` require `--public-url <url>`
> (or the `LOGBOOK_PUBLIC_URL` environment variable; `install.sh` asks when run
> from a terminal) and stop before installing without one, unless an existing
> `.env` already has a public `FRONTEND_URL`. All three refuse a `localhost`
> address, and none rewrites a public value already in an existing `.env`. See
> [UPGRADING.md](https://github.com/thegspiro/the-logbook/blob/main/docs/UPGRADING.md#frontend_url-must-be-a-public-address-2026-09-25).

> **`COMPOSE_FILE`** _(2026-07)_: production installs (via `install.sh`) pin
> `COMPOSE_FILE=docker-compose.yml:docker-compose.prod.yml` in `.env` so that
> bare `docker compose` commands automatically layer the production override
> (which forces `ENVIRONMENT: production`). The base `docker-compose.yml` is a
> development configuration, so `.env.example` defaults `ENVIRONMENT=development`.
> A department install (`install.sh --docker --department <name>`) pins
> `docker-compose.yml:docker-compose.prod.yml:docker-compose.department.yml`
> instead — see [One install per department](#one-install-per-department).

### Optional Salesforce Connected App

| Variable                        | Description                                                                                     | Default                      |
| ------------------------------- | ----------------------------------------------------------------------------------------------- | ---------------------------- |
| `SALESFORCE_CLIENT_ID`          | Deployment-wide Connected App consumer key; an encrypted per-organization value overrides it    | unset                        |
| `SALESFORCE_CLIENT_SECRET`      | Deployment-wide Connected App consumer secret; an encrypted per-organization value overrides it | unset                        |
| `SALESFORCE_OAUTH_REDIRECT_URI` | Exact callback URL registered for interactive **Connect with Salesforce** authorization         | derived from the request URL |

These deployment variables support the interactive authorization-code flow.
For an unattended service account, configure the organization integration with
its Salesforce My Domain instance URL, client ID, and client secret, and leave
the refresh token empty. Salesforce must have **OAuth 2.0 Client Credentials
Flow** enabled with a dedicated least-privilege **Run As** user. The Logbook
stores no Salesforce user password. See [Salesforce CRM
Integration](Integration-Salesforce#service-account-client-credentials).

### QuickBooks Online _(2026-11-06)_

| Variable            | Description                                                                                                                     | Default   |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------- | --------- |
| `QBO_CLIENT_ID`     | Client ID of the Intuit app (QuickBooks Online Accounting scope) behind **Finance → QuickBooks Export → Connect to QuickBooks** | —         |
| `QBO_CLIENT_SECRET` | That app's client secret                                                                                                        | —         |
| `QBO_REDIRECT_URI`  | Must exactly match a redirect URI listed on the Intuit app (`.../api/v1/finance/quickbooks/oauth/callback`)                     | —         |
| `QBO_ENVIRONMENT`   | `sandbox` or `production`; must match the keys above. Any other value refuses to start                                          | `sandbox` |

Leave the first three blank to keep the live connection off: the page reads
"not configured" and the CSV export works as before. See
"QuickBooks Online connection" in
[the Finance module guide](https://github.com/thegspiro/the-logbook/blob/main/docs/FINANCE_MODULE.md).

### Calendar Publishing

| Variable                          | Description                                                                                                                            | Default |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| `CALENDAR_SYNC_ENABLED`           | Lets the Google Calendar and Microsoft Outlook integration cards be connected; off, both read "Coming Soon"                            | `false` |
| `GOOGLE_CALENDAR_REDIRECT_URI`    | Callback URL for **Connect with Google** (`.../api/v1/integrations/google-calendar/oauth/callback`); blank derives it from the request | —       |
| `MICROSOFT_CALENDAR_REDIRECT_URI` | Callback URL for **Connect with Microsoft** (`.../api/v1/integrations/outlook/oauth/callback`); blank derives it from the request      | —       |

With it on, an administrator connects **Google Calendar** with **Connect with
Google**: The Logbook creates a "<Department> Events" calendar in that Google
account and the `calendar_sync` task publishes department events to it every
five minutes, one way. The sign-in uses `GOOGLE_CLIENT_ID` /
`GOOGLE_CLIENT_SECRET` (below) unless the department saved its own client ID
and secret on the integration; the OAuth client needs the Google Calendar API
enabled and the callback URL registered as an authorized redirect URI.
**Microsoft Outlook** connects the same way with **Connect with Microsoft**,
using the `AZURE_AD_CLIENT_ID` / `AZURE_AD_CLIENT_SECRET` app (below) and
`AZURE_AD_TENANT_ID` (any work or school account when unset), unless the
department saved its own client ID, secret and tenant ID on the integration.
The app needs the delegated Microsoft Graph permission `Calendars.ReadWrite`
and the callback URL registered as a **Web** redirect URI; `AZURE_AD_ENABLED`
is not required. The department iCalendar (ICS) feed does not depend on this
setting. See the Integrations guide's
[Google Calendar](https://github.com/thegspiro/the-logbook/blob/main/docs/training/16-integrations.md#google-calendar) and
[Microsoft Outlook](https://github.com/thegspiro/the-logbook/blob/main/docs/training/16-integrations.md#microsoft-outlook)
sections.

---

## Port Configuration

| Variable           | Description                                                                    | Default                 |
| ------------------ | ------------------------------------------------------------------------------ | ----------------------- |
| `FRONTEND_PORT`    | Frontend HTTP port                                                             | `3000` (Unraid: `7880`) |
| `BACKEND_PORT`     | Backend API port                                                               | `3001` (Unraid: `7881`) |
| `PUBLIC_SITE_PORT` | The department's [public website](Public-Website); answers 404 until published | `3002` (Unraid: `7882`) |

### Ports by Deployment Type

| Deployment         | Frontend                    | Backend       |
| ------------------ | --------------------------- | ------------- |
| Docker Compose     | 3000                        | 3001          |
| Unraid             | 7880                        | 7881          |
| Native Dev         | 5173 (Vite)                 | 3001          |
| Production (Nginx) | 443 (HTTPS)                 | 443 (HTTPS)   |
| Department install | `--port`, on 127.0.0.1 only | not published |

### One install per department

_(2026-12-16)_ Several departments' installs can share one host, each in its own
directory with its own `.env`, behind the host's nginx
([DEPARTMENT_INSTALLS.md](https://github.com/thegspiro/the-logbook/blob/main/docs/DEPARTMENT_INSTALLS.md)).
`./install.sh --docker --department <name> --port <port>` (also read from
`LOGBOOK_DEPARTMENT` and `LOGBOOK_PORT`) writes these to that install's `.env`:

| Variable                   | Value written                                                              | Default when unset |
| -------------------------- | -------------------------------------------------------------------------- | ------------------ |
| `COMPOSE_PROJECT_NAME`     | `logbook-<name>` — names the install's volumes and network                 | the directory name |
| `LOGBOOK_CONTAINER_PREFIX` | `logbook-<name>` — containers become `logbook-<name>-mysql`, `-backend`, … | `intranet`         |
| `FRONTEND_PORT`            | `<port>`, published on `127.0.0.1` only                                    | `3000`             |
| `PUBLIC_SITE_PORT`         | `<port>` + 1, published on `127.0.0.1` only                                | `3002`             |
| `COMPOSE_FILE`             | `docker-compose.yml:docker-compose.prod.yml:docker-compose.department.yml` | —                  |

`<name>` is lowercase letters, digits and hyphens, at most 30 characters;
`<port>` is 1024–65534, and both it and the port above it must be free. **Never
change `COMPOSE_PROJECT_NAME` once set**: the database, uploads and backup
volumes are named after it, so a renamed install comes up empty beside its own
data. The installer refuses a name another install on the host uses, a name
whose volumes are left over from a removed install, and a different name for a
directory whose `.env` already has one.

---

## Database

| Variable              | Description         | Default                                       |
| --------------------- | ------------------- | --------------------------------------------- |
| `DB_HOST`             | Database hostname   | `mysql` in the Compose files (`db` on Unraid) |
| `DB_PORT`             | Database port       | `3306`                                        |
| `DB_NAME`             | Database name       | `intranet_db` (Unraid: `the_logbook`)         |
| `DB_USER`             | Database user       | `intranet_user` (Unraid: `logbook_user`)      |
| `DB_PASSWORD`         | Database password   | (required)                                    |
| `MYSQL_ROOT_PASSWORD` | MySQL root password | (required for init)                           |

> **Important:** `DB_HOST` must match the Compose service name: `mysql` in
> `docker-compose.yml`, `db` in the Unraid files.

---

## Redis

| Variable         | Description                                                                                                           | Default                  |
| ---------------- | --------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| `REDIS_HOST`     | Redis hostname                                                                                                        | `redis`                  |
| `REDIS_PORT`     | Redis port                                                                                                            | `6379`                   |
| `REDIS_PASSWORD` | Redis password                                                                                                        | (required in production) |
| `REDIS_REQUIRED` | `true` refuses to start when Redis cannot be reached; `false` starts without it, with caching disabled _(2026-11-04)_ | `false`                  |

---

## Email / SMTP

| Variable             | Description                                  | Default                     |
| -------------------- | -------------------------------------------- | --------------------------- |
| `EMAIL_ENABLED`      | Enable email sending (SMTP)                  | `false`                     |
| `SMTP_HOST`          | SMTP server hostname                         | —                           |
| `SMTP_PORT`          | SMTP server port                             | `587`                       |
| `SMTP_USER`          | SMTP username                                | —                           |
| `SMTP_PASSWORD`      | SMTP password                                | —                           |
| `SMTP_FROM_EMAIL`    | Sender email address                         | —                           |
| `SMTP_FROM_NAME`     | Sender display name                          | `Intranet Platform`         |
| `SMTP_ENCRYPTION`    | Encryption mode: `tls`, `ssl`, or `none`     | `tls`                       |
| `SMTP_EHLO_HOSTNAME` | Explicit EHLO hostname (must resolve in DNS) | domain of `SMTP_FROM_EMAIL` |

### Cloudflare Email Service (Alternative to SMTP)

Use these variables instead of the SMTP variables above to send email via Cloudflare's REST API. Requires your domain's DNS to be managed by Cloudflare. Cloudflare handles SPF/DKIM/DMARC automatically.

| Variable                   | Description                                                 | Default |
| -------------------------- | ----------------------------------------------------------- | ------- |
| `CLOUDFLARE_EMAIL_ENABLED` | Enable Cloudflare Email Service                             | `false` |
| `CLOUDFLARE_ACCOUNT_ID`    | Cloudflare account ID (32-char hex, from dashboard sidebar) | —       |
| `CLOUDFLARE_API_TOKEN`     | API token with email sending permission                     | —       |

> **Note:** Set either SMTP variables or Cloudflare variables — not both. If both are configured, org-level settings take priority, then Cloudflare, then SMTP. The `SMTP_FROM_EMAIL` and `SMTP_FROM_NAME` variables are still used for the sender address when Cloudflare is the active backend at the global level.

---

## Web Push Notifications _(2026-08-07)_

<!-- video: 03-admin-21-push-sentry.mp4 -->
<!-- /video -->

Push delivers notifications to a member's **lock screen** while the app is
closed — the channel an installed PWA exists for. It hooks in where notifications
are recorded, so **every** existing source (event reminders, training expiry,
schedule changes, maintenance due, elections) is covered with no per-source
configuration.

Push goes only to current members — status active or probationary, and not
deleted _(2026-11-30)_. A member who leaves keeps their subscription rows, but
nothing is sent to them; before, a departed member's phone went on receiving
department pushes.

| Variable            | Description                                                                                                              | Default                    |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------ | -------------------------- |
| `PUSH_ENABLED`      | Enable Web Push delivery                                                                                                 | `false`                    |
| `VAPID_PUBLIC_KEY`  | VAPID public key (application server key)                                                                                | —                          |
| `VAPID_PRIVATE_KEY` | VAPID private key                                                                                                        | —                          |
| `VAPID_SUBJECT`     | Contact URI the push services can reach you at, e.g. `mailto:admin@yourdepartment.org`. Change it before turning push on | `mailto:admin@example.com` |

Generate the keypair **once per deployment** and keep it stable — rotating it
invalidates every existing device subscription:

```bash
cd backend && python scripts/generate_vapid_keys.py
```

It prints `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` ready to paste into `.env`.
Both are unpadded base64url, but of different things, and the encodings are not
interchangeable: the private key is the raw 32-octet P-256 scalar (`pywebpush`
reads any other decoded length as DER and fails), while the public key is the
65-octet uncompressed point, the only form `pushManager.subscribe()` accepts as
`applicationServerKey`.

**Operational notes:**

- The optional `pywebpush` dependency is imported **behind a guard**, so a
  deployment that does not want push need not install it. With it absent, or with
  `PUSH_ENABLED=false`, the service reports itself unconfigured and **the client
  hides the toggle** rather than offering a control that would fail on tap.
- **Subscriptions are per device**, not per user — a member with the app on a
  phone and a station tablet is reached on both.
- Browsers provide no unsubscribe callback, so a subscription is pruned when the
  push service answers `404`/`410` on a send. That is the only signal that an app
  was uninstalled or its site data cleared.
- Delivery **swallows every error**. The notification is already durably
  recorded, so a push-service outage must never fail the action that produced it
  or roll back its transaction.
- **iOS requires the app to be installed** to the home screen (16.4+). The push
  API does not exist while browsing in Safari, so no toggle appears there — this is
  correct behaviour, not a misconfiguration.

---

## Frontend (Build-Time)

These variables are baked into the frontend at build time via Vite.

| Variable       | Description  | Default   |
| -------------- | ------------ | --------- |
| `VITE_API_URL` | API base URL | `/api/v1` |

> **Critical:** Vite replaces `import.meta.env.VITE_*` at build time. Changing these after build has no effect — you must rebuild the frontend.

---

## Malware Scanning

| Variable                      | Description                                                                                                                                                                          | Default           |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------- |
| `CLAMAV_ENABLED`              | Scan every uploaded file with ClamAV. **Fails closed**: while clamd cannot be reached, uploads are refused. `false` stores files unscanned and administrators see a standing warning | `true`            |
| `CLAMAV_HOST` / `CLAMAV_PORT` | Where the ClamAV daemon listens                                                                                                                                                      | `clamav` / `3310` |
| `CLAMAV_TIMEOUT_SECONDS`      | Seconds allowed for one scan before the upload is refused                                                                                                                            | `30`              |

See [Malware scanning of uploads](Configuration-Security#malware-scanning-of-uploads).

---

## Module Toggles

There are **no** deployment-level `MODULE_*_ENABLED` environment variables. The
backend never reads them. Module
availability is controlled **per organization** at runtime via the
organization's settings (`enabled_modules`), configured inside the app
(Organization/Admin Settings → Modules). See [Module Configuration](Configuration-Modules).

---

## Security

| Variable                               | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Default                        |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| `HIPAA_SESSION_TIMEOUT_MINUTES`        | Minutes of inactivity before a member is signed out automatically                                                                                                                                                                                                                                                                                                                                                                                                                                          | `15`                           |
| `SESSION_ABSOLUTE_MAX_HOURS`           | Hours a session may last however active it is, after which the member signs in again; `0` turns the cap off                                                                                                                                                                                                                                                                                                                                                                                                | `12`                           |
| `SESSION_KIOSK_ABSOLUTE_MAX_HOURS`     | Hours a kiosk session (see Security Authentication) may last; `0` turns the cap off                                                                                                                                                                                                                                                                                                                                                                                                                        | `168`                          |
| `SESSION_KIOSK_IDLE_TIMEOUT_MINUTES`   | Minutes of inactivity before a kiosk session is signed out; `0` turns it off                                                                                                                                                                                                                                                                                                                                                                                                                               | `720`                          |
| `SESSION_STATION_IDLE_TIMEOUT_MINUTES` | Minutes of inactivity before a member is signed out of a [shared station](Shared-Stations); at least `1`                                                                                                                                                                                                                                                                                                                                                                                                   | `5`                            |
| `SESSION_STATION_ABSOLUTE_MAX_HOURS`   | Hours a sign-in at a shared station may last however active it is; `0` turns the cap off                                                                                                                                                                                                                                                                                                                                                                                                                   | `4`                            |
| `MFA_GRACE_DAYS`                       | Days a privileged member without MFA keeps working before only the setup screens are reachable; `0` closes it at once                                                                                                                                                                                                                                                                                                                                                                                      | `14`                           |
| `STEPUP_WINDOW_MINUTES`                | Minutes a re-verification keeps sensitive actions open on that session                                                                                                                                                                                                                                                                                                                                                                                                                                     | `10`                           |
| `STEPUP_MAX_FAILED_ATTEMPTS`           | Failed re-verifications one account may make per window before further attempts get a 429. Counted per account; never locks the account                                                                                                                                                                                                                                                                                                                                                                    | `5`                            |
| `STEPUP_FAILURE_WINDOW_MINUTES`        | Minutes over which `STEPUP_MAX_FAILED_ATTEMPTS` is counted                                                                                                                                                                                                                                                                                                                                                                                                                                                 | `15`                           |
| `MAX_LOGIN_ATTEMPTS`                   | Attempts before lockout                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | `5`                            |
| `ACCOUNT_LOCKOUT_DURATION_MINUTES`     | Minutes an account stays locked after `MAX_LOGIN_ATTEMPTS` failed sign-ins in a row                                                                                                                                                                                                                                                                                                                                                                                                                        | `15`                           |
| `PASSWORD_MIN_LENGTH`                  | Minimum password length                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | `12`                           |
| `ENCRYPTION_KEYS_LEGACY`               | Comma-separated **previous** `ENCRYPTION_KEY` values, kept readable during a key rotation. See [docs/KEY_ROTATION.md](https://github.com/thegspiro/the-logbook/blob/main/docs/KEY_ROTATION.md) _(2026-07-31)_                                                                                                                                                                                                                                                                                              | `""`                           |
| `SECURITY_TXT_CONTACT`                 | Security contact published at `/.well-known/security.txt` — an email address (a `mailto:` prefix is added) or a reporting URL. Unset falls back to the project's GitHub advisory intake _(2026-07-31)_                                                                                                                                                                                                                                                                                                     | `""`                           |
| `SECURITY_TXT_POLICY_URL`              | Policy URL advertised in `security.txt` _(2026-07-31)_                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Project `SECURITY.md`          |
| `HIPAA_AUDIT_RETENTION_DAYS`           | Audit-log retention; **enforced** by the weekly archival job                                                                                                                                                                                                                                                                                                                                                                                                                                               | `2555` (7 years)               |
| `AUDIT_ARCHIVE_DIR`                    | Where purged audit rows are exported as gzipped JSONL. **Back this directory up** — after a purge it is the only copy of the oldest audit history _(2026-07-31)_                                                                                                                                                                                                                                                                                                                                           | `./audit_archives`             |
| `AUDIT_SHIP_WEBHOOK_URL`               | Collector/SIEM endpoint for off-host audit shipping (HMAC-signed NDJSON). Unset disables shipping _(2026-07-31)_                                                                                                                                                                                                                                                                                                                                                                                           | —                              |
| `AUDIT_SHIP_BATCH_SIZE`                | Rows per shipping batch _(2026-07-31)_                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | `500`                          |
| `RETENTION_BLOCKED_ATTEMPTS_DAYS`      | Platform-level retention for blocked-access telemetry (IP + user agent); `0` disables. Org-scoped record classes are configured per organization instead _(2026-07-31)_                                                                                                                                                                                                                                                                                                                                    | `365`                          |
| `BACKUP_TIME`                          | Backup sidecar run time, `HH:MM` in that container's `TZ`: UTC in the main Compose files, `America/New_York` by default on Unraid                                                                                                                                                                                                                                                                                                                                                                          | `02:00`                        |
| `BACKUP_RETENTION_DAYS`                | Days of backup archives to keep _(2026-07-31)_                                                                                                                                                                                                                                                                                                                                                                                                                                                             | `30`                           |
| `BACKUP_RETENTION_MONTHS`              | Months to also keep the first backup of each month, before this month; `0` disables _(2026-12-26)_                                                                                                                                                                                                                                                                                                                                                                                                         | `12`                           |
| `VERIFY_EVERY_N_BACKUPS`               | Automated restore-drill cadence; `0` disables _(2026-07-31)_                                                                                                                                                                                                                                                                                                                                                                                                                                               | `7`                            |
| `BACKUP_ENCRYPT_EXISTING`              | Once `./backup-keys` holds a key (`scripts/backup-keygen.sh`), encrypt the plaintext archives already on disk and remove each after a verified round trip _(2026-10-23)_                                                                                                                                                                                                                                                                                                                                   | `true`                         |
| `MYSQL_BINLOG_EXPIRE_SECONDS`          | How long MySQL keeps binary logs, in seconds, with the production, minimal, ARM and Unraid compose files (which also force durable commits). Read by Compose, not the backend; see [Backup & Recovery](Backup-Recovery#rto-and-rpo) _(2026-12-06)_                                                                                                                                                                                                                                                         | `604800` (7 days)              |
| `ACCESS_TOKEN_EXPIRE_MINUTES`          | Access token lifetime, in **minutes**. Kept short on purpose; the session is renewed with the refresh token                                                                                                                                                                                                                                                                                                                                                                                                | `30`                           |
| `REFRESH_TOKEN_EXPIRE_DAYS`            | Refresh token lifetime (days)                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | `7`                            |
| `RATE_LIMIT_ENABLED`                   | Turns request rate limiting on or off. The app refuses to start in production with it off                                                                                                                                                                                                                                                                                                                                                                                                                  | `true`                         |
| `IP_LOGGING_ENABLED`                   | Log client IPs for security monitoring                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | `true`                         |
| `TRUSTED_HOSTS`                        | Comma-separated allowlist of `Host` header values enforced by `TrustedHostMiddleware`; a spoofed `Host` is rejected with HTTP 400, making Host-derived values (emailed links, OAuth callbacks) safe to trust. Starlette subdomain wildcards (`*.example.com`) are allowed. Enabled automatically in production/staging, or in any environment when set explicitly. When empty, the allowlist is derived from the `ALLOWED_ORIGINS` hostnames plus `localhost`/`127.0.0.1` _(2026-07)_                      | `""`                           |
| `TRUSTED_PROXY_IPS`                    | Comma-separated proxy IPs (or CIDR ranges, e.g. `172.16.0.0/12`) whose forwarded headers are trusted. **Critical when running behind a reverse proxy** _(2026-05-29)_                                                                                                                                                                                                                                                                                                                                      | `""`                           |
| `GEOIP_ENABLED`                        | Country-based access control. It does nothing until the country database below is in place                                                                                                                                                                                                                                                                                                                                                                                                                 | `true`                         |
| `GEOIP_DATABASE_PATH`                  | Path to the MaxMind GeoLite2 country database, which you download yourself                                                                                                                                                                                                                                                                                                                                                                                                                                 | `./data/GeoLite2-Country.mmdb` |
| `BLOCKED_COUNTRIES`                    | Comma-separated ISO country codes to block. This is the deploy-time source of truth for the platform-wide blocklist _(2026-07)_                                                                                                                                                                                                                                                                                                                                                                            | `KP,IR,SY,CU,RU,BY`            |
| `GEOIP_FAIL_CLOSED`                    | When `true`, block any IP whose country cannot be resolved (including a missing/corrupt MaxMind DB). Private/reserved and allowlisted IPs are always allowed, so an internal/allowlisted operator can still recover. Default `false` preserves fail-open _(2026-07)_                                                                                                                                                                                                                                       | `false`                        |
| `GEOIP_ALLOW_COUNTRY_RULE_MANAGEMENT`  | Gate for runtime country block/unblock via the API (`POST`/`DELETE /api/v1/ip-security/blocked-countries`). Off by default because the blocklist is a platform-edge control affecting every tenant — set it at deploy time via `BLOCKED_COUNTRIES`, or enable this to manage it at runtime _(2026-07)_                                                                                                                                                                                                     | `false`                        |
| `AUDIT_ALLOW_CHAIN_REHASH`             | Break-glass gate for the audit-log rehash recovery operation, which rewrites the single cross-organization audit hash chain. Kept off so an ordinary admin cannot trigger it; a server operator enables it only for a one-time legacy-hash repair _(2026-07)_                                                                                                                                                                                                                                              | `false`                        |
| `AUDIT_LOG_LEGACY_MAX_ID`              | Highest `audit_logs.id` allowed to use the pre-HMAC, unkeyed hash format. This is a **security boundary kept in trusted config, never derived from the audit table** — the per-row `hash_version` column is attacker-writable and cannot authorize an unkeyed hash. New installations leave it at `0`; an upgraded installation sets it **once** to the last row that existed before the HMAC upgrade. See [Audit Logging](Security-Audit-Logging#legacy-hash-boundary-is-pinned-in-config) _(2026-08-12)_ | `0`                            |
| `SECURITY_REQUIRE_TLS`                 | Promote **absent** `DB_SSL`/`REDIS_SSL` in production/staging from a boot **warning** to a **CRITICAL** finding, which the application refuses to start on. Without it, PHI, sessions and cached queries can cross the network in cleartext and nothing blocks the deployment _(2026-08-12)_                                                                                                                                                                                                               | **`true`**                     |
| `DB_SSL_CERT` / `DB_SSL_KEY`           | Client certificate and key presented to MySQL (mutual TLS); both or neither. Container paths. See [TLS](https://github.com/thegspiro/the-logbook/blob/main/docs/TLS.md)                                                                                                                                                                                                                                                                                                                                    | _(empty)_                      |
| `REDIS_SSL_CERT` / `REDIS_SSL_KEY`     | Client certificate and key presented to Redis (mutual TLS); both or neither. Container paths                                                                                                                                                                                                                                                                                                                                                                                                               | _(empty)_                      |
| `DB_REQUIRE_TLS` / `REDIS_REQUIRE_TLS` | Refuse unencrypted connections to the bundled MySQL / Redis (Redis also requires a client certificate). Run `scripts/tls-enforce.sh` first; a server that cannot honour the switch refuses to start. See [TLS](https://github.com/thegspiro/the-logbook/blob/main/docs/TLS.md)                                                                                                                                                                                                                             | `false`                        |
| `BACKEND_REDIS_PORT`                   | Port the backend uses to reach the bundled Redis in the compose files: `6379` plaintext, `6380` TLS                                                                                                                                                                                                                                                                                                                                                                                                        | `6379`                         |

> **`SECURITY_REQUIRE_TLS` fails closed by default** _(2026-08-12)_. Set it to
> `false` only when a trusted private network, service mesh, or sidecar provides
> equivalent transport protection. That explicit override records the deployment
> owner's risk decision instead of silently permitting cleartext transport.
>
> **The production compose file now fails closed** _(2026-08-12)_:
> `docker-compose.prod.yml` defaults `SECURITY_REQUIRE_TLS` to **`true`**. If you
> run the bundled plaintext database/Redis containers, the stack will refuse to
> start until you either configure TLS on those services (`DB_SSL`/`REDIS_SSL`
> plus CA paths) or set an **explicit, documented** `SECURITY_REQUIRE_TLS=false`
> in your `.env`. Cleartext transport is now an operator decision on the record,
> not a silent default.
>
> The distinct **"TLS on but peer unverified"** case (`DB_SSL`/`REDIS_SSL` set
> with no CA, giving `CERT_NONE`) remains CRITICAL **regardless** of this flag,
> waivable only via `SECURITY_ALLOW_UNVERIFIED_TLS`. That configuration looks
> secure and is not, which is worse than honest plaintext.

> **`TRUSTED_PROXY_IPS` is security-critical** _(2026-05-29)_: forwarded
> `X-Forwarded-For` / `X-Real-IP` headers are only trusted when the direct peer
> is in this list. If left empty behind a proxy, all clients appear to share the
> proxy's IP. See [Security Configuration](Configuration-Security#client-ip-resolution--geoip-2026-05-29).

### Brute-Force Controls _(2026-08-17)_

Full descriptions and the failure-direction reasoning are in
[Configuration → Security](Configuration-Security#brute-force-controls-2026-08-17).

| Variable                            | Description                                                                                                                                                                          | Default                                |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------- |
| `SUSPICIOUS_IP_THROTTLE_ENABLED`    | Count **failed** auth attempts per IP across **all** accounts and block the IP past a threshold. Closes the password-spray gap between the per-IP rate limit and per-account lockout | **`true`**                             |
| `SUSPICIOUS_IP_MAX_FAILURES`        | Failures per window before the IP is blocked                                                                                                                                         | `50`                                   |
| `SUSPICIOUS_IP_WINDOW_SECONDS`      | Counting window                                                                                                                                                                      | `3600`                                 |
| `SUSPICIOUS_IP_BLOCK_SECONDS`       | Block duration once the threshold is crossed                                                                                                                                         | `900`                                  |
| `BREACHED_PASSWORD_CHECK_ENABLED`   | Reject passwords found in known breach corpora. **Requires outbound HTTPS.** **Fails open** — an unreachable provider accepts the password and logs the degradation                  | `false`                                |
| `BREACHED_PASSWORD_MIN_COUNT`       | Appearances in the corpus before rejecting; `1` rejects anything ever seen                                                                                                           | `1`                                    |
| `BREACHED_PASSWORD_API_URL`         | Range-API endpoint. Only the **first 5 characters** of the password's SHA-1 are ever sent (k-anonymity)                                                                              | `https://api.pwnedpasswords.com/range` |
| `BREACHED_PASSWORD_TIMEOUT_SECONDS` | Lookup timeout; on timeout the password is accepted                                                                                                                                  | `3.0`                                  |
| `CAPTCHA_ENABLED`                   | Human challenge on public form submit and forgot-password. **Fails closed** — a provider outage refuses those submissions                                                            | `false`                                |
| `CAPTCHA_PROVIDER`                  | `turnstile` \| `hcaptcha` \| `recaptcha`                                                                                                                                             | `turnstile`                            |
| `CAPTCHA_SECRET_KEY`                | Provider secret. **Enabling CAPTCHA without this logs an error and enforces nothing** — deliberately, so a half-finished setup does not read as an outage                            | `""`                                   |
| `CAPTCHA_SITE_KEY`                  | Public site key, served to the browser by `GET /api/v1/auth/captcha-config`                                                                                                          | `""`                                   |
| `CAPTCHA_TIMEOUT_SECONDS`           | Verification timeout                                                                                                                                                                 | `5.0`                                  |
| `CAPTCHA_MIN_SCORE`                 | reCAPTCHA v3 score floor; ignored by Turnstile and hCaptcha                                                                                                                          | `0.5`                                  |

> **Enabling `CAPTCHA_ENABLED` also widens the Content-Security-Policy** to the
> configured provider's widget origins. Without that the browser silently blocks
> the widget script and iframe, and the symptom is _"the challenge never
> appears"_ rather than anything naming the CSP. With CAPTCHA off the policy is
> byte-for-byte unchanged. The challenge token travels in an `X-Captcha-Token`
> header — if a reverse proxy in front of the app maintains its own header
> allowlist, add it there too.

---

### Passwords and Accounts

| Variable                           | Description                                                                                                                                                                     | Default   |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| `HIPAA_MAXIMUM_PASSWORD_AGE_DAYS`  | Days before a member must change their password                                                                                                                                 | `90`      |
| `HIPAA_MINIMUM_PASSWORD_AGE_DAYS`  | Days before a password can be changed again                                                                                                                                     | `1`       |
| `HIPAA_PASSWORD_HISTORY_COUNT`     | Previous passwords that cannot be reused                                                                                                                                        | `12`      |
| `HIPAA_PASSWORD_EXPIRY_GRACE_DAYS` | Days an expired password keeps working for API clients, counted from when the member is first told. The browser sends them to the change screen at once                         | `14`      |
| `ACCOUNT_LOCKOUT_REVEAL`           | `true` tells a locked-out member that the account is locked, which also confirms to a stranger that it exists                                                                   | `false`   |
| `COOKIE_SECURE`                    | Mark sign-in cookies HTTPS-only. Unset works it out: off only for local development. `false` lets sign-in work over plain HTTP, where anyone on the network can read the cookie | _(unset)_ |

### Signing Keys and Other Limits

| Variable                               | Description                                                                                                                                 | Default   |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| `AUDIT_LOG_SIGNING_KEY`                | Key that signs the audit log's hash chain. Falls back to `SECRET_KEY`; a dedicated key kept outside the database is recommended. Back it up | _(empty)_ |
| `VOTE_SIGNING_KEY`                     | Key that signs ballots. Falls back to `SECRET_KEY`. Back it up                                                                              | _(empty)_ |
| `AUDIT_SHIP_ALLOW_PRIVATE_DESTINATION` | Allow `AUDIT_SHIP_WEBHOOK_URL` to be an internal address, such as a SIEM on the station network. HTTPS is still required                    | `false`   |
| `LABEL_PRINTER_ALLOWED_NETWORKS`       | Comma-separated addresses or CIDR ranges of the network label printers the server may print to. Empty turns direct network printing off     | _(empty)_ |
| `PUBLIC_FORM_DAILY_LIMIT`              | Submissions one public form accepts in a day; `0` removes the limit                                                                         | `500`     |
| `GUEST_CHECK_IN_DAILY_LIMIT`           | Guest check-ins one event accepts in a day; `0` removes the limit                                                                           | `300`     |
| `PIPELINE_ATTENDANCE_SETTLE_DAYS`      | Days after an unfinalized event ends before an applicant's attendance counts towards their meeting stage                                    | `7`       |

---

## OAuth Sign-In

_(2026-05-29)_ "Sign in with Google" and "Sign in with Microsoft" (Azure AD,
single-tenant); _(2026-10-05)_ "Authentik SSO" (self-hosted OpenID Connect).
Each provider is fully disabled until its `*_ENABLED` flag is
`true` and all of its required fields are set — otherwise the
`/api/v1/auth/oauth/{provider}` routes return `404`. See
[Authentication > OAuth](Security-Authentication#oauth).

| Variable                    | Description                                                                           | Default          |
| --------------------------- | ------------------------------------------------------------------------------------- | ---------------- |
| `GOOGLE_OAUTH_ENABLED`      | Enable "Sign in with Google"                                                          | `false`          |
| `GOOGLE_CLIENT_ID`          | Google OAuth client ID (also used by Connect with Google on the Google Calendar card) | —                |
| `GOOGLE_CLIENT_SECRET`      | Google OAuth client secret                                                            | —                |
| `GOOGLE_REDIRECT_URI`       | Callback URL (`.../api/v1/auth/oauth/google/callback`)                                | —                |
| `GOOGLE_ALLOWED_DOMAINS`    | Comma-separated email domain allowlist (empty = no restriction)                       | `""`             |
| `AZURE_AD_ENABLED`          | Enable "Sign in with Microsoft" (Azure AD)                                            | `false`          |
| `AZURE_AD_TENANT_ID`        | Azure AD tenant GUID (single-tenant lock)                                             | —                |
| `AZURE_AD_CLIENT_ID`        | Azure AD application (client) ID                                                      | —                |
| `AZURE_AD_CLIENT_SECRET`    | Azure AD client secret                                                                | —                |
| `AZURE_AD_REDIRECT_URI`     | Callback URL (`.../api/v1/auth/oauth/microsoft/callback`)                             | —                |
| `AZURE_AD_ALLOWED_DOMAINS`  | Comma-separated email domain allowlist (empty = no restriction)                       | `""`             |
| `AUTHENTIK_ENABLED`         | Enable "Authentik SSO"                                                                | `false`          |
| `AUTHENTIK_ISSUER_URL`      | Provider issuer, e.g. `https://auth.x/application/o/<slug>/`                          | —                |
| `AUTHENTIK_CLIENT_ID`       | Authentik provider client ID                                                          | —                |
| `AUTHENTIK_CLIENT_SECRET`   | Authentik provider client secret                                                      | —                |
| `AUTHENTIK_REDIRECT_URI`    | Callback URL (`.../api/v1/auth/oauth/authentik/callback`)                             | —                |
| `AUTHENTIK_ALLOWED_DOMAINS` | Comma-separated email domain allowlist (empty = no restriction)                       | `""`             |
| `OAUTH_SUCCESS_REDIRECT`    | SPA landing page after successful sign-in                                             | `/auth/callback` |
| `OAUTH_FAILURE_REDIRECT`    | Redirect (with `?error=<code>`) on sign-in failure                                    | `/login`         |

> **Link-existing-only:** OAuth never creates accounts. The verified IdP email
> must match an existing, active local user.

---

## Claude (MCP) Sign-In

| Variable               | Description                                                                                                                                                       | Default   |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| `MCP_OAUTH_ENABLED`    | Lets members connect Claude with their own account. The department must also turn it on under **Integrations → Claude (MCP)**                                     | `false`   |
| `MCP_OAUTH_ISSUER_URL` | The site's public address with no path, e.g. `https://logbook.yourdept.org`. Must be `https://`; left unset, the sign-in stays off and a startup warning says why | _(empty)_ |

---

## File Storage

| Variable                                 | Description                                                                                                                                                                                                                                                                                                                                                              | Default            |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------ |
| `MAX_REQUEST_BODY_SIZE`                  | Largest request the backend accepts, in bytes. Anything bigger — an upload included — is refused before it is read into memory. Keep it above your largest expected upload                                                                                                                                                                                               | `62914560` (60 MB) |
| `S3_ALLOWED_ENDPOINTS`                   | Comma-separated self-hosted S3-compatible endpoints (MinIO, Ceph, Garage…) a department may choose for its own bucket. Matched exactly on scheme, host, port and path; no user name or password. Empty means Amazon S3 only. **A department already using an endpoint not listed here stops using its bucket** (uploads and downloads refused with a 503) _(2026-11-03)_ | _(empty)_          |
| `S3_ROLE_BUCKETS`                        | Comma-separated Amazon S3 buckets the server may reach with its own AWS role, by leaving both access-key boxes blank in File Storage settings. Empty means keys are always required                                                                                                                                                                                      | _(empty)_          |
| `S3_ALLOW_PRIVATE_ENDPOINT`              | Allow a listed endpoint to be a private address or plain HTTP — the bundled MinIO at `http://minio:9000` is both. Cloud-metadata addresses stay blocked either way _(2026-11-03)_                                                                                                                                                                                        | `false`            |
| `OUTSIDE_DATABASE_ALLOW_PRIVATE_ADDRESS` | Let the MySQL Database integration connect to a server on a private address, such as this building's network or a VPN. Cloud-metadata addresses stay blocked either way _(2027-01-02)_                                                                                                                                                                                   | `false`            |

Uploads are written under `/app/uploads` inside the backend container, which
the Compose files mount as the `uploads` volume, unless a department moves its
files to its own S3 or MinIO bucket or a Google Shared Drive. That choice is
made per department under **Organization Settings → File Storage**, not here;
the only installation-level part is which self-hosted endpoints may be chosen
(`S3_ALLOWED_ENDPOINTS` above). See
[Upgrading](https://github.com/thegspiro/the-logbook/blob/main/docs/UPGRADING.md)
for moving existing files. There is no installation-wide S3, Azure or GCS
storage: the `AWS_*` variables in `.env.example.full` are not read
(CI3-33-4). `STORAGE_TYPE`, `UPLOAD_DIR` and
`MAX_FILE_SIZE` were removed on 2026-10-08 because nothing read them; a `.env`
that still names them boots and logs a warning asking for the line to be
removed. `RATE_LIMIT_PER_MINUTE` and `DB_POOL_MIN` were retired the same way.

There is no setting for allowed image types or a per-image size. Those are
fixed per feature in the code — for example, an organization logo must be a PNG
or JPEG of at most 5 MB.

> **Behind a reverse proxy**, the proxy's own body limit (nginx's
> `client_max_body_size`) applies first. If uploads fail with a 413 before they
> reach the app, raise the proxy's limit as well.
>
> The backend answers an over-limit request with **413** and the JSON body
> `{"detail":"Request body too large"}`, whether the client declared the size
> up front or streamed the body without a `Content-Length` (since 2026-12-06 —
> a streamed body used to come back as a 400 "error parsing the body"). A 413
> that is an HTML page instead came from the proxy.

---

## Logging & Observability

| Variable         | Description                                     | Default |
| ---------------- | ----------------------------------------------- | ------- |
| `LOG_LEVEL`      | Logging verbosity (DEBUG, INFO, WARNING, ERROR) | `INFO`  |
| `LOG_FORMAT`     | Log output format (`text` or `json`)            | `text`  |
| `SENTRY_ENABLED` | Enable Sentry error tracking                    | `false` |
| `SENTRY_DSN`     | Sentry Data Source Name URL                     | —       |

> **Keep `SENTRY_ENABLED` off unless a signed Business Associate Agreement
> (BAA) is in place with Sentry.** Error reports go to a third party and can
> carry member or health information. If your department handles PHI,
> enabling it without a BAA is a HIPAA violation.

---

**See also:** [Installation Guide](Installation) | [Security Configuration](Configuration-Security) | [Module Configuration](Configuration-Modules)
