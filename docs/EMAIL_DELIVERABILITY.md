# Email Deliverability Setup Guide

This guide covers the DNS records and SMTP configuration needed to ensure
emails sent by The Logbook are accepted by Gmail, Microsoft 365 / Outlook,
and other major providers.

## Quick Checklist

| Requirement               | Gmail           | Microsoft       | Where                       |
| ------------------------- | --------------- | --------------- | --------------------------- |
| SPF record                | Required        | Required        | DNS TXT                     |
| DKIM signing              | Required (bulk) | Required        | DNS TXT + SMTP relay        |
| DMARC policy              | Required (bulk) | Required        | DNS TXT                     |
| Reverse DNS (PTR)         | Recommended     | Required        | Hosting provider            |
| TLS encryption            | Required        | Required        | `SMTP_ENCRYPTION=tls`       |
| Valid EHLO hostname       | Recommended     | Required        | `SMTP_EHLO_HOSTNAME`        |
| `Message-ID` header       | Required        | Required        | Automatic (app code)        |
| `List-Unsubscribe` header | Required (bulk) | Required (bulk) | Automatic for ballot emails |
| Working links in emails   | Required        | Required        | `FRONTEND_URL`              |

## 1. SPF Record

SPF tells receiving servers which IPs are allowed to send email for your
domain. Without it, Gmail and Microsoft will reject or junk your messages.

Add a DNS TXT record on your sending domain (the domain in `SMTP_FROM_EMAIL`):

```
Type:  TXT
Name:  @  (or your subdomain, e.g. mail)
Value: v=spf1 include:_spf.google.com ~all
```

Replace the `include:` with your SMTP provider:

| Provider                 | SPF include                                                        |
| ------------------------ | ------------------------------------------------------------------ |
| Google Workspace         | `include:_spf.google.com`                                          |
| Microsoft 365            | `include:spf.protection.outlook.com`                               |
| Cloudflare Email Service | Automatic — managed by Cloudflare when domain DNS is on Cloudflare |
| Amazon SES               | `include:amazonses.com`                                            |
| SendGrid                 | `include:sendgrid.net`                                             |
| Mailgun                  | `include:mailgun.org`                                              |
| Self-hosted              | `ip4:YOUR.SERVER.IP`                                               |

> **Important:** Only one SPF record per domain. If you have multiple
> senders, combine them: `v=spf1 include:_spf.google.com include:sendgrid.net ~all`

## 2. DKIM Signing

DKIM adds a cryptographic signature to each email proving it came from your
domain. This is typically configured at the **SMTP relay level**, not in
application code.

### Hosted SMTP relays (recommended)

Most hosted SMTP services handle DKIM signing automatically once you add
their DNS records:

- **Google Workspace:** Admin Console > Apps > Google Workspace > Gmail >
  Authenticate email. Add the provided TXT record.
- **Microsoft 365:** Exchange Admin > Protection > DKIM. Enable and add
  the CNAME records.
- **Cloudflare Email Service:** Automatic — Cloudflare configures SPF, DKIM,
  and DMARC when your domain's DNS is managed through Cloudflare. No manual
  DNS record setup required.
- **SendGrid:** Settings > Sender Authentication > Authenticate Your Domain.
- **Amazon SES:** Verified Identities > Domain > DKIM. Add the 3 CNAME records.
- **Mailgun:** Domain Settings > DNS Records. Add the TXT record.

### Self-hosted SMTP

If running your own SMTP server (Postfix, etc.), install and configure
OpenDKIM:

```bash
# Example for Postfix + OpenDKIM on Ubuntu
apt install opendkim opendkim-tools
opendkim-genkey -s mail -d yourdomain.com
# Add the generated DNS TXT record, then configure Postfix to use OpenDKIM
```

## 3. DMARC Policy

DMARC ties SPF and DKIM together and tells receivers what to do when
authentication fails. Both Gmail and Microsoft require DMARC for bulk
senders.

Add a DNS TXT record:

```
Type:  TXT
Name:  _dmarc
Value: v=DMARC1; p=none; rua=mailto:dmarc-reports@yourdomain.com
```

Start with `p=none` (monitor only), then move to `p=quarantine` or
`p=reject` once you confirm legitimate emails are passing:

| Policy         | Effect                                    |
| -------------- | ----------------------------------------- |
| `p=none`       | Monitor only (receive reports, no action) |
| `p=quarantine` | Failing messages go to spam               |
| `p=reject`     | Failing messages are blocked              |

## 4. Reverse DNS (PTR Record)

Microsoft specifically checks that the sending IP has a valid PTR record
(reverse DNS) that matches the EHLO hostname. Without it, emails may be
rejected outright.

