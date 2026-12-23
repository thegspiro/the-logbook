# The Logbook - Troubleshooting Guide

## Overview

This is **the** troubleshooting guide for The Logbook — every module, plus deployment, build, migration and CI issues. It is the single source: there is nowhere else to add a troubleshooting entry, and nothing else to keep in sync with it.

> **Seven troubleshooting documents were consolidated into this one (2026-08-08).** `docs/troubleshooting/README.md`, a hand-edited `wiki/Troubleshooting.md`, and the four per-area wiki pages (`Troubleshooting-Containers`, `-Backend`, `-Frontend`, `-Database`) all covered overlapping ground and drifted apart — the digest and the wiki copy froze at 2026-03-12 while this file kept moving, and each held entries the others lacked. The per-area pages were never even in `setup-wiki.sh`'s publish list, so the wiki sidebar links to them were dead. Their diagnostics now live here as [Container & Docker](#container--docker-diagnostics), [Backend Service](#backend-service-diagnostics), [Frontend & Browser](#frontend--browser-diagnostics) and [Database](#database-diagnostics), and the wiki page is **generated** from this file at publish time, so none of it can drift again. Add new entries here.

**Last Updated**: 2026-08-08, later the same day (skills-testing officer validation and the candidate-lookup guards; prospective-members kanban truncation, bulk actions, no-op advance and the `referred_by` org check; the VAPID keygen fix and the silent-401 it caused; public pages unreadable in dark mode; touch-target and minimum-text-size floors)

**Previously**: 2026-08-08 (consolidated the three troubleshooting documents into this one; added the 2026-04 → 2026-08 entries that had only ever been written into the deployment digest — deployment posture and compose overrides, host-header and reverse-proxy trust, DB/Redis TLS verification, OAuth sign-in failure codes, the forced-password-change trap, audit retention and shipping, privacy rights, the offline-queue and skills-testing entries, and the rest)

