# Application Review — Public Portal (Tier B)

**Prefix:** `PP2` · **Iteration:** B26 · **Reviewed:** 2026-08-06 (pass 1),
2026-08-08 (pass 2), 2026-08-09 (pass 3), 2026-08-09 (pass 4),
2026-10-31 (pass 5), 2026-11-30 (pass 6), 2026-12-03 (pass 7)

## Pass 7 (2026-12-03) — the portal's own edges, and the website's History pages (5 fixed, 1 flagged)

Lens for this pass: the delta since pass 6. That delta is mostly the public website's
Minutes, Support and History pages (`site.py`, `public_site_history.py`, the History
signed links). It also includes what pass 6 left unread: the portal API's event
listing and the API Keys tab against the response it renders. A separate reader went
through the new website code for disclosure, switch, XSS and correctness defects and
found **no record leaking to an anonymous visitor and no XSS**. Each fix below has a
test that went red on the unfixed code first.

### Fixed

- **PP7-1 — LOW — `/public/v1/events/public` answered 500 for a huge offset.**
  `offset` had a floor and no ceiling. A key holder sending `offset=10**20` got a
  MySQL 1064 and a 500. It is now capped at 100,000, like the other public routes, so
  the request is a 422 that never reaches the database
  (`test_public_portal_events_offset_bound.py`).
- **PP7-2 — LOW — the API Keys tab hid a key's expiry.** A key's `expires_at` was
  never shown, so an admin could not see a key about to lapse. A key nothing had used
  read "N/A". The table and the phone cards now show Expires and Last used, and both
  read "Never" when unset (`APIKeysTab.test.tsx`). The new column was re-measured with
  `table-fit-public-portal-wide.spec.ts` in Chromium at every width.
  - **Type correction.** `PublicPortalAPIKeyCreated` extended the list row, but
    `POST /api-keys` returns `PublicPortalAPIKeyCreatedResponse`. That response has no
    `effective_rate_limit`, `last_used_at`, `is_expired`, `organization_id` or
    `created_by`, so the type claimed fields that read `undefined`. It now declares
    what the response carries, and the hook test's fixture was trimmed to match.
- **PP7-3 — MED — a non-ASCII file link answered 500.** History's `verify()` encoded
  the token as ASCII and compared signatures with `hmac.compare_digest`. Both raise on
  a non-ASCII string. The portal's route is protected by a pattern, but the website's
  `/public-site/history/files/{token}` route is not, so `%C3%A9.x` answered 500
  whatever the website's state. The module promises a bare 404 for every failure.
  `verify()` now refuses a non-ASCII token before either call, which covers both
  routes. (`test_public_site_history_review_p7.py`)
- **PP7-4 — LOW — article dates were UTC dates.** `_article_brief` and
  `_article_record` wrote `published_at.date()`. An article published at 20:30 on
  2 December in New York therefore read 3 December. Both now convert to the
  department's zone first, as the minutes pages do.
- **PP7-5 — LOW — an early timeline decade got the API's JSON 422.**
  `/history/timeline` limited `decade` to 1700 or later, but History's own dates have
  no such floor. An archive reaching back to the 1640s linked a page that answered
  with a JSON validation error. The bounds are now 0–9990, and a decade with no
  entries is the website's Not Found, as before.

### Flagged

- **PP7-6 — LOW — every History page loads the whole public archive.**
  `HistoryPublicService.records()` loads every public row of every part that is
  switched on, then pages the result in Python. Each website History page and the
  sitemap call it, and so do the portal's History routes. Article lists add one
  media query per article, and an article's PDF is rendered again on each request.
  This is acceptable for one department's archive. Caching or SQL paging is an owner
  decision (`KNOWN_LIMITATIONS.md` → Public Portal — Decision From App Review B26
  Pass 7).

### Not done