- **Cloud hosting (AWS, GCP, Azure):** Request a PTR record through your
  provider's support or console.
- **VPS/dedicated:** Contact your hosting provider to set the PTR record
  to match your sending domain.

## 5. Application Configuration

### Option A: SMTP (Gmail, Microsoft 365, Self-Hosted)

```bash
# Required for SMTP email
EMAIL_ENABLED=true
SMTP_HOST=smtp.yourdomain.com        # Your SMTP relay
SMTP_PORT=587                         # 587 for STARTTLS, 465 for SSL
SMTP_USER=your-smtp-user
SMTP_PASSWORD=your-smtp-password
SMTP_FROM_EMAIL=noreply@yourdomain.com
SMTP_FROM_NAME="Your Organization"
SMTP_ENCRYPTION=tls                   # tls, ssl, or none

# Recommended: EHLO hostname (defaults to from_email domain)
# Must resolve in DNS and match your PTR record
SMTP_EHLO_HOSTNAME=mail.yourdomain.com
```

### Option B: Cloudflare Email Service (REST API)

If your domain's DNS is managed by Cloudflare, you can send email via their
REST API instead of SMTP. Cloudflare handles SPF, DKIM, and DMARC
automatically — no DNS records to configure manually.

```bash
# Required for Cloudflare email
CLOUDFLARE_EMAIL_ENABLED=true
CLOUDFLARE_ACCOUNT_ID=a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4  # 32-char hex from dashboard
CLOUDFLARE_API_TOKEN=your-api-token                        # Token with email sending permission

# Still needed for the sender address
SMTP_FROM_EMAIL=noreply@yourdomain.com
SMTP_FROM_NAME="Your Organization"
```

> **Note:** Cloudflare Email Service does not support file attachments.
> Emails that would normally include attachments (e.g., compliance reports)
> will be sent without them when Cloudflare is the active backend. A warning
> is logged when this occurs.

### Links inside emails _(2026-09-24)_

<!-- video: 8aw-email-links-vertical.mp4 -->

