# Historical Business Meetings in the Data Import — Design

_2026-12-15. Approved by the owner in conversation before this was written._

## Why

Voting eligibility can require a member to have attended a share of business
meetings over a look-back period (`voting_requires_meeting_attendance`,
`voting_min_attendance_pct`, `voting_attendance_period_months`, default 12).
The check reads only the `meetings` and `meeting_attendees` tables. When no
meeting was held in a member's window, `get_meeting_attendance_pct` reports
100%, so on a new installation every member passes the attendance rule until
the department has run the app for a year.

The Historical Data Import already brings in shifts, on-call time,
administrative hours, training, company drills and the staffing roster. A
meeting row in the old export lands as administrative hours, which count
toward hours but never toward meeting attendance. This design adds a step that
turns that history into meetings, so the attendance rule works from real
history on day one and the secretary can correct it.

## What the department sees

A new **6. Business meetings** section on the import's detail page, after
Company drills.

### Finding meeting dates — two modes

1. **Column.** A yes/no column marks a row as a business meeting. Header
   names such as `Meeting`, `BusinessMeeting`, `Business_Meeting` and
   `bus_mtg` are detected and pre-selected; the person running the import can
   pick another column. A row counts when the column is set, using the same
   `is_flag_set` reading the administrative and drill steps use.
2. **Schedule.** For files with no such column. Settings: which week of the
   month (1st to 4th, or last), weekday, start time and end time. Defaults:
   second Monday, 20:00 to 21:00, the department's time zone. A row on a
   scheduled date counts when its start and end overlap the window. A row with
   no start and end times counts only when it was routed as administrative
   hours.

Whichever mode is chosen, the rest is the same:

- **Look-back:** only dates within the last 24 months, counted back from the
  day the step is committed, in the department's time zone. Older rows are
  untouched and still import as hours, as today.
- **Minimum members:** a date becomes a meeting only when at least 3 distinct
  members logged it (adjustable 1 to 50, as company drills are). Dates below
  the minimum are listed in the preview, so the person can see what was left
  out and lower the minimum if those were real meetings.
- Rows whose member cannot be resolved are skipped the same way the drill step
  skips them, through the import's member resolver; a row naming a member
  the department does not have yet (one the import will create) counts only
  once an earlier step has created that member. The preview reports how many
  rows were skipped this way.

### Preview, before anything is written

- The number of meetings that will be created and the date range they cover.
- The dates that fell short of the minimum, with their member counts.
- Each member's attended count across the meetings found.
- Which dates already have a meeting from an earlier commit.

### Commit

For each qualifying date not already in the ledger:

- **A past Business Meeting event** (`EventType.BUSINESS_MEETING`) on that
  date. Its times are the schedule window in schedule mode. In column mode
  they are the earliest start and latest end among that date's rows, or the
  default window when the rows carry no times.
