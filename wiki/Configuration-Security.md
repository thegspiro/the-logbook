# Security Configuration

<!-- video: 03-admin-04-security.mp4 -->
<!-- /video -->

Configure security settings for The Logbook, including authentication, encryption, session management, and security features aligned with HIPAA requirements.

---

## Quick Security Checklist

- [ ] `SECRET_KEY` is set (min 32 characters, not default)
- [ ] `ENCRYPTION_KEY` is set (64 hex characters, not default)
- [ ] `ENCRYPTION_SALT` is set (32 hex characters, unique per installation)
- [ ] `DB_PASSWORD` is set to a strong password (a value containing `change_me` is refused)
- [ ] `REDIS_PASSWORD` is set
- [ ] HTTPS enabled for production
- [ ] CORS configured for your domain only
- [ ] Rate limiting enabled
- [ ] Audit logging verified working

---

## Password Policy

| Setting            | Default       | Description                            |
| ------------------ | ------------- | -------------------------------------- |
| Minimum length     | 12 characters | Configurable                           |
| Requires uppercase | Yes           | At least one uppercase letter          |
| Requires lowercase | Yes           | At least one lowercase letter          |
| Requires number    | Yes           | At least one digit                     |
| Requires special   | Yes           | At least one special character         |
| Password history   | 12            | Cannot reuse last 12 passwords         |
| Max password age   | 90 days       | Forced change after 90 days, see below |
| Lockout threshold  | 5 attempts    | Account locked after 5 failed logins   |
| Lockout duration   | 15 minutes    | Auto-unlock after 15 minutes           |

**Password expiry is enforced by the server, after a grace period.** Past
`HIPAA_MAXIMUM_PASSWORD_AGE_DAYS`, the browser sends a member straight to the
change-password screen. The API refuses everything except the password change
`HIPAA_PASSWORD_EXPIRY_GRACE_DAYS` (default 14) after the member is first told,
either by the daily `notify_expired_passwords` notice (in-app and email) or by
their first request after expiry. Turning this on does not lock anyone out on
upgrade day: everyone's grace starts at their own notice.

---

## Attack Protection _(2026-08-16 → 08-17)_

Four brute-force controls layer on top of each other. When changing one, know
which gap it covers so you do not collapse two into one.

| Control                | Counts                           | Keyed on             | On provider/Redis failure |
| ---------------------- | -------------------------------- | -------------------- | ------------------------- |
| `check_rate_limit`     | all attempts, short window       | IP + scope           | falls back to in-memory   |
| Account lockout        | consecutive failures             | user                 | n/a (database)            |
| Suspicious-IP throttle | **failed** attempts, long window | IP, **all** accounts | falls back to in-memory   |
| Breached password      | breach-corpus appearances        | password hash prefix | **fails open**            |
| CAPTCHA                | human challenge                  | request              | **fails closed**          |

**The two failure directions are deliberate and opposite.** Breached-password
detection is supplementary — complexity rules, password history, MFA and
lockout all still apply if the lookup is skipped — so an outage must not block
password changes. CAPTCHA has no fallback control behind it, so accepting
unverified traffic during an outage is the state an attacker wants; it rejects
instead. Preserve both directions when touching either.

### Breached-password rejection

| Variable                            | Default                                | Description                                                                                                                            |
| ----------------------------------- | -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `BREACHED_PASSWORD_CHECK_ENABLED`   | `false`                                | Off by default: it makes an outbound request on password set/change, which some deployments cannot allow                               |
| `BREACHED_PASSWORD_MIN_COUNT`       | `1`                                    | Appearances before rejecting. `1` rejects anything ever seen; a higher value tolerates rare appearances more likely to be corpus noise |
| `BREACHED_PASSWORD_API_URL`         | `https://api.pwnedpasswords.com/range` |                                                                                                                                        |
| `BREACHED_PASSWORD_TIMEOUT_SECONDS` | `3.0`                                  |                                                                                                                                        |

**Only the first 5 characters of the SHA-1 hash are ever sent** (k-anonymity).
The password and its full hash never leave the server. The hash is marked
not-for-security in code — it is a corpus lookup key, not a credential store.

### Suspicious-IP throttle