> **Short:** [Your Emailed Links Open Localhost](https://www.youtube.com/shorts/7xxLlhhooAg)

<!-- /video -->

Delivery settings get the message into the inbox; `FRONTEND_URL` decides
whether its links work. Every link the app emails — password resets, ballots,
approvals, reminders, applicant status — is built from it, never from the
request:

```bash
FRONTEND_URL=https://logbook.yourdomain.com   # the address members actually use
```

Left at the default (`http://localhost:3000`), mail is delivered normally and
every link in it points at `localhost`. In production the backend **refuses to
start** when this is the case, logging a `CRITICAL: FRONTEND_URL ...` line, and
`python -m app.preflight` lists it as blocking — see
[UPGRADING.md](UPGRADING.md#frontend_url-must-be-a-public-address-2026-09-25).

To see the address a running installation uses, open **Settings → Email** as
an administrator. The _Email link address_ card shows it, says whether it came
from `FRONTEND_URL` or was picked from `ALLOWED_ORIGINS`, warns when it is a
loopback or `http://` address or differs from the address you are browsing
from, and lists where to change it.

An IT administrator can also change it on that card, with no restart. Two limits
apply, both deliberate because the address decides where password-reset and
ballot links send people:

- **Who:** only a position holding `system.manage_link_domain`. No default role
  has it. The System Owner (`it_manager`, wildcard) matches it, and a chief can
  grant it to another position. Everyone else with email-settings access sees the
  card read-only.
- **What:** only a host this server already accepts traffic on, meaning its
  `TRUSTED_HOSTS`, or the `ALLOWED_ORIGINS` hostnames when those are not set.
  Loopback is always refused. To use a new name, add it to the server's
  configuration first.

A saved address takes priority over `FRONTEND_URL` for the whole installation
until someone uses _Go back to the server setting_. Every change is written to
the audit log as `email_link_domain_changed`. If the saved host is later removed
from the server's configuration, the saved address is ignored and links use
`FRONTEND_URL` again.

**Station-only addresses are reported, not refused** _(2026-09-28)_. An address
that works only inside the station's network — a private or link-local IP
(`192.168.x.x`, `10.x.x.x`), a name ending `.local`, `.lan`, `.internal`,
`.intranet`, `.home.arpa` or `.localdomain`, or a single-label name such as
`http://tower` — looks fine to everyone setting the system up at the station,
while every link **and the logo** in outgoing email fails for a member reading
at home. Because it can be a deliberate choice, it is a warning rather than a
block:

- at startup, in any environment, when email is enabled:
  `WARNING: FRONTEND_URL is '…', which only resolves inside a local network.`;
- on the _Email link address_ card ("This address only works inside your
  station's network…");
- at the top of **Administration → Forms & Comms → Email Templates**, linking to
  that card, whenever the address is loopback or station-only — the preview there looks
  right precisely because the admin is on the station network.

Loopback is still its own, blocking case in production (above). To clear the
warning, set the address members use from outside.

**Test sends use this address too** _(2026-09-28)_. "Send Test to Me" and the
template preview build each sample link on `FRONTEND_URL` with the path the
real sender uses, and fill the footer with the department's own contact
details, so a test is a fair check of where the real links will go.

### Which configuration wins _(2026-09-15)_

Both options above are **deployment-wide**. A department can also configure its
own transport at Settings → Email, and the precedence between the two is not
obvious enough to leave unstated:

| Organization's own section | What sends                                                                    |
| -------------------------- | ----------------------------------------------------------------------------- |
| Enabled                    | The organization's own transport. The deployment's `SMTP_*` are not consulted |
| Disabled or absent         | The deployment's `SMTP_*`, or `CLOUDFLARE_*` when that is the active backend  |

**An enabled section short-circuits the deployment's settings whether or not it
can actually send**, which is why an enabled section that is missing what it
needs is refused on the write since 2026-09-13. Before that, a half-filled
section saved green and silently stopped a department that had been sending
through the deployment's own SMTP server.

**`CLOUDFLARE_EMAIL_ENABLED` is a default, not an override.** Until 2026-09-15 a
deployment-wide Cloudflare account was used for every organization, including
one running its own enabled SMTP — so mail went out through an unrelated account
under the deployment's `SMTP_FROM_EMAIL`. An organization with its own enabled
section is no longer a candidate for it.

### What the app handles automatically

These headers are set by the application code and require no configuration:

- **`Message-ID`** — Unique `<uuid@domain>` per email (RFC 5322)
- **`List-Unsubscribe`** — Set on ballot notification emails with the
  admin contact's mailto address (RFC 8058). Carried on the Cloudflare paths
  too since 2026-09-15; before that both headers were silently dropped there,
  because the SMTP path sets them on the MIME message and the Cloudflare API
  takes structured fields instead
- **`List-Unsubscribe-Post`** — One-click unsubscribe support (RFC 8058)
- **`Reply-To`** _(2026-09-25)_ — Set to the department's own contact email (the address
  templates show as `{{organization_email}}`) on every message, so replies to
  an unattended `noreply@` sender reach somebody; a sender can name a different
  one (ballot notifications name the election administrator). With no usable
  department address the header is left off and replies go to the From address.
  The footer library no longer tells members not to reply (migration
  `3f3b315165ed`, 2026-09-25, removed the seeded line from saved footers)
- **EHLO hostname** — Uses `SMTP_EHLO_HOSTNAME` or the `SMTP_FROM_EMAIL`
  domain instead of the container's local hostname

## 6. Testing Your Setup

### Verify DNS records

```bash
# SPF
dig TXT yourdomain.com +short

# DKIM (replace "mail" with your DKIM selector)
dig TXT mail._domainkey.yourdomain.com +short

# DMARC
dig TXT _dmarc.yourdomain.com +short

# Reverse DNS
dig -x YOUR.SERVER.IP +short
```

### Online testing tools

- **[mail-tester.com](https://www.mail-tester.com/)** — Send a test email
  and get a 1-10 deliverability score with specific recommendations
- **[MXToolbox](https://mxtoolbox.com/SuperTool.aspx)** — Check SPF, DKIM,
  DMARC, blacklists, and PTR records
- **[Google Postmaster Tools](https://postmaster.google.com/)** — Monitor
  your domain's reputation with Gmail (requires domain verification)
- **Microsoft SNDS** — Apply at
  [sendersupport.olc.protection.outlook.com](https://sendersupport.olc.protection.outlook.com/)
  to monitor your IP reputation with Outlook/Hotmail

### Common rejection codes

| Code                   | Meaning       | Fix                                    |
| ---------------------- | ------------- | -------------------------------------- |
| 550 5.7.1              | SPF fail      | Add/fix SPF record                     |
| 550 5.7.26             | DMARC fail    | Align SPF/DKIM with From domain        |
| 421 4.7.0              | Rate limited  | Reduce send rate (app handles this)    |
| 550 5.7.1 (Microsoft)  | PTR mismatch  | Set reverse DNS to match EHLO hostname |
| 421 RP-001 (Microsoft) | IP reputation | Warm up IP gradually, check blacklists |

## 7. Microsoft-Specific Notes

Microsoft's mail filtering (Exchange Online Protection / EOP) is stricter
than Gmail in several areas:

1. **PTR record is mandatory** — Microsoft will reject email from IPs
   without valid reverse DNS. Gmail is more lenient here.
2. **EHLO hostname must resolve** — The hostname announced in EHLO must
   have a valid A/AAAA record. The app now sends the `SMTP_FROM_EMAIL`
   domain (or `SMTP_EHLO_HOSTNAME`) instead of the container hostname.
3. **IP reputation matters more** — New IPs start with low reputation.
   Warm up gradually: start with 50-100 emails/day and increase over 2-4
   weeks.
4. **Junk Mail Reporting Program (JMRP)** — Register at
   [sendersupport.olc.protection.outlook.com](https://sendersupport.olc.protection.outlook.com/)
   to receive feedback when users mark your email as spam.
5. **Throttling is aggressive** — Microsoft may throttle to ~30 messages
   per connection. The app's batch sender handles this with automatic
   reconnection and backoff.

## 8. Application-Level Improvements (2026-03-22)

The following changes were made in the application code to improve email
deliverability without requiring DNS or SMTP configuration changes:

| Improvement               | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Message-ID header**     | All outgoing emails include a proper RFC 5322 `Message-ID` header, satisfying Gmail and Microsoft authentication checks                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| **Batch rate limiting**   | Large recipient lists are rate-limited per batch to avoid triggering bulk-send throttles (Gmail: ~100/min, Microsoft: ~30/connection)                                                                                                                                                                                                                                                                                                                                                                                                                      |
| **Inline CSS**            | All email template styles are inlined directly on HTML elements. Gmail strips `<style>` tags from email bodies, so inline styles ensure consistent rendering                                                                                                                                                                                                                                                                                                                                                                                               |
| **SMTP connection reuse** | SMTP connections are reused within a batch send operation, reducing connection overhead and improving throughput for large batches                                                                                                                                                                                                                                                                                                                                                                                                                         |
| **Hosted logo images**    | Organization logos use hosted image URLs instead of base64 data URIs. Gmail clips emails exceeding ~102 KB, and base64-encoded logos easily push emails past this limit. _(2026-09-25)_ An **uploaded** logo (stored as a data URI) is now linked as `/api/public/v1/branding/email-logo?v=<digest>` — a 96px transparent rendering, cached a year, rate limited 600/min per IP; a replaced logo gets a new digest and the old URL answers 404. No logo is linked while `FRONTEND_URL` is loopback. Before this, an uploaded crest never appeared in email |
| **Admin email templates** | Administrators can send emails using saved templates directly from the admin interface                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |

### Edge Cases

| Scenario                          | Behavior                                                                                                                                                                                                                                              |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Logo image URL not accessible     | Falls back to text-only header with organization name                                                                                                                                                                                                 |
| Logo set as a link, not a file    | Refused on save since 2026-09-28: "Upload the logo as a PNG or JPEG file rather than a link." A changed logo is validated and re-encoded like onboarding's (PNG/JPEG, ≤5 MB, ≤4096 px); an external URL cannot be served through the email logo route |
| Batch > 50 recipients (Gmail)     | Rate-limited with 1-second delays between sub-batches                                                                                                                                                                                                 |
| Email client without CSS support  | Inline styles ensure basic formatting is preserved                                                                                                                                                                                                    |
| SMTP connection timeout mid-batch | Automatic reconnection and retry for remaining recipients                                                                                                                                                                                             |

## 9. Inventory Notification Circuit Breaker (2026-05-02)

The inventory notification scheduled task queues per-member emails in the
`inventory_notification_queue` table and retries unprocessed records on each
run. Previously, a chronically failing SMTP destination (bad credentials, a
permanently-rejecting recipient) would cause the same records to be retried
forever, generating repeated failures every scheduled run.

A circuit breaker now bounds these retries
(`backend/app/services/inventory_notification_service.py`):

| Mechanism                                | Behavior                                                                                                                                             |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `attempt_count` column                   | Incremented on every queued record each time its batch email send fails (migration `20260502_0002`)                                                  |
| `last_attempt_at` column                 | Set to the time of the most recent failed delivery attempt                                                                                           |
| Retry cap (`_MAX_DELIVERY_ATTEMPTS = 5`) | After 5 failed attempts the record is **abandoned**: marked `processed = True` (with `processed_at`) so the next scheduled run no longer picks it up |
| Abandon log                              | An `ERROR` is logged: `Inventory notification for user <id> abandoned after N failed delivery attempts; check SMTP credentials`                      |
| Pre-abandon log                          | Each non-final failure logs a `WARNING`: `Email send failed for user <id> (attempt N/5); will retry on next run`                                     |

Successful sends mark all the member's records `processed` immediately. The
abandon path deliberately marks records processed (rather than deleting them)
so the failure is auditable and the scheduler stops looping. The `ERROR` log
line is the operator's signal to check SMTP credentials / deliverability.
