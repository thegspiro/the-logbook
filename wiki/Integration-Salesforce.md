# Salesforce CRM Integration

_(Added 2026-04-11; Settings button 2026-11-16)_

The Salesforce integration enables bidirectional synchronization between The Logbook and Salesforce CRM, allowing departments to manage contacts, donors, training records, and events across both platforms.

---

## Key Features

<!-- video: 03-admin-17-salesforce.mp4 -->
<!-- /video -->

- **One-Click OAuth 2.0 Connect** — Departments connect their Salesforce org through an authorization-code redirect flow ("Connect Salesforce" → consent → done); the refresh token is stored encrypted. A deployment-wide Connected App can be provided, or each org can supply its own client ID/secret. Manual refresh-token entry is still supported. Production and sandbox environments both work
- **Safe Matching / De-duplication** — Works against a Salesforce org that already contains Contacts. Before creating a Contact, the sync matches existing records (by Logbook external ID, then a configurable fallback) and _adopts_ them instead of creating duplicates. See [Matching existing Salesforce data](#matching-existing-salesforce-data)
- **Readiness Check & Dry-Run Preview** — Before writing anything, confirm the target org has the custom fields the sync needs, and preview how many members would be created vs. matched. Ideal for an org that is still being built out
- **Graceful Field Handling** — Custom fields the org has not created yet are dropped at write time (and reported) instead of failing the record, so a half-configured org still receives data
- **Bidirectional Sync** — Push Logbook data to Salesforce and pull Salesforce changes back. Sync direction configurable: push-only, pull-only, or bidirectional
- **Automatic Scheduled Sync** — Opt in with `auto_sync_enabled` and the background scheduler runs the org's sync (per its direction) every 30 minutes, on top of the manual sync buttons and inbound webhook
- **Configurable Field Mappings** — Map Logbook fields to Salesforce fields per object type (members↔contacts, training→tasks, events→events)
- **Real-Time Webhooks** — Receive Salesforce outbound messages via HMAC-validated webhook for immediate updates
- **Sync History** — Full audit trail of sync operations with created/updated/adopted/failed counts
- **Settings on a connected card** — Contact matching, sync direction, field handling and auto-sync can be changed without disconnecting, and the stored token re-authorized. The instance URL and environment are read-only there: to change org, disconnect and connect again

---

## Pages

| URL             | Page             | Permission            |
| --------------- | ---------------- | --------------------- |
| `/integrations` | Integrations Hub | `integrations.manage` |

The Salesforce integration is configured via the **Integrations** page. A dedicated Salesforce card shows connection status, last sync timestamp, and action buttons.

**Settings** on a connected card edits the sync settings and, optionally, the
Connected App credentials or refresh token; a blank credential box keeps what
is saved. The save leaves `instance_url` and `environment` out (owner decision,
2026-11-16): the stored refresh token belongs to one org, and the token
response's `instance_url` overrides the stored one at the next sync, so an
edited URL would read as moved while syncs went to the old org. **Re-authorize
with Salesforce** runs the OAuth flow again from Settings and replaces the
stored token. The OAuth callback stores the `instance_url` Salesforce returns,
so whoever signs in decides the org; sign in to the same one.

---

## API Endpoints

### Authenticated Endpoints (`/api/v1/`)

Generic connect/disconnect (config + manual credentials) live under the
integrations router; sync, readiness, preview, and the OAuth flow live under
`/integrations/salesforce`:

```
POST   /api/v1/integrations/{id}/connect                       # Store config/credentials, enable
POST   /api/v1/integrations/{id}/disconnect                    # Disconnect integration
GET    /api/v1/integrations/salesforce/status                  # Sync status (last sync, direction, mappings)
GET    /api/v1/integrations/salesforce/readiness               # Which custom fields exist; is dedup ready?
POST   /api/v1/integrations/salesforce/preview/members         # Dry run: would_create / would_update / would_adopt
POST   /api/v1/integrations/salesforce/push/members            # Push members to Salesforce as Contacts
POST   /api/v1/integrations/salesforce/push/training           # Push training records as Tasks
POST   /api/v1/integrations/salesforce/push/events             # Push events
POST   /api/v1/integrations/salesforce/pull/contacts           # Pull Contacts (incremental)
GET    /api/v1/integrations/salesforce/oauth/authorize         # Begin one-click connect (302 → Salesforce consent)
GET    /api/v1/integrations/salesforce/oauth/callback          # OAuth redirect target (stores refresh token)
```

All endpoints require `integrations.manage` permission, except the OAuth
`callback` — it is unauthenticated by design and instead verifies a signed
`state` token plus a double-submitted nonce cookie issued by `authorize`.

### Public Webhook

```
POST   /api/public/v1/webhooks/salesforce/{integration_id}   # Salesforce outbound message receiver
```

Rate limited: 30 requests/minute per IP (60-second sliding window, no
lockout beyond it). Every delivery must be signed with the per-integration
`webhook_secret`; unsigned or stale deliveries get `401`. Enter the secret as
**Webhook Secret** in the connect form or under **Settings** on the connected
card, which also shows the address to post to _(2026-12-23; before, there was
nowhere to enter it, so every delivery was refused)_. A delivery The Logbook
fails to process is accepted again when it is resent.

#### Signing a delivery _(2026-12-16)_

The sender (the department's Apex callout or middleware) sends two headers:

| Header                   | Value                                                                |
| ------------------------ | -------------------------------------------------------------------- |
| `X-Salesforce-Timestamp` | Current Unix time in whole seconds, e.g. `1797391586`                |
| `X-Salesforce-Signature` | `sha256=` + lowercase hex HMAC-SHA256 of `"{timestamp}." + raw body` |

The timestamp must be within 5 minutes of the server's clock. It is part of the
signed input, so a captured delivery stops verifying after that and cannot be
replayed to put old contact details back. An identical delivery inside the
window is acknowledged as a duplicate and not applied again.

```apex
String ts = String.valueOf(Datetime.now().getTime() / 1000);
Blob mac = Crypto.generateMac('HmacSHA256', Blob.valueOf(ts + '.' + body),
                              Blob.valueOf(webhookSecret));
req.setHeader('X-Salesforce-Timestamp', ts);
req.setHeader('X-Salesforce-Signature', 'sha256=' + EncodingUtil.convertToHex(mac));
req.setBody(body);
```

A signature over the body alone (the scheme before 2026-12-16) is refused.

---

## Data Mapping

### Member → Salesforce Contact

| Logbook Field       | Salesforce Field                                                    | Notes                             |
| ------------------- | ------------------------------------------------------------------- | --------------------------------- |
| `first_name`        | `FirstName`                                                         |                                   |
| `last_name`         | `LastName`                                                          |                                   |
| `email`             | `Email`                                                             |                                   |
| `phone`             | `Phone`                                                             |                                   |
| `mobile`            | `MobilePhone`                                                       |                                   |
| `rank`              | `Title`                                                             |                                   |
| `station`           | `Department`                                                        |                                   |
| `address` fields    | `MailingStreet`, `MailingCity`, `MailingState`, `MailingPostalCode` |                                   |
| `date_of_birth`     | `Birthdate`                                                         |                                   |
| `membership_number` | `Logbook_Member_ID__c`                                              | Custom field, used as external ID |
| `membership_type`   | `Logbook_Membership_Type__c`                                        | Custom field                      |
| `status`            | `Logbook_Status__c`                                                 | Custom field                      |
| `hire_date`         | `Logbook_Hire_Date__c`                                              | Custom field                      |

### Training Record → Salesforce Task

| Logbook Field          | Salesforce Field           | Notes                            |
| ---------------------- | -------------------------- | -------------------------------- |
| `course_name`          | `Subject`                  |                                  |
| `completion_date`      | `ActivityDate`             |                                  |
| `hours_completed`      | `Logbook_Hours__c`         | Custom field                     |
| `status`               | `Status`                   | Mapped to Salesforce Task status |
| `certification_number` | `Logbook_Cert_Number__c`   | Custom field                     |
| `expiration_date`      | `Logbook_Cert_Expiry__c`   | Custom field                     |
| `training_type`        | `Logbook_Training_Type__c` | Custom field                     |
| `instructor`           | `Logbook_Instructor__c`    | Custom field                     |

### Event → Salesforce Event

| Logbook Field    | Salesforce Field          | Notes        |
| ---------------- | ------------------------- | ------------ |
| `title`          | `Subject`                 |              |
| `description`    | `Description`             |              |
| `location`       | `Location`                |              |
| `start_datetime` | `StartDateTime`           |              |
| `end_datetime`   | `EndDateTime`             |              |
| `event_type`     | `Logbook_Event_Type__c`   | Custom field |
| `is_mandatory`   | `Logbook_Is_Mandatory__c` | Custom field |

---

## Architecture

### Backend Services

```
backend/app/services/integration_services/
├── salesforce_service.py           # REST API client (OAuth, SOQL, CRUD)
├── salesforce_sync_service.py      # Bidirectional sync with field mappings
└── notification_dispatcher.py      # Cross-integration notification routing

backend/app/api/
├── v1/endpoints/salesforce_sync.py # Authenticated sync endpoints
└── public/salesforce_webhook.py    # Public webhook receiver
```

### Connection Flow (one-click OAuth)

```
1. Admin navigates to /integrations and configures the Salesforce card
   (instance URL, environment, and either their own Connected App
   client_id/client_secret or the deployment-wide app).
2. Admin's browser navigates to
   GET /api/v1/integrations/salesforce/oauth/authorize
3. Backend issues a signed `state` token + nonce cookie and 302-redirects to
   the Salesforce consent screen (login.salesforce.com or test.salesforce.com).
4. Admin grants consent; Salesforce redirects back to /oauth/callback?code=...
5. Backend verifies state + nonce, exchanges the code for access + refresh
   tokens, stores them encrypted, records the canonical instance_url, and
   marks the integration connected.
6. Admin runs the readiness check, previews a member sync, then pushes data.
```

Departments that cannot use the redirect flow may still connect by pasting a
`refresh_token` directly into the integration config via
`POST /api/v1/integrations/{id}/connect`.

### Matching existing Salesforce data

When pushing a member, the sync first looks for a Contact carrying that
member's Logbook external ID (`Logbook_Member_ID__c`). If none is found, the
per-org **match strategy** decides how to reconcile with Contacts the
department may already have:

| `match_strategy`  | Fallback lookup            | Result on match                                                                        |
| ----------------- | -------------------------- | -------------------------------------------------------------------------------------- |
| `email` (default) | `Email`                    | **Adopt**: stamp the Logbook ID onto the existing Contact and update it                |
| `email_lastname`  | `Email` **and** `LastName` | Adopt (stricter; fewer false matches)                                                  |
| `external_id`     | _(none)_                   | Never adopts — always creates. May produce duplicates for people already in Salesforce |

"Adopting" a record means future syncs match it directly by external ID, so no
duplicate is ever created. Email-based matching also provides de-duplication
even in an org that has **not** yet created the `Logbook_Member_ID__c` field
(Email is a standard field). Objects without an email (Events, Tasks) rely on
the external-ID custom fields — the readiness check flags when those are
missing so an admin knows duplicates are possible until the fields are added.

Set the strategy in the integration config, e.g. `{ "match_strategy": "email_lastname" }`.

### Webhook Flow

```
1. Salesforce fires outbound message on Contact change
2. POST /api/public/v1/webhooks/salesforce/{integration_id}
3. Timestamp checked (±5 min) and HMAC-SHA256 of `"{timestamp}." + body` validated against integration webhook_secret
4. Contact payload parsed and mapped to Logbook member fields
5. Matched to an existing member (Logbook external ID, then email)
6. The member's contact/demographic fields are updated (see below)
7. 200 OK returned to Salesforce with per-record counts
```

### Inbound persistence (Salesforce → Logbook)

Both the webhook and a manual `POST /pull/contacts` apply inbound Contacts to
Logbook members, subject to these rules:

- **Update-only, never create.** Inbound Contacts are matched to _existing_
  members by Logbook external ID, then email. Unmatched Contacts are counted
  and skipped — a Salesforce Contact never auto-creates a Logbook user (mirrors
  the app's link-to-existing OAuth policy, and avoids creating members without
  roles/auth/onboarding).
- **Never delete.** A Salesforce Contact deletion is logged and ignored; it
  does not remove or deactivate a member.
- **Bounded field set.** Only contact/demographic fields are written
  (`first_name`, `last_name`, `phone`, `mobile`, `station`, and the
  `address_*` fields). Authorization and identity fields — **`rank`** _(removed
  from the inbound whitelist 2026-08-12)_, `email`, membership number — the
  member `status` state machine, and date fields are intentionally **not**
  overwritten from Salesforce. Rank is authorization-adjacent: anyone who could
  edit a Contact's `Title` in Salesforce (or forge a webhook payload) could
  previously promote a member inside The Logbook. Outbound is unchanged — The
  Logbook remains authoritative and still **pushes** rank to the Contact
  `Title`; it just never takes it back in.
- **No blanking.** An empty inbound value never clears an existing Logbook
  value.
- **Respects sync direction.** Inbound changes are applied only when the org's
  `sync_direction` is `pull` or `both` (**Pull** or **Bidirectional** in the
  form). A push-only org returns pulled contacts for review but writes nothing,
  and the manual pull's toast says so: "Pulled N contacts but applied nothing.
  Set sync direction to Pull or Bidirectional to update members."
- **Each contact on its own.** A contact with a value The Logbook cannot store
  is counted as `failed`; the others are applied.

### Which contacts a pull reads

A pull reads the Contacts modified since the last one, from
`contacts_cursor` in the integration's config: the newest `LastModifiedDate`
already applied, and the Salesforce instance it came from. `last_sync_at` is
not used for this, because every push advances it too _(until 2026-12-23 it
was, so an edit made in Salesforce before an events push was never pulled)_.
The cursor stays where it is when the direction is push-only or a contact
could not be applied. A members push moves it to the end of the push, so the
push's own writes are not read back.

### Order of a two-way sync

With `sync_direction` set to `both`, a sync pulls first and then pushes, so an
edit made in Salesforce reaches The Logbook before the push writes every
mapped field. The first sync after connecting pushes first: The Logbook's
values win where both sides have one, and details only Salesforce holds are
brought over. Drafts, cancelled events and restricted events are never pushed.

### Automatic scheduled sync

Set `auto_sync_enabled: true` on the integration — the connect form's
**Sync automatically every 30 minutes…** checkbox —
to have the background scheduler sync the org automatically. Without it nothing
is pushed or pulled on a schedule, whatever the direction.

- Runs every 30 minutes via the in-process scheduler
  (`run_salesforce_auto_sync` in `scheduled_tasks.py`, registered in
  `TASK_RUNNERS` / `TASK_INTERVALS_SECONDS` / `SCHEDULE`). No Celery — the app
  uses the same in-process asyncio loop as every other periodic task.
- Only connected integrations with `auto_sync_enabled` are processed.
- Honors `sync_direction`: pushes members/training/events when `push`/`both`,
  and pulls + applies contacts when `pull`/`both`.
- `sync_types` (default members, training, events) selects which entity types
  are pushed.
- Each org is isolated in its own transaction — one org's failure is logged and
  does not abort the others.
- Manual sync (the buttons / endpoints) works regardless of this setting.

---

## Edge Cases

| Scenario                                                         | Behavior                                                                                                                                                                                                                                                                    |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Salesforce API rate limit exceeded during sync                   | Sync pauses, retries with exponential backoff, logs partial progress                                                                                                                                                                                                        |
| Webhook received for unmapped Salesforce object                  | Event logged and skipped; no error returned to Salesforce                                                                                                                                                                                                                   |
| Inbound Contact matches no existing member                       | Counted as `unmatched` and skipped — never auto-creates a member                                                                                                                                                                                                            |
| Salesforce `Title` differs from the member's Logbook rank        | Ignored inbound — rank never syncs Salesforce → Logbook. The two may diverge permanently until the next outbound push re-asserts the Logbook value; a contact whose only difference is `Title` counts as `unchanged`, not `updated`                                         |
| Salesforce Contact deleted                                       | Logged and ignored — never deletes or deactivates the Logbook member                                                                                                                                                                                                        |
| Inbound value is empty                                           | Skipped — an empty Salesforce value never blanks an existing Logbook field                                                                                                                                                                                                  |
| Salesforce field mapping references nonexistent field            | Mapping validation on save rejects invalid field references                                                                                                                                                                                                                 |
| OAuth token expires mid-sync                                     | Auto-refresh token and retry the request once                                                                                                                                                                                                                               |
| Member already exists in Salesforce (no Logbook external ID yet) | Matched by the configured strategy (email / email+lastname) and **adopted** — the Logbook ID is stamped on and the record updated, never duplicated                                                                                                                         |
| Target org is missing a custom field referenced by a mapping     | Field is dropped at write time and reported in `skipped_fields`; the record still saves (unless `graceful_fields` is disabled)                                                                                                                                              |
| Custom fields for external IDs not yet created                   | Readiness check reports `external_id_fields_ready: false`; Contacts still de-dup by email, but Events/Tasks may duplicate until the fields exist                                                                                                                            |
| Refresh-token rotation is on in the Connected App                | Not supported (INT2-27; owner decision 2026-12-16, not yet built: store a new refresh token from a refresh response): `salesforce_service.py` never reads `refresh_token` from a refresh response, so the stored token stops working after its first use. Keep rotation off |

**The OAuth flow is weaker than the calendar flows** (INT2-26; owner
decision 2026-12-16, not yet built: bring it into line with the calendar
flows): the state
token names no administrator, the callback does not re-check
`integrations.manage` (the calendar flows use `may_still_manage`), the state is
not single-use within its 10 minutes, and the `salesforce.oauth.connected`
audit event carries no `user_id`.

**Refusals redirect** _(2026-12-06, INT2-31 in part, INT2-32)_: `authorize`
is a top-level navigation, so its own refusals (no integration, no Connected
App configured) now redirect to `/integrations?salesforce_error=<code>`, as
the callback does, instead of answering JSON. The Integrations page picks its
toast from codes it knows (`access_denied`, `invalid_state`, else a generic
"Salesforce did not complete the connection…") and never prints the
parameter's text, which anyone can put in a link.

---

## Configuration

### Environment Variables

| Variable                        | Required | Description                                                                                                                   |
| ------------------------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `SALESFORCE_CLIENT_ID`          | No       | Deployment-wide Connected App client ID (overridden by per-org value)                                                         |
| `SALESFORCE_CLIENT_SECRET`      | No       | Deployment-wide Connected App client secret (overridden by per-org value)                                                     |
| `SALESFORCE_OAUTH_REDIRECT_URI` | No       | Callback URL for the one-click flow. Must match the Connected App's Callback URL; if blank, derived from the request base URL |

### Service account (client credentials)

For unattended server-to-server sync, configure a Salesforce Connected App
with **OAuth 2.0 Client Credentials Flow** enabled and select a dedicated,
least-privilege **Run As** integration user in the app's policies. Supply the
Connected App consumer key as `client_id` and consumer secret as
`client_secret`, and leave `refresh_token` empty. The Logbook then requests a
short-lived access token from the org's My Domain token endpoint using
`grant_type=client_credentials`; it never needs
or stores the Run As user's password. Salesforce attributes every API action to
that user, so grant it only **API Enabled** and the object/field permissions
needed for the enabled sync types.

Use a separate integration user rather than a human administrator, restrict
the Connected App's permitted users and IP/session policies as appropriate,
and rotate the consumer secret through Salesforce and The Logbook together.
For an interactive connection instead, use **Connect with Salesforce**, which
continues to use authorization code plus encrypted refresh-token storage.

Both grants send credentials only to Salesforce's fixed HTTPS token host. The
REST client validates Salesforce's returned `instance_url` before sending a
bearer token to it, verifies TLS, does not follow redirects, refreshes once on
HTTP 401, retries rate-limited requests with bounded backoff, refuses to apply
partial paginated query results, and never logs Salesforce response bodies.

### Organization Settings

Salesforce configuration is stored in the `integrations` table with `integration_type = 'salesforce'`. The `config` JSON column holds:

```json
{
  "instance_url": "https://yourinstance.salesforce.com",
  "client_id": "...",
  "api_version": "v62.0",
  "environment": "production",
  "sync_direction": "both",
  "sync_types": ["members", "training", "events"],
  "match_strategy": "email",
  "graceful_fields": true,
  "auto_sync_enabled": false,
  "field_mappings": { ... }
}
```

Secret values (`client_secret`, `refresh_token`, `access_token`,
`webhook_secret`) are stored in the encrypted `encrypted_config` column, not in
plaintext `config`.

---

## Permissions

| Permission            | Required For                                               |
| --------------------- | ---------------------------------------------------------- |
| `integrations.manage` | Connect/disconnect, configure field mappings, trigger sync |
| `settings.manage`     | Access the Integrations page                               |