| Variable                         | Default | Description                                                              |
| -------------------------------- | ------- | ------------------------------------------------------------------------ |
| `SUSPICIOUS_IP_THROTTLE_ENABLED` | `true`  | Counts **failed** authentication attempts per IP across **all** accounts |
| `SUSPICIOUS_IP_MAX_FAILURES`     | `50`    | Failures per window before blocking                                      |
| `SUSPICIOUS_IP_WINDOW_SECONDS`   | `3600`  |                                                                          |
| `SUSPICIOUS_IP_BLOCK_SECONDS`    | `900`   |                                                                          |

Two invariants in `app/core/suspicious_ip.py` are load-bearing:

1. **A successful sign-in clears an IP's counter only after _full_
   authentication** — never on a correct password alone. Otherwise an attacker
   holding one leaked password for an MFA-protected account could zero the
   tally at will.
2. **Clearing never lifts an active block.**

This is the control that covers the gap account lockout leaves: lockout is
per-user, so spraying one password across a thousand accounts never trips it.

### CAPTCHA

| Variable                  | Default     | Description                                                                                            |
| ------------------------- | ----------- | ------------------------------------------------------------------------------------------------------ |
| `CAPTCHA_ENABLED`         | `false`     |                                                                                                        |
| `CAPTCHA_PROVIDER`        | `turnstile` | `turnstile` \| `hcaptcha` \| `recaptcha`                                                               |
| `CAPTCHA_SECRET_KEY`      | —           | Enabling without this logs an error and enforces **nothing**                                           |
| `CAPTCHA_SITE_KEY`        | —           | Public; served to the browser                                                                          |
| `CAPTCHA_TIMEOUT_SECONDS` | `5.0`       |                                                                                                        |
| `CAPTCHA_MIN_SCORE`       | `0.5`       | reCAPTCHA v3 only — it returns a 0.0–1.0 score instead of pass/fail. Ignored by Turnstile and hCaptcha |

Applied to the two internet-exposed forms: public form submission and public
event-request intake.

> **Enabling CAPTCHA widens the CSP.** `SecurityHeadersMiddleware` adds the
> configured provider's widget origins. A hardcoded `script-src 'self'`
> silently blocks the widget, which presents as _"the challenge never appears"_
> rather than as a CSP error. A new provider needs an entry in **both**
> `_VERIFY_URLS` and `_WIDGET_ORIGINS` in `app/core/captcha.py`.

> **`X-Captcha-Token` is allowed in CORS** _(2026-08-17)_. Without it, a
> cross-origin frontend's preflight rejects the header and the challenge can
> never be submitted.

### Malware scanning (ClamAV) _(2026-10-06; on by default 2026-10-08)_

| Variable                 | Default  | Description                                                              |
| ------------------------ | -------- | ------------------------------------------------------------------------ |
| `CLAMAV_ENABLED`         | `true`   | Scan every uploaded file before it is stored or parsed                   |
| `CLAMAV_HOST`            | `clamav` | clamd host — the compose service name, or your own daemon                |
| `CLAMAV_PORT`            | `3310`   | clamd TCP port                                                           |
| `CLAMAV_TIMEOUT_SECONDS` | `30`     | Wall-clock budget for one scan (connect, stream, verdict) before refusal |

