# Scheduling Module — Developer Reference

Routes, API endpoints, data model and frontend architecture for the
scheduling module. What the module does and how departments use it is on
[Scheduling Module](Module-Scheduling).

## Pages

| URL                               | Page                                      | Permission                                       |
| --------------------------------- | ----------------------------------------- | ------------------------------------------------ |
| `/scheduling`                     | Scheduling (member page)                  | Authenticated, Scheduling module enabled         |
| `/scheduling/checkin`             | Shift check-in (`?shift=<id>`)            | Authenticated                                    |
| `/scheduling/checkin/print`       | Printable check-in QR                     | Authenticated                                    |
| `/scheduling/shift-reports/print` | Printable shift report (`?id=<reportId>`) | Authenticated (report access checked by the API) |
| `/scheduling/admin`               | Scheduling Administration hub             | `scheduling.manage`                              |
| `/training/log-shift`             | Manual Shift Report (Training module)     | `training.manage`                                |

All `/scheduling` routes also require the Scheduling module to be enabled for
the organization.

### Scheduling tabs

| Tab           | `?tab=`         | Description                                                                        |
| ------------- | --------------- | ---------------------------------------------------------------------------------- |
| Schedule      | `schedule`      | The shift board                                                                    |
| My Shifts     | `my-shifts`     | Upcoming / Past / Hours (incl. Shifts with other departments), confirm/decline     |
| Open Shifts   | `open-shifts`   | Shifts with a seat you are cleared for; signing up puts you straight on the roster |
| Requests      | `requests`      | Swaps, open swaps to pick up, time off                                             |
| Shift Reports | `shift-reports` | Reports about you; with `training.manage`, the ones you write and review           |

### Scheduling Administration pages

| Page                      | URL                                              | Permission          |
| ------------------------- | ------------------------------------------------ | ------------------- |
| Shift Planning (gaps)     | `/scheduling/admin/planning`                     | `scheduling.manage` |
| Shift Templates           | `/scheduling/admin/planning/templates`           | `scheduling.manage` |
| Shift Patterns            | `/scheduling/admin/planning/patterns`            | `scheduling.manage` |
| Shift Close-Out           | `/scheduling/admin/closeout`                     | `scheduling.manage` |
| Scheduling Reports        | `/scheduling/admin/reports`                      | `scheduling.report` |
| Platoons                  | `/scheduling/admin/platoons`                     | `scheduling.manage` |
| Shift History Import      | `/scheduling/admin/history-import`               | `scheduling.manage` |
| History Import review     | `/scheduling/admin/history-import/:importId`     | `scheduling.manage` |
| Imported Sign-ups         | `/scheduling/admin/signup-reviews`               | `scheduling.manage` |
| Who Can Fill What         | `/scheduling/admin/positions`                    | `scheduling.manage` |
| Settings (redirect)       | `/scheduling/admin/settings` (`?tab=` forwarded) | `scheduling.manage` |
| Settings (seven sections) | `/scheduling/admin/settings/<section>`           | `scheduling.manage` |

### Related pages in Inventory

