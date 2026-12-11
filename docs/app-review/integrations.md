# Application Review — Integrations (Tier B)

**Prefix:** `INT2` · **Iteration:** B12 · **Reviewed:** 2026-08-06 (pass 1),
2026-08-08 (pass 2), 2026-08-09 (pass 3), 2026-08-09 (pass 4),
2026-10-16 (pass 5), 2026-11-26 (pass 6), 2026-12-01 (pass 7),
2026-12-05 (pass 8), 2026-12-10 (pass 9)

---

## Pass 9 (2026-12-10) — the delta, pass 8's open list, and every route's gate: 4 fixed, 1 flagged

### Scope

The delta since pass 8 (merge `5507f2100`) is small:

- `288a7476a` routes every secret comparison through `text_equals`, which
  compares UTF-8 bytes. The Salesforce, generic, Zeffy and iCal comparisons
  and the calendar and Salesforce OAuth nonces now answer non-ASCII input
  with a refusal rather than a 500. Each call compares the same two values as
  before.
- `d4257f66a` folds iCal feed lines at 75 octets, cutting only between
  characters, after escaping. Unfolding gives back the line written before.
- `5c741e126` lets the Google Workspace key-file name wrap.
- `6f9e17a4c` (medical screening's calendar invite) matched the path filter,
  but it is not integrations code.
- `84dbb3891`, security review pass 18, recorded 0 findings.

The pass then took up pass 8's open list and checked every route's
permission gate, its organization scoping and its response for stored
secrets. Each fix has a test that was red on the unfixed code.

### Fixed

#### INT2-44 — LOW-MED — Chat messages printed times as raw UTC — ✅ FIXED

Event and shift announcements to Slack, Discord and Teams printed the ISO
text the callers pass, so a 7 PM drill in Chicago read
`2026-01-16T01:00:00+00:00`. `dispatch_chat_notifications` now renders
`start_time` and `end_time` in the department's zone, using
`format_in_org_timezone` with `ZONED_DATE_TIME_FORMAT`, the helper emailed
times use ("January 15, 2026 at 07:00 PM CST"). The caller's payload is not
changed, because the generic webhook is sent the same dict next and its
receiver is a program. A value that is not a timestamp ("TBD") is left as it
is. Tests: `TestChatTimesReadInTheDepartmentsZone` in
`test_notification_dispatch.py`.

#### INT2-45 — LOW — The calendar connection test dropped refreshed tokens — ✅ FIXED

Test and Retry on a Google or Outlook card refresh a lapsed access token, and
the provider may rotate the refresh token when it is used. The rotated token
was discarded, leaving the connection on a token the provider had retired.
Both endpoints now test a calendar through `check_calendar_connection`. It
applies the tokens through `_write_back`, which re-reads the row under a lock
and writes nothing if the grant changed during the test, so a disconnect is
not undone. It then commits, because Retry rolls back what a failed run
staged, and the rotation at the provider has already happened. Tests:
`TestCalendarConnectionTestKeepsRefreshedTokens` in
`test_integration_health.py`. The disconnect case passed before the fix and
guards it.

#### INT2-46 — INFO — PayPal's signature check logged the exception text — ✅ FIXED

A transport failure's text can carry the request URL. The log now names the
exception type and the integration id. A `PayPalError` keeps its message,
which is written in the service and never carries provider text. The other
f-string log lines in `paypal_service.py` now pass their values as
arguments. Test: `TestSignatureCheckFailureLog` in `test_paypal_service.py`.

#### INT2-47 — Cosmetic — One save's busy state showed on another integration's dialog — ✅ FIXED

The connect, save and Salesforce-authorize busy state was one flag for the
page. With a save in flight for a closed dialog, the next integration's
dialog showed "Connecting…" with a disabled button. The busy state is now
kept per integration, like the Test buttons (INT2-33). Test:
`IntegrationsPage.test.tsx` → "shows one integration's pending save only on
that integration's dialog".

### Flagged — owner decisions (`KNOWN_LIMITATIONS.md`)

- **INT2-43 (LOW) — a generic webhook's URL is returned in full.** It is
  public config, while chat webhook URLs are encrypted and never returned.
  Encrypting it needs a migration of the stored rows and a "blank keeps the
  saved one" settings form.
- Re-verified, still as flagged:
  - INT2-13: an outage spends events' retries. A `CalendarTransient` is still
    recorded on the due row.
  - INT2-41: spent deletes are still not counted.
  - INT2-42: the Salesforce authorize route is still a GET.
  - INT2-25: the PayPal replay check still runs before the payment is
    recorded.
  - INT2-26: the Salesforce state still names no administrator, and its
    callback still does not re-check the permission.
  - INT2-27: Salesforce's refresh still keeps only the access token.
  - INT2-28: httpx's request line still carries the URL path, and the
    redaction covers named query parameters only.

### Open (not flagged)

- **LOW —** the iCal and webhook URLs use the page's origin. Fixing it needs
  a configured public base URL in an integrations response, which is a
  contract change for a cosmetic gain behind a proxy.
- **LOW —** an Outlook create whose response was lost, followed by a delete,
  orphans the copy. Graph has no idempotency key for event creation, so a fix
  means searching the calendar by a stamped property: a design change, not a
  local one.
- **LOW —** mapping rows a pass inserts after a disconnect stay behind. They
  are harmless, because a reconnect creates a new calendar, and removing them
  needs the disconnect and the pass to share a lock.

### Routes

Every route was read for its gate, its organization scoping, client
foreign keys (pitfall #14c) and secrets in its response:

- **`integrations.py` (12 routes).**
  - 10 are gated on `integrations.manage`, and each by-id route fetches the
    row filtered by the caller's organization (`_get_org_integration` or an
    inline filter).
  - `/connected` and `/weather/active-alerts` need only a signed-in member.
    They return status fields and public NWS text, scoped to the caller's
    organization.
  - No integration config schema carries an internal id, so there is no
    client foreign key to validate.
  - Responses pass config through `_sanitize_config`. Secrets live in
    `encrypted_config` and are never serialized. The exception is INT2-43.
  - The iCal feed token is returned only by the two `integrations.manage`
    routes that issue it.
- **`salesforce_sync.py` (9 routes).** Eight are gated on
  `integrations.manage`, and every query in them is filtered by the caller's
  organization. `/status` returns config fields only. The OAuth callback is
  public by design and checked against the signed state (INT2-26 stands).
- **Google and Outlook calendar OAuth.** Unchanged since pass 7. The start
  routes are gated on `integrations.manage`, and the callbacks are checked
  against the signed state.
- **Public webhooks (Salesforce, Documenso, Cal.com, PayPal, Zeffy).**
  - Each refuses with no secret configured and verifies its signature in
    constant time.
  - Each checks for a replay after the signature, and Salesforce also after
    validating the payload's shape.
  - The Salesforce inbound path only updates contacts, which is idempotent,
    so a redelivery after the 10-minute replay window applies the same
    values again (pitfall #36).
  - PayPal and Zeffy keep their unique keys (INT2-25 stands).
- **Public iCal feeds.** Both are rate-limited before any database work. The
  department feed compares the token's hash with `text_equals`.

### Completion gate

- Backend:
  - `flake8`, `black --check` and `isort --check-only` on the changed files:
    clean.
  - `scripts/mypy_ratchet.py`: 0 errors, matching the baseline.
  - `check_endpoint_permissions.py --strict`: 0 errors, 0 warnings.
  - 178 integration-related test files against `intranet_test`: 3507 passed,
    25 skipped (Docker), 1 failed. The failure was
    `test_integration_response_size_cap.py`, whose fake PayPal integration
    had no `id` for INT2-46's log line to name. Its fake now carries one, as
    every real row does; that file passes (26). After the last changes, the
    calendar, health, integrations, PayPal, Google and Outlook files were run
    again: 659 passed.
- Frontend:
  - `typecheck`, `typecheck:tests` and `eslint src --max-warnings 0`: clean.
  - `prettier --check` on the changed files: clean.
  - `npm run build` and the initial-bundle check: clean.
  - The integrations test files: 207 passed in 16 files.

## Pass 8 (2026-12-05) — pass 7's open list, sync write-back, and the connections screens: 13 fixed, 3 flagged

### Scope

The integrations backend had no commits since pass 7 beyond pass 7's own, so
this pass worked pass 7's open list and re-read the connections screens, the
detail page, the iCal panel and the historical-import page for stale
responses, double submits and error states that read as empty. Both reads were
delegated, and every finding was re-checked against the code before it was
recorded. Each fix has a test that was red on the unfixed code.
`check_endpoint_permissions.py --strict` reports 0 errors and 0 warnings; every
route is still gated on `integrations.manage`, and the OAuth callbacks on their
signed state.

### Fixed — backend

#### INT2-29 — MED — A calendar sync pass undid what was saved while it ran — ✅ FIXED

A pass loaded the integration, spent as long as the provider took, and then
wrote its stale copy of the config and secrets columns back. A disconnect made
during the pass got its cleared tokens and `calendar_id` back — for Outlook,
which cannot revoke a grant, a live refresh token stored after the disconnect.
A revoked grant seen after a disconnect marked the row failed, and settings
saved during the pass reverted.

The pass now records only what it owns (refreshed tokens, expiry, the
rate-limit pause, reconnect-required status). `_write_back` re-reads the row
under `with_for_update()` and applies those keys on top of it, and writes
nothing once the grant differs from the one the pass started with. Tests:
`TestChangesMadeWhileAPassRuns` in `test_calendar_sync_service.py`.

#### INT2-14 — MED — Calendar health read healthy while events were unpublished — ✅ FIXED (pushes)

A pass with spent push rows (failed, no next attempt) is now recorded as a
failure naming how many events could not be published. Spent deletes are not
counted; see the flag below. Tests: `TestStrandedEventsKeepTheIntegrationUnhealthy`.

#### INT2-30 — LOW — Generic webhook retries carried no delivery id — ✅ FIXED

Each delivery carries an `X-Webhook-Delivery` UUID, repeated on every retry, so
a receiver can drop a repeat (pitfall #36). The body and signature are
unchanged. Tests: `test_integration_delivery_p8.py`.

#### INT2-31 — MED — "Connect with Salesforce" left the admin on a raw JSON page — ✅ PARTLY FIXED

The authorize endpoint's three refusals (no Salesforce row, no Connected App,
a URL that cannot be built) now redirect to `/integrations?salesforce_error=…`.
A signed-out or unpermitted browser still gets the dependency's JSON 401/403;
see the flag below.

### Fixed — frontend

#### INT2-32 — LOW-MED — The Salesforce error toast printed the link's text — ✅ FIXED

The callback passes Salesforce's own `error` parameter through, and the toast
printed it word for word, so anyone could craft an `/integrations` link with
any text in it. Known codes now get a sentence each; anything else gets one
fixed message.

#### INT2-33 — LOW — One Test disabled every Test button and left the card stale — ✅ FIXED

The busy state is per integration, and the list reloads after a test, since the
backend records the test as a run.

#### INT2-34 — LOW — A late save closed and reset another integration's dialog — ✅ FIXED

The close and reset now happen only if the saved integration's dialog is still
the one open.

#### INT2-35 — LOW — An older list load could land last — ✅ FIXED

Only the newest of overlapping list loads writes.

#### INT2-36 — LOW — Five run types showed raw ids — ✅ FIXED

`webhook_delivery`, `calendar_sync`, `calendar_connect`, `zeffy_payment_sync`
and `weather_poll`, checked against every `record_integration_run` call, plus
the weather poll's `schedule` trigger.

#### INT2-37 — LOW — The detail page showed the previous integration — ✅ FIXED

A late answer for one integration no longer overwrites another's page, and the
old figures are cleared while the next loads.

#### INT2-38 — LOW — A failed historical-import load read "No imports yet" — ✅ FIXED

It shows `LoadFailedNotice` with Try again.

#### INT2-39 — LOW — Discard could be sent twice — ✅ FIXED

The button is disabled while its discard runs.

#### INT2-40 — LOW — A failed iCal link load showed the warning with no link — ✅ FIXED

It shows `LoadFailedNotice` with Try again.

### Flagged — owner decisions (`KNOWN_LIMITATIONS.md`)

- **INT2-13 (MED) —** the retry policy for a calendar outage.
- **INT2-41 (LOW) —** whether a spent delete keeps the card failing.
- **INT2-42 (LOW) —** whether Salesforce authorize moves to a POST start.
- INT2-25 to INT2-28 are unchanged.

### Open (not flagged)

- **LOW-MED —** chat times print as raw UTC; they are formatted on the
  backend (`slack_service.py`, `teams_service.py`, `discord_service.py`).
- **LOW —** the iCal and webhook URLs use the page's origin; no integrations
  response carries an absolute URL.
- **LOW —** the calendar connection test drops refreshed tokens.
  `_write_back` is the safe building block, but the connector interface does
  not expose the tokens to the test.
- **LOW —** an Outlook create whose response was lost, followed by a delete,
  orphans the copy.
- **LOW —** mapping rows a pass inserts after a disconnect stay behind;
  harmless, since a reconnect creates a new calendar.
- **INFO —** `paypal_service.py` logs `{exc}` in f-strings, which can carry
  httpx transport text. Formatted once, so pitfall #33 is not breached.
- **Cosmetic —** one save's "Saving…" shows on another integration's dialog.

### Completion gate

- Backend: `flake8` (with flake8-pytest-style), `black --check` and `isort` on
  changed files clean; `mypy_ratchet.py` 0 errors; 62 integration-related test
  files, 1167 passed. The unit job collects only the 5 unit tests in
  `test_integration_delivery_p8.py`.
- Frontend: `typecheck`, `typecheck:tests`, `eslint src --max-warnings 0`,
  build and the initial-bundle check clean; 18 integrations test files,
  213 tests passed.

## Pass 7 (2026-12-01) — OAuth, payment webhooks, chat delivery, and pass 6's open list: 6 fixed, 4 flagged

### Scope

Pass 6 named what it did not read. This pass read it:

- the OAuth endpoints and `calendar_oauth_common.py`;
- the PayPal and Zeffy webhooks and services;
- the Discord and Teams send functions;
- the historical-import pages.

It also re-checked every item on pass 6's open list; all are still present.
Both reads were delegated, and every finding was re-checked against the code
before it was recorded. Each fix has a test that was red on the unfixed code.

### Fixed

#### INT2-18 — MED — Microsoft 365 settings could not be saved — ✅ FIXED

The client ID is stored encrypted (INT2-16), so the settings form never shows
it and sent it blank. The schema required it, and a save merges only the
public config, so every settings save on a directory connected through the
screen was refused with 422.

- The client ID is now optional on a save, where an omitted key keeps the
  stored one.
- Connecting still requires it (`_CREDENTIALS_REQUIRED_TO_CONNECT`).
- The form sends a blank ID as omitted, and says "Leave blank to keep the
  saved ID".

Tests: `test_microsoft_365_settings_save.py`, and `IntegrationsPage.test.tsx`
→ "saves settings without the client ID it is never shown".

#### INT2-19 — MED — A failing integration read green "Connected" — ✅ FIXED

The list carries the backend's `health` verdict, which the frontend type did
not declare (pitfall #29). The card now shows "Failing" or "Recent failure",
with the same labels as the detail page, in place of "Connected". Test:
"does not call a failing integration connected".

#### INT2-20 — LOW-MED — A failed integrations load read "No integrations match your search" — ✅ FIXED

The list now says it could not be loaded, with Try again. Test: "says the
integrations could not be loaded instead of that none match".

#### INT2-21 — LOW-MED — A failed Cal.com bookings load read "No upcoming bookings", for good — ✅ FIXED

The failure was cached as an empty list, so reopening the panel never asked
again until a page reload. The panel now says the load failed, and the next
open asks again. Test: "says the bookings could not be loaded, and asks again
on the next open".

#### INT2-22 — LOW-MED — Delivered Teams and Discord messages were reported failed — ✅ FIXED

- Teams counted only 200. A Workflows (Power Automate) trigger answers 202,
  and Workflows is what replaces the retiring connector webhooks.
- Discord counted only 204, and a URL ending `?wait=true` answers 200.

The message posted, but Test said it failed and every send counted against
health. Both now accept any 2xx, as the generic webhook does. The 202 comes
from Microsoft's documentation; it was not reproduced, as this environment
has no network. Tests: `test_integration_delivery_p7.py`.

#### INT2-23 — LOW — A failed generic webhook logged its full URL — ✅ FIXED

These URLs often carry a token in the path, and a failure logged up to four
lines per event (pitfall #33). The log now names the host only. Test:
`test_integration_delivery_p7.py`.

### Flagged — owner decisions (`KNOWN_LIMITATIONS.md`)

- **INT2-25 (MED, payments) —** A PayPal webhook that fails partway is
  answered as a duplicate when PayPal retries it, so the payment is not
  recorded by the webhook.
- **INT2-26 (LOW, auth) —** The Salesforce OAuth flow is weaker than the
  calendar flows:
  - the state names no administrator;
  - the callback does not re-check the permission;
  - the state is not single-use;
  - the audit event has no user.
- **INT2-27 (LOW) —** A rotated Salesforce refresh token is thrown away.
- **INT2-28 (MED, security) —** A chat or webhook URL still reaches the logs
  through httpx's own INFO request line, which carries the full path. The
  existing redaction covers named query parameters only. This affects the
  Slack, Discord and Teams webhook URLs as well as the generic webhook, so
  INT2-23 closes only the service's own log lines.

### Open (not flagged)

Still open from pass 6:

- **MED:**
  - INT2-13 (a calendar outage strands events);
  - INT2-14 (health reads healthy);
  - "Connect with Salesforce" can leave the admin on a raw JSON page.
- **LOW-MED:**
  - chat times print as raw UTC;
  - a sync pass writes back settings changed while it ran. A disconnect
    during a pass also restores the cleared tokens, which for Outlook leaves
    a live refresh token stored after the disconnect.
- **LOW:**
  - an Outlook create whose response was lost, followed by a delete,
    orphans the copy;
  - generic webhook retries carry no delivery id.
- **LOW, frontend:**
  - the Salesforce error toast prints the URL parameter;
  - one Test disables every Test button, and Test does not refresh the card;
  - closing a dialog mid-save can reset another form;
  - five operation ids render raw on the detail page;
  - the iCal and webhook URLs use the page's origin.

New this pass:

- **LOW —** the calendar connection test drops the tokens it refreshes, so a
  refresh token the provider rotated during the test is lost. A fix that
  stored them in the test was written and then withdrawn after review: the
  endpoint saves the whole credential column, so a disconnect made while the
  test was running would be undone and a cleared Outlook refresh token
  restored. A failed retry also rolls the write back. A safe fix has to lock
  the row or check a connection version.

- **LOW —** a failed historical-import list load reads "No imports yet".

### Verified good ✅

- **Calendar OAuth:**
  - the state is signed, purpose-bound and expiring, with a nonce
    double-submitted in an httpOnly cookie;
  - the pending attempt is single-use and encrypted;
  - PKCE uses S256;
  - the administrator's permission is re-checked against current members;
  - the redirect URIs are pinned;
  - a failed connect revokes the grant.
- **Tokens:** stored through `set_secret`, and `invalid_grant` maps to
  "reconnect required".
- **PayPal:** the signature is verified through PayPal's API and fails closed,
  the API host comes from an allowlist, a currency mismatch never
  auto-settles, and the unique key handles the race.
- **Zeffy:**
  - the HMAC is checked in constant time within a 5-minute window;
  - the payment is re-read with the department's key, the row is locked, and
    there is a savepoint plus a unique key;
  - stale reads are refused, and an outage answers 503.
- **Discord and Teams:** the URL is checked at send time with a pinned
  address, the size and time are capped, and no URL is logged.
- **Frontend:**
  - the connect dialog has an inert scrim (#31) and a reachable height (#21);
  - there is no `window.confirm`;
  - double submits are guarded;
  - optional fields use `||` (#1);
  - permissions are gated as the backend gates them.

### Completion gate

- Backend:
  - `flake8`, `black --check` and `isort --check-only` on the changed files:
    clean.
  - `scripts/mypy_ratchet.py`: 0 errors, matching the baseline.
  - `check_endpoint_permissions.py --strict`: 0 warnings.
  - The 54 integration, Microsoft 365, Teams, Discord, webhook, calendar,
    Salesforce, PayPal, Zeffy, Cal.com, Documenso and directory test files:
    860 passed.
- Frontend:
  - `npm run typecheck` and `npm run typecheck:tests`: clean.
  - `eslint src --max-warnings 0` and `prettier --check`: clean.
  - `vitest run` on the integrations pages and components: 196 passed in 16
    files.
- Docs link check: 0 broken links.

---

## Pass 6 (2026-11-26) — the connectors' delivery and sync logic, and the connections screen: 4 fixed, 3 flagged, 2 MED defects open

### Scope, stated plainly

Pass 5 read the connect, save and disconnect handlers. This pass read the
connectors' own delivery and sync logic:

- calendar sync (Google, Outlook, iCal);
- outbound chat notifications and generic webhooks;
- the QuickBooks, Zeffy and PayPal syncs;
- connection health.

It also read `IntegrationsPage.tsx` beyond its handlers. Six backend findings were reproduced first against the real database. Every fix has a test that failed on the unfixed code.

**Not read:**

- the OAuth endpoints' bodies and their `*_oauth_service.py`;
- `paypal_service.py` beyond amount parsing, and the body of `zeffy_service.py`;
- the Discord and Teams send functions in detail;
- the historical-import pages beyond a sweep;
- how long Intuit and Graph keep their dedupe keys (no network access).

### Fixed

**INT2-9 — HIGH — Saved settings were damaged by the secret mask — ✅ FIXED**

- `_sanitize_config` masks any key whose name contains "auth", "secret", "key"…, including values that are not secrets.
- `oauth_enabled` (a boolean) came back as bullets, so the Claude settings form opened it unticked, and any settings save turned members' own MCP sign-in off behind a "saved" toast.
- The Microsoft 365 `client_secret_expires_on` date came back as bullets and was sent back as an invalid date, so those settings could never be saved.
- A boolean is no longer masked, and the expiry date is exempted by name. Secret strings are still masked.

**INT2-10 — HIGH — A Microsoft 365 directory connected through the screen could not work — ✅ FIXED**

- Connecting stores `client_id` encrypted (`SECRET_CONFIG_KEYS`), but `directory_for` read it from public config.
- So Test and every account creation failed with "missing its tenant ID, client ID or client secret". The provisioning tests had built the row by hand with the id in public config, which hid it.
- It now reads the encrypted value first, and public config for rows set up before.

**INT2-11 — MED — Draft events were announced to chat; publishing announced nothing — ✅ FIXED**

- Creating an event sent it to Slack, Discord, Teams and the generic webhooks even as a draft, so the draft's title went out early and the published event never did.
- Drafts are now skipped at creation and announced when published.

**INT2-12 — MED — Every training record was announced as a completion — ✅ FIXED**

- A record defaults to "scheduled", and a scheduled, cancelled or failed record posted "<member> completed <course>" to a third-party channel.
- Only a completed record is announced. Whether training records should go to chat at all is INT2-15.

### Open defects (recorded in `docs/KNOWN_LIMITATIONS.md` so they are not lost)

- **INT2-13 (MED) — A calendar outage permanently strands the soonest events.**
  - Each pass charges a provider outage against the first due event's retry budget, and upcoming events go first.
  - After a few hours' outage the next days' events sit "failed" with no further attempt, and nothing resets them: not the provider returning, not a reconnect, not Retry.
  - Reproduced: a 4-hour outage left the next four days' events unpublished.
  - Local fix: do not count a transient failure, or reset failed rows after a successful pass.
- **INT2-14 (MED) — Calendar health reads healthy while events are unpublished (pitfall #29).**
  - A pass with no new failure counts as success, so the pass after an event's last attempt resets health to healthy and the error count to 0.
  - At the real cadence, a persistently failing event never reaches "failing". Retry on the card is a connection test that also zeroes the count.

### Flagged for the owner

- **INT2-15 (LOW) — Should training records be announced to chat at all?** The message names a member and a course to a third-party service.
- **INT2-16 (LOW) — Is a Microsoft 365 client ID a secret?**
  - It is stored encrypted, so the settings form can never show it. The form then sends it blank, which the server refuses: the open frontend item below.
- **INT2-17 (LOW) — Chat settings nothing reads (pitfall #19).**
  - `SlackConfig.event_types`, `DiscordConfig.event_types`, `SlackConfig.channel` and `TeamsConfig.channel_name` are accepted and stored but never used.
  - Remove them, or wire them; the owner earlier chose not to add trigger selection.

### Open (not flagged)

- **MED — Microsoft 365 settings send `client_id: ''`.** The ID is never echoed (INT2-16), so a settings save is refused with 422 "client ID is required". The fix is `msClientId.trim() || undefined` with a "leave blank to keep" placeholder, as Salesforce does. It was not made without a page test, which needs a connected directory and admin access in the mocks.
- **MED — The integration card shows a green "Connected" while the backend reports it failing.** The list carries `health`, which the frontend type does not declare (pitfall #29).
- **MED — "Connect with Salesforce" can leave the admin on a raw JSON page.** The authorize endpoint raises 400 or 401 to a top-level navigation.
- **LOW-MED — Chat messages print times as raw UTC ISO strings.**
- **LOW-MED — An event moved more than 30 days into the past leaves its old copy in the calendar.**
- **LOW-MED — A calendar sync pass can write back settings an admin changed while it ran,** such as turning descriptions off.
- **LOW — Other items:**
  - An Outlook create whose response was lost, followed by a delete, orphans the copy.
  - The calendar connection test drops refreshed tokens.
  - Generic webhook retries carry no delivery id (pitfall #36).
  - On the frontend:
    - the Salesforce error toast prints the URL parameter verbatim;
    - Test does not refresh the card, and one test disables every Test button;
    - closing a dialog mid-save can reset another integration's form;
    - the detail page shows raw operation ids;
    - the iCal and webhook URLs use the page's origin.

### Mechanical checks

- **Route gating:** 16 routes.
  - `integrations.py` (12): 10 `integrations.manage`, plus the connected-status list and active weather alerts, which are sign-in only and read-only.
  - The calendar OAuth start routes need `integrations.manage`. Their callbacks are public by nature and state-verified (INT-27).

### Completion gate (pass 6)

| Check                                                             | Result                                                          |
| ----------------------------------------------------------------- | --------------------------------------------------------------- |
| integration, Microsoft 365, event, training-record, webhook tests | 14,040 passed, 24 skipped, 1 failed — see below                 |
| new tests                                                         | ✅ 7 backend (2 real database files, 1 unit file); failed first |
| `flake8` / `black` / `isort` (changed files)                      | ✅ clean                                                        |
| mypy ratchet                                                      | ✅ 0 errors, matching the baseline                              |
| endpoint docstring permissions check                              | ✅ 0 warnings                                                   |

The one failure was `test_outreach_feedback_notice.py::TestDelivery::test_a_department_that_switched_the_template_off_sends_no_email`, in outreach code this change does not touch. It passed on a rerun of its file (17 passed) and again with the 87 files that run before it in the same order (380 passed). That run overlapped a second process probing the same local test database, so a clash between the two is the likeliest cause. CI's integration job runs the test again on this head.

---

## Pass 5 (2026-10-16) — two ways the connection status could be made untrue (2 fixed, 1 constant removed, 2 flagged)

Lens for this pass: the surface added since pass 4 in August (Google Workspace, Claude
MCP, PayPal, NFC ID cards, the health / sync-history / retry-sync routes), the update
discipline the B4–B11 passes applied, and an AST dead-code scan that counts `tests/` as
a reference source. This module is different from the rest of the rotation: it has no
`apply_updates` path (the only thing an update writes is a JSON `config`, validated per
type by `INTEGRATION_CONFIG_SCHEMAS`), so the null-on-NOT-NULL lens is not applicable and
what was driven over HTTP instead was the **status lifecycle** — connect, disconnect and
the config merge — against the real schema, all nine routes inventoried
(`integrations.manage` on every one but `/connected`, which projects status only).

### INT2-1 — MEDIUM — `POST /{id}/disconnect` turned a `coming_soon` integration into a connectable one — ✅ FIXED

`connect_integration` refuses a row whose status is `coming_soon` ("This integration is
not yet available"). `disconnect_integration` had no such check and wrote
`status = "available"` unconditionally, which is precisely the value the connect gate
lets through. Reproduced over HTTP: `connect` on Zapier → 400; `disconnect` → 200 and the
row reads `available`; `connect` again → **200, connected and enabled**, for an
integration (Zapier, Active911, WhatsApp, NFIRS, NEMSIS, ePCR…) that has no service
behind it. Reachable with `integrations.manage` and two requests; the UI never offers
Disconnect on such a row, so it needs a direct client, but it defeated the one control
that keeps the catalog's unreleased entries inert and left a "connected" badge on a
feature that does nothing. Fixed in the handler: a `coming_soon` row answers 400 with
the same message `connect` uses, before any write. A released integration still
disconnects (control test).

### INT2-2 — LOW/MED — a chat or webhook integration could be "connected" with no destination — ✅ FIXED

`SlackConfig` / `DiscordConfig` / `TeamsConfig` type `webhook_url` as a plain `str`, and
`GenericWebhookConfig.url` likewise, so `""` passes the schema; a blank secret is a
control value (`_extract_secrets` drops it: "keep the stored one"). On a **first**
connect there is no stored one. The Connect button in `IntegrationsPage` is not disabled
on an empty field, so clicking it produced a success toast, `status="connected"`,
`enabled=true`, and an integration whose every send fails with "No webhook URL
configured" (confirmed for all four types: `connect` 200, then `test-connection` →
`{"success": false, "message": "No webhook URL configured"}`).

Fixed server-side with `_require_destination`, called after validation on connect, and
on update for an already-connected row: the effective URL must be non-blank, where
"effective" follows how each key is really merged — a secret is the supplied value or
else the stored secret (so a reconnect after a disconnect, or a blank on a connected
row, still means _keep_), and the generic webhook's `url`, which is **public** config, is
the supplied value when sent, so a blank there is rejected rather than silently
overwriting the stored URL in the `{**stored, **public}` merge (found by the reconnect
control test failing on the first draft). 422 with "Enter the webhook URL for Slack".
Frontend unchanged: the error reaches the existing toast through `getErrorMessage`.

Tests: `tests/test_integrations_lifecycle_integration.py` (22). 11 refusal cases fail on
the unmodified endpoint; the 11 controls — released integration still disconnects, a
destination connects, reconnect keeps it, blank-means-keep on a connected PATCH, an
integration with no destination (iCal) still connects, a non-URL edit of a connected
generic webhook still saves — pass either way.

### INT2-3 — LOW/MED — credential-based integrations also connect with no credentials — ✅ FIXED (2026-10-27)

> **Fixed (owner decision: require the credentials at connect).** PayPal,
> Documenso, Cal.com and Salesforce now refuse to connect without their
> credentials; see `docs/KNOWN_LIMITATIONS.md` (INT2-3).

The same first-connect gap exists for PayPal, Documenso, Cal.com and Salesforce: `connect`
with an empty (or minimal) config returns 200 and marks them connected and enabled, and
`test-connection` then reports "PayPal client ID and secret are required" / "No Documenso
API token configured" / "No Cal.com API key configured" / "Salesforce client credentials
are not configured". Unlike a chat webhook, these have defaults for everything but the
credential and a deliberate two-step ("connect, then test") is arguable, so requiring
credentials at connect is a product call, not a clear bug. Mirrored to
`docs/KNOWN_LIMITATIONS.md` (INT2-3) with the options.

### INT2-4 — LOW — `ensure_catalog` only inserts, so a catalog edit never reaches an existing organization — 🚩 FLAGGED (owner decision)

`ensure_catalog` adds a row for a type the organization lacks and never touches an existing
one, and no migration reconciles them (no revision mentions `coming_soon`). A catalog entry
that is later promoted from `coming_soon` to `available`, demoted the other way, or reworded
therefore stays as it was seeded for every existing department; only new organizations see
the change. The git history of the catalog was squashed into one commit, so whether any entry
has actually drifted could not be established from it. Fixing it means deciding which columns
the catalog owns (status, description, category) and writing a reconciliation — and a status
reconcile can flip a row a department sees as connected — so it is flagged, not applied.

**✅ Resolved 2026-11-05 (owner decision 2026-11-01: reconcile chosen columns).** The
catalog owns `name`, `description` and `category`, and `status` only between `available`
and `coming_soon`; a connected or errored row keeps its status. Migration `7c41e9a2b6d8`
settled existing rows and `ensure_catalog` now reconciles on every list. See
`docs/KNOWN_LIMITATIONS.md` (INT2-4).

### INT2-5 — INFO — unused `COLOR_RED` in the Discord sender — ✅ REMOVED

The scan (counting `tests/`, `scripts/` and `alembic/`) over the endpoints, health service,
schemas, model and every module in `integration_services/` found one unreferenced name:
`COLOR_RED` in `discord_service.py`, a palette entry nothing used. Removed. No `# noqa`
suppressions exist in the integrations code.

### Verified good ✅ (this pass)

- **INT-1 / INT-3 / INT-4 still hold** (re-read, and the suites that pin them pass):
  `assert_outbound_url_safe` at store and send time, the `integrations.manage` gate on every
  config route with `/connected` registered first and status-only, and `exclude_unset` in
  `_validate_config`.
- **Org scoping.** Every by-id read and write filters `organization_id`
  (`_get_org_integration` for the health routes); the sync-history query filters both
  `integration_id` and `organization_id`; `ensure_catalog` is keyed on the caller's org.
- **Retry Sync.** Row lock held across the cooldown check and the run row, a 60 s
  per-integration cooldown plus a per-IP limit, 409 when not connected, the failed run's
  staged writes rolled back before the result is recorded.
- **Audit.** Update writes its entry in the same transaction (and requires it for the
  Claude MCP type); connect and disconnect log after commit, best-effort — consistent with
  the other integrations, and unchanged.
- **Google Workspace** connect, update and disconnect are all behind
  `_require_google_workspace_admin` (`admin.access`), and `_check_google_workspace_ready`
  runs on both connect and update.

### Not read (scope, stated plainly)

`salesforce_sync.py`, `calcom_sync.py` and the public inbound webhook routers were covered by
the INT-27 security review (2026-09-06) and not re-read; the individual connector services
were scanned for dead names only, not read for delivery logic; `IntegrationsPage.tsx`
(2,500 lines) was read at its config builder, connect, save and disconnect handlers.

### Completion gate (pass 5)

| Check                                        | Result                                                              |
| -------------------------------------------- | ------------------------------------------------------------------- |
| `flake8 app/ tests/`                         | ✅ exit 0, no output                                                |
| `black --check app/ tests/`                  | ✅ 1755 files unchanged                                             |
| `isort --check` (changed files)              | ✅                                                                  |
| Related backend suites (9 integration files) | ✅ 247 passed                                                       |
| New file                                     | ✅ 22 pass; 11 fail without the fix; 0 under the unit job's markers |
| `check_route_permissions.py --strict`        | ✅ 0 errors, 0 warnings                                             |
| Frontend                                     | n/a — no frontend change                                            |

---

## Pass 4 (2026-08-09) — invariants re-verified; one cross-reference note updated

No code change. Re-verified the module's guards hold:

- **INT-1 send-time SSRF intact** — `assert_outbound_url_safe` appears at **2**
  sites (store + send) in every channel service (slack/discord/teams/webhook/calcom),
  re-resolving the host and asserting a public IP before each POST.
- **INT-3 read-permission gate intact**; **INT-4** `exclude_unset` config merge
  intact; **latent-500 lens N/A** (config is JSON, no enum columns);
  **E712-free** across the package and endpoints.

**Cross-reference correction (B11 has now converged):** pass 2 recorded INT-1's
send-time guard as "more robust than B11's push fix," because at the time B11 could
only flag DNS rebinding as a residual — it couldn't re-resolve at send without
breaking its `127.0.0.1` delivery-test harness. **That gap closed in this
session's B11 pass 4:** `PushService._send_one` now calls the same
`assert_outbound_url_safe` at send time (gated to production/staging so the
loopback wire-format tests still run). The two outbound surfaces now use the
identical send-time SSRF re-check; the "more robust than push" note is superseded.

**Still flagged (unchanged):** INT-5 (the `KNOWN_WEBHOOK_DOMAINS` allowlist stays
uninvoked — an owner behavior decision; INT-1 covers the internal-IP case
regardless).

**Completion gate (pass 4):** no code changed; `flake8` 0 · `black --check` clean ·
`tsc --noEmit` n/a.

---

## Pass 3 (2026-08-09) — verified clean; INT-3 resolved earlier this session

No code change this pass — the module is clean and INT-3 (the last substantive open
finding) was **resolved earlier this session** via the owner read-permission decision
(full config `list`/`get` now require `integrations.manage`; a new
`GET /integrations/connected` status-only projection keeps the cross-module
`useConnectedIntegrations` flow working). Re-verified this pass:

- **INT-1 send-time SSRF holds** — `assert_outbound_url_safe(...)` is called at the
  outbound-send boundary in every channel service (teams/webhook/slack/discord/calcom),
  not just at store time, so a stored URL is re-checked before each POST.
- **INT-3 gate holds** — the config `list`/`get`/`connect`/`disconnect`/`update`/
  `test-connection` endpoints are all `integrations.manage`; `/connected` is registered
  before `/{integration_id}` (verified) and readable by any org member.
- **INT-4 holds** — `_validate_config` emits only the caller-supplied keys
  (`exclude_unset`), so a PATCH doesn't reset omitted config fields.
- **Latent-500 lens N/A** — the integration model has **no** enum columns (config is
  JSON validated per-type by `INTEGRATION_CONFIG_SCHEMAS`); no free-string→ENUM path.
- **E712-free** across the `integration_services` package and the endpoints.

### INT-5 — LOW — Uninvoked webhook allowlist + dead params — 🚩 FLAGGED (unchanged)

`KNOWN_WEBHOOK_DOMAINS` + `validate_integration_url(..., allow_known_only=True)` remain
uninvoked (no caller passes `allow_known_only=True`), so a chat `webhook_url` is checked
only for "resolves to a public IP", not "is actually hooks.slack.com / discord.com /
…". Enabling the allowlist would harden this but could reject legitimately-proxied
setups — an owner behavior decision, not a drive-by. INT-1's send-time check covers the
internal-IP case regardless. `allow_known_only` is a functional (not dead) param — the
switch to turn the allowlist on — so it stays.

---

## Pass 2 (2026-08-08, against freshly-merged main) — no code change

Run after the 144-commit merge, which brought integration-relevant code to
review: a parallel INT-4 fix (`918e0b3`, converged with pass 1 — the endpoint
now returns `model_dump(exclude_unset=True)`) and a **new PayPal integration**
(`2c5cff6`: `paypal_service.py`, the public `paypal_webhook.py`, storefront
reconciliation).

**Standing fixes re-verified.** INT-1's send-time `assert_outbound_url_safe` is
intact on all five outbound senders (slack/discord/teams/webhook/calcom). Worth
noting for cross-reference: that guard is **more robust than B11's push fix** — it
re-resolves the hostname and asserts a **public IP at send time**
(`_assert_hostname_resolves_public`), closing the DNS-rebinding TOCTOU window that
B11's `validate_push_endpoint` could only flag as residual (push can't re-validate
at send without breaking its 127.0.0.1 delivery-test harness). INT-4 converged;
update-bypass remains clean (config is merged via `exclude_unset`, not a blind
`setattr`); no unpopulated `*_name` response field (`channel_name` is user-supplied
config, not enrichment).

### New PayPal integration — reviewed, verified good ✅

- **No outbound SSRF:** `api_base(environment)` resolves the API host from a fixed
  `{sandbox, live}` dict (defaulting to sandbox), so the PayPal base URL is never
  client-controlled — unlike the chat webhooks, there's nothing to point at an
  internal host.
- **Secrets:** `client_secret` is read from the integration's **encrypted secret
  column** (`get_secret`) first, config only as fallback; never echoed in a
  response.
- **Inbound webhook fails closed, exemplary:** `POST /public/paypal/webhook` is
  rate-limited, resolves the integration, then calls PayPal's own
  `verify-webhook-signature` API and `raise 401` `if not verified`;
  `verify_webhook_signature` returns **False** on a missing `webhook_id`, missing
  signature headers, any exception, or a non-2xx PayPal response — trusting only an
  explicit `verification_status == "SUCCESS"`. Duplicate deliveries are ignored
  (idempotent). The `cert_url` is forwarded to PayPal for validation, not fetched
  server-side, so no SSRF there either.
- The storefront **reconciliation** logic (`storefront_service.py`, +274 L) is
  payment-matching depth that belongs to a storefront (A1) pass, not the
  integration lens; noted for that rotation.

### Flagged items (unchanged)

INT-3 (list/get reads on bare `get_current_user` — needs a dedicated
`integrations.view` permission because the list is consumed cross-module) and
INT-5 (the uninvoked `KNOWN_WEBHOOK_DOMAINS` chat-webhook allowlist + cosmetic dead
params) both stand, in `KNOWN_LIMITATIONS.md` / here.

**No code changed.** The integrations core is mature (INT-1/2/4 done) and the new
PayPal surface is well-built; the verifications are the deliverable.

---

## Pass 1 (2026-08-06)

**Prefix:** `INT2` · **Iteration:** B12 · **Reviewed:** 2026-08-06

**Backend:** `endpoints/integrations.py` (551 L), `salesforce_sync.py`,
`calcom_sync.py`, `public/integrations_webhook.py`,
`services/integration_services/*` (~3,700 L), `schemas/integration.py`,
model `models/integration.py`
**Prior audit:** `docs/module-audit/integrations.md` (iteration 12) — INT-1
(send-time SSRF) and INT-2 (OAuth error reflection) fixed; INT-3 (read gating),
INT-4 (PATCH config reset), INT-5 (allowlist/dead code) left open.

---

## Scope

Tier B: the three open findings. The security pass had already hardened the
external-service surfaces (send-time SSRF re-validation, OAuth state validation,
inbound-webhook HMAC + fail-closed, no secret exposure, tenant isolation) — those
were re-confirmed, not re-derived. This pass fixed the one clear data-integrity
bug (INT-4) and re-assessed the two flagged items.

## Findings

### INT-4 — MEDIUM — PATCH update silently reset omitted config fields to schema defaults — ✅ FIXED

`_validate_config` returned `schema_cls(**config).model_dump()`, which re-emits
**every** schema field at its default. Both `connect_integration` and
`update_integration` then merge that over the stored config
(`{**stored, **public_config}`). So a partial PATCH — say, changing only
`sync_direction` — silently overwrote every omitted field (`match_strategy`,
`graceful_fields`, `auto_sync_enabled`, …) with its schema default. A Salesforce
integration set to `match_strategy="email_lastname"` would quietly revert to
`"email"` (which _adopts_ pre-existing Contacts) the next time any other field was
edited — a real data-integrity / behavior regression, config-shaped, not a leak.
A secondary effect: empty secret-named defaults (`client_secret=""`) were emitted
and, being falsy, fell through `_extract_secrets` into **public** config.

**Fix:** `_validate_config` now returns `model_dump(exclude_unset=True)` — only the
keys the caller actually supplied. Construction still enforces required fields and
validators (unchanged); omitted keys keep their stored value through the handler's
existing merge. **Verified safe end-to-end:** every service reads config with
`config.get(key, default)` (e.g. `get("match_strategy", DEFAULT_MATCH_STRATEGY)`,
`get("auto_apply_payments", True)`), and each read-time default matches the schema
default — so a partial stored config stays usable and fresh-connect behavior is
unchanged. **1 regression test added** (`test_omitted_fields_not_reemitted`):
a Salesforce partial config returns exactly its supplied keys, with
`sync_direction`/`graceful_fields`/`client_secret` absent.

### INT-3 — LOW-MED — `list`/`get` reads not gated by a manage/view permission — ✅ RESOLVED (owner decision, 2026-08-09)

`list_integrations` / `get_integration` used bare `get_current_user`, so any
authenticated member read every integration's **non-secret** config (instance_url,
field_mappings, api_base_url). The complication was that the integration list is
consumed cross-module (`useConnectedIntegrations` in the membership-pipeline
meeting-config) gated on _those_ permissions — so a blanket `integrations.manage`
gate on the read would silently break those flows. **Fix (the "minimal projection"
option):** the full config `list`/`get` now require `integrations.manage`, and a new
`GET /integrations/connected` returns only `integration_type`/`status`/`enabled`
(no URLs, mappings, PHI flags, or secrets) for any authenticated org member. The
`useConnectedIntegrations` hook was repointed to it (`getConnectedIntegrationStatus`),
so cross-module callers keep working without the integrations-admin permission.
`/connected` is registered before `/{integration_id}` so the literal path wins.
Covered by `frontend/src/hooks/useConnectedIntegrations.test.ts`.

### INT-5 — LOW — Unused allowlist + dead params — 🚩 FLAGGED (unchanged)

- `KNOWN_WEBHOOK_DOMAINS` + `allow_known_only=True` in `url_validator.py` remain
  uninvoked, so a chat `webhook_url` is checked only for "resolves to a public IP,"
  not "is actually hooks.slack.com / discord.com / webhook.office.com." Enabling
  the allowlist would harden this but could reject proxied setups (behavior change).
  INT-1's send-time check still covers the internal-IP case regardless.
- Unused `request: Request` params on several endpoints, and `client_id` listed in
  `SECRET_CONFIG_KEYS` (harmless — `_SECRET_KEY_PATTERN` wouldn't redact it if it
  reached public config). Cosmetic; not flake8 errors. Left for a batch cleanup to
  avoid churning endpoint signatures in a security-focused pass.

## Verified good ✅ (re-confirmed)

- INT-1 send-time `assert_outbound_url_safe` on all three chat senders + Cal.com;
  INT-2 OAuth `error` now `quote`-encoded. Both hold.
- No secret exposure (separate encrypted column + `_sanitize_config` redaction);
  OAuth callback validates signed JWT state + httpOnly nonce, loads integration by
  id AND org; inbound webhook HMAC uses `compare_digest` and fails closed on a
  missing secret; every by-id path filters `organization_id`.

## Documentation

`docs/module-audit/integrations.md` updated: INT-4 resolved; INT-3/INT-5 stand.

## Future development

1. **INT-5** — enable the chat-webhook domain allowlist; batch-remove the unused
   `request` params; drop `client_id` from `SECRET_CONFIG_KEYS`.

## Completion gate

| Check                      | Result                                                                                                                                                    |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `flake8` (endpoint + test) | ✅ 0 violations                                                                                                                                           |
| `black --check`            | ✅ unchanged                                                                                                                                              |
| `tsc --noEmit`             | ✅ n/a — no frontend change                                                                                                                               |
| backend tests              | ✅ `test_integrations_security` **50 passed** (+1 new); `test_integration_services` + `test_salesforce_sync` **88 passed**. No DB needed for these files. |
