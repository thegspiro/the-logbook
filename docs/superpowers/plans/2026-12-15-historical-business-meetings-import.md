# Historical Business Meetings Import — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a "6. Business meetings" step to the Historical Data Import that turns the old export's meeting attendance into past Business Meeting events and meeting records, so voting eligibility works from real history.

**Architecture:** Pure rules (settings, date matching) go in `historical_import_engine.py`. Preview and commit go in `historical_import_service.py`, modelled on the company-drill step (`_drill_days`, `drill_preview`, `commit_drills`). Undo goes in `historical_import_undo.py`, modelled on `_plan_drills`. A new `MeetingsSection.tsx` sits beside `DrillsSection.tsx`.

**Tech Stack:** FastAPI, SQLAlchemy 2 async, Alembic, pytest; React 19, TypeScript, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-15-historical-business-meetings-import-design.md`

## Global Constraints

- Look-back: 24 months, counted back from the commit day in the import's time zone (`record.timezone`).
- Minimum members: default 3, clamped 1–50. Reuse `DEFAULT_DRILL_MIN_MEMBERS` / `MAX_DRILL_MIN_MEMBERS` values; do not hardcode new numbers.
- Schedule defaults: week 2, weekday Monday (0), 20:00–21:00.
- Week values: 1, 2, 3, 4, or -1 for the last week of the month.
- Column spellings detected (after `normalize_header`): `business_meeting`, `businessmeeting`, `meeting`, `bus_mtg`, `busmtg`.
- Ledger: `ImportedRecordKind.MEETING = "meeting"`, with source id `meeting-YYYY-MM-DD`. The event goes under the existing `ImportedRecordKind.EVENT`, with source id `meeting-event-YYYY-MM-DD`.
- `AttendanceRecordedVia.HISTORICAL_IMPORT = "historical_import"`. Also add it to `ALL`.
- Meeting: `meeting_type=MeetingType.BUSINESS`, `status=MeetingStatus.DRAFT`, title `"Business Meeting"`. Event: `EventType.BUSINESS_MEETING`, title `"Business Meeting"`, description `f"Imported from {record.source_filename}"`, `requires_rsvp=False`, `send_reminders=False`, `attendance_finalized_at=now`.
- Absent roster: `User.status.in_(ACTIVE_ACCOUNT_STATUSES)` and `current_stint_start(member, periods)` is None or ≤ the meeting date. Use the same function eligibility uses; never re-derive it (Pitfall #29).
- Permission: `integrations.historical_import`. Audit event: `historical_import_meetings_committed`.
- Schemas in `schemas/historical_import.py` follow that module's casing. It has no `alias_generator`, so the wire is snake_case.
- Pitfalls: #12 (deep-copy `results`), #14 (every by-id read is org-scoped), #30b (DB tests marked `integration`), #33 (log once, with ids), #37 (see each test fail first), #40 (no import-time clock in tests).
- No `CHANGELOG.md` entry.

## Review Focus

1. **A meeting row whose member the import will create.** It is skipped, not crashed on, and counted as skipped in the preview. Test in Task 3.
2. **Re-commit after the secretary deleted an imported meeting.** The ledger keeps it from being recreated. Test in Task 3.
3. **A row spanning midnight** (start 19:00, end 01:00) still overlaps 20:00–21:00. **A row ending exactly at 20:00** does not. Test in Task 1.
4. **A month with five Mondays and week = -1** picks the fifth; week 4 picks the fourth. Test in Task 1.
5. **Undo after a waiver** keeps the meeting, the event and its ledger entries, and lists it by date. Test in Task 4.

---

### Task 1: Engine — meeting settings and date matching

**Files:**

- Modify: `backend/app/services/historical_import_engine.py`
- Test: `backend/tests/test_historical_import_engine.py` (new class `TestMeetingRules`, marked `unit`)

**Interfaces:**

- Produces:
  - `MEETING_MODE_COLUMN = "column"` and `MEETING_MODE_SCHEDULE = "schedule"`
  - `MEETING_LOOKBACK_MONTHS = 24`
  - `@dataclass(frozen=True) class MeetingSettings` with fields `mode: str`, `column: str`, `week: int = 2`, `weekday: int = 0`, `start: time = time(20)`, `end: time = time(21)`, `min_members: int = DEFAULT_DRILL_MIN_MEMBERS`. It has `from_stored(value: Any) -> MeetingSettings` (defensive; an invalid week, weekday or time falls back to its default; min_members is clamped) and `to_stored() -> Dict[str, Any]`, with times as `"HH:MM"`.
  - `detect_meeting_settings(headers: Sequence[str]) -> MeetingSettings`: column mode when a spelling matches, otherwise schedule mode.
  - `nth_weekday(year: int, month: int, weekday: int, week: int) -> date`
  - `is_scheduled_date(day: date, settings: MeetingSettings) -> bool`
  - `overlaps_window(start_cell: str, end_cell: str, settings: MeetingSettings) -> Optional[bool]`. Returns None when either cell does not parse (via `shift_engine.parse_clock`). An end at or before the start is read as the next day.
  - `is_meeting_row(raw: Mapping[str, Any], item: RoutedItem, settings: MeetingSettings) -> bool`. In column mode this is `is_flag_set(raw.get(column))`. In schedule mode it is `is_scheduled_date(item.local_date)` and then either the overlap is True, or there are no times and `item.record_type == HistoricalRecordType.ADMIN.value`.
  - `meeting_source_id(day: date) -> str` returns `f"meeting-{day.isoformat()}"`. `meeting_event_source_id(day)` returns `f"meeting-event-{day.isoformat()}"`.
  - `@dataclass class MeetingDay` with `day: date`, `user_ids: Set[str]`, `start_cells: List[str]`, `end_cells: List[str]` and `qualifies(min_members) -> bool` (len(user_ids) ≥ min).

- [ ] **Step 1: Write the failing tests**

```python
def test_nth_weekday_second_monday():
    assert engine.nth_weekday(2026, 12, 0, 2) == date(2026, 12, 14)

