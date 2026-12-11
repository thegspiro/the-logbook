# Application Review — Security / Audit / IP (Tier B, 2nd pass)

**Prefix:** `SEC2` · **Iteration:** B23 · **Reviewed:** 2026-08-06 (pass 1),
2026-08-08 (pass 2), 2026-08-09 (pass 3), 2026-08-09 (pass 4),
2026-10-26 (pass 5), 2026-11-30 (pass 6), 2026-12-01 (pass 7),
2026-12-05 (pass 8), 2026-12-11 (pass 9)

---

## Pass 9 (2026-12-11) — one host under two spellings, and the member audit history's loads: 3 fixed, 1 flagged

### Scope

No commit since pass 8 (`b9b87771a..origin/main`) touches this module's own
files: the four endpoint files (`audit_logs.py`, `error_logs.py`,
`ip_security.py`, `security_monitoring.py`), the IP security, security
monitoring, weekly report and audit shipping services, `core/audit.py`,
`suspicious_ip.py`, `geoip.py`, `geoip_sync.py`, `security_middleware.py`,
`error_reporting.py`, `public_portal_security.py`, their models and schemas,
the `ip-security` module, and the Audit Log, Security Alerts, Error Monitor
and Member Audit History pages. Read from the shared code around it:

- **The scheduler's set-time timetable** (`main.py`,
  `scheduled_task_timetable.py`). `audit_log_archival` now runs at Sunday
  02:00 and `expire_ip_exceptions` at 00:30 on the department's clock rather
  than counted from startup. `weekly_security_report` and `audit_chain_seal`
  are cadences and keep their intervals, so SEC2-14 is unchanged. Nothing in
  this module reads the run time.
- **`/analytics/metrics` added to `UNCACHEABLE_PREFIXES`.** It only adds to
  the list; `/security/`, `/audit-logs`, `/ip-security/` and `/errors` are
  still in it.
- **The public site preview router** and `EncryptedInteger` belong to other
  modules and do not touch an audit or security path.

The pass then took pass 8's open list and re-read its flags. Each fix has a
test that was red on the unfixed code. No access or enforcement rule was
loosened, no fail-open or fail-closed direction changed, and no sign-in path
was touched.

### Fixed — backend

#### SEC8-5 — LOW — A member could file a second request for the same host under another spelling — ✅ FIXED

**Where:** `backend/app/services/ip_security_service.py`
(`request_ip_exception`).

**Before:** the duplicate check compared the stored string with the
canonical spelling of the new one. `::ffff:203.0.113.7` canonicalizes to
itself, not to `203.0.113.7`, and an approval stored before W74 keeps
whatever was typed (`0:0:0:0:0:FFFF:CB00:7107`). The allow decision has
matched by host since SEC8-3, so these are one host, but each spelling
queued its own request.

**Now:** the member's live and pending rows are loaded and compared by
`host_identity`, the same rule the allow decision uses. IPv4-compatible and
NAT64 spellings and a neighbouring address are still other hosts, and another
member's request for the same host is still accepted. Enforcement is
unaffected. The race between two simultaneous requests (SEC2-28-6) is
unchanged.

**Test:** `test_security_audit_pass9_integration.py`. The mapped spelling in
both directions and a legacy expanded spelling were refused only after the
fix; the canonical IPv6 case and the four negatives passed before and after.

### Fixed — frontend

#### SEC9-F1 — MED-LOW — An older Load More could land in the member audit history under a newer filter — ✅ FIXED

**Where:** `frontend/src/pages/MemberAuditHistoryPage.tsx`.