- **A meeting record** linked to the event (`Meeting.event_id`), type
  `business`, status `draft`, titled "Business Meeting" (the date is the meeting's own field). This is
  the same Event–Meeting pairing `MeetingsService.create_from_event` makes
  when a live meeting event is closed out. Draft is deliberate: an approved
  meeting cannot be deleted, and the secretary is expected to review these.
- **Attendance rows:**
  - Each member with a matching row is marked present.
  - Every other current member (`ACTIVE_ACCOUNT_STATUSES`) whose current stint
    had begun by the meeting date (`current_stint_start`, the function
    eligibility uses) is listed as absent. That is exactly the set the
    attendance rule would charge with the meeting, so the secretary can switch
    anyone to present or grant a waiver on the meeting itself without adding
    them first. Members away on leave are listed too; the rule already ignores
    meetings inside a leave, as it does for live meetings.
  - Rows written here carry `recorded_via = "historical_import"` (a new value
    in `AttendanceRecordedVia`, 17 characters, within the column's 20) and
    `recorded_by` the person who committed.
- **Eligibility:** imported meetings count as soon as they are committed,
  because the rule counts every meeting on record whatever its status. The
  voting rules are not changed.
- The hours on those rows still import as administrative hours through
  step 4. This step only adds the meetings.

### Re-running

Each date is entered in `imported_source_records` under a new
`ImportedRecordKind.MEETING` with the source id `meeting-YYYY-MM-DD`, and the
created event under the existing `EVENT` kind. A second commit skips every date
already in the ledger, so nothing is duplicated. Commits are serialized on the
import row, as the drill step's is.

### Undo

Undo is per step, as for the other steps (`STEP_MEETINGS = "meetings"` added to
`UNDOABLE_STEPS`). It removes a meeting and its event only if nobody has
touched them since the import. A meeting is touched when any of these holds:

- the meeting's or the event's `updated_at` is later than its ledger entry,
  the test the drill undo uses;
- its attendance differs from the snapshot taken at commit — a member's
  `present` changed, a row was added or removed, or a row holds a waiver.
  `meeting_attendees` has no `updated_at`, so the comparison is against a
  stored snapshot rather than a timestamp;
- it has minutes, action items or other child records.

Touched meetings are kept and listed in the undo preview by date, with their
ledger entries left in place so a re-run still skips them.

The snapshot is stored per meeting in `historical_imports.results["meetings"]`
as the present and absent member ids.

### Out of scope

- Minutes. The meetings have none, and none are created.
- Excused absences from the old file. Old exports carry none; the secretary
  grants them as waivers on the meeting.
- Meeting types other than business.
- Changing how eligibility counts meetings.

## Where it lives

| Layer     | Change                                                                                                                                                                                                                                                   |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Engine    | `historical_import_engine.py`: `MeetingSettings` (mode, column, week, weekday, start, end, min members, look-back months) with detect/from_stored/to_stored; pure helpers for the nth-weekday date, window overlap, row matching and `meeting_source_id` |
| Service   | `historical_import_service.py`: `meeting_settings`, `save_meeting_settings`, `_meeting_days`, `meeting_preview`, `commit_meetings`                                                                                                                       |
| Undo      | `historical_import_undo.py`: `STEP_MEETINGS`, `_plan_meetings`, `_delete_meetings`                                                                                                                                                                       |
| Models    | `ImportedRecordKind.MEETING`; `AttendanceRecordedVia.HISTORICAL_IMPORT`; a nullable JSON column `historical_imports.meeting_settings`                                                                                                                    |
| Migration | one revision adding `meeting_settings` (nullable, no backfill: absent means detect from the headers, as the other settings columns do)                                                                                                                   |
| API       | `GET /historical-imports/{id}/meetings`, `PATCH .../meeting-settings`, `POST .../meetings/commit`, behind `integrations.historical_import`; audit event `historical_import_meetings_committed`                                                           |
| Schemas   | `MeetingSettingsUpdate`, `MeetingPreview`, following the module's existing casing                                                                                                                                                                        |
| Frontend  | `pages/integrations/historicalImport/MeetingsSection.tsx` added to `HistoricalImportDetailPage.tsx`; service and types; `StepUndo` learns the step                                                                                                       |
| Docs      | `docs/training/16-integrations.md` and `wiki/Integration-Historical-Data-Import.md`: the new step; `docs/DATABASE_SCHEMA.md` regenerated                                                                                                                 |

## Risks and edge cases

- **A guessed schedule marks the wrong people present.** A daytime shift on
  the second Monday does not overlap 8 to 9 PM and is not counted. A late
  shift that runs through the evening would be, which the preview's per-member
  counts and the secretary's review are there to catch.
- **A meeting that moved.** A month whose meeting was held on another night
  falls short of the minimum or is missed entirely. Column mode is the remedy
  where the export has it; otherwise the secretary adds that meeting by hand.
- **Members hired after a date** are not listed for it, and the rule does not
  charge them with it.
- **Time zones.** Dates and window times are the department's wall clock,
  converted to UTC only for the event, as `create_from_event` does in reverse.
- **Volume.** At most 24 meetings times the roster; written in one transaction
  per commit.

## Testing

- Engine unit tests: the nth/last weekday of a month, window overlap at the
  edges, rows with no times, the column detection, the minimum and the 24-month
  cut-off.
- Service integration tests (`integration` marker): preview counts; commit
  writes events, meetings and attendance with the right present and absent
  sets; a second commit adds nothing; a member hired after a date is not
  listed; the eligibility percentage computed after commit reflects the
  history.
- Undo integration tests: an untouched meeting is removed with its event; one
  with a flipped attendance, a waiver, or an edited title is kept and listed.
- Migration test with an existing `historical_imports` row.
- Frontend tests for `MeetingsSection`: both modes, the preview, commit, and
  the short-of-minimum list.
- Each bug-shaped test is seen to fail before the code that passes it
  (Pitfall #37).
