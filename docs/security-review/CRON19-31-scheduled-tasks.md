# Security Review — Feature 31: Scheduled Tasks (pass 19)

**Prefix:** `CRON19` · **Iteration:** 31 (pass 19) · **Reviewed:** 2026-12-17

**Backend:** `backend/app/api/v1/endpoints/scheduled.py` (82 L, 2 routes,
**byte-identical to pass 18**, confirmed by `diff`), `backend/app/services/scheduled_tasks.py`
(now larger, 102 registered tasks — **+4 since pass 18's 98**), `backend/main.py`
(the in-process scheduler loop and claim/renewal functions it owns — a real,
substantial diff this pass, see below; `run_migrations()`'s unrelated lock
refactor in the same file is out of this feature's declared scope, as pass 18
also drew the line), `backend/app/services/scheduled_task_timetable.py` (new
this pass, 241 L — the module the scheduler loop now delegates set-time
scheduling to).
**Frontend:** none — unchanged (no frontend code references
`/scheduled/tasks` or `/scheduled/run-task`).
**Migrations:** none owned by this feature's endpoint/dispatch layer. Three
migrations landed independently for the new runners' own tables (reviewed
below under "Schema & migration notes").

---

## Step 0

Watchdog pickup. The dedicated `/loop 30m /security-review` session
(`session_011T1ZyyLrD5HagusgK9uDw2`) was unreachable via `ListAgents` ("No
reachable agents"). Confirmed fresh against `origin/main` (head `a858c2540`,
fast-forwarded in this worktree): `gh api repos/thegspiro/the-logbook/pulls -X
GET -f state=open -f per_page=100` returned 5 open PRs, none with a
`claude/security-review-` head. PR #5404 (Feature 30, Onboarding, pass 19)
had merged as `a858c2540` since the last iteration. `PROGRESS.md`'s rotation
table (row 31, "Scheduled tasks") was confirmed as the next `⬜` row, matching
the file's own "Next feature: 31 (Scheduled tasks)" narrative — both read
fresh rather than trusted.

## Scope and method

Loaded, in order: `docs/security-review/CHECKLIST.md`,
`docs/security-review/SEC-00-cross-cutting-baseline.md`, and `CRON18-
31-scheduled-tasks.md` (pass 18) in full. `docs/module-audit/` and
`docs/app-review/` have no newer scheduled-tasks file than what CRON18 already
cited. Every item either track left open was re-verified at its current
location below, not re-derived.