def test_nth_weekday_last_picks_fifth_monday():
    assert engine.nth_weekday(2026, 6, 0, -1) == date(2026, 6, 29)
    assert engine.nth_weekday(2026, 6, 0, 4) == date(2026, 6, 22)

def test_overlap_edges():
    s = engine.MeetingSettings(mode="schedule", column="")
    assert engine.overlaps_window("19:00", "20:00", s) is False
    assert engine.overlaps_window("20:59", "22:00", s) is True
    assert engine.overlaps_window("19:00", "01:00", s) is True
    assert engine.overlaps_window("", "21:00", s) is None

def test_schedule_row_without_times_counts_only_if_admin():
    # item on 2026-12-14, no start/end; ADMIN -> True, TRAINING -> False

def test_column_mode_reads_flag():
    # raw {"BusinessMeeting": "Y"} -> True; {"BusinessMeeting": ""} -> False

def test_detect_prefers_column_then_schedule():
    assert engine.detect_meeting_settings(["Date", "Business Meeting"]).mode == "column"
    assert engine.detect_meeting_settings(["Date", "Hours"]).mode == "schedule"

def test_from_stored_clamps_and_defaults():
    s = engine.MeetingSettings.from_stored({"mode": "schedule", "week": 9, "start": "bad", "min_members": 0})
    assert (s.week, s.start, s.min_members) == (2, time(20), 1)
    assert engine.MeetingSettings.from_stored(s.to_stored()) == s
