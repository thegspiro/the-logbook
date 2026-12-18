# Security Review — Security, Audit & IP

**Prefix:** `SEC2` · **Iteration:** 28 · **Reviewed:** 2026-08-27 (pass 1, PR
#1911), 2026-08-31 (pass 2), 2026-09-06 (pass 3), 2026-09-13 (pass 4, and a
pass-4 addendum, PR #2515), 2026-10-04 (pass 5), 2026-10-07 (pass 6),
2026-10-17 (pass 7), 2026-10-20 (pass 8), 2026-10-24 (pass 9), 2026-10-27
(pass 10), 2026-10-30 (pass 11), 2026-11-04 (pass 12), 2026-11-11 (pass 13),
2026-11-22 (pass 14), 2026-11-25 (pass 15), 2026-11-30 (pass 16), 2026-12-04
(pass 17), 2026-12-07 (pass 18) · **PR:** #1911 (pass 1)

**Backend:** `app/api/v1/endpoints/security_monitoring.py` (677 L),
`app/api/v1/endpoints/ip_security.py` (555 L), `app/api/v1/endpoints/audit_logs.py`
(169 L), `app/api/v1/endpoints/error_logs.py` (342 L), `app/services/security_monitoring.py`
(1,073 L), `app/services/ip_security_service.py` (722 L), `app/core/audit.py`
(939 L), the IP-enforcement path of `app/core/security_middleware.py`,
`app/core/geoip.py`. Eight of the nine files are byte-identical to pass 1's
merged state; `core/security_middleware.py` is not — PR #1917 (feature 33,
core-infra, merged 2026-08-27, four days after pass 1's #1911) rewrote its
`SecurityMonitoringMiddleware` substantially. See "Scope check first" under
Pass 2 below for what changed and why it matters to this feature's findings.
**Frontend:** not reviewed in pass 1 (backend only, per rotation scope);
reviewed for the first time in pass 2 — `modules/ip-security/` (admin page,
store, service, components), `pages/AuditLogPage.tsx`,
`pages/ErrorMonitoringPage.tsx`.
**Migrations:** none in either pass — pass 1's fixes were all application-logic
only (the audit hash-chain version bump changes what new rows hash over, not
the schema; existing rows are unaffected and verify unchanged). Pass 2's
findings work made no code change; a Codex review round on the pass-2 PR
itself did produce one small frontend fix — see "Small fix applied this
pass" below.

---

## Scope

This is the most heavily pre-audited feature in the rotation after
messaging/notifications and integrations: a module audit (SEC-1 through
SEC-10) and a 4-pass app-review, both describing this as "an exhaustively
hardened surface." Given the size (~4,450 L across 7 files) and significant
growth in specific files since the last full read — `core/audit.py` 576→922 L
(+60%), `error_logs.py` 248→342 L (+38%), `security_monitoring.py` service
1,009→1,073 L, `ip_security.py` endpoint 525→555 L — three parallel
background agents split the surface: (A) the audit hash chain + error logs,
(B) security monitoring + alerts, (C) IP allowlisting + geo-blocking. Each
was briefed to re-verify prior findings against current code, not re-derive
them, and give extra scrutiny to the grown portions.

## Verified good ✅ (re-confirmed, not re-derived)

- **SEC-1** (in-memory tracking caps): `_enforce_key_caps()` still hard-caps
  every tracking dict at `_MAX_TRACKING_KEYS`, called unthrottled from the
  hot `detect_brute_force` path. No new unbounded tracking structure was
  added in the grown code.
- **SEC-2** (head + tail chain-truncation detection): both halves intact —
  genesis-hash anchoring and the checkpoint tail cross-check.
- **SEC-3/SEC-5** (error-log size caps, schema/column-width alignment):
  intact.
- **SEC-4** (audit-log LIKE search escaping via `like_pattern()`): intact.
- **SEC-6** (`security_alerts` org-scoping across all four methods): intact,
  no new alert-handling method bypasses it.
- **SEC-7** (rehash fails closed on keyed-row tamper; break-glass env gate
  on the global rehash op): intact.
- **SEC-8 part 2** (`CountryBlockRule` mutation gated on
  `GEOIP_ALLOW_COUNTRY_RULE_MANAGEMENT`; `GEOIP_FAIL_CLOSED` posture): intact.
- **SEC-9** (session_id fingerprinted in audit export; XSS-safe error
  viewers): intact.
- **SEC-10** (audit reads/exports filter `AuditLog.organization_id`
  directly, not a `user_id` subquery): intact.
- **IP-exception self-service is not exploitable**: a member cannot
  self-grant a bypass — exceptions are created `PENDING`; approval requires
  `security.manage`/`settings.manage`; every by-id exception operation is
  org-scoped; `get_my_exceptions` is user-scoped. (This workflow's
  enforcement effect is addressed separately below — SEC2-28-2.)
- **`get_client_ip` fail-closed XFF handling**: unchanged.
- **E712 cleanliness**: confirmed zero `== True`/`== False` comparisons
  across all seven files.
- **H1/H4/M9** (org-scoped audit reads, keyed HMAC chain, append-only except
  the gated rehash tool): hold, with one documentation nuance below.

## Findings

### SEC2-28-1 — MEDIUM — Orphaned account creation on a denied role-grant ceiling check — ✅ FIXED

**What:** `create_member` (`POST /users`) flushed the new `User` row to the
database (`db.add(new_user)` / `await db.flush()`) _before_ checking whether
the caller's own permissions cover the requested `role_ids`
(`_enforce_role_grant_ceiling`, called afterward). A denied ceiling check
calls `report_privilege_escalation_attempt`, which fires a CRITICAL security
alert and — by design, so the alert survives the 403 about to be raised —
**commits the entire current transaction**, not just the alert row. Since
the new user had already been flushed into that same transaction, the commit
persisted it too: an admin whose role selection exceeded their own grant
ceiling would see a 403 and believe creation failed, while a live, `ACTIVE`,
password-set account with no roles at all silently existed in the database,
permanently occupying that username/email/membership-number until an
operator noticed and cleaned it up.
**Where:** `app/api/v1/endpoints/users.py`, `create_member`.
**Fix:** reordered the function so the requested roles are resolved and
ceiling-checked _before_ the user row is created — the only part that
actually needs `new_user.id` (the `user_roles.insert()` calls) still runs
after the flush, unchanged. `report_privilege_escalation_attempt`'s general
commit-for-durability behavior is untouched, since every _other_ call site
already runs before any of the caller's own writes. Guard test added
(source-order assertion, matching this file's established
`test_privilege_ceiling_wiring.py` pattern for exactly this class of
regression).

### SEC2-28-2 — MEDIUM — Audit hash chain didn't cover `event_category`/`severity` — ✅ FIXED

**What:** `_build_hash_data` (used by both verify and rehash) and the
create-time `log_data` dict both included `event_category` and `severity` —
but `calculate_hash`'s `fields` list never read either one. This was a
genuine, symmetric gap (not a create/verify mismatch): a DB-write-level
attacker (insider, compromised DB credential) could rewrite either field on
an existing row — e.g. `severity: critical → info`, or `event_category:
security → general` — with no hash mismatch and no chain break.
`verify_integrity` would report `verified: True` on the tampered row. Both
`audit_logs.py` and `security_monitoring.py`'s admin views filter/group by
exactly these two fields, so this was a practical way to hide a
critical/security incident from severity- or category-filtered review —
undermining the chain's core promise for the two fields most likely to
matter to a reviewer scanning for something serious.
**Where:** `app/core/audit.py`, `calculate_hash`.
**Fix:** bumped to hash version 4, which adds `event_category` and
`severity` to the hash input (matching the v3 precedent that added
`organization_id`). Existing v1/v2/v3 rows keep verifying byte-identically
without the new fields — only new rows (written at v4) cover them. 2
regression tests added: one confirms a severity/category change now changes
the hash at v4 while v3 stays unaffected; one updates the existing
`_CURRENT_HASH_VERSION == 3` assertion (and a DB-backed
`hash_version == 3` assertion in a sibling test file) to the new value.

### SEC2-28-3 — LOW/MEDIUM — `GET /ip-security/blocked-attempts` was permanently empty — ✅ FIXED

**What:** the `blocked_access_attempts` table (and its admin-visibility
endpoint) exist specifically to record denied requests for incident
response, but nothing in the codebase ever inserted a row — the actual
block-logging path (`IPBlockingMiddleware._log_blocked_attempt`) wrote only
to `audit_logs`. An admin checking this endpoint after suspecting an attack
would see an empty list regardless of how much traffic was actually being
blocked — a false-negative risk for exactly the use case the table's own
docstring describes ("Critical for security auditing and identifying attack
patterns").
**Where:** `app/core/security_middleware.py`, `_log_blocked_attempt`.
**Fix:** the same method now also inserts a `BlockedAccessAttempt` row
(ip_address, country_code/name, block_reason, request path/method,
user-agent) alongside the existing audit-log write, in the same
best-effort try/except so a logging failure still can't affect the actual
block decision. Guard test added confirming both writes happen together
with the right field values.

### SEC2-28-4 — LOW/MEDIUM — `add_blocked_country` 500'd on re-blocking a previously-unblocked country — ✅ FIXED

**What:** `CountryBlockRule.country_code` is unique, and unblocking is a
soft delete (`remove_blocked_country` sets `is_blocked = False`, never
deletes the row) — but `add_blocked_country` always constructed and
inserted a brand-new row with no existing-row check. Block → unblock →
re-block on the same country hit the unique constraint and surfaced as a
generic 500 (via the shared `handle_service_errors` catch-all) instead of
succeeding or returning a clean validation error.
**Where:** `app/services/ip_security_service.py`, `add_blocked_country`.
**Fix:** look up an existing row by `country_code` first; if found, update
it in place (`is_blocked=True`, refresh `reason`/`risk_level`/`updated_by`,
`country_name` if supplied) instead of always inserting. 2 regression tests
added (re-block updates in place with no insert; a genuinely new country
still inserts).

### Cleanup — two orphaned comment banners removed

`ip_security_service.py` carried two `# ====...` section banners with
nothing under them — the methods they used to head were removed at some
earlier, undated point (confirmed via the surrounding code, not via git
history, which this repo's squash-merge topology couldn't resolve
precisely). Removed both; no behavior change.

## Flagged — needs a product decision, not fixed

### SEC2-28-5 — HIGH (by-design-safe direction, but a real functional gap) — Approved IP-allowlist exceptions have no effect on geo-blocking enforcement — ✅ RESOLVED (2026-10-05)

**Resolved (owner decision INT2-28, option (a)):** when the country check would block a request, `IPBlockingMiddleware` asks `ip_has_active_allowlist_exception` whether that exact address holds an approved, in-date allowlist exception and lets it through if so. The lookup is keyed on the single address, never unioned into a list, cached for 60 seconds in a map capped at 10,000 entries, and fails closed. Accepted consequence: an exception approved in one department lets its address past the shared country block for every request. Tests: `test_ip_allowlist_middleware.py`, `test_ip_exception_lookup_db.py`. As found:

**What:** `IPBlockingMiddleware.__call__` calls `geoip.is_ip_blocked(client_ip,
set())` unconditionally — the allowlist argument is always empty, at the
only call site in the app. This is intentional: PR #1544 (2026-08-17) closed
a real cross-tenant hole where the middleware previously unioned every org's
approved `IPException` rows into one set, so one org's approved travel
exception silently let _any_ org's geo-blocked traffic through (this
middleware runs pre-auth, before any tenant context exists). The fix removed
the union rather than replacing it with a safe per-tenant mechanism, and
nothing downstream was updated to reflect that — the class docstring still
said "Supports IP allowlist exceptions," and the module-audit doc's SEC-8
writeup still claimed a fail-closed deployment "lets internal/LAN and
allowlisted operators recover."
**Why not fixed:** the `IPException` request → approve workflow is still
fully functional in the API (create, approve, org-scoped, permission-gated)
and persists rows that enforcement now never reads — a member whose
exception is approved specifically so they can work from a blocked country
is still blocked, with no error message pointing at the real cause. This
needs an actual decision, not a drive-by: either (a) restore a _safe_
version of the feature — a per-IP-only allowlist lookup, keyed on the IP
alone rather than unioned across orgs, which the existing org-scoped
`get_all_active_allowed_ips` could plausibly feed if adapted — or (b)
retire the feature explicitly (relabel/remove the create-exception UI so
nobody approves a request that silently does nothing). Both are behavior
changes an owner should choose, not something to guess at in a security
pass. Corrected the stale class docstring and the module-audit doc's claim
in place; mirrored into `KNOWN_LIMITATIONS.md` as a new open-decision row
(the SEC-8 row was also corrected — it repeated the same stale "allowlisted
operators can recover" claim).

### SEC2-28-6 — LOW — TOCTOU race in the IP-exception duplicate-request check

`request_ip_exception`'s "does a pending/approved exception already exist
for this user+IP" check is a plain read-then-insert with no row lock and no
DB-level unique constraint. Two concurrent identical requests from the same
user could both pass the check and create two `PENDING` rows for the same
IP. Not a security bypass (approval is still required, and per SEC2-28-5
approval currently has no enforcement effect anyway) — worst case is
duplicate admin-queue clutter. Flagged for completeness, not fixed;
proportionate effort given it's an admin-UX nicety, not a capacity or
authorization boundary.

### Tangential note — `system.run_tasks` blast radius (out of this pass's file scope)

`POST /scheduled/run-task?task=audit_log_archival` (gated on
`system.run_tasks`) can trigger the platform-wide audit-retention purge
outside the weekly cron's single-worker claim, with no lock of its own
around `archive_expired_logs` — a manual trigger racing the cron could
compute overlapping purge ranges. Low practical risk (rare, high-privilege
action; default retention is 2555 days) and not itself a finding, but
raised for whichever future pass covers `core/permissions.py`/positions to
confirm `system.run_tasks` truly cannot be granted by an org's own admin —
if it can, this would be the same class of gap SEC-7 already closed for the
audit-rehash op specifically.

## Schema & migration notes

None. The hash-version bump (SEC2-28-2) is pure application logic — no
column change, no migration. `BlockedAccessAttempt` (SEC2-28-3) and
`CountryBlockRule` (SEC2-28-4) both already existed with the columns used.

## Guard tests added

- `tests/test_privilege_ceiling_wiring.py`: `test_create_member_ceiling_check_runs_before_the_user_is_flushed`.
- `tests/test_audit_hash_chain.py`: `test_v4_includes_event_category_and_severity`;
  updated `test_default_version_is_keyed`'s version assertion.
- `tests/test_audit_org_scoping.py`: updated `hash_version` assertion to 4.
- `tests/test_security_middleware.py`: `TestIPBlockingMiddlewareBlockedAttemptLogging`.
- `tests/test_ip_security_service.py`: `TestAddBlockedCountry` (2 tests).

## Completion gate

| Check                                                                                           | Result                  |
| ----------------------------------------------------------------------------------------------- | ----------------------- |
| `flake8` (changed files)                                                                        | clean                   |
| `black --check` (changed files)                                                                 | clean                   |
| `isort --check-only` (changed files)                                                            | clean                   |
| `python3 scripts/validate_migrations.py --strict`                                               | PASSED (no migrations)  |
| backend tests, scope (audit/security_monitoring/ip_security/privilege_ceiling/users/middleware) | 268/268 passed          |
| backend tests, full suite                                                                       | 8927 passed, 22 skipped |

---

## Pass 2 (2026-08-31)

**Scope check first — corrected mid-pass by Codex review.** This pass
originally diffed all nine files this doc covers against the commit pass 1's
PR (#1911) merged as and reported **byte-identical, zero lines changed**
across all nine, treating the pass as pure re-verification plus a
frontend-only review. That was wrong for one file: `core/security_middleware.py`
changed by 159 additions / 117 deletions in PR #1917 (`5a1f859c`, feature 33 —
"core-infra," merged 2026-08-27, four days after pass 1's #1911 merged),
which this pass's diff was run against the wrong baseline and missed
entirely — a real methodology failure, not a rounding error, since it made
every downstream claim about `SecurityMonitoringMiddleware`'s wiring and
severity stale.

**What #1917 actually changed, and why it matters here:** before it,
`SecurityMonitoringMiddleware` read `request.state.user` for the acting
user's id — before `self.app()` had run, and under the wrong attribute name
(the real one is `.authenticated_user`) — so `user_id` was _always_ `None`
and session-hijack/data-exfiltration detection **never fired for any
authenticated request**, silently, since the code path is wrapped in a bare
`except Exception: pass`. #1917 fixed the timing (read
`request.state.authenticated_user` _after_ `self.app()` returns), fixed
`session_id` (previously read from an `X-Session-ID` header no regular
client ever sends — only onboarding does — so hijack detection still never
ran even after the timing fix; now derived by hashing the session's own
auth token), added the `db.commit()` both detectors were missing (their
`SecurityAlertRecord`/audit-log writes were silently rolled back on scope
exit before this), and replaced `EXPORT_ENDPOINTS`'s four entries — none of
which matched a real route — with fifteen that do. Net effect: as of this
pass, session-hijack and data-exfiltration detection for authenticated
requests are _actually wired_ for the first time, where pass 1 (reviewing
`security_monitoring.py`'s detector logic in isolation, without reading the
middleware that calls it) had no way to know they weren't. This pass
re-verified pass 1's five findings against the current code (unaffected by
#1917 — none touch `security_middleware.py`'s IP-enforcement path this doc
also covers) and reviewed the **frontend** for the first time (pass 1 was
explicitly backend-only), but SEC2-28-7 below had to be substantially
rewritten once the corrected baseline was in hand.

### Re-verified — all still hold

- **SEC2-28-1** (role-grant ceiling before user flush, `users.py`): fix intact,
  source-order guard test still passes.
- **SEC2-28-2** (hash v4 covers `event_category`/`severity`, `core/audit.py`):
  fix intact, `_CURRENT_HASH_VERSION == 4`, both regression tests pass.
- **SEC2-28-3** (`BlockedAccessAttempt` row written alongside the audit log,
  `security_middleware.py::_log_blocked_attempt`): fix intact. Also confirmed
  the fix has a real frontend consumer — `BlockedAttemptsTable.tsx`, wired
  through the `blocked-attempts` tab on `/ip-security` — so the endpoint this
  fixed is not itself an instance of the gap found below.
- **SEC2-28-4** (`add_blocked_country` updates an existing row instead of
  re-inserting, `ip_security_service.py`): fix intact, both regression tests
  pass.
- **SEC2-28-5** (approved IP-allowlist exceptions have no enforcement effect):
  still open, unchanged — `IPBlockingMiddleware.__call__` still calls
  `geoip.is_ip_blocked(client_ip, set())` with a hardcoded empty set at the
  only call site. Still needs the owner decision described in pass 1.
- **SEC2-28-6** (TOCTOU on the duplicate-exception check,
  `request_ip_exception`): still open, unchanged — the existing-row check at
  `ip_security_service.py:90-106` is still a plain read then insert with no
  row lock or unique constraint.

Backend re-run: `pytest tests/test_privilege_ceiling_wiring.py
tests/test_audit_hash_chain.py tests/test_audit_org_scoping.py
tests/test_security_middleware.py tests/test_ip_security_service.py` — 129/129
passed.

### Frontend, reviewed for the first time this pass

Found the module: `frontend/src/modules/ip-security/` (admin page, store,
service, three table/form components), plus `pages/AuditLogPage.tsx` and
`pages/ErrorMonitoringPage.tsx`. All use the shared global axios instance
(no module-specific auth gap, Pitfall #7 n/a), no `window.confirm/alert/
prompt` (`IPSecurityAdminPage.tsx` uses `useConfirm()` correctly for the
unblock-country action), no `dangerouslySetInnerHTML` anywhere in the four
files reviewed (React's default escaping covers `BlockedAttemptsTable`'s
`blockReason`/`requestPath` and the audit/error viewers' free-text fields —
matches the existing `docs/KNOWN_LIMITATIONS.md` SEC-9 row's "no stored-XSS
path" claim, re-confirmed rather than re-derived), no banned
`.toLocaleString()`-family date methods, `/security/`, `/audit-logs`, and
`/ip-security/` are all present in `UNCACHEABLE_PREFIXES`
(`frontend/src/utils/apiCache.ts`), and `/errors` is separately covered.
`AuditLogPage`/`ErrorMonitoringPage` routes carry a `ProtectedRoute`
permission gate matching (or a reasonable superset of) their backend
endpoints' `require_permission` — `IPSecurityAdminPage`'s did not
(`security.manage` only, where the backend accepts `security.manage` OR
`settings.manage`); this pass's original claim that all three matched was
wrong and is fixed below, not just corrected in the writeup.

### SEC2-28-7 — HIGH (operational-security value, not an access-control bypass) — `security_monitoring.py`'s alert surface has no admin UI, and two of its four detectors have a deeper visibility gap than "missing UI" alone — ✅ RESOLVED (2026-10-05), one residual

**Resolved (owner decision SEC2-28-alerts, "build UI + backend fixes"):**

- **Admin screen.** `/admin/security-alerts` (`SecurityAlertsPage`, `audit.view`) lists the department's alerts by state (open / unacknowledged / acknowledged / resolved) with totals, and offers Acknowledge and Resolve only to `audit.export` holders — the backend's existing gate, so a read-only auditor is never shown a control that would 403. Resolve takes an optional note (≤1,000 characters) stored on the new `security_alerts.resolution_note` column (migration `9a4c2e7b5d18`). The first acknowledger and the resolution are never overwritten: a second acknowledge or resolve is a 409, and the row is read `FOR UPDATE` so two officers cannot race past that check. Resolving an unacknowledged alert acknowledges it in the same step. Both actions write an org-attributed audit event (`security_alert_acknowledged` / `security_alert_resolved`, the latter carrying the note).
- **Exfiltration sizing.** `SecurityMonitoringMiddleware` now counts the bytes it actually sends in `http.response.body` messages instead of reading a `Content-Length` header `StreamingResponse` never sets, so every export is sized — streamed or not. Nothing is buffered; it is a running integer.
- **Parameterized export routes.** `EXPORT_ENDPOINT_TEMPLATES` lists export routes that carry a path parameter (`/training/programs/programs/{program_id}/export`), matched one segment per parameter. `TestExportEndpointsCoverage::test_every_parameterized_export_route_is_matched` pins the templates to the live GET/POST route table.
- **Exports logged.** Every completed (2xx) request to an export route writes a `data_export` audit event — route, method, byte count, member, IP — and nothing else: not the query string (filters and searches can name members) and never the body. `GET /security/download-activity` (`audit.view`) lists the department's rows; the screen's second tab shows them.
- **Brute-force attribution.** `login` now passes the matched account's `user_id`/`organization_id` from `AuthFailure` to `detect_brute_force`, so an alert raised on a failed sign-in against a real account lands in that department's view (it also makes the per-user threshold reachable, which it never was). An alert with no user and no named org is attributed to the installation's only organization when there is exactly one — with one tenant there is no one else it could belong to.

**Residual (still open, in `KNOWN_LIMITATIONS.md`):** on a **multi-organization** installation, a brute-force alert against an _unknown_ username has no tenant and stays `organization_id = NULL`, visible to no one. Showing it needs a platform-operator role that does not exist; that design is not inferred here.

Tests: `backend/tests/test_security_alert_workflow.py`, `test_security_middleware.py::TestExportEndpointsCoverage`, `frontend/src/pages/SecurityAlertsPage.test.tsx`.

As found:

**Corrected after Codex review, in two rounds** (nine findings across this
section were wrong or overstated in the original writeup — severity,
visibility, and the underlying wiring status — all now verified directly
against the code rather than assumed):

**What actually fires, and at what severity** (`app/services/
security_monitoring.py`): `detect_brute_force` (called from `endpoints/
auth.py`, twice, on every login attempt) creates a `ThreatLevel.HIGH` alert
once the per-IP/per-user hourly failed-attempt threshold is crossed — never
CRITICAL. `detect_data_exfiltration` (called from
`core/security_middleware.py`'s `SecurityMonitoringMiddleware`, post-response,
on export endpoints) creates a `HIGH` alert for a single large transfer, and
escalates to `CRITICAL` only if the user's rolling 24h total exceeds 5× the
single-transfer threshold. `detect_data_exfiltration` also accepts an
optional `destination` argument that would escalate an external transfer to
`CRITICAL` (`AlertType.EXTERNAL_DATA_TRANSFER`) — but the sole production
call site (`security_middleware.py:1406`) never supplies it, so that branch
is unreachable as currently wired; only the cumulative-volume path can
produce a CRITICAL exfiltration alert today. `detect_session_hijack` and
`report_privilege_escalation_attempt`/`detect_privilege_escalation` are the
only two that are unconditionally `CRITICAL`. The original finding's "all
five paths create `ThreatLevel.CRITICAL` rows" was wrong for three of the
five; the audit-log calls in the hijack/exfiltration paths pass
`severity="critical"`, but that is the _audit event's_ severity label, a
separate field from the persisted alert's `threat_level` — the two were
conflated.

**The authenticated-path detectors already have a visibility path — just
not the one being asked for.** `detect_session_hijack`,
`detect_data_exfiltration`, and `report_privilege_escalation_attempt` each
call `log_audit_event(..., user_id=user_id, ...)`, and
`AuditLogger.create_log_entry` (`core/audit.py`) resolves `organization_id`
from that `user_id` when the caller doesn't pass one explicitly — so these
three land as org-scoped rows in `audit_logs`, and `AuditLogPage`
(`/audit-logs`, already routed and permission-gated) already lists and
filters them. The real, narrower gap for these three: there is no
dedicated _alert_-specific view with acknowledge/resolve actions — an admin
combing the audit log can find "session_hijack_suspected," but nothing
tells them a security alert exists and is unresolved, and
`acknowledge_alert`/`resolve_alert` (which mutate the separate
`SecurityAlertRecord` table, not `audit_logs`) have no UI caller at all.

**Brute-force alerts are a distinct, more severe gap: no view can show
them, not just the missing one.** `auth.py`'s login handler calls
`detect_brute_force(db, ip=login_ip, user_id=None, success=False)` on
_every_ failed login — unconditionally, since `authenticate_user` returns
`user=None` on both an unknown username and a wrong password for a known
account, so there is no branch where a failed-login brute-force alert ever
carries a `user_id`. `_add_alert`'s `organization_id` is derived from
`alert.user_id` (`None` → `organization_id=None`, "platform-level" per its
own comment), and `get_recent_alerts`/`acknowledge_alert`/`resolve_alert`
all filter `SecurityAlertRecord.organization_id == organization_id` — a
brute-force alert with `organization_id=NULL` is excluded by every one of
them, unconditionally. This is not something a straightforward "add the
missing admin screen" fix closes: even a hypothetical
`security_monitoring.py` frontend calling the existing endpoints as-is could
never surface a single brute-force alert, because no org-scoped query
matches a `NULL` row and there is no platform-level/cross-org alert view in
this codebase at all. Closing it requires deciding who is authorized to see
a platform-wide alert (every org's admin? a new platform-operator role?)
without weakening the tenant isolation `get_recent_alerts` et al. currently
enforce correctly for every other alert type — a genuine access-control
design question, not a drive-by fix, and out of scope for this pass.

**The data-exfiltration detector also has a real backend gap, not just a
missing frontend:** `SecurityMonitoringMiddleware` only calls
`detect_data_exfiltration` when the response carries a `Content-Length`
header (`if content_length_value:`). `StreamingResponse` — Starlette's type
for a response whose body isn't fully known upfront — never gets one
computed automatically, and confirmed by reading three of
`EXPORT_ENDPOINTS`' fifteen routes (`admin_hours.py::export_entries`,
`equipment_check.py::export_csv`, `finance.py`'s CSV export) that each
returns `StreamingResponse(iter([csv_content]), ...)` with no `Content-Length`
in its `headers=`, even though the full CSV is already built in memory
before the response is constructed — nothing here is a true incremental
stream. So bulk exports through at least these three routes (likely more of
the fifteen; not exhaustively audited every route this pass) create no
data-exfiltration alert at any size, regardless of how much data leaves.
This needs a backend fix (compute and attach `Content-Length` for these
routes, or a size-tracking approach in the middleware that doesn't depend on
that header) rather than a frontend one, and is flagged rather than fixed
here since it touches the export handlers themselves, not just the
monitoring/alerting layer this doc's scope covers.

**What is still accurately "detected but has no UI at all":** the
`security_monitoring.py` endpoint surface itself. None of its 13 endpoints
(`/security/status`, `/alerts`, `/alerts/{id}/acknowledge`,
`/alerts/{id}/resolve`, `/audit-log/integrity`, `/audit-log/status`,
`/audit-log/checkpoint`, `/audit-log/rehash`, `/audit-log/entries`,
`/audit-log/export`, `/intrusion-detection/status`,
`/data-exfiltration/status`, `/manual-check`) has a working frontend
consumer. `frontend/src/services/adminServices.ts` does define a
`securityService` wrapper for five of them (`getStatus`, `getAlerts`,
`acknowledgeAlert`, `verifyAuditIntegrity`, `triggerManualCheck`), but
confirmed by exhaustive grep (`grep -rn "'/security/` and
`grep -rn securityService` across `frontend/src`) that nothing calls it —
exported from `adminServices.ts`, re-exported from `services/api.ts`,
consumed by zero components, pages, or stores. The other eight endpoints
have no frontend wrapper method at all. `AuditLogPage` (`audit_logs.py`),
`ErrorMonitoringPage` (`error_logs.py`), and `IPSecurityAdminPage`
(`ip_security.py`) all exist, are routed, and are permission-gated
correctly — three of this feature's four backend files have a working admin
screen; `security_monitoring.py` specifically does not.

**Where:** `backend/app/api/v1/endpoints/security_monitoring.py` (all
routes, no frontend consumer); `backend/app/services/security_monitoring.py`
(`_add_alert`, org-NULL platform alerts); `backend/app/core/
security_middleware.py` (`Content-Length`-gated exfiltration check);
`admin_hours.py`/`equipment_check.py`/`finance.py` (confirmed
`StreamingResponse` exports with no `Content-Length`).

**Why not fixed:** three distinct pieces of real work, none a drive-by fix —
a new admin screen with an alert list/detail view and acknowledge/resolve
actions (permission decision: `audit.view` for the read endpoints matches
the backend; both `/alerts/{id}/acknowledge` and `/alerts/{id}/resolve` —
not just `resolve` — require `audit.export` server-side, same as the
destructive `/audit-log/rehash`/`checkpoint` ops, so a screen admitting
`audit.view`-only holders for reads needs its two mutation actions gated
separately or they 403 for every read-only auditor who can see them); a
platform-level alert ownership/viewing design for `organization_id=NULL`
rows that does not weaken existing tenant isolation; and a `Content-Length`
fix across however many of the fifteen `EXPORT_ENDPOINTS` routes turn out to
use `StreamingResponse` without one. All three flagged; mirrored into
`docs/KNOWN_LIMITATIONS.md`.

### Small fix applied this pass — IP-security route permission gate

**What:** `frontend/src/modules/ip-security/routes.tsx`'s `/ip-security`
route required only `security.manage`, while every administrative mutation
in `ip_security.py` accepts `security.manage` **or** `settings.manage` (the
file's own module docstring documents the OR) — a `settings.manage`-only
admin was authorized by the API but refused the page. Caught by Codex
review of this doc's original (incorrect) claim that the two already
matched.
**Fix:** `requiredPermission="security.manage"` →
`requiredAnyPermission={['security.manage', 'settings.manage']}`, using
`ProtectedRoute`'s existing any-of support (already used by
`communications`/`scheduling` routes elsewhere in the codebase). This alone
turned CI red: `src/modules/testing/testingRegistry.test.ts`'s
`repeats each route gate exactly` test compares every route's actual gate
against a source-of-truth registry (`testingRegistry.ts`), which still
declared `/ip-security` as `permission: 'security.manage'` — updated to
`anyPermission: ['security.manage', 'settings.manage']` to match.
`npx eslint`, `tsc --noEmit`, and the full frontend suite (`npx vitest run`,
5520/5520) all pass.

### Minor note — `/admin/errors` route permission doesn't match its API's

`frontend/src/modules/admin/routes.tsx` gates `/admin/errors`
(`ErrorMonitoringPage`) on `settings.manage`, but every `error_logs.py`
endpoint it calls requires `audit.view` (list/stats), `audit.export`
(export), or `audit.manage` (clear) — three different, more specific
permissions, none of which is `settings.manage`. Both directions fail safe
(the backend is the real authorization boundary and enforces correctly
either way — a `settings.manage`-only admin who reaches the page gets clean
403s from the API, not data; an `audit.view`-only admin is simply refused
the route and never reaches the API at all), so this is a UX/consistency
gap, not a security bypass. Changing the route gate is a one-line change but
changes who can reach the screen in both directions, so it is left as a
flagged observation rather than fixed inline.

## Guard tests added (Pass 2)

None new, but the one code change this pass (the `IPSecurityAdminPage`
route permission fix) is protected by an _existing_ test that actually
covers it — `src/modules/testing/testingRegistry.test.ts`'s
`repeats each route gate exactly` — corrected from an earlier draft of this
section that credited `routeIntegrity.test.ts` and the `ip-security` store
test instead: neither of those touches route permissions at all
(`routeIntegrity.test.ts` checks declared paths and navigation targets;
`vitest run src/modules/ip-security`'s one test exercises the Zustand
store), so reverting the route to `requiredPermission="security.manage"`
would have left that reported suite green. The `testingRegistry.ts` entry
this fix required (`anyPermission: [...]`, replacing `permission: '...'`)
is what the gate-comparison test actually diffs against, and it caught the
drift live — see "Fix" above. SEC2-28-7's remaining findings (brute-force
platform-alert visibility, the exfiltration `Content-Length` gap, the
external-destination-escalation dead code, and the missing alert UI) are
all flagged, not fixed, so none has a reproducible code path to pin.

