# Events Module

The Events module manages department events: creation and recurring series,
RSVPs and waitlists, QR / NFC / kiosk check-in, guest sign-in for outreach
nights, attendance finalization and credit, "I was there" attendance
requests, templates, analytics, and the public outreach request pipeline.

---

> **Developers:** routes, API endpoints, the data model and the frontend
> architecture are on [Events Module — Developer Reference](Module-Events-Developer).

## Key Features

- **Event creation** — one-time or recurring events with location, time,
  check-in rules, reminders and attendance tracking. See
  [Creating and Editing Events](#creating-and-editing-events)
- **Recurring events** — daily, weekly, biweekly, monthly, monthly-by-weekday
  ("2nd Tuesday"), annual, annual-by-weekday and custom-weekday patterns, with
  end dates, skip dates, rolling 12-month series and series management. See
  [Recurring Events](#recurring-events)
- **Ranked events list** — `/events` is ordered by what each event needs from
  the viewer, with a **Needs You** band at the top. See
  [Events List](#events-list)
- **RSVP management** — Going / Maybe / Not Going, guests, dietary and
  accessibility notes, series RSVP, waitlist with visible standing, and admin
  overrides. See [RSVP, Attendees and the Waitlist](#rsvp-attendees-and-the-waitlist)
- **QR code check-in** — each event has a check-in QR code, shown on a screen
  and changing every minute, that members scan to record attendance. See [Check-In](#check-in)
- **NFC tag check-in** — a check-in URL with the event's own tag key can be written to a reusable NFC
  tag from `/events/:id/qr-code`, and read with **Tap Tag** on the Events
  page. See [NFC Tags](#nfc-tags)
- **Room NFC tags & kiosk ID-card check-in** — a tag by a room's door checks a
  member in to whatever is open in the room; a room kiosk can accept member
  ID-card taps. See [Room Tags and Badge Check-In](#room-tags-and-badge-check-in)
- **Guest check-in** — an opt-in **second** QR code on the room display that a
  **non-member** can scan to sign themselves in, with no account. Optionally
  opens a prospective-member record for each guest who leaves an email. See
  [Guest Check-In](#guest-check-in)
- **Recruitment events** — a `recruitment` event type that switches guest
  sign-in on and shows which applicants an event produced. See
  [Recruitment Events and Prospect Provenance](#recruitment-events-and-prospect-provenance)
- **Booking prevention** — the server refuses an event that double-books a
  location
- **Restricted events** _(2026-12-20, #5478; on the form since 2026-12-22,
  #5524)_ — an event can be limited to an audience of positions and named
  members; everyone else sees at most that its room is busy (but see the audit
  log exception under Restricted Events), and the event itself never reaches a
  public or outside reader. See [Restricted Events](#restricted-events)
- **Virtual and hybrid events** _(2026-12-22, #5524)_ — **How members attend**
  on the event form takes a meeting link, shown as **Join the meeting** on the
  event page. See [Attendance mode](#attendance-mode)
- **Event attachments** — the event page's **Attachments** card (on
  **Overview**; one line reading "None yet" with **Attach file** until the
  first file, _2026-11-27_) uploads
  (**Attach file**, for anyone who can manage events), lists and removes them
  (`/events/{id}/attachments`); the create form does not take files.
  _(2026-11-24)_ Deleting an event, or a series or the rest of one, deletes
  its attached files from storage too (queued on `pending_file_deletions`,
  retried hourly); a file another event still lists is kept, and the event's
  folder under Event Attachments in Documents is not touched.
  _(2026-12-01, #4845)_ A successful upload says "_name_ attached"; a failed
  reload of the list afterwards says "The file list could not be refreshed.
  Reload the page to see it." instead of reporting the upload as failed.
  **Remove** is disabled while a removal runs. Saving the edit form no longer
  sends the attachment list back, so it cannot drop a file attached (or
  restore one removed) while the form was open.
- **Reminders** — configurable multi-tier reminders (e.g. 24 hours and 1 hour
  before) with a chosen audience. See
  [Reminders and Notifications](#reminders-and-notifications)
- **Organizer & alternate** — every event names an organizer and an optional
  alternate; they decide its attendance requests and can transfer it. See
  [Organizer, Alternate and Transfer](#organizer-alternate-and-transfer)
- **"I was there" attendance requests** — a member with no check-in can ask to
  be marked present for 30 days after the event. See
  [Attendance Requests ("I was there")](#attendance-requests-i-was-there)
- **Post-event validation and finalization** — organizers are prompted to
  review and finalize attendance. **Finalizing closes the event**: the roster
  is fixed, hours are credited to everyone checked in, and the linked training
  record is written. Reopening needs `events.reopen_attendance`, deliberately
  kept out of `events.manage` so the organizer who closed an event cannot
  quietly reopen it and change numbers already fed into hours and compliance.
  On a **Training** event a `training.manage` holder may also edit the event,
  close it (Finalize, End Event, Record Times) and reopen it — including one
  they closed themselves, which the department chose over a second-person
  check; the audit row records who reopened it. See
  [Training managers on Training events](#training-managers-on-training-events)
  See [Attendance Finalization and the Lock](#attendance-finalization-and-the-lock)
- **Past events** — every member can switch the Events list to past events,
  newest first and 100 at a time with **Load older events** (`newest_first`,
  `skip` and `limit` on `GET /events`) _(2026-12-22)_; managers also get a
  **Past Events** tab in the Events admin hub, paged the same way
- **Attendee management** — add/remove attendees, bulk add, edit times and
  check members in directly from the event detail page
- **Training integration** — events can generate training sessions for
  attendance credit, and generating a **course cohort** creates one event per
  class of a multi-class course, each with its linked training session and the
  roster already RSVP'd — see
  [Module-Training](Module-Training#multi-class-courses--cohorts)
- **Admin hours integration** — event types and custom categories can be mapped
  to admin hours categories so attendance credits administrative hours
- **Custom event categories** — organization-specific categories with color
  badges, filterable on the Events page and selectable in the Event form.
  Configured in **Event settings → Categories**
- **Templates, drafts, duplication, CSV import, calendar export** — see
  [Event Templates](#event-templates) and [Events List](#events-list)

---

## Creating and Editing Events

<!-- video: 04-chief-03-events.mp4 -->
<!-- /video -->

<!-- video: 19-events-02-create.mp4 -->
<!-- /video -->

Events are created from **Events Admin Hub → Create Event** (or a template)
and edited at `/events/:id/edit`. Both render `EventComposer`
(`components/event-form/`), which owns one `useEventFormModel` and draws the
single-page `EventForm` for every type but **Training**, and the step-by-step
`TrainingEventWizard` (`components/training-event/`) for Training _(2026-11-11)_.
Changing the type swaps the form in place and carries every value across, both
ways. Training Administration's **Create Session** renders the same composer with the
type fixed. `?template=<id>` on Create Event applies a template; a Training
template opens the wizard and, when it saved training details, fills Training
Info too _(2026-11-20)_.

- **Compact layout** — a two-column grid pairing related sections, with
  **Check-In Settings** and **Notifications** side by side.
- **Quick Duration** buttons set the end time from the start; moving the start
  carries the end with it.
- **Time pickers** (`DateTimeQuarterHour`) restrict to quarter-hour increments
  (`:00`, `:15`, `:30`, `:45`).
- **Description** is a textarea with a formatting toolbar that inserts
  Markdown around the selection.
- **Drafts** — an event can be saved as a draft and published later
  (`POST /events/{id}/publish`, `events.manage`). Who sees a draft is one
  rule, `app/api/draft_visibility.py` _(2026-11-23)_: `events.manage` sees
  every draft, `training.manage` sees Training drafts, nobody else sees one —
  on the event, its attachments, folder and session, the events list and the
  training calendar.
- **Require RSVP** on a single event requires an **RSVP Deadline**
  (`EventCreate.validate_dates`); the form asks for it before submitting.
  _(2026-12-16, #5357)_ Changing **Start** on the form moves the RSVP
  deadline by the same wall-clock amount, as it moves the end, matching the
  server's `rsvp_deadline_after_move`; a deadline landing in a skipped
  daylight-saving hour is read on the old offset and never put after a start
  it was not after before.
- **Location double-booking is refused** by the server ("Location is already
  booked during this time", naming up to three conflicting events). The
  client-supplied location must belong to the caller's organization.
- **Conflict warning** — the form separately warns (does not block) when the
  chosen time overlaps events the user has RSVP'd to.
- **Organizer / Alternate** pickers default to `Me (default)`. See
  [Organizer, Alternate and Transfer](#organizer-alternate-and-transfer).
- **Custom category** — `custom_category` is available on all event
  create/update/list endpoints; the dropdown lists the department's categories,
  and a stored category is shown even when the department lists none.
- **Template picker** — a new event can start from an active template; **Save
  as Template** on the detail page saves an event's configuration as one.
- **Timezone** — all date arithmetic and display use the department's
  timezone through `utils/dateFormatting.ts`; every time is labeled with its
  timezone abbreviation.

### Check-in lead time default

The form sets **Check-in minutes before** to 60 unless a business meeting the
user is attending ends within the hour before the new event starts. In that
case the lead is capped at the actual gap, up to a shortened 15 minutes, so
check-in can never open while the earlier meeting is still in progress (a
back-to-back meeting yields 0). Editing the field by hand stops the automatic
default.

---

## Restricted Events

_(2026-12-20, #5478; owner decisions of 2026-12-19)_ An event with
`is_restricted` is seen only by its audience. Events start unrestricted, and
every event that existed before migration `b44fd2e5aeb9` is unrestricted and in
person.

**On the form** _(2026-12-22, #5524)_. **Who Can See It**
(`event-form/sections/AudienceSection.tsx`) is on the single-page event form and
at the end of the training-event form's **Event Details** step. **Only invited
members** opens **Limit to these positions**, **Also invite** and **Leave
out**. Only an `events.manage` holder gets the controls; any other editor (a
training manager on a training event) sees a read-only note, and their save
leaves out `is_restricted` and the lists. Positions come from
`GET /events/settings/position-options` and members from `GET /users`, both
loaded only once the box is ticked. A restricted event offers no
**Volunteer Sign-Up** section. Unticking the box on an edit sends three empty
lists, so an old audience does not come back.

**This and all future events** (`utils/eventSeriesChanges.ts`) sends only what
changed, so a later date's own invitations survive a list left unchanged. The
two exceptions send every field in the group: opening a series up sends all
three lists, and making it virtual sends the room clears.

The position picker, here and on the template form, leaves out the seeded rank
mirrors (`mirrors_rank` on each option, #5537): a member carries the rank, not
the mirrored position, and the audience matches positions held. One already
saved stays listed (`useAudienceChoices`). When a restricted series is edited,
the scope choice says which lists replace later dates' own.

**On the calendar.** Those who can open a restricted event see it with a lock,
and a **Restricted** badge in the day's list. Everyone else sees at most a busy
block for its room; see "Busy blocks on the calendar" below.

**Who sees it** (`app/core/event_audience.py`, in this order):

1. `events.manage` holders, and the event's organizer and alternate, always.
2. Otherwise a member in `audience_removed_member_ids` never (a recusal).
3. Otherwise a current holder of a position in `audience_position_ids`. Read
   live from `user_positions`, so a new officer gains the meetings and the
   outgoing one loses them.
4. Otherwise a member in `audience_added_member_ids`.

The three lists are capped at 200 entries each. On an edit, an omitted list is
left alone and a list (empty included) replaces what is stored; adding a
removed member lifts the removal and the reverse, so the latest choice wins. A
member in both lists of one request is a 422. Every position and member must be
in the caller's department ("Invalid position" / "Invalid member", naming no
id). The detail, create and edit
responses carry the three lists; list items carry `is_restricted` and
`attendance_mode`.

**Everyone else gets nothing of the event itself.** The rule is one session-wide ORM filter
(`with_loader_criteria`, viewer set in `get_current_user` and in MCP
`bind_principal`), so the event is absent from lists, calendars, counts and
joins, and a by-id read is a 404. The same filter hides its meeting record,
minutes and every minutes child (motions, action items, revisions,
signatures, closed-session notes, attachments, election results,
suggestions, public copies), its attendance waiver requests, and its
attachment folder under Event Attachments with every document in it. An MCP
service key (no member behind it) never sees a restricted event; an OAuth
connection sees what its member sees.

**Fixed 2026-12-27** (EV-34 and EV-35):

- **The audit log no longer names a private meeting.** Event, meeting and
  minutes entries say "Private meeting" and keep the record's id. Entries
  written before then keep the title; see
  [Audit Logging](Security-Audit-Logging#titles-of-private-meetings).
- **The audience lists go only to whoever runs the event.** `GET /events/{id}`
  fills them for the organizer, the alternate and `events.manage` holders, and
  returns them empty to everyone else.

Both wait on an owner decision in
[KNOWN_LIMITATIONS](https://github.com/thegspiro/the-logbook/blob/main/docs/KNOWN_LIMITATIONS.md#events--two-gaps-in-the-restricted-meeting-audience-found-by-security-review-ev-16-pass-21-2026-12-24).

**Never outside the department** (`public_event_clause`): the org iCal feed,
the public portal's events list, room display tablets and badge taps at them,
guest sign-in, Google/Outlook calendar sync (an event restricted after sync is
deleted there), Slack/Discord/Teams announcements, the Salesforce event and
training-record push, and an applicant's meeting stage. The anonymous public
minutes page shows its minutes only where the meeting allows it; see
[Where its minutes publish](#where-its-minutes-publish).

**Mail and notices go to the audience only**
(`EventAudienceService.keep_audience`, which mirrors the rule: organizer and
alternate, position holders and added members, minus removed). That covers
scheduled reminders, **Send reminders**, the notification panel, cancel /
postpone / change notices, organizer duty prompts, waitlist promotion,
attendance-request routing and decisions, seat-request notices, crew
messages, training-approval mail, waiver escalations, the minutes-circulated
and action-item emails and the scheduled action-item reminders and digest.
`events.manage` holders see the event but are not its audience, so they are
not mailed unless they are in it.

**Mandatory counts only against the audience.** A restricted mandatory
meeting appears under missed mandatory events only for members of its
audience who did not check in. An events manager outside the audience can
open the meeting but was never expected at it, so it is not listed for them.

**Their own line on an evaluation.** The evaluation data source **Private
meetings attended** lists the private meetings a member was invited to and how
many they attended, one line per audience named after its positions, for
example "Board of Trustees meetings attended: 9 of 10". A date the member was
removed from is left out, and a meeting they attended stays on their record
after they leave the audience. It names positions only, never a meeting's
title.

**Training credit.** A restricted meeting that gives training credit still
credits every attendee. A reader outside its audience sees "Private meeting"
in place of the record's name, and no code, instructor or notes, on the
training records list, the Training Summary and Certification Expiration
reports, the incomplete records list and the Claude tools. The member's own
record always shows in full, and an officer's edit through the mask leaves the
stored name alone.

**Counted but masked as "Private meeting".** A restricted event still holds
its room and apparatus; conflict messages name it "Private meeting" to anyone
without `events.manage`, its own organizer included. Admin-hours entries
(list, CSV, review and edit), cohort classes, missed-class lists and
event-count requirement detail show "Private meeting" to a reader outside the
audience. A member's own admin-hours
entries and event-count requirement detail always keep the meeting's name,
even after they leave its audience. Attendance credit and
session-attendance requirements read every meeting, so figures do not change
with who is reading.

**Left out of voting attendance.** A meeting record linked to a restricted
event counts neither as held nor as attended in any voting-attendance figure:
the tier rule, an election's attendance rules, the Secretary's attendance
dashboard, the Meeting Attendance page and the evaluation's general meeting
figure. A department with only board meetings in the period has held none, so
nobody loses a vote over them. The same holds for every reader.

**Busy blocks on the calendar.** A member outside the audience sees, on the
Events calendar, a "Private meeting" entry on each day a restricted meeting
holds a room: its start, end and room name, and nothing else. It does not
open. A virtual meeting, a meeting with only a typed-in place and a cancelled
or draft meeting hold no room and show nothing. `events.manage` holders see
the meeting itself instead. There is no separate room-schedule page; the room
tablet display leaves restricted meetings out.

### Where its minutes publish

_(2026-12-24)_ A restricted event, and a template, carry **When final minutes
are approved, publish to** (`minutes_publish_target`), shown under **Who Can
See It** once the event is restricted. The department chooses (owner decision,
2026-12-19):

| Choice                                  | Value     | Who besides the audience reads the published copy    |
| --------------------------------------- | --------- | ---------------------------------------------------- |
| Nowhere: they stay with the audience    | `none`    | Nobody. Publishing is refused. The default           |
| The members' document library           | `library` | Every member who can open the Meeting Minutes folder |
| The public minutes page                 | `public`  | The public page, when public posting is on           |
| The library and the public minutes page | `both`    | Both of the above                                    |

Only the published copy opens. The minutes themselves, their drafts,
revisions, attachments read from the minutes, action items and closed sessions
stay with the audience whatever the choice, and the copies leave closed
sessions out as they always have. Publishing files the library copy whenever
it is allowed at all, so with **The public minutes page** the Documents copy
is still filed but only the audience can open it there. The files a library
copy lists open with the copy.

The choice is read every time a copy is read, not when it was published:
switching a meeting back to **Nowhere** takes its library and public copies
away from everyone outside the audience at once, and switching it on again
brings them back. Minutes that belong to two restricted meetings (one through
the minutes' own event, one through their meeting record) open only where both
meetings allow. Like the audience, only an `events.manage` holder can change
it. The Publishing note on the minutes says where the meeting publishes.

**Refused on a restricted event** (400):

- A request to be excused: "This business meeting is restricted to an
  audience and does not take requests to be excused." ("training session" for
  training).
- Planned staffing roles, or restricting an event with an open signup sheet:
  "A restricted event cannot take volunteer signups: its signup sheet would be
  on the schedule every member sees."
- Seating a member outside the audience on an apparatus night: "That member is
  not in this meeting's audience. Add them to it first." Seat calls (**Email
  members**) leave restricted nights out.
- Publishing its minutes while **When final minutes are approved, publish to**
  is **Nowhere**: "These are a private meeting's minutes, and the meeting keeps
  them with its audience. To publish them, choose where under "When final
  minutes are approved, publish to" on the meeting." See
  [Where its minutes publish](#where-its-minutes-publish).
- Deleting it (alone or in a series) while a meeting record, minutes,
  attendance waiver request, cohort class or attachment folder is linked:
  "This private meeting still has a meeting record, minutes, attendance waiver
  requests or attached files. Deleting it would make them visible to the whole
  department. Cancel the meeting instead, or remove those first."

- _(2026-12-21, #5513)_ Restricting an event with an applicant linked to it:
  "Prospective members are linked to this event, so it cannot be made private:
  their records name it for every applicant reviewer." Guest check-in at a
  restricted event opens no applicant record.
- _(2026-12-21; every answer since 2026-12-26)_ Any RSVP answer, **Going**,
  **Not going** or **Maybe**, from a member outside the audience, an
  `events.manage` holder included: "Only the members this private meeting is
  for can answer its RSVP. Add yourself to its audience first." The event
  page, the list cards and the dashboard offer such a member no RSVP
  buttons.
- _(2026-12-21)_ A change (not a restatement) of the restriction or lists by an
  editor without `events.manage`: "Only an events manager can change who a
  private meeting is for."
- _(2026-12-21)_ A **This and all future events** edit reaching a date the
  editor cannot see: "This series includes dates you cannot see, so it can only
  be edited by an event manager." Before, those dates were silently skipped.
- _(2026-12-21)_ Moving, canceling, shifting or canceling a cohort whose change
  would reach a restricted class the caller cannot see: "This includes a private
  meeting you cannot see, so only an events manager can change it." A
  restricted class takes no make-up session: "A class held as a private meeting
  has no make-up session; credit it instead."

**Seats** _(2026-12-21, #5513)_. Only the audience holds seats
(`rsvp_holds_seat` in `app/core/event_audience.py`): the capacity shown, RSVP
admission and waitlist promotion all count through it. An audience edit, an
organizer transfer or a position change frees the seat of a member who leaves
and admits the next in line. A member who comes back keeps their old **Going**
seat if it fits, and otherwise joins the back of the waitlist. Checked-in
members stay **Going**, and nothing moves on an event that has ended, been
canceled or been finalized.

**Also hidden from outsiders** _(2026-12-21)_: check-in analytics and their
export. Minutes tied to two restricted events reach only members of both
audiences.

**Series.** A new series gives every occurrence the lists sent. A rolling
extension and a duplicate copy the restriction and the positions only; named
additions and removals belong to the date they were saved on.

### Attendance mode

`attendance_mode` is `in_person` (default), `virtual` or
`hybrid`. A virtual event with a room is refused: "A virtual meeting does not
book a room. Choose hybrid to use both." `virtual_meeting_url` must be
`https://` with a host ("The virtual meeting link must be an https://
address"), max 500 characters; an in-person event drops it.

_(2026-12-22, #5524)_ **How members attend** in the form's **Location** section
offers **In person**, **Virtual** and **Both** (`hybrid`), to every editor.
**Virtual** hides the room and directions, and the save clears them. The form
checks the link first: "Enter the meeting link as a full https:// address." The
event page shows **Join the meeting** for a virtual or hybrid event with an
`https://` link.

---

## Recurring Events

<!-- video: 19-events-05-weekly.mp4 -->
<!-- /video -->

### Patterns

`RecurrencePattern`: `daily`, `weekly`, `biweekly`, `monthly`,
`monthly_weekday` ("2nd Tuesday of every month", the 5th, or the last weekday
of the month; a month without the chosen ordinal is skipped, however many in a
row, _2026-11-27_), `annually`, `annually_weekday` ("first Monday in October every year";
a year without the chosen ordinal is skipped the same way, _2026-12-15, EV2-70_:
it used to end the series at the first such year)
and `custom` (chosen weekdays, `recurrence_custom_days`). The pattern selector
in `EventForm` auto-populates the weekday from the event date; schedule
controls are labeled **Series end date**, **Date to skip**, **Start time** and
**End time**.

- **Skip dates** (`recurrence_exceptions`) exclude individual occurrences
  without affecting the others. They are left out as the series is built, so
  they do not count against the 365-occurrence cap _(2026-11-27)_.
- **End after start.** `POST /events/recurring` refuses an `end_datetime` not
  after `start_datetime`, as a single event does _(2026-11-27)_.
- **Ordinals and skip dates are validated** _(2026-12-15, EV2-71)_.
  `recurrence_week_ordinal` must be 1–5 or -1 (last), and each
  `recurrence_exceptions` entry a real date written `YYYY-MM-DD`; anything else
  is a 422 (`schemas/recurrence_fields.py`, shared by `RecurringEventCreate`
  and `RecurringTrainingSessionCreate`). Before, an ordinal of 0 or 6 made a
  single event and a mis-formatted skip date skipped nothing. The forms only
  ever sent valid values.
- **The first occurrence is the first date that fits the pattern**, on or after
  the chosen start _(2026-12-22, EV2-74)_. "Monthly, 2nd Tuesday" started on a
  Wednesday creates the next 2nd Tuesday first; the Wednesday is not created.
  A rolling extension keeps the pattern it already has.
- **An event is at most 30 days long** _(2026-12-22, EV2-96)_:
  `check_event_length` refuses a longer one on create, edit, series, postpone
  and CSV import.
- **Rolling series** (`rolling_recurrence`) keep a 12-month horizon: a daily
  scheduled task (`rolling_recurrence_extend`) generates further occurrences
  as the horizon approaches. Each new occurrence copies the **latest**
  occurrence that is not cancelled, not the parent (`ROLLING_OCCURRENCE_FIELDS`
  in `scheduled_tasks.py`, including `mandatory_membership_types` and
  `attendee_visibility`), so a "this and all future events" edit carries
  forward. Rolling series copy the organizer pair. On a Training series the
  job also clones the latest occurrence's training session and its
  attendance-requirement links on to each new occurrence
  (`clone_sessions_for_events`); a second run adds nothing _(2026-11-11)_.
  _(2026-11-27)_ The extension steps from the series' own day of the month
  (`anchor_day`, from the parent's start in the department's zone), so a
  monthly series on the 29th–31st no longer settles on the 28th after its
  first February. The horizon is 365 days counting the start, so a daily
  rolling series fits the cap, and a start or a task run on 29 February no
  longer fails.
- **Duplicate detection** — creating a recurring event checks each occurrence
  for an existing event at the same time and location.

Series are stepped in **wall-clock time in the department's timezone** and each
occurrence converted back to UTC, so a weekly 7:00 PM drill stays at 7:00 PM
across daylight-saving changes, and custom weekdays, Nth-weekday patterns and
skip dates are matched against the department's calendar day.

### Series management

<!-- video: 8bm-drill-time-vertical.mp4 -->

> **Short:** [Your Weekly Drill Stays at 7 PM](https://www.youtube.com/shorts/D1zk5QY67hs)

<!-- /video -->

<!-- video: 19-events-10-changes.mp4 -->
<!-- /video -->

The detail page of a recurring occurrence shows its position in the series
("Occurrence of N"; a cancelled occurrence reads "Series of N"), a **View
All** link listing the series, and the series actions. The page asks for the
series itself (`GET /events?recurrence_series_id=`) _(2026-11-27)_; it used to
search the department's 200 oldest events, so a recent series lost its
position and its **Previous** / **Next** links. The events list shows a
recurrence badge.

| Action                         | Endpoint                                    | Behavior                                                                                                                                                                                                            |
| ------------------------------ | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **This and all future events** | `PATCH /events/{id}/update-future`          | Updates the anchor occurrence and every later one (`start_datetime >= anchor`). Earlier occurrences are unchanged — the boundary is the anchor, not today                                                           |
| Delete series                  | `DELETE /events/{id}/series`                | Confirmation shows the count of events to be removed. Deletes every occurrence, past and future, unless `delete_future_only` is set                                                                                 |
| Cancel series                  | `POST /events/{id}/cancel-series`           | Cancels the series, or only future occurrences with `cancel_future_only`, which also ends the series at its last kept occurrence and turns rolling off (2026-11-21). The dialog's keep button reads **Keep Series** |
| RSVP to series                 | `POST /events/{id}/rsvp-series`             | "Apply to all future events" — goes through the same guarded write path as a single RSVP, so capacity, guests and deadlines are enforced on every occurrence. Works on optional series too                          |
| Transfer                       | `POST /events/{id}/transfer` scope `future` | See [Organizer, Alternate and Transfer](#organizer-alternate-and-transfer)                                                                                                                                          |

**How "This and all future events" applies times.** Times are applied as a
change, not copied: each occurrence moves by the anchor's own wall-clock shift
and takes the new length, an RSVP deadline keeps its lead ahead of each
occurrence's start (_2026-12-15, #5300_: a deadline the clock change would put
after the start, in the hour skipped or repeated, is the start; the rolling
extension's inherited lead is still open under EV2-82), and unchanged times leave every occurrence alone. Each
occurrence keeps its own lifecycle markers in `custom_fields`. Finalized
occurrences are protected as described in
[Editing a finalized event](#editing-a-finalized-event). _(2026-11-21, #4478)_
A time change that would leave existing check-ins outside an open
occurrence's new check-in window is refused before anything is written,
naming the members and occurrences affected — the same rule a single event's
edit applies (`_count_stranded_check_ins`).

_(2026-11-23)_ **Only changed fields are sent.** `update-future` writes every
key it receives onto each later occurrence (`exclude_unset`), and the edit
form used to resend every field, so a save was refused over a field nobody
touched when a later finalized occurrence differed, and a field blank on the
anchor wiped it from every later one. `EventEditPage` now passes the payload
through `onlyChangedSeriesFields` (`utils/eventSeriesChanges.ts`): a field
equal to the loaded occurrence is dropped (`null`, `''`, missing and `[]` are
one "none"; times compare as instants), start, end and RSVP deadline go
together or not at all, and `training_details` is always sent. A cleared field
is still sent as `null`. **A room clash is refused**: a series edit that
changes the times or `location_id` checks each occurrence it moves at its new
slot and room (`_refuse_series_room_clashes`, after taking the room-booking
lock before the occurrence rows, as `update_event` does), excluding the
series' own moving occurrences; earlier, unmoved occurrences still count, and
an occurrence whose room and times are both unchanged is not checked. The
message names how many occurrences clash and up to three conflicting events.
An unknown anchor now answers 404 (`EventNotFoundError`), as `update_event`
does, rather than 400. Creating a series still does not check rooms.

**Chat announcement.** A new series is announced to connected chat
integrations (Slack, Discord, Teams) once, by its earliest occurrence
(`_announce_new_event`, shared with `create_event`) _(2026-11-23)_. Before, a
series was never announced.

### Series end reminders

A daily scheduled task (`series_end_reminders`) emails the series' organizer
and alternate — or its creator when neither can be reached — when a
non-rolling series' `recurrence_end_date` falls within the next 6 months (180
days), so they can extend or close it. Each series is reminded once
(`custom_fields.series_end_reminder_sent`); cancelled series are skipped.

### Edge cases

| Scenario                            | Behavior                                                                                                                 |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Monthly-by-weekday with "5th" week  | Months with no 5th occurrence of the weekday are skipped; use "last" for the final one                                   |
| Annual events on Feb 29             | Fall on Feb 28 in non-leap years and return to the 29th in leap years                                                    |
| Delete single occurrence            | Does not affect other occurrences in the series                                                                          |
| Skip dates                          | Tracked per occurrence; removing a skip date restores the occurrence                                                     |
| Rolling recurrence with no end date | Generates 12 months ahead, extended daily; never recreates a date the series holds, cancelled ones included (2026-11-21) |
| Series spanning a DST change        | Occurrences keep their local wall-clock time                                                                             |

---

## Events List

<!-- video: 19-events-01-job.mp4 -->
<!-- /video -->

`/events` is ranked by what each event needs from the viewing member, with a
**Needs You** band ("Events needing your response") at the top. The band's
overflow link narrows the grid to what needs a response.

Until an unanswered **mandatory** event enters the response window described
below _(2026-11-16)_, it renders as routine and its RSVP buttons still work.
The band, the card's "Response needed" strip and the needs-response filter
all read `getEventUrgency`, so they agree.

- **Mandatory events awaiting a response** _(2026-11-16, #4338)_ — an
  unanswered mandatory event is urgent (`action`) and in the band only once it
  starts within the department's response window (**Events settings →
  Attendance → Mandatory event responses**, 1–365 days, default 60), so a
  recurring mandatory series does not ask about every future occurrence at
  once. One whose RSVP deadline is under 48 hours away is in the band
  regardless. An unparseable start is treated as inside the window.
  `getEventUrgency` in `utils/eventHelpers.ts` is the one rule for the band and
  the cards.
- **Missed mandatory events** — `GET /events/missed-mandatory` supplies the
  mandatory events the caller did not attend, for the band's "missed" rows. A
  member who joined after an event ran, or who was not in its audience, is not
  counted as having missed it. An event the member has an approved request
  to be excused from is left out (`_excused_event_ids`); _(2026-12-16,
  #5318, EV2-91)_ that now covers business-meeting requests as well as
  training-session ones. The endpoint is **excluded from the client-side
  API cache**: it is a per-member answer, and a cached copy on a shared station
  device would show one member's misses to the next person who signed in.
- **Credited hours** read **"up to"**, because what a member is credited
  depends on their recorded attendance, not on the event's nominal length.
- **Check-in open vs. happening now** _(2026-12-07, #5010)_. `getEventUrgency`
  returns `live` (**Happening now**) only while the check-in window is open
  **and** the event is between its start and end, and a new
  `check_in_open` (**Check-in open**, green, QR icon) while the window is
  open outside those times: a Flexible or Window event's early check-in, or a
  Window event's minutes after the end. Both are in the band ("Check-in is
  open for _title_"), both offer **Check In**, and `live` sorts first.
  Before, an event read **Happening now** as soon as early check-in opened.
- **Checked out** _(2026-12-07, #5010)_. `EventResponse.user_checked_out`
  (filled by the detail endpoint from the caller's RSVP, beside
  `user_attended`) makes the page read **You're checked out**, and a roster
  row with a check-out time reads **Checked Out** rather than **Checked In**.
- **Search** filters by title, description and location; **pagination**,
  **sort** (date, title, attendance, creation date), **category/type filter
  tabs**, **My Events** (only events the viewer has RSVP'd to) and **saved
  filter presets**.
- **Upcoming / Past** toggle, available to every member.
- **Event cards** show the viewer's RSVP status (`user_rsvp_status` on
  `EventListItem`), a capacity bar (RSVPs vs. capacity), attendance count,
  recurrence badge and category badge.
- **Inline RSVP** from the card (and from the dashboard timeline), without
  opening the detail page. RSVP buttons are hidden once RSVP has closed — see
  [RSVP closes with the event](#rsvp-closes-with-the-event).
- **Calendar view** (`CalendarView`) — monthly grid with event dots, day
  highlighting, collapsible daily lists and type color badges.
- **Bulk actions** — a selection mode entered from the overflow menu (e.g. bulk
  cancel); **Duplicate** copies an event in one click
  (`POST /events/{id}/duplicate`).
- **Postpone** _(2026-11-10)_ — **More → Postpone Event**
  (`POST /events/{id}/postpone`, authorized like Edit) moves an event to a new
  start and end with a reason of 10–500 characters. RSVPs are kept; check-ins,
  corrections, guest check-ins and the hours and training credit they produced
  are cleared; reminders resend for the new time; Going, Maybe and
  _(2026-12-15, #5305)_ waitlisted members are told in-app and by email when
  the box is ticked (`members_to_tell_of_a_change`; the box's label still
  says "Going or Maybe"). _(2026-12-15, #5284)_ `rsvp_deadline` moves with the
  start and keeps its wall-clock lead (`rsvp_deadline_after_move`); before, it
  stayed on the old date. The first original start is kept
  in `postponed_from_start`, and the list card shows a **Postponed** badge.
  Refused for a cancelled or finalized event, a past or unchanged start, a
  booked room, or pending attendance requests. Migration `09f0171ccf5e` adds
  three nullable columns.
- **CSV import** (`POST /events/import-csv`) — validates required fields,
  skips invalid rows with error reporting, and still imports the valid rows.
  _(2026-12-01, #4845)_ Times without a zone are read on the department's
  clock, and the dialog says so ("…and are read as the department's local
  time (_zone_)"); before, they were read as UTC, and events imported then
  were not corrected. A title over 200 characters or a location over 300 is
  reported by name ("title is longer than 200 characters"); any other failed
  row reads "This row could not be saved." _(2026-12-31)_ A row matching an
  event already there (same title, type, start and location, not cancelled) is
  skipped as "This event is already on the calendar", so a corrected file can be
  uploaded again.
- **Calendar export** — iCal (`.ics`) export, in the user's timezone.
- **Tap Tag** reads an NFC tag while the app is in the foreground — see
  [NFC Tags](#nfc-tags).
- **Attendance requests banner** — "N attendance requests are waiting for you"
  links to `/events/attendance-requests` when there are any.
- **Empty state** — an unnarrowed empty list for a new member reads "No
  upcoming events yet" with a Learning Center link.

### Dashboard

- The **Upcoming Events** admin card counts published, non-cancelled events
  (drafts excluded since 2026-12-18, `published_event_clause()` in
  `app/utils/event_queries.py`) starting in the next 30 days (`start_datetime >= now AND < now + 30 days`); its
  description reads "Next 30 days".
- An events widget on the dashboard shows upcoming events, with inline RSVP.
- Event notices appear in the dashboard's **My Updates** feed — see
  [Reminders and Notifications](#reminders-and-notifications).

---

## RSVP, Attendees and the Waitlist

<!-- video: 6-member-03-events.mp4 -->

> **Video:** [Events & RSVPs](https://www.youtube.com/watch?v=ve9YgyDWtv8)

<!-- /video -->

<!-- video: 19-events-06-rsvp.mp4 -->
<!-- /video -->

### RSVP

<!-- video: 8a-rsvp-vertical.mp4 -->

> **Short:** [RSVP in 30 Seconds](https://www.youtube.com/shorts/_zK4iIi1I0Y)

<!-- /video -->

<!-- video: 8ds-saved-event-needs-vertical.mp4 -->

> **Short:** [Type Your Event Needs Once](https://www.youtube.com/shorts/WdUkoGnStA8)

<!-- /video -->

- **Responses:** Going / Maybe / Not Going (the set an event accepts is
  `allowed_rsvp_statuses`). The RSVP dialog opens with the member's existing
  response, notes and guest count; its choices are 44px touch targets on a
  phone.
- **Fields:** guest count (only when `allow_guests` is on, on Going), notes,
  dietary restrictions (only when the event's **Ask about dietary
  restrictions (food will be served)** switch, `ask_dietary_restrictions`, is
  on) and accessibility needs. On Not Going the needs boxes are hidden and not
  sent _(2026-12-02, #4869)_.
- **Saved event needs** _(2026-12-02, #4869)_. A member's dietary
  restrictions and accessibility needs live on their profile
  (**My Account → Event Needs**, `GET`/`PUT /users/me/event-needs`, never
  cached). The RSVP form starts from them, and whatever a member's own RSVP
  sends becomes the saved value in the same transaction (a blank clears it).
  If they cannot be loaded the boxes start blank and untouched, so the RSVP
  leaves stored values alone; _(2026-12-03, #4889)_ so does a need the profile
  holds nothing for. Only a saved value counts as touched: an empty profile
  used to send `null` and erase the accommodation already on the RSVP, which
  the API never echoes back to the form. A dietary answer sent to an event that does not
  ask is dropped, not refused. Anonymisation clears the saved copies.
- **Who sees the answers** _(2026-12-03)_. Whoever may open the roster
  (`GET /events/{id}/rsvps`): the event's organizer and alternate, an
  `events.manage` holder, and `training.manage` on a Training event. On the
  Attendance tab a row with an answer shows **Has a request**, and the text is
  in that row's menu with a line asking the reader to keep it to the people
  who need it. **Export CSV** has **Dietary Restrictions** and
  **Accessibility Needs** columns and, when any row has an answer, asks before
  making the file. **Print Roster** omits them. **Event Needs** and the RSVP
  form tell the member who will see what they enter; **Event Needs** also
  says both boxes are optional.
- **Planning from the answers** _(2026-12-07)_. Above the roster a
  **Requests** line counts the answers by kind (`2 dietary, 1 accessibility`)
  without their text, and a **Has a request** filter narrows the roster to
  those members. On an event with **Ask about dietary restrictions** off, the
  roster says members were not asked about food. The row menu opens upward
  when there is no room below it and its actions answer to the arrow keys.
  _(2026-12-10, EV2-60)_ An answer left on an RSVP that now says Not going,
  or one of only spaces, is not a request anywhere: not in the count or
  filter, not as **Has a request** or in the row menu, not in the export's
  warning, columns or audit count (`standingRequests` in `eventHelpers.ts`,
  the same rule in `record_attendance_export`, in Python since 2026-12-18).
- **Keeping the answers current, and for how long** _(2026-12-07)_. Saving
  **Event Needs** updates the member's RSVPs to events not yet over
  (accessibility needs everywhere, a dietary answer only where the event
  asks), except RSVPs that say Not going and rosters a host added the
  member to. The nightly
  `event_rsvp_needs_retention` task clears both answers from RSVPs 30 days
  after their event ends (`RSVP_NEEDS_RETENTION_DAYS`); the profile copy is
  kept. **Export CSV** first records the export
  (`POST /events/{id}/rsvps/export-record`, audit event
  `event_attendance_exported`) and makes no file if that fails.
- **Encrypted at rest** _(2026-12-18)_. The two answers on an RSVP are stored
  as AES-256-GCM ciphertext (`EncryptedText`), like the profile's copies. The
  database cannot compare or trim them, so code counts and filters them after
  reading; only `IS NULL` works in SQL.
- **Declining a session that counts** _(2026-11-29, #4771; 2026-11-30,
  #4788, #4801; reworked 2026-12-05, #4958)_. On a training session or
  business meeting whose waiver eligibility answer is `allowed`, the RSVP
  form at **Not Going** shows an **Ask to be excused** section: the checkbox
  **Ask to be excused from this session** (or **meeting**), ticked by
  default, the waivers-left line and the request's own fields
  (`useExcuseRequestForm` / `ExcuseRequestFields`, shared with the card's
  dialog). One **Submit RSVP** validates the request, saves the RSVP, then
  sends the request; if only the request fails the form stays open saying
  "Your RSVP is saved as Not going, but your request to be excused was not
  sent…" and a second submit sends just the request. The reason lives only
  on the request; the **Notes** box is for organizers and its hint says so.
  Unticked, the form calls `POST …/declined-without-asking`, which records
  the decline-reminder claim with `sent_at` NULL so no reminder is sent. The
  required "Why can't you attend?" note and the follow-up dialog are gone.
  **Back to Going**: an RSVP saved as going or waitlisted withdraws the
  member's pending request for that event as their own withdrawal
  (`EventService._withdraw_excuse_requests`, after the RSVP commits; a
  failure is logged and never undoes the RSVP); an approved request is left
  alone. A Maybe leaves the request pending too. On Going the form warns first: "Your request to be excused from this session
  will be withdrawn when you save." The list card's **Not Going** and the
  dashboard's **Can't** route through the same form (`useDeclineWithWaiver` →
  lazily loaded `DeclineWithWaiverFlow`); on any other event, or when
  eligibility cannot be read, they still save in one tap. **Leave Waitlist**
  always saves in one tap (#4811): `useDeclineWithWaiver` skips a decline whose
  current answer is `waitlisted`. _(2026-11-30, #4833)_ When eligibility
  carries `on_leave` (training only: a leave or a training waiver already
  covers the session; the member may still ask), Not going is prefilled "On
  an approved leave of absence" (`declineNoteDefault`, also used for a
  meeting refused with `on_leave`), **Ask to be excused** starts unticked,
  and no decline reminder is sent. A member left on Not going without a request is reminded once,
  and again if the event moves (MM7-10, 2026-12-22), 24 hours before the request deadline, by the 15-minute
  `attendance_waiver_decline_reminders` task — see
  `backend/app/docs/TRAINING_WAIVERS.md`, "Reminder after a decline".
- **Declining a whole series** _(2026-12-05, #4973)_. With **Apply to all
  future events in this series** ticked, the checkbox reads **Ask to be
  excused from each session in this series** (or **meeting**). The form asks
  `GET …/series-eligibility?event_id=` and says _"This sends 3 requests, one
  for each session. Each is decided on its own."_, lists under **Not
  included** each occurrence it leaves out with the reason, and warns when
  approving them all would pass the member's limit (a warning only: the cap is
  enforced at approval). One submit sends one ordinary request per allowed
  occurrence with the same fields (`useExcuseRequestForm.sendEach`), stopping
  at the first refusal and naming its date; a second submit sends only the
  ones not yet sent. The call lives in `attendanceWaiverSeriesService`, not
  `attendanceWaiverService`, to keep it off the first load.
- **Asking after the RSVP closes.** The event page's **Request to be excused**
  card is offered whatever the member's RSVP, up to the policy's own
  deadline, so the RSVP deadline does not end the chance to ask.
- **On leave** _(2026-12-01, #4858)_. A member on an active leave of absence
  for the day of a training session or business meeting (or, for a session,
  an active training waiver that is blanket or names every requirement the
  session counts toward for them, _2026-12-22_) sees an **On leave** badge instead of the RSVP
  prompt: on the list card with a **Respond anyway** link, on the Dashboard
  timeline in place of **Going** / **Can't**, and on the event page beside a
  plain **Respond** button with no countdown. The event is never urgent or
  missed for them. Nothing is stored; once they answer, their answer shows,
  with **Confirmed** and the live check-in state like any attendee
  _(2026-12-02)_, but never **Missed**. **Remind Non-respondents** and a **Not
  responded** notification always leave them out. **All active members** and
  **Remind All Members** leave them out unless they answered **Going** or
  **Maybe** _(2026-12-02; before, even then)_. Both also leave out anyone who
  answered **Not Going** _(2026-12-22)_; the `going` audience reminds
  them as anyone else.
- **`requires_rsvp` means "a response is expected", not "responses are
  permitted".** It drives the Required badge, the deadline and the
  non-respondent reminder audience; members can respond to any event.
- **RSVP deadline countdown** shows the time remaining.
- **Offline RSVP** — RSVPs made offline are queued in IndexedDB
  (`genericOfflineQueue`, kind `event-rsvp`) and sent when connectivity
  returns; the nav shows an "N pending sync" indicator.
- **RSVP Activity** — a collapsible history of RSVP changes with timestamps,
  naming the officer on an answer they set for a member _(2026-12-23)_
  (`GET /events/{id}/rsvp-history`, managers), printing human labels.

### RSVP closes with the event

The list card and dashboard timeline hide Going / Not Going / Change RSVP /
Leave Waitlist once the event has ended or its deadline has passed.
`isRsvpClosed()` in `utils/eventHelpers.ts` mirrors the two time checks in
`EventService.create_or_update_rsvp`; an unparseable date counts as open, so
the server makes the call.

On the detail page, **Add to Calendar** (under **More** for someone holding
`events.manage`, beside the title otherwise, as is **View QR Code**) is hidden
once the event has ended
(scheduled end passed or `actual_end_time` set). **View QR Code** is hidden
once self check-in cannot succeed — window closed, cancelled, or finalized —
and on a draft, for which the API serves no QR payload _(2026-11-27)_. The
close time is `check_in_closes_at` on the event detail response, computed by
`EventService._get_check_in_window`, so a Window event's after-end minutes are
honoured rather than re-derived in the browser. The calendar file carries a
location chosen from the department's list from every caller (header,
**More**, the Events list card): `generateICSContent` reads `location_name`
before the free-text `location` _(2026-12-05, #4945; before, only the
header button did)_.

### Capacity and guests

<!-- video: 8fh-outreach-volunteers-vertical.mp4 -->

> **Short:** [Volunteers for an Event You Created](https://www.youtube.com/shorts/3lXq1PufFTQ)

<!-- /video -->

Capacity (`max_attendees`) is a **sum of seats** — each Going RSVP counts
itself plus its guests. The exception is a volunteer — a member holding a role
on the signup sheet that staffs an outreach event — whose own RSVP takes no
seat (crew, not audience); their guests still do, and must fit at once,
because a volunteer is never waitlisted _(2026-11-21)_. Guests are accepted
only on events with `allow_guests` on. A party larger than the whole event is refused at RSVP time. Events already
over their seat count are not retroactively waitlisted; they simply admit
nobody new.

### Waitlist

- RSVPs to an event at capacity are waitlisted (`waitlisted` status).
- The detail page shows the member's standing — **"You're #2 of 5 on the
  waitlist"** — ordered by the same column the server promotes on.
- When seats open, waitlisted members are promoted in queue order; releasing
  several seats promotes several members. Removing an attendee does the same
  _(2026-11-27)_: removing a party of four used to promote one member.
  Managers can promote manually (`POST /events/{id}/promote-waitlist`); a
  draft refuses it _(2026-12-22)_.
- **A party with guests is passed over once the event stops taking guests**
  _(2026-12-22, EV2-80)_. Promotion used to admit it. The member keeps their
  place, and the event page tells them to remove their guests to move up.
- A quick **Going** from a list card sends no `guest_count`, so the stored
  count is kept _(2026-11-27)_; it used to send 0 and release the member's
  guests' seats.
- **Queue order is when the member joined the waitlist** _(2026-12-15,
  EV2-76)_. The queue is ordered on `responded_at`, which used to be written
  once, at the first answer of any kind, so a member who declined on the 1st
  and asked for a seat on the 10th was promoted ahead of one waiting since the
  5th. `create_or_update_rsvp` now resets `responded_at` when a row becomes
  waitlisted from another status; a waitlisted member who edits keeps their
  place. A going member who asks for more guests than fit is waitlisted as
  before and now joins the back.
- **A going member keeps their seats on an over-capacity event**
  _(2026-12-15, EV2-77)_. `would_fit` also holds when a going member asks for
  no more seats than they already hold, so a note or fewer guests no longer
  moves them to the waitlist after an organizer lowered `max_attendees` or
  added attendees by hand. Asking for more is still checked. The member's own
  row is re-read under a lock before its seats are trusted.
- **Raising or removing `max_attendees` admits the waitlist** _(2026-12-15,
  #5282, EV2-78)_. `update_event` and `update_future_events` call
  `admit_from_waitlist` after the commit when a save raised or cleared the
  cap, promoting until the head of the queue no longer fits; with no cap,
  `promote_from_waitlist` now admits anyone waiting, and **Promote** works.
  Not on a draft, and not on an event that has ended, judged at the times
  the save leaves it with (#5301). Lowering the cap promotes nobody.
- **An officer's change to an answer moves the waitlist** _(2026-12-16,
  #5317, EV2-90)_. `manager_add_attendee` (add-attendee and bulk add) now
  puts a member moved to the waitlist at the back of the queue, drops guests
  from a Not going or Maybe answer, and fills seats a Going member gave up,
  passing over anyone the same request moved to the waitlist. Since
  2026-12-22 bulk add changes no existing answer, so only **Add attendee** can
  do this, and the app sends only `going` there: it is reachable by API only.
- **Being checked in makes the answer Going** _(2026-12-15, #5302, EV2-83)_.
  `check_in_attendee`, `self_check_in`, `manager_add_attendee` with
  `checked_in` and an override that sets a check-in time call
  `mark_present`, so a Maybe, Not going or waitlisted member who came is
  counted in the checked-in count and the attendance rate's denominator. A
  waitlisted member checked in becomes Going even on a full event.
- **A check-in at a full event takes no seat** _(2026-12-22, EV2-83, migration
  `f3a8d15c7e42`)_. `mark_present` runs under the event's row lock and sets
  `event_rsvps.present_without_seat` when the member does not fit, dropping
  their guests; `rsvp_seats` counts such a row as zero. The answer and guest
  count it replaced are kept in `answer_before_check_in` and
  `guests_before_check_in`, which `postpone_event` restores before it runs
  `admit_from_waitlist`. Members checked in before the migration keep their
  seats.

### Who's going

<!-- video: 8au-whos-going-vertical.mp4 -->

> **Short:** [Who's Going, and Your Place on the Waitlist](https://www.youtube.com/shorts/8hlIIciACdA)

<!-- /video -->

What an ordinary member may see of the attendee list is configurable:

| Setting                               | Where                                                   | Default        |
| ------------------------------------- | ------------------------------------------------------- | -------------- |
| `events.defaults.attendee_visibility` | Organization settings (**Event settings → Attendance**) | `managers`     |
| `events.attendee_visibility`          | Per event, overrides the default in either direction    | NULL = inherit |

Values are `managers` and `members`. NULL is a real third state meaning
"inherit". With `members`, `GET /events/{id}/attendees` returns a going-only
list of **names and status — nothing else**. Contact details, RSVP notes,
dietary restrictions, accessibility needs, guest counts and check-in times stay
in the organizer view (`GET /events/{id}/rsvps` — `events.manage`, the
event's organizer pair, or `training.manage` on a Training event).

### Training managers on Training events

A `training.manage` holder without `events.manage` gets, on **Training** events
only: **Edit** (the type is locked to Training, and a "this and all future
events" edit is refused if any occurrence it reaches is another type),
**End Event**, **Finalize Attendance**, **Record Times** and **Reopen
Attendance**, as well as the attendance tools above. The More menu (duplicate,
cancel, delete, templates, meetings) and reminders stay with `events.manage`.
The page reads `can_edit_event` and `can_reopen_attendance` from
`GET /events/{id}`; `/events/:id/edit` admits `training.manage` and then asks
the event.

Training details are not theirs to change _(2026-11-11)_: an event edit from a
caller admitted only as a training manager that carries `training_details` is
refused with 403, because every session write needs `events.manage`. The edit
form shows them Training Info read-only ("Training details are changed by an
event manager.") and leaves `training_details` out of the save. Training
Administration's **Create Session** shows them a notice instead of a form.

### Manager tools on the detail page

<!-- video: 8de-postpone-an-event-vertical.mp4 -->

> **Short:** [Postpone an Event, Keep the RSVPs](https://www.youtube.com/shorts/t1tIihRPVu8)

<!-- /video -->

<!-- video: 8dt-requests-on-the-attendance-list-vertical.mp4 -->

> **Short:** [Members' Requests, Kept Off the Screen](https://www.youtube.com/shorts/X6dtHj6RVes)

<!-- /video -->

<!-- video: 8ew-who-runs-attendance-vertical.mp4 -->

> **Short:** [Run Your Own Event's Attendance](https://www.youtube.com/shorts/jyE4iWK656Y)

<!-- /video -->

**The header** _(2026-11-26)_. For someone holding `events.manage` the header
carries what the event's phase calls for, and **More** holds the rest:

- Beside the title: **Publish** on a draft; **Edit**, except while the event
  is running, when **End Event** takes its place and **Edit Event** is under
  More; **Check In** (the Check In Members dialog) once check-in has opened or
  the event has started, and under More as **Check In Members** before then;
  **Finalize Attendance** once the event is over.
- **More**, in three groups: **Share** (View QR Code, Add to Calendar, Remind
  Non-respondents, Remind All Members; the two reminders are not offered on a
  draft, 2026-12-05), **Manage** (Edit Event and Check In
  Members when not in the header, Duplicate Event, Record Times, Monitoring
  Dashboard, Create Meeting, Save as Template) and **Change status** (Postpone
  Event, Cancel Event, Cancel Entire Series, Delete Event; gone once
  attendance is finalized). The old **Send Reminders** dropdown is gone.
- A member, and an organizer or training manager without `events.manage`, has
  no More menu: **Add to Calendar**, and for the organizer pair **View QR
  Code** and **Check In**, stay beside the title. A cancelled event offers a
  manager **Duplicate Event** and **Delete Event** only (no delete once
  attendance is finalized) _(2026-12-22, EV2-14)_.

**The summary strip and the tabs** _(2026-11-27)_. The sidebar's
**Statistics** and **Event Information** cards are replaced by one summary
strip under the title (`EventSummaryStrip`): **Responses** and **Checked In**
for whoever runs attendance, and **Capacity**, **RSVP Required** and **Guests
Allowed** for everyone. Below it `EventDetailTabs` groups the cards into
sections, mirrored into `?tab=`:

| Tab (`?tab=`)                        | Cards                                                                                                                                                                        |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Overview** (`overview`)            | Event Details, training details and custom fields, the member's attendance standing and requests, Attendance Requests, Attachments, Linked Elections, Your RSVP, Who's going |
| **Attendance** (`attendance`)        | The roster (`EventRSVPSection`) with RSVP Activity, and Card taps. Labelled **Attendance (N)** once there are responses                                                      |
| **Staffing & outreach** (`staffing`) | Prospective Members, Apparatus & Crew, Volunteer staffing, CRR activities, Guest headcount, How it went, Guests, Guest Check-In                                              |
| **Messages** (`messages`)            | The notification panel (not on a cancelled or finalized event)                                                                                                               |

A tab is offered only when a card rendered in it, and a page with one section
has no tab bar, which is what a member sees on an ordinary event. A member
does get **Staffing & outreach** on an event with a volunteer sheet or crew
seats. Every panel stays mounted, so a half-filled form survives a look at
another tab. **Attachments**, **Guest headcount** and **How it went** are one
line with a button (`FoldedCard`) until they hold something.

**The roster** _(2026-11-26)_ is one line per attendee: name, answer or
**Checked In** with the times, and **Check In** for a Going member not yet
checked in. A **⋮** menu holds the email, any dietary or accessibility
request (the row shows **Has a request**), **Edit Times** and **Remove**
(confirmed on the row with Yes / No). _(2026-12-03, #4896)_ The open menu
raises its card (`relative z-20`): every `.card` blurs its backdrop and so is
its own stacking context, and the menu used to open behind the **RSVP
Activity** card. More than eight attendees get a
**Search attendees** box; once someone is checked in, **All**, **Checked in**
and **Not checked in** filter the list. _(2026-12-05, #4973)_ On a training
session or business meeting a **Not Going** line also shows where that
member's request to be excused stands: **Excuse pending**, **Excused**,
**Excuse denied** or **Excuse expired**. It comes from
`RSVPResponse.excuse_request_status` (the member's newest request for the
event, ignoring withdrawn and voided ones); the reason is never sent to the
roster. The roster supports:

- **Add attendee** (`POST /events/{id}/add-attendee`) and **bulk add**
  (`POST /events/{id}/bulk-add-attendees`). Bulk add leaves a member who has
  already answered as they are and counts them in `skipped_count`
  _(2026-12-22, EV2-11)_. When **Add attendee** overwrites an existing
  RSVP, the audit log records `event_attendee_overwritten` (severity
  `warning`); a normal add logs `event_attendee_added` (`info`).
  _(2026-12-22, EV2-83)_ After check-in closes, **Add a member** adds the
  member and sets their times in one write (`add_member` on the override), so
  refused times add nobody and the member's earlier answer is kept.
- **Check In**, **Edit Times** (manager override,
  `PATCH /events/{id}/rsvps/{user_id}/override`) and **Remove**
  (`DELETE /events/{id}/rsvps/{user_id}`).

**The organizer runs their own event's attendance.** The roster (the
**Attendance** tab), the summary strip's counts and the **Check In** window (add, bulk add, check in, Edit
Times, Remove) are also shown to the event's organizer and alternate without
`events.manage`, and to `training.manage` holders on any Training event. Two
limits apply to the organizer pair: they cannot record their own attendance
(they check in like any member, or ask the alternate or a manager — the same
"someone else vouches for you" rule as attendance requests), and on a Training
event they do not get **Edit Times**, because those minutes become training
credit. The other manager controls — Edit, Finalize, Record Times, the More
menu — stay with `events.manage`, except that `training.manage` holders also
get Edit, Finalize and Record Times on a Training event (see "Training
managers on Training events") _(2026-12-19)_. See
[Module-Events-Developer](Module-Events-Developer) for the access table.

- **Export CSV** of the attendee list and **Print roster**. The attendee CSV
  and both event-list exports end with a **Source** column, **Imported** (the
  Historical Data Import wrote it, per the `imported_source_records` ledger)
  or **The Logbook** _(2026-11-19, #4355; `services/import_provenance.py`;
  `source` / `source_label` on `EventListItem` and the roster's
  `RSVPResponse`)_.
- **Reminders** (`POST /events/{id}/send-reminders`; **More → Remind
  Non-respondents** and **Remind All Members**) — the first excludes members
  who already responded (going, not going or maybe). _(2026-11-27)_ The
  endpoint now delivers a notice and an email through the
  organizer-notification path (`send_event_notification`, type `reminder`)
  and `sent_count` is the number delivered; it used to answer "Reminders sent
  successfully" and send nothing. A draft is refused with 400 "Cannot send
  reminders for an unpublished event", and since 2026-12-05 the page does not
  offer either reminder on a draft (`canSendReminders`). _(2026-12-16, #5322,
  EV2-95)_ The route passes the members `send_event_reminders` worked out to
  `send_event_notification(recipients=…)`, so **Remind All Members** leaves
  out members on leave who have not answered Going or Maybe; it used to send
  to every active member. With nobody due it answers 400 "There is nobody to
  remind: every member has already responded." (non-respondents) or "There is
  nobody to remind." instead of a count of 0.
- **Get Directions** — a map link for events with a location.

---

## Check-In

### Check-in window types

<!-- video: 19-events-08-check-in.mp4 -->
<!-- /video -->

| `check_in_window_type` | Window                                                                                         |
| ---------------------- | ---------------------------------------------------------------------------------------------- |
| `flexible` (default)   | From `check_in_minutes_before` (default 60) before start through the actual or scheduled end   |
| `strict`               | From the actual/scheduled start through the end — a hard gate with no grace period             |
| `window`               | `check_in_minutes_before` / `check_in_minutes_after` around the event, default 15 on each side |

`check_in_minutes_after` may be 0, closing check-in as the event ends
_(2026-12-15, EV2-72)_: `CheckInSection` read and wrote it through `|| 15`, so
a stored 0 showed as 15 and a typed 0 saved 15. It now shows the stored value
(`?? 15` only when unset) and a cleared box saves 0, as **Minutes before
start** already did. The section is shared by event create and edit and the
training wizard.

A `window` event closes `check_in_minutes_after` past its **scheduled** end
(`end_datetime`), even when an officer ended it early; `flexible` and
`strict` close at the recorded end if there is one. The 15-minute default is
`DEFAULT_WINDOW_CHECK_IN_MINUTES_AFTER` in `event_service.py`.

For Flexible and Window events a member may check in up to **one hour before
the official window**; the check-in succeeds with an informational notice
("You're a bit early. The official check-in window for this event opens at
…"). After the window closes, self check-in is refused and an organizer records
a late check-in through the manager override. Guests never get the early grace
— see [Guest Check-In](#guest-check-in).

`require_checkout` adds a check-out step. When it is off, finalization
calculates durations for members who never checked out.

### QR code and self check-in

<!-- video: 8d-qr-check-in-vertical.mp4 -->

> **Short:** [QR Check-In](https://www.youtube.com/shorts/KwwVbYDtwcU)

<!-- /video -->

- `/events/:id/qr-code` shows the check-in QR code. Outside the check-in
  window the **real code is withheld**, with a same-size placeholder holding
  the space and an explanation of when the code appears. The gate is
  `can_check_in`, not the stricter `is_valid`, so the code shows during the
  one-hour early grace a Flexible/Window event accepts.
- **The code rotates** _(2026-12-22, EV2-10)_. `?code=` in the check-in URL is
  an HMAC under a key derived from `SECRET_KEY`
  (`services/event_check_in_code.py`), renewed every 60 seconds; the current
  code and the two before it are accepted. Nothing is stored. The member code
  has no print button. Only a viewer with attendance access to the event is
  sent `check_in_code`; anyone else sees **Scan the Code at the Event**.
- **A scan becomes a pass.** `GET /events/{id}/qr-check-in-data?code=` answers
  a good code with `check_in_pass`, bound to that member and event for 15
  minutes. `POST /events/{id}/self-check-in` refuses a check-in without one
  (403). A check-out needs none. The check-in page without a pass offers
  **Scan the Event's Code**, which reads the code with the camera in place.
  ID-card taps and officer check-ins are not affected.
- Both the QR page and the self check-in page poll
  `GET /events/{id}/qr-check-in-data` every 30 seconds with `_skipCache`, so
  the page notices the window opening promptly. On the QR page a refused poll
  (a 4xx: the event was cancelled, ended or finalized) takes the code down
  and shows the reason; a dropped connection leaves it up _(2026-11-27)_. The payload includes
  `organizationTimezone` for local display of the window.
- `POST /events/{id}/self-check-in` performs the member's own check-in (and
  check-out when required). The success screen reads "You're Checked In" (or
  "You're Checked Out"). After the event's end the page drops the check-out
  button (`QRCheckInData.has_ended`) and the API refuses a check-out: the
  attendance counts to the end _(2026-12-22, EV2-9)_. It shows a **Training Record** notice only when
  `QRCheckInData.records_training` is true — computed with the same test the
  training-record writer uses.

### Early check-in

An NFC tap or QR scan can land inside the check-in window but well before the
event starts. `event_rsvps.early_check_in_minutes` records how far ahead of the
scheduled start it was.

- **The tap time stays the honest record of when the member arrived.** The
  column does not replace it; it saves the event's manager from comparing
  timestamps by eye.
- **An early check-in is never credited as attendance.** Attendance credit
  runs from the actual start when one is recorded, else the scheduled start
  _(2026-12-22, EV2-84)_. (A manager's override, by contrast, is taken
  verbatim — see [Edit Times](#edit-times).)

### Manager check-in and monitoring

<!-- video: 04-chief-13-monitoring.mp4 -->
<!-- /video -->

<!-- video: 8dx-checked-in-after-the-start-vertical.mp4 -->

> **Short:** [Checked In Late by an Officer](https://www.youtube.com/shorts/ZGKTZL8DH64)

<!-- /video -->

<!-- video: 19-events-09-door.mp4 -->
<!-- /video -->

- The check-in modal on the detail page lists all active members
  (`GET /events/{id}/eligible-members`) and checks them in
  (`POST /events/{id}/check-in`); its buttons are named "Check in {name}", and
  it offers bulk add.
- **An officer check-in after the start is stored at the event's start**
  _(2026-11-17, #4395)_, the actual one when recorded _(2026-12-22)_; recording
  a different start later moves it: the officer is vouching for attendance, so a
  member is not docked the minutes it took to reach their name. It is written
  as `checked_in_at`, not `override_check_in_at`, so the row is not marked
  "(times edited)". Self check-ins (QR, ID card, the member's own button) still
  count from the tap; a genuinely late arrival is corrected with **Edit Times**,
  and the click time stays in the `event_checkin` audit entry.
- `/events/:id/monitoring` (`GET /events/{id}/check-in-monitoring`) shows live
  check-in status using the same window logic as self check-in. A failed
  10-second poll leaves the dashboard up with "Not updating: …" rather than
  replacing it with an error _(2026-11-27)_. The error clears only on a good
  poll, not as the next one starts, so the warning no longer blinks every
  ten seconds _(2026-12-05, #4950)_. _(2026-12-15, #5304, EV2-87)_
  `avg_check_in_time_minutes` of exactly 0 is returned as 0 (shown "0m before
  event start") rather than `null` ("N/A"); a roster an officer checks in
  after the start averages 0 because those check-ins are stored at the
  scheduled start.
- **End Event** (`POST /events/{id}/end-event`) ends an in-progress event:
  it records the actual end time as now, bulk-checks-out everyone checked in,
  and finalizes attendance durations. The confirmation's cancel button reads
  **Keep It Running**. _(2026-12-15, EV2-73)_ It answers 400 "Cannot end an
  event that has not started yet" when now is at or before the recorded actual
  start, or the scheduled start when none is recorded. Before, a call ahead of
  the start (a script, or a page left open across a re-schedule) stored an end
  before the start, credited every early check-in 0 minutes and locked
  attendance.
- **Record Times** (`POST /events/{id}/record-times`) records actual start and
  end times; recording the actual end triggers duration finalization. The
  dialog pre-fills the end only once the event is over or has a recorded end
  _(2026-12-22, EV2-13)_, so correcting a late start does not close check-in.
  _(2026-12-15, #5303)_ An actual start or end in the future is refused
  ("Actual times cannot be in the future"), and so is an actual end at or
  before the scheduled start when no actual start is recorded or sent
  ("Actual end time must be after the event's start. If the event began
  early, record its actual start time too."). Before, the first finalized
  attendance up to a time not yet reached, and the second finalized everyone
  at zero minutes.

---

## NFC Tags

An NFC tag is a **second way in to a check-in that already has a QR code** —
not a new flow. A station can mount one reusable sticker instead of putting up
a screen, and a member taps it with their phone. No camera, which is the part
that fails in a dark apparatus bay or with gloves on.

**Writing a tag.** The tag writer sits on the same page as the QR code. Open
**Set up an NFC tag**, tap **Write tag**, and hold a blank tag to the phone.

**A tag carries a fixed key, not the rotating code** _(2026-12-22, EV2-10)_,
because a sticker cannot change. The key is bound to one event or one room,
works only inside a check-in window, and can be copied by anyone who reads the
tag, so it proves less than the screen does. Tags written before this date
carry no key and lead to the scanner; write them again. Changing `SECRET_KEY`
invalidates every event and room tag.

**Reading one.** Android hands a URL tag straight to the browser when the app
is closed. When the app is already in the foreground the OS does not, so
**Tap Tag** in the app reads it instead — it routes by what the tag says rather
than by where the button lives.

**A tag is untrusted input, and is treated as such.** Anyone with a phone can
write one, so the payload is on par with a scanned QR code rather than with
configuration. The parser resolves it against the app's own origin, rejects
anything that lands anywhere else, accepts only known routes, and hands
react-router a **rebuilt** path rather than the raw string. An unrecognized tag
leaves the scan armed and says so rather than navigating somewhere unintended.

**Requirements: Chrome on Android, over HTTPS.** Web NFC exists nowhere else,
and browsers expose it only in a secure context — a LAN deployment on plain
`http://` cannot use it. The writer panel says which of the two you are hitting
rather than a bare "unavailable". QR remains the universal path.

---

## Room Tags and Badge Check-In

### Room NFC tags

`NfcTagTarget.ROOM_CHECK_IN` writes `/locations/<id>/check-in?code=<room key>`,
with keys from `GET /locations/check-in-tag-keys`
(`locations.manage_nfc_tags`). The landing
page (`RoomCheckInPage`) asks the org-scoped `GET /locations/{id}/display` what
is in its check-in window:

| Events in the window | Result                                             |
| -------------------- | -------------------------------------------------- |
| One                  | Forwards to its `/events/:id/check-in`, code kept  |
| Several              | Asks "Which event are you here for?"               |
| None                 | Says "Nothing to check in to" with **Check again** |

Attendance is still the event's own self check-in.

**What a room offers** _(2026-12-18, #5427)_. The room landing page, the
public kiosk display and kiosk badge taps all ask
`LocationService.get_current_events_in_check_in_window`. Its SQL prefilter
used to drop every event whose scheduled or actual end had passed, so a
`window` event left the kiosk while its after-end minutes were still open.
It now keeps those, and the exact `_get_check_in_window` check still decides.
An event whose attendance is finalized (`attendance_is_finalized`) is left
out.

Room cards on **Check-In QR
Codes** (Locations) offer **Write NFC tag** with the room link; the kiosk
display code is never written to a tag. The endpoint redacts
`event_description`, matching its public sibling.

### Who writes tags

| Permission                  | Seeded on                                                                          |
| --------------------------- | ---------------------------------------------------------------------------------- |
| `apparatus.manage_nfc_tags` | President, Vice President, Chief, Deputy Chief, Assistant Chief, Apparatus Officer |
| `locations.manage_nfc_tags` | The same leadership and the Facilities Manager                                     |
| `members.manage_id_cards`   | Includes the Membership Coordinator and Assistant Membership Coordinator           |

Both tag grants gate only the app's writer — writing never reaches the server
and a tag carries no secret.

### Kiosk badge check-in

A room kiosk can accept member ID-card taps.

- **Switch:** `locations.nfc_badge_check_in_enabled`, off by default for every
  room, switched per room with `PUT /locations/{id}/badge-check-in`
  (`locations.manage_nfc_tags`, audited). It is refused while the NFC ID Cards
  integration is off, and it is not a field on the general location form.
- **Tap:** `POST /api/public/v1/display/{code}/badge-tap` re-checks both
  switches on every tap. The room decides the event: exactly one in its
  window; an overlap is refused unless the member is checked in to exactly one
  of them (i.e. a check-out). The tap goes through `NfcTagService.check_in`
  with the station's bounce guard.
- **Response** carries a first name and last initial only.
- **Limits:** 60 taps a minute per IP and per room. Every tap that moves
  attendance is audited (`nfc_kiosk_badge_tap`).
- **Error code** **LB-EVT-005** — the room does not have badge check-in.
- The accepted risk — a copied card works unattended — is recorded in
  `docs/KNOWN_LIMITATIONS.md`.

---

## Guest Check-In

An event can opt in to a **second, guest-specific** QR code on the room
display, so a visitor at a volunteer interest night or open house can sign in
without an account. The member QR code (`/events/{id}/check-in`) is behind
authentication, so the two stay separate rather than one code serving both:
the member flow is untouched, including **check-out**, which is meaningless for
a walk-in.

### Turning it on

Both switches are in **Check-In Settings** on the event form, and both default
to off (except on new recruitment events — see
[Recruitment Events](#recruitment-events-and-prospect-provenance)).

| Setting (form label)                           | Field                             | Effect                                                                        |
| ---------------------------------------------- | --------------------------------- | ----------------------------------------------------------------------------- |
| Allow guest (non-member) sign-in               | `allow_guest_check_in`            | Shows the guest QR code on the room display and opens the public sign-in page |
| Add guests to the prospective members pipeline | `guest_check_in_creates_prospect` | Signs guests in by email instead, and only active applicants (see below)      |

> **Off by default is deliberate.** Turning the first one on exposes an
> **unauthenticated write path**. It belongs on outreach events and should stay
> off for business meetings and training sessions, whose attendance drives
> records that only apply to members.

Guest sign-in stays editable on a finalized event.

### What the guest sees

<!-- video: 04-chief-21-guest-qr.mp4 -->
<!-- /video -->

`/display/:code/events/:eventId/guest` — a public sign-in page, outside the app
shell. At an event **without** the pipeline switch it is a form that asks for first and last name (required) and, optionally, email, phone,
the organization they are with, and why they came. Nothing more: a walk-in should
be asked for the minimum needed to follow up, not for a membership application.
The real application form is what the follow-up email links to.

At an event **with** the pipeline switch the page is email-first
_(2026-10-25)_. The guest enters an email; an **active** applicant is shown their
first name and last initial ("Is this you, Jane S.?") and confirms; anyone else
— a member account, a withdrawn, rejected or on-hold applicant, or an unknown
address — is asked to see a member of staff. _(2026-11-08)_ A member account
used to be told to scan the member QR code, which let anyone holding the public
link test which addresses belong to members; the audit row still records the
true outcome. **The kiosk opens no new applicants at these events**, and the typed
`guest-check-in` endpoint refuses them with `LB-EVT-006`, so hiding the form is
not the only thing stopping it. The confirm call carries a ten-minute signed
token bound to the applicant, event, room and department; the browser never
names the applicant.

The page is addressed through the **room's display code** so the backend can
resolve the department without a session, and it uses bare `fetch` rather than
the shared axios instance — that instance's 401 interceptor would redirect the
very visitors the page exists for. The backing endpoints are
`GET /api/public/v1/display/{code}/events/{event_id}/guest`,
`POST …/guest-check-in` (typed form), and `POST …/guest-lookup` with
`POST …/guest-confirm` (email-first) — see
`docs/PUBLIC_API_DOCUMENTATION.md` §8.

### What gets written

<!-- video: 8eo-signing-in-a-walk-in-vertical.mp4 -->

> **Short:** [Sign In a Walk-In Yourself](https://www.youtube.com/shorts/EGI6Pl2jabs)

<!-- /video -->

| Record                     | When                                                                                                                          |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `event_external_attendees` | Always. `source = 'kiosk_qr'`, distinguishing a self-recorded sign-in from one a staff member typed in                        |
| `prospective_members`      | Not by the kiosk: an email-first sign-in finds an existing active applicant. Opened when **staff** check in a walk-in (below) |
| `prospect_event_links`     | Links the confirmed applicant to the event                                                                                    |

`event_external_attendees.prospect_id` ties the two together with
`ON DELETE SET NULL`, so purging a prospect never destroys the record of who was
in the room — that is the event's history, not the prospect's.

Guests who signed in are listed on the event detail page's **Staffing &
outreach** tab in a **Guests** card
(managers only — `GET /events/{id}/external-attendees` returns contact
details). They are not counted in member attendance.

**Staff entry** _(2026-10-25)_. The card's **Add guest** posts
`POST /events/{id}/external-attendees` and then
`PATCH …/external-attendees/{attendee_id}/check-in`; a row entered earlier gets
a **Sign in** button for the second call alone. The check-in links an existing
active applicant with that email, as it always has. At an event with
`guest_check_in_creates_prospect`, it now also **opens** an application for a
walk-in who is not one — the visitor the email-first kiosk sent to staff —
following the kiosk's lookup: a member account is left alone, and nothing is
opened without an email or without a first and last name (split on the last
space of `name`). The new prospect carries `metadata.source = 'staff_entry'`,
its event link the note "Checked in at {title} by staff", and a phone longer than
the applicant record's 20 characters is left off rather than cut. The check-in
response's `prospect_id` names the applicant linked or opened. The attendance
is committed first; a pipeline failure is logged and rolled back without
costing the guest their sign-in, and checking the same guest in again opens
nothing new.

### How it is protected

- The department is resolved from the **display code**, never from the request,
  and the event must actually be held in that room.
- **Per-IP rate limiting** and a **per-event daily ceiling**
  (`GUEST_CHECK_IN_DAILY_LIMIT`, default 300; `0` disables it). Per-IP limiting
  alone cannot stop a distributed flood, and each sign-in writes attendance — a
  more expensive side effect than a page view.
- The email lookup has its own **per-IP limit** and **per-event daily ceiling**,
  works only while the check-in window is open, and is **audited** on every
  call (outcome and applicant id, never the email), because it is the endpoint
  someone holding a room's link would script to learn who is applying.
- **The per-IP limits lock out, on every worker** _(2026-12-06, #5009)_.
  Guest sign-in and the email lookup allow 10 a minute per IP, then refuse
  that IP for 10 minutes (`429`, "Too many sign-in attempts. Please try again
  in a few minutes."); ID-card taps allow 60 a minute per IP and per room,
  then 5 minutes. The lockout is now held in Redis beside the window, so it
  applies across workers and restarts, and retrying during it does not extend
  it. Before, the lockout existed only in the per-process fallback used when
  Redis is down; with Redis healthy, a caller pacing at the limit was never
  locked out. A crowd on one venue wi-fi shares one IP, so eleven sign-ins in
  a minute from it lock that network out for 10 minutes.
- A **honeypot field** that a real browser leaves empty. A populated honeypot is
  answered with a plausible success and nothing is written, so a bot gets no
  signal to adapt to.

### Edge cases

| Situation                                                | Behavior                                                                                                                                                                                                                                                                                               |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Guest arrives before the check-in window opens           | Refused. Guests get the organizer's window **minus the early-arrival grace** members get — a member checking in early is identifiable and correctable, an anonymous early write is neither                                                                                                             |
| Guest taps the QR code twice                             | Matched on email where one was given, on name where it was not; returns `already_checked_in` rather than a second row                                                                                                                                                                                  |
| Two guests with the same name and no email               | They collapse into one row. The weaker fallback is deliberate — a duplicate on every double-tap is the far more common problem at a kiosk                                                                                                                                                              |
| Staff pre-registered the guest                           | The sign-in fills blanks only; anything staff deliberately typed is kept                                                                                                                                                                                                                               |
| Applicant confirms twice                                 | The second confirm answers `already_checked_in` ("You're already checked in, Jane S.") and changes nothing                                                                                                                                                                                             |
| Applicant withdrawn between "Continue" and "Yes"         | The confirm is refused; the applicant is re-read, not trusted from the lookup                                                                                                                                                                                                                          |
| The link to the applicant cannot be written              | Logged and swallowed. The attendance is still recorded and the guest still sees a confirmation — the sign-in is the thing they came to do                                                                                                                                                              |
| The prospect is later purged                             | The attendance row survives with `prospect_id` set to NULL                                                                                                                                                                                                                                             |
| The applicant's pipeline has an "attend a meeting" stage | The sign-in counts for a meeting stage the applicant is on **at that event**, but not for a later stage — that needs a second meeting. A check-in advances nobody by itself: the stage moves when the event's attendance is **finalized**, or 7 days after it ends (`PIPELINE_ATTENDANCE_SETTLE_DAYS`) |

---

## Recruitment Events and Prospect Provenance

### The `recruitment` event type

Open houses and recruitment nights have an event type of their own, so a
membership-pipeline stage can point at "the next recruitment event" without
also matching every fire-safety demo on the calendar.

**Choosing Recruitment on a new event switches guest sign-in on** — both
`allow_guest_check_in` and `guest_check_in_creates_prospect`. A recruitment
event whose attendees never reach the pipeline has not recruited anybody, and
that pair of switches is the difference between a sign-in sheet and a list of
prospects.

The default is applied carefully rather than bluntly:

- **Create only.** Changing an existing event's type to Recruitment does not
  flip its switches — an event that has been running with guest sign-in off
  keeps that setting. Templates prefill the form the way an edit does, so a
  template does not trigger the automatic switch either: the event opens with
  the two guest sign-in switches the template was saved with.
- **It yields to you.** Once you touch either switch yourself, the automatic
  default stops applying for the rest of that form session.
- **It reverts cleanly.** If you pick Recruitment and then change to another
  type, switches that were set _automatically_ are turned back off; switches
  you set _yourself_ are left alone.

A recruitment event whose guest sign-in is off shows a banner on the form
explaining that applicants record their attendance by signing in as guests, with a
button to turn it on. That banner is the backstop for the create-only rule —
the usual failure is an outreach night whose attendees are recorded as
external attendees and never become leads.

Events filed under `public_education` or `other` are not reclassified
automatically; re-typing them is a manual choice. Past recruitment events are
grouped with `other` on the Past Events tab.

### Seeing who an event brought in

The event page's **Staffing & outreach** tab shows the applicants that came
from it (**Prospective Members** card), and
the membership pipeline board can be filtered by the event applicants came
from — so "did the October open house actually produce members?" is a
question the product can answer.

### Why `recruitment` is last in the type list

It sits **after** `other`, rather than beside the other outward-facing types
where it would read better in the dropdown. MySQL stores an `ENUM` as the
member's **ordinal**, not its name. Inserting a value mid-list renumbers
everything after it, so every stored event would silently change type — a row
holding ordinal 6 (`ceremony`) would come back as whatever sits sixth.
Appending leaves every existing ordinal untouched. Do not "tidy" the enum
order.

---

## Attendance Finalization and the Lock

<!-- video: 07-secretary-04-events.mp4 -->
<!-- /video -->

<!-- video: 19-events-11-close-out.mp4 -->
<!-- /video -->

### Finalizing

<!-- video: 8bd-finalize-drill-vertical.mp4 -->

> **Short:** [Did the Drill Count? Finalize It](https://www.youtube.com/shorts/MHtOLmA_hNs)

<!-- /video -->

`POST /events/{id}/finalize-attendance` (`finalize_event_attendance()`)
closes the event's attendance:

- calculates duration for checked-in members who did not check out (the normal
  case when `require_checkout` is off), using `actual_end_time` with fallback
  to `end_datetime`;
- credits hours to everyone checked in, including approved attendance
  requests and manager overrides;
- writes or updates the linked training record and credits training progress;
- credits admin hours through the event's hour mappings;
- stamps `attendance_finalized_at` / `attendance_finalized_by`.

Recording the actual end time (Record Times, End Event) triggers duration
finalization automatically.

**Reopening** (`POST /events/{id}/reopen-attendance`) requires
`events.reopen_attendance`, or `training.manage` on a Training event.
Re-finalizing after a correction restates the
credit: `apply_requirement_credit` takes a `restate` flag, and the enrollment
lookups include `COMPLETED` enrollments, so certification and phase totals move
with the corrected hours.

**Concurrency.** Every attendance writer takes `SELECT ... FOR UPDATE` on the
event row, and finalize commits the close in the same transaction, so a
check-in arriving mid-finalize blocks and then finds the event closed. The bulk
series paths (`update_future_events`, `cancel_series`, `delete_event_series`)
hold the rows they check. _(2026-12-15, #5306, EV2-89)_ `cancel_series` and
`delete_event_series` now remove the admin-hours entries an occurrence's
attendance credited (`_revoke_series_attendance_credit`,
`AdminHoursService.delete_event_attendance_entries_for_events`, entry method
`event_attendance` only, so a hand-edited entry stays), as the single-event
cancel and delete already did; before, they voided training credit only.

### Refusals are a 409 with a sentence

Services refuse a write on finalized attendance with
`attendance_locked_error()` — a sentence behind the internal
`ATTENDANCE_LOCKED::` prefix. One mapping turns it into an HTTP 409 carrying the
sentence on every route that can hit it: `attendance_lock_reason()` in
`event_service.py` and `attendance_lock_http_error()` in
`app/api/attendance_lock.py`, applied to the raw error **before**
`safe_error_detail` sanitizing (whose 300-character cap would otherwise replace
a long refusal). Routes covered include event update, delete, cancel,
update-future, delete series, cancel series, bulk add, the legacy
`POST /training/sessions/{id}/finalize`, the cohort shift/cancel/reschedule
routes and the event-request schedule and postpone moves.

### A late tap-out is credited to the end _(2026-12-15, #5290)_

`EventService.counted_check_out` caps a member's own check-out at the event's
effective end (`actual_end_time`, else `end_datetime`). Finalizing re-settles
every tapped row without an override (`tapped_minutes`) against the end it
finalizes with, so an end moved later or earlier after the tap is honoured; a
manager's override stands. A correction to one time stores no minutes and is
measured from it and the other credited time (`override_span`).
`measured_minutes` backs the RSVP's `credited_duration_minutes`, which the
roster's **Duration** shows, and the override dialog pre-fills the credited
times and sends only a box the manager changed. The outreach sign-up mirror
(`outreach_sheet_credit.py`) applies the same cap.

### Editing a finalized event

<!-- video: 8bu-finalized-typo-vertical.mp4 -->

> **Short:** [Fix a Typo on a Finalized Event](https://www.youtube.com/shorts/acc42kmu98o)

<!-- /video -->

Finalizing locks the fields credited hours were calculated from:
`start_datetime`, `end_datetime`, `event_type`, `custom_category` and the
check-in rules (`check_in_window_type`, `check_in_minutes_before`,
`check_in_minutes_after`, `require_checkout`). The lock refuses a **changed
value**, not a save that merely carries one, so a finalized event can still be
saved to fix its title or description.

- `update_event` compares each locked field with the stored value (a datetime by
  instant, an enum against its string value, a NULL check-in rule against the
  default the check-in window applies). The refusal names only the fields that
  would change; unchanged ones are not rewritten.
- **Edit form.** On a finalized event a notice reads "Attendance for this event
  is finalized", says what is locked, why, and how to unlock it (someone who can
  reopen attendance reopens it from the event page). The type and category
  selects, the schedule and the check-in rules are disabled (guest sign-in
  stays editable), and the page leaves the locked fields out of the save.
  `ATTENDANCE_LOCKED_EVENT_FIELDS` in `frontend/src/utils/eventAttendanceLock.ts`
  mirrors the backend set, and `backend/tests/test_attendance_locked_fields_parity.py`
  fails when they disagree.
- **This and all future events.** Each finalized later occurrence is checked
  against its own values, since the series loop writes the edited occurrence's
  values onto every later one; a time change moves every occurrence, so it
  counts as a change. A save that would change a finalized occurrence is
  refused with the count ("(2 of 3 finalized occurrences would change)"); the
  cancel and delete refusals do not count, since every finalized occurrence
  blocks those. From an open occurrence, a description-only edit goes through
  unless a finalized later occurrence differs in type, category or check-in
  rules. The check runs on what was sent.
- `custom_fields` keeps each row's **own** lifecycle markers
  (`attendance_finalized`, `reminders_sent`, `validation_notification_sent`,
  `series_end_reminder_sent`) on both save paths, and copies (duplicate,
  series generation) strip them.

### Edit Times

**Edit Times** (`PATCH /events/{id}/rsvps/{user_id}/override`) writes a manager
override (`override_check_in_at`, `override_check_out_at`,
`override_duration_minutes`). The dialog pre-fills the **credited** check-in
(`credited_check_in_at` on `GET /events/{id}/rsvps`): a self check-in before the
start is credited from the start, but a manager's override is taken verbatim,
so pre-filling the raw tap would turn an early tap into credited minutes.

**Order check against the tap** _(2026-12-20)_. `override_rsvp_attendance`
used to compare the times only when both overrides were present, so a
check-out override at or before a tapped check-in was stored and credited as
zero minutes, and clearing the check-in override beneath a stored check-out
could reach the same state. When a request sets the check-out or clears the
check-in and a check-out override would stand with no check-in override, the
check-out is now compared with `_credited_tap_check_in_time` (the tap clamped
forward to the event's start — the crediting rule, split out of
`_credited_check_in_time`) and refused with 400 "Check-out must be after
check-in" before anything is written.

**Times that do not match the event** _(2026-12-22, EV2-98)_. Times off the
event's day in the department's timezone, or longer than the event ran, answer
409 with `{"warning_type": "correction_outside_event", "message": "…"}`. Repeat
with `confirm_outside_event: true` to save. Approving an attendance request
follows the same rule (`services/attendance_correction.py`).

---

## Attendance Requests ("I was there")

<!-- video: 8gu-i-was-there-vertical.mp4 -->
<!-- /video -->

<!-- video: 19-events-12-i-was-there.mp4 -->
<!-- /video -->

A member with no check-in can ask to be marked present after the event. Stored
in `event_attendance_petitions`, unique on `(event_id, user_id)` — one request
per member per event, a double tap included. Responses are excluded from the
client API cache (`/attendance-petitions` in `UNCACHEABLE_SUBSTRINGS`).

- **Eligibility is the server's** (`GET /events/{id}/attendance-petitions/mine`
  returns `can_request` and `unavailable_reason`):
  - the event is not a draft and not cancelled;
  - the check-in window (`_get_check_in_window`) has closed — while self
    check-in still works the answer is "Check in instead";
  - it is within `PETITION_WINDOW_DAYS = 30` of the event's effective end;
  - the member is not already present (`checked_in` or an
    `override_check_in_at`).

  Requested times cannot be in the future.

- **Approval writes the same manager override Edit Times writes** onto the
  RSVP, so crediting stays on one path — finalize credits it. Approval is
  therefore refused while attendance is finalized
  (`attendance_locked_error`); declining is not. Nobody decides their own
  request.
- **Who decides:** the organizer, the alternate, or an `events.manage` holder —
  see [Organizer, Alternate and Transfer](#organizer-alternate-and-transfer)
  for routing.
- **Notices:** the request goes to reviewers in-app and by email
  (`EmailKind.EVENT_DUTIES`); the decision goes to the member
  (`EVENT_REMINDERS`).
- **Withdrawing:** `DELETE /events/{id}/attendance-petitions/mine` removes the
  member's own request while it is pending — **Withdraw request** on the
  waiting notice, behind a confirmation. The reviewers' prompts are archived
  and the audit log keeps the record. A decided request cannot be withdrawn.
- **Withdrawal limit:** at most `MAX_PETITION_WITHDRAWALS = 2` per member per
  event, so a request cannot be cycled to re-notify the organizer; the third
  request is final and **Withdraw request** is not offered (`can_withdraw` on
  `GET …/mine`; the API answers 400). A withdrawn request is kept with status
  `withdrawn` and a `withdrawal_count`, and asking again reuses that row.
  Reviewers never see withdrawn rows.
- **Resend count for reviewers:** petition responses carry `withdrawal_count`,
  and the event card and the Attendance Requests page show "Withdrawn and sent
  again once / twice" on a resent request, so an organizer notified more than
  once can see why.
- **Finalized-event hint:** when the event's attendance is already finalized as
  the request arrives, the reviewers' in-app prompt and email say approving
  needs attendance reopened first, and that declining works either way, instead
  of the plain "Review the request" line.
- **Across events:** `/events/attendance-requests` lists every pending request
  routed to the viewer — on events they organize or are alternate for, and any
  a fallback step sent them — oldest first, with
  **Approve** / **Decline** in place (the same dialogs as the event card,
  `AttendancePetitionDecisionDialogs.tsx`). `events.manage` holders get **All
  events**. The Events page shows "N attendance requests are waiting for you"
  when there are any. Backed by
  `GET /events/attendance-petitions/pending?scope=mine|all`; the viewer's own
  requests are never listed.

Statuses: `pending`, `approved`, `rejected`, `withdrawn`.

---

## Organizer, Alternate and Transfer

<!-- video: 19-events-07-organizers.mp4 -->
<!-- /video -->

`events.organizer_id` and `events.alternate_organizer_id` name who is
responsible for an event (the organizer defaults to the creator).
`event_organizer_service.py` owns routing and handover.

- **Routing for attendance requests:** organizer + alternate; failing both
  (left, or the only one set is the requester), the position chosen per event
  type in `org.settings.events.attendance_request_fallback_positions`
  (**Event settings → Attendance → Attendance requests**, default
  "Secretary"; options from `GET /events/settings/position-options`), then the
  `secretary` position, then every `events.manage` holder — never nobody.
- **Decision rights:** organizer, alternate, `events.manage`, or whoever the
  request is currently routed to — a fallback position holder without
  `events.manage` may decide the request they were sent
  (`EventOrganizerService.may_decide_attendance_request`, which reuses the
  routing above). The creator does not decide once the event is handed over.
  The page shows the requests card on the server's
  `can_review_attendance_requests` rather than comparing ids.
- **Attendance:** the organizer pair also run their own event's attendance —
  see [Manager tools on the detail page](#manager-tools-on-the-detail-page).
- **`POST /events/{id}/transfer`**, scope `this` or `future` (upcoming
  occurrences plus the series parent; past occurrences keep their organizer).
  Open requests are re-addressed, the new and relieved members are told, and
  the change is audit-logged. The series-end reminder and the post-event
  "validate attendance" prompt (`post_event_validation`) go to the organizer
  pair, or to the creator when neither can be reached.
- **UI:** Organizer / Alternate pickers on Create Event (`Me (default)`), an
  **Organized by** row with **Transfer event** on the detail page, and the
  **Transfer Event** dialog (**Apply to**: this and all future events in the
  series / this event only).

---

## Reminders and Notifications

<!-- video: 04-chief-09-reminders.mp4 -->
<!-- /video -->

### Reminders

<!-- video: 19-events-03-reminders.mp4 -->
<!-- /video -->

Event and template forms persist the reminder schedule (`reminder_schedule`,
multi-tier, e.g. 24 hours and 1 hour before) and the audience
(`reminder_target`) separately:

| `reminder_target` | Audience                                                                                                                                                                                                           |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `going`           | Active members who RSVP'd Going or Maybe                                                                                                                                                                           |
| `all`             | All active members in the organization, less those who answered Not Going (2026-12-22) and those on leave for a training session or business meeting who have not answered Going or Maybe (2026-12-01, 2026-12-02) |
| `none`            | No reminders                                                                                                                                                                                                       |

Optional events default to `going`; mandatory events default to `all` until an
organizer makes an explicit choice. Email follows each recipient's
notification preference. _(2026-11-27)_ The `going` audience holds current
members of the department only (a member who left keeps their RSVP and was
still being reminded), and a run in which several intervals fall due sends
one reminder, with every due interval marked sent.

### Event notification panel

`EventNotificationPanel` on the detail page's **Messages** tab sends targeted notifications
(`POST /events/{id}/notify`), delivered in-app (the notification bell) and by
email. _(2026-12-01, #4845)_ A draft is refused with 400 "This event has not
been published yet." (the panel is still shown on one), as is **Email the
Membership** on a draft's volunteer sheet.

| Notification types                                                               | Audiences                                                                                        |
| -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `announcement`, `reminder`, `follow_up`, `missed_event`, `check_in_confirmation` | `all`, `going` (RSVP'd yes), `not_responded`, `checked_in`, `not_checked_in` (RSVP'd but absent) |

Which member email switch governs the email (`NOTIFICATION_EMAIL_KINDS` in
`event_service.py`): an `announcement` is a department message and is always
sent; `reminder`, `missed_event` and `check_in_confirmation` follow **Event
reminders**; `follow_up` follows **Event changes and cancellations**. All the
recipients' emails go out in one send.

_(2026-12-16, #5319, EV2-92)_ `send_event_notification` narrows two kinds by
what is true of each member, whatever audience was picked: `missed_event`
skips anyone checked in and is refused (400 "A missed event notice can be
sent once the event has ended.") before `effective_end`;
`check_in_confirmation` goes only to members who checked in. A send that
would reach nobody is refused with 400 "Nobody in that audience would
receive this notice." instead of reporting 0 sent. The panel now stays on
the **Messages** tab after attendance is finalized, offering only
`follow_up`, `missed_event` and `check_in_confirmation`
(`eventNotificationTypes.ts`; a kind picked before that is sent as
`follow_up`). It is still hidden on a cancelled event.

Cancelling an event offers "Notify members who RSVP'd Going or Maybe". With it
ticked, those members get a bell entry linking to the event and the **Event
Cancelled** email template (`event_cancellation`). _(2026-12-15, #5305)_
Waitlisted members are told too (`members_to_tell_of_a_change`), for a
cancellation and a postponement, though the dialogs' labels still name Going
and Maybe only. Changing an event's title, start or end time, or location
tells the same members (Going, Maybe and, since 2026-12-16 #5320, waitlisted)
in the bell and by an "Event Updated" email showing the new time and place.
_(2026-12-16, #5320, EV2-93)_ `location_id` is watched as well as the typed
`location` (`CHANGES_MEMBERS_ARE_TOLD_OF` in `endpoints/events.py`), so a
move made with the location picker is a change; the changed fields are named
in a fixed order ("title, start time, end time, location"), and no notice is
sent while the event is a draft. A series edit (`update-future`) sends
one bell entry and one email per member, naming the dates they answered for
_(2026-12-22, EV2-94)_.
Cancellation, postponement and change notices reach current members only
(active or probationary, `EventService.current_member_ids`, 2026-11-30); a
member who has left gets neither the bell entry nor the email. Both
emails follow the member's **Event changes and cancellations** switch
(`event_changes`, on by default), which a department can make required. A
failed email never undoes the cancellation or the edit.

### Dashboard feed

Event notices appear in the dashboard's **My Updates** feed — one list of
unread notifications and department messages. Opening a row marks it read, and
**Older Items** opens the full inbox. Only holders of `notifications.manage` or
`settings.manage` can clear a persistent department message
(`department_messages.is_persistent`), and clearing it removes it for everyone.
The Notifications page filters by channel (email, in-app, SMS).

### Email delivery

Event emails carry Message-ID headers, inline CSS, batch rate limiting and SMTP
connection reuse; hosted image URLs replace base64 logos so Gmail does not clip
large messages.

---

## Training and Admin Hours Integration

<!-- video: 8fk-moving-an-excused-event-vertical.mp4 -->

> **Short:** [Excused, Then the Drill Moved](https://www.youtube.com/shorts/YqzCFZ_Yqrc)

<!-- /video -->

<!-- video: 19-events-13-hours.mp4 -->
<!-- /video -->

- **Excuse requests when the start moves** _(2026-11-13)_ — moving a
  session's or meeting's start (an edit, "this and future events", or
  **Postpone**) sends each pending or approved request to be excused back to
  its member to **Confirm** or **Withdraw**
  (`reconfirm_for_rescheduled_events` in `attendance_waiver_service.py`);
  until then nobody can decide it. A denied one is voided. An approval or
  denial is kept only when the event had already started or the new start is
  the same local day, and **Postpone** never keeps one. See
  [Moving an event that members asked to be excused from](https://github.com/thegspiro/the-logbook/blob/main/docs/training/04-events-meetings.md#moving-an-event-that-members-asked-to-be-excused-from-2026-11-13).
- **Training sessions** — a Training event carries a linked training session;
  finalizing attendance writes the training records. Since 2026-11-11 the
  training-event form sends the session as `training_details` on `POST /events`
  and `/events/recurring` (`TrainingSessionAttach`, course optional) and on
  `PATCH /events/{id}` and `/update-future` (`TrainingSessionDetailsUpdate`,
  three-state: left out is untouched, `null` clears), so every Training event it
  creates has a session. The event page's `TrainingSessionLinkageCard` is a
  read-only summary with **Edit training details** (`events.manage`) linking to
  `/events/:id/edit?step=training`. A duplicate copies the session and its
  links, not its finalized state. Course cohorts generate events in the other
  direction — see [Module-Training](Module-Training#multi-class-courses--cohorts).
  _(2026-11-21, #4478)_ Hours that follow the event's length (no course, no
  typed hours) are re-set whenever the event's time moves — `update_event`,
  `update_future_events` and `postpone_event` call
  `TrainingSessionService.follow_event_length` unless the same save sets the
  hours. A session awaiting sign-off approval is not counted as held by the
  attendance graders until the approval is decided (`load_held_sessions`). A
  linked requirement no longer active counts the session against no one; the
  card says so and the waiver card shows the `not_counted` / `exempt` refusal
  rather than nothing (#4366).
- **Admin hours** — `event_hour_mappings` map an event type or custom category
  to an admin hours category with a percentage split (e.g. 70% Training, 30%
  Professional Development). Configured in **Event settings → Hour Tracking**.
  _(2026-12-16, #5381)_ An event whose custom category has a mapping is
  credited by that mapping in place of its event type's; otherwise its event
  type's mapping applies (`AdminHoursService.get_mappings_for_event`; the
  card's estimate, `EventService._resolve_credited_hours`, uses the same
  order). A second mapping from one source to the same category is refused
  ("This source already maps to that category. Change the existing mapping's
  percentage instead."), inactive rows included, since the unique constraint
  cannot catch it with one source column always NULL. A mapping on a custom
  category since removed from the settings is listed as "… (removed
  category)" so it can be deleted.
  Attendance on an event with no mapping is not credited to admin hours.

---

## Event Templates

<!-- video: 04-chief-12-templates.mp4 -->
<!-- /video -->

<!-- video: 19-events-04-repeat.mp4 -->
<!-- /video -->

<!-- video: 20-outreach-07-open-house.mp4 -->
<!-- /video -->

`/events/templates` (`EventTemplatesPage`) lists templates with a create/edit
modal (`EventTemplateForm`), active toggle and delete confirmation.

- A template's default start is the next hour on the department's clock;
  moving the start carries the end with it.
- A template edit sends cleared optional fields as `null`, so a cleared field
  is actually cleared.
- **Delete** deactivates the template (`is_active = false`) rather than
  removing the row. The template picker shows only active templates.
- Templates carry the event defaults: type, title, description, location,
  duration, RSVP, capacity, guests, attendee visibility, check-in rules
  (including **Minutes After End**), reminders and custom fields. Since
  2026-12-24 they also carry `custom_category`, `mandatory_membership_types`,
  `allowed_rsvp_statuses`, `allow_guest_check_in` and
  `guest_check_in_creates_prospect` (migration `7b1f4c9e2a60`; existing
  templates make the same events as before). Member types are stored only while
  the template is mandatory, and the pipeline follow-up only while guests can
  sign in (`EventService._settle_template_event_settings`). **Save as Template**
  names what is still left out: the date, the RSVP deadline, the organizers,
  members invited or left out by name, and attached files.
- **A Training template also carries the session's training details**
  _(owner decision 2026-11-20)_ in `event_templates.training_details`: the
  course (library, one-off name and code, or none), training type, credit
  hours and their source, lead instructor, and certification settings, and
  since 2026-11-23 the category, program and phase, requirement link, Counts
  toward attendance and the completion settings. The editor's **Training Details** section (TrainingInfoStep's
  `template` variant) edits them; **Save as Template** on a Training event
  saves its session's. Applying one checks the course and instructor against
  the Course Library and member list (`reconcileTemplateTraining`): a course
  no longer listed falls back to No course yet, an instructor no longer a
  member is cleared, and a category, program, phase or requirement no longer
  active is dropped (`reconcileTemplateLinks`, against
  `useTrainingLinkageData`'s lists), each with a note on Training Info.
- **A template carries a restricted or online meeting** _(2026-12-22, #5537)_:
  `is_restricted`, `audience_position_ids`, `attendance_mode` and
  `virtual_meeting_url` on `event_templates` (migration `4e54a410f5a1`; existing
  templates stay open and in person), and since 2026-12-24
  `minutes_publish_target`. Positions only: members added or left out
  belong to one date. `EventService._settle_template_audience` holds a template
  to the event rules: positions in the department, no signup sheet when
  restricted, no room when virtual, no link when in person. A deleted position is
  left out when the template is read. The department template export blanks the
  meeting link and the positions, so set both again after an import.
- **An outreach template carries the volunteer signup sheet** _(owner request
  2026-12-11)_ in `event_templates.staffing_roles`, the same
  `[{role, count, essential, required?}]` list an event keeps, checked against the
  department's outreach roles on every write and cleared when the template
  moves to a type that cannot open a sheet. `POST /events` takes
  `staffing_roles` for an outreach type and opens the sheet in the same
  request (`open_planned_staffing`); a draft keeps the roles and opens them on
  publish (the Publish action, or unticking **Save as Draft** on Edit Event),
  a duplicate copies them, and a recurring series opens none. `create_shift`
  commits before the event's link is saved, so `open_event_staffing` takes the
  event lock a second time and an opener that finds another sheet linked
  withdraws its own. A sheet
  that cannot be opened never fails the create or the publish: the roles stay
  on the event and `GET /events/{id}/staffing` returns them as `planned_roles`.
  **Save as Template** saves an outreach event's roles and every event's
  length (`default_duration_minutes`).
- **Starter templates** _(2026-12-11)_ — `GET /events/templates/starters`
  lists ready-made outreach templates (`event_template_starters.py`: Station
  Tour, School Fire Safety Visit, CPR / First Aid Class, Smoke Alarm Install
  Day, Open House, all Public Education) with their
  roles in the department's labels; `POST /events/templates/starters/{key}`
  copies one into the department's templates, leaving out roles it does not
  have. Both need `events.manage`. Nothing is seeded. A starter whose name an
  active template already has is refused with 409.
- **Volunteers needed** _(2026-12-11)_ — `EventListItem.volunteer_seats_open`
  counts open seats on a published, upcoming event's sheet while a member may
  still sign up (`open_volunteer_seats`, under the scheduling signup
  deadline `create_assignment` enforces); the list card shows it as a badge and links to
  `?tab=staffing`. `GET /event-requests/outreach-roles` also returns
  `staffable_event_types`, so the forms do not keep their own list of types.

---

## Apparatus Events

<!-- video: 20-outreach-08-engine.mp4 -->
<!-- /video -->

Outreach that puts an apparatus on the road with a named crew — a Santamobile
run, a parade, a touch-a-truck — but is **not a shift**. Under **Events
Administration → Community Outreach → Apparatus Events**
(`ApparatusEventsTab`, `apparatus_events.manage`).

- **Templates** name the apparatus, free-text seats (Driver, Navigator, Santa,
  Elf × 4), the Driver seat's **EVOC rule** (Enforce / Warn only / Don't
  check), whether members may self sign-up, and the **Admin Hours category**
  the crew's time goes to. **Duplicate** copies a template with per-seat
  counts, for a smaller or larger version. Lengths are entered in hours
  (stored in minutes) _(2026-11-23)_.
- **Essential seats** _(2026-11-23)_ — each seat (template, or one night in
  **Edit this night**) is **Essential** unless unticked; any seat may be
  optional, the Driver included. Essential seats are listed first; an open
  optional seat reads **Optional position**. The night list colours a night
  by its essential seats (green all filled, amber some, red none; a night with
  none falls back to how many seats are filled) and reads "Essential 2/3 · 3
  of 6 filled" when some seats are optional. Seats from before the upgrade
  are all essential.
- **Schedule nights** turns a template into one or many ordinary events, each
  with its own crew (`event_apparatus_plans` / `_units` / `_seats`). **More
  nights after the last one** with **Every day** or **Every week** adds
  nights copying the last one's start, hours and route. A night whose
  apparatus is on another apparatus night, or out of service, is flagged; the
  coordinator can schedule over it.
- **Crew card** on the event page's **Staffing & outreach** tab, laid out
  like the shift crew board: members
  **Sign myself up** on an open seat or **Give up my spot**
  (`apparatus_events.signup`), which also sets their RSVP; coordinators
  **Assign someone**, **Change…**, **Clear**, **Edit this night** (this night
  only) and **Remove crew** (while no seat is filled). Other nights in the
  run are chips coloured by how full each is. The Driver seat uses the same
  EVOC rule and driver exceptions as shift driver assignment.
- **Hours**: check in as usual, then **Finalize Attendance**. A night's
  category **replaces** the event type's Admin Hours mapping — never both —
  for members **seated on the crew** only. Anyone else who checked in is
  credited by the event type's mapping, and a member removed from their seat
  falls back to it too. The hours estimate on the event card is worked out
  for the member viewing it (owner decision 2026-12-16, #5395).
- **Coordinator approves self sign-ups** (per template, copied to each night,
  changeable in Edit this night): **Sign myself up** becomes **Ask for this seat**
  and records an `apparatus_event_seat_requests` row while the seat stays
  open. Several members may ask for one seat; **Approve** seats one and
  declines the rest (`POST …/events/{id}/requests/{rid}/approve`, `/decline`
  with an optional note, `/withdraw` by the member). The organizer and
  alternate holding `apparatus_events.manage` are emailed each request
  (Event officer duties). The member is emailed the answer (Event changes).
  `apparatus_seat_request_lapse` (every 15 minutes) declines anything still
  waiting once a night starts or is cancelled. A request made after the night starts is
  refused (400, 2026-11-30). Editing or removing a night's crew re-reads its
  seats under the event lock, so a seat claimed meanwhile is not deleted.
  A night whose apparatus was archived later can still be edited.
  Since 2026-12-22 (AP2-22 to AP2-25):
  - A seated member's RSVP is a volunteer RSVP (`is_volunteer`), so crew take
    no attendee place. An attendee who joins the crew frees theirs, and the
    waitlist moves up.
  - A seat given up or cleared before the night is offered by email to the
    event's waitlisted members who may sign up (Event waitlist emails). They
    keep their place in line.
  - A member cannot take a seat on two nights at the same time. A coordinator
    assigning or approving gets 409 `seat_overlap` and can send it again with
    `override_overlap`.
  - The event page shows **You're on the crew: _seat_ on _unit_** in place of
    the RSVP button, and an answer other than Going is refused while the
    member holds the seat.
  - Members take and give up seats until the night starts. After that only a
    coordinator changes the crew.
- **Message crew** on the crew card (`POST /apparatus-events/events/{id}/crew-message`,
  `apparatus_events.manage`) emails and bells the members seated on that
  night only, as a required Department messages email, never a text. Each send
  is recorded in `apparatus_event_crew_messages` and the card shows the last
  (`sent_at` is kept to the microsecond, so two sends in one second still show
  the later one). Only current members are reached: one who has left is
  skipped even on a seat, and the board's `crew_recipients` counts the same
  set, so the button and the dialog show who it reaches. The board's
  `is_draft` hides the button on a draft night, as `is_cancelled` does on a
  cancelled one. Refused (400) on a
  cancelled or draft night or with nobody seated; a blank message or one past
  2,000 characters is 422 (`CrewMessageRequest`). Audited as
  `apparatus_event_crew_messaged`.
- **Email members** on the crew card emails chosen members about the run's
  open seats: one email listing every upcoming night a member can still take
  a seat on (`POST /apparatus-events/events/{id}/seat-call`). Each send is
  recorded in `apparatus_event_seat_calls` and the card shows the last one.
  This email and the seat-request emails link `/events/{id}?tab=staffing`
  (`app/utils/event_links.event_staffing_path`, 2026-12-05, #4945); they
  linked the bare event page, which opens on Overview.
- **Shift Scheduling** shows nights as read-only `Outreach · not a shift`
  chips; they never count toward shift staffing.
- **Public requests**: a scheduled request's page has **Apparatus Crew →
  Add apparatus crew**, below Volunteer Staffing (`POST /event-requests/{id}/apparatus-crew`, needs
  `events.manage` and `apparatus_events.manage`). The crew goes on the
  request's own calendar event, so a new date moves it and a cancellation
  stands it down. Volunteer signups stay available alongside it. Schedule and
  Postpone re-check the crew's apparatus at the new date and answer 409 with
  the conflicts until `acknowledge_conflicts` is sent; an accepted conflict
  is noted in the request's activity log. Re-scheduling a request postponed
  to a date TBD copies the cancelled night's crew onto the new calendar event
  (`ApparatusEventService.carry_over_plan`), every seat open, after the same
  conflict check; the activity log records `apparatus_crew_carried_over`.
  It needs `apparatus_events.manage` as well as `events.manage`; without it
  the crew stays on the cancelled night and the log records
  `apparatus_crew_not_carried_over`. Only a Schedule that creates a calendar
  entry carries the crew (the screen always does); nobody is emailed.

API under `/api/v1/apparatus-events/` (uncacheable — crew boards name
members).

**Choosing who an email goes to** (`member_audience`, shared by the open-seat
email and the request volunteer call): member classes, membership statuses
(with the department's own tiers) and positions. Any match within a group,
every group across them, an empty group does not narrow. Only current members
(`ACTIVE_ACCOUNT_STATUSES`) with an address, and the **Volunteer calls**
opt-out applies. `GET /member-audience/options` and `POST
/member-audience/preview` (a count) need `events.manage` or
`apparatus_events.manage`. Choices the first release made without a ruling are in
`docs/KNOWN_LIMITATIONS.md` → "Apparatus Events".

---

## Analytics

<!-- video: 04-chief-11-analytics.mp4 -->
<!-- /video -->

<!-- video: 8cw-outreach-reminders-vertical.mp4 -->

> **Short:** [Reminders Before and After an Outreach Event](https://www.youtube.com/shorts/4fPx6-p5nyI)

<!-- /video -->

<!-- video: 8dv-outreach-close-out-vertical.mp4 -->

> **Short:** [Write Up How an Outreach Event Went](https://www.youtube.com/shorts/x_rxyQpE_-w)

<!-- /video -->

- **`/events/analytics`** (`EventAnalyticsPage`, `analytics.view`) — summary
  cards (total events, RSVPs, check-ins, attendance rate, average check-in
  time), event type distribution chart, monthly trends chart and a top events
  table, with date range filtering (`GET /events/analytics/summary`).
  _(2026-12-22, EV2-86)_ The check-in rate pools every check-in over every Going
  answer across events that have ended (`pooled_check_in_rate`), and the average
  check-in time leaves out times an officer entered.
  _(2026-12-18, #5423)_ `start_date` / `end_date` are calendar dates, read as
  whole days in the department's reporting time zone with an exclusive
  next-midnight end, as the reports do; the page used to send UTC instants,
  which dropped an evening event on the last day. Drafts and cancelled events
  are excluded through `published_event_clause()`, shared with Event
  Attendance, Department Overview and the dashboard's event counts.
- **`/events/:id/analytics`** — per-event analytics dashboard.
- **QR Code Analytics** and **Outreach Impact** (formerly Community
  Engagement) tabs in the Events admin hub. Outreach Impact (`GET /dashboard/community-engagement?period=`,
  `events.manage`) reports events held, people reached — a guest headcount
  recorded on the event, else guest sign-ins, else the request's audience
  size, reported separately — member hours, requests completed in the period
  (dated by the request's activity log) and received in it, a monthly
  breakdown, a by-type breakdown in two groups (public request types and
  department event types) and recent events, against the same span of the
  previous period. `GET /dashboard/community-engagement/events?period=` returns
  every event in the period, for the export and for the printable summary at
  `/events/admin/community/print?period=` (`events.manage`), which the tab's
  **Print summary** opens. An outreach event's **Guest
  headcount** card (`PUT /events/{id}/guest-headcount`, `events.manage`) sets or
  clears `events.guest_headcount`. The daily `guest_headcount_reminders` task
  is the **close-out reminder**: it emails and notifies, once, the organizer
  and alternate (else the creator) who hold `events.manage`, and every
  Community Outreach Manager who does, about an outreach event that ended the
  configured number of days ago (one by default), within the last 14 days, and
  is still missing its headcount or **How it went**. It names whichever is
  missing. The email is the switchable **Outreach Close-out Reminder**
  template, under the member's **Event officer duties** preference; the
  event's `custom_fields.guest_headcount_reminder_sent` records that it was
  sent, and postponing clears it. _(2026-11-21; close-out and managers
  2026-12-13)_ The daily `outreach_unfilled_roles_reminders` task (07:50) tells
  the same people, once per event date, when an outreach event starting within
  the configured number of days (three by default) still has open seats in a
  role marked essential on its signup sheet. It lists them as "2 x Tour guide".
  The email is the switchable **Outreach Roles Still Open** template, and
  `custom_fields.outreach_unfilled_roles_reminder_sent` is cleared when the
  start moves. Both reminders are switched on and timed under **Events
  settings → Outreach Reminders** (`events.outreach_reminders`, 1–30 days). A
  completed request's **Event Request Status** email ends with a thank-you for
  having the department (`{{closing}}`) rather than "Thank you for your
  request." _(2026-12-13)_ Beside it, a **How it went**
  card (`PUT /events/{id}/outreach-closeout`, same rule) records the outcome
  and follow-ups, the apparatus that attended, the materials handed out and
  whether photos were taken with the host's consent. The tab totals
  **Materials handed out** for the period, and the CSV export gains
  **Materials handed out**, **Photos** and **Outcome** columns; the printed
  summary does not show them. _(2026-12-12, #5197)_ Photos recorded as taken
  without consent put an amber **Do not publish photos** badge
  (`NoPhotoConsentBadge`) in the event page header for everyone who can see
  the event, on the event's row in Outreach Impact and in the printed
  summary's event list; the CSV's **Photos** column reads "Without consent —
  do not publish". A warning only: nothing in the app publishes photos. _(2026-11-23)_ **Requester feedback**:
  `request_pipeline.feedback_form_id` names a published form from Forms, and
  `feedback_rating_field_id` the question averaged as the rating
  (`GET /events/settings/feedback-forms`, `POST .../starter`, `events.manage`).
  Once a request is Completed, `GET`/`POST /event-requests/status/{token}/feedback`
  serve that form and take one response per request (the status token is the
  credential; the Forms module's branching rules are enforced on submit; 409
  once sent), stored in `event_request_feedback` with the rating copied in.
  Officers read it at `GET /event-requests/{id}/feedback`, and the report adds
  `feedback_responses`, `average_rating` and `rating_scale_max`. _(2026-11-24)_
  Each response notifies the request's coordinator, else the default
  coordinator, else every current member holding `events.manage` (each must
  hold it): a bell (`outreach_feedback`) written in the submit's transaction,
  and after the commit the **Requester Feedback Received** email
  (`outreach_feedback_received`, "Event officer duties"), subject prefixed
  "Low rating: " at 3 or less out of 5. A failed email never fails the submit. _(2026-11-26)_
  A department's own request email template can carry the survey link:
  `{{feedback_link}}` (an invitation sentence) and `{{feedback_url}}` (the bare
  link), filled by `render_request_template` only while `feedback_link()`
  offers one and empty otherwise. The template's plain-text part is now filled
  with every placeholder too; it was sent with them unreplaced.
  The daily `outreach_feedback_reminders` task (10:10) emails a requester
  once, through the **Requester Feedback Reminder** template
  (`outreach_feedback_reminder`, public footer), three days after the
  request's move to Completed and within 14 days of it, while a form is set and
  no feedback has arrived; `event_requests.feedback_reminder_sent_at` is
  stamped after each send (send, then stamp). _(2026-11-29)_ The export's
  rows (`GET /dashboard/community-engagement/events`) carry `feedback_sent`
  and `feedback_rating`, read in one department-scoped query over the
  period's requests, and the CSV adds **Requester rating** and **Requester
  feedback** (a link to `/events/admin/requests/{id}` on the reader's own
  origin). _(2026-11-30)_ The report adds `feedback_by_type`
  (`label`, `responses`, `average_rating`): the period's responses grouped by
  the request's outreach type, under the department's label (an empty type is
  "Type not given"), most first, over the same responses as
  `current.feedback_responses`. Outreach Impact and the printed summary show it
  as **Requester feedback by type** once anyone has answered. _(2026-11-30)_ `GET /event-requests/feedback?period=` (the
  report's periods, `events.manage`) lists the department's responses, low
  ratings first (`low_rating`, the notice's bottom three-fifths rule) then
  newest, over the 500 most recently received (the cap is applied before the
  reordering); the Outreach Requests tab shows it under **Feedback**
  (`?view=feedback&period=`, **This year** when `period` is absent). Each reminder sent is logged as an
  `email_sent` activity row (`details.kind = "feedback_reminder"`), committed
  with its stamp.
  _(2026-11-30)_ A low rating can be marked as followed up:
  `event_request_feedback` gains `followed_up_at`, `followed_up_by` (`SET
NULL`) and `follow_up_note` (revision `88464fe57186`, additive).
  `PUT /event-requests/{id}/feedback/follow-up` (`{"note"}`, at most 2000
  characters) marks it, replacing an earlier mark, and `DELETE` clears it;
  both need `events.manage`, are org-scoped, lock the row, and log
  `feedback_followed_up` / `feedback_follow_up_cleared` in the request's
  activity (the note is in the activity row's text). `PUT` refuses a rating
  that is not low with 400; `DELETE` on an unmarked response changes and
  logs nothing. _(2026-12-10)_ `PATCH` changes the note alone, keeping
  `followed_up_at` and `followed_up_by` (owner decision). Its body is
  `FeedbackFollowUpNoteChange`, whose `note` is required: a body without it
  is a 422, not a removal (pitfall #1), and a null or blank note removes it.
  An unchanged note logs nothing, and an unmarked
  rating is refused with 400. It logs `feedback_follow_up_note_changed` with
  the editor as `performed_by`. The screen (`FeedbackFollowUpPanel`) offers
  it as **Edit note** (**Add a note** when there is none). The request's
  feedback and each list row carry `low_rating` and `follow_up`; the list
  orders open low ratings, then followed-up ones, then the rest.
  _(2026-12-09)_ That order is applied in the query, before the list's
  500-row limit, so an open low rating is never the one cut off.

---

## Public Outreach Request Pipeline

<!-- video: 8ca-volunteer-setup-vertical.mp4 -->

> **Short:** [Volunteers Arrive Before the Public](https://www.youtube.com/shorts/rUZL0tjjrNE)

<!-- /video -->

<!-- video: 20-outreach-02-requests-open.mp4 -->
<!-- /video -->

Community members submit event requests (fire safety demos, station tours,
school visits, CPR classes, etc.) through a public form. Department
coordinators manage requests through a configurable workflow on the **Outreach
Requests** tab of the Events admin hub (**Community Outreach** area).

**Outreach Overview** _(2026-11-21)_ — the **Community Outreach** area opens on
**Overview**, the Community Outreach Manager's home page
(`GET /events/outreach-calendar`, `events.manage`). It shows **Needs
attention** (requests **Waiting for a reply**, events **Short of people** in
the next 60 days, events **Waiting to be closed out** from the last 30 days —
over, with attendance not finalized), a **Week** / **Month** planning calendar
of every outreach event with its sheet and crew fill, quick links (**New
outreach event**, **Log a request**, **Log a CRR activity**, **Apparatus
nights**), **This year at a glance** from Outreach Impact, and **Goals for**
the year, listing the [goals](#outreach-goals) furthest behind pace (**All
goals** opens Outreach Impact; **Set goals** when there are none). It counts
the same events Outreach Impact does, so an apparatus night on a non-public
event type is not on it.

> **Public intake is opt-in.** Turn it on under **Event settings → Public Requests →
> Overview → Accept Public Requests**; it is **off by default**. While it is off the
> public endpoint answers as though the department does not exist —
> deliberately indistinguishable, so the endpoint cannot be used to enumerate
> which departments accept requests — and staff can still create requests
> internally. When it is on, a submission must clear a human challenge
> (CAPTCHA) and a hidden honeypot field, and each department has a daily
> ceiling (`public_daily_limit`, default 50) that counts **valid** submissions
> only, so junk traffic cannot exhaust the allowance and lock out real
> requesters.

### Pipeline features

<!-- video: 8dm-request-taken-by-phone-vertical.mp4 -->

> **Short:** [A Request Taken by Phone](https://www.youtube.com/shorts/HCc2J9rTEy8)

<!-- /video -->

- **Requests taken by phone** _(2026-11-21)_ — **New request** on the
  Outreach Requests tab (or **Log a request** on the Overview) files a request a coordinator took by phone, email or in person
  (`POST /event-requests`, `events.manage`). It records **How it came in**,
  needs a phone or an email (not both), works while public intake is off, has
  no CAPTCHA or daily limit, and flags a date inside the minimum lead time
  rather than refusing it. The coordinator can decline the acknowledgement;
  a request with no email never emails the requester.
- **Public submission form** — a Forms-module form (`/f/:slug`) feeds the
  pipeline; no authentication required. **Generate form** in settings creates
  it and redirects to the Forms page with the new form selected; request forms
  show publish status badges in Event settings.
- **Configurable outreach types** — each department defines its own outreach
  categories (e.g. `fire_safety_demo`, `station_tour`, `school_visit`); the ID
  is generated from the label. _(2026-11-21)_ Each type can keep a **role
  preset** (**Set roles** under Types & roles): the volunteers it usually
  needs, which a new signup sheet starts from. Only configured roles, at most
  50 seats.
- **A page per request** _(2026-11-21)_ — a request opens at
  `/events/admin/requests/:requestId` rather than a side panel, so it can be
  linked, bookmarked, refreshed and left with the back button. On a phone the
  next action stays in a bar at the bottom. _(2026-11-26, #4721)_ It keeps a
  lighter form of the hub's header: the trail ending on the request, the
  **Events Administration** title and the
  **Community Outreach** page row with **Outreach Requests** selected, but not
  the hub's metrics or area tabs. _(2026-12-05, #4950)_ The request's own
  **All requests** link is gone: the trail and that row both lead back to the
  board. The hub and this page read the path, title and description from
  `eventsAdminTabs.ts` (`EVENTS_ADMIN_PATH`, `EVENTS_ADMIN_TITLE`,
  `EVENTS_ADMIN_DESCRIPTION`). The request's title is an `<h2>`; the
  page's one `<h1>` is the admin header.
- **Default coordinator assignment** — new requests auto-assign to a configured
  coordinator, who receives an email. Since 2026-11-19 (#4380, #4432) the
  default-coordinator and per-request coordinator pickers list current members
  only (active or probationary), and `PATCH /events/settings` and
  `PATCH /event-requests/{id}/assign` refuse a newly chosen former member with
  a 400 "Only current members can be chosen as … coordinator". A coordinator
  already saved who has since left is kept (shown "(former member)").
- **Flexible date preferences** — exact dates, a general timeframe, or full
  flexibility. Since 2026-11-21 the dates are stored as calendar dates, so the
  day picked is the day shown on every screen, whatever the viewer's time
  zone; the status page shows the scheduled date in the department's zone.
- **Configurable pipeline tasks** — custom, reorderable checklist steps (e.g.
  "Chief Approval", "Volunteer Signup Email", "Equipment Prep").
  _(2026-11-22)_ Four of the default steps tick themselves from the request's
  state and untick when it is undone: **Review Request** (past Submitted),
  **Assign Coordinator** (a coordinator is assigned), **Confirm Date**
  (scheduled or completed) and **Arrange Volunteers** (every seat on the
  request's signup sheet filled; a manual tick when there is no sheet with
  seats). They show the rule in italics and cannot be toggled by hand
  (`PATCH /event-requests/{id}/tasks` answers 400). The ticks are computed on
  read, never stored, so the list, the request page and the public status
  page's progress all agree, and a renamed step keeps the behaviour.
- **Scheduling with room booking** — coordinators set a confirmed date, create
  a calendar event and book a room, with double-booking prevention.
  _(2026-11-22)_ **Quick Duration** buttons (1, 2, 4, 8 hours) set the end
  from the start, as on the event form.
- **Volunteer setup time** _(owner decision 2026-12-17)_ — an outreach event
  has two times: the start the public is told, and an earlier arrival time
  for its volunteers. **Volunteer Setup** on the event form (new and edit),
  on the request's **Schedule Event** form and on an outreach template sets
  the lead in minutes (`events.volunteer_setup_minutes`,
  `event_requests.volunteer_setup_minutes`,
  `event_templates.default_volunteer_setup_minutes`; 0 to 480, NULL is none).
  The signup sheet starts at start less setup and ends at the event's end,
  and keeps that lead whenever the event moves or the setup time changes
  (`volunteer_arrival`, used by `create_outreach_shift`,
  `move_event_staffing`, `sync_staffing_shift_date` and `sheet_owner_times`).
  The event page shows "Volunteers arrive at …", the request shows
  "Volunteers arrive: …", and the volunteer call email adds a **Volunteers
  arrive** line. The starter templates carry 15 to 60 minutes. A signup-sheet
  volunteer is credited from the arrival time (`credited_from`, used by
  `EventService._credited_check_in_time` and `outreach_sheet_credit._mirror`);
  any other early check-in is still clamped to the event's start.
  On an event with a setup time the sheet reminds every volunteer
  (`_reminded_by_event` returns no one), since only its reminder gives the
  arrival time. The field is not offered while creating a recurring series;
  `volunteer_setup_minutes` is in `ROLLING_OCCURRENCE_FIELDS` (#5437), so a
  rolling series' later occurrences copy the latest occurrence's setup time.
- **A calendar edit moves the request and its sheet** _(owner decision
  2026-12-17)_ — editing or postponing a calendar entry that a request was
  scheduled as now writes its start, end and setup time back to the request
  (`follow_calendar_event`, called from `EventService._move_own_staffing`)
  and moves the request's signup sheet, with a `rescheduled_from_calendar`
  entry in the request's activity. The request is locked with `SKIP LOCKED`:
  the request's own endpoints lock request then event, this path the
  reverse, so it never waits. A request held by another transaction refuses
  the edit with "The request this event came from is being changed right
  now. Try again in a moment." (`RequestBusyError`). The other direction,
  `sync_calendar_event_date`, sends the request's setup time with its dates.
  The requester is not emailed. An editor admitted without `events.manage`
  (a training manager on a Training event) is refused with 403 when the edit
  would change the request's date or setup time
  (`RequestMoveNotAllowedError`, owner decision 2026-12-18); an edit that
  leaves them as they are goes through.
- **Signing up to volunteer** _(2026-11-22; seat board 2026-11-23)_ — an
  outreach event with a live signup sheet shows a **Volunteer staffing** card
  listing one row per seat, as the shift crew board does: the holder, or
  **Open position** / **Optional position** with **Sign myself up** for the
  seat's role. A member's own seat has **Give up my spot** (confirmed first)
  and, for members holding `scheduling.swap` plus `scheduling.view` (the
  baseline), **Offer to someone…** _(2026-12-12, #5195)_, which loads the
  sheet and opens the schedule board's `GiveUpShiftModal` on **Offer it to
  someone specific**: the colleague is chosen from those available and
  qualified that day and the offer is a one-way swap request, so the member
  keeps the seat until it is accepted. An offer is refused once member
  signups have closed, since accepting is held to the signup window;
  users with `scheduling.assign` or the sheet-only
  `scheduling.assign_outreach` get **Assign someone** on an open seat (the
  Community Outreach Manager holds the sheet-only permission from
  2026-12-12, and cannot change who is on a duty shift). A
  **Recruitment** event can open a sheet too _(2026-12-12)_; it is not
  counted as outreach anywhere else.
  **Waiting list** _(2026-12-12)_: below the seats, a member with no seat
  can **Wait for** any role whose seats are all taken
  (`POST /scheduling/shifts/{id}/waitlist`, `DELETE` to leave). When a seat in
  that role frees by any path, the member who has waited longest is signed up
  (confirmed), notified in-app and emailed (subject to their own shift-email
  preference), through the same signup window and eligibility checks a
  signup passes. A seat in a role members wait for is refused to a direct
  signup (it goes to the first in line; an officer's **Assign someone** is
  not held to that), and seats cancelled by approved time off or a leave are
  freed for the line too. `waitable_roles` on the seat board is what the
  server would accept, and is empty once member signups have closed. One
  role per member per sheet; signup sheets only, not duty shifts. Rows live in `shift_waitlist_entries` and are deleted on seating.
  The email is rate limited _(2026-12-12)_: one per member per sheet in 24
  hours and three per member across sheets, counted from the in-app notices,
  which are always written. Rescheduling or postponing the event (or its
  request) moves the sheet and then tries its line and the lines of sheets
  near the old and new dates. A sheet that belongs to an event or request
  cannot have its date or time edited in Scheduling
  (`PATCH /scheduling/shifts/{id}` refuses, naming the event); only an edit
  that puts it back on its event's time is accepted.
  Officers who can manage events see the same board inside their **Volunteer
  staffing** card, including on an event scheduled from a request once the
  request's sheet is open (before then it links to the request). The shift's detail panel on the schedule
  offers the same role choice (**Sign yourself up for this event**)
  instead of the per-seat **Sign myself up**, which named no role and was
  refused; an officer assigning someone there picks a **Role**, and **Fill
  All Open** is hidden on an outreach sheet. Eligibility and the signup
  window are enforced by the scheduling signup endpoint, as on Open Shifts.
- **Shift swaps move volunteer RSVPs** _(2026-11-23)_ — an officer-approved
  exchange or move, an accepted offer and a picked-up open swap now settle the
  event's RSVPs like any other seat change: the member who gave the seat up
  goes back to not going, the one who took it is going.
- **Email the Membership from an event's own sheet** _(2026-11-23)_ — an
  outreach event that opened its own sheet (no request behind it) can email
  the membership for help from its **Volunteer staffing** card, with the same
  audience picker, optional note and **Send Request for Help** as a request's
  sheet. **Last sent** shows the time of the last call. Email only. Refused on
  a cancelled or past event and on an event staffed from a request.
- **Essential roles** _(2026-11-23)_ — each role on a request's sheet, an
  event's own sheet or a type's preset is **Essential** unless unticked. The
  seat board and the request's staffing summary list essential roles first and
  colour by them ("Essential 2/3 · 3 of 5 filled"); the role picker shows an
  optional role as "(1 open, optional)". **Arrange Volunteers** still waits
  for every seat.
- **How many of a role are required** _(2027-01-02)_ — an essential role asking
  for more than one person has a menu beside its tick: **All 3 required**, or
  fewer, such as **2 of 3 required**. The event counts as staffed at that
  number, the roles-still-open reminder stops there, and the remaining spots
  show as **Optional position** and can still be taken. Set it on the event, a
  template, a request or a type's preset. On a sheet already open, **Change how
  many are required** changes it without touching anyone signed up.
- **In Scheduling, a sheet is named by its event** _(2026-11-24)_ — with a
  **Community outreach** tag, each seat by its role, and its time credited as
  outreach hours through the event rather than shift hours. See
  [Scheduling](Module-Scheduling#community-outreach-signup-sheets).
- **Volunteer staffing** — for a scheduled request, open a volunteer signup
  sheet (an open-to-all shift on the confirmed date, filled through the
  ordinary Open Shifts flow, which lists outreach sheets 60 days ahead rather
  than 30) and email the membership asking who can help
  (email only — not an SMS alert), narrowed by member class, membership
  status and positions. Bringing an apparatus? **Add apparatus
  crew** puts a template's crew on the request's calendar event — see
  [Apparatus Events](#apparatus-events). _(2026-11-21)_ A member who claims a
  role is given a **Going** RSVP on the event (and goes back to not going when
  their last seat there is cancelled or declined), so the attendance list
  shows the crew and **Check In** lists them first. An outreach event created
  directly, with no request, opens the same sheet from its **Volunteer
  staffing** card; an event scheduled from a request is staffed from the
  request. Moving the event moves its sheet; cancelling or deleting it — or
  its whole series — stands the sheet down and tells the crew. A volunteer's
  RSVP takes no attendee seat (see [Capacity and guests](#capacity-and-guests)).
- **Comment thread** — internal discussion visible to coordinators.
- **Cancel / postpone** — both the requester (from the status page) and the
  department can cancel or postpone; a postponed request can have a new date or
  none.
- **Email templates & triggers** — departments choose which status changes send
  email and store reusable templates (e.g. "How to Find Our Building").
- **Public status page** — token-based page (`/event-request/status/:token`)
  showing status, progress (if the department enables it) and a cancel
  button. _(2026-12-01, #4845)_ A failed cancel shows "We could not cancel
  your request. Try again." beside the button rather than replacing the page
  with "Request Not Found"; a cancel that worked shows "Your request was
  cancelled." even when the refresh after it fails. Coordinators copy the status link from the request detail, or
  _(2026-12-13, #5193)_ press **Email status link** (shown when the request
  has an email address) to send the **Event Request Status Link** template
  to the requester alone, with an optional note
  (`POST /event-requests/{id}/status-link`, `events.manage`; a request with
  no email is a 400). The page then reads "Status link emailed _when_"
  (`status_link_sent_at`) and the activity log records it. Neither the
  form's confirmation nor any automatic email carries the link (reaffirmed
  2026-11-21 and 2026-12-12). The one exception _(2026-11-23)_: once the request is
  Completed, the built-in Completed email links to the status page to ask for
  feedback while a feedback form is set and none has been sent (see
  Requester feedback under [Analytics](#analytics)). A template the
  department attached to the Completed trigger carries the link only where it
  uses `{{feedback_link}}` or `{{feedback_url}}` _(2026-11-26, #4717)_.
- **Completion** _(2026-11-21)_ — finalizing the event's attendance completes
  a still-scheduled request and sends the completion email. **Mark
  completed** is offered, and accepted, only once the event's date has
  passed.

### Status flow

```
submitted → in_progress → scheduled → completed
                ↕               ↕
            postponed       postponed

Any active status → declined / cancelled
```

---

## Community Risk Reduction (CRR)

<!-- video: 20-outreach-09-prevention.mp4 -->
<!-- /video -->

_(2026-11-23)_ CRR tracking records the risk-reduction work a department does
in the community — smoke and CO alarm installs, home safety surveys, car seat
checks, hands-only CPR and Stop the Bleed classes — what each one counted,
which risks and priority populations it reached, and where. The user guide is
[Events & Meetings → The CRR Catalogue](https://github.com/thegspiro/the-logbook/blob/main/docs/training/04-events-meetings.md#the-crr-catalogue).

**The catalogue** (Event settings → **CRR Catalogue**, `events.manage`) holds
the activity types, the counts each keeps (for example **Alarms installed**
and **Homes**), and the **Risks** and **Priority populations** tags. Every
department starts with the same built-in types, seeded the first time its
catalogue is read. Built-in types, counts and tags can be renamed, described,
retired and restored but not deleted; types a department added can be
deleted until an activity is recorded against one, then only retired. A
retired tag stays on a type or activity that carries it until removed, but is
not newly added. Each type can name the **Admin Hours category** a member's
logged time is credited to (otherwise the department's Public Education
mapping); if that category is deactivated, nothing is credited.
**Resident details → Keep for (months)** (24 by default) sets how long a
resident's address, name, phone, email and the activity's notes are kept.
**Juvenile firesetter intervention** is not a catalogue type: the catalogue
points to its own page, below.

**Recording an activity** needs `crr.record` or `events.manage`:

- **Events → CRR Activities** (`/events/crr-activities`; also **Events
  Administration → Community Outreach → CRR Activities**, and **Log a CRR activity** on the
  Outreach Overview) lists activities, newest first, filtered by type and
  date. **Log a CRR activity** records work away from an event: the type and
  date, its counts, the tags (the type's defaults ticked), the ZIP code (city
  and state fill in from bundled GeoNames data in a US department), optional
  resident details, and **Who took part** with each member's minutes, each
  credited to Admin Hours.
- An outreach event's page has a **CRR activities** card with **Record an
  activity**; no members are listed there, because the event's attendance
  already credits their time.
- **Edit** changes an activity's counts, tags and place, and for a
  `crr.view_contact` holder its resident details and notes
  (`PATCH /crr/activities/{id}`). Its type, time, event and members are fixed,
  because Admin Hours were credited from them: **Delete** it, which removes
  those hours, and record it again. A member edits or deletes their own; an
  events manager any.
- Resident details are encrypted, shown only to holders of `crr.view_contact`
  (the Community Outreach Manager, the chiefs, the president and system
  administrators), and cleared
  by a daily task after the retention period. The ZIP code, city, state and
  counts stay. _(2026-11-26, #4718)_ Each department's clearing commits with
  its `crr.resident_details_cleared` audit row (before, the row was written
  after the last commit and rolled back), one department's failure no longer
  stops the sweep, notes are refused on a cleared activity, and a cleared
  activity that holds text again is cleared again, keeping its first stamp.
  Recording or changing an activity now writes the
  `crr.resident_details_viewed` audit row for a `crr.view_contact` holder, as
  a list or detail read does, and Outreach Impact no longer loads or decrypts
  resident details it does not show.
- _(2026-11-26, #4726)_ A member can be listed once and a deleted member not
  at all; from an event, **When** defaults to the event's start. A changed ZIP
  brings its own city and state. Changing an activity's counts keeps a count
  whose measure has since been retired. Deleting a custom type that has
  activities, and a goal save that races the duplicate check, are a 400 with a
  sentence rather than a 500.
- **Repeat visits** _(2026-11-29)_: for a `crr.view_contact` holder, the log
  form says when a street address and ZIP code match a home visited before
  (how many times, and when last), checked when the street-address or ZIP box
  is left, and each activity's card on **CRR Activities** says **Repeat
  visit** with its count of earlier visits (the first visit has none).
  Addresses match after tidying case, punctuation and the common
  abbreviations (unit words and `#` read alike), within one ZIP; the lookup
  is audited by activity id. _(2026-12-09)_ **Edit** checks a changed street
  address or ZIP code too ("This address has N other visits on record"),
  sending `exclude_activity_id` so the activity is not counted as its own
  visit; an unchanged address is not looked up. The event page's **CRR
  activities** card shows the same **Repeat visit** badge.

**Reporting.** **Outreach Impact** adds a **Community risk reduction** section for the
period: counts **By activity** (with the change since the same point last
period), **By risk**, **By priority population** (an activity with two tags
counts under both) and **By ZIP code**, with **Show map** drawing a circle
per ZIP code over an OpenStreetMap street map. The map loads only when opened;
a network that blocks OpenStreetMap gets the circles over a blank background.
The printed summary carries the lists without the map.

Endpoints and storage are in
[Events — Developer](Module-Events-Developer#community-risk-reduction-crr).

### Youth firesetter cases

**Events → Youth Firesetter Cases** (`/events/youth-firesetter`,
`youth_firesetter.manage`; also a Community Outreach tab in Events
Administration, offered only to a holder) keeps juvenile firesetter
intervention referrals apart from CRR activities, because they concern
children. A case holds the referral date and source, the child's first name and
age (never a surname or birth date), a guardian's contact, notes, the sessions
held (date, minutes, who delivered it; no Admin Hours), where the child was
referred on to, and the close date and outcome. The child's first name, the
guardian's name, phone and email and the notes are encrypted at rest, and
so is the age since 2026-12-09 (`EncryptedInteger`, migration `585c20727398`;
the API still takes and returns a whole number 0-17, checked by the schema
and service now that the database cannot read it). Those details and the age are cleared a department-set
period after the case closes (24 months by default, 1-120, set on the page by
a holder; the `youth_firesetter_retention` task runs daily); open cases are
never cleared, and a cleared case is read-only but can still be deleted.
The permission is held by the seeded **Youth Firesetter Interventionist**
position (assigned to nobody until the department chooses) and the Chief, and
by the IT Manager through `*`; `events.*` does not reach it. Since 2026-12-09
the page's privacy line says so: "Only those who work these cases, the Chief
and system administrators can see this page, and every view is recorded". Every list and
case read and every change is audited by case id, the responses are excluded
from the frontend API cache, and nothing is exported. Outreach Impact
(`events.manage`) and its print summary show referrals, sessions and cases
closed as counts only, when there are any. Endpoints are in
[Events — Developer](Module-Events-Developer#community-risk-reduction-crr).

### Outreach goals

<!-- video: 20-outreach-12-impact.mp4 -->
<!-- /video -->

**Event settings → Outreach Goals** (`events.manage`) sets a target for a
calendar year, for **Events held**, **People reached**, **Member hours** or
any active CRR count. Last year, this year and next year are offered. Each
goal shows a bar with a mark where an even pace through the year would put it,
and reads **On pace**, **Behind pace**, **Met** or, once the year is over,
**Missed**. Outreach Impact shows this year's goals above **Community risk
reduction** whatever its period, with **Edit goals**; the printed summary lists
them in a table; and the Overview's **Goals for** card lists the goals furthest
behind pace. The outreach figures count exactly what Outreach Impact counts.

---

## Event Settings

<!-- video: 19-events-14-routine.mp4 -->
<!-- /video -->

**Event settings** (Events admin hub → Settings) uses the shared
`SettingsLayout`: a section sidebar with descriptions on desktop and a
scrollable tab strip on phones. A deep-linked Settings tab scrolls into view.

| Section            | Holds                                                                                                                                                                                                            |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Visibility         | Event type visibility (primary filter categories)                                                                                                                                                                |
| Categories         | Custom event categories (`{id, label, color}`)                                                                                                                                                                   |
| Attendance         | Attendee visibility default; attendance-request fallback positions; mandatory event responses                                                                                                                    |
| Hour Tracking      | Event → admin hours category mappings                                                                                                                                                                            |
| Public Requests    | Five pages: **Overview** (Accept Public Requests, lead time), **Request form**, **Types & roles** (types, role presets, outreach roles), **Handling** (coordinator, checklist), **Emails** (triggers, templates) |
| Outreach Reminders | Reminders about roles still open before an outreach event, and about closing it out afterwards: on or off, and how many days                                                                                     |
| CRR Catalogue      | CRR activity types, their counts, risk and priority-population tags, each type's Admin Hours category, resident-detail retention                                                                                 |
| Outreach Goals     | Yearly targets for events held, people reached, member hours or any CRR count; see [Outreach goals](#outreach-goals)                                                                                             |
| Headline Metrics   | The numbers under the title on every page of the admin hub                                                                                                                                                       |

Settings are stored in `organization.settings.events`; nested JSON writes use
`copy.deepcopy()` so changes persist.

---

## Permissions

| Permission                                 | Grants                                                                                                                           |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| (authenticated)                            | List and view events, RSVP, self check-in, attendance requests, decide requests as organizer/alternate                           |
| `events.view`                              | Attendee list (subject to attendee visibility), attachments, event folder                                                        |
| `events.manage`                            | Create, edit, delete, cancel, templates, rosters, check-in, finalize, settings, outreach pipeline, decide any attendance request |
| `events.reopen_attendance`                 | Reopen finalized attendance (deliberately not part of `events.manage`)                                                           |
| `apparatus_events.signup`                  | Take or leave a crew seat on an apparatus night (seeded wherever `events.view` is)                                               |
| `apparatus_events.manage`                  | Apparatus event templates, scheduling nights, assigning seats (seeded wherever `events.manage` is)                               |
| `crr.record`                               | Record and delete CRR activities, see the activity log (seeded wherever `events.manage` is, and to the Community Outreach Team)  |
| `crr.view_contact`                         | See resident details on CRR activities (Community Outreach Manager, chiefs, president)                                           |
| `analytics.view`                           | Event analytics pages                                                                                                            |
| `locations.manage_nfc_tags`                | Write room NFC tags; switch kiosk badge check-in                                                                                 |
| `apparatus.manage_nfc_tags`                | Write apparatus NFC tags                                                                                                         |
| `notifications.manage` / `settings.manage` | Clear persistent department messages                                                                                             |

---

## Known Limitations

- **Analytics' "Top Events by Attendance"** lists upcoming events at 0%.
  (**Avg Attendance Rate** has averaged ended events only since 2026-10-11,
  W21-6, and the Reports page's Event Attendance report has used the same rule,
  from `services/event_attendance_rate.py`, since 2026-12-15.)
- **Template Delete** deactivates rather than deletes.
- **Guest applications opened by staff** land in no pipeline when the
  department has no default pipeline.
- **Outreach requesters** are not sent their status link automatically; a
  coordinator emails it with **Email status link** or copies it from the
  request.
- **Kiosk badge check-in** accepts a copied card unattended — see
  `docs/KNOWN_LIMITATIONS.md`.

---

## Related Documentation

- [Scheduling Module](Module-Scheduling)
- [Training Module](Module-Training)
- [Public Programs How-To](Public-Programs)
- [Member ID Cards](Member-ID-Cards)
- [API Reference](API-Reference)
