# The Logbook - Troubleshooting Guide

## Overview

This is **the** troubleshooting guide for The Logbook — every module, plus deployment, build, migration and CI issues. It is the single source: there is nowhere else to add a troubleshooting entry, and nothing else to keep in sync with it.

> **Seven troubleshooting documents were consolidated into this one (2026-08-08).** `docs/troubleshooting/README.md`, a hand-edited `wiki/Troubleshooting.md`, and the four per-area wiki pages (`Troubleshooting-Containers`, `-Backend`, `-Frontend`, `-Database`) all covered overlapping ground and drifted apart — the digest and the wiki copy froze at 2026-03-12 while this file kept moving, and each held entries the others lacked. The per-area pages were never even in `setup-wiki.sh`'s publish list, so the wiki sidebar links to them were dead. Their diagnostics now live here as [Container & Docker](#container--docker-diagnostics), [Backend Service](#backend-service-diagnostics), [Frontend & Browser](#frontend--browser-diagnostics) and [Database](#database-diagnostics), and the wiki page is **generated** from this file at publish time, so none of it can drift again. Add new entries here.

Entries describe the app as it is now. An entry that only recorded a bug fixed in an earlier release is removed once no supported version has it; the pull request that fixed it keeps the story.

---

## Table of Contents

1. [Getting Started](#getting-started)
2. [Onboarding Issues](#onboarding-issues)
3. [Email & SMTP Configuration](#email--smtp-configuration)
4. [User Account Issues](#user-account-issues)
5. [Member Management Issues](#member-management-issues)
6. [Network & Connection Problems](#network--connection-problems)
7. [Image Upload Issues](#image-upload-issues)
8. [Database & Migration Issues](#database--migration-issues)
9. [Error Message Reference](#error-message-reference)
10. [Security & Session Management](#security--session-management)
11. [Documents Module](#documents-module)
12. [Meetings & Minutes Module](#meetings--minutes-module)
13. [Scheduling Module](#scheduling-module)
14. [Facilities Module](#facilities-module)
15. [Reports Module](#reports-module)
16. [Inventory Module & Property Return Reports](#inventory-module--property-return-reports)
17. [Training Module](#training-module)
18. [Notifications Module](#notifications-module)
19. [Skills Testing Module Issues](#skills-testing-module-issues)
20. [Public Outreach Request Pipeline Issues](#public-outreach-request-pipeline-issues)
21. [Admin Hours Module Issues](#admin-hours-module-issues)
22. [Scheduling Shift Pattern Issues](#scheduling-shift-pattern-issues)
23. [Backend Logging & Observability](#backend-logging--observability)
24. [Organization Settings Issues](#organization-settings-issues)
25. [Member ID Card Issues](#member-id-card-issues)
26. [Dynamic Import / Chunk Load Issues](#dynamic-import--chunk-load-issues)
27. [Platform Analytics Issues](#platform-analytics-issues)
28. [Brute-Force & Rate Limiting Issues](#brute-force--rate-limiting-issues)
29. [Navigation & Module Enablement Issues](#navigation--module-enablement-issues)
30. [Frontend Cache Refresh Issues](#frontend-cache-refresh-issues)
31. [Security Alert & Audit Issues](#security-alert--audit-issues)
32. [Accessibility & Theme Issues](#accessibility--theme-issues)
33. [Email Notification Templates Issues](#email-notification-templates-issues)
34. [Session & Login Resilience Issues](#session--login-resilience-issues)
35. [Training Registry & Import Issues](#training-registry--import-issues)
36. [MySQL Connection Resilience](#mysql-connection-resilience)
37. [Getting Help](#getting-help)
38. [Appendix: Common Scenarios](#appendix-common-scenarios)
39. [Prospective Members Module Issues](#prospective-members-module-issues)
40. [Elections Module Issues](#elections-module-issues)
41. [Meeting Minutes Module Issues](#meeting-minutes-module-issues)
42. [Documents Module Issues](#documents-module-issues)
43. [Events Module Issues](#events-module-issues)
44. [Locations & Kiosk Display](#locations--kiosk-display)
45. [Theme & Display Issues](#theme--display-issues)
46. [Dashboard Issues](#dashboard-issues)
47. [TypeScript Build Issues](#typescript-build-issues)
48. [Docker Compose Profile Issues](#docker-compose-profile-issues)
49. [Migration Issues on Unraid](#migration-issues-on-unraid)
50. [Database Migration Best Practices](#database-migration-best-practices)
51. [Startup Sequence Issues](#startup-sequence-issues)
52. [Mobile Member ID Scanner Issues](#mobile-member-id-scanner-issues)
53. [Forms Module — Integration & Builder Issues](#forms-module--integration--builder-issues)
54. [Pipeline Stage Reorder & New Stage Types](#pipeline-stage-reorder--new-stage-types)
55. [Member CSV Import Issues](#member-csv-import-issues)
56. [Inventory CSV Import Issues](#inventory-csv-import-issues)
57. [Docker Frontend Build Issues](#docker-frontend-build-issues)
58. [Form-to-Pipeline Integration Issues](#form-to-pipeline-integration-issues)
59. [Custom Event Categories Issues](#custom-event-categories-issues)
60. [Inventory Charges & Return Request Issues](#inventory-charges--return-request-issues)
61. [Barcode Label Printing Issues](#barcode-label-printing-issues)
62. [Training Recertification & Competency Issues](#training-recertification--competency-issues)
63. [Compliance Officer Dashboard Issues](#compliance-officer-dashboard-issues)
64. [Events Attendance Finalization Issues](#events-attendance-finalization-issues)
65. [Recurring Event Pattern Issues](#recurring-event-pattern-issues)
66. [Auth Cookie LAN HTTP Issues](#auth-cookie-lan-http-issues)
67. [Prospective Members Event Linking](#prospective-members-event-linking)
68. [Dues Payment & Waiver Issues](#dues-payment--waiver-issues)
69. [Complete Fresh Rebuild (Nuclear Option)](#complete-fresh-rebuild-nuclear-option)
70. [Expected Successful State](#expected-successful-state)
71. [Quick Diagnostic Checklist](#quick-diagnostic-checklist)
72. [Quick Commands Cheatsheet](#quick-commands-cheatsheet)
73. [Salesforce Sync](#salesforce-sync)
74. [Cloudflare Email Platform](#cloudflare-email-platform)
75. [Offline Queue & Pending Sync](#offline-queue--pending-sync)
76. [Training Attachments & Exports](#training-attachments--exports)
77. [Prospect Documents & the Coordinator Role Rename](#prospect-documents--the-coordinator-role-rename-2026-05-28)
78. [OAuth Sign-In Failures](#oauth-sign-in-failures-2026-05-29)
79. [Compliance Evaluation Period](#compliance-evaluation-period-2026-05-29)
80. [Login Blocked Until Configured](#login-blocked-until-configured-2026-06-25)
81. [Inventory Impact Planner](#inventory-impact-planner)
82. [Training Pipelines: Self-Service Limits & Alerts](#training-pipelines-self-service-limits--alerts-2026-07-14--2026-07-16)
83. [Shift Finalize Gates](#shift-finalize-gates-2026-07-16)
84. [Messaging Escalation & Acknowledgment](#messaging-escalation--acknowledgment-2026-07-17)
85. [Field Encryption Upgrade](#field-encryption-upgrade-2026-07-21--2026-08-01)
86. [Production Posture & Compose Overrides](#production-posture--compose-overrides-2026-07-27)
87. [Host Header & Reverse-Proxy Trust](#host-header--reverse-proxy-trust-2026-07-27)
88. [DB / Redis TLS Verification](#db--redis-tls-verification-2026-07-27--2026-08-01)
89. [MODULE\_\*\_ENABLED Flags Do Nothing](#module__enabled-flags-do-nothing-2026-07-27)
90. [Elections: Eligibility, Test Ballots & Runoffs](#elections-eligibility-test-ballots--runoffs-2026-07-28--2026-07-29)
91. [Audit Log Retention, Archival & Shipping](#audit-log-retention-archival--shipping-2026-07-30--2026-07-31)
92. [Privacy Rights: Export, Consent & Anonymization](#privacy-rights-export-consent--anonymization-2026-07-31)
93. [Approvals Require a Second Person](#approvals-require-a-second-person-2026-08-01)
94. [Last Administrator Lockout](#last-administrator-lockout-2026-08-01)
95. [Frontend Env Vars That Do Nothing](#frontend-env-vars-that-do-nothing-2026-08-01)
96. [Member PII Visibility](#member-pii-visibility-2026-08-04)
97. [Member Delete & Role Save Failures](#member-delete--role-save-failures-2026-08-07)
98. [Web Push Notifications](#web-push-notifications-2026-08-07)
99. [Pages Crashing to the Error Boundary](#pages-crashing-to-the-error-boundary-2026-08-07)
100. [Skills Testing: Attempts, Conflicts & Result Visibility](#skills-testing-attempts-conflicts--result-visibility-2026-08-08)
101. [Development Environment: Tests, Hooks & Node Version](#development-environment-tests-hooks--node-version-2026-08-08)
102. [Container & Docker Diagnostics](#container--docker-diagnostics)
103. [Backend Service Diagnostics](#backend-service-diagnostics)
104. [Frontend & Browser Diagnostics](#frontend--browser-diagnostics)
105. [Database Diagnostics](#database-diagnostics)
106. [SMTP Provider Compatibility](#smtp-provider-compatibility)
107. [Late September 2026 Fixes](#late-september-2026-fixes-2026-09-24--10-04)
108. [Still Stuck?](#still-stuck)

---

## Getting Started

### Quick Diagnostics

If you encounter an error, follow these steps:

1. **Read the error message carefully** - It says:
   - What went wrong
   - Why it happened
   - What to do next

2. **Check this guide** - Use Ctrl+F to search for keywords from the error

3. **Try the suggested fix** - Most messages name one

4. **Check your network** - Many issues are connectivity-related

5. **Clear browser cache** - Sometimes helps with persistent issues

### About the Commands in This Guide

Run them in the folder that holds `docker-compose.yml`. They use the service names
of the standard installation: `backend`, `frontend`, `mysql` and `redis`. The
containers themselves are named `intranet-backend`, `intranet-mysql` and so on
(`LOGBOOK_CONTAINER_PREFIX` changes the first word), and the database is
`intranet_db` unless `DB_NAME` says otherwise.

On Unraid the containers are `logbook-backend`, `logbook-db`, `logbook-redis` and
`logbook-frontend`. Use `docker exec <container>` in place of
`docker compose exec <service>` there.

---

## Onboarding Issues

### Organization Creation Failures

#### Error: "Organization type enum mismatch"

**Message**: `'fire_ems_combined' is not among the defined enum values`

**Cause**: Database enum values don't match application expectations (case mismatch)

**Fix**:

```bash
# Run the enum fix migration
cd backend
alembic upgrade head

# Restart the application
docker compose restart backend
```

---

### Username/Email Already Exists

#### Error: Username is already taken

**Message**: `"Username 'admin' is already taken. Try a different username like 'admin2' or 'admin_fcvfd'."`

**Causes**:

1. Someone else in your organization has this username
2. You previously created an account with this username

**Solutions**:

**Option 1: Use suggested variation**

```
Original: admin
Try: admin2, admin_fcvfd, admin_chief, john_admin
```

**Option 2: Check existing accounts**

1. Contact your organization administrator
2. Ask if username is from a deleted account
3. Administrator can verify in database

**Option 3: Use different username**

```
✅ Good usernames:
- firstname.lastname (john.smith)
- username + role (john_captain)
- username + badge (john_1234)
- firstname + org (john_fcvfd)
```

**Important**: A deleted member's username can be used again.

---

#### Error: Email is already registered

**Message**: `"Email 'user@example.com' is already registered. Use a different email address or contact your administrator if this is your account."`

**Causes**:

1. Email already in use by active account
2. You forgot you have an account
3. Trying to reuse email from deleted account

**Solutions**:

**If this IS your email:**

1. Try password reset (if login page available)
2. Contact administrator to verify account status
3. Check whether the account was deleted (its address can be used again)

**If you need to use different email:**

```
✅ Options:
- Work email: john@department.org
- Plus addressing: john+logbook@gmail.com
- Alternative: john.smith.fd@gmail.com
```

**Administrator Actions**:

```bash
# Check if email is from deleted user
SELECT username, email, deleted_at
FROM users
WHERE email = 'user@example.com';

# If deleted_at is NOT NULL, the email can be reused
# New user creation will now work
```

---

### Logo Upload Issues

See detailed guide: [`ERROR_MESSAGES_LOGO_UPLOAD.md`](./ERROR_MESSAGES_LOGO_UPLOAD.md)

#### Quick Reference:

| Issue                | Limit         | Solution                  |
| -------------------- | ------------- | ------------------------- |
| File too large       | 5MB max       | Compress or resize image  |
| Wrong format         | PNG/JPEG only | Convert from SVG/GIF/WebP |
| Dimensions too large | 4096x4096 max | Resize image              |
| Dimensions too small | 16x16 min     | Use larger image          |

**Common Tools**:

- Online: tinypng.com, compressor.io
- Desktop: GIMP, Paint.NET, Preview (Mac)
- Command line: `convert logo.png -resize 2048x2048 logo_small.png`

---

## Email & SMTP Configuration

### SMTP Authentication Failed

#### Error: Username and password not accepted

**Message**: `"SMTP authentication failed. Verify your username and password are correct. For Gmail or Outlook, you may need an app-specific password."`

**Causes**:

1. Wrong username or password
2. Need app-specific password (Gmail/Outlook)
3. Two-factor authentication enabled
4. Account locked or suspended

**Solutions by Provider**:

#### **Gmail**

1. **Enable 2FA** (required for app passwords)
   - Go to: myaccount.google.com/security
   - Enable 2-Step Verification

2. **Create App Password**
   - Go to: myaccount.google.com/apppasswords
   - Select "Mail" and "Other"
   - Name it "The Logbook"
   - Copy the 16-character password
   - Use this password instead of your regular password

3. **SMTP Settings**:
   ```
   Server: smtp.gmail.com
   Port: 587
   Encryption: STARTTLS
   Username: your-email@gmail.com
   Password: [16-char app password]
   ```

#### **Microsoft 365 / Outlook**

<!-- video: 03-admin-20-microsoft-365.mp4 -->

> **Video:** [Microsoft 365: Moving Off the App Password](https://www.youtube.com/watch?v=8DUIVb5DEoY)

<!-- /video -->

An App Password is Basic authentication, which Microsoft disables by default
for existing tenants at the end of December 2026 and does not offer to tenants
created after that. For a Microsoft 365 organization, choose **App registration
(OAuth)** under Organization Settings → Email instead. It takes the directory (tenant) ID,
the application (client) ID and a client secret from an Entra ID app
registration that has the `SMTP.SendAsApp` application permission with admin
consent. An Exchange administrator registers that application's service
principal in Exchange Online PowerShell and grants it `SendAs` on the mailbox.
If **Test Connection** says that Entra ID issued a token but Exchange Online
refused it, the registration is fine: the `SendAs` grant, or SMTP AUTH for the
mailbox, is what is missing.

The App Password steps below still apply to a personal Outlook account and to
a tenant that keeps Basic authentication on:

1. **Enable 2FA** (if required)
   - Go to: account.microsoft.com/security
   - Security basics → Advanced security options
   - Turn on two-step verification

2. **Create App Password**
   - Same security page
   - App passwords → Create new
   - Use generated password

3. **SMTP Settings**:
   ```
   Server: smtp.office365.com
   Port: 587
   Encryption: STARTTLS
   Username: your-email@outlook.com
   Password: [app password]
   ```

#### **Any other provider (SMTP)**

Gmail, Microsoft 365 and Cloudflare have their own tiles because they need
credentials of their own shape. **Every other provider goes under the SMTP
platform**, including the ones that issue app passwords of their own — that
tile is not only for a mail server you run yourself.

The settings screen (and the onboarding email step) has a **"Fill in settings
for a known provider"** picker that enters the host, port and encryption for
the providers below. You supply the username and the credential.

| Provider    | Host                                 | Port | Encryption | Username                  | Credential                                 |
| ----------- | ------------------------------------ | ---- | ---------- | ------------------------- | ------------------------------------------ |
| Yahoo Mail  | `smtp.mail.yahoo.com`                | 465  | SSL        | Full Yahoo address        | App password (Yahoo Account Security)      |
| iCloud Mail | `smtp.mail.me.com`                   | 587  | STARTTLS   | iCloud address            | App-specific password (appleid.apple.com)  |
| Zoho Mail   | `smtp.zoho.com` (EU: `smtp.zoho.eu`) | 587  | STARTTLS   | Full Zoho address         | Application-specific password if 2FA is on |
| Fastmail    | `smtp.fastmail.com`                  | 465  | SSL        | Full Fastmail address     | App password with SMTP access              |
| AOL Mail    | `smtp.aol.com`                       | 465  | SSL        | Full AOL address          | App password (AOL Account Security)        |
| GMX         | `mail.gmx.com`                       | 587  | STARTTLS   | Full GMX address          | Account password, POP3/IMAP enabled first  |
| SendGrid    | `smtp.sendgrid.net`                  | 587  | STARTTLS   | The literal word `apikey` | Your API key                               |
| Amazon SES  | `email-smtp.<region>.amazonaws.com`  | 587  | STARTTLS   | SES SMTP username         | SES SMTP password (not an AWS secret key)  |
| Mailgun     | `smtp.mailgun.org`                   | 587  | STARTTLS   | `postmaster@your-domain`  | Domain SMTP password                       |
| Postmark    | `smtp.postmarkapp.com`               | 587  | STARTTLS   | Server API token          | The same server API token                  |
| Brevo       | `smtp-relay.brevo.com`               | 587  | STARTTLS   | Brevo login address       | SMTP key (Brevo → SMTP & API)              |
| Mailjet     | `in-v3.mailjet.com`                  | 587  | STARTTLS   | API key                   | Secret key                                 |

**Proton Mail Bridge is not supported.** Bridge serves a self-signed
certificate on `127.0.0.1:1025`, and the sender verifies certificates on every
STARTTLS connection, so the handshake always fails. There is no per-connection
trust setting to opt out of that, and verification is not relaxed globally.

**The most common failure is using the account password.** Yahoo, iCloud, Zoho,
Fastmail and AOL all refuse an ordinary password over SMTP once two-factor
sign-in is enabled, and answer with `535 Authentication failed` — which reads
like a typo rather than a policy. Generate an app password in the provider's
own security settings.

For a provider not listed, or your own mail server, ask the provider for:

```
- SMTP server address
- Port (usually 587 for STARTTLS, 465 for SSL)
- Whether TLS/SSL is required
- Whether the account needs an app password rather than its own password
```

**"Not configured" is not a platform.** It records that email has not been set
up. Leaving email switched on with that selected is refused on save, because an
enabled configuration with no platform has no server to send through — and it
suppresses any deployment-wide `SMTP_*` settings that were working.

A server that accepts unauthenticated submission (an internal relay, say) is a
complete configuration: leave the username blank. A username with no password
is not, and both the connection test and the save refuse it rather than
reporting a reachable server as a success.

---

### Connection Refused / Cannot Connect

#### Error: Cannot connect to mail server

**Message**: `"Cannot connect to mail server at smtp.gmail.com:587. Verify the server address and port are correct."`

**Diagnostic Steps**:

**1. Test connectivity**

```bash
# Test if port is reachable
telnet smtp.gmail.com 587

# Or using netcat
nc -zv smtp.gmail.com 587

# Expected: Connection succeeded
```

**2. Check firewall**

```bash
# Check if SMTP ports are blocked
sudo iptables -L -n | grep -E "587|465|25"

# Common ports:
# 587 - STARTTLS (most common)
# 465 - SSL/TLS
# 25 - Unencrypted (often blocked)
```

**3. Verify DNS**

```bash
# Ensure hostname resolves
nslookup smtp.gmail.com

# Should return IP addresses
```

**Common Fixes**:

**Corporate/Firewall Block**:

- Contact IT department
- Request outbound SMTP access
- Ports needed: 587 (primary), 465 (backup)

**Docker Network Issues**:

```bash
# Check container can reach internet
docker compose exec backend ping -c 3 8.8.8.8

# Check DNS resolution
docker compose exec backend nslookup smtp.gmail.com
```

**Wrong Port**:

| Port | Encryption | When to Use                         |
| ---- | ---------- | ----------------------------------- |
| 587  | STARTTLS   | **Recommended** - Modern standard   |
| 465  | SSL/TLS    | Alternative if 587 blocked          |
| 25   | None       | **Avoid** - Often blocked, insecure |

---

### SSL/TLS Errors

#### Error: SSL version or cipher mismatch

**Message**: `"SSL/TLS version mismatch. Try changing the encryption method: Use STARTTLS for port 587, or SSL/TLS for port 465."`

**Cause**: Port and encryption method don't match

**Solution**: Match port to encryption

| If using Port | Use Encryption | Setting                           |
| ------------- | -------------- | --------------------------------- |
| 587           | STARTTLS       | `use_tls: true`, `use_ssl: false` |
| 465           | SSL/TLS        | `use_ssl: true`, `use_tls: false` |

**Configuration Examples**:

**Correct (Port 587 + STARTTLS)**:

```yaml
smtp_host: smtp.gmail.com
smtp_port: 587
use_tls: true
use_ssl: false
```

**Correct (Port 465 + SSL)**:

```yaml
smtp_host: smtp.gmail.com
smtp_port: 465
use_ssl: true
use_tls: false
```

**Wrong (mismatched)**:

```yaml
# ❌ This will fail
smtp_port: 587
use_ssl: true # Wrong! Port 587 needs TLS, not SSL
```

### Links in Emails Point to localhost or Will Not Open

**Symptom**: Emails arrive, but the password reset, ballot, approval or
reminder link opens `http://localhost:3000/...` (or another address members
cannot reach). The send itself reports success.

**Cause**: Every emailed link is built from the server's `FRONTEND_URL` setting,
never from the address the request arrived on. The shipped default is
`http://localhost:3000`. Installs made before 2026-09-24 never had it set by
either installer; `unraid-setup.sh` now writes the HTTPS address it asks for,
and `install.sh` and `universal-install.sh` require one (`--public-url`).

**Check**: Since 2026-09-25 a production backend refuses to start in this
state unless `ALLOWED_ORIGINS` names a public address, which is then used
instead. `python -m app.preflight` lists it under "BLOCKING". Staging and
development do not block; with `EMAIL_ENABLED=true` they report it as a
warning:

```
CRITICAL: FRONTEND_URL is 'http://localhost:3000', which points at this machine. ...
```

An administrator can also check the address from the app: **Organization Settings → Email**
shows the _Email link address_ in use and where it came from. A System Owner can
change it there too, to any address the server already accepts traffic on. That
takes effect without a restart and takes priority over `FRONTEND_URL`.

**Solution**:

1. Set `FRONTEND_URL` in `.env` to the address members use, e.g.
   `FRONTEND_URL=https://logbook.yourdept.org`.
2. Confirm it reaches the container: `docker compose config | grep FRONTEND_URL`.
   If nothing prints, add `FRONTEND_URL: ${FRONTEND_URL}` to the backend
   service's `environment:` block — a hand-maintained compose file (including
   Unraid Compose Manager) does not pick up variables it does not list.
3. Restart the backend. See
   [UPGRADING.md](UPGRADING.md#frontend_url-must-be-a-public-address-2026-09-25)
   if a production backend will not start with this message.
4. Links already sent keep the old address. Re-send what is still needed —
   members request a new password reset, the secretary re-sends ballots.

### An Officer Stopped Receiving Low-Stock or Other Duty Emails After Upgrading

**Cause**: Since 2026-09-28 every member email is either always sent or
optional, and officer duty emails (Quartermaster duties, Event officer duties,
Scheduling officer duties, Training officer duties, Election administration,
Membership and store administration) are optional. An officer who has
**Email Notifications** switched off, or has turned off that duty under **My
Account → Notifications → Emails you can turn off**, no longer receives them.
Before the upgrade most of these senders ignored the switch. Since
2026-10-29 quartermaster alerts (low stock, shelf audit, retirement, expiring
supplies, automatic reorder requests) and membership and store administration
notices also leave a bell notice, so an officer who turned the email off still
sees them in the app. Failed equipment checks always did.

**Solutions**:

1. Ask the officer to switch the email back on under **My Account →
   Notifications**.
2. Or make it required for everyone: **Administration → Forms & Comms → Member
   Emails & Texts**, then **Require for every member** on that email's card
   (`settings.manage` or `organization.update_settings`). A required email
   reaches every member whatever their own switches say.

### Links and the Logo in Emails Work at the Station but Not From Home

**Symptom**: Emailed links and the department logo work on the station's
computers, but a member reading on a phone or at home gets a page that will not
load and no crest.

**Cause**: `FRONTEND_URL` (or the email link address a System Owner saved on
**Organization Settings → Email**) is an address only the station network can resolve: a
private or link-local IP such as `192.168.1.50`, a name ending `.local`, `.lan`,
`.internal`, `.intranet`, `.home.arpa` or `.localdomain`, or a bare hostname
such as `http://tower`. Nobody at the station sees a problem, because every
link works for them.

**Check** (since 2026-09-28): with `EMAIL_ENABLED=true` the startup log and
`python -m app.preflight`'s advisory list report it, in every environment:

```
WARNING: FRONTEND_URL is 'http://192.168.1.50:7880', which only resolves inside a local network. Links and the logo in outgoing email will not open for a member reading away from the station. ...
```

The service still starts. The **Email link address** card on **Settings →
Email** shows "This address only works inside your station's network…", and a
notice above every tab of **Administration → Forms & Comms → Email Templates** says the same,
with a **Change the email link address** link.

**Solution**: If members only read mail at the station, nothing needs to
change. Otherwise set `FRONTEND_URL` to the public address members use, or have
a System Owner change the **Email link address** on **Organization Settings → Email**. Mail
already sent keeps the old links.

### The Department Logo Is Missing From Emails

**Cause**: Since 2026-09-25 an uploaded logo is linked from
`<FRONTEND_URL>/api/public/v1/branding/email-logo?v=<digest>` rather than
embedded. No logo is linked while `FRONTEND_URL` is a loopback address, so the
email shows the department name instead. An email sent before the logo was
replaced also shows the name, because the old address stops answering.

**Solutions**:

1. Set `FRONTEND_URL` to the public address (see above).
2. If you run your own reverse proxy, make sure it sends `/api/` to the backend,
   as the bundled configurations do. The path has no file extension on purpose.
3. A station-only address produces the same symptom away from the station —
   see the entry above.

### A Settings Screen Says It Could Not Be Loaded and Saving Is Off

**Symptom**: Organization Settings (Email, Storage or Sign-in) says "The
department's settings could not be loaded, so these are not shown and cannot
be saved: saving now would replace them with the defaults." Or the shift
settings say "The department's shift settings could not be loaded, so what is
shown may not be theirs. Saving is off until they load."

**Cause**: The screen could not read the saved settings (a dropped
connection, or the server restarting). Since 2026-12-02 it refuses to save
rather than write the built-in defaults over the department's real settings.

**Solutions**:

1. Select **Try again**. Once the settings load, saving works as before.
2. If it keeps failing, check the backend is running and reachable (see
   [Quick Diagnostics](#quick-diagnostics)).

### The Physicals Page Has No Forms Section

**Symptom**: Medical Screening's **Info Page** tab says to upload blank forms
to the **Medical Screening** documents folder, but Documents has no such
folder, and the members' Physicals page shows no forms.

**Cause**: The folder is created for a new department, but not yet for a
department set up before 2026-12-02. This is a known gap; see "Found by the
December 2 – 3 Documentation Pass" in
[KNOWN_LIMITATIONS.md](KNOWN_LIMITATIONS.md).

**Solution**: Until it is fixed, put the forms' details in the page's own
text, or link to them from another folder members can open.

---

## User Account Issues

### Password Requirements Not Met

#### Error: Password does not meet security requirements

**Message**: `"Password requirements not met (3 issues): Must be at least 12 characters; Must contain uppercase letter; Must contain special character"`

**Requirements**:

- ✅ Minimum 12 characters
- ✅ At least 1 uppercase letter (A-Z)
- ✅ At least 1 lowercase letter (a-z)
- ✅ At least 1 number (0-9)
- ✅ At least 1 special character (!@#$%^&\*)

**Good Password Examples**:

```
✅ FireDept2024!
✅ MySecurePass123!
✅ Logbook$2026#Main
✅ Welcome@Department1
```

**Bad Password Examples**:

```
❌ password123        - No uppercase, no special char
❌ PASSWORD!          - No lowercase, no number
❌ Short1!            - Too short (only 7 chars)
❌ SimplePassword     - No number, no special char
```

---

### Session Expired

#### Error: Session expired or invalid

**Message**: `"Session expired. Please log in again."`

During setup, see [Onboarding Session Expiry](#onboarding-session-expiry).

After setup, sign in again. A session ends when it has been idle for the
department's limit, when an officer changes your password or status, or when
the browser's cookies are cleared. Nothing already saved is lost.

## Member Management Issues

### Cannot Delete a Member

**Symptom**: There is no way to remove a member from the Members page.

**Cause**: The **Remove _name_** button (a trash can) appears only for holders
of `members.manage`, and never on your own row.

**What removing does**: the dialog has two tabs. The first deactivates: the
account is hidden and its records are kept. The second deletes the member and
their records permanently, and is refused when other records must keep naming
them (see [Member Delete & Role Save Failures](#member-delete--role-save-failures-2026-08-07)).

For somebody who has left the department, change their status instead of
removing them. That keeps them in the history and starts the property return.

### Duplicate Membership Number Error

**Symptom**: Error when creating a member: "A member with membership number 'XXX' already exists in this organization."

**Cause**: Membership numbers are enforced as unique per organization.

**Resolution**: Use a different membership number, or check with your administrator if the existing number was assigned incorrectly.

---

## Network & Connection Problems

### General Connection Issues

#### Error: Cannot connect to server

**Message**: `"Cannot connect to server. Please check your internet connection and try again."`

**Diagnostic Steps**:

**1. Check internet connection**

```bash
# Test basic connectivity
ping google.com

# Test backend server (if on same network)
ping localhost

# Check if backend is running
curl http://localhost:3001/health
```

**2. Verify backend is running**

```bash
# Check Docker containers
docker ps

# Should see:
# - intranet-backend (running)
# - intranet-frontend (running)
# - intranet-mysql (running)

# Check backend logs
docker compose logs --tail 50 backend
```

**3. Check frontend can reach backend**

```bash
# From frontend container
docker compose exec frontend curl http://backend:3001/health

# Expected: {"status": "healthy"}
```

**Common Fixes**:

**Backend Not Running**:

```bash
docker compose up -d
# or
docker compose restart backend
```

**Port Conflicts**:

```bash
# Check whether something else holds a port The Logbook publishes:
# 3000 (FRONTEND_PORT), 3002 (PUBLIC_SITE_PORT), and 3001 (BACKEND_PORT)
# only when docker-compose.prod.yml is not in use
lsof -i :3000

# If another process is using it:
# Option 1: Stop the other process
# Option 2: Set FRONTEND_PORT, PUBLIC_SITE_PORT or BACKEND_PORT in .env,
#           then run: docker compose up -d
```

**CORS Errors**:

```bash
# Update .env file
ALLOWED_ORIGINS=http://localhost:3000,http://localhost:3001

# Restart backend
docker compose restart backend
```

---

#### Error: Request timed out

**Message**: `"Request timed out. The server is taking too long to respond. Please try again."`

**Causes**:

1. Server is overloaded
2. Database query is slow
3. Network is slow
4. Migration is running

**Diagnostic**:

```bash
# Check server load
docker stats intranet-backend

# Check backend logs for slow queries
docker compose logs backend | grep -E "\([0-9]{4,}ms\)"

# Check if migration is running
docker compose logs backend | grep "migration"
```

**Solutions**:

**During Migrations**:

- Wait for migrations to complete (check logs)
- Usually takes 30-120 seconds
- Don't interrupt - data corruption risk

**Server Overloaded**:

```bash
# Increase resources in docker-compose.yml
services:
  backend:
    deploy:
      resources:
        limits:
          cpus: '2.0'
          memory: 2G
```

**Database Slow**:

```bash
# Check database size
docker compose exec mysql mysql -uroot -p"$MYSQL_ROOT_PASSWORD" \
  -e "SELECT table_schema, SUM(data_length + index_length) / 1024 / 1024 AS 'Size (MB)' FROM information_schema.tables GROUP BY table_schema;"

# Optimize tables
docker compose exec mysql mysql -uroot -p"$MYSQL_ROOT_PASSWORD" intranet_db \
  -e "OPTIMIZE TABLE users, organizations, audit_logs;"
```

---

#### Error: Server temporarily unavailable

**Message**: `"Server is temporarily unavailable. Please try again in a few moments."`

**Causes**:

- Server is restarting
- Database is restarting
- Maintenance in progress
- Container crashed

**Check Status**:

```bash
# Check all containers
docker compose ps

# Expected output (all "Up"):
# intranet-backend    running
# intranet-frontend   running
# intranet-mysql      running

# If any are missing, restart
docker compose up -d
```

**Recovery**:

```bash
# Full restart
docker compose down
docker compose up -d

# Check health
curl http://localhost:3001/health
```

---

## Image Upload Issues

See detailed guide: [`ERROR_MESSAGES_LOGO_UPLOAD.md`](./ERROR_MESSAGES_LOGO_UPLOAD.md)

### Security Validations

The Logbook performs comprehensive security checks on uploaded images:

**File Type Validation**:

- ✅ Allowed: PNG, JPEG
- ❌ Blocked: SVG (XSS risk), GIF, WebP, TIFF, BMP

**Magic Byte Verification**:

- Checks actual file content, not just extension
- Prevents malware disguised as images
- Example: `malware.exe` renamed to `logo.png` → **Rejected**

**Metadata Stripping**:

- Removes EXIF data (GPS coordinates, camera info)
- Protects privacy
- Prevents metadata-based attacks

**Size Limits**:

- File size: 5MB maximum
- Dimensions: 16x16 to 4096x4096 pixels
- Prevents decompression bombs

**Decompression Bomb Detection**:

- Catches images that decompress to massive size
- Example: 1KB PNG → 100GB decompressed → **Rejected**

---

## Database & Migration Issues

### Migration Failures

#### Error: Migration failed to apply

**Common Causes**:

**1. Duplicate Column**:

```
Error: Column 'organization_type' already exists
```

**Fix**: Migration was already applied

```bash
# Check migration status
alembic current

# Check history
alembic history
```

**2. Missing Dependency**:

```
Error: Cannot find revision 'abc123'
```

**Fix**: Run migrations in order

```bash
alembic upgrade head
```

**3. Data Constraint Violation**:

```
Error: Data truncation or constraint violation
```

**Fix**: Check existing data

```bash
# Find problematic data
docker compose exec mysql mysql -uroot -p"$MYSQL_ROOT_PASSWORD" intranet_db \
  -e "SELECT * FROM organizations WHERE organization_type NOT IN ('fire_department', 'ems_only', 'fire_ems_combined');"
```

---

## Error Message Reference

### Support Error Codes (LB-\*)

Every API error shown in the app carries a stable support code appended to the
message — e.g. _"Could not validate credentials **(Error code: LB-AUTH-002)**"_.
Ask the member for the code instead of a screenshot, then look it up:

- **In the app:** Administration → Error Monitor → _Error Code Reference_ (searchable)
- **[docs/ERROR_CODES.md](./ERROR_CODES.md)** — published on the wiki as the
  [Error-Codes](https://github.com/thegspiro/the-logbook/wiki/Error-Codes) page

Codes in the `LB-API-*` family embed the HTTP status of a failure that has no
more specific code (`LB-API-404` = not found, `LB-API-500` = server error).
Everything else (`LB-AUTH-*`, `LB-EVT-*`, `LB-UPLD-*`, …) names a specific
known condition with its own resolution steps.

### Error Message Format

Most messages follow this shape:

```
[What failed]: [Specific reason]. [Action to fix].
```

For example: `"Image too large: 7.50MB (max 5MB). Reduce image size and try again."`

---

### Error Categories

#### 1. Validation Errors (400, 422)

**Pattern**: Shows what's invalid and requirements

```
"Email 'invalid-email' is not valid. Must be in format: user@domain.com"
"Password too short. Must be at least 12 characters."
```

#### 2. Duplicate/Conflict Errors (409)

**Pattern**: Shows conflicting value and suggests alternative

```
"Username 'admin' is already taken. Try 'admin2' or 'admin_fcvfd'."
"Organization name already exists. Try adding location (e.g., 'FCVFD West')."
```

#### 3. Authentication Errors (401, 403)

**Pattern**: Clear action needed

```
"Session expired. Please log in again."
"Access denied. You don't have permission to perform this action."
```

#### 4. Network Errors

**Pattern**: Explains connectivity issue and next steps

```
"Cannot connect to server. Check your internet connection and try again."
"Request timed out. The server is responding slowly. Please try again."
```

#### 5. Server Errors (500+)

**Pattern**: Acknowledges error and suggests action

```
"Server error occurred. Please try again later or contact support."
"Database connection error. Please try again in a moment."
```

---

## Security & Session Management

### Session Inactivity Timeout

The application automatically logs users out after **15 minutes of inactivity** (no mouse, keyboard, scroll, or touch events), unless the department set a different time (`HIPAA_SESSION_TIMEOUT_MINUTES`).

#### Symptom: "You have been logged out due to inactivity"

**Cause**: No user activity detected for the inactivity period (15 minutes by default).

**Solutions**:

1. Log in again at the login page
2. Keep the browser tab active during long workflows
3. No data is lost -- unsaved form changes will need to be re-entered

---

### Onboarding Session Expiry

Onboarding sessions now expire after **30 minutes of inactivity** (previously 2 hours).

#### Symptom: "Your onboarding session has expired due to inactivity"

**Cause**: Took too long between onboarding steps.

**Solutions**:

1. Refresh the page to start a new session
2. Every step already saved carries over to the new session _(stations and
   apparatus since 2026-12-05, the rest since 2026-12-22)_. Saving Stations or
   Apparatus again does not create them twice.
3. Complete each step promptly to avoid timeout: gather credentials first.

If Stations or Apparatus then refuses with _"… matches …, saved earlier and
changed elsewhere since"_, remove that row and continue; the saved station or
unit is kept and can be edited under **Facilities** or **Scheduling** after
setup. See [the Onboarding wiki page](https://github.com/thegspiro/the-logbook/wiki/Onboarding#the-setup-session-lapsed-after-30-minutes).

---

### Password Reset Links

Password reset links expire after **30 minutes**.

#### Symptom: "This password reset link has expired"

**Cause**: Reset link was not used within 30 minutes of being sent.

**Solutions**:

1. Request a new reset link from the login page
2. Check email promptly after requesting reset
3. If emails are delayed, contact your administrator

#### Symptom: "This password reset link is invalid or has already been used"

**Cause**: Link was already used, or URL was corrupted.

**Solutions**:

1. Each reset link can only be used once
2. Request a new link from the login page
3. Copy the full URL from the email (don't modify it)

#### Symptom: The reset link opens localhost or a page that will not load

**Cause**: `FRONTEND_URL` is not set to the site's public address. See
[Links in Emails Point to localhost or Will Not Open](#links-in-emails-point-to-localhost-or-will-not-open).

#### Symptom: "No Reset Link Was Sent"

**Cause**: The department's email is turned off, so no link can be delivered.

**Solution**: Turn email on, or have an administrator use **Reset Password** on
the member. A department that signs in with Google, Microsoft or Authentik gets
reset links like any other _(2026-12-30)_; before that it was refused here.

#### Symptom: Google, Microsoft or Authentik sign-in asks for a password change

**Cause**: Before 2026-12-30 the first-sign-in password change and the 90-day
expiry applied to every sign-in, and asked for a password the member may never
have known. They now apply only to a password sign-in.

**Solution**: Upgrade, then have the member sign out and sign in again with the
provider's button: a session opened before the upgrade is still treated as a
password one.

#### Symptom: "Too Many Attempts" when opening or submitting the reset link

**Cause**: Opening or submitting one link is limited to **10 tries in 5 minutes**,
and all links from one address to 100 (`rate_limit_password_reset_token`). Asking
for a link has its own limit: 3 in 5 minutes per member, 15 per address
(`rate_limit_password_reset`). Before 2026-12-30 all three shared one budget of 3
per address, so one member at a station could use up everybody's.

**Solutions**:

1. Wait the minutes the page shows, then reload it. The link is not spent: it
   still works until it expires.
2. Do not request a second link while waiting: the first is still good, and a
   second is not sent within 30 minutes.

---

### Account Lockout

After **5 failed login attempts**, accounts are temporarily locked for **15 minutes** (`MAX_LOGIN_ATTEMPTS` and `ACCOUNT_LOCKOUT_DURATION_MINUTES` change both numbers).

#### Symptom: "Account is temporarily locked"

**Cause**: Too many incorrect password attempts.

**Solutions**:

1. Wait for the lockout period to expire (message shows remaining time)
2. Use "Forgot Password" to reset your password
3. Contact your administrator if you're locked out repeatedly

#### Symptom: "Incorrect username or password" although the password is right

**Cause**: The account is locked. With `ACCOUNT_LOCKOUT_REVEAL=false` (the
default) a locked account answers exactly like a wrong password, so members
report "my password stopped working". With `ACCOUNT_LOCKOUT_REVEAL=true` the
message reads "Account temporarily locked due to repeated failed sign-in
attempts. Try again in about N minute(s), or reset your password." No
administrator screen shows the lock (see
[KNOWN_LIMITATIONS.md](./KNOWN_LIMITATIONS.md), W02-4).

**Solutions**:

1. Wait for the lockout period to expire.
2. Use **Forgot your password?** to reset the password; a completed reset clears the
   lock.
3. An administrator's password reset from Member Management clears it too, as
   does `backend/scripts/reset_login_lockout.py <username> --unlock`.

---

### Two-Factor Authentication (MFA)

See [MFA.md](./MFA.md) for the full feature reference.

#### Symptom: "Invalid verification code" when the code looks correct

**Causes**:

1. Device clock drift between the phone and the server
2. Entering a code that just rolled over (codes change every 30 seconds)
3. The authenticator was set up from a screenshot of an already-expired QR

**Solutions**:

1. Enable automatic/network time on the phone — TOTP depends on an accurate
   clock. The server accepts the current 30-second step ±1, so larger drift
   fails verification
2. Wait for a fresh code and enter it promptly
3. If it persistently fails, disable and re-enroll MFA (re-scan a fresh QR)

#### Symptom: Login succeeds but no session cookies are issued

**Cause**: Expected behavior when the account has MFA enabled. `POST /auth/login`
returns `{ mfa_required: true, mfa_token }` — a short-lived pending token — and
issues no session cookies.

**Solution**: Complete the second step at `POST /auth/mfa/login` with that
`mfa_token` plus either a TOTP `code` or a `recovery_code`. Only then are full
session cookies issued. A consumed recovery code is removed from the stored set.
A client that treats the login response as a session (rather than checking
`mfa_required`) will appear to log in and then fail every subsequent call.

#### Symptom: Forced into MFA setup and can't reach the rest of the app

**Cause**: An administrator turned on the org-wide MFA requirement
(`org.settings["security"]["mfa_required"]`). Members who have not enrolled are
blocked from every endpoint except the enrollment/session paths until they set
up an authenticator (enforced server-side in `get_current_user`).

**Solutions**:

1. Complete enrollment in **Settings → Security** (scan the QR, confirm a code,
   save the recovery codes)
2. An admin can lift the requirement under **Settings → Authentication** if it
   was enabled in error

#### Symptom: Lost authenticator device and out of recovery codes

**Cause**: TOTP secret lives only on the member's device; recovery codes are
single-use. (There is no in-app "regenerate recovery codes" flow.)

**Solutions**:

1. If the member still has **any** unused recovery code, they can log in with it
   at the MFA challenge, then disable + re-enroll from Settings → Security
2. Otherwise an administrator (`users.create` / `members.manage`) clicks
   **Reset MFA** on the member's row in the Members admin page (or calls
   `POST /users/{user_id}/reset-mfa`). This clears the member's MFA and signs
   them out; they then re-enroll from Settings → Security. See
   [MFA.md → Admin MFA Reset](./MFA.md#admin-mfa-reset).

---

#### Symptom: "Your member record is linked to a different sign-in account"

**Cause**: The member's Google, Microsoft or Authentik account was deleted and
made again, or the department registered a new Microsoft application. The new
account has a different id from the one their record is tied to.

**Solutions**:

1. The member can sign in with their Logbook password in the meantime.
2. An administrator (`users.create` / `members.manage`) opens the member's
   **⋯** menu on **Member Management** and chooses **Reset Google sign-in** (or
   Microsoft, or Authentik). The member is signed out everywhere, and their
   next provider sign-in with the same email address makes a new link.

---

### Security Configuration (Administrators)

#### Production Environment Requirements

The following must be configured in production:

| Setting           | Requirement            | Error if Missing           |
| ----------------- | ---------------------- | -------------------------- |
| `ENCRYPTION_SALT` | Unique random value    | Application will not start |
| `SECRET_KEY`      | Unique, 32+ characters | Application will not start |
| `ENCRYPTION_KEY`  | Unique random value    | Application will not start |

**Generate secure values**:

```bash
# Generate ENCRYPTION_SALT
python -c "import secrets; print(secrets.token_hex(16))"

# Generate SECRET_KEY
python -c "import secrets; print(secrets.token_hex(32))"

# Generate ENCRYPTION_KEY
python -c "import secrets; print(secrets.token_hex(32))"
```

#### Bulk Import Limits

External training bulk imports are limited to **500 records** per request to prevent abuse.

#### Form Submission Sanitization

All form submissions are automatically sanitized with DOMPurify to strip HTML/script injection. If form data appears truncated, ensure inputs don't contain HTML tags.

#### Password Requirements

A new password needs 12 or more characters with upper and lower case letters, a number and a special character. See [Password Requirements Not Met](#password-requirements-not-met).

#### Event Attachment Download: "Access denied"

**Message**: `"Access denied"` (HTTP 403)

**Cause**: The stored file path for the attachment resolved outside the allowed upload directory. This is a security safeguard against path traversal attacks.

**Solutions**:

- This error indicates data integrity issue — the `file_path` in the event's attachments JSON does not point to a file in the department's `event-attachments` folder under the uploads folder
- Re-upload the attachment through the normal upload flow
- If this occurs on previously uploaded files, check that the uploads volume is still mounted at the same path (`/app/uploads` in the container)

#### External Training Provider: Credentials Not Working After Update

**Symptoms**: External training provider sync fails with authentication errors after upgrading to the latest version

**Cause**: Provider API credentials (api_key, api_secret, client_secret) are now encrypted at rest using AES-256. Pre-existing plaintext credentials in the database should be handled transparently (the service falls back to plaintext if decryption fails), but if issues persist:

**Solutions**:

1. Re-save the provider credentials through the UI or API — this will encrypt them with the current key
2. Verify `ENCRYPTION_KEY` and `ENCRYPTION_SALT` environment variables have not changed since the credentials were last saved
3. Test the connection: `POST /api/v1/training/external/providers/{provider_id}/test`

#### Document Upload: "File type not allowed"

**Message**: `"File type not allowed. Detected type: <mime-type>."`

**Cause**: Document uploads are now validated using magic-byte detection (inspecting actual file content) rather than trusting the HTTP `Content-Type` header. The detected MIME type is not in the allowed list.

**Allowed types**: PDF, Word (.doc/.docx), Excel (.xls/.xlsx), PowerPoint (.ppt/.pptx), text, CSV, images (JPEG, PNG, GIF, WebP, HEIC; a HEIC is kept as a JPEG), ZIP archives.

**Solutions**:

- Verify the file is a genuinely supported format (not just renamed with a supported extension)
- If the file is a valid format but being rejected, the file may be corrupted — try re-exporting or re-saving it
- For uncommon but legitimate file types, contact your administrator to request the type be added to the allowlist

#### Photo Upload: "We couldn't read this photo" and the HEIC messages

_(2026-12-02; WebP, GIF and HEIC on every member upload path 2026-12-09)_

Every member upload path (training self-reports and record attachments, Documents, event, minutes and email-template attachments, prospect documents, apparatus and facility files, finance receipts, training waiver documents) rewrites a photo before storing it: a JPEG, PNG, WebP or GIF loses its EXIF, XMP and other metadata, and a HEIC or HEIF is converted to a metadata-free JPEG named `.jpg`. The type is the one detected from the bytes. History keeps its originals; PDFs and Office files are stored as filed.

| Message                                                                                                                                | Status | Cause                                                                                                                                                                                                                                | Fix                                                                                                                             |
| -------------------------------------------------------------------------------------------------------------------------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------- |
| "We couldn't read this photo. Save it again and retry."                                                                                | 400    | A JPEG, PNG, WebP or GIF whose structure cannot be walked (truncated, a chunk running past the end, no trailer, too many chunks or blocks). Before 2026-12-02 (JPEG, PNG) and 2026-12-09 (WebP, GIF) such a file was stored as filed | Re-save the photo, or upload a screenshot of it                                                                                 |
| "We couldn't read this photo. Save it as a JPEG and try again (on an iPhone, choose Most Compatible under Settings, Camera, Formats)." | 400    | The HEIC decoder could not read the file                                                                                                                                                                                             | Upload it as a JPEG, or set the iPhone camera to Most Compatible                                                                |
| "This photo is too large to accept. Save a smaller copy as a JPEG and try again."                                                      | 400    | The HEIC is over 25 megapixels (an iPhone's optional 48 MP mode). The 24 MP default is accepted                                                                                                                                      | Upload a smaller copy                                                                                                           |
| "This photo is over _N_MB once converted to JPEG. Save a smaller copy and try again."                                                  | 400    | The converted JPEG is larger than that upload path's own size limit (10 MB on a training self-report, 25 MB on a record attachment, 50 MB in Documents)                                                                              | Upload a smaller copy                                                                                                           |
| "Photos are being converted for other uploads. Please try again in a moment."                                                          | 503    | Each backend worker converts one HEIC at a time, now shared by every upload path, and the upload waited 15 s for its turn                                                                                                            | Retry. If it is constant, see the multi-worker item in `docs/KNOWN_LIMITATIONS.md` (HEIC entry)                                 |
| "Photo conversion is temporarily unavailable."                                                                                         | 503    | The HEIC decoder (`pillow-heif`) is missing or failed to start in the image                                                                                                                                                          | Rebuild the backend image from `backend/requirements.txt`; see [UPGRADING.md](./UPGRADING.md) "The backend needs `pillow-heif`" |

A HEIC on a path that re-encodes its images (profile photos, equipment-check photos, storefront images, suggestion screenshots, the organization logo) is refused as a type not allowed, by design.

**Memory** _(measured 2026-12-09, pillow-heif 1.9.0)_: the decoder's child process peaks at about 190 MiB resident (320 MiB virtual) for a 24 MP photo and 352 MiB resident for 48 MP; it is refused above 25 MP and capped at 640 MiB of address space. The child counts against the backend container's own limit (768 MB, or 384 MB in the minimal compose file), and each uvicorn worker runs its own conversion, so a multi-worker image multiplies these figures (CI2-5 in `docs/KNOWN_LIMITATIONS.md`).

## Documents Module

### Overview

The Documents module provides file storage with folder hierarchy, document upload/download, and status management (draft, active, archived).

**API Endpoints**: `/api/v1/documents/`
**Permissions**: `documents.view` (read), `documents.manage` (create/edit/delete)

### Common Issues

#### Error: Unable to upload document

**Message**: `"Unable to upload the document. Please check your input and try again."`

**Causes**:

1. File too large (check server upload limits)
2. Missing required fields (name)
3. Invalid folder_id reference

**Solutions**:

- Verify the file is not too large for your server configuration
- Ensure the target folder exists before uploading
- Check that the document name is provided
- A **Document Name** longer than 255 characters is refused with "Name must be 255 characters or fewer" _(2026-11-30)_

---

#### Error: Unable to create folder

**Message**: `"Unable to create the folder. Please check your input and try again."`

**Causes**:

1. Duplicate folder name in the same parent
2. Invalid parent_folder_id
3. Missing `documents.manage` permission

**Solutions**:

- Use a unique folder name within the parent directory
- Verify your user role has `documents.manage` permission
- Check that the parent folder exists

---

## Meetings & Minutes Module

### Overview

Meeting minutes live under **Meeting Minutes** (`minutes.view` to read,
`minutes.manage` to write and approve). The meeting records behind attendance,
quorum and voting eligibility use `/api/v1/meetings/` with `meetings.view` and
`meetings.manage`.

Meeting types are `business`, `special`, `committee`, `board`, `trustee`,
`executive`, `annual` and `other`.

For problems with the minutes themselves, see
[Meeting Minutes Module Issues](#meeting-minutes-module-issues). For quorum,
waivers and the attendance dashboard, see
[Meeting: Quorum Shows "No result"](#meeting-quorum-shows-no-result),
[Meeting: Granting an Attendance Waiver](#meeting-granting-an-attendance-waiver)
and [Meeting: Secretary Attendance Dashboard](#meeting-secretary-attendance-dashboard).

---

## Scheduling Module

### Overview

The Scheduling module provides full shift management including shift creation, templates, recurring patterns, duty roster assignments, swap requests, time-off tracking, call recording, and reporting.

**API Endpoints**: `/api/v1/scheduling/`
**Permissions**: `scheduling.view` (read), `scheduling.manage` (create/edit/delete), `scheduling.assign` (assign members), `scheduling.swap` (swap requests), `scheduling.report` (reports/analytics)

### Common Issues

#### Error: Unable to create shift

**Message**: `"Unable to create the shift. Please check your input and try again."`

**Causes**:

1. Missing required fields (shift_date, start_time)
2. End time before start time
3. Missing `scheduling.manage` permission

**Solutions**:

- Verify all required fields are filled in
- Ensure end time is after start time
- Check user has `scheduling.manage` permission

---

#### Calendar View Shows No Data

**Symptoms**: Calendar shows empty week/month despite shifts existing

**Causes**:

1. Date range filter doesn't match existing shifts
2. Shifts exist for different dates

**Solutions**:

- Navigate to the correct week using the calendar navigation
- Check that shifts have been created for the current week
- Verify shift dates are correct in the database

---

#### Shift Template: Not Appearing in Template List

**Symptoms**: Created a template but it doesn't show up when listing templates

**Causes**:

1. Template marked as inactive (`is_active = false`)
2. The `active_only` query parameter defaults to `true`

**Solutions**:

- Check the template's `is_active` status
- To see all templates including inactive: `GET /api/v1/scheduling/templates?active_only=false`
- Update the template: `PATCH /api/v1/scheduling/templates/{id}` with `{"is_active": true}`

---

#### Shift Pattern: Auto-Generation Not Creating Shifts

**Symptoms**: `POST /api/v1/scheduling/patterns/{id}/generate` returns 0 shifts

**Causes**:

1. Start date is after end date
2. Pattern has no template linked (`template_id` is null)
3. For WEEKLY patterns: `schedule_config.weekdays` doesn't include any days in the range
4. For PLATOON patterns: `days_on` and `days_off` not configured
5. Pattern is inactive

**Solutions**:

- Verify the pattern has a valid `template_id`
- For weekly patterns, ensure `schedule_config` includes `{"weekdays": [0, 1, 2, 3, 4]}` (Mon-Fri)
- For platoon patterns, set `rotation_days`, `days_on`, and `days_off`
- Check that the date range in the generation request covers at least one matching day

---

#### Platoon Rotations (Person-Level): No Platoon Fields or Generated Shifts

See [Scheduling Module → Platoon Rotations](../wiki/Module-Scheduling.md#platoon-rotations)
for the full feature reference.

**Symptoms**: Platoon badges, the hold-over roster, or platoon-based generation
don't appear, or a generated rotation produces shifts with nobody on them

**Causes**:

1. The department toggle is off — platoons are **opt-in** and disabled by default
   (`org.settings["scheduling"]["platoons_enabled"]` is false/absent)
2. Members have no platoon assigned (`users.platoon` is NULL), so there is no one
   to build the platoon's shifts from
3. The intended crew is on approved leave for the generation window — members on
   leave are intentionally omitted from the shifts they would otherwise staff
4. The hold-over roster has no **Assign** button because every platoon member is
   already on the shift, on leave, or on time off

**Solutions**:

1. Enable platoons in Scheduling settings (sets `platoons_enabled = true`)
2. Assign each member a platoon from the member admin UI (the one-click control /
   card badge), or via the member's `platoon` field
3. Verify the affected members don't have overlapping approved leave for the
   window — approving leave also **cancels** their conflicting generated shifts
4. Read the roster's labels: it lists every member of the shift's platoon as
   **On shift**, **Available**, **On leave** (leave of absence) or **Time off**
   (approved time off); only **Available** members carry **Assign**

---

#### Shift Assignment: Member Can't Confirm

**Symptoms**: Member gets an error when trying to confirm their shift assignment

**Causes**:

1. The logged-in user doesn't match the assignment's `user_id`
2. Assignment has already been confirmed or declined

**Solutions**:

- Members can only confirm their own assignments
- Check the current `assignment_status` — only `assigned` status can be confirmed

---

#### Shift Swap: Request Denied Unexpectedly

**Symptoms**: Swap request was denied even though both members agreed

**Causes**:

1. An officer must review and approve swap requests — member-to-member agreement is not sufficient
2. The reviewer may have added notes explaining the denial

**Solutions**:

- Check `reviewer_notes` on the swap request for the reason
- Ensure the request was reviewed by someone with `scheduling.manage` permission
- Submit a new request if the original was denied in error

---

#### Time-Off: Request Not Showing in Availability

**Symptoms**: Submitted a time-off request but `GET /availability` doesn't show it

**Causes**:

1. Time-off request is still `pending` — only `approved` requests appear in availability
2. Date range doesn't overlap with the time-off dates

**Solutions**:

- Have an officer approve the time-off request: `POST /api/v1/scheduling/time-off/{id}/review`
- Verify the availability query date range overlaps with the time-off dates

---

#### Shift Calls: Not Linked to Correct Shift

**Symptoms**: Call records appear under the wrong shift

**Causes**:

1. Wrong `shift_id` provided when creating the call

**Solutions**:

- Verify the shift ID before creating a call: `GET /api/v1/scheduling/shifts` to list shifts by date
- Update the call if needed: `PATCH /api/v1/scheduling/calls/{id}`

---

#### Reports: Member Hours Showing Zero

**Symptoms**: Member hours report shows 0 hours for members who worked shifts

**Causes**:

1. Members have attendance records but no `checked_out_at` time (duration not calculated)
2. Date range doesn't cover the shift dates

**Solutions**:

- Ensure attendance records have both `checked_in_at` and `checked_out_at` — duration is auto-calculated from these
- Expand the date range in the report query

---

#### Scheduling: Permission Denied for Assignment

**Symptoms**: User gets 403 when trying to assign members to shifts

**Causes**:

1. User has `scheduling.manage` but not `scheduling.assign`
2. The `scheduling.assign` permission is separate from general manage

**Solutions**:

- Grant the user the `scheduling.assign` permission
- Officers, chiefs, and the Scheduling Officer role have this by default

---

## Facilities Module

### Overview

The Facilities module manages buildings, stations, and properties including maintenance scheduling, utility tracking, key/access management, room inventory, emergency contacts, capital projects, insurance policies, occupant assignments, and compliance checklists.

**API Endpoints**: `/api/v1/facilities/`
**Permissions**: `facilities.view` (read), `facilities.create`, `facilities.edit`, `facilities.delete`, `facilities.maintenance` (log maintenance), `facilities.manage` (full access)

### Common Issues

#### Facility Types/Statuses Empty

**Symptoms**: No facility types or statuses available when creating a facility

**Causes**:

1. Migrations have not finished
2. Every type was deactivated

**Solutions**:

```bash
# Run seed migration
docker compose exec backend alembic upgrade head
```

- The built-in types and statuses are created by the migrations, and again on first use if any are missing
- Organizations can create additional custom types

---

#### Maintenance Scheduling: No Default Types

**Symptoms**: No maintenance types available when logging maintenance

**Causes**:

1. Seed migration not applied

**Solutions**:

- Run `alembic upgrade head` — migration `20260214_2000` seeds 20 default maintenance types (HVAC, generator, fire alarm, sprinkler, elevator, bay door, etc.) with recommended scheduling intervals

---

#### Utility Readings: Can't Add Meter Reading

**Symptoms**: Error when adding a utility reading

**Causes**:

1. No utility account exists for the facility
2. Missing `facilities.maintenance` permission

**Solutions**:

- First create a utility account: `POST /api/v1/facilities/utility-accounts`, with the `facility_id` in the body
- Then add readings: `POST /api/v1/facilities/utility-accounts/{account_id}/readings`
- Ensure user has `facilities.maintenance` permission

---

#### Key/Access: Member Not Found for Assignment

**Symptoms**: Can't assign an access key to a member

**Causes**:

1. The `assigned_to` field expects a valid user ID
2. The user must be in the same organization

**Solutions**:

- Verify the user ID: `GET /api/v1/users` to list organization members
- Use the correct `user_id` in the `assigned_to` field

---

#### Compliance Checklist: Items Not Saving

**Symptoms**: Compliance checklist items aren't persisting

**Causes**:

1. Must create the checklist first, then add items to it
2. Missing `facilities.edit` permission

**Solutions**:

- Create checklist: `POST /api/v1/facilities/compliance-checklists`, with the `facility_id` in the body
- Then add items: `POST /api/v1/facilities/compliance-checklists/{checklist_id}/items`

---

#### Facilities Manager Role: Missing Permissions

**Symptoms**: A member holding Facilities Manager cannot delete a facility

**Cause**: The position carries `facilities.view`, `facilities.create`,
`facilities.edit`, `facilities.maintenance` and `facilities.manage`, but not
`facilities.delete`.

**Solution**: Add `facilities.delete` to the position under **Administration →
Role Management**, or have a holder of it do the deletion. If the member cannot
edit either, the position was changed from its built-in permissions: compare it
there.

---

## Reports Module

### Overview

The Reports module generates data reports including member roster, training summary, and event attendance reports using aggregated data from across the application.

**API Endpoints**: `/api/v1/reports/`
**Permissions**: `reports.view` opens the page and runs reports. A report that shows personal information also needs the permission of its own area, and is left out of the list without it.

### Common Issues

#### Report Returns Empty Results

**Symptoms**: Report generates successfully but shows no data

**Causes**:

1. No records match the report criteria
2. Date range filters exclude all data
3. Data hasn't been entered yet

**Solutions**:

- For **member_roster**: Verify active members exist in the Members module
- For **training_summary**: Verify training records have been created
- For **event_attendance**: Verify events with attendees exist

---

#### Available Report Types

The Reports page lists the reports you may run: Member Roster, Training &
Program Progress Summary, Event Attendance, Training Progress, Annual Training,
Admin Hours, Event Attendance Requirements, Department Overview, Certification
Expiration, Program Requirement Progress, Fleet / Apparatus Status, Inventory
Status, Incident / Call Volume, Hours by Position and Pipeline Overview.

#### Date Range Not Applied to Report

**Symptoms**: Report generates but ignores the selected date range

**Causes**:

1. Report type does not support date ranges (e.g., member_roster, training_progress)
2. Date format is incorrect

**Solutions**:

- Reports that show today's position, such as Member Roster and Training Progress, have no date range and always describe today
- Verify dates are in `YYYY-MM-DD` format
- Check that start date is before end date

---

## Inventory Module & Property Return Reports

### Overview

The Inventory module manages equipment, assignments, checkout/check-in, and maintenance tracking. When a member is dropped (voluntarily or involuntarily), a property-return report is automatically generated listing all assigned items.

**API Endpoints**: `/api/v1/inventory/`, `/api/v1/users/{user_id}/status`

### Common Issues

#### Property Return Report: No Items Listed

**Symptoms**: Member was dropped but the property return report shows an empty item table

**Causes**:

1. Items were not assigned through the inventory system (only verbal assignments)
2. Items were previously unassigned or checked in but the drop was processed later
3. Items are assigned to a different user ID

**Solutions**:

- Verify the member has active assignments in Inventory → Items → filter by assigned user
- Check that items were assigned using the `POST /inventory/items/{id}/assign` endpoint, not just manually tracked
- Review the member's assignment history via `GET /inventory/users/{user_id}/assignments`

#### Property Return Report: Dollar Values Show $0.00

**Symptoms**: Items are listed but all values show $0.00

**Causes**:

1. Neither `purchase_price` nor `current_value` was entered when the item was created
2. Items were created without purchase information

**Solutions**:

- Update items with their purchase price or current value before dropping the member
- Use `PATCH /inventory/items/{item_id}` to set `purchase_price` or `current_value`
- The report uses `current_value` first, then falls back to `purchase_price`

#### Property Return Email Not Sent

**Symptoms**: Member was dropped but no email was received

**Causes**:

1. `send_property_return_email` was set to `false` in the status change request
2. Member has no email address on file
3. SMTP is not configured or email is disabled
4. Email was sent but caught by spam filter

**Solutions**:

- Verify the status change request included `"send_property_return_email": true`
- Check the member's email address in their profile
- Review SMTP configuration in organization settings or global config
- Check the email service logs for delivery errors
- The report is always saved to Documents regardless of email delivery

#### Member Status Change: Invalid Status Error

**Symptoms**: `400 Bad Request` when trying to change a member's status

**Causes**:

1. The status value is misspelled or not a valid UserStatus
2. The member is already in the requested status

**Solutions**:

- Valid statuses: `active`, `probationary`, `suspended`, `dropped_voluntary`, `dropped_involuntary`, `deceased`. `inactive`, `leave` and `retired` are refused since 2026-12-29: mark the member not cleared to staff, record a leave, or mark a Life member Retired instead
- `archived` is set by the archive action, not by a status change
- Nothing leads out of `deceased` except **Undo it** on the member's profile
- Check the member's current status first — you cannot change to the same status

#### Property Return Report: Preview vs. Actual Drop

**Tip**: Use `GET /api/v1/users/{user_id}/property-return-report` to preview the report without changing the member's status. This is useful for reviewing assigned items and values before performing the actual drop.

**For full configuration documentation, see [DROP_NOTIFICATIONS.md](./DROP_NOTIFICATIONS.md).**

#### Pool Items vs. Individual Items

**Understanding `tracking_type`**: Inventory items have two tracking modes:

- **`individual`** (default): Each item is a unique, serialized record assigned 1:1 to a member (e.g., a specific radio with serial number). Use `POST /inventory/items/{id}/assign` and `/unassign`.
- **`pool`**: A quantity-tracked pool (e.g., "Dept T-Shirt Medium, qty: 20"). Units are issued to members and the on-hand count decrements automatically. Use `POST /inventory/items/{id}/issue` and `POST /inventory/issuances/{id}/return`.

**Common Scenario**: "I have 20 t-shirts and want to give one to a member"

1. Create the item with `tracking_type: "pool"` and `quantity: 20`
2. Issue to a member: `POST /inventory/items/{id}/issue` with `{ "user_id": "...", "quantity": 1 }`
3. On-hand quantity becomes 19, `quantity_issued` becomes 1
4. When the member returns it: `POST /inventory/issuances/{issuance_id}/return`

#### Pool Issue: "Item is not a pool-tracked item"

**Cause**: You tried to issue from an item with `tracking_type: "individual"`. The `/issue` endpoint only works for pool items.

**Solutions**:

- Change the item's tracking type: `PATCH /inventory/items/{id}` with `{ "tracking_type": "pool" }`
- If the item has a serial number and should be tracked individually, use `POST /inventory/items/{id}/assign` instead

#### Pool Issue: "Insufficient stock"

**Cause**: The requested quantity exceeds the item's current on-hand `quantity`.

**Solutions**:

- Check current stock: `GET /inventory/items/{id}` — the `quantity` field shows available on-hand units
- To see who has issued units: `GET /inventory/items/{id}/issuances`
- Collect returns from members or increase the pool quantity via `PATCH /inventory/items/{id}` with `{ "quantity": <new_total> }`

#### Membership Tier: Member Not Auto-Advancing

**Symptoms**: A member has enough service but is still at a lower tier

**Causes**:

1. `auto_advance` is disabled in the membership tier settings
2. The member's `hire_date` is not set on their profile
3. The `advance-membership-tiers` endpoint hasn't been called
4. The member is not in `active` or `probationary` status
5. An officer must confirm the tier _(2026-12-26)_. Senior and Life start out
   this way, and the monthly run never moves anyone onto or past one: the member
   is waiting at `/members/admin/advancements` instead
6. The tier also asks for `hours_required` or `calls_required`

**Solutions**:

- Call `POST /api/v1/users/advance-membership-tiers` to trigger a batch scan
- Check `Organization Settings > membership_tiers > auto_advance` is `true`
- Ensure the member's profile has a `hire_date` value
- Confirm the member on **Members → Tier Confirmations** (`/members/admin/advancements`), or untick **An officer confirms each member** on the tier
- Manually promote: `PATCH /api/v1/users/{user_id}/membership-type` with the target tier

#### A Member Cannot Be Assigned, or Cannot Sign Up, for Any Shift

**Symptoms**: "Member is not cleared to staff on this date", or no signup button on a day the member is on leave

**Causes**:

1. An officer marked the member not cleared to staff (`staffing_holds`)
2. The shift falls inside the member's leave of absence

**Solutions**:

- Open **Cleared to staff** on the member's profile. A holder of `members.confirm_clearance` selects **This is resolved** under each reason
- To let members on leave sign themselves up, change **Members Admin → Settings → Clearance to Staff**. An officer still cannot assign them during the leave
- Shifts the member was taken off are not put back. Assign them again

See [Cleared to Staff](./training/01-membership.md#cleared-to-staff-2026-12-27).

#### A Failed Check Offers No Repair or Out-of-Service Button

**Causes**: the unit is on the basic apparatus list; the check was run on demand, with no shift; it is more than 14 duty days old; the rig is already unavailable; or the user lacks the permission (`apparatus.maintenance`, `.edit` or `.manage` to open a repair, `.edit` or `.manage` for the status).

**Solution**: Add the repair on the rig's **Maintenance** tab, or change its status in Apparatus. See [Repairs from a failed equipment check](./APPARATUS_MODULE.md#repairs-from-a-failed-equipment-check).

#### Voting: Granting a Member an Override to Vote

**Scenario**: A member is blocked from voting (due to tier or attendance) but leadership wants to allow them to vote anyway

**Solution**:

1. An officer with `elections.manage` permission calls `POST /api/v1/elections/{election_id}/voter-overrides` with the member's `user_id` and a `reason`
2. The override is recorded with the granting officer's name, timestamp, and reason
3. The member can now vote in that election — tier and attendance checks are skipped
4. To revoke before they vote: `DELETE /api/v1/elections/{election_id}/voter-overrides/{user_id}`
5. View all overrides: `GET /api/v1/elections/{election_id}/voter-overrides`

**Note**: Overrides do NOT bypass the election's `eligible_voters` whitelist, position-specific role requirements, or double-vote prevention.

#### Meeting: Secretary Attendance Dashboard

**Scenario**: The secretary needs an overview of all members' meeting attendance, voting eligibility, and waiver status.

**Endpoint**: `GET /api/v1/meetings/attendance/dashboard`

**Parameters**:

- `period_months`: Look-back period (default 12)
- `meeting_type`: Filter by type (e.g. `business` for business meetings only)

**Returns per member**: `attendance_pct`, `meetings_attended`, `meetings_waived`, `meetings_absent`, `membership_tier`, `voting_eligible`, `voting_blocked_reason`

**Summary block**: Average attendance, voting eligible count, members blocked by attendance.

#### Meeting: Granting an Attendance Waiver

**Scenario**: A member can't make a meeting and the secretary/president/chief wants to excuse them so their attendance percentage isn't penalized, but they also cannot vote in that meeting.

**Steps**:

1. Call `POST /api/v1/meetings/{meeting_id}/attendance-waiver` with `user_id` and `reason`
2. The member is marked as excused with a waiver
3. This meeting is excluded from the member's attendance percentage calculation
4. The member cannot vote in elections associated with this meeting
5. View all waivers: `GET /api/v1/meetings/{meeting_id}/attendance-waivers`

**Note**: Waivers are logged as `meeting_attendance_waiver_granted` audit events with `warning` severity.

#### Leave of Absence: Training Requirement Adjustments

**Scenario**: A member is on leave and their training compliance numbers look wrong — they're showing as non-compliant even though they should have reduced requirements.

**How Waiver Adjustments Work**:
When a Leave of Absence is created via **Members > Admin > Waivers**, the system automatically reduces all proportional training requirements (hours, shifts, calls) using:

```
adjusted_required = base_required × (active_months / total_months)
```

How much a partly covered month excuses is the department's **Months on leave** setting: the whole month by default, or one of two 15-day rules. Overlapping leaves are merged by day, so no day counts twice.

**Where Adjustments Are Applied** (all views should show the same adjusted numbers):

- My Training page (member self-view)
- Compliance Matrix (officer view)
- Individual Training Reports
- Per-Requirement Progress
- Program Enrollment Progress

**Not working? Check these causes**:

1. **Leave is not active**: Go to **Members > Admin > Waivers** and verify the leave is active (not deactivated)
2. **Leave doesn't cover enough days**: under the department's **Months on leave** setting set to a 15-day rule, a month with fewer than 15 days of leave is owed in full (`half`) or only partly reduced (`proportional`). Under the default, full month, any day of leave excuses the month.
3. **Wrong requirement type**: Only counted requirements (hours, shifts, calls and the shift-evaluation types) are adjusted proportionally. Courses and Certifications are binary (complete or not) and are never adjusted.
4. **Training Waiver vs. Leave of Absence**: A Leave of Absence (Members > Admin > Waivers) applies to ALL requirements. A Training Waiver (`/training/waivers` API) can target specific requirements via `requirement_ids`. You don't need both — a Leave of Absence is sufficient for general leaves.

#### Leave of Absence: Meeting Attendance Not Adjusted

**Scenario**: A member was on leave but their meeting attendance percentage is still being penalized for meetings held during the leave period.

**How It Works**: Any meeting whose `meeting_date` falls between a leave's `start_date` and `end_date` (inclusive) is automatically excluded from the attendance denominator. No per-meeting waivers are needed for members on formal leave.

**Not working? Check these causes**:

1. **Leave is not active**: Verify the leave hasn't been deactivated
2. **Leave dates don't cover the meeting**: The meeting date must fall between the leave's start and end dates (inclusive)
3. **Per-meeting waiver vs. Leave of Absence**: Both subtract from the denominator independently. If a member has both a per-meeting waiver AND a leave covering the same meeting, the meeting is only subtracted once from the denominator in the Attendance Dashboard (they are counted separately: `eligible = total - waived - on_leave`)

**Attendance Dashboard** (`GET /meetings/attendance/dashboard`) now shows a `meetings_on_leave` count per member.

#### Training: Auto-Enrollment on Member Conversion

**Scenario**: A prospective member has been approved and converted to a full member — they should be automatically enrolled in the probationary training program.

**How It Works**:

1. When `transfer_to_membership()` is called (from the prospective member pipeline), the system looks for the org's default probationary program
2. First checks `organization.settings.training.auto_enroll_program_id` for an explicitly configured program. An inactive one is not used
3. Falls back to any active training program with "probationary" in the name
4. Skips the enrollment, and emails the training officers, when the member has not completed the program's prerequisites
5. Otherwise enrolls the member with the same rows as a manual enrollment: progress for each requirement, the first phase and the deadlines _(2026-12-22)_

**Manual Enrollment**: The training officer can enroll anyone into any program via `POST /api/v1/training/programs/enrollments` with a JSON body of `{"user_id": ..., "program_id": ...}` (the older `POST /api/v1/training/enrollments?user_id=…&program_id=…` was removed on 2026-11-04).

**Not working?** Check that:

- A training program exists with "probationary" in the name (or set `auto_enroll_program_id` in org settings)
- The program is `active = true` (only the name-based fallback checks this)
- The member has completed the program's prerequisite programs

#### Training: Incident-Based Requirements (Calls, Shifts, Hours)

**Scenario**: A department requires driver candidates to respond to 15 calls (10 transports), complete 5 shifts, with specific call type tracking.

**Configuration** (set on `TrainingRequirement`):

- `requirement_type`: `"calls"`, `"shifts"`, or `"hours"`
- `required_calls`: Total number of calls required (e.g. 15)
- `required_call_types`: Specific types to count (e.g. `["transport", "cardiac", "trauma"]`)
- `required_shifts`: Number of shifts required (e.g. 5)
- `required_hours`: Total hours (e.g. 40)

**Tracking**: Shift completion reports (`POST /api/v1/training/shift-reports`) auto-update requirement progress:

- SHIFTS: +1 per shift report
- CALLS: Counts matching call types from the report's `call_types` array
- HOURS: Adds `hours_on_shift` from the report

**Call type totals**: View `progress_notes.call_type_totals` on the requirement progress record for a breakdown by type.

#### Scheduled Tasks: When They Run, and Running One by Hand

**No crontab is needed.** The backend runs every scheduled task itself: the
certification alerts, the weekly checks, the monthly membership tier advance,
the scheduled department messages and all the others.

**When each task runs** _(2026-12-09)_: a daily, weekly or monthly task runs at
the time in its `SCHEDULE` entry (`backend/app/services/scheduled_tasks.py`),
on the department's timezone from organization settings, not the server's. At
startup, a daily task whose time has already passed that day, and which has not
run that day, runs once. One whose time is still to come waits for it, and a
weekly or monthly task waits for its day. Before 2026-12-09 every task ran at
startup and then every 24 hours (7 or 30 days) from then, so its hour followed
the last restart.

**See every task and its schedule**: `GET /api/v1/scheduled/tasks`, with
`admin.access` or `settings.manage`.

**Run one now**: `POST /api/v1/scheduled/run-task?task=<task id>`, signed in as
the System Owner (`system.run_tasks`). A task runs for the whole installation,
so no other position can start one. The request needs a signed-in session, so a
plain `curl` line in a crontab is refused.

#### Equipment Request: The Member Was Not Told It Was Decided

**Symptoms**: A quartermaster approved, declined or issued a member's request on **Quartermaster → Requests & Returns → Gear Requests**, but the member says nothing arrived.

Since 2026-09-28 each decision sends the member a bell entry linking to **My Issued Gear**, a web push if push is configured, and an email (never a text). The request's status and the quartermaster's note are always visible on **My Issued Gear → My Requests**, whatever else fails.

**Causes and checks, in order**:

1. **The department turned the notice off.** Under **Notifications → Notification Rules**, an **Equipment Request Update** rule that is switched off stops the bell entry, push and email together. With no rule it is on.
2. **The member is suspended or has left, or has no email address** — suspended and former members are skipped entirely; no address means no email.
3. **The member turned the email off.** **Equipment and inventory updates**, or the master **Email Notifications** switch, under **My Account → Notifications** stops the email only; the bell entry still arrives. A department can make it required under **Administration → Forms & Comms → Member Emails & Texts**.
4. **It was approved with Approve & fulfill now.** That path says nothing at approval; the member hears once, when the item is issued. If the fulfil dialog was abandoned, the member hears nothing until the request is fulfilled.
5. **Email is not working** — check the email configuration and the backend log.
6. **The API restarted at the wrong moment.** The notice runs after the response, inside the API process, and is not retried; if the process stopped in between, that notice is lost.

#### Membership: Editing Tier Requirements

**Scenario**: The training officer or secretary needs to change the meeting attendance percentage required for voting eligibility, or adjust tier benefits.

**Steps**:

1. View current config: `GET /api/v1/users/membership-tiers/config`
2. Update config: `PUT /api/v1/users/membership-tiers/config` with the full tier list
3. Each tier has `benefits` with: `voting_eligible`, `voting_requires_meeting_attendance`, `voting_min_attendance_pct`, `voting_attendance_period_months`, `training_exempt`, `training_exempt_types`, `training_exempt_non_riding_only`, `can_hold_office`

**Example**: To require 60% attendance over 6 months for active members to vote:

```json
{
  "benefits": {
    "voting_requires_meeting_attendance": true,
    "voting_min_attendance_pct": 60.0,
    "voting_attendance_period_months": 6
  }
}
```

#### Voting: Setting Up Proxy Voting

**Scenario**: A member cannot attend the meeting but the department allows proxy voting — another member should be able to vote on their behalf.

**Prerequisites**: Proxy voting must be enabled for the organization. Set `organization.settings.proxy_voting.enabled = true` via org settings. This is a department-level decision and is disabled by default.

**Steps**:

1. An officer with `elections.manage` permission calls `POST /api/v1/elections/{election_id}/proxy-authorizations` with:
   - `delegating_user_id`: the absent member
   - `proxy_user_id`: the member who will vote on their behalf
   - `proxy_type`: `"single_election"` (one-time) or `"regular"` (standing proxy)
   - `reason`: why the proxy is being authorized
2. The authorization is recorded with both member names, the authorizing officer, and a timestamp
3. When ballot emails are sent, the proxy holder is automatically CC'd on the absent member's ballot notification
4. The proxy casts the vote via `POST /api/v1/elections/{election_id}/proxy-vote` with their `proxy_authorization_id`
5. The system checks the _delegating_ member's eligibility and applies double-vote prevention against them
6. The hash trail shows: `is_proxy_vote=true`, who physically voted (`proxy_voter_id`), and on whose behalf (`proxy_delegating_user_id`)
7. To revoke before voting: `DELETE /api/v1/elections/{election_id}/proxy-authorizations/{id}`
8. View all authorizations: `GET /api/v1/elections/{election_id}/proxy-authorizations`

**Note**: A proxy authorization cannot be revoked after the proxy has cast the vote. The vote itself must be soft-deleted first. Proxy voting does NOT bypass the election's `eligible_voters` whitelist, position-specific role requirements, or double-vote prevention.

#### Voting: Bulk Voter Overrides

**Scenario**: The Secretary needs to grant voting overrides to multiple members at once (e.g., for a special election where several excused members were approved by board vote).

**Steps**:

1. Call `POST /api/v1/elections/{election_id}/voter-overrides/bulk` with:
   - `user_ids`: list of member UUIDs to override
   - `reason`: explanation for the bulk override (10–500 characters)
2. Each member is individually logged with `warning` severity in the audit trail
3. A summary audit event captures the full batch with all user IDs and the officer who granted them
4. Members who already have an override are skipped (no duplicates)

**Note**: Bulk overrides follow the same scope rules as individual overrides — they bypass tier/attendance checks only, NOT eligible_voters lists, role requirements, or double-vote prevention.

#### Meeting: Quorum Shows "No result"

**Symptoms**: The minutes list who attended, but **Quorum** reads **No result**.

**Causes and solutions**:

1. **No quorum is set.** It starts off, and nothing is calculated until a
   settings administrator chooses a percentage or a number of members under
   **Minutes → Settings → Quorum**.
2. **It was set after the roll was saved.** On the minutes page, select
   **Change the number needed**, then **Save and count again**. Saving the roll
   counts it again too, and so does approving the minutes.
3. **No roll was taken.** Minutes approved with nobody on the roll have nothing
   to count. Reopen them to add it.

See [Setting how many members make a quorum](./training/04-events-meetings.md#setting-how-many-members-make-a-quorum-2026-12-31).

#### Meeting: Quorum Count Looks Too Low

**Causes**:

- Members are on the roll as **Excused** or **Absent**, which never count.
- Your department does not count members who arrived late or left early, or
  Retired Life members. See **Minutes → Settings → Quorum → Who counts**.
- The meeting has its own number. The page then says **(this meeting only)**.

The line under the result says how the number needed was worked out, such as
_"50.01% of 40 active members = 21 required"_.

**For developers**: the department's figure is `settings.quorum_config`
(`enabled`, `type` of `percentage` or `count`, `threshold`), saved through
`PATCH /api/v1/organization/settings`. `PATCH` and `DELETE`
`/api/v1/minutes-records/{minutes_id}/quorum-config` set and clear one meeting's
own.

#### Training: Configuring Peer Skill Evaluation Sign-Offs

**Scenario**: The training officer wants to control who can sign off on skill evaluations — for example, only the shift leader can evaluate Attendant in Charge (AIC) skills, while only a driver trainer can evaluate driver trainees.

**Configuration** (set by training officer or chief on each SkillEvaluation record):

**Role-based** (`allowed_evaluators` JSON):

```json
{ "type": "roles", "roles": ["shift_leader", "driver_trainer"] }
```

Only users with one of these roles can sign off on this skill.

**User-specific**:

```json
{ "type": "specific_users", "user_ids": ["uuid1", "uuid2"] }
```

Only explicitly named users can evaluate.

**Default** (set to `null`): Any user with `training.manage` permission can sign off.

**Checking Permission**:

- `POST /api/v1/training/skill-evaluations/{skill_id}/check-evaluator` — returns whether the current user is authorized

#### Training: Certification Expiration Alert Pipeline

**Scenario**: Members with expiring certifications should receive tiered reminders, and training/compliance officers should be CC'd on escalating notifications when members are non-responsive.

**Alert Tiers**:

| Days Before Expiry | Alert Level   | CC Recipients                           |
| ------------------ | ------------- | --------------------------------------- |
| 90 days            | First notice  | Member only                             |
| 60 days            | Second notice | Member only                             |
| 30 days            | Urgent        | Member + Training officers              |
| 7 days             | Final warning | Member + Training + Compliance officers |
| Expired            | Escalation    | Member + Training + Compliance + Chief  |

**Triggering Alerts**:

- The backend sends these every day by itself (`cert_expiration_alerts`)
- `POST /api/v1/training/certifications/process-alerts` sends the department's due alerts at once, with `training.manage`
- Each tier is tracked per-record (`alert_90_sent_at`, etc.) — idempotent, won't re-send. Changing the record's expiration date clears the stamps, so the reminders start again for the new date
- If a reminder's email fails, it is tried again on the next three daily runs, without repeating the notice in the app

**Common Issue**: No alerts being sent — verify that training records have an `expiration_date` set and that the email service is configured.

#### Training: Using the Competency Matrix Dashboard

**Retired 2026-11-21** (owner decision). `GET /api/v1/training/competency-matrix`
has been removed and now answers `404`. No screen or MCP tool called it, and
it was a third grader of training requirements to keep in step with the
compliance matrix.

**Instead:**

- For who meets which requirement, use the compliance matrix
  (`GET /api/v1/training/compliance-matrix`, the Training → Compliance
  screen). It grades members the same way as the dashboard and My Training.
- For the skills heat map on the Training → Competency tab, the endpoint is
  `GET /api/v1/training/competency/department`. That view is a different
  feature, built on skills evaluations, and is unchanged.

#### Training: Calendar Integration & Double-Booking Prevention

**Scenario**: Training sessions should appear on the organization calendar and prevent double-booking at the same location.

**Creating a Training Session with Location**:

- Include `location_id` in the `POST /api/v1/training/sessions` request
- The system checks for overlapping events at that location before creating the training event
- If a conflict exists, the request returns `400` with the conflicting event name(s)

**Calendar View**:

- `GET /api/v1/training/sessions/calendar` — returns all training sessions with their linked Event data (dates, times, locations)
- Supports `start_after`, `start_before`, and `training_type` filters

**Generating a Cohort — Conflicts Are Per-Class, Not All-or-Nothing** _(2026-08-05)_:

- Generating a course cohort creates one event per class, so a room conflict on
  class 3 of 15 does **not** fail the whole generation. The other 14 are created,
  class 3 is created **without an event**, and the reason comes back as a warning
  on the response.
- The cohort detail page marks that class **No event**. Free up the room (or
  reschedule the class), then click **Create missing events** — it only fills
  gaps, and the `(cohort_id, course_class_id)` unique constraint means it can
  never duplicate a class no matter how often you run it.
- The **preview** step catches most of this first: it runs the same overlap check
  for any class that has its own `location_id` and reports conflicts before
  anything is created. A cohort-wide room (rather than a per-class one) is not
  covered by the preview — that conflict surfaces at generation, as a per-class
  warning.
- Rescheduling a cohort class updates its existing event, which is subject to the
  same double-booking rules as any other event edit.

**Hall Coordinator Separation**:

- Hall coordinators who manage facility bookings can use `GET /api/v1/events?exclude_event_types=training` to see only non-training events
- Double-booking prevention still applies across ALL event types — training sessions booked at a location will block other events from booking the same slot

#### Voting: Member Blocked Due to Meeting Attendance

**Symptoms**: An active member gets "attendance below minimum" when trying to vote

**Causes**:

1. The member's tier has `voting_requires_meeting_attendance: true` with a minimum percentage
2. The member hasn't attended enough meetings in the look-back period
3. Meeting attendance was not recorded (member was present but not marked)

**Solutions**:

- Check the member's tier in `Organization Settings > membership_tiers > tiers` — look at `benefits.voting_min_attendance_pct`
- Verify meeting attendance records: ensure the member is marked `present: true` in meeting attendee records
- Adjust the look-back period (`voting_attendance_period_months`) or lower the minimum if the policy was set too aggressively
- Alternatively, promote the member to a tier without attendance requirements

#### Training: Life Member Still Showing Pending Requirements

**Symptoms**: A life member is flagged for incomplete training requirements

**Causes**:

1. The member's `membership_type` hasn't been updated to the exempt tier
2. The tier's `training_exempt` setting is not enabled
3. Auto-advancement hasn't been triggered
4. The member still rides. The shipped Life tier excuses only members who don't ride (`training_exempt_non_riding_only`)

**Solutions**:

- Verify the member's tier: check `membership_type` on their profile
- Check `Organization Settings > membership_tiers > tiers` — the life tier should have `benefits.training_exempt: true`
- If the member has stopped riding, tick **No longer rides** on their Edit Member page. To excuse every life member, clear **Only members who don't ride** on the Life tier
- Confirm them on **Members → Tier Confirmations** if they have not been granted Life yet _(2026-12-26)_, or manually update via `PATCH /api/v1/users/{user_id}/membership-type`

#### Drop Notification: CC Recipients Not Receiving Email

**Symptoms**: Leadership or quartermaster didn't receive a copy of the drop notification

**Causes**:

1. Their position is not chosen under **Leaving Members**
2. The member holding that position has no email address
3. Email sending is disabled for the organization

**Solutions**:

- Check **Members Administration → Settings → Leaving Members → Copy these positions**. The Quartermaster and the Chief are chosen to begin with
- Add an address under **Copy these addresses** for anyone who should always receive a copy
- Verify email service is enabled: `Organization Settings > email_service > enabled`

#### Drop Notification: Personal Email Not Included

**Symptoms**: The drop notification was only sent to the department email, not the member's personal email

**Causes**:

1. The member has no `personal_email` on file
2. **Also send to the member's personal email** is off under **Leaving Members**

**Solutions**:

- Ensure the member's profile has a `personal_email` value set
- Check **Members Administration → Settings → Leaving Members → Also send to the member's personal email** is on

#### Drop Notification: Customizing the Email Template

**Tip**: The drop notification uses the `MEMBER_DROPPED` email template. Edit it at **Administration → Forms & Comms → Email Templates** to customize the subject, body, and styling. Available template variables: `{{member_name}}`, `{{organization_name}}`, `{{drop_type_display}}`, `{{reason}}`, `{{effective_date}}`, `{{return_deadline}}`, `{{item_count}}`, `{{total_value}}`, `{{performed_by_name}}`, `{{performed_by_title}}`.

#### Property Return Reminders: 30-Day or 90-Day Not Sending

**Symptoms**: A member was dropped more than 30 days ago but no reminder was sent

**Causes**:

1. The daily `property_return_reminders` task has not run since the member crossed the threshold. It runs once a day at 07:45 on the department's clock in the built-in scheduler, and at server start if that time has already passed and it has not run that day. Before 2026-09-24 nothing ran it at all, and reminders went out only when the process endpoint was called
2. The member has no outstanding items (all were returned)
3. The reminder was already sent previously (duplicate prevention)
4. The 30-day reminder was **superseded**: each run sends a member only the latest threshold they have passed, so a member first picked up after day 90 gets the 90-day reminder and never the 30-day one
5. The member was dropped before `status_changed_at` was tracked (legacy drops)
6. The member is no longer dropped — archived and reactivated members are not reminded

**Solutions**:

- Check the scheduler ran: look for `Scheduled task 'property_return_reminders' completed` in the backend log. To send now, call `POST /api/v1/users/property-return-reminders/process`
- Check the overdue list: `GET /api/v1/users/property-return-reminders/overdue`
- Verify the member still has active assignments/checkouts in the inventory system
- For legacy drops: update the member's `status_changed_at` to their actual drop date

#### Property Return Reminders: Overdue List Shows Returned Items

**Symptoms**: Items appear on the overdue list but the member already returned them

**Causes**:

1. Items were physically returned but not checked in / unassigned in the system
2. Officer forgot to process the return in the inventory module

**Solutions**:

- Unassign items: `POST /api/v1/inventory/items/{item_id}/unassign`
- Check in items: `POST /api/v1/inventory/checkout/{checkout_id}/checkin`
- Once all items are returned in the system, the member will no longer appear on the overdue list and no further reminders will be sent
- Once all items are returned, the member is automatically archived (see below)

#### Member Not Auto-Archived After Returning All Items

**Symptoms**: A dropped member returned all items but is still in `dropped_voluntary` or `dropped_involuntary` status

**Causes**:

1. Items were returned physically but not processed through the system (unassign / check-in)
2. There is still an active `ItemAssignment` or unreturned `CheckOutRecord` for the member
3. The member was not in a dropped status when items were returned

**Solutions**:

- Verify all items are unassigned: check `GET /api/v1/inventory/users/{user_id}/assignments?active_only=true`
- Verify all checkouts are returned: check active checkouts for the user
- Manually archive the member: `POST /api/v1/users/{user_id}/archive`

#### Prospect Creation or Transfer Blocked by Archived Member Match

**Symptoms**: Creating a prospect or transferring to membership returns 409 Conflict

**Causes**:

1. The prospect's email matches an archived (or active) member in the system

**Solutions**:

- If the person is a returning member: restore their archived profile from **Members → status filter: Archived → Reactivate** (or `POST /api/v1/users/{user_id}/reactivate`)
- If it's a genuinely different person who happens to share the email: update the archived member's email first, then retry
- Use `POST /api/v1/prospective-members/prospects/check-existing?email=...` to preview matches before creating

#### Cannot Reactivate Member

**Symptoms**: The Reactivate dialog (Members list or the member's profile) shows an error, or the reactivation endpoint returns one

**Causes**:

1. Member is not in `archived` status (only archived members can be reactivated)
2. Member was soft-deleted (`deleted_at` is set)

**Solutions**:

- Verify the member's current status — only `archived` members can be reactivated
- If the member is still in a dropped status, they are not archived and need no reactivation: open their profile, click the status badge, and change it to Active (or Probationary)
- If the member was soft-deleted, this requires direct database intervention

---

## Training Module

### Overview

The Training module manages courses, requirements, programs (pipelines), shift completion reports, self-reported training, and member visibility settings. Training data is accessible to individual members via their "My Training" page with configurable visibility settings per department.

**API Endpoints**: `/api/v1/training/`, `/api/v1/training/programs/`, `/api/v1/training/shift-reports/`, `/api/v1/training/submissions/`, `/api/v1/training/module-config/`

### Common Issues

#### Self-Reported Training: Submission Not Appearing for Review

**Symptoms**: Member submits training but officer doesn't see it in Review Submissions

**Causes**:

1. Submission is still in "draft" status
2. Officer doesn't have `training.manage` permission
3. Different organization context

**Solutions**:

- Confirm the member clicked "Submit" (not just "Save Draft")
- Verify the officer has `training.manage` permission assigned
- Ensure both the member and officer are in the same organization
- Refresh the Review Submissions page

#### Self-Reported Training: Auto-Approve Not Working

**Symptoms**: Submissions under the configured hour threshold are not auto-approved

**Causes**:

1. `auto_approve_under_hours` is set to null (disabled)
2. The submitted hours exceed the threshold
3. `require_approval` is set to true and overrides auto-approve

**Solutions**:

- Navigate to Review Submissions → Settings and verify auto-approve is configured
- Check the hour threshold value
- Ensure the submission's hours are strictly below the threshold

#### Shift Report: Pipeline Progress Not Updating

**Symptoms**: Filing a shift report doesn't update the trainee's requirement progress

**Causes**:

1. No enrollment_id was linked to the shift report
2. The trainee has no active enrollments
3. The enrollment's requirements don't include SHIFTS, CALLS, or HOURS types

**Solutions**:

- When creating a shift report, select the trainee's program enrollment from the dropdown
- Verify the trainee has an active program enrollment
- Check that the program's requirements include shift-based, call-based, or hour-based requirement types
- Look at the enrollment's requirement progress to confirm the types match

#### Shift Report: Trainee Can't See Report

**Symptoms**: Trainee doesn't see shift reports on their My Training page

**Causes**:

1. The `show_shift_reports` visibility setting is turned off
2. The report was filed for a different trainee

**Solutions**:

- Officers: Go to Training Administration → Settings & Data → Member Visibility and enable "Shift Reports"
- Verify the correct trainee was selected when filing the report

#### My Training Page: Missing Data Sections

**Symptoms**: Member's training page is missing sections (e.g., no shift stats, no certifications)

**Causes**:

1. Visibility settings have been turned off for those sections
2. No data exists for those sections yet

**Solutions**:

- Officers: Go to Training Administration → Settings & Data → Member Visibility to check which sections are enabled
- Data sections only appear when there is data to show — an empty certification list won't show the Certifications section
- Check that training records, shift reports, or enrollments exist for the member

#### Member Visibility: Changes Not Taking Effect

**Symptoms**: After toggling visibility settings, members still see/don't see certain data

**Causes**:

1. Settings weren't saved (the Save N Changes button was not clicked)
2. Browser cache showing stale data

**Solutions**:

- Click "Save N Changes" in the bar at the bottom after toggling settings
- Ask the member to refresh their browser
- Verify the settings took effect by checking GET `/api/v1/training/module-config/visibility`

#### Training Reports: Annual Report Shows No Data

**Symptoms**: Annual Training Report generates but all values are zero

**Causes**:

1. Date range doesn't match any training records or shift reports
2. No completed training records exist in the period
3. Members don't have training records linked to the organization

**Solutions**:

- Check the reporting period — default is current year (Jan 1 - Dec 31)
- Try "Last Year" if training was recorded in the prior year
- Verify training records exist with `completed_date` within the selected range
- For shift data, verify shift completion reports exist with `shift_date` in range

#### LOA Created But Training Requirements Not Adjusted

**Symptoms**: A Leave of Absence was created but the member's training requirements were not reduced

**Causes**:

1. The leave has `exempt_from_training_waiver = true` set
2. The auto-linked training waiver was not created (backend service error)
3. The department uses a 15-day rule (**Months on leave** on the compliance settings page) and the leave covers fewer than 15 days of any calendar month

**Solutions**:

- Check the leave record — if `exempt_from_training_waiver` is true, the LOA intentionally does not create a training waiver. Update the leave to disable this flag, or create a standalone training waiver from the Waiver Management page.
- Check `linked_training_waiver_id` on the leave — if null, the auto-link did not fire. Create a standalone training waiver manually.
- Check the **Months on leave** setting. A leave from Jan 20–Jan 31 (12 days) excuses all of January under the default, 12/31 of it under **15-day rule: proportional**, and none of it under **15-day rule: half**.

#### Duplicate Training Record Warning (Added 2026-02-23)

**Symptoms**: When creating a training record (single or bulk), the system warns about potential duplicates

**Cause**: A record with the same member + course name (case-insensitive) + completion date (±1 day) already exists.

**Solutions**:

- Review the warning — if this is truly a new record, proceed with creation
- If using bulk upload, set `skip_duplicates: true` to silently skip known duplicates
- The warning is informational; it does not block creation

#### Compliance Summary Card Shows Wrong Status

**Symptoms**: The green/yellow/red compliance indicator on a member's profile seems incorrect

**Causes**:

1. Stale data — the card reflects the last calculation
2. A waiver was recently created or deactivated
3. A certification just expired
4. The member's compliance profile sets its own thresholds or required requirements

**Status logic** _(2026-11-20)_: the card shows the member's standing on the
Compliance Matrix — the share of the requirements that grade them which are
met, against their compliance profile's thresholds or else the department's
(100% compliant / 75% at risk by default).

- **Green**: Compliant on the matrix
- **Yellow**: At risk on the matrix
- **Red**: Non-compliant on the matrix
- **Not Applicable**: no requirement grades the member

The Expiring Soon figures (expiring and expired certificates) are
informational and do not set the colour. An expired certificate lowers the
standing only through a requirement that grades it, so a card can read green
or yellow while it shows "(1 expired)" — for a certificate a renewal has
replaced, or one no requirement grades. Since 2026-12-15 (#5270) a
certificate's expiry is checked against today, so one that lapsed this month
no longer counts as met until the month ends.

**Solutions**:

- Compare the member's row on the Compliance Matrix: the card and the matrix
  use one rule, so they should agree
- Refresh the page to trigger a recalculation
- Check individual requirement progress to identify which requirements are not met
- Verify waiver adjustments are correctly applied (see **Training Administration > Overview > Training Waivers**)

#### Certification Expiration Alerts Not Sent

**Symptoms**: A certification is expiring but the member has not received alert notifications

**Causes**:

1. The alert for that tier was already sent (each tier sends only once)
2. The certification is more than 90 days away (alerts start at 90 days)
3. The member has email notifications disabled

**Solutions**:

- Check the training record's `alert_90_sent_at`, `alert_60_sent_at`, `alert_30_sent_at`, `alert_7_sent_at` fields — if already set, that tier was sent
- Verify the expiration date is within 90 days of today
- Check the member's email preferences and ensure email is enabled
- Run `POST /training/certifications/process-alerts/all-orgs` to trigger a manual alert processing

#### Rank Validation Shows Members With Unrecognized Ranks

**Symptoms**: Members appear in the rank validation list even though their rank seems correct

**Cause**: The member's rank does not match any of the department's operational ranks. Capital letters and spaces at either end do not matter; spelling does.

**Solutions**:

- Review the operational ranks under **Organization Settings → Ranks**
- Edit the member's profile to set their rank to an exact match
- If the rank should be valid, add it to the organization's operational ranks configuration

---

## Notifications Module

### Overview

The Notifications module manages notification rules (triggers and categories), delivery logging, and read tracking. Rules can be toggled on/off and notification logs track delivery status.

**API Endpoints**: `/api/v1/notifications/`
**Permissions**: `notifications.view` (read), `notifications.manage` (create/edit/delete rules)

### Common Issues

#### Error: Unable to create notification rule

**Message**: `"Unable to create the notification rule. Please check your input and try again."`

**Causes**:

1. Missing required fields (name, trigger_type, category)
2. Invalid trigger_type or category value
3. Missing `notifications.manage` permission

**Valid Configuration Values**:

| Field          | Valid Values                                                                                                                                    |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `trigger_type` | `event_reminder`, `training_expiry`, `suggestion_submitted`, `equipment_request_update`, `medical_screening_expiry`, `medical_clearance_digest` |
| `category`     | `events`, `training`, `scheduling`, `members`, `maintenance`, `general`                                                                         |
| `channel`      | `in_app`, `email`                                                                                                                               |

The API also accepts `schedule_change`, `new_member`, `member_dropped`,
`maintenance_due`, `election_started`, `form_submitted`, `action_item_assigned`,
`meeting_scheduled` and `document_uploaded`. No notification reads a rule with
one of those triggers yet, so the rule is stored but changes nothing. The rule's
`enforced` field is `false` when that is the case.

---

#### Notification Rule Toggle Not Persisting

**Symptoms**: Toggling a rule on/off reverts after page refresh

**Causes**:

1. API call to toggle endpoint failing silently
2. Network issue preventing the update

**Solutions**:

- Check browser console for API errors (F12 -> Console)
- Verify the rule ID is valid
- Confirm `notifications.manage` permission is assigned

---

## Skills Testing Module Issues

### Validation & Permissions _(2026-08-08)_

#### A member ran a test but the candidate's requirement is still incomplete

**Cause**: Working as designed. Examining is open to every member, but an
official result run by someone without `training.manage` is a **submission, not
a record** until a training officer validates it. Until `validated_at` is set it
credits no pipeline requirement, spends no attempt against `max_attempts`, and
is excluded from `GET /summary` (pass rate, average score).

**Fix**: An officer opens **Training Administration > Evaluations > Skills Test Records**, filters
`pending_validation=true`, reads the scorecard, and clicks **Validate**. The
count waiting is the **Needs Validation** card on **Skills Test Templates** (officers
only, shown even at 0); clicking it opens Test Records filtered to them.

#### "You cannot validate a test you are the candidate in"

**Cause**: Separation of duties (CS-8). Without it an officer could have a peer
"examine" them and then sign off their own pass — the same certification fraud
the examiner-side check prevents, one hop removed.

**Fix**: A different officer validates it. There is no override.

#### Validate is refused with a `400`

Four distinct causes, all deliberate:

| Detail message                                                          | Cause                            |
| ----------------------------------------------------------------------- | -------------------------------- |
| "Practice attempts are never recorded, so there is nothing to validate" | `is_practice = 1`                |
| "Cannot validate a voided test"                                         | The result was already withdrawn |
| "Only a completed test has a result to validate"                        | Status is not `completed`        |
| Separation-of-duties message                                            | The caller is the candidate      |

Validating an **already-validated** test is not an error — it is idempotent and
returns the result unchanged, which matters when two officers work the same
queue.

#### Historical results appeared in the validation queue

**Cause**: The `20260808_0001` backfill did not run. Every official result
predating this feature was officer-run (only officers could create them), so the
migration sets `validated_at = COALESCE(completed_at, updated_at)` and
`validated_by = examiner_id` for every completed, non-practice test.

**Fix**: Confirm the migration applied. Note that on deployments where
`create_all()` materialized `skill_tests` with the columns already present, the
migration returns early by design — but in that case the table is new and there
is no history to backfill. If a populated database is missing the backfill,
re-run it rather than mass-validating through the UI, which would attribute every
sign-off to whoever clicked.

```sql
UPDATE skill_tests
   SET validated_at = COALESCE(completed_at, updated_at),
       validated_by = examiner_id
 WHERE validated_at IS NULL AND is_practice = 0 AND status = 'completed';
```

#### The candidate search returns nothing / is missing entirely

`GET /training/skills-testing/candidates` is a **lookup, not a listing**:

| Symptom                         | Cause                                                                                                           |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| No results until you type       | `q` is required, minimum **2** characters. There is no request that returns the roster                          |
| `422` on a query of spaces      | Whitespace-only queries are refused before the `LIKE` runs — they clear `min_length` but would match everything |
| Only 15 results, silently       | `CANDIDATE_SEARCH_MAX_RESULTS = 15`, truncated without notice. Type more of the name                            |
| `%` or `_` behaves literally    | `LIKE` wildcards are escaped. A bare `%` would otherwise return the whole roster                                |
| `403` / the field never renders | It needs `training.view` **or** `training.manage`. The baseline member position may carry neither               |
| A known member does not appear  | Only `status = ACTIVE`, `deleted_at IS NULL`, same organization                                                 |

Matching is on the concatenated display name, so a fragment can sit anywhere —
`"john s"` matches John Smith.

#### A practice test cannot be finished, and every retry fails

**Cause**: Fixed 2026-08-08. The pre-submit save on the review screen sends
`elapsed_seconds`, which `update_test` refuses on a completed test. If a
completion landed server-side but its response never reached the client, every
retry failed permanently against a test that had in fact gone through.

**Fix**: Both finalize paths now show the existing results instead of retrying,
and surface the server's own message rather than a fixed string. If you see this
on an older build, the test is complete — reload it from the records list.

### Template Issues

#### Cannot Publish Template — "Template must have sections with criteria"

**Cause**: The template has no sections, or all sections are empty (no criteria defined).

**Fix**:

1. Navigate to the template editor.
2. Add at least one section with at least one criterion.
3. Save the template.
4. Try publishing again.

#### Cannot Edit Archived Template

**Cause**: Archived templates are retired and read-only.

**Fix**: If you need a modified version, duplicate the archived template (which creates a new draft copy), then edit the duplicate.

#### Template Version Changed Unexpectedly

**Cause**: When structural fields (sections, criteria, scoring configuration) of a published template are modified, the system auto-increments the version to preserve historical test integrity.

**Note**: This is expected behavior. Historical test results always reference the template version they were administered under.

### Test Issues

#### Cannot Create Test — "Template not found or not published"

**Causes**:

1. The selected template is in `draft` status
2. The template has been archived
3. The template belongs to a different organization

**Fix**:

- Verify the template is published: open **Skills Testing**, then the templates list, and check its status
- If the template is in draft, publish it first
- If archived, duplicate it and publish the copy

#### Cannot Update a Completed or Cancelled Test

**Cause**: Tests with `completed` or `cancelled` status are locked and cannot be modified.

**Fix**: If the test was completed in error, create a new test session for the same candidate and template.

#### Test Shows FAIL But Score Exceeds Passing Percentage

**Cause**: The template has "Require All Critical" enabled, and at least one required (critical) criterion was not scored as passed.

**How It Works**: When "Require All Critical" is on, the candidate must meet BOTH conditions:

1. Score ≥ passing percentage
2. All required criteria passed

If any required criterion fails, the result is **FAIL** regardless of the score.

**To Verify**: View the test details and check the section results for any required criteria marked as not passed.

#### Candidate Not Appearing in Test Dropdown

**Causes**:

1. The member does not belong to your organization
2. The member's account is deactivated or deleted

**Fix**:

- Check the member's organization and status in **Members > Directory**
- Ensure the member has an active account

#### Score Calculation Seems Wrong

**How Scoring Works**: The score is calculated as:

```
percentage = (total points earned across all sections / total possible points across all sections) × 100
```

**Note**: Scoring uses **point-based calculation**. Each criterion has a configurable point value (default 1). The percentage is calculated from total points, not simple criterion count.

**Troubleshooting**:

1. Check the template's section/criteria structure — ensure all criteria and point values are defined correctly
2. View the test detail to see the per-section point breakdown
3. Verify the template's passing percentage matches expectations
4. Remember that non-critical criteria that are unchecked show as "Not Completed" (not "FAIL")

#### Statement Criteria Not Saving Text

**Cause**: Statement criteria require text input from the candidate. If the text field appears but the response isn't saved, ensure the criterion type is set to `statement` in the template builder.

**Fix**: Edit the template, navigate to the section containing the criterion, and verify its type is `statement`. Save and republish the template.

#### Practice Test Results Appearing in Official Records

**Cause**: This should not happen. Practice tests are tagged with a `practice` flag and are excluded from official compliance calculations.

**Fix**: If a practice test result is incorrectly counted toward compliance, verify the test was created in practice mode. Training officers can delete incorrectly categorized test records from the test detail page.

#### Cannot Delete a Test Record

**Causes**:

1. You don't have the `training.manage` permission
2. The test belongs to a different organization

**Fix**: Only training officers/admins with `training.manage` permission can delete test records. Contact your training officer if you need a record removed.

### Summary Cards Issues

The summary is the row of cards on **Training Administration > Evaluations >
Skills Test Templates** _(corrected 2026-10-06 — there is no separate summary dashboard)_.

#### Pass Rate or Avg Score Shows "—"

**Cause**: There is nothing to measure yet. Both figures count only
**validated**, completed, non-practice, non-voided tests, so a department whose
results are all still awaiting sign-off reads "—", as does one that has run none.

**Fix**: Validate the waiting results — the **Needs Validation** card links to
them.

#### Pass Rate, Avg Score and Needs Validation Are Missing or "—" for Me

**Cause**: Working as designed. Those figures are officer-only (`training.manage`);
a member sees the Templates and Tests This Month cards and "—" for the rest.

---

## Public Outreach Request Pipeline Issues

The Public Outreach Request Pipeline allows community members to submit event requests (fire safety demos, station tours, school visits, etc.) through a public form. Department coordinators manage requests through a configurable workflow with assignment, scheduling, comments, and email notifications.

---

### Problem: Event Request Form Not Appearing on Public Page

**Symptoms**:

- Public form URL (`/f/:slug`) returns 404 or blank page
- Form exists in admin but isn't accessible publicly

**Possible Causes & Solutions**:

1. **Form not marked as public**
   - Go to **Forms > [Your Form]** and ensure **Public Access** is toggled on
   - The form must have `is_public: true` and a `public_slug` set

2. **Form integration not configured**
   - The form needs an `EVENT_REQUEST` integration type to feed into the pipeline
   - Check **Forms > Integrations** and verify the form is linked to the Event Request system

3. **Outreach types not configured**
   - If the form dropdown shows no outreach types, go to **Events Administration → Settings → Public Requests → Types & roles** and add at least one type (e.g., "Fire Safety Demo", "Station Tour")
   - Each type needs a `key` (lowercase_snake_case) and a display `label`

---

### Problem: Submitted Request Not Appearing in Admin Tab

**Symptoms**:

- Community member submitted a request but coordinator doesn't see it
- Event Requests tab shows empty or outdated list

**Possible Causes & Solutions**:

1. **Missing permission**
   - The coordinator needs the `events.manage` permission to see the Event Requests tab
   - Check **Administration → Role Management** and ensure the user's role includes `events.manage`

2. **Status filter hiding request**
   - The admin tab may be filtering by status — check that "All" or "Submitted" is selected in the status filter
   - New requests arrive with status `submitted`

3. **Request went to a different organization**
   - Multi-tenant setups: the form's `organization_id` must match the coordinator's organization
   - Verify the form is scoped to the correct department

---

### Problem: Default Coordinator Not Being Auto-Assigned

**Symptoms**:

- New requests arrive with no assignee
- Coordinator field is blank on submitted requests

**Possible Causes & Solutions**:

1. **Default assignee not configured**
   - Go to **Events Administration → Settings → Public Requests → Handling** and select a **Default Coordinator** from the member dropdown
   - This sets `request_pipeline.default_assignee_id` in organization settings

2. **Assigned member no longer active**
   - If the default coordinator was deactivated or removed, assignments silently fail
   - Update the default coordinator to an active member

3. **Email notification not received**
   - Even if assigned, the coordinator may not receive the email if email triggers are disabled
   - Check **Events Administration → Settings → Public Requests → Emails** and ensure "On Submitted" has `notify_assignee: true`
   - Verify SMTP is configured correctly (**Organization Settings → Email**)

---

### Problem: Cannot Schedule Event — Room Double-Booking Error

**Symptoms**:

- "This location has a conflicting event at the selected time" error when scheduling
- Schedule button is disabled or returns an error

**Possible Causes & Solutions**:

1. **Room is already booked**
   - The system checks for overlapping events at the same location using `LocationService.check_overlapping_events()`
   - View the room's calendar to find the conflict and choose a different time or room
   - Use the room/location selector in the Schedule dialog to see availability

2. **No locations configured**
   - If the location dropdown is empty, go to **Locations** and add rooms/spaces
   - Each location needs a name and capacity; the system uses `location_id` for booking checks

3. **Calendar event not created**
   - When scheduling, the "Create Calendar Event" option is on by default
   - If unticked, the confirmed date is recorded but no Event record is created on the main calendar
   - The Event record is what enables QR code check-in, RSVP, and attendance tracking

---

### Problem: Comment Thread Not Showing or Comments Lost

**Symptoms**:

- Comments added but not visible when reopening the request
- Activity log shows status changes but no comments

**Possible Causes & Solutions**:

1. **Comments are stored as activity entries**
   - Comments use the `EventRequestActivity` model with `action="comment"`
   - They appear in the activity log alongside status changes — look for entries marked with a message icon
   - Comments are distinct from `reviewer_notes` (a single field) — the thread is the activity log

2. **Empty comment submitted**
   - The comment input requires at least 1 character (validated by `EventRequestComment` schema, `min_length=1`)
   - Whitespace-only comments may be trimmed and rejected

---

### Problem: Email Templates Not Sending or Template Variables Not Replaced

**Symptoms**:

- Scheduled email not delivered to requester
- Email body shows `{{contact_name}}` literally instead of the person's name

**Possible Causes & Solutions**:

1. **SMTP not configured**
   - Email sending requires a working SMTP configuration
   - Check **Organization Settings → Email** for SMTP host, port, credentials
   - Test with a manual email send first

2. **Email trigger disabled for this status change**
   - Each status transition has an independent toggle in **Events Administration → Settings → Public Requests → Emails**
   - For example, `on_scheduled.enabled` must be `true` for the "Scheduled" notification to fire
   - Check both `notify_requester` and `notify_assignee` sub-toggles

3. **Template variables not recognized**
   - Supported variables include: `{{contact_name}}`, `{{organization_name}}`, `{{outreach_type}}`, `{{event_date}}`, `{{status}}`, `{{status_link}}`
   - Variables use double curly braces — single braces or spaces inside braces won't match
   - Custom variables can be passed via the `additional_context` field when manually sending

4. **Template not active**
   - Templates have an `is_active` flag — deactivated templates won't auto-send
   - Check the template list in **Events Administration → Settings → Public Requests → Emails** and ensure the template is enabled

---

### Problem: Cannot Cancel or Postpone a Request

**Symptoms**:

- Cancel/postpone buttons not visible
- Error when trying to cancel from the public status page

**Possible Causes & Solutions**:

1. **Request already in terminal state**
   - Requests with status `declined`, `cancelled`, or `completed` cannot be cancelled or postponed
   - Only active statuses (`submitted`, `in_progress`, `scheduled`) support cancel/postpone

2. **Public cancellation disabled**
   - The public status page shows a "Need to cancel this request?" link only if `can_cancel: true`
   - This is set by the backend based on the current status — terminal states disable it

3. **"We could not cancel your request. Try again." on the public status page** _(2026-12-01)_
   - The cancel did not go through; the request is unchanged. Try again later
   - Before 2026-12-01 a failed cancel replaced the page with "Request Not Found" instead (see below)

4. **Postpone without a new date**
   - Postponing is valid with or without a new date — the system supports both
   - If no new date is given, the request shows "A new date has not been set yet" on the public status page
   - To resume a postponed request, use "Resume Work" which transitions it back to `in_progress`

---

### Problem: Public Status Page Shows "Request Not Found"

**Symptoms**:

- Community member clicks their status link but sees the error page
- Token-based URL returns 404

**Possible Causes & Solutions**:

1. **Invalid or expired token**
   - Each request gets a unique `status_token` — the URL is `/event-request/status/:token`
   - If the token was regenerated or the request was deleted, the old link is invalid

2. **Incorrect URL**
   - The status link must include the full token — partial tokens won't match
   - Use **Copy status link** on the request page to get the correct URL, or **Email status link** to send it to the requester (2026-12-13)

3. **Request was hard-deleted**
   - Soft-deleted or cancelled requests should still be viewable on the status page
   - If the database record was manually deleted, the token lookup will fail

4. **It appeared right after pressing "Yes, Cancel Request"** (before 2026-12-01)
   - A failed cancel used to replace the page with this error. Reload the link: the request is still there. Since 2026-12-01 the failure shows "We could not cancel your request. Try again." under the reason box

---

### Problem: Pipeline Tasks Not Visible on Public Status Page

**Symptoms**:

- Coordinator has completed several pipeline tasks but the public page doesn't show progress
- Task progress bar and checklist are missing

**Possible Causes & Solutions**:

1. **Public progress visibility is off (this is the default)**
   - Go to **Events Administration → Settings → Public Requests → Handling** and toggle **Public Progress Visibility** on
   - This setting controls whether the `task_progress` data is included in the public status response
   - Many departments prefer to keep planning details internal — this is intentional

2. **No tasks configured**
   - If the pipeline has no tasks defined, there's nothing to show
   - Add tasks in **Events Administration → Settings → Public Requests → Handling** (e.g., "Chief Approval", "Volunteer Signup", "Equipment Prep")

---

### Problem: Pipeline Task Order Not Saving

**Symptoms**:

- Reordered tasks in Settings but they revert on page reload
- Up/down arrows don't persist the new order

**Possible Causes & Solutions**:

1. **Settings save failed silently**
   - After reordering, the settings page should auto-save — check for network errors in the browser console
   - Manually click Save if auto-save isn't configured

2. **Conflicting settings update**
   - Another admin may have saved settings simultaneously, overwriting the reorder
   - The settings use a deep-merge approach — task array order comes from the latest save

---

### Sample Public Education Programs

The following examples can be used as templates when setting up public outreach programs in the Event Request pipeline. These are common program types offered by fire departments and emergency services organizations.

#### Fire Safety Demonstration

**Outreach Type Key**: `fire_safety_demo`
**Description**: Live fire extinguisher training and kitchen fire safety demonstration for community groups. Typically 45-60 minutes.
**Typical Audience**: Corporate offices, senior living communities, school staff
**Suggested Pipeline Tasks**:

1. Review request and confirm date availability
2. Chief/President approval
3. Email volunteer signup to department
4. Confirm minimum 2 volunteers
5. Prep equipment checklist (extinguishers, burn pan, PPE, handouts)
6. Send "How to Find Us" / directions email (if at station)
7. Day-before reminder to volunteers and requester

**Sample Email Template — Confirmation**:

> Subject: Your Fire Safety Demo is Confirmed — {{event_date}}
>
> Dear {{contact_name}},
>
> Your fire safety demonstration has been scheduled for {{event_date}}. Here's what to expect:
>
> - **Duration**: Approximately 60 minutes
> - **What We Cover**: Fire extinguisher use (hands-on), kitchen fire prevention, smoke alarm placement, escape planning
> - **What to Provide**: An open outdoor area (parking lot) approximately 20×20 feet, access to a power outlet
> - **Participants**: We recommend groups of 10-30 for hands-on training
>
> Please have participants wear closed-toe shoes. We'll bring all equipment.
>
> Questions? Reply to this email or call us at [department phone].

---

#### Station Tour

**Outreach Type Key**: `station_tour`
**Description**: Guided tour of the fire station including apparatus bay, equipment overview, and meet-the-crew. 30-45 minutes.
**Typical Audience**: Scout troops, daycare/preschool groups, birthday parties, school field trips
**Suggested Pipeline Tasks**:

1. Review request and confirm station availability
2. Assign tour guide (on-duty crew or volunteer)
3. Confirm audience size and age group
4. Prep station (clean bay, stage kid-friendly equipment)
5. Send directions and parking information email
6. Day-before reminder

**Sample Email Template — Directions**:

> Subject: Directions to {{organization_name}} — Your Station Tour on {{event_date}}
>
> Dear {{contact_name}},
>
> We're looking forward to your group's visit! Here are the details:
>
> - **Address**: [Station Address]
> - **Parking**: Free parking is available in [lot location]. Please do not block the apparatus bay doors.
> - **Entrance**: Enter through the [front/side] door. A crew member will meet your group.
> - **Duration**: Approximately 30-45 minutes
> - **Tips for Kids**: Wear comfortable shoes. The bay floor can be slippery. Children must be accompanied by an adult at all times.
>
> **Important**: If we receive an emergency call during your tour, crew members will need to respond immediately. A backup guide will continue the tour, or we can reschedule the remaining portion.

---

#### School Visit / Classroom Presentation

**Outreach Type Key**: `school_visit`
**Description**: Age-appropriate fire safety education at the school. Includes stop-drop-roll, escape planning, 911 education, and optional apparatus display.
**Typical Audience**: Elementary schools (K-5), after-school programs
**Suggested Pipeline Tasks**:

1. Review request — confirm school, grade level, number of students
2. Chief/President approval
3. Coordinate with school administration (point of contact, schedule, access)
4. Assign presenter(s) and optional apparatus driver
5. Email volunteer signup to department
6. Prepare age-appropriate materials (coloring books for K-2, worksheets for 3-5)
7. Confirm apparatus availability if bringing engine/truck
8. Send confirmation to school contact with arrival time and setup needs

**Sample Email Template — School Confirmation**:

> Subject: Fire Safety Visit Confirmed — {{event_date}}
>
> Dear {{contact_name}},
>
> We're excited to visit your school! Here's our plan:
>
> - **Date**: {{event_date}}
> - **Arrival Time**: We'll arrive 15 minutes early for setup
> - **Presentation**: ~30 minutes per group (adjust for age level)
> - **Apparatus Display**: [Yes/No] — If yes, we'll need a flat area to park the engine where students can safely walk around it
> - **Materials**: We'll bring age-appropriate handouts and take-home materials for every student
>
> **What we need from you**:
>
> - A gym, cafeteria, or outdoor area for the presentation
> - Access to a power outlet (for our projector, if indoors)
> - Student count per session
> - A school staff member present during the presentation
>
> Please share any specific topics you'd like us to cover or any student needs we should be aware of (sensory sensitivities to sirens, mobility considerations, etc.).

---

#### CPR / First Aid Class

**Outreach Type Key**: `cpr_first_aid`
**Description**: Hands-on CPR and basic first aid class for community members. Usually 2-3 hours. May include AED training.
**Typical Audience**: Community groups, youth organizations, corporate teams, parent groups
**Suggested Pipeline Tasks**:

1. Review request — confirm group size (max 12 per instructor)
2. Verify instructor certifications are current
3. Chief/President approval
4. Assign certified instructor(s)
5. Calculate equipment needs (1 manikin per 3 participants)
6. Email volunteer signup for assistant instructors
7. Order certification cards if offering official certification
8. Send pre-class information email (what to wear, what to bring)
9. Day-before confirmation to requester and instructors

---

#### Smoke Detector Installation Program

**Outreach Type Key**: `smoke_detector_install`
**Description**: Free smoke detector installation and battery replacement for residents, especially seniors and low-income households. 15-30 minutes per home.
**Typical Audience**: Individual homeowners, neighborhood associations, senior communities, housing authorities
**Suggested Pipeline Tasks**:

1. Review request — confirm address and number of homes
2. Verify smoke detector inventory (request from supply if needed)
3. Assign installation team (minimum 2 members)
4. Schedule route if multiple homes
5. Confirm with homeowner(s) — day/time and access needs
6. Complete installation and record serial numbers
7. Send follow-up email with maintenance reminders

---

#### Community Open House / Recruitment Event

**Outreach Type Key**: `open_house`
**Description**: Department open house with apparatus display, equipment demonstrations, recruitment information, and family-friendly activities. 2-4 hours.
**Typical Audience**: General public, potential recruits, families
**Suggested Pipeline Tasks**:

1. Select date and obtain Chief/President approval
2. Form planning committee (assign committee lead)
3. Email department — request volunteers and activity ideas
4. Book apparatus for static display
5. Coordinate food/refreshments (donations or budget approval)
6. Prepare recruitment materials and applications
7. Create promotional flyer and social media posts
8. Send press release to local media
9. Set up and assign volunteer stations day-of
10. Post-event follow-up: collect contact info from interested recruits

---

## Admin Hours Module Issues

### QR Code Clock-In Not Working

#### Problem: Scanning QR code shows "Category not found"

**Cause**: The QR code URL contains a category ID that has been deleted or belongs to a different organization.

**Fix**:

1. Go to **Administration → Admin Hours** and verify the category exists
2. Regenerate the QR code from the **QR Codes** tab and reprint
3. Ensure the QR code URL matches your current domain (check after domain changes)

#### Problem: Clock-out button not appearing

**Cause**: No active clock-in session found for the current user in any category.

**Fix**:

1. Verify you have an active (unclosed) session — check **My Hours** page for an "Active" indicator
2. If the session was started more than 24 hours ago, it may have been auto-closed by the system. Submit a manual entry instead
3. If you accidentally closed the browser, your session is still active on the server. Return to the clock-in page

#### Problem: Hours pending approval but no reviewer

**Cause**: No user with `admin_hours.manage` permission is assigned to review entries.

**Fix**:

1. Go to **Administration → Role Management** and ensure at least one role has `admin_hours.manage`
2. Check the category's **auto-approve** settings — entries below the approval threshold are auto-approved
3. If the category has a high approval threshold, consider lowering it for routine administrative tasks

#### Problem: Manual entry rejected with "Overlapping session"

**Cause**: The submitted time range overlaps with an existing clock-in/clock-out session or another manual entry.

**Fix**: Check **My Hours** for existing entries on that date. Adjust the start/end times to avoid overlap, or delete the conflicting entry first if it was entered in error.

---

## Scheduling Shift Pattern Issues

### Problem: "Shift template not found" when generating from pattern

**Cause**: The pattern references a template that was either never linked or has been deleted.

**Fix**:

1. Edit the pattern and verify a template is selected in the template dropdown
2. If the error says "no template linked," select a template and save
3. If the error says "template was deleted," create a new template or link an existing one

## Backend Logging & Observability

### Understanding Request IDs

Every completed request is logged with a request id, and the same id is
returned to the browser in the `X-Request-ID` response header:

```
GET /api/v1/events → 200 (42ms) [rid=<id>]
```

```bash
# Find the log line for one request
docker compose logs backend | grep "rid=<id>"

# Find requests that took a second or longer
docker compose logs backend | grep -E "\([0-9]{4,}ms\)"
```

### Problem: Sentry not receiving error reports

Sentry covers the **backend only**. The frontend has no Sentry client, so an
error that happens in a member's browser never reaches it.

Keep it off unless your department has a signed Business Associate Agreement
with Sentry: error reports go to a third party and can carry member or health
information (see `wiki/Configuration-Environment.md`).

**Fix**:

1. Verify `SENTRY_ENABLED=true` **and** `SENTRY_DSN` are both set in your
   `.env` file. With either missing, the backend does not start Sentry and says
   nothing about it.
2. Restart the backend, then read its startup log:
   ```bash
   docker compose logs backend | grep -i sentry
   ```
   `Sentry SDK initialized` means it is running. `Failed to initialize Sentry
SDK:` is followed by the reason. A separate `python -c` inside the container
   cannot tell you either way: it starts a new interpreter, which never
   initializes Sentry.
3. Check that the DSN's host is reachable from the backend container.

---

## Organization Settings Issues

### Problem: SMTP test email fails after changing settings

1. Save first. The settings are read for every message, so nothing needs a restart.
2. Send a test from **Organization Settings → Email**.
3. For Gmail, use an app password. For Microsoft 365, use the app registration. See [Email & SMTP Configuration](#email--smtp-configuration).

### Problem: Storage provider switch loses existing files

**Important**: Switching file storage providers (e.g., from Local to S3) does **not** automatically migrate existing files. Before switching:

1. Download/backup all existing files
2. Copy the files to the new location, keeping their paths
3. Switch the provider in settings

### Problem: Members cannot sign in with the new provider

Turning on Google, Microsoft or Authentik sign-in **adds** a way in. Passwords
keep working, and a member without a matching account in the provider signs in as
before. A provider never creates an account: the member's email address must
already be on the roster.

If the provider's own settings are wrong, members see `/login?error=…`. The codes
are under [OAuth Sign-In Failures](#oauth-sign-in-failures-2026-05-29).

## Member ID Card Issues

### Problem: QR Code Not Scanning

**Causes**:

1. Screen brightness too low for scanner to read
2. QR code too small on screen

**Fix**:

- Increase screen brightness to maximum
- Zoom in on the QR code or use the print feature (`Ctrl+P`) to produce a physical card at standard ID card dimensions
- The QR code encodes the member's **badge code** (for example `MB-7KQ2W9HXRT`; before 2026-10-05 it encoded the member id) — ensure your scanner application supports plain text QR codes
- A badge printed or reissued under an old code stops scanning after **Reissue badge** on the member's ID card page; print a new card

### Problem: Barcode Scanner Not Finding Member

**Causes**:

1. The barcode scanner page is not open
2. The scanned barcode doesn't match any member in the current organization

**Fix**:

- Navigate to the barcode scanner page from the Member ID Card page
- Verify the member's account is active and belongs to your organization
- The barcode is Code 128 of the member's server-issued badge code (`MB-` plus ten characters). Scans are resolved by the server (`POST /member-badges/resolve`), so the scanner needs a network connection
- "No member found" for an **old** badge (membership number, short id, old phone-card QR) means an officer turned **Accept old badges** off (Members → select → Print ID Cards, bottom of the page). Reprint the card, or turn the setting back on while cards are reissued
- Lookups are limited to 120 a minute per address; a long queue behind one scanner can briefly be refused

### Problem: Print Layout Not Matching ID Card Dimensions

**Fix**: The print stylesheet is optimized for standard ID card size. Ensure your browser print dialog has:

- Paper size: auto or custom (3.375" × 2.125")
- Margins: None or Minimum
- Background graphics: Enabled (for department branding colors)

### Problem: Printing CR80 cards for a plastic card printer

Members → select → **Print ID Cards** produces a PDF with one page per card side. In the printer driver choose the CR80 / ID-1 card size and print at 100% or "Actual size" — "Fit to page" shrinks the barcode below what scanners read. For **Front and back**, turn on two-sided printing, or print and flip by hand. Cards are black-only, so they print the same on monochrome and colour ribbons. Use **Test card** to check alignment before a run.

---

## Dynamic Import / Chunk Load Issues

### Problem: Page Shows Blank or "Loading chunk failed" After Deployment

**Symptom**: After a new deployment, users see a blank page, a loading spinner that never resolves, or a console error: `Loading chunk XXXX failed`.

**Cause**: When a new version is deployed, Vite generates JS/CSS files with new content hashes. Users with cached `index.html` still reference old asset filenames that no longer exist on the server.

The app handles this on its own. When part of a page fails to load, it:

1. Catches chunk load failures
2. Retries the import up to 3 times with cache-busting query parameters
3. Forces a page reload as a last resort

**User workaround**: Hard refresh (`Ctrl+Shift+R`) or clear browser cache.

**Server-side prevention**: The nginx configuration sends `Cache-Control: no-cache` for `index.html` so browsers always fetch fresh asset references on page load.

---

## Platform Analytics Issues

### Problem: Analytics Data Not Populating

**Causes**:

1. No usage data exists yet (new deployment)
2. The user does not hold `settings.manage`

**Fix**: Zeros on a new installation are correct. The figures fill in as members sign in and use the app.

### Problem: Platform Analytics shows fewer Total Users than the member list _(2026-12-03)_

**Cause**: The four **User Adoption** figures (**Total Users**, **Active Users**, **Adoption Rate**, **New Users**) and the sign-in chart now count current members only: Active and Probationary accounts. Members marked Inactive, Suspended, On Leave, Retired, Dropped or Archived are left out. Before, every account that had not been deleted counted, so members who had left lowered the **Adoption Rate** as if they had not yet started using the platform.

**Fix**: None needed. The membership list can still show members in other statuses; the adoption figures are meant to be about current members.

---

## Brute-Force & Rate Limiting Issues

### Problem: Login shows "Too many attempts" even after waiting

**Cause**: The frontend enforces client-side rate limiting on the login and forgot-password pages. After multiple rapid submissions, a cooldown timer prevents further attempts.

**Fix**: Wait for the countdown timer to reach zero. The default cooldown is 30 seconds after 5 rapid attempts. The timer is displayed on the login form.

**If the issue persists**: The backend also enforces IP-based and per-user rate limiting. A suspicious IP address is blocked for 15 minutes by default (`SUSPICIOUS_IP_BLOCK_SECONDS`). This is separate from the account lockout below.

---

### Problem: Pages load slowly or show 503 from one station address _(2026-10-05)_

The bundled proxies bound each address at `limit_conn 400` and the API zone at 50 requests a second with `burst=600 delay=100`: the first 100 requests of a burst pass at once and the rest queue at 50 a second instead of being refused. (Before 2026-10-05 the limits were 10 concurrent and 10 a second, burst 20, so one member's dashboard load could lose most of its requests to 503.) A proxy configuration you copied before that still carries the old numbers. The sign-in limits (nginx `login_limit`, the backend's `rate_limit_login`: 5 a minute) are unchanged brute-force controls, so the sixth member to sign in at a station within a minute is asked to wait; see KNOWN_LIMITATIONS.

---

### Problem: Sign-in fails after repeated incorrect passwords

**Cause**: The backend can temporarily lock the account after repeated failed
attempts. It returns the generic incorrect-credentials message by default;
the explicit lockout message only appears with `ACCOUNT_LOCKOUT_REVEAL=true`.

**Fix**:

1. Wait for the account lockout to expire (15 minutes by default, configured by `ACCOUNT_LOCKOUT_DURATION_MINUTES`)
2. Ensure you are using the correct credentials
3. If you've forgotten your password, use the "Forgot Password" flow (also rate-limited, but separate from login)
4. Contact your administrator if the lockout persists — they can review security alerts in the Security Monitoring dashboard

---

## Navigation & Module Enablement Issues

### Problem: Navigation shows pages for disabled modules

Both menus leave out modules that are switched off. The list is read when the app loads, so reload the page after changing **Organization Settings → Modules**.

---

## Frontend Cache Refresh Issues

### Problem: App shows old version after deployment

**Status (Improved)**: A proactive cache-refresh detection system has been added. The `useAppUpdate` hook periodically checks if a newer version has been deployed by comparing build ids. When a new version is detected, an `UpdateNotification` bar appears prompting the user to refresh.

**If the notification doesn't appear**: Hard refresh with `Ctrl+Shift+R` or clear the browser cache. For PWA installs, close and reopen the app.

**For administrators**: Each build writes a `/version.json` file with its build id, which the running app compares with its own.

---

## Security Alert & Audit Issues

### Problem: Security alerts not appearing in the dashboard

Security Alerts shows only your department's alerts. A failed sign-in
against a real account is attributed to that account's department, and on a
single-department installation every alert is. On an installation hosting several
departments, a brute-force alert against a username that matches no account
belongs to no department and is not shown anywhere (see
`docs/KNOWN_LIMITATIONS.md`).

---

### Problem: Audit log export returns empty

The export is filtered by `event_type`, `event_category`, `severity` and a
range of log ids (`start_id`, `end_id`), returns 1,000 rows unless `limit` says
otherwise (10,000 at most), and covers your own department only. It needs
`audit.export` and a recent confirmation of your password. A filter that matches
nothing gives an empty file: clear the filters and try again.

---

### Problem: Audit log integrity check fails after archival

**Cause**: After audit archival (which moves old entries to cold storage), the hash chain may need to be rebuilt.

**Fix**: Archival itself does not break the chain. If the check still fails, find
out why before changing anything: a mismatch can mean that a row was altered.
[Audit log troubleshooting](../wiki/Security-Audit-Logging.md) covers the checks.

A rebuild repairs only old rows written before the chain was keyed. It never
rewrites a keyed row. It stays switched off until a server operator sets
`AUDIT_ALLOW_CHAIN_REHASH=true`, and then
`POST /api/v1/security/audit-log/rehash` needs the `audit.export` permission and
a fresh sign-in confirmation. `backend/scripts/rehash_audit_chain.py` does the
same from the command line. Set the variable back to `false` afterwards.

---

## Accessibility & Theme Issues

### Problem: A red error notice will not go away (2026-12-19)

**Status (By design)**: Since #5467 an error notice (toast) stays on screen until it is closed. Success and info notices still close after about four seconds. A timed error could be missed entirely by a member using a screen magnifier, who sees only part of the screen at a time (WCAG 2.2.1), and the error is the notice that says what to fix.

**To close it**: select the **X** beside the message (accessible name **Close this notice**). From inside an open dialog, **Tab** past the dialog's last control reaches each open notice's **X**, then wraps back into the dialog; closing a notice from the keyboard returns focus to where it came from.

**A notice that lists many items** (a pattern generation's unfilled seats, an import's skipped rows) is capped at the screen height — on a phone, between the header and the bottom bar — and scrolls inside itself, with the **X** pinned at its top.

**Notices are removed at sign-out**, including the automatic sign-out after inactivity, and when a different member signs in on the browser, because an error can name other members (an election package's failed recipients, say) and station computers are shared (#5470). A notice that survives a sign-out is a bug, not expected behaviour.

---

## Email Notification Templates Issues

### Problem: Email templates page not visible in navigation

The page is **Administration → Forms & Comms → Email Templates**. It requires `settings.manage`.

## Session & Login Resilience Issues

### Problem: A request is answered 409 `LB-AUTH-012` _(2026-10-05)_

Two tabs refreshed the same session at once; one rotated the tokens first and the other got this code instead of being treated as token theft. The app retries with the new cookies. Nothing is revoked and nobody needs to sign in again. If a member sees it as an error, a reload picks it up.

### Problem: A "sign-out not confirmed" screen covers the app _(2026-10-05)_

Signing out asks the server three times to end the session. If none is confirmed (server or network down), the screen is blocked, because the session cookies are still live. Close every browser window on that computer and choose **Try signing out again** once the connection is back. The block survives a reload by design.

### Problem: "Items held offline" notice with Send as me / Discard _(2026-10-05)_

Equipment checks, shift reports or submissions queued before 2026-10-05 carry no owner, so they are held rather than sent under whoever is signed in now. Only the member who queued them should choose **Send as me**; **Discard** deletes them. Entries queued after the upgrade are tagged with their member and sent only when that member is signed in.

## Training Registry & Import Issues

### Problem: How to list available training registries

Run the generator at the repository root:

```bash
python generate_registry.py --list
```

It prints the registries (NFPA, NREMT, Pro Board and others) without writing any files.

---

## MySQL Connection Resilience

### Problem: Application errors during brief MySQL outages

**Cause:** Transient MySQL outages (container restart, network blip, resource pressure) caused connection pool errors that propagated as HTTP 500 responses.

The database connection pool includes:

- Automatic reconnection on stale connections
- Health check queries (`SELECT 1`) before reusing connections
- Configurable pool pre-ping to detect dead connections

**Action required:** None. The backend builds its database URL from the `DB_*` variables and always checks a connection before using it.

## Getting Help

### Self-Service Resources

1. **This Troubleshooting Guide** - Comprehensive solutions
2. **Error Message Documentation** - [`ERROR_MESSAGES_COMPLETE.md`](./ERROR_MESSAGES_COMPLETE.md)
3. **Enum Conventions** - [`ENUM_CONVENTIONS.md`](./ENUM_CONVENTIONS.md)
4. **Security Documentation** - [`SECURITY_IMAGE_UPLOADS.md`](../SECURITY_IMAGE_UPLOADS.md)

### Diagnostic Information to Gather

When reporting an issue, include:

**1. Error Details**:

```
- Exact error message (copy/paste or screenshot)
- When did it occur? (during which step)
- Can you reproduce it? (steps to reproduce)
```

**2. Environment**:

```bash
# Browser
- Name and version (Chrome 120, Firefox 121, etc.)

# Backend version
docker compose exec backend python -c "from app.core.config import settings; print(settings.VERSION)"

# Database status
docker compose exec mysql mysql -uroot -p"$MYSQL_ROOT_PASSWORD" -e "SELECT VERSION();"

# Container status
docker compose ps
```

**3. Recent Logs**:

```bash
# Backend logs (last 100 lines)
docker compose logs --tail 100 backend > backend_logs.txt

# Frontend logs (browser console)
# Press F12, go to Console tab, screenshot errors
```

**4. Network Information**:

```bash
# Test connectivity
curl http://localhost:3001/health

# Check CORS
curl -H "Origin: http://localhost:3000" \
  -H "Access-Control-Request-Method: POST" \
  -H "Access-Control-Request-Headers: Content-Type" \
  -X OPTIONS \
  http://localhost:3001/api/v1/onboarding/start
```

---

### Contact Support

**For Administrators**:

1. Check logs first (see Diagnostic Information above)
2. Review this troubleshooting guide
3. Check GitHub Issues: https://github.com/thegspiro/the-logbook/issues
4. File new issue with diagnostic information

**For Users**:

1. Contact your organization administrator
2. Provide error message and steps to reproduce
3. Include screenshots if helpful

---

## Appendix: Common Scenarios

### Scenario 1: Cannot Complete Onboarding

**Symptoms**: Stuck on one step, can't progress

**Diagnostics**:

```bash
# Check session status
curl http://localhost:3001/api/v1/onboarding/status

# Check backend logs for errors
docker compose logs --tail 50 backend | grep ERROR
```

**Solutions**:

1. Try refreshing the page (F5)
2. Check browser console for errors (F12)
3. Clear browser cache and cookies
4. Return to /onboarding/start. Do not press **Reset Progress** unless the installation holds nothing you need: it deletes everything

---

### Scenario 2: Email Not Sending

**Symptoms**: Test email fails, no error in inbox

**Checklist**:

- [ ] SMTP credentials correct?
- [ ] Using app password (Gmail/Outlook)?
- [ ] Port matches encryption (587=TLS, 465=SSL)?
- [ ] Server address correct?
- [ ] Firewall allowing outbound SMTP?
- [ ] Email in spam folder?

**Test Manually**:

```bash
# Install swaks (SMTP test tool)
sudo apt-get install swaks

# Test SMTP connection
swaks --to test@example.com \
  --from your-email@gmail.com \
  --server smtp.gmail.com:587 \
  --tls \
  --auth LOGIN \
  --auth-user your-email@gmail.com \
  --auth-password your-app-password
```

---

### Scenario 3: Slow Performance

**Symptoms**: Pages load slowly, requests timeout

**Diagnostics**:

```bash
# Check resource usage
docker stats

# Check database size
docker compose exec mysql mysql -uroot -p"$MYSQL_ROOT_PASSWORD" \
  -e "SELECT table_name, ROUND(((data_length + index_length) / 1024 / 1024), 2) AS 'Size (MB)' FROM information_schema.tables WHERE table_schema = 'intranet_db' ORDER BY (data_length + index_length) DESC LIMIT 10;"

# Check slow queries
docker compose logs backend | grep -E "\([0-9]{4,}ms\)"
```

**Solutions**:

1. Increase container resources
2. Look for slow queries (see [Slow Queries](#slow-queries))
3. Set `HIPAA_AUDIT_RETENTION_DAYS` if the audit log is very large; never delete its rows by hand
4. Check network latency

---

## Prospective Members Module Issues

### Board, Bulk Actions & Cross-Tenant Guards _(2026-08-08)_

#### The kanban board is missing applicants that exist in the table view

**Cause**: The board groups applicants into stage columns **client-side**, and it
was requesting `DEFAULT_PAGE_SIZE` (25) — the same page the table uses. Any
department with more than 25 active applicants saw a board assembled from a
fraction of them, with column counts to match and nothing on screen saying so.
Switching over from the table also carried whatever page the table had been left
on, so the board's contents depended on where the coordinator had been.

**Fix**: Fixed. The board now requests `KANBAN_PAGE_SIZE` (**200**, the ceiling
`GET /prospects` accepts), switching views refetches instead of inheriting the
other view's page, and beyond 200 the board renders a truncation notice with the
true per-column counts.

**If it still happens on a current build**: check that the pipeline really has
fewer than 200 active applicants, and that `returned_prospects` /
`truncated` in the `GET /pipelines/{id}/kanban` response agree with what is on
screen.

#### `MissingGreenlet` from the kanban endpoint

**Cause**: The shared list/kanban mapper reads the pipeline name and step
progress. The kanban query did not eager-load those relationships, and a lazy
load from the async response path **raises** rather than merely being slow.

**Fix**: The kanban query loads the same relationships the list query does. If
you add a field to `ProspectListResponse`, add its relationship to **both**
queries — the shared mapper is what makes them impossible to diverge on shape,
not on loading.

#### A bulk rejection wiped the coordinator notes

**Cause**: Before 2026-08-08 bulk actions were a client-side loop, and the
rejection reason was sent through `PUT /prospects/{id}` as `notes` — so it
**overwrote** the coordinator notes on every selected record.

**Fix**: `POST /prospects/bulk-status` records the reason in the **activity log**
and never touches the `notes` column. Historical overwrites are not recoverable
from the notes field itself; the prior values are in the prospect's activity /
audit history.

#### An applicant in a bulk action is reported as "not found" but clearly exists

**Cause**: Almost always the caller's **own** prospect record. Bulk ids arrive in
the request body, where the router's path-parameter privacy guard cannot see
them, so both bulk endpoints filter the caller's own record explicitly and report
it as not found — deliberately indistinguishable from a non-existent id. An id
from another organization reports identically, so the endpoint is not a
cross-tenant existence oracle.

#### "Advance" now returns `409` where it used to return `200`

**Cause**: This is the fix, not a regression. `advance_prospect` used to return
the untouched prospect when there was nowhere to advance to — already at the
final stage, or no current stage — so the endpoint answered `200`, the UI said
"Advanced", and a `membership_pipeline.prospect_advanced` **audit entry was
written for a movement that never occurred**.

**Fix**: Both no-op cases raise, the endpoint answers `409`, and the audit event
is written only after a real advance.

> **Auditing note.** `prospect_advanced` entries written **before 2026-08-08**
> may describe advances that never happened. When reconstructing a membership
> decision from that period, cross-check the applicant's stage history rather
> than trusting the audit entry alone.

#### Creating or updating a prospect returns `400` "referring member"

**Cause**: `referred_by` must name a member of **your** organization. It is the
one client-supplied foreign key these paths accept, and it is copied onto the
new member as `User.referred_by_user_id` at conversion — so an unvalidated id
does not merely dangle on the application, it lands in the `users` table and
outlives it.

The message is deliberately generic: a real id from another organization and an
invented one are indistinguishable, so the endpoint cannot be used to probe
another tenant's roster.

**Also note**: these two endpoints previously surfaced this — and the existing
"Invalid pipeline" rejection — as a `500`. A `400` here is the correction.

**Legacy records**: a prospect created before this validation may carry an
out-of-org referrer. Conversion **drops** it and logs a warning rather than
failing — legacy data must not block a member being elected.

### Inactivity Timeout Not Triggering

**Symptoms**: Applicants stay active despite no activity beyond the configured timeout period.

**Causes**:

1. Inactivity timeout not configured for the pipeline
2. Timeout preset set to "never"
3. Per-stage override extending the timeout beyond expected
4. The backend's scheduled tasks are not running

**Solutions**:

**Check pipeline inactivity configuration:**

1. Navigate to Prospective Members → Pipeline Settings
2. Scroll to "Inactivity Timeout Configuration"
3. Verify a timeout preset is selected (not "never")
4. If using custom, verify the custom days value is set

**Check per-stage overrides:**

- Open each stage's configuration (pencil icon in Pipeline Builder)
- Look for "Custom timeout for this stage" checkbox
- A stage with a very long override can keep applicants active longer than the pipeline default

**Check backend logs:**

```bash
docker compose logs backend 2>&1 | grep -i "inactivity\|timeout\|deactivat"
```

---

### Applicants Incorrectly Marked Inactive

**Symptoms**: Active applicants with recent activity being marked inactive prematurely.

**Causes**:

1. `last_activity_at` not being updated on certain actions
2. Per-stage timeout too short
3. Warning threshold set too high

**Solutions**:

**Verify activity timestamps:**

1. Open the applicant's detail drawer
2. Check "Last Activity" in the metadata section
3. If the timestamp is outdated despite recent actions, check backend logs for errors

**Adjust warning threshold:**

1. Pipeline Settings → Inactivity Timeout Configuration
2. Warning threshold slider controls when amber warnings appear (default: 80%)
3. Consider increasing the threshold if false positives are common

---

### Cannot Reactivate an Applicant

**Symptoms**: Reactivate button doesn't work or returns an error.

**Causes**:

1. User doesn't have `prospective_members.manage` permission
2. Applicant has been purged (permanently deleted)
3. Backend API endpoint returning error

**Solutions**:

**Check permissions:**

Open **Administration → Role Management** and check that one of the member's
positions includes `prospective_members.manage`.

**Check if applicant still exists:**

- Purged applicants are permanently deleted and cannot be reactivated
- The individual would need to resubmit an interest form to start a new application

**Check backend logs:**

```bash
docker compose logs backend 2>&1 | grep -i "reactivat"
```

---

### Pipeline Statistics Not Updating

**Symptoms**: Stats bar shows stale numbers or counts don't match visible applicants.

**Causes**:

1. The page was opened before the change
2. Inactive applicants are left out of the figures on purpose

**Solutions**:

**Refresh data:**

1. Click the browser refresh button or press F5
2. The stats bar fetches fresh data on each page load

**Understand stats annotations:**

- Statistics include **active applicants only**
- Inactive, rejected, and withdrawn applicants are **excluded** from conversion rate and averages
- The "Near or Past Timeout" count shows applicants past the warning threshold, including those past the limit
- The "Inactive" count shows deactivated applicants

---

### Purge Operation Safety

**Important**: Purging applicants is a **permanent, irreversible** operation.

**Before purging:**

1. Review the list of inactive applicants carefully
2. Consider reactivating any that may have legitimate reasons for inactivity
3. Note that purged applicant data cannot be recovered
4. The purge confirmation modal will show the count and warn about permanent deletion

**Data privacy note:**

- Purging helps comply with data minimization principles
- Old applicant records contain private information (name, email, phone, documents)
- Regular purging reduces the impact of potential security incidents

---

### Withdraw Action Not Appearing

**Symptoms**: The "Withdraw" button is missing from the applicant detail drawer or table action menu.

**Causes**:

1. Applicant is not in `active` or `on_hold` status
2. User does not have `prospective_members.manage` permission

**Solutions**:

- Withdraw is only available for applicants with `active` or `on_hold` status
- Rejected, converted, and inactive applicants cannot be withdrawn
- Check that the user's role includes `prospective_members.manage`

---

### Withdrawn Applicant Tab Empty

**Symptoms**: The "Withdrawn" tab shows no applicants even though withdrawals were performed.

**Solutions**:

1. Check that the correct pipeline is selected in the pipeline filter
2. Refresh the page — the withdrawn tab fetches data when first selected
3. Use the search field on the withdrawn tab to locate specific applicants

---

### Election Package Not Auto-Created

**Symptoms**: An applicant reaches an election stage but their record shows no
election package.

**Check**:

1. The applicant is **in** the election stage, not only next in line for it.
2. The backend log around the time they were advanced:

```bash
docker compose logs backend | grep -i "election.package"
```

---

### Election Package Stuck in Draft

**Symptoms**: The coordinator edited the election package but cannot submit it for ballot.

**Causes**:

1. The "Mark Ready for Ballot" button may be disabled due to a pending save
2. API error when updating package status

**Solutions**:

**Save first, then submit:**

1. Click "Save Draft" to persist coordinator notes and supporting statement
2. Then click "Mark Ready for Ballot" to change status to `ready`

**Check for errors:**

- Look for error toasts or the store's `error` field
- Check backend logs for validation failures on the election package endpoint

---

### Election Package Not Visible in Elections Module

**Symptoms**: Package is marked as "ready" but the secretary cannot see it in the Elections module.

**Solutions**:

- The Elections module queries the `GET /api/v1/prospective-members/election-packages?status=ready` endpoint
- Verify the package status is actually `ready` (not still `draft`)
- Ensure the pipeline_id filter (if any) matches the correct pipeline

### A Converted Member Did Not Receive Their Target Role

**Symptoms**: An applicant had a **Target Role**, but after conversion the new member holds only the default member position.

**Causes**:

1. **The conversion was automatic, and the role was not applied.** Open the applicant's **Activity Log**. A `target_role_not_applied` entry means the member who chose the role is no longer active or no longer holds every permission it grants — or the role was saved before 2026-09-30, when the chooser was not recorded. Assign the position by hand from the member's profile.
2. **The applicant was added between 2026-09-24 and 2026-09-29 through Add Applicant.** Those saves dropped the Target Role, so none was stored. Assign it by hand.
3. **Nothing stored one before 2026-09-24.** Every earlier conversion granted the default position only.

**Related — 403 "You cannot assign a role that grants permissions beyond your own."** on Add Applicant, the drawer's contact editor, or a **Convert to Member** whose dialog names a **Target Role**, means the chosen position grants a permission you do not hold. The attempt is reported to security monitoring.

A coordinator converting an applicant whose stored role a Chief chose is refused differently. Converting with the stored role answers 403 "This applicant's target position grants permissions beyond your own. Choose positions you can grant, or ask someone who holds them to convert this applicant." and is not reported to security monitoring, because the coordinator did not choose that role. Choosing **No specific role** in the Convert dialog alone does not help: with no role sent, the stored role is applied and checked. Either ask someone who holds those permissions to convert, or clear the stored role first — open the applicant's drawer, click **Edit**, set **Target Role** to **No specific role**, **Save** — then convert, and have someone who holds the permissions assign the position afterwards.

### Convert Says the Applicant Cannot Be Converted Yet

**Symptoms**: **Convert to Member** (or the automatic conversion after a pipeline's final stage) is refused with "This applicant cannot be converted yet: …".

**Cause**: Since 2026-09-28 conversion waits for every stage marked required in the applicant's pipeline to be completed. A skipped stage does not count; optional stages never hold it. The message names the stage. On a **Multi-Signer Approval** stage it lists who has not signed: "Approval still needed from: chief, president."

**Solutions**:

1. Have the named officers sign. They sign from **Sign-offs** (`/prospective-members/sign-offs`), reached from the dashboard's "waiting on your sign-off" row — there is no sidebar link.
2. Complete the named stage from the applicant's drawer.
3. If the department does not actually enforce that stage, open **Pipeline Settings**, edit the stage, untick **This stage is required (cannot be skipped)**, then **Skip** it on the applicant. Stages are required by default, so a pipeline built without thought for the flag can hold every conversion.

---

## Elections Module Issues

### Election Cannot Be Closed

**Symptoms**: Clicking "Close Election" returns an error or does nothing.

**Possible Causes & Solutions**:

1. **Election is not OPEN**: Only OPEN elections can be closed. If the election is still in DRAFT status, you must open it first via the "Open Election" button.

2. **Election not found**: Verify the election exists and belongs to your organization.

---

### Double-Voting Error

**Symptoms**: User receives "Database integrity check: You have already voted" error.

**Explanation**: This is the database's own protection working correctly. Unique indexes on the votes table refuse a second vote even when two arrive at the same moment.

**For anonymous elections**: The system tracks votes by `voter_hash` (HMAC-SHA256 of user_id + election_id + per-election salt). Even though `voter_id` is NULL, duplicate detection works via the hash.

**For non-anonymous elections**: Duplicate detection uses `voter_id` directly.

---

### Results Not Showing After Election Closes

**Symptoms**: The election has ended but the page says "Results will be available when the election is closed."

Results appear as soon as the election is closed, whether at its scheduled end
or early by an officer. If they are missing, check that the election really is
**Closed**, then reload the page.

---

### Cannot Update Election While Open

**Symptoms**: Attempting to update election fields returns "Cannot update X for open election".

**Explanation**: When an election is OPEN, only `end_date` can be modified (to extend voting time). This restriction prevents changing voting rules, eligibility, or other configuration during active voting.

To make broader changes, use the "Rollback Election" feature to return to DRAFT status, then make changes and re-open.

---

### Invalid Voting Method Error

**Symptoms**: Creating or updating an election returns "Invalid voting method" error.

**Valid Values**:

- `voting_method`: `simple_majority`, `ranked_choice`, `approval`, `supermajority`
- `victory_condition`: `most_votes`, `majority`, `supermajority`, `threshold`
- `runoff_type`: `top_two`, `eliminate_lowest`

---

### Candidate Position Rejected

**Symptoms**: Adding a candidate returns "Position 'X' is not defined for this election".

**Explanation**: If the election defines specific positions, candidates must be assigned to one of those positions. Check the election's positions list and ensure the candidate's position matches exactly.

---

### Results Visibility Toggle Missing for Open Elections

**Symptoms**: The "Show Results to Voters" / "Hide Results from Voters" button is not visible when the election is OPEN.

**Explanation**: This is intentional. Revealing live results during active voting enables strategic voting and undermines election integrity. The toggle is only available for DRAFT and CLOSED elections.

---

## Meeting Minutes Module Issues

### Minutes Sections Not Loading

**Symptoms**: Minutes detail page shows no sections or shows stale data.

**Causes**:

1. Template had no sections defined when minutes were created
2. Sections JSON is empty or malformed in the database
3. Frontend not parsing `sections` array from API response

**Solutions**:

**Check if sections exist in the database:**

```sql
SELECT id, title, JSON_LENGTH(sections) AS section_count
FROM meeting_minutes
WHERE id = 'YOUR_MINUTES_ID';
```

**If sections are empty, regenerate from template:**

1. Note the meeting type of the minutes
2. Delete and recreate the minutes using the correct template
3. Or manually add sections via the "Add Section" button in the detail page

---

### Cannot Edit Approved Minutes

**Symptoms**: Every field is read-only on approved minutes.

**Explanation**: Approved minutes are locked to preserve the record.

**If a correction is needed**: a holder of `minutes.manage` chooses **Reopen**
and gives a reason. The minutes return to draft and must be circulated and
approved again. The earlier approval and the reason stay in the audit log.

---

### Publish Button Not Appearing

**Symptoms**: The minutes page has no **Publish to Documents** button.

1. **Minutes not approved**: only approved minutes can be published. Check the status badge at the top of the page.
2. **Already published**: the button then reads **Re-publish to Documents**.
3. **Missing permission**: publishing needs `minutes.manage`.

---

### Template Not Auto-Selected

**Symptoms**: Creating new minutes doesn't auto-select a template for the chosen meeting type.

**Possible Causes & Solutions**:

1. **No default template for that meeting type**: Check that a template with `is_default = true` exists for the selected meeting type.

2. **Templates not loaded**: Refresh the page and try again. The template list is fetched when the create modal opens.

**Create a default template:**

- Navigate to Minutes page
- Templates are auto-created on first access for each meeting type
- If missing, check backend logs for template creation errors

---

### Section Reordering Not Saving

**Symptoms**: Reordering sections with up/down arrows reverts after page refresh.

**Solution**: After reordering sections, click the "Save" button. Reordering changes are held in local state until explicitly saved.

---

### Published Minutes Missing Formatting

**Symptoms**: Published document in Documents module shows plain text without formatting.

**Possible Causes**:

1. HTML content was not generated properly during publish
2. Section content contained unescaped special characters

**Check the published document:**

```sql
SELECT id, title, content_html IS NOT NULL AS has_html
FROM documents
WHERE source_type = 'generated'
  AND source_id = 'YOUR_MINUTES_ID';
```

If `has_html` is 0, try re-publishing the minutes.

---

## Documents Module Issues

### System Folders Not Appearing

**Symptoms**: Documents page shows no folders on first load.

**Explanation**: System folders are auto-created on first access. If they don't appear:

1. **Refresh the page** — The first API call triggers folder initialization
2. **Check backend logs:**

```bash
docker compose logs backend | grep "initialize_system_folders"
```

3. **Check database:**

```sql
SELECT name, is_system FROM document_folders
WHERE organization_id = 'YOUR_ORG_ID'
ORDER BY sort_order;
```

Expected: SOPs & Procedures, Policies, Forms & Templates, Reports, Training Materials, Meeting Minutes, General Documents, Member Files, Apparatus Files, Facility Files, Event Attachments, Member Separations, Finance, History and Medical Screening. Some of these are visible only to officers of that area.

---

### My Personal Folder Not Appearing

**Symptoms**: Member cannot find their personal document folder.

**Explanation**: Per-member folders are created lazily under the "Member Files" system folder on first access.

**Solutions**:

1. **Use the My Folder endpoint**: Navigate to Documents and look for "Member Files" > your name
2. **Check via API**: `GET /api/v1/documents/my-folder` returns your personal folder (creates it if it doesn't exist)
3. **Check permissions**: Members need `documents.view` permission to access their folder

---

### Apparatus/Facility/Event Folders Not Appearing

**Symptoms**: No document folders appear for a specific apparatus, facility, or event.

**Explanation**: Hierarchical folders are created lazily on first access, not when the parent entity is created.

**Solutions**:

1. **Access the folders endpoint**:
   - Apparatus: `GET /api/v1/apparatus/{id}/folders` — creates Photos, Registration & Insurance, Maintenance Records, Inspection & Compliance, Manuals & References sub-folders
   - Facilities: `GET /api/v1/facilities/{id}/folders` — creates Photos, Blueprints & Permits, Maintenance Records, Inspection Reports, Insurance & Leases, Capital Projects sub-folders
   - Events: `GET /api/v1/events/{id}/folder` — creates the event folder
2. **Refresh the page** after first access to see newly created folders
3. **Check the parent system folder exists**: Member Files, Apparatus Files, and Facility Files should appear as system folders in the Documents page

---

### Folder Access Denied

**Symptoms**: User gets 403 error when trying to access a document folder.

**Explanation**: Each folder has a visibility: `organization` (everyone), `leadership` (officers), or `owner` (the folder's owner only).

**Solutions**:

1. **Check folder visibility**: Member personal folders are `owner` visibility — only the member and admins can access them
2. **Check your role**: Leadership-restricted folders require an officer-level role
3. **Admins**: Users with `documents.manage` permission can access all folders regardless of visibility

---

### Cannot Delete a Folder

**Symptoms**: Delete button returns "Folder not found or is a system folder" error.

**Explanation**: System folders cannot be deleted, renamed or moved. Only folders that members created can be.

---

## Events Module Issues

### Event Creation Fails

**Symptoms**: Creating an event returns an error or the form doesn't submit.

**Possible Causes & Solutions**:

1. **Missing required fields**: Ensure title, event type, start date, and end date are all provided.

2. **End date before start date**: Event end time must be after the start time.

3. **Location double-booking**: If booking prevention is enabled, the selected location may already be reserved for the chosen time slot. Choose a different location or time.

4. **Missing `events.manage` permission**: Check that your user role includes `events.manage` permission.

---

### Event Duplication Not Working

**Symptoms**: "Duplicate Event" button on the detail page returns an error or nothing happens.

**Possible Causes & Solutions**:

1. **Missing permission**: User needs `events.manage` permission to duplicate events.

2. **API error**: Check the browser console (F12) for specific error messages from the `POST /events/{id}/duplicate` endpoint.

3. **Network issue**: Verify backend connectivity.

---

### Event Attachments Upload Fails

**Symptoms**: Uploading an attachment to an event returns an error.

**Possible Causes & Solutions**:

1. **File too large**: The limit is 25 MB. A reverse proxy of your own can have a lower one; see [An upload larger than 1 MB fails](#problem-an-upload-larger-than-1-mb-fails-with-413-request-entity-too-large).

2. **Invalid file type**: PDF, Word, Excel, PowerPoint, plain text, CSV and images are accepted. The content is checked, so renaming a file does not help.

3. **Event not found**: Ensure the event ID is valid and belongs to your organization.

4. **Missing permission**: User needs `events.manage` permission to upload attachments.

5. **"The file list could not be refreshed. Reload the page to see it."** _(2026-12-01)_: the upload worked ("_name_ attached" appears first); only the list reload failed. Reload the page instead of attaching the file again. Before 2026-12-01 this case said "The file could not be attached", and a second upload left the file listed twice.

---

### Recurring Event Not Generating Occurrences

**Symptoms**: A recurring event was created but individual occurrences don't appear in the calendar.

**Possible Causes & Solutions**:

1. **Recurrence pattern misconfigured**: Check that the recurrence interval, frequency (daily/weekly/monthly/yearly), and end conditions are set correctly.

2. **End date already passed**: No occurrence is made after the series ends.

3. **Too long a series**: Every occurrence is created when the series is saved, and one series can hold at most 365.

---

### Event Edit Page Shows Blank Form

**Symptoms**: Navigating to the edit page shows an empty form instead of pre-populated event data.

**Possible Causes & Solutions**:

1. **Event not found**: The event ID in the URL may be invalid. Check the URL path.

2. **Permission issue**: User may not have `events.manage` permission to edit events.

3. **Network issue**: The API call to fetch event details may have failed. Check browser console.

---

### RSVP Not Working

**Symptoms**: Members cannot RSVP to events or RSVP count is wrong.

**Possible Causes & Solutions**:

1. **RSVP deadline passed**: Check if the event has an RSVP deadline that has expired.

2. **RSVP limit reached**: The event may have reached its maximum RSVP capacity. Admins can use RSVP override to bypass limits.

3. **Missing `events.view` permission**: Users need at least view permission to RSVP.

### "Attendance for this event has been finalized, so … is no longer available"

**Symptoms**: Saving an event, cancelling or deleting it, rescheduling a cohort class, or scheduling an event request is refused with "Attendance for this event has been finalized, so <action> is no longer available. A department leader can reopen attendance to make corrections." (HTTP 409 on every route since 2026-09-29; before that some routes returned a raw `ATTENDANCE_LOCKED::` message or "An unexpected error occurred".)

**Cause**: The event's attendance was finalized — by **End Event**, by recording an actual end, or by **Finalize Attendance** — and the change would alter what it credited.

**Solution**: Someone holding `events.reopen_attendance` presses **Reopen Attendance** on the event, the change is made, and attendance is finalized again.

**Edge cases**:

- The edit form cannot save **any** change to a finalized event, even a title fix, because it always sends the schedule and check-in fields. Reopen first.
- On the event requests screen the same refusal shows only as "Failed to postpone request.", or as a generic failure on schedule.
- Shifting or cancelling a cohort's classes is not atomic: classes before the finalized one stay moved or cancelled while the request reports the refusal. See [KNOWN_LIMITATIONS.md](./KNOWN_LIMITATIONS.md), "Events — Attendance-Lock Refusals".

### A member who was at an event has no check-in

**Symptoms**: A member attended but their phone died, they had no signal, or nobody put the QR code up, so the event shows them as absent.

**Solution**: Once the event's check-in has closed, the member opens the event and presses **I was there** ("Were you at this event but never checked in?"), says why there is no check-in and, optionally, when they arrived and left. The organizer and alternate are notified; they — or anyone holding `events.manage` — confirm the times on the event's **Attendance Requests** card and approve, or decline with a reason. The approved times are credited when attendance is finalized, like any **Edit Times** correction. An event manager can still record the member directly instead: **Check In** on the event (the **Check In Members** dialog), then **Edit Times** on their row to set the real times.

### "I was there" does not appear on an event

**Cause**: The server decides whether a member may ask, and the page shows the button only when it says yes. It says no when:

- check-in for the event is **still open** — the member should check in instead. A "window" event keeps accepting check-ins for its after-end minutes, so the button appears only once those pass;
- the event ended **more than 30 days ago**;
- the event is **cancelled** or a **draft**;
- the member is **already recorded as present**, including an officer's back-filled check-in time;
- the member **already asked**. There is one request per member per event, so the page shows the earlier request instead. While it is still waiting the member can press **Withdraw request** on it and ask again — twice per event; after the second withdrawal the button is gone and the request waits for an answer. Once it has been approved or declined, the decision is final.

**Solution**: For a case the request cannot cover (more than 30 days, or a declined request that was wrong), an event manager records the attendance directly with **Check In** and **Edit Times** — reopening attendance first if it is finalized.

### Approve is greyed out on an attendance request

**Symptoms**: The **Attendance Requests** card says "Attendance is finalized. Reopen attendance to approve a request; declining still works.", and **Approve** cannot be pressed (the API answers 409).

**Cause**: Approving changes the hours the finalized event already credited, so it waits behind the attendance lock like every other attendance correction.

**Solution**: Someone holding `events.reopen_attendance` presses **Reopen Attendance**, the request is approved, and attendance is finalized again so the new attendance is credited.

### Nobody is acting on attendance requests

**Cause**: A request notifies the event's **organizer** and **alternate** in-app and by email. When neither can take it (both have left, or the only one set is the member asking), it goes to the position chosen for that event type under **Events Administration → Event settings → Attendance → Attendance requests** (default **Secretary**), then the `secretary` position, then every `events.manage` holder. Email follows each recipient's **Event officer duties** preference, so someone who switched that off sees the request only in the notification bell and on the event page.

**Solution**: Check the event's **Organized by** row, and **Transfer event** to someone active if the organizer has moved on — open requests move with it. A fallback recipient (the configured position or the Secretary) can decide the request they were sent from the event page without holding `events.manage`. Anyone holding `events.manage` can also decide a request from the event page, or see every waiting request at once on **Attendance Requests** (`/events/attendance-requests`) with **All events**.

---

## Locations & Kiosk Display

### Overview

The Locations system serves as the universal "place picker" across all modules (Events, Training, Meetings). Each location gets a unique display code for public kiosk/tablet URLs. When the Facilities module is enabled, locations can optionally link to Facility records via `facility_id` for deep building management data.

**API Endpoints**: `/api/v1/locations/` (authenticated), `/api/public/v1/display/{code}` (public)
**Permissions**: `locations.create`, `locations.edit`, `locations.delete`, `locations.manage`

### Setting Up a Tablet Kiosk Display

1. **Create locations** via the Locations page or the setup wizard.
2. **Find the display code** — each room card shows its kiosk URL (e.g., `/display/x7k9m2p3`). Click it to copy.
3. **Bookmark on the tablet** — open the URL in the tablet's browser and add to home screen. No login required.
4. **Create events at that location** — a room event's QR code appears only while its configured check-in window is open. With the default Flexible setting, this is 60 minutes before the event until it ends. With Strict, it does not appear before the event starts.

### Common Issues

#### Kiosk Display Shows "Display Not Found"

**Causes**:

1. The display code in the URL is incorrect
2. The location has been deactivated (`is_active = false`)
3. Migrations have not been applied

**Solutions**:

- Verify the display code on the Locations page — check the room card for the correct URL
- Re-activate the location if it was deactivated
- Run migrations: `docker compose exec backend alembic upgrade head`

---

#### Deleting a Location Deactivated It Instead

**Cause**: Something still names the location — an event or event template, an
apparatus (home station, current location or location history), training
history (a training record, course class, cohort or cohort class), a meeting,
or an event request. Deleting it would erase where those happened, so it is
deactivated: it leaves every picker but stays on those records. Inventory
items, storage areas and NFC tap logs do not hold it back; they lose the
location instead (owner decisions of 2026-11-01).

**Solution**: Nothing to fix. Re-activate it from the Locations page if it was
removed by mistake. "This location was just put into use by another record"
means a reference appeared mid-delete; trying again deactivates it.

#### "Location with name '…' already exists" / A Location Gained a " (2)" Suffix

**Cause**: A location's name is unique within its building, and locations
with no building count as one building. Since migration `2bb7c963f351`
(2026-11-05) the database enforces this, and the upgrade renamed duplicates it
found: the oldest kept its name and later ones got ` (2)`, ` (3)`, …. A
facility room whose name another room in the same facility already uses gets
the same numbering on its linked location. Case and trailing spaces do not
make a name different.

**Solution**: Rename the location (or the room) to something that tells the
two apart, or give one a building.

---

#### Kiosk Display Shows "No Active Events" When Event Is Scheduled

**Causes**:

1. The event is not assigned to this location (different `location_id` or uses free-text location)
2. The event's check-in window hasn't opened yet. A **Flexible** or **Window**
   event opens its **Minutes before start** ahead of the start (60 unless
   changed); a **Strict** event opens when it starts
3. The event has been cancelled, or is still a draft
4. The event's check-in window has closed: a **Flexible** or **Strict** event
   closes at its end (or when an admin ends it early); a **Window** event
   closes its **Minutes after end** past the scheduled end (15 unless changed),
   even if it was ended early
5. The event's attendance has been finalized

**Solutions**:

- Verify the event's location is set to this room (not "Other Location" free-text)
- Wait until the event's check-in window opens; check its **Check-In Window**
  type and minutes on the event's edit page
- Check that the event is not cancelled or a draft in the Events list

---

#### Kiosk Display Shows "Unable to Connect"

**Causes**:

1. Tablet has lost Wi-Fi connectivity
2. Backend server is down or unreachable

**Solutions**:

- Check the tablet's Wi-Fi connection
- The display auto-retries every 30 seconds — it will reconnect when connectivity is restored
- The red pulsing Wi-Fi icon in the header indicates a connection problem

---

#### Training Sessions Don't Show QR Codes on Kiosk

**Causes**:

1. Training session was created with "Other Location" (free-text) instead of selecting from the dropdown
2. Training session location doesn't match the kiosk room

**Solutions**:

- When creating a training session, select the room from the location dropdown instead of typing manually
- Edit the training event and update its location to the correct room

---

#### Display Code Missing for Existing Locations

**Causes**:

1. Migrations did not run to the end

**Solutions**:

```bash
# Run the migration to backfill display codes
docker compose exec backend alembic upgrade head

# Verify display codes exist
docker compose exec mysql mysql -u root -p intranet_db \
  -e "SELECT name, display_code FROM locations;"
```

---

#### Locations Don't Appear in Training Session Dropdown

**Causes**:

1. No active locations exist (all deactivated)
2. Locations haven't been set up yet

**Solutions**:

- Set up locations via the setup wizard
- Ensure locations are active (`is_active = true`)
- The dropdown falls back to free-text input when no locations are available

---

## Theme & Display Issues

### Theme Not Switching

**Symptom**: Clicking the theme toggle button doesn't change the app's appearance.

**Possible Causes & Solutions**:

1. **Browser localStorage blocked**: Some privacy settings block localStorage. Check browser console for storage errors.
2. **System theme chosen**: with **System** selected the app follows the device's own light or dark setting.

## Dashboard Issues

### Notifications Not Loading on Dashboard

**Symptom**: The notifications widget shows "No notifications" even when you have notifications.

**Possible Causes**:

1. **Not a permissions problem**: The widget reads `GET /notifications/my`, which is gated on authentication alone — every signed-in member can load their own notifications. The same is true of the Send Log tab, which reads `GET /notifications/logs` with its default `scope=mine`. Granting `notifications.view` will not fix an empty widget — it opens the department's notification rules, so grant it only to someone who should administer notifications. The organization-wide send log (`GET /notifications/logs?scope=organization`) is a separate grant again, `notifications.manage`.
2. **A notification rule is switched off**: with no rule, a notice goes out as usual. A rule that is switched off stops that notice for everyone. Check **Notifications → Notification Rules**.

### Shift Hours Showing Zero

**Symptom**: All hour counts show 0 on the dashboard.

**Possible Causes**:

1. **No shifts logged this month**: Hours are calculated from shift attendance records for the current month.
2. **Scheduling permissions**: The `/scheduling/summary` endpoint requires `scheduling.view` or `scheduling.manage`. Neither implies the other, so a position holding some third scheduling grant alone — `scheduling.assign`, `scheduling.swap` or `scheduling.report` — reads zeroes rather than an error.
3. **Detailed hour breakdown**: Training and administrative hours require shift completion reports to be filed. The standby hours come from the scheduling summary.

## TypeScript Build Issues

Developers only. A department installing from the published images never
builds the frontend.

1. Install from the repository root with `npm ci`. Do not delete
   `package-lock.json`, and do not run `npm install` inside `frontend/`.
2. Run both type checks: `npm run typecheck` and `npm run typecheck:tests`, from
   `frontend/`.
3. Do not use a bare `tsc`: two TypeScript versions are installed on purpose, and
   which one answers depends on the folder you are in. `CLAUDE.md` explains why.

---

## Docker Compose Profile Issues

### MinIO Is Enabled but Will Not Start

**Cause**: MinIO has no built-in credentials. It starts only with the `with-s3`
profile, and then needs both of these in `.env`:

```bash
MINIO_ROOT_USER=your_minio_admin_user
MINIO_ROOT_PASSWORD=your_secure_minio_password
```

Generate a password with `openssl rand -hex 24`, then run
`docker compose --profile with-s3 up -d`. Without the profile, neither variable
is needed.

---

## Migration Issues on Unraid

### Backend Crashes with KeyError on Alembic Revision

**Error**: `KeyError: '<revision>'` during startup, or `Revision X is not present`

**Cause**: On Unraid's union filesystem, bind-mounted migration files can be
invisible for a moment. The backend clears stale `__pycache__` folders and reads
the migration files again, up to three times, before it gives up.

**Fix**: Restart the backend. If the error stays, the image and the database do
not match: check that you are running the release this database was last upgraded
with, or a newer one.

---

## Database Migration Best Practices

### Checking Migration Status

To see which migrations have been applied:

```bash
# Inside Docker container
docker compose exec backend alembic current

# Or on host
cd backend
alembic current
```

### Common Migration Issues

#### Migrations Out of Sync

If migrations seem out of sync, do not run `alembic stamp head`: it marks migrations as applied without running them.

```bash
# Compare the database's revision with the release's
docker compose exec backend alembic current
docker compose exec backend alembic heads

# Apply what is missing
docker compose exec backend alembic upgrade head
```

#### Rolling Back Migrations

⚠️ **WARNING: Can cause data loss**

```bash
# Downgrade one revision
docker compose exec backend alembic downgrade -1

# Downgrade to specific revision
docker compose exec backend alembic downgrade <revision_id>
```

---

## Startup Sequence Issues

### Database Initialization (First Startup)

The first start is slow, and this is normal:

1. **MySQL sets itself up.** It creates its data directory and system tables, which takes several minutes on a small server.
2. **The backend waits.** It retries the connection with a growing pause and logs `Database connection attempt X/40...`.
3. **The tables are created in one pass.** A new database gets its tables from the models rather than by running every migration, which takes seconds on most hardware. Progress is logged.

Expect up to about 10 minutes the first time, longer on a small NAS, and well
under a minute on later restarts.

**Look into it when** the attempts run out, the log shows an error rather than a
warning, or it has taken more than 20 minutes:

```bash
# Is MySQL up?
docker compose ps
docker compose logs --tail 50 mysql

# What is the backend waiting for?
docker compose logs --tail 100 backend
```

---

### Fast-Path Init Crashes on Leftover Tables

**Symptoms:**

- Backend crashes with `Duplicate key name` error during startup
- Happens after a previous startup was interrupted or failed

**Cause:** Leftover tables from a partial previous boot conflict with `create_all()`.

**Resolution:** This is now self-healing. The fast-path init drops the empty tables a stopped first start left before running `create_all()`. It refuses to start, and changes nothing, if any of them holds data. If you still see this issue:

On an installation that has data, do not delete the volumes: preserve them and
follow [Recover from a failed upgrade](./BACKUP.md#recover-from-a-failed-upgrade).
Only on a fresh install that holds nothing yet:

```bash
# Force clean restart — destroys all data
docker compose down -v
docker compose up --build
```

## Mobile Member ID Scanner Issues

### Problem: Camera not activating for member ID scan

**Cause:** The `MemberIdScannerModal` requires camera permissions and the BarcodeDetector API (or a polyfill).

**Fix:**

1. Ensure your browser has camera permissions (Settings > Privacy > Camera)
2. Use Chrome or Safari — Firefox may not support BarcodeDetector natively
3. The scan works best in well-lit conditions with the QR code or barcode clearly visible

### Problem: Scanned member not found

**Cause:** The member's ID card barcode or QR code must match a valid `membership_number` in the system.

**Fix:** Verify the member has a membership number assigned in their profile. If scanning a QR code from an ID card, ensure it was generated by The Logbook's ID card feature.

---

## Forms Module — Integration & Builder Issues

### Problem: Integration health dashboard shows stale data

**Cause:** The page shows the results as they were when it was opened.

**Fix:** Ensure the backend is running the latest version. The new endpoints are:

- `GET /api/v1/forms/{id}/submissions` — Each submission carries its integration result
- `POST /api/v1/forms/{id}/submissions/{sid}/reprocess` — Reprocess failed integrations

### Problem: Survey results panel not showing aggregated data

**Cause:** The `FormResultsPanel` component requires at least one submission to display aggregation. Empty forms show a placeholder.

**Fix:** Submit at least one test response. For select/radio/checkbox fields, the panel shows distribution charts. For text fields, it shows response counts.

### Problem: Public form no longer shows name/email fields

**Cause:** A public form asks only for the fields it has. Contact details are not added for you.

**Fix:** To collect name/email on public forms, add explicit text/email fields to the form in the form builder.

---

## Pipeline Stage Reorder & New Stage Types

### Problem: New stage types (automated_email, form_dropdown, meeting) not appearing

**Cause:** The new stage types require the latest frontend code. The stage types were expanded with `automated_email`, `form_dropdown` (no longer offered; use `form_submission`), and `meeting`.

**Fix:** Pull latest changes, rebuild frontend, and clear browser cache. The new types appear in the stage type selector in the Pipeline Builder.

---

## Member CSV Import Issues

### Problem: An import sent, or did not send, welcome emails

The review step has a **Send welcome emails now** checkbox, off by default. With
it off no mail is sent, and you give out passwords afterwards from **Member
Management → Reset Password**. Check it before pressing **Import**: an email
that has gone out cannot be recalled.

### Problem: "Email already exists" halfway through an import

The member is already on the roster. Rows whose email, username or membership
number belong to an existing member are reported before the import runs, naming
who has the value. When the department hides contact information, the email check
is left to the server and can fail partway through instead.

### Problem: The John Doe row, or another sample member, was refused

The template has ten filled-in example rows. The importer recognizes them and
refuses them by name. All three of first name, last name and email must match, so a real
John Doe is not affected.

### Problem: A large import appears to hang, or was started by mistake

Members are created one at a time, and the review step shows the count
("Importing 23 of 47") with a **Stop importing** button. Members already created
stay. The rows not reached are listed in the error report, so that file is
exactly what is left to upload.

### Problem: A row was rejected and the reason does not say what to fix

Every row is checked before any member is created, and every problem in a row is
reported at once with its column and value.

Correct them on the page and select **Check Corrections**. Rejected rows can
also be downloaded as a CSV with the reasons in a first column named
`errorReason`. Fix them, delete that column, and upload the file. It holds only
the rows that failed, so it cannot collide with the members already imported.

### Problem: "More values than columns", or a phone number in the email column

A comma inside a value that is not in quotes splits it in two and moves every
later value one column to the right. Such a row is refused, naming both counts.
Put the value in double quotes; a spreadsheet does this when it saves as CSV.
The importer never guesses at a shifted row.

### Problem: "Email already exists" on a member who is not in the system

The address appears twice in the file. The message names the line that used it
first. Two different addresses can also collide on username, because a missing
username is made from the part before the `@`: `j.doe@a.com` and `j.doe@b.org`
both give `j_doe`. Add a `username` column to separate them.

### Problem: A column in the spreadsheet was ignored

Only the template's columns are read. Selecting the file names every column it
does not recognize. `status` is one of them: every imported member is created
Active. Move the data into a template column, or set it on the member
afterwards.

### Problem: Imported members have no position/role

Position names in the `role` column are matched to the positions under
**Administration → Role Management**, ignoring capitals. A name that matches none
is reported when the file is selected. Use the exact name, or create the position
first. Assignments such as "Engine Operator" usually belong in the `rank` column.

### Which columns are actually required?

Only `firstName`, `lastName` and `email`. Everything else is optional and a
missing optional column produces a warning, not a rejection. Notes:

- Leave `membershipNumber` blank to have one auto-assigned.
- Emergency contacts are all-or-nothing per contact: supply `emergencyName1`,
  `emergencyRelationship1` and `emergencyPhone1` together, or leave all three
  blank. A name on its own is rejected.
- There is no `status` column — imported members are always created **Active**.
  Change status afterwards from the member's admin edit page.
- `dateOfBirth` and `joinDate` use `YYYY-MM-DD`.

---

## Inventory CSV Import Issues

### Problem: CSV import fails with validation errors

**Cause:** The file is checked before anything is saved.

**Fix:** Download the sample CSV template from the import page and ensure your CSV matches the expected format. Common issues:

- No `name` column, which is the only one required
- Category names not matching existing categories
- Duplicate serial numbers

### Problem: Import page not accessible

**Fix:** Ensure you have `inventory.manage` permission. The import page is at `/inventory/import` and is linked from the main Inventory page.

### Problem: The Items page and item search fail with a server error after an import

**Cause:** An import made before 2026-09-29 saved a row with a negative quantity or purchase price. Every item list that includes that row fails validation (the backend log shows `Unhandled ValidationError … quantity`), which takes down the Items page and item search for the whole department. The import now refuses such rows, but upgrading does not repair one already stored.

**Fix:** Back up the database, then find the rows:

```sql
SELECT id, organization_id, name, quantity, purchase_price
FROM inventory_items
WHERE quantity < 0 OR purchase_price < 0;
```

Set each value to the real count or price (or to 0). The list works again at once, with no restart. If the query returns nothing, this is not the cause.

---

## Docker Frontend Build Issues

### Problem: Frontend build fails with `"/frontend/nginx.conf": not found`

**Symptoms:**

- The build stops on `failed to compute cache key: ... "/frontend/nginx.conf": not found`, usually alongside `"/package-lock.json": not found` and `"/frontend/package.json": not found`
- `[frontend internal] load build context` transfers a few bytes while the backend's transfers megabytes
- The backend image builds fine; only the frontend target fails

**Root Cause:** A deployment's compose file still names `./frontend` as the frontend build context. The context is the repository root so `npm ci` could reach the workspace lockfile, and every path the Dockerfile copies is now root-relative. `docker compose config` does not catch this — it validates YAML and interpolation, never the Dockerfile — so the mismatch surfaces only as a failed build.

Deployments carrying their own compose file (custom volume paths, service names, pinned image tags) do not get the corrected `context:` from a `git pull`, because the file they run is not the one in the repository.

**Fix:** Point the frontend at the repository root and make `dockerfile` relative to it:

```yaml
frontend:
  build:
    context: . # or the absolute path to the checkout
    dockerfile: frontend/Dockerfile
```

**Prevention:** `scripts/sync-compose-build-context.sh` reads each Dockerfile's `COPY`/`ADD` sources and verifies they resolve inside the declared context, then repairs the context in place with `--fix`:

```bash
# Report drift (exit 1 if any context is wrong)
./scripts/sync-compose-build-context.sh -f docker-compose.yml

# Repair it, backing the file up first
./scripts/sync-compose-build-context.sh --fix -f docker-compose.yml
```

`unraid/update.sh` runs it automatically after the pull and before the rebuild, and `scripts/verify-docker-build.sh` checks every shipped compose file. Self-hosted updaters that maintain their own compose file should call it in `--fix` mode between "pull" and "build" for the same protection.

## Form-to-Pipeline Integration Issues

### Problem: Cannot delete a form that is linked to a pipeline

**Cause:** A form that a pipeline stage uses cannot be deleted, because the stage would stop working.

**Fix:** Remove the pipeline integration first (Pipeline Settings → edit the stage → remove the form link), then delete the form. Since 2026-12-01 this covers a **Follow-up Form** stage's form as well as a **Form Submission** stage's. Archiving the form is refused in the same way (#5568), because an archived form takes no submissions.

---

## Custom Event Categories Issues

### Problem: Custom event categories not showing in event form

1. Open **Events Administration → Settings → Custom Event Categories**.
2. Add the category with a name and a color.
3. The Category list then appears on the event form.

### Problem: Custom categories not visible on the Events page filter tabs

Creating a category does not put it on the Events page. Turn it on under
**Events Administration → Settings**, in the event type visibility section.

---

## Inventory Charges & Return Request Issues

### Problem: A returned item is not on the Charges page

The **Charges** page lists pool items returned with **Charge review** chosen as the safety follow-up. If an item is missing:

1. Check the return: only **Charge review** creates a row. Any other follow-up does not.
2. Check the item: a tracked item (one with its own serial or asset number) cannot be charged, and neither can a loss with nothing returned.
3. Check your own access: the page needs **Manage gear, uniforms and equipment**.

### Problem: A charge amount looks wrong

The amount offered is the unit cost recorded when the item was issued, times the quantity issued. A later price change does not alter it. Type the amount you want before choosing **Apply Charge**. See [Charges](./training/05-inventory.md#charges).

### Problem: The Inventory admin hub says "Some inventory services did not respond (returns)"

**Status (Fixed 2026-09-27):** The hub asked for return requests with a status the backend does not have, so every load failed that source, showed this banner and listed no pending returns. It now asks for `requested` returns: pending member returns appear in **Needs attention** as **Pending return** (with **Review**), and the **Return Requests** card shows a count. An unknown `?status=` on `GET /inventory/return-requests` is now a 422 naming the valid values rather than a 500. If the banner still names `returns` after upgrading, reload the page to pick up the new build.

---

## Barcode Label Printing Issues

### Problem: Barcode labels not printing or printing blank

Labels are printed from **Inventory → Print labels** as a PDF, or through the
browser's print dialog.

1. Choose the label size that matches the roll in the printer, and save it as a setup so the next person does not have to.
2. Print at 100% or "Actual size". "Fit to page" shrinks the barcode below what scanners read.
3. If the label comes out sideways, change the **rotate** choice in the label setup: Dymo drivers turn the label themselves, most other label printers do not.
4. Print a very large batch in parts.

---

## Training Recertification & Competency Issues

### Problem: Certification expiry reminders are not sent

The backend sends these itself, in the daily `cert_expiration_alerts` task, 90, 60, 30 and 7 days before a certification expires. No crontab or Celery worker is needed.

1. Check that the training record has an expiration date.
2. Check that email works (`EMAIL_ENABLED=true`, or the email settings under **Organization Settings**).
3. Check that the backend has been running: the task runs once a day.

**Edge Case — Multi-agency training records:** Joint training sessions with other agencies create records in both departments. If xAPI (Tin Can) integration is enabled, ensure the LRS (Learning Record Store) endpoint is reachable from your backend and the API key is valid. Statements that fail are kept, and `POST /api/v1/training/xapi/process` tries them again.

### Problem: Competency heat map does not change after adding training records

**Root Cause:** The heat map on **Training → Competency**
(`GET /api/v1/training/competency/department`) shows each member's competency
levels, which move when a skills evaluation or a shift report sign-off scores a
skill. A training record does not change them. The heat map is read live; it
is not cached, by the server or by the browser's API cache (`/training/competency/`
is in `UNCACHEABLE_PREFIXES`). An earlier version of this entry said it was
cached for five minutes; it never was.

**Fix:** Record the skill through a skills evaluation or a shift report
sign-off, then reload the tab. For who meets which training requirement, use
the Compliance Matrix instead (`GET /api/v1/training/compliance-matrix`). The
old `GET /api/v1/training/competency-matrix` was retired on 2026-11-21.

---

## Compliance Officer Dashboard Issues

### Problem: ISO readiness score showing 0%

The score on **Training Administration → Compliance Reporting** compares the
completed training hours recorded this year with the yearly hours the ISO Fire
Suppression Rating Schedule asks for in each category. It is 0% when no
completed record this year falls into one of those categories.

1. Check that the records are **Completed** and dated this year.
2. Give the course, or the record, a training category whose name says what it covers (for example "Driver/Operator" or "Officer").
3. The points shown are an estimate for the training section only, not the department's whole ISO rating.

---

## Events Attendance Finalization Issues

### Problem: Members who checked in but didn't check out show 0 hours

Unless an event asks for check-out, members are not prompted to check out. Their
hours are worked out when the event's attendance is finalized, from their
check-in to the event's actual end time, or its scheduled end when no actual end
was recorded. Open the event and record the end time, or choose **Finalize
Attendance**. Somebody who checked out keeps their own time.

---

## Recurring Event Pattern Issues

### Problem: A "5th Tuesday" series has an event in a month without one

This is intended. In a month without a fifth one, the event falls on the last.

### Problem: A February 29 event appears on February 28

This is intended, so that a yearly event happens every year.

---

## Auth Cookie LAN HTTP Issues

### Problem: Authentication cookies not being set on LAN HTTP deployments

**Status (Fixed 2026-03-12):** The `Secure` flag on auth cookies was hardcoded to `True`. Browsers only send `Secure` cookies over HTTPS, so LAN deployments using plain HTTP (e.g., `http://192.168.1.100:3000`) silently dropped all auth cookies.

**Fix:** Auth cookies now auto-detect the `Secure` flag from the `ALLOWED_ORIGINS` environment variable. If `ALLOWED_ORIGINS` contains only `http://` URLs, `Secure` is set to `False`. If it contains `https://` URLs, `Secure` is set to `True`.

**Edge Cases:**

- Mixed-scheme `ALLOWED_ORIGINS` (both HTTP and HTTPS) defaults to `Secure=False` with a log warning
- Deployments behind a TLS-terminating reverse proxy should set `ALLOWED_ORIGINS` to the HTTPS URL, even though backend-to-proxy traffic is HTTP
- Cookie `path` includes trailing slash (`/api/v1/auth/`) to ensure the refresh endpoint receives the cookie on all browsers

---

## Prospective Members Event Linking

### Problem: An applicant in a meeting stage has no event linked

When an applicant enters a **Meeting** stage, the next upcoming event that
matches it is linked to them. If none matches, none is linked: create the event,
then add it from the applicant's record. One event can be linked to several
applicants, and a linked event that is cancelled is marked as cancelled there.

---

## Dues Payment & Waiver Issues

### Problem: "These dues are marked waived and are not owing" when recording a payment

**Cause (Intentional, 2026-08-04):** Payments against `WAIVED` or `EXEMPT` dues
are refused.

**Fix:** Reverse the waiver first. On the dues record, choose **Reverse
Waiver** and give a reason (`POST /finance/dues/{id}/unwaive`, `finance.manage`).
The record returns to whatever the payment history says — Pending if nothing was
ever paid, Partial or Paid if something was — and the original waive reason is
written to the audit log as `finance.dues_waiver_reversed` rather than left on a
record that is no longer waived. Then record the payment normally.

### Problem: A resubmitted payment did not increase the amount paid

**Cause (Intentional, 2026-08-04):** Payments are idempotent on
`transaction_reference`. If that check or receipt number is already recorded
against these dues, the resubmission returns the record untouched instead of
crediting it twice — which is what protects a double-clicked Save or a form
resubmitted over a slow connection.

**Fix:** If it really is a second payment, give it its own reference (or leave
the reference blank — unreferenced cash is never deduplicated, because two
identical cash amounts are two payments). Check the payment history
(`GET /finance/dues/{id}/payments`, `finance.view`) to see what was actually
recorded.

## Complete Fresh Rebuild (Nuclear Option)

This rebuilds the images and containers. It keeps the database and uploads, which
live in volumes. Take a [backup](./BACKUP.md) first all the same.

```bash
# From the folder that holds docker-compose.yml
docker compose down
docker compose build --no-cache
docker compose up -d

# Watch the start
docker compose logs -f
```

Never add `-v` to `docker compose down` on an installation that holds data: it
deletes the database and every uploaded file.

---

## Expected Successful State

The addresses below use the default ports (3000 and 3001). On Unraid they are 7880
and 7881.

- `docker compose ps` shows every container as healthy.
- The backend log ends with `Application startup complete.`
- `http://YOUR-IP:3001/health` answers `healthy`. `degraded` means the database or Redis cannot be reached, and `unhealthy` (HTTP 503) means startup failed. In production port 3001 is not published; ask through the site's own address instead.
- `http://YOUR-IP:3000` shows the welcome page on a new installation, or the sign-in page after setup.
- `/docs` answers only when `ENABLE_DOCS=true`, which production refuses.

---

## Quick Diagnostic Checklist

- [ ] `docker compose ps`: every container is running and healthy
- [ ] `SECRET_KEY`, `ENCRYPTION_KEY`, `ENCRYPTION_SALT`, `DB_PASSWORD` and `REDIS_PASSWORD` are set in `.env`, and none is a shipped example value
- [ ] `ALLOWED_ORIGINS` and `FRONTEND_URL` name the address members use
- [ ] `python -m app.preflight`, run in the backend container, lists nothing under "BLOCKING"
- [ ] `/health` answers `healthy`
- [ ] The browser console (F12) shows no errors
- [ ] The frontend was rebuilt after `VITE_API_URL` changed

---

## Quick Commands Cheatsheet

### Container Management

```bash
# View all containers
docker compose ps

# Restart all services
docker compose restart

# Restart specific service
docker compose restart backend

# View logs (follow mode)
docker compose logs -f

# View logs for specific service
docker compose logs -f backend --tail 100

# Enter container shell
docker compose exec backend /bin/bash
docker compose exec mysql /bin/bash
```

### Database Commands

```bash
# Connect to MySQL
docker compose exec mysql mysql -u root -p intranet_db

# Run Alembic migrations
docker compose exec backend alembic upgrade head

# Check migration status
docker compose exec backend alembic current

# View migration history
docker compose exec backend alembic history
```

### Health Checks

```bash
# Backend health
curl http://localhost:7881/health

# Frontend health
curl -I http://localhost:7880

# Redis health
docker compose exec redis redis-cli -a PASSWORD --no-auth-warning ping

# MySQL health
docker compose exec mysql mysqladmin -u root -p ping
```

### Debugging

```bash
# Check container resource usage
docker stats

# View container details
docker inspect intranet-backend

# Check network connectivity
docker compose exec backend python -c "import socket; print(socket.gethostbyname('mysql'))"

# Test internal connectivity
docker compose exec frontend wget -qO- http://backend:3001/health
```

### Cleanup Commands

```bash
# Remove stopped containers
docker container prune

# Remove unused images
docker image prune

# Everything unused, stopped containers included (CAUTION)
docker system prune -a
```

### Log Analysis

```bash
# Search for errors in backend logs
docker compose logs backend 2>&1 | grep -i "error\|exception"

# Search for specific user activity
docker compose logs backend 2>&1 | grep "user@example.com"

# Export logs to file
docker compose logs backend > backend_logs_$(date +%Y%m%d).txt 2>&1

# Monitor logs in real-time with filtering
docker compose logs -f backend 2>&1 | grep --line-buffered "ERROR"
```

---

## Salesforce Sync

### Problem: Changes made in Salesforce do not appear in The Logbook (or the reverse)

**Status (Configuration):** `sync_direction` on the integration governs it — `push` (the default: Logbook → Salesforce only), `pull`, or `both`. Inbound changes are written only when it is `pull` or `both`. Set it on the Integrations page before the first run.

**Edge Case:** There is **no conflict-resolution setting**. The direction is the only control. A record edited on both sides between syncs is resolved by whichever side the direction lets write last.

The webhook receiver validates the Salesforce organization id, so outbound messages from another org are rejected. The Integrations page carries connection status, last sync timestamp and sync history for per-run detail.

### Problem: A Salesforce service-account connection cannot obtain a token

**Check the endpoint:** `instance_url` must be the org's HTTPS My Domain URL,
for example `https://yourorg.my.salesforce.com`. Client-credentials tokens are
requested from that org-specific `/services/oauth2/token` endpoint.

**Check the Connected App:** enable **OAuth 2.0 Client Credentials Flow** and
select a dedicated **Run As** user in the Connected App policies. The integration
requires the consumer key and consumer secret, but no refresh token and no Run
As user password.

**Check least-privilege access:** the Run As user needs **API Enabled**, plus
read/write access to only the Salesforce objects and fields enabled for sync.
Authentication can succeed while later describe, query, or record operations
fail if those permissions are absent.

### Problem: A pull reports a pagination or rate-limit failure

The Salesforce client retries HTTP 429 responses up to three times, honoring
`Retry-After` when Salesforce supplies it and otherwise using bounded
exponential backoff. Idempotent reads also retry transient 5xx responses; writes
are not automatically retried after ambiguous 5xx responses because doing so
could create duplicates. If any later SOQL page still fails, the entire pull is
reported as failed rather than applying an incomplete result set. Correct the
rate-limit or availability issue and run the pull again.

---

## Cloudflare Email Platform

### Problem: Cloudflare email sending is not available or fails to test

**Status (Configuration):** Set `CLOUDFLARE_EMAIL_ENABLED`, `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN`. The connection test validates the token against Cloudflare's `/user/tokens/verify`, so a failing test is usually a token scope problem rather than a sending problem.

**Edge Case:** The account id is validated against `[a-f0-9]{32}` before being interpolated into the URL (SSRF guard) — a malformed id is rejected before any request is made. SPF, DKIM and DMARC are handled by Cloudflare when the domain is managed there.

---

## Offline Queue & Pending Sync

### Problem: An RSVP or training submission made offline seems to vanish

**Status (Expected Behavior):** Submissions made without connectivity are queued in IndexedDB and flushed when it returns. The top navigation shows an offline / pending-sync pill counting what is waiting.

**Edge Case:** The dashboard "Upcoming Events" stat counts only the next 30 days, which is why a distant event does not appear in it.

---

## Training Attachments & Exports

### Problem: A training attachment is rejected

**Status (Configuration):** Maximum 25 MB, and the true MIME type is detected from the file's magic bytes rather than its extension. Allowed: PDF, JPEG, PNG, GIF, WEBP, HEIC (kept as a JPEG), DOC and DOCX (`RECORD_ATTACHMENT_RULES` in `endpoints/training_enhancements.py`). A renamed file is still rejected on its real type.

### Problem: A training session cannot be finalized

**Status (Configuration):** `require_completion_confirmation` gates finalize. It defaults to `false`; when a department turns it on, every attendee must confirm before the session can close.

**Edge Case:** Finalizing used to create a second check-in record; it now promotes the existing one. Unknown CSV report types return an explicit 400 rather than an empty file.

---

## Prospect Documents & the Coordinator Role Rename (2026-05-28)

### Problem: A prospect document upload is rejected

**Status (Configuration):** The limit is 50 MB and the MIME type is validated from magic bytes. Files are stored per organization at `/app/uploads/prospect-documents/{organization_id}/{prospect_id}/`.

### Problem: The `membership_committee_chair` role cannot be found

**Status (Renamed):** It is now `membership_coordinator`, with the same `prospective_members.manage` permission. References in permissions, seeds and the frontend were updated together.

---

## OAuth Sign-In Failures (2026-05-29)

### Problem: Sign in with Google or Microsoft returns to `/login?error=…`

Each failure has its own code. `invalid_state` is a CSRF state mismatch between cookie and query (usually a cookie blocked or a stale tab). `token_exchange_failed` is a network or non-200 from the IdP. `invalid_id_token` is a signature, audience or expiry failure. `invalid_tenant` is a Microsoft token from another tenant — the flow is single-tenant locked. `unverified_email` is a Google account with `email_verified=false`. `domain_not_allowed` means the email's domain is outside `GOOGLE_ALLOWED_DOMAINS` / `AZURE_AD_ALLOWED_DOMAINS`.

**Edge Case:** Both flows are **link-existing only** — they never create an account. A member whose email matches no user cannot sign in this way, by design. Successful sign-ins log an `oauth_login` audit event with the provider.

---

## Compliance Evaluation Period (2026-05-29)

### Problem: Compliance percentages do not match a hand count

**Status (Configuration):** `include_current_month` decides whether the in-progress month counts. It is set per organization on the Compliance Requirements thresholds tab and can be overridden per requirement (`NULL` inherits the org default). Excluding the current month evaluates as of the last day of the previous one.

**Edge Case:** Certificate "expiring soon" lookahead deliberately always uses the real current date, not the resolved as-of date — an expiry warning must not be suppressed by an evaluation-period setting.

---

## Login Blocked Until Configured (2026-06-25)

### Problem: `/login` redirects to onboarding

**Status (Expected Behavior):** The login page calls `GET /api/v1/onboarding/status` on mount and redirects to `/onboarding` when `needs_onboarding` is true — an unconfigured install has no accounts to sign into. A spinner shows while the check is in flight so the form never flashes first.

**Edge Case:** If the status check itself fails, the page falls back to rendering the sign-in form rather than trapping the user.

---

## Inventory Impact Planner

### Problem: Members are missing from a planner analysis, or carry full demand

**Status (Expected Behavior):** A member with no size on file cannot be matched to a size and carries their full demand into the shortfall. Use **Request sizes** to notify them; they set it from self-service preferences.

### Problem: A bulk issue skips members

**Status (Expected Behavior):** With `allowance_aware` on, members at or over their per-category `issuance_allowances` cap are flagged before the issue and reported as skips with reasons. A role-specific allowance beats the org-wide one.

**Edge Case:** Sizes match on a normalized key (alpha aliases like `3XL`↔`XXXL` are canonicalized, boot-width and parenthetical notes dropped). Contact details in the planner honor the org's `contact_info_visibility` settings, so a plan may show fewer columns than the operator expects.

---

## Training Pipelines: Self-Service Limits & Alerts (2026-07-14 → 2026-07-16)

### Problem: A member cannot mark their own requirement complete

**Status (Intentional):** Members may still self-_report_ training, but completing or verifying a requirement is an officer action, and a training officer can no longer approve their own self-reported training. Both are separation-of-duties guards, not bugs.

## Shift Finalize Gates (2026-07-16)

### Problem: A shift cannot be finalized

**Status (Configuration):** A department can require end-of-shift equipment checks before finalizing. Understaffed shifts are flagged at finalize rather than blocked, so running short is recorded rather than hidden.

### Problem: A finalized shift needs correcting

**Fix:** Use **Reopen / unfinalize** — permissioned and audit-logged — rather than deleting. Shifts also have a lifecycle status, so cancelling is distinct from deleting.

**Edge Case:** `restrict_checkin_to_assigned` limits check-in to assigned members. The officer named on a shift can manage it without department-wide scheduling permission. Members subscribe to their own shifts via a personal ICS calendar feed.

---

## Messaging Escalation & Acknowledgment (2026-07-17)

### Problem: A member did not receive the text for an urgent message

**Status (Configuration):** Members opt out per channel via the **Urgent Text Messages** toggle, and escalation is throttled per department to protect the email/SMS budget. From 2026-08-05, SMS is additionally gated on recorded TCPA consent — never asked counts as refused.

**Edge Case:** Email is the channel of record and is unconditional: every department message is emailed regardless of urgency or the `email_notifications` preference, which is what makes consent-gated SMS safe. An acknowledgment-required message stays pending until acknowledged; the per-recipient breakdown is on the admin message list.

---

## Field Encryption Upgrade (2026-07-21 → 2026-08-01)

### Problem: Which encryption format is my data in?

**Status (Migrated in place):** Sensitive fields moved from Fernet to AES-256-GCM, then to PBKDF2 at 600,000 iterations. New values carry a `$gcm2$` marker; `$gcm1$` and legacy Fernet values stay readable, and the key-rotation tooling rewrites them onto the current factor.

**Edge Case:** Keep `ENCRYPTION_KEY` and `ENCRYPTION_SALT` with your backups — a backup without its era's keys cannot decrypt encrypted fields. See `docs/AES256_GCM_BACKFILL_RUNBOOK.md` and `docs/KEY_ROTATION.md`.

---

## Production Posture & Compose Overrides (2026-07-27)

### Problem: Production boots in development mode

**Cause:** The base `docker-compose.yml` runs as `development` unless `.env` sets `ENVIRONMENT`. In development the startup security checks do not block: API docs are public, HTTPS is not enforced and `/health/detailed` answers.

**Fix:** Set `ENVIRONMENT=production` in `.env` and layer the production file:

```bash
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d
```

Pin `COMPOSE_FILE=docker-compose.yml:docker-compose.prod.yml` in `.env` so bare `docker compose` management commands stay hardened. `install.sh` does this automatically.

**Edge Case:** In production/staging the app **refuses to start** if secrets are missing or weak, if `DEBUG` or API docs are on, or if HTTPS is not enforced. That refusal is the gate working, not a failure to configure.

---

## Host Header & Reverse-Proxy Trust (2026-07-27)

### Problem: Requests are rejected with HTTP 400 after adding a proxy or hostname

**Status (Expected Behavior):** `TrustedHostMiddleware` rejects a `Host` header outside `TRUSTED_HOSTS`. Add the hostname members actually use. Emailed ballot links are built from `settings.FRONTEND_URL` rather than the request host, because a spoofed `Host` could otherwise mail live voting tokens pointing at another domain.

### Problem: Every client shows the same IP; geo-blocking does nothing

**Cause:** `TRUSTED_PROXY_IPS` is empty, so every request appears to come from the proxy. Geo-blocking then has nothing to work with, and every member shares one sign-in rate limit. It accepts CIDR ranges, and the production file sets the private Docker ranges.

**Edge Case:** Set it only when a proxy is actually in front of the app. If the backend port is published directly, the connecting peer _is_ the client, and trusting forwarded headers would let clients spoof `X-Forwarded-For`.

---

## DB / Redis TLS Verification (2026-07-27 → 2026-08-01)

### Problem: Startup is blocked complaining about unverified TLS

<!-- video: 03-admin-22-preflight.mp4 -->

> **Video:** [Ask Before You Restart](https://www.youtube.com/watch?v=4W0lbHn_dwI)

<!-- /video -->

**Status (Intentional):** `DB_SSL` / `REDIS_SSL` without a CA (`DB_SSL_CA` / `REDIS_SSL_CA`) encrypts but never authenticates the peer — worse than honest plaintext, because it is indistinguishable from a correct setup. It **blocks startup in production and staging**.

**Fix:** Set the CA path. `SECURITY_ALLOW_UNVERIFIED_TLS=true` waives the block and logs the acceptance on every boot.

---

## MODULE\_\*\_ENABLED Flags Do Nothing (2026-07-27)

### Problem: Setting `MODULE_TRAINING_ENABLED` (or similar) has no effect

**Status (Removed):** The backend never read them, so they only misled operators. They are gone from the composes, installers, the Unraid template and the docs.

**Fix:** Module availability is per organization, at runtime, under Organization Settings → Modules (`enabled_modules`).

---

## Elections: Eligibility, Test Ballots & Runoffs (2026-07-28 → 2026-07-29)

### Problem: A member cannot vote, or an election shows fewer eligible voters than expected

**Check:** The same rules decide who is listed as eligible and who may vote: the election's eligible positions, the member's status and tier, meeting attendance, and any override. Open the election's eligible voters list to see the reason a member is left out.

**Edge Case:** Test ballots let you rehearse without polluting results; a runoff is created automatically when nobody wins outright; per-department feature toggles control the nomination phase and paper-ballot entry. The elections deep-dive (YouTube script 12 and its shorts pack) covers the debugging path in order.

---

## Audit Log Retention, Archival & Shipping (2026-07-30 → 2026-07-31)

### Problem: Audit rows are disappearing, or the table is growing without bound

**Status (Configuration):** `HIPAA_AUDIT_RETENTION_DAYS` (7 years) was declared but never applied; a weekly job now exports expired rows to gzipped JSONL under `AUDIT_ARCHIVE_DIR` **before** purging them. Purges are checkpoint-aligned, refuse to run on a chain that fails verification, and record a keyed HMAC attestation of the boundary so the surviving chain still verifies.

### Problem: Audit rows should survive loss of the host

**Fix:** Set `AUDIT_SHIP_WEBHOOK_URL`. The `audit_log_ship` task POSTs new rows as HMAC-signed NDJSON every 30 minutes, advancing a durable watermark only on acknowledgment. It is a no-op unless configured.

**Edge Case:** `audit_logs.organization_id` was added 2026-07-30 (migration `20260801_0009`, backfilled from `user_id`, hash-bound from version 3). Queries that previously filtered through the user relationship now filter the column directly.

---

## Privacy Rights: Export, Consent & Anonymization (2026-07-31)

### Problem: A member asks for everything the system holds about them

**Fix:** My Account → Privacy → **Download my data** (`GET /users/me/data-export`). Self-scoped, audited, rate-limited to 3/hour. Credentials, MFA secrets and tokens are never exported; audit history is summarized rather than dumped.

### Problem: A departed member asks to be erased

**Fix:** On the member's profile, **Anonymize member** under **Status** (Dropped or Archived members only, `members.manage`; added 2026-09-25), or `POST /users/{id}/anonymize`. It scrubs names, contacts, address, DOB, photo, emergency contacts, credentials and MFA material, and the applicant-era prospect record — while keeping operational history (training completions, attendance, dues) as the department's record. `users.anonymized_at` records the event.

**Edge Case:** Audit logs and election records are deliberately untouched — rewriting them would be tampering. Documents and meeting minutes are excluded from automatic retention deletion for the same reason: destroying official records stays a human decision.

---

## Approvals Require a Second Person (2026-08-01)

### Problem: An officer cannot approve their own request

**Status (Intentional — ISO/IEC 27001 A.5.3):** A treasurer could raise a check request and approve it; an instructor could examine themselves and record a pass that satisfied a certification; an officer could approve their own administrative hours. All three now require a second person.

**Edge Case:** Practice skills tests stay self-serve, and rejection is never blocked — withdrawing your own request is not a conflict of interest.

---

## Last Administrator Lockout (2026-08-01)

### Problem: A change to an administrator's role or status is refused

**Status (Intentional):** Nothing counted how many administrators an organization had left, so a sole administrator could lock out a whole department in one request — set their own status to `suspended` and authentication rejects them on the next call, with recovery requiring direct database access. The guard covers role assignment and removal, member delete, status change, archive, and position edit or delete.

---

## Frontend Env Vars That Do Nothing (2026-08-01)

### Problem: `VITE_ENABLE_PWA=false` still ships the service worker

**Status (Removed):** `VITE_WS_URL`, `VITE_ENV`, `VITE_ENABLE_PWA` and `VITE_ENABLE_ANALYTICS` were declared and documented but read by no code. Two were actively misleading — the inventory socket derives its URL from the page origin (which is what makes it work behind a reverse proxy), and the PWA plugin registers unconditionally, so the service worker whose `NetworkOnly` rule for `/api/` is part of the HIPAA caching posture shipped regardless.

**Edge Case:** Reintroduce one only alongside code that reads it.

---

## Member PII Visibility (2026-08-04)

### Problem: A member's date of birth and emergency contacts are missing from their profile

**Status (Intentional):** Both are restricted to `members.manage` holders and to the member themselves. The profile hides the emergency-contacts section entirely rather than rendering it empty, because an empty section reads as "none on file".

**Edge Case:** No organization setting can publish them — the contact-visibility toggles cover email, phone and mobile only. Leadership viewing another member's record writes `restricted_pii_disclosed` on the `user_viewed` audit event.

---

## Member Delete & Role Save Failures (2026-08-07)

### Problem: Permanently deleting a member is refused with a 409

This is intended. Some records must keep naming who filed them: budgets, purchase
requests, expense reports and IP exceptions among them. The message lists them.
Change the member's status and use **Anonymize member** instead, which removes
their personal information and leaves those records owned. Other mentions of the
member are cleared automatically.

---

## Web Push Notifications (2026-08-07)

<!-- video: 03-admin-21-push-sentry.mp4 -->

> **Video:** [Web Push, App Icons, TLS and Sentry](https://www.youtube.com/watch?v=9WOcGoLBUkI)

<!-- /video -->

### Problem: No push notifications arrive with the app closed

**Status (Configuration):** Push is **off by default**. Set `PUSH_ENABLED=true` plus `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT`, and install `pywebpush` — it is imported behind a guard so deployments that do not want push need not install it. Unconfigured, the service reports itself so and the UI hides the toggle.

**Edge Case:** On iOS the push API exists only once the PWA is installed to the home screen (16.4+), so Safari browsing shows a note to install the app in place of the toggle _(2026-12-28)_; before 16.4 it shows nothing. Subscriptions are per device, and rows are pruned only when the push service answers 404/410 — the sole signal that an app was uninstalled or its site data cleared.

### Problem: Push is configured, subscriptions succeed, and nothing is ever delivered

**Cause:** The keys were made by hand in the wrong encoding. The two are **not interchangeable**:

| Key                 | Required form                                                             | What happens if wrong                                                          |
| ------------------- | ------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `VAPID_PRIVATE_KEY` | Unpadded base64url of the **raw 32-octet P-256 scalar** (43 characters)   | `pywebpush` reads any other decoded length as DER and the signature is invalid |
| `VAPID_PUBLIC_KEY`  | Unpadded base64url of the **65-octet uncompressed point** (87 characters) | `pushManager.subscribe()` rejects it as `applicationServerKey`                 |

Both failures surface as a **silent 401 from the push service**, long after the browser accepted the subscription — so the subscription looks healthy and no notification is ever delivered.

**Fix:**

```bash
cd backend && python scripts/generate_vapid_keys.py
```

It prints both `.env` lines already filled in, in the exact encoding each consumer requires. **Regenerating the keypair invalidates every existing subscription** — members have to re-enable push on each device — so treat them as long-lived secrets and change them only when you have reason to believe they are wrong.

**Edge Case:** A push-service **outage** used to log a full traceback at ERROR for every subscription on every notification, because `pywebpush` does not wrap transport errors in `WebPushException` and the raw `requests` exception fell to the catch-all. It is now a single WARNING line — the condition is transient and, for a best-effort delivery path, non-fatal by design. If you are grepping logs for push failures, match `Web push transport error` at WARNING, not a traceback at ERROR.

---

## Pages Crashing to the Error Boundary (2026-08-07)

### Problem: A page shows the error screen instead of rendering empty

**Status (Fixed):** `api.get<T[]>` asserts the wire format without checking it, and ~190 service methods handed that straight to callers that spread or `.map` it — so one unexpected body took the whole page down. 166 methods across 20 files now verify the array they promise, with envelope reads guarded at the four consumers the service-level guard cannot reach.

**Edge Case:** The usual cause of an unexpected body is a captive portal or carrier interception page answering 200 with HTML — which is why this shows up on station Wi-Fi and on phones more than on desktops. `src/e2e/mobile-presentation.spec.ts` opens the authenticated routes at 390px.

---

## Skills Testing: Attempts, Conflicts & Result Visibility (2026-08-08)

### Problem: An examiner is refused when creating or completing a test

**Status (Intentional):** `max_attempts` on the linked pipeline requirement is now enforced, both at creation (so an examiner is refused before running an evaluation that could not count) and at completion (several can be started before any is submitted). An attempt is a completed, official, non-voided test. Voided results and practice attempts do not consume a chance, and a requirement already completed, verified or waived is exempt so recertification stays possible.

### Problem: A save is refused with 409, or autosave stops

**Status (Intentional):** Tests carry a version counter and an update sent against a stale version is refused, rather than one of two examiners silently losing their work and getting a success response. The test screen suspends autosave and says so instead of retrying a doomed write.

### Problem: A member cannot see their own result

**Status (Configuration):** The department sets what (`full` / `scores` / `none`), when (`on_completion` / `on_release`) and who, under **Skills-Test Results** in the training configuration editor, overridable per template or per test. Defaults are `full` / `on_completion`. Under `on_release` an officer must use the **Release** action beside **Void**.

**Edge Case:** A withheld result reads as absent rather than forbidden — refusals are `404` and the test is dropped from the list. Emailed results obey the same policy, resolved for the recipient rather than the sender.

---

## Development Environment: Tests, Hooks & Node Version (2026-08-08)

### Problem: Backend tests fail on a clean checkout with unexplained data

`pytest` uses a database named `intranet_test` and creates it if it is missing. Exporting `DB_NAME` points it somewhere else: unset it, or the tests read whatever that database holds.

### Problem: The pre-commit hook never runs

Run `npm ci` at the repository root once; it installs the hook.

### Problem: `npm ci` fails with "Missing: vite@... from lock file"

The manifest and the lockfile disagree, usually after a merge. Take the lockfile from `main` and re-apply your own dependency change with a targeted install, as `CLAUDE.md` describes. Node 22.22.1 or later is needed.

---

## Container & Docker Diagnostics

_Consolidated from the former `wiki/Troubleshooting-Containers.md` (2026-08-08)._

### Local uploads fail with `PermissionError` under `/app/uploads`

Fresh Compose volumes take their ownership from the backend image. Rebuilding
the image does not repair an existing, root-owned `uploads` volume. If
`docker compose exec backend stat -c '%u:%g %a' /app/uploads` reports
`0:0 755`, back up the volume and run the following from the Compose project
directory to change ownership of the volume root without deleting stored files:

```bash
backend=$(docker compose ps -q backend)
volume=$(docker inspect --format '{{range .Mounts}}{{if eq .Destination "/app/uploads"}}{{.Name}}{{end}}{{end}}' "$backend")
image=$(docker inspect --format '{{.Image}}' "$backend")
test -n "$volume" && docker run --rm --network=none --user 0:0 \
  --cap-drop=ALL --cap-add=CHOWN --mount "type=volume,src=$volume,dst=/uploads" \
  --entrypoint chown "$image" 1000:1000 /uploads
```

Check that the application user can now write with
`docker compose exec backend test -w /app/uploads`. This procedure is for
the Compose named volume; for a bind mount, correct the directory ownership
on the host instead.

### Container Won't Start

#### Check Logs

```bash
docker compose logs backend
docker compose logs frontend
docker compose logs mysql
docker compose logs redis
```

#### Common Causes

| Symptom                                                     | Cause                                                                                                                                                                                                                                                                                                                                                                               | Fix                                                                                                                                                                  |
| ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Backend crashes on startup                                  | Missing or invalid `.env`                                                                                                                                                                                                                                                                                                                                                           | Check required env vars (SECRET_KEY, ENCRYPTION_KEY, etc.)                                                                                                           |
| Backend exits with "SECURITY FAILURE"                       | Default secrets in production                                                                                                                                                                                                                                                                                                                                                       | Generate real secrets: `openssl rand -hex 32`                                                                                                                        |
| MySQL fails to start                                        | Port conflict or data corruption                                                                                                                                                                                                                                                                                                                                                    | Check port 3306, see [Recover from a failed upgrade](./BACKUP.md#recover-from-a-failed-upgrade); `docker compose down -v` destroys all data                          |
| Redis marked unhealthy                                      | Health check warning suppression                                                                                                                                                                                                                                                                                                                                                    | Add `--no-auth-warning` to Redis health check                                                                                                                        |
| Frontend exits immediately                                  | Build failure                                                                                                                                                                                                                                                                                                                                                                       | Rebuild: `docker compose build --no-cache frontend`                                                                                                                  |
| Frontend build fails on `"/frontend/nginx.conf": not found` | The compose file being built still names `./frontend` as the frontend context, while every path the Dockerfile copies is now root-relative. `docker compose config` validates YAML and interpolation only — it never opens the Dockerfile — so this passes validation and fails minutes into the build. A `git pull` does not repair a compose file the deployment maintains itself | `./scripts/sync-compose-build-context.sh --fix -f docker-compose.yml` (drop `--fix` to report only). `unraid/update.sh` now runs it between the pull and the rebuild |

### Container Health Checks

```bash
# Check all container statuses
docker compose ps

# Check specific container health
docker inspect --format='{{.State.Health.Status}}' intranet-backend

# View health check logs
docker inspect --format='{{json .State.Health}}' intranet-backend | jq
```

#### Expected Health States

| Container  | Expected | Health Check                                                                          |
| ---------- | -------- | ------------------------------------------------------------------------------------- |
| `backend`  | healthy  | HTTP GET /health                                                                      |
| `frontend` | healthy  | `wget http://127.0.0.1:80/` — the literal address, **not** `localhost` _(2026-08-07)_ |
| `mysql`    | healthy  | TCP `SELECT 1` as the application user in the configured database                     |
| `redis`    | healthy  | redis-cli ping                                                                        |

---

### Port Conflicts

```bash
# Check what's using a port The Logbook publishes: 3000 (FRONTEND_PORT),
# 3002 (PUBLIC_SITE_PORT), and 3001 (BACKEND_PORT) only when
# docker-compose.prod.yml is not in use
lsof -i :3000
lsof -i :3002

# Change ports in .env, then run: docker compose up -d
FRONTEND_PORT=3100
PUBLIC_SITE_PORT=3102
```

---

### Container Networking

```bash
# Verify containers are on same network
docker compose exec backend python -c "import socket; print(socket.gethostbyname('mysql'))"

# Test connectivity between containers
docker compose exec frontend wget -qO- http://backend:3001/health

# Test backend can reach database
docker compose exec backend python -c "import socket; socket.create_connection(('mysql', 3306), 5); print('ok')"
```

---

### Resource Issues

```bash
# Check resource usage
docker stats

# Check disk usage
docker system df

# Clean up unused resources
docker image prune -a
docker builder prune
# Never add --volumes: with the containers stopped it deletes the database
```

---

### Container Conflict Cleanup

A message such as `The container name "/intranet-backend" is already in use` means
an earlier copy is still there, often started from another folder.

```bash
# See what is running, and which folder it was started from
docker ps -a --filter name=intranet --format '{{.Names}}\t{{.Status}}\t{{.Label "com.docker.compose.project.working_dir"}}'
```

Run `docker compose down` in that folder, then `docker compose up -d` in the one
you want. To run two copies side by side, give the second its own
`LOGBOOK_CONTAINER_PREFIX` in `.env`. Do not remove volumes: they hold the
database and the uploads.

---

## Backend Service Diagnostics

_Consolidated from the former `wiki/Troubleshooting-Backend.md` (2026-08-08)._

### Backend Won't Start

#### "SECURITY FAILURE" Error

**Cause:** Default or missing security configuration in production mode.

**Fix:** Generate required secrets:

```bash
echo "SECRET_KEY=$(openssl rand -hex 32)"
echo "ENCRYPTION_KEY=$(openssl rand -hex 32)"
echo "ENCRYPTION_SALT=$(openssl rand -hex 16)"
```

Add to `.env` and restart: `docker compose restart backend`

#### "Database not initialized" Error

**Cause:** Backend started before MySQL was ready.

**Fix:**

```bash
docker compose down
docker compose up -d mysql
# Wait for MySQL to be healthy
docker compose up -d backend frontend
```

#### "Can't connect to MySQL server" Error

**Cause:** `DB_HOST` doesn't match Docker service name.

**Fix:** Set `DB_HOST=mysql` in `.env` (not `db`).

---

### API Errors

#### Health Check

```bash
# Backend health
curl http://YOUR-IP:3001/health
# Expected once started: {"status":"healthy","ready":true}
# "degraded" means MySQL or Redis is unreachable; "unhealthy" (HTTP 503)
# means startup failed, the schema is inconsistent, or the database query
# raised an error. While the app is still starting,
# the body also carries "checks": {"database": ..., "redis": ...}.

# System and configuration detail (ENVIRONMENT=development only; staging and
# production answer 404)
curl http://YOUR-IP:3001/health/detailed
```

#### Common API Errors

| Status | Meaning           | Common Cause                             |
| ------ | ----------------- | ---------------------------------------- |
| 400    | Bad Request       | Invalid input, missing required fields   |
| 401    | Unauthorized      | Expired or missing JWT token             |
| 403    | Forbidden         | Insufficient permissions for this action |
| 404    | Not Found         | Invalid ID or endpoint                   |
| 409    | Conflict          | Duplicate entry (email, barcode, etc.)   |
| 422    | Validation Error  | Request body fails schema validation     |
| 429    | Too Many Requests | Rate limit exceeded                      |
| 500    | Server Error      | Check backend logs for stack trace       |

#### Viewing Detailed Error Logs

```bash
# Recent backend logs
docker compose logs --tail=100 backend

# Follow logs in real-time
docker compose logs -f backend

# Search for specific errors
docker compose logs backend | grep "ERROR"
docker compose logs backend | grep "Traceback"
```

---

### Database Migration Issues

#### "Multiple heads detected"

```bash
# Check migration chain
docker compose exec backend alembic heads
docker compose exec backend alembic history --verbose
```

#### Migration version mismatch

```bash
# Check current version
docker compose exec mysql mysql -u root -p$MYSQL_ROOT_PASSWORD intranet_db -e "SELECT * FROM alembic_version;"

# Run all pending migrations
docker compose exec backend alembic upgrade head
```

**Backend refuses to start with "Refusing destructive fresh-database
initialization"** _(2026-08-11)_: the database's stamped Alembic revision is
not known to this release. Before this guard, startup silently deleted
`alembic_version` and re-ran the destructive fresh-database path — which could
destroy a real installation whose revision id had simply been renamed. This is
a deliberate hard stop, not a corruption: confirm you deployed the right
image/version for this database, take a backup, then reconcile the revision
(for a database stamped with a renamed/interim revision, stamp the equivalent
released revision — `alembic stamp <revision>` — and run
`alembic upgrade head`). Never "fix" it by dropping `alembic_version` on a
database that contains data.

---

### Performance Issues

#### Slow API Responses

1. Find the slow requests:

```bash
docker compose logs backend | grep -E "\([0-9]{4,}ms\)"
```

2. Check what the database is doing:

```bash
docker compose exec mysql mysql -u root -p -e "SHOW PROCESSLIST;"
```

3. Check memory and processor use:

```bash
docker stats --no-stream
```

---

### MissingGreenlet Errors

**Symptom:** `MissingGreenlet: greenlet_spawn has not been called` in logs

**Cause:** Accessing lazy-loaded SQLAlchemy relationships in an async context without eager loading.

**Fix:** Use `selectinload()` for relationships accessed after `await`:

```python
result = await db.execute(
    select(User).options(selectinload(User.roles)).where(User.id == user_id)
)
```

---

### API Documentation

The backend automatically generates API documentation:

| URL                                | Format                   |
| ---------------------------------- | ------------------------ |
| `http://YOUR-IP:3001/docs`         | Swagger UI (interactive) |
| `http://YOUR-IP:3001/redoc`        | ReDoc (read-only)        |
| `http://YOUR-IP:3001/openapi.json` | OpenAPI JSON spec        |

---

## Frontend & Browser Diagnostics

_Consolidated from the former `wiki/Troubleshooting-Frontend.md` (2026-08-08)._

### Blank Page (React Won't Load)

#### Symptoms

- HTML loads but React doesn't render
- White screen with no content
- 200/304 responses in nginx logs but nothing visible

#### Most Common Cause

Missing or incorrect `VITE_API_URL` in `frontend/.env`. Vite bakes environment variables at **build time**.

#### Fix

1. Create/update `frontend/.env`:

```bash
VITE_API_URL=/api/v1
```

2. Rebuild frontend:

```bash
docker compose stop frontend
docker compose build --no-cache frontend
docker compose up -d frontend
```

---

### Malformed API URLs

**Symptom:** URLs show `http//` instead of `http://`

**Cause:** Frontend built with wrong `VITE_API_URL`.

**Fix:** Use the relative URL `/api/v1` and rebuild. On Unraid, build from source with that folder's own compose file:

```bash
docker compose -f unraid/docker-compose-build-from-source.yml build --no-cache frontend
```

---

### CORS Errors

**Symptom:** Browser console shows `Access-Control-Allow-Origin` errors

**Fix:** Update `ALLOWED_ORIGINS` in root `.env`:

```bash
ALLOWED_ORIGINS=http://YOUR-IP:3000
```

Then restart backend: `docker compose restart backend`

---

### Browser Console Errors

| Error                                          | Cause                  | Fix                             |
| ---------------------------------------------- | ---------------------- | ------------------------------- |
| `Failed to load module script`                 | Stale build            | Rebuild frontend                |
| `NetworkError` / `Failed to fetch`             | Wrong VITE_API_URL     | Check frontend/.env             |
| `CORS policy` blocking                         | Missing CORS origin    | Update ALLOWED_ORIGINS          |
| `TypeError: Cannot read property of undefined` | API response mismatch  | Clear cache, check backend logs |
| `ChunkLoadError`                               | Outdated cached chunks | Hard refresh (Ctrl+Shift+R)     |

---

### PWA / Service Worker Issues

**Symptom:** Old version of the app persists after update

**Fix:**

1. Clear browser cache
2. Unregister service worker: Browser DevTools > Application > Service Workers > Unregister
3. Hard refresh (Ctrl+Shift+R)

---

### Debugging Frontend

```bash
# Check frontend logs
docker compose logs frontend

# Check nginx config
docker compose exec frontend cat /etc/nginx/conf.d/default.conf

# Check what's built into the bundle
docker compose exec frontend ls -la /usr/share/nginx/html/assets/

# Verify API URL in bundle
docker compose exec frontend sh -c "cat /usr/share/nginx/html/assets/index-*.js" | grep -o "http[^\"']*" | head -5
```

---

## Database Diagnostics

_Consolidated from the former `wiki/Troubleshooting-Database.md` (2026-08-08)._

### Connection Issues

#### Can't Connect to Database

**Error:** `Can't connect to MySQL server on 'db'`

**Cause:** `DB_HOST` set to `db` instead of `mysql`.

**Fix:**

```bash
# Check your .env
grep DB_HOST .env

# Correct value
DB_HOST=mysql
```

#### Backend Waits Forever for Database

**Cause:** MySQL container not yet healthy when backend starts.

**Fix:**

```bash
# Start MySQL first
docker compose up -d mysql

# Wait for it to be healthy
docker compose ps  # Should show "healthy"

# Then start backend
docker compose up -d backend
```

#### Access MySQL Shell

```bash
# Via Docker
docker compose exec mysql mysql -u logbook_user -p

# Once connected:
SHOW DATABASES;
USE intranet_db;
SHOW TABLES;
```

---

### Migration Issues

#### Alembic Version Mismatch

**Error:** `Can't locate revision identified by '0001'`

**Fix:**

```bash
# See which revision the database is at
docker-compose exec mysql mysql -u root -p$MYSQL_ROOT_PASSWORD the_logbook \
  -e "SELECT * FROM alembic_version;"

# See whether this release knows it
docker-compose exec backend alembic history | grep '<that revision>'
```

If this release does not know the revision, the database was last run by a
different version: deploy that version or a newer one, or restore the backup
taken before the upgrade ([BACKUP.md](./BACKUP.md)).

**Never set `version_num` to `20260118_0001`.** That value marks a new, empty
installation, whose tables the backend drops and rebuilds. Earlier versions of
this page gave it as the fix, and it erased the database. Since 2026-12-23 the
backend refuses to start instead when the database holds data. If you followed
the old advice and startup now stops, put the original revision back with
`alembic stamp <revision>` and restart.

#### Multiple Heads Detected

**Error:** `Multiple heads detected`

```bash
# Check migration chain
docker compose exec backend alembic heads
docker compose exec backend alembic history --verbose

# Look for duplicate revision IDs
grep -h "^revision = " backend/alembic/versions/*.py | sort | uniq -d
```

#### Table Already Exists

**Error**: `Table 'X' already exists`

**Cause**: An earlier upgrade stopped partway: the table was made but the step was
not recorded.

**Fix**: Do not edit `alembic_version` by hand to skip the step; whatever else it
does would be lost. Follow
[Recover from a failed upgrade](./BACKUP.md#recover-from-a-failed-upgrade).

---

#### Run All Migrations

```bash
docker compose exec backend alembic upgrade head
```

---

### Data Issues

#### Org-Scoped Unique Constraints

**Error:** `Duplicate entry for key 'uq_item_org_barcode'`

**Cause:** Barcodes/asset tags must be unique within each organization.

**Fix:** Search for the existing item with the same code. Either change the new item's code or update the existing one.

---

### Backup & Restore

Use the backup script, which covers the database and the uploaded files, checks the
archive and can encrypt it:

```bash
./scripts/backup.sh
./scripts/backup.sh --restore backups/<file>
```

See [BACKUP.md](./BACKUP.md) for schedules, encrypted archives and testing a
restore.

---

### Performance

#### Slow Queries

```bash
# Check active queries
docker compose exec mysql mysql -u root -p -e "SHOW PROCESSLIST;"

# Enable slow query log
docker compose exec mysql mysql -u root -p -e "SET GLOBAL slow_query_log = 'ON';"
docker compose exec mysql mysql -u root -p -e "SET GLOBAL long_query_time = 2;"
```

#### Table Statistics

```bash
docker compose exec mysql mysql -u root -p intranet_db \
  -e "SELECT table_name, table_rows, data_length/1024/1024 AS 'Size (MB)' FROM information_schema.tables WHERE table_schema='intranet_db' ORDER BY data_length DESC;"
```

---

## SMTP Provider Compatibility

### Problem: Email sending fails for Gmail, Office 365, or self-hosted SMTP

**Symptoms:** Emails fail with SSL/TLS handshake errors or connection timeouts depending on the SMTP provider.

**Root Cause:** The email service used a single connection strategy that didn't account for different SMTP providers' TLS requirements.

**Fix (Commit `d809426`):**

- **Gmail**: Uses STARTTLS on port 587. Set `SMTP_ENCRYPTION=tls`
- **Office 365**: Uses STARTTLS on port 587. Set `SMTP_ENCRYPTION=tls`
- **Self-hosted (SSL)**: Uses SSL on port 465. Set `SMTP_ENCRYPTION=ssl`
- **Self-hosted (plain)**: Uses plain SMTP on port 25. Set `SMTP_ENCRYPTION=none`

`SMTP_ENCRYPTION` is documented in `.env.example` and `.env.example.full`.

---

## Late September 2026 Fixes (2026-09-24 → 10-04)

### Problem: An upload larger than 1 MB fails with 413 Request Entity Too Large

**Cause (Fixed 2026-09-30):** `frontend/nginx.conf` set no
`client_max_body_size`, so nginx's 1 MB default applied to everything proxied
to `/api` in the default Docker deployment — a single 2 MB phone screenshot
was refused before the backend saw it. The infrastructure nginx and the AWS
guide's host nginx allowed 50 MB, below the backend's own 60 MB ceiling
(`MAX_REQUEST_BODY_SIZE`), so a maximum-size 50 MB prospect document (plus its
multipart envelope) or a suggestion with five 10 MB screenshots failed there.

**Solution:** All three now use `60M`. Rebuild the frontend image
(`docker compose up -d --build`) to pick it up. A reverse proxy you maintain
yourself — Nginx Proxy Manager, SWAG, a host nginx — has its own limit: set it
to `60M` too, or it will still refuse first.

**Which layer refused it:** the backend's own 413 is JSON —
`{"detail":"Request body too large"}` — and a proxy's is an HTML error page.
Since 2026-12-06 the backend gives that 413 for a body streamed without a
`Content-Length` as well; before, such an upload over the cap came back as a
400 ("There was an error parsing the body") or, from an endpoint that did not
read the body, as a success.

### Problem: The `production` profile's nginx container will not start

**Symptom:** `[emerg] cannot load certificate "/etc/nginx/ssl/fullchain.pem"`.

**Cause (Changed 2026-09-30):** The container now reads
`infrastructure/nginx/docker.conf` and its certificate from
`infrastructure/nginx/ssl/` (`fullchain.pem`, `privkey.pem`), and will not start
without both. See [DEPLOYMENT.md](DEPLOYMENT.md#docker-compose-production-profile)
and [UPGRADING.md](UPGRADING.md).

### Problem: The app is still reachable over plain HTTP on port 3000 behind the nginx container

**Cause:** `--profile production` starts nginx but leaves the frontend's port
3000 published. Pin
`COMPOSE_FILE=docker-compose.yml:docker-compose.prod.yml:docker-compose.proxy.yml`
in `.env`; the proxy file unpublishes port 3000 so nginx is the only way in.
The installers respect that pin since 2026-09-30 — before, re-running one
republished port 3000 until the next `docker compose up -d`.

### Problem: Finance — creating a fiscal year fails with 422, or clearing a field does nothing

**Cause (Fixed 2026-09-30):** The Finance pages sent camelCase field names and
the server read only snake_case. Creates were refused for "missing" fields;
updates silently dropped every multi-word field (a cleared **Budget** on a
purchase request reported success and kept the old one). Every Finance request
now accepts both spellings. Re-make any edit that "saved" without effect.

### Problem: Finance — a request is stuck in Pending Approval with no approval steps

**Cause:** No approval chain matched it, or the chain has no steps.
**Solution (2026-09-30):** a `finance.approve` holder other than the requester
opens the request and uses the **"No approval chain applies to this request"**
panel's **Approve** or **Deny**. Add steps to the chain (Finance Administration → Settings →
Approval Chains → **Add step**, built 2026-09-29) to route future requests.

### Problem: IP Security — New Request, Reject, Revoke or Add Country fails with 422

**Cause (Fixed 2026-09-29):** the page posted camelCase bodies to snake_case
schemas. **Approve** succeeded but dropped the duration override and notes —
check exceptions approved before this date.

### Problem: A time in an email, PDF or CSV is a day (or several hours) off

**Cause (Fixed 2026-09-25 → 09-27):** emailed times, PDF dates and several CSV
exports used UTC, and many "today" checks used the server's UTC date. They now
use the timezone in **Settings → Organization → Profile → Timezone**
(America/New_York when unset). **If times are still off, check that setting.**
Training records created before 2026-09-27 from evening events keep their UTC
date by design — see KNOWN_LIMITATIONS.md, "Today" Is the Department's Date.

### Problem: A new member cannot sign in — nobody knows their password

**Cause (Fixed 2026-09-27):** With email off, **Add Member** and prospect
conversion generated a temporary password that only the (unsent) welcome email
carried. Now Add Member requires **Set initial password** when email cannot
send, Import Members withdraws **Send welcome emails now**, and the conversion
dialog asks how the member gets a password. For an account created before the
fix, use **Reset Password** in Member Management.

### Problem: Requests with no or malformed `Host` header now get 400

**Cause (2026-09-24):** starlette 1.7.0's `TrustedHostMiddleware` parses `Host`
properly wherever the Host allowlist is active (production, staging, or any
environment with `TRUSTED_HOSTS` set). Make health checks and proxies send the real hostname. See
[Configuration → Security](../wiki/Configuration-Security.md#host-header-allowlist-2026-07).

### Problem: A finance request is waiting and nobody can approve it _(2026-10-05)_

**Cause:** Approval steps now go to the approver they name. A step that names a
position nobody active holds, a member who has left, a permission nobody has, or
a mistyped email leaves its requests waiting with nobody able to act.

**Fix:** Open **Finance Administration → Settings → Approval Chains**: a step nobody can act on
carries a warning chip ("No active member can act on this step", "That position
no longer exists", …) with "N requests waiting", and the page banner counts them.
Rename the step's approver. In the meantime a holder of
`finance.configure_approvals` can approve or deny from **Approvals** ("Not
assigned to you" rows) by giving an override reason, which is audited at warning
severity; nobody can approve their own request. The same list is
`GET /api/v1/finance/approval-chains/approver-coverage`.

### Problem: A scheduled task failed and nobody was told _(2026-10-05)_

Failures of per-organization scheduled tasks (event, shift and series reminders,
post-event and post-shift validation, end-of-shift summary, trainee escalation,
compliance auto-report, event request reminders, officer directory sync,
prospect attendance advance, Salesforce sync, and the others run through the
per-organization loop) are written to **Administration → Error Monitor**, labelled
**Scheduled task**, with the task name. Before this they reached
only the backend log and Sentry. A task that fails for one organization does not
stop the others.

_(2026-12-13)_ A production server (`ENVIRONMENT=production`) leaves the
traceback off the entry. The backend log keeps it: look for
`Scheduled task '<name>' failed for organization <id>` at the entry's time
(`docker compose logs backend`). The entry's **Page & Action** reads
"Scheduled task: <name>"; an entry that ran no request at all reads "Not
recorded".

### Problem: Skills-testing CSV export is refused with 400 _(2026-10-05)_

The Test Records export needs a date range of at most 366 days
(`date_from` and `date_to`). Set the tab's date range (it defaults to the last
twelve months); the Export button is disabled with the reason when the range is
missing or longer than a year. The **Needs Validation** deep link opens undated,
so set a range before exporting.

## Still Stuck?

1. **Search this guide** — Ctrl+F with keywords from your error. It is one file
   precisely so that one search covers everything.
2. **Jump to the diagnostics for your area** — [Containers](#container--docker-diagnostics), [Backend](#backend-service-diagnostics), [Frontend](#frontend--browser-diagnostics) or [Database](#database-diagnostics). Each is a symptom-to-command runbook rather than a fix log.
3. **Review recent changes** — [CHANGELOG.md](../CHANGELOG.md) records what shipped
   and when; an entry dated near the day the behavior changed is usually the
   explanation.
4. **Open an issue** — [GitHub Issues](https://github.com/thegspiro/the-logbook/issues) with:
   - Error message (full text)
   - Steps to reproduce
   - Environment (Docker, Unraid, bare metal)
   - Browser and OS version
   - Backend logs (`docker compose logs --tail 100 backend`)

See [Getting Help](#getting-help) above for the full diagnostic bundle to
gather before filing.