- A malformed `page` or `decade` on any website page (`?page=abc`) still gets the
  app's JSON 422 rather than the website's Not Found. Changing that means a
  validation handler for the website's routes alone, which is broader than this
  pass.
- iCal line folding for long event descriptions in the calendar feed was not
  revisited.

### Completion gate

- Backend:
  - flake8 and black are clean on the changed files.
  - The new unit tests pass, plus 460 in the public site, History and portal suites.
- Frontend:
  - `npm run typecheck` and `npm run typecheck:tests` are clean.
  - The public-portal Vitest suite passes (101).
  - The API Keys table-fit spec passes in Chromium with `--repeat-each=2`.

## Pass 6 (2026-11-30) — a new key's secret could be lost, and the admin screens' load and filter states (5 fixed, 4 flagged)

Lens for this pass: the delta since 2026-10-31, which brought the new public website
(`site.py`, the Public Website screen) plus guest, calendar and legal changes. I then
read the in-scope public routes and services in full, and the admin screens against
the endpoints they call. The webhook receivers, finance approvals, forms, history,
minutes and shift evaluations belong to their features' reviews. Each fix has a test
that went red on the unfixed code first.

### Fixed

- **PP2-3 — MED — a new API key's secret could be lost for good.** Creating a key
  refreshes the list. If that refresh failed, the tab swapped itself for its error
  box, which held none of the dialogs, so the dialog that shows the secret once never
  rendered. The result was a live key nobody could read. The dialogs now render in
  every state, and the error box has a Try again (`APIKeysTab.test.tsx`).
- **PP2-4 — MED — the Access Logs filters fought the user.** Every filter change
  swapped the whole tab for a spinner while it refetched, so the IP and endpoint boxes
  lost focus after each character, and the tab fetched twice per change. "Not
  Flagged" (`false`) was turned into "All" by `|| undefined`.
  - The spinner is now for the first load only.
  - The duplicate refetch is gone, and only the latest request may write.
  - A failed load shows inline with a retry.
  - `false` is kept (`AccessLogsTab.test.tsx`, new).
- **PP2-5 — LOW/MED — a failed config load read as "Portal Disabled".** The header
  showed Enable Portal and the disabled banner. The Configuration tab drew its default
  limit of 1000, and Save would have written that over the stored value. Both now say
  the load failed and offer Try again (`ConfigurationTab.test.tsx`,
  `publicPortal.w76.test.tsx`).
- **PP2-6 — LOW — the revoke dialog stayed live while revoking.** A failure was also
  re-thrown into a voided promise. The dialog is now disabled in flight and stays open
  after a failure, which is already toasted.
- **PP2-7 — LOW/MED — an over-long Referer turned a valid portal request into a 500.**
  `log_access` stored the caller's Referer and path whole into `String(500)` and
  `String(255)` columns. Under strict `sql_mode` the flush failed outside the handler's
  commit guard, so the request answered 500 and wrote no access row. Both values are
  now cut to their columns (`test_public_portal_access_log_persistence.py`).

### Flagged (owner decisions, in `docs/KNOWN_LIMITATIONS.md`)

- **PP2-8 — LOW.** A member's personal shift feed keeps working after they leave
  (dropped or inactive), including shift notes, until the token is rotated or the
  account is anonymized.
- **PP2-9 — LOW.** The lockouts documented on guest lookup, guest check-in and badge
  taps apply only to the in-memory fallback. With Redis up, a caller is held only
  until the 60-second window drains.
- **PP2-10 — LOW.** The portal API's `logo` field returns the stored base64 data URI,
  not the URL the public API documentation promises.
- **PP2-11 — LOW.** The public stats `apparatus` count includes archived (sold or
  disposed) apparatus, while `stations` excludes archived facilities. Separately,
  `/events/public` drops an event the moment it starts, while the org feed keeps it
  until it ends.

### Not done

- iCal output is not folded at 75 octets (RFC 5545 says SHOULD). Escaping is correct,
  and mainstream clients accept long lines.
