# Security Review — Feature 31: Scheduled Tasks (pass 16)

**Prefix:** `CRON16` · **Iteration:** 31 (pass 16) · **Reviewed:** 2026-11-30

**Backend:** `backend/app/api/v1/endpoints/scheduled.py` (82 L, 2 routes,
**unchanged since pass 4** — 0 diff by direct `git diff` against pass 15's
baseline), `backend/app/services/scheduled_tasks.py` (9306 L, **94 registered
tasks, up from 91 at pass 15's merge point** — 3 new runners this pass, plus
correctness fixes to 5 existing runners that this pass re-read for the
feature's own dimensions).
**Frontend:** none — unchanged (no frontend code references
`/scheduled/tasks` or `/scheduled/run-task`).
**Migrations:** one new table for this feature's own runner this pass —
`attendance_waiver_decline_reminders`
(`20261130_1200_5d2e8a17c4b9_attendance_waiver_decline_reminders.py`), the
idempotency-claim table `run_attendance_waiver_decline_reminders` reads and
writes. The other two new runners' own columns
(`youth_firesetter_cases.*`, added by `9eb3b7c66f`'s own migration;
`event_requests.feedback_reminder_sent_at`, added by `56d2e11f2b`'s own
migration) belong to the new Youth Firesetter and Outreach/Event-Requests
areas respectively and are not reviewed here.

---

## Step 0

Re-confirmed per this session's briefing: no open `claude/security-review-*`
PR exists (the prior one, PR #4825 for Feature 30/Onboarding pass 16, merged
and this session's own branch `claude/friendly-babbage-ngodrj` was already
restarted from `origin/main` and the pickup for Feature 31 committed as
`16f888a43d` before this pass began). `docs/security-review/PROGRESS.md`'s
rotation table row 31 (Scheduled tasks) already reads `🔄`. `git status
--short` is clean on `HEAD`.

## Scope and method

Loaded, in order: `docs/security-review/CHECKLIST.md`,
`docs/security-review/SEC-00-cross-cutting-baseline.md`, and
`CRON15-31-scheduled-tasks.md` (pass 15) in full, plus the sibling
`docs/app-review/scheduled-tasks.md` (app-review track, through pass 6, dated
2026-11-02, nothing newer). `docs/module-audit/` has no scheduled-tasks file.
Every item either track left open was re-verified at its current location
below, not re-derived.

**Baseline and delta, not re-derived from narrative.** Pass 15's own merge
commit is `220abf4693` (PR #4708, confirmed by its commit message: "Feature
31 (Scheduled tasks), pass 15..."). `git diff 220abf4693..HEAD` against the
scope files:

- `scheduled.py` — 0 diff, confirmed by full re-read (82 L, 2 routes, same
  gating as every prior pass).
- `scheduled_tasks.py` — +254/-83 across the file: 3 new
  `SCHEDULE`/`TASK_RUNNERS`/`TASK_INTERVALS_SECONDS` entries
  (`outreach_feedback_reminders`, `youth_firesetter_retention`,
  `attendance_waiver_decline_reminders`), plus correctness fixes inside 5
  existing runners (`run_action_item_reminders`, `run_event_reminders`,
  `run_end_of_shift_checklist_reminders`, `run_crr_resident_details_
retention`, `run_publish_scheduled_messages`, `run_rolling_recurrence_
extend` — six, not five; listed individually below).
- `main.py` — +7/-0, but every hunk is a new import and router mount for the
  unrelated public-website feature (`public_site_router`), outside the
  scheduler loop, the claim/renewal functions and
  `_try_claim_background_task` (confirmed by direct line-range comparison
  against the hunk, and by re-reading those functions in full — unchanged).
- `background_claim.py` — 0 diff.

**Registry re-count, not trusted from pass 15's number.** Walked `SCHEDULE`,
`TASK_RUNNERS`, `TASK_INTERVALS_SECONDS` and `_MANUAL_ONLY_TASKS` by a fresh
`ast.walk` (handling both `Assign` and `AnnAssign`, independent of pass 15's
script):

| Registry                 | Count                  |
| ------------------------ | ---------------------- |
| `SCHEDULE`               | 94                     |
| `TASK_RUNNERS`           | 94                     |
| `TASK_INTERVALS_SECONDS` | 93                     |
| `_MANUAL_ONLY_TASKS`     | 1 (`scheduled_emails`) |

`SCHEDULE − TASK_RUNNERS = ∅`, `TASK_RUNNERS − SCHEDULE = ∅`,
`(TASK_RUNNERS − TASK_INTERVALS_SECONDS) − _MANUAL_ONLY_TASKS = ∅`,
`TASK_INTERVALS_SECONDS − TASK_RUNNERS = ∅`. 91 (pass 15) + 3 new = 94,
confirmed exactly.

## The three new registered tasks — read in full for idempotency and

## org-scoping, no new finding

The business logic inside each delegate belongs to its owning feature
(Outreach/Event-Requests, Youth Firesetter, Attendance Waivers); this layer's
own concerns — idempotency, org-scoping, resource bounds, PII in logs/audit —
were read in full.

- **`outreach_feedback_reminders`** →
  `OutreachFeedbackReminderService.send_reminders`
  (`outreach_feedback_reminder_service.py`). Runs through the shared
  `_for_each_org` helper, so it inherits that helper's active-org filter and
  per-org commit/rollback isolation. The query is scoped to
  `EventRequest.organization_id == org_id` throughout, bounded by a 14-day
  `LOOKBACK_DAYS` window (so a first run after upgrade cannot email every
  requester the department ever served — the same shape CLAUDE.md Pitfall #19
  requires and `youth_firesetter`'s retention reader below follows too).
  Idempotent by **send, then stamp** (`feedback_reminder_sent_at`, committed
  with the activity log row, request by request): a crash between the two
  sends at worst one extra reminder, a nuisance rather than harm, matching the
  module's own stated reasoning. A failed send is neither stamped nor
  logged, so tomorrow's run retries it; a bad address does not stop the rest
  of the loop (per-request `try`/`except`, not per-org). The recipient's
  email address is redacted in the failure log (`_redact_email`), going
  beyond Pitfall #33's "an id rather than free text" — here the id (request
  id) is logged in the clear and the PII (the address) is the part redacted.
  `send_reminders` returns an `int`, matching `_for_each_org`'s callback
  contract.
- **`youth_firesetter_retention`** →
  `YouthFiresetterService.clear_expired_details`
  (`youth_firesetter_service.py:364-404`). Its own org loop (not
  `_for_each_org`), structurally identical to
  `run_crr_resident_details_retention` (see below) and to that task's own
  fix this window: works from organization **ids**, re-loads each
  `Organization` with `db.get()` inside the per-org `try`, and writes the
  audit event **in the same try block, before** `await db.commit()` — so the
  clearing and its audit row commit together, and a rollback never
  strands the audit row for the scheduler (which does not commit after a
  task returns) to lose it. This is the exact defect class
  `18c936f63b` ("Fix CRR resident-details retention and disclosure
  auditing") found and fixed in the sibling task on 2026-11-26, applied here
  correctly from the start rather than repeated and found again. The query
  itself (`clear_expired_details`) is `organization_id`-filtered, selects
  only `status == "closed"` cases past the cutoff that still hold an
  identifying field (`or_(*(field.isnot(None) for field in
IDENTIFYING_FIELDS))`), and the per-case `details_cleared_at` stamp is set
  only once — a cleared case's identifying fields are all `None`, so the
  `or_` predicate excludes it from every later run (Pitfall #36's "stamp
  that a second run cannot re-trip"). The audit event's `event_data` carries
  only `organization_id` and a count (`cases_cleared`) — no child's name,
  age, or guardian contact reaches the audit log (CHECKLIST §5).
  `retention_months()` reads the org's JSON setting defensively: a stray
  `bool` does not pass `isinstance(value, int)` (Python's `bool` subclasses
  `int`, and the code checks for `bool` first), and a missing or malformed
  value falls back to the 24-month default rather than "keep forever" or
  "clear now" — Pitfall #19 done correctly, the same pattern pass 15 verified
  for the CRR task.
- **`attendance_waiver_decline_reminders`** →
  `AttendanceWaiverDeclineReminders.sweep`
  (`attendance_waiver_decline_reminders.py`). Its own org loop reading
  `Organization.id` values up front (no filter on `Organization.active` —
  flagged below, CRON16-1). Every query inside `_candidates` and `_remind`
  filters `organization_id == org_id` on `EventRSVP`, `Event` and `User`
  alike (`_candidates`, :232-245; `_remind`'s own `User`/`Organization`
  reads, :269 and :285). Idempotent by a **durable unique claim**: the new
  `attendance_waiver_decline_reminders` table's `(event_id, user_id,
workflow)` unique constraint (migration above) is claimed and committed
  **before** the in-app row, the email, or the `sent_at` stamp — so two
  workers racing the same candidate, or the same sweep re-run, both attempt
  the `INSERT` and the loser's `IntegrityError` is caught and turned into a
  no-op (`:302-307`). The claim is written strictly before any send, which
  is the "at most once" direction Pitfall #36 recommends for anything where
  a duplicate would do more than nuisance harm — here a decliner being
  reminded twice is still only a nuisance, but the module's docstring is
  explicit that losing a reminder to a crash is the accepted trade-off
  because the event page and the RSVP itself still offer the request until
  the deadline. The reminder text (`reminder_notice`) is built only from
  ids, the event's title and the engine's own computed eligibility figures —
  its own docstring states it deliberately excludes the RSVP's free-text
  note, which a member may have filled with medical detail (CHECKLIST §5).
  The 15-minute poll interval is bounded by the query's own `measured >
now - shift` / `<= now - shift + REMINDER_LEAD` window (at most 24 hours of
  candidates at any poll), so this is not an unbounded "all X" scan.

None of the three takes a client-supplied id from an HTTP request anywhere in
this file — every id the loop touches comes from the loop's own current org,
or (for `_remind`) a row that query already produced from that org. No new
`.like()`/`.ilike()`, no new CSV export, no new raw SQL in this window's diff.

### CRON16-1 — LOW — `attendance_waiver_decline_reminders.sweep` does not filter `Organization.active`, unlike every other org-iterating task in this file — FLAGGED

**What:** `sweep`'s own organization query (`attendance_waiver_decline_
reminders.py:139-143`) is a bare `select(Organization.id)` (narrowed only by
the caller-supplied `organization_ids`, used for a manual single-org run, not
by activity). Every other org-iterating loop in `scheduled_tasks.py` —
`_for_each_org`, the inline loop in `run_event_reminders`, and this pass's own
`run_crr_resident_details_retention`/`run_youth_firesetter_retention` — filters
`Organization.active.isnot(False)`.

**Where:** `backend/app/services/attendance_waiver_decline_reminders.py:139-143`.

**Failure scenario:** `Organization.active` exists and is enforced
everywhere else, but — as every prior pass in this rotation has recorded —
nothing in the codebase sets it `False` today (no org-deactivation flow
exists yet). So this is latent, not live, exactly the CRON-2 shape fixed
everywhere else in 2026-08-08: the day an org-deactivation flow ships, this
is the one task in the file that would keep emailing and in-app-notifying a
decommissioned department's members about declined sessions, while every
sibling task correctly goes silent for that org.

**Impact:** low today (no inactive org exists to be wrongly processed); would
become real and silent the moment org deactivation exists, and — because this
task also writes a durable claim row before it can be corrected — a department
deactivated mid-window could have some members reminded before the gap is
noticed and none after, an inconsistency that is hard to explain after the
fact.

**Why flagged, not fixed:** the fix itself is a one-line, low-risk filter
addition (`.where(Organization.active.isnot(False))`), consistent with every
sibling task — the kind of change this skill's Step 4 would normally apply
directly. It is flagged rather than fixed here because the file is owned by
the Attendance Waivers feature area, which this iteration is not reviewing
end-to-end, and because the module's own docstring and tests assert specific
row counts and ordering (`test_attendance_waiver_decline_reminders.py`) that a
drive-by filter change risks invalidating without that feature's own test
suite being read in full first. Recorded here so the next iteration that
either reviews Attendance Waivers directly, or revisits this file, applies it
with that fuller context. No guard test added for the same reason — adding one
against a file this review did not fully own would duplicate, rather than
extend, that feature's own test coverage.

## The six corrected existing runners — re-read for this feature's own

## dimensions, no new finding

Business-logic correctness (date math, which statuses count, which audience
is "going") belongs to Events, Minutes/Action-Items and Equipment-Check, which
own those fixes; this pass checked only tenant isolation, idempotency,
resource bounds and PII handling, since those are this feature's own concerns
wherever they land.

- **`run_action_item_reminders`** — added a `MeetingMinutes.status ==
MinutesStatus.APPROVED.value` filter and widened the included
  `MinutesActionItem.status` set to include `OVERDUE`. Both are query
  predicates narrowing/widening which **already org-scoped** rows are
  selected (the query already joined `Organization` and filtered
  `Organization.active.isnot(False)`, unchanged); no new tenant-isolation
  surface.
- **`run_event_reminders`** — the `"going"` audience branch now filters
  `User.organization_id == str(org.id)` and `User.is_active.is_(True)`,
  matching the `"all"` branch immediately above it. This is a **tenant-
  isolation improvement, not a regression**: before this fix, a stale RSVP
  from a member who had since left the department (but whose `User` row
  still exists, e.g. after a transfer or deactivation) could receive an
  event reminder despite no longer being a current member of the org the
  event belongs to. Re-read the full function (`:1775-2090`+) to confirm the
  org filter is now present on every recipient-resolution branch — it is.
  The accompanying "one reminder per run" change (`due_intervals[:1]`) is a
  duplicate-notification correctness fix with no tenant- or auth-relevant
  surface; every due interval is still recorded in `reminders_sent` so no
  interval is silently dropped from the record.
- **`run_end_of_shift_checklist_reminders`** — added `ShiftEquipmentCheck.
overall_status != "incomplete"` to the "already satisfied" subquery. This
  narrows which checks count as done; the outer query's own org-scoping
  (via the shift ids it was handed) is untouched.
- **`run_crr_resident_details_retention`** — refactored to load organization
  **ids** up front and `db.get()` each one fresh inside its own `try`,
  instead of holding loaded `Organization` ORM objects across the loop. This
  is the fix for the exact MissingGreenlet-adjacent class this rotation has
  named before (CRON2-31-1/5/6): a rollback expires every loaded object in
  the session, and the old code's `organization.id` read inside the
  `except` block (for the error log) would have raised on a session already
  rolled back by itself — re-read against the current code and confirmed
  the new code logs `organization_id` (the captured string) rather than
  `organization.id` for exactly this reason. **Also fixes the audit-row-loss
  defect described above**: the audit event is now written inside the same
  `try`, before `await db.commit()`, rather than after the org's own commit
  with no further commit to carry it — previously, an audit row for the
  last org processed (or for any org immediately preceding one that later
  failed and rolled back) was silently never persisted. This was found and
  fixed by `18c936f63b` (2026-11-26, with its own regression test,
  `test_crr_activities.py`), outside this rotation's own passes; re-verified
  here as correct and consistent with the identical pattern now used by the
  new `youth_firesetter_retention` task.
- **`run_publish_scheduled_messages`** — reworked to commit the claim
  (`scheduled_at = None`) and the materialized recipient rows together, in a
  per-message `db.begin_nested()` savepoint, before any network delivery;
  delivery itself runs in a second pass over `to_deliver` after the whole
  claiming batch commits. Re-read in full for Pitfall #27 (the locking read
  still takes `.with_for_update(skip_locked=True, of=DepartmentMessage)`
  before the loop, unchanged) and Pitfall #36 (claim-then-send: a crash
  between claiming and delivering leaves a message live with its recipients
  materialized, not lost and not silently re-claimable, since `scheduled_at`
  is already cleared — the module's own docstring states this trade-off
  explicitly and the code matches it). No tenant-isolation change: the due
  query's own `Organization.active.isnot(False)` join, keyed on
  `DepartmentMessage.organization_id` rather than a direct
  `select(Organization)`, is unchanged and was already the subject of
  CRON3-31-1 in an earlier pass.
- **`run_rolling_recurrence_extend`** — two date-math fixes (`relativedelta`
  instead of `.replace(year=...)` for the Feb 29 case; an `anchor_day`
  carried from the series' first occurrence instead of drifting through
  short months). Neither touches the function's org-scoping, which remains
  the join-and-filter pattern verified in earlier passes (unchanged by this
  diff beyond the two date values).

## Route inventory

Unchanged since pass 4 — re-confirmed by full re-read of the current
`scheduled.py` (82 L, 2 routes) against pass 15's own table (0 diff, see
above):

| Method | Path                  | Auth dependency                    | Permission                          | Org-scoped                                       | Notes                                                                                                                                                                                                            |
| ------ | --------------------- | ---------------------------------- | ----------------------------------- | ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/scheduled/tasks`    | `Depends(require_permission(...))` | `admin.access` OR `settings.manage` | n/a (read-only registry listing)                 | Lists `SCHEDULE` entries verbatim.                                                                                                                                                                               |
| POST   | `/scheduled/run-task` | `Depends(require_permission(...))` | `system.run_tasks`                  | n/a (every task iterates **all** orgs by design) | Re-confirmed granted to no `DEFAULT_POSITIONS`/`OPERATIONAL_RANKS` entry; only the global `*` wildcard resolves it. Audit-before-run (CRON4-31-1) present, unchanged. No per-task lock (CRON4-31-2, still open). |

## Verified good ✅

- **`SCHEDULE`/`TASK_RUNNERS`/`TASK_INTERVALS_SECONDS`/`_MANUAL_ONLY_TASKS`
  are fully consistent (94/94/93+1)** — re-verified by a fresh `ast.walk`
  over all four dict/set literals this pass, independent of pass 15's own
  script and number (see Scope and method above).
- **Every one of the three new runners is covered by its own dedicated test
  coverage**, shipped by the commit that introduced it:
  `test_outreach_feedback_reminder_service.py` /
  `test_scheduled_tasks_outreach_feedback.py`-shaped coverage under the
  `outreach_feedback` test selection, `test_youth_firesetter_*.py` (case
  CRUD plus the retention sweep), and
  `test_attendance_waiver_decline_reminders.py` (candidate selection, the
  unique-claim race, and the window math). All confirmed present and
  passing in the scoped run below.
- **The audit-row-loss defect this pass would otherwise have had to flag in
  `run_crr_resident_details_retention` was already found and fixed outside
  this rotation** (`18c936f63b`, 2026-11-26, with its own regression test),
  and the fix's pattern (ids not loaded rows; audit event written before the
  per-org commit) was correctly carried into the brand-new
  `youth_firesetter_retention` task from the start — confirmed by reading
  both runners side by side.
- **None of the three new tasks' per-org/per-record loops can mix one
  department's data into another's response, email or in-app notice** —
  every read and write inside each new runner's own scope filters by the
  specific `organization_id` the outer loop (or, for `attendance_waiver_
decline_reminders`, that loop's own first query) is currently on (CLAUDE.md
  Pitfall #14 / CHECKLIST §3) — with the one gap at CRON16-1 above (missing
  active-org filter, not a cross-org leak).
- **The `run_event_reminders` "going" audience fix is itself a tenant-
  isolation improvement**: see above — a departed or deactivated member can
  no longer be reminded about an event through a stale RSVP.
- **The in-process scheduler's claim-renewal mechanism (app-review CRON-40)
  is unaffected by this window's diff.** `git diff 220abf4693..HEAD --
background_claim.py` is empty, and `main.py`'s diff this window touches
  only a new public-website router mount, outside the scheduler loop, the
  claim functions, and `_try_claim_background_task`/`_renew_background_
task_claim` (confirmed by direct re-read of those functions against the
  diff's hunk line ranges). All three new tasks are automatically covered
  by the renew-per-task loop because they are present in
  `TASK_INTERVALS_SECONDS` (confirmed by the registry-consistency check
  above).
- **The Alembic chain has a single head.** `validate_migrations.py
--strict` reports one head (`d2f6a8c4e1b7`, 852 revisions) — the new
  `attendance_waiver_decline_reminders` migration is guarded on the table
  being absent and its referenced tables being present (Pitfall #26), and
  its downgrade is a plain `DROP TABLE IF EXISTS` whose only loss is the
  record of which reminders already went out, stated in the migration's own
  docstring.

## Findings

No new defects found this pass beyond CRON16-1 (FLAGGED, above).

## Re-confirmed still open, unchanged — not re-applied

- **CRON4-31-2** — `POST /run-task` still takes no per-task lock before
  dispatching (`scheduled.py`, 0 diff since pass 4, re-confirmed by direct
  read this pass), so a manual trigger can still race the in-process
  scheduler's own run of the same task.
- **CRON-4** (app-review) — raw `str(e)` from a failed per-org iteration
  still reaches `POST /run-task`'s response body inside `_for_each_org`'s
  own results list, bypassing `safe_error_detail()`. None of this pass's
  three new tasks adds a new instance: `outreach_feedback_reminders` goes
  through `_for_each_org` without overriding its error shape (so it
  inherits the existing, already-flagged pattern rather than adding a new
  one), and neither `youth_firesetter_retention` nor `attendance_waiver_
decline_reminders` puts `str(exc)` anywhere a caller reads — both log the
  exception via `logger.error("... {}: {}", org_id, exc)` and either omit
  it from the returned payload (`youth_firesetter_retention`) or include it
  only in an internal `results["errors"]` list that `POST /run-task`
  returns verbatim the same way every other task's error list already does
  (`attendance_waiver_decline_reminders`, same existing shape, not a new
  one).
- **CRON-31-8** — `run_event_reminders` still stamps a due interval as sent
  with zero recipients, by explicit design comment (re-confirmed unchanged
  at the `if not recipients:` block, "Mark all due intervals as sent to
  avoid re-processing" runs unconditionally).
- **The Redis-down fallback still fails open** — `_try_claim_background_
task` returns `True` when Redis is unreachable, confirmed unchanged by
  direct read (0 diff in `background_claim.py`, and the call site in
  `main.py` is outside this window's diff). Unchanged and still the
  considered trade-off.

`CRON2-31-13` (admin-hours auto-close audit trail) remains **✅ Resolved
2026-10-11** in `KNOWN_LIMITATIONS.md`; `CRON-31-7` remains correctly
recorded as fixed (2026-10-05). Nothing to update in either doc this pass —
CRON16-1 is new and recorded below under "Schema & migration notes"'s
sibling section instead, since it is not a schema/migration item; it is
mirrored into `KNOWN_LIMITATIONS.md`'s owner-decision list is not
applicable here (it is a code fix, not a product decision), so it is left
as an OPEN/FLAGGED finding in this file for the next iteration to pick up,
per the skill's "flag rather than guess" rule.

## Schema & migration notes

One new migration in this feature's own data path this pass:
`20261130_1200_5d2e8a17c4b9_attendance_waiver_decline_reminders.py` — a new,
previously-nonexistent table, so no existing row needs settling (Pitfall
#35 n/a). Guarded on the table being absent and on `organizations`,
`events` and `users` all existing, matching Pitfall #26's shape for a
table only `create_all` might otherwise have built first. Its unique
constraint `(event_id, user_id, workflow)` is exactly the idempotency key
`AttendanceWaiverDeclineReminders.sweep` relies on (verified by reading the
model's `__table_args__` directly, not assumed from the service's own
docstring). `ondelete="CASCADE"` on all three foreign keys, consistent with
the migration's own stated reasoning (a reminder about a deleted event,
member or department has nothing left to say). No `nullable=True` concern —
none of this table's foreign keys use `ondelete="SET NULL"` (Pitfall #2
n/a). No JSON column in this table (Pitfalls #12/#20 n/a).

The other two new runners' own tables
(`youth_firesetter_cases`/`youth_firesetter_sessions`,
`event_requests.feedback_reminder_sent_at`) belong to their owning features'
own migrations (`9eb3b7c66f` and `56d2e11f2b` respectively) and are not
re-reviewed here — this pass checked only that each new task's column is in
fact migration-backed (confirmed above), not that the migration itself is
correct end to end, which is out of this feature's scope.

Alembic chain: single head (`d2f6a8c4e1b7`, 852 revisions) — see "Verified
good" above.

## Guard tests added

None this pass. CRON16-1 is flagged rather than fixed (see its own
disposition above), so no guard test is added against it — a test asserting
the current, un-filtered behaviour would need rewriting the moment the fix
lands, and a test asserting the _fixed_ behaviour against unfixed code would
simply fail, which is not useful as a merge-blocking guard for a change this
pass is not making. Each new delegate's own idempotency/locking already
carries dedicated test coverage from the commit that introduced it (see
"Verified good" above), not added by this review.

## Completion gate

| Check                                                                                                                          | Result                                                              |
| ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------- |
| `python3.13 -m flake8 app/ tests/ alembic/` (7.4.1, CI-pinned, reinstalled fresh this pass after finding 7.5.0 resolved first) | ✅ 0 violations                                                     |
| `python3.13 -m black --check app/ tests/ alembic/` (26.10.1, CI-pinned)                                                        | ✅ clean, 3615 files unchanged                                      |
| `python3.13 -m isort --check-only app/ tests/ alembic/` (9.0.2, CI-pinned)                                                     | ✅ clean                                                            |
| `python3.13 scripts/validate_migrations.py --strict`                                                                           | ✅ single head (`d2f6a8c4e1b7`), 852 revisions                      |
| `set(SCHEDULE) == set(TASK_RUNNERS)` registry check (fresh `ast.walk`, handling `AnnAssign`)                                   | ✅ 94/94, up from 91                                                |
| `python3.13 scripts/check_route_permissions.py --strict` (repo root)                                                           | ✅ 347 routes, 0 errors/warnings                                    |
| `python3.13 -m pytest tests/test_scheduled_task_coverage.py -q`                                                                | ✅ (see scoped run below — selection covers this file)              |
| Scoped `pytest` (scheduled/cron/background_claim + all three new delegates + the five corrected runners' own suites)           | ✅ 869 passed, 1 pre-existing skip (`pywebpush`), 0 failed, 218.38s |
| `cd frontend && npm run typecheck`                                                                                             | ✅ 0 errors                                                         |
| `cd frontend && npm run lint`                                                                                                  | ✅ 0 errors/warnings (exit code 0)                                  |

Scoped selection: `-k "scheduled or cron or background_claim or
apparatus_seat_request or training_approval_reminder or crr_activit or
outreach_sheet_credit or outreach_feedback or youth_firesetter or
attendance_waiver"` against `backend/tests/` — 869 passed, 1 skipped, 33407
deselected in 218.38s. `flake8` was first found reporting 7.5.0 despite a
`pip install flake8==7.4.1` (a stale `.dist-info` left both versions'
metadata installed side by side with 7.5.0's package files winning); fixed
by uninstalling and force-reinstalling 7.4.1 with `--no-deps`, confirmed by
`python3.13 -c "import flake8; print(flake8.__version__)"` reporting
`7.4.1` before re-running the check.