See [Malware scanning of uploads](#malware-scanning-of-uploads) below.

---

## Session Management

| Setting                | Default    | Description                                     |
| ---------------------- | ---------- | ----------------------------------------------- |
| Access token lifetime  | 8 hours    | JWT access token expiration                     |
| Refresh token lifetime | 7 days     | JWT refresh token expiration                    |
| Inactivity timeout     | 30 minutes | Auto-logout on no mouse/keyboard/touch activity |
| Concurrent sessions    | 3 max      | Per user                                        |
| Session IP validation  | Enabled    | Alerts on IP change during session              |

---

## Authentication Methods

The Logbook supports multiple authentication methods:

| Method                          | Description                                                                                                                                             | Configuration                                                                                                                                                        |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Local**                       | Username/password with Argon2id hashing                                                                                                                 | Default, always available                                                                                                                                            |
| **OAuth (Google / Microsoft)**  | "Sign in with Google" and "Sign in with Microsoft" (Azure AD, single-tenant); link-existing-only, domain-restricted _(2026-05-29)_                      | `GOOGLE_*` / `AZURE_AD_*` env vars                                                                                                                                   |
| ~~**SAML**~~                    | **Not implemented.** Previously documented in error                                                                                                     | —                                                                                                                                                                    |
| ~~**LDAP / Active Directory**~~ | **Not implemented.** The `LDAP_*` settings exist in config but gate nothing _(clarified 2026-07-31)_                                                    | —                                                                                                                                                                    |
| **TOTP MFA**                    | Time-based one-time passwords (Google Authenticator, etc.)                                                                                              | Per-user opt-in or admin-enforced; **required** for members holding administration or health-record permissions after a `MFA_GRACE_DAYS` grace period _(2026-10-23)_ |
| **Passkeys**                    | A passkey on the member's phone or computer as the second factor ([MFA](https://github.com/thegspiro/the-logbook/blob/main/docs/MFA.md)) _(2026-10-25)_ | Needs `FRONTEND_URL` on HTTPS at a domain name; can be turned off under **Settings > Authentication**                                                                |

---

## Encryption

| Layer               | Algorithm                    | Details                                                                                                                                                                                                                                                                                                                                                                  |
| ------------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Passwords**       | Argon2id                     | OWASP-recommended, memory-hard                                                                                                                                                                                                                                                                                                                                           |
| **Data at rest**    | AES-256-GCM                  | Authenticated encryption of sensitive fields; a tampered value fails to decrypt (fails closed). Values written under the legacy Fernet (AES-128-CBC) scheme still decrypt; `backend/scripts/reencrypt_to_aesgcm.py` backfills them (see [`docs/AES256_GCM_BACKFILL_RUNBOOK.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/AES256_GCM_BACKFILL_RUNBOOK.md)) |
| **Data in transit** | TLS 1.3                      | HTTPS required in production                                                                                                                                                                                                                                                                                                                                             |
| **Audit logs**      | Keyed HMAC-SHA256 hash chain | Tamper-evident chain keyed with the signing key, so forging it requires the key, not just DB write access (legacy pre-upgrade rows remain unkeyed SHA-256 for verification)                                                                                                                                                                                              |

---

## Rate Limiting

| Endpoint              | Limit     | Description                                                                     |
| --------------------- | --------- | ------------------------------------------------------------------------------- |
| Login                 | 5/minute  | Per account at an address, with a 30/minute backstop per address _(2026-11-03)_ |
| API (general)         | 60/minute | Per authenticated user                                                          |
| Public forms (view)   | 60/minute | Per IP                                                                          |
| Public forms (submit) | 10/minute | Per IP                                                                          |

The bundled nginx proxies add a per-address ceiling in front of these _(2026-10-05)_:
`limit_conn 400` concurrent requests and the API zone at 50 requests a second with
`burst=600 delay=100` (the first 100 requests of a burst pass at once, the rest
queue rather than being refused). The values are sized for a station of about a
hundred members sharing one public address. The sign-in zone is 30 a minute
(burst 30), matching the backend's per-address backstop; the tight 5 a minute is
the backend's per account, which nginx cannot see _(2026-11-03)_. A host install
that copied `nginx.conf` before then keeps the old 5 a minute until it is copied
again.
A proxy you run yourself needs its own limits sized the same way. See
[Deployment guide](https://github.com/thegspiro/the-logbook/blob/main/docs/DEPLOYMENT.md#docker-compose-production-profile).

---

## Brute-Force Controls _(2026-08-17)_

<!-- video: 03-admin-14-brute-force.mp4 -->
<!-- /video -->

Five controls layer on top of each other. They are not interchangeable — each
covers a gap the others leave open, so collapsing two of them into one
reopens whatever sat between them.

| Control                      | Counts                           | Keyed on                    | Default                  | On provider/Redis failure             |
| ---------------------------- | -------------------------------- | --------------------------- | ------------------------ | ------------------------------------- |
| Rate limit                   | All attempts, short window       | IP + scope                  | On                       | Falls back to in-memory limiter       |
| Account lockout              | Consecutive failures             | User                        | On (5 attempts / 30 min) | n/a — database-backed                 |
| Suspicious-IP throttle       | **Failed** attempts, long window | IP, across **all** accounts | **On**                   | Falls back to in-memory counter       |
| Breached-password check      | Appearances in breach corpora    | Password hash prefix        | Off                      | **Fails open** — password accepted    |
| Challenge-response (CAPTCHA) | Human challenge                  | Request                     | Off                      | **Fails closed** — submission refused |

**The two failure directions are opposite on purpose.** Breached-password
detection is supplementary — complexity rules, password history, MFA and
lockout still guard the account if the lookup is skipped — so an outage must
not block a department from setting passwords during an incident. CAPTCHA has
no fallback control behind it, so accepting unverified traffic during an
outage is exactly the state an attacker wants, and one they can bring about by
attacking the provider. It rejects instead. Preserve both directions if you
touch either.

### Suspicious-IP throttling

The per-IP rate limit caps burst speed and the per-account lockout caps
guesses against one user — but a **password spray** slips between them. One IP
trying two passwords each against a thousand usernames never exceeds 5/minute
and never reaches the lockout threshold on any single account, because no
account is tried more than twice.

```bash
SUSPICIOUS_IP_THROTTLE_ENABLED=true   # the only new control that is ON by default
SUSPICIOUS_IP_MAX_FAILURES=50         # failed attempts per IP per window
SUSPICIOUS_IP_WINDOW_SECONDS=3600
SUSPICIOUS_IP_BLOCK_SECONDS=900       # 15-minute block once the threshold is crossed
```

Two behaviours are load-bearing and should not be "simplified":

- **A fully successful sign-in clears the IP's counter**, so a station's
  shared NAT egress does not drift into a block on ordinary typos. The clear
  happens only after **full** authentication — never on a correct password
  alone — or an attacker holding one leaked password for an MFA-protected
  account could zero the tally at will.
- **Clearing never lifts an already-active block**, for the same reason.

It is Redis-backed and shared across workers; if Redis is unavailable it
degrades to a per-process counter that is size-capped and evicted.

Applies to `/auth/login`, `/auth/mfa/login`, **and the pre-verification
challenge rejections** — those resolve no account, so without them they would
be the one unmetered door into the authentication surface.

> **Sizing note.** 50 failures per hour is generous. A large department behind
> a single public IP should confirm the threshold suits its roster before
> assuming it will never fire.

### Breached-password detection

Complexity rules say nothing about whether a password has already leaked.
`Firetruck2024!` clears every rule the platform enforces and sits in public
breach corpora, which is exactly what credential stuffing tries first.

```bash
BREACHED_PASSWORD_CHECK_ENABLED=false                       # off by default
BREACHED_PASSWORD_MIN_COUNT=1                               # 1 rejects anything ever seen
BREACHED_PASSWORD_API_URL=https://api.pwnedpasswords.com/range
BREACHED_PASSWORD_TIMEOUT_SECONDS=3.0
```

**What leaves your deployment:** the first **five hexadecimal characters** of
the password's SHA-1 hash, and nothing else. The provider returns every hash
suffix sharing that prefix and the comparison happens in-process, so it never
learns the password, its full hash, or which suffix was being asked about
(k-anonymity). No member identifier is sent.

Off by default because it makes an outbound request during a password set —
some deployments cannot permit that. If yours cannot, leaving it off is the
right answer; enabling it in a network that blocks the request simply accepts
every password (and logs the degradation).

Applies to all five paths that set a password: registration, self-service
change, reset-by-token, admin user creation, and admin reset.

The rejection message deliberately **omits the breach count**. A precise count
is a free oracle over the corpus for anyone who can reach a password form, and
it tells the member nothing they can act on.

### Challenge-response (CAPTCHA)

Covers the two forms anyone on the internet can reach — **public form
submission** and **forgot password**. Both were defended only by rate
limiting, a honeypot and a daily cap: controls that raise the cost of
automation without ever requiring a human, so a bot pacing itself under the
limit still got through.

```bash
CAPTCHA_ENABLED=false
CAPTCHA_PROVIDER=turnstile   # turnstile | hcaptcha | recaptcha
CAPTCHA_SECRET_KEY=
CAPTCHA_SITE_KEY=            # public — served to the browser
CAPTCHA_TIMEOUT_SECONDS=5.0
CAPTCHA_MIN_SCORE=0.5        # reCAPTCHA v3 only; ignored by Turnstile and hCaptcha
```

Three providers are supported because operators do not share constraints, and
Turnstile and hCaptcha offer accessible challenges without a Google
dependency. reCAPTCHA v3 returns a 0.0–1.0 score rather than a pass/fail and
is compared against `CAPTCHA_MIN_SCORE` — read as a boolean alone it would
accept every bot it had already detected.

**Things that will bite you:**

- **Enabling it without `CAPTCHA_SECRET_KEY` enforces nothing** and logs an
  error. That is deliberate — a half-finished setup should not present as an
  outage — but it means "I turned it on" is not the same as "it is running".
  `GET /api/v1/auth/captcha-config` reports `enabled: false` in that state,
  matching what the server actually does.
- **Enabling it widens the Content-Security-Policy** to the configured
  provider's widget origins. Without that the browser blocks the script and
  the iframe, and the symptom is _"the challenge never appears"_ — nothing in
  it names the CSP. With CAPTCHA off the policy is byte-for-byte unchanged,
  `frame-src` included. Adding a new provider needs an entry in **both** the
  verification-URL map and the widget-origin map in `app/core/captcha.py`.
- **The token travels in an `X-Captcha-Token` header.** It is in the
  application's CORS allowlist. If you front the app with a reverse proxy that
  maintains its own header allowlist, add it there too, or every challenged
  submission fails verification.
- **Tokens are single-use.** A rejected submission resets the widget rather
  than replaying a token the provider has already burned.
- **Guest check-in is deliberately excluded.** It is reached by scanning a QR
  code on a station display, where a challenge is hostile to somebody standing
  in a firehouse.

### Malware scanning of uploads

Every file that enters the platform is scanned by a ClamAV daemon before it is
stored or parsed: documents (including facility files), event, training-record
and self-reported certificate attachments, applicant documents, email-template
attachments, suggestion screenshots, member photos, logos, storefront and
equipment-check photos, and every CSV import. The backend streams the bytes to
clamd with its `INSTREAM` command over TCP; nothing is written to a temporary
file first. _(On by default since 2026-10-08; before that it was opt-in and
covered self-reported certificates only.)_

Every compose file starts the bundled `clamav` service with the rest of the
stack — a plain `docker compose up -d` is enough. It uses the multi-arch
`clamav/clamav-debian` image, so ARM hosts (Raspberry Pi, Apple Silicon,
Graviton) pull it too, and budgets roughly **1.5–3 GB of RAM**.

```bash
CLAMAV_ENABLED=true      # the default
CLAMAV_HOST=clamav
CLAMAV_PORT=3310
CLAMAV_TIMEOUT_SECONDS=30
```

- **Infected:** the upload is refused with `LB-UPLD-004`, nothing is stored,
  and an `upload_malware_detected` audit event records the signature name, the
  file's type, size and SHA-256. The file's content and its name are never
  logged, and no member is recorded for an anonymous suggestion screenshot or
  an onboarding logo.
- **Scanner down or slow — fails closed:** an unreachable clamd or one that
  misses `CLAMAV_TIMEOUT_SECONDS` refuses the upload with a retryable `503`
  (`LB-UPLD-005`). Same reasoning as CAPTCHA: accepting unscanned files during
  an outage is the state an attacker wants. _Confirmed by the owner,
  2026-10-08._
- **The backend does not wait for clamav to be healthy.** Until clamd has
  loaded its signatures (a few minutes on first start) uploads are refused with
  the retryable 503; the rest of the application works.
- **clamd's `StreamMaxLength` must cover the largest upload.** The compose
  files set it to 60M (`CLAMD_CONF_StreamMaxLength`); clamd's own default of
  25M would leave a 50 MB document with no verdict, which is refused.
- **Turning it off.** `CLAMAV_ENABLED=false` accepts files **unscanned**. It
  is there for a host that cannot spare the memory, and it is never quiet: the
  startup log and `python -m app.preflight` warn, and every administrator with
  `settings.manage` sees a standing notice in the app until it is turned back
  on. Adding memory is the better fix.

---

## CORS Configuration

Set `ALLOWED_ORIGINS` in your `.env` file as a JSON array:

```bash
# Single origin
ALLOWED_ORIGINS=["https://your-domain.com"]

# Multiple origins
ALLOWED_ORIGINS=["https://your-domain.com","https://admin.your-domain.com"]
```

---

## Security Headers

The application automatically sets these security headers in production:

- `X-Content-Type-Options: nosniff`
- `X-Frame-Options: DENY`
- `X-XSS-Protection: 1; mode=block`
- `Strict-Transport-Security: max-age=31536000; includeSubDomains`
- `Content-Security-Policy: default-src 'self'`
- `Referrer-Policy: strict-origin-when-cross-origin`

**One page is the exception to `DENY`** _(2026-10-25)_: `/embed/f/<slug>`, a
public form a department shows inside its own website. Its `frame-ancestors`
is the department's own list of websites (Organization Settings → Forms), and
only for a form with **Allow embedding** on; otherwise `'none'`. nginx asks the
backend on every load (`auth_request` to
`GET /api/public/v1/forms/<slug>/embed-policy`) and writes the answer in place
of `DENY`. That needs nginx's `auth_request` module, which the official
`nginx:alpine` image and Debian/Ubuntu's nginx packages include. If the backend
cannot be asked, the page fails with a 500 rather than being served unguarded.

**A reverse proxy of your own in front of the app must leave `/embed/` alone.**
A browser enforces every framing policy it receives, so a proxy that adds
`X-Frame-Options` or its own `Content-Security-Policy` to every response blocks
embedded forms whatever the department allowed. Exclude `/embed/` from those
headers. The bundled configs (`infrastructure/nginx/*.conf`) already do.

---

## Client IP Resolution & GeoIP _(2026-05-29)_

### Spoof-Proof Client IP

`get_client_ip()` in `core/security_middleware.py` was rewritten so forwarded
headers can no longer be spoofed:

- Forwarded headers (`X-Forwarded-For`, `X-Real-IP`) are **only trusted when the
  direct peer is listed in `TRUSTED_PROXY_IPS`** (exact IPs or CIDR ranges such
  as `172.16.0.0/12`). When the list is empty (default), forwarded headers are
  ignored entirely and the socket peer address is used. If unset behind a proxy,
  every request appears to come from the proxy IP: geo-blocking silently does
  nothing and all clients share one per-client rate-limit bucket. The production
  Docker override defaults `TRUSTED_PROXY_IPS` to
  `172.16.0.0/12,192.168.0.0/16,10.0.0.0/8` so the bundled proxy is trusted
- The real client is the **right-most** `X-Forwarded-For` hop that is not itself
  a trusted proxy (previously the left-most, spoofable entry). If `X-Forwarded-For`
  is absent or entirely trusted proxies, it falls back to `X-Real-IP`, then the
  peer
- **Startup warning:** in `production`/`staging`, the app warns if `GEOIP_ENABLED`
  is true but `TRUSTED_PROXY_IPS` is empty

> **Behind a reverse proxy (nginx, Docker, load balancer) you MUST set
> `TRUSTED_PROXY_IPS`** to the proxy's address(es), or every client will appear
> to come from the proxy's IP.

### GeoIP Country Blocking

Country blocking is a **platform-edge control**: it runs in middleware before any
tenant/authentication context exists, against one shared MaxMind database and one
global blocked-country set, so it applies to the whole deployment rather than to a
single organization.

- **Deploy-time source of truth:** the blocked-country list is normally set once
  at deploy via `BLOCKED_COUNTRIES`. Runtime management via the API
  (`POST`/`DELETE /api/v1/ip-security/blocked-countries`) is **disabled by
  default** and only available when the operator sets
  `GEOIP_ALLOW_COUNTRY_RULE_MANAGEMENT=true` — because a runtime change affects
  every tenant, not just the admin's own org
- When runtime management is enabled, `CountryBlockRule` rows overlay the config
  defaults; `sync_blocked_countries_to_geoip()` reconciles them into the running
  GeoIP service at startup and on every rule change. The change applies to an
  address already seen, too: the per-address cache holds only the country, and
  the blocked verdict is read from the current list on every request
  _(2026-12-01, SEC7-1; before, a cached verdict outlived the change until a
  restart)_
- **Multi-worker sync:** `core/geoip_sync.py` publishes a Redis `geoip:invalidate`
  message on rule changes; each worker's `GeoIPInvalidationListener` re-syncs from
  the DB. If Redis is down, the publish is a no-op and changes apply on the next
  restart
- **Fail-open vs fail-closed (configurable):** by default, if a request's country
  cannot be determined it is **allowed** (fail-open). Set `GEOIP_FAIL_CLOSED=true`
  to instead **block** any unresolved-country IP — including when the MaxMind DB
  is missing or corrupt, which otherwise silently disables geo-blocking.
  Private/reserved and allowlisted IPs are always allowed regardless, so an
  internal or allowlisted operator can still recover if a missing DB would
  otherwise lock everyone out

---

## Host Header Allowlist _(2026-07)_

`TrustedHostMiddleware` rejects any request whose `Host` header is not in the
allowlist with an HTTP 400, so Host-derived values (emailed links, OAuth
callbacks) can be trusted rather than reflected from an attacker-controlled
header.

- **`TRUSTED_HOSTS`** — comma-separated hostnames. Starlette subdomain wildcards
  such as `*.example.com` are allowed.
- **Enabled automatically** in `production`/`staging`, or in any environment when
  `TRUSTED_HOSTS` is set explicitly.
- **When left empty**, the effective allowlist is derived from the
  `ALLOWED_ORIGINS` hostnames plus `localhost`/`127.0.0.1` (so health checks keep
  working).
- **A malformed or missing `Host` is a 400 too** _(2026-09-24, starlette
  1.7.0)_, wherever the allowlist is active. The middleware now parses the header properly, so `host:garbage-port`
  no longer passes as `host`. A health check or proxy that sends no `Host`, or a
  hand-built one with a bad port, is refused where it used to get through —
  send the real hostname. In the same upgrade CORS responses always carry
  `Vary: Origin`, and a preflight's `Vary` lists the request headers; a cache in
  front of the API that ignored `Vary` should be checked.

---

## Database & Redis TLS Verification _(updated 2026-08)_

<!-- video: 01-install-05-tls-upgrades.mp4 -->
<!-- /video -->

`DB_SSL` / `REDIS_SSL` enable TLS for the database and Redis connections. If they
are enabled **without** the corresponding CA path set, the connection is
encrypted but the server certificate is **not verified** (`CERT_NONE`) — which
offers no protection against an active man-in-the-middle.

**This blocks startup in production and staging.** It used to be a warning.
The reasoning: a channel that looks encrypted but authenticates nobody is
_worse_ than honest plaintext on a private network, because it is
indistinguishable from a correct configuration — nobody goes looking for a
problem the dashboard says you do not have.

- Set **`DB_SSL_CA`** / **`REDIS_SSL_CA`** to the CA certificate path for full
  MITM protection (certificate verification). This is the fix.
- Or set **`SECURITY_ALLOW_UNVERIFIED_TLS=true`** to accept the risk. It is
  logged loudly on every boot, so the acceptance does not quietly outlive the
  person who made it. Clear the flag once a CA is configured.

Plaintext DB/Redis (`DB_SSL` unset) **blocks startup in production and
staging** unless the deployment opts out: `SECURITY_REQUIRE_TLS` defaults to
`true`, and without `DB_SSL`/`REDIS_SSL` configured the backend refuses to
start. A container-internal network is still a legitimate deployment — the
bundled installers (`install.sh`, `scripts/universal-install.sh`, the Unraid
setup) write an explicit `SECURITY_REQUIRE_TLS=false` risk acceptance into the
generated `.env` because their bundled MySQL/Redis do not terminate TLS. Set
the flag `false` yourself only when a trusted topology (private VPC, service
mesh, sidecar) provides equivalent transport protection.

### Rate limiting is now a real switch

`RATE_LIMIT_ENABLED` was declared in config and documented, but read by no
limiter — an operator who set it `false` got rate limiting anyway, and no
warning. As of 2026-08-01 it genuinely gates `check_rate_limit`,
`public_rate_limit`, and the public-portal IP limiter.

Production and staging **refuse to start** with it disabled: turning it off
removes brute-force and abuse protection from every authentication and public
endpoint at once. The switch exists for load testing and fuzzing, where the
limiter masks the behaviour under test.

---

## Monitoring & Alerts

Each of these needs a signed-in member with `audit.view`. Open the address in
the browser where you are signed in, or [sign in from a script](API-Reference#signing-in)
and send the cookies it saves (`curl -b cookies.txt …`).

| Address                                                             | Shows                                               |
| ------------------------------------------------------------------- | --------------------------------------------------- |
| `https://<your address>/api/v1/security/status`                     | Security status                                     |
| `https://<your address>/api/v1/security/alerts`                     | Security alerts, for the caller's organization only |
| `https://<your address>/api/v1/security/audit-log/integrity`        | Whether the audit log's hash chain verifies         |
| `https://<your address>/api/v1/security/intrusion-detection/status` | Intrusion detection status                          |

---

**See also:** [Security Overview](Security-Overview) | [Authentication](Security-Authentication) | [Environment Variables](Configuration-Environment)
