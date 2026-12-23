# Application Review — Events (Tier B)

**Prefix:** `EV2` · **Iteration:** B17 · **Reviewed:** 2026-08-06 (pass 1),
2026-08-08 (pass 2), 2026-08-09 (pass 3), 2026-08-09 (pass 4),
2026-10-22 (pass 5), 2026-11-26 (pass 6), 2026-12-01 (pass 7),
2026-12-05 (pass 8), 2026-12-11 (pass 9), 2026-12-15 (pass 10, in progress)

**Backend:** `endpoints/events.py` (5,382 L, 72 endpoints at pass 9), `endpoints/event_requests.py`
(2,895 L, 31), `endpoints/event_attendance_petitions.py` (7),
`services/event_service.py` (8,082 L), model `models/event.py`
**Frontend:** `modules/events`
**Prior audit:** `docs/module-audit/events.md` (iteration 17) — EV-1 (cross-org
location), EV-2 (email XSS), EV-3 (org-scope oracle), EV-4 (dead code) fixed;
EV-5 (public-intake opt-in), EV-6 (RSVP to draft/past), EV-7 (rate-limit +
TypeError) left open.

---

## Pass 10 (2026-12-15 to 2026-12-17, closed, module not finished) — how events are calculated: 21 fixed, 9 flagged, 5 open (and EV2-83's live defects)

A line-by-line read of the whole module, backend and frontend, asked for by
the owner with the arithmetic first. It runs over two days in several
sittings; this entry is updated at each one. Ids run from EV2-70. Each fix is
its own pull request with a test that was red on the unfixed code. Each
merges on its own once CI passes, so an entry here can land before the fix it
names; the pull request number is the place to check.

### Scope read so far (first sitting, at `6c9b7593`)

- `services/event_service.py`: the time helpers and RSVP deadline lead
  (151-199), seat counting (222-238), `end_event` (5785-5870),
  `record_actual_times` (5056-5147), the finalize derive loop (5300-5362),
  credited time and the check-in window (6012-6403), the self check-out
  duration (6490-6535), series date generation and `create_recurring_event`
  (7047-7447), and the manual reminder list (7643-7735).
- `schemas/event.py`: `RecurringEventCreate` and `RecordActualTimes`;
  `schemas/training_session.py`: the recurrence and check-in fields.
- Frontend: `components/event-form/sections/ScheduleSection.tsx` (recurrence
  controls), `CheckInSection.tsx`, and the recurrence payload in
  `useEventFormModel.ts` (700-720).
- Second sitting (at `4edca439`): `create_or_update_rsvp` and
  `_withdraw_excuse_requests` (3509-3951), `promote_from_waitlist`,
  `_email_waitlist_promotion` and `rsvp_to_series` (4019-4327),
  `update_event`, `_apply_training_details`, `_follow_event_length`, the
  stranded check-in rule, `complete_deferred_writes`, `publish_event` and
  `_refuse_series_room_clashes` (1321-1733), and the `EventRSVP` seat and time
  columns.
- Third sitting (at `f6c1406a`): `update_future_events` (1735-2028),
  `postpone_event`, `_notify_postponement` and `current_member_ids`
  (2165-2439), and `promote_from_waitlist` again for the uncapped case.
- Fourth sitting (at `18a27af1`): `cancel_event` and `cancel_series`
  (2081-2760), `duplicate_event`, `_lock_series`, `_promote_series_successor`,
  `delete_event` and `delete_event_series` (2800-3337), `manager_add_attendee`,
  `override_rsvp_attendance`, `remove_attendee` and `check_in_attendee`
  (4561-5127), `get_event_stats`, `record_actual_times`, the whole of
  `finalize_event_attendance_detailed`, `credit_admin_hours_for_rsvp` and
  `reopen_event_attendance` (5129-5926), `get_qr_check_in_data`, the credited
  time helpers and the check-in window again (6021-6553), `self_check_in`,
  `_auto_create_training_record` and `get_check_in_monitoring_stats`
  (6555-6953), `get_analytics_summary` (7898-8100), and
  `services/event_attendance_rate.py`. Frontend: `EventLateAttendeeForm.tsx`,
  `EventRecordTimesModal.tsx`, and the figures on
  `EventCheckInMonitoringPage.tsx` and `EventAnalyticsPage.tsx`.
- Fifth sitting (at `3312dd41`): `create_event`, `_settle_planned_staffing`,
  `get_event`, `list_events`, `list_missed_mandatory_events` and its helpers,
  `_annotate_list_items` and `_resolve_credited_hours`; the template
  functions; `import_events_from_csv` and `parse_csv_file`;
  `send_event_reminders`, `send_event_notification` and
  `_email_event_notification`; and in `api/v1/endpoints/events.py` the
  access helpers, the response builders and the routes for listing, creating,
  publishing, settings, the event detail, editing one event and a series,
  duplicating, deleting, cancelling, postponing, RSVPs, the attendance tools,
  Record Times, finalize, reopen, End Event, self check-in, monitoring,
  templates, recurring create, external attendees, reminders, notices and the
  CSV import.
- Sixth sitting (at `ef983894`), read in part, not line by line: in
  `event_request_service.py`, `lead_time_error`, `create_outreach_shift`,
  `sheet_owner_times`, `sync_staffing_shift_date`, `resolve_confirmed_end` and
  `sync_calendar_event_date`; in `event_attendance_petition_service.py`, the
  eligibility rule, `submit`, `approve` and `reject`; all of `event_leave.py`;
  in `event_staffing_service.py`, `open_volunteer_seats`, `seat_board`,
  `sync_volunteer_rsvps` and `promote_after_sync`.
