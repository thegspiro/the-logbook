# Application Review — Security / Audit / IP (Tier B, 2nd pass)

**Prefix:** `SEC2` · **Iteration:** B23 · **Reviewed:** 2026-08-06 (pass 1),
2026-08-08 (pass 2), 2026-08-09 (pass 3), 2026-08-09 (pass 4),
2026-10-26 (pass 5), 2026-11-30 (pass 6)

---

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
