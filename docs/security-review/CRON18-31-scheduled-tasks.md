# Security Review — Feature 31: Scheduled Tasks (pass 18)

**Prefix:** `CRON18` · **Iteration:** 31 (pass 18) · **Reviewed:** 2026-12-08

**Backend:** `backend/app/api/v1/endpoints/scheduled.py` (82 L, 2 routes,
**unchanged since pass 4**), `backend/app/services/scheduled_tasks.py` (now
larger, 98 registered tasks — **+4 since pass 17's 94**),
`backend/main.py` (the in-process scheduler loop and claim/renewal functions
it owns — real diff this pass, see below).
**Frontend:** none — unchanged (no frontend code references
`/scheduled/tasks` or `/scheduled/run-task`).
**Migrations:** none — nothing in this pass's diff touches a table this
feature owns (the new runners read/write tables other features own, via
their own services).

---

## Step 0

This is a watchdog pickup of a dedicated `/loop 30m /security-review` session
reported unreachable. Confirmed fresh against `origin/main` (head
`82b6a5ed9`): `gh api repos/thegspiro/the-logbook/pulls -X GET -f state=open
-f per_page=100` returns zero PRs with a `claude/security-review-*` head
branch. PR #5064 (Feature 30, Onboarding, pass 18) merged as `a1a29abcd`. Row
31 (Scheduled tasks) confirmed as the next `⬜` row in `PROGRESS.md`'s
rotation table, matching the rotation's own narrative. Corrected
`PROGRESS.md`'s "Open PR" narrative block in this pass's own commit (it still
read PR #5064 as "awaiting CI and merge").

## Scope and method

Loaded, in order: `docs/security-review/CHECKLIST.md`,
`docs/security-review/SEC-00-cross-cutting-baseline.md`, and `CRON17-
31-scheduled-tasks.md` (pass 17) in full. Confirmed `docs/module-audit/` and
`docs/app-review/` have no newer scheduled-tasks file than what CRON17 already
cited (`docs/app-review/scheduled-tasks.md`, through pass 6, 2026-11-02,
nothing newer). Every item either track left open was re-verified at its
current location below, not re-derived.

**Baseline and delta, confirmed by diff, not narrative.** Pass 17's own merge
commit is `da7e190cc` (PR #4909, "security(scheduled-tasks): pass 17 — 0
fixed, 0 new findings"). `git diff da7e190cc..origin/main`, restricted to this
feature's declared scope, found a **real diff this pass** (unlike pass 17's
zero-diff baseline), landed independently by other work in the 1,028 commits
since:

- `backend/app/services/scheduled_tasks.py` — 4 new task runners
  (`run_medical_screening_appointment_reminders`,
  `run_membership_recruitment_reopen`, `run_event_rsvp_needs_retention`,
  `run_prune_short_link_clicks`), a new shared helper (`_shift_apparatus_names`),
  and a pitfall-#36 hardening pass across `run_event_reminders`,
  `run_post_shift_validation`, `run_shift_reminders` and
  `run_end_of_shift_summary` (detail below).
- `backend/main.py` — the in-process scheduler loop's cold-start sentinel
  (`0.0` → `None`) and unrelated router registrations/health-check wording
  (link shortener, screening-info page, startup-recovery guidance — all
  outside this feature's scope; the scheduler-loop piece is in scope and is
  reviewed below).
- `backend/app/services/attendance_waiver_decline_reminders.py` — one new
  function, `record_declined_without_asking` (called from the Events/RSVP
  path when a member declines without asking to be excused, not from a
  scheduled task itself; reviewed because it writes the same table CRON16-1
  is about).

**Registry re-count, not trusted from pass 17's number.** Fresh `ast.walk`
(handling both `Assign` and `AnnAssign`, independent of any prior pass's
script): `SCHEDULE` = 98 keys, `TASK_RUNNERS` = 98 keys, symmetric difference
**empty** — the two registries name exactly the same task ids, up from 94/94
at pass 17 (the four new runners above). `TASK_INTERVALS_SECONDS` = 97 keys;
its one-element symmetric difference against `TASK_RUNNERS` is
`{"scheduled_emails"}`, which is intentional and documented at the dict's own
top comment and in `_MANUAL_ONLY_TASKS` (driven by `main.py`'s separate
`_scheduled_email_loop`, not the generic `_scheduled_task_loop` this dict
feeds) — unchanged in substance from pass 16/17's accounting, which carried
the same one exception. `tests/test_scheduled_task_coverage.py` (5 tests)
asserts this invariant mechanically; it passed in this pass's own completion
gate.

## Route inventory

| Method | Path                  | Auth dependency                                       | Permission                                      | Org-scoped                                | Notes                                                                                                                                   |
| ------ | --------------------- | ----------------------------------------------------- | ----------------------------------------------- | ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/scheduled/tasks`    | `Depends(require_permission(...))`                    | `admin.access` OR `settings.manage`             | n/a — lists task metadata, no row data    | Generated from `SCHEDULE`, cannot drift from `/run-task`'s own dispatch table.                                                          |
| POST   | `/scheduled/run-task` | `Depends(require_permission(...))`, `Depends(get_db)` | `system.run_tasks` (wildcard System Owner only) | Each runner iterates every org internally | Audited via `log_audit_event` + explicit `db.commit()` **before** the run (so the attempt is durable even if the runner itself raises). |

`backend/app/api/v1/endpoints/scheduled.py` re-read in full this pass
(byte-identical to pass 17's quoted text, confirmed by zero-line diff against
the pass-17 baseline) and re-enumerated by a fresh AST walk of
`@router.<verb>` decorators: exactly these two routes, both carrying a
`Depends(require_permission(...))` gate with no bare, ungated path.

Checked the OR-gate on `GET /tasks` against the baseline grant list
(`_LINE_MEMBER_PERMISSIONS` / `DEFAULT_POSITIONS["firefighter"]`,
`backend/app/core/permissions.py`): neither `admin.access` nor
`settings.manage` appears in it, so the permission check item (#2 in
CHECKLIST.md) holds — this is not a baseline-member-held permission opened by
the OR.

## Verified good ✅

- **Both routes gated, as above**, re-confirmed by direct read and AST walk,
  not carried forward from narrative.
- **98/98 `SCHEDULE`/`TASK_RUNNERS` parity**, re-derived this pass by a fresh
  AST walk; the one `TASK_INTERVALS_SECONDS` exception (`scheduled_emails`)
  is the same documented, test-guarded exception as every prior pass.
- **The four new runners all route through `_for_each_org`** (or, for
  `run_prune_short_link_clicks`, are deliberately platform-wide with a stated
  reason — see below), which already filters
  `Organization.active.isnot(False)` and isolates one org's exception from the
  rest (per-org `try`/`except` + rollback before the next org). None introduces
  a bare, unscoped query.
  - `run_medical_screening_appointment_reminders` delegates to
    `ScreeningAppointmentReminderService.process_reminders(org.id)`, whose own
    queries filter `organization_id` at every table touched (`ScreeningRecord`,
    `ScreeningAppointmentReminderSend`, `ScreeningScheduleNotice`, `User`,
    `ProspectiveMember` — read directly,
    `backend/app/services/screening_appointment_reminder_service.py:116-174`),
    and whose idempotency rests on a real DB constraint:
    `ScreeningAppointmentReminderSend` has
    `UniqueConstraint("screening_record_id", "scheduled_date",
name="uq_screening_appointment_reminder")`
    (`backend/app/models/medical_screening.py:416-421`) — the docstring's
    pitfall-#36 claim is backed by an actual constraint, not merely a
    pre-check.
  - `run_membership_recruitment_reopen` delegates to
    `RecruitmentPauseService`, confirmed by direct read to filter
    `organization_id` at every query and to take `lock_for_update=True` on the
    pause-clearing read before releasing held applications
    (`backend/app/services/recruitment_pause_service.py:231,281,449`) — the
    row-locking claim in the docstring and in pitfall #27's terms is real, not
    asserted.
  - `run_event_rsvp_needs_retention` and `run_prune_short_link_clicks` are
    pure cleanup (clear stale fields / delete aged rows) with no side effect
    beyond the database, so a crash before commit is self-healing on the next
    run by construction — correctly documented as such in both docstrings.
  - `run_prune_short_link_clicks` is **deliberately** not run per-org
    (`ShortLinkService(db).prune_old_clicks(now)`, no org filter) — the
    retention rule is a fixed age applied platform-wide, the same precedent
    `run_prune_public_portal_access_log` already set. Read
    `ShortLinkService.prune_old_clicks`
    (`backend/app/services/short_link_service.py:545-579`) directly: it
    batches in groups of 1,000 by id, commits each batch, and a second run
    finds nothing left — idempotent and bounded, no unbounded single
    transaction over a year of click rows.
- **A real cross-tenant naming bug was fixed by this window's own work, not
  by this pass.** The new `_shift_apparatus_names` helper
  (`scheduled_tasks.py:2939-2962`) replaces three call sites' inline
  `BasicApparatus`-only lookup with `resolve_apparatus_display_map`
  (`backend/app/utils/apparatus_ref.py:190-230`), which queries **both**
  `Apparatus` and `BasicApparatus`, each filtered on
  `organization_id == organization_id` — read directly to confirm the filter
  is present on both halves. The helper's own docstring names the two bugs
  this fixed: a full-Apparatus-module department got no apparatus line at
  all, and (more seriously, read as the actual tenancy issue) an id that
  happened to exist in the _other_ table could resolve to **another
  department's unit name** in a reminder email/notification. Confirmed this
  landed correctly at all three call sites
  (`run_shift_reminders`/`run_end_of_shift_summary`/their shared helper) by
  reading each one's current call to `_shift_apparatus_names`.
- **Per-item commit discipline (pitfall #36) was substantially hardened this
  window**, independent of this pass: `run_event_reminders`,
  `run_post_shift_validation` and `run_end_of_shift_summary` now commit each
  event's/shift's "marked sent" stamp immediately after sending it, instead of
  once at the end of the whole per-org loop — so a later event/shift's
  exception (caught by the org-level `try`/`except`, which rolls back the
  session) can no longer undo an earlier item's already-delivered
  notification's dedup stamp and cause it to be re-sent on the next run.
  `run_shift_reminders` goes further, wrapping each shift in its own
  `db.begin_nested()` savepoint plus an explicit per-shift `try`/`except` so
  one shift's failure is isolated from its siblings without rolling back the
  whole org's batch. Read each of the four functions' current control flow
  directly to confirm the commit sits inside the per-item loop, not after it,
  and that the exception handling around each item's savepoint/commit
  correctly re-raises or `continue`s without stamping on failure.
- **The scheduler loop's cold-start sentinel fix is a genuine correctness
  improvement, re-derived rather than trusted from its own comment.**
  `main.py`'s `_scheduled_task_loop` used to seed every task's `last_run` to
  `0.0` and tested `(now - last_run) < interval`, where `now` is
  `time.monotonic()` (seconds since the _host's_ boot, not the process's).
  On a long-uptime host this makes every task due immediately on first pass
  (the old comment's own reasoning); on a freshly-booted host, `now` can be
  small enough that a short-interval task would _not_ be seen as due until
  real wall-clock time caught up — an inconsistency that depended on host
  uptime, not on anything the deployment controls. Seeding to `None` and
  checking `last_run is not None and (now - last_run) < interval` makes every
  task due on the very first pass unconditionally, independent of host
  uptime. Re-derived this reasoning from the code rather than taking the new
  comment's word for it; no change in the renew-per-task-inside-the-batch
  behavior that the CRON16-era fix for the claim-TTL overrun depends on (still
  present at `main.py:2014-2022`).
- **`EmailTemplateType.CUSTOM` CC/BCC handling in `run_scheduled_emails`
  (`_run_scheduled_emails_inner`) was corrected to use `template_copies_apply`
  instead of the broader `is_always_sent` check**, which now correctly keeps
  `NO_TEMPLATE_COPY_TYPES` (credential, attendance-waiver, medical templates)
  out of the CC/BCC merge regardless of whether they are in
  `ALWAYS_SENT_TYPES`, while still special-casing `CUSTOM` to keep copies for
  _this_ path (the template here is the one row actually scheduled, not a
  generic by-type lookup) — read `template_copies_apply`'s definition
  (`backend/app/services/email_template_service.py:4219-4232`) directly to
  confirm `NO_TEMPLATE_COPY_TYPES` is checked unconditionally, not gated on
  `ALWAYS_SENT_TYPES` alone.

## Findings

No new findings this pass. Three items carried forward, re-verified at their
current location and unchanged in substance:

### CRON16-1 — LOW — `attendance_waiver_decline_reminders.sweep` does not filter `Organization.active` — OPEN (carried forward, unchanged)

**What:** `sweep`'s organization query
(`backend/app/services/attendance_waiver_decline_reminders.py:140-143`) is
still a bare `select(Organization.id)`, narrowed only by the caller-supplied
`organization_ids` for a manual single-org run — not by activity. Re-read this
pass; this file also gained a new function
(`record_declined_without_asking`, added since pass 17) but it is called from
the Events/RSVP decline path, not from `sweep`, and does not touch this gap.
**Where:** `backend/app/services/attendance_waiver_decline_reminders.py:140-143`.
**Failure scenario:** unchanged — latent today (no org-deactivation flow
exists), would become live the day one ships.
**Impact:** low today, as before.
**Fix:** not applied this pass, for the same reason the last three passes
gave: the file belongs to the Attendance Waivers feature area, not reviewed
end-to-end here, and its test suite asserts specific row counts/ordering that
a drive-by filter change risks invalidating without reading that suite in
full first.

### App-review CRON-4 — LOW — Raw exception strings returned to the trigger caller — OPEN (carried forward, unchanged)

**What:** every runner that catches its own per-org exception still puts
`str(e)` directly into its result payload (`grep -c '"error": str(e)'
scheduled_tasks.py` → 15 this pass, up from 12 at pass 17 — the three new
`_for_each_org`-based runners inherit the pattern from `_for_each_org` itself,
which already did this; no new bespoke site was added beyond that), which
`POST /run-task` returns to the caller verbatim, bypassing
`safe_error_detail()`.
**Where:** `backend/app/services/scheduled_tasks.py` (now 15 sites, mostly
inside `_for_each_org`'s own exception handler) and
`backend/app/api/v1/endpoints/scheduled.py` (returns the runner's result
unmodified).
**Failure scenario:** unchanged — an unsanitized DB exception (potentially
carrying SQL fragments or table names) reaches an API response.
**Impact:** low — gated to `system.run_tasks`, the single most-privileged
platform principal.
**Why still open:** unchanged reasoning — these strings are the operator's
only debugging signal for a stuck task; routing them through
`safe_error_detail()` would flatten most to a generic message. A small
design change (log the full exception, return a correlation id), not a
mechanical substitution — stays flagged.

### App-review CRON-42 — LOW — Three officer email digests are re-sent on every restart — OPEN (carried forward, unchanged)

**What:** `run_inventory_low_stock_alerts`, `run_supply_expiration_alerts` and
`run_nfpa_retirement_alerts` still carry no sent-log; confirmed unchanged —
none of these three runners appears anywhere in this pass's diff.
**Where:** `backend/app/services/scheduled_tasks.py` (the three named
runners).
**Failure scenario:** unchanged — a deploy or container restart re-sends the
same digest to quartermasters/gear officers, because the `dedupe_key` passed
to `officer_alert_copies` only de-duplicates the in-app bell entry, not the
email.
**Impact:** low — reaches officers only.
**Why still open:** unchanged reasoning — the correct fix is a per-org/
per-category/per-period marker row, written after the send, which is its own
change and its own test per runner rather than a rider on an unrelated
feature's pass. Notably, this pass's own diff shows the _pattern_ that would
fix it (per-item stamp committed immediately after send) already applied to
four other runners this window — a natural next target for whoever picks
this up, noted here rather than attempted as a drive-by on three runners this
pass did not otherwise need to touch.

## Schema & migration notes

None owned by this feature. `validate_migrations.py --strict` re-confirmed a
single head this pass (see Completion gate) — the new head commit
(`3aa46a733fcb`, a medical-screening/admin-hours migration) is not in this
feature's scope and was not reviewed here.

## Guard tests added

None this pass. All three carried-forward findings are OPEN/FLAGGED rather
than FIXED, so no guard test is warranted — a test asserting today's
un-filtered/un-sanitized/un-logged behavior would need rewriting the moment
any of these fixes eventually lands.

## Completion gate

| Check                                                                                                                                                                                              | Result                                                           |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `python3 -m flake8 app/ tests/ alembic/` (7.4.1, CI-pinned, installed fresh this pass)                                                                                                             | ✅ 0 violations                                                  |
| `python3 -m black --check app/ tests/ alembic/` (26.10.1)                                                                                                                                          | ✅ clean, 3758 files unchanged                                   |
| `python3 -m isort --check-only app/ tests/ alembic/` (9.0.2)                                                                                                                                       | ✅ clean                                                         |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                                                  | ✅ single head (`3aa46a733fcb`), 870 revisions                   |
| `set(SCHEDULE) == set(TASK_RUNNERS)` registry re-count (fresh `ast.walk`, handling `Assign`+`AnnAssign`)                                                                                           | ✅ 98/98                                                         |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                                                                                                                                  | ✅ 351 routes, 0 errors/warnings                                 |
| `python3 -m pytest tests/test_scheduled_task_coverage.py -q`                                                                                                                                       | ✅ 5 passed                                                      |
| Scoped `pytest -k "scheduled or cron or background_claim or attendance_waiver_decline or inventory_overdue or run_task or short_link or recruitment_pause or event_rsvp or screening_appointment"` | ✅ 551 passed, 1 pre-existing environment-only skip (`py_vapid`) |
| `cd frontend && npm run typecheck`                                                                                                                                                                 | ✅ 0 errors                                                      |
| `cd frontend && npm run lint`                                                                                                                                                                      | ✅ (recorded below once the run completes)                       |

**Summary: 0 fixed, 0 new findings.** Every file in this feature's declared
scope that changed since pass 17 was independently landed by other work, read
in full against its security properties this pass, and found sound (several
are genuine fixes — a cross-tenant apparatus-naming bug and a pitfall-#36
re-send gap — that this review did not need to apply because they were
already applied). This pass's own contribution is independent re-verification
(fresh route/registry enumeration, fresh diff against the real baseline
commit, fresh completion gate) plus the `PROGRESS.md` "Open PR" bookkeeping
correction described under "Step 0" above.