- Seventh sitting (at `7539d601`), the frontend's calculations, each against
  the backend rule it mirrors (pitfall #29): `utils/eventHelpers.ts`,
  `eventAttendanceLock.ts`, `eventSeriesChanges.ts` and `eventTemplates.ts`;
  `components/event-form/useEventFormModel.ts`; `pages/EventEditPage.tsx`;
  and in `pages/EventsPage.tsx` the range, fetch, filter, sort, paging, quick
  RSVP and urgency logic (its markup was not read).
- Eighth sitting (at `ab629008`), the rest of the events frontend, by its
  arithmetic and not line by line: every place a date, a duration, a count or
  a typed number is worked out was found by search and read in context, in
  `pages/EventDetailPage.tsx`, `components/event-detail/`,
  `components/events/`, `pages/events-settings/`, `hooks/useOverrideAttendance.ts`
  and `pages/EventRequestsTab.tsx`. The markup, the handlers that only pass a
  value through, and `services/eventServices.ts` were not read.
- Ninth sitting (at `c7fcf00d`): in `scheduled_tasks.py`,
  `run_event_reminders` and `run_rolling_recurrence_extend`, line by line;
  and the clock-shift runs below.

### Fixed

#### EV2-70 — LOW/MED — An annual by-weekday series ended at the first year without its ordinal — ✅ FIXED (#5254)

**Where:** `event_service.py` `_generate_recurrence_dates`, the
`ANNUALLY_WEEKDAY` step. It asked for the ordinal in the next year only and
broke out of the loop when that year had none. The form offers "5th", so
"5th Friday of January" from 2027 to 2035 created one event, with no error
and the requested end date stored on it. `MONTHLY_WEEKDAY` already skipped
months. **Fix:** step to the next year that has the ordinal, up to the series
end. **Test:** `test_event_recurrence_weekday_ordinals.py::
test_annual_fifth_weekday_skips_the_years_that_have_none`.

#### EV2-71 — LOW — Ordinals and skipped dates no calendar has were accepted and ignored — ✅ FIXED (#5254)

**Where:** `schemas/event.py` `RecurringEventCreate` and
`schemas/training_session.py` `RecurringTrainingSessionCreate`:
`recurrence_week_ordinal` was bounded by the column (any 32-bit integer) and
`recurrence_exceptions` was `List[str]`. **Fix:**
`schemas/recurrence_fields.py` holds `WeekOrdinal` (1 to 5, or -1) and
`SkippedDate` (a real date, zero-padded `YYYY-MM-DD`, the form the generator
compares). The ordinal rows moved to `POLICY_BOUNDED` in
`tests/request_bound_columns.py`. **Tests:** the same file, 17 cases.

#### EV2-72 — LOW — "Minutes after end" could not be 0 — ✅ FIXED (#5256)

**Where:** `components/event-form/sections/CheckInSection.tsx:99-100`,
`value={… || 15}` and `parseInt(…) || 15`. **Fix:** `?? 15` for display, and
the typed number saved, as "Minutes before start" already did. **Test:**
`CheckInSection.test.tsx` (new).

#### EV2-73 — LOW — End Event worked on an event that had not started — ✅ FIXED (#5261)

**Where:** `event_service.py` `end_event`. No comparison with the start; it
set `actual_start_time` to the scheduled start and `actual_end_time` to now,
then finalized. **Fix:** refused at or before the recorded start, or the
scheduled one when none is recorded. **Test:**
`test_event_end_before_start.py` (new).

#### EV2-75 — LOW — A training session accepted negative check-in minutes — ✅ FIXED (#5271)

**Where:** `schemas/training_session.py:69-70`, `ge=INT32_MIN` on
`check_in_minutes_before` and `check_in_minutes_after`. `_get_check_in_window`
subtracts the first from the start and adds the second to the end. **Fix:**
`ge=0`, as on the event schemas. **Test:**
`test_training_session_check_in_minutes.py` (new).

#### EV2-76 — MED — A member who had declined jumped the waitlist — ✅ FIXED (#5272)

**Where:** `event_service.py` `create_or_update_rsvp`. The queue is ordered on
`EventRSVP.responded_at` (there and in `promote_from_waitlist`), a column with
a server default that no update wrote. A row that had been declined, then
re-answered "going" on a full event, was waitlisted with its original time.
**Fix:** `responded_at` is set when the row's status becomes waitlisted from
any other status. **Test:** `test_event_waitlist_rejoin_order.py` (new).

#### EV2-77 — MED — A going member lost their seat by editing on an over-capacity event — ✅ FIXED (#5272)

**Where:** the same function's capacity check, `occupied_seats +
requested_seats <= max_attendees`, applied to a member already counted as
going. Nothing stops an organizer lowering `max_attendees` below the seats
taken, and `manager_add_attendee` does not read the cap, so the sum can
already exceed it. **Fix:** a going member asking for no more seats than
`previous_seats` keeps them. **Test:**
`test_event_rsvp_keeps_seat_over_capacity.py` (new).

#### EV2-78 — MED — Raising or removing the capacity left the waitlist where it was — ✅ FIXED (#5282)

**Where:** `event_service.py` `update_event` and `update_future_events` (no
read of `max_attendees` beyond writing it) and `promote_from_waitlist`
(`if not event.max_attendees: return None`). **Fix:** `promote_from_waitlist`
admits the head of the queue on an uncapped event; `admit_from_waitlist`
promotes until the queue stops moving, bounded by the number waiting; both
update paths call it after their commit when `_capacity_opened` says the cap
was raised or removed on a published event that has not ended. `update_event`
re-reads the event with `location_obj` afterwards, because each promotion
re-reads the row with `populate_existing` and no relationships. **Test:**
`test_event_capacity_change_waitlist.py` (new, 15 cases).

#### EV2-79 — MED — A postponed event kept its RSVP deadline on the old date — ✅ FIXED (#5284)

**Where:** `event_service.py` `postpone_event`; `rsvp_deadline` was never
written. **Fix:** `rsvp_deadline_after_move` keeps the deadline's wall-clock
lead before the new start, from `rsvp_deadline_lead` and `rsvp_deadline_at`.
**Tests:** `test_event_postpone_rsvp_deadline.py` (new, unit) and one case in
`test_event_postpone.py` (integration).

#### EV2-82 — LOW — A deadline in the skipped hour of a clock change fell after the start — ✅ FIXED (#5300), one part open

**Where:** `event_service.py` `rsvp_deadline_at`. `_stored_time` reads a
wall-clock time that does not exist with the offset from before the change.
**Fix:** a deadline that lands on the other side of the start from its lead is
the start. **Test:** `test_event_rsvp_deadline_skipped_hour.py` (new).
**Open:** `scheduled_tasks.py` rebuilds a rolling series' lead from its latest
occurrence, so an adjusted occurrence hands on a lead of zero; storing the
lead on the series is a schema change (review of #5300).

#### EV2-78 follow-up — a series save judged "has ended" before moving the occurrence — ✅ FIXED (#5301)

Part of EV2-78, not a finding of its own, and not counted separately in the
totals above. **Where:** `update_future_events`, `_capacity_opened` called
before the time shift. **Fix:** called after it. **Test:** two cases added to
`test_event_capacity_change_waitlist.py`.

#### EV2-85 — LOW/MED — Record Times accepted times the event could not have had — ✅ FIXED (#5303)

**Where:** `event_service.py` `record_actual_times`: no comparison with the
clock, and a lone end compared with nothing when no actual start was recorded.
The auto-finalize's result is not read, so a Training event with a future end
saved the time, refused the finalize and returned 200. **Fix:** a time later
than now is refused; a lone end at or before the scheduled start is refused.
**Tests:** `test_event_record_times_bounds.py` (new). The stand-ins in
`test_event_actual_times.py` gained a `start_datetime`, and
`test_event_lifecycle.py` records its end as now, not an hour ahead.

#### EV2-87 — LOW — No average arrival when it was exactly the start — ✅ FIXED (#5304)

**Where:** `get_check_in_monitoring_stats`, `round(avg) if avg else None`.
**Fix:** `is not None`. **Test:** `test_event_monitoring_average_arrival.py`
(new).

#### EV2-88 — LOW — Waitlisted members were not told of a cancellation or postponement — ✅ FIXED (#5305)

**Where:** `cancel_event` and `postpone_event`, each with its own
`status in (GOING, MAYBE)` filter. **Fix:** one `members_to_tell_of_a_change`
for both, which includes waitlisted members. **Tests:**
`test_event_change_tells_the_waitlist.py` (new, unit) and one case in
`test_event_postpone.py` (integration).

#### EV2-89 — MED — A series cancel or delete left admin hours on the ledger — ✅ FIXED (#5306)

**Where:** `cancel_series` and `delete_event_series` called
`_void_training_credit_before_removal`; the single-event paths call
`_revoke_event_attendance_credit`, which also removes admin-hours entries.
**Fix:** `_revoke_series_attendance_credit`, with
`AdminHoursService.delete_event_attendance_entries_for_events` (one read for
the batch). **Test:** `test_event_series_removal_takes_back_hours.py` (new).

### Flagged — owner decision (`KNOWN_LIMITATIONS.md`)

- **EV2-74 (MED) —** the first occurrence of a series is always the start
  date, whether or not the pattern falls on it (`_generate_recurrence_dates`,
  `current = start_datetime`). By-weekday and custom-day series get an
  off-pattern first event, and an annual by-weekday series started earlier in
  the year than its month skips that year. Two possible rules; see
  `KNOWN_LIMITATIONS.md`.
- **EV2-80 (LOW) —** `promote_from_waitlist` does not read `allow_guests`, so
  a waiting party with guests is promoted after the organizer turns guests
  off; and Promote works on a draft, sending a notice about an event the
  member cannot open.

- **EV2-83 (MED) —** until #5302, a check-in left a Maybe, Not going or
  waitlisted answer in place. Finalize credited the row, `get_event_stats`
  left it out of the checked-in count, and `event_attendance_rate` counted it
  above the line only, so a rate could pass 100%. #5302 (a check-in makes the member Going) was held
  as a draft after review found it would seat a waitlisted party on a full
  event and carry the changed answer through a postponement. It was then
  marked ready under the owner's login and **merged on 2026-12-15**, so a check-in making
  the member Going is what `main` does and those findings are live (see Open). Also
  whether a self check-in with no RSVP at a full event should be recorded as
  Going, as it is today.
- **EV2-84 (MED) —** `_credited_check_in_time` clamps to `start_datetime` and
  never reads `actual_start_time`, while the Record Times dialog says credit
  is based on both recorded times.
- **EV2-86 (LOW/MED) —** `get_analytics_summary`'s `check_in_rate` divides by
  every RSVP row, including Not going, waitlisted and events still to come;
  and both average-arrival figures read officer check-ins as zero minutes.
- **EV2-94 (MED) —** a "this and future" series edit
  (`update_future_events`) tells nobody. Moving every remaining drill from
  7pm to 6pm, or to another station, sends no bell entry and no email; the
  same edit to one event does. One notice per occurrence could be dozens per
  member, so what is sent is the owner's choice.
- **EV2-98 (LOW) —** an attendance correction is not held to the event it is
  for. Edit Times (`override_rsvp_attendance`) and an approved attendance
  request (`EventAttendancePetitionService.approve`) check only that the
  check-out is after the check-in and not in the future, and the override
  duration is credited as given. A check-in typed on the wrong day credits a
  day of hours for a two-hour drill. Whether to refuse times outside the
  event's day, cap the credit at the event's length, or leave corrections
  free is the owner's.
- **EV2-96 (LOW) —** nothing bounds an event's length. The form, a series, a
  postponement and the CSV import each check only that the end is after the
  start, so an end typed with next year's date is accepted. The default
  length setting is already capped at 30 days (`MAX_EVENT_DURATION_MINUTES`).

### Fixed in the fifth sitting

#### EV2-90 — LOW — Add a member could free or queue a seat without the waitlist following — fixed (#5317)

**Where:** `manager_add_attendee` and the bulk route. Changing a Going
member's answer freed their seats and promoted nobody; putting a member on the
waitlist kept their old `responded_at`, ahead of members already waiting.
**Fix:** the change joins the back of the queue and the freed seats are
filled. From review of the fix: the promotion passes over the rows the same
request moved to the waitlist (a member moved there was otherwise promoted
straight back); the bulk route sets every answer first and fills once; the
fill is bounded by the size of the waitlist and not by fifty; a member listed
twice in one request is set once; a checked-in member keeps their seat, guests
and answer time. **Tests:** `test_event_add_member_waitlist.py` (unit) and
`test_event_add_member_waitlist_integration.py`. **Left:** the route's
API-only `checked_in: true` still stamps the moment of the call.

#### EV2-91 — LOW/MED — An excused business meeting stayed on the member's missed list — ✅ FIXED (#5318)

**Where:** `_excused_event_ids` read attendance waivers for training sessions
only, so a member excused from a mandatory business meeting still saw it under
"missed". **Fix:** the workflow filter is removed. **Tests:**
`test_event_missed_list_meeting_excusal.py` (new) and one case in
`test_attendance_waiver_grading.py`.

#### EV2-92 — MED — An organizer's notice could tell a member something untrue — ✅ FIXED (#5319)

**Where:** `send_event_notification`. The panel sends any kind of notice to
any audience at any time. "Missed Event Notice" to all members told the
members who had checked in that they missed it, and before the event told
everyone so; "Check-In Confirmation" to all members told members who never
checked in that their check-in was confirmed. **Fix:** a missed notice is
refused until the event has ended and is not sent to anyone who checked in; a
confirmation goes only to members who did. From review: an audience that comes
out empty is refused for every kind, because a send to nobody was reported as
a success and the panel cleared the organizer's message.
**Test:** `test_event_notice_says_what_happened.py` (new).

#### EV2-93 — MED — An edit that moved an event did not tell the waitlist, or tell of a picked location — ✅ FIXED (#5320)

**Where:** `PATCH /events/{id}`. The change notice went to Going and Maybe
only, and watched the typed location but not `location_id`, which is what the
edit form's location picker writes. **Fix:** everyone who has not declined is
told (the rule EV2-88 set for cancel and postpone); `location_id` counts as
the location; the changes are named in a fixed order as "title, start time,
end time, location". **Test:** `test_event_edit_tells_who_it_affects.py`
(new).

#### EV2-95 — MED — "Remind everyone" reminded members on leave — ✅ FIXED (#5322)

**Where:** the Send reminders route asked `send_event_reminders` who was due,
discarded the answer and sent to the notice path's audience "all", which is
every member. The list it discarded leaves out members on leave who have not
answered Going or Maybe (owner decision 2026-12-01). **Fix:** the notice goes
to the list worked out; with nobody due the route says so.
**Test:** `test_event_send_reminders_on_leave.py` (new).

### Open

- **EV2-83, since #5302 merged —** three confirmed defects are live on `main`
  and wait on the owner's rules (see Flagged): a waitlisted member who checks
  themselves in at a full event becomes Going past the queue (an open
  security-review finding); their waitlisted guests then count as occupied
  seats; a postponement clears the check-in and keeps the changed answer.
  **Fixed 2026-12-22** (migration `f3a8d15c7e42`): a check-in at a full event
  takes no seat, and a postponement restores the earlier answer.
- **EV2-81 (LOW) —** the seat count on a capped event is a locking range read
  (`create_or_update_rsvp`), which on an event with no going RSVPs yet takes a
  gap lock; two first RSVPs to different capped events can then deadlock. Not
  reproduced; it needs two database sessions.
- **EV2-82, the rolling extender's part (LOW) —** occurrences added after a
  clamped one inherit a lead of zero; the cure stores the lead on the series
  (see the EV2-82 entry above).
- **EV2-99 (LOW/MED) — fixed in the form (#5357); the API's part stays.**
  Settled against the form in the seventh sitting. The edit form always sends
  the deadline it shows, and `handleStartDateChange` moved the end with a
  changed start and left the deadline where it was: an event moved a month out
  closed its RSVPs a month early. The form now carries the deadline with the
  start, the same wall-clock time ahead of it, which is
  `rsvp_deadline_after_move`'s rule for a postponement and a series edit.
  From review of the fix: a moved deadline that lands in the hour the clocks
  skip is resolved as `rsvp_deadline_at` resolves it (on the offset from
  before the change, and no later than the start), so the form shows the time
  it saves. Five tests were red on the unchanged form.
  **What stays:** `update_event` itself never moves `rsvp_deadline`, so an API
  call that sends only a new start, and `sync_calendar_event_date` (an
  outreach request rescheduled after its event is on the calendar, which
  sends only the new start and end), leave the deadline on the old date.
  `update_event` also accepts a deadline after the start; only the form
  refuses one.
- **EV2-101 (LOW) — fixed (#5372).** Events settings, Public
  Requests: the Minimum Lead Time box called its save on every keystroke.
  Typing 30 over 21 sent 3 and then 30 as two requests that could land in
  either order, and an empty box was ignored, so the field could not be
  cleared on the way to a new number. It now holds a draft and saves on blur
  or Enter, as the mandatory RSVP window on the same screen does. From review
  of the fix: the box is locked while a save is in flight, so the answer
  cannot overwrite newer typing.
- **EV2-102 (LOW) — open.** An event's `reminder_schedule` accepts a lead of
  up to 720 hours (`MAX_REMINDER_LEAD_HOURS`, 30 days), and
  `run_event_reminders` loads only events starting within the next 168. A
  reminder set more than a week out is first looked at when the event is a
  week away, is already past due, and goes out then with any other due
  interval as one reminder. The form offers nothing over a week, and a
  department's reminder rule is capped at 168 hours, so only an API call
  reaches it.
- **EV2-103 — for the owner.** With the audience "All active members", the
  scheduled reminder goes to every current member except those on leave, and
  that includes a member who answered Not Going. Their in-app notice reads
  'Your event "…" starts tomorrow.' The manual "Remind everyone" on the event
  page goes only to members who have not answered. Whether a member who
  declined should get the scheduled reminder is a rule to choose.
- **EV2-100 (LOW) — small things seen in the frontend and not changed.**
  `validate()` in the form model orders the start, end and deadline by
  `new Date(<datetime-local value>)`, which reads them in the browser's zone
  and not the department's; the two disagree only inside a clock change, for
  someone in another zone. An event that spans the hour the clocks repeat
  shows the same wall-clock hour twice, so the pickers cannot hold it and a
  re-save can change its length (not reproduced). `getRelativeDayLabel` works
  out tomorrow as now plus 24 hours, so in the first hour of a 25-hour day
  an event tomorrow shows its date and not "Tomorrow". The `.ics` download
  does not fold long lines or escape a bare carriage return. The Upcoming
  list is the nearest 100 events with no way to load more, so search and the
  title and RSVP-count sorts act on those 100 (EV2-12's decision covers the
  Past view).
  From review of #5357, two more clock-change edges, both on the Sunday the
  clocks go forward and both left as they are: a deadline held to the start
  there is then refused by the form's own "deadline must be before the start"
  check, so the officer picks the time; and because the start picker sends a
  date change and a time change separately, a deadline resolved out of the
  skipped hour by the first is measured from its resolved time by the second,
  so date-then-time ends an hour later than time-then-date.
  From the eighth sitting: the attendance row's "(times edited)" marker shows
  only when the check-in was edited, not when the check-out alone was; the
  "Duration: N minutes" line in the edit-times and record-times dialogs is the
  plain difference of the two boxes read in the browser's zone, so it can
  show a negative number before the save is refused and is not the credited
  figure the row shows afterwards.
- **EV2-97 (LOW) — small things seen and not changed.** Events settings
  serves and stores `cancellation.require_reason`,
  `cancellation.notify_attendees` and the `qr_code` block, and nothing reads
  them (no screen offers them either). `POST /events/{id}/promote-waitlist`,
  which the app does not call, answers "No waitlisted users found" when
  members are waiting and the event is full. `list_missed_mandatory_events`
  returns the oldest 500. The CSV import reads a wall-clock time in the hour
  the clocks skip as the hour after (the EV2-82 case, for an import).

### Verified good ✅ (so far)

- **Series in the department's zone:** dates are stepped in wall-clock time
  and converted back, so a weekly 7pm stays 7pm across a daylight-saving
  change; custom weekdays, the Nth weekday and skipped dates are matched on
  the department's calendar day. The form's weekday numbers (Mon = 0) match
  Python's, and the series end is sent as 23:59 local so the last day counts.
- **Month and year clamps:** the 31st and 29 February return to their own day
  after a short month or a non-leap year (`anchor_day`).
- **RSVP deadline per occurrence:** kept as a wall-clock lead before each
  start.
- **Credited time:** override, then measured, then derived; an early tap is
  clamped to the scheduled start at all three writers (self check-out, End
  Event, finalize); negative results floor at 0.
- **Stored and incoming times compare safely:** the ORM load hook stamps
  stored times as UTC and the request schemas normalise through `as_utc`.
- **Seats:** every count goes through `rsvp_seats` or `rsvp_seats_sql`
  (member plus guests, a volunteer's own place excluded); `guest_count` is NOT
  NULL with a default, so the SQL sum cannot lose a row to a NULL. Capacity
  and the head-of-queue read are locking reads under the event row lock, and
  the queue order is `(responded_at, id)` in both places that use it.
- **Series RSVP:** each occurrence goes through the single-event path, so the
  cap, guests rule, deadline and lock apply per date, and a refused date is
  rolled back before the next.
- **Moving an event:** refused when it would leave an existing check-in
  outside the new check-in window; sent reminders are forgotten when the start
  moves.
- **Series edits:** each occurrence moves by the anchor's shift in wall-clock
  time and takes the new length; an RSVP deadline sent with the edit keeps its
  lead before each occurrence's own start; finalized occurrences are compared
  against their own values; stranded check-ins and room clashes are checked
  per occurrence before anything is written.
- **Postponing:** refused in the past, onto a booked room, on a finalized or
  cancelled event, and while attendance requests are pending; check-ins,
  corrections and reminder markers are cleared; the same postponement twice
  acts once.
- **Manual reminders:** current members only (`User.is_active`, which is
  `ACTIVE_ACCOUNT_STATUSES` and not deleted), minus members on leave (but see
  EV2-95 for what the route then sent).
- **Creating and listing:** the organizer, location and training links of a
  new event are checked against the department; the list's counts are seats
  for going and rows for the waitlist, as the detail page's are; a draft
  answers 404 to a caller who may not see it; the detail page's waitlist
  position uses the promotion order and leaves out parties that can never fit.
- **Missed mandatory events:** leaves out events before the member joined,
  during leave, excused by a waiver, or mandatory only for a membership type
  the member does not hold (but see EV2-91 for a business meeting).
- **CSV import:** times are read as the department's wall clock; each row is
  its own savepoint; an end at or before the start, and a title or location
  longer than its column, are refused by row.
- **Templates:** location, training and staffing links are checked against
  the department on create and update; delete deactivates.
- **Outreach requests:** the lead time is measured in calendar days on the
  department's calendar, from the earliest date the requester named; a
  confirmed end is resolved once (`resolve_confirmed_end`) and stored, so the
  two-hour fallbacks elsewhere are reached only by rows with no stored end;
  the signup sheet's date is the department's calendar day of the start.
- **Attendance requests:** refused while check-in is still open and after 30
  days from the event's effective end; one per member per event, reusing a
  withdrawn row; approval is serialized against finalize by the event row
  lock and refused on a finalized event.
- **Leave:** derived per event from the department's calendar day, one set of
  reads however many members and events; only training sessions and business
  meetings.
- **Signup sheets:** open seats come from the same count the sheet shows and
  drop out when signup would be refused; a seat change settles the event's
  RSVPs idempotently, never touches a checked-in row, and promotes from the
  waitlist only when attendee seats were freed on a capped event.

- **Attendance locks and reads:** every attendance writer takes the event row
  lock with `populate_existing`; finalize's roster read is a locking read;
  the close and the credit land in one transaction; reopen clears only
  derived durations and End Event's bulk check-outs.
- **Override times:** a duration derived from two override times is dropped
  when either is cleared; an explicit 0 is honoured as no credit in
  `credited_minutes` and in the admin-hours resync.
- **Removals:** removing an attendee, cancelling, deleting and postponing one
  event each take back admin hours and training credit; a deleted series
  parent hands the series to its earliest live occurrence; a "this and future"
  delete or cancel ends the series at the last kept occurrence and switches
  rolling extension off.
- **Duplicate:** always a draft, with no RSVPs, lifecycle markers, actual
  times or recurrence carried over.
- **Attendance rate:** one definition in `event_attendance_rate.py`, used by
  the dashboard and the report; only ended events with a Going answer are
  graded (but see EV2-83 for what it counts above the line).
- **Monthly counts:** grouped by the department's month, not the UTC month.
- **The list's RSVP gate:** `isRsvpClosed` withholds the buttons on the two
  time checks `create_or_update_rsvp` makes (ended, deadline passed); they
  differ only at the deadline's own instant.
- **Full means seats:** `isRosterFull` compares `occupied_seats` with the
  cap, the server's seat count, and not the number of members going.
- **Finalized edits:** the form leaves out the fields
  `ATTENDANCE_SENSITIVE_UPDATE_FIELDS` locks (a parity test holds the two
  lists together), and fills a missing check-in lead with 15 or 60 minutes as
  `_effective_attendance_values` reads it, so a re-sent default is not a
  change.
- **Series saves:** "this and all future" sends only what differs from the
  loaded occurrence, and start, end and deadline together or not at all, which
  is what `update_future_events` needs to keep each occurrence's shift,
  length and lead.
- **Department time in the form:** stored instants are shown and sent in the
  department's zone; a template's default start is the next full hour there;
  a series' end date is 23:59 that day there, and reads back as the same
  calendar date.
- **Next 30 days:** midnight to midnight on the department's calendar, the
  window the dashboard card counts.
- **The event page's gates:** RSVP, self check-in, the QR code and "ask to be
  marked present" open and close on the server's own fields
  (`check_in_opens_at`, `check_in_closes_at`, `attendance_finalized_at`,
  `can_manage_organizers`), not on times worked out in the page.
- **Seats on the page:** the capacity line and bar use `occupied_seats` and
  the server's `capacity_percentage`; the waitlist line uses the server's
  position and count.
- **Editing a member's times:** the dialog opens on the credited times and
  sends only the box that was changed, so an unchanged save credits nothing
  new; the row's duration is the server's `credited_duration_minutes`.
- **Guests:** the RSVP dialog's limit of 10 is the schema's.
- **Hour mappings:** the settings screen leaves the 100% total per source to
  the server, which checks it under a lock.
- **Scheduled reminders:** a day-level reminder goes out at the department's
  reminder time on the right calendar day in its zone; a draft or cancelled
  event is skipped; several intervals falling due together send one
  reminder; each event's stamp is committed before the next event can fail;
  a member on leave is left out unless they answered Going or Maybe.
- **Rolling series:** new occurrences copy the latest live occurrence and not
  the parent, keep the series' own day of the month and its deadline lead,
  and never recreate a date a cancelled occurrence holds.

### Clock-shift runs (ninth sitting)

The clock-sensitive event tests were run with the clock moved to the hours
this class of defect fails at (pitfall #40). All passed.

- Backend, `CLOCK_SHIFT_AT=00:30` (just past UTC midnight), `-p
tests.clock_shift`: `tests/test_event*.py`, 1,039 unit tests passed;
  `tests/test_attendance*.py` and `tests/test_rsvp*.py`, 246 passed.
- Backend, `CLOCK_SHIFT_AT=05:30` (just past midnight US Eastern): the same
  three sets together, 1,285 passed.
- Frontend, `TZ=America/New_York CLOCK_SHIFT_AT=19:30`, with
  `vitest.clock-shift.config.ts`: the event utilities, form, detail page,
  list, settings and hooks, 90 files, 1,193 tests passed.

Integration tests were not part of these runs: there is no database in the
review environment, and the nightly Clock Shift workflow covers them.

### Owner decisions of 2026-12-16 that touch this pass

The owner's decisions on earlier open items (EV2-7 to EV2-14) were recorded in
`KNOWN_LIMITATIONS.md` on 2026-12-16 as "recorded, not yet built". Three bear
on this pass. This review built none of them.

- **EV2-8** (raising or clearing the cap promotes everyone who now fits;
  lowering it never bumps a going member unless their own party grew). This
  is what EV2-78 (#5282, #5301) and EV2-77 (#5272) already do: whoever
  builds EV2-8 should check it against those and may find nothing left.
- **EV2-10** (self check-in uses a rotating QR code, and capacity is
  respected). "Capacity is respected" answers the first of EV2-83's three
  rules in principle, a waitlisted member checking in at a full event. It
  does not say what that check-in becomes (refused, or recorded without a
  seat), so EV2-83 stays with the owner.
- **EV2-12** (the Past view sorts newest first on the server, with paging).
  Confirmed again in the seventh sitting: `list_events` orders by start
  ascending with a default limit of 100, and the Past view sends no limit.

### Not read yet

In `event_service.py`, the RSVP-needs retention helpers. In
`endpoints/events.py`, the public and outreach calendars and the transfer,
staffing, attachment, event-folder and guest-link routes. All of
`endpoints/event_requests.py`, and `event_request_service.py`,
`event_attendance_petition_service.py` and `event_staffing_service.py` apart
from the functions named under the sixth sitting. `event_organizer_service.py`.
In the frontend:
`services/eventServices.ts`, the event form's sections and `EventComposer`,
the training-event form and `trainingDetailsModel.ts`, the monitoring, QR,
self check-in, analytics and public request pages, and everything in the
eighth sitting's files that is not arithmetic.

The pass closed at the end of the two days it was given with the list above
unread. It is not a finished line-by-line read of the module: the backend
service's calculations, the routes named under the sixth sitting, the
scheduled tasks and the frontend's arithmetic were read; the rest was not.
A later pass should start from this list.

### Completion gate (2026-12-17, at `0209d281`)

- `cd frontend && npm run typecheck`: clean.
- `cd backend && flake8 app/ tests/`: clean.
- `cd backend && black --check app/ tests/`: clean, 3,121 files unchanged.
- `cd frontend && npm run lint`: **not completed in the review environment.**
  The whole-tree run is killed for lack of memory there, twice. In its place:
  ESLint with `--max-warnings 0` over `components/event-form`,
  `components/event-detail`, `components/events`, `pages/events-settings`,
  `utils` and the five event pages and hooks this pass changed, all clean;
  and CI's "Frontend Lint, Typecheck & Build" job, which runs the whole-tree
  lint, is green on `main` at this commit.
- Tests for what the pass touched: every code PR's own tests were red before
  its change and green after, and each merged with CI green. The
  clock-shift runs above re-ran 1,285 backend unit tests and 1,193 frontend
  tests on 2026-12-16, all passing. Integration tests run only in CI; the
  last code PRs' integration jobs passed there.

### Pull requests of this pass

Code: #5254, #5256, #5261, #5271, #5272, #5282, #5284, #5300, #5301, #5302,
#5303, #5304, #5305, #5306, #5317, #5318, #5319, #5320, #5322, #5357, #5372.
Docs: one for each sitting; from the fourth sitting on these are #5307,
#5323, #5348, #5358, #5373 and #5399, then the one that carries this section.
Outside the review, to unblock `main`: #5344 (one Alembic head and the schema
docs' column count). All are merged.

#5302 merged while its review findings were open; the three defects it left
are EV2-83, which is with the owner.

## Pass 9 (2026-12-11) — RSVP needs after the RSVP, the TBD re-schedule crew, outreach privacy and pass 8's open list: 5 fixed, 2 flagged

### Scope

New since pass 8 (`a3658500c`), every change read:

- `600c24f1a` and `1bf12dcb8`: the roster counts and filters members'
  dietary and accessibility requests; saving Event Needs updates the member's
  own upcoming RSVPs; a nightly task clears both answers 30 days after an
  event ends; exporting the roster is recorded first
  (`POST /events/{id}/rsvps/export-record`); the roster reads every page.
- `445b663b2` and `e611c66ff`: re-scheduling a request after a TBD
  postponement copies the stood-down night's apparatus crew, only for a
  caller holding `apparatus_events.manage`, in one commit.
- `ea19003b8`, `35b7248a9`, `1afe115a6`: the outreach sheet's notices leave
  out whoever the event's own notice told, and say "event".
- `927dab11c`, `383cfd3c3`, `2fbb3026a`: the public calendar and website hide
  an outreach event's requester details, and a duplicate of one is
  sanitised; `user_checked_out` on the event detail.
- `ea488b3e4`, `3439bc70d`: check-out shown on the page and the roster.
- `6a48dda2c`: the list's RSVP counts as one grouped query over a page CTE.
- `82b29739f`: the RSVP form keeps the saved answer apart from pending edits.
- `74dbb5fe3`: HEIC converted on upload (the attachment list's `accept`).

Then pass 8's flagged and open items, then every route in `events.py` (72),
`event_requests.py` (31), `event_attendance_petitions.py` (7) and the
public guest-link router (4) for its gate, org scoping, client FKs and rate
limit. Ids run EV2-60 to EV2-69. Each fix has a test that was red on the
unfixed code.

### Fixed

#### EV2-60 — LOW — A declined member's old answer was still treated as a request — ✅ FIXED

**Where:** `components/event-detail/EventRSVPSection.tsx:110-111,328`,
`pages/EventDetailPage.tsx:1223`, `endpoints/events.py:2788`
(`record_attendance_export`); the shared rule is `standingRequests` in
`utils/eventHelpers.ts:455`.

**What happened:** `1bf12dcb8` stopped counting and filtering a declined
member's leftover dietary or accessibility answer, because the form does not
ask a declining member and so never clears it. The rest of the roster did not
follow. The row still carried a "Has a request" badge that the filter of the
same name left out, and its menu spelled the answer out. The export warned
about it and wrote it into the file. The audit record of the export counted
it, and also counted a whitespace-only answer the page writes as blank.

**Fix:** one helper decides what an RSVP still asks for, and the counts,
filter, badge, menu, the export's warning and the file all use it. The audit
count applies the same rule in SQL: not declined, and not blank once trimmed.

**Tests (red first):** `EventRSVPSection.test.tsx` "does not mark a declined
member's row…", `EventDetailPage.test.tsx` "leaves a declined member's old
answer out of the file", `test_rsvp_needs_followup.py::
test_a_declined_members_old_answer_is_not_counted`.

#### EV2-61 — LOW — The request form's remove-role button was small and named by `title` only — ✅ FIXED

Pass 8's open item. `pages/EventRequestsTab.tsx:1329`: the button is now
`btn-icon` (44px on a phone or touch screen) and named "Remove role N", as
the staffing card's is; its icon is hidden from assistive tech.
**Test:** `EventRequestsTab.test.tsx` "names the remove button…".

#### EV2-62 — LOW — The roster's Check In buttons did not name the member — ✅ FIXED

Pass 8's open item. `EventRSVPSection.tsx:415`: each reads "Check in
{name}", so a list of buttons can tell one row from the next. The visible
text is unchanged and is the start of the name (WCAG 2.5.3).
**Test:** `EventRSVPSection.test.tsx` "names the member on their Check In
button".

**Tests changed with the code, and why:** four existing assertions looked
the roster button up by the exact name "Check In"
(`EventRSVPSection.test.tsx` three times, `EventDetailPage.test.tsx` "sends
one check-in for a double tap"), and two by `/^check in$/i`
(`EventDetailPage.test.tsx` "should show Check In button…" and "shows the
organizer the roster…"). The name is what this fix changes, so they now look
for "Check in {name}". The organizer test also asserts the header's Check In
separately, which it had only counted before. No assertion was loosened.

#### EV2-63 — LOW — "Respond anyway" on an on-leave card did not name the event — ✅ FIXED

Pass 8's open item. `components/events/EventListCard.tsx:396`: named
"Respond anyway to {title}". The one test that clicked it by its old name
(`EventListCard.test.tsx`) now uses the new one; that change is the fix.

#### EV2-65 — LOW — The public event calendar had no rate limit — ✅ FIXED

**Where:** `endpoints/events.py:1669` (`_rate_limit_public_calendar`).

`GET /events/public-calendar` is unauthenticated and queries the database for
any department named, and it was the only public events route with no limit.
It now allows 240 reads a minute per address, the public website's
allowance for the same list, refused before the database is asked, through
the Redis-backed `public_rate_limit` and `get_client_ip`.
**Test:** `test_public_calendar_rate_limit.py` (the scripted-reads case was
red; the other-address case guards against over-reach).

### Flagged — owner decisions (`KNOWN_LIMITATIONS.md`)

- **EV2-64 (LOW/MED) — fixed 2026-12-12 (a key the submitting page sends;
  see `KNOWN_LIMITATIONS.md`).** `POST /event-requests/public` has no idempotency
  key (`event_requests.py:317`). A retried or doubled submit stores two
  requests, sends two confirmations and spends two of the department's daily
  allowance. A key needs a rule, such as the same email, type and dates
  within some minutes, or a client request id; two genuine requests from one
  school are possible.
- **EV2-67 (LOW) —** The department's iCal feed (`api/public/calendar.py:159`)
  lists outreach events with the generated title ("Station Tour — {requester
  or organisation}") and the venue address. The public calendar and website
  hide both since `927dab11c`. The feed is token-protected and meant for the
  department's own calendars, but a department may publish its link.

### Open (LOW, recorded here only)

- **EV2-66 —** `schedule_request`'s move branch (`event_requests.py:1807`)
  calls `update_event` without `defer_commit`, so moving an existing entry
  commits the request's new status and date before the staffing sheet moves
  and the activity is written. `e611c66ff` made the create branch one commit;
  the move branch needs `update_event`'s post-commit hook run by the caller,
  which is more than a one-line change.
- **EV2-68 —** `GET /events/public-calendar` answers for a department that
  has been deactivated (`upcoming_public_events` checks only the id), unlike
  `GET /event-requests/types/labels`.
- **EV2-69 (Devin, on #5134) —** The attendance CSV is written from the
  roster the page loaded, but `record_attendance_export`
  (`events.py:2823`) counts requests from the database at export time. An
  RSVP that changes in between makes the audit count disagree with the
  file. Before EV2-60 it over-counted a member who declined; since then it
  under-counts one. Closing it means building the file and its count
  from one server-side roster, which is a new export endpoint and
  contract and more than this pass should change.
- `EventService.cancellation_told` is set to everyone the cancellation notice
  is addressed to before it is sent. A notice that then fails is not retried
  by the sheet's notice. Both notices are non-fatal by design.
- Pass 8's EV2-38, EV2-40, EV2-41, EV2-44 and EV2-45 are still present and
  still flagged. **EV2-59 is closed:** `9fdbbe8d` (on `main` before pass 8 was
  written) sends one excuse request per allowed occurrence when a series
  decline asks to be excused.

### Verified good ✅

- **Profile sync:** touches only the caller's own RSVPs in their department
  that they answered themselves (an `RSVPHistory` row with no `changed_by`,
  not automatic), not declined, on events whose recorded or scheduled end is
  ahead; dietary only where the event asks. Every member path into
  `create_or_update_rsvp` writes that history row.
- **Retention:** org-scoped, uses the recorded finish where there is one, and
  is safe to run twice (a cleared row no longer matches; nothing is sent).
- **Export record:** gated by `_authorize_attendance_manager`, the event is
  org-scoped (404 for another department's), a failed audit insert answers
  503 and the page makes no file, and the route is in the monitored export
  list.
- **Grouped list counts:** the page CTE keeps every filter, the totals and
  the caller's RSVP join are org-scoped, and the order breaks ties on id.
- **Crew carry-over:** the request is org-scoped, the copy needs
  `apparatus_events.manage`, it refuses a target that already has a crew,
  checks conflicts first, and commits with the event and link in one go.
- **Outreach privacy:** the requester-description test uses `like_pattern`
  with `escape=LIKE_ESCAPE_CHAR`; a duplicate of a linked event drops the
  title, description and location.
- **Sheet notices:** the calendar entry is cancelled before the sheet on all
  three request paths, so the sheet tells only those the event did not.
- **Route inventory:** every authenticated route carries `get_current_user`
  or a `require_permission`; the public ones are `/public-calendar` (now
  limited), `POST /event-requests/public` (rate limit, then CAPTCHA), the
  three status-token routes (limited), `/types/labels` and the guest-link
  router (limited). Sweeps: `test_like_escaping`, `test_log_call_shape`,
  `test_capacity_locking`, `test_account_status_gates`,
  `test_csv_writer_sweep`, `test_org_scoping_ratchet`,
  `test_permission_gate_branch_sweep`, `test_import_time_clock_sweep`,
  `test_endpoint_auth_coverage`: 127 passed.

### Not read

The CRR repeat-visit change (`e21a2faeb`) beyond its event card, and the
email-template migration in `1afe115a6`, belong to other features' reviews.

### Completion gate

- **Backend:**
  - `flake8`, `black --check` and `isort --check-only` are clean on the
    changed files.
  - `mypy_ratchet.py`: 0 errors, matching the baseline.
  - `check_endpoint_permissions.py --strict`: 0 errors, 0 warnings.
  - Every `test_event*`, `test_rsvp*`, `test_attendance_waiver_*`,
    `test_public_event*`, `test_public_site*`, `test_public_calendar*`,
    `test_outreach*` and `test_apparatus_event_request*` file: 2734 passed.
  - The sweeps above: 127 passed.
- **Frontend:**
  - `typecheck`, `typecheck:tests` and `eslint src --max-warnings 0` are
    clean.
  - The event detail, events list, event pages, utils, RSVP hook, event
    services, dialog and touch-target integrity tests: 178 files, 2446 tests
    passed.
  - The build is clean. The initial bundle is 404.8 KB (budget 407.0 KB).

## Pass 8 (2026-12-05) — the decline-and-excuse form, pass 7's open list, and stale event screens: 10 fixed, 3 flagged

### Scope

New since pass 7:

- `3d5d50597`: one form to decline and ask to be excused, and Going takes a
  pending request back;
- `3e8e75e46`: the RSVP form asks about food only where it is served and
  saves a member's needs;
- `da8467f5b`: waiver requests closed by a session's move or cancellation
  name the officer;
- `07625f1c3` and `5ee7caf9e`: members on leave;
- `70c581875`: photo metadata stripped from uploads.

The pass read these first, then re-checked pass 7's open list. Both reads were
delegated, and every finding was re-checked against the code before it was
recorded. Each fix has a test that was red on the unfixed code. Ids run
EV2-42 to EV2-45 for the backend read and EV2-51 to EV2-59 for the frontend
read; EV2-46 to EV2-50 are unused.

### Fixed — backend

#### EV2-42 — MED-LOW — An RSVP that saved answered 500 — ✅ FIXED

**Where:** `event_service._withdraw_excuse_requests`.

**What happened:** Going withdraws the member's pending excuse request after
the RSVP commits. When that withdrawal failed, for example because an officer
decided the request in the same moment, the service rolled the session back.
The rollback expired the member row, which is the signed-in user the endpoint
reads to build its response. The member got a 500 for an RSVP that had saved.
A second pending request in the same loop failed on the same expired row.

**Fix:** the member is refreshed after the rollback.

**Test:** `test_rsvp_withdraws_excuse.py`.

#### EV2-43 — LOW — The public request status page had no rate limit — ✅ FIXED

This was pass 7's open item. `GET /event-requests/status/{token}` now allows
30 lookups a minute per address, refused before the database is read. It uses
its own counter, so a requester reloading their page does not spend the
allowance that cancel and feedback share. This is defence in depth: the token
is 256 bits.

**Test:** `test_event_request_status_rate_limit.py`.

**Follow-up (PR review):** the per-address counter was spent before the token
was checked, so a guesser used up the allowance of every real link reached
from the same address — everyone behind one NAT, or behind a proxy that
`TRUSTED_PROXY_IPS` does not name. The address itself was already read with
`get_client_ip`, which honours that setting. The limit is now two counters: 30
lookups a minute of one link, keyed on the token's hash and checked first, and
30 unknown tokens a minute per address, counted only after a lookup misses and
answered with 429 instead of 404 once spent. A guess can no longer cost a real
link its page. The price is that a refused guess is now looked up first — one
indexed hash match — rather than refused before the database is read.

**Second follow-up (PR review):** that price was unbounded — every guess past
the 30th was still looked up — and the per-link counter, made before the
lookup, left one counter behind for every distinct guess. A third counter now
runs before the lookup: 300 lookups a minute per address, ten times the other
two, so it bounds a guesser's database work without a guesser behind a shared
address reaching it in the course of what the other limits already refuse.
The per-link counter is spent only once the link has been found. The trade-off
that remains is the one any per-address limit has: a caller sending more than
300 lookups a minute from a shared address holds up the real links behind it
until the minute passes.

### Fixed — frontend

#### EV2-51 — MED-LOW — A change of mind after a partial save was not saved — ✅ FIXED

**When it happened:** a member declined and asked to be excused. The decline
saved but the request failed, so the form stayed open.

**What went wrong:** every later submit skipped the RSVP. Choosing Going then
closed the form with nothing saved, and an edited note was dropped too.

**Fix:** the RSVP is skipped only while the form still carries the saved
decline and its request. Changes to the answer, note, guest count, series
choice, or accommodation fields trigger a fresh RSVP save (also FE2-22).

#### EV2-52 — LOW — Leaving that form showed the old answer — ✅ FIXED

Cancel after the partial save did not refresh the page behind the form, which
kept showing Going. Closing now refreshes the page when a decline was saved,
even if the member made an unsaved edit afterward (also FE2-23).

#### EV2-53 — MED-LOW — The detail page kept the previous event — ✅ FIXED

This item was open in passes 6 and 7. Moving between `/events/:id` addresses
(the next occurrence, or the back button) reused the page. If the earlier
event's response arrived last, it was shown at the new address, where every
action targets the new event. The route now keys the page by event id.

#### EV2-54 — LOW-MED — The requests page kept typed text and stale responses — ✅ FIXED

This was pass 7's open item. Moving to another request kept a typed comment,
schedule details or postpone reason. A late response for the previous request
replaced the new one. The tab is now keyed by request id.

#### EV2-55 — LOW — The request postpone picker was unnamed and used the browser's day — ✅ FIXED

This was pass 7's open item.

- **Names:** the date label was tied to no control, the time selects read
  "Time hour", and the comment box had only a placeholder. All three now have
  names.
- **Date:** a time picked before a date was dated on the browser's today
  rather than the department's. It now uses the department's timezone.

#### EV2-56 — LOW — The event form's pickers were unnamed or on the browser's clock — ✅ FIXED

This was pass 7's open item. The RSVP deadline's time selects are named. The
deadline, start and end pickers now take the department's timezone.

#### EV2-57 — LOW — Editing a signup role dropped keyboard focus — ✅ FIXED

This was pass 7's open item, and it applied to both the request form and the
staffing card. Rows were keyed by role, so changing a row's role remounted the
row. Rows are now keyed by position; every control in them is controlled.

#### EV2-58 — LOW-MED — Officer Check In had no in-flight guard — ✅ FIXED

This item was open in passes 6 and 7. A double tap sent two check-ins, and the
second's "already checked in" error showed after the success toast. This
applied to the roster and the check-in dialog. Each member's button is now
held until their check-in settles.

### Flagged — owner decisions (`KNOWN_LIMITATIONS.md`)

- **EV2-44 (LOW) —** The attachment list and the event response return each
  file's internal `file_path` to every member who can view the event. The
  create, duplicate and series paths send that list back, so removing the
  field needs a separate response shape.
- **EV2-45 (LOW) —** The training and meeting "declined without asking" routes
  each accept an event of the other type. The only effect is on the member's
  own reminder.
- **EV2-59 (LOW) —** "Apply to all future events" with Not going and "Ask to be
  excused" declines every session in the series, but asks to be excused from
  this one only.
- EV2-38 to EV2-41 are unchanged.

### Open (LOW, recorded here only)

- The request form's remove-role button is about 32px on a phone, and its only
  name is a `title`.
- The roster's Check In buttons do not name the member.
- "Respond anyway" on an on-leave card does not name the event.

### Verified good ✅

- **Decline-and-excuse:**
  - A "declined without asking" claim is scoped to the member and department,
    is written only while the RSVP says Not going, and is idempotent on its
    unique key.
  - The withdrawal runs only on the member's own path.
- **Saved needs:**
  - An unasked need is dropped from the payload rather than cleared.
  - Needs are copied only when sent, are encrypted, are redacted from MCP and
    are cleared on anonymization.
  - `/users/me/event-needs` is uncached.
- **Waiver requests closed by a session's move or cancellation:** the officer
  is read in the department only, and an actor from another department is
  ignored.
- **Members on leave:**
  - The member queries use `User.is_active`, which covers probationary members
    (pitfall #32).
  - A member on leave who answered Going or Maybe is still reminded.
- **Photo metadata:** the event attachment upload strips it.
- **The frontend:**
  - The form follows the empty-string rules (pitfall #1), with notes sent as
    an explicit null.
  - There are no `window.*` dialogs; the series gate uses `useConfirm`.
  - Submit buttons are held while sending.
  - Errors go through `FormField`, `ErrorSummary` and `setFromApiError`.
  - The CSV of member requests neutralises spreadsheet formulas.

### Completion gate

- **Backend:**
  - `flake8`, `black` and `isort` are clean on the changed files.
  - `mypy_ratchet.py` reports 0 errors.
  - `check_endpoint_permissions.py --strict` reports 0 errors.
  - Every `test_event*`, `test_rsvp*` and `test_attendance_waiver_*` file:
    1490 passed.
  - The pitfall sweep tests: 107 passed.
- **Frontend:**
  - `typecheck`, `typecheck:tests` and `eslint src --max-warnings 0` are
    clean.
  - The events, event detail, event form, RSVP, dashboard and integrity tests:
    70 files, 1007 tests passed.
  - The build is clean. The initial bundle is 407.0 KB, the same as main.

## Pass 7 (2026-12-01) — CSV import, notices on drafts, attachments, the event form and the request status page: 9 fixed, 4 flagged

### Scope

Pass 6 named what it did not read. This pass read it:

- the backend:
  - `list_events` and its annotations;
  - analytics, CSV import and templates;
  - the event-request intake;
  - the staffing, attachment, guest-link, transfer and postpone routes;
- the frontend:
  - the event composer form and the edit page;
  - the detail cards (attachments, staffing, guests, late attendees);
  - the request status page and the requests tab;
  - templates and the postpone and transfer dialogs.

It also re-checked pass 6's open list. Both reads were delegated, and every
finding was re-checked against the code before it was recorded. Each fix has a
test that was red on the unfixed code.

### Fixed — backend

#### EV2-29 — MED — CSV import read every time as UTC — ✅ FIXED

`import_events_from_csv` stamped a time with no zone as UTC. The import
dialog's own example (`2026-04-01 18:00`) is an evening meeting, and nothing
said UTC, so an Eastern department's 7 pm meeting was imported at 3 pm. West
of UTC, an evening event could land on the previous day. Times are now read
on the department's clock, and the dialog says so. Events imported before
this are not corrected. Test: `test_event_csv_import.py` → "a time is read on
the department's clock".

#### EV2-30 — LOW-MED — A CSV row's database error was returned verbatim — ✅ FIXED

A row that failed at the insert was reported as `str(exc)`. For a database
error, that text includes the SQL statement and every bound parameter, which
went to the client. The usual cause, a title over 200 characters or a
location over 300, is now checked by name before the insert. Any other
failure is reported as "This row could not be saved." and logged by row and
type only. Tests: `test_event_csv_import.py` → "a title too long" and "a
database error is not returned verbatim".

#### EV2-31 — MED-LOW — `/notify` announced a draft — ✅ FIXED

Send reminders refuses a draft (EV2-15), but `/notify` had no such check.
With `target=all`, every member got a notice and an email about an
unpublished event, whose link answered 404 to them. It now refuses a draft.
Test: `test_event_change_emails.py` → "a draft is not announced".

#### EV2-32 — LOW-MED — The volunteer call could be sent for a draft — ✅ FIXED

`send_event_volunteer_call` checked for cancellation but not drafts. The call
emailed the whole membership about an event none of them could open. It now
refuses a draft. Test: `test_event_staffing.py` → the "draft" case of "it is
refused where it cannot be sent".

#### EV2-33 — LOW — The attachment list was rewritten without a lock — ✅ FIXED

Upload and delete each read `Event.attachments`, changed one entry and wrote
the whole list back, with no lock. Two uploads at once left one file stored
but never listed, and two deletes at once brought a removed entry back after
its file was gone. Both now re-read the event with `FOR UPDATE` before the
rewrite. The upload takes the lock after the file is stored, so the scan does
not hold it (pitfall #27). Test: `test_event_attachment_list_locking.py`.

### Fixed — frontend

#### EV2-34 — MED-LOW — Saving an event's edit wrote back the attachment list it loaded — ✅ FIXED

The edit form copied `event.attachments` into its state and sent it back on
every save. A file another officer attached while the form was open was
dropped from the event, and one removed came back as a row whose download
failed. The form only lists attachments, so an edit no longer sends them.
Test: `EventEditPage.test.tsx` → "does not send the attachment list it loaded
with the event".

#### EV2-35 — MED-LOW — A failed public cancel replaced the request status page with "Request Not Found" — ✅ FIXED

On the public status page, a failed cancel went into the page-level error,
which replaced the whole page with "Request Not Found" and no way back. A
cancel that worked, but whose refresh failed, said "Failed to cancel request".
A failed cancel now shows its own error beside the button. A cancel that
worked says so even when the refresh fails. The reason field now has a label.
Tests: `EventRequestStatusPage.test.tsx` → "cancelling".

#### EV2-36 — LOW-MED — An attached file was reported as failed when only the list reload failed — ✅ FIXED

The upload and the list reload shared one `try`, so a reload failure said "The
file could not be attached", and the officer attached it a second time.
Remove had no in-flight guard, so a second tap answered "not found". The
reload now reports its own failure, and Remove is disabled while it runs.
Tests: `EventDetailPage.test.tsx` → "attaching a file" and
`EventAttachmentsList.test.tsx` → "removes a file once".

#### EV2-37 — LOW — A late attendee added without their times was not shown — ✅ FIXED

When the member was added but their times were refused, the attendee list was
not refreshed, so it did not show them as Going. It now is, and the error is
shown. Test: `EventLateAttendeeForm.test.tsx` → "refreshes the list when the
member was added".

### Flagged — owner decisions (`KNOWN_LIMITATIONS.md`)

- **EV2-38 (LOW-MED) —** Volunteer signups can be opened for a draft. The sheet
  becomes an open shift members can see, naming the unpublished event.
- **EV2-39 (LOW) —** Event-change emails and the postponement notice reach
  members who have left, while the reminder task now sends to current members
  only (EV2-22).
- **EV2-40 (LOW) —** A `?template=` link that resolves after the officer has
  started typing remounts the form and loses the input.
- **EV2-41 (LOW) —** The edit form also sends back the event's `custom_fields`
  as it loaded them.

### Open (recorded here only)

- The requests tab keeps a typed comment, schedule details or postpone reason
  when it moves to another request without unmounting, and has no
  stale-response guard on opening one.
- The request postpone picker has no accessible name and no `timezone`, nor
  does the RSVP deadline picker.
- Staffing role rows are keyed by role, so editing a role drops focus.
- The public request status page has no per-IP rate limit, though its
  feedback and cancel routes do. The token is long and the response is
  `no-store`, so this is defence in depth only.
- The attachment list returns each file's internal `file_path` to members who
  can view the event.
- Pass 6's open items still hold:
  - the detail page keeps the previous event's data when moving to another
    event;
  - the officer Check In buttons have no in-flight guard.

### Verified good ✅

- **Routes:**
  - `list_events` is org-scoped, and drafts follow `visible_draft_types`;
  - counts use the same seat filter as promotion;
  - paging is bounded.
- **Templates:** every id is checked in-org (#14c), updates use
  `apply_updates`, and delete is soft.
- **Postpone and transfer:**
  - both lock the row;
  - postpone is safe to repeat (#36);
  - transfer checks both organizers are current members and different people.
- **Attachments:**
  - uploads are typed, size-capped and scanned;
  - downloads are confined to the department's storage area;
  - delete keeps a file another event still references.
- **Guest link:** issuing is idempotent, rotation is audited, and the public
  lookup refuses drafts and cancelled events.
- **Public intake:**
  - the rate limit comes before CAPTCHA;
  - opting out reads as an unknown department;
  - field lengths are capped;
  - status tokens are stored hashed.
- **Frontend:**
  - the form omits blanks on create and sends `null` on edit (#1);
  - times convert in the department's zone;
  - submit buttons have in-flight guards;
  - dialogs use `useConfirm` (#16).

### Completion gate

- Backend:
  - `flake8`, `black --check` (all of `app/` and `tests/`) and
    `isort --check-only` on the changed files: clean.
  - `scripts/mypy_ratchet.py`: 0 errors, matching the baseline.
  - `check_endpoint_permissions.py --strict`: 0 warnings.
  - The event, RSVP, recurrence, staffing, attachment and CSV test files:
    2,091 passed under `-n 3`. The 3 that failed there (the workers share one
    local database) pass serially.
- Frontend:
  - `npm run typecheck` and `npm run typecheck:tests`: clean.
  - `eslint src --max-warnings 0` and `prettier --check`: clean.
  - `vitest run` on the event pages, the detail and form components and the
    events module: 932 passed in 70 files.
- Docs link check: 0 broken links.

---

## Pass 6 (2026-11-26) — recurrence, the waitlist, reminders and the event screens (14 fixed, 8 flagged)

Pass 5 read the update, series and template paths. This pass read creation and
recurrence expansion, waitlist promotion, check-in and finalization, the
reminder tasks, and the event screens (detail, list, kiosk, monitoring).
Backend candidates were reproduced against the real test database first; every
fix has a test that failed on the unfixed code.

### Flagged (in `docs/KNOWN_LIMITATIONS.md` → "Events — Decisions and Open Defects From App Review B17 Pass 6")

| Id     | Severity | Finding                                                                                                                             |
| ------ | -------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| EV2-7  | MEDIUM   | **Open defect.** Re-finalizing with zero credit, or after a re-type to an unmapped type, leaves the admin-hours entry (reproduced). |
| EV2-8  | LOW-MED  | Raising or clearing the cap promotes nobody; lowering it waitlists a going member on their next RSVP save (reproduced).             |
| EV2-9  | LOW      | Self check-out after the end: measured time is not capped on window events, and refused on the others (reproduced).                 |
| EV2-10 | MEDIUM   | Self check-in needs no presence and makes a going RSVP past capacity.                                                               |
| EV2-11 | LOW      | Bulk add overwrites existing responses, contrary to its docstring.                                                                  |
| EV2-12 | MEDIUM   | The Past view and its calendar show the oldest 100 past events.                                                                     |
| EV2-13 | LOW-MED  | Record Times pre-fills the scheduled end, so fixing a late start finalizes the event.                                               |
| EV2-14 | LOW      | A cancelled event has no header actions (no edit, duplicate or delete).                                                             |

### Fixed — backend

- **EV2-15 (MED): "Send reminders" sent nothing.** The endpoint worked out the
  recipients, audited it and answered "Reminders sent successfully"; no notice
  or email was made (reproduced: 4 "sent", 0 notifications). It now delivers
  through the organizer-notification path (notice and email, same audiences)
  and refuses an unpublished event.
- **EV2-16 (MED): a rolling monthly series on the 29th–31st drifted.** The
  nightly extension stepped from the latest, clamped occurrence, so Jan 31 and
  Feb 28 became the 28th every month after. It now passes the series' own day.
- **EV2-17 (MED-LOW): a "5th weekday" series stopped at the first two-month
  gap.** Months without the ordinal are now skipped however many in a row
  (reproduced: 2 occurrences instead of 5).
- **EV2-18 (LOW-MED): a recurring series could end before it started.** The
  recurring schema now has the end-after-start check single events have.
- **EV2-19 (LOW): rolling-series edges.** A rolling series starting on Feb 29
  answered 500, the nightly task failed every Feb 29, and a daily rolling series
  was always 366 occurrences and refused. The horizon is now 365 days counting
  the start, without `replace(year + 1)`.
- **EV2-20 (LOW): skipped dates counted against the 365 cap.** They were
  removed after it, so a series silently ended early. They are now left out as
  the series is built.
- **EV2-21 (LOW-MED): removing a party promoted one waitlisted member.** It now
  promotes as the RSVP path does, as many as fit.
- **EV2-22 (LOW-MED): the reminder task reminded departed members and sent one
  copy per due interval.** The "going" audience now holds current members of
  the department only, and a run sends one reminder however many intervals fell
  due (all are still marked sent).

### Fixed — frontend

- **EV2-23 (MED): series Prev/Next only searched the department's 200 oldest
  events.** A recent series lost its position and links. It now asks for the
  series itself (`recurrence_series_id`).
- **EV2-24 (MED): quick "Going" on a list card wiped the member's guests.** It
  sent `guest_count: 0`, releasing their seats to the waitlist; it now leaves the
  key out, which keeps the stored count.
- **EV2-25 (LOW-MED): the door kiosk kept a valid code after the event was
  cancelled, ended or finalized.** A refusal now takes it down; a dropped
  connection still leaves it up.
- **EV2-26 (LOW-MED): one failed poll replaced the monitoring dashboard.** It
  now stays up with a "Not updating" note.
- **EV2-27 (LOW): clearing the guest box sent `null`.** It now means 0.
- **EV2-28 (LOW): "Add to Calendar" and the CSV left out a listed location**,
  and the calendar file had no `DTSTAMP`. Both now use the location's name, and
  the file carries the stamp.

Changed existing tests, each because the code under it changed shape:
`EventQRCodePage.test.tsx` modelled a dropped connection as an HTTP 400, which
now means the server refused the event, and now uses a network error;
`test_event_reminders.py` and `test_rolling_recurrence_extend_isolation.py`
stubbed events without `is_draft` and the parent's `start_datetime`, columns
every event has and the fixed code now reads.

### Open (recorded here only)

- The detail page keeps the previous event's attendee list, statistics and
  training details when navigating to another event (no key on the route, no
  stale guard on its fetch), and every post-action refresh reloads the whole
  page.
- The officer Check In buttons have no in-flight guard (a double tap toasts
  success then an error).
- Quick RSVP on a phase-gated session shows the refusal with no way to proceed.
- The list has no stale guard when toggling Upcoming and Past.
- A multi-day event shows only its end time, without the date.
- `recurrence_week_ordinal` accepts any integer (0, 6, -2 make a one-occurrence
  series).
- The reminder task commits once per department after sending, so a later
  failure there resends the earlier events' reminders next run (at-least-once).

### Verified good ✅ (this pass)

- Recurrence steps in the department's wall-clock time; cancelled occurrences
  are never recreated by the extension; organization checks on recurring
  creation hold.
- Waitlist promotion locks the event and counts seats with a locking read, in
  queue order, and never promotes twice.
- Check-in refuses drafts, cancelled and finalized events and duplicates;
  finalize, reopen and End Event lock, credit in one transaction and resync
  admin hours in place.
- Every route read is gated and org-scoped; organizers cannot write their own
  attendance.
- Frontend: snake_case throughout; create and edit payloads omit or null as they
  should; capacity and waitlist counts come from the server; dialogs use
  `useConfirm` and inert scrims.

### Not read (scope, stated plainly)

`list_events` and its annotations, the update/series/cancel/delete paths (pass
5's scope), analytics, CSV import and templates; the event-request intake; the
staffing, attachment, guest-link, transfer and postpone routes; most
event-detail cards and the event composer form.

### Completion gate (pass 6)

| Check                                                   | Result                                                    |
| ------------------------------------------------------- | --------------------------------------------------------- |
| `flake8` / `black` / `isort` (changed files)            | ✅ clean                                                  |
| mypy ratchet                                            | ✅ 0 errors, matching the baseline                        |
| endpoint docstring permissions check                    | ✅ 0 warnings                                             |
| new backend tests                                       | ✅ 10, each failed on the unfixed code; 4 in the unit job |
| event, RSVP, recurrence, reminder and check-in tests    | ✅ 3,473 passed, 1 skipped                                |
| `npm run typecheck` / ESLint (changed files) / Prettier | ✅ clean                                                  |
| event frontend tests                                    | ✅ 794 passed in 59 files; 8 new tests, each failed first |

---

## Pass 5 (2026-10-22) — a null on a required event field answered 500 in four update paths (4 fixed)

Lens for this pass: the update-payload discipline of B4–B16 driven through the real
handlers, and the flush-and-return `updated_at` shape B14 found (GF2-1). The events
service is the one place in the rotation that still writes updates with a bare
`setattr` loop rather than `apply_updates`, so the null probe had somewhere to land.
Every `PATCH` in the module was inventoried (event, series, template, RSVP override,
external attendee, event settings, and the six request-pipeline routes); the ones that
take explicit parameters (`status`, `assign`, `schedule`, `postpone`, `tasks`) and the
RSVP create-or-update (whose `status` and `guest_count` are non-Optional in the schema)
cannot receive a null for a required column and were not changed.

**The B14 shape is absent.** A real change through `PATCH /events/{id}`, the template
and the request email template saves and answers 200: each commits and refreshes before
it responds. `reload_updated_at` is not needed here.

### EV2-3 — LOW/MED — a null on 13 required event fields answered 500 — ✅ FIXED

`update_event` dumped the payload with `exclude_unset` and wrote it with
`setattr(event, field, value)` for each key, with no check that the column accepts NULL.
`EventUpdate` types every field `Optional`, so `null` validates. Reproduced over HTTP, a
`PATCH` with one of `allow_guest_check_in`, `allow_guests`, `check_in_window_type`,
`end_datetime`, `event_type`, `guest_check_in_creates_prospect`, `is_mandatory`,
`reminder_target`, `require_checkout`, `requires_rsvp`, `send_reminders`, `start_datetime`
or `title` as `null` answered **500** and the request's session rolled back. By the code path, the two times
fail on a `TypeError` (the end-after-start comparison runs on `None`) and the rest on an
`IntegrityError` at the flush; the status was observed, the exception types were read from
the code, not captured. A fourteenth, `reminder_schedule`, answered **200**: it is a NOT NULL
JSON column, and SQLAlchemy stores a Python `None` in a JSON column as the JSON literal
`null`, which satisfies the constraint, so the event was left with a stored `null`
where every reader expects a list of hours.

**Fixed** with `reject_null_for_required(instance, updates)` in `utils/model_updates.py`,
the refusal `apply_updates` already makes, made before the update reads its own payload.
`update_event` calls it ahead of the date arithmetic and `update_future_events` calls it on
the first occurrence (it already refused a null start and end by hand); both answer 400 with
"Field 'x' cannot be cleared". The nullable fields (description, location, capacity,
deadline, attendee visibility and the rest) still clear.

### EV2-4 — LOW — a null on 10 required template fields answered 500 — ✅ FIXED

`update_template` had the same `setattr` loop. `allow_guests`, `event_type`, `is_active`,
`is_mandatory`, `name`, `reminder_schedule`, `reminder_target`, `require_checkout`,
`requires_rsvp` and `send_reminders` as `null` all reached the flush and came back 500
(the handler already turns a `ValueError` into a 400, so only the write needed to raise
one). **Fixed** by writing through `apply_updates`.

### EV2-5 — LOW — a null on a required request-pipeline email template field answered 500 — ✅ FIXED

`PATCH /event-requests/email-templates/{id}` looped `setattr` inside the handler. `name`,
`subject`, `body_html` and `is_active` are NOT NULL; each came back 500. **Fixed** with
`apply_updates` and a `ValueError` → 400, the module's own pattern.

### EV2-6 — LOW — a null `name` on an external attendee answered 500 — ✅ FIXED

The attendee edit in `events.py` filtered the payload through an allowlist and then
`setattr`-ed it. `name` is NOT NULL. **Fixed** the same way, keeping the allowlist.

None of these is reachable from the app's own forms — the frontend `EventUpdate` type
allows `null` only on the nullable fields — so each needs a direct client holding
`events.manage`. The cost is a 500 where a 400 was meant, plus (for `reminder_schedule`) one
stored `null` that the reminder sender then has to survive.

Tests: `tests/test_events_update_endpoints_integration.py` (67) and five new cases in
`tests/test_model_updates.py`. The null cases are derived from the update schemas and the
models, so a new column becomes a new case: a NOT NULL column must answer exactly 400 or
422 and keep its value, and a nullable one must be accepted. Four real-change tests assert
200 **and** the value in the table afterwards, with a `get_db` that rolls back on an exception
as `get_session` does. With the three source fixes stashed, 30 of the 67 fail (14 event, 10
template, 4 email template, the series title, the attendee name); 37 pass either way; 0 are
selected under the unit job's marker expression.

### Verified good ✅ (this pass)

- **Nothing unreferenced.** The AST scan (counting `tests/`, `scripts/`, `alembic/`) over
  the three endpoint files, four services, two models and two schemas found no unused
  module-level name or class method, and no `noqa` / `TODO`.
- **Earlier findings still hold.** EV-1 (cross-org `location_id`), EV-8, EV-9 and EV-10 are
  covered by their suites, which pass; EV-7's accepted residual (no IP throttle on the status
  token lookup, a 256-bit token) is unchanged.
- **Org scoping.** The event, template and attendee fetches all filter `organization_id`
  (the attendee one on both the event and the attendee id); the org-scoping ratchet passes.

### Not read (scope, stated plainly)

The 6,176-line event service was read at its update, series and template paths and scanned
for dead names; creation, recurrence expansion, waitlist promotion, finalization and training
credit, the reminder tasks and the public request intake were left to their dedicated suites
(818 tests across 28 files pass). The `modules/events` frontend was read only at its update
payload type.

### Completion gate (pass 5)

| Check                                                           | Result                                                                                            |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `flake8 app/ tests/`                                            | ✅ exit 0, no output                                                                              |
| `black --check app/ tests/`                                     | ✅ 1916 files unchanged                                                                           |
| `isort --check` (changed files)                                 | ✅                                                                                                |
| `mypy` (helper, service, both endpoint files)                   | ✅ no issues                                                                                      |
| Related backend suites (28 files incl. the org-scoping ratchet) | ✅ 818 passed                                                                                     |
| New tests                                                       | ✅ 72 pass; 30 of the 67 integration cases fail without the fixes; 0 under the unit job's markers |
| `check_route_permissions.py --strict`                           | ✅ 0 errors, 0 warnings                                                                           |
| Frontend                                                        | n/a — no frontend change                                                                          |

---

## Pass 4 (2026-08-09) — EV2-2: a cross-org read-leak + a dangling FK on the location paths

A fresh, exhaustive client-FK audit of the whole events surface (a sub-agent traced
every create/update/convert/attendee/rsvp/recurring writer across all three files)
confirmed the EV-8/BXC-1 `location_id` fixes hold on every event-write path — and
found **two** location FKs the prior passes missed on the _adjacent_ surfaces.

### EV2-2 — MED — Two unvalidated `location_id` FKs (one a live cross-org read-leak) — ✅ FIXED

**GAP 1 — `schedule_request` (event-request → event conversion) — a real read-leak.**
`POST /event-requests/{id}/schedule` stored `event_location_id = data.location_id`
**unconditionally** (event_requests.py), but only validated the location in-org
_inside_ the `if data.create_calendar_event:` branch (which reaches the EV-8
`create_event` check). With `create_calendar_event` **False — the default** — a
foreign `location_id` was stored with no org check, and the response enrichment
`_get_location_name` resolved it with **no org filter** — so a manager could
`schedule` a request with another org's `location_id` and read that org's location
name back in `event_location_name` on every subsequent GET. The exact XC-1
name-projection leak shape (EC2-4 / TR-3 / TR-7 family). **Fix, two layers:** (1)
org-scope `_get_location_name` (now takes `organization_id`, filters
`Location.organization_id`) — the definitive guard, so any pre-existing foreign id
resolves to no name; (2) validate `data.location_id` in-org on the write path via
`assert_in_org` (surfaced as a clean 400, since `schedule_request` had no
`ValueError` wrapper).

**GAP 2 — `create_template` / `update_template` — a dangling FK.** Both stored the
client `default_location_id` via a blind `**dict` / `setattr` with no check. This is
**not** a read-leak today (`EventTemplateResponse` echoes the raw UUID, has no
`location_name`, and no server-side "create event from template" path copies it into
`Event.location_id`), but it's a genuine unvalidated org-scoped FK. **Fix:** a shared
`_assert_template_location_in_org` (mirroring EV-8's `LocationService.get_location`
check) on both paths, plus the module-standard `except ValueError → 400` on both
template endpoints (they previously had none — the same latent-500 shape).

**6 DB-free tests added** (`test_event_request_location_scoping.py`): template
create/update reject a foreign `default_location_id` and skip when absent; the
enrichment is org-scoped (no-match → None, in-org → name).

### Still flagged (unchanged)

- **EV-5** (public request intake: per-org opt-in + honeypot/daily-cap parity —
  feature + config), **EV-7 logo** (exempt `organization_logo_img` from escaping if
  the logo should render).

**Completion gate (pass 4):** `flake8` 0 · `black --check` clean · `tsc --noEmit`
n/a (no frontend change) · `test_event_request_location_scoping.py` **6 passed** +
`test_event_enum_validation.py` unchanged (all DB-free).

---

## Pass 3 (2026-08-09) — large latent-500 on event/RSVP enums

Re-verified the landed fixes hold: EV-8 (`create_event`/`update_event` validate
`location_id` in-org, service ~74/301), EV-9 (`end_event` audit signature), EV-10
(draft events excluded from public feeds), EV-1/2/6/7. `event_service.py` is
E712-free. The B1 enum lens then surfaced the module's largest latent-500 surface.

### EV2-1 — LOW/MED — event/RSVP enum fields 500 on a bad value — ✅ FIXED

**What:** four enum columns — `event_type`, `check_in_window_type` (Event),
`recurrence_pattern` (RecurringEvent), and RSVP `status` — are **strict MySQL ENUMs**,
but were typed as free `str` across **nine request schemas**
(`EventCreate`/`EventUpdate`, `EventDefaultsUpdate`, `EventTemplateCreate`/`Update`,
`RecurringEventCreate`, `RSVPCreate`, `ManagerAddAttendee`, `BulkAddAttendees`) and
inserted **raw** (`create_event` via `Event(**dict)`, the update `setattr` loops, the
RSVP/template creates). The schemas had **no** `field_validator`, so an out-of-set
value passed Pydantic, reached MySQL, and 500'd. The B1 class, at the widest scale
seen this pass.

**Fix:** a shared `_enum_check(valid, field)` helper + `@field_validator`s on all nine
request classes, each deriving its value set from the model enum (`EventType`,
`CheckInWindowType`, `RecurrencePattern`, `RSVPStatus`), lowercase-normalizing and
rejecting unknowns → 422. Validators live on the concrete **request** classes, not the
shared `EventBase`/`RSVPBase` (which the response schemas inherit), so responses are
untouched. **10 tests added.**

### Still flagged (unchanged)

- **EV-5** (public request intake: per-org opt-in + honeypot/daily-cap parity with
  forms — feature + config), **EV-7 logo** (exempt `organization_logo_img` from
  escaping in `send_template_email` if the logo should render).

**Completion gate (pass 3):** `flake8` 0 · `black --check` clean · `tsc --noEmit`
n/a (no frontend change) · new enum tests **10 passed** + existing event tests
**139 passed** (all DB-free; the `db_session` errors are unrelated files matched by
the `-k` substring).

---

## Pass 2 (2026-08-08) — six-lens sweep

Re-verified pass-1 (EV-1–4 solid; EV-6 rejects draft/past RSVPs; EV-7 coerces
None context values). The six-lens sweep found **3 fixes** — one a live crash on a
core action, one a public data leak, one a cross-org read-leak on the recurring
path pass-1's non-recurring focus didn't cover.

### EV-9 — MED — `end_event` 500'd on every call (wrong audit-log signature) — ✅ FIXED

`log_audit_event(db, event_type, event_category, severity, event_data, **kwargs)`
requires those four named args, but the `end_event` endpoint called it with the
`action=`/`resource_type=`/`resource_id=`/`details=` shape (none of the four
required params) → `TypeError` → uncaught `500`. This is the **only** audit call
in `events.py` using that shape; every sibling (`event_created`/`_updated`/
`_deleted`/`_checkin`) uses the correct one. Worse, `service.end_event` had
**already committed** the actual-end-time + bulk-checkout before the audit call,
so the event ended but the caller always got a 500. **Fix:** rewrite to the
canonical shape (`event_type="event_ended"`, `event_category="events"`,
`severity="info"`, `event_data={...}`, `user_id`, `username`).

### EV-10 — LOW-MED — Unpublished draft events surfaced on public event feeds — ✅ FIXED

`get_public_calendar` (unauthenticated, `events.py`) and the public-portal events
query (`api/public/portal.py`) both filtered org + public types + future +
not-cancelled but **not `is_draft`**, so a draft public_education/fundraiser event
was visible to the public before publication — while the authenticated
`list_events` excludes drafts by default. **Fix:** both queries now add the same
draft filter the service's tested `list_events` uses —
`or_(Event.is_draft.is_(False), Event.is_draft.is_(None))`. Swept the adjacent
`is_cancelled == False  # noqa: E712` on the public calendar to `.is_(False)`.

### EV-8 — MED — `create_recurring_event` stored a client `location_id` unvalidated → cross-org location leak — ✅ FIXED

`create_event`, `update_event`, and (via the BXC sweep) `update_future_events` all
validate `location_id` in-org before storing it; `create_recurring_event` spread
it straight into every occurrence via `**event_data`. The occurrences are then
re-queried with `selectinload(Event.location_obj)` and the response projects
`location_obj.name`, so a foreign `location_id` leaked another org's location name
on every occurrence — the exact BXC-1 class already fixed on the single-event
paths. **Fix:** the same in-org `LocationService.get_location` guard before
generating occurrences, returning `([], "Location not found")` per the method's
error-tuple convention. (The double-booking parity check was intentionally left
out — running it per-occurrence is a behavior change beyond closing the leak.) 1
DB-free regression test (foreign location rejected).

**Flagged (unchanged / new LOW):** EV-5 (public-intake opt-in + anti-spam) stands.
New lower-priority items left for a hardening pass: recurring `template_id` stored
unvalidated (dangling, not projected — no read-back leak); `EventUpdate.attachments`
is a free-form list written by the blind setattr loop and the attachment-download
guard checks the base upload dir but not the org subdir (not exploitable — files
use unguessable uuid4 names — but the guard should be org-scoped);
`get_check_in_monitoring_stats` fetches the event by id then compares org in Python
(fail-closed, but deviates from the scope-in-SQL standard). All recorded here.

---

## Pass 1 (2026-08-06)

## Scope

Tier B: the open findings. The heavy security surfaces — public event-request
intake, attachment upload/download, RSVP integrity, tenant isolation — were solid
and re-confirmed. This pass fixed the two actionable correctness items (EV-6, the
EV-7 TypeError) and re-flagged the intake-hardening feature (EV-5).

## Findings

### EV-6 — LOW — Members could RSVP to draft or already-ended events — ✅ FIXED

`create_or_update_rsvp` blocked cancelled events and enforced `rsvp_deadline`, but
had no guard for two states:

- **Draft events.** `get_event` filters `is_draft` for normal reads, but the RSVP
  path fetches the event directly (row-locked for the capacity check), so a member
  who knows a draft's id could RSVP before publication. Now rejected with "Cannot
  RSVP to an unpublished event".
- **Past events with no deadline.** The `rsvp_deadline` check only fires when a
  deadline is set; without one, an event that already happened still accepted
  RSVPs. Now rejected when `end_datetime` is in the past — `end_datetime` is
  non-null on every event, so this is the unambiguous "event is over" gate (it
  doesn't touch ongoing events, where check-in, not RSVP, is the mechanism).

**2 regression tests added** (`test_draft_event_rejected`, `test_ended_event_rejected`).

### EV-7 — LOW — `send_template_email` 500'd on a non-str / None context value — ✅ FIXED

The template-email substitution did `subject.replace(k, value)` and
`_html.escape(value)` directly on every context value. The base context includes
values that can be `None` (e.g. a missing `contact_name`), and `str.replace` /
`html.escape` raise `TypeError` on a non-str — a 500 on an `events.manage` action.
**Fix:** coerce each value with `"" if value is None else str(value)` before
substitution. (The other half of EV-7 — no rate-limit on `check_request_status` —
remains acceptable: the status token is 256-bit, so enumeration is infeasible.)

**Observed, not changed:** this function escapes `organization_logo_img` along with
everything else, so a template referencing `{{organization_logo_img}}` renders the
logo `<img>` as literal text — unlike EV-2's notification path, which exempts the
trusted pre-built logo. Left as-is (escaping is the safe direction; un-escaping it
is a template-rendering behavior change outside this finding). Noted for future.

### EV-5 — MEDIUM — Public request intake: no per-org opt-in + weaker anti-spam — ✅ RESOLVED (2026-08-17)

Any `active` org's request pipeline can be filled by anyone who supplies its
`organization_id` (discoverable via the public calendar). The only gate is a
per-IP rate-limit of 10 — no per-org "accept public requests" toggle and, unlike
the forms module, no honeypot or per-org daily cap; each submission writes rows and
fires assignee/requester emails (notification amplification). Needs a per-org
opt-in setting + honeypot/daily-cap parity with forms — a feature, not a one-line
fix. Recorded in `KNOWN_LIMITATIONS.md`.

**Resolved 2026-08-17** (`KNOWN_LIMITATIONS.md`; this doc missed the update).
Independently re-verified against the current code by security-review EV-16
pass 2 (2026-08-28): `submit_public_event_request` now checks, in order, the
per-IP rate limit, a per-org opt-in (default off, answering identically to
"org not found"), a honeypot, and a per-org daily cap counted only after
authorization. See `docs/security-review/EV-16-events-requests.md` for the
full trace.

## Cleanup applied

Swept all 8 `== True`/`== False  # noqa: E712` suppressions in `event_service.py`
to `.is_(True)`/`.is_(False)` (incl. the `or_(is_draft == False, is_draft.is_(None))`
compound) — the AP-2 pattern, Pitfall #10.

## Verified good ✅ (re-confirmed)

- EV-1 (`location_id` validated org-scoped on create/update), EV-2 (public
  `contact_name` escaped in notification HTML), EV-3 (`rsvp-series` anchor
  org-scoped), EV-4 (dead `EventService` removed) all hold.
- Public request flow org-stamps server-side, hardcodes `status=SUBMITTED`, uses a
  256-bit `status_token`; RSVP self-service forces `user_id=current_user.id`;
  capacity uses `SELECT … FOR UPDATE`; series generation capped at 365; attachments
  UUID-named + magic-byte checked + traversal-guarded.

## Documentation

`docs/module-audit/events.md` updated: EV-6/EV-7 resolved; EV-5 stands.

## Future development

1. ~~**EV-5** — per-org public-intake opt-in + honeypot/daily-cap parity with
   forms.~~ ✅ Resolved 2026-08-17.
2. **EV-7 logo** — exempt `organization_logo_img` from escaping in
   `send_template_email` (mirroring EV-2) if templates should render the logo.

## Completion gate

| Check                                | Result                                                                                                                                                    |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `flake8` (service + endpoint + test) | ✅ 0 violations                                                                                                                                           |
| `black --check`                      | ✅ formatted                                                                                                                                              |
| `tsc --noEmit`                       | ✅ n/a — no frontend change                                                                                                                               |
| backend tests                        | ✅ `test_event_rsvp_waitlist` **15 passed** (+2 new EV-6). The `_event` mock factory was extended with `is_draft`/`end_datetime` defaults (not weakened). |