**Previously**: 2026-03-12 (finance module; recurring events with monthly-by-weekday and annual patterns; prospective members event linking; minutes module refactoring; QR check-in timezone fixes; timezone standardization across 34 files; ballot email notifications with org logo; auth cookie LAN HTTP fix; events settings refactor and JSON persistence fix; custom categories schema fix; form value `??` to `||` migration; 94 TypeScript error fixes; ESLint zero errors; slug internalization; plus all previous updates)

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
19. [Error Handling Patterns](#error-handling-patterns)
20. [Skills Testing Module Issues](#skills-testing-module-issues)
21. [Public Outreach Request Pipeline Issues](#public-outreach-request-pipeline-issues)
22. [Admin Hours Module Issues](#admin-hours-module-issues)
23. [Scheduling Shift Pattern Issues](#scheduling-shift-pattern-issues)
24. [Elections Module — Voting & Detail Page Issues](#elections-module--voting--detail-page-issues)
25. [Backend Logging & Observability](#backend-logging--observability)
26. [Organization Settings Issues](#organization-settings-issues)
27. [Member ID Card Issues](#member-id-card-issues)
28. [Dynamic Import / Chunk Load Issues](#dynamic-import--chunk-load-issues)
29. [Platform Analytics Issues](#platform-analytics-issues)
30. [Brute-Force & Rate Limiting Issues](#brute-force--rate-limiting-issues)
31. [Navigation & Module Enablement Issues](#navigation--module-enablement-issues)
32. [Frontend Cache Refresh Issues](#frontend-cache-refresh-issues)
33. [Scheduling Module Refactor Issues](#scheduling-module-refactor-issues)
34. [Security Alert & Audit Issues](#security-alert--audit-issues)
35. [Accessibility & Theme Issues](#accessibility--theme-issues)
36. [Email Notification Templates Issues](#email-notification-templates-issues)
37. [Session & Login Resilience Issues](#session--login-resilience-issues)
38. [Admin Hours Edit & Sessions Issues](#admin-hours-edit--sessions-issues)
39. [Shift Editing & Position Change Issues](#shift-editing--position-change-issues)
40. [Training Registry & Import Issues](#training-registry--import-issues)
41. [CSS Migration & Inline Style Issues](#css-migration--inline-style-issues)
42. [MySQL Connection Resilience](#mysql-connection-resilience)
43. [Getting Help](#getting-help)
44. [Appendix: Common Scenarios](#appendix-common-scenarios)
45. [Prospective Members Module Issues](#prospective-members-module-issues)
46. [Elections Module Issues](#elections-module-issues)
47. [Meeting Minutes Module Issues](#meeting-minutes-module-issues)
48. [Documents Module Issues](#documents-module-issues)
49. [Events Module Issues](#events-module-issues)
50. [Locations & Kiosk Display](#locations--kiosk-display)
51. [Theme & Display Issues](#theme--display-issues)
52. [Dashboard Issues](#dashboard-issues)
53. [TypeScript Build Issues](#typescript-build-issues)
54. [Centralized Constants & Enum Usage Issues](#centralized-constants--enum-usage-issues)
55. [CSS Variable & Theming Issues](#css-variable--theming-issues)
56. [Dependency Version Management](#dependency-version-management)
57. [Docker Compose Profile Issues](#docker-compose-profile-issues)
58. [Frontend Dependency Issues](#frontend-dependency-issues)
59. [Migration Issues on Unraid](#migration-issues-on-unraid)
60. [Insider Threat Security Fixes](#insider-threat-security-fixes)
61. [Version History](#version-history)
62. [Backend Configuration Issues (Added 2026-02-08)](#backend-configuration-issues-added-2026-02-08)
63. [Database Migration Best Practices](#database-migration-best-practices)
64. [Startup Sequence Issues](#startup-sequence-issues)
65. [Recent Fixes Summary](#recent-fixes-summary)
66. [Mobile Member ID Scanner Issues](#mobile-member-id-scanner-issues)
67. [API Service Split & Import Issues](#api-service-split--import-issues)
68. [exactOptionalPropertyTypes Issues](#exactoptionalpropertytypes-issues)
69. [Route Module Extraction Issues](#route-module-extraction-issues)
70. [Python Typing Modernization Issues](#python-typing-modernization-issues)
71. [IP Spoofing & Security Middleware](#ip-spoofing--security-middleware)
72. [Module Component Decomposition Issues](#module-component-decomposition-issues)
73. [Tailwind CSS v4 Migration Issues](#tailwind-css-v4-migration-issues)
74. [React 19 Upgrade Issues](#react-19-upgrade-issues)
75. [ESLint v9 Flat Config Issues](#eslint-v9-flat-config-issues)
76. [Vitest 4 & Zod 4 Upgrade Issues](#vitest-4--zod-4-upgrade-issues)
77. [Forms Module — Integration & Builder Issues](#forms-module--integration--builder-issues)
78. [Pipeline Stage Reorder & New Stage Types](#pipeline-stage-reorder--new-stage-types)
79. [Member CSV Import Issues](#member-csv-import-issues)
80. [Inventory CSV Import Issues](#inventory-csv-import-issues)
81. [Events Settings 422 Errors](#events-settings-422-errors)
82. [Onboarding Auth Cookie Issues](#onboarding-auth-cookie-issues)
83. [Docker Frontend Build Issues](#docker-frontend-build-issues)
84. [Alembic Migration Graph Walk Failures](#alembic-migration-graph-walk-failures)
85. [WebSocket CSRF Dependency Errors](#websocket-csrf-dependency-errors)
86. [Form-to-Pipeline Integration Issues](#form-to-pipeline-integration-issues)
87. [Facility Address Display Issues](#facility-address-display-issues)
88. [Admin Hours camelCase Mismatch](#admin-hours-camelcase-mismatch)
89. [Custom Event Categories Issues](#custom-event-categories-issues)
90. [ProspectResponse Metadata Serialization](#prospectresponse-metadata-serialization)
91. [Modal Click-Through Issues](#modal-click-through-issues)
92. [Theme Variable Compliance Issues](#theme-variable-compliance-issues)
93. [Email Template Enum Drift](#email-template-enum-drift)
94. [Inventory Empty String Clearing Issues](#inventory-empty-string-clearing-issues)
95. [Inventory WebSocket 403 & 422 Errors](#inventory-websocket-403--422-errors)
96. [Inventory Charges & Return Request Issues](#inventory-charges--return-request-issues)
97. [Barcode Label Printing Issues](#barcode-label-printing-issues)
98. [Training Recertification & xAPI Issues](#training-recertification--xapi-issues)
99. [Compliance Officer Dashboard Issues](#compliance-officer-dashboard-issues)
100. [Grants Module Serialization Issues](#grants-module-serialization-issues)
101. [GrantNote Metadata Attribute Conflict](#grantnote-metadata-attribute-conflict)
102. [Reports Rank Display Issues](#reports-rank-display-issues)
103. [Prospective Member Stage History Issues](#prospective-member-stage-history-issues)
104. [Clipboard Copy Fallback Issues](#clipboard-copy-fallback-issues)
105. [Onboarding Auth State Reset Issues](#onboarding-auth-state-reset-issues)
106. [Unraid App Removal Cleanup](#unraid-app-removal-cleanup)
107. [Facilities MissingGreenlet Error](#facilities-missinggreenlet-error)
108. [Login Cookie Delivery & Auth Flow Issues](#login-cookie-delivery--auth-flow-issues)
109. [Security Middleware ASGI & Memory Issues](#security-middleware-asgi--memory-issues)
110. [Elections Ballot Position Matching Issues](#elections-ballot-position-matching-issues)
111. [Events Attendance Finalization Issues](#events-attendance-finalization-issues)
112. [Facilities Container Startup Crash Chain](#facilities-container-startup-crash-chain)
113. [Facilities Route Ordering & Seed Data Issues](#facilities-route-ordering--seed-data-issues)
114. [Facilities Room-Location Integration Issues](#facilities-room-location-integration-issues)
115. [Facilities NFPA Compliance Fields](#facilities-nfpa-compliance-fields)
116. [Onboarding Empty String 422 Errors](#onboarding-empty-string-422-errors)
117. [Pydantic 422 Error Display Issues](#pydantic-422-error-display-issues)
118. [QR Check-In Timezone & ISO String Issues](#qr-check-in-timezone--iso-string-issues)
119. [Recurring Event Pattern Issues](#recurring-event-pattern-issues)
120. [Events Settings JSON Persistence Issues](#events-settings-json-persistence-issues)
121. [Custom Event Categories Schema Issues](#custom-event-categories-schema-issues)
122. [Form Value Empty String 422 Errors](#form-value-empty-string-422-errors)
123. [Minutes Module Table Name Issues](#minutes-module-table-name-issues)
124. [Auth Cookie LAN HTTP Issues](#auth-cookie-lan-http-issues)
125. [TypeScript Build Error Batch Fix](#typescript-build-error-batch-fix)
126. [Prospective Members Event Linking](#prospective-members-event-linking)
127. [Dues Payment & Waiver Issues](#dues-payment--waiver-issues)
128. [Complete Fresh Rebuild (Nuclear Option)](#complete-fresh-rebuild-nuclear-option)
129. [Expected Successful State](#expected-successful-state)
130. [Quick Diagnostic Checklist](#quick-diagnostic-checklist)
131. [Quick Commands Cheatsheet](#quick-commands-cheatsheet)
132. [Equipment Checks & Shift Reports](#equipment-checks--shift-reports-2026-04-04--2026-04-09)
133. [Training Program 500s](#training-program-500s-2026-04-04)
134. [Salesforce Sync](#salesforce-sync-2026-04-10--2026-04-12)
135. [Cloudflare Email Platform](#cloudflare-email-platform-2026-04-26)
136. [Offline Queue & Pending Sync](#offline-queue--pending-sync-2026-05-01--2026-05-02)
137. [Training Attachments & Exports](#training-attachments--exports-2026-05-24--2026-05-25)
138. [Prospect Documents & the Coordinator Role Rename](#prospect-documents--the-coordinator-role-rename-2026-05-28)
139. [OAuth Sign-In Failures](#oauth-sign-in-failures-2026-05-29)
140. [Compliance Evaluation Period](#compliance-evaluation-period-2026-05-29)
141. [Login Blocked Until Configured](#login-blocked-until-configured-2026-06-25)
142. [Forced Password Change Rejected as "Changed Recently"](#forced-password-change-rejected-as-changed-recently-2026-06-25)
143. [Inventory Impact Planner](#inventory-impact-planner-2026-06-22--2026-06-23)
144. [Training Pipelines: Self-Service Limits & Alerts](#training-pipelines-self-service-limits--alerts-2026-07-14--2026-07-16)
145. [Shift Finalize Gates](#shift-finalize-gates-2026-07-16)
146. [Messaging Escalation & Acknowledgment](#messaging-escalation--acknowledgment-2026-07-17)
147. [Field Encryption Upgrade](#field-encryption-upgrade-2026-07-21--2026-08-01)
148. [Shared-Device Data Leaks](#shared-device-data-leaks-2026-07-21--2026-07-27)
149. [Production Posture & Compose Overrides](#production-posture--compose-overrides-2026-07-27)
150. [Host Header & Reverse-Proxy Trust](#host-header--reverse-proxy-trust-2026-07-27)
151. [DB / Redis TLS Verification](#db--redis-tls-verification-2026-07-27--2026-08-01)
152. [MODULE\_\*\_ENABLED Flags Do Nothing](#module__enabled-flags-do-nothing-2026-07-27)
153. [Elections: Eligibility, Test Ballots & Runoffs](#elections-eligibility-test-ballots--runoffs-2026-07-28--2026-07-29)
154. [FastAPI / Starlette Upgrade](#fastapi--starlette-upgrade-2026-07-30)
155. [Audit Log Retention, Archival & Shipping](#audit-log-retention-archival--shipping-2026-07-30--2026-07-31)
156. [Privacy Rights: Export, Consent & Anonymization](#privacy-rights-export-consent--anonymization-2026-07-31)
157. [Assorted July Fixes](#assorted-july-fixes-2026-07-21--2026-07-31)
158. [Offline Queues Across Tabs](#offline-queues-across-tabs-2026-08-01)
159. [Approvals Require a Second Person](#approvals-require-a-second-person-2026-08-01)
160. [Last Administrator Lockout](#last-administrator-lockout-2026-08-01)
161. [Frontend Env Vars That Do Nothing](#frontend-env-vars-that-do-nothing-2026-08-01)
162. [Room Kiosk Time & Check-In Window](#room-kiosk-time--check-in-window-2026-08-05)
163. [Migration Chain Has Two Heads](#migration-chain-has-two-heads-2026-08-05)
164. [Member PII Visibility](#member-pii-visibility-2026-08-04)
165. [Member Delete & Role Save Failures](#member-delete--role-save-failures-2026-08-07)
166. [422 Errors Reading "Invalid value"](#422-errors-reading-invalid-value-2026-08-07)
167. [Web Push Notifications](#web-push-notifications-2026-08-07)
168. [Public Pages Unreadable in Dark Mode](#public-pages-unreadable-in-dark-mode-2026-08-08)
169. [Touch Targets and Minimum Text Size](#touch-targets-and-minimum-text-size-2026-08-08)
170. [Pages Crashing to the Error Boundary](#pages-crashing-to-the-error-boundary-2026-08-07)
171. [Frontend Container Unhealthy](#frontend-container-unhealthy-2026-08-07)
172. [Frontend Build Pulls Unpinned Dependencies](#frontend-build-pulls-unpinned-dependencies-2026-08-07)
173. [Alembic Duplicate Revision IDs](#alembic-duplicate-revision-ids-2026-08-07)
174. [Push Subscriptions Table Collation](#push-subscriptions-table-collation-2026-08-07)
175. [Skills Testing: Attempts, Conflicts & Result Visibility](#skills-testing-attempts-conflicts--result-visibility-2026-08-08)
176. [Equipment Check Submission Fails](#equipment-check-submission-fails-2026-08-08)
177. [Development Environment: Tests, Hooks & Node Version](#development-environment-tests-hooks--node-version-2026-08-08)
178. [Container & Docker Diagnostics](#container--docker-diagnostics)
179. [Backend Service Diagnostics](#backend-service-diagnostics)
180. [Frontend & Browser Diagnostics](#frontend--browser-diagnostics)
181. [Database Diagnostics](#database-diagnostics)
182. [Backend Memory Growth](#backend-memory-growth-2026-03-06)
183. [Organization Settings Crash](#organization-settings-crash-2026-03-01)
184. [SMTP Credential Decryption Failure](#smtp-credential-decryption-failure-2026-03-13)
185. [SMTP Provider Compatibility](#smtp-provider-compatibility-2026-03-13)
186. [Scheduled Email Pipeline Bugs](#scheduled-email-pipeline-bugs-2026-03-1314)
187. [Automated Email Not Sending on Pipeline Advance](#automated-email-not-sending-on-pipeline-advance-2026-03-14)
188. [IntegrityError on Prospect Activity Log](#integrityerror-on-prospect-activity-log-2026-03-13)
189. [Custom Section Add/Edit in Pipeline Email Config](#custom-section-addedit-in-pipeline-email-config-2026-03-13)
190. [Email Config Not Persisting from Onboarding](#email-config-not-persisting-from-onboarding-2026-03-13)
191. [Module Enablement Defaults](#module-enablement-defaults-2026-03-01)
192. [Post-Login 401 Cascade](#post-login-401-cascade-2026-03-06)
193. [Still Stuck?](#still-stuck)

---

## Getting Started

### Quick Diagnostics

If you encounter an error, follow these steps:

1. **Read the error message carefully** - As of 2026-02-07, all error messages include:
   - What went wrong
   - Why it happened
   - What to do next

2. **Check this guide** - Use Ctrl+F to search for keywords from the error

3. **Try the suggested fix** - Error messages now include specific actions

4. **Check your network** - Many issues are connectivity-related

5. **Clear browser cache** - Sometimes helps with persistent issues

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
docker-compose restart backend
```

**Prevention**: This has been fixed. If you encounter it again, check that migrations are up to date.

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

**Important**: As of 2026-02-07, the system now properly handles soft-deleted users. If a user was deleted, their username can be reused.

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
3. Check if account was soft-deleted (can now be reused)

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
<!-- /video -->

An App Password is Basic authentication, which Microsoft disables by default
for existing tenants at the end of December 2026 and does not offer to tenants
created after that. For a Microsoft 365 organization, choose **App registration
(OAuth)** under Settings → Email instead. It takes the directory (tenant) ID,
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
docker exec the-logbook-backend-1 ping -c 3 8.8.8.8

# Check DNS resolution
docker exec the-logbook-backend-1 nslookup smtp.gmail.com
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

An administrator can also check the address from the app: **Settings → Email**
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
**Settings → Email**) is an address only the station network can resolve: a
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
a System Owner change the **Email link address** on **Settings → Email**. Mail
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

### Admin User Creation Fails with 500 Error (Step 10)

#### Error: 500 Internal Server Error during admin account creation

**Status**: ✅ **FIXED** in latest version (commit `314a721`)

**Symptoms:**

- Complete onboarding steps 1-9 successfully
- Step 10 "Create Admin Account" returns 500 error
- Backend logs show: `INFO | User registered: [username]`
- But endpoint returns 500 error to frontend
- Trying again shows: "Username already exists"

**What Happened:**

1. User WAS successfully created in database ✅
2. But endpoint failed after creation ❌
3. Frontend stayed on form (thought it failed)
4. User tried again → "already exists" error

**Root Cause:**

- Bug in code: Tuple unpacking error in `onboarding.py`
- `register_user()` returns `(user, error)` tuple
- Code treated it as single user object
- Caused AttributeError when accessing user properties

**Solution:**
✅ **Update to latest version** - This bug is fixed.

```bash
# Update and restart, keeping the database
git pull origin main
docker compose up --build
```

**If You're Stuck on This Error:**

**Option 1: Delete the user and try again**

```bash
# Connect to MySQL
docker compose exec mysql mysql -u root -p[YOUR_ROOT_PASSWORD]

# Delete the stuck user
USE the_logbook;
DELETE FROM users WHERE username = '[your-username]';
EXIT;

# Refresh browser and try Step 10 again
```

**Option 2: Fresh start — only on a disposable installation**

`down -v` deletes every volume: the database and every uploaded file. Use it
only when you have confirmed this installation holds nothing you need (an
interrupted onboarding screen does not prove the database is empty); otherwise
use Option 1.

```bash
# Complete reset — destroys all data
docker compose down -v
docker compose up --build

# Complete onboarding again from Step 1
```

**Prevention:**

- This bug is fixed in commit `314a721`
- Update to latest version before starting onboarding
- No workaround needed - the fix works correctly

**Password Generators**:

- Browser built-in (Chrome, Firefox, Safari all offer this)
- Password managers (1Password, Bitwarden, LastPass)
- Command line: `openssl rand -base64 12`

---

### Session Expired

#### Error: Session expired or invalid

**Message**: `"Session expired. Please log in again."`

**Causes**:

1. Onboarding session timed out (30 minutes of inactivity, as of 2026-02-12)
2. Browser was closed
3. Cookies were cleared
4. Server was restarted

**Solutions**:

**During Onboarding**:

```
1. Refresh the page: a new setup session starts and carries over the
   organization, stations and apparatus (see "Onboarding Session Expiry" below
   for the steps to redo). Do not press "Reset Progress": it deletes everything.
2. Or return to /onboarding/start
```

**After Onboarding (logged in)**:

```
1. Navigate to login page
2. Enter your credentials
3. No data lost - just need to re-authenticate
```

**Prevention**:

- Keep browser tab open during onboarding
- Complete each step promptly
- Save work frequently (most steps auto-save)

---

## Member Management Issues

### Cannot Delete a Member

**Symptom**: The trash can icon on the Members page does nothing when clicked, or there is no visible way to delete a member.

**Cause (Fixed 2026-02-20)**: The trash can icon buttons were rendered without an `onClick` handler — they were non-functional placeholders. Additionally, no backend `DELETE /users/{user_id}` endpoint existed.

**Resolution**: This is now fully implemented:

- The trash can buttons on the Members page (both mobile and desktop views) now trigger a soft-delete with a confirmation prompt
- The Members Admin page has a "Delete" text button in the actions column
- The backend `DELETE /users/{user_id}` endpoint sets the `deleted_at` timestamp (soft-delete)
- The button is hidden for your own row to prevent self-deletion
- Requires `members.manage` permission

**Note**: Deletion is a soft-delete — the member's data is preserved in the database but they are filtered out of all queries. To restore a soft-deleted member, a database administrator can set `deleted_at = NULL` on the user record.

---

### Member Profile Page Crashes

**Symptom**: White screen or JavaScript error when viewing a member's profile page.

**Cause (Fixed 2026-02-20)**: The member profile avatar tried to access `user.first_name[0]` (first character of first name) without checking if `first_name` was null or empty. Members imported without a first name would crash the page.

**Resolution**: Added optional chaining (`user.first_name?.[0]`) with a fallback to the username initial.

---

### Duplicate Membership Number Error

**Symptom**: Error when creating a member: "A member with membership number 'XXX' already exists in this organization."

**Cause**: Membership numbers are enforced as unique per organization.

**Resolution**: Use a different membership number, or check with your administrator if the existing number was assigned incorrectly.

---

### Dashboard Shows 0 Members

**Symptom**: The admin dashboard summary shows "0 Active Members" even though members exist.

**Cause (Fixed 2026-02-20)**: The admin summary queries were joining across all organizations instead of filtering to the current user's organization.

**Resolution**: Update to the latest version. The queries now properly isolate results to the current organization.

---

### Login Returns 500 Internal Server Error

**Symptom**: Login fails with a 500 error after a taxonomy update or fresh deployment.

**Cause (Fixed 2026-02-20)**: The taxonomy refactor renamed the `roles` relationship to `positions` on the User model. Code referencing `User.roles` during authentication would crash with an `AttributeError`.

**Resolution**: A backward-compatible `roles` synonym was added to the User model. Update to the latest version.

---

## Network & Connection Problems

### General Connection Issues

As of **2026-02-07**, The Logbook includes comprehensive network error handling.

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
# - the-logbook-backend-1 (running)
# - the-logbook-frontend-1 (running)
# - the-logbook-db-1 (running)

# Check backend logs
docker logs the-logbook-backend-1 --tail 50
```

**3. Check frontend can reach backend**

```bash
# From frontend container
docker exec the-logbook-frontend-1 curl http://backend:3001/health

# Expected: {"status": "healthy"}
```

**Common Fixes**:

**Backend Not Running**:

```bash
docker-compose up -d
# or
docker-compose restart backend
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
docker-compose restart backend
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
docker stats the-logbook-backend-1

# Check backend logs for slow queries
docker logs the-logbook-backend-1 | grep "slow"

# Check if migration is running
docker logs the-logbook-backend-1 | grep "migration"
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
docker exec the-logbook-db-1 mysql -uroot -p"$MYSQL_ROOT_PASSWORD" \
  -e "SELECT table_schema, SUM(data_length + index_length) / 1024 / 1024 AS 'Size (MB)' FROM information_schema.tables GROUP BY table_schema;"

# Optimize tables
docker exec the-logbook-db-1 mysql -uroot -p"$MYSQL_ROOT_PASSWORD" logbook \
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
docker-compose ps

# Expected output (all "Up"):
# the-logbook-backend-1    running
# the-logbook-frontend-1   running
# the-logbook-db-1         running

# If any are missing, restart
docker-compose up -d
```

**Recovery**:

```bash
# Full restart
docker-compose down
docker-compose up -d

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

### Enum Case Mismatch

**Status**: ✅ **FIXED** as of 2026-02-07

#### Symptoms

```
Error: 'fire_ems_combined' is not among the defined enum values
Enum name: organizationtype
Possible values: FIRE_DEPART.., EMS_ONLY, FIRE_EMS_CO..
```

#### Cause

Database had UPPERCASE enum values but application sends lowercase.

#### Fix

```bash
cd backend
alembic upgrade head  # Runs migration 20260207_0500
```

#### Verification

```bash
# Check enum values in database
python scripts/verify_database_enums.py

# Expected output:
# ✅ OrganizationType: Database matches model
# ✅ IdentifierType: Database matches model
```

#### Prevention

**Automatic Checks** (implemented 2026-02-07):

1. **Startup validation** - Warns if enum mismatch detected
2. **Automated tests** - `pytest tests/test_enum_consistency.py`
3. **Verification script** - `python scripts/verify_database_enums.py`

See: [`ENUM_CONVENTIONS.md`](./ENUM_CONVENTIONS.md)

---

### Duplicate Index Name on Startup

**Status**: ✅ **FIXED** as of 2026-02-15

#### Symptoms

```
sqlalchemy.exc.OperationalError: (pymysql.err.OperationalError) (1061, "Duplicate key name 'ix_locations_organization_id'")
[SQL: CREATE INDEX ix_locations_organization_id ON locations (organization_id)]
```

or:

```
sqlalchemy.exc.OperationalError: (pymysql.err.OperationalError) (1061, "Duplicate key name 'ix_voting_tokens_token'")
```

Application crashes during startup with `Application startup failed. Exiting.`

#### Cause

SQLAlchemy model columns had **both** `index=True` on the column definition **and** an explicit `Index()` with the same name in `__table_args__`. When SQLAlchemy generates the `index=True` index, it auto-names it `ix_<tablename>_<columnname>`. If `__table_args__` also declares an `Index("ix_<tablename>_<columnname>", ...)`, MySQL rejects the duplicate name.

This happens on every fresh database initialization — it is not caused by leftover tables.

**Affected models** (now fixed):

- `location.py` — `organization_id` (crash: same index name)
- `election.py` — `VotingToken.token` (crash: same index name)
- `apparatus.py`, `facilities.py`, `inventory.py`, `ip_security.py`, `public_portal.py` — had redundant indexes with different names (no crash, but wasteful)

#### Fix

This has been fixed in the codebase. Pull the latest changes:

```bash
git pull origin main
docker compose down
docker volume rm the-logbook_mysql_data  # Clean slate recommended
docker compose up -d
```

#### Prevention

When defining indexes on SQLAlchemy models, use **one** method, not both:

```python
# ✅ CORRECT: Use explicit Index in __table_args__ (preferred for clarity)
organization_id = Column(String(36), ForeignKey("organizations.id"), nullable=False)

__table_args__ = (
    Index("ix_locations_organization_id", "organization_id"),
)

# ✅ CORRECT: Use index=True on the column (simpler for single-column indexes)
organization_id = Column(String(36), ForeignKey("organizations.id"), nullable=False, index=True)

# ❌ WRONG: Both together — creates duplicate index
organization_id = Column(String(36), ForeignKey("organizations.id"), nullable=False, index=True)

__table_args__ = (
    Index("ix_locations_organization_id", "organization_id"),  # Duplicate!
)
```

---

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
docker exec the-logbook-db-1 mysql -uroot -p"$MYSQL_ROOT_PASSWORD" logbook \
  -e "SELECT * FROM organizations WHERE organization_type NOT IN ('fire_department', 'ems_only', 'fire_ems_combined');"
```

---

## Error Message Reference

### Support Error Codes (LB-\*)

Every API error shown in the app carries a stable support code appended to the
message — e.g. _"Could not validate credentials **(Error code: LB-AUTH-002)**"_.
Ask the member for the code instead of a screenshot, then look it up:

- **In the app:** Admin → Error Monitoring → _Error Code Reference_ (searchable)
- **[docs/ERROR_CODES.md](./ERROR_CODES.md)** — published on the wiki as the
  [Error-Codes](https://github.com/thegspiro/the-logbook/wiki/Error-Codes) page

Codes in the `LB-API-*` family embed the HTTP status of a failure that has no
more specific code (`LB-API-404` = not found, `LB-API-500` = server error).
Everything else (`LB-AUTH-*`, `LB-EVT-*`, `LB-UPLD-*`, …) names a specific
known condition with its own resolution steps.

### Error Message Format (As of 2026-02-07)

All error messages now follow this format:

```
[What failed]: [Specific reason]. [Action to fix].
```

**Examples**:

✅ **Good** (new format):

```
"Username 'admin' is already taken. Try a different username like 'admin2'."
"Cannot connect to server. Please check your internet connection and try again."
"Image too large: 7.50MB (max 5MB). Reduce image size and try again."
```

❌ **Old** (being phased out):

```
"Username already exists"
"Failed to fetch"
"Invalid image"
```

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

### Technical Error Translation

The system now automatically translates technical errors:

| Technical Error                   | User-Friendly Message                                                |
| --------------------------------- | -------------------------------------------------------------------- |
| `Failed to fetch`                 | Cannot connect to server. Check your internet connection.            |
| `TypeError: Cannot read property` | An unexpected error occurred. Please try again.                      |
| `(pymysql.err.OperationalError)`  | Database connection error. Please try again in a moment.             |
| `ECONNREFUSED`                    | Cannot connect to server at [address]. Verify the server is running. |
| `ETIMEDOUT`                       | Request timed out. The server is taking too long to respond.         |
| `SSL: WRONG_VERSION_NUMBER`       | SSL/TLS version mismatch. Try changing encryption method.            |

---

## Security & Session Management

**Last Updated**: 2026-02-12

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
2. The organization, stations and apparatus already saved carry over to the new
   session _(stations and apparatus since 2026-12-05)_. Saving Stations or
   Apparatus again no longer creates them twice.
3. Module choices, email and file storage settings, the sign-in method and the
   IT and backup contacts saved before the lapse do **not** carry over, although
   the message says saved progress is retained (ONB2-11, an open owner decision
   in `docs/KNOWN_LIMITATIONS.md`). Press **Continue** on each of those steps
   again before finishing setup, or setup completes with default modules, no
   email and no IT accounts.
4. Complete each step promptly to avoid timeout: gather credentials first.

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

**Cause**: The department's sign-in method is not local passwords (Google,
Microsoft, or Authentik), so no reset token is issued. The page shows the server's message,
for example "This organization uses Google for authentication. Please reset
your password through Google."

**Solution**: Reset the password with that provider. Authentik has no sign-in
behind it yet, so a department that chose it cannot reset passwords at all —
see [KNOWN_LIMITATIONS.md](./KNOWN_LIMITATIONS.md) (W01-11).

#### Symptom: "Too Many Attempts" when opening or submitting the reset link

**Cause**: Requesting a link, opening it and submitting the new password share
one budget of **3 requests per 5 minutes** per address (`rate_limit_password_reset`).
Before 2026-09-28 this showed as "Invalid Reset Link".

**Solutions**:

1. Wait the minutes the page shows, then reload it. The link is not spent: it
   still works until it expires.
2. Do not request a second link while waiting — that uses the same budget.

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

### Security Configuration (Administrators)

#### Production Environment Requirements

The following must be configured in production:

| Setting           | Requirement            | Error if Missing           |
| ----------------- | ---------------------- | -------------------------- |
| `ENCRYPTION_SALT` | Unique random value    | Application will not start |
| `SECRET_KEY`      | Unique, 32+ characters | Startup warning/failure    |
| `ENCRYPTION_KEY`  | Unique random value    | Startup warning/failure    |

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

Login passwords must be at least **8 characters** (schema validation). New passwords during registration or reset must meet the full strength requirements (12+ characters, mixed case, numbers, special characters).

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

#### MinIO: Container Fails to Start

**Message**: `MINIO_ROOT_USER must be set in .env` or `MINIO_ROOT_PASSWORD must be set in .env`

**Cause**: MinIO credentials are no longer provided as insecure defaults in docker-compose.yml. They must be explicitly set in your `.env` file.

**Solutions**:

```bash
# Add to your .env file:
MINIO_ROOT_USER=your_minio_admin_user
MINIO_ROOT_PASSWORD=your_secure_minio_password

# Generate a secure password:
openssl rand -hex 24
```

---

## Documents Module

### Overview

The Documents module provides file storage with folder hierarchy, document upload/download, and status management (draft, active, archived).

**API Endpoints**: `/api/v1/documents/`
**Permissions**: `documents.view` (read), `documents.manage` (create/edit/delete)

### Common Issues

#### Error: Unable to load documents

**Message**: `"Unable to load documents. Please check your connection and try again."`

**Causes**:

1. Network connectivity issue
2. Backend service not running
3. Database migration not applied (missing `documents` or `document_folders` tables)

**Solutions**:

```bash
# Verify the documents tables exist
docker exec the-logbook-db-1 mysql -uroot -p"$MYSQL_ROOT_PASSWORD" logbook \
  -e "SHOW TABLES LIKE 'document%';"

# Expected: documents, document_folders

# If tables are missing, run migrations
docker exec the-logbook-backend-1 alembic upgrade head
```

---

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

The Meetings module manages meeting records with attendees, action items, and approval workflows. Meeting types include regular, special, emergency, committee, and board meetings.

**API Endpoints**: `/api/v1/meetings/`
**Permissions**: `meetings.view` (read), `meetings.manage` (create/edit/delete/approve)

### Common Issues

#### Error: Unable to load meetings

**Message**: `"Unable to load meetings. Please check your connection and try again."`

**Causes**:

1. Network connectivity issue
2. Missing `meetings` table (migration not applied)

**Solutions**:

```bash
# Verify the meetings tables exist
docker exec the-logbook-db-1 mysql -uroot -p"$MYSQL_ROOT_PASSWORD" logbook \
  -e "SHOW TABLES LIKE 'meeting%';"

# Expected: meetings, meeting_attendees, meeting_action_items
```

---

#### Error: Unable to create meeting

**Message**: `"Unable to create the meeting. Please check your input and try again."`

**Causes**:

1. Missing required fields (title, meeting_type, meeting_date)
2. Invalid meeting_type value
3. Missing `meetings.manage` permission

**Solutions**:

- Ensure title, meeting type, and date are all provided
- Valid meeting types: `regular`, `special`, `emergency`, `committee`, `board`
- Check that your user role has `meetings.manage` permission

---

#### Meeting Approval Workflow

Meetings follow a status workflow: **draft** -> **approved** -> **archived**

- Only users with `meetings.manage` permission can approve meetings
- Approved meetings cannot be edited (only archived)
- Action items can be managed independently of meeting status

---

## Scheduling Module

### Overview

The Scheduling module provides full shift management including shift creation, templates, recurring patterns, duty roster assignments, swap requests, time-off tracking, call recording, and reporting.

**API Endpoints**: `/api/v1/scheduling/`
**Permissions**: `scheduling.view` (read), `scheduling.manage` (create/edit/delete), `scheduling.assign` (assign members), `scheduling.swap` (swap requests), `scheduling.report` (reports/analytics)

### Common Issues

#### Error: Unable to load shifts

**Message**: `"Unable to load shifts. Please check your connection and try again."`

**Causes**:

1. Network connectivity issue
2. Backend service not running
3. Shifts table not created (migration not applied)

**Solutions**:

```bash
# Check backend health
curl http://localhost:3001/health

# Run migrations if needed
docker exec the-logbook-backend-1 alembic upgrade head
```

---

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

#### Error: Unable to load facilities

**Message**: `"Unable to load facilities. Please check your connection and try again."`

**Causes**:

1. Network connectivity issue
2. Migration not applied (facilities tables don't exist)
3. Facilities module not enabled during onboarding

**Solutions**:

```bash
# Run migrations
docker exec the-logbook-backend-1 alembic upgrade head

# Verify the facilities tables exist
docker exec the-logbook-db-1 mysql -u root -p the_logbook -e "SHOW TABLES LIKE 'facilit%';"
```

---

#### Facility Types/Statuses Empty

**Symptoms**: No facility types or statuses available when creating a facility

**Causes**:

1. Seed migration `20260214_2000` not applied
2. Organization-specific types not yet created (system defaults have `organization_id = NULL`)

**Solutions**:

```bash
# Run seed migration
docker exec the-logbook-backend-1 alembic upgrade head
```

- System defaults (10 types, 6 statuses, 20 maintenance types) are seeded automatically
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

**Symptoms**: Facilities Manager can view but can't edit or log maintenance

**Causes**:

1. The Facilities Manager role intentionally excludes `facilities.delete` and `facilities.manage`
2. It includes: `facilities.view`, `facilities.create`, `facilities.edit`, `facilities.maintenance`

**Solutions**:

- This is by design — the role is for day-to-day management, not full admin
- For full access, assign the Chief, President, or Assistant Chief role
- Or create a custom role with all 6 facilities permissions

---

## Reports Module

### Overview

The Reports module generates data reports including member roster, training summary, and event attendance reports using aggregated data from across the application.

**API Endpoints**: `/api/v1/reports/`
**Permissions**: `reports.view` (view report types), `reports.manage` (generate reports)

### Common Issues

#### Error: Unable to generate report

**Message**: `"Unable to generate report. Please check your connection and try again."`

**Causes**:

1. Network connectivity issue
2. No data available for the requested report type
3. Missing `reports.manage` permission

**Solutions**:

- Verify your connection to the server
- Ensure data exists for the report (e.g., members exist for member roster report)
- Check that your user role has `reports.manage` permission

---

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

| Report Type         | Description                                             | Data Source                      |
| ------------------- | ------------------------------------------------------- | -------------------------------- |
| `member_roster`     | List of all active members with roles                   | Users table                      |
| `training_summary`  | Training completion and certification status            | Training records                 |
| `event_attendance`  | Event participation rates                               | Events and attendees             |
| `training_progress` | Pipeline enrollment progress and requirement completion | Program enrollments              |
| `annual_training`   | Comprehensive annual training and shift breakdown       | Training records + shift reports |

#### Date Range Not Applied to Report

**Symptoms**: Report generates but ignores the selected date range

**Causes**:

1. Report type does not support date ranges (e.g., member_roster, training_progress)
2. Date format is incorrect

**Solutions**:

- Only reports marked with `usesDateRange: true` use the date range picker (training_summary, event_attendance, annual_training)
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

- Valid statuses: `active`, `inactive`, `suspended`, `probationary`, `retired`, `dropped_voluntary`, `dropped_involuntary`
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

**Symptoms**: A member has enough years of service but is still at a lower tier

**Causes**:

1. `auto_advance` is disabled in the membership tier settings
2. The member's `hire_date` is not set on their profile
3. The `advance-membership-tiers` endpoint hasn't been called
4. The member is not in `active` or `probationary` status

**Solutions**:

- Call `POST /api/v1/users/advance-membership-tiers` to trigger a batch scan
- Check `Organization Settings > membership_tiers > auto_advance` is `true`
- Ensure the member's profile has a `hire_date` value
- Manually promote: `PATCH /api/v1/users/{user_id}/membership-type` with the target tier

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
2. First checks `organization.settings.training.auto_enroll_program_id` for an explicitly configured program. That program is used whether or not it is active
3. Falls back to any active training program with "probationary" in the name
4. Skips the enrollment, and emails the training officers, when the member has not completed the program's prerequisites
5. Otherwise creates an active `ProgramEnrollment` row directly

**Known gap (MP2-30, open)**: step 5 builds the row by hand rather than through `TrainingProgramService.enroll_member`, so the enrollment has no `RequirementProgress` rows, no `current_phase_id` on a phase-based program and no target dates. It shows no requirements and never completes a phase. See `docs/KNOWN_LIMITATIONS.md` → "Membership Pipeline — Decisions From App Review B9 Pass 7".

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

#### Scheduled Tasks: Setting Up the Cron

**Scenario**: The system needs daily cert alerts, weekly struggling member checks, and monthly tier advancement.

**Recommended crontab**:

```
# Daily at 6:00 AM — cert expiration alerts
0 6 * * * curl -s -X POST http://localhost:8000/api/v1/scheduled/run-task?task=cert_expiration_alerts

# Weekly Monday 7:00 AM — struggling member detection
0 7 * * 1 curl -s -X POST http://localhost:8000/api/v1/scheduled/run-task?task=struggling_member_check

# Weekly Monday 7:30 AM — enrollment deadline warnings
30 7 * * 1 curl -s -X POST http://localhost:8000/api/v1/scheduled/run-task?task=enrollment_deadline_warnings

# Monthly 1st at 8:00 AM — membership tier auto-advance
0 8 1 * * curl -s -X POST http://localhost:8000/api/v1/scheduled/run-task?task=membership_tier_advance

# Daily 7:45 AM — 30/90-day property return reminders to dropped members
45 7 * * * curl -s -X POST http://localhost:8000/api/v1/scheduled/run-task?task=property_return_reminders

# Every 15 minutes — publish & escalate scheduled department messages
*/15 * * * * curl -s -X POST http://localhost:8000/api/v1/scheduled/run-task?task=publish_scheduled_messages

# Hourly at :55 — scheduled reports to anyone the first send did not reach
55 * * * * curl -s -X POST http://localhost:8000/api/v1/scheduled/run-task?task=saved_report_retries
```

> **Note:** Department messages scheduled for a future time are published by the
> `publish_scheduled_messages` task, so it must run on a short interval (~15 min)
> for scheduled sends to go out near their chosen time. The built-in in-process
> scheduler already runs it every 15 minutes; the crontab entry is only needed if
> you drive scheduled tasks externally.

> **Without a crontab** _(2026-12-09)_: the built-in scheduler runs each daily,
> weekly and monthly task at the time in its `SCHEDULE` entry (the times
> above), on the department's timezone from organization settings, not the
> server's. At startup a task whose time has already passed that day, and which
> has not run that day, runs once (#5573);
> one whose time is still to come waits for it, and a weekly or monthly task
> waits for its day. Before 2026-12-09 every task ran at startup and then every
> 24 hours (7 or 30 days) from then, so its hour followed the last restart.

**Manual trigger**: Any task can be run on-demand via the same endpoint.

**View tasks**: `GET /api/v1/scheduled/tasks` lists all tasks with their schedules.

#### Equipment Request: The Member Was Not Told It Was Decided

**Symptoms**: A quartermaster approved, declined or issued a member's request on **Inventory Administration → Gear Requests**, but the member says nothing arrived.

Since 2026-09-28 each decision sends the member a bell entry linking to **My Issued Gear**, a web push if push is configured, and an email (never a text). The request's status and the quartermaster's note are always visible on **My Issued Gear → My Requests**, whatever else fails.

**Causes and checks, in order**:

1. **The department turned the notice off.** Under **Notifications → Notification Rules**, an **Equipment Request Update** rule that is switched off stops the bell entry, push and email together. With no rule it is on.
2. **The member is inactive, or has no email address** — inactive members are skipped entirely; no address means no email.
3. **The member turned the email off.** **Equipment and inventory updates**, or the master **Email Notifications** switch, under **My Account → Notifications** stops the email only; the bell entry still arrives. A department can make it required under **Administration → Forms & Comms → Member Emails & Texts**.
4. **It was approved with Approve & fulfill now.** That path says nothing at approval; the member hears once, when the item is issued. If the fulfil dialog was abandoned, the member hears nothing until the request is fulfilled.
5. **Email is not working** — check the email configuration and the backend log.
6. **The API restarted at the wrong moment.** The notice runs after the response, inside the API process, and is not retried; if the process stopped in between, that notice is lost.

#### Membership: Editing Tier Requirements

**Scenario**: The training officer or secretary needs to change the meeting attendance percentage required for voting eligibility, or adjust tier benefits.

**Steps**:

1. View current config: `GET /api/v1/users/membership-tiers/config`
2. Update config: `PUT /api/v1/users/membership-tiers/config` with the full tier list
3. Each tier has `benefits` with: `voting_eligible`, `voting_requires_meeting_attendance`, `voting_min_attendance_pct`, `voting_attendance_period_months`, `training_exempt`, `training_exempt_types`, `can_hold_office`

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

#### Meeting: Configuring Quorum

**Scenario**: The department wants quorum enforcement for meetings — the system should show whether enough members are present.

**Organization-Level Configuration**:
Set `organization.settings.quorum_config`:

```json
{
  "enabled": true,
  "type": "percentage",
  "threshold": 50.0
}
```

- `type`: `"percentage"` (of active members) or `"count"` (absolute number required)
- `threshold`: the value (e.g., 50.0 for 50% or 10 for 10 members)

**Per-Meeting Override**:
Use `PATCH /api/v1/minutes-records/{minutes_id}/quorum-config` to set `quorum_type` and `quorum_threshold` on a specific meeting, overriding the org default.

**Checking Quorum**:

- `GET /api/v1/minutes-records/{minutes_id}/quorum` returns `quorum_met`, `present_count`, `required_count`, and a description
- Quorum recalculates automatically when attendees are marked present or removed

**Common Issue**: Quorum says 0 present — ensure attendees have `present: true` in the meeting's attendee list.

#### Meeting: Quorum Not Updating After Check-In

**Symptoms**: Members are checking in but quorum still shows 0 present.

**Causes**:

1. Attendees are added to the meeting but not marked as `present: true`
2. The org quorum config has `enabled: false`

**Solutions**:

- Verify the meeting's `attendees` JSON array — each entry should have `"present": true`
- Check `Organization Settings > quorum_config > enabled` is `true`
- If using per-meeting override, verify both `quorum_type` and `quorum_threshold` are set on the meeting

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

- `POST /api/v1/training/certifications/process-alerts` — designed to be called by a daily cron job
- Each tier is tracked per-record (`alert_90_sent_at`, etc.) — idempotent, won't re-send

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

**Solutions**:

- Verify the member's tier: check `membership_type` on their profile
- Check `Organization Settings > membership_tiers > tiers` — the life tier should have `benefits.training_exempt: true`
- Run `POST /api/v1/users/advance-membership-tiers` or manually update via `PATCH /api/v1/users/{user_id}/membership-type`

#### Drop Notification: CC Recipients Not Receiving Email

**Symptoms**: Leadership or quartermaster didn't receive a copy of the drop notification

**Causes**:

1. The CC roles are not configured in organization settings
2. The user with that role has no email address
3. Email sending is disabled for the organization

**Solutions**:

- Check `Organization Settings > member_drop_notifications > cc_roles` — default is `["admin", "quartermaster", "chief"]`
- Add specific emails to `cc_emails` list for users who should always receive copies
- Verify email service is enabled: `Organization Settings > email_service > enabled`

#### Drop Notification: Personal Email Not Included

**Symptoms**: The drop notification was only sent to the department email, not the member's personal email

**Causes**:

1. The member has no `personal_email` on file
2. The `include_personal_email` setting is disabled

**Solutions**:

- Ensure the member's profile has a `personal_email` value set
- Check `Organization Settings > member_drop_notifications > include_personal_email` is `true`

#### Drop Notification: Customizing the Email Template

**Tip**: The drop notification uses the `MEMBER_DROPPED` email template. Edit it at **Settings > Email Templates** to customize the subject, body, and styling. Available template variables: `{{member_name}}`, `{{organization_name}}`, `{{drop_type_display}}`, `{{reason}}`, `{{effective_date}}`, `{{return_deadline}}`, `{{item_count}}`, `{{total_value}}`, `{{performed_by_name}}`, `{{performed_by_title}}`.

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
- If the member is still in a dropped or retired status, they are not archived and need no reactivation: open their profile, click the status badge, and change it to Active (or Probationary)
- If the member was soft-deleted, this requires direct database intervention

---

## Training Module

### Training Officers See Wrong Requirements (Fixed 2026-02-20)

**Symptom**: Training officers using the "My Training" page only see requirements marked `applies_to_all = True`. Role-scoped requirements never appear, and the officer is treated as a regular member.

**Root Cause**: The `GET /my-training` endpoint accessed `current_user.roles` via lazy loading in an async context, which triggered `MissingGreenlet`. The broad `try/except: pass` silently caught the error, so `is_officer` was always `False` and `user_role_ids` was always empty.

**Fix Applied**: Replaced the lazy `current_user.roles` access with an explicit `selectinload(User.roles)` query.

### Training Record Creation / Updates Were Unprotected (Fixed 2026-02-20)

**Symptom**: Any authenticated user could create or modify training records for any member via `POST /records` or `PATCH /records/{id}`.

**Root Cause**: These endpoints only required basic authentication (`get_current_user`) and accepted a `user_id` field in the request body without ownership or permission checks.

**Fix Applied**: Both endpoints now require `training.manage` permission via `require_permission("training.manage")`.

### Event Cancellation Notifications Not Sending (Fixed 2026-02-20)

**Symptom**: When an event is cancelled, attendees who RSVP'd "Going" or "Maybe" do not receive cancellation notifications.

**Root Cause**: After `db.commit()`, the `event.rsvps` relationship was expired. Accessing it in the notification loop triggered `MissingGreenlet` (silently caught), so the loop never executed.

**Fix Applied**: Captured `event.rsvps` into a local `rsvps_to_notify` list before the commit.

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

- Officers: Go to My Training → Member Visibility Settings and enable "Shift Reports"
- Verify the correct trainee was selected when filing the report

#### My Training Page: Missing Data Sections

**Symptoms**: Member's training page is missing sections (e.g., no shift stats, no certifications)

**Causes**:

1. Visibility settings have been turned off for those sections
2. No data exists for those sections yet

**Solutions**:

- Officers: Navigate to My Training → Member Visibility Settings to check which sections are enabled
- Data sections only appear when there is data to show — an empty certification list won't show the Certifications section
- Check that training records, shift reports, or enrollments exist for the member

#### Member Visibility Settings: Changes Not Taking Effect

**Symptoms**: After toggling visibility settings, members still see/don't see certain data

**Causes**:

1. Settings weren't saved (the Save button was not clicked)
2. Browser cache showing stale data

**Solutions**:

- Ensure the "Save Changes" button is clicked after toggling settings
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

#### LOA Created But Training Requirements Not Adjusted (Added 2026-02-23)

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

#### Compliance Summary Card Shows Wrong Status (Added 2026-02-23)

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

#### Certification Expiration Alerts Not Sent (Added 2026-02-23)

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

#### Rank Validation Shows Members With Unrecognized Ranks (Added 2026-02-23)

**Symptoms**: Members appear in the rank validation list even though their rank seems correct

**Cause**: The member's rank does not exactly match any of the organization's configured operational ranks (case-sensitive comparison).

**Solutions**:

- Navigate to Settings to review configured operational ranks
- Edit the member's profile to set their rank to an exact match
- If the rank should be valid, add it to the organization's operational ranks configuration

---

## Notifications Module

### Overview

The Notifications module manages notification rules (triggers and categories), delivery logging, and read tracking. Rules can be toggled on/off and notification logs track delivery status.

**API Endpoints**: `/api/v1/notifications/`
**Permissions**: `notifications.view` (read), `notifications.manage` (create/edit/delete rules)

### Common Issues

#### Error: Unable to load notification rules

**Message**: `"Unable to load notification rules. Please check your connection and try again."`

**Causes**:

1. Network connectivity issue
2. Missing `notification_rules` or `notification_logs` tables

**Solutions**:

```bash
# Verify the notification tables exist
docker exec the-logbook-db-1 mysql -uroot -p"$MYSQL_ROOT_PASSWORD" logbook \
  -e "SHOW TABLES LIKE 'notification%';"

# Expected: notification_rules, notification_logs
```

---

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

## Error Handling Patterns

### Frontend Error Handling

As of 2026-02-15, all frontend `catch` blocks use type-safe error handling:

```typescript
// Correct pattern — use catch (err: unknown)
try {
  const data = await apiCall();
} catch (err: unknown) {
  const appError = toAppError(err);
  // For HTTP errors, use the API message; for generic errors, use a fallback
  setError(appError.status ? appError.message : "Operation failed");
}
```

**Do NOT use:**

```typescript
// WRONG — 'any' bypasses type safety
catch (err: any) { ... }
```

**Key utilities** (`frontend/src/utils/errorHandling.ts`):

- `toAppError(err)` — Converts any error to a structured `AppError` with `message`, `status`, `code`, and `details`
- `getErrorMessage(err, fallback)` — Shorthand that returns just the message string
- `isAppError(err)` — Type guard for checking if an object is an `AppError`

**Check order in `toAppError()`:**

1. Axios/HTTP errors (objects with `.response`) — extracts `.response.data.detail` and `.response.status`
2. Standard `Error` instances — uses `.message`
3. Plain `AppError` objects — returns as-is
4. Strings — wraps in `{ message: string }`
5. Unknown — returns generic message

### Backend Error Handling

Backend services should raise `HTTPException` directly rather than returning error tuples:

```python
# Correct — raise on error
async def get_item(item_id: str, db: AsyncSession):
    item = await db.get(Item, item_id)
    if not item:
        raise HTTPException(status_code=404, detail="Item not found")
    return item

# WRONG — don't return (result, error) tuples
async def get_item(item_id, db):
    item = await db.get(Item, item_id)
    if not item:
        return None, "Item not found"  # Don't do this
    return item, None
```

### Common Error Handling Issues

#### Problem: Error message shows "Network error" instead of a user-friendly fallback

**Cause**: The error is a plain `Error` object (not an HTTP error with `.response`), so `toAppError()` extracts the raw `.message` property.

**Solution**: Use `toAppError()` and check for `appError.status` to decide between the API message and a fallback:

```typescript
const appError = toAppError(err);
setError(appError.status ? appError.message : "A friendly fallback message");
```

#### Problem: Test mock errors not being parsed correctly

**Cause**: `createMockApiError()` must return an error object (not a Promise). The error needs a `.response` property for `toAppError()` to extract the detail message.

**Solution**: Use the test utility correctly:

```typescript
// Correct — returns error object for use with mockRejectedValue
vi.mocked(api.someMethod).mockRejectedValue(
  createMockApiError("Error message", 400),
);
```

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

- Verify the template is published: navigate to **Skills Testing > Templates** and check the status column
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

**Note**: As of 2026-02-28, scoring uses **point-based calculation**. Each criterion has a configurable point value (default 1). The percentage is calculated from total points, not simple criterion count.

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

#### Completed Test Times Show UTC Instead of Local Time

**Cause**: This was a bug where test completion timestamps were displayed in raw UTC format.

**Fix Applied**: As of 2026-02-28, all completed test timestamps are displayed in the user's local timezone using the standard date formatting utilities. Pull latest changes and hard-refresh.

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
   - If the form dropdown shows no outreach types, go to **Events > Settings > Outreach Types** and add at least one type (e.g., "Fire Safety Demo", "Station Tour")
   - Each type needs a `key` (lowercase_snake_case) and a display `label`

---

### Problem: Submitted Request Not Appearing in Admin Tab

**Symptoms**:

- Community member submitted a request but coordinator doesn't see it
- Event Requests tab shows empty or outdated list

**Possible Causes & Solutions**:

1. **Missing permission**
   - The coordinator needs the `events.manage` permission to see the Event Requests tab
   - Check **Administration > Roles & Permissions** and ensure the user's role includes `events.manage`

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
   - Go to **Events > Settings > Request Pipeline** and select a **Default Coordinator** from the member dropdown
   - This sets `request_pipeline.default_assignee_id` in organization settings

2. **Assigned member no longer active**
   - If the default coordinator was deactivated or removed, assignments silently fail
   - Update the default coordinator to an active member

3. **Email notification not received**
   - Even if assigned, the coordinator may not receive the email if email triggers are disabled
   - Check **Events > Settings > Email Triggers** and ensure "On Submitted" has `notify_assignee: true`
   - Verify SMTP is configured correctly (**Administration > Email Settings**)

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
   - If the location dropdown is empty, go to **Administration > Locations** and add rooms/spaces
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
   - Check **Administration > Email Settings** for SMTP host, port, credentials
   - Test with a manual email send first

2. **Email trigger disabled for this status change**
   - Each status transition has an independent toggle in **Events > Settings > Email Triggers**
   - For example, `on_scheduled.enabled` must be `true` for the "Scheduled" notification to fire
   - Check both `notify_requester` and `notify_assignee` sub-toggles

3. **Template variables not recognized**
   - Supported variables include: `{{contact_name}}`, `{{organization_name}}`, `{{outreach_type}}`, `{{event_date}}`, `{{status}}`, `{{status_link}}`
   - Variables use double curly braces — single braces or spaces inside braces won't match
   - Custom variables can be passed via the `additional_context` field when manually sending

4. **Template not active**
   - Templates have an `is_active` flag — deactivated templates won't auto-send
   - Check the template list in **Events > Settings > Email Templates** and ensure the template is enabled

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
   - Go to **Events > Settings > Request Pipeline** and toggle **Public Progress Visibility** on
   - This setting controls whether the `task_progress` data is included in the public status response
   - Many departments prefer to keep planning details internal — this is intentional

2. **No tasks configured**
   - If the pipeline has no tasks defined, there's nothing to show
   - Add tasks in **Events > Settings > Request Pipeline > Tasks** (e.g., "Chief Approval", "Volunteer Signup", "Equipment Prep")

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

1. Go to **Administration > Admin Hours > Manage** and verify the category exists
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

1. Go to **Administration > Roles & Permissions** and ensure at least one role has `admin_hours.manage`
2. Check the category's **auto-approve** settings — entries below the approval threshold are auto-approved
3. If the category has a high approval threshold, consider lowering it for routine administrative tasks

#### Problem: Manual entry rejected with "Overlapping session"

**Cause**: The submitted time range overlaps with an existing clock-in/clock-out session or another manual entry.

**Fix**: Check **My Hours** for existing entries on that date. Adjust the start/end times to avoid overlap, or delete the conflicting entry first if it was entered in error.

---

## Scheduling Shift Pattern Issues

### Problem: Weekly pattern generates shifts on wrong days

**Cause (Fixed 2026-02-27)**: The frontend sends weekday numbers in JavaScript convention (0=Sunday, 1=Monday, ..., 6=Saturday) but the backend was comparing them using Python's `date.weekday()` (0=Monday, ..., 6=Sunday). This caused weekly patterns to generate shifts on the wrong days (e.g., selecting Mon-Fri generated Tue-Sat).

**Status**: Fixed. The backend now converts Python weekday to JS convention before comparison.

**If you generated incorrect shifts before the fix**:

1. Delete the incorrectly generated shifts from the calendar
2. Re-run the pattern generation — shifts will now land on the correct days

### Problem: "Shift template not found" when generating from pattern

**Cause**: The pattern references a template that was either never linked or has been deleted.

**Fix**:

1. Edit the pattern and verify a template is selected in the template dropdown
2. If the error says "no template linked," select a template and save
3. If the error says "template was deleted," create a new template or link an existing one

### Problem: Pattern won't generate multiple shifts per day

**Cause (Fixed 2026-02-27)**: The duplicate guard was checking only the date, blocking any shift on a date that already had one. This prevented legitimate scenarios like a day shift and night shift on the same day.

**Status**: Fixed. The guard now checks date + start_time, allowing different shift types on the same day.

### Problem: Dashboard shows no upcoming shifts

**Cause (Fixed 2026-02-27)**: The dashboard was using `getMyShifts()` which only returns user-assigned shifts, resulting in an empty widget for users without personal assignments.

**Status**: Fixed. Dashboard now uses `getShifts()` to show all organization shifts.

### Problem: Times display as "Invalid Date" on shift cards

**Cause (Fixed 2026-02-27)**: The backend returns bare time strings like `"08:00:00"` (from Python's `time.isoformat()`), which `new Date("08:00:00")` cannot parse.

**Status**: Fixed. `formatTime()` now handles bare time strings by prepending the shift date to form valid datetime strings.

---

## Elections Module — Voting & Detail Page Issues

### Problem: Election detail page hangs on loading forever

**Cause (Fixed 2026-02-27)**: The route was defined as `/elections/:id` but `ElectionDetailPage` read `useParams<{ electionId }>()`. Since the param name never matched, `fetchElection()` was guarded by `if (electionId)` and never fired.

**Status**: Fixed. The route param now matches the component's expected parameter.

### Problem: Cannot open election with only ballot items (no candidates)

**Cause (Fixed 2026-02-27)**: `open_election` required at least one candidate, blocking elections that consist solely of ballot items (approval votes, resolutions, bylaw amendments).

**Status**: Fixed. Elections with ballot items but no candidates can now proceed.

### Problem: Closing election shows "Election not found"

**Cause (Fixed 2026-02-27)**: The `close_election` endpoint returned a misleading "Election not found" error when the election existed but was in the wrong status.

**Status**: Fixed. Returns descriptive messages like "Election is not currently open" instead.

### Problem: Voter overrides API returns unexpected format

**Cause (Fixed 2026-02-27)**: The backend returns `{ overrides: [...] }` but the frontend was treating the response as a raw array, crashing the `VoterOverrideManagement` component.

**Status**: Fixed. Frontend now correctly destructures the response.

---

## Backend Logging & Observability

### Understanding Request Correlation IDs (2026-02-27)

All backend log entries now include a **request correlation ID** (UUID4) that links all log messages from a single HTTP request. This makes it easy to trace a request's full lifecycle.

**How to use:**

```bash
# Find all log entries for a specific request
docker-compose logs backend | grep "req_id=<uuid>"

# Find slow requests (duration > 1000ms)
docker-compose logs backend | grep "duration=" | awk -F'duration=' '{if ($2+0 > 1000) print}'
```

### Problem: Logs showing duplicate entries

**Cause**: If you see duplicate log lines, the stdlib logging bridge may be double-routing. This happens when custom logging configuration coexists with the new centralized setup.

**Fix**: Remove any custom `logging.basicConfig()` or `logging.getLogger()` configuration in your code. All logging should go through Loguru via `from loguru import logger`.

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

### Problem: Cannot update email/storage/auth settings after onboarding

**Status (Fixed 2026-02-27)**: These settings were previously only configurable during the onboarding wizard. They are now accessible in **Administration > Organization Settings** under the Email, Storage, and Authentication tabs.

### Problem: SMTP test email fails after changing settings

**Fix**:

1. After saving new SMTP settings, the backend must reinitialize the email client. Restart the backend: `docker-compose restart backend`
2. Verify the new credentials by sending a test email from the Email settings tab
3. For Gmail/Outlook, ensure you're using an app-specific password if 2FA is enabled

### Problem: Storage provider switch loses existing files

**Important**: Switching file storage providers (e.g., from Local to S3) does **not** automatically migrate existing files. Before switching:

1. Download/backup all existing files
2. Switch the provider in settings
3. Re-upload files to the new storage location

### Problem: Authentication provider change locks out users

**Caution**: Changing the authentication provider (e.g., from local to LDAP) can prevent existing users from logging in if their credentials don't exist in the new provider.

**Recommended approach**:

1. Enable the new auth provider as an **additional** option first (if supported)
2. Verify key admin accounts can authenticate via the new provider
3. Only then disable the old provider

---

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

**Fix Applied**: As of 2026-02-28, all lazy-loaded route pages use `lazyWithRetry()` instead of bare `React.lazy()`. This utility:

1. Catches chunk load failures
2. Retries the import up to 3 times with cache-busting query parameters
3. Forces a page reload as a last resort

**User workaround**: Hard refresh (`Ctrl+Shift+R`) or clear browser cache.

**Server-side prevention**: The nginx configuration sends `Cache-Control: no-cache` for `index.html` so browsers always fetch fresh asset references on page load.

---

## Platform Analytics Issues

### Problem: Platform Analytics Dashboard Shows Empty or Error State

**Symptom**: IT admins navigate to Platform Analytics and see empty cards or a generic error message.

**Cause**: The backend response schemas for platform analytics were missing `alias_generator=to_camel` configuration, returning `snake_case` field names while the frontend expected `camelCase`.

**Fix Applied**: As of 2026-02-28, all platform analytics response schemas use `ConfigDict(from_attributes=True, alias_generator=to_camel, populate_by_name=True)`. Pull latest changes.

### Problem: Analytics Data Not Populating

**Causes**:

1. No usage data exists yet (new deployment)
2. The user doesn't have IT admin / `platform.admin` permissions
3. Backend analytics service encounters null values from empty tables

**Fix**: Ensure there is usage activity (logins, page views, etc.) for data to appear. The analytics service is now null-safe and will show zero counts instead of crashing on empty data.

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

**Status (Fixed)**: SideNavigation and TopNavigation now dynamically check module enablement settings from the organization configuration. Menu items for disabled modules are hidden automatically.

**If you still see stale navigation**: Clear your browser cache and reload. The navigation state is fetched from the API on each page load.

---

### Problem: TopNavigation missing pages that appear in SideNavigation

**Status (Fixed)**: TopNavigation has been synced with SideNavigation. Both now show the same set of pages based on the user's permissions and module enablement.

---

### Problem: Logo click navigates to wrong page

**Status (Fixed)**: The logo in both navigation components now correctly navigates to the Dashboard (`/dashboard`).

---

## Frontend Cache Refresh Issues

### Problem: App shows old version after deployment

**Status (Improved)**: A proactive cache-refresh detection system has been added. The `useAppUpdate` hook periodically checks if a newer version has been deployed by comparing build ids. When a new version is detected, an `UpdateNotification` bar appears prompting the user to refresh.

**If the notification doesn't appear**: Hard refresh with `Ctrl+Shift+R` or clear the browser cache. For PWA installs, close and reopen the app.

**For administrators**: Each build writes a `/version.json` file with its build id, which the running app compares with its own.

---

## Scheduling Module Refactor Issues

### Problem: Scheduling API calls failing after update

**Cause**: The scheduling module's API service has been moved from `frontend/src/services/api.ts` to `frontend/src/modules/scheduling/services/api.ts`. If you have custom code that imports scheduling functions from the global API service, update your imports.

**Fix**: Update imports to use the new module-scoped service:

```typescript
// Before
import { schedulingService } from "@/services/api";

// After
import { schedulingService } from "@/modules/scheduling/services/api";
```

---

### Problem: Scheduling store state not updating

**Cause**: The scheduling module now uses a dedicated Zustand store (`schedulingStore.ts`) instead of local component state.

**Fix**: Ensure components use the store via `useSchedulingStore()` hook. Check that the store is being initialized correctly by verifying that `fetchShifts`, `fetchTemplates`, or `fetchPatterns` actions are called on mount.

---

## Security Alert & Audit Issues

### Problem: Security alerts not appearing in the dashboard

**Cause**: Security alerts are now persisted to the database (new `security_alerts` table). If the migration hasn't been run, alerts won't be stored.

**Fix**:

```bash
cd backend
alembic upgrade head
docker-compose restart backend
```

**Also check whose alert it is.** The Security Alerts screen shows only your
department's alerts. A failed sign-in against a real account is attributed to
that account's department, and on a single-department installation every
alert is. On an installation hosting several departments, a brute-force alert
against a username that matches no account belongs to no department and is
not shown anywhere (see `docs/KNOWN_LIMITATIONS.md`).

---

### Problem: Audit log export returns empty

**Cause**: The new audit log export endpoint requires date range parameters and appropriate permissions.

**Fix**: Ensure you are passing `start_date` and `end_date` query parameters and that you have `security.manage` permission.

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

### Problem: Poor contrast in dark mode on certain pages

**Status (Fixed)**: A comprehensive accessibility audit was performed across all pages in light, dark, and high-contrast themes. Color contrast issues have been fixed on:

- QR code pages (event QR, self-check-in)
- Onboarding pages (organization setup, progress indicator)
- Form field renderer (all input types)
- Error boundary page
- Pipeline pages (create pipeline, data whitelist)
- Skill test active page
- Documents page
- Expiring certs tab

**If you notice remaining contrast issues**: Check that your browser is not applying its own dark mode override. The app uses the `class` strategy for dark mode, controlled via **My Account > Appearance**.

---

### Problem: Layout breaks on mobile devices

**Status (Improved)**: Mobile responsiveness has been improved across 17+ pages and components including the Dashboard, Settings, Apparatus List, Member Profile, Inventory, Scheduling Reports, Prospective Pipeline, Pagination, Admin Hours, and more.

**Tips**:

- Use landscape orientation for complex tables
- Check that browser zoom is at 100%
- Clear cache if layout appears stuck on an old version

---

### Problem: A red error notice will not go away (2026-12-19)

**Status (By design)**: Since #5467 an error notice (toast) stays on screen until it is closed. Success and info notices still close after about four seconds. A timed error could be missed entirely by a member using a screen magnifier, who sees only part of the screen at a time (WCAG 2.2.1), and the error is the notice that says what to fix.

**To close it**: select the **X** beside the message (accessible name **Close this notice**). From inside an open dialog, **Tab** past the dialog's last control reaches each open notice's **X**, then wraps back into the dialog; closing a notice from the keyboard returns focus to where it came from.

**A notice that lists many items** (a pattern generation's unfilled seats, an import's skipped rows) is capped at the screen height — on a phone, between the header and the bottom bar — and scrolls inside itself, with the **X** pinned at its top.

**Notices are removed at sign-out**, including the automatic sign-out after inactivity, and when a different member signs in on the browser, because an error can name other members (an election package's failed recipients, say) and station computers are shared (#5470). A notice that survives a sign-out is a bug, not expected behaviour.

---

## Email Notification Templates Issues

### Problem: "Data truncated for column 'template_type'" error when creating email template

**Cause:** The MySQL ENUM column `email_template_type` doesn't include the newly added template types. The Python model defines template types that haven't been synced to the database.

**Fix:** Run the latest migration to sync the MySQL ENUM:

```bash
docker-compose exec backend alembic upgrade head
docker-compose restart backend
```

### Problem: Email template preview shows placeholder data

**Expected behavior:** Each template type now has its own sample context data for realistic previews. If you see generic placeholders, ensure you have pulled the latest code and rebuilt.

### Problem: Email templates page not visible in navigation

**Cause:** The email templates management page is under **Administration > Email Templates**. It requires `settings.manage` permission.

---

## Session & Login Resilience Issues

### Problem: All users unable to log in — "Session expired" immediately after login

**Cause:** MySQL timezone mismatch between the application server and the database. The session idle timeout check was comparing UTC timestamps against local timestamps, causing all sessions to appear expired.

**Status (Fixed 2026-03-01):** Session idle timeout queries now explicitly use UTC for all timestamp comparisons.

**Workaround (if on an older version):** Ensure `DB_TIMEZONE=+00:00` is set in your `.env` file, or update to the latest version.

### Problem: Login returns HTTP 500 during database reconnection

**Cause:** Transient database connection failures (e.g., MySQL container restart, network blip) caused the login endpoint to throw an unhandled exception.

**Status (Fixed 2026-03-01):** The login endpoint now catches transient connection errors and returns a user-friendly error message with HTTP 503 (Service Unavailable) instead of 500.

### Problem: A request is answered 409 `LB-AUTH-012` _(2026-10-05)_

Two tabs refreshed the same session at once; one rotated the tokens first and the other got this code instead of being treated as token theft. The app retries with the new cookies. Nothing is revoked and nobody needs to sign in again. If a member sees it as an error, a reload picks it up.

### Problem: A "sign-out not confirmed" screen covers the app _(2026-10-05)_

Signing out asks the server three times to end the session. If none is confirmed (server or network down), the screen is blocked, because the session cookies are still live. Close every browser window on that computer and choose **Try signing out again** once the connection is back. The block survives a reload by design.

### Problem: "Items held offline" notice with Send as me / Discard _(2026-10-05)_

Equipment checks, shift reports or submissions queued before 2026-10-05 carry no owner, so they are held rather than sent under whoever is signed in now. Only the member who queued them should choose **Send as me**; **Discard** deletes them. Entries queued after the upgrade are tagged with their member and sent only when that member is signed in.

### Problem: Login lockout resets on page refresh

**Status (Fixed 2026-02-28):** Login lockout countdown state is now persisted in `sessionStorage`, surviving page refreshes. Refreshing the page no longer resets the lockout timer.

---

## Admin Hours Edit & Sessions Issues

### Problem: Cannot edit a pending admin hours entry

**Cause (before fix):** The admin hours UI did not provide an edit option for pending entries.

**Status (Fixed 2026-03-01, corrected 2026-09-27):** The 2026-03-01 fix added editing to the officer's **Pending Review** tab only; members still had no edit control on their own entries. Members can now edit or withdraw their own entries from **My Hours** while the entry is pending or rejected. Saving a rejected entry resubmits it for review, which is how an officer sends hours back for correction: reject with a reason saying what to fix. Approved entries can only be changed by an officer. Hours credited from event attendance can be withdrawn but not edited; correct the event attendance instead.

### Problem: Active session shows wrong user's session

**Cause:** A stale sessions response bug returned sessions from other users when fetching active sessions.

**Status (Fixed 2026-03-01):** Active sessions are now properly filtered by the authenticated user's ID.

### Problem: Admin hours active sessions page crashes with datetime error

**Cause:** Timezone-naive `datetime` objects were compared with timezone-aware `datetime` objects, causing a `TypeError`.

**Status (Fixed 2026-03-01):** All datetime comparisons in admin hours now use timezone-aware UTC datetimes.

### Problem: MissingGreenlet error in admin hours service

**Cause:** Lazy-loaded SQLAlchemy relationships accessed in an async context without eager loading.

**Status (Fixed 2026-03-01):** Added `selectinload()` for all relationship accesses in admin hours service queries.

---

## Shift Editing & Position Change Issues

### Problem: Cannot edit shift times after creation

**Status (Fixed 2026-03-01):** Officers can now edit shift start time, end time, apparatus assignment, color, notes, and custom creation times from the shift detail panel.

### Problem: Changing member position requires opening a separate modal

**Status (Improved 2026-03-01):** Inline position change UI allows officers to change a member's assigned position (Officer, Driver, Firefighter, etc.) directly on the shift card without navigating away.

---

## Training Registry & Import Issues

### Problem: Training requirement imports missing source information

**Status (Fixed 2026-03-01):** Import records now include `source`, `source_url`, and `last_updated` fields. The UI displays source citations and timestamps for each imported requirement.

### Problem: How to list available training registries

**Solution:** Use the standalone registry generator tool (at the repository root) with the `--list` flag:

```bash
python generate_registry.py --list
```

This shows all available registries (NFPA, NREMT, Pro Board, etc.) without generating any files.

### Problem: Source filter not working on training requirements

**Status (Fixed 2026-03-01):** The source field was added to the API schema and the source filter is now wired up in the training requirements list endpoint.

---

## CSS Migration & Inline Style Issues

### Problem: Component styles look different after update

**Cause:** 873 hard-coded inline styles were migrated to shared CSS component classes. In rare cases, specificity differences can cause visual changes.

**Fix:** Clear browser cache and hard refresh (`Ctrl+Shift+R`). If a specific component still looks wrong, check that your custom CSS isn't conflicting with the new shared classes.

### Problem: Focus ring colors inconsistent across components

**Status (Fixed 2026-03-01):** All focus ring colors now use a CSS theme variable (`--focus-ring`). This was standardized across 39 frontend files. The variable respects the active theme (light, dark, high-contrast).

### Problem: Status badge colors wrong after update

**Cause:** PR #491 applied a blanket color replacement that damaged semantic colors (e.g., red for errors, green for success, amber for warnings).

**Status (Fixed 2026-03-01):** Semantic color usage has been restored. Status badges, severity indicators, and contextual colors now use their intended palette.

---

## MySQL Connection Resilience

### Problem: Application errors during brief MySQL outages

**Cause:** Transient MySQL outages (container restart, network blip, resource pressure) caused connection pool errors that propagated as HTTP 500 responses.

**Status (Improved 2026-03-01):** The database connection pool now includes:

- Automatic reconnection on stale connections
- Health check queries (`SELECT 1`) before reusing connections
- Configurable pool pre-ping to detect dead connections

**Action required:** None. The backend builds its database URL from the `DB_*` variables and always checks a connection before using it.

### Problem: "mysql_native_password" deprecation warning

**Status (Fixed 2026-03-01):** The deprecated `mysql_native_password` auth plugin flag has been removed from Docker Compose. MySQL 8's default `caching_sha2_password` is now used. No action required unless you have custom MySQL user configurations.

---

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
docker exec the-logbook-backend-1 python -c "from app.core.config import settings; print(settings.VERSION)"

# Database status
docker exec the-logbook-db-1 mysql -uroot -p"$MYSQL_ROOT_PASSWORD" -e "SELECT VERSION();"

# Container status
docker-compose ps
```

**3. Recent Logs**:

```bash
# Backend logs (last 100 lines)
docker logs the-logbook-backend-1 --tail 100 > backend_logs.txt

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
docker logs the-logbook-backend-1 --tail 50 | grep ERROR
```

**Solutions**:

1. Try refreshing the page (F5)
2. Check browser console for errors (F12)
3. Clear browser cache and cookies
4. Use "Reset Progress" button if available
5. Restart onboarding from /onboarding/start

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
docker exec the-logbook-db-1 mysql -uroot -p"$MYSQL_ROOT_PASSWORD" \
  -e "SELECT table_name, ROUND(((data_length + index_length) / 1024 / 1024), 2) AS 'Size (MB)' FROM information_schema.tables WHERE table_schema = 'logbook' ORDER BY (data_length + index_length) DESC LIMIT 10;"

# Check slow queries
docker logs the-logbook-backend-1 | grep "slow"
```

**Solutions**:

1. Increase container resources
2. Optimize database (see Database Slow section)
3. Clear audit logs if very large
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
4. Backend cron/scheduled job not running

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
docker logs intranet-backend 2>&1 | grep -i "inactivity\|timeout\|deactivat"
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

```sql
SELECT rp.permission FROM role_permissions rp
  JOIN user_roles ur ON ur.role_id = rp.role_id
  WHERE ur.user_id = 'YOUR_USER_ID' AND rp.permission LIKE 'prospective_members%';
```

**Check if applicant still exists:**

- Purged applicants are permanently deleted and cannot be reactivated
- The individual would need to resubmit an interest form to start a new application

**Check backend logs:**

```bash
docker logs intranet-backend 2>&1 | grep -i "reactivat"
```

---

### Pipeline Statistics Not Updating

**Symptoms**: Stats bar shows stale numbers or counts don't match visible applicants.

**Causes**:

1. Browser cache serving stale data
2. Stats API endpoint returning cached results
3. Inactive applicants being inadvertently included

**Solutions**:

**Refresh data:**

1. Click the browser refresh button or press F5
2. The stats bar fetches fresh data on each page load

**Understand stats annotations:**

- Statistics include **active applicants only**
- Inactive, rejected, and withdrawn applicants are **excluded** from conversion rate and averages
- The "Approaching Timeout" count shows applicants in warning state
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

**Symptoms**: Applicant advances to an `election_vote` stage but no election package appears in the detail drawer.

**Causes**:

1. The pipeline is not loaded in the store (no `currentPipeline`)
2. The advance API did not return the updated applicant data
3. The package creation API call failed silently

**Solutions**:

**Verify the pipeline is loaded:**

- The election package auto-creation depends on `currentPipeline` being set in the store
- If navigating directly to an applicant, ensure the pipeline loads first

**Check backend logs:**

```bash
docker logs intranet-backend 2>&1 | grep -i "election-package\|election_package"
```

**Manual creation:**

- If auto-creation failed, the package can be created manually via the API
- The detail drawer will show "No election package has been created yet" with instructions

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

**Explanation**: This is the database-level protection working correctly. The 4 partial unique indexes on the votes table prevent duplicate votes even if a race condition occurs.

**For anonymous elections**: The system tracks votes by `voter_hash` (HMAC-SHA256 of user_id + election_id + per-election salt). Even though `voter_id` is NULL, duplicate detection works via the hash.

**For non-anonymous elections**: Duplicate detection uses `voter_id` directly.

---

### Results Not Showing After Election Closes

**Symptoms**: Election status is "closed" but results show "Results not available yet".

**Possible Causes & Solutions**:

1. **Time-based check**: Results require BOTH `status == CLOSED` AND `current_time > end_date`. If the election was closed early (before `end_date`), results won't show until the original end time passes.

2. **Timezone issue**: All time comparisons use UTC. Ensure your election dates were set in UTC or adjusted accordingly.

3. **Override option**: A manager can toggle `results_visible_immediately` on a CLOSED election to show results before the end_date passes.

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

**Symptoms**: All fields are read-only on an approved minutes record.

**Explanation**: This is intentional. Once minutes are approved, they are locked to preserve the official record. The status must be changed back to `draft` or `review` to allow editing.

**If changes are needed:**

1. A user with `meetings.manage` permission can update the status back to `review`
2. Make the required changes
3. Re-approve the minutes

---

### Publish Button Not Appearing

**Symptoms**: Minutes are approved but no "Publish to Documents" button is visible.

**Possible Causes & Solutions**:

1. **Minutes not in `approved` status**: Only approved minutes can be published. Check the status badge at the top of the detail page.

2. **Already published**: If the minutes have already been published, the button changes to "Re-publish" and a "View in Documents" link appears.

3. **Missing permission**: User must have `meetings.manage` permission to publish.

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
docker logs the-logbook-backend-1 | grep "initialize_system_folders"
```

3. **Check database:**

```sql
SELECT name, is_system FROM document_folders
WHERE organization_id = 'YOUR_ORG_ID'
ORDER BY sort_order;
```

Expected: 10 system folders (SOPs, Policies, Forms & Templates, Reports, Training Materials, Meeting Minutes, General Documents, Member Files, Apparatus Files, Facility Files)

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

**Explanation**: Folders now have visibility controls: `organization` (everyone), `leadership` (officers+), or `owner` (folder owner only).

**Solutions**:

1. **Check folder visibility**: Member personal folders are `owner` visibility — only the member and admins can access them
2. **Check your role**: Leadership-restricted folders require an officer-level role
3. **Admins**: Users with `documents.manage` permission can access all folders regardless of visibility

---

### Cannot Delete a Folder

**Symptoms**: Delete button returns "Folder not found or is a system folder" error.

**Explanation**: System folders (the 7 default folders) cannot be deleted. Only custom folders created by users can be deleted.

**How to identify system folders**: System folders have `is_system = true` and display a lock icon in the UI.

---

### Document Viewer Shows Raw HTML

**Symptoms**: Opening a generated document shows HTML tags instead of rendered content.

**Possible Causes**:

1. Browser security settings blocking inline HTML rendering
2. Content Security Policy preventing `dangerouslySetInnerHTML`

**Solutions**:

- Check browser console for CSP warnings
- Ensure the document's `content_html` field contains valid HTML
- Try a different browser to rule out extension interference

---

### Document Count Doesn't Match

**Symptoms**: Folder badge shows a different count than the actual documents listed.

**Explanation**: The document count badge is fetched separately from the document list. This can be a brief timing issue.

**Solution**: Refresh the page. Both counts are re-fetched on navigation.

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

1. **File too large**: Check server upload size limits in your configuration.

2. **Invalid file type**: Verify the file type is allowed by your server configuration.

3. **Event not found**: Ensure the event ID is valid and belongs to your organization.

4. **Missing permission**: User needs `events.manage` permission to upload attachments.

5. **"The file list could not be refreshed. Reload the page to see it."** _(2026-12-01)_: the upload worked ("_name_ attached" appears first); only the list reload failed. Reload the page instead of attaching the file again. Before 2026-12-01 this case said "The file could not be attached", and a second upload left the file listed twice.

---

### Recurring Event Not Generating Occurrences

**Symptoms**: A recurring event was created but individual occurrences don't appear in the calendar.

**Possible Causes & Solutions**:

1. **Recurrence pattern misconfigured**: Check that the recurrence interval, frequency (daily/weekly/monthly/yearly), and end conditions are set correctly.

2. **End date already passed**: If the recurrence end date is in the past, no future occurrences will be generated.

3. **Backend processing**: Recurrence expansion may happen on-demand when loading the calendar view. Refresh the page.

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

1. **Create locations** via the Locations page or the Setup Wizard (Settings > Locations).
2. **Find the display code** — each room card shows its kiosk URL (e.g., `/display/x7k9m2p3`). Click it to copy.
3. **Bookmark on the tablet** — open the URL in the tablet's browser and add to home screen. No login required.
4. **Create events at that location** — a room event's QR code appears only while its configured check-in window is open. With the default Flexible setting, this is 60 minutes before the event until it ends. With Strict, it does not appear before the event starts.

### Common Issues

#### Kiosk Display Shows "Display Not Found"

**Causes**:

1. The display code in the URL is incorrect
2. The location has been deactivated (`is_active = false`)
3. Migration `20260218_0900` has not been applied (display codes not backfilled)

**Solutions**:

- Verify the display code on the Locations page — check the room card for the correct URL
- Re-activate the location if it was deactivated
- Run migrations: `docker exec the-logbook-backend-1 alembic upgrade head`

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

1. Location was created before migration `20260218_0900`
2. Migration didn't run successfully

**Solutions**:

```bash
# Run the migration to backfill display codes
docker exec the-logbook-backend-1 alembic upgrade head

# Verify display codes exist
docker exec the-logbook-db-1 mysql -u root -p the_logbook \
  -e "SELECT name, display_code FROM locations;"
```

---

#### Locations Don't Appear in Training Session Dropdown

**Causes**:

1. No active locations exist (all deactivated)
2. Locations haven't been set up yet

**Solutions**:

- Set up locations via the Setup Wizard (Settings > Locations)
- Ensure locations are active (`is_active = true`)
- The dropdown falls back to free-text input when no locations are available

---

## Theme & Display Issues

### Theme Not Switching

**Symptom**: Clicking the theme toggle button doesn't change the app's appearance.

**Possible Causes & Solutions**:

1. **Browser localStorage blocked**: Some privacy settings block localStorage. Check browser console for storage errors.
2. **CSS not loading**: Verify that `src/styles/index.css` is imported and contains the `:root` and `.dark` CSS variable blocks.
3. **ThemeProvider missing**: Ensure `<ThemeProvider>` wraps the app in `App.tsx`. Without it, the `useTheme` hook will throw an error.

### Components Still Using Hardcoded Colors

**Symptom**: Some components don't change appearance when switching themes.

**Explanation**: The theme system uses CSS custom properties for the main layout (background gradient, navigation, inputs). Individual components that still use hardcoded Tailwind classes (e.g., `bg-white/10`, `text-white`) will only look correct in dark mode. To make a component theme-aware, replace hardcoded colors with the `theme-*` Tailwind utilities:

| Dark-only class    | Theme-aware class             |
| ------------------ | ----------------------------- |
| `bg-white/10`      | `bg-theme-surface`            |
| `border-white/20`  | `border-theme-surface-border` |
| `text-white`       | `text-theme-text-primary`     |
| `text-slate-300`   | `text-theme-text-secondary`   |
| `bg-slate-900/50`  | `bg-theme-input-bg`           |
| `border-slate-600` | `border-theme-input-border`   |

### Election Components Display Issues

**Symptom**: Election-related UI (ballot builder, voting, results, attendance) appears invisible or has white text on white backgrounds.

**Fix Applied**: As of 2026-02-15, all election sub-components (CandidateManagement, BallotBuilder, ElectionBallot, ElectionResults, MeetingAttendance) have been converted to use the dark theme color scheme. If you still see display issues, hard-refresh (Ctrl+Shift+R) to clear cached CSS.

### Election Dates Show Wrong Times

**Symptom**: Election start/end dates appear offset by your timezone difference from UTC.

**Fix Applied**: As of 2026-02-15, the frontend uses local datetime formatting instead of `.toISOString()` for `datetime-local` inputs, and the backend uses `datetime.now()` instead of `datetime.utcnow()` for comparisons. If you created elections before this fix, the stored dates may still be in UTC and appear offset.

---

## Dashboard Issues

### Admin Summary Shows All Zeros (Fixed 2026-02-20)

**Symptom**: Chiefs and admins see all zeros for member counts, upcoming events, and action items on the dashboard admin summary panel.

**Root Cause**: The dashboard used raw `axios.get()` instead of the configured `api` instance. The auth token was never attached to the request, so the backend returned 401 (caught silently), and all stats defaulted to 0.

**Fix Applied**: Replaced raw `axios` import with `dashboardService.getAdminSummary()` which uses the configured API instance with proper auth headers.

### Action Items Count Includes Other Organizations (Fixed 2026-02-20)

**Symptom**: In a multi-tenant deployment, the admin summary shows inflated overdue/open action item counts because minutes action items were not scoped to the current organization.

**Root Cause**: The `ActionItem` (minutes_action_items) table does not have an `organization_id` column directly. The query was counting ALL action items across all organizations.

**Fix Applied**: Added a `JOIN` through `MeetingMinutes` to scope the count query by `MeetingMinutes.organization_id == org_id`.

### Dashboard Shows Admin Content Instead of Member Content

**Symptom**: Dashboard shows "Getting Started", "Setup Status", or other admin-oriented content.

**Fix Applied**: As of 2026-02-15, the dashboard has been redesigned to show member-focused content:

- **Hours summary**: Training, standby, and administrative hours for the current month
- **Notifications**: Recent department notifications with read/unread status
- **Upcoming shifts**: Your scheduled shifts for the next 30 days
- **Training progress**: Active training program enrollments

### Notifications Not Loading on Dashboard

**Symptom**: The notifications widget shows "No notifications" even when you have notifications.

**Possible Causes**:

1. **Not a permissions problem**: The widget reads `GET /notifications/my`, which is gated on authentication alone — every signed-in member can load their own notifications. The same is true of the Send Log tab, which reads `GET /notifications/logs` with its default `scope=mine`. Granting `notifications.view` will not fix an empty widget — it opens the department's notification rules, so grant it only to someone who should administer notifications. The organization-wide send log (`GET /notifications/logs?scope=organization`) is a separate grant again, `notifications.manage`.
2. **No notification rules configured**: Notifications are generated by rules. If no rules are active, no notifications will be created. Go to Settings → Notifications to configure rules.

### Shift Hours Showing Zero

**Symptom**: All hour counts show 0 on the dashboard.

**Possible Causes**:

1. **No shifts logged this month**: Hours are calculated from shift attendance records for the current month.
2. **Scheduling permissions**: The `/scheduling/summary` endpoint requires `scheduling.view` or `scheduling.manage`. Neither implies the other, so a position holding some third scheduling grant alone — `scheduling.assign`, `scheduling.swap` or `scheduling.report` — reads zeroes rather than an error.
3. **Detailed hour breakdown**: Training and administrative hours require shift completion reports to be filed. The standby hours come from the scheduling summary.

### Training Admin Compliance Matrix Not Showing Requirement Completion (Fixed 2026-02-18)

**Symptom**: Members have completed training (hours logged, training records exist), but the Compliance Matrix and Training Officer Dashboard show them as "not started" or 0% compliant.

**Root Cause**: The compliance matrix endpoint (`/api/v1/training/compliance-matrix`) used broken matching logic:

1. It tried to match training records to requirements using `course_id` (which doesn't exist on the `TrainingRequirement` model)
2. It fell back to exact `course_name == requirement.name` matching, which never works for hours-based requirements (e.g., a requirement named "Annual Training" won't match a record for "CPR Refresher")
3. It didn't filter to active requirements only
4. It didn't use frequency-based date windows

**Fix Applied**: Rewrote the compliance matrix with requirement-type-aware evaluation:

- **HOURS** requirements: Sums hours by `training_type` within the frequency date window, compares to `required_hours`
- **COURSES** requirements: Checks if all required `course_id`s have completed records
- **CERTIFICATION** requirements: Matches by `training_type`, name substring, or certification number
- All evaluations use frequency-aware date windows (annual, biannual, quarterly, monthly, one-time)

**Also fixed**: The competency matrix heat map (`/api/v1/training/competency-matrix`, retired 2026-11-21), the `check_requirement_progress()` service method, and the Training Officer Dashboard frontend compliance calculation.

---

## TypeScript Build Issues

### Missing `rank` on User Type / Missing `BookOpen` Import (Fixed 2026-02-18)

**Status**: Fixed

**Symptoms**: Docker frontend build fails with:

```
src/pages/CreateTrainingSessionPage.tsx(462,58): error TS2339: Property 'rank' does not exist on type 'User'.
src/pages/CreateTrainingSessionPage.tsx(462,72): error TS2339: Property 'rank' does not exist on type 'User'.
src/pages/MinutesPage.tsx(378,26): error TS2304: Cannot find name 'BookOpen'.
```

**Cause**: Two separate issues:

1. The `User` interface in `types/user.ts` was missing the `rank` field, even though the backend User model includes it. The `CreateTrainingSessionPage` displays rank next to instructor names.
2. The `MinutesPage` used the `BookOpen` icon from lucide-react but it wasn't included in the import statement.

**Fix**: Pull latest changes and rebuild:

```bash
git pull origin main
docker compose build --no-cache frontend
docker compose up -d
```

**What was added**:

- `rank?: string` field to the `User` interface in `types/user.ts`
- `BookOpen` to the lucide-react import in `MinutesPage.tsx`

---

### Missing API Service Methods (Fixed 2026-02-18)

**Status**: Fixed in commit `5b38fed`

**Symptoms**: Docker frontend build fails with 70+ TypeScript errors like:

```
Property 'getShiftCalls' does not exist on type schedulingService
Property 'getModuleSettings' does not exist on type eventService
Module '"../services/api"' has no exported member 'memberStatusService'
Module '"../types/user"' has no exported member 'ArchivedMember'
```

**Cause**: New page components (ShiftCallsPanel, EventsSettingsPage, MemberLifecyclePage, ShiftAssignmentsPage, ShiftTemplatesPage, etc.) were added referencing API service methods and types that hadn't been implemented yet in `services/api.ts` and `types/user.ts`.

**Fix**: Pull the latest changes which add all missing methods and types:

```bash
git pull origin main
docker compose build --no-cache frontend
docker compose up -d
```

**What was added**:

- 30+ methods to `schedulingService` (calls, assignments, swaps, time-off, attendance, templates, patterns, reports)
- `getModuleSettings`/`updateModuleSettings` to `eventService`
- OAuth URL methods to `authService`
- `previewNextMembershipId` to `organizationService`
- `getUserPermissions` to `roleService`
- Approval methods to `trainingSessionService`
- New services: `memberStatusService`, `prospectiveMemberService`, `scheduledTasksService`
- 6 new types in `types/user.ts`: `ArchivedMember`, `OverdueMember`, `MembershipTier`, `MembershipTierBenefits`, `MembershipTierConfig`, `PropertyReturnReport`
- `membership_number` field on `User` interface
- `membership_id` field on `createMember` type

**Prevention**: Always ensure new page components have corresponding API service methods before committing. Run `npx tsc --noEmit` locally before pushing.

---

### All Build Errors (Fixed 2026-02-14)

**Status**: Fixed in commit `e97be90`

All TypeScript compilation errors across the frontend codebase have been resolved. If you encounter build errors after pulling the latest changes:

```bash
# Pull latest and rebuild
git pull origin main
cd frontend && npm install
npm run typecheck

# If errors persist, clean and rebuild
rm -rf node_modules
npm install
npm run typecheck
```

---

### 'as any' Type Assertions (Removed 2026-02-14)

**Status**: Fixed in commit `ef938f7`

All 17 `as any` type assertions have been replaced with proper typing. Files affected:

| File                                | What Changed                        |
| ----------------------------------- | ----------------------------------- |
| `modules/apparatus/services/api.ts` | Added proper response types         |
| `pages/AddMember.tsx`               | Used correct form data types        |
| `pages/EventDetailPage.tsx`         | Added event-specific types          |
| `pages/EventQRCodePage.test.tsx`    | Fixed mock types                    |
| `pages/MinutesDetailPage.tsx`       | Added minutes types                 |
| `test/setup.ts`                     | Proper mock typing                  |
| `utils/errorHandling.ts`            | Added `unknown` error type handling |

If you find new `as any` assertions, replace them with proper types following the patterns in these files.

---

### Broken JSX After Merge (Fixed 2026-02-14)

**Status**: Fixed in commit `1ac8d46`

**Symptoms**: `DocumentsPage` or `MinutesPage` show blank content or React errors after pulling merged code.

**Cause**: Git merge created duplicate JSX blocks within the same component.

**Solution**: Already fixed. Pull latest changes.

---

## Centralized Constants & Enum Usage Issues

### Import Errors After Constants Refactor (2026-02-20)

**Symptom**: Backend raises `ImportError` or `ModuleNotFoundError` referencing `app.core.constants`.

**Cause**: The `backend/app/core/constants.py` module was introduced to centralize role group slugs, folder names, analytics event types, and audit categories. If your local branch predates this change, the import target won't exist.

**Fix**:

```bash
git pull origin main
docker compose build --no-cache backend
docker compose up -d
```

**What changed**: 20 backend service files now import constants from `app.core.constants` instead of using inline string arrays. See `docs/ENUM_CONVENTIONS.md` Rule 7 for the full list of available constants.

---

### Frontend Enum Constants Not Found (2026-02-20)

**Symptom**: TypeScript build errors referencing missing exports from `constants/enums`:

```
Module '"../constants/enums"' has no exported member 'UserStatus'
```

**Cause**: The new `frontend/src/constants/enums.ts` file provides centralized `as const` objects for all backend enums (UserStatus, ElectionStatus, RSVPStatus, TrainingStatus, etc.). If you're on an older branch, this file won't exist.

**Fix**:

```bash
git pull origin main
cd frontend && npm install
npm run typecheck
```

**What changed**: 17 frontend component files now import enum constants from `constants/enums.ts` instead of using hardcoded string literals. See `docs/ENUM_CONVENTIONS.md` Rule 6 for usage patterns.

---

### Hardcoded String Comparison Still in Use

**Symptom**: A comparison like `if record.status == "completed"` silently fails to match because the column stores an enum member, not a raw string.

**Diagnosis**: Search for raw string comparisons that should use enum constants:

```bash
# Backend — look for status string comparisons
grep -rn '"completed"\|"active"\|"pending"\|"going"\|"not_going"' backend/app/ --include="*.py"

# Frontend — look for status string comparisons
grep -rn "'active'\|'completed'\|'going'\|'closed'" frontend/src/ --include="*.ts" --include="*.tsx"
```

**Fix**: Replace raw strings with the appropriate constant:

| Layer                       | Wrong                           | Right                                              |
| --------------------------- | ------------------------------- | -------------------------------------------------- |
| Backend (SQLAlchemy column) | `record.status == "completed"`  | `record.status == TrainingStatus.COMPLETED`        |
| Backend (plain string/dict) | `data["status"] == "completed"` | `data["status"] == TrainingStatus.COMPLETED.value` |
| Frontend                    | `status === 'active'`           | `status === UserStatus.ACTIVE`                     |

See `docs/ENUM_CONVENTIONS.md` Rule 6 for full guidance.

---

### Role Group Arrays Out of Sync

**Symptom**: A notification or permission check silently skips roles because an inline array doesn't match the canonical list.

**Diagnosis**: Search for inline role arrays:

```bash
grep -rn '\["admin".*"chief"\]\|\["chief".*"admin"\]' backend/app/ --include="*.py"
```

**Fix**: Replace inline arrays with the centralized constant from `app.core.constants`:

| Constant                      | Roles                                | Purpose                       |
| ----------------------------- | ------------------------------------ | ----------------------------- |
| `ADMIN_NOTIFY_ROLE_SLUGS`     | it_manager, quartermaster, chief*    | Drop/archive CC notifications |
| `LEADERSHIP_ROLE_SLUGS`       | chief*, president, VP, secretary     | Critical event alerts         |
| `TRAINING_OFFICER_ROLE_SLUGS` | it_manager, training_officer, chief* | Training module checks        |

\* Office keys, expanded through `OFFICE_CATALOG` by
`position_slugs_for_offices` — `chief` resolves to **both** `fire_chief`
(what onboarding seeds) and `chief` (what a custom position named "Chief"
gets). Naming a raw slug here is how the chief came to be silently absent
from every one of these notifications until 2026-08-26.

---

## CSS Variable & Theming Issues

### Toast Colors Not Matching Theme (Fixed 2026-02-20)

**Symptom**: Toast notifications show hardcoded colors that don't adapt when switching between light and dark themes.

**Cause**: `App.tsx` and `useIdleTimer.ts` previously used hex color literals (`#10b981`, `#ef4444`, `#fbbf24`) for toast icon and background colors.

**Fix Applied**: Toast colors now reference CSS custom properties:

| Old (hardcoded) | New (CSS variable)            | Purpose                  |
| --------------- | ----------------------------- | ------------------------ |
| `#10b981`       | `var(--toast-success)`        | Success toast icon       |
| `#ef4444`       | `var(--toast-error)`          | Error toast icon         |
| `#fff`          | `var(--toast-icon-secondary)` | Secondary toast icon     |
| `#fbbf24`       | `var(--toast-warning-bg)`     | Warning toast background |
| `#1a1a2e`       | `var(--toast-warning-text)`   | Warning toast text       |

These variables are defined in `frontend/src/styles/index.css` under `:root` (light) and `.dark` (dark) selectors, and registered in `tailwind.config.js`.

---

### Status Indicator Colors Not Theme-Aware

**Symptom**: Training status badges (passed/failed/pending) display hardcoded colors that may have poor contrast in one theme mode.

**Fix Applied**: Status colors are now CSS variables:

| Variable           | Light Mode | Dark Mode | Usage                          |
| ------------------ | ---------- | --------- | ------------------------------ |
| `--status-passed`  | `#16a34a`  | `#22c55e` | Passed/complete indicators     |
| `--status-failed`  | `#dc2626`  | `#ef4444` | Failed/overdue indicators      |
| `--status-pending` | `#d97706`  | `#f59e0b` | Pending/in-progress indicators |

Use the Tailwind utilities `text-theme-status-passed`, `text-theme-status-failed`, `text-theme-status-pending` or reference the CSS variables directly.

---

## Dependency Version Management

### After Dependency Bump: Backend Startup Fails

**Symptom**: Backend fails to start after pulling dependency updates with import or compatibility errors.

**Diagnosis**:

```bash
docker compose logs backend | head -50
```

**Common causes after the 2026-02-20 bump**:

1. **Stale Docker image**: Rebuild with `docker compose build --no-cache backend`
2. **pip cache**: Add `--no-cache-dir` to the Dockerfile `pip install` line
3. **Version conflict**: Check `requirements.txt` for pinned versions that conflict

**Versions bumped (2026-02-20)**:

| Package    | From    | To      |
| ---------- | ------- | ------- |
| fastapi    | 0.115.6 | 0.129.0 |
| uvicorn    | 0.34.0  | 0.41.0  |
| pydantic   | 2.10.5  | 2.12.5  |
| sqlalchemy | 2.0.36  | 2.0.46  |
| sentry-sdk | 2.20.0  | 2.53.0  |
| celery     | 5.4.0   | 5.6.2   |

All bumps are minor/patch within the same major version — no breaking API changes.

**Versions bumped (2026-02-24)**:

| Package      | From    | To     |
| ------------ | ------- | ------ |
| cryptography | 43.0.3  | 44.0.0 |
| greenlet     | 3.3.1   | 3.3.2  |
| hiredis      | 3.0.0   | 3.1.0  |
| psutil       | 6.1.1   | 7.0.0  |
| Pillow       | 11.1.0  | 11.3.0 |
| argon2-cffi  | 23.1.0  | 25.1.0 |
| reportlab    | 4.2.5   | 4.3.0  |
| pysaml2      | 7.5.0   | 7.5.4  |
| black        | 24.10.0 | 25.1.0 |
| flake8       | 7.1.1   | 7.2.0  |

---

### After Dependency Bump: Frontend Build Fails

**Symptom**: Frontend `npm run build` or `npm run typecheck` fails after pulling updates.

**Fix**:

```bash
cd frontend
rm -rf node_modules package-lock.json
npm install
npm run typecheck
npm run build
```

**Versions bumped (2026-02-20)**:

| Package              | From     | To       |
| -------------------- | -------- | -------- |
| lucide-react         | ^0.469.0 | ^0.575.0 |
| @vitejs/plugin-react | ^4.3.4   | ^5.1.4   |
| typescript           | ^5.7.3   | ^5.9.3   |

**Note**: `@vitejs/plugin-react` jumped to v5 which requires `vite` v7 (already in use). If you're on an older vite version, update vite first.

**Versions bumped (2026-02-24)**:

| Package               | From    | To      | Reason                               |
| --------------------- | ------- | ------- | ------------------------------------ |
| @typescript-eslint/\* | 8.21.0  | 8.56.1  | TypeScript 5.9 compatibility         |
| @vitest/coverage-v8   | 3.0.0   | 3.2.4   | Match vitest 3.2.4                   |
| @vitest/ui            | 3.0.0   | 3.2.4   | Match vitest 3.2.4                   |
| esbuild (override)    | 0.25.0  | 0.27.0  | Vite 7.3.1 peer dep                  |
| postcss               | 8.5.0   | 8.5.6   | Vite 7.3.1 peer dep                  |
| react-hook-form       | 7.54.2  | 7.71.1  | Deduplicate with @hookform/resolvers |
| jsdom (root)          | ^24.1.3 | ^26.0.0 | Align with frontend                  |

---

### Major Versions Intentionally Skipped

The following major version upgrades were **not** applied because they require migration work:

| Package      | Current | Available | Migration Needed               |
| ------------ | ------- | --------- | ------------------------------ |
| React        | 18.x    | 19.x      | New hook patterns, ref changes |
| React Router | 6.x     | 7.x       | Loader/action API rewrite      |
| Tailwind CSS | 3.x     | 4.x       | Config format change           |
| ESLint       | 8.x     | 10.x      | Flat config migration          |
| Zod          | 3.x     | 4.x       | Schema API changes             |

These can be upgraded individually when the team is ready to handle the migration.

---

## Docker Compose Profile Issues

### MinIO Required Variable Error Blocks Startup

**Error**: `required variable MINIO_ROOT_PASSWORD is missing a value: MINIO_ROOT_PASSWORD must be set in .env`

**Cause**: The MinIO service in `docker-compose.yml` used `:?` (required variable) syntax for its environment variables. Docker Compose validates all `:?` variables at parse time, even for services in inactive profiles like `with-s3`. If you're not using S3 storage, you don't have these variables in your `.env` file, causing the error.

**Fix**: This has been fixed in the codebase. MinIO now uses `:-` (default value) syntax:

```yaml
environment:
  MINIO_ROOT_USER: ${MINIO_ROOT_USER:-minioadmin}
  MINIO_ROOT_PASSWORD: ${MINIO_ROOT_PASSWORD:-minioadmin}
```

Pull the latest changes:

```bash
git pull origin main
docker-compose up -d
```

**Note**: MinIO only starts when you explicitly activate the `with-s3` profile: `docker compose --profile with-s3 up -d`. The default values are only used if you enable the profile without setting credentials.

---

### Stale Assets After Deployment (404 Errors on JS/CSS Files)

**Symptom**: After deploying a new version, users see a broken page with 404 errors for JavaScript or CSS files in the browser console.

**Cause**: Browsers cache `index.html` and continue requesting old asset filenames (with different Vite content hashes) that no longer exist on the server.

**Fix**: This has been fixed in the codebase. The nginx configuration now sends `Cache-Control: no-cache` headers for `index.html`, so browsers always fetch fresh asset references. The `error_page 404 → index.html` redirect has also been removed (it was serving HTML content for missing JS/CSS files, causing parse errors).

Pull the latest changes and rebuild:

```bash
git pull origin main
docker-compose build --no-cache frontend
docker-compose up -d
```

**Workaround for users**: Hard refresh (Ctrl+Shift+R) or clear browser cache.

---

## Frontend Dependency Issues

### npm install Fails with ERESOLVE (Vitest Peer Dependency)

**Error**: `npm ERR! ERESOLVE unable to resolve dependency tree` referencing `@vitest/coverage-v8` or `@vitest/ui`

**Cause**: `@vitest/coverage-v8` and `@vitest/ui` were pinned at 3.0.0 while `vitest` was at 3.2.4. These packages require matching versions.

**Fix**: Updated `@vitest/coverage-v8` and `@vitest/ui` to 3.2.4 in `frontend/package.json`. Pull latest changes.

---

### npm install Fails with ERESOLVE (@typescript-eslint)

**Error**: `npm ERR! ERESOLVE` referencing `@typescript-eslint/eslint-plugin` or `@typescript-eslint/parser` and TypeScript version

**Cause**: `@typescript-eslint/*` 8.21.0 required `typescript <5.8.0`, which conflicted with TypeScript 5.9.3.

**Fix**: Updated `@typescript-eslint/eslint-plugin` and `@typescript-eslint/parser` to 8.56.1 (supports `typescript >=4.8.4 <6.0.0`). Pull latest changes.

---

### esbuild Override Causes Vite Build Issues

**Symptom**: Vite build fails or produces unexpected output after updating to Vite 7.3.1.

**Cause**: The `esbuild` override in `package.json` was pinning esbuild to 0.25.x, but Vite 7.3.1 requires `esbuild ^0.27.0`. The two-minor-version gap includes API changes that Vite 7.x depends on.

**Fix**: The esbuild override has been updated to `0.27.0`. If you had a local override, update it:

```json
{
  "overrides": {
    "esbuild": "0.27.0"
  }
}
```

Then run `rm -rf node_modules package-lock.json && npm install`.

---

## Migration Issues on Unraid

### Backend Crashes with KeyError on Alembic Revision

**Error**: `KeyError: '20260223_0200'` during startup, or `Revision X is not present`

**Cause**: On Unraid's union filesystem (shfs), Docker bind-mounted migration files can be transiently invisible. Additionally, stale `__pycache__` files from a different Python version (e.g., host Python 3.11 vs container Python 3.13) can confuse module loading.

**Fix**: Multiple resilience improvements have been added:

1. `__pycache__` directories in the versions folder are automatically cleaned before Alembic loads
2. Revision graph loading retries up to 3 times with 1s/2s backoff
3. If `command.stamp("head")` fails due to graph issues, a SQL-based fallback stamps the version directly
4. If `command.upgrade("head")` fails, tables are created from models (`create_all`) and stamped via SQL

Pull the latest changes and restart:

```bash
git pull origin main
docker-compose build --no-cache backend
docker-compose up -d
```

---

## Insider Threat Security Fixes

### Authentication Now Uses httpOnly Cookies

**Change**: JWT tokens are no longer stored in `localStorage`. Authentication now uses httpOnly cookies exclusively.

**Impact**:

- The `Authorization: Bearer <token>` header pattern is no longer used for browser requests
- WebSocket connections use cookies instead of passing tokens in the URL
- Frontend `authStore` no longer reads/writes tokens to localStorage
- Onboarding PII is no longer persisted in localStorage

**If you have custom API integrations**: Update them to handle cookie-based authentication. API documentation at `/docs` reflects the new auth flow.

---

### Voting Token Moved from URL to Request Body

**Change**: The voting token for elections has been moved from a URL query parameter to the request body.

**Impact**: If you have bookmarked or shared voting URLs that contain `?token=...`, these will no longer work. Voters should access the voting page directly and authenticate normally.

---

## Version History

**v2.2** - 2026-02-28

- Added Member ID Card troubleshooting section (QR code scanning, barcode scanner, print layout)
- Added Dynamic Import / Chunk Load Issues section (lazyWithRetry, deployment asset caching)
- Added Platform Analytics Issues section (camelCase serialization, empty data)
- Updated Skills Testing section with statement criteria, practice mode, test deletion, and UTC timezone fix entries
- Updated scoring documentation to reflect point-based scoring system

**v2.1** - 2026-02-24

- Added Docker Compose profile issues section (MinIO required variable error)
- Added stale assets after deployment troubleshooting
- Added frontend dependency issues section (vitest, typescript-eslint, esbuild)
- Added migration issues on Unraid section (Alembic revision KeyError, filesystem visibility)
- Added insider threat security fixes section (httpOnly cookies, voting token change)
- Updated dependency version tables with 2026-02-24 backend and frontend bumps

**v2.0** - 2026-02-20

- Added centralized constants and enum usage troubleshooting (4 new entries)
- Added CSS variable and theming issues section (2 new entries for toast/status colors)
- Added dependency version management section (3 entries covering backend, frontend, skipped majors)
- Documents new files: `backend/app/core/constants.py`, `frontend/src/constants/enums.ts`

**v1.9** - 2026-02-18

- Added missing API service methods troubleshooting (70+ TS build errors from missing service methods/types)
- Documents fix for missing `schedulingService`, `eventService`, `authService`, `organizationService`, `roleService`, `trainingSessionService` methods
- Documents new exported services: `memberStatusService`, `prospectiveMemberService`, `scheduledTasksService`
- Documents missing types in `user.ts` and `api.ts`

**v1.8** - 2026-02-14

- Expanded Scheduling module section with 10 new troubleshooting entries (templates, patterns, assignments, swaps, time-off, calls, reports, permissions)
- Added Facilities module troubleshooting section (7 new entries covering facility creation, types/statuses, maintenance, utilities, keys, compliance, permissions)
- Updated permissions reference for new scheduling permissions (assign, swap, report)

**v1.7** - 2026-02-14

- Added events module troubleshooting section (6 new entries)
- Added TypeScript build issues section (3 entries covering build errors, type assertions, broken JSX)
- Covers: event creation, duplication, attachments, recurring events, RSVP, editing

**v1.6** - 2026-02-13

- Added meeting minutes module troubleshooting section (6 new entries)
- Added documents module troubleshooting section (4 new entries)
- Covers: sections, templates, publishing, folders, document viewer

**v1.5** - 2026-02-12

- Added elections module troubleshooting section (7 new entries)
- Covers: closing, double-voting, results visibility, update restrictions, validation errors

**v1.4** - 2026-02-12

- Added withdraw/archive troubleshooting sections
- Added election package troubleshooting sections
- Added cross-module election package visibility guidance

**v1.3** - 2026-02-12

- Added Documents module troubleshooting (folder creation, file upload, loading errors)
- Added Meetings & Minutes module troubleshooting (meeting creation, approval workflow, action items)
- Added Scheduling module troubleshooting (shift creation, calendar views, attendance)
- Added Reports module troubleshooting (report generation, empty results, available report types)
- Added Notifications module troubleshooting (rule creation, toggle persistence, valid configuration values)
- Added Prospective Members module troubleshooting section
- Added inactivity timeout troubleshooting
- Added applicant reactivation troubleshooting
- Added pipeline statistics explanation
- Added purge operation safety guidance

**v1.2** - 2026-02-08

- ✅ Added backend configuration issues section
- ✅ Added database migration best practices
- ✅ Added startup sequence troubleshooting
- ✅ Documented three critical backend fixes:
  - Settings configuration reference fix
  - Duplicate migration error fix
  - Organization creation error fix

**v1.1** - 2026-02-07

- ✅ Added comprehensive network error handling section
- ✅ Added email/username duplicate troubleshooting with soft-delete clarification
- ✅ Added error message translation reference
- ✅ Updated all error examples to new format
- ✅ Added diagnostic commands and scripts

**v1.0** - 2026-02-07

- Initial comprehensive troubleshooting guide
- Covers all major error categories
- Includes onboarding-specific guidance

---

**Document Maintainer**: Development Team
**For Updates**: Submit PR or create GitHub issue
**Related Docs**: ERROR_MESSAGES_COMPLETE.md, ENUM_CONVENTIONS.md, SECURITY_IMAGE_UPLOADS.md

---

## Backend Configuration Issues (Added 2026-02-08)

### Error: "'Settings' object has no attribute 'MYSQL_DATABASE'"

**Symptoms:**

```
WARNI [app.utils.startup_validators] Could not validate enum consistency: 'Settings' object has no attribute 'MYSQL_DATABASE'
```

**Cause:**

- The startup validator was trying to access `settings.MYSQL_DATABASE`
- The correct attribute name in the config is `settings.DB_NAME`

**Solution:**
✅ **FIXED in latest version** (commit: bc58d8d)

If you see this error in an older version:

1. Update to the latest code: `git pull`
2. Rebuild Docker containers: `docker-compose down && docker-compose up --build -d`

**Technical Details:**

- File: `backend/app/utils/startup_validators.py`
- Changed lines 64 and 199 from `settings.MYSQL_DATABASE` to `settings.DB_NAME`

---

### Error: "Table 'skill_evaluations' already exists"

**Symptoms:**

```
ERROR [alembic.env] Migration failed: (pymysql.err.OperationalError) (1050, "Table 'skill_evaluations' already exists")
```

**Cause:**

- Migration `20260206_0301` was trying to create tables that already existed from migration `20260122_0015`
- Duplicate table creation in migration chain

**Solution:**
✅ **FIXED in latest version** (commit: bc58d8d)

The migration now checks if tables exist before creating them:

```python
# Check if tables exist to avoid errors
conn = op.get_bind()
inspector = inspect(conn)
existing_tables = inspector.get_table_names()

# Only create tables if they don't exist
for table_name, create_func in tables_to_create.items():
    if table_name not in existing_tables:
        create_func()
```

If you encounter this on a fresh install:

1. Update to latest code: `git pull`
2. Clear old database (if safe to do so): `docker-compose down -v`
3. Rebuild: `docker-compose up --build -d`

For existing installations, the migration will skip creating tables that already exist.

---

### Error: "'OrganizationSetupCreate' object has no attribute 'description'"

**Symptoms:**

```
ERROR | app.api.v1.onboarding:save_session_organization:1381 - Error creating organization during onboarding: 'OrganizationSetupCreate' object has no attribute 'description'
```

**Cause:**

- The onboarding endpoint was trying to access `data.description`
- The `OrganizationSetupCreate` Pydantic schema doesn't have a `description` field
- Frontend doesn't collect organization description

**Solution:**
✅ **FIXED in latest version** (commit: da23ccd)

If you see this in an older version:

1. Update to latest code: `git pull`
2. Restart backend: `docker-compose restart backend`

**Technical Details:**

- File: `backend/app/api/v1/onboarding.py` line 1322
- Changed `description=data.description` to `description=None`

---

## Database Migration Best Practices

### Checking Migration Status

To see which migrations have been applied:

```bash
# Inside Docker container
docker exec -it intranet-backend alembic current

# Or on host
cd backend
alembic current
```

### Viewing Migration History

```bash
docker exec -it intranet-backend alembic history
```

### Common Migration Issues

#### Migrations Out of Sync

If migrations seem out of sync:

```bash
# Check current revision
docker exec -it intranet-backend alembic current

# Stamp to specific revision (if you know the correct one)
docker exec -it intranet-backend alembic stamp head
```

#### Rolling Back Migrations

⚠️ **WARNING: Can cause data loss**

```bash
# Downgrade one revision
docker exec -it intranet-backend alembic downgrade -1

# Downgrade to specific revision
docker exec -it intranet-backend alembic downgrade <revision_id>
```

---

## Startup Sequence Issues

### Database Initialization (First Startup)

**Symptoms:**

- Backend shows "Connecting to database..." for extended period
- Multiple retry attempts logged
- Eventually connects successfully

**This is NORMAL behavior** on first startup:

1. **MySQL Container Initialization** (~6 minutes)
   - MySQL needs time to initialize its data directory
   - Creates system tables and sets up permissions
   - First-time setup is slower than subsequent restarts
   - Health check uses TCP (`-h 127.0.0.1 --port=3306`) to avoid false-positive from MySQL's temporary init server

2. **Backend Connection Retries** (up to 40 attempts)
   - Backend retries every 2-15 seconds with exponential backoff
   - Logged as: `Database connection attempt X/40...`
   - 40 retries (~10 min) covers MySQL's ~6 min first-time init

3. **Fast-Path Database Initialization** (seconds, not minutes)
   - Fresh databases use `create_all()` instead of running 45+ Alembic migrations sequentially
   - Creates all 127+ tables in a single pass
   - Progress logged every 25 tables for visibility
   - **Protected by 20-minute timeout** to prevent hangs
   - Self-healing: retries on failure, repairs missing tables, ensures `FK_CHECKS` is always re-enabled

**Total Expected Time:**

- **First startup**: ~7-10 minutes (mostly MySQL init; table creation takes seconds)
- **Subsequent restarts**: 10-30 seconds (MySQL already initialized)
- **Resource-constrained environments** (e.g., Unraid NAS): May take longer; optimized with single-connection DDL, batched operations, and `NullPool`

**What the Frontend Shows:**

- "Database Connection: Establishing connection to MySQL database (may retry while database initializes)"
- "Database Setup: Preparing your intranet with membership, training, events, elections, inventory, and audit capabilities"
- Educational tips rotating every 15 seconds while waiting

**When to Worry:**

- If connection attempts exceed 40 retries
- If initialization fails with errors (not warnings)
- **If the process takes more than 20 minutes** (init timeout will trigger)
- If you see `FK_CHECKS` warnings (self-healing should handle this, but check logs)

**Troubleshooting:**

```bash
# Check MySQL logs
docker logs intranet-mysql

# Check if MySQL is ready (run the application's TCP readiness probe)
docker exec intranet-mysql sh /healthcheck.sh

# Check backend logs for specific errors
docker logs intranet-backend | grep ERROR

# Check if fast-path init completed
docker logs intranet-backend | grep "fast_path"

# Check table count (should be 127+)
docker logs intranet-backend | grep "validate_schema"
```

### Fast-Path Init Crashes on Leftover Tables

**Symptoms:**

- Backend crashes with `Duplicate key name` error during startup
- Happens after a previous startup was interrupted or failed

**Cause:** Leftover tables from a partial previous boot conflict with `create_all()`.

**Resolution:** This is now self-healing. The fast-path init dynamically discovers and drops ALL tables (except `alembic_version`) before running `create_all()`. If you still see this issue:

On an installation that has data, do not delete the volumes: preserve them and
follow [Recover from a failed upgrade](./BACKUP.md#recover-from-a-failed-upgrade).
Only on a fresh install that holds nothing yet:

```bash
# Force clean restart — destroys all data
docker-compose down -v
docker-compose up --build
```

### Startup Fails Silently (No Tables Created)

**Symptoms:**

- Backend appears to start successfully
- API calls fail with "table does not exist" errors
- No error messages in logs about initialization failure

**Cause:** Previously, `_fast_path_init()` was wrapped in a try/except that swallowed all exceptions.

**Resolution:** This has been fixed. The fast-path init now:

1. Runs outside the forgiving try/except
2. Validates schema after fast-path completes
3. Crashes the app if validation fails (fail-fast)
4. Logs clear error messages

If you see schema validation failures, check that all model files are imported in `models/__init__.py`.

---

## Recent Fixes Summary

### Critical Fixes (2026-02-09)

#### 🔴 CRITICAL: Admin User Creation 500 Error (Step 10 Onboarding)

**Status**: ✅ **FIXED** in commit `314a721`

**Symptoms:**

- User completes onboarding steps 1-9 successfully
- Step 10 (admin user creation) returns 500 Internal Server Error
- Backend logs show "User registered: [username]" but endpoint fails
- User tries again and gets "username already exists" error

**Root Cause:**

- `auth_service.register_user()` returns a tuple `(user, error_message)`
- Onboarding service was treating it as a single `User` object
- Caused AttributeError when trying to access `user.roles` on a tuple

**Fix Applied:**

```python
# Before (WRONG):
user = await auth_service.register_user(...)

# After (CORRECT):
user, error = await auth_service.register_user(...)
if error or not user:
    raise ValueError(error or "Failed to create admin user")
```

**Impact**: Users can now complete Step 10 and finish onboarding successfully.

---

#### 🟡 User Status Field Type Safety

**Status**: ✅ **FIXED** in commit `afe28f2`

**Issue:**

- User status was set as string `"active"` instead of enum `UserStatus.ACTIVE`
- Could cause AttributeError when accessing `.value` on status field

**Fix Applied:**

```python
# Before:
user = User(..., status="active", ...)

# After:
from app.models.user import UserStatus
user = User(..., status=UserStatus.ACTIVE, ...)
```

---

#### 🔴 Migration & Init Timeout Protection

**Status**: ✅ **ADDED** (commit `eed280e`), ✅ **IMPROVED** (fast-path init, commit `5841063`)

**Current Protection:**

- Fast-path `create_all()` has a 20-minute timeout (normal time: seconds)
- Self-healing retry after 2 seconds on failure
- Schema validation after init, with automatic repair via `create_all(checkfirst=True)`
- `FK_CHECKS` always re-enabled in `finally` block
- Fail-fast with clear error messages if validation fails

**Error Handling:**

- TimeoutError raised with descriptive message
- Startup phase set to "error"
- Application startup blocked (fail-fast principle)
- Clear troubleshooting guidance in logs

---

#### 🟢 Fast-Path Database Initialization

**Status**: ✅ **IMPLEMENTED** — replaces the old 23-minute migration approach

**Changes:**

- Fresh databases now use `create_all()` instead of running 45+ Alembic migrations sequentially
- First-boot time reduced from ~25-30 minutes to ~7-10 minutes (mostly MySQL init; table creation takes seconds)
- Resource-constrained environments (Unraid NAS) supported with optimized DDL and batched operations
- Progress logged every 25 tables during creation

---

### Previous Fixes (2026-02-08)

1. ✅ Fixed settings configuration reference (`MYSQL_DATABASE` → `DB_NAME`)
2. ✅ Fixed duplicate migration error (conditional table creation)
3. ✅ Fixed organization creation error (removed non-existent `description` field)

---

### When to Update

**If you see any of these errors, update immediately:**

```bash
cd /path/to/the-logbook
git pull origin main
docker-compose up --build
```

If the update fails with a schema or migration error, preserve the existing
volumes and follow [Recover from a failed upgrade](./BACKUP.md#recover-from-a-failed-upgrade).
An incomplete onboarding screen does not prove the database is empty.

### Verifying the Fixes

After updating, check logs for clean startup:

```bash
# Should see no MYSQL_DATABASE errors
docker logs intranet-backend | grep MYSQL_DATABASE

# Should see no "Table already exists" errors
docker logs intranet-backend | grep "already exists"

# Should see successful onboarding
docker logs intranet-backend | grep "Organization created"
```

---

## Mobile Member ID Scanner Issues

### Problem: "Scan Member ID" button not visible on mobile

**Status (Fixed 2026-03-02):** The mobile toolbar layout was updated so the "Scan Member ID" button is accessible alongside search and filter controls. If the button is hidden behind other elements, clear your browser cache and reload.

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

## API Service Split & Import Issues

### Problem: Import errors after updating — "Cannot find module 'services/api'"

**Cause (2026-03-02):** The monolithic `services/api.ts` (5,330 lines) was split into 13 domain-specific service files. Old imports that referenced the monolithic file may break.

**Fix:** Update imports to use the new domain-specific files:

```typescript
// Old (before split)
import { eventService, userService } from "@/services/api";

// New (after split)
import { eventService } from "@/services/eventServices";
import { userService } from "@/services/userServices";
```

**New service file mapping:**

| Domain         | File                                 |
| -------------- | ------------------------------------ |
| Auth           | `services/authService.ts`            |
| Users          | `services/userServices.ts`           |
| Events         | `services/eventServices.ts`          |
| Training       | `services/trainingServices.ts`       |
| Inventory      | `services/inventoryService.ts`       |
| Elections      | `services/electionService.ts`        |
| Communications | `services/communicationsServices.ts` |
| Documents      | `services/documentsService.ts`       |
| Forms          | `services/formsServices.ts`          |
| Admin          | `services/adminServices.ts`          |
| Facilities     | `services/facilitiesServices.ts`     |
| Meetings       | `services/meetingsServices.ts`       |
| Shared client  | `services/apiClient.ts`              |

The legacy `services/api.ts` re-exports from the new files for backward compatibility, but direct imports are preferred.

---

## exactOptionalPropertyTypes Issues

### Problem: TypeScript errors about `undefined` not being assignable

**Cause (2026-03-02):** `exactOptionalPropertyTypes` was enabled in `tsconfig.json`. This prevents assigning `undefined` to optional properties — you must either omit the property or use a valid value.

**Fix:**

```typescript
// Error: Type 'undefined' is not assignable
interface Foo {
  bar?: string;
}
const x: Foo = { bar: undefined }; // ❌ Error

// Fix: omit the property entirely
const x: Foo = {}; // ✅ OK

// Or use a union type if undefined is intentional
interface Foo {
  bar?: string | undefined;
}
```

This affects 57 files across types, services, and components. If you see these errors after pulling, run `npm run typecheck` and fix each case by either omitting the property or adding `| undefined` to the type.

---

## Route Module Extraction Issues

### Problem: Routes not rendering after update

**Cause (2026-03-02):** All inline route definitions were extracted from `App.tsx` into dedicated module `routes.tsx` files. If custom routes were added directly to `App.tsx`, they may have been lost.

**Fix:** Check if your routes are now defined in the appropriate module's `routes.tsx` file under `frontend/src/modules/<module>/routes.tsx`. New modules added: `action-items`, `admin`, `documents`, `forms`, `integrations`, `notifications`, `settings`.

### Problem: Lazy-loaded page shows loading spinner indefinitely

**Cause:** All module routes now use `lazyWithRetry()` for consistent chunk-loading. If the page component path changed during the extraction, the dynamic import may fail.

**Fix:** Check the browser console for chunk load errors. Clear browser cache with `Ctrl+Shift+R`. Verify the component path in the module's `routes.tsx` matches the actual file location.

---

## Python Typing Modernization Issues

### Problem: Backend type errors after updating

**Cause (2026-03-02):** Python typing was modernized across 56 backend files using `pyupgrade --py313-plus`. All `Optional[X]` was replaced with `X | None`, `List[X]` with `list[X]`, etc.

**Fix:** This requires Python 3.10+. If running an older Python version, these type annotations will cause `TypeError` at import time. Ensure your Python version is 3.13+ as specified in the project requirements.

---

## IP Spoofing & Security Middleware

### Problem: User IP addresses showing incorrectly in audit logs

**Status (Fixed 2026-03-02):** The security middleware was hardened to prevent IP spoofing via the `X-Forwarded-For` header. Only the rightmost untrusted IP is now used for rate limiting and audit logging.

**Impact:** If you use a reverse proxy (e.g., Nginx, Cloudflare), ensure it is configured as a trusted proxy. The middleware now correctly handles multi-hop proxy chains.

### Problem: Deprecated startup warnings in backend logs

**Status (Fixed 2026-03-02):** Deprecated `on_event("startup")` / `on_event("shutdown")` handlers replaced with the FastAPI lifespan context manager. No action required.

---

## Module Component Decomposition Issues

### Problem: Custom styles or overrides on decomposed components not working

**Cause (2026-03-02):** Several large page components were decomposed into focused sub-components:

- `AdminHoursManagePage` → 5 tab components
- `ApparatusDetailPage` → 7 tab/header components
- `ShiftSettingsPanel` → 6 card/editor components

If you had CSS targeting the old monolithic component structure, selectors may need updating.

**Fix:** Inspect the new component structure using browser DevTools. The tab components use the same CSS classes as before, but the DOM hierarchy has changed.

---

## Tailwind CSS v4 Migration Issues

### Problem: Styles look different or broken after update

**Cause (2026-03-03):** Tailwind CSS was upgraded from v3.4 to v4.2. The migration involved:

- Removing `tailwind.config.js` — Tailwind v4 uses CSS-first configuration via `@theme` directives in `index.css`
- Updating 200+ component files with class name changes (e.g., `rounded-lg` → `rounded-lg`, `shadow-lg` specificity changes)
- Rebuilding `index.css` with `@theme` directives for CSS variables
- Removing `postcss-import` plugin (Tailwind v4 handles imports natively)

**Fix:** Clear browser cache and hard refresh (`Ctrl+Shift+R`). If a specific component has style issues, check that any custom Tailwind classes are valid in v4 syntax. See the [Tailwind CSS v3 → v4 migration guide](https://tailwindcss.com/docs/upgrade-guide).

### Problem: Custom Tailwind config not applied

**Cause:** Tailwind v4 no longer uses `tailwind.config.js`. Configuration is now in CSS via `@theme` blocks in `frontend/src/styles/index.css`.

**Fix:** Move any custom theme extensions to the `@theme` block in `index.css`:

```css
@theme {
  --color-custom: #123456;
}
```

---

## React 19 Upgrade Issues

### Problem: `ref` prop warnings or errors after update

**Cause (2026-03-03):** React was upgraded from 18.3 to 19. React 19 changes how `ref` is handled — `forwardRef` is no longer required as `ref` is now a regular prop.

**Fix:** Update components that use `forwardRef` to accept `ref` as a regular prop. The existing `forwardRef` pattern still works but may trigger deprecation warnings in development.

### Problem: Test failures after React 19 upgrade

**Cause:** Some testing patterns changed between React 18 and 19 (e.g., `act()` behavior, cleanup timing).

**Fix:** Update test files to use the new `@testing-library/react` patterns compatible with React 19. Clear `node_modules` and reinstall:

```bash
cd frontend
rm -rf node_modules package-lock.json
npm install
```

---

## ESLint v9 Flat Config Issues

### Problem: ESLint not finding config file

**Cause (2026-03-03):** ESLint was upgraded from v8 to v9. The configuration was migrated from `.eslintrc.json` to `eslint.config.js` (flat config format).

**Fix:** Ensure your IDE/editor ESLint plugin supports flat config. Update VS Code ESLint extension to the latest version. The old `.eslintrc.json` has been removed.

### Problem: New ESLint errors after upgrade

**Cause:** The `@typescript-eslint` plugins were updated alongside the ESLint v9 migration, which may enable new rules or change rule defaults.

**Fix:** Run `npx eslint --fix frontend/src/` to auto-fix simple issues. For persistent errors, check `frontend/eslint.config.js` for the rule configuration.

---

## Vitest 4 & Zod 4 Upgrade Issues

### Problem: Test import errors after Vitest upgrade

**Cause (2026-03-03):** Vitest was upgraded from v3 to v4, and Zod from v3 to v4.

**Fix:** Clear test cache and reinstall:

```bash
cd frontend
rm -rf node_modules package-lock.json
npm install
npm test
```

### Problem: Zod schema validation errors

**Cause:** Zod v4 has breaking changes in some validation behaviors (stricter parsing, different error formats).

**Fix:** Review any custom Zod schemas for v4 compatibility. See the [Zod v4 migration guide](https://zod.dev) for details.

---

## Forms Module — Integration & Builder Issues

### Problem: Integration health dashboard shows stale data

**Cause (2026-03-02):** The integration health dashboard is new and relies on backend endpoints for integration status.

**Fix:** Ensure the backend is running the latest version. The new endpoints are:

- `GET /api/v1/forms/{id}/submissions` — Each submission carries its integration result
- `POST /api/v1/forms/{id}/submissions/{sid}/reprocess` — Reprocess failed integrations

### Problem: Form builder drag-and-drop not working

**Cause (2026-03-02):** The form builder was upgraded to use `@dnd-kit` for drag-and-drop. If the `@dnd-kit` dependencies are missing, drag-and-drop will silently fail.

**Fix:** Ensure dependencies are installed:

```bash
cd frontend
npm install
```

Check that `@dnd-kit/core` and `@dnd-kit/sortable` are in `package.json`.

### Problem: Survey results panel not showing aggregated data

**Cause:** The `FormResultsPanel` component requires at least one submission to display aggregation. Empty forms show a placeholder.

**Fix:** Submit at least one test response. For select/radio/checkbox fields, the panel shows distribution charts. For text fields, it shows response counts.

### Problem: Public form no longer shows name/email fields

**Cause (2026-03-02):** The forced name/email section was removed from public forms. Contact info collection is now optional and configured per form.

**Fix:** To collect name/email on public forms, add explicit text/email fields to the form in the form builder.

---

## Pipeline Stage Reorder & New Stage Types

### Problem: 500 error when reordering pipeline stages

**Status (Fixed 2026-03-02):** Fixed race condition in sort order calculation on the pipeline stage reorder endpoint. The endpoint now uses database-level locking to prevent concurrent reorder conflicts.

### Problem: 422 error when reordering pipeline steps

**Status (Fixed 2026-03-02):** Fixed validation error in step reorder endpoint caused by incorrect request body schema.

### Problem: New stage types (automated_email, form_dropdown, meeting) not appearing

**Cause:** The new stage types require the latest frontend code. The stage types were expanded with `automated_email`, `form_dropdown` (no longer offered; use `form_submission`), and `meeting`.

**Fix:** Pull latest changes, rebuild frontend, and clear browser cache. The new types appear in the stage type selector in the Pipeline Builder.

---

## Member CSV Import Issues

### Problem: "Missing required columns: departmentid" when uploading the downloaded template

**Status (Fixed 2026-08-04):** The template generator emitted a
`membershipNumber` column while the uploader's header check still required
`departmentId`, the name that column carried before the 2026-02-21 badge-number
consolidation. The downloaded template was therefore rejected on upload without
a single row being read.

**Fix:** Pull the latest frontend and re-download the template. Both the
template and the validator now come from one column list. If you have already
built a roster from an older template, it still imports — `departmentId` is
accepted as the legacy spelling of `membershipNumber`.

### Problem: Rows fail with "Missing required fields" but the row looks complete

**Cause (Fixed 2026-08-04):** The parser split on every comma, so a quoted
field containing one — `"123 Main St, Apt 4"` — shifted every column after it.
The email landed in the city column and the row was reported as missing
required fields.

**Fix:** Pull the latest frontend; quoted fields are now parsed correctly. On
any version, keep commas inside double quotes — a spreadsheet exporting to CSV
does this for you.

### Problem: Rows fail with "Invalid value. Invalid value" and nothing else

**Cause (Fixed 2026-08-06):** Not a CSV problem at all — the API's 422 body was
being rendered by a reader that did not understand it. `main.py` replaces
Pydantic's `{loc, msg, type}` validation entries with `{field, message}`, but
`toAppError()` read the Pydantic spelling, found neither key, and fell back to
the literal string "Invalid value" for every failed field. The row error
therefore named neither the field nor the reason, and one "Invalid value" per
broken field was all you got.

**Fix:** Pull the latest frontend. Both spellings are now read, so the same
response reads `date_of_birth: Invalid date format. emergency_contacts.0.email:
Invalid value.` This affected every 422 in the application, not only the member
import.

### Problem: An import sent welcome emails I did not want sent

**Cause (Fixed 2026-08-07):** The importer hardcoded `send_welcome_email: true`,
so every created member was emailed a temporary password immediately. Loading a
roster for staging, or from a list with stale addresses, put mail in front of
every one of them, and it cannot be recalled.

**Fix:** The review step now carries a **Send welcome emails now** checkbox,
**off by default** for imports. Left off, the roster loads quietly and no mail
is sent; issue credentials afterwards from **Member Management → Reset
Password**. Tick it to restore the previous behavior. Creating a member
one-at-a-time from **Add Member** is unchanged.

### Problem: "Email already exists" halfway through an import

**Cause:** The member is already on the roster. The importer only found out when
the API rejected that row, partway through a write — the usual outcome of
re-uploading a file after correcting a few rows.

**Fix (2026-08-07):** The current roster is loaded when the file is selected,
and any row whose email, username or membership number belongs to an existing
member is reported before the import runs, naming who owns the value. If the
roster cannot be loaded the import still proceeds and the server catches the
duplicate as before. Note that emails are omitted from the roster response when
the organization hides contact information, in which case that one check is
skipped.

### Problem: An import created a member called John Doe

**Cause (Fixed 2026-08-07):** The downloaded template ships with a filled-in
example row so its columns are self-explanatory. The instructions say to replace
it, and if it was left in it imported as a real member.

**Fix:** The importer recognizes its own example row and rejects it, naming it
as the template example. All three of first name, last name and email must match
the example, so a real member who happens to be called John Doe is unaffected.

### Problem: A large import appears to hang, or was started by mistake

**Cause:** Members are created one request at a time, and the only feedback was
a spinner reading "Importing...". A 500-row roster is 500 sequential requests
with nothing to watch, and no way to stop.

**Fix (2026-08-07):** The review step shows live progress ("Importing 23 of
47") and a **Stop importing** button. Members already created stay created —
stopping does not roll back. Rows not reached are listed in the error report as
"Not imported — the import was stopped before this row", so the downloaded file
is exactly what is left to do and can be uploaded to finish the job.

### Problem: A row was rejected and the reason does not say what to fix

**Cause (Fixed 2026-08-07):** Validation ran one row at a time inside the
import loop and stopped at the first problem it found, so a row with three bad
cells took three upload-fix-upload cycles. Anything the client did not check —
a malformed email, an over-long cell — reached the API instead and came back as
a 422 that named no column.

**Fix:** Every row is now checked before any member is created, and every
problem in a row is reported at once, each naming the column and the offending
value. The check covers required fields, email shape, date format, field
lengths, the 3-character username minimum, partial emergency contacts, unmatched
role names, and values repeated within the file.

Rejected rows come back as a downloadable CSV: the original row, unchanged,
with the reasons in a leading `errorReason` column. Fix them in Excel, delete
column A, and upload that file. Because it holds only the failures, re-uploading
it cannot collide with the members that imported successfully.

### Problem: A phone number was imported into the email field

**Cause (Fixed 2026-08-07):** A comma inside an _unquoted_ value splits one
column into two and slides every later column one place right, so
`secondaryPhone` lands in `email`. Quoted commas have parsed correctly since
2026-08-04, but nothing compared a row's value count against the header's
column count, so an unquoted one was accepted in silence.

**Fix:** A row carrying more values than the header has columns is rejected,
naming both counts and the quoting rule. Two further checks catch the damage a
count alone cannot: a _missing_ comma shifts columns left while leaving the
count plausible, so every email column is also checked for shape — and a value
holding seven or more digits and no `@` is called out as a probable phone
number in a shifted row.

The importer does not guess at the intended split. A shifted row is always
rejected, never repaired.

### Problem: "Email already exists" on a member who is not in the system

**Cause:** The address appears twice in the file being uploaded. The first row
created the member; the second collided with it.

**Fix (2026-08-07):** Repeats of `email`, `username` and `membershipNumber`
within one file are now caught before the import runs, and the message names the
line the value was first used on. Note that two different addresses can still
collide on username, because an omitted username is derived from the part before
the `@` — `j.doe@a.com` and `j.doe@b.org` both yield `j_doe`. Add a `username`
column to separate them.

### Problem: A column in the spreadsheet was ignored

**Cause:** The importer reads the template's columns and discards the rest. A
roster exported from another system routinely carries extra columns
(`status`, `certifications`, `notes`) that looked imported because the upload
succeeded.

**Fix (2026-08-06):** Selecting the file now names every unrecognized column,
and calls out `status` specifically — the create endpoint has no status field,
so every member is created Active regardless of what the column says. Move the
data into a template column, or set it on the member after importing.

### Problem: Imported members have no position/role

**Cause (Fixed 2026-08-04):** The `role` column was read from the CSV and then
never sent — roles are assigned by id, and the import never resolved the name.

**Fix:** Pull the latest frontend. Role names are matched (case-insensitively)
against the roles configured under **Roles**, and a name matching none is
reported against its row instead of being silently ignored. Use the exact role
name as it appears in the system.

Since 2026-08-06 unmatched names are reported when the file is selected rather
than one row at a time after the import runs — a roster whose `role` column
holds assignments ("Engine Operator", "EMT", "Shift Commander") instead of
configured role names imports nothing at all, and that is worth knowing before
pressing Import. Put those values in the `rank` column, or create matching
roles. When no roles are configured at all the column is skipped rather than
failing every row.

### Problem: A row fails with "Username already exists" though no username was given

**Cause:** The username defaults to the part of the email before `@`, so two
members with `j.doe@example.com` and `j.doe@other.org` generate the same one.

**Fix:** Add a `username` column (present in the template since 2026-08-04) and
give the colliding members distinct values.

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

**Cause (2026-03-02):** The inventory CSV import validates headers, data types, and references before processing.

**Fix:** Download the sample CSV template from the import page and ensure your CSV matches the expected format. Common issues:

- Missing required columns (`name`, `category`)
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

## Events Settings 422 Errors

### Problem: Events settings page fails to load with 422 errors

**Status (Fixed 2026-03-02):** The events settings API endpoint was refactored to fix validation errors caused by incorrect request/response handling. Pull latest and restart the backend.

---

## Onboarding Auth Cookie Issues

### Problem: Onboarding redirects to /login after creating system owner (Step 7)

**Status (Fixed 2026-03-04):** The system owner creation endpoint created auth tokens and returned them in the response body but never set httpOnly cookies.

**Symptoms:**

- After completing Step 7 (system owner creation), the app redirects to `/login` instead of continuing to Step 8
- `loadUser()` → `/auth/me` → 401 (no cookies) → clears `has_session`
- Auth state not established for remaining onboarding steps (8–10)
- Browser DevTools shows no `Set-Cookie` headers on the Step 7 response

**Root Cause:** The endpoint returned tokens in the JSON body but didn't call `_set_auth_cookies()` to set httpOnly cookies. Since the frontend relies on cookies (not Authorization headers), the session was never established.

**Fix:** Updated `backend/app/api/v1/onboarding.py` to return a `JSONResponse` with `_set_auth_cookies()`, matching the login endpoint pattern. Pull latest and restart the backend.

**Edge Case — Existing installations:** If you previously completed onboarding before this fix, your system is not affected (the cookies are set properly on subsequent logins). This only affected the initial onboarding flow.

---

## Docker Frontend Build Issues

### Problem: Frontend Docker build fails with peer dependency conflict

**Status (Fixed 2026-03-04):** The `vite-plugin-pwa` package has a peer dependency conflict with Vite 7.

**Symptoms:**

- `npm ci` fails during Docker build with `ERESOLVE unable to resolve dependency tree`
- Error mentions `vite-plugin-pwa` and `vite@7`
- Build works locally but fails in Docker

**Root Cause:** No `package-lock.json` existed in the frontend Docker context, causing npm to resolve dependencies from scratch each build. This led to unpredictable version resolution and peer dependency conflicts.

**Fix (2026-03-04, superseded):** The Dockerfile switched to `npm install --legacy-peer-deps` instead of `npm ci`. That silenced the error without addressing the root cause — every image build still re-resolved the tree, so production shipped dependency versions no test had run against.

**Fix (current):** The lockfile is now _in_ the context. `frontend/Dockerfile` builds from the repository root (`docker build -f frontend/Dockerfile .`, or `context: .` in compose) so the npm workspace's single root `package-lock.json` is available, and installs with `npm ci`. `npm ci` installs the locked tree verbatim rather than re-resolving, so the original ERESOLVE conflict cannot recur. Build the frontend from the repository root, never from `frontend/`.

```bash
# Rebuild after pulling latest
docker-compose build --no-cache frontend
docker-compose up -d frontend
```

### Problem: Frontend build fails with `"/frontend/nginx.conf": not found`

**Symptoms:**

- The build stops on `failed to compute cache key: ... "/frontend/nginx.conf": not found`, usually alongside `"/package-lock.json": not found` and `"/frontend/package.json": not found`
- `[frontend internal] load build context` transfers a few bytes while the backend's transfers megabytes
- The backend image builds fine; only the frontend target fails

**Root Cause:** A deployment's compose file still names `./frontend` as the frontend build context. The context moved to the repository root (see the entry above) so `npm ci` could reach the workspace lockfile, and every path the Dockerfile copies is now root-relative. `docker compose config` does not catch this — it validates YAML and interpolation, never the Dockerfile — so the mismatch surfaces only as a failed build.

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

### Problem: Docker build context is very large (343MB+)

**Status (Fixed 2026-03-04):** Added `backend/.dockerignore` to exclude test files, virtual environments, and other non-essential files from the Docker build context.

---

## Alembic Migration Graph Walk Failures

### Problem: Alembic fails with "Can't locate revision" or duplicate revision errors

**Status (Fixed 2026-03-04):** Multiple migration graph issues were resolved.

**Symptoms:**

- `alembic upgrade head` fails with "Can't locate revision identified by..."
- Startup logs show "Multiple heads detected"
- Warnings about duplicate revision IDs

**Root Causes & Fixes:**

1. **Duplicate revision IDs**: A migration cleanup script now detects and renames `.stale` files that were incorrectly retained alongside their replacements
2. **Type-annotated migration format**: 11 migration files used Alembic's newer `revision: str = "..."` format, which the regex patterns didn't match. Updated regex to handle both plain (`revision = "..."`) and annotated (`revision: str = "..."`) formats
3. **Regex deprecation**: Fixed `re` module deprecation warnings in the migration cleanup script

**Diagnostic:**

```bash
# Check for multiple heads
docker exec logbook-backend alembic heads

# Check for broken chain
docker exec logbook-backend alembic history --verbose
```

### Problem: SQLAlchemy relationship overlap warnings at startup

**Status (Fixed 2026-03-04):** Two model relationships had missing `back_populates`:

- `Event.recurrence_children` / `recurrence_parent` — the reciprocal relationship was missing `back_populates`
- `StorageArea.parent` / `children` — self-referential relationship not linked

These warnings don't cause data issues but pollute startup logs. Pull latest and restart the backend to eliminate the warnings.

---

## WebSocket CSRF Dependency Errors

### Problem: WebSocket connection to /api/v1/inventory/ws fails with 500 error

**Status (Fixed 2026-03-04):** The `verify_csrf_token` middleware was applied globally to the API router but failed on WebSocket connections.

**Symptoms:**

- Inventory real-time updates not working
- Browser console shows WebSocket connection error (500)
- Backend logs show `AttributeError` in `verify_csrf_token` (expects `Request` object, receives `WebSocket`)

**Root Cause:** The CSRF dependency parameter was typed as `Request`, but WebSocket endpoints receive a `WebSocket` object instead. Changed to `HTTPConnection` (base class of both) with early return for WebSocket scope.

**Fix:** Pull latest and restart the backend. CSRF protection is HTTP-specific; the WebSocket endpoint already authenticates via JWT.

---

## Form-to-Pipeline Integration Issues

### Problem: Form submissions not appearing in the prospective members pipeline

**Status (Fixed 2026-03-04):** Multiple issues prevented form data from flowing into pipelines.

**Symptoms:**

- Form submission succeeds (200 OK) but no prospect is created
- Reprocessing a submission doesn't update the prospect
- Prospect created but all fields are empty/null
- "Field mapping failed" warnings in backend logs

**Root Causes & Fixes:**

1. **Field mapping failures**: Label-based fallback was missing for some integration types. Added server-side validation and label-based fallback for all integration types
2. **Reprocessed submissions not reassigning**: Reprocessing logic wasn't re-evaluating the pipeline stage assignment. Fixed to reassign prospects to the correct pipeline stage
3. **O(N) cleanup query**: The pipeline service cleanup query was scanning all prospects instead of filtering by organization. Optimized with proper WHERE clause
4. **Missing field compatibility check**: Added pre-save validation to warn when form fields don't match expected pipeline field mappings

### Problem: Cannot delete a form that is linked to a pipeline

**Cause (2026-03-04):** Forms linked to active pipelines are now protected from deletion. This prevents orphaned pipeline stages that reference a deleted form.

**Fix:** Remove the pipeline integration first (Pipeline Settings → edit the stage → remove the form link), then delete the form. Since 2026-12-01 this covers a **Follow-up Form** stage's form as well as a **Form Submission** stage's. Archiving the form is refused in the same way (#5568), because an archived form takes no submissions.

### Problem: Duplicate prospect detected but no notification sent

**Status (Fixed 2026-03-04):** Added email notification when a prospect with the same email already exists. The notification is sent to the pipeline coordinator and includes a link to the existing prospect.

---

## Facility Address Display Issues

### Problem: Facility addresses showing as blank/undefined

**Status (Fixed 2026-03-04):** Frontend facility types used snake_case (`address_line1`, `zip_code`, `facility_number`) but the backend API returns camelCase.

**Symptoms:**

- Facility detail page shows blank address fields
- Facility list shows no address information
- Data exists in the database but doesn't appear in the UI

**Root Cause:** The backend Pydantic schemas use `alias_generator=to_camel`, so API responses return camelCase field names (`addressLine1`, `zipCode`, `facilityNumber`). The frontend was reading snake_case properties, which resolved to `undefined`.

**Fix:** Pull latest frontend code. All facility types and components now use camelCase matching the API response. The `FacilityListItem` backend schema also now includes `address_line1` and `zip_code` fields.

**Edge Case — Custom facility integrations:** If you have custom code reading facility data from the API, update your property access to use camelCase (`addressLine1`, `zipCode`, `facilityNumber`).

---

## Admin Hours camelCase Mismatch

### Problem: Admin hours summary category data showing as undefined

**Status (Fixed 2026-03-04):** The `AdminHoursSummary.byCategory` array items used snake_case properties in the frontend but the API returns camelCase.

**Symptoms:**

- Admin hours summary tab shows categories with "undefined" values
- Category names, total hours, or member counts appear as blank
- Affects SummaryTab, AdminHoursPage, and MemberProfilePage

**Fix:** Pull latest frontend code. Updated the type definition and all 3 consuming components to use camelCase (`categoryId`, `categoryName`, `totalHours`, etc.).

**Edge Case — Other camelCase mismatches:** This pattern (backend uses `alias_generator=to_camel`, frontend types use snake_case) has appeared in multiple modules. If you see `undefined` values in summary/analytics components, check that frontend types match the camelCase API response. Known fixed modules: admin hours, facilities, apparatus.

---

## Custom Event Categories Issues

### Problem: Custom event categories not showing in event form

**Cause (2026-03-04):** Custom categories must be configured in Events Settings before they appear in the event form.

**Fix:**

1. Go to **Administration > Events Settings**
2. Expand the **Custom Event Categories** section
3. Add categories with name and color
4. Save settings
5. The Category dropdown now appears in the Event Create/Edit form

### Problem: Custom categories not visible on the Events page filter tabs

**Cause:** Custom category visibility must be enabled separately from creating them.

**Fix:** In Events Settings → Event Type & Category Visibility section, toggle on the custom categories you want visible on the Events page.

### Problem: Events Settings page shows TS2345 type error (development only)

**Status (Fixed 2026-03-04):** The `useState` for category color was initialized with a narrow literal type. Added a `CategoryColor` union type to widen the state type.

---

## ProspectResponse Metadata Serialization

### Problem: ProspectResponse returns SQLAlchemy MetaData object instead of JSON data

**Status (Fixed 2026-03-04):** The schema used `alias="metadata"` which read the wrong attribute.

**Symptoms:**

- API response for prospects includes a complex object in the `metadata` field instead of simple JSON
- Frontend may crash parsing the response
- `ResponseValidationError` in backend logs

**Root Cause:** Pydantic's `from_attributes` mode reads `obj.metadata`, which in SQLAlchemy returns the table's `MetaData` object. The actual JSON column is `metadata_` (trailing underscore to avoid the name collision). Switched to `serialization_alias` so Pydantic reads the correct attribute.

**Edge Case — Custom queries:** If you access `Prospect.metadata` directly in custom queries, be aware that the SQLAlchemy attribute is `metadata_`. Use `prospect.metadata_` to access the JSON data column.

---

## Modal Click-Through Issues

### Problem: Modal backdrop intercepts clicks on dialog buttons

**Status (Fixed 2026-03-04):** The Modal component's backdrop overlay was intercepting click events that should reach dialog buttons.

**Symptoms:**

- Delete confirmation dialogs don't respond to button clicks
- Pipeline delete operations require multiple clicks
- Any modal with action buttons at the bottom may be unresponsive

**Fix:** Pull latest frontend code. The Modal component backdrop now correctly passes through click events to dialog children.

---

## Theme Variable Compliance Issues

### Problem: Pages display incorrect colors in light mode or high-contrast mode

**Status (Fixed 2026-03-04):** Several pages used hardcoded Tailwind color classes instead of theme-aware CSS variable classes.

**Affected Pages:**

- EventRequestStatusPage — used hardcoded grays with manual `dark:` prefixes
- ApparatusListPage — used hardcoded `via-red-900` in gradient

**Fix:** Pull latest frontend code. Pages now use `bg-theme-surface`, `text-theme-text-primary`, `border-theme-surface-border`, and gradient theme variables (`from-theme-bg-from`, `via-theme-bg-via`, `to-theme-bg-to`).

**Edge Case — Custom themes:** If you have custom CSS themes, ensure your `:root` and `.dark` selectors define all `--theme-*` CSS variables. Missing variables will cause these components to render with no background/border.

---

## Email Template Enum Drift

### Problem: Email templates endpoint returns 500 error

**Status (Fixed 2026-03-04):** The `duplicate_application` email template type was defined in code but missing from the database enum.

**Symptoms:**

- Creating or listing email templates fails with 500
- Backend logs show database constraint violation on template type

**Root Cause:** New email template types were added to the Python enum but the database column's enum constraint wasn't updated. A sync test was added to prevent future drift.

**Fix:** Run the latest Alembic migration to add the missing enum value:

```bash
docker exec logbook-backend alembic upgrade head
```

### Problem: Email templates missing CC/BCC fields

**Status (2026-03-04):** Each email template now supports configurable default CC and BCC addresses. BCC is also supported for scheduled emails. Pull latest and run migrations.

---

## Inventory Empty String Clearing Issues

### Problem: Form fields cleared to empty but value doesn't reset

**Status (Fixed 2026-03-05):** The nullish coalescing operator (`??`) was used in inventory form handlers where the logical OR (`||`) was needed.

**Symptoms:**

- Clearing a text field (serial number, notes, etc.) leaves an empty string `""` instead of falling back to `null`/default
- Item detail modal shows blank fields that should show placeholder text
- Filter dropdowns appear empty instead of showing "All" after clearing

**Root Cause:** `??` only catches `null` and `undefined`, not empty strings `""`. When a user clears a field, the value becomes `""`, which `??` treats as truthy and passes through. `||` treats `""` as falsy and falls through to the default.

**Edge Case:** This also affected condition dropdown options — hardcoded condition values were used instead of the `ItemCondition` enum, causing mismatches when the backend added new condition types.

**Fix:** Pull latest frontend code. All inventory pages now use `||` for string defaults and reference the `ItemCondition` enum for condition options.

---

## Inventory WebSocket 403 & 422 Errors

### Problem: Inventory admin page throws 422 and WebSocket shows 403

**Status (Fixed 2026-03-05):** Two separate issues compounded on the inventory admin page.

**Symptoms:**

- 422 Unprocessable Entity on item create/update
- 403 Forbidden on WebSocket connection to `/api/v1/inventory/ws`
- Real-time inventory updates not working

**Root Cause (422):** Optional fields (notes, description) were being sent as empty strings `""` instead of being omitted from the payload. The backend Pydantic schema expected `Optional[str]` (accepts `None` or string) but empty string failed field-level validators like `min_length=1`.

**Root Cause (403):** The WebSocket upgrade request was not including the auth cookie. The inventory WebSocket endpoint requires JWT authentication, and the `withCredentials` flag was not set on the WebSocket connection constructor.

**Fix:** Pull latest. For the 422 issue, empty optional fields are now omitted from payloads. For the 403, the WebSocket connection uses the same cookie-based auth as HTTP requests.

---

## Inventory Charges & Return Request Issues

### Problem: Charges not appearing on returned items

**Status (2026-03-05):** New feature. Charges (damage fees, replacement costs) can now be attached to items. If charges don't appear:

**Checklist:**

1. Verify the `inventory.manage` permission is assigned to the user creating charges
2. Charges are tied to specific return or write-off events — check the return record ID
3. Member return requests must be approved before charges are finalized
4. Quarantine items (pending inspection) cannot have charges until inspection is complete

**Edge Case — Pool items with cost recovery:** Pool items track replacement cost per unit. If a member returns fewer units than issued, the cost recovery charge is automatically calculated. If the cost recovery amount seems wrong, check the item's **Replacement Cost** (`replacement_cost`).

### Problem: The Inventory admin hub says "Some inventory services did not respond (returns)"

**Status (Fixed 2026-09-27):** The hub asked for return requests with a status the backend does not have, so every load failed that source, showed this banner and listed no pending returns. It now asks for `requested` returns: pending member returns appear in **Needs attention** as **Pending return** (with **Review**), and the **Return Requests** card shows a count. An unknown `?status=` on `GET /inventory/return-requests` is now a 422 naming the valid values rather than a 500. If the banner still names `returns` after upgrading, reload the page to pick up the new build.

---

## Barcode Label Printing Issues

### Problem: Barcode labels not printing or printing blank

**Status (2026-03-05):** Barcode label printing is client-side only (no backend involvement).

**Checklist:**

1. **Browser support:** Chrome/Edge recommended. Safari has limited `window.print()` support for iframes
2. **Dymo format (2.25×1.25″):** Ensure your Dymo printer is set to the correct label size in the print dialog
3. **Rollo format (4×6″):** Select the 4×6″ paper size in your printer settings
4. **Code128 barcodes appearing blank:** The barcode is generated using SVG. If your browser has SVG disabled or a content security policy blocks inline SVG, barcodes won't render
5. **Batch printing:** Printing more than 50 labels at once may cause the browser to become unresponsive. Use batches of 20-30 for large print jobs

**Edge Case — Organization logo on labels:** The logo is loaded from the organization profile. If the logo URL returns a 404 or CORS error, the label prints without a logo but doesn't show an error. Check the organization logo URL in Settings > Organization.

---

## Training Recertification & xAPI Issues

### Problem: Recertification reminders not sending

**Status (2026-03-05):** Recertification reminders are new and require configuration.

**Checklist:**

1. Verify the certification has an expiration date set
2. Recertification lead time must be configured (e.g., 90 days before expiry)
3. Email notifications must be enabled (`EMAIL_ENABLED=true`)
4. The backend must be running: it sends certification reminders itself, in the daily `cert_expiration_alerts` task. No Celery worker is needed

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

**Status (2026-03-05):** The ISO readiness scoring requires attestations to be configured.

**Root Cause:** ISO readiness scores are calculated from attestation completion rates. If no attestation workflows have been created, the score defaults to 0%.

**Fix:**

1. Navigate to Compliance > Officer Dashboard > Attestations
2. Create attestation workflows for the relevant ISO standards (9001, 14001, 45001)
3. Assign attestation requirements to members
4. Scores update as members complete their attestations

**Edge Case — NFPA 1401 record quality:** The record quality analysis requires a minimum of 10 training records to generate meaningful scores. With fewer records, the quality score shows "Insufficient data".

---

## Grants Module Serialization Issues

### Problem: Grant data shows snake_case field names in the frontend

**Status (Fixed 2026-03-05):** Several grant response schemas were missing `alias_generator=to_camel` in their Pydantic model config.

**Symptoms:**

- Grant list shows `grant_name` instead of `grantName`
- Campaign totals show `total_raised` instead of `totalRaised`
- Donor records show `first_name` instead of `firstName`

**Fix:** Pull latest backend code and restart. All grant schemas now have consistent camelCase serialization.

**Edge Case — Grant notes:** The `GrantNote` response previously returned `note_metadata` because the original field was renamed from `metadata` to avoid the SQLAlchemy conflict (see below). The serialization alias now maps it back to `metadata` in the JSON response.

---

## GrantNote Metadata Attribute Conflict

### Problem: Backend crashes on import with `AttributeError` on GrantNote model

**Status (Fixed 2026-03-05):** The `GrantNote` model had a column named `metadata`, which shadows SQLAlchemy's internal `Base.metadata` attribute.

**Symptoms:**

- `AttributeError: 'MetaData' object has no attribute ...` during backend startup
- Any endpoint touching grant notes returns 500

**Root Cause:** SQLAlchemy's `DeclarativeBase` (our `Base` class) has a built-in `metadata` attribute that holds the `MetaData` object for table reflection. Naming a column `metadata` overrides this, causing unpredictable failures.

**Fix:** The column was renamed to `note_metadata` in the model, with `serialization_alias="metadata"` in the Pydantic schema so the API response still uses `metadata`. Pull latest and run migrations:

```bash
docker exec logbook-backend alembic upgrade head
```

---

## Reports Rank Display Issues

### Problem: Reports show raw rank codes instead of display names

**Status (Fixed 2026-03-05):** The reports module was displaying `rank_code` (e.g., `FF1`, `LT`, `CPT`) instead of `rank_name` (e.g., `Firefighter I`, `Lieutenant`, `Captain`).

**Root Cause:** The report query selected `users.rank_code` but did not join the `ranks` table to get the `display_name`. This affects any report that includes a rank column.

**Fix:** Pull latest backend code and restart. Reports now join the ranks table and display the human-readable name.

**Edge Case:** Members with a `rank_code` that doesn't exist in the `ranks` table (e.g., after a rank was deleted) will show the raw code as a fallback instead of an error.

---

## Prospective Member Stage History Issues

### Problem: New prospects show history entries for all pipeline stages

**Status (Fixed 2026-03-05):** When a new prospect was created, stage history entries were being generated for every stage in the pipeline, not just the initial stage.

**Symptoms:**

- New applicant's history tab shows they've "been in" every stage
- Timeline appears fully populated for a brand-new prospect

**Root Cause:** The prospect creation logic iterated over all pipeline stages to build the stage history, instead of creating a single entry for the initial stage.

**Fix:** Pull latest. New prospects now correctly have a single stage history entry for their starting stage.

---

## Clipboard Copy Fallback Issues

### Problem: "Copy error details to clipboard" button doesn't work

**Status (Fixed 2026-03-05):** The error boundary's copy-to-clipboard functionality relied solely on `navigator.clipboard.writeText()`, which requires HTTPS or `localhost` and the `clipboard-write` permission.

**Symptoms:**

- Clicking "Copy error details" does nothing
- No error in the console (the promise silently fails)

**Root Cause:** `navigator.clipboard` is only available in secure contexts (HTTPS). On HTTP deployments or in iframes, the API is undefined.

**Fix:** Pull latest frontend code. The copy function now uses `document.execCommand('copy')` as a fallback when the Clipboard API is unavailable.

**Edge Case:** The `document.execCommand('copy')` fallback creates a temporary `<textarea>` element. In some very old browsers or restrictive CSP environments, this may also fail. In that case, the button shows "Copy failed — select and copy manually" and selects the text for the user.

---

## Onboarding Auth State Reset Issues

### Problem: Onboarding fails after completing step 7 (system owner creation)

**Status (Fixed 2026-03-05):** After the system owner account is created at step 7, auth cookies are set. If the user then navigates backward or refreshes, the stale auth state interferes with the remaining onboarding steps (8-10).

**Symptoms:**

- Steps 8-10 redirect to login instead of continuing onboarding
- Dashboard redirect after onboarding completes takes user to login page
- Browser shows `has_session=true` in localStorage but API calls return 401

**Root Cause:** The onboarding flow wasn't clearing the auth state (cookies + `has_session` flag) when resetting or restarting. The stale cookie from step 7 would persist and confuse the auth interceptor.

**Fix:** Pull latest. The onboarding reset now:

1. Clears `has_session` from localStorage
2. Calls `POST /auth/logout` to invalidate the cookie
3. Resets the Zustand auth store

---

## Unraid App Removal Cleanup

### Problem: Removing The Logbook from Unraid requires full restart

**Status (Fixed 2026-03-05):** Uninstalling The Logbook via Unraid Community Applications left orphaned Docker volumes and network configurations.

**Symptoms:**

- After removing the app, Docker network errors appear for other containers
- Re-installing The Logbook fails with "network already exists" or "volume in use" errors
- Only a full Unraid restart clears the stale resources

**Fix:** Pull latest Unraid template. The template XML now includes proper cleanup hooks that remove volumes and networks on app removal.

**Manual cleanup** (if you already hit this issue):

```bash
docker network rm logbook_default 2>/dev/null
docker volume rm logbook_mysql_data logbook_redis_data 2>/dev/null
```

---

## Facilities MissingGreenlet Error

### Problem: Creating or updating maintenance records returns 500

**Status (Fixed 2026-03-05):** The maintenance create/update endpoints accessed SQLAlchemy relationships synchronously within an async context.

**Symptoms:**

- 500 Internal Server Error on `POST /api/v1/facilities/maintenance`
- Backend logs show `MissingGreenlet: greenlet_spawn has not been called`
- Creating inspections works fine but maintenance records fail

**Root Cause:** The maintenance service accessed `facility.maintenance_records` (a lazy-loaded relationship) without `await`ing or using `selectinload`. In SQLAlchemy 2.0 async mode, lazy loading raises `MissingGreenlet` because it requires a synchronous DB call.

**Fix:** Pull latest backend code. The maintenance endpoints now use `selectinload(Facility.maintenance_records)` in the query to eagerly load the relationship.

**Edge Case:** This same issue can occur with any lazy-loaded relationship in async SQLAlchemy. If you see `MissingGreenlet` errors after adding new relationships, add `selectinload()` or `joinedload()` to the query options.

---

## Login Cookie Delivery & Auth Flow Issues

### Problem: Login succeeds (200) but user is immediately redirected back to login

**Status (Fixed 2026-03-06):** Multiple cascading issues caused login cookies to be lost or ignored.

**Root Causes (in order of discovery):**

1. **Conflicting Set-Cookie headers**: The login endpoint called `_clear_auth_cookies()` before `_set_auth_cookies()`, producing delete headers (`Max-Age=0`, `SameSite=lax`) and set headers (`SameSite=strict`, `HttpOnly`) for the same cookie names in the same response. Browsers processed the conflicting attributes inconsistently, often honoring the delete.

2. **BaseHTTPMiddleware stripping Set-Cookie**: Starlette's `BaseHTTPMiddleware.call_next()` wraps the response, which can strip Set-Cookie headers when multiple `BaseHTTPMiddleware` layers are stacked. `SecurityHeadersMiddleware` and `IPLoggingMiddleware` were both `BaseHTTPMiddleware` subclasses.

3. **Cookie timing race**: The dashboard fires ~15 parallel API calls immediately after login. If the browser hasn't processed the Set-Cookie headers yet, all calls return 401, triggering a refresh cascade that redirects to login.

4. **Stale cookies from previous sessions**: A `refresh_token` cookie with path `/api/v1/auth` (no trailing slash) persisted alongside the new cookie at `/api/v1/auth/`, causing the backend to attempt refresh with an expired/invalid token.

5. **CSRF missing on refresh request**: The standalone axios instance used for refresh bypasses the request interceptor that adds the `X-CSRF-Token` header, causing 403 Forbidden.

6. **Refresh 422 from empty body**: The refresh request sent `{}` instead of `undefined`, which Pydantic parsed against `TokenRefresh` (requires `refresh_token: str`) and rejected.

**Fix:** Pull latest code. All issues are resolved. The system now uses a temporary Bearer token bridge (access token from login response body stored in memory) as a fallback for the httpOnly cookie, with automatic cleanup after 30 minutes.

**Edge Cases:**

- Module-specific axios instances (scheduling, admin-hours) each have independent interceptors and also need the Bearer token bridge — all now included
- The refresh token is stored in memory alongside the access token for environments where cookies are never stored by the browser
- Cookie settle polling (`waitForLoginCookies`) waits for the `csrf_token` cookie to change before navigating to the dashboard

---

## Security Middleware ASGI & Memory Issues

### Problem: Security middleware causes TypeError or memory growth

**Status (Fixed 2026-03-06):**

**Issue 1 — SecurityMonitoringMiddleware TypeError:**
The `receive` lambda used to re-wrap the request body was synchronous, but ASGI requires an async callable. Downstream handlers calling `await request.body()` would raise `TypeError`.

**Fix:** Changed the receive callable to an `async def`.

**Issue 2 — Unbounded memory growth under sustained traffic:**
`SecurityMonitoringService` tracked API calls, login attempts, session IPs, and data transfers in unbounded in-memory dicts. The in-memory alerts list also grew without limit.

**Fix:** Added periodic eviction of stale tracking keys and trimming of the alerts list. Public portal rate-limit caches (`rate_limit_cache`, `ip_rate_limit_cache`) also now trigger automatic cleanup when they exceed their key limits.

**Edge Case:** If you see memory growth in production after updating, check for other in-memory caches or tracking dicts that may lack eviction policies. Use `docker stats` to monitor container memory over time.

---

## Elections Ballot Position Matching Issues

### Problem: Candidates not showing in ballot preview or voting page

**Status (Fixed 2026-03-06):** Ballot items created from templates were missing the `position` field.

**Symptoms:**

- Ballot preview shows ballot items but no candidates listed under them
- Voting page shows ballot items but no candidate radio buttons
- Candidates exist and show in the Candidates tab

**Root Cause:** Candidate-to-ballot-item matching uses the `position` field. Template-created ballot items didn't set this field, so matching fell back to the ballot item UUID, which never matches any candidate's position string.

**Fix:** Pull latest frontend code. Template-created ballot items now include the `position` field. Preview and voting pages also fall back to title-based matching for backward compatibility with existing ballot items that lack a position field.

**Edge Cases:**

- Existing elections created before this fix may have ballot items without position fields — the title-based fallback handles this
- One ballot item per position is now enforced; the position dropdown only shows unused positions
- Write-in candidates auto-fill with "Write-in Candidate" name when the checkbox is enabled

### Problem: Election settings not saving or loading

**Status (Fixed 2026-03-06):** The `GET`/`PATCH /elections/settings` endpoints returned a nested structure, but the frontend expected flat field names (e.g., `default_voting_method`). Settings appeared blank on page load and saves were silently ignored.

**Fix:** Backend endpoints now return flat field names. Also added proxy voting toggle to settings.

---

## Events Attendance Finalization Issues

### Problem: Members who checked in but didn't check out show 0 hours

**Status (Fixed 2026-03-06):** When `require_checkout` is `false` (the default), members who check in are never prompted to check out, leaving their attendance duration at 0.

**Fix:** Added `finalize_event_attendance()` that calculates duration for all checked-in members using `actual_end_time` (with fallback to `end_datetime`) minus each member's `check_in_at`. Auto-triggers when a secretary records actual end time via `record_actual_times()`. Also updates linked training records that are still at 0 hours.

**API Endpoint:** `POST /api/v1/events/{id}/finalize-attendance`

**Edge Cases:**

- Members who checked out normally are not affected (their duration is already set)
- If no `actual_end_time` is recorded, the scheduled `end_datetime` is used as fallback
- Training records created on check-in with 0 hours are updated to the calculated duration
- Duplicate RSVPs from form-event integration are now detected and updated instead of duplicated

---

## Facilities Container Startup Crash Chain

### Problem: Backend won't start after enabling the facilities module

**Status (Fixed 2026-03-06):** A chain of cascading issues prevented the backend from starting.

**Chain of failures:**

1. `IssuanceAllowance.role_id` referenced `ForeignKey("roles.id")` but the model was renamed to `Position` with `__tablename__="positions"` — `metadata.sorted_tables` failed
2. ~50 FK columns across 8 model files had `ondelete="SET NULL"` but missing `nullable=True` — MySQL error 1830
3. Fundraising migration in `MIGRATION_ONLY_FILES` tried to create tables that already existed from `Base.metadata.sorted_tables` — error 1050
4. Facility lookup tables (`facility_types`, `facility_statuses`) had `organization_id NOT NULL`, preventing system seed data (which has `NULL` org_id) from being inserted
5. Seed migration was stamped but data was never inserted, so `create_facility` couldn't find "Fire Station" type — crash

**Fix:** Pull latest code. All issues are resolved with proper FK references, nullable columns, removed duplicate migration, and a backfill seed migration.

**Edge Case:** If you have an existing deployment that partially applied migrations, run `alembic upgrade head` to apply the backfill seed migration. Check for existing data conflicts before running.

---

## Facilities Route Ordering & Seed Data Issues

### Problem: GET /api/v1/facilities/maintenance returns 404

**Status (Fixed 2026-03-06):** FastAPI matched "maintenance" as a `{facility_id}` parameter because `GET /{facility_id}` was defined before static routes like `/maintenance` and `/maintenance-types`.

**Fix:** Parameterized routes (`GET /{facility_id}`, `PATCH /{facility_id}`) moved to end of router after all static routes.

### Problem: POST /api/v1/facilities returns 400 "No facility types available"

**Status (Fixed 2026-03-06):** System facility types/statuses weren't in the database (migration may have been stamped without data insertion).

**Fix:** `_ensure_system_defaults()` safety net auto-creates system types/statuses if missing. Facility type is auto-matched to organization type ("EMS Station" for EMS-only orgs, "Fire Station" for fire departments). Status defaults to "Operational".

**Edge Case:** If you have a custom org type that isn't fire or EMS, the auto-assign falls back to any active type for the org. If no types exist at all, a clear 400 error is returned instead of a 500 IntegrityError.

---

## Facilities Room-Location Integration Issues

### Problem: Facility rooms don't appear in Events location picker

**Status (Fixed 2026-03-06):** Rooms existed in the facilities module but had no linked Location record, so they weren't available to Events, Storage, and other modules that use the location picker.

**Fix:** `FacilitiesService.create_room`/`update_room`/`delete_room` now auto-sync a linked Location record. Each room gets a display code for QR check-in support. A new `facility_room_id` FK on the Location model links rooms to locations.

**Edge Cases:**

- Existing rooms created before this fix won't have linked locations — they'll be created on next room update
- Deleting a room deletes the linked location, or deactivates it when something still references it (see "Deleting a Location Deactivated It Instead")
- Two rooms of one name in one facility get linked locations numbered ` (2)`, ` (3)`, … since location names are unique within a building
- The FacilityRoomPicker component (`components/FacilityRoomPicker.tsx`) provides a reusable facility dropdown + room dropdown for cross-module room selection

---

## Facilities NFPA Compliance Fields

### New Feature (2026-03-06)

Facilities now include NFPA compliance tracking:

- **8 fire-critical system types**: exhaust extraction, cascade air, decontamination, bay door, air quality monitor, PPE cleaning, alerting system, shore power
- **Certification/testing fields**: last tested date, next test due, test result, certification number, certified by, test frequency days
- **Inspector fields**: license number, agency, corrective action completed date
- **Zone classification**: NFPA 1500/1585 hot/transition/cold zones on rooms for contamination control
- **16 NFPA-aligned maintenance types**: seeded automatically via migration

**Edge Case:** If the seed migration was stamped without inserting data, the `_ensure_system_defaults()` safety net will create the default types on first use.

---

## Onboarding Empty String 422 Errors

### Problem: Onboarding organization creation fails with 422 Unprocessable Entity

**Status (Fixed 2026-03-06):** Form fields initialize as empty strings (`""`). The payload builder used `??` (nullish coalescing) for optional fields, but `"" ?? undefined === ""`, so empty strings were sent to the backend where Pydantic validators (e.g., phone regex) rejected them.

**Fix:** Changed to `|| undefined` so empty strings become `undefined` and are omitted from JSON. Also strengthened frontend ZIP code validation to match the backend regex (US 5-digit/ZIP+4 or Canadian postal code).

**Edge Case:** This is the same `??` vs `||` pattern that affected inventory pages. Any form that uses `??` for optional field fallback will have this issue. Use `||` when you want empty strings to be treated as falsy.

---

## Pydantic 422 Error Display Issues

### Problem: Error messages show "[object Object]" or empty red alert box

**Status (Fixed 2026-03-06):** Two related issues:

1. **`toAppError()` assumed `detail` was a string**: FastAPI returns 422 validation errors as an array of `{loc, msg}` objects. Converting this array to a string produced `[object Object]`.

2. **Empty error strings rendered an empty alert box**: `ErrorAlert` component rendered even when the error message was blank/whitespace.

**Fix:** `toAppError()` now detects array detail and formats it as "field: reason" joined by periods. `ErrorAlert` returns `null` for empty/whitespace messages. `LoginPage` guards against rendering empty error boxes.

**Edge Case:** If you have custom error handling that accesses `response.data.detail`, always check whether it's a string or an array before displaying.

---

## QR Check-In Timezone & ISO String Issues

### Problem: QR check-in window shows "N/A" for start and end times

**Status (Fixed 2026-03-12):** The backend was returning bare date and time strings separately (e.g., `"2026-03-15"` and `"09:00"`) instead of combined ISO 8601 datetime strings (`"2026-03-15T09:00:00"`). The frontend datetime parser couldn't construct a valid Date object from the separate values.

**Fix:** Backend now constructs proper ISO datetime strings by combining event date with start/end times. Also added `organizationTimezone` (IANA timezone string) to the QR check-in response data.

**Edge Cases:**

- Organizations without a configured timezone default to UTC display
- Events spanning midnight (overnight training) show the correct check-in window across the date boundary
- Self check-in page gracefully handles missing timezone data by falling back to the browser's local timezone
- The `organizationTimezone` field is included in `QRCheckInData` type and `mockQRCheckInData` test utility

---

## Recurring Event Pattern Issues

### Problem: Monthly-by-weekday events create events on wrong dates

**Status (Expected Behavior):** This is intentional. Monthly-by-weekday with "5th week" (e.g., "5th Tuesday") falls back to the last occurrence when the month has fewer than 5 weeks. For example, if there's no 5th Tuesday in April, the event is created on the 4th (last) Tuesday.

### Problem: Annual event on Feb 29 doesn't appear in non-leap years

**Status (Expected Behavior):** Annual events set for February 29 shift to February 28 in non-leap years. This ensures the event still occurs once per year.

### Problem: Duplicate events created when making a recurring series

**Status (Fixed 2026-03-12):** The recurring event creation now checks for existing events at the same time and location before creating each occurrence. Conflicts are reported and those occurrences are skipped.

**Edge Cases:**

- Deleting a single occurrence does NOT affect other occurrences in the series
- "Edit All Future" only modifies events after the current date — past occurrences are preserved
- Series spanning DST transitions may show times shifted by 1 hour; this is expected since events are stored in UTC
- The `RecurringEventCreate` type was updated to support `exactOptionalPropertyTypes` with proper `undefined` union types

---

## Events Settings JSON Persistence Issues

### Problem: Event settings changes are lost after saving

**Status (Fixed 2026-03-12):** SQLAlchemy JSON column mutation detection failed because `dict()` (shallow copy) shares nested dict references with SQLAlchemy's committed state. When you modify a nested key in the copy, you also mutate the original, so SQLAlchemy sees old == new and skips the UPDATE.

**Fix:** Changed to `copy.deepcopy()` which creates a fully independent copy. Also added orphan cleanup for event types and categories that were removed from settings but left in the database.

**Verification:** New test suite `test_event_settings.py` with 6 tests covering deep copy consistency, orphan cleanup, and concurrent save scenarios.

**Edge Cases:**

- `flag_modified()` is an alternative to `deepcopy()` but requires remembering to call it after every mutation
- `MutableDict.as_mutable(JSON)` auto-detects top-level key changes but still misses nested mutations
- This same pattern applies to the `Organization.settings` JSON column and any other JSON column with nested values

---

## Custom Event Categories Schema Issues

### Problem: Saving custom event categories returns 422 Unprocessable Entity

**Status (Fixed 2026-03-12):** The Pydantic schema for `custom_event_categories` was expecting an array of strings, but the frontend sends an array of objects with `{id, label, color}` fields.

**Fix:** Updated the Pydantic schema to accept the object format with `id` (string), `label` (string), and `color` (string, optional) fields.

**Edge Case:** Existing custom categories stored as plain strings are automatically migrated to object format on the next save operation.

---

## Form Value Empty String 422 Errors

### Problem: Multiple forms across different modules return 422 errors on optional fields

**Status (Fixed 2026-03-12):** This is the most common recurring bug in the project. React form fields initialize as empty strings (`""`). The nullish coalescing operator (`??`) only filters `null`/`undefined` — it does NOT filter `""`. So `"" ?? undefined === ""`, and the empty string gets sent to the backend where Pydantic validators reject it.

**Fix:** Changed `??` to `||` (logical OR) for optional form field coercion across 14+ files:

- Events: `EventRequestStatusPage`, `EventRequestsTab`, `EventsSettingsTab`
- Scheduling: `OpenShiftsTab`, `PatternsTab`, `ShiftReportsTab`, `MyShiftsTab`
- Inventory: `ImportInventory`
- Prospective Members: `ApplicantDetailDialog`, `ConversionModal`, `CreatePipelinePage`, `PipelineDetailPage`
- Training: `SubmitTrainingPage`, `TrainingRequirementsPage`
- Other: `PublicFormPage`, `ReviewSubmissionsPage`, `WaiverManagementPage`, `MemberProfilePage`, `MyEquipmentPage`

**Rule:** When converting form values to send to the API, always use `||` (logical OR), never `??` (nullish coalescing), to coerce empty strings to `undefined`. See CLAUDE.md Pitfall #1.

---

## Minutes Module Table Name Issues

### Problem: Backend startup fails with "Table 'meeting_action_items' doesn't exist"

**Status (Fixed 2026-03-12):** The SQLAlchemy model expected a different table name than what existed in the database. Alembic migration `20260312_0200_rename_meeting_action_items_table.py` renames the table and recreates indexes.

**Fix:** Run `alembic upgrade head` to apply the table rename migration.

**Edge Cases:**

- Existing deployments with partially applied migrations should run the full migration chain
- The migration handles both table rename and index recreation
- Fresh installs create the table with the correct name from the start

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

## TypeScript Build Error Batch Fix

### Problem: Frontend build fails with 94+ TypeScript errors after update

**Status (Fixed 2026-03-12):** Batch fix resolved:

- Wrong import paths in admin-hours module (`ActiveSessionsTab`, `AllEntriesTab`, `PendingReviewTab`)
- Duplicate CSS class property in `EventRequestStatusPage`
- Unused variables in `Dashboard.tsx`
- `noUncheckedIndexedAccess` violations requiring `?? fallback` patterns
- Missing type annotations on test mock data

ESLint also cleaned to 0 errors, 0 warnings across 59 files.

**Edge Case:** If you have local modifications in affected files, resolve merge conflicts and run `npx tsc --noEmit` to verify.

---

## Prospective Members Event Linking

### Problem: No way to link events to prospective member applicants

**Status (New Feature 2026-03-12):** Coordinators can now link upcoming events (interviews, orientations, meetings) to individual applicants.

**How it works:**

- New `prospect_event_links` table stores the link between applicants and events
- When a pipeline stage of type `meeting` activates for an applicant, the system auto-links the next upcoming matching event
- The ApplicantDetailDialog shows linked events with date, time, type, and status
- Coordinators can manually add/remove event links

**Edge Cases:**

- If no upcoming events match when a meeting stage activates, no link is created — the coordinator is prompted to schedule manually
- Events that are cancelled after linking show a "Cancelled" badge on the applicant's event list
- Multiple applicants can be linked to the same event (e.g., group orientation)
- The "President Interview" preset in StageConfigModal pre-configures a meeting stage with one click

---

## Dues Payment & Waiver Issues

### Problem: "These dues are marked waived and are not owing" when recording a payment

**Cause (Intentional, 2026-08-04):** Payments against `WAIVED` or `EXEMPT` dues
are refused. Previously the payment went through, recomputed the record to
Paid/Partial while leaving the waiver fields populated, and — because the dues
summary derives _Total Waived_ from the status — silently moved the waived
amount into your collection figures with nothing recording it had ever been
waived.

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

### Problem: An earlier payment's method or notes disappeared

**Status (Fixed 2026-08-04):** `payment_method`, `transaction_reference` and
`notes` were assigned from the request on every call, and the endpoint
materializes omitted optional fields as `None` — so a second installment that
did not re-send `notes` blanked the first payment's, with no ledger to recover
them from.

**Fix:** Pull the latest backend and run migrations. Each payment is now its own
row in `dues_payments` and keeps its own detail; the columns on the dues record
project the newest payment. Detail lost before the upgrade is not recoverable —
the backfill can only create one ledger row per already-paid record.

### Problem: After upgrading, a member's balance looks wrong

**Cause:** `amount_paid` is now **derived** from the ledger rather than
accumulated, so an existing paid record with no ledger row behind it would
recompute to zero. Migration `20260802_0001` backfills one row per already-paid
record precisely to prevent this.

**Fix:** Confirm the migration ran (`npm run db:migrate`; it should be reachable
from the single Alembic head) and that `dues_payments` contains a row for each
record with a non-zero `amount_paid`. Do not write `member_dues.amount_paid`
directly — it is overwritten on the next payment.

---

## Complete Fresh Rebuild (Nuclear Option)

If all else fails, rebuild everything from scratch:

```bash
cd /mnt/user/appdata/the-logbook

# Stop and remove all containers
docker-compose down

# Remove containers and cleanup
docker-compose rm -f
docker system prune -f

# Verify .env files are correct
cat .env
cat frontend/.env

# Rebuild and start
docker-compose build --no-cache
docker-compose up -d

# Watch logs for errors
docker-compose logs -f
```

---

---

## Expected Successful State

### Frontend Logs

```
/docker-entrypoint.sh: Configuration complete; ready for start up
```

### Backend Logs

```
INFO:     Started server process
INFO:     Application startup complete.
INFO:     Uvicorn running on http://0.0.0.0:3001
```

### Browser

- Welcome page with animated logo loads
- No errors in console (F12)
- Click "Begin Setup" to start onboarding

### API

- `http://YOUR-IP:7881/docs` → FastAPI documentation, only when `ENABLE_DOCS=true` (off by default; see `unraid/QUICK-START.md`)
- `http://YOUR-IP:7881/health` → Health status JSON: `healthy`, `degraded` (HTTP 200) or `unhealthy` (HTTP 503)

---

---

## Quick Diagnostic Checklist

### Security Configuration

- [ ] `SECRET_KEY` is set (min 32 characters, does not contain `INSECURE_DEFAULT`)
- [ ] `ENCRYPTION_KEY` is set (64 hex characters, does not contain `INSECURE_DEFAULT`)
- [ ] `ENCRYPTION_SALT` is set (32 hex characters, unique per installation)
- [ ] `DB_PASSWORD` is not `change_me_in_production`
- [ ] `REDIS_PASSWORD` is set (required in production)

> **Note**: The onboarding security check uses substring matching — any key containing `"INSECURE_DEFAULT"` is flagged as critical. The factory defaults (`INSECURE_DEFAULT_KEY_CHANGE_IN_PRODUCTION` for SECRET_KEY, `INSECURE_DEFAULT_KEY_CHANGE_ME` for ENCRYPTION_KEY) will both be caught. This matches the validation in `backend/app/core/config.py`.

### Secret Handling

- [ ] `.env` files are in `.gitignore` (never committed to version control)
- [ ] No passwords logged in application output (temporary passwords are never logged)
- [ ] Health endpoint does not expose raw error strings (shows only "error" status)
- [ ] API error responses do not leak internal exception details
- [ ] Frontend console logging restricted in production mode
- [ ] Authentication failure logs do not reveal whether username exists or password was wrong

### Application Configuration

- [ ] Frontend `.env` exists with correct `VITE_API_URL`
- [ ] Backend `.env` has `ALLOWED_ORIGINS` with frontend URL
- [ ] Root `.env` has correct `FRONTEND_PORT` and `BACKEND_PORT`
- [ ] Using correct docker-compose file (Unraid vs dev)
- [ ] Frontend rebuilt after env changes
- [ ] All containers running: `docker-compose ps`
- [ ] Backend accessible: `curl http://YOUR-IP:7881/health`
- [ ] Frontend accessible: `curl -I http://YOUR-IP:7880`
- [ ] No JavaScript errors in browser console
- [ ] Port mapping correct (`:80` not `:3000` for frontend)

---

---

## Quick Commands Cheatsheet

### Container Management

```bash
# View all containers
docker-compose ps

# Restart all services
docker-compose restart

# Restart specific service
docker-compose restart backend

# View logs (follow mode)
docker-compose logs -f

# View logs for specific service
docker-compose logs -f backend --tail 100

# Enter container shell
docker exec -it intranet-backend /bin/bash
docker exec -it intranet-mysql /bin/bash
```

### Database Commands

```bash
# Connect to MySQL
docker exec -it intranet-mysql mysql -u root -p the_logbook

# Run Alembic migrations
docker exec intranet-backend alembic upgrade head

# Check migration status
docker exec intranet-backend alembic current

# View migration history
docker exec intranet-backend alembic history
```

### Health Checks

```bash
# Backend health
curl http://localhost:7881/health

# Frontend health
curl -I http://localhost:7880

# Redis health
docker exec intranet-redis redis-cli -a PASSWORD --no-auth-warning ping

# MySQL health
docker exec intranet-mysql mysqladmin -u root -p ping
```

### Debugging

```bash
# Check container resource usage
docker stats

# View container details
docker inspect intranet-backend

# Check network connectivity
docker network inspect logbook-internal

# Test internal connectivity
docker exec intranet-backend ping -c 3 mysql
docker exec intranet-frontend wget -qO- http://backend:3001/health
```

### Cleanup Commands

```bash
# Remove stopped containers
docker container prune

# Remove unused images
docker image prune

# Remove unused volumes (CAUTION: may delete data)
docker volume prune

# Full cleanup (CAUTION)
docker system prune -a
```

### Log Analysis

```bash
# Search for errors in backend logs
docker logs intranet-backend 2>&1 | grep -i "error\|exception"

# Search for specific user activity
docker logs intranet-backend 2>&1 | grep "user@example.com"

# Export logs to file
docker logs intranet-backend > backend_logs_$(date +%Y%m%d).txt 2>&1

# Monitor logs in real-time with filtering
docker logs -f intranet-backend 2>&1 | grep --line-buffered "ERROR"
```

---

---

## Equipment Checks & Shift Reports (2026-04-04 → 2026-04-09)

### Problem: A checklist opens with no items and no explanation

**Status (Fixed):** Templates with no items produced an empty form with no user feedback. The form now says so instead of rendering blank.

### Problem: Duplicate checks for the same shift and apparatus

**Status (Fixed):** A composite unique constraint now prevents them. Pass/fail computation was also corrected for templates mixing check types.

### Problem: Submitting a shift report fails for a trainee with an assignment but no attendance

**Status (Fixed):** The report path assumed an attendance row existed for every assignment.

**Edge Case:** A report linked to a shift validates that its `shift_date` matches the shift's. Checks not tied to a shift are supported — `shift_id` is nullable, which is what makes an ad-hoc checklist possible.

---

---

## Training Program 500s (2026-04-04)

### Problem: Enrollment lookups return 500

**Status (Fixed):** An incorrect field name in the enrollment lookup, and a missing `started_at` column that the training program service already referenced.

**Edge Case:** `NotificationLog` used `metadata` as a model attribute, which SQLAlchemy's declarative base reserves; it was renamed. Any new model hitting the same error needs a different attribute name.

---

---

## Salesforce Sync (2026-04-10 → 2026-04-12)

### Problem: Changes made in Salesforce do not appear in The Logbook (or the reverse)

**Status (Configuration):** `sync_direction` on the integration governs it — `push` (the default: Logbook → Salesforce only), `pull`, or `both`. Inbound changes are written only when it is `pull` or `both`. Set it on the Integrations page before the first run.

**Edge Case:** There is **no conflict-resolution setting**. The 2026-04-12 changelog entry described configurable "Salesforce wins / Logbook wins / newest wins" strategies; no such option exists in `salesforce_sync_service.py` or the Integrations page — the direction is the only control. A record edited on both sides between syncs is resolved by whichever side the direction lets write last.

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

---

## Cloudflare Email Platform (2026-04-26)

### Problem: Cloudflare email sending is not available or fails to test

**Status (Configuration):** Set `CLOUDFLARE_EMAIL_ENABLED`, `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN`. The connection test validates the token against Cloudflare's `/user/tokens/verify`, so a failing test is usually a token scope problem rather than a sending problem.

**Edge Case:** The account id is validated against `[a-f0-9]{32}` before being interpolated into the URL (SSRF guard) — a malformed id is rejected before any request is made. SPF, DKIM and DMARC are handled by Cloudflare when the domain is managed there.

---

---

## Offline Queue & Pending Sync (2026-05-01 → 2026-05-02)

### Problem: An RSVP or training submission made offline seems to vanish

**Status (Expected Behavior):** Submissions made without connectivity are queued in IndexedDB and flushed when it returns. The top navigation shows an offline / pending-sync pill counting what is waiting.

**Edge Case:** The dashboard "Upcoming Events" stat counts only the next 30 days, which is why a distant event does not appear in it.

---

---

## Training Attachments & Exports (2026-05-24 → 2026-05-25)

### Problem: A training attachment is rejected

**Status (Configuration):** Maximum 25 MB, and the true MIME type is detected from the file's magic bytes rather than its extension. Allowed: PDF, JPEG, PNG, GIF, WEBP, HEIC (kept as a JPEG), DOC and DOCX (`RECORD_ATTACHMENT_RULES` in `endpoints/training_enhancements.py`). A renamed file is still rejected on its real type.

### Problem: A training session cannot be finalized

**Status (Configuration):** `require_completion_confirmation` gates finalize. It defaults to `false`; when a department turns it on, every attendee must confirm before the session can close.

**Edge Case:** Finalizing used to create a second check-in record; it now promotes the existing one. Unknown CSV report types return an explicit 400 rather than an empty file.

---

---

## Prospect Documents & the Coordinator Role Rename (2026-05-28)

### Problem: A prospect document upload is rejected

**Status (Configuration):** The limit is 50 MB and the MIME type is validated from magic bytes. Files are stored per organization at `/app/uploads/prospect-documents/{organization_id}/{prospect_id}/`.

### Problem: The `membership_committee_chair` role cannot be found

**Status (Renamed):** It is now `membership_coordinator`, with the same `prospective_members.manage` permission. References in permissions, seeds and the frontend were updated together.

---

---

## OAuth Sign-In Failures (2026-05-29)

### Problem: Sign in with Google or Microsoft returns to `/login?error=…`

**Status (By Design — read the code):** Each failure mode has a distinct code. `invalid_state` is a CSRF state mismatch between cookie and query (usually a cookie blocked or a stale tab). `token_exchange_failed` is a network or non-200 from the IdP. `invalid_id_token` is a signature, audience or expiry failure. `invalid_tenant` is a Microsoft token from another tenant — the flow is single-tenant locked. `unverified_email` is a Google account with `email_verified=false`. `domain_not_allowed` means the email's domain is outside `GOOGLE_ALLOWED_DOMAINS` / `AZURE_AD_ALLOWED_DOMAINS`.

**Edge Case:** Both flows are **link-existing only** — they never create an account. A member whose email matches no user cannot sign in this way, by design. Successful sign-ins log an `oauth_login` audit event with the provider.

---

---

## Compliance Evaluation Period (2026-05-29)

### Problem: Compliance percentages do not match a hand count

**Status (Configuration):** `include_current_month` decides whether the in-progress month counts. It is set per organization on the Compliance Requirements thresholds tab and can be overridden per requirement (`NULL` inherits the org default). Excluding the current month evaluates as of the last day of the previous one.

**Edge Case:** Certificate "expiring soon" lookahead deliberately always uses the real current date, not the resolved as-of date — an expiry warning must not be suppressed by an evaluation-period setting.

---

---

## Login Blocked Until Configured (2026-06-25)

### Problem: `/login` redirects to onboarding

**Status (Expected Behavior):** The login page calls `GET /api/v1/onboarding/status` on mount and redirects to `/onboarding` when `needs_onboarding` is true — an unconfigured install has no accounts to sign into. A spinner shows while the check is in flight so the form never flashes first.

**Edge Case:** If the status check itself fails, the page falls back to rendering the sign-in form rather than trapping the user.

---

---

## Forced Password Change Rejected as "Changed Recently" (2026-06-25)

### Problem: A new user cannot complete their required first password change

**Status (Fixed):** A user created by an admin carries `must_change_password` together with a fresh `password_changed_at`, and the HIPAA minimum-password-age check (`HIPAA_MINIMUM_PASSWORD_AGE_DAYS`, default 1) rejected their _required_ change — trapping them until an admin reset. The minimum-age check is now skipped when `must_change_password` is set; voluntary changes still enforce it.

---

---

## Inventory Impact Planner (2026-06-22 → 2026-06-23)

### Problem: Members are missing from a planner analysis, or carry full demand

**Status (Expected Behavior):** A member with no size on file cannot be matched to a size and carries their full demand into the shortfall. Use **Request sizes** to notify them; they set it from self-service preferences.

### Problem: A bulk issue skips members

**Status (Expected Behavior):** With `allowance_aware` on, members at or over their per-category `issuance_allowances` cap are flagged before the issue and reported as skips with reasons. A role-specific allowance beats the org-wide one.

**Edge Case:** Sizes match on a normalized key (alpha aliases like `3XL`↔`XXXL` are canonicalized, boot-width and parenthetical notes dropped). Contact details in the planner honor the org's `contact_info_visibility` settings, so a plan may show fewer columns than the operator expects.

---

---

## Training Pipelines: Self-Service Limits & Alerts (2026-07-14 → 2026-07-16)

### Problem: A member cannot mark their own requirement complete

**Status (Intentional):** Members may still self-_report_ training, but completing or verifying a requirement is an officer action, and a training officer can no longer approve their own self-reported training. Both are separation-of-duties guards, not bugs.

### Problem: Struggling-member and deadline alerts never arrived

**Status (Fixed):** They were generated and not delivered. Also fixed: withdrawn or failed enrollments were being auto-resurrected by the enrollment path, and future-dated submissions are now rejected.

**Edge Case:** Concurrent enrollment is a soft advisory rather than a hard filter — a member already enrolled elsewhere can still be enrolled deliberately.

---

---

## Shift Finalize Gates (2026-07-16)

### Problem: A shift cannot be finalized

**Status (Configuration):** A department can require end-of-shift equipment checks before finalizing. Understaffed shifts are flagged at finalize rather than blocked, so running short is recorded rather than hidden.

### Problem: A finalized shift needs correcting

**Fix:** Use **Reopen / unfinalize** — permissioned and audit-logged — rather than deleting. Shifts also have a lifecycle status, so cancelling is distinct from deleting.

**Edge Case:** `restrict_checkin_to_assigned` limits check-in to assigned members. The officer named on a shift can manage it without department-wide scheduling permission. Members subscribe to their own shifts via a personal ICS calendar feed.

---

---

## Messaging Escalation & Acknowledgment (2026-07-17)

### Problem: A member did not receive the text for an urgent message

**Status (Configuration):** Members opt out per channel via the **Urgent Text Messages** toggle, and escalation is throttled per department to protect the email/SMS budget. From 2026-08-05, SMS is additionally gated on recorded TCPA consent — never asked counts as refused.

**Edge Case:** Email is the channel of record and is unconditional: every department message is emailed regardless of urgency or the `email_notifications` preference, which is what makes consent-gated SMS safe. An acknowledgment-required message stays pending until acknowledged; the per-recipient breakdown is on the admin message list.

---

---

## Field Encryption Upgrade (2026-07-21 → 2026-08-01)

### Problem: Which encryption format is my data in?

**Status (Migrated in place):** Sensitive fields moved from Fernet to AES-256-GCM, then to PBKDF2 at 600,000 iterations. New values carry a `$gcm2$` marker; `$gcm1$` and legacy Fernet values stay readable, and the key-rotation tooling rewrites them onto the current factor.

**Edge Case:** Keep `ENCRYPTION_KEY` and `ENCRYPTION_SALT` with your backups — a backup without its era's keys cannot decrypt encrypted fields. See `docs/AES256_GCM_BACKFILL_RUNBOOK.md` and `docs/KEY_ROTATION.md`.

---

---

## Shared-Device Data Leaks (2026-07-21 → 2026-07-27)

### Problem: A member sees another member's data on a station computer

**Status (Fixed):** PII and roster responses are excluded from the in-memory client cache, so cached data no longer survives a user switch on a shared device. Separately, the inventory WebSocket now authenticates through the full session store — it previously kept streaming org events to a logged-out or password-changed session until the token expired.

**Edge Case:** Offline drafts and queues are a different store with their own history — see **Offline Queues Across Tabs (2026-08-01)** below.

---

---

## Production Posture & Compose Overrides (2026-07-27)

### Problem: Production boots in development mode

**Status (Fixed):** The base `docker-compose.yml` is a development configuration and it **hardcoded** `ENVIRONMENT: development`, silently overriding `.env` — so every documented `docker compose up -d` skipped the startup security gate (API docs public, HTTPS not enforced, auth-cookie `Secure` off, DB/Redis plaintext, `/health/detailed` exposed).

**Fix:** The base file now honors `.env` (`${ENVIRONMENT:-development}`), and production layers the override:

```bash
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d
```

Pin `COMPOSE_FILE=docker-compose.yml:docker-compose.prod.yml` in `.env` so bare `docker compose` management commands stay hardened. `install.sh` does this automatically.

**Edge Case:** In production/staging the app **refuses to start** if secrets are missing or weak, if `DEBUG` or API docs are on, or if HTTPS is not enforced. That refusal is the gate working, not a failure to configure.

---

---

## Host Header & Reverse-Proxy Trust (2026-07-27)

### Problem: Requests are rejected with HTTP 400 after adding a proxy or hostname

**Status (Expected Behavior):** `TrustedHostMiddleware` rejects a `Host` header outside `TRUSTED_HOSTS`. Add the hostname members actually use. Emailed ballot links are built from `settings.FRONTEND_URL` rather than the request host, because a spoofed `Host` could otherwise mail live voting tokens pointing at another domain.

### Problem: Every client shows the same IP; geo-blocking does nothing

**Status (Fixed):** With the empty `TRUSTED_PROXY_IPS` default, every request appeared to come from the proxy's container IP — geo-blocking silently no-opped and all clients shared one rate-limit bucket, which is a global login DoS. `TRUSTED_PROXY_IPS` accepts CIDR ranges and the production override defaults it to the private Docker ranges.

**Edge Case:** Set it only when a proxy is actually in front of the app. If the backend port is published directly, the connecting peer _is_ the client, and trusting forwarded headers would let clients spoof `X-Forwarded-For`. A further 39 call sites still reading the raw peer address were corrected 2026-08-05; rows written before then still hold proxy addresses.

---

---

## DB / Redis TLS Verification (2026-07-27 → 2026-08-01)

### Problem: Startup is blocked complaining about unverified TLS

<!-- video: 03-admin-22-preflight.mp4 -->
<!-- /video -->

**Status (Intentional):** `DB_SSL` / `REDIS_SSL` without a CA (`DB_SSL_CA` / `REDIS_SSL_CA`) encrypts but never authenticates the peer — worse than honest plaintext, because it is indistinguishable from a correct setup. It warned from 2026-07-27 and **blocks startup in production and staging** from 2026-08-01.

**Fix:** Set the CA path. `SECURITY_ALLOW_UNVERIFIED_TLS=true` waives the block and logs the acceptance on every boot.

---

---

## MODULE\_\*\_ENABLED Flags Do Nothing (2026-07-27)

### Problem: Setting `MODULE_TRAINING_ENABLED` (or similar) has no effect

**Status (Removed):** The backend never read them, so they only misled operators. They are gone from the composes, installers, the Unraid template and the docs.

**Fix:** Module availability is per organization, at runtime, under Organization Settings → Modules (`enabled_modules`).

---

---

## Elections: Eligibility, Test Ballots & Runoffs (2026-07-28 → 2026-07-29)

### Problem: A member cannot vote, or an election shows fewer eligible voters than expected

**Status (Fixed):** Eligibility is now actually enforced at `cast_vote` rather than computed and ignored, so the eligible roster and who can vote finally agree. Candidate edits and deletes are org-scoped.

**Edge Case:** Test ballots let you rehearse without polluting results; a runoff is created automatically when nobody wins outright; per-department feature toggles control the nomination phase and paper-ballot entry. The elections deep-dive (YouTube script 12 and its shorts pack) covers the debugging path in order.

---

---

## FastAPI / Starlette Upgrade (2026-07-30)

### Problem: A pinned dependency conflicts on install after pulling

**Status (Expected):** The stack moved to fastapi 0.141.1 + starlette 1.3.1 (the security-fix line), with PyJWT, cryptography, pydantic-settings, pypdf, email-validator, schemathesis and pytest pinned to match. Install from `backend/requirements.txt` rather than upgrading individual packages.

**Edge Case:** `pip-audit -r requirements.txt` runs **blocking** in CI with documented ignores; a new advisory fails the build rather than being noticed later.

---

---

## Audit Log Retention, Archival & Shipping (2026-07-30 → 2026-07-31)

### Problem: Audit rows are disappearing, or the table is growing without bound

**Status (Configuration):** `HIPAA_AUDIT_RETENTION_DAYS` (7 years) was declared but never applied; a weekly job now exports expired rows to gzipped JSONL under `AUDIT_ARCHIVE_DIR` **before** purging them. Purges are checkpoint-aligned, refuse to run on a chain that fails verification, and record a keyed HMAC attestation of the boundary so the surviving chain still verifies.

### Problem: Audit rows should survive loss of the host

**Fix:** Set `AUDIT_SHIP_WEBHOOK_URL`. The `audit_log_ship` task POSTs new rows as HMAC-signed NDJSON every 30 minutes, advancing a durable watermark only on acknowledgment. It is a no-op unless configured.

**Edge Case:** `audit_logs.organization_id` was added 2026-07-30 (migration `20260801_0009`, backfilled from `user_id`, hash-bound from version 3). Queries that previously filtered through the user relationship now filter the column directly.

---

---

## Privacy Rights: Export, Consent & Anonymization (2026-07-31)

### Problem: A member asks for everything the system holds about them

**Fix:** Settings → Security → **Download my data** (`GET /users/me/data-export`). Self-scoped, audited, rate-limited to 3/hour. Credentials, MFA secrets and tokens are never exported; audit history is summarized rather than dumped.

### Problem: A departed member asks to be erased

**Fix:** On the member's profile, **Anonymize member** under **Status** (Dropped or Archived members only, `members.manage`; added 2026-09-25), or `POST /users/{id}/anonymize`. It scrubs names, contacts, address, DOB, photo, emergency contacts, credentials and MFA material, and the applicant-era prospect record — while keeping operational history (training completions, attendance, dues) as the department's record. `users.anonymized_at` records the event.

**Edge Case:** Audit logs and election records are deliberately untouched — rewriting them would be tampering. Documents and meeting minutes are excluded from automatic retention deletion for the same reason: destroying official records stays a human decision.

---

---

## Assorted July Fixes (2026-07-21 → 2026-07-31)

### Problem: SSO client secrets are blanked after saving organization settings

**Status (Fixed):** A full-settings round trip persisted the redacted placeholder (`••••••••`) over the real secret, because the preservation loop omitted the `auth` section.

### Problem: Inventory item history returns an error

**Status (Fixed):** Items with pool issuances hit a null-handling bug in the history query.

### Problem: Two members are issued the same membership number

**Status (Fixed):** Generation is now collision-safe under concurrency — the org row is locked `FOR UPDATE` before the counter is read and incremented, and the retry loop is capped.

### Problem: Deleting a document or folder leaves the file on disk

**Status (Fixed):** Both paths now remove the backing files. A folder delete walks the subtree first.

**Edge Case:** Also in this window — a facilities maintenance record without a type returns a clean validation error instead of a 500; leave-of-absence edits validate that the start precedes the end; and changing your own email resets `email_verified`, so the new address must be verified again.

---

---

## Offline Queues Across Tabs (2026-08-01)

### Problem: Equipment-check queueing stops working on one browser profile

**Status (Fixed):** Two modules opened the same IndexedDB database (`logbook-offline`) at different versions — 1 and 2. IndexedDB rejects an open below the stored version, so the first queued shift report permanently broke equipment-check queueing on that profile. Name, version and upgrade path now live in one shared module.

### Problem: Logout hangs on a station computer

**Status (Fixed):** An IndexedDB open fires `blocked` — and neither `success` nor `error` — when another tab holds the database during an upgrade, so the promise never settled. Logout awaits the shared-device purge, so this could strand a member signed in. Opens now reject on `blocked` and on timeout, and set `onversionchange` so an open tab stops blocking others.

**Edge Case:** Queued shift reports — the densest PII of any offline store — were never purged at logout, and now are.

---

---

## Approvals Require a Second Person (2026-08-01)

### Problem: An officer cannot approve their own request

**Status (Intentional — ISO/IEC 27001 A.5.3):** A treasurer could raise a check request and approve it; an instructor could examine themselves and record a pass that satisfied a certification; an officer could approve their own administrative hours. All three now require a second person.

**Edge Case:** Practice skills tests stay self-serve, and rejection is never blocked — withdrawing your own request is not a conflict of interest.

---

---

## Last Administrator Lockout (2026-08-01)

### Problem: A change to an administrator's role or status is refused

**Status (Intentional):** Nothing counted how many administrators an organization had left, so a sole administrator could lock out a whole department in one request — set their own status to `inactive` and authentication rejects them on the next call, with recovery requiring direct database access. The guard covers role assignment and removal, member delete, status change, archive, and position edit or delete.

---

---

## Frontend Env Vars That Do Nothing (2026-08-01)

### Problem: `VITE_ENABLE_PWA=false` still ships the service worker

**Status (Removed):** `VITE_WS_URL`, `VITE_ENV`, `VITE_ENABLE_PWA` and `VITE_ENABLE_ANALYTICS` were declared and documented but read by no code. Two were actively misleading — the inventory socket derives its URL from the page origin (which is what makes it work behind a reverse proxy), and the PWA plugin registers unconditionally, so the service worker whose `NetworkOnly` rule for `/api/` is part of the HIPAA caching posture shipped regardless.

**Edge Case:** Reintroduce one only alongside code that reads it.

---

---

## Room Kiosk Time & Check-In Window (2026-08-05)

### Problem: A wall-mounted kiosk shows times hours off

**Status (Fixed):** The kiosk page is deliberately public — a wall tablet holds no session — so the timezone hook had no user profile to read and fell through to the device's zone. A display left on its factory default (commonly UTC) showed event times shifted by hours. The display response now carries the organization's timezone, with the browser zone only as a fallback.

**Edge Case:** `GET /locations/{id}/display` also reported a fixed "one hour before" check-in window when the real window is per-event configurable.

---

---

## Migration Chain Has Two Heads (2026-08-05)

### Problem: `npm run db:migrate` / `alembic upgrade head` fails on every deployment

**Status (Fixed):** Two branches merged the same day each claimed revision `20260805_0010` off the same parent. Alembic cannot resolve a duplicate id, so the upgrade failed everywhere. The second was renumbered to `20260805_0011` and sequenced after the first.

**Edge Case:** This is the same collision shape as the 2026-08-07 duplicate ids. The migration-chain guard now asserts a single head, which catches a fork that duplicate-id, dangling-parent and multiple-root checks all pass.

---

---

## Member PII Visibility (2026-08-04)

### Problem: A member's date of birth and emergency contacts are missing from their profile

**Status (Intentional):** Both are restricted to `members.manage` holders and to the member themselves. The profile hides the emergency-contacts section entirely rather than rendering it empty, because an empty section reads as "none on file".

**Edge Case:** No organization setting can publish them — the contact-visibility toggles cover email, phone and mobile only. Leadership viewing another member's record writes `restricted_pii_disclosed` on the `user_viewed` audit event.

---

---

## Member Delete & Role Save Failures (2026-08-07)

### Problem: Saving a member's roles silently removes their positions

**Status (Fixed):** The endpoint ran a hand-written `DELETE` over every assignment and then reassigned the collection, so the ORM diffed against a stale collection and never re-inserted positions present in both sets. The raw deletes are gone.

### Problem: Permanently deleting a member returns a server error, or is refused with a 409

**Status (Fixed / Intentional):** The 500 was the same stale-collection pattern in the continuity guard. The `409` is deliberate: 12 NOT NULL attribution columns (budgets, purchase requests, expense reports, IP exceptions) cannot be cleared without falsifying who filed the record. The response names them and points at deactivate + anonymize, which strips personal information while leaving those records owned. The admin page used to discard that explanation and show a generic failure.

**Edge Case:** The 62 nullable attribution columns are cleared automatically. Both lists are derived from the schema at delete time, so tables added later are covered.

---

---

## 422 Errors Reading "Invalid value" (2026-08-07)

### Problem: A failed save reports "Invalid value" for every field, naming none of them

**Status (Fixed):** The server rewrites Pydantic's `{loc, msg, type}` entries into `{field, message}`, but the shared error handler read only the Pydantic spelling and fell back to a literal string. A member import reported 50 rows of "Invalid value. Invalid value". Both spellings are now accepted.

**Edge Case:** This affected **every** 422 in the application, not just imports. The onboarding module carried its own copy of the assumption and was fixed alongside it.

---

---

## Web Push Notifications (2026-08-07)

<!-- video: 03-admin-21-push-sentry.mp4 -->
<!-- /video -->

### Problem: No push notifications arrive with the app closed

**Status (Configuration):** Push is **off by default**. Set `PUSH_ENABLED=true` plus `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT`, and install `pywebpush` — it is imported behind a guard so deployments that do not want push need not install it. Unconfigured, the service reports itself so and the UI hides the toggle.

**Edge Case:** On iOS the push API exists only once the PWA is installed to the home screen (16.4+), so Safari browsing correctly shows no toggle. Subscriptions are per device, and rows are pruned only when the push service answers 404/410 — the sole signal that an app was uninstalled or its site data cleared.

### Problem: Push is configured, subscriptions succeed, and nothing is ever delivered _(2026-08-08)_

**Status (Fixed — regenerate your keypair):** The VAPID keygen command in the docs **did not run at all**. All three copies called `Vapid01.public_key_urlsafe_base64()` / `private_key_urlsafe_base64()`, which do not exist. Anyone who worked around it by hand had a good chance of producing keys in the wrong encoding, and the two encodings are **not interchangeable**:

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

---

## Public Pages Unreadable in Dark Mode (2026-08-08)

### Problem: The public form, ballot voting or application-status page renders white-on-white

**Status (Fixed):** The dark-mode surface tokens are **translucent white** (`--surface-bg` is white/10, `--surface-secondary` is white/5) by design — they composite over `AppLayout`'s gradient. Public routes sit **outside** `AppLayout`, so those tokens composited over the browser's bare white canvas: a white page with white-on-white labels and slate-800 inputs. The themed gradient now sits on the **root element (`html`)** so no route can render over the browser's default canvas, and `/f/:slug`, ballot voting and `/application-status/:token` use the same gradient utility as `LoginPage`.

> **Updated 2026-08-15 — the canvas moved from `body` to `html`.** The first fix
> painted `body`, which left one strip unpainted: `scrollbar-gutter: stable`
> reserves its gutter on `html`, **outside the body box**, so in dark mode a
> bright seam ran down the right edge of every page. The root owns the canvas
> because the root owns the gutter, and `scrollbar-gutter` now folds into the same
> rule. Painting the gutter a flat fallback colour was the alternative and was
> rejected — it trades the seam for a different seam beside the gradient.

**Edge Case:** `overscroll-behavior: none` deliberately stayed on `body` — iOS bounce suppression is a body concern, not a canvas one. **Any new public route must use the gradient utility, not `bg-theme-surface-secondary`** — the token is correct only inside `AppLayout`.

> **Follow-up, 2026-08-16 — moving the canvas broke two things, both since fixed.** CSS propagates a `body` background to the window **only** while the root's `background-image` is `none` and its `background-color` is `transparent`. Once `html` is painted, nothing on `body` propagates, and two things were relying on that:
>
> 1. **Six in-app print routes lost their screen backdrop.** Each injected `@media screen { body { background: #f3f4f6 } }` for a grey "desk" behind a white sheet, which then painted the body box alone while the app gradient framed it. They now render `components/print/PrintPageStyles`, which marks the root so the `html.print-preview` rule in `index.css` supplies the desk. (`InventoryBarcodePrintPage` / `LabelPrintPage` were never affected — they `document.write` into a fresh iframe, so the app stylesheet never reaches them.)
> 2. **The `@media print` reset missed `html` in light mode.** It reset `body, main, .dark`; because `ThemeContext` puts `dark` on `document.documentElement`, dark mode was covered _by accident_ and light mode was not, so printing with "Background graphics" enabled could put the gradient behind a scorecard, label or QR sign. `html` is now named explicitly.
>
> **Debugging note:** if a print route shows the app gradient again, first check that `PrintPageStyles` is mounted — it adds `print-preview` to `<html>` — before looking anywhere else. `PrintPageStyles.test.tsx` guards all three invariants: canvas on the root, the print-preview override on the root, and `html` in the print reset.

---

---

## Touch Targets and Minimum Text Size (2026-08-08)

### Problem: A control is too small to tap, or text is too small to read, on a phone

**Status (Fixed — both budgets are now zero on every route):** Undersized tap targets went 212 → 78 → **0**, and sub-12px text went to **0**, so `src/e2e/mobile-presentation.spec.ts` enforces them as hard rules rather than budgets. Almost all of the tap-target backlog came from five shared utilities rather than per-page markup: `form-input` / `form-input-sm` (rendering ~41px for an input and ~37px for a select), `form-checkbox`, the `btn-*` family, `btn-icon-sm`, and the header logo and skip-to-main links.

**Implementation notes for anyone editing `styles/index.css`:**

- Every rule sits inside a `max-width: 767px` query — **desktop density is deliberately untouched.**
- The button rules switch to `inline-flex` inside that query: a bare `min-height` leaves the label at the top of the taller box for anchors styled as buttons.
- `form-checkbox` keeps its 16px box so layouts do not move; the hit area grows via outline-style padding with a matching negative margin and `background-clip: content-box`.
- The 12px floor is applied centrally by overriding `text-[10px]` and `text-[11px]` below `md`, **unlayered** (like the `dvh` rules) so it beats `@layer utilities` without `!important` — rather than editing 186 call sites.

**Edge Case:** `text-[9px]` and below are **deliberately exempt**: chart axis labels, day cells in the pattern builder's month grid, and the simulated barcode on the label-print preview are dense fixed-size layouts where 12px would break the grid rather than help anyone read it. The exemption is documented at both the CSS rule and the spec — do not "fix" them.

---

---

## Pages Crashing to the Error Boundary (2026-08-07)

### Problem: A page shows the error screen instead of rendering empty

**Status (Fixed):** `api.get<T[]>` asserts the wire format without checking it, and ~190 service methods handed that straight to callers that spread or `.map` it — so one unexpected body took the whole page down. 166 methods across 20 files now verify the array they promise, with envelope reads guarded at the four consumers the service-level guard cannot reach.

**Edge Case:** The usual cause of an unexpected body is a captive portal or carrier interception page answering 200 with HTML — which is why this shows up on station Wi-Fi and on phones more than on desktops. `src/e2e/mobile-presentation.spec.ts` opens the authenticated routes at 390px.

---

---

## Frontend Container Unhealthy (2026-08-07)

### Problem: The frontend reports unhealthy while nginx is serving fine

**Status (Fixed):** nginx binds IPv4 only (`listen 80;`), the container resolves `localhost` to both families, and musl returns the IPv6 address first — so the healthcheck was refused. The image's `HEALTHCHECK` and the container test now name `127.0.0.1` literally.

**Edge Case:** This affected production, not just CI. Pull the latest code and rebuild the frontend image.

---

---

## Frontend Build Pulls Unpinned Dependencies (2026-08-07)

### Problem: Production ships dependency versions no test ever ran against

**Status (Fixed):** The image copied only `frontend/package.json` and re-resolved 604 packages from the registry on every build. The build context is now the **repository root** (`docker build -f frontend/Dockerfile .`) so the single root `package-lock.json` is in reach, and the install is `npm ci`.

**Edge Case:** Update any script or compose override that still names `./frontend` as the build context — see the next entry.

---

---

## Alembic Duplicate Revision IDs (2026-08-07)

### Problem: The backend crashes on startup and migrations cannot resolve

**Status (Fixed):** Two same-day pull requests merged without being rebased onto each other produced duplicate revision ids (`20260807_0001`, `20260807_0002`). A revision id is what Alembic writes to the version table, so a duplicate leaves the graph unresolvable rather than merely forked — the revision map cannot be built at all, which breaks deploys from `main`, not just tests.

**Edge Case:** The migration-chain guard now asserts a single head. It already caught duplicate ids, dangling parents and multiple roots, but a fork passes all three while still leaving `upgrade head` ambiguous.

**Recurred 2026-08-10 — the third time.** `main` landed `20260810_0003`/`_0004` for email templates while an inventory branch, open at the same time, had numbered its own four migrations from the same `20260810_0002` parent. The branch's migrations were renumbered to `_0005`–`_0008` before merging.

**Recurred 2026-08-11 — the fourth time, and the first to reach `main` itself.** Two pull requests merged within minutes of each other, each adding a migration numbered `20260811_0001` off the same `20260810_0008` parent: `add_optional_equipment_kit_items` and `add_skill_test_return_trail`. Unlike the previous three this was not caught on a branch before merging — it landed on `main`, so every branch that merged `main` afterwards inherited a red build and `alembic upgrade head` was unrunnable for a fresh install. Repaired by keeping the earlier-created file as `20260811_0001` and renumbering the other to **`20260811_0002`** with `down_revision = "20260811_0001"`, relinearizing the chain to a single head. The two migrations touch different tables (`equipment_kit_items` and `skill_tests`), so the order chosen between them is arbitrary and safe.

Worth internalising, because the shape is identical every time: **two revision ids with two files each is not a merge conflict git can see.** Both branches add files git happily keeps, and the collision only surfaces when Alembic tries to build the revision map — at backend startup, not at review. The guard catches it in CI; the habit that avoids it is running `alembic heads` **after merging main into your branch**, not just before writing the migration. A head documented in `docs/ALEMBIC_MIGRATIONS.md` is correct as of the day it was written and is not a substitute for asking.

---

---

## Push Subscriptions Table Collation (2026-08-07)

### Problem: A fresh install fails creating the push-subscriptions table

**Status (Fixed):** The migration named a character set without a collation, so the table took the server's default collation rather than the database's — and a foreign key requires both sides to agree on collation as well as type.

**Edge Case:** Only affects fresh installs; existing databases already had the table.

---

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

---

## Equipment Check Submission Fails (2026-08-08)

### Problem: Submitting a shift equipment check fails for any shift with an apparatus assigned

**Status (Known Issue — open):** `shifts.apparatus_id` is an unconstrained string carrying a scheduling apparatus id, while the equipment-check table's column is a real foreign key to the apparatus table, and the create path copies one into the other. Every route to a fix means picking a side in a two-apparatus-tables inconsistency, so it is reported rather than guessed at. See `docs/KNOWN_LIMITATIONS.md`.

**Workaround:** Submit checks against shifts with no apparatus assigned.

---

---

## Development Environment: Tests, Hooks & Node Version (2026-08-08)

### Problem: Backend tests fail on a clean checkout with unexplained data

**Status (Fixed):** The suite ran against the developer's own working database, since that is what `.env` points at. The per-test transaction is rolled back so nothing is written, but tests still _read_ it and several assert on an empty slate — 37 of 46 apparent "pre-existing failures" were this. `pytest` now points at `intranet_test` and creates it if absent; CI can still name the database by exporting `DB_NAME`.

### Problem: The pre-commit hook never runs

**Status (Fixed):** There was no `prepare` script, so the hooks path was never set — which is how a lint violation reached `main`. Run `npm install` to install the hook. It delegates to the declared lint-staged config and runs ESLint from `frontend/`, where the flat config lives.

### Problem: `npm ci` fails with "Missing: vite@... from lock file"

**Status (Fixed):** Lockfile drift on `main`; regenerated. **Node >= 22.22.1** is the real floor — the root install builds the frontend workspace, so the frontend's floor governs.

---

**Most Common Fix:** 90% of issues are resolved by:

1. Updating `frontend/.env` with correct `VITE_API_URL`
2. Running `docker-compose build --no-cache frontend`
3. Running `docker-compose up -d`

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
docker-compose logs backend
docker-compose logs frontend
docker-compose logs mysql
docker-compose logs redis
```

#### Common Causes

| Symptom                                                              | Cause                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Fix                                                                                                                                                                  |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Backend crashes on startup                                           | Missing or invalid `.env`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Check required env vars (SECRET_KEY, ENCRYPTION_KEY, etc.)                                                                                                           |
| Backend exits with "SECURITY FAILURE"                                | Default secrets in production                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Generate real secrets: `openssl rand -hex 32`                                                                                                                        |
| MySQL fails to start                                                 | Port conflict or data corruption                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Check port 3306, see [Recover from a failed upgrade](./BACKUP.md#recover-from-a-failed-upgrade); `docker-compose down -v` destroys all data                          |
| Redis marked unhealthy                                               | Health check warning suppression                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Add `--no-auth-warning` to Redis health check                                                                                                                        |
| Frontend exits immediately                                           | Build failure                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Rebuild: `docker-compose build --no-cache frontend`                                                                                                                  |
| Frontend container **reports unhealthy** while nginx is running fine | _(Fixed 2026-08-07)_ nginx binds IPv4 only (`listen 80;`), but the container resolves `localhost` to both `127.0.0.1` and `::1`, and musl returns the IPv6 address first — so the healthcheck was refused. Both the image's `HEALTHCHECK` and the container test now name `127.0.0.1` literally. **This affected production, not just CI.** Pull latest and rebuild the frontend image                                                                                                                       |
| Frontend build pulls unpinned dependencies                           | _(Fixed 2026-08-07)_ The image used to copy only `frontend/package.json` and run `npm install --legacy-peer-deps`, re-resolving 604 packages from the registry on every build — so production shipped versions no test had run against. The build context is now the **repository root** (`docker build -f frontend/Dockerfile .`) so the single root `package-lock.json` is in reach, and the install is `npm ci`. Update any script or compose override that still names `./frontend` as the build context |
| Frontend build fails on `"/frontend/nginx.conf": not found`          | _(Guarded 2026-08-08)_ The compose file being built still names `./frontend` as the frontend context, while every path the Dockerfile copies is now root-relative. `docker compose config` validates YAML and interpolation only — it never opens the Dockerfile — so this passes validation and fails minutes into the build. A `git pull` does not repair a compose file the deployment maintains itself                                                                                                   | `./scripts/sync-compose-build-context.sh --fix -f docker-compose.yml` (drop `--fix` to report only). `unraid/update.sh` now runs it between the pull and the rebuild |

#### Full Rebuild

```bash
docker-compose down
docker-compose rm -f
docker system prune -f
docker-compose build --no-cache
docker-compose up -d
```

---

### Container Health Checks

```bash
# Check all container statuses
docker-compose ps

# Check specific container health
docker inspect --format='{{.State.Health.Status}}' logbook-backend

# View health check logs
docker inspect --format='{{json .State.Health}}' logbook-backend | jq
```

#### Expected Health States

| Container          | Expected | Health Check                                                                          |
| ------------------ | -------- | ------------------------------------------------------------------------------------- |
| `logbook-backend`  | healthy  | HTTP GET /health                                                                      |
| `logbook-frontend` | healthy  | `wget http://127.0.0.1:80/` — the literal address, **not** `localhost` _(2026-08-07)_ |
| `logbook-db`       | healthy  | TCP `SELECT 1` as the application user in the configured database                     |
| `logbook-redis`    | healthy  | redis-cli ping                                                                        |

---

### Redis Container Unhealthy

**Error:** `dependency failed to start: container intranet-redis is unhealthy`

**Fix:** Update the health check to suppress auth warnings:

```yaml
redis:
  healthcheck:
    test:
      [
        "CMD-SHELL",
        "redis-cli -a $${REDIS_PASSWORD:-change_me_in_production} --no-auth-warning ping | grep PONG",
      ]
    interval: 10s
    timeout: 5s
    retries: 5
    start_period: 30s
```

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
docker network inspect logbook-internal

# Test connectivity between containers
docker-compose exec frontend ping -c 3 backend
docker-compose exec backend ping -c 3 mysql

# Test backend can reach database
docker-compose exec backend python -c "import pymysql; pymysql.connect(host='mysql')"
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
docker system prune -a --volumes  # ⚠️ Removes ALL unused data
```

---

### Container Conflict Cleanup

If containers from a previous installation conflict:

```bash
# Remove all logbook containers
docker ps -a | grep logbook | awk '{print $1}' | xargs docker rm -f

# Remove all logbook images
docker images | grep logbook | awk '{print $3}' | xargs docker rmi -f

# Remove logbook networks
docker network ls | grep logbook | awk '{print $1}' | xargs docker network rm

# Fresh start
docker-compose up -d
```

---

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

Add to `.env` and restart: `docker-compose restart backend`

#### "Database not initialized" Error

**Cause:** Backend started before MySQL was ready.

**Fix:**

```bash
docker-compose down
docker-compose up -d mysql
# Wait for MySQL to be healthy
docker-compose up -d backend frontend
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
docker-compose logs --tail=100 backend

# Follow logs in real-time
docker-compose logs -f backend

# Search for specific errors
docker-compose logs backend | grep "ERROR"
docker-compose logs backend | grep "Traceback"
```

---

### Database Migration Issues

#### "Multiple heads detected"

```bash
# Check migration chain
docker-compose exec backend alembic heads
docker-compose exec backend alembic history --verbose
```

#### Migration version mismatch

```bash
# Check current version
docker-compose exec mysql mysql -u root -p$MYSQL_ROOT_PASSWORD the_logbook -e "SELECT * FROM alembic_version;"

# Run all pending migrations
docker-compose exec backend alembic upgrade head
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

1. Check database query performance:

```bash
docker-compose exec mysql mysql -u root -p -e "SHOW PROCESSLIST;"
```

2. Check Redis is running and caching:

```bash
docker-compose exec redis redis-cli --no-auth-warning -a $REDIS_PASSWORD INFO stats
```

3. Check backend resource usage:

```bash
docker stats logbook-backend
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

This was a common issue fixed across multiple modules in February 2026.

---

### DateTime Warnings

**Symptom:** `DeprecationWarning: datetime.datetime.utcnow()` in logs

**Status:** Fixed across the entire backend in February 2026. All `datetime.utcnow()` calls replaced with `datetime.now(timezone.utc)`.

---

### API Documentation

The backend automatically generates API documentation:

| URL                                | Format                   |
| ---------------------------------- | ------------------------ |
| `http://YOUR-IP:3001/docs`         | Swagger UI (interactive) |
| `http://YOUR-IP:3001/redoc`        | ReDoc (read-only)        |
| `http://YOUR-IP:3001/openapi.json` | OpenAPI JSON spec        |

---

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
docker-compose stop frontend
docker-compose build --no-cache frontend
docker-compose up -d frontend
```

---

### Malformed API URLs

**Symptom:** URLs show `http//` instead of `http://`

**Cause:** Frontend built with wrong `VITE_API_URL`.

**Fix:** Use relative URLs (`/api/v1`) and rebuild. For Unraid, use the Unraid-specific docker-compose file:

```bash
docker-compose -f unraid/docker-compose-unraid.yml build --no-cache frontend
```

---

### CORS Errors

**Symptom:** Browser console shows `Access-Control-Allow-Origin` errors

**Fix:** Update `ALLOWED_ORIGINS` in root `.env`:

```bash
ALLOWED_ORIGINS=["http://YOUR-IP:3000"]
```

Then restart backend: `docker-compose restart backend`

---

### Dark Mode Issues

**Symptom:** Modals or dialogs have wrong background color in dark mode

**Status:** Fixed in February 2026. All modals now use `bg-theme-surface-modal` for proper dark mode contrast.

**If issues persist:** Clear browser cache and reload.

---

### TypeScript Build Errors

**Status:** All TypeScript build errors resolved as of February 2026.

If you encounter build errors after pulling:

```bash
cd frontend
rm -rf node_modules
npm install
npm run typecheck
npm run build
```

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

### Mobile / Responsive Issues

**Symptom:** Layout breaks on mobile devices

The application is designed as a Progressive Web App with responsive layouts. If issues occur:

1. Check browser zoom is at 100%
2. Try landscape orientation for complex tables
3. Clear browser cache

---

### Debugging Frontend

```bash
# Check frontend logs
docker-compose logs frontend

# Check nginx config
docker exec logbook-frontend cat /etc/nginx/conf.d/default.conf

# Check what's built into the bundle
docker exec logbook-frontend ls -la /usr/share/nginx/html/assets/

# Verify API URL in bundle
docker exec logbook-frontend sh -c "cat /usr/share/nginx/html/assets/index-*.js" | grep -o "http[^\"']*" | head -5
```

---

### Stale Assets After Deployment

**Symptom:** 404 errors for JS/CSS files after deploying a new version.

**Status:** Fixed in February 2026. Nginx now sends `Cache-Control: no-cache` for `index.html` so browsers always fetch fresh asset references.

**Workaround:** Hard refresh (Ctrl+Shift+R) or clear browser cache.

---

### Circular Chunk Dependency

**Symptom:** `React.memo` is undefined at runtime, or `useLayoutEffect` error at startup.

**Status:** Fixed in March 2026. The Vite manual chunk configuration was updated to eliminate circular dependencies between vendor chunk groups that caused runtime errors.

---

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
docker-compose up -d mysql

# Wait for it to be healthy
docker-compose ps  # Should show "healthy"

# Then start backend
docker-compose up -d backend
```

#### Access MySQL Shell

```bash
# Via Docker
docker exec -it logbook-db mysql -u logbook_user -p

# Once connected:
SHOW DATABASES;
USE the_logbook;
SHOW TABLES;
```

---

### Migration Issues

#### Alembic Version Mismatch

**Error:** `Can't locate revision identified by '0001'`

**Fix:**

```bash
# Check current version
docker-compose exec mysql mysql -u root -p$MYSQL_ROOT_PASSWORD the_logbook \
  -e "SELECT * FROM alembic_version;"

# Update to correct version
docker-compose exec mysql mysql -u root -p$MYSQL_ROOT_PASSWORD the_logbook \
  -e "UPDATE alembic_version SET version_num='20260118_0001';"

# Restart backend
docker-compose restart backend
```

#### Multiple Heads Detected

**Error:** `Multiple heads detected`

```bash
# Check migration chain
docker-compose exec backend alembic heads
docker-compose exec backend alembic history --verbose

# Look for duplicate revision IDs
grep -h "^revision = " backend/alembic/versions/*.py | sort | uniq -d
```

#### Table Already Exists

**Error:** `Table 'X' already exists`

**Cause:** Migration partially ran. The table was created but the version wasn't recorded.

**Fix:**

```bash
# Manually set the migration version to skip the problematic migration
docker-compose exec mysql mysql -u root -p$MYSQL_ROOT_PASSWORD the_logbook \
  -e "UPDATE alembic_version SET version_num='<target_version>';"
docker-compose restart backend
```

#### Run All Migrations

```bash
docker-compose exec backend alembic upgrade head
```

---

### Data Issues

#### Enum Mismatch

**Error:** `'fire_ems_combined' is not among the defined enum values`

**Cause:** Database enum values don't match application expectations (case mismatch).

**Fix:** Run migrations to update enum values:

```bash
docker-compose exec backend alembic upgrade head
docker-compose restart backend
```

#### Org-Scoped Unique Constraints

**Error:** `Duplicate entry for key 'uq_item_org_barcode'`

**Cause:** Barcodes/asset tags must be unique within each organization.

**Fix:** Search for the existing item with the same code. Either change the new item's code or update the existing one.

---

### Backup & Restore

#### Create Backup

```bash
# Full database backup
docker exec logbook-db mysqldump -u logbook_user -p the_logbook > backup.sql

# Compressed backup
docker exec logbook-db mysqldump -u logbook_user -p the_logbook | gzip > backup.sql.gz
```

#### Restore from Backup

```bash
# Restore
docker exec -i logbook-db mysql -u logbook_user -p the_logbook < backup.sql

# Restore compressed
gunzip -c backup.sql.gz | docker exec -i logbook-db mysql -u logbook_user -p the_logbook
```

---

### Performance

#### Slow Queries

```bash
# Check active queries
docker-compose exec mysql mysql -u root -p -e "SHOW PROCESSLIST;"

# Enable slow query log
docker-compose exec mysql mysql -u root -p -e "SET GLOBAL slow_query_log = 'ON';"
docker-compose exec mysql mysql -u root -p -e "SET GLOBAL long_query_time = 2;"
```

#### Table Statistics

```bash
docker-compose exec mysql mysql -u root -p the_logbook \
  -e "SELECT table_name, table_rows, data_length/1024/1024 AS 'Size (MB)' FROM information_schema.tables WHERE table_schema='the_logbook' ORDER BY data_length DESC;"
```

---

---

## Backend Memory Growth (2026-03-06)

### Problem: Backend container memory usage climbs steadily over days

**Status (Fixed):** In-memory tracking dicts in `SecurityMonitoringService` and public portal rate-limit caches grew without eviction. Added periodic cleanup and key limits.

**Monitor:**

```bash
docker stats logbook-backend
```

If memory still grows, check for other unbounded in-memory caches in custom code.

---

---

## Organization Settings Crash (2026-03-01)

### Problem: `AttributeError` in OrganizationSettings.redacted()

**Status (Fixed):** The `redacted()` method crash has been resolved. An associated auth secret leak that could expose sensitive configuration has also been closed.

---

---

## SMTP Credential Decryption Failure (2026-03-13)

### Problem: Encrypted SMTP password sent as-is to mail server

**Symptoms:** All outbound emails fail with SMTP authentication error. Logs show `smtplib.SMTPAuthenticationError`.

**Root Cause:** The email service was reading SMTP credentials from organization settings without decrypting them. The encrypted string was sent as the password.

**Fix (Commit `831d72b`):** Email service now decrypts stored SMTP credentials before establishing the SMTP connection. Also guards against `None` settings to prevent `TypeError`.

---

---

## SMTP Provider Compatibility (2026-03-13)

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

---

## Scheduled Email Pipeline Bugs (2026-03-13–14)

### Problem: Scheduled emails not being delivered

**Symptoms:** Emails configured in pipeline stages are not sent. Scheduled emails stay in `PENDING` status indefinitely.

**Root Cause:** Multiple cascading issues:

1. **Stale Redis claim** — Background email loop gave up permanently when finding a stale Redis claim from a crashed worker, instead of waiting for TTL expiry and reclaiming
2. **Missing org context** — Email template rendering failed because organization data (name, settings, logo) was not loaded before sending
3. **Route ordering** — `GET /api/v1/email-templates/{template_id}` was matching before `GET /api/v1/email-templates/scheduled`, treating "scheduled" as a template ID
4. **UTC future check** — Server rejected emails scheduled in the user's local timezone because it compared against UTC
5. **UTC time display** — Scheduled email times showed raw UTC instead of local timezone
6. **Date picker min** — Date picker used UTC date for minimum constraint, rejecting valid local dates

**Fixes:**

- `7810f32`: Redis claim recovery instead of permanent give-up
- `49defff`: Redis key cleanup on application shutdown
- `a76148d`: Polling interval reduced from 5 minutes to 60 seconds
- `b4f86e3`: Load org context before email template rendering
- `f1cce9e`: Route ordering fixed — `/scheduled` before `/{template_id}`
- `8eaf002`: Removed server-side UTC-based future check on `scheduled_at`
- `e7b5a3d`: Display scheduled times in user's local timezone
- `e4c6e5c`: Date picker uses local date for min constraint
- `4dc7ad2`: Message history cleanup, date filtering, email validation

---

---

## Automated Email Not Sending on Pipeline Advance (2026-03-14)

### Problem: Prospect advances to automated_email stage but no email is sent

**Root Cause:** The `advance_prospect()` method was not triggering the automated email logic when the target stage type was `AUTOMATED_EMAIL`.

**Fix (Commit `cbaec8b`):** Added email trigger in `advance_prospect()` — when the target stage is `automated_email`, the service now builds and sends the configured email using the stage's email configuration (subject, welcome message, FAQ link, custom sections, etc.).

---

---

## IntegrityError on Prospect Activity Log (2026-03-13)

### Problem: `IntegrityError` when system performs automated pipeline actions

**Symptoms:** Background operations (e.g., auto-advance after form submission) fail with `IntegrityError: foreign key constraint fails` on the `prospect_activity_log` table.

**Root Cause:** The `performed_by` column has a foreign key to the `users` table. Automated actions were setting `performed_by = 'system'`, which is not a valid user ID.

**Fix (Commit `addbbb0`):** Changed automated actions to use `performed_by = None` instead of `'system'`. The column is `nullable=True`, so `None` is valid.

---

---

## Custom Section Add/Edit in Pipeline Email Config (2026-03-13)

### Problem: Custom sections in pipeline email stage config not persisting

**Symptoms:** Adding or editing custom sections (title + content blocks) in the automated email stage configuration does not save correctly. Sections disappear on reload.

**Fix (Commit `49ba979`):** Fixed state management in the StageConfigModal for custom section CRUD operations. Sections now persist correctly.

---

---

## Email Config Not Persisting from Onboarding (2026-03-13)

### Problem: SMTP settings configured during onboarding don't carry over

**Symptoms:** Email works during onboarding but stops working after setup is complete. Organization settings show no SMTP configuration.

**Root Cause:** The onboarding flow configured email in a temporary context but did not persist the SMTP settings to the organization's settings record.

**Fix (Commit `b64cde7`):** Onboarding email configuration step now writes SMTP settings to the organization's persistent settings.

---

---

## Module Enablement Defaults (2026-03-01)

### Problem: Standard modules missing from navigation after fresh install

**Cause:** Standard modules were not defaulting to enabled.

**Status (Fixed 2026-03-01):** Standard modules now default to enabled. Settings UI redesigned with module cards.

---

---

## Post-Login 401 Cascade (2026-03-06)

### Problem: Login succeeds but dashboard shows errors and redirects to login

**Status (Fixed):** Dashboard fires ~15 parallel API calls immediately after login. If cookies aren't processed yet, all return 401, triggering a refresh cascade. Fixed with: (1) Bearer token bridge using access token from login response body, (2) cookie settle polling before dashboard navigation, (3) post-login grace period with exponential backoff in 401 interceptor.

**Edge Cases:** Module-specific axios instances (scheduling, admin-hours, createApiClient) each need independent Bearer token bridges — all now included. Refresh token stored in memory for environments where cookies are never stored.

---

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
panel's **Approve** or **Deny**. Add steps to the chain (Finance → Settings →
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

**Fix:** Open **Finance → Settings → Approval Chains**: a step nobody can act on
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
per-organization loop) are written to **Admin → Error Monitoring**, labelled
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
   - Backend logs (`docker logs logbook-backend --tail 100`)

See [Getting Help](#getting-help) above for the full diagnostic bundle to
gather before filing.