**Before:** nothing numbered the history loads. With Load More still in
flight, changing the filter fetched the filtered first page. The older page
then answered, appended the unfiltered entries under "Status Changes" and
moved the page number to 2, so the next Load More asked for page 3 and
skipped the filtered list's second page. A failed first load also showed its
error with nothing to press but leaving the page (pass 8's open item).

**Now:** each load takes a number and only the latest one writes the list,
the page, the error or the loading flags. A failed first load offers Try
again, which reads the first page of the current filter.

**Tests:** `MemberAuditHistoryPage.pass9.test.tsx` → "keeps an older Load
More out of the list for a newer filter", "asks for the new filter's second
page after an older Load More answers", "offers Try again when the history
fails to load, and shows it once it loads".

#### SEC9-F2 — LOW — The IP exception request's Submit was a hand-typed 36px button — ✅ FIXED

**Where:** `frontend/src/modules/ip-security/components/IPExceptionRequestForm.tsx`.

It is now `btn-primary`, which is 44px on a phone or touch screen (Pitfall
#17), with the same red-800 fill and disabled treatment.

**Test:** `IPExceptionRequestForm.pass9.test.tsx` → "submits from the shared
primary button, which meets the touch minimum".

### Flagged (`KNOWN_LIMITATIONS.md`)

- **SEC9-1 (LOW) — The audit-log entries and export severity filters keep two
  `# type: ignore[arg-type]` comments.** `security_monitoring.py:510`, `:511`
  and `:598` compare the `SeverityLevel` column with a free string. Typing
  the parameter as `SeverityLevel` removes the suppression but changes the
  API: an unknown severity becomes a 422 instead of an empty list, and a
  value in another case stops matching where the column's collation would
  have matched it. Pass 8 recorded this as open. It is flagged rather than
  done because it changes what an API caller gets back. Found by reading.
- SEC2-11, SEC2-12, SEC2-13, SEC2-14, SEC7-6, SEC7-7 and SEC8-4 were re-read
  and are unchanged. SEC7-6 still holds: `expire_old_exceptions` writes
  `performed_by="system"` (`ip_security_service.py:646`) into a NOT NULL
  foreign key to `users.id`.

### Open (LOW, recorded here only)

- `/errors/export` stops at 1000 rows without saying it truncated.
- The export route's `start_id`/`end_id` still read 0 as no filter
  (harmless, no anchors).
- The member audit history's "Back to Member Edit" link on its load-failure
  screen and its "Clear filter" button have no touch-target class, and a
  failed member load still has no Try again.
- The expiry line in the IP table-fit spec was not measured in WebKit.

### Verified good ✅

- **Endpoints:** `check_endpoint_permissions.py --strict` checked 2,439
  handlers with 0 errors and 0 warnings. This module's 37 routes (16, 12, 3
  and 6) are unchanged since pass 8, so none was read again by hand.
- **Pitfall #33:** every logger call in the module's endpoints, services and
  core files formats once (an f-string with no arguments), and
  `test_log_call_shape.py` passes. The `[SECURITY AUDIT]` line prints a dict,
  whose repr escapes control characters in the user agent.
- **Pitfall #4:** `security_middleware.py` imports no `BaseHTTPMiddleware`;
  its middleware is pure ASGI.
- **Pitfalls #9, #14, #15, #25:** unchanged since pass 8, and the sweeps
  (`test_org_scoping_ratchet.py`, `test_like_escaping.py`,
  `test_csv_writer_sweep.py`) pass.
- **CLAUDE.md "Attack Protection":** no file holding the rate limit, lockout,
  suspicious-IP throttle, breached-password check or CAPTCHA changed, so the
  two `suspicious_ip` invariants and both failure directions stand as pass 8
  read them.

### Completion gate

- **Backend**, from `backend/`:
  - `flake8`, `black --check` and `isort --check-only` are clean on the two
    changed files.
  - `scripts/mypy_ratchet.py` reports 0 errors, matching the baseline.
  - `check_endpoint_permissions.py --strict` (repo root) checked 2,439
    handlers: 0 errors, 0 warnings.
  - The 108 test files matching `ip_|_ip|security|audit|geo|alert|error_log`:
    1,454 passed, serially, with `DB_NAME=intranet_test`. The log-shape,
    org-scoping, LIKE, clock and CSV sweeps: 35 passed.
  - The new file is marked `integration` and collects nothing under the unit
    job's marker expression.
- **Frontend**, from `frontend/`:
  - `typecheck` and `typecheck:tests` are clean.
  - `eslint src --max-warnings 0` is clean.
  - `prettier --check` is clean on every changed non-Python file.
  - The `ip-security` module, the member audit history and the root
    integrity tests: 282 passed in 39 files. The four new tests failed on the
    unfixed code, and each passes alone with `-t`.
  - `npm run build` is clean. `check-initial-bundle.mjs` reports a first
    load of 404.8 KB gzipped, inside the 407.0 KB budget.
- No existing test changed.

## Pass 8 (2026-12-05) — an emptied chain, calendar-day filters, mapped addresses and stale answers (13 fixed, 1 flagged)

### Scope

Two in-scope commits landed since pass 7. `49ecf8772` adds `/physicals/<token>`
to `TOKEN_PATH_PATTERNS` in `core/error_reporting.py`, which can only redact
more. `dab7c7b66` adds `data-page-main` to the IP security, My IP Exceptions and
member audit history pages for the page gutter. Neither changes behaviour.

The pass then took pass 6 and 7's open items: the integrity check on an empty
chain, the audit log's API date filters, IPv4-mapped peers against IP
exceptions, stale answers on the security screens, and the lists capped without
saying so. Both reads were delegated, and every fix was checked against the code
before it was recorded. Each fix has a test committed before it and seen red on
the unfixed code. No access or enforcement rule was loosened, and no fail-open
or fail-closed direction changed.

### Fixed — backend

#### SEC8-1 — MED — Deleting the whole chain under a checkpoint verified clean — ✅ FIXED

**Cause.** `verify_integrity` returned "verified" as soon as the walk found no
sealed rows, before the tail-truncation check ran. A checkpoint vouching for ids
1..N with every one of those rows deleted therefore passed: the largest
truncation there is.

**Fix.** The tail check is now `_check_tail` and also runs on an empty walk.
With no row to measure, the floor is the highest `last_log_id` among archival
checkpoints, because retention archival stamps only its boundary checkpoint, so
a chain emptied by retention raises no false alarm. A window with `start_id`
ignores ids below it, and an empty chain with no checkpoint still verifies
(`test_security_audit_pass8_integration.py`).

**Follow-up (review of #4982).** `_check_tail` trusted `archived_at` alone,
both to raise that floor and to drop a checkpoint out of the tail comparison.
`archived_at` is a plain column, so a database writer without the signing key
could delete the chain, or only its tail, and stamp the checkpoints over it
archived. A marker now counts only when its keyed attestation verifies, through
the same check `_is_archived_boundary` applies to the chain head (factored out
as `_attestation_holds`; SECRET_KEY is still accepted only before the
cut-over). Tests: an unsigned and a forged marker over a deleted chain, the only
checkpoint stamped archived, and an unsigned marker over a truncated tail all
fail verification; a chain emptied by genuine, attested archival still verifies.

**Second follow-up (review of #4982).** `hmac.compare_digest` raises TypeError
for a str holding non-ASCII text, and the stored attestation and the stored row
hash are both columns a database writer can fill, so writing non-ASCII there
left the verifier with an exception and no verdict. All four comparisons now
go through `_digests_match`, which compares UTF-8 bytes, so a malformed value
reads as tampering. Tests: a non-ASCII attestation (Latin and Cyrillic) is not
an archived boundary and an emptied chain under it fails verification; a
non-ASCII row hash fails on that row.

#### SEC8-2 — LOW/MED — The audit log's date filters were UTC instants and dropped the end day — ✅ FIXED

**Cause.** `start_date` and `end_date` on `GET /security/audit-logs` were naive
datetimes, so `end_date=2026-12-04` meant midnight UTC and excluded the whole of
the 4th, and a department's evening rows fell on the next day.

**Fix.** Both are now `date`, resolved to the department's local midnights
through `resolve_local_range_utc` and compared half-open, with the end day
included. An API caller sending a time of day now gets a 422; no screen sends
these filters.

**Follow-up (review of #4982).** That broke the documented contract:
`wiki/Security-Audit-Logging.md` shows full timestamps, which name exact
instants, and typing the parameters as `date` refused a time of day and widened
a midnight timestamp to a whole department day. The endpoint is
`GET /api/v1/audit-logs`. Its bounds are read as strings now: a bare
`YYYY-MM-DD` keeps the department-calendar day above (through
`local_range_utc`, end day included), and any other value is an ISO 8601
instant compared exactly, both ends inclusive, as before. An instant without an
offset is UTC, and an unparseable value is a 422. Both forms are tested over
HTTP, one bound of each form included, and the wiki explains the difference.

**Second follow-up (review of #4982).** A blank or whitespace-only bound was
read as omitted, which silently widened the query. Only an absent parameter is
omitted now; a blank one is a 422. No sender is affected: the audit-log screen
sets no date filters, and the client drops unset ones.

#### SEC8-3 — LOW/MED — An IP exception missed the same peer seen IPv4-mapped — ✅ FIXED

**Cause.** `ip_has_active_allowlist_exception` compared strings, so an
exception for `203.0.113.7` did not match a peer reported as
`::ffff:203.0.113.7`, or the reverse.

**Fix.** The lookup matches the address as given, its canonical form and its
IPv4 / IPv4-mapped twin: one host, so still exact-address equality, never a
range. IPv4-compatible (`::a.b.c.d`) and NAT64 (`64:ff9b::`) spellings are other
hosts and do not match; an unparseable value matches only itself. The tests
include those negatives and a neighbouring address.

**Follow-up (review of #4982).** A generated set of spellings could not cover
an approval stored before W74, which kept whatever was typed:
`0:0:0:0:0:ffff:c633:64d1`, upper case or leading zeros still missed
`198.51.100.209`. The lookup now loads the approved, in-date allowlist rows and
compares by host identity (`host_identity`: the canonical address, with an
IPv4-mapped one reduced to its IPv4), so any stored spelling of the same host
matches and no backfill is needed. The negatives for IPv4-compatible and NAT64
prefixes and a neighbouring address still hold, and new tests cover four legacy
mapped spellings and an expanded IPv6 one.

### Fixed — frontend

#### SEC8-F1 — MED — An older IP admin list answer could replace a newer one — ✅ FIXED

The admin lists shared one loading flag and one error, and nothing numbered the
loads. Changing the All Exceptions filter twice quickly let the slower
unfiltered answer land under "approved"; a Pending failure after moving to
Blocked Countries showed its error there; an admin load answering after
sign-out put the queue back. Each list now keeps the number of its latest load,
the flag and error belong to that load, and `reset` discards loads in flight.

#### SEC8-F2 — LOW/MED — The Pending tab and its badge stopped at 50 without saying so — ✅ FIXED

The endpoint returns no total, so with 80 requests waiting the badge read 50 and
the list looked complete. The queue is now fetched one past the page, the badge
reads "50+", and a note says only the 50 oldest are shown.

#### SEC8-F3 — LOW — Unblock was a 28px button with no in-flight guard — ✅ FIXED

It is now a `btn-icon` with an accessible name, disabled while the removal runs.
Add Country and the dialog footer use the shared button utilities.

#### SEC8-F4 — MED — The Audit Log could show an older answer under a newer filter — ✅ FIXED

Picking Critical while the first load was pending put the slower unfiltered
entries under Critical. Only the latest load now writes.

#### SEC8-F5 — MED — Security Alerts could show an older answer under a newer filter — ✅ FIXED

Switching Show to Resolved let the slower Open answer replace the list, and an
alerts failure after switching tabs put its error over Data exports. One counter
now covers both tabs.

#### SEC8-F6 — LOW — Security Alerts' failed load had no Try again — ✅ FIXED

#### SEC8-F7 — LOW — Security Alerts listed the newest 200 without saying so — ✅ FIXED

It now says "Showing the newest 200 of N" when the tile's count is larger.

#### SEC8-F8 — MED — The Error Monitor's refresh could undo a filter — ✅ FIXED

The 10-second refresh's unfiltered answer, arriving after a filter change, put
every type's errors back under the chosen one. Only the latest load now writes.

#### SEC8-F9 — LOW/MED — The Error Monitor showed 100 rows under a larger total — ✅ FIXED

`GET /errors` pages and returns the true total; the screen never paged. It now
says "Showing the newest 100 of N errors", N taken from the stats it already
loads. `errorTracking.ts` (first load) was not touched.

#### SEC8-F10 — LOW — The Error Monitor's load failure was not announced — ✅ FIXED

It now has `role="alert"`.

### Flagged (owner decision, in `docs/KNOWN_LIMITATIONS.md`)

- **SEC8-4 — LOW — `DELETE /errors` needs no step-up, while `/errors/export`
  does.** Step-up use across delete routes is mixed, so this is not clearly an
  omission, and adding it changes who can act and needs frontend step-up
  handling.

### Still hold

SEC2-11, SEC2-12, SEC2-13, SEC2-14, SEC7-6 and SEC7-7 were re-read and are
unchanged.

### Open (LOW, recorded here only)

- SEC8-5: `request_ip_exception`'s duplicate check still compares one
  spelling, so a member can file a second request for the same host under its
  mapped spelling. Enforcement is unaffected.
- `/errors/export` stops at 1000 rows without saying it truncated.
- `security_monitoring.py`'s severity filters still carry
  `# type: ignore[arg-type]`; the clean fix is a typed `Query`, which turns an
  invalid severity from an empty list into a 422.
- Member Audit History (members review) has the same unsequenced loads and
  no Try again; the IP exception request form's submit is still a 36px
  hand-typed button.
- From pass 7: the export route's `start_id`/`end_id` read 0 as no filter
  (harmless, no anchors), and the expiry line in the IP table-fit spec was not
  measured in WebKit.

### Verified good ✅

- Audit-log detail, stats and list are org-scoped, with an org-scoped actor
  join; IP exception by-id and its history resolve through the org.
- The suspicious-IP tracker, security-monitoring trackers, the GeoIP cache and
  the exception cache are all bounded (Pitfall #9); blocks expire inside the
  failure window.
- Audit search uses `like_pattern` with `ESCAPE`. The exception lookup still
  fails closed and is not cached on error; the error-log rate limit still fails
  open, as documented.
- My IP Exceptions loads are sequenced and reset at sign-out. Approve, Reject and
  Revoke are disabled while saving and each dialog opens empty; unblock uses
  `useConfirm`. `/security/`, `/audit-logs`, `/ip-security/` and `/errors` are
  in `UNCACHEABLE_PREFIXES`. The IP security store is not on the first load.

### Completion gate

- Backend, from `backend/`: `flake8`, `black`, `isort` clean on the changed
  files; `mypy_ratchet.py` 0 errors; `check_endpoint_permissions.py --strict` 0
  errors, 0 warnings. Serial run of the new file plus every audit, IP security,
  IP exception, GeoIP, retention, signing-key, security-monitoring and error-log
  test file: 242 passed. (In parallel two tests collide on the shared audit
  chain; both pass serially.) The new file collects nothing under the unit
  job's marker expression.
- Frontend, from `frontend/`: `npm run typecheck`, `npm run typecheck:tests`,
  `eslint src --max-warnings 0` clean; prettier clean on changed files; 38
  files, 410 tests passed; each new test passes alone with `-t`; the build is
  clean. The first load measures 416,774 bytes here against 416,775 for main
  built the same way, both a few bytes over the 416,768 budget in this sandbox;
  CI measures main's PRs at 406.9 KB.

## Pass 7 (2026-12-01) — the blocking cache, checkpoints, export and the member's own screens (10 fixed, 2 flagged)

Lens for this pass: what pass 6 did not read line by line. On the backend that was
the GeoIP lookup and its cache, audit checkpoints, the integrity window, the audit
export, the error-log ingest and the IP-exception expiry sweep. On the frontend it was
the member's My IP Exceptions page, the exception table, the IP security store across
sign-outs, the Security Alerts tiles and the Audit Log's load error. Each fix has a
test that went red on the unfixed code first.

### Fixed

- **SEC7-1 — MED — blocking or unblocking a country did not apply to an address
  already seen.** `lookup_ip` cached its blocked verdict with the country, with no
  expiry, and the middleware looks up every allowed request, so an address hitting the
  site kept its old verdict until a restart in both directions. The cache now holds
  only the country, and the verdict is taken from the current block list on every
  check (`test_security_audit_pass7.py`).
- **SEC7-2 — LOW/MED — a checkpoint stored the range asked for, not the rows found.**
  A manual checkpoint to an id past the newest row made every full verify report
  "Chain tail truncated", filed a CRITICAL alert on each status read and stopped the
  weekly archival. It now stores the first and last ids it sealed. With real ids, an id
  that no row holds (a rolled-back insert) can sit between two checkpoints, so archival
  now treats such a gap as contiguous unless a row lives in it; purging still happens
  only after the chain verifies.
- **SEC7-3 — LOW — `/security/audit-log/integrity` with `start_id=0` or `end_id=0`
  skipped both truncation checks.** The window tested truthiness and the anchor checks
  tested `None`. The checks now use `is not None` throughout, and the endpoint refuses
  a bound below 1.
- **SEC7-4 — LOW — the audit export could not be verified offline, as it promises.**
  Rows left out `organization_id`, `hash_version` and `signing_key_id`, which the hash
  covers. Each row is now built by `AuditLogger.serialize_row` (Pitfall #29), with the
  session id fingerprinted as before; a test recomputes an exported row's hash.
- **SEC7-5 — LOW — oversized text was a 500, not a 422.** `ErrorLogCreate.event_id`
  allowed 100 characters into a 36-character column, and the IP-exception and
  country-rule free-text fields had no bound on TEXT columns. Each is now bounded by its
  column (`test_ip_security_text_bounds.py`).
- **SEC7-F1 — MED — My IP Exceptions read a failed load as "you have no exceptions".**
  The page toasted the error and cleared it (SEC2-5's defect, on the member page), so a
  member with an approved exception was told they had none and was refused when they
  filed again. The error now stays in the card with Try again, the list loads are
  sequenced, and the rows clear when a load starts.
- **SEC7-F2 — MED — the previous member's IP exceptions were shown to the next member
  on the same browser.** The store outlived sign-out, so on a station computer the next
  member saw the last one's addresses, reasons and rejection notes. It is now reset at
  sign-out and at sign-in, beside the scheduling store's reset, and a load that answers
  after the reset is discarded.
- **SEC7-F3 — LOW/MED — a lapsed approval read "Approved", with Revoke offered.** The
  daily sweep marks it expired (see SEC7-6), so until then the table contradicted the
  allow decision. The response now carries `effective_status`, computed from
  `valid_until` with the same rule as `_live_or_pending`, and the table shows it, hides
  Revoke on a lapsed row and gives every approval its expiry date.
- **SEC7-F4 — LOW — the Security Alerts tiles read 0 after a failed load.** They show a
  dash until the counts have loaded, and again after a reload fails.
- **SEC7-F5 — LOW — the Audit Log's load error was not announced and had no retry
  beside it.** It now has `role="alert"` and a Try again button.

### Flagged (owner decisions, in `docs/KNOWN_LIMITATIONS.md`)

- **SEC7-6 — MED — the daily IP-exception expiry sweep has never expired anything.**
  It writes its audit row with `performed_by="system"`, and that column is a NOT NULL
  foreign key to `users.id`, so the first lapsed approval fails the run
  (reproduced against the database). Enforcement is unaffected. The fix needs a
  migration.
- **SEC7-7 — LOW — an approved exception outlives the member it was granted for.**
  Approval does not check the member is current, and leaving does not revoke it, so the
  address keeps its pass past the country block for up to 90 days (sign-in is still
  required).

### Not done

- With no bounds and no sealed rows at all, `verify_integrity` reports verified even if
  a checkpoint vouches for rows, so deleting the entire chain is not reported as tail
  truncation.
- The export route's own `start_id`/`end_id` still read 0 as "no filter"; that route
  has no anchors, so it is harmless.
- The IP table-fit spec renders pending rows only, so the new expiry line was not
  measured in WebKit; it wraps within the Duration cell rather than widening it.
- Stale responses on the audit log and security alerts filters (pass 6's open item)
  remain; My IP Exceptions is now sequenced.

### Completion gate

- Backend, from `backend/`: flake8, black and isort clean on every changed file; mypy
  clean on the changed app files. The new tests (31) pass, and 1,128 tests across the
  audit chain, retention archival, signing-key cutover, GeoIP, IP security, security
  monitoring, error logs, request bounds, log shape, org scoping and clock sweeps pass,
  serially. The unit/integration split collects as intended;
  `check_endpoint_permissions.py --strict` reports 0 errors.
- Frontend, from `frontend/`: `npm run typecheck`, `npm run typecheck:tests` and
  `eslint src --max-warnings 0` clean; prettier clean on changed files; the full Vitest
  suite, 17,193 tests, passes, and each new test passes alone with `-t`.

## Pass 6 (2026-11-30) — times, renewals and the admin screens, read end to end (8 fixed, 4 flagged)

Lens for this pass: the behaviour passes 1–5 did not read line by line. On the backend
that was alert and audit serialization, download activity, the exception request and
member list, the status checks and the audit-log paging. On the frontend it was the IP
Security admin page, the weekly report card, the Error Monitor and the alert and audit
screens, each against the endpoints it calls. Each fix has a test that went red on the
unfixed code first.

### Fixed

- **SEC2-3 — MED — security alert and download-activity times had no UTC offset, and
  the download Member column was always empty.** `_iso` and four endpoint fields used a
  bare `isoformat()`. MySQL returns these columns naive, so an alert raised at 14:00Z
  reached the browser as `2026-11-30T14:00:00`, which the browser reads as local time.
  They now go through `utc_isoformat` (alerts, download activity, checkpoint
  `created_at`, `/audit-log/entries`, weekly report `last_sent_at`). The middleware
  records an export with the member's id only, so the name is now resolved through an
  org-scoped join, as `audit_logs.py` does (`test_security_alert_times.py`,
  `test_security_ip_pass6_integration.py`).
- **SEC2-4 — LOW/MED — a lapsed approval still counted as live for up to a day.** The
  request duplicate check and the member's own list treated any `APPROVED` row as
  active. The daily sweep is what marks it `EXPIRED`, so a member renewing the same
  address the morning it lapsed was told "an active or pending exception already
  exists". Both now require `valid_until` in the future, as the allow decision already
  did. The duplicate check also stops using `scalar_one_or_none` on a query that could
  match two rows.
- **SEC2-5 — MED — a failed IP Security list load read as an empty queue.** The page
  toasted the store's error and cleared it, leaving "No requests are waiting for
  review" on screen. The load error now stays in the card, in place of the table,
  with a Try again button.
- **SEC2-6 — MED — the Approve, Reject and Revoke dialogs kept a cancelled record's
  text.** A rejection reason or an approval duration typed for one request was
  pre-filled for the next. Each dialog now opens empty.
- **SEC2-7 — MED — All Exceptions and Blocked Attempts stopped at the newest 50.** The
  totals were fetched but never shown, so an older approved exception could not be
  revoked from the screen. Both lists now page.
- **SEC2-8 — LOW — a failed action was toasted twice** (the store's error and the
  handler's). It is now toasted once.
- **SEC2-9 — LOW/MED — the weekly report card showed invented settings when its load
  failed.** It fell through to its defaults (on, Monday, 07:00), which read as the
  stored schedule. It now shows the error and a Try again button.
- **SEC2-10 — LOW — Export Errors was offered without `audit.export`.** The endpoint
  requires it, so the button only ever failed. It is now shown only with the
  permission.

### Flagged (owner decisions, in `docs/KNOWN_LIMITATIONS.md`)

- **SEC2-11 — LOW/MED.** Every security-status read re-verifies the whole audit chain
  with no row cap. While the chain is broken, each read files another CRITICAL
  `LOG_TAMPERING` alert, and brute-force detection behaves the same way
  (`security_monitoring.py:1175`, `verify_log_integrity`). No screen calls
  `/security/status` today.
- **SEC2-12 — LOW.** Viewing the audit log records a read, and that row sorts first. So
  page 2 repeats the last row of page 1, and the total grows on every view
  (`audit_logs.py:150`).
- **SEC2-13 — LOW.** The Error Monitor route is gated on `settings.manage`, while its
  endpoints require `audit.view`, `audit.export` and `audit.manage`.
- **SEC2-14 — LOW.** The weekly report sends on the next hourly tick after it is
  re-enabled, or after its slot is moved earlier in the week.

### Not done

- Stale responses can overwrite newer ones when filters change quickly on the audit
  log, security alerts and the IP lists (a request-sequence guard). Behaviour is
  unchanged, and it is left for the next pass.
- The Error Monitor list shows 100 rows under a header total that can be larger, and
  the Pending tab and its badge are capped at 50.
- The audit-log `start_date`/`end_date` filters (API only; the screen sends none)
  compare naive times and exclude the named end day.
- IP exception matching compares strings, so an IPv4-mapped peer (`::ffff:1.2.3.4`)
  would not match `1.2.3.4`. This was not seen in a real deployment.
- `DELETE /errors` needs no step-up, while its export does.

**Completion gate (pass 6):**

- Backend: `flake8`, `black --check` and `isort` clean on the changed files. The mypy
  ratchet is at 0, matching the baseline, and `check_endpoint_permissions.py --strict`
  reports 0 warnings.
- 2,190 backend tests selected by
  `ip_|_ip|security|audit|geo|alert|error_log` pass. The new unit file collects under
  the unit job's marker expression and the integration file does not.
- Frontend: `typecheck` and `typecheck:tests` clean, and eslint and prettier clean on
  the changed files. 4,580 Vitest tests in `src/modules/ip-security`, `src/pages` and
  `src/components/settings` pass.
- No existing test changed.

## Pass 5 (2026-10-26) — IP exception approve, reject and revoke were unlocked check-then-writes (1 fixed)

The null-update method of B18–B22 has nothing to drive here: this module has no
route that updates a model row from a partial payload. Its `PUT`/`PATCH` routes
(`/security/weekly-report`, `/auth/mfa/policy`, `/organization/settings/auth`) write
settings blobs, and the rest are actions. So the pass used the lens that fits an
approval workflow, pitfall #27: a state change that reads a row, checks its status,
then writes must read it under a lock, or two callers both pass the check.

**Already right, and tested:** `acknowledge_alert` and `resolve_alert` read the alert
`FOR UPDATE`, refuse a repeat with `ALERT_ACTION_ALREADY`, and leave the first
acknowledger on the record (`test_security_alert_workflow.py`). The audit chain's head
is a locked row with the locking read as the transaction's first, which is the
snapshot subtlety #27 describes. The weekly report stamps `last_sent_at` after sending,
the at-least-once order, which suits a report; a failed send is retried on the next tick
and a due-slot is not resent (`test_security_weekly_report.py`).

### SEC2-2 — LOW/MED — IP exception approve, reject and revoke raced each other — ✅ FIXED

`approve_exception`, `reject_exception` and `revoke_exception` read the `IPException`
with a plain select, required `approval_status` to be pending (or approved, for revoke),
and then wrote the new status together with who acted and when. Two administrators
acting on one request at once both passed the check. An approve and a reject could each
commit, leaving the exception `approved` with a rejection's attribution beside it, or a
second approver replacing the first's `approved_by`, `approved_at` and `valid_until`.
That is an allowlist entry whose recorded decision does not match its effect, and it
writes two audit events for one request.

**Fixed:** the three lookups are `FOR UPDATE`. Each endpoint calls the service first, so
the locked select is the exception's first load in the session and returns current
values. The race needs two connections, so the new unit test asserts the cause rather
than reproducing it: each lookup is a locking read. All three cases failed with the
service change stashed and pass with it.

### Not done

- The race itself is not reproduced end to end; the test pins the lock, as
  `test_capacity_locking.py` does for the capacity checks.
- `request_ip_exception` does not refuse a second pending request for the same address
  from the same member; two pending rows are harmless but noisy, and it was left alone.
- The other five checklist dimensions were not re-run beyond the scans here; passes 1–4
  stand, including SEC-2's open tail-truncation residual (needs an external chain-tip
  attestation, infrastructure rather than code).
- All 37 endpoints in `security_monitoring.py`, `ip_security.py`, `audit_logs.py` and
  `error_logs.py` (16, 12, 3 and 6) carry an auth dependency (an AST scan).

**Completion gate (pass 5):** `flake8 app/ tests/` 0 · `black --check app/ tests/` clean ·
no frontend change · new `test_ip_exception_state_locking.py` 3 pass, 3 fail without the
service change, marked `unit` and DB-free · 1,298 tests selected by
`ip_|_ip|security|audit|geo|alert|error_log|capacity_locking` pass.

---

## Pass 4 (2026-08-09) — invariants re-verified, no code change

Re-verified this exhaustively-hardened surface: **SEC-6** alert queries/mutations
resolve and filter `organization_id`; **SEC-10** audit reads/exports filter the
`AuditLog.organization_id` column directly (4 refs in `audit_logs.py`), not a
user-id subquery; **SEC-2** tail-truncation cross-check intact; DoS caps, LIKE
escape, geo fail-closed, keyed rehash hold; `severity` is server-set (latent-500
N/A); `security_monitoring.py` and `ip_security_service.py` E712-free.

Open item unchanged: **SEC-2 residual** — tail-truncation of the newest audit rows
is detectable only at the DB level (no API delete path exists); a periodic external
chain-tip attestation is the remaining hardening (infra/future).

**Completion gate (pass 4):** no code changed; `flake8` 0 · `black --check` clean ·
`tsc --noEmit` n/a.

**Backend:** `endpoints/security_monitoring.py` + `services/security_monitoring.py`,
`endpoints/ip_security.py` + `services/ip_security_service.py`,
`endpoints/audit_logs.py`, `endpoints/error_logs.py`, `core/audit.py`,
`core/security_middleware.py`, `core/geoip.py`
**Prior audit:** `docs/module-audit/security-audit-ip.md` (iteration 23) — SEC-1
(DoS caps), SEC-3/4/5, SEC-6 (security_alerts global table), SEC-7 (audit-chain
admin ops), SEC-8 (geo-block fail-open), SEC-9 fixed; SEC-2 head-truncation fixed
with the **tail-truncation checkpoint cross-check flagged**.

---

## Pass 3 (2026-08-09) — verified clean; 2 E712 swept

Re-verified this exhaustively-hardened surface: **SEC-6** — `security_monitoring`
resolves each alert's `organization_id` (via the alert's user) and all alert
queries/mutations are org-scoped; **SEC-10** — `core/audit.py` stamps
`organization_id` into the hash-chain input (v3) and audit reads/exports filter it;
SEC-1..9 spot-checks (DoS caps, LIKE escape, geo fail-closed, keyed rehash) hold.

**Latent-500 lens clean:** the only enum column here is `severity`, which is
**server-set** (audit/alert code chooses it), not a client request field — no
free-string→ENUM path.

### SEC2-1 — NIT — 2 boolean-column E712 swept — ✅ FIXED

`security_monitoring.py:850` (`SecurityAlertRecord.acknowledged`) and
`ip_security_service.py:636` (`CountryBlockRule.is_blocked`) carried
`== True/False  # noqa: E712`; converted to `.is_(...)`. Both files now E712-free.

### Still flagged (unchanged)

- **SEC-2 (residual)** — tail-truncation of the newest audit rows is detectable only
  at the DB level (no API delete path exists); a periodic external chain-tip
  attestation is the remaining hardening, recorded as future development.

**Completion gate (pass 3):** `flake8` 0 · `black --check` clean · `tsc --noEmit`
n/a (no frontend change) · security/audit tests **354 passed** (DB-free; the
`db_session` errors are the known no-MySQL fixture failures).

---

## Pass 2 (2026-08-08) — six-lens sweep

Re-verified this exhaustively-hardened surface: SEC-2 tail-truncation cross-check
intact and correct (fires only on full-chain verify; no false positive on
append-only or retention purge); SEC-1–9 spot-checks hold; every IP-rule mutation
resolves its target org-scoped before mutating (XC-3 clean); integrity/verify
helpers fail closed; in-memory tracking caps enforced. **1 fix.**

### SEC-10 — LOW — Audit-log entries/export scoped by a user-id subquery, not the org column — ✅ FIXED

`GET /audit-log/entries` and `/audit-log/export` (`security_monitoring.py`) scoped
tenancy with `AuditLog.user_id IN (SELECT users.id WHERE organization_id = …)`
under a comment asserting **"AuditLog has no organization_id column."** It does
(`models/audit.py:73`, indexed), and the canonical `audit_logs.py` filters on it
directly. The subquery form diverged two ways: it **dropped org-stamped system
rows** (`user_id IS NULL`, e.g. scheduled jobs) that the column filter includes,
and it resolved membership from the user's **current** org rather than the row's
**write-time** `organization_id` stamp — so a user reassigned between orgs could
surface their old org's audit rows to the new org's admin. **Fix:** both endpoints
now use the canonical `AuditLog.organization_id == caller-org` filter and the false
comment is removed. Narrow practical exposure (cross-org user reassignment isn't a
normal flow here), hence LOW, but it aligns the two endpoints with the audit
module's source-of-truth scoping. 2 compiled-SQL regression tests (both queries
filter the org column, neither joins `users`).

### Confirmed by-design (not bugs)

`/audit-log/status` and the integrity endpoint return **chain-level** stats
(global first/last id, counts) for the deliberately shared cross-org hash chain —
the only per-row datum exposed is the newest entry's `event_type` string;
`ip_security` blocked-attempts / blocked-countries are genuinely org-agnostic
edge-security data (the block happens pre-auth, before any org is known). Both
match pass-1/iteration-23's accepted design.

---

## Scope

Tier B: the one open residual on a surface that is otherwise exhaustively hardened
(the red-team review + iteration-23 audit closed the rest). This pass completed the
SEC-2 hardening.

## Findings

### SEC-2 (residual) — MEDIUM — Audit-chain tail-truncation was undetectable — ✅ FIXED

`verify_integrity` anchors the chain **head** to the genesis hash (the original
SEC-2 fix), so deleting the oldest rows is caught. But deleting the **newest** rows
leaves a chain that is still internally consistent and still anchored to genesis —
so `verified: True` was returned for a tail-truncated chain, the same silent-removal
gap SEC-2 set out to close, at the other end. (DB-level delete required; no API
deletes audit rows.)

**Fix:** on a full-chain verify (`end_id is None`), cross-check the chain's current
last id against the newest **non-archival** `AuditLogCheckpoint`. A checkpoint
cryptographically attests that entries existed up to its `last_log_id`; if the chain
now ends before that, those attested rows were removed — reported as
`"Chain tail truncated"`, `verified: False`. Archival checkpoints (`archived_at`
set) purge the _old head_ range, not the tail, so they're excluded — no false
positive on the sanctioned retention path, and none for an append-only chain
(a checkpoint's `last_log_id` is always ≤ the current max in normal operation).
To truncate the tail undetectably an attacker must now also delete/rewrite the
checkpoint, which can be exported/attested out of band. **2 regression tests added**
(truncation trips it; a checkpoint within the chain does not).

## Verified good ✅ (re-confirmed)

- SEC-1 (`_enforce_key_caps` hard-caps the in-memory trackers), SEC-3 (per-step +
  total size caps), SEC-4 (LIKE escape), SEC-5 (schema/column width), SEC-6
  (`security_alerts.organization_id` + all four methods org-scoped), SEC-7
  (`rehash_chain` fails closed on keyed tamper + break-glass env gate), SEC-8
  (`GEOIP_FAIL_CLOSED` + country-rule management gate), SEC-9 (session_id
  fingerprinted, XSS-safe viewers, `audit_logs.organization_id`) all hold.
- H1/H4/M9 intact (org-scoped reads, keyed HMAC chain, append-only); IP-exception
  self-service not exploitable; enforcement fails closed; `get_client_ip` trusts
  XFF only from configured proxies.

## Documentation

`docs/module-audit/security-audit-ip.md` updated: SEC-2 tail-truncation now
resolved (the last residual on this surface).

## Future development

1. A periodic checkpoint-creation cadence (the tail check is only as fresh as the
   newest checkpoint) — an operational/scheduling decision, not a code gap.

## Completion gate

| Check                        | Result                                                                                                                                                                          |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `flake8` (core/audit + test) | ✅ 0 violations                                                                                                                                                                 |
| `black --check`              | ✅ unchanged                                                                                                                                                                    |
| `tsc --noEmit`               | ✅ n/a — no frontend change                                                                                                                                                     |
| backend tests                | ✅ `test_audit_hash_chain` **10 passed** (+2 new tail-truncation); other non-DB audit tests pass. DB-backed audit tests error on the no-MySQL fixture, unchanged from baseline. |