| URL                                                 | Page                                       | Permission                                                                |
| --------------------------------------------------- | ------------------------------------------ | ------------------------------------------------------------------------- |
| `/inventory/checklists/my`                          | My Checklists (`?shift=<id>`)              | see [Inventory](Module-Inventory#equipment-checklists)                    |
| `/inventory/checklists/apparatus-inventory`         | Apparatus Inventory                        | any of `inventory.check_submit`, `inventory.check_view`, `inventory.view` |
| `/inventory/admin/checklists/supply`                | Expiring on Apparatus (supply worklist)    | any of `inventory.check_view`, `inventory.manage`                         |
| `/inventory/admin/checklists/templates/new`         | Equipment Check Template Builder           | `inventory.check_manage`                                                  |
| `/inventory/admin/checklists/templates/:templateId` | Edit Equipment Check Template              | `inventory.check_manage`                                                  |
| `/inventory/admin/checklists/reports`               | Equipment Check Reports                    | `inventory.check_view`                                                    |
| `/inventory/admin/checklists/settings`              | Checklist settings (incl. check-in timing) | see [Inventory](Module-Inventory#equipment-checklists)                    |

---

## API Endpoints

All scheduling routes are under `/api/v1/scheduling` and require the
Scheduling module to be enabled. "Officer" means the shift's own named
officer, who is admitted alongside the listed permission.

### Shifts and calendar

```
GET    /shifts                          # List shifts (scheduling.view)
POST   /shifts                          # Create shift (scheduling.manage)
GET    /shifts/open                     # Open shifts the caller can fill
GET    /shifts/needing-closeout         # Close-out backlog (scheduling.manage)
GET    /shifts/{id}                     # Shift detail; platoon_roster only for assign/manage/officer
PATCH  /shifts/{id}                     # Edit shift (scheduling.manage)
DELETE /shifts/{id}                     # Delete shift (scheduling.manage)
POST   /shifts/{id}/cancel              # Cancel, keeping the record (manage or officer)
POST   /shifts/{id}/reopen              # Reopen a finalized shift
GET    /shifts/{id}/handoff             # Pass-down notes for the next crew
POST   /shifts/{id}/late-signup         # Reopen signup on one shift
DELETE /shifts/{id}/late-signup         # Close it again
GET    /calendar/week                   # Week view (scheduling.view)
GET    /calendar/month                  # Month view (scheduling.view)
GET    /summary                         # Counts, incl. active_templates / active_patterns / shifts_scheduled (week and month counts skip cancelled shifts, 2026-12-15)
GET    /apparatus/{apparatus_id}/active-shift  # Shift currently on an apparatus
```

`GET /shifts/open` takes `start_date` (default: the department's today),
`end_date` (default: 30 days on) and `apparatus_id`. An inverted range or
one longer than 366 days is a `400`. A member gets the seat-level answer: a
shift is listed only when one of its unclaimed seats is a position the
member is cleared for, and shifts the member already holds are left out. A
holder of `scheduling.manage` gets the department-wide staffing-gap view,
judged on required seats. Either way at most 500 candidate shifts in the
window are examined. Every shift response carries its `roster` (seat
occupants), so a month of shifts arrives with its occupants in one request.

A finalized shift is locked: `DELETE /shifts/{id}` refuses it, as it refuses a
shift that has shift completion reports (remove the reports first), and
`POST …/cancel` and `POST …/late-signup` refuse it too. Cancelling keeps the
record (`status` `cancelled`, with who, when and why), so it is the route for a
shift that should not run.

**A finalized shift's roster is locked for every actor** _(2026-12-07, #5019)_.
`_roster_locked_error` returns "Shift was finalized" before it looks at the
actor, so `SignupActor.MANAGER` is exempt from the roster deadline but not
from finalization. `create_assignment` refuses a finalized shift outright
(the records path keeps `require_mutable=False` only for a cancelled one), and
`update_assignment`, `delete_assignment`, `confirm_assignment` and
`decline_assignment` now load the shift `for_update=True` for every actor and
run the lock check, where before they skipped both for `MANAGER`.
`ShiftDetailPanel` mirrors it: `is_finalized` sets `isRosterLocked` and clears
`canAssignNow` and the notes editor, without waiting for settings to load.
Reopen the shift to correct its crew.

**Who can open a shift** _(2026-12-15)_. `scheduling.manage` and
`scheduling.assign` see every shift, and `scheduling.assign_outreach` every
signup sheet. Any other member sees a shift they hold a seat on, are the
officer of, or could sign up for. An attendance record alone opens nothing: a check-in is
the member's own claim. `_ensure_member_can_view_shift` decides it
for `GET /shifts/{id}` and, through `_visible_shift`, for the shift's
assignments, attendance and calls: 404 outside the department, 403 for a
shift the detail route refuses. `_member_visible_shifts` and
`get_member_visible_shifts` apply the same rule to the calendar and the list.

### Signup, assignments and standing shifts

```
POST   /shifts/{id}/signup              # Self-signup (refused during a leave of absence unless settings.clearance allows it; approved time off refuses)
DELETE /shifts/{id}/signup              # Withdraw
POST   /shifts/{id}/waitlist            # Join an outreach signup sheet's waiting list
DELETE /shifts/{id}/waitlist            # Leave it
GET    /shifts/{id}/assignments         # List assignments (scheduling.view, and able to open the shift)
POST   /shifts/{id}/assignments         # Assign member (scheduling.assign or officer)
PATCH  /assignments/{id}                # Edit assignment
DELETE /assignments/{id}                # Remove assignment
POST   /assignments/{id}/confirm        # Member confirms
POST   /assignments/{id}/decline        # Member declines (400 on a finalized or cancelled shift, or a cancelled/no-show seat; a repeat returns the declined seat)
GET    /shifts/{id}/unavailable-members # unavailable_user_ids (on leave/time off/already assigned) + leave_requested_user_ids (undecided leave request on the date; still assignable) (scheduling.assign or scheduling.assign_outreach)
GET    /availability                    # Member availability (scheduling.assign)
GET    /my-shifts                       # Caller's shifts
GET    /my-assignments                  # Caller's assignments, with embedded shift data
GET    /my-hours-history                # Caller's hours (year's months, totals, all time, and `history`: every month on record)
GET    /members/{id}/hours-history      # The same for a member's profile (self, or scheduling.report)
GET    /my-shift-history                # Caller's shifts in a year, own department's and outside, one row each
GET    /members/{id}/shift-history      # The same for a member's profile (self, or scheduling.report)
GET    /standing-shifts/preview         # Preview a standing series
GET    /standing-shifts                 # Caller's standing claims
POST   /standing-shifts                 # Create a standing claim
DELETE /standing-shifts/{claim_id}      # End a standing claim (?release_future=true also gives up its later dates)
GET    /shifts/{id}/standing-claim      # Caller's claim covering this shift
PUT    /shifts/{id}/training-seats      # Set the shift's training seats; removing an occupied one is refused (scheduling.assign or the shift's officer)
POST   /assignments/{id}/move-to-training # Move a seated member into a training seat, adding one if none is free (scheduling.assign or the shift's officer)
```

**Training seats** _(2026-12-10, #5120, #5131)_. `shifts.training_positions`
lists the seats; a trainee's assignment is `training:<seat>` with
`is_training` set, so the shift-officer designation and the driver check
never read a trainee as crew. _(2026-12-22)_ An entry's `in_place_of` names
the crew seat the trainee uses; without it they use a spare seat, and
`_fitted_training_seats` refuses the change when `seat_balance` finds none.
`ShiftResponse.seats_short` _(2027-01-01)_ is how many seats the shift needs
beyond what the apparatus has; above 0 every new training seat is refused, so
the screens offer none.
`crew_slots_left` takes given-up seats out of what a crew member can claim.
`trainee_crew_seats` is the one answer to whether a trainee fills that crew
seat (they must be cleared for it), read by the shift list, open-shift filter,
coverage report, dashboard widgets and printed roster.
`remove_assignment_id` on the PUT names who comes off a seat that is held.
`ShiftCreate.training_positions` takes the same entries. Only an ACTIVE
enrollment in a program targeting the seat grants the token, and a seat
override does not bypass it. Each entry of `ShiftResponse.training_positions`
is a `TrainingSeat` carrying `trainer_needed`, `trainer_user_id`,
`trainer_name` and `trainer_can_evaluate` (the evaluator switch is offered
only when true). Since 2026-12-11 (#5155) a seat is governed when the shift
has a training seat for it and the seat has a trainer card
(`SchedulingService._trainer_seats`, replacing `_seats_with_trainees`; it
reads `scheduling_module_configs.trainer_qualifications`, seat → code, NULL
reading as driver → `driver_trainer`, officer → `officer_trainer`, and no
longer reads the roster). Shift settings carry it as `trainerQualifications`;
a save naming an unknown qualification is refused, entries for a seat that no
longer exists are dropped, and a department code is checked in-org under a
lock on its definition. `_validate_assignment_candidate` refuses a
self-signup by a member without that seat's card; officer assignment, roster
edits and a swap review carrying the qualification override set
`trainer_waived`. Both eligibility endpoints and the claimable list leave such
a seat out for a member without the card (`trainer_gated_seats`). A PATCH that
changes a trainee's `is_training` or `training_program_id` goes through
`_settle_training_seat` _(2026-12-11, SCH2-66)_, and a move on a finalized or
roster-locked shift is refused before any seat is added (SCH2-67).

**Seats that need medical clearance** _(2026-12-14, #5246)_.
`scheduling_module_configs.medical_clearance_positions` (JSON seat list) and
`medical_clearance_enforcement` (`off` / `warn` / `block`), both NULL until
saved (migration `df95a3406a8d`), are read by `load_medical_clearance_rule`
(anything unvalidated reads as off) and carried in shift settings as
`medicalClearancePositions` / `medicalClearanceEnforcement`, both required on
the wholesale PUT; a training seat cannot be listed (it follows the seat it trains
for, `clearance_seat`, 2026-12-22) and a seat no longer defined is
dropped on save. Under `block`, `_medical_clearance_refusal` (called from
`_validate_assignment_candidate`, and directly for the shift-officer
designation and a date change) refuses a member
`MedicalScreeningService.duty_clearance` grades `not_cleared` on
`shift.shift_date`. `override_medical_clearance` +
`override_medical_clearance_reason` on the assignment create and PATCH
bodies waive it (403 without `scheduling.manage`, 400 without a reason); an
officer without one gets `CodedValueError` `LB-SCHED-005`. The endpoint
audits `shift_seat_clearance_override` (`MEDICAL_AUDIT_EVENT_TYPES`, hidden
from audit readers without `medical_screening.view`), never the notes.
`clearance_withheld_from` is set for a caller with neither
`scheduling.manage` nor `medical_screening.view`, who is refused every gated
seat for another member before clearance is read. Waitlist promotion
restores `last_assignment_overrode_clearance` after seating. Badges come from
`GET /medical-screening/shifts/{shift_id}/clearance`
(`seat_clearance_service.shift_seat_clearance`).

**Generation skip notice** _(2026-12-15, #5275)_. `notify_generation_skips`
resolves its `scheduling.manage` recipients with `user_has_permission`, so a
rank's default grant counts as it does on a request.

A standing shift is a stored recurring claim, not a batch of assignments,
and it has two readers: creating a claim seats the member on matching
shifts already on record, and creating a shift (directly or by pattern
generation) seats every member whose active claim matches it. A claim may
run at most 366 days. Its `apparatus_id` is verified in-org before it is
stored, and claims go through the same self-service validation as any other
signup — eligibility, seat capacity, shift mutability and past dates all
apply.

**A refused standing-claim seat** _(2026-12-07, SCH2-45)_. `create_assignment`
commits and rolls back the outer transaction itself, so a claim refused by the
driver block used to expire the new shift and every claim: the next claim read
an expired attribute, the error was swallowed, and `create_shift` answered 500
for a saved shift. `apply_to_shift` now copies each claim's plain values out
before the first seat, and `apply_standing_claims` reloads an expired shift
before seating and before returning it.

**Ending a standing claim** _(2026-12-16, #5355, SCH2-92, SCH2-93)_.
`StandingShiftService.end_claim` commits `is_active = False` before the
release loop and copies everything the loop needs out of the claim first, as
`create` does for its seating loop: `delete_assignment` rolls back when it
refuses a date, which used to undo the unflushed end of the series (the
member was told it had ended, and new shifts kept seating them).
`_withdraw_member` now takes the caller's roster actor and passes it to
`delete_assignment`, so `release_future` drops each date as
`withdraw_from_shift` would for that member, roster lock included, instead
of with the manager default. `scheduling.manage` stays exempt.

**Saved, then a follow-up fails** _(2026-12-15 – 16, #5321, #5330, SCH2-85,
SCH2-86)_. Swap clean-up, notices and the outreach RSVP / waiting-list sync
each roll back on their own failure, which expires every row the session
holds. `decline_assignment` reads `shift_id` / `user_id` once after its
commit and reloads the row before returning; `create_assignment` and
`update_assignment` reload through `_reload_if_expired`.
`_resync_evaluation_credit` catches a failure, rolls back, logs a warning and
returns `False`; the credit is not retried and is put right by the next
change to that seat or report. The same defect on the swap, time-off, leave
and reopen paths is SCH2-88.

_(2026-12-16, #5359, SCH2-88)_ Those paths are now covered too. The finalize,
reopen and cancel routes, `update_assignment`, the open-swap pickup, swap
review and offer response, and time-off review call `_reload_actor_if_expired`
after the service returns, so a rollback inside a follow-up no longer turns
the audit read of `current_user` into a 500. `cancel_shift` reloads the shift
after `_promote_nearby_waitlists`, and an assignment update reloads after
`_cancel_swaps_for_vacated_seats`. Finalize and reopen re-sync evaluation
credit through `_resync_shift_evaluation_credit`, which rolls back and logs a
warning instead of reporting the saved close-out or reopen as failed. Both
reload helpers take `sa_inspect(..., raiseerr=False)`, so a non-mapped stub
passes through.

**Shift officer cleared when their seat goes** _(2026-12-16, #5388, SCH2-84)_.
A `before_flush` listener on `Session` (`_clear_officer_whose_seat_went`,
`models/training.py`) clears `Shift.shift_officer_id` when the officer's
`ShiftAssignment` is deleted, turns `declined`/`cancelled`, is re-pointed at
another shift (`shift_id` history) or handed to another member (`user_id`
history). A shift in the identity map is updated in place; otherwise an
`UPDATE … WHERE shift_officer_id = :user AND status != 'cancelled'` runs on the
flush connection. A shift being cancelled keeps its officer. Bulk
`DELETE`/`UPDATE` bypasses the hook: the history-import undo calls
`clear_officers_of_seats_about_to_go(db, org_id, seat_ids)` first, and any new
bulk path that removes an active seat must do the same.

**Cancel refused with attendance** _(2026-12-16, #5386, SCH2-90)_.
`cancel_shift` takes the shift `for_update=True` and reads attendance with
`.with_for_update()` (the route's authorization read already fixed the
snapshot — pitfall #27). A row counts if it has `checked_in_at`,
`checked_out_at` or `duration_minutes > 0`; the refusal names the members via
`list_within_detail_limit`. `standing_down_for_event=True` skips the check and
is passed only by `sync_staffing_shift_cancelled`, `stand_down_event_staffing`
and `_withdraw_duplicate_sheet`. Both finalize paths now refuse a cancelled
shift ("Cannot close out a cancelled shift.").

**Officer seat's assigner** _(2026-12-15, #5311)_. `_sync_officer_assignment`
records `assigned_by` as whoever named the officer: `create_shift` passes the
creator, and `update_shift` takes an optional `updated_by`, which
`PATCH /shifts/{id}` sets. Before, the seat recorded the officer as having
assigned themselves.

**A member's cancel locks the request** _(2026-12-16, #5350, SCH2-89)_.
`get_swap_request_by_id` takes `for_update` (locks and re-reads with
`populate_existing`), as `get_time_off_by_id` does; `cancel_swap_request` and
`cancel_time_off` use it, so a cancel racing a review, an accepted offer or a
pick-up sees the decision and answers "… is no longer pending".

**Time off and leave cancel only shifts that have not started** _(2026-12-22,
SCH2-6)_. `_cancel_conflicting_assignments` and `_cancel_member_seats` filter
on `Shift.start_time > now`. `release_seats_for_leave` takes only the days a
leave newly covers (`newly_covered_days`) and tells the member.

**Training seats follow the enrollment** _(2026-12-22, SCH2-70)_.
`TrainingProgramService._release_training_seats` runs after every commit that
ends an enrollment and calls `SchedulingService.release_training_seats`.

**Failed evaluation-credit re-syncs are retried** _(2026-12-22, SCH2-95)_.
`evaluation_credit_retry.record_resync_failure` writes
`evaluation_credit_resync_failed` with the shift or outside-shift id; the
hourly `evaluation_credit_retry` task recomputes each one and writes
`evaluation_credit_resynced` with the id of the newest failure it covered.

**Leave and self-signup** _(2026-12-27)_. `create_assignment` and
`_validate_assignment_candidate` take `allow_on_leave`. Only the signup
endpoint passes it, only for an outreach sheet, and `create_assignment` honours
it only with `self_signup=True`; standing-claim seating sets `self_signup`
without it. Every other seat inside a leave is refused, and
`name_leave_dates` puts the dates in the refusal. The assignment endpoint passes
it for `scheduling.assign` or `scheduling.manage` only, so a shift's own officer
and a sheet assigner get the undated wording. Approved time off is
refused on every path. `enrich_assignments` sets `on_leave` on each assignment
(`_attach_on_leave`: a fixed two reads per batch), which the crew board badges.
`get_claimable_shifts` drops the member's leave days (`_drop_leave_days`), and
the open-swap bell skips members on leave that day. `platoon_roster` entries
report `status` as `assigned`, `available`, `on_leave` (leave of absence) or
`time_off` (approved `ShiftTimeOff`), sorted in that order; an assigned member
on leave reads `assigned`.

### Eligibility

```
GET    /eligibility/positions           # Seats the caller may take (optionally for a shift)
GET    /eligibility/positions/bulk      # Same, for many shifts at once
GET    /eligibility/roster              # Who Can Fill What (scheduling.manage)
GET    /eligibility/settings            # Eligibility settings (scheduling.manage)
PUT    /eligibility/settings            # Update them (scheduling.manage)
```

`/eligibility/positions/bulk` answers once for many shifts (the board asks
once per day rather than once per shift): the expensive half of the answer
is about the member and is identical across the shifts.

**Driver exceptions** live on the apparatus router, `/api/v1/apparatus`, and
are surfaced on Who Can Fill What (`PositionRosterPage`, Driver exceptions
tab):

```
GET    /driver-exceptions                       # List (apparatus.view/manage or scheduling.view/manage)
GET    /driver-exceptions/approvers             # Who may approve
POST   /driver-exceptions                       # Request one (scheduling.assign, scheduling.manage or apparatus.manage)
POST   /driver-exceptions/{exception_id}/review # Approve or deny (apparatus.approve_driver_exception)
POST   /driver-exceptions/{exception_id}/revoke # Revoke (apparatus.approve_driver_exception)
GET    /evoc-check/{apparatus_id}/{user_id}     # Would this member clear the unit's EVOC level?
```

A request grants nothing until approved; the requester cannot approve it and
the member it covers cannot approve their own. Either may deny it _(2026-12-28)_. `valid_until` is required and
at most 366 days after `valid_from` (`MAX_VALIDITY_DAYS` in `driver_exception_service.py`). A
NULL `apparatus_id` covers any unit; when both match, the unit-specific
exception is preferred. `apparatus.approve_driver_exception` is granted by
default to the fire chief, deputy chief and assistant chief positions and
ranks only. Revoking has no separation-of-duties bar. The EVOC check itself is
on while `org.settings["scheduling"]["enforce_evoc"]` is true (the default) and
does nothing until an apparatus names a `required_evoc_level_id`.

### Attendance, check-in and pre-shift work

```
POST   /shifts/{id}/attendance          # Add attendance (manage or officer)
GET    /shifts/{id}/attendance          # List attendance (scheduling.view, and able to open the shift)
PATCH  /attendance/{id}                 # Edit attendance (scheduling.manage); duration_minutes 0–2880; locks shift, then row
DELETE /attendance/{id}                 # Remove attendance (scheduling.manage)
GET    /shifts/{id}/trainee-reports     # Trainee reports and evaluations close-out still needs (manage or officer)
POST   /shifts/{id}/check-in            # Member check-in
POST   /shifts/{id}/check-out           # Member check-out
GET    /shifts/{id}/my-attendance       # Caller's attendance on a shift, or null
GET    /my-attendance-history           # Caller's attendance (limit/offset paging, optional start_date/end_date; embeds shift date/times and shift_is_finalized)
GET    /pre-shift-work/eligible-shifts  # Upcoming shifts the caller may log prep work against
GET    /pre-shift-work/active           # Caller's running session, or null
POST   /pre-shift-work                  # Start a session
POST   /pre-shift-work/{id}/end         # End it; it then awaits review
GET    /pre-shift-work/pending          # Department review queue (scheduling.manage)
GET    /shifts/{id}/pre-shift-work      # Sessions on a shift (manage or officer)
POST   /pre-shift-work/{id}/review      # Approve, adjust or reject (manage or officer, not own time)
```

**Attendance edits and duration** _(2026-12-07, SCH2-46)_. Clearing a
check-in or check-out clears `duration_minutes` only when it equals the whole
minutes of the stored pair (what every computing path writes); a duration
sent with the clear, or one that differs (manual close-out credit kept across
a reopen), is kept. A credit equal to the full scheduled length is
indistinguishable from a derived one and is cleared. The edit takes the shift
lock, then the attendance row, in the order `add_attendance` and
`finalize_shift` use.

### Close-out and calls

```
GET    /shifts/{id}/closeout            # Wizard state + resume point
PATCH  /shifts/{id}/closeout/attendance # Step 1 — who was on, and when
PATCH  /shifts/{id}/closeout/calls      # Step 2 — how many calls
POST   /shifts/{id}/finalize            # Step 3 — confirm and close
POST   /shifts/{id}/calls               # Log a call (detailed mode)
GET    /shifts/{id}/calls               # List a shift's calls (scheduling.view, and able to open the shift)
GET    /calls/{id}                      # One call (scheduling.view, and able to open its shift)
PATCH  /calls/{id}                      # Edit a call (scheduling.manage)
DELETE /calls/{id}                      # Delete a call (scheduling.manage)
```

The four close-out routes require `scheduling.manage` **or** being the shift's
own officer. `POST …/finalize` accepts `reported_call_count`,
`reported_call_types`, `member_call_counts`, `attach_call_ids`, `manual_hours`,
`override_incomplete_checks` + `override_reason`, and `pass_down_notes`.
`attach_call_ids` claims a call another unit already logged (listed as
`attachable_calls` on the close-out GET).

**An officer admitted on the shift alone does not record their own hours**
(2026-11-20, ADV2-8). `_own_hours_locked(user)` in
`api/v1/endpoints/scheduling.py` returns the caller's id when they lack
`scheduling.manage`, else `None`. Every close-out state response (GET and both
PATCHes) carries it as `own_hours_locked_user_id`, and the wizard disables that
row. `PATCH …/closeout/attendance` passes it to
`save_closeout_attendance(locked_user_id=…)`: the row may come back unchanged
(compared to the minute, the precision of the wizard's time fields), and any
change raises `PermissionError`, answered 403 after a rollback, so nothing in
the save is applied. `POST …/finalize` refuses a `manual_hours` entry for the
caller, and `POST /shifts/{id}/attendance` refuses the caller's own
`user_id`, both 403 with "You cannot record your own hours on a shift you run.
Check in and out yourself, or ask a scheduling admin."
`tests/test_shift_closeout_own_hours.py`.

Each step writes real records as it advances, so an interrupted close-out
resumes rather than restarting. `closeout_step` in the GET response is `0`
(not started), `1` (attendance saved) or `2` (calls saved); a finalized
shift reports `0`, and reopening a shift restarts the wizard.
`attachable_calls` lists calls another unit logged while this shift was on;
it is populated only for `count_only` call tracking on a shift that is not
yet finalized.

`PATCH …/closeout/calls` accepts `reported_call_count`,
`reported_call_types`, `attach_call_ids` and `detach_call_ids` (withdraw an
earlier claim). An explicit `null` count clears a previously reported
figure and is distinguished from an omitted field, so a client that only
attaches calls does not wipe a count it never mentioned.
`reported_call_types` is keyed by the organization's own type slugs; a
tally larger than the total is refused, and a shorter tally records the
remainder as unclassified. `override_incomplete_checks` on finalize is
audited as `shift_finalized_check_override` (with `override_reason`), and
`override_missing_reports` as `shift_finalized_report_override`, each only
when the override let the close-out past something _(2026-12-15, #5297,
SCH2-76)_: `finalize_shift` works out every gate even under its override and
sets `last_finalize_waived_checks` / `last_finalize_waived_reports`, which the
route reads instead of the request body. One side effect: under
`override_missing_reports` the required-evaluation read now runs, setting the
shift's end-of-shift evaluation snapshot a later read would have set anyway.
Finalizing creates draft shift completion reports for trainees on the
shift.

The detailed call routes (`/shifts/{id}/calls`, `/calls/{id}`) are refused
with a `400` unless the organization's call tracking is in `detailed` mode;
a `count_only` department records volume through close-out instead (see
[Module-Scheduling → Call Volume Without an RMS](Module-Scheduling#call-volume-without-an-rms)).
`POST /shifts/{id}/calls` requires `scheduling.manage` or being the shift's
officer, and `incident_type` is required.

### Templates, patterns and apparatus

```
GET    /templates                       # List templates (scheduling.view)
POST   /templates                       # Create (scheduling.manage)
GET    /templates/{id}                  # Get (scheduling.view)
PATCH  /templates/{id}                  # Edit (scheduling.manage)
DELETE /templates/{id}                  # Delete (scheduling.manage)
GET    /patterns                        # List patterns (scheduling.view)
POST   /patterns                        # Create (scheduling.manage); days_on / days_off must be >= 0; generates its shifts too when auto-generation is on (auto_generated)
GET    /patterns/{id}                   # Get (scheduling.view)
PATCH  /patterns/{id}                   # Edit (scheduling.manage)
DELETE /patterns/{id}                   # Delete (scheduling.manage)
POST   /patterns/{id}/generate          # Generate shifts (scheduling.manage; at most 366 days)
GET    /apparatus-options               # Apparatus choices for pickers
GET    /apparatus                       # List basic apparatus
POST   /apparatus                       # Create basic apparatus (scheduling.manage)
PATCH  /apparatus/{id}                  # Edit (scheduling.manage)
DELETE /apparatus/{id}                  # Delete (scheduling.manage)
```

**Field bounds** _(2026-12-16, #5362, SCH2-96)_. The schemas mirror the
columns, so an over-long value is a 422 on its field instead of a database
refusal answered as a generic 400: template and pattern `name` 1–200
characters, `color` (template and shift) at most 7, template `category` 20 and
`apparatus_type` 50; `start_time_of_day` / `end_time_of_day` must match
`H:MM`/`HH:MM` (00–23 hours; one-digit hours stay accepted for the
generator); `duration_hours` and `min_staffing` (template and shift) must be
≥ 0.

### Swaps and time off

```
GET    /swap-requests                   # Paginated {items,total,skip,limit} (scheduling.swap or manage)
POST   /swap-requests                   # Request a swap (scheduling.swap)
GET    /swap-requests/open              # Open swaps the caller is cleared to pick up (scheduling.swap)
POST   /swap-requests/{id}/pick-up      # Take an open swap; the seat moves to the caller (scheduling.swap)
GET    /swap-requests/{id}              # One request (participants and reviewers)
POST   /swap-requests/{id}/review       # Officer review (scheduling.manage; not a participant)
POST   /swap-requests/{id}/respond      # Target member accepts/declines a one-way offer
POST   /swap-requests/{id}/cancel       # Requester cancels (scheduling.swap)
GET    /shifts/{id}/trade-candidates    # Who could take the caller's seat
GET    /shifts/{id}/exchange-candidates # Qualifying two-way exchange pairs
GET    /time-off                        # Paginated {items,total,skip,limit} (scheduling.view)
POST   /time-off                        # Request time off (scheduling.swap)
GET    /time-off/{id}                   # One request (scheduling.view)
POST   /time-off/{id}/review            # Approve/deny (scheduling.manage; not the requester)
POST   /time-off/{id}/cancel            # Requester cancels (scheduling.swap)
```

Both list routes take `skip` (default 0) and `limit` (default 100,
max 1000) and a `status` filter; `/swap-requests` also takes `mine=true`
(only swaps the caller is a participant in) and `/time-off` takes
`user_id`. Requests are visible to their participants; a requester cannot
review their own swap or time-off request even holding
`scheduling.manage`.

`trade-candidates` returns only members who could actually accept: anyone
already on the shift, on leave or approved time off, not cleared for the
seat's position, or rostered on a shift that overlaps or abuts this one
(within an hour) is excluded. Candidates carry the month's shift count and
whether they owe the offerer a trade, and are ranked least-loaded first.
Holding no seat on the shift is a `409`, not an empty list.

`respond` is participant acceptance, distinct from manager review (which
refuses participants). It completes a one-way targeted offer: accepting is
the offerer withdrawing and the accepter signing up, in one step. Approved
time off is rechecked at acceptance.

**The named member answers an exchange first** _(2026-12-22, SCH2-87,
migration `f3a8d15c7e42`)_. The same accept-or-decline route takes a two-way
exchange: accepting sets `shift_swap_requests.target_accepted_at` and leaves the
request pending; declining denies it. `ShiftSwapRequest.awaiting_target` is the
one reading of "not answered yet", in Python and SQL; the officer list, the admin
hub counts and `POST /swap-requests/{id}/review` all leave those requests out.
Exchanges pending when the migration ran also wait for their colleague.
`ShiftSwapRequest.kept_between_members` adds the ones that closed that way
(declined first, withdrawn or expired unanswered): the officer list,
`GET /swap-requests/{id}` and the expiry notice leave them out for an officer who
is not in the exchange.

**Two-way exchanges.** `GET /shifts/{id}/exchange-candidates` lists only pairs
where both members are cleared for the seat they would take, and answers
`409` when the caller holds no seat on the shift. `POST
/swap-requests/{id}/review` accepts `override_qualification: true`, which
waives only the position-qualification check on an exchange; it is noted on
the request and audited (`shift_exchange_qualification_override`, with the
reviewer's notes as the reason). Without it, a pair that is no longer
qualified is refused `400` with code `LB-SCHED-002`.

### Reports, dashboard, settings, feed and platoons

```
GET    /reports/member-hours            # (scheduling.report)
GET    /reports/coverage                # (scheduling.report)
GET    /reports/call-volume             # Detailed-mode shift calls by day/week/month (scheduling.report)
GET    /reports/compliance              # Shift Compliance (scheduling.report)
GET    /seat-hours                      # Each member's hours, shifts and calls in one seat: ?position=&start_date=&end_date= (scheduling.report; #4739)
GET    /dashboard/widgets               # Staffing widgets, window < 93 days (scheduling.manage)
GET    /dashboard/widget-preferences    # Per-member tile settings (scheduling.manage)
PUT    /dashboard/widget-preferences    # (scheduling.manage)
GET    /settings                        # Feature settings (any member)
PUT    /settings                        # Update feature settings (scheduling.manage)
GET    /shift-settings                  # Department defaults (scheduling_module_configs)
PUT    /shift-settings                  # Update them (scheduling.manage)
DELETE /shift-settings                  # Reset to the built-in defaults (scheduling.manage)
POST   /apparatus/{id}/reactivate       # Bring back a deactivated basic apparatus (scheduling.manage)
GET    /calendar-feed                   # Caller's private ICS URL
POST   /calendar-feed/rotate            # Reset the URL
GET    /platoons/overview               # Department platoon roster (scheduling.manage)
POST   /platoons/bulk-assign            # Bulk platoon assignment (scheduling.manage; audited)
GET    /outreach-credit                 # Preview crediting past outreach sheets; runs the real code in a rolled-back savepoint (scheduling.manage)
POST   /outreach-credit                 # Credit them (scheduling.manage; audited outreach_sheet_hours_credited)
```

**Outreach signup sheets are not duty shifts** _(2026-11-24, #4652, #4671,
#4682)_. `ShiftResponse.outreach_title` and `EmbeddedShiftInfo.is_outreach` /
`outreach_title` (additive) carry what a sheet is for, from
`outreach_sheet_titles` in `event_request_service.py`: the linked event's
title, else "<type> for <requester>". The client heads a sheet with
`outreachTitle` / `shiftHeading` (`modules/scheduling/utils/shiftBoard.ts`)
and the `OutreachTag` component; `buildSeats` gives each seat its role, and a
board claim sends `outreach_role`. _(2026-12-05, #4951)_ Wording follows the
same split: `shiftNoun` / `shiftNounTitle` / `shiftOfficerLabel` in
`shiftBoard.ts` give "event" / "Event" / "Event lead" on a sheet and "shift" /
"Shift" / "Shift Officer" otherwise (details panel, day panel, seat list,
phone sheet, give-up dialog, Open Shifts, `signupClosedReason`), and
`shift_noun` in `app/utils/duty_shifts.py` is the backend twin used by the
check-in-window and signup-window messages in `scheduling_service.py`. It
tests `is_outreach is True`, so a partial stand-in reads as a shift.
Notification and email templates were not changed. Every shift-hours total and shifts-worked
count applies `duty_shifts_only()` (`app/utils/duty_shifts.py`):
`get_summary`, the admin hub tile, member hours, My Hours, position totals,
shift compliance, `_credited_shift_hours`, `load_credited_shift_dates` and the
public volunteer-hours total. Sheet time is credited instead by
`app/services/outreach_sheet_credit.py`: `sync_sheet_attendance` copies a
volunteer's sheet check-in/out onto their event RSVP (compare-and-correct, the
ledger keyed on the RSVP, so a re-run or a double check-in credits once),
after every sheet attendance write, auto-checkout and inside event finalize
under the event lock; a late sheet write is credited past the event's
attendance lock for that sheet only. `EventService.credit_admin_hours_for_rsvp`
is the per-attendee credit step finalize and the mirror share.
`OutreachCreditSummary`: `applied`, `sheets`, `sheets_waiting_for_event`,
`sheets_awaiting_finalize`, `volunteers`, `attendance_updated`,
`entries_credited`, `hours`. The UI is `OutreachCreditCard` under Settings →
General.

`/dashboard/widgets` takes `start_date`, `end_date` and optional
`platoon`, `shift_type` and `position`. An inverted window,
or one whose end is 93 or more days after its start, is a `422`.
`platoon` is validated against the organization's own
list, and an unknown value is a `422` rather than an empty result.
Preferences are stored per member and per widget, one entry for each of the
six tiles (`today_staffing`, `future_coverage_gaps`, `open_slots`,
`pending_staffing_changes`, `incomplete_closeouts`, `workload_balance`); an unknown widget key on save is a `422`, and a
saved platoon that no longer exists is dropped on read. `incomplete_closeouts`
reads `closeout_backlog_criteria`, so it ignores the window and is narrowed by
`platoon` only _(2026-12-23)_.

**The lists a tile opens** _(2026-12-22)_ take the tile's filters as
`platoon` and `horizon_days` (1 to 93, from
the department's today): `GET /scheduling/shifts/open`, `GET
/scheduling/swap-requests`, `GET /scheduling/time-off` and the `my-reports`, `by-officer`, `pending-review`,
`flagged` and `drafts` lists under `/training/shift-reports`. The rule is
`app/services/shift_scope.py`, which also gives the tiles their window. The
calendar filters the week or month it already holds with the same rule in
`modules/scheduling/utils/staffingTileFilter.ts`.

**Member shift history** _(2026-11-20, #4394)_. `my-shift-history` and
`members/{id}/shift-history` take `?year=` and return `MemberShiftHistoryResponse`:
`department_shifts` (one `MemberDepartmentShift` per shift: `hours` is
attendance plus approved pre-shift work, `credited` false until finalized, when
`calls` is also `null`) and `external_shifts` of every status, which the screen
interleaves by date; `external_total` exceeds the list only when a year holds
more than one response returns. The hours-history responses gain `years` (each
year with its twelve months and totals, sliced from the same aggregate as
`months`, so a year heading cannot disagree with its chart) and
`department_label`: `organizations.short_name` (new, `VARCHAR(20)`, nullable,
migration `a541e82fef9f`) or the full name when unset. `short_name` is set on
`PATCH` organization profile (a blank clears it) and is deliberately **not** an
email template variable: emails name the department in full.

### Shifts with other departments — `/api/v1/scheduling/external-hours`

```
POST   /                                # Log an outside shift (caller)
GET    /my                              # Caller's entries
PATCH  /{entry_id}                      # Edit own entry
DELETE /{entry_id}                      # Delete own entry
GET    /                                # All entries (scheduling.manage or scheduling.report)
POST   /{entry_id}/approve              # Approve a pending entry (scheduling.manage)
POST   /{entry_id}/reject               # Reject with a reason (scheduling.manage)
POST   /{entry_id}/restore              # Restore (scheduling.manage)
GET    /summary                         # Per-unit summary (scheduling.manage or scheduling.report)
GET    /apparatus-options               # Departments and units members may pick
GET    /agencies                        # Outside departments (scheduling.manage)
POST   /agencies                        # (scheduling.manage)
PATCH  /agencies/{agency_id}            # (scheduling.manage)
DELETE /agencies/{agency_id}            # (scheduling.manage)
POST   /agencies/{agency_id}/merge      # Fold into into_agency_id; relabels its shifts (scheduling.manage)
POST   /agencies/{agency_id}/apparatus  # Add a unit (scheduling.manage)
PATCH  /apparatus/{apparatus_id}        # (scheduling.manage)
DELETE /apparatus/{apparatus_id}        # Refused once shifts are logged on it (scheduling.manage)
```

`PATCH /{entry_id}` and `DELETE /{entry_id}` read the caller's entry with
`get(..., for_update=True)` (`with_for_update` plus `populate_existing`), as the
review paths do _(2026-12-01, SCH2-31)_. Unlocked, an approval landing between
the read and the write left `update_own` deciding from "pending": it neither
sent the entry back for review nor stopped its new hours replacing the
approved ones (Pitfall #27). `POST /` takes a `client_request_id`,
unique per member, and answers a repeat with the entry already logged
_(2026-12-22, SCH2-41)_.
While approval is required, an officer cannot approve or restore their own
entry _(2026-12-22, SCH2-40)_.

**A saved entry survives a failed follow-up** _(2026-12-16, #5361, SCH2-94)_.
`create` and `update_own` notify the scheduling officers after the commit, and
that notice rolls back on failure, which expired the returned entry and the
signed-in member. Both reload the entry after the notice, and the log, edit,
reject, approve and restore routes reload the caller when it was expired.
The evaluation-credit re-sync after `update_own`, `reject`, `approve` and
`restore` goes through the guarded `_sync_credit_after_save`, so a failed
re-sync no longer answers a saved decision with an error. `delete_own`'s
re-sync is still unguarded.

### Shift history import — `/api/v1/scheduling/history-import`

All routes require `scheduling.manage`.

```
GET    /template                        # Download the CSV template
GET    /                                # List imports
POST   /                                # Upload a CSV as a draft
GET    /{import_id}                     # Import with rows and proposals
PATCH  /{import_id}                     # Import settings (e.g. timezone)
PATCH  /{import_id}/rows/{row_id}       # Edit one row (e.g. keep_separate)
POST   /{import_id}/probable-matches    # Answer every waiting probable match at once
PUT    /{import_id}/mappings            # Member / unit / position decisions
POST   /{import_id}/commit              # Commit (final)
DELETE /{import_id}                     # Discard the draft
```

`PUT …/mappings` also takes `existing_shifts`, keyed by proposed-shift key:
`"accept"` (add to the shift already on the schedule), `"separate"`, or `null`,
which clears an earlier answer so the shift asks again. The review page sends
`null` from its **Undo** links on the Shifts and Rows tabs (2026-11-20).

`read_csv` turns the parser's own `csv.Error` (a cell over the 128 KiB field
limit, a NUL byte) into a `ValueError` with a reason, so `POST /` answers 400
"The file could not be read as CSV…" rather than a sanitized 500
_(2026-12-01, SCH2-32)_.

### Shift completion reports — `/api/v1/training/shift-reports`

```
POST   /                                # Create a report
POST   /batch                           # Batch-create for a shift's crew → {created, skipped}
GET    /shift-crew/{shift_id}           # Crew and report status for a shift
GET    /shift-preview/{shift_id}/{trainee_id}  # Pre-fill data (training.manage)
GET    /my-reports                      # Reports about the caller
GET    /my-stats                        # Caller's stats
GET    /drafts                          # Drafts (caller's own unless training.manage)
POST   /drafts/submit-all               # Submit the caller's own drafts
GET    /review-access                   # Whether the caller may review, and whether by role
GET    /pending-review                  # (training.manage or the reviewer role)
GET    /flagged                         # (training.manage or the reviewer role)
GET    /all | /by-status | /by-officer  # (training.manage)
GET    /officer-analytics               # (training.manage)
GET    /trainee/{trainee_id}            # (training.manage)
GET    /trainee/{trainee_id}/stats      # (training.manage)
GET    /{report_id}                     # Trainee (approved only), filing officer, or training.manage; else 404
PUT    /{report_id}                     # Update
POST   /{report_id}/acknowledge         # Trainee acknowledges
POST   /{report_id}/review              # Approve/flag; redact_fields clears fields before the trainee sees it (training.manage or the reviewer role)
POST   /batch-review                    # Up to 100 reports → {reviewed, failed} (training.manage or the reviewer role)
```

A report status change takes the organization lock, then the report lock (the
order `_reject_deleting_a_used_call_type` uses), and re-reads the status under
the lock, so two concurrent approvals apply the program progress once
_(2026-12-07, SCH2-47)_. `update_report` reads the training config before the
lock, because a department's first config read commits.

A report on a member with no `ShiftAttendance` row creates one from their
assignment only when that assignment is in `WORKING_ASSIGNMENT_STATUSES`
_(2026-12-01, SCH2-29)_, matching what `GET /shift-crew/{shift_id}` offers; a
declined, cancelled or no-show seat is refused. On a
finalized shift the report is refused instead, and missed hours go through the
close-out correction _(2026-12-22, SCH2-39)_.

**Frontend fail-closed loads** _(2026-12-01)_. `loadShiftSettings({ failClosed:
true })` rethrows instead of falling back to the localStorage mirror or
`DEFAULT_SETTINGS`; only `ShiftSettingsPanel` passes it, because its Save writes
the whole object back. `ShiftDetailPanel` keeps a `loadFailed` flag that hides
the crew board, the crew list and the close-out entry. `ShiftReportsTab`
sequences `loadReports` (`reportsSeq`) and guards `loadCrewForShift` on
`rosterFor.current`, so only the newest request writes state.

Pass 8 _(2026-12-07, SCH2-55 to SCH2-60)_ extends this. `ShiftDetailPanel`'s
re-read after an accepted write is caught on its own and toasts "Saved, but
the crew list could not be refreshed…" instead of reverting the row.
`ShiftEvaluationPage` (`loadSeq`), `ExternalShiftsReview`,
`ExternalApparatusSummary` and `PositionRosterPage` (an effect-scoped
`cancelled` flag) keep only the newest load. `ShiftCloseoutWizard`,
`SchedulingPlatoonsPage` and `PositionRosterPage` render a `role="alert"`
failure with **Try again** instead of nothing.

Skill linkage for the settings panel: `GET /api/v1/training/module-config/skill-names`.

### Equipment-check supply endpoints — `/api/v1/equipment-checks`

See [Who can write what](Module-Scheduling#who-can-write-what) for the permission split.

```
GET    /supply/expiring-items?days_ahead=30              # The supply worklist: expiring, expired,
                                                         #   short or reported-used positions, with
                                                         #   the ready stock behind each
GET    /supply/item-deployments/{inventory_item_id}      # Reverse lookup: which trucks carry this item
GET    /apparatus/{apparatus_id}/inventory               # Standing view of one truck, outside any check

POST   /items/{template_item_id}/used                    # Report used/pulled — raises a restock report
DELETE /items/{template_item_id}/used                    # Withdraw the report (also clears reporter + note)
PUT    /items/{template_item_id}/quantity                # Recount; reconciles against the deployed lots
POST   /items/{template_item_id}/swap                    # Move a ready lot onto the truck

GET    /items/{template_item_id}/deployed-lots           # Lots aboard, soonest-to-expire first
PUT    /items/{template_item_id}/deployed-lots/{lot_id}  # Correct one lot: count + number + date together

GET    /templates/{template_id}/inventory-matches        # Propose a catalog item per unlinked position
POST   /templates/{template_id}/inventory-links          # Apply a reviewed set of links
GET    /inventory-link-report                            # Unlinked positions across all checklists, grouped by name
POST   /inventory-links                                  # Apply links across checklists, all or nothing;
                                                         #   the response lists skipped_positions
```

| Route group                                                             | Accepted permissions                                                     |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `GET /supply/expiring-items`                                            | `inventory.check_view` or `inventory.manage`                             |
| `GET /supply/item-deployments/…`                                        | `inventory.check_view` or `inventory.view`                               |
| `GET /apparatus/…/inventory`, `GET …/deployed-lots`                     | `inventory.check_view`, `inventory.check_submit` or `inventory.view`     |
| `POST …/used`, `PUT …/quantity`, `PUT …/deployed-lots/…`, `POST …/swap` | `inventory.check_submit`, `inventory.check_manage` or `inventory.manage` |
| `DELETE …/used`                                                         | `inventory.check_manage` or `inventory.manage`                           |
| Catalog matching and linking                                            | `inventory.check_manage`                                                 |

Submitters (holding neither `inventory.check_manage` nor `inventory.manage`)
are narrowed rather than shut out: on `PUT …/deployed-lots/{lot_id}` a
change to a lot's `lot_number` or `expiration_date` is a `403` (a
quantity-only save, including one that round-trips unchanged values,
passes); on `POST …/swap` they may deploy only enough stock to fill the
position's shortfall or replace the expired units aboard, and may not make
a position's first catalog link.

| Behaviour               | Detail                                                                                                                                                                                                                                                                                                         |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Derived values**      | A position's count is the sum of its deployed lots; its expiration is the earliest of them                                                                                                                                                                                                                     |
| **Consumption order**   | First-expiring-first-out; undated lots sort last                                                                                                                                                                                                                                                               |
| **Expiry**              | Recomputed server-side from the soonest date aboard. A client-supplied `is_expired` is ignored — that flag force-fails a safety-critical item                                                                                                                                                                  |
| **Expired shelf stock** | Excluded from ready stock, flagged in the payload, and refused by `POST …/swap` with a `400`                                                                                                                                                                                                                   |
| **Lot corrections**     | `PUT …/deployed-lots/{lot_id}` requires `quantity`; `lot_number` and `expiration_date` are partial (omitted leaves alone, `null` clears). `quantity: 0` removes the lot                                                                                                                                        |
| **Match confidence**    | `inventory-matches` returns a `score` and a `confidence` of `exact`, `strong` or `weak`, plus `matchedAlias` when an item's "also called" name rather than its own produced the match. Only `exact` (the same words) is pre-selected client-side; a plural, a near-spelling or an alias match never reaches it |
| **404 vs 400**          | An unknown template, item or lot is a `404`; a business-rule refusal (expired lot, over-draw, cross-org reference) is a `400` via `safe_error_detail()`                                                                                                                                                        |

The rest of the equipment-check API is documented in the
[Inventory module](Module-Inventory#equipment-checklists).

---

## Data Model

| Table                                                                                   | Purpose                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| --------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `shifts`                                                                                | One shift: date, start/end, `apparatus_id`, `station_id`, `template_id`, `platoon`, `shift_officer_id`, `color`, `positions` (JSON seat list), `training_positions` (JSON training seats, `[{"position": "driver"}]`; a trainee is stored as `training:<seat>` and is never crew), `min_staffing`, `notes`, `pass_down_notes`, `open_to_all_members`, `call_count`, `closeout_step`, `late_signup_until`, `is_finalized`, `status` (+ `cancelled_at` / `cancelled_by` / `cancellation_reason`) |
| `shift_assignments`                                                                     | A member on a seat: `position` (VARCHAR seat token), `assignment_status` (`assigned`, `confirmed`, `declined`, `pending`, `cancelled`, `no_show`), training-slot fields (`is_training`, `training_program_id`, `training_evaluator_id`). `UniqueConstraint(shift_id, user_id)`; index `idx_shift_assign_shift_status` on `(shift_id, assignment_status)`                                                                                                                                       |
| `shift_attendance`                                                                      | Check-in/out times and per-member `call_count`                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `shift_pre_work_sessions`                                                               | Pre-shift work sessions and their review                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `shift_calls`                                                                           | Per-incident calls (detailed mode)                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `org_calls` / `org_call_responses`                                                      | Count-only calls (`call_date` is a date) and each unit's response to one                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `shift_templates`                                                                       | Reusable configuration: hours, `positions` (seat list or event metadata), `min_staffing`, colour, vehicle                                                                                                                                                                                                                                                                                                                                                                                      |
| `shift_template_equipment_checks`                                                       | The checklists a template names for its shifts                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `shift_patterns`                                                                        | Generation patterns (daily, weekly, platoon, custom; JS weekday convention 0 = Sunday, mapped server-side)                                                                                                                                                                                                                                                                                                                                                                                     |
| `standing_shift_claims`                                                                 | Recurring claims: `pattern`, `weekday`, `period`, `position`, `apparatus_id`, `start_date`, `end_date`, `is_active`                                                                                                                                                                                                                                                                                                                                                                            |
| `shift_swap_requests`                                                                   | Swaps, offers and exchanges                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `shift_time_off`                                                                        | Time-off requests                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `basic_apparatus`                                                                       | Scheduling's own apparatus list for departments without the Apparatus module                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `scheduling_module_configs`                                                             | One row per org: department defaults (duration, minimum staffing, …)                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `external_agencies` / `external_apparatus` / `external_shift_hours`                     | Shifts with other departments (`start_at` / `end_at`; at most 48 h per entry)                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `shift_history_imports` / `shift_history_import_rows` / `shift_history_import_mappings` | Shift history import drafts and persisted decisions                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `check_item_deployed_lots`                                                              | One row per lot aboard one checklist position (Inventory)                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `shift_completion_reports`                                                              | Training's shift reports; `UniqueConstraint(shift_id, trainee_id)` (`uq_shift_report_shift_trainee`)                                                                                                                                                                                                                                                                                                                                                                                           |
| `driver_exceptions`                                                                     | Chief-approved permission for a member to drive below a unit's EVOC level: `apparatus_id` (NULL = any), `status` starting `pending`, `valid_from` / `valid_until`                                                                                                                                                                                                                                                                                                                              |

Status values: `shifts.status` is `scheduled` or `cancelled` (finalizing is the
separate `is_finalized` flag); swap and time-off requests are `pending`,
`approved`, `denied` or `cancelled`.

Related columns elsewhere:

- `users.platoon`, `users.calendar_feed_token`
- `operational_ranks.eligible_positions` (JSON) — seats a rank may take
- `apparatus.required_evoc_level_id` → `evoc_levels`
- `training_requirements.shift_credited`
- `training_module_configs`: `form_show_*`, `apparatus_type_skills`,
  `apparatus_type_tasks`, `rating_label`, `rating_scale_type`,
  `rating_scale_labels`, `report_review_role`

Seat lists in `shifts.positions`, `shift_templates.positions` and
`basic_apparatus.positions` have one canonical stored shape,
`[{"position": str, "required": bool}]`, normalized on write by
`app/utils/positions.normalize_stored_positions`; a bare string reads as
`required=true`. Template positions are copied onto each shift when it is
created, so later template edits do not change existing shifts.

Every path that seats a member — signup, officer assignment and edit, swap
review, offer acceptance, open-swap pickup and standing-shift seating — checks
the requested seat with one function, `app.utils.positions.resolve_seat`,
against **that shift's** seats. A seat the shift names is matched
case-insensitively and stored in the shift's spelling; one of the ten built-in
seats (`officer`, `driver`, `firefighter`, `ems`, `paramedic`, `captain`,
`lieutenant`, `probationary`, `volunteer`, `other`) the shift does not name is
left to the capacity check; anything else — including another department's
seat — is a `422` with `LB-SCHED-003`. Seat names are at most 100 characters
(`VARCHAR(100)` assignment columns).

Settings live in `org.settings`: `scheduling` (platoons, overtime advisory,
auto-generation, close-out rules, signup window, call tracking, decline
alerts), `scheduling_assignment`, `shift_reminders`, and `shift_reports`
(`member_summary`, `follow_up`, `post_shift_validation`, `checklist_timing`).

Scheduling response schemas derive from `UTCResponseBase`, which stamps naive
datetimes as UTC; all times are stored in UTC and shown in the department's
timezone.

---

## Scheduled Tasks

Defined in `SCHEDULE` and `TASK_RUNNERS` in
`backend/app/services/scheduled_tasks.py` and run by the backend's in-process
task loop.

| Task                               | Cadence      | What it does                                                                                                                                                                                                                                                                                                                                                                                       |
| ---------------------------------- | ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `shift_auto_checkout`              | every 15 min | Checkout reminders at shift end; auto-checks-out anyone still in 30 minutes later                                                                                                                                                                                                                                                                                                                  |
| `equipment_occasion_recording`     | every 15 min | Records which equipment checklists, and which revision, each started shift owes (`equipment_check_occasions`), so a later edit does not change past results. First runs after an upgrade work back 400 days, 500 shifts at a time                                                                                                                                                                  |
| `shift_reminders`                  | every 30 min | Start-of-shift reminders, with the shift's equipment checklists, to assigned members. `cc_emails` get one deduplicated roster email per shift, not a CC on each reminder _(2026-12-16, #5387, SCH2-99)_                                                                                                                                                                                            |
| `post_shift_validation`            | every 30 min | Asks shift officers to validate attendance and timing after the shift ends. Its "N shift completion reports still needed" counts members in a training seat with a working status and no report from anyone, the `missing_trainee_reports` rule _(2026-12-16, #5363, SCH2-97)_. Outstanding end-of-shift checklists ignore drafts (`overall_status = "incomplete"`) _(2026-12-16, #5369, SCH2-98)_ |
| `end_of_shift_checklist_reminders` | every 30 min | Reminds assigned members to complete end-of-shift equipment checklists before the shift ends                                                                                                                                                                                                                                                                                                       |
| `end_of_shift_summary`             | every 30 min | Email and in-app summary (hours, calls, report link) to each member who attended. With `require_finalized` on, a shift qualifies by `end_time` or by `finalized_at` inside the lookback, the latter only when `created_at <= end_time`, so a late close-out still sends and imported history does not _(2026-12-16, #5376, SCH2-100)_                                                              |
| `shift_pattern_generation`         | daily 04:00  | Generates upcoming shifts from active patterns where auto-generation is on                                                                                                                                                                                                                                                                                                                         |
| `swap_offer_expiry`                | daily 05:30  | Expires swap offers nobody accepted by the day before the shift and tells both members and the duty officer                                                                                                                                                                                                                                                                                        |
| `trainee_report_escalation`        | daily 08:00  | Escalates shift completion reports awaiting trainee acknowledgment past the window (default 7 days)                                                                                                                                                                                                                                                                                                |

---

## Frontend Architecture

- **Routes** — `modules/scheduling/routes.tsx` (`getSchedulingRoutes()`), every
  page lazy-loaded through `lazyWithRetry()`. Settings section paths are written
  once in `modules/scheduling/components/schedulingSettingsSections.ts`.
- **Store** — `modules/scheduling/store/schedulingStore.ts` (Zustand) caches
  shifts, templates, patterns, members and apparatus.
- **Services** — `modules/scheduling/services/api.ts` (module client built with
  `createApiClient()`), `shiftSettingsApi.ts`, `historyImportApi.ts`.
- **Types** — `modules/scheduling/types/index.ts`, `shiftSettings.ts`,
  `historyImport.ts`.
- **Utilities** — `utils/shiftBoard.ts` (chip text, open seats, shortness —
  shared by the board and the staffing-gaps view), `staffingGaps.ts`,
  `closeoutQueue.ts`, `standingShift.ts`, `patternGeneration.ts` (generation
  summary and EVOC driver warnings), `positionLabels.ts`.
- **Member page** — `pages/SchedulingPage.tsx` with tabs in `pages/scheduling/`:
  the board (`board/ShiftBoard.tsx`, `MonthGrid`, `DayDetailPanel`,
  `PhoneMonth`, `PhoneDaySheet`, `StandingShiftModal`, `GiveUpShiftModal`),
  `MyShiftsTab`, `OpenShiftsTab`, `RequestsTab` (+ `OpenSwapPickups`),
  `ShiftReportsTab`, and `ShiftDetailPanel` / `ShiftCloseoutWizard`.
- **Administration** — `pages/scheduling/admin/` (`SchedulingAdminHub`,
  `SchedulingSetupGuide`, `schedulingHubCards.ts`, `planning/`, `closeout/`,
  `historyImport/`), plus `SchedulingSettingsPage`, `SchedulingPlatoonsPage`,
  `PositionRosterPage` and `SchedulingAdminReportsPage`. Templates are
  `pages/ShiftTemplatesPage.tsx` with `TemplateFormModal` and
  `shiftTemplateTypes.ts`. Patterns are made, edited and generated only in
  `pages/scheduling/PatternsTab.tsx` (Planning › Patterns), which opens
  `PatternFormModal` to edit one _(2026-11-16, W32-6: the Templates page
  carried a second pattern form, and the two drifted)_.
- **Administration header** _(2026-10-25)_ — the same area navigation Training
  and Inventory Administration draw. `SchedulingAdminLayout` wraps
  `AdminHubFrame` with seven area tabs and a page strip
  (`SchedulingAdminNav`); `schedulingAdminAreas.ts` builds the areas from
  `schedulingHubCards.ts`, so each page keeps its route's gate. Every route in
  `SCHEDULING_ADMIN_SHELL_PATHS` wraps its page in the layout, inside its
  `ProtectedRoute`; `schedulingAdminAreas.test.ts` fails if the routes and the
  list drift. The wrapped pages draw no title, back arrow or trail of their
  own (an `sr-only` `<h2>` keeps heading navigation). Since 2026-12-14 the
  history-import review route (`/scheduling/admin/history-import/:importId`)
  is wrapped too, with a visible `<h2>` naming it and the file; no strip entry
  opens it, so `resolveSchedulingAdminLocation` marks **Shift History Import**
  by a longest-prefix fallback for a record page below a destination. The header's
  **Create Shift** links to `/scheduling?create=shift`, which `SchedulingPage`
  reads once to open its Create Shift dialog.
  `SchedulingSettingsPage` does not use `SettingsLayout`: the header's
  Settings strip is its section nav, and a card with `requiresPlatoons`
  (Platoon Rosters) is offered only while platoon scheduling is on — the
  layout reads `platoonsEnabled` from the scheduling store.
- **Settings components** — `ShiftSettingsPanel` composed of
  `ApparatusTypeDefaultsCard`, `DepartmentDefaultsCard`, `PositionNamesCard`,
  `ResourceTypeDefaultsCard`, `TemplatesOverviewCard`, `PositionListEditor`,
  `CallTypesCard`, `EligibilitySettingsCard`, `SeatTrainersCard`,
  `MedicalClearanceCard`, `OutreachCreditCard`; plus `SchedulingNotificationsPanel`,
  `ShiftReportsSettingsPanel` (with `EditableTagList`) and
  `OutsideApparatusSettings`.
- **Shift report storage** — `utils/shiftReportDrafts.ts` (localStorage, 20
  drafts) and `utils/shiftReportOfflineQueue.ts` (IndexedDB).
- **Shift card colours** pass 4.5:1 contrast via `utils/colorContrast.ts`.

---