- `GET /public/v1/events` `offset` has no upper bound; an absurd value answers 500.
- The key list does not show a key's expiry date, and shows "N/A" for a key never
  used. The type for a created key also declares fields the response does not carry.

**Completion gate (pass 6):** see the PR. Two existing test files gained cases, and
`ConfigurationTab.test.tsx`'s hook mock now also returns `error` and `refetch`. No
existing assertion changed.

## Pass 5 (2026-10-31) — a double scan of the guest QR counts the guest twice (PP2-2)

Lens: pitfalls #27 and #36 across the public surface's unauthenticated writes.
Checked and left alone: finance approvals (`approve_by_token` / `deny_by_token`
already select the step record `FOR UPDATE`, so a repeat answers "already acted
on"); the Documenso, Cal.com and Salesforce webhooks (`is_duplicate_webhook`
before acting — a freshness check, but their effects are idempotent state
advances); PayPal (unique `external_id`, per the pitfall #36 write-up).

### PP2-2 — MED — Two simultaneous guest sign-ins inserted two attendee rows — ✅ FIXED

`GuestCheckInService.check_in_guest` finds the guest's existing
`event_external_attendees` row and inserts one only when there is none, with no
lock and no unique key on (event, guest). The docstring on the lookup names the
trigger: "a duplicate every time someone taps the QR twice". Two taps at once — a
double-tap, or a client retry of a POST that timed out after it was processed —
both read "no attendee yet" before either commits and both insert. The event's
headcount, and the attendance record an officer finalizes, then count the guest
twice. Every public path reaches it: the guest QR (`/{guest_token}/guest-check-in`
and `guest-confirm`) and the room kiosk (`/{display_code}/events/{id}/guest-check-in`
and `guest-confirm`).

**Fix:** `check_in_guest` now locks the event row (`_lock_event`, scoped to the
caller's organization) before the lookup, and the lookup is a locking read
(`for_update=True`). Locking the parent is the right row — the conflicting
attendee does not exist yet — and the locking read matters because the caller
resolved the event first, so REPEATABLE READ would otherwise answer the lookup
from that earlier snapshot even after the lock is granted. The lock is released by
the commit already at the end of the method. The sign-in rate limits already bound
how hot this row can get.

**Test:** `tests/test_guest_check_in_race.py` — two simultaneous scans by the same
guest on independent connections, red before (duplicate rows) and green after (1
row, both scans answered with the same attendee), plus source guards for the
lock-then-lookup order.

### Still flagged (unchanged)

- **PP-6** (Redis-backed rate limiter; two-column status-token storage) and
  **PP-7 residual** (display-code lockout; per-subfield address whitelisting).
- A guest with no email is matched on name alone (documented in the lookup's
  docstring): two different people of the same name at one event collapse into
  one row. That is a deliberate trade-off against the duplicate-on-double-tap case,
  not changed here.

**Completion gate (pass 5):** `flake8`, `black --check`, `isort --check-only` on
the touched files; guest/kiosk/pipeline suites (220 tests) green; `tsc` and
`npm run lint` n/a (no frontend change).

---

## Pass 4 (2026-08-09) — invariants re-verified, no code change

Re-verified this unauthenticated surface: **PP-1** webhook auth uses constant-time
verifiers; **PP-4** public feeds/display rate-limit before expensive work;
**PP-2/PP-3/PP-5/PP-7** ICS escaping, ASCII display-code regex, auto-escaped
access-log render, throttled `last_used_at` all hold; every portal query scopes on
`api_key.organization_id`; `app/api/public/` E712-free; the one public write (form
submission) flows through the forms module's validated request schemas.

Open items unchanged, both infra/schema: **PP-6** (Redis-backed rate limiter +
two-column status-token storage — hash-for-lookup plus encrypted-for-display, since
the token is re-read to rebuild status URLs), **PP-7 residual** (display-code
lockout + per-subfield address whitelisting).

**Completion gate (pass 4):** no code changed; `flake8` 0 · `black --check` clean ·
`tsc --noEmit` n/a.

---

## Pass 3 (2026-08-09) — verified clean, no code change

Re-verified this unauthenticated surface's guards hold:

- **PP-1** — webhook auth uses constant-time verifiers (`verify_shared_secret` /
  `verify_hmac_signature`, `integrations_webhook.py` 134/200); the API-key path does
  a prefix-scan + constant-time compare.
- **PP-4** — public feeds/display go through `public_rate_limit(get_client_ip(...))`
  _before_ any expensive work (`calendar.py`/`display.py`), and bcrypt-gated paths
  rate-limit before hashing.
- **PP-2/PP-3/PP-5/PP-7** — ICS escaping, ASCII display-code regex, auto-escaped
  access-log render, throttled `last_used_at` all hold.

**E712-free** across `app/api/public/`. **Latent-500 lens N/A/clean:** the public
surface is read/webhook; the one public _write_ (form submission) flows through the
forms module's request schemas, whose enum fields were validated in B13 (FORM2-1) —
no public-specific free-string→ENUM path.

### Still flagged (unchanged)

- **PP-6** — app-status token stored hashable-vs-lookup tension needs a two-column
  storage (schema change) + a Redis-backed rate limiter (infra). **PP-7 residual** —
  display-code lockout + per-subfield address whitelisting.

**Completion gate (pass 3):** `flake8` 0 · `black --check` clean · `tsc --noEmit`
n/a (no frontend change) · no code changed.

---

## Pass 2 (2026-08-08) — six-lens sweep — essentially clean

Re-verified this unauthenticated surface: every portal query scopes on
`api_key.organization_id` (or a resolved row's org), never on client-supplied org
id; data-minimization holds (draft/cancelled events filtered, `event_description`
nulled on the display board, status page returns only the prospect's own name +
public steps); `public_rate_limit` degrades to the in-memory limiter on Redis error
(fail-closed/protective); display-code + token bounds and high-entropy tokens
(`token_urlsafe(48)`) make enumeration impractical; no raw SQL/SSRF. Confirmed
no unguarded `.isoformat()` 500 (the event datetimes are non-null). **No exploitable
defect.**

**1 doc correction:** `get_application_status`'s docstring claimed "30 requests/min
per IP" but the endpoint enforces the shared 100/min default — corrected to match
reality (enumeration is impractical regardless, so the number isn't load-bearing).

**Flagged (LOW/INFO, unchanged + new):** PP-6 (app-status token-at-rest needs a
two-column hash+encrypted design — the token is re-read to rebuild the status URL,
so it can't be hash-only), PP-7 residual (display-code lockout, nested-address
whitelist). **New (LOW, hardening-consistency):** `get_application_status` uses the
per-process `validate_ip_rate_limit` rather than the shared-Redis `public_rate_limit`
the sibling public routes use — behind N workers the effective per-IP cap is
100×N/min; LOW only because the status token is high-entropy. Left as a
hardening-consistency item (switching backends + tightening to 30/min is a behavior
change), not a drive-by.

**No functional code changed.** The public surface is tenant-safe; the verifications,
the docstring correction, and the recorded flags are the deliverable.

**Backend:** `public/portal.py` (512 L) + `core/public_portal_security.py` (477 L),
`public/calendar.py` + `ical_service.py`, `public/display.py`
**Prior audit:** `docs/module-audit/public-portal.md` (iteration 26) — PP-1 (API-key
auth crash), PP-2 (ICS injection), PP-3 (display-code Unicode), PP-4 (bcrypt-before-
rate-limit DoS + selective prefix), PP-5 (log XSS verified safe) fixed; PP-7 mostly
fixed; PP-6 flagged.

---

## Scope

Tier B: the flagged PP-6 items on this unauthenticated surface. The auth, tenant
isolation, data-minimization, and rate-limit fail-closed properties were
re-confirmed. Both PP-6 items turned out to be genuine infra/schema changes (one
with more nuance than the audit noted), so this pass verified the posture, applied
a safe cleanup, and flagged the rest precisely.

## Findings

### PP-6 — MEDIUM — ✅ FIXED 2026-10-05 (was flagged: infra / schema, with added nuance)

Resolved on the owner's decision to do both halves: a Redis-shared counter for
the portal's per-IP and per-key limits, and the two-column token storage below
(migration `f7c09cfec5b0`, existing tokens hashed and encrypted in place so sent
links keep working). Details in `docs/module-audit/public-portal.md` PP-6. The
finding as originally flagged:

- **Per-process rate limiter.** `rate_limit_cache` / `ip_rate_limit_cache` are
  per-worker (true ceiling = workers × limit) and reset on restart; a real global
  limit needs a shared Redis-backed store. Infra change, deferred.
- **Application-status token plaintext at rest.** The 256-bit status token is stored
  plaintext on `ProspectiveMember.status_token` and matched by DB `==`, so a
  DB/backup read yields live 30-day tokens. **Added nuance found this pass:** unlike
  a reset token (emailed once, then only verified), the status token is _re-read_
  in many places to rebuild the status-check URL (email templates lines 1843/1961,
  the public status response line 3674). So it **cannot be hash-only** — hashing at
  rest requires a **two-column** design: a `status_token_hash` (indexed, for
  lookup) plus the token stored **encrypted** (via `EncryptedText`, for re-display),
  with a backfill. That's a schema + service change, correctly deferred; the naive
  "hash it" would break every status link. Recorded in `KNOWN_LIMITATIONS.md`.

### PP-7 residual — accepted design limitations (unchanged)

- Nested-address whitelist gates only top-level keys (intentionally-public **org**
  data, not member PII); per-subfield whitelisting is a future feature.
- Display code has no per-code lockout (already ≥36 bits behind a 60/min-per-IP
  limit; per-code state is marginal gain).

## Cleanup applied

Swept the 4 `== True`/`== False  # noqa: E712` suppressions in `portal.py` to
`.is_(...)` (Pitfall #10). Behavior-neutral.

## Verified good ✅ (re-confirmed)

- PP-1 (prefix-scan + constant-time verify), PP-2 (`_escape_ics` folds `\r\n`/`\r`/
  `\n`), PP-3 (ASCII display-code regex), PP-4 (IP rate limit before bcrypt +
  selective self-healing prefix), PP-5 (access-log render is auto-escaped JSX),
  PP-7 (throttled `last_used_at`, 3→2 anomaly queries) all hold.
- Portal endpoints scope exclusively to `api_key.organization_id`; keys bcrypt-
  hashed + constant-time verified; whitelist is default-deny; `/events/public`
  minimized to public-education future events; calendar/status tokens CSPRNG; no SQL
  injection.
- `check_field_whitelisted` remains defined-but-unused **intentionally** (a test
  asserts its presence as a whitelist marker) — not removed.

## Documentation

`docs/module-audit/public-portal.md` PP-6 note expanded with the two-column
hashing nuance; `KNOWN_LIMITATIONS.md` gains the status-token entry.

## Future development

1. **PP-6** — Redis-backed rate limiter; two-column status-token storage
   (hash-for-lookup + encrypted-for-display).
2. **PP-7** — per-subfield address whitelisting.

## Completion gate

| Check             | Result                                                                                                      |
| ----------------- | ----------------------------------------------------------------------------------------------------------- |
| `flake8` (portal) | ✅ 0 violations                                                                                             |
| `black --check`   | ✅ unchanged                                                                                                |
| `tsc --noEmit`    | ✅ n/a — no frontend change                                                                                 |
| backend tests     | ✅ `test_public_portal_security` + `test_public_display` **21 passed**; broader public selection 57 passed. |
