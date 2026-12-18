# Application Review — Scheduling (Tier B)

**Prefix:** `SCH2` · **Iteration:** B19 · **Reviewed:** 2026-08-06 (pass 1),
2026-08-08 (pass 2), 2026-08-09 (pass 3), 2026-08-09 (pass 4),
2026-10-24 (pass 5), 2026-11-26 (pass 6), 2026-12-01 (pass 7),
2026-12-05 (pass 8), 2026-12-11 (pass 9), 2026-12-15 (pass 10, closed 2026-12-17)

**Backend:** `endpoints/scheduling.py` (~1,900 L), `services/scheduling_service.py`
(~5,000 L)
**Frontend:** `modules/scheduling`
**Prior audit:** `docs/module-audit/scheduling.md` (iteration 19) — SCH-1 (self-
escalation), SCH-2 (self-signup guards), SCH-3 (DoS), SCH-4 (`shift_officer_id` +
hours-report join) fixed; SCH-5 (swap accept-path), SCH-6 (`manual_hours` + FKs)
left open.

---

## Pass 10 (2026-12-15 to 2026-12-17) — a line-by-line read, out of rotation: 18 fixed, 3 built to owner decisions, 8 with the owner, 2 open (closed, not complete)

The owner asked for a complete line-by-line review of the shifts module. It
is read in tranches, and this section is added to as each one is finished.
**A file not listed under Scope has not been read in this pass.** Nothing
here says those files are clean.

### How the pass ended (2026-12-17)

The pass ran for the 48 hours the owner set and stopped there. **It did not
finish the module.** Read in this pass: all of `scheduling_service.py`; the
standing-shift, shift-eligibility, pre-shift work, member shift-release,
signup-sheet waiting-list, seat-clearance and outside-shift services;
`endpoints/scheduling.py` from line 150 and the outside-shift routes; the
request classes in `schemas/scheduling.py`; seven scheduled tasks
(`run_shift_pattern_generation`, `run_swap_offer_expiry`,
`run_shift_auto_checkout`, `run_shift_reminders`,
`run_end_of_shift_checklist_reminders`, `run_end_of_shift_summary`, and
the query and message half of `run_post_shift_validation`); and the shift
models as tranche 11 lists them.

**Not read in this pass:**

- every frontend file of the scheduling module;
- `shift_completion_service.py` and the shift evaluation services;
- the history-import services, apart from the two undo functions changed
  for SCH2-84;
- the scheduling widget and module-configuration services;
- the response classes in `schemas/scheduling.py`;
- `endpoints/scheduling.py` lines 1 to 150;
- the sending half of `run_post_shift_validation`;
- the comments and relationships of the models tranche 11 read by column.

Where the findings stand:

- **Fixed and merged (18):** SCH2-71, 72, 75, 76, 80, 82, 85, 86, 88, 89,
  91, 92, 93, 94, 96, 97, 98 and 100.