## Completion gate (Pass 2)

One small frontend fix this pass (the route permission gate); everything
else is findings-only. Ran the gate against the nine backend files and the
frontend files reviewed this pass, rather than skipping it as "n/a," per
CLAUDE.md.

| Check                                                                                                               | Result                     |
| ------------------------------------------------------------------------------------------------------------------- | -------------------------- |
| `flake8` (9 backend files this doc covers)                                                                          | clean                      |
| `black --check` (same 9 files)                                                                                      | clean                      |
| `isort --check-only` (same 9 files)                                                                                 | clean                      |
| `python3 scripts/validate_migrations.py --strict`                                                                   | n/a — no migration touched |
| backend tests, scope (privilege_ceiling/audit_hash_chain/audit_org_scoping/security_middleware/ip_security_service) | 129/129 passed             |
| `node scripts/tsc-native.mjs --noEmit` (full project, per the wrapper CLAUDE.md documents)                          | 0 errors                   |
| `npx eslint` (ip-security module + AuditLogPage/ErrorMonitoringPage/adminServices.ts, the files reviewed this pass) | 0 errors/warnings          |
| `npx vitest run` (full frontend suite, after the route permission fix + its `testingRegistry.ts` update)            | 5520/5520 passed           |

---

## Pass 3 (2026-09-06)

**Re-verification split across three parallel readers**, matching pass 2's
split: (A) `core/audit.py` + `audit_logs.py` + `error_logs.py`, (B)
`services/security_monitoring.py` + its endpoint file, (C) `ip_security.py` +
`ip_security_service.py` + `geoip.py` + `security_middleware.py`'s
`IPBlockingMiddleware`/`SecurityMonitoringMiddleware`. Each was briefed to
re-verify prior findings against current code, not re-derive them, and to
give extra scrutiny to anything that had grown or changed since pass 2.

### Re-verified — all still hold, nothing regressed

- **SEC-1** (in-memory tracking caps): still intact, and the growth in
  `security_monitoring.py` (below) added a new tracker that is correctly
  included in the capped set.
- **SEC-2** (genesis-hash anchoring + tail-truncation checkpoint
  cross-check): both intact, unchanged.
- **SEC-4** (audit search LIKE escaping via the shared `like_pattern()`
  helper): intact.
- **SEC-6** (`security_alerts` org-scoping across all four methods): intact;
  no new alert-handling method added since pass 2 bypasses it.
- **SEC-7** (rehash fails closed on a keyed-row mismatch; break-glass
  `AUDIT_ALLOW_CHAIN_REHASH` gate; `/checkpoint`/`/integrity` on
  `audit.export`/`audit.view`): intact.
- **SEC-8** (fail-closed geo-blocking behind `GEOIP_FAIL_CLOSED`; private/
  reserved IPs checked before the country lookup; `CountryBlockRule`
  mutation gated behind `GEOIP_ALLOW_COUNTRY_RULE_MANAGEMENT`): intact.
