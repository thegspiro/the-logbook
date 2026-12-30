# Clearance to staff, part 1: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An officer can mark a member not cleared to staff, the shift screens honour it, and the member is emailed why.

**Architecture:** One table of holds, one service that answers "is this member cleared on this day" from holds plus dated leave, and that answer read by every path that seats a member. Placing a hold locks the member's row, as seating does, so the two cannot pass each other.

**Tech Stack:** FastAPI, SQLAlchemy 2.1 async, Alembic, MySQL 8; React 19, TypeScript.

**Spec:** docs/superpowers/specs/2026-12-27-clearance-to-staff-design.md

## Global Constraints

- Every by-id query filters `organization_id`; free-text notes are `EncryptedText` and stay out of logs and audit data.
- Permission name: `members.confirm_clearance`. Granted to `fire_chief`, `deputy_chief`, `assistant_chief`.
- Members read "Not cleared to staff", never "inactive".
- No settings screen here; part 2 adds the switches with their readers.

## Review Focus

- Two officers placing the same hold at once: one row, second gets a 400.
- A hold placed while the member's sign-up is in flight: no crew seat survives.
- A leave with no end date: not cleared from its start date on.
- A member whose hold and leave overlap: ending one leaves them not cleared.
- An outreach sheet: a not-cleared member can still sign up.

### Task 1: The record, the permission and the migration

**Files:** Create `backend/app/models/staffing_hold.py`, `backend/alembic/versions/*_staffing_holds.py`; modify `backend/app/models/__init__.py`, `backend/app/core/permissions.py`, `docs/DATABASE_SCHEMA.md` (generated). Test `backend/tests/test_staffing_holds_migration.py`, `backend/tests/test_baseline_member_grants.py`.

**Produces:** `StaffingHold`, `HoldReason(IN_TRAINING, OUT_OF_COMPLIANCE, OFFICER_DECISION)`, `HoldState(PROPOSED, IN_EFFECT, DISMISSED, ENDED)`, `StaffingHold.open_key_for(user_id, reason, cause)`; `open_key` is unique and NULL once closed.

- [ ] Failing test: upgrade with seeded and department-made positions present grants the permission only to the three system rows; twice is a no-op; downgrade removes table and grant.
- [ ] Failing test: two open rows with one `open_key` raise `IntegrityError`; two closed rows do not.
- [ ] Implement, regenerate the schema doc, run the migration guards, commit.

### Task 2: The clearance answer

**Files:** Create `backend/app/services/staffing_clearance_service.py`; test `backend/tests/test_staffing_clearance_service.py`.

**Produces:**

- `Clearance(applies: bool, reasons: tuple[ClearanceReason, ...])` with `.cleared`, `.stops_crew_seat`, `.stops_training_seat`
- `StaffingClearanceService(db).on_day(org_id, user_id, day, *, lock=False) -> Clearance`
- `.for_members(org_id, user_ids, day) -> dict[str, Clearance]`
- `.place_hold(org_id, user_id, reason, note, officer) -> StaffingHold`, `.end_hold(org_id, user_id, hold_id, note, officer) -> StaffingHold`; both raise `ValueError` for self, a repeat, or a closed hold.

- [ ] Failing tests: none, one, two reasons; ending one of two; leave first day, last day, day after, open-ended; other organization's member not found; proposed hold does not count; self refused.
- [ ] Implement, run, commit.

### Task 3: Every path that seats a member

**Files:** Modify `scheduling_service.py` (`_validate_assignment_candidate`, `_officer_move_refusal`), `shift_eligibility_service.py` (`get_eligible_positions`, `get_eligible_positions_bulk`, `get_position_roster`), `endpoints/scheduling.py` (`signup_for_shift`). Test `backend/tests/test_not_cleared_shift_paths.py`; `backend/tests/test_shift_leave_signup.py` changes with the owner's new leave rule, in its own commit.

**Consumes:** Task 2.

- [ ] Failing test per path: signup, officer assign, naming a shift officer, swap, open pickup, standing claim generation. Each refuses a crew seat; an in-training hold still allows a training seat; an outreach sheet allows all.
- [ ] Failing test: sign-up on the leave's first and last day refused, the day before and after allowed.
- [ ] Implement, run the scheduling tests, commit.

### Task 4: Placing and ending a hold

**Files:** Create `backend/app/schemas/staffing_clearance.py`, `backend/app/api/v1/endpoints/staffing_clearance.py`, `backend/app/services/staffing_clearance_notices.py`; modify `api.py`, `email_policy.py`, email template files, `member_shift_release_service.py` (crew seats only). Test `backend/tests/test_staffing_clearance_endpoints.py`.

**Produces:** `GET /users/{id}/clearance`, `POST /users/{id}/clearance/holds`, `POST /users/{id}/clearance/holds/{hold_id}/end`. The placing response carries `email_sent` and `shifts_released`.

- [ ] Failing tests: 403 without the permission; member reads their own; another member without `members.manage` gets 403; note never in audit data; future crew seats released, outreach seats and a started shift kept; email sent though muted; no address returns `email_sent: false`.
- [ ] Implement, run, commit.

### Task 5: Leave gives back the shifts inside it

**Files:** Modify `endpoints/member_leaves.py`, `leave_request_service.py`, `member_shift_release_service.py` (`day_from`, `day_to`). Test `backend/tests/test_leave_releases_shifts.py`.

- [ ] Failing tests: only seats inside the dates go; extending releases the added days; a repeat releases nothing.
- [ ] Implement, run, commit.

### Task 6: The screens and the guide

**Files:** Create `frontend/src/components/member-profile/ClearanceSection.tsx` with its test and service; modify the member profile page, the roster row, `docs/training/01-membership.md`, `docs/training/03-scheduling.md`, `docs/UPGRADING.md` if the migration needs a step. Built after #5836 and #5846 merge, since both rework the profile.

- [ ] Failing tests: cleared, one reason, two reasons, no buttons without the permission or on one's own profile, email-not-sent warning.
- [ ] Implement, run typecheck, lint and tests, commit.