- **Built to an owner decision and merged (3):** SCH2-84 (#5388), SCH2-90
  (#5386), SCH2-99 (#5387). Each left choices the owner may want
  otherwise; they are listed under the finding in
  `docs/KNOWN_LIMITATIONS.md` → Pass 10.
- **Decided by the owner, not built (7):** SCH2-73, 74, 79, 81, 83, 87
  and 95.
- **Waiting on the owner (1):** the part of SCH2-100 that was not fixed.
- **Open (2):** SCH2-77 and SCH2-78.

The next finding id is SCH2-101.

### Tranche 12 — three owner decisions built

No new code was read. On 2026-12-16 the owner's decisions on SCH2-84,
SCH2-87, SCH2-90, SCH2-95 and SCH2-99 were recorded (#5377). Three were
built:

- **SCH2-90 (#5386).** `cancel_shift` locks the shift, reads its
  attendance with a locking read and refuses when any member has a
  check-in, a check-out or minutes, naming them within the 300-character
  limit. The close-out attendance and call saves refuse a cancelled shift.
  The three event stand-down callers pass `standing_down_for_event` and
  still cancel. Tests in `test_scheduling.py` and
  `test_shift_closeout_attendance_snapshot_staleness.py`, each red first;
  the stale-snapshot case uses two sessions.
- **SCH2-99 (#5387).** `run_shift_reminders` no longer copies the CC on
  members' emails and sends each copied address one roster summary per
  shift, with duplicate addresses removed. Tests in
  `test_shift_reminder_apparatus_and_stamps.py`.
- **SCH2-84 (#5388).** A `before_flush` hook in `models/training.py`
  clears `Shift.shift_officer_id` when the officer's seat is deleted,
  declined, cancelled, given to another member or moved to another shift.
  The history-import undo deletes seats in bulk, which the hook does not
  see, so both of its paths call `clear_officers_of_seats_about_to_go`
  first. Tests in `test_shift_officer_leaves_crew.py`. The undo suite
  could not be run in the review workspace; it passed in the pull
  request's CI.

SCH2-87 (the named colleague accepts a two-way exchange first) and SCH2-95
(a scheduled task retries a failed evaluation-credit re-sync) were not
built. The first changes a public route's flow and the second adds a
background task.

### Scope — tranche 1

Read in full, at `6c9b759`:

- `backend/app/api/v1/endpoints/scheduling.py`, lines 860 to 5702: every
  route and its gate. Lines 1 to 860 (the shared helpers and `_enrich_shifts`)
  were read only where pass 9's delta touched them.
- `backend/app/services/sheet_waitlist_service.py` and
  `backend/app/services/seat_clearance_service.py`.
- Every hunk of `backend/app/services/scheduling_service.py` since pass 9
  (`9cc243d7..6c9b759`): the medical clearance gate, the officer-seat gate,
  the date-move regrade, the waiting list's promotion and its email limit,
  the sheet-follows-its-event rule and the trainer-seat rule.
- From those, into the code they call: `_trainable_seat`,
  `set_training_seats`, `move_to_training_seat`, `get_member_visible_shifts`,
  `_roster_locked_error`, `StandingShiftService.end_claim` and
  `ShiftEligibilityService.get_eligible_positions`.

### Scope — tranche 2

`backend/app/services/scheduling_service.py`, lines 494 to 1760, read in
full: the shared helpers, notification backbone, seat and position helpers,
the enrichment helpers, `create_shift`, standing-claim application, the
shift lists and the member-visible filter. No defect confirmed in that
stretch.

### Scope — tranche 3

`backend/app/services/scheduling_service.py`, lines 1760 to 3763, read in
full: the open-shift filters and claimable shifts, the calendar-feed token,
automatic generation and its skip notice, the apparatus check-in lookup, the
shift-officer sync, the driver and clearance regrades on a shift edit,
`update_shift`, `delete_shift`, the roster deadline, late signup,
`cancel_shift` and the attendance add, list and update.

Found there: SCH2-80 (fixed, #5275) and SCH2-81 (since sent to the owner,
see below). SCH2-79 came from
the automated security review of #5257. Two low candidates are noted and
not yet confirmed: `cancel_shift` reads the shift without the row lock a
signup takes, and `cancel_shift`, `update_shift` and `delete_shift` run swap
clean-up and waiting-list promotion after their commit inside the same
`try`, so a failure there would report an error for a change that was saved.

#### SCH2-80 — LOW/MED — The generation skip notice missed schedulers by rank — ✅ FIXED (#5275)

`scheduling_service.py` (`notify_generation_skips`). The recipient list was
built from position rows. A request resolves `scheduling.manage` through
positions and the rank's default grants, and the chief officer, captain and
lieutenant ranks grant it. A scheduler by rank alone was not told. The list
now resolves through `user_has_permission`. Test:
`test_scheduling_generation_fixes.py` →
`test_a_scheduler_by_rank_alone_is_told`, committed first and red before the
fix.

#### SCH2-79 — LOW/MED — flagged for the owner; SCH2-81 — MEDIUM — flagged for the owner

Both are written up in `docs/KNOWN_LIMITATIONS.md` → Pass 10. SCH2-81 was
open; its checks turned out to be a policy question (one officer named on
two overlapping shifts), so it went to the owner. Its one unambiguous part,
the seat recording the officer as their own assigner, is fixed in #5311
(`test_the_roster_records_who_named_the_shift_officer`, red first).

### Scope — tranche 4

`backend/app/services/scheduling_service.py`, lines 3763 to 5700, read in
full: the check-in and signup windows, member check-in and check-out,
attendance removal, the week and month lists, the summary, shift calls,
templates and their checklist links, patterns, generation from a pattern in
full, and the driver-seat helpers. `_validate_assignment_candidate` was read
as far as the training-seat branch.

#### SCH2-75, SCH2-76 — NIT — ✅ FIXED (#5297)

The three stale texts are corrected. `finalize_shift` now works out each
gate under its override too and records what the override let it past in
`last_finalize_waived_checks` and `last_finalize_waived_reports`; the route
audits from those. Tests: `test_shift_trainee_report_requirement.py` →
`TestAnOverrideIsRecordedOnlyWhenItWaivedSomething`, `TestTheCloseOutAudit`,
red first.

#### SCH2-82 — LOW — The summary's week and month counts included cancelled shifts — ✅ FIXED (#5309)

`get_summary` counted every shift row in the period. Both period counts now
exclude cancelled shifts; the all-dates figure is unchanged because the
setup guide reads it to tell whether a first shift exists. Test:
`test_scheduling.py` → `test_summary_periods_leave_out_a_cancelled_shift`,
red first.

#### SCH2-83 — LOW — flagged for the owner

The same three counts include signup sheets while the hours figure beside
them is duty shifts only. In `docs/KNOWN_LIMITATIONS.md` → Pass 10.

Noted and not yet confirmed as a finding: `cancel_shift`, `update_shift`,
`delete_shift` and `generate_shifts_from_pattern` each run follow-up work
(swap clean-up, waiting-list promotion, standing claims) after their commit
inside the same `try`. `apply_standing_claims` guards its own errors; the
others are to be read.

### Scope — tranche 5

`backend/app/services/scheduling_service.py`, lines 5700 to 7947, read in
full: the rest of `_validate_assignment_candidate`, `create_assignment`,
`update_assignment`, `delete_assignment`, `confirm_assignment`,
`decline_assignment`, the training-seat helpers, the outreach RSVP sync,
waiting-list promotion, the decline notice and the waiting list's email
limit.

The candidate noted in tranches 3 and 4 (follow-up work after a commit) was
followed through. Each follow-up helper guards its own failure by rolling
back and logging, with one exception (SCH2-85). The rollback itself was the
second defect (SCH2-86).

#### SCH2-84 — MEDIUM — flagged for the owner

`shift.shift_officer_id` is set by `create_assignment` for the officer seat
and by the shift form, and is cleared by nothing: not `decline_assignment`,
`delete_assignment`, `update_assignment` to another seat, nor the time-off
vacate. `_is_shift_officer` in the endpoint file reads only that column, so
a member no longer on the crew passes `_authorize_shift_management`. In
`docs/KNOWN_LIMITATIONS.md` → Pass 10.

#### SCH2-85 — LOW/MED — A failed evaluation-credit re-sync failed a saved seat change — ✅ FIXED (#5321)

`_resync_evaluation_credit` ran after the commit in `update_assignment` and
`delete_assignment` with no guard, inside the caller's `try`. An error there
was returned as the seat change's error although the change was saved. In
the fix it rolls back, logs and reports failure, and `update_assignment`
reloads the row. Test: `test_a_failed_credit_resync_does_not_fail_the_seat_change`,
red first.

#### SCH2-86 — LOW/MED — A follow-up's rollback left a saved decline or new seat unreadable — ✅ FIXED (#5330)

The swap clean-up and the RSVP and waiting-list sync roll back when they
fail. That expires the assignment `decline_assignment` then reads and
`create_assignment` returns, and an expired row cannot load under asyncio.
A saved decline came back as an error; a saved seat failed when the route
serialized it. In the fix both reload the row (`_reload_if_expired`), the
decline reads its ids once, and the two create routes reload the signed-in
member, whom the same rollback expires (found by the automated review of
#5330). `confirm_assignment` has no follow-up that rolls back. Tests: `test_scheduling.py` →
`test_a_failed_swap_clean_up_does_not_fail_the_decline` and
`test_a_new_seat_can_be_read_after_a_follow_up_rolled_back`, red first.

Still to follow through from the earlier note: the same pattern in
`cancel_shift`, `update_shift` and `delete_shift`.

### Scope — tranche 6

`backend/app/services/scheduling_service.py`, lines 7947 to 13230, read in
full: the assignment, swap, confirmation and time-off notices,
`create_swap_request`, the exchange and handover helpers,
`review_swap_request`, `respond_to_swap_offer`, the open-swap list and
`pick_up_open_swap`, the vacated-seat swap clean-up, `cancel_swap_request`,
the offer expiry sweep, time off (create, review, cancel, the seats an
approval cancels), the leave-driven cancellation, availability and trade
candidates, the hours, position, history, coverage and call-volume reports,
`get_my_shifts` and shift compliance.

#### SCH2-87 — MEDIUM — flagged for the owner

A two-way exchange (`target_user_id` and `requesting_shift_id` both set) is
decided by `review_swap_request` alone. `respond_to_swap_offer` refuses it,
`cancel_swap_request` is the requester's, and a participant cannot review.
`_notify_swap_request` still tells the colleague "Please review and
respond". In `docs/KNOWN_LIMITATIONS.md` → Pass 10.

#### SCH2-88 — LOW/MED — The SCH2-86 defect on the swap, time-off and leave paths — ✅ FIXED (#5359)

`review_swap_request`, `respond_to_swap_offer`, `pick_up_open_swap` and
`review_time_off` run `_cancel_swaps_for_vacated_seats` after their commit
and return the request; `create_time_off` runs the supervisor notice. Each
of those follow-ups rolls back when it fails, which expires the row
returned and the signed-in member the route reads next. To be fixed with
the two reload helpers once #5330, which adds the route one, has merged.

#### SCH2-89 — LOW/MED — A member's cancel can overwrite a decision made at the same moment — ✅ FIXED (#5350)

`cancel_swap_request` and `cancel_time_off` read the request without a
lock; the deciding paths lock it. A cancel that read first wrote CANCELLED
over an approval whose seat had moved, or over time off whose approval had
cancelled the member's seats. In the fix both take the row lock and read
the row again. Tests: `test_cancel_reads_the_swap_as_it_now_stands` and
`test_cancel_reads_the_time_off_as_it_now_stands`, red first.

#### SCH2-90 — LOW — flagged for the owner

`cancel_shift` does not look at attendance. `add_attendance` refuses a
cancelled shift and `finalize_shift` refuses one too, so attendance already
on the shift stays in the pending side of `get_member_month_totals` and
`get_member_shift_history` for good. In `docs/KNOWN_LIMITATIONS.md` →
Pass 10.

#### SCH2-91 — LOW/MED — Approving time off cancels seats on shifts already worked — open

`_cancel_conflicting_assignments` cancels every active seat on an
unfinalized shift inside the request's dates. Nothing stops a request for
past dates, so approving one drops the member from shifts they worked that
await close-out. `cancel_member_assignments_in_range`, the leave path,
starts no earlier than today for this reason. Fix to follow.

Noted, not findings: `get_availability` has no caller. The coverage report
counts community outreach signup sheets as shifts owed coverage, where the
hours figures leave them out; whether that is wanted was not established.

### Scope — tranche 7

Read in full: `backend/app/services/scheduling_service.py` from line 13230
to its end (the close-out state and saves, `reopen_shift`, the pass-down
log, the trainee draft reports and the finalization notice), which
completes that file; `standing_shift_service.py`;
`shift_eligibility_service.py`; `pre_shift_work_service.py`.

#### SCH2-91 — LOW/MED — ✅ FIXED (#5354)

Recorded in tranche 6. In the fix `_cancel_conflicting_assignments` starts
no earlier than the department's today. Test:
`test_approved_time_off_leaves_a_shift_already_worked`, red first.

#### SCH2-92 — MEDIUM — Ending a standing series released dates without the roster lock — ✅ FIXED (#5355)

`_withdraw_member` called `delete_assignment` with no actor, which is the
manager default. `withdraw_from_shift` passes `_roster_actor(current_user)`.
In the fix the release passes the same actor. Test:
`test_ending_a_series_releases_dates_as_the_member_not_as_a_manager`, red
first.

#### SCH2-93 — LOW/MED — A refused date left an ended standing series running — ✅ FIXED (#5355)

`StandingShiftService.end_claim` set `is_active = False`, released the
dates, and committed at the end. `delete_assignment` rolls back on a
refusal, which undid the unflushed change and expired the claim the loop
and the route's audit went on to read. In the fix the end is committed
first, as `create` commits the claim before its seating loop, and the loop
and the audit read values taken beforehand. Test:
`test_the_end_is_committed_before_any_date_is_released`, red first.

#### SCH2-88 — widened

`reopen_shift` commits and then calls `sync_credit_for_shift` inside the
same `try`, unguarded: the SCH2-85 shape. It also reads the shift without
the lock `finalize_shift` takes.

#### SCH2-90 — two more ways in

`save_closeout_attendance` and `save_closeout_calls` check `is_finalized`
and not the shift's status, so they write attendance and calls to a
cancelled shift that `add_attendance` refuses. `PreShiftWorkService.review`
approves a session whose shift was cancelled after it started. Both belong
to the SCH2-90 decision.

Noted, not findings: `shift_eligibility_service.py` and
`pre_shift_work_service.py` gave nothing new. An officer may approve more
pre-shift minutes than the session ran (up to 24 hours); whether that is
wanted was not established.

### Scope — tranche 8

Read in full, with nothing found: `member_shift_release_service.py` and
`sheet_waitlist_service.py`.

#### SCH2-88 — ✅ FIXED (#5359)

In the fix, `review_swap_request`, `respond_to_swap_offer`,
`pick_up_open_swap`, `create_time_off`, `review_time_off`, `cancel_shift`
and `update_assignment` reload the row they return, the eight routes over
them reload the caller, and `finalize_shift` and `reopen_shift` re-sync
evaluation credit through a guarded helper. The leave-driven cancellation
returns counts, not rows, and needed no change. Tests: three in
`test_scheduling.py`, red first; the swap answer, pick-up, cancel-shift
and update-assignment reloads share the tested helper and have no test of
their own.

### Scope — tranche 9

Read in full:

- `backend/app/services/external_shift_hours_service.py` and the routes
  over it in `endpoints/external_shift_hours.py`.
- `backend/app/api/v1/endpoints/scheduling.py`, lines 150 to 860: the
  authorization helpers, `_enrich_shifts` and the member-visibility
  helpers. Nothing found.
- In `backend/app/schemas/scheduling.py`, every request class. The response
  classes were not read line by line.
- In `backend/app/services/scheduled_tasks.py`:
  `run_shift_pattern_generation`, `run_swap_offer_expiry`,
  `run_shift_auto_checkout`, and `run_post_shift_validation` as far as the
  message it builds. Its sending half, `run_shift_reminders`,
  `run_end_of_shift_checklist_reminders` and `run_end_of_shift_summary`
  were not read.

#### SCH2-94 — LOW/MED — The SCH2-86 defect on logged outside shifts — ✅ FIXED (#5361)

`ExternalShiftHoursService.create`, `update_own`, `approve`, `reject` and
`restore` commit and then notify officers or re-sync evaluation credit. A
failure there rolled the session back and expired the row being returned
and the caller, or propagated out of a decision that had been saved: the
officer was told the approval failed, and a second try was refused because
the entry was no longer pending. In the fix the re-sync runs through a
guarded helper, the row and the caller are reloaded, and a failed re-sync
is written to the audit log. Tests: two in
`test_external_shift_approval.py`, red first. `delete_own`'s re-sync after
the delete is unguarded and was left.

#### SCH2-95 — LOW/MED — Evaluation credit left wrong by a failed re-sync is never retried — FLAGGED

Raised by an automated review of #5361 and confirmed against the code:
no scheduled task re-runs the credit sync after a failure; it runs only
from a member's or officer's own action. A retry is a new background task and was not built. In
`docs/KNOWN_LIMITATIONS.md` → Pass 10.

#### SCH2-96 — LOW — Template, pattern and shift fields were wider than their columns — ✅ FIXED (#5362)

`ShiftTemplateCreate/Update`, `ShiftPatternCreate/Update` and
`ShiftCreate/Update` took a `name`, `color`, `category` and
`apparatus_type` of any length, any string as a time of day, and a negative
`duration_hours` or `min_staffing`. An over-long value was refused by the
database and answered as a general 400; `25:99` fits the five-character
column, was stored, and stopped generation from that template. The fix is
schema only. Tests: `test_scheduling_schema_bounds.py`, red first (16 of
18). The Text columns' free-text fields were left without a cap.

#### SCH2-97 — LOW/MED — The post-shift prompt counted the whole crew as needing reports — ✅ FIXED (#5363)

`run_post_shift_validation` counted every crew member the shift's officer
had not written a report about. `missing_trainee_reports` (owner decision,
2026-10-29) asks for one per member in a training seat, whoever files it.
An officer with four firefighters and no trainee was told four reports
were still needed. In the fix the task's batch queries follow that rule.
Tests: two in `test_shift_scheduled_tasks.py`, red first.

### Scope — tranche 10

Read in full, in `backend/app/services/scheduled_tasks.py`:
`run_shift_reminders` and `run_end_of_shift_checklist_reminders`.

#### SCH2-98 — LOW/MED — A draft end-of-shift check read as done in the officer's prompt — ✅ FIXED (#5369)

`run_post_shift_validation` counted any `ShiftEquipmentCheck` row against a
checklist. `EquipmentCheckService.is_check_completed` says a saved draft is
still outstanding, and the crew's own end-of-shift reminder follows it. A
checklist opened and saved unfinished was left off the officer's list of
outstanding ones. The prompt's query now leaves drafts out. Test: one in
`test_shift_scheduled_tasks.py`, red first.

#### SCH2-99 — LOW — A CC'd address gets one copy of the shift reminder per crew member — FLAGGED

`run_shift_reminders` passes `cc_emails` on every recipient's email. In
`docs/KNOWN_LIMITATIONS.md` → Pass 10.

### Scope — tranche 11

Read in full:

- `run_end_of_shift_summary` in `backend/app/services/scheduled_tasks.py`.
- The shift models in `backend/app/models/training.py`: `Shift`,
  `ShiftAttendance`, `ShiftPreWorkSession`, `ShiftCall`, `ShiftAssignment`.
  For `ShiftTemplate`, `ShiftTemplateEquipmentCheck`, `ShiftPattern`,
  `ShiftPatternOccurrence`, `ShiftWaitlistEntry`, `ShiftSwapRequest`,
  `ShiftTimeOff`, `StandingShiftClaim` and `BasicApparatus`, the columns,
  foreign keys, indexes and unique constraints were read; their comments
  and relationships were not. Nothing found: every `SET NULL` key is
  nullable, and the one-row-per-member rules the services rely on
  (attendance, assignment, waiting list) each have their unique constraint.

#### SCH2-100 — MEDIUM — A shift finalized late never sent its crew the summary — ✅ FIXED (#5376), one part flagged

`run_end_of_shift_summary` waits for finalization by default
(`require_finalized`) but selected only shifts that **ended** inside the
lookback (four hours by default). A shift its officer finalized later, the
next morning for example, matched on no run, and nothing else sends the
summary. The task now also admits a shift **finalized** inside the lookback,
if it was created before it ended.

That last condition came from review of the first version of the fix: the
history import writes finalized shifts for past dates with `finalized_at`
set to the time of the import, and without it every imported shift would
have sent its crew a summary. Tests: two in `test_shift_scheduled_tasks.py`,
each red first; the import case is modelled by a shift created after its
end, not by running the importer.

Flagged: a shift entered by hand after it ended and closed out late still
sends no summary. In `docs/KNOWN_LIMITATIONS.md` → Pass 10.

Noted, not a finding: `Shift.apparatus_id`, `Shift.station_id` and
`StandingShiftClaim.apparatus_id` carry no foreign key (the model says
"future"), so nothing at the database stops one pointing at a deleted
apparatus.

The owner answered five of the flagged findings on 2026-12-16 (SCH2-84, 87,
90, 95 and 99); each answer is recorded in its entry in
`docs/KNOWN_LIMITATIONS.md` as "not yet built".

Noted, not findings: `ShiftTemplate.duration_hours` and
`ShiftPattern.rotation_days` are stored and no backend code reads them.
`run_shift_auto_checkout` looks back two hours, so a longer scheduler
outage leaves a member checked in until the shift is finalized, which
settles it. Its check-out reminder is a bell notice only.

Not read yet: `shift_completion_service.py`, the shift evaluation services,
the history-import services, the widget and module-config services, the
response classes in `schemas/scheduling.py`, the sending half of
`run_post_shift_validation`, lines 1 to 150 of the endpoint file (imports
and constants), and all of the frontend.

### Fixed — backend

#### SCH2-71 — LOW/MED — A shift's crew, attendance and calls were readable when the shift was not — ✅ FIXED (#5257)

`endpoints/scheduling.py` (`get_attendance`, `list_shift_assignments`,
`list_shift_calls`, `get_call`). `GET /shifts/{id}` runs
`_ensure_member_can_view_shift`, which refuses a member who holds no seat on
the shift, is not its officer and could not sign up for it. The list and the
calendar apply the same rule. The four reads beside the detail were gated on
`scheduling.view` alone, so the same member read that shift's crew, their
check-in times and its calls by sending its id. They now resolve the shift
and apply the detail's rule: 404 outside the department (the three list
routes answered an empty list before), 403 for a shift the detail refuses.

Tests: `test_scheduling_shift_visibility.py` →
`test_a_shifts_sub_resources_follow_its_detail_visibility` (four routes) and
`test_a_sub_resource_of_a_shift_outside_the_department_is_not_found`. Red
before the fix: each route answered.

#### SCH2-72 — LOW/MED — An assigner could staff a shift the schedule would not show them — ✅ FIXED (#5257)

`endpoints/scheduling.py` (`list_shifts`, `_member_visible_shifts`,
`_ensure_member_can_view_shift`) and `scheduling_service.py`
(`get_member_visible_shifts`). Everyone but a `scheduling.manage` holder was
judged on their own signup eligibility. A holder of `scheduling.assign`
alone, and the Community Outreach Manager (`scheduling.assign_outreach`) on a
signup sheet, passed `_authorize_shift_management` for a shift the list, the
calendar and the detail refused them. `get_shift` already hands the platoon
roster to `_may_assign_on`, behind a gate those callers could not pass.
Every seeded position that holds `scheduling.assign` also holds `manage`, so
the first case needs a custom position; the outreach manager is seeded with
the sheet grant and no `manage`. Whoever may assign on a shift now sees it:
`scheduling.assign` every shift, the sheet grant every signup sheet and no
duty shift.

Fixed with SCH2-71, because that fix alone would take the crew list from an
assigner this fault hides the shift from.

Tests: same file, six cases from
`test_an_assigner_opens_a_shift_they_could_not_sign_up_for` to
`test_the_sheet_grants_shift_list_keeps_every_signup_sheet`. Red before the
fix.

### Flagged — owner decisions (mirrored in KNOWN_LIMITATIONS.md)

#### SCH2-73 — LOW/MED — A training seat is never held to medical clearance — FLAGGED

`scheduling_service.py:6136` (`_validate_assignment_candidate`). The
clearance gate runs only when `training_base is None`, and the settings
refuse a training seat in the gated list. Under block, a member who is not
cleared for duty is refused the driver seat and seated in the driver
training seat beside it, by signup, by assignment or by
`move_to_training_seat`. `seat_clearance_service` reports gated seats only,
so the trainee carries no badge either. Whether a trainee riding the
apparatus needs the clearance the seat they train for needs is the
department's call, and the owner's decisions of 2026-12-14 do not say.

#### SCH2-74 — LOW — The signup picker offers a seat the clearance gate will refuse — FLAGGED

`endpoints/scheduling.py:5040` (`get_eligible_positions`) and the open-shift
and bulk answers. Nothing that tells a member which seats they can take
reads clearance; only the write does. Under block, a member who is not
cleared is shown a gated seat as open, taps it and is refused. The trainer
rule is taken out of the same offer by `trainer_gated_seats` for exactly
this reason (pitfall #29). Hiding the seat would tell the member nothing
they are not told on the tap, but it would also show them their own
clearance on the calendar, which under the "Determination only" setting may
be more than the department meant them to see there.

### Open — not fixed in this tranche

SCH2-75 and SCH2-76 were listed here and are fixed in #5297; see tranche 4.

- **SCH2-77 — LOW — A swap request for a specific shift is filed without
  checking the requester could work it.** `create_swap_request` validates a
  two-way exchange and a one-way offer when they are filed, but not a
  request that names only a shift; `review_swap_request` refuses it later.
  Raised by the automated review of #5257, which widened whose picker lists
  such shifts from `scheduling.manage` to `scheduling.assign` as well.
- **SCH2-78 — LOW/MED — An attendance-only walk-on cannot open the shift
  from My Shifts.** `ShiftDetailPanel` reads the crew unguarded in its
  `Promise.all`, so the 403 SCH2-71 now returns fails the whole panel for a
  member who checked in without a seat and could not have signed up.
  Admitting on an attendance record was tried in #5257 and removed on
  security review: `member_check_in` is bounded only by the check-in window
  while roster-only check-in is off, and finalize approves no row. The fix
  is in the panel: show the member's own attendance and say the crew is
  not shown.

### Verified good ✅

- **Gates:** every route from line 860 on carries `require_permission` or
  resolves its target through `_authorize_shift_management`,
  `_authorize_assignment_management` or the caller's own id.
  `check_endpoint_permissions.py --strict` reports 0 errors over 2,463
  handlers.
- **Clearance is read in three places and nowhere else:** the candidate
  check, the officer-seat sync and the date-move regrade. Each caller that
  can name another member is either `scheduling.manage` (shift create and
  edit, swap review, generation) or passes `clearance_withheld_from`
  (`create_assignment`, `update_assignment`). An exchange is checked at
  creation by `get_eligible_positions`, which does not read clearance, so a
  member cannot probe a colleague's by proposing a trade. The pickers read
  none.
- **Every `ShiftAssignment` row** is created by `create_assignment`, the
  officer sync or generation, and each runs the candidate check or the
  clearance gate directly.
- **The sheet-only grant:** `set_training_seats` and `move_to_training_seat`
  refuse a signup sheet in the service, so the grant reaches no training
  seat whatever the route's docstring says (SCH2-75).
- **The waiting list:** the count is a locking read under the sheet's lock,
  the seat and the place change hands in one transaction, a refused
  promotion puts the row back with its original time, and
  `_promote_sheet_waitlist` restores the override flags the endpoint audits
  from.
- **Ending a standing series** releases only dates after the department's
  today, so withdrawing without the member's roster bound cannot reach a
  locked roster; a finalized shift refuses every actor.

### Completion gate

- `flake8`, `black --check` and `isort --check-only` are clean on the three
  changed Python files; `mypy` is clean on the endpoint file.
- The 400-odd backend test files that mention shifts or scheduling ran
  against MariaDB 10.11: 10,988 passed. Nine onboarding failures and four
  migration-test errors in that run came from the local database having been
  created with `utf8mb4_general_ci`; with the collation CI uses they pass.
- No frontend file changed, so the frontend gate was not run in this
  tranche.
- No route was added, so the pitfall 30a registries do not change.

---

## Pass 9 (2026-12-11) — training seats on a shift, and pass 8's open list: 5 fixed, 1 flagged

### Scope

The delta since pass 8 (`30d8c73c6..origin/main`) on the scheduling paths:

- **Training seats** (`a80959370`, `83b905d98`, `590fa3000`, `45f510100`,
  `3aaeb6ddc`). The training review (B18 pass 9) checked the two new routes'
  gates and locks and left the rest to this pass. Read in full:
  - the endpoint changes in `scheduling.py`: both new routes, the crew count
    in `_enrich_shifts` and the eligible-positions answer;
  - every hunk of `scheduling_service.py`: `training_seat_on_shift`,
    `open_positions_by_shift`, the open-shift filter, the candidate check's
    training branch, `_settle_training_seat`, `_trainable_seat`,
    `_trainee_counts`, `set_training_seats`, `move_to_training_seat` and the
    coverage report;
  - `shift_eligibility_service.py` (`get_training_seat_programs`,
    `_training_seat_grants`), `utils/positions.py`, the schemas, the model
    column and the printed roster;
  - the frontend: `TrainingSeatsSection`, the `ShiftDetailPanel` changes,
    `shiftBoard.ts`, `staffingGaps.ts`, `ShiftSeatList`, `PhoneDaySheet` and
    `positionLabels.ts`.
- **Outreach wording** (`1afe115a6`, `ea19003b8`, `4c4cd146d`). Only the
  `scheduling_service.py` hunks and `shift_wording.py` were read. The senders,
  `scheduled_tasks.py`, the event-side cancellation and the template
  migration were covered by the notifications review (B11 pass 9) and were
  not re-read here.
- `bbf03db5e` and the B2 pass 9 changes to `DriverExceptionsPanel` and
  `DriverBlockedDialog` were reviewed by the apparatus review and were not
  re-read.

The pass then went through pass 8's open list and the older open items.
Every other reader of a shift's crew strength was grepped for a trainee being
counted as crew (the class `83b905d98` fixed in four places). Each fix has a
test that was red on the unfixed code. No existing test's assertion changed.

### Fixed — backend

#### SCH2-65 — LOW/MED — The scheduling widget counted a trainee as crew — ✅ FIXED

`backend/app/services/scheduling_widget_service.py` (`summarize`). The
widget's open-seat and future-gap figures measured every active assignment
against the shift's required seats, so a driver trainee filled the empty crew
seat. A two-seat shift with one firefighter and one trainee read as staffed.
The shift list, the calendar, the staffing-gap list and the coverage report
leave trainees out, and `83b905d98` fixed those four but not the widget. The
gap figures now count crew only. "On duty today" is a headcount and still
counts the trainee.

Test: `test_scheduling_widgets.py` → `test_a_trainee_does_not_fill_a_crew_gap`.
Red before the fix (`open_slots` was 0).

#### SCH2-66 — LOW/MED — An edit of the training fields alone could take a trainee out of the training slot — ✅ FIXED

`scheduling_service.py` (`update_assignment`, line 6315). `_settle_training_seat`
keeps a member in a training seat in a training slot, filed against their own
enrollment. It ran only when the edit named a seat. A `PATCH
/assignments/{id}` carrying only `is_training: false` or another
`training_program_id` was stored as sent. That skipped close-out's
trainee-report gate and the swap rules that read `is_training`, or filed the
shift against an unrelated program, which is the hole `83b905d98` closed for
the assign form. The frontend does not send such an edit; the API accepts
one. An edit of those fields on a member who stays in a training seat is now
settled the same way. A crew seat's training flag edits as before.

Tests: `test_training_shift_seats.py` → `TestWhatPassNineFound` →
`test_an_edit_cannot_take_a_trainee_out_of_the_training_slot` (red before the
fix) and `test_a_crew_members_training_fields_still_edit` (guards the
boundary; passed before and after).

#### SCH2-67 — LOW — A refused move left its added training seat in the transaction — ✅ FIXED

`scheduling_service.py` (`move_to_training_seat`, line 6670). The move adds a
training seat and flushes it, then calls `update_assignment`. On a finalized
shift, or one past the roster deadline for an assigner, `update_assignment`
refuses with an early return and no rollback, so the added seat stayed in the
session's transaction. The docstring says a refusal takes the seat with it.
Over HTTP the request's own rollback did that, so no seat reached the
database, but any caller that committed next would have kept it. The move now
asks `_roster_locked_error` before adding anything, as `set_training_seats`
does.

Test: `TestWhatPassNineFound` → `test_no_training_seat_is_left_on_a_finalized_shift`.
Red before the fix. A cancelled shift was also tried and is not a bug:
cancelling a shift cancels its assignments, so the move is already refused
before any seat is added.

### Fixed — frontend

#### SCH2-68 — LOW — Open Shifts' Sign Up / Join button was about 32px tall on a phone — ✅ FIXED

This was pass 8's open item. `OpenShiftsTab.tsx` line 356 now carries
`touch:min-h-11`. Test: `OpenShiftsTab.test.tsx` → "gives the sign-up button a
44px touch target on a phone or touch screen". Red before the fix.

#### SCH2-69 — LOW — After the close-out wizard finalized a shift, a failed re-read was silent — ✅ FIXED

This was pass 8's other open item. `ShiftDetailPanel.tsx` (line 1838) re-read
the shift with a bare `.then(setShift)`. A failed read was an unhandled
rejection. The officer was told nothing, and the panel went on drawing the
shift as open, with Close out still offered. It now says the shift was closed
out but could not be refreshed. An empty answer keeps the shift already shown
rather than putting `null` into state, as `refreshAssignments` does.

Test: `ShiftDetailPanel.p9.test.tsx`, a new file with the wizard stubbed.
Red before the fix: the rejection was reported as unhandled and no toast was
shown.

### Flagged (`KNOWN_LIMITATIONS.md` → "Scheduling — Decisions From App Review B19 Pass 9")

- **SCH2-70 (LOW) — A trainee keeps a training seat after their enrollment
  ends.** The seat is granted at signup or assignment and never re-checked.
  No enrollment status change reads a training seat. A member who completes
  the program stays a trainee beside the qualified driver, and close-out asks
  for a trainee report against the finished program.

SCH2-39 to SCH2-44 are unchanged: the files behind them have no change since
pass 8. The pass 6 flags SCH2-5 to SCH2-13 were not re-read.

### Open (LOW, recorded here only)

- **Training seats:**
  - Unchecking a training-seat type removes every seat of that type. When one
    of two driver training seats is taken, the checkbox is disabled, so the
    empty one cannot be removed from the panel.
  - The panel offers training seats for the driver and officer only. The
    server accepts any seat the shift or department defines.
- **From pass 6, still present:**
  - Call Volume prints raw incident-type slugs and raw week and month
    periods.
  - `ShiftTemplatesPage.tsx` casts with `as unknown as` (lines 105 and 142).
  - The check-out locking (SCH2-15) has no concurrency test.

### Verified good ✅

- **Gates:** both new routes need `scheduling.assign` or being the shift's
  officer (`_authorize_shift_management`, `_authorize_assignment_management`).
  Both are org-scoped, audited and recorded in the permissionless-route
  baseline with that reason. `check_endpoint_permissions.py --strict`
  reports 0 errors over 2,439 handlers, 117 of them in `scheduling.py`.
- **Pitfall #27:** `set_training_seats` and `move_to_training_seat` lock the
  shift row. The candidate check counts training seats with a locking read
  under that lock. `_trainee_counts` is a locking read.
- **Pitfall #14:** `get_training_seat_programs` filters the enrollment and the
  program by organization. The move resolves the assignment and the shift in
  the caller's organization.
- **Enrollment rule:** the enrollment check runs even when an exchange waives
  qualifications. An officer's override never grants a training seat.
- **Swaps:** an exchange, a handover, an offer and an open pick-up all refuse
  a seat marked `is_training`, so no swap moves a training seat to another
  member. SCH2-66 keeps that flag set on every training seat.
- **Crew counts:** trainees are left out of crew strength by the shift list
  (`attendee_count`), the open-shift filter, open seats, the coverage report,
  the printed roster heading, the calendar status, the staffing-gap list and,
  since SCH2-65, the widget. The driver check matches seat names exactly, so
  `training:driver` never reads as the driver seat.
- **Pitfall #20 and #12:** `training_positions` has one stored shape, written
  through `normalize_training_positions`, always as a fresh list.
- **The frontend** takes each seat's token from the server and never builds
  one. Its handlers report a failed write, and a failed re-read goes through
  `refreshAssignments`, so a saved write is not reported as failed (SCH2-55).
  The phone calendar hides the standing-shift shortcut after a training-seat
  signup.
- **Sweeps:** the capacity-locking, org-scoping, LIKE, CSV, account-status,
  log-call-shape, import-time-clock and permissionless-route tests pass.

### Completion gate

- **Backend:**
  - `flake8`, `black --check` and `isort --check-only` are clean on the four
    changed Python files.
  - `mypy_ratchet.py` reports 0 errors, matching the baseline.
  - `check_endpoint_permissions.py --strict` reports 0 errors and 0
    warnings.
  - The 198 scheduling, shift, standing, seat, swap, widget, outreach, leave
    and sweep test files ran serially with `DB_NAME=intranet_test`: 2,836
    passed.
  - The new database tests are in an `integration` class. The unit
    selection collects none of them (pitfall #30b).
- **Frontend:**
  - `typecheck`, `typecheck:tests` and `eslint src --max-warnings 0` are
    clean.
  - `src/modules/scheduling`, `src/pages/scheduling` and
    `ShiftTemplatesPage.test.tsx`: 85 files, 1,387 tests passed.
  - The build is clean. The initial bundle is 404.7 KB, within the 407.0 KB
    budget.
- `prettier --check` is clean on every changed file.
- No route was added, so the pitfall 30a registries do not change.

## Pass 8 (2026-12-05) — standing claims, attendance edits, double approvals and the screens pass 7 left open: 14 fixed, 0 new flags

### Scope

The pass first read what is new since pass 7:

- `0e95f5e54`: a member on leave can sign themselves up for a shift, and
  rosters mark them;
- `328ac7526`: an outreach sheet is called an event in its buttons and
  messages.

It then worked through pass 7's open list, and confirmed TR2-33 (raised by
the training review) without changing it. Both reads were delegated, and
every finding was re-checked against the code before it was recorded. Each
fix has a test that was red on the unfixed code. SCH2-49 to SCH2-54 are
unused.

### Fixed — backend

#### SCH2-45 — MED — A refused standing-claim seat dropped the shift's other claims, and could answer 500 — ✅ FIXED

This was pass 7's open MED item.

**Failure.** A claim refused by the driver block made `create_assignment`
roll the session back, which expired the new shift and every claim.

- The next claim read an expired attribute.
- The error was swallowed, so the later members were never seated.
- `create_shift` then answered a 500 for a shift that had already been saved.

**Fix.** It is narrower than the savepoint pass 7 proposed, which would not
have helped, because `create_assignment` commits and rolls back the outer
transaction itself.

- `apply_to_shift` now copies out every claim's plain values before the first
  seat.
- `apply_standing_claims` reloads an expired shift before seating it and
  before returning it.
- No other assignment path's transaction handling changes.

Test: `test_standing_claim_refusal_session.py`.

#### SCH2-46 — LOW/MED — An attendance edit kept a stale duration, and read unlocked — ✅ FIXED

Clearing a check-out (or a check-in) kept the duration computed from the old
pair, and every hours total went on counting it.

- A duration that came from the broken pair is now cleared. A duration
  entered by hand, or one sent with the clear, is kept.
- The edit now locks the shift, then the attendance row, in the order that
  `add_attendance` and `finalize_shift` use. An edit can no longer pass the
  finalized check while a close-out is snapshotting the hours.

Test: `test_shift_attendance_update_duration.py`.

**Follow-up (PR #4977 review, edbe196d9).** The first version cleared the
duration whenever an edit broke a stored pair. Close-out stores manually
credited hours beside the shift's scheduled start and end, so after a reopen,
clearing either end erased the officer's credit. The edit now clears only a
duration equal to the whole minutes of the stored pair, which is what every
computing path writes; a figure that differs is kept. One case stays
ambiguous without a schema change: a credit equal to the full scheduled
length looks exactly like a derived duration, and is cleared as one. Test:
`TestManualCloseOutHours` in the same file, which builds the row through
`finalize_shift(manual_hours=...)` and `reopen_shift`.

#### SCH2-47 — LOW/MED — Two approvals of one shift report both ran its progress — ✅ FIXED

This was pass 7's open item. A status change now takes the organization lock,
then the report lock, in the order `_reject_deleting_a_used_call_type` uses,
so the call-type race test still passes.

Two details matter here:

- The locking re-read comes after the plain read, which would otherwise put
  the stale status back.
- `update_report` reads the training config before the lock, because a
  department's first config read commits.

Test: `test_shift_report_double_approval.py` covers two reviewers and a
double-submitted draft.

#### SCH2-48 — NIT — Two `# noqa: E712` in the leave lookups — ✅ FIXED

### Fixed — frontend

#### SCH2-55 — MED — An accepted write was reported as failed when the re-read after it failed — ✅ FIXED

This affected `ShiftDetailPanel` confirm, decline, sign-up, withdraw and
assign. The panel said the write had failed, put the row back, and did not
refresh the board. It now says the change was saved but the crew list could
not be refreshed.

#### SCH2-56 — MED — The evaluation page could paint the evaluation the officer had left — ✅ FIXED

A slower load landed last. Autosave then filed the previous member's form
under the new member. Only the newest load is used now.

#### SCH2-57 and SCH2-58 — LOW/MED — The close-out wizard, Platoons and Position Roster rendered nothing on a failed load — ✅ FIXED

Each now shows the failure with Try again.

#### SCH2-59 and SCH2-60 — LOW/MED — Stale responses — ✅ FIXED

These are Position Roster's picker, the outside-shift review's filter and the
apparatus summary's period. Each now uses only the newest load. Before this,
the pending view could fill with counted entries that each had a Reject
button.

#### SCH2-61 — LOW — The shift edit form's labels were not tied to their inputs — ✅ FIXED

#### SCH2-62 to SCH2-64 — LOW — Outreach wording and the on-leave note — ✅ FIXED

- The seat list now says "event" on an outreach sheet.
- The on-leave signup note now also shows when a role must be chosen.
- The edit form on an outreach sheet now reads "Edit Event".

### Flagged

No new flags. SCH2-39 to SCH2-44 are unchanged.

TR2-33 (from the training review) is confirmed. Shift Compliance's rolling
window cuts on the day of the month (`_compute_period_bounds`), and it also
holds the start day to the 28th. A reference date of the 31st therefore starts
on the 28th. Both points belong to the same owner decision.

### Open (LOW, recorded here only)

- The Open Shifts Sign Up / Join button is about 32px tall on a phone.
- After a close-out is finalised, the shift re-read drops a failure silently.

### Verified good ✅

- **Leave and signup rules:**
  - `allow_on_leave` applies only to self-signup.
  - Officer assignments, standing claims and swaps still refuse a member on
    leave, and approved time off still refuses every path.
- **Leave queries:** the on-leave marking, the swap notices and the
  platoon-roster split all use org-scoped, batched leave queries.
- **Outreach naming:** it is text only, with no logic change.
- **Update payloads:** they clear with `null`. Withdraw uses `useConfirm`.
  Writes are guarded against double submit.
- **Sweep tests:** pitfalls #14, #15, #25, #27, #32, #33 and #40 pass.

### Completion gate

- **Backend:**
  - `flake8`, `black` and `isort` are clean on the changed files.
  - `mypy_ratchet.py` reports 0 errors.
  - `check_endpoint_permissions.py --strict` reports 0 errors.
  - The 90 scheduling, shift and standing test files, plus the race, leave
    and sweep tests, ran serially: 1,739 passed.
- **Frontend:**
  - `typecheck`, `typecheck:tests` and `eslint src --max-warnings 0` are
    clean.
  - 84 files, 1,351 tests passed.
  - The build is clean. The initial bundle is 407.0 KB, the same as main.

## Pass 7 (2026-12-01) — shift reports, close-out, outside shifts, history import and the screens pass 6 left unread: 10 fixed, 6 flagged

### Scope

Pass 6 named what it did not read. This pass read it:

- the backend:
  - `shift_completion_service.py` (reports, review, drafts);
  - the shift evaluation, evaluation-template and preceptor-link services;
  - outside shift hours (`external_shift_hours_service.py`);
  - shift history import;
  - standing shifts, pre-shift work, member release and eligibility;
- the frontend:
  - ShiftDetailPanel, ShiftCloseoutWizard, ShiftReportsTab, ShiftCheckInPage;
  - the shift evaluation and print pages;
  - PositionRosterPage, SchedulingPlatoonsPage;
  - the planning, close-out and history-import administration pages;
  - the External* outside-shift components;
  - the ShiftSettingsPanel below its general section.

Both reads were delegated, and every finding was re-checked against the code
before it was recorded. Each fix has a test that was red on the unfixed code.

### Fixed — backend

#### SCH2-29 — MED — A shift report gave attendance to a member who had given up their seat — ✅ FIXED

A report on a member with no attendance row falls back to their assignment and
records attendance from it. The fallback took any assignment, so a declined,
cancelled or no-show member was given attendance by the report (reproduced),
which shift-count requirements and the member-hours figures then counted. The
crew list (`get_shift_crew_status`) already offered only members who held a
seat. The fallback now accepts only an assigned or confirmed seat. Test:
`test_shift_completion_report_attendance.py`.

#### SCH2-30 — LOW/MED — An attendance edit stored a negative duration — ✅ FIXED

`ShiftAttendanceUpdate.duration_minutes` was bounded only by the 32-bit range,
so `-600` was stored (reproduced) and subtracted from every hours total. It is
now 0 to 48 hours, close-out's ceiling for manual hours. Test:
`test_shift_attendance_update_bounds.py`.

#### SCH2-31 — LOW/MED — A member's edit of an outside shift could land on an approval — ✅ FIXED

`update_own` and `delete_own` read the entry unlocked. An officer approving a
pending 8-hour entry while the member saved 24 hours left the edit deciding
from "pending", so it did not send the entry back for review and wrote 24 hours
onto the approved row. Both now read with a lock that refreshes the row, as
the review paths do (pitfall 27). Test: `test_external_shift_member_edit_locking.py`.

#### SCH2-32 — LOW — One oversized cell turned a history import upload into a 500 — ✅ FIXED

`read_csv` let `csv.Error` escape (a cell over the 128 KiB field limit, a NUL
byte). It is not a `ValueError`, so the route answered "An unexpected error
occurred". It is now refused with a reason. Test:
`test_shift_history_import_read_csv.py`.

### Fixed — frontend

#### SCH2-33 — MED — Shift settings could be saved as the defaults over the department's own — ✅ FIXED

A failed settings load fell back to the browser's mirror or the built-in
defaults with no sign anything was wrong, and Save, a whole-object write, then
put them over the department's custom positions and apparatus and resource
defaults. Reset deleted the department-wide settings on a single tap. The
panel now loads fail-closed: a failure is shown with Try again, Save and Reset
are off until the settings load, and Reset asks first. Tests:
`ShiftSettingsPanel.test.tsx` → "will not save defaults over settings it could
not load", "asks before resetting".

#### SCH2-34 — MED — A failed crew load read as an empty crew — ✅ FIXED

ShiftDetailPanel showed a failed load as "No crew assigned yet" with an
invitation to sign up, and close-out built its "add hours for members who
didn't check in" list from the same empty crew. The failure is now shown with
Try again, and close-out is not offered until the crew loads. Test:
`ShiftDetailPanel.p7.test.tsx` → "says the crew could not be loaded".

#### SCH2-35 — MED — Shift Reports showed a failed load as "All reports have been reviewed" — ✅ FIXED

The same class as SCH2-24, in the tab rather than the page pass 6 fixed. A
failed load left the list empty under the empty state; a reviewer by role
arriving on the queue started on their own reports, and that first answer
landing last put their own reports under the queue's heading. A failure is now
shown with Try again, and only the newest load writes the list. Tests:
`ShiftReportsTab.test.tsx` → "says the reports could not be loaded", "shows
the queue, not the list it replaced".

#### SCH2-36 — LOW/MED — A report's crew could be the previous shift's — ✅ FIXED

Picking a second shift before the first's crew arrived put the first shift's
crew under the second. The server skipped every one of them, the toast said
"already reported", and the draft was deleted. Only the shift picked last
writes the crew. Test: "shows the crew of the shift picked last".

#### SCH2-37 — LOW — Editing an overnight shift added 24 UTC hours — ✅ FIXED

The sibling of SCH2-20, in the edit form. A 19:00 to 07:00 shift saved on the
night the clocks go back ended at 06:00. The end is now the next calendar day
at its own wall-clock time. Test: "keeps an overnight end at its own
wall-clock time across a clock change".

#### SCH2-38 — LOW — The reviewer comment box had no label — ✅ FIXED

Flagging a report requires a note, and its box was named only by its
placeholder. The label is now tied to it.

### Flagged — owner decisions (`KNOWN_LIMITATIONS.md`)

- **SCH2-39 (MED) —** A shift report on a finalized shift still records
  attendance for a member who held a seat but has none, which credits the
  shift after its close-out.
- **SCH2-40 (LOW/MED) —** A `scheduling.manage` officer can approve or restore
  their own outside shift.
- **SCH2-41 (LOW/MED) —** Logging an outside shift has no idempotency key; with
  approval off, a double submit credits the hours twice (pitfall 36).
- **SCH2-42 (LOW/MED) —** A submitted shift evaluation can be rewritten by any
  `training.manage` holder or the shift's officer, with no history, and is
  then attributed to them.
- **SCH2-43 (LOW) —** A report's hours are overwritten from attendance while an
  officer-edited call count is kept.
- **SCH2-44 (LOW) —** Flagging an approved report keeps its credit while hiding
  it from the trainee.

### Open (recorded here only)

- **MED — A refused standing-claim seat expires the session.**
  `create_assignment` rolls the whole session back on a refused seat (driver
  block, seat not granted). `apply_to_shift` then reads expired objects, the
  error is swallowed, and every later claim, and every later shift in a
  pattern run, gets no standing seats. `create_shift` can then answer a 500
  for a shift already committed, inviting a retry and a duplicate. The fix is
  a savepoint in place of the full rollback, which changes the transaction
  handling of every assignment path and needs its own change.
- **LOW/MED — Two approvals of one shift report can both run its progress.**
  `review_report` and `update_report` read the report unlocked, so a double
  click or two reviewers in batch review both see it as unreleased and both
  run the deferred progress; a competency can rise twice. Locking the report
  first was tried and reverted: report edits must take the organization lock
  before the report (the order `_reject_deleting_a_used_call_type` uses), and
  a report-first lock deadlocked `test_call_type_deletion_race.py`. The fix
  needs the lock order of every path through the deferred progress worked
  out first.
- `update_attendance` reads the attendance and the shift unlocked, and clearing
  one end of a check-in/check-out pair keeps the old duration.
- ShiftDetailPanel: a failed re-read after a successful write reports the
  write as failed and reverts the optimistic status.
- The shift evaluation page can paint a slower previous evaluation's form; the
  close-out wizard renders nothing when its load fails; Platoons and Position
  Roster render nothing on a failed load and Position Roster has no stale
  guard; the outside-shift review and apparatus summary have no stale guard.
- The shift edit form's labels are not tied to their inputs.

### Verified good ✅

- **Routes:** shift completion needs `training.manage` or the shift's own
  officer; role reviewers are confined; reports stay hidden from trainees until
  approved; evaluation templates, history import, platoons and the outside
  agency and unit lists have gates that match what they do.
- **Org scoping:** every by-id read checked is org-scoped (reports, shifts,
  outside entries, import drafts and rows, templates, standing claims,
  pre-shift sessions, preceptor links), and client-supplied ids are checked
  in-org (#14c).
- **Locking and idempotency:** report duplicates use a savepoint and a locking
  re-read; a preceptor link is single-use under a lock; import commit locks the
  draft and has a unique source ledger; pre-shift work and close-out lock the
  shift first; outside-shift reviews lock the entry.
- **Timezones:** report and outside-shift future-date checks, the
  standing-claim day/night split and link expiry use the department's zone.
- **Frontend:** ShiftCheckInPage explains a closed check-in and confirms an
  early check-out; the outside-shift form sends `|| undefined` on create and
  `blankToNull` on edit; history import shows only the backend's analysis and
  confirms Commit and Discard; staffing gaps and the planning summary show
  failures; no native dialogs or backdrop closes in scope.

### Completion gate

- Backend:
  - `flake8`, `black --check` and `isort --check-only` on the changed files:
    clean.
  - New tests: 4 files, each red on the unfixed code.
  - The 50+ test files exercising the changed services (shift reports,
    outside shifts, history import, attendance): 1,340 passed.
- Frontend:
  - `npm run typecheck` and `npm run typecheck:tests`: clean.
  - `eslint src --max-warnings 0` and `prettier --check`: clean.
  - `vitest run` on the scheduling pages and module: 1,317 passed in 81 files.
- Docs link check: 0 broken links.

---

## Pass 6 (2026-11-26) — swaps, check-out, time off, declines and the scheduling screens (15 fixed, 9 flagged)

Pass 5 read the update payloads. This pass read how a seat moves (swaps, pick-ups,
declines, time off, finalize), member check-in and check-out, pattern generation and
the swap-expiry task, then the board, Create Shift, templates, requests and report
screens. Backend candidates were reproduced against the real test database first;
every fix has a test that failed on the unfixed code.

### Flagged (in `docs/KNOWN_LIMITATIONS.md` → "Scheduling — Decisions From App Review B19 Pass 6")

| Id      | Severity | Finding                                                                                                                      |
| ------- | -------- | ---------------------------------------------------------------------------------------------------------------------------- |
| SCH2-5  | MEDIUM   | A self check-out has no cap: checking out days late credits days of hours (reproduced: a 12-hour shift, 120 hours).          |
| SCH2-6  | MEDIUM   | Approving time off still cancels seats on past shifts that are not yet finalized, retroactively.                             |
| SCH2-7  | MEDIUM   | Two claims at once on overlapping shifts can double-book a member; each shift's lock covers only its own seats.              |
| SCH2-8  | LOW/MED  | If the template load fails, Create Shift offers the built-in Day/Night/24hr templates as if none were configured.            |
| SCH2-9  | LOW/MED  | A supervisor's time-off list hides their crew's decided requests, which the count includes (pitfall 29).                     |
| SCH2-10 | LOW      | The coverage report counts outreach shifts, which the other duty figures exclude.                                            |
| SCH2-11 | LOW      | Call Volume's "Avg Response" is a mean of per-period averages, not of calls.                                                 |
| SCH2-12 | LOW      | The reports page is gated by `scheduling.manage`; its endpoints need `scheduling.report` (Availability `scheduling.assign`). |
| SCH2-13 | LOW      | A seat moved by a swap keeps the previous holder's `confirmed_at`.                                                           |

### Fixed — backend

- **SCH2-14 (MED): a member who had once declined a shift could not take a seat on it
  by swap.** A declined or cancelled row stays behind, and the one-row-per-member key
  refused the seat being rewritten to them, so picking up an open swap, accepting an
  offer or an officer's approval answered "an unexpected error occurred"
  (reproduced). The inactive row now goes first, as `create_assignment` already did.
- **SCH2-15 (MED): check-out read the shift and the attendance row unlocked.** Two
  check-outs at once both computed and wrote the duration. Both rows are now locked
  and the attendance re-read under the lock (pitfall 27).
- **SCH2-16 (MED): approving time off cancelled the member's seat on a shift already
  finalized**, whose hours were credited (reproduced). Finalized shifts are skipped.
- **SCH2-17 (MED): a member could decline a seat on a finalized or cancelled shift**
  (reproduced) and decline a seat that was no longer active. Both are refused; a second
  decline answers with the declined seat.
- **SCH2-18 (MED): a pattern accepted negative days on or off**, so "2 on, -2 off"
  made a zero-day cycle that generation divided by. Both fields are now `ge=0`.
- **SCH2-19 (LOW/MED): the swap-expiry task read pending offers unlocked**, so a
  pick-up committing in between had its APPROVED overwritten with "Expired
  automatically". The read now locks and re-reads (no regression test: the race needs
  two connections).

### Fixed — frontend

- **SCH2-20 (MED/HIGH): Create Shift built the end time from the template's times,
  not the ones sent.** Custom 08:00–16:00 on the Night template was saved as a
  32-hour shift ending the next afternoon, and the preview showed the template's
  times. The end date now follows the custom times (hours and minutes), the preview
  shows them, and an overnight end is set to the same wall-clock time on the next day
  instead of 24 UTC hours later, which was an hour off on the night the clocks change.
- **SCH2-21 (MED): Create Shift kept a stale template list.** A template created,
  deactivated or deleted on the templates page stayed missing from, or still offered
  by, Create Shift until a full reload; the server then refused the stale one. Every
  change there now drops the store's cached list.
- **SCH2-22 (MED): the board drew whichever response came last**, so two quick steps
  forward, or a poll after navigating, could leave one month's shifts under the next
  month's header. Only the newest request writes the board.
- **SCH2-23 (LOW/MED): saving call types did not update the pickers.** The labels
  were mirrored into the store but not the ordered list four pickers read.
- **SCH2-24 (LOW/MED): Shift Completion Reports showed a failed load as "No reports
  filed yet"**, and a double tap on Acknowledge reported success then failure. A
  failure is now shown with Retry (a 403 on the officer's list still reads as empty),
  Acknowledge is guarded, and the shift date is formatted.
- **SCH2-25 (LOW): the templates page showed a failed load as "No Templates Yet"**,
  inviting an admin to recreate them. It shows the error with Retry.
- **SCH2-26 (LOW): Open Shifts painted whichever date's answer came last** while a
  year was typed. Only the newest load paints.
- **SCH2-27 (LOW): the board's first day and its Today button used the device's
  clock**, not the department's day the board rings. Both now use the department's
  day, as does the calendar's opening date.
- **SCH2-28 (LOW): Decline on My Shifts and Cancel on Requests could each be sent
  twice.** Both are guarded.

### Open (recorded here only)

- Call Volume's type chips print raw incident-type slugs, and week and month periods
  are printed raw ("2026-11-22", "2026-11").
- `ShiftTemplatesPage` casts between `ShiftTemplateRecord` and `ShiftTemplate` with
  `as unknown as` in two places; the two types should be reconciled.
- The check-out locking (SCH2-15) has no concurrency test, for the same reason as
  SCH2-19.

### Verified good ✅ (this pass)

- Wire casing: every scheduling response is snake_case and every frontend type read
  matches.
- The scheduling store guards in-flight loads by account and settings generation and
  shares the settings request; a failed settings load does not cache the fallback.
- Template and pattern forms send null for cleared fields on update, seats as
  `{position, required}`, and event metadata as a dict (pitfall 20).
- Shift times go through `localToUTC(tz)`; the reports page formats date-only values
  in UTC; reflow tables carry `data-label`; no native dialogs or backdrop closes.
- Swap approval, pick-up and accept-offer lock request then shift and re-validate the
  candidate; signups lock the shift and count with a locking read.

### Not read (scope, stated plainly)

ShiftDetailPanel, ShiftCloseoutWizard, ShiftReportsTab, ShiftCheckInPage, the shift
evaluation screens, PositionRosterPage, SchedulingPlatoonsPage, the administration
hub, planning, closeout and history-import pages, and the External* components. The
ShiftSettingsPanel body below its general section, the notifications and call-type
settings cards, and most of the frontend service beyond normalization were skimmed
only.

### Completion gate (pass 6)

| Check                                                   | Result                                                             |
| ------------------------------------------------------- | ------------------------------------------------------------------ |
| `flake8` / `black` / `isort` (changed files)            | ✅ clean                                                           |
| mypy ratchet                                            | ✅ 0 errors, matching the baseline                                 |
| `check_endpoint_permissions.py --strict`                | ✅ 0 warnings                                                      |
| new backend tests                                       | ✅ 8; 7 failed on the unfixed code (the repeat-decline guard held) |
| scheduling, shift, swap, time-off and pattern tests     | ✅ 3,064 passed, 1 skipped                                         |
| `npm run typecheck` / ESLint (changed files) / Prettier | ✅ clean                                                           |
| scheduling frontend tests                               | ✅ 1,670 passed in 127 files; 11 new tests, each failed first      |

---

## Pass 5 (2026-10-24) — three update routes accepted a null they could not store (3 fixed)

Lens for this pass: the update-payload contract (omit = keep, `null` = clear, a value =
set), driven through the real handlers with the method B18 used on training. A test reads
each `PATCH` route's request and response schemas from the application's own OpenAPI
document, builds a row from the model, and sends `null` for every field the request
schema accepts. A field must be **refused** (exactly 400 or 422, value unchanged, row
still readable) when its column is NOT NULL or its response field cannot hold `None`, and
must **clear** otherwise. Seven routes: shifts, attendance, calls, templates, patterns,
assignments and basic apparatus. 67 cases; 7 failed.

Also checked: all 108 scheduling endpoints carry an auth dependency (an AST scan of the
router found none without `require_permission` or `get_current_user`), and the three
`PUT` settings routes (`/settings`, `/eligibility/settings`, `/dashboard/widget-preferences`)
type their fields non-Optional, so a null is already a 422. Shifts, attendance, templates
and patterns, which route through `reject_null_for_required`/`apply_updates` from the
earlier passes, came back clean in every case.

### SCH2-2 — LOW/MED — a null on three basic-apparatus fields answered 500 — ✅ FIXED

`PATCH /scheduling/apparatus/{id}` wrote the payload with a bare `setattr` loop. `name`,
`unit_number` and `apparatus_type` are NOT NULL, so each failed at the flush (500, the
session rolled back). **Fixed** by writing through `apply_updates`, with the `ValueError`
returned as 400.

### SCH2-3 — LOW/MED — a null on three call fields was stored and made the call unreadable — ✅ FIXED

`incident_type`, `cancelled_en_route` and `medical_refusal` are nullable columns behind
response fields that are plain `str` / `bool`. `update_shift_call` wrote the payload with
`setattr`, so a null was committed and every later read of that call failed response
validation (500) until the row was repaired by hand. **Fixed** in two places: the service
writes through `apply_updates` (which also reports a field the model lacks instead of
dropping it), and `ShiftCallUpdate` (now inheriting `RefusesNull`) refuses a null on those three fields with a 422. The
frontend `ShiftCallUpdate` type already excludes null for them, so the app's own form
could not send one; the exposure was a direct client holding `scheduling.manage`.

### SCH2-4 — LOW — a null seat on an assignment was acknowledged and ignored — ✅ FIXED

`update_assignment` popped a null `position` from the payload on purpose ("a null cannot
clear a NOT NULL seat, so it means leave the seat alone"). The effect was a 200 for a
request that changed nothing, which is the mirror image of the bug the update contract
exists to prevent: the caller is told it worked. A null now reaches
`reject_null_for_required` and answers 400 like every other required field. The only
caller of `update_assignment` is the endpoint, and the one UI use sends a seat or leaves
it out, so no existing flow depended on the old behaviour. A seat that is not on the
shift is still refused, which a new test pins.

### Not done

- **`PATCH /shifts/{id}/closeout/attendance` and `/closeout/calls`** take their own
  request bodies rather than an update schema and are not in the derived test.
- **The harness is a copy of the one in `test_training_update_endpoints_integration.py`**
  (B18, PR #3659, merged), with only the route table and fixture names changed. It should
  move to a shared test helper that both files import.
- The other five checklist dimensions were not re-run beyond the auth scan above; passes
  1–4 stand, and SCH-5 (swap accept-path) and the SCH-6 residual stay flagged as before.

**Completion gate (pass 5):** `flake8 app/ tests/` 0 · `black --check app/ tests/` clean ·
`isort` clean on the changed files · `mypy` on the three changed modules clean ·
`check_route_permissions.py --strict` 0 errors · no frontend change · new file
`test_scheduling_update_endpoints_integration.py` 71 pass (7 of the 67 derived cases failed
before the three fixes) with 2,398 other tests selected by
`sched|shift|assign|apparatus|call_track|position|model_updates|capacity` · 0 selected
under the unit job's marker expression.

---

## Pass 4 (2026-08-09) — invariants re-verified, no code change

Re-verified: **SCH-7** `create_template`/`update_template` validate the client
`apparatus_id` in-org (`apparatus_ref_exists`); **SCH-8** `_get_apparatus_map`
called with both args (no `TypeError` 500); SCH-1/2/3/4/6 hold; update-bypass clean
(`model_dump(exclude_unset=True)`, FK re-validation on `update_shift`);
`scheduling_service.py` E712-free; latent-500 lens clear (shift enum fields typed
in the request schemas).

Open items unchanged: **SCH-5** (swap accept-path re-validation + approver identity
— a swap-workflow design change, not a drive-by) and **SCH-6 residual** (validate
`station_id`/`template_id` _if/when_ the station link is wired — conditional on a
feature not yet built).

**Completion gate (pass 4):** no code changed; `flake8` 0 · `black --check` clean ·
`tsc --noEmit` n/a.

---

## Pass 3 (2026-08-09) — verified clean; latent-500 clears; 7 E712 swept

Re-verified: **SCH-7** — `create_template` validates the client `apparatus_id` in-org
via `apparatus_ref_exists` → "Apparatus not found" (service 1704; `update_template`
mirrors it); **SCH-8** — `get_active_shift_for_apparatus` returns `Optional[Shift]`
(no 500). SCH-1/2/3/4/6 hold; SCH-5 stays flagged.

**Latent-500 lens clears:** the shift enum columns (`assignment_status`,
`pattern_type`, `position`, `status`) are all properly typed / validated in the
`scheduling.py` request schemas — **0** free-string→ENUM fields.

### SCH2-1 — NIT — 7 boolean-column E712 swept — ✅ FIXED

`scheduling_service.py` carried 7 `== True/False  # noqa: E712` comparisons
(`Shift.is_finalized` ×3, `ShiftPattern.is_active`, `MemberLeaveOfAbsence.active` ×2,
`TrainingRequirement.active`) — all boolean columns; converted to `.is_(...)`, now
E712-free.

### Still flagged (unchanged)

- **SCH-5** — swap accept-path re-validation + approver identity (a design change to
  the swap workflow, not a drive-by). **SCH-6 residual** — validate `station_id`/
  `template_id` if/when the station link is wired.

**Completion gate (pass 3):** `flake8` 0 · `black --check` clean · `tsc --noEmit`
n/a (no frontend change) · scheduling tests **109 passed** (DB-free; the `db_session`
errors are the known no-MySQL fixture failures — this module is DB-heavy).

---

## Pass 2 (2026-08-08) — six-lens sweep

Re-verified pass-1 (SCH-1–4, SCH-6; SCH-5 still flagged). Update-bypass is clean
(all update endpoints use `model_dump(exclude_unset=True)`; `ShiftAssignmentUpdate`/
`ShiftAttendanceUpdate` omit `user_id`; `update_shift` re-validates
`shift_officer_id`/`apparatus_id`). **2 fixes.**

### SCH-8 — MED — `GET /apparatus/{id}/active-shift` 500'd on its success path — ✅ FIXED

`get_active_shift_for_apparatus` called `service._get_apparatus_map(
current_user.organization_id)` — but the signature is `_get_apparatus_map(self,
organization_id, apparatus_ids)` with **no default** for `apparatus_ids` (every
other of its four call sites passes both). So the moment an apparatus actually had
an active shift, the enrichment call raised `TypeError` → uncaught `500`. **Fix:**
pass `apparatus_ids=[shift.apparatus_id] if shift.apparatus_id else []`, matching
the other call sites.

### SCH-7 — LOW — `create_template` / `update_template` stored a client `apparatus_id` unvalidated — ✅ FIXED

`create_shift` validates a client `apparatus_id` in-org via `apparatus_ref_exists`;
the template create/update paths funneled straight into `_crud_create`/`_crud_update`
with no such check. A template's `apparatus_id` is stamped onto **every** shift
`generate_shifts_from_pattern` produces, so a foreign id persisted a dangling FK
and silently dropped the min-staffing/checklist wiring on the generated shifts.
Not a read-leak (apparatus enrichment resolves via the org-scoped
`resolve_apparatus_display_map`, so a foreign id renders blank), hence LOW — but the
standard XC-1 shape. **Fix:** the same in-org `apparatus_ref_exists` guard on both
template paths. Swept an adjacent `is_active == True  # noqa: E712` to `.is_(True)`.
2 regression tests (create + update reject a foreign apparatus).

**Flagged (unchanged):** SCH-5 (swap accept-path re-validation + approver identity —
workflow design, KNOWN_LIMITATIONS). Lenses 2–5 clean: name-map reads are fed only
by org-scoped, create-validated ids; swap/time-off/assignment by-id all filter
`organization_id`. Latent-500 otherwise clean (endpoints wrap service `str(e)` in
`_safe_detail`).

---

## Scope

Tier B: the two open findings. The HIGH self-service escalation/guard/DoS issues
were closed and re-confirmed; XC-3 on the manager paths is solid. Two useful
verifications this pass ruled out phantom findings; the real SCH-6 gap
(`manual_hours` user_id) was fixed and SCH-5 stays flagged as a design change.

## Findings

### SCH-6 — MEDIUM/LOW — `finalize_shift` manual-hours user not org-validated (+ apparatus FK) — ✅ FIXED

- **`finalize_shift` `manual_hours[].user_id` (the real gap).** Finalization
  creates a `ShiftAttendance` row for each manual-hours entry using a
  client-supplied `user_id` with no in-org check — so a foreign user id gets an
  attendance/hours row on **this** org's shift. Now validated via the existing
  `_user_in_org`; a foreign id rejects with "One or more members are not in your
  organization" before any row is written. (The `hours` value is **already**
  bounded at the schema — `ManualHoursEntry.hours: Field(gt=0, le=48)` — so the
  audit's "trusts a client-supplied manual_hours override" concern on the _value_
  is already closed; the gap was the _user_.)
- **`apparatus_id` on `create_shift` / `update_shift`.** Stored a client-supplied
  `apparatus_id` unchecked; it drives the min-staffing lookup. Now validated in-org
  via the shared `is_in_org` (defense-in-depth — `_get_apparatus_map` is already
  org-scoped, so it was backstopped). `station_id` is an unwired "future"
  placeholder column with no reads, so validating it would be a no-op; `template_id`
  is not a `Shift` field (it lives on `ShiftPattern`, validated via the org-scoped
  `get_template_by_id`).

**2 regression tests added** (foreign apparatus on create; foreign manual-hours
user on finalize).

### SCH-5 — MEDIUM — Swap accept-path re-validation & self-approval — ✅ RESOLVED (security review SCH-15 pass 2, 2026-08-28)

When a swap is _accepted_ by the counterparty (vs. manager approval), the target
shift's current state (capacity, cancellation, finalization) is not re-validated at
accept time, and the accept path's approver-identity check is looser than the
manual-review path. Closing it is a behavior change to the swap-accept workflow
(what to re-check, and whether an accept should be blocked on a now-full/cancelled
target) — a design decision, not a drive-by. Recorded in `KNOWN_LIMITATIONS.md`.

**Resolved by a later redesign:** `respond_to_swap_offer` (added 2026-08-24)
replaced the general swap-accept path with a narrower one-way-offer accept;
every two-way exchange still goes exclusively through the manager-review path
above, which already re-validates and enforces separation of duties. The
one-way accept path re-validates capacity/cancellation/finalization at accept
time and enforces a strict identity check on the responder. See
`docs/security-review/SCH-15-scheduling.md` → Pass 2 and the corrected entry
in `KNOWN_LIMITATIONS.md`.

## Verified good ✅ (re-confirmed / phantom findings ruled out)

- SCH-1/2/3/4 all hold (self-signup officer-promote guarded by `not self_signup`;
  cancelled/finalized/past-date rejected on self-signup; generation capped at 366;
  `shift_officer_id` org-validated + hours-report `User` join org-scoped).
- **Not a finding — error sanitization:** the service returns `str(e)` on the
  exception path in ~15 methods, but every endpoint wraps it in
  `_safe_detail(...)` → `safe_error_detail(ValueError(error))`, which strips
  SQL/paths — so unlike NOTIF-2/FORM-7 there's no live raw-error leak here.
- **Not a finding — manual `hours` bound:** already `Field(gt=0, le=48)` at the
  schema.

## Documentation

`docs/module-audit/scheduling.md` updated: SCH-6 resolved (manual-hours user +
apparatus); SCH-5 stands.

## Future development

1. ~~**SCH-5** — re-validate the target shift at swap-accept time and tighten the
   accept-path approver-identity check.~~ ✅ Resolved 2026-08-24 by the
   `respond_to_swap_offer` redesign; confirmed by security review SCH-15 pass 2
   (2026-08-28).
2. **SCH-6 station_id/template_id** — validate if/when the station link is wired up.

## Completion gate

| Check                     | Result                                                                                                                                                  |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `flake8` (service + test) | ✅ 0 violations                                                                                                                                         |
| `black --check`           | ✅ formatted                                                                                                                                            |
| `tsc --noEmit`            | ✅ n/a — no frontend change                                                                                                                             |
| backend tests             | ✅ `test_scheduling_org_scoping` **2 passed** (new). `test_scheduling.py` is DB-backed (70 errors, all the no-MySQL fixture — unchanged from baseline). |