```

- [ ] **Step 2: Run them and see them fail**

Run: `cd backend && python -m pytest tests/test_historical_import_engine.py -k Meeting -q`
Expected: FAIL with AttributeError (no `nth_weekday`).

- [ ] **Step 3: Implement the Produces list in `historical_import_engine.py`, after `drill_source_id`**

- [ ] **Step 4: Run the tests and see them pass, then run flake8**

Run: `cd backend && python -m pytest tests/test_historical_import_engine.py -q && flake8 app/services/historical_import_engine.py`
Expected: all pass, and flake8 prints nothing.

- [ ] **Step 5: Commit** — `feat(import): meeting date rules for the historical import`

### Task 2: Models and migration

**Files:**

- Modify: `backend/app/models/historical_import.py` (add `ImportedRecordKind.MEETING`; add column `meeting_settings: Mapped[Optional[dict[str, Any]]] = mapped_column(JSON, nullable=True)` after `training_settings`)
- Modify: `backend/app/models/meeting.py` (add `AttendanceRecordedVia.HISTORICAL_IMPORT`, included in `ALL`)
- Create: `backend/alembic/versions/20261215_<HHMM>_<rev>_historical_import_meeting_settings.py`
- Modify: `docs/DATABASE_SCHEMA.md` (regenerate it)
- Test: `backend/tests/test_alembic_migrations.py` already proves the chain. Add `backend/tests/test_historical_import_meeting_settings_migration.py` (`integration`).

**Interfaces:**

- Produces: `HistoricalImport.meeting_settings`, `ImportedRecordKind.MEETING`, `AttendanceRecordedVia.HISTORICAL_IMPORT`

Use the **repo-migrations** skill before writing the revision.

- `down_revision` is the current single head (`alembic heads`).
- Guard on the table and column existing (Pitfall #26).
- The column is nullable, with no backfill.
- Downgrade drops the column if it is present.

- [ ] **Step 1: Write the migration test.** Insert a `historical_imports` row at the previous revision. Upgrade, then assert the row survives with `meeting_settings IS NULL`. Downgrade, then assert the column is gone. Run it and see it fail (revision missing).
- [ ] **Step 2: Write the revision and model changes.** Run `cd backend && python scripts/generate_schema_docs.py`.
- [ ] **Step 3: Run the test, then the migration chain.** Run: `cd backend && python -m pytest tests/test_historical_import_meeting_settings_migration.py tests/test_alembic_migrations.py -q`. Expected: PASS.
- [ ] **Step 4: Commit** — `feat(import): store meeting settings on a historical import`

### Task 3: Service — settings, preview, commit

**Files:**

- Modify: `backend/app/services/historical_import_service.py`
- Test: `backend/tests/test_historical_import_meetings.py` (new file, `integration`). Model its fixtures on `tests/test_historical_import_drills.py`.

**Interfaces:**

- Consumes: Task 1 engine API; Task 2 models; `current_stint_start` from `app.services.membership_tier_service`; `MemberServicePeriod`; `ACTIVE_ACCOUNT_STATUSES`.
- Produces:
  - `meeting_settings(record) -> engine.MeetingSettings`: the stored settings, or detected from `record.headers`.
  - `async save_meeting_settings(organization_id: str, import_id: str, update: Dict[str, Any]) -> HistoricalImport`: merges the update over the current settings, writes `to_stored()` and commits. An unknown `column` raises `ValueError`.
  - `async _meeting_days(record, today: date) -> Tuple[engine.MeetingSettings, List[engine.MeetingDay], int]`: oldest first, limited to `today - 24 months ≤ day ≤ today`. The int is the count of meeting rows skipped because their member resolved to no `user_id`.
  - `async meeting_preview(record, *, offset=0, limit=100) -> Dict[str, Any]`, with keys:
    - `settings`, `headers`
    - `meeting_rows`, `meeting_dates`, `qualifying_dates`
    - `first_date`, `last_date` (of the qualifying dates)
    - `skipped_rows`, `meetings_created`
    - `short_dates: [{date, members}]`
    - `dates: [{date, members, meeting_created}]`, newest first and paged
    - `members: [{user_id, name, attended}]`, sorted by name
    - `can_commit`, `result`
  - `async commit_meetings(organization_id: str, import_id: str, committed_by: str) -> Dict[str, int]`, returning `{"meetings_created", "present", "absent"}`.
    - Lock the import with `get(..., for_update=True)`.
    - Raise `HistoricalImportNotReady("No date has enough members to count as a business meeting.")` when nothing qualifies.
    - Skip any date already in the ledger, whether or not the meeting still exists.
    - Per new date, create:
      - the Event, with times from the schedule window or the rows' earliest start and latest end, falling back to the window; local time converted to UTC with `ZoneInfo(record.timezone)`;
      - the Meeting, with `event_id`, date, local start and end times, and `created_by`;
      - a present `MeetingAttendee` per user in `day.user_ids`;
      - an absent one (`present=False`, `excused=False`) per roster member not present;
      - two ledger rows (MEETING → meeting.id, EVENT → event.id).
    - Write `results["meetings"] = {counts..., "committed_at", "committed_by", "snapshots": {meeting_id: {"present": sorted ids, "absent": sorted ids}}}`, merged into existing snapshots, on a `copy.deepcopy` of `record.results`.
    - Log `"Historical import {} made {} meetings for org {}"`.
  - `async _meeting_roster(org_id: str) -> List[Tuple[str, Optional[date]]]`: each current member's (user_id, `current_stint_start`). Load service periods in one query.

- [ ] **Step 1: Write the failing tests.** Each builds an import from a small CSV the way the drill tests do. Freeze "today" by passing it in, not by reading the clock at import (Pitfall #40).
  - `test_preview_counts_column_mode`: 4 meeting dates, one of them with 2 members. Assert `qualifying_dates == 3`, `short_dates == [{"date": d, "members": 2}]`, and the per-member `attended` counts.
  - `test_schedule_mode_ignores_daytime_rows`: a 08:00–16:00 shift on the second Monday is not counted; a 19:30–21:15 row is.
  - `test_rows_older_than_24_months_are_left_out`
  - `test_member_to_be_created_is_skipped_and_counted`: `skipped_rows == 1`, with no error.
  - `test_commit_writes_event_meeting_and_attendance`: event type, meeting status DRAFT, `meeting.event_id == event.id`, the present and absent sets, `recorded_via == "historical_import"`.
  - `test_member_hired_after_date_not_listed`
  - `test_second_commit_creates_nothing`: counts are 0 and the row counts are unchanged.
  - `test_deleted_meeting_not_recreated`
  - `test_eligibility_reads_imported_history`: after the commit, `MembershipTierService.get_meeting_attendance_pct` for a member who attended 1 of 3 returns ≈33.3, not 100.
  - `test_other_org_cannot_commit`: the import id under another org raises not-found.
- [ ] **Step 2: Run them and see them fail.** Run: `cd backend && python -m pytest tests/test_historical_import_meetings.py -q`. Expected: FAIL (AttributeError, `meeting_preview`).
- [ ] **Step 3: Implement the Produces list**
- [ ] **Step 4: Run them and see them pass; run flake8 on the file**
- [ ] **Step 5: Commit** — `feat(import): business meetings from the historical export`

### Task 4: Undo

**Files:**

- Modify: `backend/app/services/historical_import_undo.py`
- Test: `backend/tests/test_historical_import_undo.py` (new class `TestMeetingsUndo`, `integration`)

**Interfaces:**

- Consumes: the Task 3 ledger and `results["meetings"]["snapshots"]`.
- Produces:
  - `STEP_MEETINGS = "meetings"`, added to `UNDOABLE_STEPS`
  - `_plan_meetings(record, plan)`
  - `_delete_meetings(org_id, plan) -> int`, which deletes attendees, then meetings, then events

A meeting is **kept** when any of these holds:

- `Meeting.updated_at` or the event's `updated_at` is later than the ledger entry (`changed_since`);
- the current attendee set differs from the snapshot (ids or `present`);
- any attendee has `waiver_reason`;
- the meeting has action items, or a minutes row points at it.

A kept meeting goes in `plan.kept` with the label `"Business Meeting " + date`, and its ledger rows stay. Removed ones also lose their ledger rows and their snapshot entry.

- [ ] **Step 1: Write the failing tests:**
  - `test_untouched_meeting_removed_with_event`
  - `test_flipped_attendance_kept`
  - `test_waiver_kept`
  - `test_edited_title_kept`
  - `test_undo_then_recommit_recreates_removed_only`
- [ ] **Step 2: Run them and see them fail** (unknown step `meetings`)
- [ ] **Step 3: Implement**
- [ ] **Step 4: Run them, together with the existing undo tests, and see them pass**
- [ ] **Step 5: Commit** — `feat(import): undo the business meetings step`

### Task 5: API and schemas

**Files:**

- Modify: `backend/app/schemas/historical_import.py`. Add:
  - `MeetingSettingsView`
  - `MeetingSettingsUpdate`, with all fields optional and validation for mode, week ∈ {1,2,3,4,-1}, weekday 0–6, `HH:MM` times, start < end, and min_members 1–50
  - `MeetingDateView`
  - `MeetingMemberView`
  - `MeetingPreview`, mirroring the Task 3 keys
- Modify: `backend/app/api/v1/endpoints/historical_import.py`. Add:
  - `GET /{import_id}/meetings`
  - `PATCH /{import_id}/meeting-settings`
  - `POST /{import_id}/meetings/commit`

  Copy the shape of the drill endpoints, including the error mapping (`HistoricalImportNotReady` → 409 as drills does, `ValueError` → 400 via `safe_error_detail`) and `log_audit_event`.

- Test: in `backend/tests/test_historical_import_meetings.py`, add `TestMeetingEndpoints`:
  - 403 without the permission
  - 422 on `week=7`
  - PATCH then GET round-trips
  - commit returns the preview with `result` set
- Run `python3 scripts/check_endpoint_permissions.py --strict` from the repo root.

- [ ] **Step 1:** Write the failing tests. **Step 2:** See them fail. **Step 3:** Implement. **Step 4:** Run them and the endpoint permission check. **Step 5:** Commit — `feat(import): business meetings endpoints`

### Task 6: Frontend section

**Files:**

- Modify: `frontend/src/modules/integrations/types/historicalImport.ts`. Add `MeetingSettings`, `MeetingSettingsUpdate`, `MeetingPreview`, and `MEETINGS: 'meetings'` in `HistoricalUndoStep`.
- Modify: `frontend/src/modules/integrations/services/historicalImportApi.ts`. Add:
  - `getMeetingPreview(importId, params)`
  - `updateMeetingSettings(importId, payload)`
  - `commitMeetings(importId)`

  All with `timeout: 0`, as the drill calls have.

- Create: `frontend/src/pages/integrations/historicalImport/MeetingsSection.tsx` and `MeetingsSection.test.tsx`
- Modify: `frontend/src/pages/integrations/historicalImport/HistoricalImportDetailPage.tsx`. Render `<MeetingsSection detail={detail} />` after `DrillsSection`, with a `StepUndo` for `meetings` (noun `"business meetings"`).

The section's layout follows `DrillsSection.tsx`:

- Heading "6. Business meetings", with one sentence on why: voting eligibility.
- A mode radio: "A column marks meetings" or "Meetings follow a schedule".
- Column mode: a column select from `headers`.
- Schedule mode:
  - a week select: First, Second, Third, Fourth, Last
  - a weekday select
  - two `type="time"` inputs
- A minimum-members number input.
- Settings save on change through `updateMeetingSettings`.
- The summary: "N meetings from {first} to {last}", formatted with `formatDate(…, tz)`.
- A short-dates list.
- A members table, using `rwd-table` with `data-label` on every cell.
- The commit uses `useConfirm()`, with confirm label "Create meetings" and a message saying the meetings count toward voting eligibility right away and that the secretary can correct attendance and grant waivers.
- Form controls use the `form-*` utilities (Pitfall #17).

- [ ] **Step 1: Write the failing tests:**
  - renders column mode with the detected column
  - switching to schedule shows the four controls and sends `{mode: 'schedule'}`
  - shows the meeting count and the short dates
  - commit asks for confirmation, then calls `commitMeetings`

  Reset the mocks in `beforeEach` (Pitfall #28).

- [ ] **Step 2: See them fail.** Run: `cd frontend && npx vitest run src/pages/integrations/historicalImport/MeetingsSection.test.tsx`
- [ ] **Step 3: Implement**
- [ ] **Step 4: Check them.** Run the test, then `npm run typecheck` and `npm run lint` in `frontend/`. Expected: all clean.
- [ ] **Step 5: Commit** — `feat(import): business meetings section on the import page`

### Task 7: Documentation and the full gate

**Files:**

- Modify: `docs/training/16-integrations.md`. Under "## Historical Data Import", add a "Business meetings" subsection: the two modes, the 24-month and 3-member rules, what is created, that meetings count toward eligibility at once, and how undo keeps corrected meetings.
- Modify: `wiki/Integration-Historical-Data-Import.md`, with the same content in wiki style.
- Add a screenshot placeholder in the HTML-comment form for the new section.

- [ ] **Step 1:** Write the docs. Run Prettier from the repo root.
- [ ] **Step 2: The full gate:**
  - `cd backend && python -m pytest tests/test_historical_import*.py tests/test_alembic_migrations.py -q`
  - `cd frontend && npx vitest run src/pages/integrations/historicalImport`
  - `npm run typecheck`
  - `npm run lint`
  - `flake8` on the changed Python
- [ ] **Step 3: Commit, push and open the PR.** Name the new migration in the Summary, and add an entry to `docs/UPGRADING.md` only if the migration could stop a boot. A nullable column add should not.
