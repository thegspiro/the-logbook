# Historical Data Import

**Integrations → Historical Data Import** brings in the hours members logged in
the system a department used before The Logbook: shifts on a unit, on-call
(recall) time, training and administrative work, all from one export.

Only the **IT Manager** can open it by default. Its permission,
`integrations.historical_import`, is granted to no other position; a
department that wants someone else to run an import grants it to that
position on purpose.

## What it does, step by step

<!-- video: 03-admin-16-historical-import.mp4 -->

> **Video:** [Historical Data Import](https://www.youtube.com/watch?v=qomNAG9Za6o)

<!-- /video -->

1. **Upload the export** (CSV, up to 200,000 rows / 40MB). Name the system it
   came from — and use the same name every time you import from that system,
   so rows already brought in are recognised. Nothing is written yet. Every
   file is read in the department's time zone, which the form names; export
   the file in that zone _(owner decision, 2026-12-20)_. The upload repeats the
   zone the form showed, and an upload or settings change naming any other is
   refused with a 400 naming the zone to use, so a form showing a zone the
   department has since changed cannot read a file in the wrong one. A file
   read in another zone would put its rows on dates that are not the
   department's, and the drill and meeting steps, which group rows by date,
   would split or merge evenings. An import uploaded before the department's
   zone changed keeps its zone; there is no re-read, so upload the file again
   to read it in the new one.
2. **Say how to read it.** Columns are detected from the header row and can be
   corrected: who the member is (membership / volunteer ID, name or email), the
   date and times, the unit, and the row's own ID. Then mark each column that
   holds hours with what it is — shift, on-call, training or administrative —
   and each column that counts calls with the department's call type.
3. **Check how the rows sorted.** Every row becomes the kind of record its
   nonzero hours column names. The page shows the count and hours of each kind
   and the clean-up applied on the way:
   - **Recorded hours win over the clock.** Where the hours column disagrees
     with the start and end times, the member is credited the recorded hours.
   - **Times past midnight.** `2445` is read as `00:45` the next day; a start of
     `2400` or later moves the entry to the next day.
   - **Overnight shifts** (`1800`–`0800`) end the next day.
4. **Send shifts to review.** "_N_ rows imported so far" under this step
   counts only the `shift_attendance` and `external_shift_hours` ledger
   entries, one per committed file row _(2026-12-20; before, it counted every
   ledger entry, training, drill sessions, admin hours and roster seats
   included)_. Shift and on-call rows go to the
   [shift history import](Module-Scheduling) as review batches split by month
   (about 5,000 rows each). Review and commit each batch there: who each member
   is (members not in The Logbook can be created as archived former members,
   named from the file or by you), which unit each name means (your own
   apparatus or another agency's), the position a crew takes on each unit, and
   which members were one crew. "All the same shift" answers every probable
   crew match at once.
5. **Import administrative hours.** Open _Set up administrative hours_ and
   choose each row's Admin Hours category: by a yes/no flag column first (a
   birthday party, an open house, a meeting — the first set flag in the list
   wins, and the list can be reordered), otherwise by the hours column it is in.
   Create a category here if the department does not have one yet. Pick the
   columns that describe an entry, settle any member nothing matched, check the
   counts per category, and import. Entries arrive **approved** and marked
   _Imported_, credited with their recorded hours. A row over 1,000 hours is
   listed for you to confirm before importing, and a row over 10,000 hours
   stops the import until the file is corrected.
6. **Download the log** at any time: one line per row with what became of it —
   imported, in review, skipped, or waiting for a later step.

## What a committed batch writes

- **Shifts** on your apparatus, finalized, with each member's attendance
  credited by their recorded hours. On-call rows become **on-call shifts**,
  shown with an _On call (recall)_ badge and counted in shift hours.
- **Calls by type** (EMS, fire…) filed on each shift the way a shift close-out
  files them. A shift's count of each type is the most any one crew member
  logged, so four members on one EMS call is one call. A call two of your units
  both ran is counted once for each unit, because the export does not say they
  were the same call.
- **Outside-agency hours** for time on another department's unit, with the
  member's call count.
- **Admin Hours entries**, approved and marked _Imported_, in the category the
  rules chose, with the description from the file. They are not run through
  the 24-hour cap or overlap check a member's own entry gets — those are for
  hours typed today, not for settled history.

## Pairing the staffing roster with the hours

_(2026-11-21)_ The staffing roster (who signed up for which seat) and the hours
file (when each member worked, and the calls they ran) share no ID. Writing the
roster pairs them anyway: a seat goes with the **same member's hours entry
whose time overlaps it most, by at least 30 minutes**. Each hours entry pairs
with one seat; when two of a member's seats overlap the same entry, the larger
overlap takes it.

- **Shift seats** are written onto the shift the hours were credited to, so the
  member's _Shift & Call History_ shows the seat (Driver, Officer…) beside the
  hours and calls. This works when the hours file had no unit column, when the
  roster's activity names no unit, and across midnight. Seats with no hours of
  their own join the shift most of their crew's hours are on.
- **Event seats** (standbys, details, outreach) are written as before, on the
  calendar event and its signup sheet. A paired seat whose title is a crew seat
  (Driver, EMT, or one of your units' own seats) is also written onto the hours
  entry; a role that is not a crew seat (Educator, Party Staff) pairs without
  changing it.
- **Nothing pairs?** A seat with no hours entry is written as a scheduled seat;
  an hours entry with no seat keeps its hours and calls, with no position from
  the roster. The roster step shows how many pair, and the first of each that
  does not, before you write it.
- **Not over yet?** A shift or event that has not finished when the roster is
  written goes in as scheduled, with nobody checked in, even when it is today.
  A seat on such a shift is left open when its member is not cleared to staff,
  or is on leave that day. The result counts these. Writing the roster again does
  not fill them, since somebody may have covered the seat: assign it on the
  schedule.
- **Review every leftover** _(2026-11-26)_. Under the counts, **Review every
  unpaired seat and hours entry** lists all of them, not just the first few. It
  appears when anything is unpaired or you have paired something by hand. Two
  buttons choose the side, **Seats with no hours** and **Hours with no seat**;
  **Member**, **From** and **To** narrow the list, 25 to a page.
  - **Pair by hand.** A seat with no hours offers the same member's unpaired
    hours within a day of it under **Pair with their hours…**. Choosing one
    pairs them whatever their times say, and writing the roster then seats the
    member on those hours as an automatic pair would. A seat pairs only with
    its own member's hours, and pairing starts from the seat: an hours entry
    has no picker of its own.
  - **Mark reviewed** accepts a seat or an hours entry as unpaired, so it
    leaves the list. The counts above still include it, with "(N reviewed)"
    beside the figure; seats you paired read "N of them by you".
  - **Show paired and reviewed** brings those back: **Unpair** a seat you
    paired, or **Mark open again**.
  - **Mark all N reviewed** _(2026-12-12)_, beside the count, marks every
    open entry the side and filters select reviewed, across every page, after
    a confirmation naming how many. Narrow by **Member** or dates first to
    settle one member or one month at once. It is hidden while **Show paired
    and reviewed** is on, and leaves seats you paired by hand alone; marking
    the same filters again marks nothing more.

  Nothing is written until the roster is, and the choices are kept with the
  import, so a second write honours them.

## A meeting or drill in both files

_(2026-12-31)_ The roster and the hours file can each hold the same business
meeting or company drill. Whichever step runs second uses the calendar event the
first one made, so it is on the calendar once.

- A roster activity whose whole name says so ("Business Meeting", "Monthly
  Company Meeting", "Company Drill", "Drill Night") is written as a Business
  Meeting or Training event. Any other activity is an event of type Other. An
  "Officers Meeting" or a "School fire drill" is an event of its own.
- The meetings and drills steps look for an event of that type and name on the
  same department date. For a meeting, the only business meeting at that time
  counts too, whatever it is called. That includes one held in The Logbook or
  brought in from an events CSV, but not a cancelled, draft or restricted event.
- The roster puts its sign-ups on a meeting or drill event an hours import made,
  never on one that was there before it. A meeting held in The Logbook that the
  roster also lists gets a second event from the roster: leave that activity out,
  or delete the extra event.
- Undoing a step leaves an event another step still uses, or one it did not
  make. An event the hours steps made and the roster used stays on the calendar
  after both are undone; delete it there if it is not wanted.

An activity you leave out is left out whether or not it has seats. Before, its
events with no seats were still added to the calendar.

## Sign-ups with no recorded time

_(2026-12-28)_ Signing up is not the same as being there. When the roster is
written, each past sign-up is compared with **every kind of time recorded for
that member**: shift hours, outside agency shifts, administrative hours and
training. What it finds decides what happens:

- **A time backs it.** The sign-up counts as attended. A match needs at least
  30 minutes of overlap, or the same day when the sheet gives only a date, and
  one recorded time answers for one sign-up. A class or office work answers for
  a shift only when it covers at least half of it. Shift hours entered as a
  number at close-out, with no times, answer only what they must have covered:
  two hours of a twelve-hour shift could be any two. Imported office hours that
  credit less than their clock times are read the same way, and ones with no
  clock times are compared by their day. A row of more than 24 hours with no
  clock times sums a longer period, so it answers for nothing. A check-in or
  check-out on its own is not hours.
- **Nothing backs it.** The seat is kept, but it does not count as attended,
  and it is listed as **Imported Sign-ups** for an officer. Shifts are under
  **Scheduling Administration → Close-Out & History** (`scheduling.manage`) and
  events under **Events Administration → Check-ins** (`events.manage`). No
  email is sent.

The list shows the last 18 months. **Include older than 18 months** shows the
rest, and the line above the list says how many there are. For each sign-up the
officer chooses one answer:

| Answer                       | What it does                                                                                      |
| ---------------------------- | ------------------------------------------------------------------------------------------------- |
| **They were there**          | Records the time, which counts toward the member's hours. Another officer has to record your own. |
| **They did not attend**      | Marks the seat as a no-show.                                                                      |
| **Somebody else covered it** | Moves the seat to that member. If none of their recorded time matches, they are listed in turn.   |
| **Dismiss**                  | Stops asking. Nothing changes, and it still does not count as attended.                           |

A member whose attendance there has been recorded since cannot be marked not
attended or covered; dismiss that sign-up instead.

Select several to mark them not attended or dismiss them together. **Settled**
lists the answers given, and **Take back** undoes one, including any time it
recorded. Time somebody has corrected since cannot be taken back here: change it
on the shift or the event instead. A sign-up for an event that has been postponed,
cancelled or moved to another time since, or for a shift that has been cancelled,
can only be dismissed or marked **Did not attend**: it was not
held on that date.

Hours, administrative hours or training added _after_ the roster answer the
open sign-ups they match, which then move to **Matched to other time**. Time a
member entered for themselves counts here only once somebody else has approved
it, even where the department lets such hours count without approval, because a
match checks the member in. The same goes for community outreach, which one
member may log for another. Credit for a cohort class held before the member
joined never answers a sign-up, since they covered it some other way. Undoing that import, or correcting, voiding or
removing the entry, opens them again unless other recorded time still covers
them. Undoing the roster removes its open
questions and keeps every seat an officer has answered.

Once somebody reopens an imported event and closes its attendance again, its
sign-ups can no longer change who attended. Reopen the event first.

- **Is your events sheet already the attendance record?** Tick **The events
  sheet lists who attended, not who signed up** before writing the roster.
  Everyone on it is checked in and event managers are not asked about them.
- **Business meetings** the hours file records are confirmed in their own step.
  A sign-up for one on the roster is listed like any other event's.
- **Rosters written before 2026-12-28** are compared when the roster is written
  again.
- This covers imported history only. For new shifts and events, members check
  in as they arrive.

## Where the imported hours show up

A member's **profile** has a _Shift & Call History_ section with the same
figures as their own **My Hours** screen: hours by month and year, how many of
them were on call, calls, and hours and calls with other departments. The
member sees their own; officers holding `scheduling.report` (the chiefs,
captains, lieutenants and scheduling officer by default) see anyone's. Its
**Hours by position** card breaks the credited hours, shifts and calls down by
the seat the member held, which the staffing roster's pairing supplies for
imported history.

## Running it twice is safe

Every row a batch writes is recorded against the source system's row ID. A
second run of the same file — or a later export from the same system that
overlaps it — leaves those rows out, and a batch that somehow still carries one
skips it. Use the same source system name each time for this to work.

Two guards keep that true _(2026-12-23)_. Once rows are imported, changing the
source system, the row id column or a second hours column in a way that would
give an imported row a new ledger id is refused; undo the step first. And two
rows with the same id, or identical rows in a file with no id column, are named
as a problem before the commit, because the ledger can hold only one of them.

Discarding an import keeps what it imported, but removes the means to undo it.

## Undoing a step

_(2026-11-19)_ Each committed step has **Undo this step** on the import's page:
administrative hours, training, company drills, the staffing roster, shift
hours (every committed shift review batch the import sent), and business
meetings. It removes what
the step wrote, using the same record-ID ledger that makes a second run safe,
so the decisions can be changed and the step committed again. The confirmation
counts what will go before anything does.

- **In order.** Training waits for the company drills to be undone, because
  the drill sessions hold its records; shift hours waits for the staffing
  roster, which fills the shifts the hours made, and for any batch still in
  review to be committed or discarded.
- **Edited records stay.** A record whose last change is later than the commit
  that wrote it is an officer's correction. It is kept, listed after the undo,
  and keeps its ledger entry, so committing again does not write it twice.
- **Former members the import created** are removed with the step unless
  something else still refers to them. Their decision in `member_mappings`
  goes back to `{"action": "create"}` and, since 2026-11-24, keeps the
  `first_name` / `last_name` the reviewer typed (the commit now stores them
  beside the `user_id` it made), so a recommit creates them under that name
  rather than "Former member _number_". A decision committed before that date
  holds no name; retype it before committing again.
- **Shifts and seats the step reused** (rather than made) are left as they
  are. A member the roster moved to another seat goes back to the seat they
  had; a roster written before 2026-11-21 did not record it, so its moved
  members keep the roster's seat.
- **Files go with the records** _(2026-11-23)_. Undoing training queues the
  files attached to the imported records it deletes, and undoing drills queues
  the drill events' attachments, on `pending_file_deletions`
  (`historical_import_undone`) in the same transaction. The hourly sweep
  removes them and keeps a file another record still names. Before, the rows
  went and their files stayed on disk with nothing pointing to them.

API: `GET /integrations/historical-imports/{id}/undo` previews every step;
`POST /integrations/historical-imports/{id}/undo/{step}` (`admin`, `training`, `drills`,
`staffing`, `shifts`, `meetings`) undoes one. Both need `integrations.historical_import`.

## Training

Open _Set up training_. The subject, instructor and "taught the class" columns
are detected and can be changed.

- **Subjects.** Each distinct subject (spellings that differ only in case and
  punctuation count as one) can be mapped to a library course, and then takes
  that course's name, type and category, exactly as a Target Solutions record
  mapped to the course would. _Accept all suggestions_ maps every subject whose
  name closely matches a course. Everything else is imported as written, as
  continuing education.
- **Instructor.** The instructor column is kept as written. On a row the
  member taught, an instructor written as "me" (or left blank) becomes the
  member's name, and the record notes that they taught the class.
- **Training provider rows.** A row whose instructor names Target Solutions or
  Vector Solutions is checked against the records the provider sync already
  brought in. A synced record for the same member within a day means the row is
  left out. For rows nothing synced matches, choose once whether to import them
  or leave them out.

Company drills (the `CompanyDrill` flag) are imported as training records like
any other row. A date counts as a held drill when enough members logged it
(three by default, 1 to 50 allowed). Each held drill becomes one past, finalized
training session linked to the session attendance requirements chosen, with each
member's imported record attached, so the attendance grader counts it. The step
runs after the training commit; the ledger keys each session on
`drill:YYYY-MM-DD`, so a rerun creates nothing twice and re-links existing
sessions to the requirements chosen now. A date fewer members logged stays an
ordinary record.

## Business meetings

_(2026-12-15)_ Voting eligibility can require a share of business meetings
attended, and it reads only the `meetings` and `meeting_attendees` tables.
With no meeting held in a member's window it reports 100%, so a new
installation passed everyone. Step 8 turns the export's meeting attendance
into past meetings.

- **Column or schedule.** `meeting_settings` on the import holds the mode. In
  column mode a yes/no column marks a meeting row; `business_meeting`,
  `businessmeeting`, `bus_mtg`, `busmtg` and `meeting` are detected, then any
  header ending in `meeting`. In schedule mode a row counts on the chosen week
  (1 to 4, or the last) and weekday when its start and end overlap the window
  (default the second Monday, 20:00 to 21:00); an end at or before the start
  ran past midnight, and so does an end written past 24:00 (`3200`); a row
  with no times counts only if it routed as administrative hours.
- **One department date, one meeting** _(2026-12-20, #5484)_. Rows are grouped
  by the department date their meeting began: in column mode by the row's own
  start, otherwise by the schedule's window on the row's file date. A flagged
  row with no start joins the department date its file date's timed rows name
  (by the date as written, not one a start past 24:00 moved it to), or the
  window's when there are none or two. A meeting's span runs from its rows'
  first start to their last end; its date and times are the department's wall
  clock, as `MeetingsService.create_from_event` gives them.
- **Which dates.** The last 24 months, counted back from today on the
  department's calendar, unless **How far back** says otherwise
  (`meeting_settings.lookback_months`: 24, 36, 60, 120, or 0 for the whole
  file, from 1900) _(2026-12-31)_. A meeting already made stays if the setting
  is shortened later. Only dates at least `min_members` distinct
  members logged are taken (default 3, 1 to 50). A row whose member resolves to nobody
  the department has yet is skipped and counted; run this step after the
  hours steps that create former members.
- **What it writes.** Per date, a `business_meeting` event (or the one already
  there, see [above](#a-meeting-or-drill-in-both-files)) and a `business`
  meeting in `draft`, linked by `event_id`. Attendance rows carry
  `recorded_via = historical_import`: present for the members on the date's
  rows, absent for every other current member whose current stint
  (`current_stint_start`, the function the voting rule uses) had begun by the
  meeting's department date. Each meeting is created with
  `attendance_review = pending`, and **counts toward eligibility only once a
  secretary confirms it** _(owner decision, 2026-12-28; before, it counted at
  once)_. See
  [Past Meetings](Module-Elections#past-meetings-page-2026-12-28). Do it before
  the next election.
- **A date already on record is left alone.** A qualifying date that already
  has a `business` meeting the import did not make (one held live in The
  Logbook, or from another export) is listed in `already_held_dates` and not
  made again: the voting rule counts every meeting, so a second one would
  charge each member twice.
- **Ledger and reruns.** Each meeting is ledgered as `meeting`, keyed on its
  rows' earliest start in UTC (`meeting:YYYY-MM-DDTHH:MMZ`), or on its file
  date (`meeting:YYYY-MM-DD`) when no row wrote a start, as in every
  schedule-mode meeting. Neither is the department date, which moves with the
  department's zone; and an untimed meeting is not keyed on the schedule's
  times, which can be edited. A meeting counts as made if any of its keys is
  ledgered: its own, every row's start, and the file dates whose schedule
  window falls on its department date. So a meeting made in one mode,
  deleted, and read in the other is not made again. Its event is reached
  through `event_id` and is not ledgered, so the staffing roster's undo,
  which removes every `event` entry, never touches it. A rerun skips every
  ledgered meeting, including one the department has since deleted.
- **Accepted limitation** (owner, 2026-12-20): changing the department's own
  zone after a commit can import part of a meeting near midnight twice. Rows
  that move to the other date form a group without the ledgered start, match
  nothing, and a later commit makes a second meeting. Check imported meetings
  near midnight after a zone change and delete any duplicate. See
  `docs/KNOWN_LIMITATIONS.md`, "Historical Import — Business Meetings and the
  Department's Time Zone".
- **Undo.** Removes a meeting, its attendance and its event only when nothing
  has changed: the attendance still matches the snapshot stored in
  `results.meetings.snapshots` at commit (attendance rows carry no
  `updated_at`), no row is excused or waived, the meeting and event are not
  edited, its attendance was never confirmed or dismissed, and no action items, minutes, election or attendance waiver request
  refers to it or its event.

API (all need `integrations.historical_import`):
`GET /integrations/historical-imports/{id}/meetings`,
`PATCH /integrations/historical-imports/{id}/meeting-settings`,
`POST /integrations/historical-imports/{id}/meetings/commit` (audited as
`historical_import_meetings_committed`).
