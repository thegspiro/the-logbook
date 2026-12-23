# Security Policy

> **Published copy — not the canonical source.** The maintained original is
> [`SECURITY.md`](https://github.com/thegspiro/the-logbook/blob/main/SECURITY.md)
> in the repository root. Make content changes there first, then mirror them
> here. The Security Monitoring, Intrusion Detection, Data Exfiltration
> Prevention and Network Edge Controls sections are published here only.

## Overview

The Logbook is designed with security as a core principle, implementing industry-standard security practices with features aligned to HIPAA requirements, Section 508 accessibility, and general security best practices. Note: HIPAA compliance requires external review and cannot be self-declared.

## Table of Contents

1. [Security Features](#security-features)
2. [Security Monitoring](#security-monitoring)
3. [Intrusion Detection](#intrusion-detection)
4. [Data Exfiltration Prevention](#data-exfiltration-prevention)
5. [Network Edge Controls](#network-edge-controls)
6. [HIPAA Security Features](#hipaa-security-features)
7. [Section 508 Accessibility](#section-508-accessibility)
8. [Password Security](#password-security)
9. [Data Encryption](#data-encryption)
10. [Audit Logging](#audit-logging)
11. [Authentication & Authorization](#authentication--authorization)
12. [Privacy & Data Subject Rights](#privacy--data-subject-rights)
13. [Records Retention](#records-retention)
14. [Supply Chain Security](#supply-chain-security)
15. [Vulnerability Reporting](#vulnerability-reporting)
16. [Security Best Practices](#security-best-practices)
17. [Incident Response](#incident-response)

---

## Security Features

### Core Security Implementations

✅ **Password Hashing**: Argon2id algorithm (OWASP recommended)
✅ **Data Encryption**: AES-256-GCM authenticated encryption for sensitive data at rest (legacy Fernet values still readable)
✅ **Transport Security**: TLS 1.2 or 1.3 for data in transit (the bundled nginx accepts both)
✅ **Tamper-Evident Logging**: Keyed hash chain for audit logs, so an altered or deleted row is detected
✅ **Multi-Factor Authentication**: An authenticator app or a passkey, required for privileged members
✅ **Role-Based Access Control**: Granular permission system
✅ **Session Management**: Secure token-based authentication with JWT
✅ **Rate Limiting**: Protection against brute force attacks
✅ **Input Sanitization**: XSS and injection attack prevention
✅ **Security Headers**: CSP, HSTS, X-Frame-Options, etc.

---

## Security Monitoring

### Real-Time Security Monitoring

The Logbook includes a comprehensive security monitoring system that provides:

- **Real-time threat detection**: Monitors all requests for suspicious patterns
- **Automated alerting**: Generates security alerts for anomalies
- **Dashboard visibility**: **Administration → Security Alerts** (`/admin/security-alerts`, `audit.view`) lists your department's alerts by state and every recorded data export; holders of `audit.export` acknowledge and resolve alerts there, with an optional resolution note. Both actions are attributed and written to the audit log, and neither can be overwritten by a second officer
- **Log integrity verification**: Scheduled checks for tampering

### Security Monitoring API Endpoints

Access security monitoring through the API:

```
GET  /api/v1/security/status              - Overall security status
GET  /api/v1/security/alerts              - Recent security alerts
POST /api/v1/security/alerts/{id}/acknowledge - Acknowledge an alert
POST /api/v1/security/alerts/{id}/resolve     - Mark alert as resolved (optional {"note": ..., "include_related": true})
GET  /api/v1/security/download-activity       - Recent data exports (route, size, member, IP)
GET  /api/v1/security/audit-log/integrity     - Verify log integrity
GET  /api/v1/security/audit-log/status        - Get audit log statistics
POST /api/v1/security/audit-log/checkpoint    - Create integrity checkpoint
GET  /api/v1/security/intrusion-detection/status - IDS status
GET  /api/v1/security/data-exfiltration/status   - DLP status
POST /api/v1/security/manual-check              - Trigger manual security check
```

### Security Alert Types

| Alert Type             | Threat Level  | Raised when                                                                        |
| ---------------------- | ------------- | ---------------------------------------------------------------------------------- |
| `brute_force`          | HIGH          | A pattern of failed sign-ins (see [Brute Force Detection](#brute-force-detection)) |
| `session_hijack`       | CRITICAL      | One sign-in used by two people                                                     |
| `data_exfiltration`    | HIGH/CRITICAL | Over 50 MB in one export, or over 250 MB in 24 hours                               |
| `log_tampering`        | CRITICAL      | Audit log integrity failure                                                        |
| `privilege_escalation` | CRITICAL      | A member repeatedly refused a permission change above their own access             |

_(2026-12-23)_ These are the alerts the application raises. The list used to
include `suspicious_activity` (injection attempts), `rate_limit_exceeded`,
`external_data_transfer`, `anomaly_detected` and `unauthorized_access`. Nothing
in the application raises them.

**A CRITICAL alert is emailed when it is raised** _(2026-12-23)_, with a bell
entry, to the member holding the IT Manager position, or to the administrators
if nobody does. `critical_security_alerts` checks every minute, sends once per
alert and at most one message every 15 minutes, and retries a failed send for
about four hours. The email says what kind of alert it is and links to the
screen; it carries no names or addresses.

### Thresholds

Set in `AnomalyThresholds` in `backend/app/services/security_monitoring.py`.
There is no setting for them.

| Threshold                        | Value | Description                                                                            |
| -------------------------------- | ----- | -------------------------------------------------------------------------------------- |
| `accounts_failing_per_address`   | 5     | Accounts one address failed on within an hour, not counting members who then signed in |
| `failed_logins_per_hour`         | 20    | Failures from one address within an hour, across more than one name                    |
| `failed_logins_per_user`         | 15    | Failures on one account within an hour                                                 |
| `failed_second_factors_per_user` | 8     | Wrong two-factor codes on one account within an hour                                   |
| `addresses_failing_per_account`  | 3     | Addresses one account failed from within an hour, once there are 6 failures            |
| `distinct_refused_escalations`   | 3     | Different permission changes one member was refused within 24 hours                    |
| `refused_escalations`            | 5     | Refused permission changes by one member within 24 hours, the same one included        |
| `large_data_export_mb`           | 50    | One export; five times this within 24 hours is CRITICAL                                |

---

## Intrusion Detection

### Injection and Path Traversal

These are prevented rather than detected: requests are not scanned for attack
patterns, and no alert is raised for one.

- **SQL injection**: queries are parameterized
- **XSS**: React escapes output, and the CSP headers block injected scripts
- **Path traversal**: file paths are validated on the server

### Session Monitoring

Session hijacking detection through:

- **A different browser or device** using the sign-in from another address
- **Both addresses staying in use**: three returns to an earlier address within
  5 minutes

_(2026-12-22)_ Changing network on its own (leaving Wi-Fi, switching a VPN on)
is recorded in the audit log as `session_network_changed` and raises no alert.
Each device has its own sign-in, so a member's phone, tablet and laptop on
different networks are never compared with each other. One incident is one
alert, which counts how often it was seen. On a VPN, the address shown is the
VPN's.

### Brute Force Detection

Multi-layer brute force protection:

1. **Sign-in rate limit**: Per account at an address, with a higher limit for the address as a whole
2. **Suspicious-IP block**: 50 failures in an hour from one address, across all accounts, block it for 15 minutes
3. **Account Lockout**: 15-minute lockout (default) after `MAX_LOGIN_ATTEMPTS` consecutive failures; wrong two-factor codes count toward it
4. **Alert Generation**: a HIGH alert when the failures form a pattern

_(2026-12-23)_ Members mistyping a password no longer raise an alert. Every
failure and lockout is still in the audit log (`login_failed`,
`account_locked`), and the lockout still applies. An alert needs one of: one
address failing on five or more members' accounts, 20 failures from one address
across names, one account failing 15 times (on through its lockouts), 8 wrong two-factor codes after a correct password, or one
account failing from three addresses, all within an hour. A member who signs in
clears their own failures and nobody else's.

---

## Data Exfiltration Prevention

### Monitoring Capabilities

The system monitors for data exfiltration through:

1. **Large Data Exports**: Alerts when exports exceed threshold (default 50MB)
2. **External Destinations**: Detects data transfers to non-internal IPs
3. **Cumulative Tracking**: 24-hour rolling window for total transfers

### Protected Endpoints

Every API route whose path contains `export` is monitored — the list lives in
`SecurityMonitoringMiddleware.EXPORT_ENDPOINTS` (fixed paths) and
`EXPORT_ENDPOINT_TEMPLATES` (paths with an id in them), and a test fails the
build when a new export route is missing from either. Each completed export is
sized from the bytes actually sent (streamed CSVs included) and recorded as a
`data_export` audit event holding the route, the byte count, the member and
the IP address. The exported content and the request's query string are never
recorded — a search term can name a member.

### Alert Triggers

| Trigger              | Threshold | Threat Level |
| -------------------- | --------- | ------------ |
| Single large export  | > 50MB    | HIGH         |
| 24-hour cumulative   | > 250MB   | CRITICAL     |
| External destination | Any       | CRITICAL     |

### Response Actions

When data exfiltration is detected:

1. Alert generated and logged
2. Administrator notified
3. Event recorded in tamper-proof audit log

The export itself is not blocked.

---

## Network Edge Controls

### Client IP Resolution

`get_client_ip()` reads `X-Forwarded-For` only when the request arrives from
a proxy listed in `TRUSTED_PROXY_IPS` (CIDR ranges allowed), so a client
cannot spoof its address. Rate limits, geo-blocking and the IP recorded in
audit events all use it — behind a reverse proxy, set `TRUSTED_PROXY_IPS` or
every request appears to come from the proxy.

### Geo-Blocking (Platform-Edge Control)

GeoIP-based country blocking is a **platform-edge control**: it runs in
middleware before any tenant/authentication context exists, against one shared
MaxMind database and one global blocked-country set, so it applies
deployment-wide rather than per-organization:

- The blocklist is set at deploy time via `BLOCKED_COUNTRIES`. Runtime
  block/unblock via the API (`POST`/`DELETE /api/v1/ip-security/blocked-countries`,
  overlaid onto `CountryBlockRule` rows) is **disabled by default** and enabled
  only when the operator sets `GEOIP_ALLOW_COUNTRY_RULE_MANAGEMENT=true` —
  because a change affects every tenant
- **An approved allowlist exception lets its exact address past the country
  block** (owner decision INT2-28). The middleware still passes an empty
  allowlist to `is_ip_blocked`, then asks
  `ip_has_active_allowlist_exception` for a blocked address: approved,
  `valid_from <= now < valid_until`, keyed on the single address, never a
  range. The lookup fails closed and its answer is cached for 60 seconds per
  worker; a revoke clears it (`invalidate_ip_exception_cache()`, published to
  the other workers through `geoip_sync`). The cost the owner accepted:
  with no tenant context, one department's exception admits that address for
  every request. An exception is not tied to the member's status, so it keeps
  working after they leave until it lapses or is revoked (SEC7-7; owner
  decision 2026-12-15, not yet built: refuse approval for a member who is not
  current and revoke on leaving; the allow decision is unchanged);
  sign-in is still required
- **Lapsed approvals read as expired** _(2026-12-01, SEC7-F3)_. Exception
  responses carry `effective_status`, computed from `valid_until` by the same
  rule `_live_or_pending` applies in SQL; the tables show it and hide
  **Revoke** on a lapsed row. The daily `expire_old_exceptions` sweep moves the
  stored `approval_status` to `expired` and logs it with a null `performed_by`
  _(2026-12-22, SEC7-6; it failed on its first lapsed row before)_. Until the
  sweep runs the stored value can still read `approved`. Enforcement compares `valid_until` itself
  and is unaffected
- **A block or unblock applies at once** _(2026-12-01, SEC7-1)_. The lookup
  cache holds only an address's country; whether that country is blocked is
  read from the list in force on every request. Before, the cached verdict
  outlived a block-list change until a restart, in both directions
- **Fail-open by default, or fail-closed via `GEOIP_FAIL_CLOSED`**: when set,
  an IP whose country can't be resolved (including a missing/corrupt MaxMind
  DB) is blocked; private/reserved IPs are always allowed so an internal
  operator can recover

### Outbound Requests (SSRF)

Integrations reach only global, non-multicast addresses. The shared
integration client (`app/utils/ssrf_transport.py`) resolves a hostname once,
refuses unless every answer is a public address, and connects to that address
with the original hostname kept for the Host header and TLS SNI — so a
DNS-rebinding host cannot pass the check with a public address and connect to
an internal one. It covers Teams, webhook, Slack, Discord, Cal.com, Documenso
and audit shipping. `AUDIT_SHIP_ALLOW_PRIVATE_DESTINATION` lifts only the
public-address rule for the audit collector; a cloud metadata address is
still refused. Requests sent through a configured proxy are not pinned,
because the proxy does the resolving (see `docs/KNOWN_LIMITATIONS.md`).

---

## HIPAA Security Features

### Overview

The Logbook includes security features designed with HIPAA requirements in mind for organizations handling Protected Health Information (PHI). However, **HIPAA compliance cannot be self-declared** — it requires external audit and assessment. Compliance is a shared responsibility between the software, the implementing organization, and qualified external reviewers.

### HIPAA Security Rule - Technical Safeguards

#### Access Control (§ 164.312(a)(1))

- ✅ **Unique User Identification**: Each user has a unique identifier
- ✅ **Emergency Access Procedure**: Admin override capabilities for emergencies
- ✅ **Automatic Logoff**: Configurable session timeout (default: 15 minutes)
- ✅ **Encryption and Decryption**: AES-256-GCM for PHI at rest

#### Audit Controls (§ 164.312(b))

- ✅ **Tamper-Proof Logging**: Cryptographic hash chain prevents log modification
- ✅ **Comprehensive Events**: All access to PHI is logged
- ✅ **7-Year Retention**: Audit logs retained for minimum 7 years (2555 days)
- ✅ **Regular Monitoring**: Automated log integrity verification

#### Integrity (§ 164.312(c)(1))

- ✅ **Hash Chain Verification**: Detect unauthorized modifications
- ✅ **Checkpoints**: Periodic integrity snapshots
- ✅ **Version Control**: Track all changes to sensitive data

#### Person or Entity Authentication (§ 164.312(d))

- ✅ **Strong Password Policy**: Enforced complexity requirements
- ✅ **Multi-Factor Authentication**: Authenticator app or passkey; required for members with administration or health-record permissions after `MFA_GRACE_DAYS`
- ✅ **Account Lockout**: Automatic lockout after failed attempts
- ✅ **Password History**: Prevents password reuse (12 previous passwords)

#### Transmission Security (§ 164.312(e)(1))

- ✅ **TLS 1.2+**: Encrypted data in transit (the bundled nginx accepts TLS 1.2 and 1.3)
- ✅ **Integrity Controls**: Hash verification for transmitted data
- **No end-to-end encryption.** The server decrypts what it stores, so data
  is protected in transit (TLS) and its sensitive fields at rest (AES-256), not
  end to end. The app footer said "End-to-end encrypted" until 2026-12-13; it
  now reads "Encrypted in transit · Sensitive fields encrypted at rest"

### HIPAA Security Rule - Administrative Safeguards

Organizations implementing The Logbook must also implement:

#### Required by Organization:

- [ ] **Security Management Process** - Risk analysis and management
- [ ] **Assigned Security Responsibility** - Designated security official
- [ ] **Workforce Security** - Authorization and supervision procedures
- [ ] **Information Access Management** - Access authorization policies
- [ ] **Security Awareness Training** - Staff training programs
- [ ] **Security Incident Procedures** - Response and reporting procedures
- [ ] **Contingency Plan** - Disaster recovery and backups
- [ ] **Evaluation** - Regular security assessments

### HIPAA Privacy Rule Considerations

#### Minimum Necessary Standard

The system supports:

- Role-based access control to limit PHI access
- Granular permissions for different user roles
- Audit trails showing who accessed what data

#### Individual Rights

The system supports:

- Data export capabilities for individual access requests
- Audit logs for accounting of disclosures
- Data amendment tracking

### Business Associate Agreements (BAAs)

If you use third-party services (cloud hosting, email, SMS), ensure you have BAAs in place:

- Cloud hosting providers (AWS, Azure, GCP)
- Email service providers
- SMS notification services
- Backup and storage services
- Analytics services (if processing PHI)

### Security Checklist (Aligned with HIPAA Requirements)

#### Initial Setup

- [ ] Change all default passwords
- [ ] Generate strong SECRET_KEY, ENCRYPTION_KEY, and ENCRYPTION_SALT
- [ ] Enable HTTPS/TLS in production
- [ ] Configure automatic session timeout
- [ ] Set up secure backup procedures
- [ ] Enable audit logging
- [ ] Configure email encryption (if sending PHI)
- [ ] Implement physical security for servers
- [ ] Create incident response plan
- [ ] Obtain BAAs from third-party services

#### Ongoing Compliance

- [ ] Conduct regular risk assessments (annually minimum)
- [ ] Perform security audits (annually minimum)
- [ ] Review and update access controls (quarterly)
- [ ] Train staff on HIPAA requirements (annually)
- [ ] Test disaster recovery plan (semi-annually)
- [ ] Review audit logs (weekly/monthly)
- [ ] Update software and dependencies (monthly)
- [ ] Verify backup integrity (monthly)
- [ ] Review user access lists (quarterly)
- [ ] Document all security incidents

---

## Section 508 Accessibility

### Overview

The Logbook is designed to meet Section 508 accessibility standards, ensuring usability for individuals with disabilities.

### WCAG 2.1 Level AA Compliance

The platform implements:

#### Perceivable

- ✅ **Text Alternatives**: All images have alt text
- ✅ **Captions**: Video/audio content includes captions
- ✅ **Adaptable**: Content can be presented in different ways
- ✅ **Distinguishable**: Text has sufficient contrast ratios (4.5:1 minimum)

#### Operable

- ✅ **Keyboard Accessible**: All functionality via keyboard
- ✅ **Enough Time**: Adjustable time limits for interactions
- ✅ **Seizure Prevention**: No content that flashes more than 3 times per second
- ✅ **Navigable**: Multiple ways to find content, clear navigation

#### Understandable

- ✅ **Readable**: Clear language, definitions for jargon
- ✅ **Predictable**: Consistent navigation and behavior
- ✅ **Input Assistance**: Error identification and suggestions

#### Robust

- ✅ **Compatible**: Works with assistive technologies
- ✅ **Valid HTML**: Proper semantic markup
- ✅ **ARIA Labels**: Screen reader support

### Accessibility Testing

Regular testing should include:

- Keyboard-only navigation testing
- Screen reader testing (NVDA, JAWS, VoiceOver)
- Color contrast verification
- Browser zoom testing (200% minimum)
- Mobile accessibility testing

### Accessibility Features

- Skip to main content links
- Proper heading hierarchy (H1, H2, H3, etc.)
- Form labels and fieldset legends
- Focus indicators for all interactive elements
- Meaningful link text (no "click here")
- Error messages that are clear and specific
- Alternative text for all informative images
- High contrast mode support
- Text resize support (up to 200%)

---

## Password Security

### Password Requirements

**Minimum Standards (configurable in .env):**

- Minimum length: 12 characters (NIST SP 800-63B recommendation)
- At least one uppercase letter
- At least one lowercase letter
- At least one number
- At least one special character
- Not a common password

### Password Storage

- **Hashing Algorithm**: Argon2id
- **Salt**: Automatically generated unique salt per password
- **Work Factor**: 3 iterations, 64 MB of memory, 4 threads
- **No Plain Text**: Passwords are NEVER stored in plain text
- **No Passwords in Logs**: Temporary passwords are never written to application logs
- **Onboarding Encryption**: Email passwords and API keys entered during onboarding are encrypted (AES-256-GCM) before database storage

### Password Policies

- **History**: Last 12 passwords remembered
- **Age**: Maximum 90 days between changes (configurable)
- **Complexity**: Enforced on client and server side
- **Lockout**: 5 consecutive failed attempts (`MAX_LOGIN_ATTEMPTS`) lock the account for 15 minutes (`ACCOUNT_LOCKOUT_DURATION_MINUTES`). The sign-in screen keeps showing the generic "Incorrect username or password" unless `ACCOUNT_LOCKOUT_REVEAL` is enabled, so it never confirms an account exists
- **Reset**: Secure password reset with time-limited tokens

### Best Practices for Users

1. Use a password manager
2. Enable multi-factor authentication
3. Never share passwords
4. Use unique passwords for each system
5. Change passwords if compromise suspected

---

## Data Encryption

### Encryption at Rest

**Algorithm**: AES-256-GCM (authenticated encryption — confidentiality plus an integrity tag, fresh random 96-bit nonce per value). Data written before the AES-256-GCM migration used Fernet (AES-128-CBC + HMAC-SHA256) and remains readable; `backend/scripts/reencrypt_to_aesgcm.py` (dry-run by default) re-encrypts it to AES-256-GCM — see the operator runbook `docs/AES256_GCM_BACKFILL_RUNBOOK.md`.

**What is Encrypted:**

- Medical-screening PHI (`screening_records`: provider, result summary, structured results, notes)
- Officer evaluation narrative on shift completion reports
- MFA secrets and recovery codes, applicant status tokens
- Integration, external-training-provider, email, file-storage and OAuth secrets
- Every uploaded file stored under the uploads root (per-file AES-256-GCM key)

Passwords are not encrypted but hashed (Argon2id). Other member data — names,
contact details, dates of birth — is protected by access control, not field
encryption. The full list is in
[Encryption → What Is Encrypted](Security-Encryption#what-is-encrypted).

**Key Management:**

- Encryption keys stored in environment variables
- Never committed to version control (`.env` files are in `.gitignore`)
- Rotated by following [KEY_ROTATION.md](https://github.com/thegspiro/the-logbook/blob/main/docs/KEY_ROTATION.md); changing the key without that procedure makes stored data unreadable
- Consider using a key management service (AWS KMS, Azure Key Vault, HashiCorp Vault)

**Onboarding Session Encryption:**

- Email configuration (SMTP passwords, OAuth secrets) encrypted before storage
- File storage configuration (AWS keys, Azure keys) encrypted before storage
- Only platform type identifiers are stored in plain text
- Encrypted data uses the same AES-256-GCM cipher as field-level encryption

### Encryption in Transit

**TLS** for all network communications (the bundled nginx accepts TLS 1.2 and 1.3):

- HTTPS for web traffic
- TLS for database and Redis connections (`DB_SSL` / `REDIS_SSL`). In
  production and staging, startup refuses to boot with either off unless
  `SECURITY_REQUIRE_TLS=false` records the accepted risk, and refuses to boot
  with either on but no CA (`DB_SSL_CA` / `REDIS_SSL_CA`, so the server
  certificate would go unverified) unless `SECURITY_ALLOW_UNVERIFIED_TLS=true`
- Encrypted email (STARTTLS)
- VPN for admin access to servers

---

## Audit Logging

### Tamper-Proof Logging System

The Logbook implements a blockchain-inspired **keyed** hash chain for audit logs:

```
Log Entry 1: Hash = HMAC-SHA256(key, Data1 + "0000...")
Log Entry 2: Hash = HMAC-SHA256(key, Data2 + Hash1)
Log Entry 3: Hash = HMAC-SHA256(key, Data3 + Hash2)
```

The chain is keyed with the audit signing key (`AUDIT_LOG_SIGNING_KEY`, falling back to `SECRET_KEY`), so forging it requires the key, not merely database write access. Pre-upgrade rows verify under the legacy unkeyed SHA-256 scheme. The `rehash_chain` recovery op is break-glass (gated by `AUDIT_ALLOW_CHAIN_REHASH`), repairs only legacy rows, and fails closed on a keyed-row mismatch. A change to a historical row is therefore detected.

### What is Logged

#### Authentication Events

- Sign-in (success and failure), including OAuth
- Sign-out
- Password resets, and self-service password changes (success and failure)
- MFA enable/disable
- Account lockouts and unlocks

#### Data Access

- PHI access (view, edit, delete)
- Document downloads
- Report generation
- Export operations
- Search queries (if sensitive)

#### Administrative Actions

- User creation/modification/deletion
- Role changes
- Permission modifications
- System configuration changes
- Module enable/disable

#### Security Events

- Failed authorization attempts
- Rate limit violations
- Suspicious activity
- Security setting changes

### Log Retention

- **Minimum**: 7 years (exceeds HIPAA 6-year minimum)
- **Format**: Immutable, tamper-evident
- **Storage**: Hash-chained in the database; rows past retention are exported to `AUDIT_ARCHIVE_DIR` (owner-only file permissions) before purge
- **Backup**: Included in disaster recovery
- **Access**: Restricted to authorized personnel

### Log Monitoring

Alerts are raised automatically for:

- Repeated failed sign-ins, by address and by account
- Large data exports, one at a time or over 24 hours
- A session whose address changes within five minutes
- Blocked permission escalation attempts
- Request patterns that look like an injection attack
- A failed audit-log integrity check

---

## Authentication & Authorization

### Authentication Methods

1. **Username/Password**
   - Argon2id hashed passwords
   - Complexity requirements enforced
   - Account lockout after failed attempts

2. **Multi-Factor Authentication (MFA)**
   - A passkey, or TOTP (Time-based One-Time Password) via any authenticator app
   - QR code (`otpauth://`) enrollment, confirmed with a 6-digit code
   - One-time recovery codes (shown once, stored hashed)
   - Login challenge: MFA-enabled accounts receive a short-lived `mfa_token`
     and must complete `POST /auth/mfa/login` before session cookies are issued
   - Self-enrollment from My Account → Security; admins can require MFA org-wide
     (Settings → Authentication), enforced server-side in `get_current_user`
   - Secret and recovery codes encrypted at rest

3. **OAuth 2.0 / SSO (OIDC)**
   - Microsoft Azure AD
   - Google Workspace
   - Authentik (self-hosted OpenID Connect)
   - SAML and LDAP/Active Directory are **not currently implemented**
     (planned; the `LDAP_*` settings in `.env.example.full` are inert
     placeholders until then)

### Session Management

- **Token Type**: JWT (JSON Web Tokens)
- **Access Token Lifetime**: 30 minutes by default (`ACCESS_TOKEN_EXPIRE_MINUTES`; the refresh flow renews it silently)
- **Refresh Token Lifetime**: 7 days by default (`REFRESH_TOKEN_EXPIRE_DAYS`)
- **Automatic Logout**: 15 minutes inactivity (configurable, aligned with HIPAA recommendation)
- **Session Revocation**: Manual logout or admin revoke; a password change signs the member out of every session
- **Stored Tokens**: The server keeps only SHA-256 digests of each session's access and refresh tokens, and backups leave session rows out — see [Authentication → Session Management](Security-Authentication#session-management)

### Role-Based Access Control (RBAC)

#### Default Positions

37 system positions are seeded (`DEFAULT_POSITIONS` in
`backend/app/core/permissions.py`; an EMS-only department gets fewer) —
command ranks (Chief through
Lieutenant), operational ranks (Engineer / Driver Operator, Firefighter, EMT),
administrative officers (President, Secretary, Treasurer, Board of Directors,
IT Manager and others), functional coordinators (Training Officer,
Quartermaster, Membership Coordinator, Safety Officer, Scheduling Officer and
others), four committees, and **Member**, the baseline every member holds. Departments can
edit them and add their own.

#### Permission Granularity

Permissions are dot-notation strings, `module.action`, with module-level
(`module.*`) and global (`*`) wildcards. Examples:

- `apparatus.view`
- `members.manage`
- `settings.manage`
- `audit.view`
- `audit.export`

---

## Public Form Security

### Overview

The Logbook supports public-facing forms that can be accessed without authentication via unique URL slugs (`/f/:slug`). These forms require additional security measures since they are exposed to the public internet.

### Protection Layers

#### Input Sanitization

- Submitted values are stored as typed and escaped where they are shown: React escapes on screen, emails escape in their templates, and CSV exports go through `SafeCsvWriter`
- Null bytes are stripped from all input
- Per-field length limits enforced (5,000 chars for text, 50,000 for textarea, 254 for email)
- Submitter name and email are independently sanitized

#### Type-Specific Validation

- **Email fields**: Format validation + header injection prevention (rejects newlines/carriage returns)
- **Phone fields**: Character whitelist (digits, +, -, parentheses, spaces only)
- **Number fields**: Range validation against configured min/max values
- **Select/Radio/Checkbox fields**: Values validated against the form's allowed options (prevents arbitrary value injection)
- **Regex patterns**: Optional custom validation patterns per field, matched against the whole answer. The match has no time limit and runs on the request's event loop, so an admin-written pattern with nested repetition (`(a+)+$`) lets one public submission stall every request on that worker; the submit rate limit does not help, since the cost is inside one request. Raised to MED on 2026-12-04; owner decision 2026-12-16, not yet built: run each match off the event loop with a time limit, refusing the answer with "we couldn't check this answer" on timeout (FORM2-37 in `docs/KNOWN_LIMITATIONS.md`)

#### Rate Limiting

- **Form views**: 60 requests per minute per IP (5-minute lockout)
- **Form submissions**: 10 requests per minute per IP (10-minute lockout)
- Enforced through Redis, lockouts included _(2026-12-06, #5009)_; the in-memory limiter is the fallback when Redis is down

#### Bot Detection

- **Honeypot field**: A hidden `website` field is included in public forms
- Real users never see or fill this field (positioned off-screen, `aria-hidden`, `tabIndex=-1`)
- Bots that auto-fill all fields will populate it, triggering silent rejection
- Rejected submissions receive a fake success response to avoid tipping off the bot
- The fake reply matches a real one _(2026-12-05, PP8-3)_: it names the form and uses
  the same message a person would get, including a recruitment pause's "kept on file"
  wording, and a closed recruitment pause refuses the bot with the same `409` as a person.
  Before, the generic `form_name="Form"` reply let a bot's author tell which field was the trap

#### Slug Validation

- Form slugs are validated against a strict regex pattern (`^[a-f0-9]{12}$`)
- Invalid slugs are rejected with a 404 before any database query executes
- Prevents path traversal, SQL injection, and other injection attacks via the URL

#### Frontend Defense-in-Depth

- All server-provided text (form names, descriptions, field labels, help text) is sanitized through DOMPurify before display
- DOMPurify strips all HTML tags and attributes, complementing React's built-in JSX escaping
- Public form page uses a separate React component with no access to authenticated application state

#### Data Isolation

- Public form submissions are marked with `is_public_submission = true`
- IP address and user agent are captured for audit purposes
- `member_lookup` field types are excluded from public form display
- Internal field IDs (UUIDs) are exposed but contain no sensitive information

---

## Guest Event Check-In Security

### Overview

`Event.allow_guest_check_in` opts a single event into a **second, unauthenticated
write path**: `POST /api/public/v1/display/{display_code}/events/{event_id}/guest-check-in`,
reached by scanning a guest QR code on a room display. It exists so a visitor at a
volunteer interest night can record their own attendance without an account.

**It is off by default, and opt-in per event, precisely because turning it on
exposes a write path to anyone who can reach that QR code.** It belongs on
outreach events and must stay off for business meetings and training sessions,
whose attendance drives records that only apply to members.

### Protection Layers

#### Tenant Resolution — the important one

- The organization is resolved from the **room's display code**, never from
  anything in the request body. An anonymous caller cannot name the organization
  it writes to.
- The event must actually be **held in that room**, so a valid display code
  cannot be used to sign people in to an event elsewhere.
- The event must have `allow_guest_check_in` set. Anything else is a `404`.

#### Rate Limiting

- Per-IP limiting on both the read and the write, reusing the display endpoint's
  existing limiter.
- **Per-event daily ceiling** — `GUEST_CHECK_IN_DAILY_LIMIT`, default `300`, `0`
  disables it. Per-IP limiting alone cannot stop a distributed flood, and each
  sign-in can create a pipeline record, which is a far more expensive side effect
  than a page view. Exceeded → `429`.

#### Bot Detection

- Hidden `hp_website` honeypot field, named to look attractive to a form-filler.
- A populated honeypot is answered with a **plausible `201` success** and nothing
  is written — the same pattern the public forms endpoint uses. A bot that
  receives a rejection learns which field to stop filling; one that receives a
  confirmation has no signal to adapt to.

#### Input Constraints

- `first_name` / `last_name`: 1–100 chars, trimmed, blank-after-trim rejected.
- `email`: validated `EmailStr`, normalized to lowercase before matching.
- `phone` ≤ 50, `organization_name` ≤ 255, `interest_reason` ≤ 2000.
- Nothing richer is accepted. A walk-in is asked for the minimum needed to follow
  up, not for a membership application.

#### Timing

- Guests are held to the organizer's configured check-in window **minus the
  early-arrival grace members get**. A member checking in early is identifiable
  and correctable; an anonymous early write is neither, so the gate stays shut
  until the window the organizer actually chose. Outside the window → `400`.

#### Information Disclosure

- The `GET` companion exposes only what a visitor standing in the room can
  already see: event name, type, start/end, room, department name, and whether
  sign-in is open. **The event description is withheld**, matching the kiosk
  display.
- The department timezone is returned so an unauthenticated tablet renders local
  times rather than falling back to the device's zone.

#### Failure Containment

- Pipeline creation failures are **logged and swallowed** — they never cost a
  guest their attendance, and they never surface an internal error to an
  anonymous caller.
- `event_external_attendees.prospect_id` is `ON DELETE SET NULL`, so purging a
  prospect (retention, withdrawal) never destroys the record of who was in the
  room.

### QR Code Access

Public forms support QR code generation for physical distribution:

- QR codes encode the full public URL including the form slug
- Downloadable as PNG or SVG for printing
- Error correction level "H" (high) for reliability when scanned from printed materials
- Designed for placement in physical locations (inventory rooms, station entrances, etc.)

---

## Election & Voting Security

### Double-Voting Prevention

The election system uses database-level constraints to prevent double-voting:

- **Unique vote hash**: Every live vote stores a hash of the election, voter and position (`vote_dedup_hash`) in a column with a unique constraint, so two simultaneous ballots cannot both be recorded
- **IntegrityError Handling**: `cast_vote()` catches constraint violations and returns a user-friendly error message instead of a 500 error
- **Anonymous Voting**: Votes are linked to users via HMAC-SHA256 hashed identifiers, preventing direct association between votes and voters while still enforcing uniqueness

### Election Results Timing

- Vote counts are revealed once the election is closed, whether on schedule or early, unless the election was set to show results immediately
- During active elections, only aggregate ballot statistics (turnout, total votes cast) are visible
- Prevents premature result leaks that could influence remaining voters

### Authentication & Token Security

- **Token Storage**: Auth tokens live in **httpOnly cookies** set by the backend and are never readable by JavaScript. Only a non-sensitive `has_session` flag is kept in localStorage, to decide whether a page refresh should attempt to restore the session. CSRF is handled by double-submit (`csrf_token` cookie echoed as an `X-CSRF-Token` header on state-changing requests)
- **Onboarding session storage**: The onboarding identifier is kept in **`sessionStorage`** (`onboarding_session_id`), not localStorage. It is a bearer credential — sent as `X-Session-ID`, it authorizes the setup mutations that create the organization, its stations and apparatus, the IT team, and the first System Owner — so it must not survive a browser restart or be readable from unrelated tabs on a shared or station-kiosk machine. Identifiers written by older clients are deleted on load and on clear. Its CSRF companion (`onboarding_csrf_token`) is a `SameSite=Strict` cookie, and the server-side session carries a 30-minute sliding expiry. The wizard's non-sensitive answers (`onboarding-storage`) remain in localStorage by design, which is why a restarted browser can repaint the form while the session behind it is gone — see [`docs/ONBOARDING_FLOW.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/ONBOARDING_FLOW.md)
- **Concurrent Refresh Protection**: Multiple simultaneous 401 responses share a single token refresh promise — prevents replay detection from invalidating the session
- **Account Lockout**: Failed login counter persists correctly via explicit database commit (not rolled back by HTTPException)
- **Session Revocation**: Logout properly invalidates the server-side session record

For a comprehensive security review of this module, see
[`docs/module-audit/elections.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/module-audit/elections.md).

---

## Error Handling & Information Disclosure Prevention

### API Error Responses

All API endpoints follow a strict policy of **never exposing internal details** in error responses:

- **500 errors**: Return generic messages (e.g., `"Please check the server logs for details."`) instead of raw exception strings that could reveal database queries, file paths, or system configuration
- **Validation errors (400/422)**: Return controlled validation messages from the application's business logic, not raw framework errors
- **Health endpoint**: Reports service status (`"connected"`, `"disconnected"`, `"error"`) without including raw error messages from database or Redis connection failures

### Logging Security

- **No passwords in logs**: Temporary passwords are never logged. User creation only logs that a welcome email was requested.
- **Uniform authentication failures**: Login failure logs do not distinguish between "user not found", "invalid password", or "no password set", preventing username enumeration via log analysis. All failures log as `"Authentication failed for login attempt"`.
- **Account lockout events**: These are the exception — they include the username because they are security incidents that require investigation.
- **Request body sanitization**: The security monitoring middleware reads request bodies for threat detection, but sensitive fields are not persisted to logs.

### Frontend Security

- **Production console logging**: Error details (error context, user information) are only logged to the browser console in development mode. Production builds log only the step name and error message.
- **VITE\_\* variable safety**: Only non-secret values (API URLs, feature flags) are exposed via Vite environment variables. Secrets must never use the `VITE_` prefix.

### Environment & Configuration

- **`.env` files excluded from git**: `.gitignore` includes `.env`, `.env.local`, and `.env.*.local` to prevent accidental secret commits
- **`.env.example` files**: Contain only placeholder text (`CHANGE_ME_GENERATE_WITH_STEP_2_ABOVE`), never real secrets
- **Security key validation**: Startup checks flag any `SECRET_KEY` or `ENCRYPTION_KEY` containing `"INSECURE_DEFAULT"` as a critical issue

---

## Privacy & Data Subject Rights

Aligned with ISO/IEC 27701 and the HIPAA right of access. See
[docs/COMPLIANCE.md](https://github.com/thegspiro/the-logbook/blob/main/docs/COMPLIANCE.md) for the full control inventory.

### Personal data export (portability)

Members download everything the system holds about them from
**My Account → Security → Your Data** (`GET /users/me/data-export`): profile and
emergency contacts, training and certifications, attendance, admin hours,
leaves, medical screening records, skill tests, dues, equipment custody,
consents, and evaluations written about them. The export is self-scoped by
construction — there is no route to another member's data — rate limited to
3/hour, and audited. Credentials, MFA secrets, and unguessable tokens are
never exported; audit history is summarized rather than dumped.

### Anonymization (right to erasure)

`POST /users/{id}/anonymize` (requires `members.manage`, refused for active
members and for self) irreversibly scrubs a departed member's identity while
preserving the operational history a department must keep:

| Scrubbed                                                                                                           | Retained                                                               |
| ------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------- |
| Names, username, email (replaced with per-member tokens), phone, address, date of birth, photo, emergency contacts | Training completions, certifications, attendance counts, service hours |
| Credentials, MFA secrets, OAuth linkage, calendar/reset tokens; sessions and password history deleted              | Property custody and departure clearance records                       |
| Medical screening content (results, notes, provider)                                                               | Screening status and dates, as compliance proof                        |
| Free-text reasons on leaves, waivers, time-off, meeting waivers; RSVP dietary/accessibility notes                  | Leave types and date ranges (compliance denominators)                  |
| Body measurements; the applicant-era prospect record, its interview notes and uploaded documents                   | Dues and financial records                                             |

**Never touched:** audit logs (append-only and hash-chained — rewriting them
is tampering; the anonymization event itself records only the user id, never
the name) and election records (ballot integrity signatures).

Since 2026-11-23 anonymisation (and a permanent delete) also redacts the
member's separation letters, deletes their personal Member Files folder,
writes `Former member` where they are stored as an instructor, and keeps
excused meetings excused. The full list is in
[Privacy → Anonymization](Security-Privacy).

### Consent

Optional processing is consent-gated: photo use, public roster listing, and
SMS notifications (TCPA requires express consent for text messaging). Members
manage these at **My Account → Privacy → Privacy Choices**. Current state lives
in `user_consents`; every change is written to the tamper-evident audit log as
`consent_updated`, which serves as the immutable consent ledger. **A member who
was never asked is treated exactly like one who refused** — consumers of a
consent must fail closed.

---

## Records Retention

Retention is configurable per organization rather than hardcoded, because
statutory retention for fire-service records varies by state (ISO 15489).

- **Business records** — each managed record class (message history,
  notification logs, error logs, form submissions, guest check-ins, practice
  skills tests) has a safe default and a **minimum floor** that a typo cannot
  go below; the floor is re-applied at enforcement time so settings edited
  outside the API cannot bypass it. Read with
  `GET /organization/retention-policy`, set one class at a time with
  `PUT /organization/retention-policy/{record_class}` (audited), enforced
  daily. The full table is in
  [Privacy & Data Protection](Security-Privacy#records-retention).
- **Documents and meeting minutes are deliberately excluded** from automatic
  deletion. Destroying official records on a timer is a department decision
  belonging in its own retention schedule, executed by a human.
- **Audit records** — retained 7 years (`HIPAA_AUDIT_RETENTION_DAYS`).
  Expired rows are exported to signed archives before purging; the purge is
  checkpoint-aligned, refuses to run on a chain that fails verification, and
  records a keyed attestation so the surviving chain still verifies while
  unsanctioned deletions still fail. **Include `AUDIT_ARCHIVE_DIR` in your
  backups — after a purge it is the only copy of the oldest audit history.**
- **Platform telemetry** — blocked-access attempts (IP + user agent) age out
  per `RETENTION_BLOCKED_ATTEMPTS_DAYS` (default 365).

---

## Supply Chain Security

Continuous, and blocking where a fix exists (ISO/IEC 27001 A.8.8):

| Control               | Tool       | Behavior                                                            |
| --------------------- | ---------- | ------------------------------------------------------------------- |
| Python SAST           | Bandit     | **Blocking** at medium severity and above; full report uploaded     |
| Python dependencies   | pip-audit  | **Blocking**; documented deferrals only                             |
| Frontend dependencies | npm audit  | **Blocking at high severity**                                       |
| Cross-ecosystem sweep | Trivy      | **Blocking** on HIGH/CRITICAL with a fix available; weekly schedule |
| Secret scanning       | gitleaks   | Full history, weekly + per-PR                                       |
| Dependency updates    | Dependabot | Weekly PRs (pip, npm, actions, docker)                              |
| Bill of materials     | Syft       | SPDX SBOM published as a CI artifact each run                       |

---

## Vulnerability Reporting

### Discovering our contact (RFC 9116)

Every deployment serves a machine-readable disclosure pointer at
`/.well-known/security.txt`, listing the department's security contact, this
policy, and an expiry date. Departments set their own contact with
`SECURITY_TXT_CONTACT` (an email address or a reporting URL); unset, it points
researchers at the upstream project's GitHub security-advisory intake. This
follows ISO/IEC 29147 (vulnerability disclosure).

### Responsible Disclosure

We take security seriously. If you discover a security vulnerability:

1. **DO NOT** open a public GitHub issue
2. **DO NOT** discuss publicly before fix is deployed
3. Email security reports to the address in `/.well-known/security.txt`
   (default upstream: a GitHub security advisory)
4. Provide detailed information:
   - Description of vulnerability
   - Steps to reproduce
   - Potential impact
   - Suggested fix (if any)

### Response Timeline

- **Initial Response**: Within 48 hours
- **Severity Assessment**: Within 5 business days
- **Fix Development**: Based on severity
  - Critical: 24-72 hours
  - High: 1-2 weeks
  - Medium: 2-4 weeks
  - Low: Next regular release
- **Disclosure**: After fix is deployed

### Bug Bounty

Currently no formal bug bounty program, but we may offer:

- Public acknowledgment (if desired)
- Contribution credit
- Swag/merchandise

---

## Security Best Practices

### Deployment

#### Infrastructure Security

1. **Network Security**
   - Use firewalls (allow only necessary ports)
   - Implement VPN for administrative access
   - Use private networks for database access
   - Enable DDoS protection
   - Use Web Application Firewall (WAF)

2. **Server Hardening**
   - Keep OS and software updated
   - Disable unnecessary services
   - Use fail2ban or similar
   - Enable automated security updates
   - Regular vulnerability scanning

3. **Database Security**
   - Use strong database passwords
   - Limit database user permissions
   - Enable database encryption
   - Regular automated backups
   - Test backup restoration

4. **Application Security**
   - Change all default credentials
   - Use environment variables for secrets
   - Enable HTTPS only (redirect HTTP)
   - Implement rate limiting
   - Enable CORS properly

#### Monitoring & Logging

1. **System Monitoring**
   - CPU, memory, disk usage
   - Network traffic
   - Failed login attempts
   - Error rates
   - Response times

2. **Security Monitoring**
   - Intrusion detection (IDS/IPS)
   - File integrity monitoring
   - Log aggregation and analysis
   - Alert on suspicious activity

3. **Uptime Monitoring**
   - External monitoring service
   - Alert on downtime
   - Performance degradation alerts

### Regular Maintenance

#### Daily

- [ ] Review error logs
- [ ] Check system alerts
- [ ] Monitor active sessions

#### Weekly

- [ ] Review audit logs for anomalies
- [ ] Check backup status
- [ ] Review failed login attempts

#### Monthly

- [ ] Update dependencies
- [ ] Review user access lists
- [ ] Test backup restoration
- [ ] Security patch application
- [ ] Review rate limiting logs

#### Quarterly

- [ ] Full security audit
- [ ] Review and update access controls
- [ ] Disaster recovery testing
- [ ] Password rotation for service accounts
- [ ] Review third-party integrations

#### Annually

- [ ] Comprehensive penetration testing
- [ ] HIPAA risk assessment
- [ ] Staff security training
- [ ] Review and update policies
- [ ] Encryption key rotation
- [ ] Vendor security assessments

### Development Security

1. **Code Security**
   - Input validation on all user input
   - Output encoding to prevent XSS
   - Parameterized queries (prevent SQL injection)
   - CSRF tokens on state-changing operations
   - Secure file upload handling

2. **Dependency Management**
   - Regular dependency updates
   - Automated vulnerability scanning
   - Pin dependency versions
   - Review new dependencies carefully

3. **Code Review**
   - All code changes reviewed
   - Security-focused review checklist
   - Automated SAST (Static Analysis Security Testing)

---

## Incident Response

### Incident Classification

**Critical**: Data breach, system compromise, ransomware
**High**: Attempted breach, DDoS, major vulnerability
**Medium**: Failed attack attempts, policy violations
**Low**: Minor security incidents, suspicious activity

### Response Steps

#### 1. Detection & Analysis

- Identify the incident
- Determine scope and severity
- Collect evidence
- Document everything

#### 2. Containment

- Isolate affected systems
- Revoke compromised credentials
- Block malicious IPs
- Preserve evidence

#### 3. Eradication

- Remove malware/backdoors
- Patch vulnerabilities
- Reset compromised accounts
- Update security rules

#### 4. Recovery

- Restore from clean backups
- Monitor for re-infection
- Verify system integrity
- Gradual service restoration

#### 5. Post-Incident

- Document lessons learned
- Update security procedures
- Implement preventive measures
- Notify affected parties (if required)

### HIPAA Breach Notification

If PHI is breached, you may need to:

1. **Immediate** (within 60 days):
   - Notify affected individuals
   - Notify media (if >500 people affected)
   - Notify HHS (Department of Health and Human Services)

2. **Documentation**:
   - What happened
   - When it was discovered
   - What data was affected
   - How many individuals
   - What steps were taken
   - How to prevent future incidents

### Contact Information

Maintain a current list of:

- Incident response team members
- Legal counsel
- Public relations contact
- Insurance provider
- Law enforcement contact
- HHS Office for Civil Rights

---

## Security Certifications

Organizations may pursue:

- SOC 2 Type II
- ISO 27001
- HITRUST CSF
- PCI DSS (if processing payments)

## Security Resources

- [OWASP Top 10](https://owasp.org/www-project-top-ten/)
- [NIST Cybersecurity Framework](https://www.nist.gov/cyberframework)
- [HHS HIPAA Security Rule](https://www.hhs.gov/hipaa/for-professionals/security/)
- [CIS Controls](https://www.cisecurity.org/controls/)
- [SANS Security Resources](https://www.sans.org/security-resources/)

---

## Questions or Concerns?

For security questions or concerns:

- About one department's installation: the contact in its
  `/.well-known/security.txt`
- To report a vulnerability in The Logbook: a [GitHub security advisory](https://github.com/thegspiro/the-logbook/security/advisories/new)
- GitHub Discussions: https://github.com/thegspiro/the-logbook/discussions

**Remember**: Security is everyone's responsibility!