**Baseline and delta, confirmed by diff, not narrative.** Pass 18's own merge
commit is `2802c2e31` (PR #5065, "security(scheduled-tasks): pass 18 — 0 fixed,
0 new findings"). `git diff 2802c2e31..origin/main`, restricted to this
feature's declared scope, found a real diff this pass, landed independently by
other work in the 107 commits since:

- `backend/app/services/scheduled_tasks.py` — 4 new task runners
  (`run_medical_clearance_digest`, `run_outreach_unfilled_roles_reminders`,
  `run_attendance_waiver_closing_reminders`, `run_monthly_training_emails`), a
  new `result_activity_total()` helper (replacing an inlined sum of magic keys
  in `main.py`'s scheduler loop), and `db=`/`template_type=` additions to the
  `send_email` calls in three existing officer-digest runners
  (`run_inventory_low_stock_alerts`, `run_nfpa_retirement_alerts`,
  `run_supply_expiration_alerts`) so their sends are recorded in Message
  History.
- `backend/main.py` — the scheduler loop (`_scheduled_task_loop`,
  `_run_scheduled_task_cycles`) now runs a daily/weekly/monthly task at a set
  time on the department's own timezone, via the new
  `scheduled_task_timetable.py`, instead of a plain monotonic interval from
  startup. The unrelated migration-lock extraction into
  `app/core/migration_lock.py` in the same file is outside this feature's
  scope (it belongs to `run_migrations()`, not the scheduler loop), consistent
  with how pass 18 scoped this file.
- `backend/app/services/scheduled_task_timetable.py` — new. Parses a `SCHEDULE`
  entry's `cron` field (`M H * * *` / `M H * * D` / `M H D * *` only — anything
  else raises) into a time-of-day, weekday or day-of-month slot, and decides
  whether a task is due against the department's local clock rather than
  seconds since process start.

**Registry re-count, not trusted from pass 18's number.** Fresh `ast.walk`
(handling both `Assign` and `AnnAssign`): `SCHEDULE` = 102 keys, `TASK_RUNNERS`
= 102 keys, symmetric difference **empty** — up from 98/98 at pass 18, the four
new runners above. `TASK_INTERVALS_SECONDS` = 101 keys; its one-element
symmetric difference against `TASK_RUNNERS` is still `{"scheduled_emails"}`,
the same documented, test-guarded exception every prior pass carried.
`tests/test_scheduled_task_coverage.py` (5 tests) asserts this invariant
mechanically; it passed in this pass's own completion gate.

## Route inventory

| Method | Path                  | Auth dependency                                       | Permission                                      | Org-scoped                                | Notes                                                                                                                                   |
| ------ | --------------------- | ----------------------------------------------------- | ----------------------------------------------- | ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/scheduled/tasks`    | `Depends(require_permission(...))`                    | `admin.access` OR `settings.manage`             | n/a — lists task metadata, no row data    | Generated from `SCHEDULE`, cannot drift from `/run-task`'s own dispatch table.                                                          |
| POST   | `/scheduled/run-task` | `Depends(require_permission(...))`, `Depends(get_db)` | `system.run_tasks` (wildcard System Owner only) | Each runner iterates every org internally | Audited via `log_audit_event` + explicit `db.commit()` **before** the run (so the attempt is durable even if the runner itself raises). |

`backend/app/api/v1/endpoints/scheduled.py` re-read in full this pass and
confirmed byte-identical to pass 18's copy by direct `diff`, and re-enumerated
by a fresh AST walk of `@router.<verb>` decorators: exactly these two routes,
both carrying a `Depends(require_permission(...))` gate, no bare path.

Checked the OR-gate on `GET /tasks` against the baseline grant list
(`_LINE_MEMBER_PERMISSIONS` / `DEFAULT_POSITIONS["firefighter"]`): neither
`admin.access` nor `settings.manage` appears in it, so checklist item #2 holds
— unchanged from every prior pass.

## Verified good ✅

- **Both routes gated, as above**, re-confirmed by direct read and AST walk.
- **102/102 `SCHEDULE`/`TASK_RUNNERS` parity**, re-derived this pass by a fresh
  AST walk; the one `TASK_INTERVALS_SECONDS` exception (`scheduled_emails`) is
  the same documented, test-guarded exception as every prior pass.
- **All four new runners are org-scoped at every query they (or the service
  they delegate to) issue, read directly rather than taken on the docstring's
  word:**
  - `run_medical_clearance_digest` → `MedicalClearanceDigestService.send_digest`
    (`backend/app/services/medical_clearance_digest_service.py`). Every query
    filters `organization_id`/`User.organization_id` (`uncleared_members`
    lines 184-196, `_recipients` line 236). Idempotency is a real unique
    constraint, not merely a pre-check: `UniqueConstraint("organization_id",
"recipient_id", "digest_date", name="uq_medical_clearance_digest_send")`
    (`backend/app/models/medical_screening.py:383-389`), claimed via
    `begin_nested()` + `flush()` catching `IntegrityError`
    (`medical_clearance_digest_service.py:259-273`) before the send, and
    released (rolled back) on a failed send so the next run retries — at least
    once, correct for a reminder. Logging uses `type(exc).__name__`, never the
    raw exception text, per pitfall #33 (line 391-395).
  - `run_outreach_unfilled_roles_reminders` →
    `OutreachUnfilledRolesService.send_reminders`
    (`backend/app/services/outreach_unfilled_roles_service.py`). The event
    query filters `Event.organization_id == org_id` (line 117); its recipient
    loaders (`backend/app/services/outreach_reminder_recipients.py`) filter
    `User.organization_id == org_id` (`load_event_people` line 58) and both
    `User.organization_id == org_id` **and** `Position.organization_id ==
org_id` (`load_outreach_managers` lines 79-80) — the join table itself
    carries no org column, so the second filter is what keeps a same-slugged
    position in another org from matching. Deliberately "send, then stamp and
    commit" (pitfall #36, the docstring's own stated choice): a crash between
    the two re-sends the reminder next run, which for a reminder is a
    nuisance, not harm — the opposite, correct-for-its-kind choice from the
    digest above, and the code matches what each docstring claims.
  - `run_attendance_waiver_closing_reminders` →
    `AttendanceWaiverClosingReminders.sweep`
    (`backend/app/services/attendance_waiver_closing_reminders.py`, 1012 L,
    read in full). Every per-request query filters
    `AttendanceWaiverRequest.organization_id == org_id` (`_due` line 505,
    `_member_due` line 805, the claim and request lookups inside `_warn`/
    `_remind`), and every `User`/`Event` lookup it joins in is filtered the
    same way (lines 521-524, 628-629, 643-644, 699-701, 827-828, 938-939).
    Idempotency is a real unique constraint —
    `UniqueConstraint("request_id", "stage", "closes_on",
name="uq_attendance_waiver_closing_reminders_request_stage_day")`
    (`backend/app/models/attendance_waiver.py:502-508`) — claimed by insert +
    commit catching `IntegrityError` (`_claim`, lines 568-586) **before** any
    notice is rendered or sent, exactly matching the "claim, commit, then
    send" order the module docstring and the existing waiver-email code
    already use. `request_id` alone makes the key globally unique without an
    `organization_id` column in it, since a request id never crosses
    organizations.
  - `run_monthly_training_emails` → `send_monthly_training_emails`
    (`backend/app/services/monthly_training_emails.py`, called through
    `_for_each_org`, which supplies the org). Position-holder and claim
    queries filter `User.organization_id == org_id`
    (`_position_holders` line 107) and `MonthlyTrainingEmailSend.organization_id
== org_id` (`_already_claimed` line 127). The unique constraint —
    `UniqueConstraint("organization_id", "kind", "period", "recipient_key",
name="uq_monthly_training_email_send")`
    (`backend/app/models/compliance_config.py:447-453`) — backs the claim
    taken per-recipient **before** send (`_claim`, lines 156-175, in a
    savepoint so a lost race does not expire the session's other rows — read
    directly, matches the docstring's stated reason), and a failed send
    deletes its own claim so the next day's run (within `SEND_WINDOW_DAYS`)
    retries it rather than skipping it forever.
- **`scheduled_task_timetable.py` (new) carries no tenant-isolation surface**:
  it reads one department's timezone (`Organization.timezone`, the
  single-department-per-install policy already in force per CLAUDE.md) purely
  to decide _when_ the in-process loop calls a runner, never what data a
  runner sees. `department_timezone`'s own exception handler keeps the last
  good timezone on a DB error rather than falling back to a different zone for
  the length of an outage (lines 227-241), and `parse_set_time` refuses any
  cron shape outside the three the file supports rather than guessing (lines
  73-96) — both read directly, not asserted from the docstring.
- **The three officer-digest runners' Message History change is additive
  recording, not a dedup mechanism** — see App-review CRON-42 below, which
  stays open because of this.

## Findings

No new findings this pass. Three items carried forward from pass 18 and
earlier; two re-verified unchanged, one corrected for an inaccurate count
inherited from pass 18's own write-up:

### CRON16-1 — LOW — `attendance_waiver_decline_reminders.sweep` does not filter `Organization.active` — OPEN (carried forward, unchanged)

**What:** `sweep`'s organization query
(`backend/app/services/attendance_waiver_decline_reminders.py:140-143`) is
still a bare `select(Organization.id)`, narrowed only by the caller-supplied
`organization_ids` for a manual single-org run — not by activity. Re-read this
pass; unchanged since pass 18, and distinct from this pass's new
`attendance_waiver_closing_reminders.py` sibling, whose own org-selection query
(`sweep`, line 396-407) reads `AttendanceWaiverRequest.organization_id` — a
table scoped to real rows, not `Organization` itself — so it has no equivalent
gap to inherit; it simply never asks the `Organization` table the question
CRON16-1 is about.
**Where:** `backend/app/services/attendance_waiver_decline_reminders.py:140-143`.
**Failure scenario:** unchanged — latent today (no org-deactivation flow
exists), would become live the day one ships.
**Impact:** low today, as before.
**Fix:** not applied this pass, for the same reason the last four passes gave:
the file belongs to the Attendance Waivers feature area, not reviewed
end-to-end here, and its test suite asserts specific row counts/ordering that
a drive-by filter change risks invalidating without reading that suite in
full first.

### App-review CRON-4 — LOW — Raw exception strings returned to the trigger caller — OPEN (carried forward; count corrected)

**What:** every runner that catches its own per-org exception still puts
`str(e)` directly into its result payload, which `POST /run-task` returns to
the caller verbatim, bypassing `safe_error_detail()`. Unchanged in kind since
pass 17.
**Where:** `backend/app/services/scheduled_tasks.py` (10 sites: lines 1234,
1954, 2582, 3694, 3704, 4762, 4845, 7534, 7807, 8154, re-counted by `grep -c
'"error": str(e)'`), `backend/app/services/attendance_waiver_closing_reminders.py`
(2 sites: lines 416, 440, same shape, reached via the runner that delegates
to it rather than through `_for_each_org` — see the count correction below),
and `backend/app/api/v1/endpoints/scheduled.py` (returns the runner's result
unmodified either way).
**Correction to pass 18's own write-up:** CRON18 reported "15 this pass, up
from 12 at pass 17". Checked out against the actual commits: pass 17's merge
(`da7e190cc`) has 12 sites (matching), but pass 18's own merge (`2802c2e31`) —
the baseline this pass diffed from — has **10**, not 15, confirmed by running
the identical `grep -c '"error": str(e)'` against both. The true trend across
pass 17 → 18 → 19 is 12 → 10 → 10: a _decrease_, from the per-item commit
hardening pass 18 itself describes (several runners moved from an end-of-loop
exception handler that built this dict to per-item savepoints that raise or
`continue` instead, which is why the count fell rather than rose). This pass's
own diff adds zero new sites to the `scheduled_tasks.py`-scoped count above,
but not zero overall: three of the four new runners
(`run_medical_clearance_digest`, `run_outreach_unfilled_roles_reminders`,
`run_monthly_training_emails`) do return through `_for_each_org`'s own
(pre-existing, included in the 10) per-org handler, but
`run_attendance_waiver_closing_reminders` (`scheduled_tasks.py:5513`) bypasses
`_for_each_org` entirely and returns `AttendanceWaiverClosingReminders.sweep()`'s
own dict directly — and `sweep()` has its own two `str(exc)` appends
(`attendance_waiver_closing_reminders.py:416`, `440`), neither counted by a
`grep` scoped to `scheduled_tasks.py` alone and neither passed through
`_for_each_org`'s handler. Including the delegated service, the true current
count is 12 (10 in `scheduled_tasks.py` + 2 in
`attendance_waiver_closing_reminders.py`), and CRON-4's scope is every runner
reachable from `POST /run-task`, including one it delegates to, not just the
dispatch file. Recorded here as a documentation correction per the onboarding
pass 19 precedent for doc-drift found while re-verifying a carried-forward
item, not as a new security finding — the underlying issue and its severity
are unchanged.
**Impact:** low — gated to `system.run_tasks`, the single most-privileged
platform principal.
**Why still open:** unchanged reasoning — these strings are the operator's
only debugging signal for a stuck task; routing them through
`safe_error_detail()` would flatten most to a generic message. A small design
change (log the full exception, return a correlation id), not a mechanical
substitution — stays flagged.

### App-review CRON-42 — LOW — Three officer email digests are re-sent on every restart — OPEN (carried forward; new Message History recording does not close it)

**What:** `run_inventory_low_stock_alerts`, `run_supply_expiration_alerts` and
`run_nfpa_retirement_alerts` still carry no sent-log keyed on
`(organization_id, category, period)`. This pass's diff **does** touch all
three — each now passes `db=db_session, template_type="inventory_*"` to its
`send_email` call, so the send is recorded in Message History — but that is
visibility, not deduplication: Message History records what went out, it is
never consulted before deciding whether to send again. Read all three
functions directly (`scheduled_tasks.py:6267-6356` for the low-stock alert,
and the equivalent bodies for the other two) to confirm no new claim/marker
row was added alongside the Message History write.
**Where:** `backend/app/services/scheduled_tasks.py` (the three named
runners).
**Failure scenario:** unchanged, and arguably sharper under this pass's new
timetable (`scheduled_task_timetable.py`): all three are now `SET_TIME`
tasks (≥86400s interval) whose "due" state is tracked only in the in-process
worker's `TimetableEntry.last_slot_day` — `rebase_timetable`'s own docstring
says "nothing is persisted: a second worker taking over the claim starts its
own timetable the same way, as it did when every task ran at startup", and
`build_timetable`'s docstring states the startup rule explicitly: a set-time
task whose slot has already passed today runs once at startup to catch up a
missed run. A deploy or restart that lands after a task's configured hour on
the same day both can, and is designed to, re-trigger that day's run — which
re-sends the same digest to quartermasters/gear officers, because the
`dedupe_key` passed to `officer_alert_copies` only de-duplicates the in-app
bell entry, not the email. This is the same gap CRON-42 has described since
it was opened, not a new one introduced by the timetable — the timetable
changed _when_ a restart's catch-up run fires, not _whether_ one can.
**Impact:** low — reaches officers only.
**Why still open:** unchanged reasoning — the correct fix is a per-org/
per-category/per-period marker row, written after the send, which is its own
change and its own test per runner rather than a rider on an unrelated
feature's pass. The pattern that would fix it (claim-before-send, with a real
unique constraint) is now demonstrated by three of this pass's own four new
runners above — `run_outreach_unfilled_roles_reminders` is the fourth and
uses the opposite, send-then-stamp order instead, deliberately, since a
duplicate reminder is a nuisance rather than harm — a clearer template than
pass 18 had to point to.

## Schema & migration notes

None added by this feature's own diff (the endpoint and dispatch-table layer).
Three migrations landed independently for the new runners' tables, each
checked directly rather than assumed from its docstring:

- `20261215_1141_ff74d198ae14_medical_clearance_digest.py` — creates
  `medical_clearance_digest_sends` only `if _TABLE not in tables` (pitfall
  #26-tolerant), widens the `NotificationTrigger` and
  `EmailTemplateType` enums the same way, each guarded on the table existing
  and the value not already present (safe to run twice). `organization_id`
  and `recipient_id` are both `nullable=False` with `ondelete="CASCADE"` — no
  `SET NULL` column, so pitfall #2 does not apply. Downgrade deletes rows of
  the new enum value before narrowing, then drops the table.
- `20261215_1206_28d4027b4355_attendance_waiver_closing_reminders.py` — same
  shape; `AttendanceWaiverClosingReminder`'s `organization_id`/`request_id`
  are `nullable=False`, `ondelete="CASCADE"`.
- `20261209_0900_e4a7c2b9d1f3_monthly_training_emails.py` — same shape;
  `MonthlyTrainingEmailSend`'s `organization_id` is `nullable=False`,
  `ondelete="CASCADE"`.

`validate_migrations.py --strict` (see Completion gate) confirms a single head
this pass, so none of the three forked the chain.

## Guard tests added

None this pass. All three carried-forward findings are OPEN/FLAGGED rather
than FIXED, so no guard test is warranted — a test asserting today's
un-filtered/un-sanitized/un-deduplicated behavior would need rewriting the
moment any of these fixes eventually lands, same reasoning pass 18 gave.

## Completion gate

| Check                                                                                                                                                                                                                                                                                                                                                                                    | Result                                                            |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| `python3 -m flake8 app/ tests/ alembic/` (7.4.1, CI-pinned, installed fresh this pass)                                                                                                                                                                                                                                                                                                   | ✅ 0 violations                                                   |
| `python3 -m black --check app/ tests/ alembic/` (26.10.1, CI-pinned, installed fresh this pass)                                                                                                                                                                                                                                                                                          | ✅ clean, 4054 files unchanged                                    |
| `python3 -m isort --check-only app/ tests/ alembic/` (9.0.2)                                                                                                                                                                                                                                                                                                                             | ✅ clean                                                          |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                                                                                                                                                                                                                                        | ✅ single head (`7523f55d879b`), 917 revisions                    |
| `set(SCHEDULE) == set(TASK_RUNNERS)` registry re-count (fresh `ast.walk`, handling `Assign`+`AnnAssign`)                                                                                                                                                                                                                                                                                 | ✅ 102/102                                                        |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                                                                                                                                                                                                                                                                                                                        | ✅ 360 routes, 0 errors/warnings                                  |
| `python3 -m pytest tests/test_scheduled_task_coverage.py -q`                                                                                                                                                                                                                                                                                                                             | ✅ 5 passed                                                       |
| Scoped `pytest -k "scheduled or cron or background_claim or attendance_waiver_decline or attendance_waiver_closing or inventory_overdue or inventory_low_stock or nfpa_retirement or supply_expiration or run_task or short_link or recruitment_pause or event_rsvp or screening_appointment or medical_clearance or outreach_unfilled or monthly_training or scheduled_task_timetable"` | ✅ 1064 passed, 1 pre-existing environment-only skip (`py_vapid`) |
| `cd frontend && npm run typecheck`                                                                                                                                                                                                                                                                                                                                                       | ✅ 0 errors                                                       |
| `cd frontend && npm run lint` (`--max-warnings 10`)                                                                                                                                                                                                                                                                                                                                      | ✅ exit 0; frontend has no changes in this feature's scope        |

**Summary: 0 fixed, 0 new findings, 1 prior finding's count corrected.** Every
file in this feature's declared scope that changed since pass 18 was
independently landed by other work, read in full against its security
properties this pass, and found sound — four new runners, each org-scoped at
every query. Three (`run_medical_clearance_digest`,
`run_attendance_waiver_closing_reminders`, `run_monthly_training_emails`) are
idempotent on a real unique constraint claimed before send, not merely a
pre-check; the fourth (`run_outreach_unfilled_roles_reminders`) deliberately
sends, then stamps a JSON marker and commits — pitfall #36's other,
at-least-once order, correct for a reminder, not a unique constraint, by the
code's own stated choice — so "idempotent on a real unique constraint" does
not hold uniformly across all four. A new scheduler timetable module carries
no tenant-isolation surface at all. This pass's own contribution is
independent re-verification (fresh route/registry enumeration, fresh diff
against the real baseline commit, fresh completion gate) and a correction to
a miscounted figure in pass 18's own findings file, caught by re-deriving the
count rather than citing it.