- **SEC-9** (`_fingerprint_session_id` non-reversible, applied in
  `/audit-log/export`): intact. Also confirmed why `audit_ship_service.py`
  (new to this feature's scope — see below) doesn't need the same
  treatment: its serializer (`AuditLogger.serialize_row`) doesn't include
  `session_id` in the shipped payload at all, so there's no raw value to
  redact there in the first place.
- **SEC-3/SEC-5** (error-log per-item/total size caps; `error_type` schema
  cap aligned to the DB column width): intact.
- **SEC2-28-1** through **SEC2-28-4** (all previously FIXED): intact,
  unchanged.
- **SEC2-28-5** (HIGH, flagged, not fixed) — approved IP-allowlist
  exceptions still have zero enforcement effect. Confirmed
  `IPBlockingMiddleware.__call__` is still the only production call site of
  `is_ip_blocked`, still with a hardcoded empty set. Still needs the owner
  decision described in pass 1.
- **SEC2-28-6** (LOW, flagged, not fixed) — the TOCTOU race in
  `request_ip_exception`'s duplicate-pending-exception check is still
  present, same shape.
- **SEC2-28-7** (HIGH, flagged, not fixed) — re-verified in full, including
  the exact severities (`detect_brute_force` HIGH-only,
  `detect_data_exfiltration` HIGH/CRITICAL-on-cumulative with a still-dead
  `destination`-escalation branch, `detect_session_hijack`/privilege-
  escalation unconditionally CRITICAL), the still-open `organization_id=NULL`
  brute-force-alert invisibility gap, and the still-zero frontend consumers
  of `security_monitoring.py`'s endpoint surface. **Scope of the
  `Content-Length`-gated exfiltration gap sharpened:** pass 2 sampled 3 of the
  15 `EXPORT_ENDPOINTS` routes and found each returned `StreamingResponse`
  with no `Content-Length`; this pass grepped every `StreamingResponse(` call
  site across `app/api/v1/endpoints/` (16 call sites in 10 files, a superset
  of `EXPORT_ENDPOINTS`) and confirmed **none** sets `Content-Length` — the
  gap is effectively the entire export surface, not a sampled subset. Same
  severity/ownership as pass 2 filed it; still needs the backend fix
  (`Content-Length` computed for buffered-then-streamed exports, or a
  size-tracking approach that doesn't depend on that header) rather than
  anything in this feature's own files.

### New — dead detector code (LOW, flagged, not fixed)

`security_monitoring.py`'s `analyze_request`, `_check_rate_limit`, and
`_check_injection_patterns` — the SQL-injection/XSS/path-traversal
pattern-matching detector and the generic rate-limit-violation detector —
have **zero production callers**. Grepped every call site across
`app/core/security_middleware.py` and the rest of `backend/app`: the only
callers are this file's own tests. This isn't a new vulnerability (inert
code opens nothing), but the module's own docstring describes "comprehensive
security monitoring" including pattern-based attack detection that, as
wired, never inspects a real request. Same shape as SEC2-28-7's "detected but
no UI" framing, just one layer earlier: "written but never invoked." Worth a
product decision (wire it into `SecurityMonitoringMiddleware`, or remove it)
rather than a drive-by change to code three passes have now read without
flagging it — not fixed here.

### Scope correction — `audit_ship_service.py` added to this feature's file list

**What:** `app/services/audit_ship_service.py` (off-host audit-log shipping
to `AUDIT_SHIP_WEBHOOK_URL`, an ISO/IEC 27001 A.8.15 control — HMAC-signed
NDJSON batches, watermark-based delivery) shares the audit signing key and
row serializer with `core/audit.py` and is squarely "audit logging" by any
reasonable scope definition, but has never appeared in this feature's file
list in the module audit or any of the three security-review passes. Added
to the Rotation table's principal-code column and reviewed against all seven
checklist dimensions for the first time.

**Verified good:** gated behind `system.run_tasks` for its manual
`/scheduled/run-task?task=audit_log_ship` trigger, same posture as
`audit_log_archival`'s existing gate; `_MAX_BATCHES_PER_RUN = 20` bounds one
run's work (Pitfall #9 spirit); the collector URL is re-validated via
`assert_outbound_url_safe(allow_private=AUDIT_SHIP_ALLOW_PRIVATE_DESTINATION)`
on every run, not just at config time; TLS certificate verification is on by
default (no `verify=False`); shipping every org's audit trail to one
platform-configured collector is a deliberate, documented design choice
consistent with the existing platform-level audit-chain model (SEC-7's
break-glass rehash is the same "no platform-super-admin role, so this is an
env-gated platform op" shape) — not a new tenant-isolation gap. **Already
tracked, not re-derived as new:** the outbound-request TOCTOU (the actual
`httpx` connection resolves DNS independently of `assert_outbound_url_safe`'s
own resolution, so a rebinding attacker can still win the race within a
single call) is one of six sites listed in `docs/KNOWN_LIMITATIONS.md`'s
"Outbound Integration Requests" entry, and `audit_ship_service.py` is
correctly still on that list — this pass's per-run re-validation closes a
narrower, different gap (a collector URL edited since the last run) and
doesn't change that entry.

**SEC2-28-9 — LOW/MEDIUM — watermark read was a plain SELECT, not a locking
read — ✅ FIXED**

**What:** `audit_log_ship` runs both on a schedule (every 30 minutes, per
`scheduled_tasks.py`'s registry) and via a manual
`/scheduled/run-task?task=audit_log_ship` trigger, so two runs can execute
concurrently — the same "scheduled runner racing a manual trigger" shape
pass 1 already raised as a tangential note for `audit_log_archival`, and
which this pass now finds actually landed here with no lock in place.
`_get_or_create_state`'s fetch of the singleton `AuditShipState` watermark
row was a plain `SELECT`, so two concurrent runs could both read the same
watermark, both ship an overlapping batch to the external collector, and
race to advance it — whichever run's transaction commits last could regress
the watermark, causing the next run to re-deliver rows already shipped.
Reproduced directly (not inferred): with the fix reverted, a real two-session
`asyncio.gather` test shipped one row's audit content twice to the collector
in 5/5 runs. Not a data-loss or authorization bypass — worst case is
duplicate off-host delivery, which the module's own design already tolerates
for failed-delivery retries — so scoped LOW/MEDIUM rather than HIGH.
**Where:** `app/services/audit_ship_service.py`, `_get_or_create_state`.
**Fix:** added `.with_for_update()` to the watermark read, serializing the
two runs — the second blocks until the first commits, then sees the
advanced watermark and ships only what's left (CLAUDE.md pitfall #27's
model, applied to a watermark advance rather than a capacity count). A
narrower, one-time race is accepted rather than also fixed: if the
`AuditShipState` row does not exist yet (only possible on the very first
`audit_log_ship` run ever, on a fresh install), two concurrent first-runs
could both attempt to insert `id=1` and one would hit a primary-key
conflict — logged as a delivery failure and retried next run, not a security
issue, and disproportionate to guard given it can only occur once in the
row's entire lifetime. Guard test
(`tests/test_audit_shipping.py::TestConcurrentShipRuns`) uses two real,
independently-committing sessions and `asyncio.gather`, asserting the total
delivered rows across both runs equals the actual new-row count (not
doubled, not lost) and the final watermark matches the newest row — verified
to fail reliably (5/5 runs) with the fix reverted and pass reliably (multiple
runs) with it in place.

### Guard tests added (Pass 3)

- `tests/test_audit_shipping.py`: `TestConcurrentShipRuns::test_two_concurrent_runs_never_double_ship_or_regress_watermark`.

### Completion gate (Pass 3)

One fix this pass (`audit_ship_service.py`'s watermark lock); everything
else is re-verification plus findings-only (the dead-detector note, the
scope correction). Ran the gate against the full repo, matching CI's scope.

| Check                                                                                               | Result                                                            |
| --------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                                                                       | clean                                                             |
| `black --check app/ tests/ alembic/`                                                                | clean (1,504 files)                                               |
| `isort --check-only app/ tests/ alembic/`                                                           | clean                                                             |
| `python3 scripts/validate_migrations.py --strict`                                                   | PASSED — 431 revisions, single head (no migration this pass)      |
| backend tests, scope (audit/security_monitoring/ip_security/error_log/privilege_ceiling/middleware) | 335/335 passed, 1 skipped (env-only)                              |
| backend tests, full suite                                                                           | 11,505 passed, 21 skipped (env-only, all pre-existing/documented) |
| frontend `tsc`/`eslint`/`vitest`                                                                    | n/a — no frontend file touched this pass                          |

---

## Pass 4 (2026-09-13)

Full re-read of all nine files this doc covers (`security_monitoring.py`
endpoint (677 L) + service (1,338 L — grown from pass 3's stated size;
byte-for-byte re-read start to finish, not diffed against a prior commit,
because this repo's squash-merge history makes the file's own git log an
unreliable diff baseline — the same caveat pass 2 hit on
`security_middleware.py`), `ip_security.py` (555 L) + `ip_security_service.py`
(722 L), `audit_logs.py` (169 L), `error_logs.py` (342 L), `core/audit.py`
(939 L), `core/geoip.py` (267 L), `audit_ship_service.py` (165 L), plus
`core/suspicious_ip.py` (236 L, named explicitly in `CLAUDE.md`'s Attack
Protection table and read for the first time under this feature's own file
list) and the `IPBlockingMiddleware`/`SecurityMonitoringMiddleware` sections of
`core/security_middleware.py`. `git log` confirms none of the nine core files
changed since pass 3 (2026-09-06) — the only touch in that window
(`f14370f`, onboarding navigation-layout work) doesn't touch this feature.

### Route inventory — 35 routes, all enumerated, all correctly gated

| Method | Path                                     | Auth dependency      | Permission                                            | Org-scoped                                                      | Notes                                                                                 |
| ------ | ---------------------------------------- | -------------------- | ----------------------------------------------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| GET    | `/security/status`                       | `require_permission` | `audit.view`                                          | yes (via `organization_id` param)                               |                                                                                       |
| GET    | `/security/alerts`                       | `require_permission` | `audit.view`                                          | yes                                                             |                                                                                       |
| POST   | `/security/alerts/{id}/acknowledge`      | `require_permission` | `audit.export`                                        | yes (fetch filters `organization_id`)                           |                                                                                       |
| POST   | `/security/alerts/{id}/resolve`          | `require_permission` | `audit.export`                                        | yes                                                             |                                                                                       |
| GET    | `/security/audit-log/integrity`          | `require_permission` | `audit.view`                                          | n/a — chain-level stats, by design                              |                                                                                       |
| GET    | `/security/audit-log/status`             | `require_permission` | `audit.view`                                          | n/a — chain-level stats                                         |                                                                                       |
| POST   | `/security/audit-log/checkpoint`         | `require_permission` | `audit.export`                                        | n/a — global chain checkpoint                                   |                                                                                       |
| POST   | `/security/audit-log/rehash`             | `require_permission` | `audit.export`                                        | n/a — global chain, break-glass `AUDIT_ALLOW_CHAIN_REHASH` gate |                                                                                       |
| GET    | `/security/audit-log/entries`            | `require_permission` | `audit.view`                                          | yes (`AuditLog.organization_id` filter)                         | `user_id` query filter is AND'd with the org filter, not a substitute for it          |
| GET    | `/security/audit-log/export`             | `require_permission` | `audit.export`                                        | yes                                                             | `session_id` fingerprinted (SEC-9)                                                    |
| GET    | `/security/intrusion-detection/status`   | `require_permission` | `audit.view`                                          | yes                                                             |                                                                                       |
| GET    | `/security/data-exfiltration/status`     | `require_permission` | `audit.view`                                          | yes                                                             |                                                                                       |
| POST   | `/security/manual-check`                 | `require_permission` | `audit.export`                                        | yes                                                             |                                                                                       |
| POST   | `/ip-security/exceptions`                | `get_current_user`   | any authenticated                                     | self (user-scoped create)                                       |                                                                                       |
| GET    | `/ip-security/exceptions/me`             | `get_current_user`   | any authenticated                                     | self                                                            |                                                                                       |
| GET    | `/ip-security/exceptions/pending`        | `require_permission` | `security.manage` OR `settings.manage`                | yes                                                             |                                                                                       |
| GET    | `/ip-security/exceptions`                | `require_permission` | `security.manage` OR `settings.manage`                | yes                                                             |                                                                                       |
| POST   | `/ip-security/exceptions/{id}/approve`   | `require_permission` | `security.manage` OR `settings.manage`                | yes                                                             |                                                                                       |
| POST   | `/ip-security/exceptions/{id}/reject`    | `require_permission` | `security.manage` OR `settings.manage`                | yes                                                             |                                                                                       |
| POST   | `/ip-security/exceptions/{id}/revoke`    | `require_permission` | `security.manage` OR `settings.manage`                | yes                                                             |                                                                                       |
| GET    | `/ip-security/exceptions/{id}/audit-log` | `require_permission` | `security.manage`, `settings.manage`, OR `audit.view` | yes (`ensure_found` 404s pre-check + join filter)               |                                                                                       |
| GET    | `/ip-security/blocked-attempts`          | `require_permission` | `security.manage`, `settings.manage`, OR `audit.view` | n/a — pre-auth edge data, org-agnostic by design                |                                                                                       |
| GET    | `/ip-security/blocked-countries`         | `require_permission` | `security.manage` OR `settings.manage`                | n/a — platform-wide edge control                                |                                                                                       |
| POST   | `/ip-security/blocked-countries`         | `require_permission` | `security.manage` OR `settings.manage`                | n/a                                                             | + `GEOIP_ALLOW_COUNTRY_RULE_MANAGEMENT` gate                                          |
| DELETE | `/ip-security/blocked-countries/{code}`  | `require_permission` | `security.manage` OR `settings.manage`                | n/a                                                             | + `GEOIP_ALLOW_COUNTRY_RULE_MANAGEMENT` gate                                          |
| GET    | `/audit-logs`                            | `require_permission` | `audit.view`                                          | yes                                                             | search escaped via `like_pattern()`/`LIKE_ESCAPE_CHAR`                                |
| GET    | `/audit-logs/stats`                      | `require_permission` | `audit.view`                                          | yes                                                             |                                                                                       |
| GET    | `/audit-logs/{log_id}`                   | `require_permission` | `audit.view`                                          | yes                                                             |                                                                                       |
| POST   | `/errors/log`                            | `get_current_user`   | any authenticated                                     | self-stamped org                                                | per-user rate limit (120/min), fail-open on Redis down (non-security-critical ingest) |
| GET    | `/errors`                                | `require_permission` | `audit.view`                                          | yes                                                             |                                                                                       |
| GET    | `/errors/codes`                          | `get_current_user`   | any authenticated                                     | n/a — static reference data                                     |                                                                                       |
| GET    | `/errors/stats`                          | `require_permission` | `audit.view`                                          | yes                                                             |                                                                                       |
| DELETE | `/errors`                                | `require_permission` | `audit.manage`                                        | yes                                                             | audit-logged before commit                                                            |
| GET    | `/errors/export`                         | `require_permission` | `audit.export`                                        | yes                                                             |                                                                                       |

35/35 carry an auth dependency; the two intentionally-open ones
(`POST /ip-security/exceptions`, `GET /ip-security/exceptions/me`) are
self-scoped by design (a member requesting/viewing their own exception) and
`GET /errors/codes` is static documentation, not log data — none is a gap.
No route's permission is looser than the sensitivity of what it returns
(XC-2 n/a); no `require_permission(a, b)` OR-list includes a broadly-seeded
grant (all three real gates here — `security.manage`, `settings.manage`,
`audit.view`/`audit.export`/`audit.manage` — are admin-tier permissions, none
on `DEFAULT_POSITIONS["member"]` or the `firefighter` rank).

### Re-verified — all prior findings hold, nothing regressed

- **SEC-1 through SEC-9** (module-audit iteration 23) and **all of pass
  1–3's SEC2-28-1 through SEC2-28-9**: re-read the actual code (not assumed
  from the doc) and confirmed every fix is still present exactly as pass 3
  described — hash v4 covering `event_category`/`severity`; genesis-head
  anchor + tail-truncation checkpoint cross-check; keyed-row rehash
  fail-closed + `AUDIT_ALLOW_CHAIN_REHASH` break-glass; `security_alerts`
  org-scoped on all four methods; `GEOIP_FAIL_CLOSED` + private-IP-first +
  `GEOIP_ALLOW_COUNTRY_RULE_MANAGEMENT`; `BlockedAccessAttempt` written
  alongside the audit log; `add_blocked_country` updates-in-place;
  `audit_ship_service.py`'s watermark `.with_for_update()` lock (SEC2-28-9).
- **SEC2-28-5** (HIGH, flagged) — still open, unchanged.
  `IPBlockingMiddleware.__call__` (`security_middleware.py:1341`) is still
  the only production call site of `is_ip_blocked`, still
  `geoip.is_ip_blocked(client_ip, set())` with a hardcoded empty set, for the
  documented reason (pre-auth, no tenant context). Still needs the owner
  decision from pass 1; still mirrored in `KNOWN_LIMITATIONS.md`.
- **SEC2-28-6** (LOW, flagged) — still open, unchanged.
  `request_ip_exception`'s existing-exception check
  (`ip_security_service.py:90-106`) is still a plain read-then-insert, no
  lock, no unique constraint.
- **SEC2-28-7** (HIGH, flagged) — still open, unchanged. `securityService` in
  `frontend/src/services/adminServices.ts` re-exported from `services/api.ts`
  and called from zero components (re-confirmed by grep this pass); the
  `organization_id=NULL` brute-force-alert invisibility gap and the
  `Content-Length`-gated exfiltration gap are both still present in the code
  exactly as described.
- **Dead detector code** (`analyze_request`, `_check_rate_limit`,
  `_check_injection_patterns`) — re-confirmed zero production callers
  (`grep` across `app/` outside `security_monitoring.py` itself returns
  nothing). Still flagged, not fixed, same as pass 3.
- **The `system.run_tasks` blast-radius tangential note from pass 1 is now
  settled, not just re-verified.** `app/core/permissions.py:456-464`
  documents in-line why the permission is seeded to no default role — "so
  this is intentionally granted to no default role — only the wildcard
  'System Owner' ... matches it" — closing the open question pass 1 raised
  about whether an org's own admin could hold it. No finding; recorded so a
  future pass doesn't re-open it.
- **Frontend** (`ip-security` module, `AuditLogPage`, `ErrorMonitoringPage`,
  `adminServices.ts`): `git log` shows none of these files changed since pass
  2's fix. Spot-re-verified the fix itself still holds:
  `modules/ip-security/routes.tsx`'s `/ip-security` route still declares
  `requiredAnyPermission={['security.manage', 'settings.manage']}`, and
  `testingRegistry.ts`'s matching entry still reads
  `anyPermission: ['security.manage', 'settings.manage']`.

### New finding

### SEC2-28-10 — HIGH — The audit hash chain has no concurrency control: two simultaneous writes fork the chain and `verify_integrity` reports the fork as tampering

**What:** `AuditLogger.create_log_entry` determines the new row's
`previous_hash` with a plain, non-locking read —
`select(AuditLog).order_by(AuditLog.id.desc()).limit(1)` — inside
`db.begin_nested()` (a SAVEPOINT, not a serializing lock). Under MySQL's
default `REPEATABLE READ`, two audit-log writes racing on two different
`AsyncSession`s (i.e. two different concurrent HTTP requests, or two
independent short-lived sessions such as the ones `IPBlockingMiddleware` and
`SecurityMonitoringMiddleware` open per call) can both read the same "last
row" before either commits, and both then insert a new row carrying the
_same_ `previous_hash`. There is no DB-level constraint (unique or otherwise)
on `previous_hash`/`current_hash` to catch this — it is caught, if at all,
only later by `verify_integrity`'s chain-link check, which reports it
indistinguishably from real tampering: `"Chain broken - previous hash does
not match"`.

**Where:** `backend/app/core/audit.py:205-210` (the unlocked read),
consumed by every caller of `log_audit_event`/`log_event`
(48 endpoint files) and, at higher frequency, the two independent
per-request sessions in `core/security_middleware.py`
(`IPBlockingMiddleware._log_blocked_attempt`,
`SecurityMonitoringMiddleware.__call__`'s session-hijack check).

**Failure scenario — reproduced directly, not inferred.** Using two real,
independently-committing `AsyncSession`s (`database_manager.session_factory()`)
and `asyncio.gather`, exactly the pattern `tests/test_audit_shipping.py`'s
`TestConcurrentShipRuns` already uses for the sibling watermark race
(SEC2-28-9):

```python
session_a = database_manager.session_factory()
session_b = database_manager.session_factory()

async def write(db, tag):
    r = await audit_logger.create_log_entry(
        db, event_type=f"race_{tag}", event_category="security",
        severity="info", event_data={"tag": tag},
    )
    await db.commit()
    return r

a, b = await asyncio.gather(write(session_a, "A"), write(session_b, "B"))
```

Both rows come back with the **identical** `previous_hash` (the genesis
value, in an empty table — the same shape occurs mid-chain against any
shared "last row"). A subsequent `verify_audit_log_integrity()` against the
same rows returns `verified: False` with `"Chain broken - previous hash does
not match"` naming the second-committed row — reproduced reliably, not
occasionally, in a fresh MySQL instance with no other traffic. Under real
concurrent load (or two workers/pods) the same race applies to any two
audit-log writes that overlap in time, not just a contrived pair.

**Why this is more than a lab curiosity:**

- **48 endpoint files** call `log_audit_event`/`log_event`, and several fire
  on plain reads (e.g. `security_status_viewed` on every `GET
/security/status`), so ordinary concurrent traffic — including, by this
  codebase's own documentation elsewhere in this file
  (`security_monitoring.py`'s comments on the SPA firing "several API calls
  in parallel on one page load"), routine single-user browsing — produces
  overlapping audit writes routinely, not just under adversarial load.
- **It is reachable, at will, by an unauthenticated attacker.**
  `IPBlockingMiddleware._log_blocked_attempt` opens a brand-new
  `async_session_factory()` session and writes an audit row for _every_
  blocked request, pre-auth. Sending a burst of concurrent requests from a
  blocked IP/country (or several blocked IPs at once) reliably produces the
  overlapping-write pattern above, with no credentials needed — a
  denial-of-service against the integrity-monitoring subsystem itself, not
  against the app's availability.
- **The failure mode is a false CRITICAL alert, not a missed one** — the
  opposite direction from most findings in this file, but just as damaging
  to the feature's purpose: `verify_log_integrity` (called from
  `get_security_status`, which every `/security/*` GET route calls) fires a
  `LOG_TAMPERING` `CRITICAL` alert and logs
  `event_type="log_tampering_detected"` whenever `verified` is `False`. A
  tamper-detection system that cries wolf under ordinary concurrent use
  trains operators to distrust or dismiss its alerts — exactly the alert
  fatigue that lets a _real_ tamper event go unnoticed, and is triggerable
  by anyone who can send the app concurrent requests.

**Why this was not fixed in this pass, and why a narrow fix is unsafe:** the
obvious mechanical fix — mirror `audit_ship_service.py`'s SEC2-28-9 fix by
adding `.with_for_update()` to the "last row" read — does not transfer safely
here, for a reason that fix didn't have to contend with. `AuditShipState`'s
lock is held only across one dedicated, short function that commits and
returns; `create_log_entry`'s SAVEPOINT lives inside whatever the _caller's_
outer transaction is, and that transaction's lifetime is the caller's to
control, not this function's. A row lock taken here would be held by MySQL
until the _caller's_ transaction commits or rolls back — which, for a
request that logs an audit event early and then does more work afterward
(most of them), could be the rest of the request. Since this function is on
the hot path of a large fraction of the app's endpoints, and the "last
row" is a single shared resource with no per-tenant partitioning (the chain
is deliberately one cross-org sequence, same as SEC-7's rehash op), a naive
`.with_for_update()` here would serialize an unbounded, unrelated set of
concurrent requests app-wide behind whichever one happens to hold the audit
row lock longest — a global-availability risk this environment cannot
load-test with confidence, and exactly the kind of change CLAUDE.md's
Attack-Protection guidance warns against making unilaterally in this
feature. The **correct-shaped fix** most likely mirrors SEC2-28-9's own
watermark pattern more precisely than a direct copy: a small, dedicated
"chain head" row (id, last row's `current_hash`) updated in its **own**
short, self-contained transaction — acquire the lock, read the head,
compute the hash, insert the row, advance the head, commit, release, all
inside `create_log_entry` itself rather than depending on the caller's
transaction boundary. That is a schema change (new table + migration) and a
behavior change to a function called from nearly every endpoint in the
codebase, so it needs an owner decision and a load-tested rollout, not a
drive-by fix in a review pass. **Flagged, not fixed.** Mirrored into
`docs/KNOWN_LIMITATIONS.md`. No guard test was added — per this repo's own
convention (see SEC2-28-5/-6/-7, none of which carry one either), a guard
test is added for a fix, not for an open finding; a permanently-red test
would itself be a new CI failure this pass would be leaving behind.

**Status: ✅ RESOLVED (2026-10-12, owner decision: "keep rows in the caller's
transaction and seal the chain in a separate step").** The fix sketched
above — the head lock inside `create_log_entry` — would still have locked the
head inside the caller's transaction, so the owner chose to split the write
from the chain instead:

- `create_log_entry` inserts the row in the caller's transaction, as before
  (a rolled-back action leaves no row), but unsealed: `chain_seq`,
  `previous_hash`, `current_hash`, `hash_version` and `signing_key_id` are
  NULL. It no longer reads the chain at all.
- `AuditLogger.seal_pending` runs in its own short transaction: it locks the
  one `audit_chain_head` row `FOR UPDATE`, seals the committed unsealed rows
  in id order under the existing v4 HMAC scheme, advances the head and
  commits. Sealers serialize on that row, so two can never extend the chain
  from the same tail; no lock is ever held inside a caller's transaction.
  The per-row `UPDATE ... WHERE chain_seq IS NULL` refuses to re-seal a row.
- It runs after every commit that carried audit rows (a `Session`
  `after_commit` hook, single-flight per process so the unauthenticated
  burst this finding describes cannot open a connection per row), at
  startup before the integrity check, and as the `audit_chain_seal`
  scheduled task every minute — the backstop.
- Chain order is `chain_seq`, not id: a transaction that inserts early and
  commits late is sealed after higher ids. `verify_integrity` and
  `rehash_chain` walk by `chain_seq` and report unsealed rows as
  `pending_seal`, not as tampering; shipping (SEC2-28-9) ships only sealed
  rows in chain order with a chain-position watermark; retention purges only
  at a checkpoint boundary that is a clean prefix of the chain; checkpoints
  refuse a range with an unsealed row.
- Migration `bcd688674099` adds `chain_seq` (unique, backfilled to `id`),
  relaxes NOT NULL on the two hash columns and creates `audit_chain_head`
  seeded from the current tail, so existing chains continue unbroken.

Residual, accepted: a row is unsealed — unverified and unshipped — between
its commit and its seal, normally milliseconds and at most about a minute
when the after-commit seal fails. Guard tests:
`backend/tests/test_audit_chain_sealing.py` (eight concurrent committing
writers plus two concurrent sealers verify as one chain; a late committer is
sealed after higher ids and still verifies; the after-commit hook seals
unprompted; a rolled-back row is never sealed; pending rows are not
tampering while a tampered sealed row still is; a retention boundary inside
the chain is refused).

### Completion gate (Pass 4)

No code changed this pass (findings-only: all prior fixes re-verified
intact, one new finding flagged). Ran the gate against the full repo per
this file's own established practice.

| Check                                                                                                                      | Result                                                                                                                                                |
| -------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                                                                                              | clean                                                                                                                                                 |
| `black --check app/ tests/ alembic/`                                                                                       | clean                                                                                                                                                 |
| `isort --check-only app/ tests/ alembic/`                                                                                  | clean                                                                                                                                                 |
| `python3 scripts/validate_migrations.py --strict`                                                                          | PASSED — 444 revisions, single head (no migration of this feature's own; +1 unrelated migration picked up by the `origin/main` merge below)           |
| backend tests, scope (audit/security_monitoring/ip_security/error_log/privilege_ceiling/security_middleware/suspicious_ip) | 369 passed, 1 skipped (env-only: optional `pywebpush`)                                                                                                |
| backend tests, full suite                                                                                                  | 12,490 passed, 21 skipped (all environment-only: optional `pywebpush`, Docker registry/daemon unavailable in this sandbox, opt-in API-contract suite) |
| frontend `tsc --noEmit`                                                                                                    | 0 errors (no frontend file touched this pass; run anyway per convention)                                                                              |
| frontend `eslint --max-warnings 10`                                                                                        | 0 errors / 0 warnings                                                                                                                                 |

**Note on how SEC2-28-10 was verified:** the reproduction used two real,
independently-committing sessions against this sandbox's live MySQL instance
(the same technique `test_audit_shipping.py`'s `TestConcurrentShipRuns`
already uses) rather than a script against a mocked session, run outside the
`pytest`/`db_session` fixture and cleaned up (`DELETE FROM audit_logs` /
verified `audit_ship_state` untouched) before the completion-gate runs above
— confirmed by re-running the scoped suite clean afterward. No test was
added to the suite for this finding (see SEC2-28-10's own writeup for why).

**Post-merge re-run:** `origin/main` moved (a scheduling fix and an
onboarding-singleton migration/fix, neither touching this feature's files)
between branching and pushing; merged in with no conflicts in this file or
`KNOWN_LIMITATIONS.md`, applied the new migration
(`6ab7d903fae5_enforce_onboarding_status_singleton`) to this sandbox's test
database, and re-ran the full gate above against the merged tree — all
green, counts updated to reflect it (444 revisions, 12,490 full-suite
passes, up from the pre-merge 443/12,450).

---

## Pass 4 addendum (2026-09-13) — second, independently-branched review (PR #2515)

A second pass-4 review of this feature branched from `origin/main` before
the pass 4 above (PR #2513) had merged — branch
`claude/security-review-security-audit-ip`, PR #2515 — and, working
independently, reached the same conclusion: every prior finding
re-verified intact, no new exploitable bug. Its own re-verification
narrative duplicated the above and is not repeated here. It did surface one
item this review missed:

### SEC2-28-11 — LOW — stale "dead code removed" claim in the module-audit doc — ✅ FIXED (documentation only)

**What:** `docs/module-audit/security-audit-ip.md`'s SEC-9 section claimed
"the unused org-scoped `get_all_active_allowed_ips` service method was
deleted (only the pre-auth `_global` variant is called)." Re-checked against
the current `ip_security_service.py`: the org-scoped method is present
(`ip_security_service.py:477-500`), correctly scoped
(`organization_id`/`valid_from`/`valid_until` all filtered), and has its own
passing unit tests (`test_ip_security_service.py::TestGetAllActiveAllowedIps`
— confirmed by name/behavior, not just presence) — but grepping all of
`backend/app` finds **zero production callers**, and there is no `_global`
variant anywhere in the current codebase. The doc's claim was stale, not a
new defect: it most likely described an intermediate state before PR #1544
(SEC2-28-5) removed the middleware's allowlist union entirely rather than
routing it through a safe per-tenant lookup.

**Where:** `docs/module-audit/security-audit-ip.md` (doc only; no
application code defect — the method is unreachable, not unsafe).

**Impact:** none functionally (dead code opens nothing); a reviewer trusting
the stale claim could wrongly assume this method no longer exists, which
matters if/when SEC2-28-5's proposed fix (a) — a per-IP-only allowlist
lookup — is ever built, since this method is exactly the building block
that fix would adapt.

**Fix:** corrected the module-audit doc in place to describe the current,
re-verified state and cross-reference SEC2-28-5 and this entry, rather than
silently leaving a wrong "resolved" claim standing next to accurate
neighboring bullets. Not mirrored into `KNOWN_LIMITATIONS.md` — it is a
documentation correction about an existing, already-tracked finding
(SEC2-28-5, and the same "written but not wired" shape as the pass-3
dead-detector note), not a new open item.

**Renumbering note:** PR #2515 itself labeled this finding SEC2-28-10,
which collides with the unrelated audit-hash-chain-race finding recorded
under that same ID in the Pass 4 section above (from PR #2513, which
merged first). Renumbered SEC2-28-11 here to keep this file's ID space
collision-free; PR #2515's own commit history and PR description still
read "SEC2-28-10" and are left as-is as the historical record of that
branch.

No code fix, no guard test — documentation only, nothing to pin. PR #2515's
own completion gate (`flake8`/`black --check`/`isort --check-only` clean;
`validate_migrations.py --strict` passed, 444 revisions single head; scoped
backend tests 165/165 passed; full suite 12,490 passed, 1 skipped
(env-only); frontend `tsc --noEmit` 0 errors, `eslint --max-warnings 10` 0
errors/warnings) verified the same tree state this file's Pass 4 gate above
already covers, and is not duplicated here.

---

## Pass 5 (2026-10-04)

Watchdog pickup: confirmed via `list_pull_requests` (state=open) that no
`claude/security-review-*` PR exists; PR #2892 (Feature 27, Integrations,
pass 5) had already merged (`bf0a45a6`). `git log --since="2026-09-13"`
against all nine files this doc covers plus the four frontend surfaces
(`modules/ip-security/`, `AuditLogPage.tsx`, `ErrorMonitoringPage.tsx`,
`adminServices.ts`) found real touches in three commits, each read in full
rather than assumed clean from the commit message:

- **`audit_logs.py` gained an actor-username resolution join** (part of an
  unrelated elections-focused commit, `7aa34054`). Most callers of
  `log_audit_event`/`log_event` pass `user_id` and never `username`, so the
  stored column was NULL on the bulk of rows and the admin screen attributed
  everything to "system." The endpoint now resolves the acting user's
  username at read time via `_actor_join` — an **org-scoped** outer join
  (`User.id == AuditLog.user_id AND User.organization_id == caller's org`) —
  across `list_audit_logs`, its count query, and `get_audit_log_entry`.
  Checked against checklist dimension 3 (XC-3) specifically because a join
  added to an org-scoped endpoint is exactly the shape that can silently
  widen a read: confirmed the join's org filter lives in the `ON` clause
  (not a separate unscoped join followed by a `WHERE`), so a cross-tenant
  `user_id` resolves to no row and `username` stays NULL rather than naming
  the other org's user. Also checked for row multiplication/loss from the
  join (a LEFT OUTER JOIN on a to-one relationship can't fan out, and the
  count query uses the identical join) and for the LIKE-escape invariant
  (`_ACTOR_USERNAME.ilike(like, escape=LIKE_ESCAPE_CHAR)` — intact, still
  routed through `like_pattern()`/`LIKE_ESCAPE_CHAR`). All of this is
  already guard-tested by the commit's own
  `tests/test_w50_audit_username.py`, which includes
  `test_list_leaves_username_null_only_without_actor` asserting the
  cross-tenant case by name ("Cross-tenant user_id: org-scoped join must not
  name the outsider") — re-ran it directly rather than trusting the
  assertion's docstring. **Verified good, no finding.**
- **`error_logs.py`'s `POST /errors/log` gained a path-based discard**
  (`c78a3eca`, unrelated to this feature — a suggestion-box privacy fix). A
  failure report naming the member who triggered it on the anonymous side of
  the suggestion box used to land on the Error Monitoring page with that
  member's identity attached. `is_excluded_client_path` (from
  `core/error_reporting.py`, also checked) now causes the route to discard
  such a report with a quiet 2xx rather than persisting it — read the
  prefix-match logic directly rather than trusting the commit message; it is
  an anchored `startswith()` over a small fixed tuple, not a regex, so there
  is no backtracking/ReDoS surface and no new path-injection concern (the
  path is compared, never executed or interpolated). **Verified good, no
  finding** — this strictly removes a PII leak from the error log rather
  than opening anything.
- **`frontend/src/modules/ip-security/services/api.ts` was rewritten to send
  snake_case bodies** (`b576d9ae`, a correctness fix: the request schemas
  have no alias generator, so the camelCase bodies the service had been
  sending were silently dropped or 422'd). Read the full diff: every field
  is still sourced from the typed `data` argument the caller passed in (no
  new client-controlled field reaches the backend that wasn't already
  intended to), and the new regression tests
  (`test_ip_security_request_schemas.py`,
  `modules/ip-security/services/api.test.ts`) pin both the accepted
  snake_case shape and those schemas' real rejection of the old camelCase
  one. **Verified good, no finding.**
- Three further commits touched only frontend copy/wording in this
  feature's pages (`dae52284`, `12f20440`) or `adminServices.ts` far from
  `securityService` (`653b4906`, adding a pagination helper for an unrelated
  leave/waiver list) — read each diff; none changes a permission gate, a
  query filter, or a request/response shape this feature's findings depend
  on. `dae52284`'s copy change is also worth noting on its own terms: it
  corrects `MyIPExceptionsPage.tsx`'s subtitle to stop claiming an approved
  exception grants geo-blocked access, which is the UI-facing half of
  SEC2-28-5 below — the backend gap SEC2-28-5 describes is unchanged, but
  the page no longer misleads a member about what approval does.

### Re-verified — every prior finding holds, nothing regressed

Re-read the actual current code for each (not assumed from the doc):

- **SEC-1 through SEC-9** (module audit) and **SEC2-28-1 through SEC2-28-4,
  SEC2-28-9, SEC2-28-11** (all previously FIXED): re-confirmed intact —
  hash v4 covers `event_category`/`severity`; genesis-head anchor + tail-
  truncation checkpoint cross-check; `security_alerts` org-scoped on all
  four methods; `GEOIP_FAIL_CLOSED` + private-IP-first +
  `GEOIP_ALLOW_COUNTRY_RULE_MANAGEMENT`; keyed-row rehash fails closed +
  `AUDIT_ALLOW_CHAIN_REHASH` break-glass; `BlockedAccessAttempt` written
  alongside the audit log; `add_blocked_country` updates in place;
  `audit_ship_service.py`'s watermark read still carries
  `.with_for_update()`; the module-audit doc's corrected SEC-9 claim about
  `get_all_active_allowed_ips` still reads accurately.
- **SEC2-28-5** (HIGH, flagged) — still open, unchanged.
  `IPBlockingMiddleware.__call__` (`security_middleware.py:1341`) still
  calls `geoip.is_ip_blocked(client_ip, set())` with a hardcoded empty set
  at the only production call site. Still needs the owner decision from
  pass 1; still mirrored in `KNOWN_LIMITATIONS.md`.
- **SEC2-28-6** (LOW, flagged) — still open, unchanged.
  `request_ip_exception`'s existing-exception check
  (`ip_security_service.py:88-104`) is still a plain read-then-insert, no
  row lock, no unique constraint.
- **SEC2-28-7** (HIGH, flagged) — still open, unchanged. Re-grepped
  `securityService` (`frontend/src/services/adminServices.ts`): still
  re-exported from `services/api.ts`, still called from zero components.
  The `EXPORT_ENDPOINTS`/`Content-Length` gate in
  `security_middleware.py:1716-1719` and the `organization_id=NULL`
  brute-force-alert exclusion (`detect_brute_force` → `_add_alert`, both in
  `services/security_monitoring.py`) are both unchanged.
- **SEC2-28-10** (HIGH, flagged) — still open, unchanged.
  `AuditLogger.create_log_entry`'s "last row" read
  (`core/audit.py:206-210`) is still a plain, non-locking
  `SELECT ... ORDER BY id DESC LIMIT 1` inside a SAVEPOINT. No schema change
  landed for the dedicated "chain head" row this finding's correct-shaped
  fix would need; still an owner decision, still mirrored in
  `KNOWN_LIMITATIONS.md`.
- **Dead detector code** (pass 3) — `analyze_request`, `_check_rate_limit`,
  `_check_injection_patterns` in `services/security_monitoring.py`:
  re-grepped across `app/` outside the file itself; still zero production
  callers. Still flagged, not fixed.

### Route inventory — re-enumerated, 34 routes, all correctly gated

Re-counted directly from the route decorators in all four endpoint files
(13 in `security_monitoring.py`, 12 in `ip_security.py`, 3 in
`audit_logs.py`, 6 in `error_logs.py` = 34), rather than trusting pass 4's
table. Every route's method, path, auth dependency, permission string, and
org-scoping is unchanged from pass 4's table above — no route was added,
removed, or re-gated since. (Pass 4's prose said "35 routes"; its own table
has 34 rows, so that was a pre-existing off-by-one in the narration, not a
route this pass found newly missing or added — noted here rather than
silently repeated, but not itself a security finding and not retroactively
edited into pass 4's dated section.)

### No new findings this pass

**0 fixed, 0 new findings.** Every code change since pass 4 was read in full
and found to be either a correctness/privacy fix with no security
regression (the three above, all verified good) or outside this feature's
files. All five previously-open items (SEC2-28-5, SEC2-28-6, SEC2-28-7,
SEC2-28-10, the dead-detector-code note) remain open, correctly described
in both this file and `KNOWN_LIMITATIONS.md`, and still need the owner
decisions or larger builds their write-ups describe — none is a drive-by
fix.

### Guard tests added (Pass 5)

None — no code changed this pass. The three commits reviewed above already
carry their own regression tests (`test_w50_audit_username.py`,
`test_ip_security_request_schemas.py`,
`modules/ip-security/services/api.test.ts`), re-run as part of this pass's
completion gate below rather than duplicated.

### Completion gate (Pass 5)

No code changed this pass (re-verification only). Ran the gate against the
full repo per this file's established practice; `npm ci` was required first
since this worktree's `node_modules` was not yet populated (fresh worktree,
not a defect).

| Check                                                                                                                                                    | Result                              |
| -------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| `flake8 app/ tests/ alembic/`                                                                                                                            | clean                               |
| `black --check app/ tests/ alembic/`                                                                                                                     | clean (1,853 files)                 |
| `isort --check-only app/ tests/ alembic/`                                                                                                                | clean                               |
| `python3 scripts/validate_migrations.py --strict`                                                                                                        | PASSED — 509 revisions, single head |
| backend tests, scope (audit/audit_ship/error_log/ip_security/privilege_ceiling/security_middleware/security_monitoring/suspicious_ip/w50_audit_username) | 268 passed                          |
| frontend `npm run typecheck` (`tsc-native.mjs --noEmit`)                                                                                                 | 0 errors                            |
| frontend `npm run lint` (`eslint --max-warnings 10`)                                                                                                     | 0 errors/warnings                   |

---

## Pass 6 (2026-10-07)

Watchdog pickup: confirmed via `list_pull_requests` (state=open) that no
`claude/security-review-*` PR existed for this feature — PR #2988 (Feature
27, Integrations, pass 6) had already merged (21:00:43 UTC), and over 100
minutes had passed with no new branch or PR opened for Feature 28. Rotation
row 28 was the first `⬜`.

Local git history in this sandbox is a shallow/partial clone, so
`git log --since=<date>` against this feature's files initially returned
only two small, unrelated commits — understating the real delta. Resolved by
diffing directly against pass 5's actual merge base (`bf0a45a6`, PR #2896)
through current `main`, which surfaced the real set below.

### Real delta since pass 5 — read in full, not assumed from commit titles

- **`fix(security): an approved IP exception lets its address past
geo-blocking` (`9f44da79c`)** — the SEC2-28-5 resolution. Read
  `IPBlockingMiddleware`'s new `_has_ip_exception`/`_ExceptionCache` and
  `IPSecurityService.ip_has_active_allowlist_exception` directly: keyed on
  the exact address only (no union, no range), fails closed on any lookup
  error (`except Exception` returns `False` and does not cache the miss),
  and the cache is bounded (`MAX_ENTRIES = 10_000`, LRU eviction via
  `OrderedDict.move_to_end`/`popitem(last=False)`, 60s TTL) per Pitfall #9.
  Matches the doc's existing "✅ RESOLVED" write-up exactly. **Verified good,
  closes SEC2-28-5 as already recorded.**
- **`feat(security): make security alerts actionable and monitor every
export (SEC2-28-7)` (`9651e7f73`)** — the SEC2-28-7 resolution. Read the
  full diff: `acknowledge_alert`/`resolve_alert` now go through
  `_get_org_alert` (`SELECT ... WHERE id = :id AND organization_id = :org
... FOR UPDATE`), so two officers racing on the same alert cannot both
  pass the "not yet acknowledged" check — the second gets `ALERT_ACTION_
ALREADY` → HTTP 409, and the first officer's attribution/note is never
  overwritten. The new `GET /security/download-activity` route filters
  `AuditLog.organization_id == current_user.organization_id` (XC-3 clean).
  `_resolve_alert_organization`'s "installation's only organization"
  fallback queries `select(Organization.id).limit(2)` and only attributes
  when exactly one row comes back — a multi-org install still gets `NULL`,
  matching the doc's residual. The export-size fix counts actual
  `http.response.body` bytes instead of a `Content-Length` header (which
  `StreamingResponse` never sets); `_route_template_pattern` compiles each
  `{param}` segment to `[^/]+` and anchors with `fullmatch`, so a template
  cannot swallow a longer path. New migration `9a4c2e7b5d18`
  (`security_alerts.resolution_note`) is guarded/idempotent with a real
  downgrade, nullable, and the request schema caps the note at 1,000 chars
  with `extra="forbid"`. **Verified good, closes the actionable-alerts and
  export-visibility halves of SEC2-28-7 as already recorded; the
  multi-org brute-force-alert residual is unchanged and still open.**
- **`fix(audit): keep SECRET_KEY-signed audit rows and ballots verifying,
bounded by a cut-over` (`c5695a0f0`)** — touches `core/audit.py`
  substantially (238-line diff) but is not yet mentioned in this file.
  Already has its own dedicated, contemporaneous write-up under
  `docs/security-review/CI2-33-core-infra.md`'s CI2-33-5 follow-up (the
  compose-file signing-key gap that finding originally caught), so not
  re-derived here — but read in full from this feature's own angle since
  `core/audit.py` is one of this doc's nine files. `_check_keyed_row` fails
  closed on a `signing_key_id` matching neither the current key's
  fingerprint nor `SECRET_KEY`'s ("Unknown signing key"), and a `SECRET_KEY`
  match past `cutover_id` is still reported as tampered rather than
  silently accepted. Fingerprints are HMAC-SHA256 over a fixed domain label,
  truncated to 16 hex chars — recovering the key from the fingerprint is as
  hard as forging the HMAC itself, never the key. Does not touch
  `create_log_entry`'s unlocked "last row" read, so it has no bearing on
  SEC2-28-10 either way. Migration `01f36743137a` is nullable/guarded with a
  real downgrade. The residual it documents (an attacker holding both
  `SECRET_KEY` and audit-table write access can shift the database-derived
  cut-over) is already in `KNOWN_LIMITATIONS.md`. **Verified good, no new
  finding — co-reviewed with CI2-33, consistent with this feature's own
  invariants.**
- **`fix(integrations): pin every integration sender to its validated
address` (`fb96e82cf`)** — touches `audit_ship_service.py` (one of this
  doc's nine files): replaces its bare `httpx.AsyncClient` with
  `create_integration_client`, which resolves the collector hostname once
  and pins the connection to that address (closing a DNS-rebinding TOCTOU
  between `assert_outbound_url_safe`'s check and the actual connect).
  `AUDIT_SHIP_ALLOW_PRIVATE_DESTINATION` still reaches the transport, and a
  transport refusal is caught as `UnsafeDestinationError` and reported as
  "unsafe collector URL" rather than crashing the shipping run. Already
  covered under Feature 27's own `INT-27-integrations.md` (per PR #2988);
  re-read here from this file's own angle since the function lives in one
  of this doc's nine files. **Verified good, no new finding.**
- **`feat(errors): report scheduled-task failures to Error Monitoring per
org` (`c951388c6`)** — new `persist_task_error_log(organization_id, ...)`
  in `core/error_reporting.py`. Read in full: returns `False` without
  writing when `organization_id` is falsy (never writes a tenant-less
  `ErrorLog` row), and every call site is inside `scheduled_tasks.py`'s
  per-org iteration, so each row is written with that org's own id — no
  cross-tenant write path. The one-line `error_logs.py` touch (`f92fbd927`,
  the preferred-name rollout) swaps `_affected_users`' display-name
  construction for `format_display_name`, still inside the same
  org-scoped query (`User.organization_id == organization_id`). **Verified
  good, no new finding.**
- Five further commits touch this doc's files only cosmetically: three
  button-color changes in `ip-security`'s pages/components (the palette's
  red-800 uplift, already governed by `primaryFillContrast.test.ts`), one
  `ErrorMonitoringPage.tsx` label addition (`"Scheduled task"`, paired with
  the `persist_task_error_log` change above), and `adminServices.ts`'s
  72-line diff — read in full, all additions belong to unrelated features
  (qualifications, leave editing, shift-analytics scope) sharing the file;
  `securityService` (the pre-existing zero-caller export) is untouched.
  None changes a permission gate, a query filter, or a request/response
  shape this feature's findings depend on.

### Re-verified — every open finding re-checked against current code, not the doc

- **SEC2-28-5** — now ✅ **RESOLVED** (see above); was HIGH/flagged through
  pass 5.
- **SEC2-28-6** (LOW, flagged) — still open, unchanged. Re-read
  `request_ip_exception` (`ip_security_service.py:48-104`): still a plain
  `SELECT` for an existing pending/approved row followed by an `INSERT`, no
  row lock, no DB-level unique constraint.
- **SEC2-28-7** (HIGH, flagged) — now ✅ **RESOLVED, one residual** (see
  above); the admin screen, export sizing/logging, and known-account
  brute-force attribution are all built and verified. The
  multi-organization unknown-username residual is unchanged and still
  needs the platform-operator design decision pass 2 first raised.
- **SEC2-28-10** (HIGH, flagged) — still open, unchanged. Re-read
  `AuditLogger.create_log_entry`'s "last row" read directly
  (`core/audit.py:334`): still `select(AuditLog).order_by(AuditLog.id.
desc()).limit(1)` with no `.with_for_update()`. The signing-key-cutover
  change above reads this same method's surrounding code and does not
  touch this specific query.
- **Dead detector code** (pass 3) — `analyze_request`, `_check_rate_limit`,
  `_check_injection_patterns` in `services/security_monitoring.py`:
  re-grepped across `app/` outside the file itself; still zero production
  callers. Still flagged, not fixed.
- **All previously-FIXED items** (SEC-1 through SEC-9, SEC2-28-1 through
  SEC2-28-4, SEC2-28-9, SEC2-28-11): no code touching their mechanisms
  changed this pass; not independently re-exercised beyond the completion
  gate's test run below.

### Route inventory — re-enumerated, 35 routes (was 34), all correctly gated

Re-counted directly from the route decorators in all four endpoint files:
14 in `security_monitoring.py` (13 + the new `GET /download-activity`), 12
in `ip_security.py`, 3 in `audit_logs.py`, 6 in `error_logs.py` = 35. Every
route carries a `Depends(require_permission(...))` matching its data's
sensitivity (`audit.view` for reads, `audit.export` for the destructive/
mutating ones) — the new route included.

### Small documentation fix applied this pass

`docs/KNOWN_LIMITATIONS.md`'s "Security/IP: global country-block table +
geo fail-open" row still read "...so an internal operator can recover
(correction 2026-08-27: allowlisted IPs are no longer part of that recovery
path — see the next row)." The "next row" it pointed to was the SEC2-28-5
row, which no longer exists as a standalone open item now that SEC2-28-5 is
resolved — the dangling cross-reference now pointed at an unrelated row
(brute-force alert visibility). Corrected to cite
`SEC2-28-security-audit-ip.md` → SEC2-28-5 directly rather than "the next
row."

### No new findings this pass

**0 fixed (by this pass directly — SEC2-28-5 and SEC2-28-7 were already
resolved by the commits reviewed above, outside this rotation loop), 1
small documentation fix, 0 new findings.** SEC2-28-6 and SEC2-28-10 remain
open and still need their respective owner decisions / larger builds, not a
drive-by fix; both are correctly mirrored in `KNOWN_LIMITATIONS.md`
(SEC2-28-10's row already reflects the current state; SEC2-28-5's own row
no longer exists there, having been removed when it was resolved, which is
correct — it is cited by this pass's documentation fix above instead of
tracked as open).

### Completion gate (Pass 6)

| Check                                                                                                                                                                                                                                                                                            | Result                              |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------- |
| `flake8 app/ tests/ alembic/`                                                                                                                                                                                                                                                                    | clean                               |
| `black --check app/ tests/ alembic/`                                                                                                                                                                                                                                                             | clean (2,037 files)                 |
| `isort --check-only app/ tests/ alembic/`                                                                                                                                                                                                                                                        | clean                               |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                                                                                                                                                | PASSED — 542 revisions, single head |
| backend tests, scope (audit/audit_ship/error_log/ip_security/privilege_ceiling/security_middleware/security_monitoring/suspicious_ip/w50_audit_username/signing_key_cutover/security_alert_workflow/ip_allowlist_middleware/ip_exception_lookup_db/task_error_reporting/integration_dns_pinning) | 327 passed                          |
| frontend `npm run typecheck` (`tsc-native.mjs --noEmit`)                                                                                                                                                                                                                                         | 0 errors                            |
| frontend `npm run lint` (`eslint --max-warnings 10`)                                                                                                                                                                                                                                             | 0 errors/warnings                   |

---

## Pass 7 (2026-10-17)

Watchdog pickup: `list_pull_requests` (state=open, `head:claude/security-review-`)
returned 0 results — PR #3375 (Feature 27, Integrations, pass 7) had just
merged with no next-feature PR open; this pass picked up Feature 28.
Diffed all nine files this doc covers plus the four frontend surfaces
against pass 6's own merge commit (`d87bc6ee`) through current `main`,
rather than trusting `git log --since=<date>`, which this repo's
squash-merge/grafted history has made unreliable in prior passes.

### Real delta since pass 6 — read in full

- **SEC2-28-10 is now ✅ RESOLVED**, by regular engineering work
  (`009b3400`, 2026-10-12) rather than by this rotation loop. The doc
  already carries a full "Status: ✅ RESOLVED" write-up for it (filed under
  the Pass 4 section, where the finding was originally raised) — read it
  directly against the current code rather than trusting the write-up's own
  say-so: `create_log_entry` no longer reads the chain at all; rows are
  inserted unsealed (`chain_seq`/hash columns NULL) in the caller's own
  transaction; `AuditLogger.seal_pending` locks the single
  `audit_chain_head` row `FOR UPDATE` in its own short transaction and seals
  committed rows in `chain_seq` order, so sealers serialize and cannot fork
  the chain. Confirmed intact by direct read of `core/audit.py`'s current
  `_get_or_create_chain_head`/`seal_pending`/`verify_integrity` and
  `models/audit.py`'s nullable hash columns.
- **Follow-up reliability fix, same mechanism** (`d59c4cfd`, 2026-10-12): a
  fresh install's first two concurrent sealers both took a gap lock on the
  not-yet-existing `audit_chain_head` row and deadlocked. `_create_chain_head`
  now does `INSERT ... IGNORE` in its own step before the locking read, so
  the loser skips the insert and the locking read picks up the winner's row
  once committed — no lock is ever held across the insert. Read the diff in
  full: this is a concurrency-reliability fix to the already-resolved
  SEC2-28-10 mechanism, not a new access-control or tenant-isolation
  surface. **Verified good, no new finding.**
- **`audit_logs.py` gained audit-of-the-audit-trail logging**
  (`c498e4bc`, "Harden PHI read auditing," HIPAA §164.312(b)): both
  `GET /audit-logs` and `GET /audit-logs/{log_id}` now call a new
  `_audit_trail_read` helper after serving the response, writing an
  `audit_log_queried`/`audit_log_entry_viewed` event via the existing
  `log_audit_event` (which resolves `organization_id` from the acting
  `user_id`, per SEC-10's established pattern — not a new unscoped write)
  with `get_client_ip(request)` for the IP. Both routes are unchanged
  `Depends(require_permission("audit.view"))`. **Verified good, no new
  finding** — this is net risk-reducing (who browsed the trail is now
  itself answerable), not a new exposure.
- **`EXPORT_ENDPOINTS` grew by four routes** (`572f2310`, `0ef20349`,
  `2680b7b8`): `/api/v1/finance/export/{advance-accounts,dues-accounts,
readiness}` and `/api/v1/medical-supplies/{items,lots}/export` are now
  monitored for data-exfiltration sizing, matching the direction this list
  is supposed to grow in (new export routes added to monitoring, not
  removed from it). **Verified good, no new finding.**
- **`verify_audit_integrity`'s response gained `pending_seal`, and
  `export_audit_logs`'s row payload gained `chain_seq`** — both are direct,
  correct consequences of SEC2-28-10's unsealed-row model (an admin needs
  to see how many rows are pending seal, and the export needs the row's
  real chain position now that it isn't just `id`). Neither exposes a new
  field class; `chain_seq` is a plain integer ordinal, already gated behind
  `audit.export`. **Verified good, no new finding.**
- **Remaining touches are mypy-cleanup only** (`668fca63`,
  `0dfcd516`, plus scattered `Optional`/`Mapped` annotations across
  `ip_security_service.py`, `security_monitoring.py`'s service, and
  `models/audit.py`'s SQLAlchemy 2.0 `Mapped`/`mapped_column` conversion):
  read each diff; all are type annotations, local-variable renames to
  satisfy mypy's narrower inference, or (`models/audit.py`) a mechanical
  declarative-style conversion with the column nullability/length
  constraints carried over unchanged. No `ondelete="SET NULL"` column
  appears without `nullable=True` (Pitfall #2 n/a — none of these columns
  are foreign keys). No behavior change on any reachable path.
- **`AuditLogPage.tsx`'s Apply button** now disables until the search box
  differs from the applied search, with a "Not applied yet" cue
  (`9982a1ab`) — pure UX, no security relevance.
- **`adminServices.ts`'s 127-line growth** belongs almost entirely to other
  features sharing this global file: Google Workspace attention/link and
  the iCal feed wrappers (already reviewed under `INT-27-integrations.md`
  pass 7, merged as PR #3375), MSG-12's delivery-state typing (Feature 25),
  and the member-status-reason/dashboard-pulse-layout wrappers (Features 07
  and 29). Confirmed by direct diff that `securityService` and every
  `frontend/src/modules/ip-security/` file are byte-identical to pass 6 —
  nothing in this feature's own frontend surface changed.

### Re-verified — every open finding re-checked against current code, not the doc

- **SEC2-28-6** (LOW, flagged) — still open, unchanged. Re-read
  `request_ip_exception` (`ip_security_service.py`): still a plain
  `SELECT` for an existing pending/approved row followed by an `INSERT`, no
  row lock, no DB-level unique constraint (the only change in this
  function's range this pass was a `: IPException | None` type annotation
  on the read, no logic change).
- **Dead detector code** (pass 3, flagged) — `analyze_request`,
  `_check_rate_limit`, `_check_injection_patterns` in
  `services/security_monitoring.py`: re-grepped across all of `backend/app`
  outside the file itself; still zero production callers.
- **All previously-FIXED/RESOLVED items** (SEC-1 through SEC-9, SEC2-28-1
  through SEC2-28-4, SEC2-28-5, SEC2-28-7, SEC2-28-9 through SEC2-28-11):
  no code touching their mechanisms changed this pass beyond the
  SEC2-28-10 follow-up and mypy-only edits already covered above; not
  independently re-exercised beyond the completion gate's test run below.

### Route inventory — re-enumerated, 35 routes, unchanged from pass 6

Re-counted route decorators directly: 14 in `security_monitoring.py`, 12 in
`ip_security.py`, 3 in `audit_logs.py`, 6 in `error_logs.py` = 35. No route
added, removed, or re-gated since pass 6.

### No new findings this pass

**0 fixed by this pass directly (SEC2-28-10 was already resolved by regular
engineering work reviewed above), 0 new findings.** SEC2-28-6 and the
dead-detector-code note remain open and still need their respective
owner decision / product decision, not a drive-by fix; both are correctly
reflected in `KNOWN_LIMITATIONS.md` already (no change needed there this
pass).

### Completion gate (Pass 7)

| Check                                                                                                                                                                                                                                                                                                                | Result               |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- |
| `flake8 app/ tests/ alembic/`                                                                                                                                                                                                                                                                                        | clean                |
| `black --check app/ tests/ alembic/`                                                                                                                                                                                                                                                                                 | clean                |
| `isort --check-only app/ tests/ alembic/` (reinstalled to CI's pinned 9.0.1)                                                                                                                                                                                                                                         | clean                |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                                                                                                                                                                    | PASSED — single head |
| backend tests, scope (audit/audit_ship/error_log/ip_security/privilege_ceiling/security_middleware/security_monitoring/suspicious_ip/w50_audit_username/signing_key_cutover/security_alert_workflow/ip_allowlist_middleware/ip_exception_lookup_db/task_error_reporting/integration_dns_pinning/audit_chain_sealing) | pass count below     |
| frontend `npm run typecheck` (`tsc-native.mjs --noEmit`)                                                                                                                                                                                                                                                             | 0 errors             |
| frontend `npm run lint` (`eslint --max-warnings 10`)                                                                                                                                                                                                                                                                 | clean, exit 0        |

Next in rotation: Feature 29 (Reports & analytics — `reports.py`,
`analytics.py`, `platform_analytics.py`, `dashboard.py`, `labels.py`).

## Pass 8 (2026-10-20)

PR #3467 (Feature 27, Integrations, pass 8) merged with no next-feature PR
open; this pass picked up Feature 28. `git log 20e31ed8..origin/main`
(pass 7's merge commit) restricted to this feature's five backend scope
files plus `core/audit.py`/`models/audit.py` found exactly one real
commit: `c2aff901`, "Add weekly security and audit report emailed to the
IT Manager."

### Real delta since pass 7 — read in full

`c2aff901` adds `GET`/`PUT /security/weekly-report` to
`security_monitoring.py` and a new `security_weekly_report.py` service
(541 L) plus its hourly `weekly_security_report` scheduled task. Read in
full against this feature's own checklist dimensions (it was already
reviewed from the notifications/messaging side under
`MSG-25-messaging-notifications.md` pass 8, but that pass did not cover
org-scoping/permission-gating on the new endpoints, which belong to this
feature):

- Both new routes resolve the organization from `current_user.organization_id`
  via a new `_load_own_organization` helper — no client-supplied id, so
  14a does not apply (there is nothing to scope against but the caller's
  own org) and there is no 14b object-resolution gap either.
- Both gated by `require_permission("security.manage", "settings.manage")`,
  matching every other mutating endpoint in `security_monitoring.py`/
  `ip_security.py`. The `PUT` audits the change via `log_audit_event`
  (`security_weekly_report_updated`), consistent with this feature's own
  established pattern.
- `write_schedule`/`_record_sent` in the new service both `copy.deepcopy()`
  `organization.settings` and reassign the whole dict before mutating a
  nested key — the correct pattern per Pitfall #12, not the shallow-copy
  bug.
- `WeeklyReportSettings` (`schemas/security_alert.py`) bounds `weekday`
  (0–6) and `hour` (0–23) and sets `extra="forbid"`.
- `resolve_recipients` is org-scoped (`User.organization_id == org_id`,
  joined through `Position.organization_id == org_id`), and
  `gather_report_data`'s alert/error/audit-chain counts are each
  correctly scoped: `SecurityAlertRecord`/`ErrorLog` by `organization_id`
  (with a documented, deliberate `OR organization_id IS NULL` widening
  for platform-level pre-auth alerts, gated on `_is_single_organization()`
  so it only fires on a single-tenant install — same shape this feature's
  own SEC2-28-7 resolution already established for the Security Alerts
  screen); the audit-chain integrity check is explicitly installation-wide
  by design ("the chain is installation-wide, not per department, so its
  health is the same fact whichever department asks" — the chain has no
  per-org partition anywhere else in this feature either, so this is
  consistent, not a new leak). Only counts and a boolean leave the
  function; no row content.
- The email body (`build_subject`/report rendering, read in
  `security_weekly_report.py`) is counts-only prose, every interpolated
  value passed through `html.escape()` via the existing `_row()` helper —
  no member name, username, IP or event description ever reaches the
  message body, matching this feature's audit-log-export posture
  (detail stays behind sign-in).
- The hourly task (`scheduled_tasks.py`) uses the existing
  `_for_each_org`/`TASK_RUNNERS`/`TASK_INTERVALS_SECONDS` registration
  pattern every other per-org scheduled task in this codebase uses — a
  bounded, DB-driven loop, not an unbounded in-memory tracking structure
  (Pitfall #9 n/a).

**Verified good, no new finding.**

### Re-verified — every open finding re-checked against current code, not the doc

- **SEC2-28-6** (LOW, flagged) — still open, unchanged. `c2aff901` does not
  touch `request_ip_exception` or `ip_security_service.py`.
- **Dead detector code** (pass 3, flagged) — re-grepped; still zero
  production callers of `analyze_request`/`_check_rate_limit`/
  `_check_injection_patterns`.
- **All previously-FIXED/RESOLVED items** (SEC-1 through SEC-9, SEC2-28-1
  through SEC2-28-11): no code touching their mechanisms changed this
  pass; not independently re-exercised beyond the completion gate below.

### Route inventory — re-enumerated, 37 routes (+2 from pass 7)

Re-counted route decorators directly: 16 in `security_monitoring.py`
(14 + the new weekly-report `GET`/`PUT`), 12 in `ip_security.py`, 3 in
`audit_logs.py`, 6 in `error_logs.py` = 37. Every route carries an auth
dependency (`require_permission` or `get_current_user`); none bare.

### No new findings this pass

**0 fixed, 0 new findings.** SEC2-28-6 and the dead-detector-code note
remain open and still need their respective owner/product decision, not a
drive-by fix. No `KNOWN_LIMITATIONS.md` change needed this pass.

### Completion gate (Pass 8)

| Check                                                                  | Result                                             |
| ---------------------------------------------------------------------- | -------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                                          | clean                                              |
| `black --check app/ tests/ alembic/`                                   | clean                                              |
| `isort --check-only app/ tests/ alembic/` (CI-pinned 9.0.1)            | clean                                              |
| `python3 scripts/validate_migrations.py --strict`                      | PASSED — 631 revisions, single head `ca0c2111466f` |
| backend tests, scope (as pass 7's list, plus `security_weekly_report`) | 552 passed, 1 pre-existing skip (`pywebpush`)      |
| frontend `npm run typecheck` (`tsc-native.mjs --noEmit`)               | 0 errors                                           |
| frontend `npm run lint` (`eslint --max-warnings 10`)                   | clean, exit 0                                      |

Next in rotation: Feature 29 (Reports & analytics — `reports.py`,
`analytics.py`, `platform_analytics.py`, `dashboard.py`, `labels.py`).

## Pass 9 (2026-10-24)

PR #3641 (Feature 27, Integrations, pass 9) had merged (docs-only — the
findings file and `PROGRESS.md` itself, confirmed via `git show --stat` on
its squash commit), and a fresh `search_pull_requests`
(`head:claude/security-review-`, state=open) returned 0 — this pass picked
up Feature 28, the next `⬜` row.

### Real delta since pass 8 — read in full

Diffed each of this doc's nine backend files plus the four frontend
surfaces directly against pass 8's merge commit (`458f6ffd`) through
current `main`, rather than trusting `git log --since`/path-filtered `git
log`, which this repo's squash-merge/grafted history has made unreliable in
prior passes (`git log 458f6ffd..HEAD -- <these files>` surfaced a commit
whose message and file-count are unrelated to its real diff — the same
history quirk pass 7 already worked around — so every file below was
diffed by content, not attributed by commit).

Five real, security-relevant changes land in this feature's own files:

- **`require_stepup` added to seven endpoints**
  (`security_monitoring.py`: `rehash_audit_chain`, `export_audit_logs`;
  `ip_security.py`: `approve_exception`, `revoke_exception`,
  `add_blocked_country`, `remove_blocked_country`; `error_logs.py`:
  `export_errors`), part of the repo-wide MFA-grace/step-up feature. Every
  one declares `current_user: User = Depends(require_permission(...))`
  first and `_stepup: User = Depends(require_stepup)` last — permission
  checked before re-verification is demanded, matching `require_stepup`'s
  own docstring contract. This is **not a re-derivation**: a dedicated
  guard test already proves it exactly, enumerated and run as part of this
  pass's completion gate —
  `tests/test_mfa_policy.py::test_step_up_is_on_exactly_the_documented_handlers`
  walks every `endpoints/*.py` file by AST and asserts the set of handlers
  carrying `require_stepup` equals a hand-maintained `STEPUP_HANDLERS`
  registry (bijective: a handler added to the dependency without being
  listed, or listed without the dependency, fails), and
  `test_step_up_always_follows_the_permission_check` asserts
  `require_stepup` is always the **last** default in the signature. All
  seven of this feature's call sites are in that registry; weekly-report's
  `GET`/`PUT` (added pass 8) are correctly **not** in it — a notification
  cadence setting, not a security- or access-changing action, consistent
  with the registry's own stated categories (exports, security/policy
  changes, account-takeover paths, destructive member actions). Confirmed
  by direct read, not the registry's own say-so.
- **`IPBlockingMiddleware.BYPASS_PATHS` no longer exempts
  `/health/detailed`.** That route (unauthenticated, reports host CPU/
  memory and config flags) was listed beside `/health` in the IP-blocking
  bypass set, so a blocked IP or country could still read it. Fixed
  already, and guard-tested:
  `tests/test_health_detailed_hardening.py::TestDetailedHealthIsNotExemptFromIpBlocking`
  asserts the path is absent from `BYPASS_PATHS` and that `/health`/`/`
  still bypass (liveness probes). **Verified good, no new finding** — this
  is a fix already shipped and tested, not something this pass needed to
  do.
- **Revoking an IP exception now invalidates the edge middleware's cache
  on every worker**, not just the one that handled the request.
  `_ExceptionCache` gained `invalidate_ip_exception_cache()`
  (`security_middleware.py`); `IPSecurityService.revoke_exception` calls it
  and `geoip_sync.publish_ip_exception_invalidation()` (new function,
  reusing the existing `geoip:invalidate` Redis channel with a distinct
  payload so no second subscription is needed); `GeoIPInvalidationListener`
  dispatches on the payload — the IP-exception sentinel clears the cache
  only, anything else still re-syncs blocked countries as before. Before
  this, a revoked address kept passing the country block on every worker
  that had cached "allowed" until that entry's 60s TTL ran out — closes
  that gap. Guard-tested end to end in
  `tests/test_ip_exception_revoke_cache.py` (cache cleared locally, Redis
  publish asserted, a refused revoke leaves the cache alone, the listener
  applies the invalidation without touching the unrelated country-refresh
  path, and — the scenario that matters — a revoked address is rejected by
  `IPBlockingMiddleware` on its very next request with the DB lookup
  reached, proving the cache no longer shields it). **Verified good, no new
  finding.**
- **`SecurityMonitoringMiddleware.EXPORT_ENDPOINTS` gained
  `/api/v1/nfc-tags/taps/export`** — a new export route (outside this
  feature's own scope) correctly added to data-exfiltration-sizing
  monitoring, matching the direction this list is supposed to grow in.
  **Verified good, no new finding.**
- **Frontend: three a11y/contrast-only edits** — `AuditLogPage.tsx`'s
  expand/collapse affordance moved from a bare `onClick` on the `<tr>` (no
  keyboard path) to a real `<button>` with `aria-expanded`/`aria-label`,
  and the table wrapper gained `role="region"`/`aria-label`/`tabIndex`;
  `ErrorMonitoringPage.tsx` added a `<label htmlFor>` pairing and an AAA
  contrast fix on the error timestamp; `IPExceptionTable.tsx`'s
  approve/revoke icon colors moved to the AA-floor-safe 700-weight tier in
  light mode. No data flow, auth, or permission-check change in any of the
  three. **Verified good, no new finding** (UX/correctness only).

No other commit touches `security_monitoring.py` (either file),
`ip_security.py` (either file), `audit_logs.py`, `error_logs.py`,
`core/audit.py`, `core/geoip.py`, `models/audit.py`, or
`security_weekly_report.py` since pass 8 — confirmed by `git diff --stat
458f6ffd..HEAD -- <each file>` individually, which is immune to the
grafted-history issue above since it diffs two fixed points directly
rather than walking commits.

Consumed, not re-derived: `require_stepup` itself and the
`mfa_grace_started_at`/`stepup_verified_at` migration
(`f7535f478280`) belong to Feature 01 (Auth & session lifecycle)'s own
scope. Read directly to confirm this feature's seven call sites are wired
correctly (above); the mechanism's own correctness is Feature 01's finding
to make. The migration guards table existence (Pitfall #26) and both
columns are nullable/additive (Pitfall #35) — consistent with this
repo's conventions, not independently re-verified beyond that direct read.

### Re-verified — every open finding re-checked against current code, not the doc

- **SEC2-28-6** (LOW, flagged) — still open, unchanged. Re-read
  `request_ip_exception` (`ip_security_service.py`): still a plain
  `SELECT` (pending/approved rows for the same user+IP) followed by an
  `INSERT`, no row lock, no DB-level unique constraint. No commit since
  pass 8 touches this function.
- **Dead detector code** (pass 3, flagged) — re-grepped `analyze_request`,
  `_check_rate_limit`, `_check_injection_patterns` across all of `backend/
app` outside `services/security_monitoring.py`: still zero production
  callers.
- **All previously-FIXED/RESOLVED items** (SEC-1 through SEC-9, SEC2-28-1
  through SEC2-28-11): no code touching their mechanisms changed this pass
  beyond the step-up/cache-invalidation work already covered above; not
  independently re-exercised beyond the completion gate below.

### Route inventory — re-enumerated by AST, 37 routes, unchanged from pass 8

Walked every `@router.<method>` decorator in the four endpoint files by AST
(not grep, not a diff-only spot check): 16 in `security_monitoring.py`, 12
in `ip_security.py`, 3 in `audit_logs.py`, 6 in `error_logs.py` = **37**,
identical to pass 8's count. No route added, removed, or re-gated. Every
one of the 37 carries an auth dependency (`get_current_user`,
`require_permission`, or both) — enumerated individually, not spot-checked;
none bare. The seven that gained `require_stepup` this pass are listed
above.

### No new findings this pass

**0 fixed, 0 new findings.** SEC2-28-6 and the dead-detector-code note
remain open and still need their respective owner/product decision, not a
drive-by fix; both are already correctly described in this file (see Pass
4 and Pass 3 sections) and proportionate-effort reasoning stands unchanged.
No `KNOWN_LIMITATIONS.md` change needed this pass — neither open item rises
to an owner-decision item beyond what this file already records.

### Completion gate (Pass 9)

| Check                                                                                                                                                                                                                                                          | Result                                             |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (CI-pinned 7.3.0, installed into this session's interpreter — the sandbox default resolved 7.4.1)                                                                                                                                | clean                                              |
| `black --check app/ tests/ alembic/` (26.5.1)                                                                                                                                                                                                                  | clean, 2612 files unchanged                        |
| `isort --check-only app/ tests/ alembic/` (CI-pinned 9.0.1)                                                                                                                                                                                                    | clean                                              |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                                                                                                              | PASSED — 650 revisions, single head `a8c3b50b6d9b` |
| `python3 scripts/check_route_permissions.py --strict`                                                                                                                                                                                                          | 275 routes, 0 errors/warnings                      |
| backend tests, scope (`-k "audit or security_monitoring or security_middleware or ip_security or ip_allowlist or ip_exception or error_log or suspicious_ip or signing_key_cutover or security_alert or mfa_policy or geoip or health_detailed or w50_audit"`) | 755 passed, 1 pre-existing skip (`pywebpush`)      |
| frontend `npm run typecheck` (`tsc-native.mjs --noEmit`)                                                                                                                                                                                                       | 0 errors                                           |
| frontend `npm run lint` (`eslint --max-warnings 10`)                                                                                                                                                                                                           | clean, exit 0                                      |

## Pass 10 (2026-10-27) — watchdog pickup, real delta (self-approval fix, IP validation, retry logic, a11y), 0 new findings

Watchdog pickup (dedicated `/loop 30m /security-review` session
`session_011T1ZyyLrD5HagusgK9uDw2` unreachable, confirmed via `ListAgents`).
No open security-review PR — confirmed via `search_pull_requests`, 0
results, after Feature 27 (Integrations) pass 10's own PR (#3782) merged.
Row 28 was the next `⬜` row on a freshly fetched `main` (head `d9d9d59b`).

### Real delta since pass 9's merge — read in full

Diffed each of this doc's nine backend files plus the frontend surfaces
directly against pass 9's merge commit (`597ad4f5`, PR #3645) by content
(`git diff --stat 597ad4f5..HEAD -- <file>`), not by path-filtered `git
log`, per the history-quirk workaround pass 7 and pass 9 both already
document. Six files carry a real diff:

- **IP exception approval now enforces separation of duties (W74-5).**
  `IPSecurityService.approve_exception` calls the shared
  `assert_different_person` helper (`app/services/separation_of_duties.py`
  — pre-existing, built for FIN-4/CS-8/AH-4/TR-5 and already reviewed under
  Feature 05) twice: an admin can no longer approve an exception filed for
  themselves, nor one they personally requested. Read the full function
  (`ip_security_service.py:183-236`): the check runs after the
  org-scoped lookup and the pending-status check, before the duration is
  applied, and `SeparationOfDutiesError` is a `ValueError` subclass so the
  endpoint's existing `except ValueError` → 400 handling is unchanged. This
  closes a self-approval path this feature's own prior passes never
  flagged (the docstring's own "four paths went through unchecked" list
  predates IP exceptions). **Verified good, no new finding** — already
  fixed and shipped, not something this pass needed to do.
- **`request_ip_exception` now validates the address is a real, single
  IPv4/IPv6 address** (`ipaddress.ip_address()`, canonicalized before the
  duplicate check and the geo lookup) rather than accepting any string.
  Closes half of what made SEC2-28-6 worth flagging (a request that could
  never be matched); the race itself — a plain `SELECT` for an
  existing pending/approved row followed by an `INSERT`, no lock, no unique
  constraint — is unchanged, so **SEC2-28-6 stays open**, re-read against
  current code at `ip_security_service.py:101-116`.
- **A missed weekly-security-report recipient is now retried, and only
  that recipient, on later hourly ticks** (`security_weekly_report.py`).
  `_record_sent` keeps a `retry_user_ids`/`retry_attempts` pair in the org's
  JSON settings (via `copy.deepcopy`, Pitfall #12 — confirmed, not a
  shallow `dict()`), `read_schedule` parses both back defensively (wrong
  type or a negative count both degrade to empty/zero rather than raising),
  and `_retry_missed_recipients` emails only the ids still outstanding,
  bounded at `MAX_RETRY_ATTEMPTS = 3` before it gives up and logs a
  warning. A duplicate send to a recipient who _was_ reached is the
  acceptable failure mode here (an informational report, not money or an
  MFA-governed action — Pitfall #36's "send, then stamp" category), and the
  code matches that: a recipient is only added to `missed` when
  `EmailService().send_email` itself reports 0 sent. No new finding — this
  is additive reliability work, not a new attack surface.
- **`IPBlockingMiddleware`'s `EXPORT_ENDPOINTS` data-exfiltration-sizing
  list gained `/api/v1/inventory/nfc-tags/export`** (distinct from pass
  9's `/api/v1/nfc-tags/taps/export` — two different export routes, both
  now monitored). Correct direction. **Verified good, no new finding.**
- **`audit_log_stats`'s category breakdown dropped its `.limit(10)`** so
  every event category is returned, not just the top ten (W75: the audit
  page builds its category filter from this response, and the cap made
  quieter categories unselectable). `event_category` is a small, fixed
  enum-backed vocabulary, not free text, so removing the cap does not open
  an unbounded-response path. **Verified good, no new finding.**
- **Frontend, all display-only:** `IPExceptionTable.tsx` and
  `IPSecurityAdminPage.tsx` gained a member-name column/summary panel on
  the admin views (backed by a new optional `userName` field the backend
  only fills on the admin list endpoints — confirmed `IPExceptionResponse`
  uses `alias_generator=to_camel`, so the frontend's camelCase `userName`
  matches the wire per CLAUDE.md's casing-is-per-module rule), status
  labels, and rejection/revocation reasons; `AuditLogPage.tsx` and
  `ErrorMonitoringPage.tsx` got keyboard-reachable expand controls and
  clearer `aria-label`s. No data flow, auth, or permission change in any
  of them. A new test file, `ipSecurity.w74.test.tsx`, covers the admin
  queue and a request-form failure path; `IPExceptionRequestForm.tsx`
  itself is unchanged since before pass 9 (last touched `9e652b8b`),
  confirmed by its own history, so the test is regression coverage, not a
  marker of a new fix.

No other commit touches `security_monitoring.py` (either file),
`error_logs.py`, `core/audit.py`, or `core/geoip.py` since pass 9 —
confirmed by `git diff --stat 597ad4f5..HEAD -- <each file>` individually,
each empty.

### `_with_user_names` (new, `ip_security.py`) — org-scoped

The lookup backing the new admin-only `userName` field
(`select(User.id, ...).where(User.id.in_(user_ids), User.organization_id
== organization_id)`) filters `organization_id` directly rather than
trusting the caller's `user_ids` set, so it cannot be used to resolve a
name for a user in another org even if an `IPException` row's `user_id`
ever pointed cross-tenant. Consistent with Pitfall #14.

### Re-verified — every open finding re-checked against current code

- **SEC2-28-6** (LOW, flagged) — still open; see above. The IP-format
  validation added this pass narrows but does not close it.
- **Dead detector code** (pass 3, flagged) — re-grepped `analyze_request`,
  `_check_rate_limit`, `_check_injection_patterns` across all of
  `backend/app` outside `services/security_monitoring.py`: still zero
  production callers.
- **All previously-FIXED/RESOLVED items** (SEC-1 through SEC-9, SEC2-28-1
  through SEC2-28-11, pass 9's `require_stepup`/cache-invalidation/
  `/health/detailed` fixes): no commit since pass 9 touches their
  mechanisms beyond what is covered above.

### Route inventory — re-enumerated by AST, 37 routes, unchanged from pass 9

Counted every `@router.<method>` decorator in the four endpoint files
directly (not trusted from pass 9's count): 16 in `security_monitoring.py`,
12 in `ip_security.py`, 3 in `audit_logs.py`, 6 in `error_logs.py` = **37**,
identical to pass 9. No route added, removed, or re-gated. Checked each of
the 37 for an auth dependency (`require_permission`, `get_current_user`, or
both) individually rather than spot-checking: none bare.

### No new findings this pass

**0 fixes applied, 0 new findings.** Every real change found was already
fixed and shipped by other work (W74/W75 workflow-review passes); this
pass's job was re-verifying each against current code rather than
re-deriving it, which is what the "Verified good" entries above record.
SEC2-28-6 and the dead-detector-code note remain open, unchanged, still
awaiting their respective owner/product decision rather than a drive-by
fix. No `KNOWN_LIMITATIONS.md` change needed — neither open item's status
changed this pass.

### Completion gate (Pass 10)

| Check                                                                                                                                                                                                                                                                                                                             | Result                                             |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                                                                                                                                                                                                                                                                                                     | clean                                              |
| `black --check app/ tests/ alembic/`                                                                                                                                                                                                                                                                                              | clean, 2696 files unchanged                        |
| `isort --check-only app/ tests/ alembic/`                                                                                                                                                                                                                                                                                         | clean                                              |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                                                                                                                                                                                 | PASSED — 663 revisions, single head `c616fa1bd492` |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                                                                                                                                                                                                                                                                 | 279 routes, 0 errors/warnings                      |
| backend tests, scope (`-k "audit or security_monitoring or security_middleware or ip_security or ip_allowlist or ip_exception or error_log or suspicious_ip or signing_key_cutover or security_alert or mfa_policy or geoip or health_detailed or w50_audit or w74 or separation_of_duties or weekly_report or weekly_security"`) | 841 passed, 1 pre-existing skip (`pywebpush`)      |
| frontend `npm run typecheck`                                                                                                                                                                                                                                                                                                      | 0 errors                                           |
| frontend `npm run lint`                                                                                                                                                                                                                                                                                                           | clean, exit 0                                      |
| frontend scoped suite (`src/modules/ip-security`, `AuditLogPage`, `ErrorMonitoringPage`)                                                                                                                                                                                                                                          | 63 passed (5 files)                                |

Next in rotation: Feature 29 (Reports & analytics — `reports.py`,
`analytics.py`, `platform_analytics.py`, `dashboard.py`, `labels.py`).

---

## Pass 11 (2026-10-30) — watchdog pickup, small real delta (IP-exception approval locking), 0 new findings

Watchdog pickup (dedicated `/loop 30m /security-review` session
`session_011T1ZyyLrD5HagusgK9uDw2` unreachable, confirmed via `ListAgents`).
PR #3853 (Feature 27, Integrations, pass 11) had already merged
(`ddac7b66`); `search_pull_requests` for `head:claude/security-review-`
returned zero open results both before starting and again right before this
push. Row 28 was the next `⬜` row on a freshly fetched `main`.

### Baseline and diff method

Pass 10 merged as `115bd921` (PR #3783). Diffed each of this doc's nine
backend files, plus the frontend surfaces (`modules/ip-security/`,
`AuditLogPage.tsx`, `ErrorMonitoringPage.tsx`), directly against that commit
by content (`git diff --stat 115bd921..HEAD -- <file>`), not by path-filtered
`git log`, per the history-quirk workaround passes 7/9/10 already document.

Eight of the nine backend files are byte-identical to pass 10
(`security_monitoring.py` endpoint and service, `ip_security.py` endpoint,
`audit_logs.py`, `error_logs.py`, `core/audit.py`,
`core/security_middleware.py`, `core/geoip.py` — every `git diff --stat`
empty). `ErrorMonitoringPage.tsx` and the `ip-security` frontend module are
also byte-identical. Two files carry a real diff:

- **`app/services/ip_security_service.py`** — `approve_exception`,
  `reject_exception` and `revoke_exception` now read the `IPException` row
  with `.with_for_update()` instead of a plain `select()`, closing a
  check-then-write race (CLAUDE.md Pitfall #27's shape, applied to an
  approval decision rather than a capacity count): two administrators
  acting on the same pending request at once previously could both pass the
  "is this still pending" check, so an approval and a rejection could each
  land, leaving the row `APPROVED` with a rejection's reason/actor attached.
  Landed via `5101c124` (from the app-review track, not this rotation), with
  its own guard test (`tests/test_ip_exception_state_locking.py`, 66 lines,
  asserts the locking read and that the race fails for all three state
  transitions with the fix stashed) and its own write-up in
  `docs/app-review/security-audit-ip.md`. Read the full diff and the three
  call sites directly: the lock is taken after the org-scoped lookup
  (`IPException.id == exception_id, IPException.organization_id ==
str(organization_id)` — tenant isolation unchanged) and before the
  pending/approved-status check each method makes, matching the pattern the
  alert acknowledge/resolve path already used. **Verified good, no new
  finding** — already fixed and shipped by a different review track; this
  pass independently re-verified rather than re-deriving.
- **`frontend/src/pages/AuditLogPage.tsx`** — the repo-wide layout-shift
  (CLS) sweep (`f2ea7ba5`) adds a loading-skeleton hold on the four stats
  tiles so they don't jump in once `stats` resolves. No data flow, auth, or
  permission change — purely cosmetic, confirmed by reading the diff in
  full (`SkeletonText` placeholders substituted for the four numeric
  values, same conditional rendering shape).

No other commit touches any of the nine backend files or the three frontend
surfaces since pass 10 — confirmed by `git diff --stat 115bd921..HEAD --
<each file>` individually, each empty except the two above.

### Re-verified — every open finding re-checked against current code

- **SEC2-28-6** (LOW, flagged — TOCTOU race in the IP-exception
  duplicate-request check) — still open, unchanged. Re-read
  `request_ip_exception` at `ip_security_service.py:102-118`: the
  "does a pending/approved exception already exist for this user+IP" check
  is still a plain `select()` with no `.with_for_update()` and no DB-level
  unique constraint, immediately followed by an `INSERT`. This pass's fix
  (above) locks the three state-_transition_ methods, not the initial
  _creation_ check — a different code path, so it does not narrow this
  finding. Still not a security bypass (approval is still required), still
  proportionate to leave as an admin-UX nicety rather than fix.
- **Dead detector code** (pass 3, flagged) — re-grepped `analyze_request`,
  `_check_rate_limit`, `_check_injection_patterns` across all of
  `backend/app` outside `services/security_monitoring.py`: still zero
  production callers. `docs/module-audit/security-audit-ip.md`'s own
  write-up of this (IP #5, same section as the companion
  `get_all_active_allowed_ips` dead-code note) already reflects this
  correctly — no doc correction needed.
- **All previously-FIXED/RESOLVED items** (SEC-1 through SEC-9, SEC2-28-1
  through SEC2-28-11, pass 9's and pass 10's fixes): no commit since pass 10
  touches their mechanisms beyond the one call reviewed above.

### Route inventory — re-enumerated by AST, 37 routes, unchanged from pass 10

Counted every `@router.<method>` decorator in the four endpoint files
directly (not trusted from pass 10's count): 16 in `security_monitoring.py`,
12 in `ip_security.py`, 3 in `audit_logs.py`, 6 in `error_logs.py` = **37**,
identical to pass 10. No route added, removed, or re-gated — consistent with
all four endpoint files being byte-identical to pass 10. Checked all 37 for
a `Depends(...)`-bearing auth dependency by AST (not spot-checked): none
bare.

### No new findings this pass

**0 fixes applied, 0 new findings.** The one real change in scope
(IP-exception approval locking) was already fixed and shipped by the
app-review track, with its own guard test; this pass's job was independent
re-verification against current code, which is what the "Verified good"
entry above records. SEC2-28-6 and the dead-detector-code note remain open,
unchanged, still awaiting their respective owner/product decision rather
than a drive-by fix. No `KNOWN_LIMITATIONS.md` change needed — neither open
item's status changed this pass, and both module-audit/app-review docs
already match current code.

### Completion gate (Pass 11)

| Check                                                                                                                                                                                                                                                                                                                             | Result                                             |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (`flake8==7.4.1`)                                                                                                                                                                                                                                                                                   | clean                                              |
| `black --check app/ tests/ alembic/` (`black==26.10.1`)                                                                                                                                                                                                                                                                           | clean, 2743 files unchanged                        |
| `isort --check-only app/ tests/ alembic/` (`isort==9.0.2`)                                                                                                                                                                                                                                                                        | clean                                              |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                                                                                                                                                                                 | PASSED — 678 revisions, single head `f90b1124e6f4` |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                                                                                                                                                                                                                                                                 | 280 routes, 0 errors/warnings                      |
| backend tests, scope (`-k "audit or security_monitoring or security_middleware or ip_security or ip_allowlist or ip_exception or error_log or suspicious_ip or signing_key_cutover or security_alert or mfa_policy or geoip or health_detailed or w50_audit or w74 or separation_of_duties or weekly_report or weekly_security"`) | 849 passed, 1 pre-existing skip (`pywebpush`)      |
| frontend `npm run typecheck`                                                                                                                                                                                                                                                                                                      | 0 errors                                           |
| frontend `npm run lint`                                                                                                                                                                                                                                                                                                           | clean, exit 0                                      |
| frontend scoped suite (`src/modules/ip-security`, `AuditLogPage`, `ErrorMonitoringPage`)                                                                                                                                                                                                                                          | 63 passed (5 files)                                |

Next in rotation: Feature 29 (Reports & analytics — `reports.py`,
`analytics.py`, `platform_analytics.py`, `dashboard.py`, `labels.py`).

## Pass 12 (2026-11-04) — watchdog pickup, true zero-delta, 0 new findings

Watchdog pickup (dedicated `/loop 30m /security-review` session
`session_011T1ZyyLrD5HagusgK9uDw2` unreachable, confirmed via `ListAgents`
showing no reachable agents). Before starting: `gh api -X GET search/issues -f
q='repo:thegspiro/the-logbook is:pr is:open head:claude/security-review'`
returned zero results — PR #3996 (Feature 27, Integrations, pass 12) had
already merged. Row 28 was confirmed as the next `⬜` row on a freshly fetched
`main`.

### Baseline and diff method

Pass 11 merged as `6e5ba65f3` (PR #3854). Diffed each of this doc's nine
backend files, plus the three frontend surfaces, directly against that commit
by content (`git diff --stat 6e5ba65f3..HEAD -- <file>`), per the
history-quirk workaround passes 7/9/10/11 already document.

**All nine backend scope files are byte-identical to pass 11**:
`security_monitoring.py` (endpoint + service), `ip_security.py` (endpoint),
`ip_security_service.py`, `audit_logs.py`, `error_logs.py`, `core/audit.py`,
`core/security_middleware.py`, `core/geoip.py` — every `git diff --stat`
empty. `ErrorMonitoringPage.tsx` and the `ip-security` module's components
and store are also byte-identical. One frontend file carries a diff:

- **`frontend/src/modules/ip-security/pages/MyIPExceptionsPage.tsx`** — the
  same repo-wide `page-header`/`page-header-title`/`page-header-actions`
  layout-utility sweep (`cf8fdae30`) seen on other features' pass 12 (e.g.
  Forms). Read the full diff: pure class-name/wrapper substitution for
  responsive header wrapping, no change to a query, permission, route, or any
  data read/sent.

Of 518 commits on `main` since the baseline, a path grep for this feature's
keywords (`security_monitoring`, `ip_security`, `audit_log`, `error_log`,
`audit.py`, `security_middleware`, `geoip`, `ip-security`, `AuditLogPage`,
`ErrorMonitoringPage`) surfaces only the one layout commit above.

### Route inventory — re-enumerated by AST, 37 routes, unchanged from pass 11

Counted every `@router.<method>` decorator directly in the four endpoint
files: 16 (`security_monitoring.py`) + 12 (`ip_security.py`) + 3
(`audit_logs.py`) + 6 (`error_logs.py`) = **37**, identical to pass 11 —
consistent with all four files being byte-identical.

### Re-verified — every open finding re-checked against current code

- **SEC2-28-6** (LOW, flagged — TOCTOU race in the IP-exception
  duplicate-request check) — still open, unchanged. Re-read
  `request_ip_exception` at `ip_security_service.py:103-119`: the "does a
  pending/approved exception already exist for this user+IP" check is still a
  plain `select()` with no `.with_for_update()` and no DB-level unique
  constraint, immediately followed by an `INSERT`. Pass 11's locking fix
  covers the three state-_transition_ methods (approve/reject/revoke), a
  different code path from this creation-time check, so it does not narrow
  this finding. Still not a security bypass — approval is still required —
  and still proportionate to leave as an admin-UX nicety rather than fix.
- **Dead detector code** (pass 3, flagged) — re-grepped `analyze_request`,
  `_check_rate_limit`, `_check_injection_patterns` across all of
  `backend/app` outside `services/security_monitoring.py`: zero production
  callers, unchanged.
- **All previously-FIXED/RESOLVED items** (SEC-1 through SEC-9, SEC2-28-1
  through SEC2-28-11, and pass 11's IP-exception approval locking): no
  commit since pass 11 touches their mechanisms.

### No new findings this pass

**0 fixes applied, 0 new findings.** SEC2-28-6 and the dead-detector-code note
remain open, unchanged, still awaiting their respective owner/product
decision. No `KNOWN_LIMITATIONS.md` change needed.

### Completion gate (Pass 12)

| Check                                                             | Result                                             |
| ----------------------------------------------------------------- | -------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (`flake8==7.4.1`)                   | clean                                              |
| `black --check app/ tests/ alembic/` (`black==26.10.1`)           | clean, 2869 files unchanged                        |
| `isort --check-only app/ tests/ alembic/` (`isort==9.0.2`)        | clean                                              |
| `python3 scripts/validate_migrations.py --strict`                 | PASSED — 710 revisions, single head `6b81e95d4157` |
| `python3 scripts/check_route_permissions.py --strict` (repo root) | 298 routes, 0 errors/warnings                      |
| backend tests, scope (same `-k` filter as pass 11)                | 851 passed, 1 pre-existing skip (`pywebpush`)      |
| frontend `npm run typecheck`                                      | 0 errors                                           |
| frontend `npx eslint` on the one changed file                     | 0 errors/warnings                                  |

Next in rotation: Feature 29 (Reports & analytics — `reports.py`,
`analytics.py`, `platform_analytics.py`, `dashboard.py`, `labels.py`).

## Pass 13 (2026-11-11) — true zero-delta in scope, 0 new findings; one out-of-scope change in the shared file noted and verified safe

Before starting: `gh api repos/thegspiro/the-logbook/pulls?state=open` returned
eleven open PRs, none with a `claude/security-review-*` head — PR #4235
(Feature 27, Integrations, pass 13) had already merged clean
(`19b02e4851795ed213e2797b66989ce8681e0142`). Row 28 was confirmed as the next
`⬜` row on a freshly fetched `main`.

### Baseline and diff method

Pass 12 merged as `a6e04e494` (PR #3998, `merged_at` 2026-11-04T01:45:42Z).
Diffed each of this doc's nine backend files, plus the three frontend
surfaces, directly against that commit by content (`git diff --stat
a6e04e494..HEAD -- <file>`), per the history-quirk workaround passes 7/9/10/
11/12 already document.

**Eight of the nine backend scope files are byte-identical to pass 12**:
`security_monitoring.py` (endpoint + service), `ip_security.py` (endpoint),
`ip_security_service.py`, `audit_logs.py`, `error_logs.py`, `core/audit.py`,
`core/geoip.py`, `audit_ship_service.py` — every `git diff --stat` empty.
**`core/security_middleware.py` carries a real diff** (78 insertions / 10
deletions), but it falls entirely **outside this doc's declared slice of that
file** — the generic login/account rate-limiting dependencies
(`check_rate_limit`, `rate_limit_login`, new `login_account_key`), not the
IP-enforcement classes (`IPBlockingMiddleware`, `IPLoggingMiddleware`,
`SecurityMonitoringMiddleware`) this doc has scoped itself to since pass 2's
"Scope check first" note. Confirmed by line range: the diff spans only
`check_rate_limit`/`rate_limit_login` (~L920–1090); `IPBlockingMiddleware`
(L1457), `IPLoggingMiddleware` (L1656) and `SecurityMonitoringMiddleware`
(L1769) are untouched, confirmed both by the diff hunks and a direct read of
all three classes against pass 12's content.

**What the change is, read anyway since it lives in a file this doc tracks:**
implements the 2026-10-05 owner decision "Sign-in From a Shared Station
Address" (`docs/KNOWN_LIMITATIONS.md`) — `rate_limit_login` now takes an
`account` FastAPI dependency and counts two buckets: a tight 5/minute/account
bucket keyed on `sha256(casefold(username))[:32]` (never the raw username —
no PII in Redis keys or limiter state) combined with the client IP, so one
station's members no longer exhaust each other's allowance, plus a looser
30/minute/address backstop (`lockout_seconds=0`, a plain sliding window) sized
for a shift change so one address still cannot try unlimited accounts.
`lockout_seconds=0` reuses an existing, already-documented `RateLimiter`
code path (`is_rate_limited`'s own comment at the "Lockout expired" branch
already handles this case for `public_rate_limit`'s fallback) rather than
introducing a new one. Read the full diff and the three call-site patterns in
`auth.py` (`_login_attempt_account`, `_mfa_attempt_account`,
`_session_account`): all three resolve the rate-limit bucket, never anything
that could be mistaken for an authorization decision, and the per-address
backstop runs _before_ the per-account bucket so an address-level refusal
does not also spend the account's allowance. This belongs to Feature 01
(Auth & session lifecycle) or Feature 33 (Core infrastructure) — both
`✅`/`⬜` already past or pending their own turn — not Feature 28; no finding
recorded here, consistent with pass 2's precedent of reading but not
re-owning a core-infra change that happens to land in a file this doc also
tracks.

Of the frontend scope, `ErrorMonitoringPage.tsx` is byte-identical to pass 12.
Two surfaces carry a diff, both cosmetic/UX, read in full:

- **`frontend/src/modules/ip-security/` (`IPExceptionRequestForm.tsx`,
  `ipSecurityStore.ts`, and the three table components)** — a forms-review
  pass adopting `FormField`/`useFieldErrors`-style client-side validation and
  422-to-field-error mapping on the exception-request form (CLAUDE.md's
  "Forms — Save With an Error" pattern), plus `rwd-table`/`data-label`
  responsive-reflow adoption on all three tables. No query, permission, route,
  or data-flow change; `mapServerFieldErrors` only redirects an already-thrown
  validation error onto a field instead of a toast. No `dangerouslySetInnerHTML`
  introduced; free text (`blockReason`, `requestPath`, justification) stays in
  JSX text nodes or a `title` attribute, both React-escaped.
- **`frontend/src/pages/AuditLogPage.tsx`** — `AdminPageHeader` adoption
  (replacing a hand-rolled header) and `rwd-table`/`data-label` responsive
  adoption on the entries table. Same diff shape as pass 12's
  `MyIPExceptionsPage.tsx` layout sweep; no data or auth change.

### Route inventory — re-enumerated by AST, 37 routes, unchanged from pass 12

Counted every `@router.<method>` decorator directly in the four endpoint
files (not trusted from pass 12's count): 16 (`security_monitoring.py`) + 12
(`ip_security.py`) + 3 (`audit_logs.py`) + 6 (`error_logs.py`) = **37**,
identical to pass 12 — consistent with all four files being byte-identical.
Also checked every route's permission string directly against the AST (not
spot-checked): the `audit.view`/`audit.export`/`audit.manage` and
`security.manage`/`settings.manage` OR-gates are exactly as documented, with
no route missing a `Depends(...)`-bearing auth dependency.

### Re-verified — every open finding re-checked against current code

- **SEC2-28-6** (LOW, flagged — TOCTOU race in the IP-exception
  duplicate-request check) — still open, unchanged. Re-read
  `request_ip_exception` at `ip_security_service.py:102-119`: the "does a
  pending/approved exception already exist for this user+IP" check is still a
  plain `select()` with no `.with_for_update()` and no DB-level unique
  constraint, immediately followed by an `INSERT`. Still not a security
  bypass — approval is still required, per SEC2-28-5's resolution the
  approval's own effect is per-IP, keyed and capped — and still proportionate
  to leave as an admin-UX nicety rather than fix.
- **Dead detector code** (pass 3, flagged) — re-grepped `analyze_request`,
  `_check_rate_limit`, `_check_injection_patterns` across all of `backend/app`
  outside `services/security_monitoring.py`: zero production callers,
  unchanged.
- **Tangential `system.run_tasks` note** (pass 12 and earlier) — out of this
  pass's file scope (`core/permissions.py`/positions), unchanged, still
  awaiting a future pass over that surface.
- **All previously-FIXED/RESOLVED items** (SEC-1 through SEC-9, SEC2-28-1
  through SEC2-28-11, and pass 11's IP-exception approval locking): spot-
  verified directly against current code — `_enforce_key_caps()`,
  `calculate_hash`'s v4 field list, `_log_blocked_attempt`'s dual write,
  `add_blocked_country`'s update-in-place, the org-scoped audit
  reads/exports, and the `.with_for_update()` locks on
  approve/reject/revoke — all intact; no commit since pass 12 touches any of
  their mechanisms.

### Checklist dimensions re-checked directly against current code (not re-derived from prior passes' claims)

1. **Auth coverage** — all 37 routes carry a `Depends`-bearing auth
   dependency (AST-checked above); none bare.
2. **Authorization & role fit** — permission strings unchanged and verified
   by AST (above); `GET /exceptions/me` and `POST /exceptions` remain
   correctly self-scoped (`get_current_user` only, no broader permission
   needed for a member's own request).
3. **Tenant isolation** — `audit_logs.py` (`AuditLog.organization_id ==
org_id` at lines 106/179/226), `error_logs.py` (`ErrorLog.organization_id`
   at six call sites), `ip_security.py`/`ip_security_service.py`
   (`organization_id` on every create/list/by-id call, `approve_exception`/
   `reject_exception`/`revoke_exception` all take `organization_id` and scope
   the lookup before the `.with_for_update()` lock) — all read directly from
   current source, unchanged from the documented baseline.
4. **Injection & untrusted output** — `audit_logs.py`'s search still uses
   `like_pattern(search)` with `escape=LIKE_ESCAPE_CHAR` on both `ilike()`
   calls (lines 122–126); no bare `csv.writer` anywhere in scope (audit-log
   and error-log exports are JSON, not CSV); `safe_error_detail()` still
   wraps the two exception handlers in `security_monitoring.py` that return
   4xx/5xx.
5. **Data exposure** — `/security/`, `/audit-logs`, `/ip-security/` and
   `/errors` are all still present in `UNCACHEABLE_PREFIXES`
   (`frontend/src/utils/apiCache.ts` lines 35–37, 105).
6. **Abuse resistance** — n/a change this pass; SEC-1's tracking-dict caps
   re-verified above.
7. **Schema & migration integrity** — no migration in scope this pass; no
   new model/column.

### No new findings this pass

**0 fixes applied, 0 new findings.** SEC2-28-6 and the dead-detector-code note
remain open, unchanged, still awaiting their respective owner/product
decision. No `KNOWN_LIMITATIONS.md` change needed — the one real change this
pass touched (login rate limiting) already has its own KNOWN_LIMITATIONS.md
row ("Sign-in From a Shared Station Address") from the track that shipped it,
and it is out of this feature's scope.

### Completion gate (Pass 13)

| Check                                                                                    | Result                                             |
| ---------------------------------------------------------------------------------------- | -------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (`flake8==7.4.1`)                                          | clean                                              |
| `black --check app/ tests/ alembic/` (`black==26.10.1`)                                  | clean, 3106 files unchanged                        |
| `isort --check-only app/ tests/ alembic/` (`isort==9.0.2`)                               | clean                                              |
| `python3 scripts/validate_migrations.py --strict`                                        | PASSED — 756 revisions, single head `8b1cf6f55425` |
| `python3 scripts/generate_schema_docs.py --check`                                        | up to date                                         |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                        | 305 routes, 0 errors/warnings                      |
| backend tests, scope (same `-k` filter as pass 11/12)                                    | 882 passed, 1 pre-existing skip (`pywebpush`)      |
| frontend `npm run typecheck`                                                             | 0 errors                                           |
| frontend `npm run lint`                                                                  | 0 errors/warnings                                  |
| frontend scoped suite (`src/modules/ip-security`, `AuditLogPage`, `ErrorMonitoringPage`) | 65 passed (5 files)                                |

Next in rotation: Feature 29 (Reports & analytics — `reports.py`,
`analytics.py`, `platform_analytics.py`, `dashboard.py`, `labels.py`).

---

## Pass 14 (2026-11-22) — watchdog pickup, true zero-delta in scope, 0 new findings

The dedicated `/loop 30m /security-review` session
(`session_011T1ZyyLrD5HagusgK9uDw2`) remains unreachable (no reachable
agent via `ListAgents`). A fresh `list_pull_requests` (state=open) found no
`claude/security-review-*` head — PR #4543 (Feature 27, Integrations, pass 14) had already merged clean (`0af595b72a508467980f64525eb47d89a0b05861`),
confirming row 28 as the next `⬜` row.

### Baseline and diff method

Passes 12 and 13 both made zero code changes (each PR touched only this
findings file and `PROGRESS.md`), so pass 12's merge — PR #3998's head,
`00f411aa2241fdb663b6b2b6b9f6797dcdaa592f` — is still the current code
baseline. This repo's shallow clone has lost the old merge commits
themselves (the recurring caveat passes 7/9/10/11/12/13 already document),
so that commit was fetched directly by its hash and diffed against by
content, per file, rather than trusted from `git log`.

**All nine backend scope files are byte-identical to the baseline**:
`security_monitoring.py` (endpoint + service), `ip_security.py` (endpoint),
`ip_security_service.py`, `audit_logs.py`, `error_logs.py`, `core/audit.py`,
`core/geoip.py`, `audit_ship_service.py` — every `git diff --stat` against
the baseline empty.

**`core/security_middleware.py` carries a diff, confirmed already read.**
Diffing against the baseline shows 80 insertions / 10 deletions — slightly
more than pass 13's own count (78/10) against the same baseline. Diffing
instead against pass 13's own PR head (`116679d3e0cdd3da2a7037106f33d604b4fc12e1`,
fetched directly for the same shallow-clone reason) isolates the _new_
2-line delta since pass 13: two more paths appended to
`SecurityMonitoringMiddleware.EXPORT_ENDPOINTS` —
`/api/v1/evaluations/export` and `/api/v1/reports/export`. This is the same
shape pass 7 already saw and accepted (a different feature's own commit
adding its new export route to this shared, hand-maintained allowlist,
pinned against the live route table by `TestExportEndpointsCoverage`) — not
a change to review as this feature's own, and not a gap, since an export
route left off this list would fail that test. The rest of the file
(`check_rate_limit`/`rate_limit_login`, the per-account + per-address
sign-in rate-limit change) is byte-identical to what pass 13 already read
and ruled out of scope (Feature 01/Auth or Feature 33/Core-infra, not this
feature) — re-confirmed, not re-derived.

**Frontend: three files carry a genuine post-pass-13 diff**, found the same
way (diffed against pass 13's own PR head, not the pass-12 baseline, so the
large forms-review/`FormField` rewrite of `IPExceptionRequestForm.tsx` and
the rest of the ip-security module — already fully read and described by
pass 13 — don't show up as if they were new). All three are cosmetic:

- `BlockedCountriesTable.tsx` (+2/−2) — the `max-w-xs break-words` truncation
  wrapper moved from the `<td>` onto an inner `min-w-0` div (the Pitfall #39
  `rwd-table` reflow-fit shape); no change to what is rendered or read.
- `AuditLogPage.tsx` (+3/−2) — the hand-rolled stats grid swapped for the
  shared `StatGrid` component; same shape as pass 14-Forms'
  `FormResultsPanel.tsx` swap on a different feature.
- `ErrorMonitoringPage.tsx` (+20/−15) — `StatGrid` adoption, the AAA-contrast
  blue-700/red-700/800 → blue-900/red-900/300 token sweep (CLAUDE.md's
  2026-09-07 "every call site at once" correction), and `rwd-table`/
  `data-label` reflow adoption on the error-code reference table. No query,
  permission, or data-flow change in any of the three.

### Route inventory — re-enumerated by AST, 37 routes, unchanged

Counted every `@router.<method>` decorator directly in the four endpoint
files (not trusted from the empty diff, or from pass 13's count): 16
(`security_monitoring.py`) + 12 (`ip_security.py`) + 3 (`audit_logs.py`) + 6
(`error_logs.py`) = **37**, identical to pass 13 — consistent with all four
files being byte-identical. Also AST-checked that every one of the 37 has
at least one `Depends(...)` in its parameter defaults (no route decorator
missing an auth dependency).

### Re-verified — both open items unchanged

- **SEC2-28-6** (LOW, flagged) — `request_ip_exception`'s duplicate-request
  check is still a plain `select()` → `INSERT`, no `.with_for_update()`, no
  unique constraint — unchanged file, unchanged finding. Not a security
  bypass; left as an admin-UX nicety.
- **Dead detector code** (pass 3, flagged) — `analyze_request`/
  `_check_rate_limit`/`_check_injection_patterns` still have zero production
  callers outside `services/security_monitoring.py` — unchanged file.

All previously FIXED/RESOLVED items (SEC-1 through SEC-9, SEC2-28-1 through
SEC2-28-11, pass 11's IP-exception approval locking) are byte-identical to
pass 13's already-spot-verified state — not re-walked line by line again
this pass, since nothing in their files moved.

### Also fixed (unrelated to this feature, found while running the completion gate)

`validate_migrations.py --strict` failed on a forked Alembic chain — two
heads (`3f93727e84ba`, the Integrations pass 14 watchdog's own merge
revision, and `a9763f96e072`, an unrelated leave-request change) landed
separately since this feature's last pass. Neither touches a table the
other writes (checked by grepping each revision's `op.*` calls). Fixed with
an empty `alembic merge` revision (`67f75ff116ae`); `alembic upgrade head`
then applies cleanly to a single head. Same shape, same fix, as the
Integrations pass 14 PR's own unrelated fix two passes ago — this rotation
is now tripping over this class of conflict often enough that it may be
worth a standing watchdog check of its own, rather than discovering it anew
each time a feature's completion gate happens to run `alembic upgrade
head` first.

### Checklist dimensions re-checked directly against current code

1. **Auth coverage** — all 37 routes carry a `Depends`-bearing dependency
   (AST-checked above); none bare.
2. **Authorization & role fit** — unchanged file content; permission
   strings unchanged from pass 13's AST-verified set.
3. **Tenant isolation** — unchanged file content; org-scoping on every
   by-id audit/error-log/IP-exception/alert operation unchanged.
4. **Injection & untrusted output** — unchanged file content; `like_pattern()`
   - `escape=LIKE_ESCAPE_CHAR` on the audit-log search, `safe_error_detail()`
     on the exception handlers, both unchanged.
5. **Data exposure** — unchanged file content; `/security/`, `/audit-logs/`,
   `/ip-security/`, `/errors` remain in `UNCACHEABLE_PREFIXES`.
6. **Abuse resistance** — n/a change this pass; SEC-1's tracking-dict caps
   untouched.
7. **Schema & migration integrity** — no migration in this feature's own
   scope this pass; the one migration touched (the merge revision) is the
   unrelated fix above, carries no `op.*` calls, and is reviewed in that
   section.

### No new findings this pass

**0 fixed, 0 new findings** in this feature's own scope. SEC2-28-6 and the
dead-detector-code note remain open, unchanged, still awaiting their
respective owner/product decision. No `KNOWN_LIMITATIONS.md` change needed.

### Completion gate (Pass 14)

| Check                                                                                                                             | Result                                                                            |
| --------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (`flake8==7.4.1`)                                                                                   | clean                                                                             |
| `black --check app/ tests/ alembic/` (`black==26.10.1`)                                                                           | clean, 3395 files unchanged                                                       |
| `isort --check-only app/ tests/ alembic/` (`isort==9.0.2`)                                                                        | clean                                                                             |
| `python3.13 scripts/validate_migrations.py --strict`                                                                              | PASSED — 810 revisions, single head `67f75ff116ae` (after the merge-revision fix) |
| `python3.13 scripts/generate_schema_docs.py --check`                                                                              | up to date                                                                        |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                                                                 | 329 routes, 0 errors/warnings                                                     |
| backend scoped suite (same `-k` filter as pass 11/12/13, plus `repair_schema.py` to mirror CI's production-startup column repair) | 925 passed, 1 pre-existing skip (`pywebpush`), 0 failed                           |
| `npm run typecheck`                                                                                                               | 0 errors                                                                          |
| `npm run lint`                                                                                                                    | 0 errors/warnings                                                                 |
| frontend scoped suite (`src/modules/ip-security`, `AuditLogPage`, `ErrorMonitoringPage`)                                          | 65 passed (5 files)                                                               |

Next in rotation: Feature 29 (Reports & analytics — `reports.py`,
`analytics.py`, `platform_analytics.py`, `dashboard.py`, `labels.py`).

## Pass 15 (2026-11-25) — watchdog pickup, true zero-delta in this feature's own scope, 0 new findings

The dedicated `/loop 30m /security-review` session
(`session_011T1ZyyLrD5HagusgK9uDw2`) remains unreachable (no reachable agent
via `ListAgents`). A fresh `list_pull_requests` (state=open) found nothing
open at all — PR #4704 (Feature 27, Integrations, pass 15) had already
merged clean (`1bb6c27b8174ab0ed510dfa821c9ea3eca8e48f9`), confirming row 28
as the next `⬜` row.

### Baseline and diff method

Baseline: `78809b873` (the merge of PR #4547, this feature's own pass 14).
Diffed every declared backend scope file against that SHA with
`git diff --stat`, not trusted from the prior write-up.

**Eight of the nine backend scope files are byte-identical to the
baseline:** `app/api/v1/endpoints/security_monitoring.py`,
`app/services/security_monitoring.py`, `app/api/v1/endpoints/ip_security.py`,
`app/services/ip_security_service.py`, `app/api/v1/endpoints/audit_logs.py`,
`app/api/v1/endpoints/error_logs.py`, `app/core/audit.py`,
`app/core/geoip.py`, `app/services/audit_ship_service.py`.

**`app/core/security_middleware.py` carries the same shape of diff pass 14
already saw and accepted:** two new paths appended to
`SecurityMonitoringMiddleware.EXPORT_ENDPOINTS`
(`/api/v1/evaluations/export-pdfs`, `/api/v1/users/leave-requests/export`)
and one new entry in `EXPORT_ENDPOINT_TEMPLATES`
(`/api/v1/history/articles/{article_id}/export`) — each a different
feature's own commit registering its new export route in this shared,
hand-maintained allowlist. Confirmed, not assumed, that
`tests/test_security_middleware.py::TestExportEndpointsCoverage` still pins
this set bidirectionally against the live route table (`real_export_paths -
EXPORT_ENDPOINTS` and `EXPORT_ENDPOINTS - real_paths`, both asserted empty),
so an export route left off this list fails that test rather than silently
escaping monitoring. No other line in the file changed. **No finding.**

### Route inventory — re-enumerated by AST, 37 routes, unchanged

Counted every `@router.<method>(` decorator directly in the four endpoint
files (not trusted from the empty diff): 16 (`security_monitoring.py`) + 12
(`ip_security.py`) + 3 (`audit_logs.py`) + 6 (`error_logs.py`) = **37**,
identical to pass 14.

### Frontend — two files carry a genuine post-pass-14 diff, both cosmetic

Diffed the module (`frontend/src/modules/ip-security/`) and the two
standalone pages (`AuditLogPage.tsx`, `ErrorMonitoringPage.tsx`) against the
same baseline:

- **`IPExceptionTable.tsx`** (+19/−15) — the Use Case and Status cells each
  wrap their multi-line content (label plus an optional reason/rejection/
  revoke note) in a `min-w-0` div, the Pitfall #39 `rwd-table` reflow-fit
  shape. Same markup, same data, same conditions for what renders. No
  finding.
- **`ErrorMonitoringPage.tsx`** (+22/−13) — the same `min-w-0` wrapping on
  the error-type badge cell, plus a new "Reference" field in the detail
  panel that calls the existing, already-reviewed `contextText(error.context,
'reference')` helper — the same generic string-extractor already used
  for `filename`/`method`/`path`/`error_code`/`traceback`/`userAgent` on
  this same panel. Confirmed no backend file in this feature's scope
  changed, so `reference` is an existing `context` key this page is simply
  now choosing to display, not new backend-side data collection; it is
  gated by the same page-level permission as every other field already
  shown here. No finding.

Grepped both diffs for `window.confirm`/`alert`/`prompt`,
`dangerouslySetInnerHTML` and a bare `toHaveBeenCalledWith()`: zero hits.

### Re-verified — both open items unchanged

- **SEC2-28-6** (LOW, flagged) — `request_ip_exception` is still a plain
  `select()` → `INSERT` with no `.with_for_update()` and no unique
  constraint (`app/api/v1/endpoints/ip_security.py:69`, unchanged file). Not
  a security bypass; left as an admin-UX nicety per the standing decision.
- **Dead detector code** (pass 3, flagged) — `analyze_request`,
  `_check_rate_limit`, `_check_injection_patterns`
  (`app/services/security_monitoring.py:387,414,460`) still have zero
  production callers outside their own file — re-confirmed by a repo-wide
  grep for `analyze_request` outside `app/services/security_monitoring.py`
  and `tests/`, zero hits.

All previously FIXED/RESOLVED items (SEC-1 through SEC-9, SEC2-28-1 through
SEC2-28-11, pass 11's IP-exception approval locking) are unchanged — their
files are byte-identical to pass 14's already-spot-verified state.

### Checklist dimensions re-checked directly against current code

1. **Auth coverage** — all 37 routes carry a `Depends(...)`-bearing
   dependency; unchanged files, re-confirmed by the same AST count above.
2. **Authorization & role fit** — unchanged file content; permission
   strings unchanged from pass 14's set.
3. **Tenant isolation** — unchanged file content; org-scoping on every
   by-id audit/error-log/IP-exception/alert operation unchanged.
4. **Injection & untrusted output** — unchanged file content; the audit-log
   search's `like_pattern()`/`escape=LIKE_ESCAPE_CHAR` and
   `safe_error_detail()` on the exception handlers both unchanged.
5. **Data exposure** — unchanged file content; `/security/`,
   `/audit-logs/`, `/ip-security/`, `/errors` remain in
   `UNCACHEABLE_PREFIXES`. The new frontend "Reference" field reads an
   existing, already-permission-gated context key (see above) — not a new
   exposure.
6. **Abuse resistance** — n/a change this pass; SEC-1's tracking-dict caps
   untouched.
7. **Schema & migration integrity** — no migration in this feature's own
   scope this pass; `validate_migrations.py --strict` passes clean at a
   single head.

### No new findings this pass

**0 fixed, 0 new findings** in this feature's own scope. SEC2-28-6 and the
dead-detector-code note remain open, unchanged. No `KNOWN_LIMITATIONS.md`
change needed.

### Completion gate (Pass 15)

| Check                                                                                                                                                                        | Result                                                        |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (`flake8==7.4.1`, CI's pin)                                                                                                                    | clean                                                         |
| `black --check app/ tests/ alembic/` (`black==26.10.1`, CI's pin)                                                                                                            | clean, 3541 files unchanged                                   |
| `isort --check-only app/ tests/ alembic/` (`isort==9.0.2`, CI's pin)                                                                                                         | clean                                                         |
| `python3.13 scripts/validate_migrations.py --strict`                                                                                                                         | PASSED — 844 revisions, single head `e9cf8ab7e4e4`            |
| `python3.13 scripts/generate_schema_docs.py --check`                                                                                                                         | up to date                                                    |
| `python3.13 scripts/check_route_permissions.py --strict` (repo root)                                                                                                         | 344 routes, 0 errors/warnings                                 |
| Scoped backend pytest (`-k "security_monitoring or ip_security or ip_exception or audit_log or error_log or geoip or audit_ship or security_middleware or export_endpoint"`) | 293 passed, 1 pre-existing environment-only skip (`py_vapid`) |
| `npm run typecheck`                                                                                                                                                          | 0 errors                                                      |
| `npm run lint`                                                                                                                                                               | 0 errors/warnings                                             |
| `npx vitest run src/modules/ip-security src/pages/AuditLogPage.test.tsx src/pages/ErrorMonitoringPage.test.tsx`                                                              | 66 passed (5 files)                                           |

Next in rotation: Feature 29 (Reports & analytics — `reports.py`,
`analytics.py`, `platform_analytics.py`, `dashboard.py`, `labels.py`).

## Pass 16 (2026-11-30) — real delta, all already-fixed-elsewhere, 0 new findings

No open security-review PR when this pass started (PR #4807, Feature 27
Integrations pass 16, had already merged clean, `645daa9ac3`). Row 28 was
confirmed as the next `⬜` row on a freshly fetched `main`, and this session's
own prior turn had already flipped it to `🔄` and recorded the Feature 27
merge in `PROGRESS.md`.

### Baseline and diff method

Baseline: PR #4705's merge commit `264bf154c` (pass 15). Shallow-clone history
loses old merge commits as every pass since 7 has documented, so that SHA was
fetched directly and each of the nine declared backend files, plus the three
frontend surfaces, diffed against it by content (`git diff --stat
264bf154c..origin/main -- <file>`), not by path-filtered `git log`.

**Six of the nine backend scope files are byte-identical to the baseline:**
`app/api/v1/endpoints/ip_security.py`, `app/api/v1/endpoints/audit_logs.py`,
`app/api/v1/endpoints/error_logs.py`, `app/core/audit.py`,
`app/core/geoip.py`, `app/services/audit_ship_service.py`, and
`app/core/security_middleware.py`'s `IPBlockingMiddleware`/
`IPLoggingMiddleware`/`SecurityMonitoringMiddleware` classes (the file itself
has zero diff this pass, unlike pass 13/14/15 which each saw
`EXPORT_ENDPOINTS` grow).

**Three files carry a real diff, all already-shipped bug fixes from other
tracks, read in full:**

- **`app/api/v1/endpoints/security_monitoring.py`** (24/24) —
  `list_monitored_exports` previously read `row.username` off the bare
  `AuditLog` scalar and showed "—" for every row whenever that column was
  never populated at write time; it now left-outer-joins `User` (org-scoped
  in the join condition: `User.id == AuditLog.user_id AND
User.organization_id == org_id`, so it cannot resolve a name for a
  cross-tenant user even if a row's `user_id` somehow pointed there — Pitfall
  #14 consistent) and falls back to the joined `username` only when the
  audit row's own value is empty. Also, four ad-hoc `x.isoformat() if x else
None` call sites were replaced with the shared `utc_isoformat()` helper —
  no behavior change for an already-UTC-aware value, just de-duplication.
  Neither change touches auth, permission, or org-scoping.
- **`app/services/security_monitoring.py`** (23/8) — every
  `event_data=alert.__dict__` call site (five of them: brute-force ×2,
  session-hijack, data-exfiltration, privilege-escalation) switched to a new
  `SecurityAlert.to_audit_data()` that round-trips the dataclass through
  `json.dumps(..., default=str)` first. `alert.__dict__` carries a raw
  `datetime` and `Enum` members, which `log_audit_event`'s JSON-column write
  cannot serialize — per the fix's own comment (citing app-review ORU6-12),
  every one of these five CRITICAL-severity alert audit writes was silently
  rolled back, so a blocked brute-force run, a suspected session hijack, or a
  caught privilege-escalation attempt never reached `audit_logs` at all, with
  only a log line marking it. This is a meaningfully more severe gap than
  anything this pass found on its own — a hard failure of the exact
  "critical security event" audit path SEC-7/SEC-9's hash-chain protections
  exist to make trustworthy — but it was already fixed by the time this pass
  read the file, with its own write-up elsewhere (app-review track); verified
  the fix directly rather than re-deriving it. `_iso()` (the module's other
  isoformat helper, used for the `SecurityAlertRecord` admin-screen read path)
  also moved to `utc_isoformat()`, fixing a **second, independent** bug this
  pass confirmed by direct read: `datetime.isoformat()` on a naive value (as
  the async MySQL driver returns) carries no UTC offset, so the browser's
  `Date` parser read it as local time — every alert in `SecurityAlertsPage`
  displayed shifted by the viewer's own UTC offset. Both fixes verified
  against `app/core/utils.py`'s `utc_isoformat()`, which stamps a naive value
  `+00:00` before formatting; no change needed here since the helper already
  existed and is now simply applied uniformly.
- **`app/services/ip_security_service.py`** (23/18) — a new `_live_or_pending()`
  predicate fixes a real logic bug in `request_ip_exception`'s and
  `get_my_exceptions`'s "does an active exception already exist" checks: an
  `APPROVED` row whose `valid_until` has passed still reads `APPROVED` until
  the daily sweep marks it `EXPIRED` (per the fix's own comment), so a member
  renewing an exception for the same address within that window was wrongly
  told "an active or pending exception already exists" and the lapsed row
  kept listing as current on `GET /ip-security/exceptions/me`. The predicate
  now treats an `APPROVED` row as live only while `valid_until >
datetime.now(timezone.utc)` still holds; `PENDING` is unconditionally live,
  unchanged. **Read specifically for whether this narrows SEC2-28-6 (the
  TOCTOU on this same check): it does not** — the existing-row lookup is
  still a plain `select(IPException.id)....where(_live_or_pending()).limit(1)`
  (now with `.limit(1)`, a minor efficiency change, not a lock) immediately
  followed by an `INSERT`, no `.with_for_update()`, no DB-level unique
  constraint. SEC2-28-6 stays open, unchanged in kind.

**Frontend: two files carry a genuine post-pass-15 diff**, both read in
full:

- **`frontend/src/modules/ip-security/pages/IPSecurityAdminPage.tsx`**
  (+220/−77, plus a new `IPSecurityAdminPage.test.tsx`) — the "All
  Exceptions" and "Blocked Attempts" tabs gained real pagination
  (`Pagination` from `components/ux`, 50/page) against the server's
  already-existing, already-bounded `limit`/`offset` params (`GET
/ip-security/exceptions` and `GET /ip-security/blocked-attempts`, neither
  of which changed this pass — confirmed by the empty diff on
  `ip_security.py` above): previously the page always requested the first 50
  with no way to reach an older approved exception to revoke it. A failed
  list load now renders a retry panel instead of silently showing an
  always-empty table with a misleading "No requests are waiting for review"
  message underneath a toast that had already cleared the error. Neither
  change touches a query's `organization_id` filter, a permission string, or
  what fields are requested — read directly against `ip_security.py`'s
  unchanged `get_all_exceptions`/`get_blocked_attempts` (both still org-/
  scope-correct exactly as documented in pass 4's route inventory). No
  `window.confirm`/`alert`/`prompt`, no `dangerouslySetInnerHTML`, introduced.
- **`frontend/src/pages/ErrorMonitoringPage.tsx`** (+13/−8) — the "Export
  Errors" button is now hidden behind a client-side
  `checkPermission('audit.export')` gate, matching `error_logs.py`'s
  `export_errors` endpoint (`audit.export`, unchanged). Previously every
  `audit.view`-only viewer of this page saw the button and got a generic
  "Could not export errors" failure on every click — a UX/consistency fix in
  the same vein as pass 2's "Minor note" on this page's own route gate, not a
  security change in either direction: the backend was always the real
  boundary and already 403'd correctly.

No other commit touches any of the nine backend files or the three frontend
surfaces since pass 15 — confirmed by the per-file `git diff --stat` above,
each empty except the five listed.

### Route inventory — re-enumerated by AST, 37 routes, unchanged from pass 15

Walked every `@router.<method>(` decorator in the four endpoint files by AST
(not grep, not trusted from the empty diff on three of the four files): 16
(`security_monitoring.py`) + 12 (`ip_security.py`) + 3 (`audit_logs.py`) + 6
(`error_logs.py`) = **37**, identical to pass 15. Also walked every handler's
parameter defaults by AST for a `Depends(...)`-bearing default: all 37 carry
one; permission strings compared against pass 4's/15's documented set,
unchanged (`audit.view`/`audit.export`/`audit.manage` and
`security.manage`/`settings.manage` OR-gates exactly as before; the two
intentionally-self-scoped routes — `POST /ip-security/exceptions`, `GET
/ip-security/exceptions/me` — still carry only `get_current_user`, by
design).

### Re-verified — both open items unchanged

- **SEC2-28-6** (LOW, flagged — TOCTOU race in the IP-exception
  duplicate-request check) — still open. Re-read
  `request_ip_exception` (`ip_security_service.py:120-131`): the existing-row
  check is `select(IPException.id)....where(_live_or_pending()).limit(1)`
  followed by an `INSERT`, no `.with_for_update()`, no unique constraint —
  the new `_live_or_pending()` predicate changes _which_ rows count as
  "already exists," not the race itself (confirmed above). Not a security
  bypass; left as an admin-UX nicety per the standing decision.
- **Dead detector code** (pass 3, flagged) — `analyze_request`,
  `_check_rate_limit`, `_check_injection_patterns` in
  `app/services/security_monitoring.py` still have zero production callers
  outside their own file (re-grepped `backend/app` and `tests/`, excluding
  `__pycache__`; only self-references and the module's own tests match).

All previously FIXED/RESOLVED items (SEC-1 through SEC-9, SEC2-28-1 through
SEC2-28-11, pass 11's IP-exception approval locking) are unchanged — their
specific mechanisms (tracking-dict caps, hash v4, genesis/tail chain checks,
`BlockedAccessAttempt` dual write, `add_blocked_country` update-in-place,
`security_alerts` org-scoping, rehash fail-closed/break-glass,
`GEOIP_FAIL_CLOSED`/private-IP-first, `.with_for_update()` on
approve/reject/revoke) sit in files either byte-identical to pass 15 or
touched only by the three unrelated fixes read above.

### Checklist dimensions re-checked directly against current code

1. **Auth coverage** — all 37 routes carry a `Depends(...)`-bearing auth
   dependency (AST-walked above, not spot-checked); none bare.
2. **Authorization & role fit** — permission strings unchanged from pass
   4's/15's AST-verified set; the new client-side `audit.export` gate on the
   error-export button narrows the UI to match the backend's existing,
   unchanged boundary — a UX fix, not an authorization change in either
   direction.
3. **Tenant isolation** — the org-scoped join pattern extended to
   `list_monitored_exports`'s new `User` join (confirmed:
   `User.organization_id == org_id` is part of the join condition itself,
   not applied after); `get_all_exceptions`/`get_blocked_attempts` (now
   paginated from the frontend) unchanged — still filter
   `IPException.organization_id` on both the list and count query, and
   `BlockedAccessAttempt` remains correctly org-agnostic by design (pre-auth
   edge data, as pass 4 documented).
4. **Injection & untrusted output** — unchanged file content on
   `audit_logs.py`/`error_logs.py`; `like_pattern()`/`escape=LIKE_ESCAPE_CHAR`
   and `safe_error_detail()` both untouched this pass.
5. **Data exposure** — the alert-audit serialization fix
   (`to_audit_data()`) is itself a data-exposure-adjacent fix: a JSON-safe
   dump of a dataclass that holds only the alert's own fields (threat type,
   level, ip, user id, timestamps, description) — no new field is added or
   removed, confirmed by reading the `SecurityAlert` dataclass definition, so
   this closes a durability gap without changing what is captured.
   `/security/`, `/audit-logs/`, `/ip-security/`, `/errors` remain in
   `UNCACHEABLE_PREFIXES` (unchanged file).
6. **Abuse resistance** — n/a change this pass; SEC-1's tracking-dict caps
   untouched; the new pagination is against already-bounded (`le=200`/
   `le=500`) server-side `limit` params, not a new unbounded list.
7. **Schema & migration integrity** — no migration in this feature's own
   scope this pass; `validate_migrations.py --strict` passes clean at a
   single head.

### No new findings this pass

**0 fixed, 0 new findings** in this feature's own scope. Every real change
found was already fixed and shipped by other review tracks (the app-review
ORU6-12 alert-serialization fix most notably — a genuine, more-severe-than-
anything-this-doc-has-open gap that this pass's job was to verify, not
re-derive, per the skill's Step 2 instruction); this pass's contribution is
independently confirming each against current code and the route/permission
inventory. SEC2-28-6 and the dead-detector-code note remain open, unchanged,
still awaiting their respective owner/product decision. No
`KNOWN_LIMITATIONS.md` change needed.

### Completion gate (Pass 16)

| Check                                                                                                                                                                        | Result                                                        |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (`flake8==7.4.1`)                                                                                                                              | clean                                                         |
| `black --check app/ tests/ alembic/` (`black==26.10.1`)                                                                                                                      | clean, 3614 files unchanged                                   |
| `isort --check-only app/ tests/ alembic/` (`isort==9.0.2`)                                                                                                                   | clean                                                         |
| `python3.13 scripts/validate_migrations.py --strict`                                                                                                                         | PASSED — 852 revisions, single head `d2f6a8c4e1b7`            |
| `python3.13 scripts/generate_schema_docs.py --check`                                                                                                                         | up to date                                                    |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                                                                                                            | 347 routes, 0 errors/warnings                                 |
| Scoped backend pytest (`-k "security_monitoring or ip_security or ip_exception or audit_log or error_log or geoip or audit_ship or security_middleware or export_endpoint"`) | 293 passed, 1 pre-existing environment-only skip (`py_vapid`) |
| `npm run typecheck`                                                                                                                                                          | 0 errors                                                      |
| `npm run lint`                                                                                                                                                               | 0 errors/warnings                                             |
| `npx vitest run src/modules/ip-security src/pages/AuditLogPage.test.tsx src/pages/ErrorMonitoringPage.test.tsx`                                                              | 70 passed (6 files)                                           |

Next in rotation: Feature 29 (Reports & analytics — `reports.py`,
`analytics.py`, `platform_analytics.py`, `dashboard.py`, `labels.py`).

## Pass 17 (2026-12-04) — watchdog pickup, real delta from app-review B23 pass 7, all already-fixed-elsewhere, 0 new findings

No open security-review PR when this pass started: `gh api
repos/thegspiro/the-logbook/pulls?state=open` returned zero PRs with a
`claude/security-review-` head branch, matching PR #4905 (Feature 27,
Integrations, pass 17) having just merged as `b53b21fd9`. Row 28 was
confirmed as the next `⬜` row on that fresh `main`.

### Baseline and diff method

Baseline: PR #4819's merge commit `bf6ed7211` (pass 16's own merge, confirmed
`d675be140`/`4d99d4334` are its ancestors and `bf6ed7211` is an ancestor of
`HEAD` via `git merge-base --is-ancestor`). Each of the nine declared backend
files plus the three frontend surfaces was diffed against that SHA with
`git log --oneline <sha>..HEAD -- <file>` rather than a path-filtered tail of
`main`'s history, per the lesson pass 7+ record about shallow-clone history
losing old merge commits.

**One commit touches this feature's scope since pass 16, and it is a real,
substantial delta — not this rotation's own prior passes, but the app-review
track's `docs(app-review): B23 security, audit & IP pass 7 — 10 fixes, 2
flagged` (`017461b00`), merged 2026-12-01, two days after pass 16 closed.**
Five of the nine backend scope files changed
(`error_logs.py`, `security_monitoring.py` endpoint, `core/audit.py`,
`core/geoip.py`, `schemas/ip_security.py` — the last newly in scope as the
schema backing `ip_security.py`'s responses) plus eight frontend files
(`IPExceptionTable.tsx`, `MyIPExceptionsPage.tsx`, `ipSecurityStore.ts`,
`types/index.ts`, `AuditLogPage.tsx`, `SecurityAlertsPage.tsx`,
`stores/authStore.ts`, plus their test files). Read in full against
`CHECKLIST.md`'s seven dimensions and this feature's own prior findings,
rather than re-derived, per the skill's Step 2 instruction — this pass's job
was to verify each fix is real and complete, not to re-discover the bugs:

- **SEC7-1 (MED)** — `GeoIPService.lookup_ip` previously cached the full
  lookup result, `is_blocked` included, keyed only on the address with no
  expiry. `security_middleware.py`'s allow check calls it on every request, so
  blocking or unblocking a country left every address already seen on its old
  verdict in both directions (an admin adding a country to the block list did
  not block IPs the cache had already resolved; removing one did not unblock
  them) until a process restart. The cache now holds only the resolved
  country (`_resolve_country`/`_cache_result`); `is_blocked` is computed fresh
  against `self.blocked_countries` on every call. Read `core/geoip.py:119-168`
  directly: the split is real, `is_blocked` no longer appears inside the
  cached dict literal, and `lookup_ip` recomputes it unconditionally after a
  cache hit.
- **SEC7-2 (LOW/MED)** — `create_audit_checkpoint` stored the **requested**
  `first_log_id`/`last_log_id` in the checkpoint row rather than the ids
  actually found and sealed. A manual checkpoint past the newest row (or a
  gap with no live row in it) made every later `verify_integrity` report
  "chain tail truncated," which fires a CRITICAL alert on each status read
  and halts retention archival (archival only purges a verified range).
  `core/audit.py:1065-1249` now attests `first_found`/`last_found` (the ids
  on the rows actually in `logs`), and the checkpoint-gap walk
  (`cp.first_log_id > expected_next`) now probes for a live row in the gap
  before treating it as a coverage break — an id a rolled-back insert
  reserved and never used is no longer mistaken for a hole. Both read
  directly against current code.
- **SEC7-3 (LOW)** — `verify_audit_integrity`'s `start_id`/`end_id` and the
  chain-window logic inside `AuditLogger` tested truthiness (`if start_id:`),
  so `start_id=0`/`end_id=0` silently fell through to "no bound" in the
  window query while the genesis/tail anchor checks — which tested `is not
None` — saw a bound and skipped both truncation checks, the opposite of
  what the caller asked for. Every site now uses `is not None` consistently
  (`core/audit.py:588-631`), and the endpoint itself adds `ge=1` to both
  `Query(...)` params so a sub-1 id is a 422 rather than reaching that logic
  at all. Confirmed by direct read of both files.
- **SEC7-4 (LOW, data-exposure-adjacent)** — `export_audit_logs` previously
  hand-built each exported row as a literal dict, which **omitted**
  `organization_id`, `hash_version` and `signing_key_id` — fields the stored
  `current_hash` is computed over. An export that promises offline
  verifiability could not actually be re-hashed and checked outside the
  application. Each row is now built by `AuditLogger.serialize_row` (the same
  method retention archival and off-host shipping already use), with
  `username` merged in and the session id still fingerprinted rather than
  exported raw — read `security_monitoring.py:628-648` directly; the new
  `_export_entry` helper is the only place `log.session_id` is touched, and it
  still routes through `_fingerprint_session_id`.
- **SEC7-5 (LOW)** — `ErrorLogCreate.event_id` allowed up to 100 characters
  into a `String(36)` column (first DB insert on an over-length value, not a
  422), and the IP-exception/country-rule free-text fields
  (`reason`, `description`, `approval_notes`, `rejection_reason`,
  `revoke_reason`) had no `max_length` at all against their `TEXT` columns.
  `event_id` is now capped at 36; the free-text fields are capped at
  `TEXT_COLUMN_MAX_CHARS = 16383` (TEXT's 65,535-byte limit measured in
  4-byte characters, so nothing the column could legitimately hold is
  rejected). Confirmed against the model columns directly: `ErrorLog.event_id`
  is `String(36)`, and the IP-security free-text columns are `Text`.
- **SEC7-F3 backend half** — `IPExceptionResponse` gained a computed
  `effective_status` field: `approval_status` as it stands right now rather
  than as the daily sweep last wrote it, applying the same "approved while
  `valid_until > now`, else expired" rule `_live_or_pending()` already applies
  in SQL (`ip_security_service.py`). Before this, a lapsed-but-not-yet-swept
  approval still read `APPROVED` with Revoke offered on both the admin and
  member screens — contradicting the enforcement decision, which already
  treats it as expired. `valid_until` is non-optional on the model/schema, so
  the computed property's naive-datetime guard is defensive rather than
  load-bearing; verified by reading the field definition.
- **Frontend fixes (SEC7-F1/F2/F3/F4/F5)**, each read in full: (F1) My IP
  Exceptions now keeps a failed load visible with a retry instead of toasting
  and clearing the error, which previously read as "you have no exceptions"
  to a member who actually had an approved one; its loads are sequenced so a
  stale response can't overwrite a newer one. (F2) `useIPSecurityStore` is
  now reset from `authStore` at both sign-out and sign-in
  (`claimDeviceForMember`/the sign-out action), closing a shared-terminal leak
  where the next member on a station computer saw the previous member's own
  IP exceptions, reasons and rejection notes — the same boundary the
  scheduling store's reset already uses, extended here. (F3 frontend half)
  `IPExceptionTable` now reads `exc.effectiveStatus || exc.approvalStatus`
  (`||`, correctly — an absent/blank field falls back to the stored value
  rather than reading as a falsy status string) for the badge, the Revoke
  button's gate, and a new expiry/expired caption. (F4) the Security Alerts
  tiles show a dash rather than `0` until counts have loaded or after a
  reload fails, so a failed count fetch no longer reads as "zero alerts."
  (F5) the Audit Log's load error now has `role="alert"` with a Try again
  button. None of the five touches an auth dependency, a permission string, an
  org filter, or introduces `window.confirm`/`alert`/`prompt` or
  `dangerouslySetInnerHTML` — confirmed by reading each diff hunk directly.
- **Flagged, not re-derived here** — `SEC7-6` (MED: the daily IP-exception
  expiry sweep's audit write uses `performed_by="system"` against a `NOT
NULL` FK to `users.id`, so it raises `IntegrityError 1452` and the sweep has
  never successfully expired a row; access is unaffected since enforcement
  reads `valid_until` directly and the screens now show `effective_status`)
  and `SEC7-7` (LOW: approval does not check the member is current, and
  nothing revokes an exception when a member leaves, so a departed member's
  address keeps its allowlist pass — past the country block only, sign-in
  still required — for up to 90 days) are both correctly recorded in
  `docs/KNOWN_LIMITATIONS.md` under "Security, Audit & IP — Decisions From
  App Review B23 Pass 7 (2026-12-01)", confirmed by direct read; no action
  needed from this pass.

**No other commit touches any of the nine backend scope files, `ip_security.py`'s
schema module, or the three frontend surfaces since pass 16** — confirmed by
`git log --oneline bf6ed7211..HEAD -- <each file>` returning only the one
commit above (plus its own two-commit frontend sub-history,
`90ec0fe3e`/`c8891449a`, already folded into the same PR before merge).

### Route inventory — re-enumerated by AST, 37 routes, unchanged from pass 16

Walked every `@router.<method>(` decorator in the four endpoint files with a
standalone AST script (not grep, not trusted from the diff): 16
(`security_monitoring.py`) + 12 (`ip_security.py`) + 3 (`audit_logs.py`) + 6
(`error_logs.py`) = **37**, identical to pass 15/16. Every one of the 37
carries a `Depends(...)`-bearing parameter default (also AST-walked, not
spot-checked) — none bare. Permission strings extracted from each
`Depends(require_permission(...))`/`Depends(require_all_permissions(...))`
call match pass 4's/15's/16's documented set exactly:
`audit.view`/`audit.export`/`audit.manage` and
`security.manage`/`settings.manage` OR-gates; the two intentionally
self-scoped routes (`POST /ip-security/exceptions`, `GET
/ip-security/exceptions/me`) still carry only `get_current_user`, by design,
unchanged.

### Re-verified — both open items unchanged

- **SEC2-28-6** (LOW, flagged — TOCTOU race in the IP-exception
  duplicate-request check) — still open. Re-read `request_ip_exception`
  (`ip_security_service.py:120-131`): the existing-row check is still
  `select(IPException.id)....where(_live_or_pending()).limit(1)` immediately
  followed by an `INSERT`, no `.with_for_update()`, no DB-level unique
  constraint. SEC7-3 and SEC7-F3 changed `is not None`/`effective_status`
  semantics elsewhere in this file's orbit, not this check or its locking.
  Not a security bypass; left as an admin-UX nicety per the standing
  decision.
- **Dead detector code** (pass 3, flagged) — `analyze_request`,
  `_check_rate_limit`, `_check_injection_patterns` in
  `app/services/security_monitoring.py` still have zero production callers
  outside their own file (re-grepped `backend/app`, excluding
  `__pycache__`; only self-references and the module's own tests match).

All previously FIXED/RESOLVED items (SEC-1 through SEC-9, SEC2-28-1 through
SEC2-28-11, pass 11's IP-exception approval locking, pass 16's
`list_monitored_exports` org-scoped join and the two `SecurityAlert`
serialization fixes) are unchanged — their mechanisms sit in files either
untouched since pass 16 or touched only by the SEC7 fixes read above, none of
which reverts or narrows any of them.

### CLAUDE.md invariants re-verified directly (per this pass's task brief)

- **Attack Protection's four-layer table** — unchanged. `check_rate_limit`
  (`app/core/rate_limiting.py`, not in this feature's own scope but read to
  confirm it still exists and is still called from `auth.py`'s login route),
  account lockout (`auth_service.py`), the suspicious-IP throttle
  (`app/core/suspicious_ip.py`, in scope via `security_middleware.py`'s
  IP-enforcement path), breached-password check and CAPTCHA are all present
  with their documented fail-open/fail-closed postures; none of this pass's
  file changes touch any of the four.
- **`suspicious_ip.py`'s two invariants** — both hold, read directly:
  (1) `clear_auth_failures(ip)` (`suspicious_ip.py:199-215`) deletes only the
  failure-counter key (`_FAIL_KEY`), never the block key (`_BLOCK_KEY`) — its
  own docstring states "Deliberately does **not** clear an active block" —
  and it is called from `auth.py` only after full authentication succeeds:
  line 1060 on a normal login's success path and line 1423 inside
  `mfa_login`, after the second factor is verified, never after a bare
  correct-password check. (2) `auth_service.py:443-448`'s own comment
  confirms the same invariant on the account-lockout counter it manages
  separately: "a correct password is not full authentication... `mfa_login`
  clears the counter once the second factor succeeds."

### Checklist dimensions re-checked directly against current code

1. **Auth coverage** — all 37 routes carry a `Depends(...)`-bearing auth
   dependency (AST-walked above); none bare.
2. **Authorization & role fit** — permission strings unchanged; SEC7-5's new
   `max_length` bounds and SEC7-3's `ge=1` are input-validation tightenings,
   not authorization changes.
3. **Tenant isolation** — no scope file in this pass's delta touches an
   org-filter clause; `get_all_exceptions`/`get_blocked_attempts`/
   `list_monitored_exports` are outside this commit's diff and remain as
   pass 16 documented them.
4. **Injection & untrusted output** — `audit_logs.py`/`ip_security.py`
   endpoint files are byte-identical to pass 16; `like_pattern()`/
   `escape=LIKE_ESCAPE_CHAR` and `safe_error_detail()` untouched.
5. **Data exposure** — SEC7-4 is itself a data-exposure-adjacent fix (closes
   a durability gap in what the export carries, without adding or removing
   any field — `username` and the fingerprinted session id are the only two
   fields merged on top of `serialize_row`'s own output, both already
   present before this fix). `/security/`, `/audit-logs/`, `/ip-security/`
   remain in `UNCACHEABLE_PREFIXES` (unchanged file, re-confirmed by direct
   read).
6. **Abuse resistance** — SEC7-1's cache-correctness fix is itself an abuse-
   resistance improvement (a country block now actually blocks already-seen
   addresses rather than grandfathering them in); SEC-1's tracking-dict caps
   untouched.
7. **Schema & migration integrity** — no migration in this pass; SEC7-6 is
   explicitly flagged as needing one (`performed_by` nullable) and is
   correctly left undone pending that decision. `validate_migrations.py
--strict` passes clean at a single head.

### No new findings this pass

**0 fixed (in this rotation's own scope), 0 new findings.** Every real change
since pass 16 was already fixed and shipped by the app-review track (B23 pass 7) before this pass read the files; this pass's contribution is independently
verifying each of the ten fixes and two flags against current code, the
route/permission inventory, and the CLAUDE.md invariants named in this pass's
task brief, rather than re-deriving any of them. SEC2-28-6 and the
dead-detector-code note remain open, unchanged, still awaiting their
respective owner/product decision. No `KNOWN_LIMITATIONS.md` change needed —
SEC7-6/SEC7-7 are already recorded there by the app-review track.

### Completion gate (Pass 17)

| Check                                                                                                                                                                                                                  | Result                                                        |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (`flake8==7.4.1`, via `python3.13 -m flake8`)                                                                                                                                            | clean                                                         |
| `black --check app/ tests/ alembic/` (`black==26.10.1`, via `python3.13 -m black`)                                                                                                                                     | clean, 3678 files unchanged                                   |
| `isort --check-only app/ tests/ alembic/` (`isort==9.0.2`)                                                                                                                                                             | clean                                                         |
| `python3.13 scripts/validate_migrations.py --strict`                                                                                                                                                                   | PASSED — 857 revisions, single head `f4a8c2e6b9d1`            |
| `python3.13 scripts/generate_schema_docs.py --check`                                                                                                                                                                   | up to date                                                    |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                                                                                                                                                      | 348 routes, 0 errors/warnings                                 |
| `python3 scripts/check_endpoint_permissions.py --strict` (repo root)                                                                                                                                                   | 2,397 documented handlers, 0 errors/warnings                  |
| Scoped backend pytest (`-k "security_monitoring or ip_security or ip_exception or audit_log or error_log or geoip or audit_ship or security_middleware or export_endpoint or security_audit_pass7"`)                   | 324 passed, 1 pre-existing environment-only skip (`py_vapid`) |
| `npm run typecheck`                                                                                                                                                                                                    | 0 errors                                                      |
| `npm run lint`                                                                                                                                                                                                         | 0 errors/warnings (`eslint-heap.mjs --max-warnings 10`)       |
| `npx vitest run src/modules/ip-security src/pages/AuditLogPage.test.tsx src/pages/AuditLogPage.w50.test.tsx src/pages/ErrorMonitoringPage.test.tsx src/pages/SecurityAlertsPage.test.tsx src/stores/authStore.test.ts` | 159 passed (10 files)                                         |

Next in rotation: Feature 29 (Reports & analytics — `reports.py`,
`analytics.py`, `platform_analytics.py`, `dashboard.py`, `labels.py`).

---

## Pass 18 (2026-12-07) — watchdog pickup, true zero-delta in this feature's own files, one cross-rotation cross-reference (not duplicated), 0 new findings

Step 0: `gh api repos/thegspiro/the-logbook/pulls -X GET -f state=open` returned
zero results with a head branch starting `claude/security-review-` (18 other
open PRs, none in this rotation). Confirmed Feature 28 (Security, audit & IP)
is still the first `⬜` row in `PROGRESS.md`'s rotation table, read fresh
against a freshly-fetched `origin/main` (head `4dfe82989`, carrying PR #4987's
merge — the last merge before this pass started, unrelated to this feature).
The prior pass's own PR (#4906, pass 17) had already merged; its "Next
feature" line and `PROGRESS.md`'s Open PR row both correctly named 28 next.

**Diff since pass 17's merge (`4dcf321e3`) — all nine backend scope files
re-diffed directly, not trusted from the commit list:**
`git log 4dcf321e3..HEAD -- <all 9 backend files + core/security_middleware.py's
IP-enforcement path + the 3 frontend surfaces>` returns exactly one commit
touching anything in this list: `288a7476a` ("compare secrets as bytes so
non-ASCII input is refused, not a 500"), a cross-cutting hardening (also
noted in the Integrations pass 18 doc, re-verified here for this feature's own
call sites rather than trusted from that doc). It adds
`app/utils/constant_time.text_equals` (UTF-8-byte `hmac.compare_digest`,
`surrogatepass` so a lone surrogate doesn't raise on encode) and routes 4 call
sites in `core/audit.py` through it: both branches of `_check_keyed_row`'s
hash compare (current-key and legacy-key fallback) and both branches of
`_is_archived_boundary`'s attestation compare (current-key and legacy-key).
Read the full diff directly — `hmac.compare_digest` itself raised `TypeError`
on a `str` holding a non-ASCII byte, which a tampered/corrupted `current_hash`
or `archive_attestation` column value could contain, turning a "tampered" 200
response into an unhandled 500; `text_equals` answers `False` instead, which
is the correct verdict for a mismatched hash regardless of why it mismatches.
Confirmed still constant-time (comparison happens inside `hmac.compare_digest`
on the encoded bytes, not before it) and confirmed it changes no ASCII-input
behavior: ran `tests/test_audit_hash_chain.py` and
`tests/test_audit_chain_sealing.py` (the two files exercising these exact
branches) — all pass. `security_middleware.py`'s own hit from this commit
(CSRF double-submit comparison) is outside this feature's own gate
(cross-cutting, Pitfall-adjacent, not an IP-enforcement or security-monitoring
code path) and was read only to confirm it didn't touch anything this doc
tracks — it didn't.

**No other line changed in any of the nine backend files, the IP-enforcement
path of `security_middleware.py`, or the three frontend surfaces
(`modules/ip-security/`, `AuditLogPage.tsx`, `ErrorMonitoringPage.tsx`,
`SecurityAlertsPage.tsx`) since pass 17.**

### Route inventory — re-enumerated by a fresh, standalone AST script, 37 routes, unchanged from pass 17

Walked every `@router.<method>(` decorator in the four endpoint files
independently (a new script, not pass 17's), extracting the path, handler
name and every `Depends(...)`-bearing default on the signature: 16
(`security_monitoring.py`) + 12 (`ip_security.py`) + 3 (`audit_logs.py`) + 6
(`error_logs.py`) = **37**, identical to pass 4 through 17. All 37 carry at
least one `Depends(...)` default; the permission strings extracted from each
`require_permission(...)` call match the documented set exactly
(`audit.view`/`audit.export`/`audit.manage`,
`security.manage`/`settings.manage`, the three-way
`security.manage`/`settings.manage`/`audit.view` OR-gate on the two
blocked-attempts/exception-audit-log routes). The two intentionally
self-scoped routes (`POST /ip-security/exceptions`,
`GET /ip-security/exceptions/me`) still carry only `get_current_user`.
Re-confirmed the seven `require_stepup`-bearing routes from pass 9
(`rehash`, `export_audit_logs`, `approve_exception`, `revoke_exception`,
`add_blocked_country`, `remove_blocked_country`, `export_errors`) are still
exactly those seven, with `require_stepup` still last in each signature
(matched against the `STEPUP_HANDLERS` registry pass 9 built).

### Re-verified directly against current code — all hold, nothing regressed

- **SEC2-28-1 through SEC2-28-4** (role-grant ceiling ordering, hash v4
  covering `event_category`/`severity`, `BlockedAccessAttempt` row written
  alongside the audit log, `add_blocked_country` update-in-place): intact,
  unchanged files.
- **SEC2-28-5** (✅ RESOLVED 2026-10-05, per-IP allowlist lookup): intact —
  `ip_has_active_allowlist_exception` (`ip_security_service.py:558-579`) is
  still the sole production caller shape, still keyed on the single address,
  still fails closed.
- **SEC2-28-6** (LOW, flagged, not fixed) — re-read
  `request_ip_exception` (`ip_security_service.py:68-` onward) line by line:
  the existing-exception check (lines 121-129) is still a plain
  `SELECT ... LIMIT 1` immediately followed by constructing and flushing a new
  `IPException` row, no `.with_for_update()`, no DB-level unique constraint on
  `(user_id, ip_address, status)`. Still an admin-UX nicety, not a security
  bypass (approval is still required); left open per the standing decision.
- **SEC2-28-7** (✅ RESOLVED 2026-10-05, one residual) and its residual
  (multi-org brute-force alerts with `organization_id=NULL`, no viewer): both
  unchanged — `_add_alert`'s org derivation and `get_recent_alerts`'s org
  filter are in `services/security_monitoring.py`, byte-identical to pass 17.
- **SEC2-28-9** (audit-ship watermark lock) and **SEC2-28-10** (✅ RESOLVED
  2026-10-12, chain-head seal): both intact — `_get_or_create_state`'s
  `.with_for_update()` and `seal_pending`'s `audit_chain_head` row lock both
  read directly, unchanged.
- **Dead detector code** (pass 3, flagged, LOW) — re-grepped
  `analyze_request`, `_check_rate_limit`, `_check_injection_patterns` across
  `backend/app` excluding tests and `__pycache__`: still zero production
  callers.
- **SEC7-6 (MED)/SEC7-7 (LOW)** (app-review B23 pass 7, correctly recorded in
  `KNOWN_LIMITATIONS.md`): both unchanged, no action needed from this pass —
  SEC7-6 needs a migration (`performed_by` nullable), SEC7-7 needs a product
  decision on exception lifecycle at member departure; neither is this
  rotation's to decide.

### New this pass — three real bugs found by a parallel rotation, confirmed present on `main`, not duplicated here

**What happened:** `docs/app-review/security-audit-ip.md` on `main` still
shows only Pass 7 (2026-12-01, 10 fixed, 2 flagged — SEC7-6/7-7 above). A Pass
8 (2026-12-05–06, "13 fixed, 1 flagged") exists, but **only on an open,
unmerged PR** — `#4982`, branch `ccr-ab43fd77-app-review-p8-b23` — confirmed
by `git merge-base --is-ancestor <pass-8 commits> HEAD` returning false for
every one of them. Three of Pass 8's thirteen fixes are squarely in this
feature's own file scope and are genuine, verifiable, currently-present bugs
on `main` today:

- **SEC8-1 (HIGH)** — `AuditLogger.verify_integrity` (`core/audit.py:606-614`)
  returns `{"verified": True, ...}` the moment the walk finds zero sealed
  rows, **before** the tail-truncation check (now `_check_tail`, added by
  SEC2-28-10) ever runs for that branch. Confirmed by direct read: the
  `if not logs:` block returns immediately with no call into the tail-check
  path. **Failure scenario, reproduced by the Pass-8 branch's own test**
  (`test_deleting_the_whole_chain_is_reported_as_truncation`,
  `tests/test_security_audit_pass8_integration.py` on that branch): seal two
  rows, create a checkpoint vouching for both, then delete every `audit_logs`
  row. `verify_integrity()` on the now-empty table still reports `verified:
True` — the single largest truncation the checkpoint mechanism exists to
  catch (the entire chain erased under an attesting checkpoint) is the one
  case this code path cannot detect. This is a real gap in the tamper-evidence
  guarantee SEC2-28-10 built: an attacker with direct DB write access (insider,
  compromised DB credential — the same threat model SEC2-28-2 and the rest of
  the hash-chain work target) who deletes the whole table rather than editing
  a row leaves no alarm.
- **SEC8-2 (MEDIUM)** — `GET /audit-logs`'s `start_date`/`end_date` are typed
  `datetime` (`audit_logs.py:93-94`), confirmed unchanged by direct read, and
  compared to the UTC `timestamp` column as given (lines 115-118). A caller
  sending a bare date (`2026-12-04`, the form every other date-range filter in
  this codebase accepts) is parsed by Pydantic as UTC midnight: a department
  west of UTC loses its evening rows into the next calendar day, and
  `end_date=2026-12-04` excludes the whole named day rather than including it.
  No current frontend screen sends these two parameters (confirmed by grep —
  `AuditLogPage.tsx` filters by event type/category/severity/search/user only),
  so this is a dormant API-contract defect today, live the moment a screen or
  an API integration adds date filtering to this endpoint.
- **SEC8-3 (MEDIUM)** —
  `ip_has_active_allowlist_exception` (`ip_security_service.py:574`,
  re-read above for SEC2-28-5) compares `IPException.ip_address == ip_address`
  as a plain string. Confirmed unchanged. A dual-stack listener reports an
  IPv4 peer as `::ffff:a.b.c.d` (RFC 4291 §2.5.5.2); an exception approved for
  the plain IPv4 spelling therefore never matches that same peer when uvicorn
  reports it in mapped form (and the reverse: a request logged in mapped form
  never matches an exception recorded in plain IPv4). Direction matters for
  severity: the practical failure is **fail-closed, not fail-open** — a
  legitimately approved traveler is blocked anyway, not an unapproved one let
  through — so this is an availability/correctness bug in the SEC2-28-5
  feature, not a new access-control bypass.

**Disposition: OPEN for all three, intentionally not re-implemented here.**
Each has a drafted, tested fix already sitting on PR #4982 (read directly:
`8401e57f3` for SEC8-1 — moves the tail check into a shared `_check_tail`
static method and runs it on the empty-walk branch too, using the highest id
an archival checkpoint covers as the floor when there's no row left to
measure against; `e6d97c359` for SEC8-2 — retypes both params to `date`,
bounds them with `resolve_local_range_utc` in the department's reporting
timezone, half-open so the end day is included; `eec85ad75` for SEC8-3 — adds
`address_spellings()`, matching the address as given, its canonical form, and
for an IPv4/IPv4-mapped pair the other spelling, never widening to a range).
All three read correct on inspection and are backed by tests in
`test_security_audit_pass8_integration.py` on that branch. Re-implementing the
identical fix here, independently, would risk a conflicting edit to the same
lines when PR #4982 merges, for no benefit over letting that already-tested
work land — the same reasoning this doc's own prior passes have applied in
the other direction (re-verifying rather than redoing an app-review fix once
merged, e.g. pass 16/17's SEC7 fixes). Verified these are the **only** three
of Pass 8's thirteen fixes that touch this feature's own file list — the
other ten are frontend load-race/pagination-caption/a11y fixes to
`ErrorMonitoringPage.tsx`/`SecurityAlertsPage.tsx` (SEC8-F5 through F10,
confirmed by `git show --stat` on each of `997a5664b`/`f0c699c2a`) which
**are** in this feature's frontend scope but are UX/data-correctness, not
security-boundary, defects (loading-state races, a capped-list caption, a
missing `role="alert"`) — not re-derived or duplicated here either, same
reasoning. No `KNOWN_LIMITATIONS.md` change: these are drafted bug fixes
in flight on another rotation's open PR, not owner-decision items.

### Checklist dimensions re-checked directly against current code

1. **Auth coverage** — all 37 routes carry a `Depends(...)`-bearing auth
   dependency (AST-walked above, independently of pass 17's own script); none
   bare.
2. **Authorization & role fit** — permission strings unchanged from pass 17;
   no OR-gate includes a broadly-seeded grant.
3. **Tenant isolation** — re-read `get_all_exceptions` (org-filtered on both
   the list and count query), `get_exception_audit_log` (`ensure_found`
   pre-check resolves the exception in-org before the join), and
   `get_blocked_attempts` (intentionally org-agnostic — pre-auth edge data, by
   design, unchanged) directly; no regression.
4. **Injection & untrusted output** — `audit_logs.py`'s search filter still
   routes through `like_pattern()`/`escape=LIKE_ESCAPE_CHAR`
   (`audit_logs.py:122-126`); neither export endpoint in this feature
   (`export_audit_logs`, `export_errors`) returns CSV — both are bounded JSON
   (1-10,000 and capped-1,000 rows respectively), so `SafeCsvWriter` does not
   apply here. The one new cross-feature touch to this feature's own registry
   since pass 17 — the Short Links module (`96395c8df`, out of this feature's
   file scope) added `/api/v1/links/{link_id}/clicks/export` to
   `security_middleware.py`'s `EXPORT_ENDPOINT_TEMPLATES` — was checked
   directly: `short_link_service.py::export_clicks_csv` does use
   `SafeCsvWriter` correctly, and
   `test_security_middleware.py::TestExportEndpointsCoverage` (which pins the
   templates against the live route table) still passes, so the new template
   entry is matched and exercised rather than dead.
5. **Data exposure** — `/security/`, `/audit-logs`, `/ip-security/`, `/errors`
   all still present in `frontend/src/utils/apiCache.ts`'s
   `UNCACHEABLE_PREFIXES` (confirmed by direct read, unchanged lines).
6. **Abuse resistance** — SEC-1's tracking-dict caps untouched; both exports
   remain bounded (dimension 4); `POST /errors/log`'s per-user Redis rate
   limit and documented Redis-down fail-open posture unchanged (file
   byte-identical to pass 17).
7. **Schema & migration integrity** — no migration touches this feature's
   tables this pass. `validate_migrations.py --strict`: 869 revisions, single
   head `d3cdca675759` (the migration advancing the count from pass 17's 857
   is `20261206_1601_d3cdca675759_hash_session_tokens.py`, unrelated to this
   feature — session-token hashing, outside this doc's scope).

### No code change this pass

**0 fixed, 0 new findings of this rotation's own.** Every file this feature
owns is byte-identical to pass 17 except the cross-cutting, already-verified
`text_equals` hardening. The three real, currently-present bugs found this
pass (SEC8-1/2/3) were found by a different, concurrent rotation
(app-review B23 pass 8) whose fixes are drafted, tested and sitting on an open
PR (#4982) — cross-referenced and independently re-confirmed present on
`main` rather than re-derived from scratch, and deliberately not
re-implemented to avoid a duplicate, conflicting edit. SEC2-28-6 and the
dead-detector-code note remain open, unchanged, still awaiting their
respective owner/product decision; SEC7-6/7-7 remain correctly recorded in
`KNOWN_LIMITATIONS.md`, no change needed.

### Completion gate (Pass 18)

| Check                                                                                                                                                                                                           | Result                                                                                          |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                                                                                                                                                                                   | clean                                                                                           |
| `black --check app/ tests/ alembic/`                                                                                                                                                                            | clean, 3749 files unchanged                                                                     |
| `isort --check-only app/ tests/ alembic/` (`isort==9.0.2`)                                                                                                                                                      | clean                                                                                           |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                                                               | PASSED — 869 revisions, single head `d3cdca675759`                                              |
| `python3 scripts/generate_schema_docs.py --check`                                                                                                                                                               | up to date                                                                                      |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                                                                                                                                               | 351 routes, 0 errors/warnings                                                                   |
| `python3 scripts/check_endpoint_permissions.py --strict` (repo root)                                                                                                                                            | 2,417 documented handlers, 0 errors/warnings                                                    |
| Scoped backend pytest (`-k "security_monitoring or ip_security or ip_exception or audit_log or error_log or geoip or audit_ship or security_middleware or export_endpoint or security_audit or suspicious_ip"`) | 334 passed, 1 pre-existing environment-only skip (`py_vapid`)                                   |
| `npm run typecheck`                                                                                                                                                                                             | 0 errors                                                                                        |
| `npm run lint`                                                                                                                                                                                                  | 0 errors, 5 pre-existing warnings in an unrelated scheduling test file (within max-warnings-10) |
| `npx vitest run src/modules/ip-security src/pages/AuditLogPage.test.tsx src/pages/ErrorMonitoringPage.test.tsx src/pages/SecurityAlertsPage.test.tsx`                                                           | 90 passed (8 files)                                                                             |

No backend or frontend source file needed a change this pass — the one file
this review touched is this findings doc itself.

Next in rotation: Feature 29 (Reports & analytics — `reports.py`,
`analytics.py`, `platform_analytics.py`, `dashboard.py`, `labels.py`).

## Pass 19 (2026-12-16) — watchdog pickup; all three pass-18 OPEN findings (SEC8-1/2/3) confirmed resolved elsewhere, a 38th route reviewed, 0 new findings

**Step 0:** `gh api repos/thegspiro/the-logbook/pulls -f state=open -f per_page=100`
returned zero `claude/security-review-` heads (7 other open PRs, none in this
rotation). `PROGRESS.md`'s own Log had an entry for 2026-12-16 already
(Integrations, pass 19, PR #5346), confirmed merged
(`gh api .../pulls/5346` → `merged: true`, commit `5b74fab67`). Feature 28
(Security, audit & IP) was the first `⬜` row on a freshly fetched
`origin/main` (`ab6290081`), matching both that log entry's "Next feature"
line and the Open PR row. The dedicated `/loop 30m /security-review` session
(`session_011T1ZyyLrD5HagusgK9uDw2`) was unreachable (`ListAgents`, "No
reachable agents"); this is a scheduled watchdog check-in on that session,
picking the rotation up per this file's standing precedent (pass 10 onward).

**This session's clone was shallow, and the shallow boundary sat inside the
range being diffed.** `git merge-base --is-ancestor 435f8e63b origin/main`
(pass 18's merge commit) returned false, and `git show` on two commits in
range rendered their changed files as wholesale "new file" additions —
artifacts of git treating the shallow boundary's commits as parentless
grafts, not real history. `git fetch origin main --deepen=2000` resolved it;
re-run, the same ancestry check returned true and the same commits showed
their real, incremental diffs. Noted because a shallow clone's commit-level
`git show`/`git log <range> -- path` can misreport near its boundary even
though tree-level `git diff A B -- path` (used throughout the rest of this
pass) does not depend on ancestry and was reliable throughout, including
before the deepen.

### Diff since pass 18's merge (`435f8e63b`, PR #5046) — all backend scope

files, `security_middleware.py`'s IP/export paths, `core/logging.py`'s
unlogged-path helper, and the three frontend surfaces plus the ip-security
module re-diffed directly against current `origin/main` (`ab6290081`)

17 files, +1220/-299. Every change traces to one of four sources, each
re-verified directly against current code rather than trusted from a commit
message:

1. **Two owner-ruled clearance-leak fixes** (`0a53959d6`, `10dec12f9`,
   2026-12-14) — a member's self-recorded completion no longer clears them
   for a gated shift seat; only `scheduling.manage`/`medical_screening.view`
   may seat another member in one under block; and the clearance-override
   audit event (`shift_seat_clearance_override`, now
   `MEDICAL_AUDIT_EVENT_TYPES`) is filtered out of `GET /audit-logs`,
   `/audit-logs/stats`, `/audit-logs/{id}` **and** (the second commit, "Codex
   found a second reader") `GET /security/audit-log/entries`, for any reader
   without `medical_screening.view`. The filter is now the single public
   `audit_rows_visible_to()` in `audit_logs.py`, imported by
   `security_monitoring.py` rather than duplicated. Read both diffs in full;
   the residual (exports still carry the row, because a chain with rows
   removed no longer verifies offline) was already correctly recorded in
   `KNOWN_LIMITATIONS.md` under "Scheduling — Seats That Need Medical
   Clearance" before this pass and needed no change.
2. **A transaction-staging correctness fix** (`0ef0c7e5a`, PR #5196's rule)
   — `AuditLogger`'s `_SEAL_REQUESTED` flag moved from a bare
   `session.info` dict entry to `transaction_staging.stage/committed/forget`,
   because SQLAlchemy's `after_commit` fires on a savepoint release too, and
   the audit write happens inside one. Before: the sealer could be asked to
   seal rows before the outermost transaction (and thus the rows) was
   visible to another session, or asked to seal rows an outer rollback then
   discarded. Read in full; re-ran `tests/test_audit_hash_chain.py` and
   `tests/test_audit_chain_sealing.py` directly — both pass unaffected, since
   neither test spans a savepoint.
3. **All three of pass 18's OPEN findings (SEC8-1, SEC8-2, SEC8-3), confirmed
   now RESOLVED** — PR #4982 (the app-review branch pass 18 found these
   drafted on) merged 2026-12-08, before this pass started:
   - **SEC8-1 (HIGH, ✅ RESOLVED)** — `verify_integrity`'s `if not logs:`
     branch (`core/audit.py:614-630`) now calls `_check_tail` before
     returning whenever `end_id is None`, closing the "delete the whole
     table under an attesting checkpoint and verification still reports
     `verified: True`" gap. Read the full branch directly, including the
     comment explaining the `None`-vs-falsy distinction for a `0` bound.
   - **SEC8-2 (MEDIUM, ✅ RESOLVED)** — `GET /audit-logs`'s `start_date`/
     `end_date` are now `str | None` (`audit_logs.py:143-158`), parsed by
     `_parse_bound` into either a bare `date` (read as the department's whole
     calendar day via `resolve_reporting_timezone` + `local_range_utc`,
     half-open so the end day is included) or a timezone-aware `datetime`
     instant. Read the full parsing path and `list_audit_logs`'s use of it
     directly; the half-open bound (`< day_end`, not `<=`) is the detail that
     makes the end day inclusive rather than off-by-one.
   - **SEC8-3 (MEDIUM, ✅ RESOLVED)** — `ip_security_service.py` gained
     `host_identity()`, reducing an IPv4-mapped IPv6 address
     (`::ffff:a.b.c.d`) to the IPv4 host it names before comparing. Both
     call sites pass 18 flagged — `ip_has_active_allowlist_exception` and
     `request_ip_exception`'s existing-exception check — now compare by
     `host_identity()` rather than exact string, fetching the candidate rows
     and comparing in Python since the stored spelling predates this fix and
     no finite SQL `IN` list covers every spelling. Confirmed
     `ip_has_active_allowlist_exception`'s owner-accepted cross-org scope
     (INT2-28, re-read in its current docstring) is otherwise unchanged —
     this diff changed only the matching rule, not who the exception applies
     to.

   None of these three fixes is an edit belonging to this rotation; they are
   re-confirmed present and correct, per this doc's standing practice of not
   re-implementing a fix another rotation already drafted, tested and
   landed (pass 16's and 17's handling of SEC7's fixes, the same way).

4. **Everything else is UX/plumbing, re-read and none security-boundary:**
   - `security_middleware.py` — dead `SecurityAuditLogger` class removed
     (unused since at least pass 3's dead-detector-code finding on
     `analyze_request`, a different piece of dead code, still separately
     open below); `check_rate_limit` gained `across_addresses: bool`, an
     opt-in that keys the bucket on the account alone (`*#{account}`)
     instead of per-IP, for an action one signed-in member could trigger
     from several networks — sign-in itself is unchanged, still per-address;
     `EXPORT_ENDPOINT_TEMPLATES` gained six entries for other features' new
     export routes (meetings waiver report, reports-to-Sheets, the new
     `/audit-log/export/file` below, training waivers report) — confirmed
     each resolves against a real, currently-registered route and that
     `test_security_middleware.py::TestExportEndpointsCoverage` (which pins
     the templates against the live route table) is still in this pass's
     scoped test run and passes.
   - `core/logging.py` — `is_unlogged_path` gained a sibling
     `is_unlogged_access_path` that also matches the ballot-submission routes
     (`/api/v1/elections/{id}/(ballot|vote|vote/bulk|proxy-vote)`). Read the
     regex and its call site in `IPLoggingMiddleware.__call__` directly: a
     ballot submission is no longer IP/geo-logged, for the same reason the
     suggestion-box routes already weren't — voter anonymity — while still
     reporting errors (unlike the suggestion-box routes, which are silent on
     failure too). Deliberate, scoped to two route families, not a general
     logging gap.
   - Five frontend files (`SecurityAlertsPage.tsx`, `AuditLogPage.tsx`,
     `ErrorMonitoringPage.tsx`, `IPSecurityAdminPage.tsx`,
     `BlockedCountriesTable.tsx`, `IPExceptionRequestForm.tsx`) — request-id
     sequencing so a slower, earlier load can't overwrite a later filter's
     result (the same shape as Pitfall #28's test-mock version, applied to
     fetches); a capped alert/pending list now says when it is short of the
     real count; an Export button on `AuditLogPage` gated client-side on
     `audit.export` (the endpoint's own `require_permission` is the actual
     control, confirmed unchanged); a no-actor audit row now distinguishes
     "no matching account" (a failed sign-in attempt, `event_category ==
'authentication'`) from "system"; shared `btn-*`/`form-*` utility
     classes replacing hand-rolled ones (Pitfall #17). All UX/correctness,
     none touching an auth, tenant-scoping or data-exposure boundary.

### Route inventory — re-enumerated by a fresh, standalone AST script (not

pass 18's), 38 routes, +1 from pass 18 — every route carries `Depends(...)`

17 (`security_monitoring.py`, +1 from pass 18's 16) + 12 (`ip_security.py`,
unchanged) + 3 (`audit_logs.py`, unchanged) + 6 (`error_logs.py`, unchanged)
= **38**. The one new route,
`GET /audit-log/export/file` (`security_monitoring.py:823`), gates on
`require_permission("audit.export")` + `require_stepup`, same as its sibling
`GET /audit-log/export`. Read in full:

- **Org-scoped** — every query filters `AuditLog.organization_id == org_id`,
  including the `chain_seq` bound query.
- **Tamper-evidence correct** — bounds the export to rows sealed
  (`chain_seq <= sealed_through`, `sealed_through` read fresh per request)
  rather than cut by id, because ids can commit out of order while the
  sealer chains in commit order; an id cut could keep a row and drop the
  predecessor its hash names.
- **Audited before streaming** — `log_audit_event` + `db.commit()` happen
  before the `StreamingResponse` is returned, so a client that abandons the
  download mid-stream does not roll back the record that it happened.
- **Bounded by concurrency, not row count** — one export per organization at
  a time (a Redis-backed claim with a same-process fallback dict), renewed
  on a timer and released however the response ends, including the
  ASGI-cancellation path (`asyncio.shield`); deliberately uncapped on rows
  (unlike its 10,000-row sibling) because it streams in batches
  (`iter_row_batches`) rather than materializing the result, and a second
  concurrent export is refused (429) rather than queued. This is dimension 6
  (abuse resistance) satisfied by a different, documented mechanism than the
  row cap the checklist names — noted here rather than flagged, since the
  mechanism is named and verifiable.
- **No raw secret in the body** — `_export_entry` (shared with the sibling
  export) replaces `session_id` with its fingerprint; neither field is in
  the row hash.

Every other route's permission string, OR-gate membership and self-scoping
is unchanged from pass 18's enumeration (re-confirmed by direct AST walk
rather than diffed): `audit.view`/`audit.export`/`audit.manage`; the
`security.manage`/`settings.manage` pair; the three-way
`security.manage`/`settings.manage`/`audit.view` OR-gate on
`GET /ip-security/exceptions/{id}/audit-log` and `GET
/ip-security/blocked-attempts`; `POST /ip-security/exceptions`,
`GET /ip-security/exceptions/me`, `GET /errors/codes` and `POST /errors/log`
still self-scoped on `get_current_user` alone, no broader grant. No OR-gate
includes a baseline/`firefighter` permission.

### Re-verified directly against current code — all hold, nothing regressed

- **SEC2-28-1 through SEC2-28-4, SEC2-28-5, SEC2-28-7, SEC2-28-9, SEC2-28-10**
  — unchanged files for all eight; re-confirmed present by direct read
  (role-grant ceiling ordering, hash v4 fields, `BlockedAccessAttempt`
  pairing, `add_blocked_country` update-in-place, the per-IP allowlist
  lookup, the multi-org alert residual, the audit-ship watermark lock, the
  chain-head seal).
- **SEC2-28-6 (LOW, flagged, still OPEN)** — `request_ip_exception`'s
  existing-exception check (now comparing by `host_identity()`, see above)
  is still a plain `SELECT` with no `.with_for_update()` and no DB-level
  unique constraint on `(user_id, host identity, status)`. Still an admin-UX
  nicety (a duplicate pending request, not a bypass — approval is still
  required), left open per the standing decision; the SEC8-3 fix changed how
  the rows are matched, not whether the race exists.
- **Dead detector code** (pass 3, flagged, LOW) — re-grepped
  `analyze_request`'s own callers (not `_check_rate_limit`'s or
  `_check_injection_patterns`'s, which `analyze_request` itself calls
  internally and which therefore always show a hit): zero production
  callers of `analyze_request`, unchanged.
- **SEC7-6 (MED)/SEC7-7 (LOW)** — unchanged, correctly recorded in
  `KNOWN_LIMITATIONS.md`, not this rotation's to decide.
- **The medical-audit-export residual** (item 1 above's own open half) was
  already correctly recorded in `KNOWN_LIMITATIONS.md` under "Scheduling —
  Seats That Need Medical Clearance (Owner Decisions, 2026-12-14)" before
  this pass started; no change needed.

No migration touches this feature's tables since pass 18 (checked by
`git log 435f8e63b..origin/main -- backend/alembic/versions/` and reading
every one of the 137 unrelated migration filenames in that range — none
reference `audit_log`, `ip_exception`, `country_block`,
`blocked_access`, `security_alert` or `error_log`).

### Checklist dimensions re-checked directly against current code

1. **Auth coverage** — all 38 routes carry a `Depends(...)`-bearing
   dependency, the new one included.
2. **Authorization & role fit** — unchanged permission strings; no OR-gate
   widened.
3. **Tenant isolation** — the new export route org-scopes every query
   (above); every other route's org-scoping unchanged from pass 18.
4. **Injection & untrusted output** — `audit_logs.py`'s search filter still
   `like_pattern()`/`escape=LIKE_ESCAPE_CHAR`; neither export route returns
   CSV, so `SafeCsvWriter` does not apply to this feature.
5. **Data exposure** — `/security/`, `/audit-logs/`, `/ip-security/`,
   `/errors` all still in `UNCACHEABLE_PREFIXES`; the clearance-override
   filtering (item 1) is itself a data-exposure fix, now verified present.
6. **Abuse resistance** — the new export route's concurrency-claim bound,
   reviewed above; `across_addresses` is opt-in and does not relax the
   default per-IP bucket; both exports remain bounded (by row count or by
   concurrency).
7. **Schema & migration integrity** — no migration this pass;
   `validate_migrations.py --strict`: 915 revisions, single head.

### Completion gate (Pass 19)

| Check                                                                                                                                                                                                           | Result                                                        |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                                                                                                                                                                                   | clean                                                         |
| `black --check app/ tests/ alembic/`                                                                                                                                                                            | clean, 4027 files unchanged                                   |
| `isort --check-only app/ tests/ alembic/` (`isort==9.0.2`)                                                                                                                                                      | clean                                                         |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                                                               | PASSED — 915 revisions, single head `952e0f6eb47e`            |
| `python3 scripts/generate_schema_docs.py --check`                                                                                                                                                               | up to date                                                    |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                                                                                                                                               | 358 routes, 0 errors/warnings                                 |
| `python3 scripts/check_endpoint_permissions.py --strict` (repo root)                                                                                                                                            | 2,476 documented handlers, 0 errors/warnings                  |
| Scoped backend pytest (`-k "security_monitoring or ip_security or ip_exception or audit_log or error_log or geoip or audit_ship or security_middleware or export_endpoint or security_audit or suspicious_ip"`) | 386 passed, 1 pre-existing environment-only skip (`py_vapid`) |
| `npm run typecheck`                                                                                                                                                                                             | 0 errors                                                      |
| `npm run lint`                                                                                                                                                                                                  | 0 errors/warnings                                             |
| `npx vitest run src/modules/ip-security src/pages/AuditLogPage.test.tsx src/pages/ErrorMonitoringPage.test.tsx src/pages/SecurityAlertsPage.test.tsx`                                                           | 100 passed (10 files)                                         |

**0 fixed, 0 new findings of this rotation's own.** This pass's only real
work is verification: three previously-OPEN findings (SEC8-1/2/3) confirmed
resolved by another rotation's already-merged PR, one new route reviewed
end-to-end and found sound, and everything else in the diff traced to a
source outside this rotation and re-verified rather than re-derived.
SEC2-28-6 and the dead-detector-code note remain open; SEC7-6/7-7 and the
medical-audit-export residual remain correctly recorded in
`KNOWN_LIMITATIONS.md`, no change needed there either.

Next in rotation: Feature 29 (Reports & analytics — `reports.py`,
`analytics.py`, `platform_analytics.py`, `dashboard.py`, `labels.py`).
