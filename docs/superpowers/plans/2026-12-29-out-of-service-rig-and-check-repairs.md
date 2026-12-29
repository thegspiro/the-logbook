# Out-of-Service Rigs on Shifts, and Repairs From Failed Checks — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Shifts warn when their rig cannot respond to calls, schedulers are
emailed when a rig goes down, and a failed equipment check offers one-tap
"Open a repair" and "Take the rig out of service".

**Architecture:** The rig's status reaches shifts through the shared
apparatus display map that shift enrichment already uses, so every shift
response gains one computed field. The schedulers' notice fires from the
apparatus status writers on the available → unavailable transition. A new
equipment-check endpoint opens a maintenance record linked to the check; the
out-of-service action reuses the existing status-change endpoint.

**Tech Stack:** FastAPI, SQLAlchemy 2.1 async, Alembic, pytest (MariaDB);
React 19, TypeScript strict, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-29-out-of-service-rig-and-check-repairs-design.md`

## Global Constraints

- "Cannot respond to calls" means `ApparatusStatus.is_available is False`. Never match a status by name or code.
- Only a full `Apparatus` has a status. A shift on a `BasicApparatus` (`models/training.py:5534`) never warns and never errors.
- Warn, never block: no change to sign-up, assignment or seat validation.
- Schedulers' email recipients: `duty_holders(users, "scheduling.manage")` (`api/dependencies.py:651`), active accounts only, email gated by `member_receives_email(..., EmailKind.SCHEDULING_DUTIES, required)`, one message per recipient, plus in-app copies via `add_in_app_copies`. Model the send on `SchedulingService.notify_generation_skips` (`services/scheduling_service.py`).
- Email window: shifts on that rig with `start_time` in `[now, now + 14 days)` and `cancelled_at IS NULL`. No such shifts → no email, no in-app copy.
- The email fires only when the previous status was available (or none) and the new one is not. Unavailable → unavailable, a re-submit of the same status, and any return to service send nothing.
- No SMS (Pitfall #18).
- Status reason on a shift is shown only to a viewer holding `apparatus.view`, `apparatus.edit`, `apparatus.manage` or `apparatus.maintenance`; otherwise `reason` is `None`. Fail closed: a code path that does not set the viewer flag gets no reason.
- "Open a repair" permission: `apparatus.maintenance`, `apparatus.edit` or `apparatus.manage`. "Take the rig out of service" reuses `PATCH`/`POST /apparatus/{id}/status` (whatever `endpoints/apparatus.py:646` is), which needs `apparatus.edit` or `apparatus.manage`.
- Neither action happens automatically. The deficiency flag rule (`_update_apparatus_deficiency`, EC2-20) is unchanged.
- Org-scope every by-id read (Pitfall #14); log messages formatted once (Pitfall #33); no `CHANGELOG.md` entry.
- Response casing: follow each module's existing choice (`grep alias_generator=to_camel` in the schema file) — scheduling and equipment-check frontends already map their own module's shape.
- Copy, exact:
  - shift notice: `{unit} is {status name} since {date}` and, when the reason is present, `: {reason}` appended. Example: "Engine 1 is Out of Service since Dec 28: pump leak". Date formatted in the department timezone with `formatCalendarDate(..., { month: 'short', day: 'numeric' })`.
  - email subject: `{unit} is {status name}: {n} shift(s) in the next 14 days` (singular "shift" for 1).
  - repair description first line: `Found on the {template name} check, {check date}:` then one `- {item}` line per failed item, ` (out of service)` appended for out-of-service ones.
  - prefilled out-of-service reason: `Out of service after the {template name} check: {item}, {item}`.

## Review Focus

1. A shift on a `BasicApparatus`, or on an `Apparatus` with no status record — renders with no warning and no 500. (Task 1 test `test_basic_apparatus_shift_has_no_warning`.)
2. A rig moved from Out of Service to In the Shop (both unavailable), or the same status saved twice — no second email. (Task 2 tests `test_unavailable_to_unavailable_sends_nothing`, `test_same_status_twice_sends_once`.)
3. Two taps on "Open a repair" for the same check — one maintenance record. (Task 3 test `test_second_request_returns_the_same_repair`.)
4. A check id or rig from another organization — 404, nothing written. (Task 3 test `test_other_org_check_is_404`.)
5. A member without any apparatus permission reading the schedule — sees the warning without the reason. (Task 1 test `test_reason_withheld_without_apparatus_permission`.)

---

### Task 1: Shift responses carry the rig's unavailable status

**Files:**

- Modify: `backend/app/utils/apparatus_ref.py` (`ApparatusDisplay`, `resolve_apparatus_display_map`)
- Modify: `backend/app/schemas/scheduling.py` (`ShiftResponse`, new `ShiftApparatusUnavailable`)
- Modify: `backend/app/services/scheduling_service.py` (`_enrich_shift_dict`, new attribute)
- Modify: the scheduling endpoints that return `ShiftResponse` lists or details (find with `grep -n "ShiftResponse" backend/app/api/v1/endpoints/scheduling*.py`)
- Test: `backend/tests/test_shift_apparatus_unavailable.py` (integration)

**Interfaces:**

- Produces: `ApparatusDisplay.unavailable: Optional[ApparatusUnavailable]`, where `ApparatusUnavailable` is a frozen dataclass in `apparatus_ref.py` with `status_name: str`, `since: Optional[datetime]` (from `Apparatus.status_changed_at`), `reason: Optional[str]` (from `Apparatus.status_reason`). Set only for a full `Apparatus` whose `status_record.is_available is False`.
- Produces: `ShiftResponse.apparatus_unavailable: Optional[ShiftApparatusUnavailable] = None` with fields `status_name: str`, `since: Optional[datetime]`, `reason: Optional[str] = None`.
- Produces: `SchedulingService.show_apparatus_status_reason: bool = False` (instance attribute). `_enrich_shift_dict` copies `reason` only when it is `True`.
- Produces: `viewer_sees_apparatus_status_reason(user) -> bool` in `scheduling_service.py` (or the endpoint module), true for the four permissions in Global Constraints.

- [ ] **Step 1: Write the failing tests** (`pytestmark = pytest.mark.integration`)
  - `test_unavailable_rig_warns_on_shift`: shift on an `Apparatus` whose status has `is_available=False`, `status_reason="pump leak"`, `status_changed_at` set; a viewer with `apparatus.view` gets `apparatus_unavailable == {"status_name": "Out of Service", "since": <that time>, "reason": "pump leak"}` from the shift detail endpoint and from the schedule list endpoint.
  - `test_available_rig_has_no_warning`: `is_available=True` → `apparatus_unavailable is None`.
  - `test_reason_withheld_without_apparatus_permission`: a member with only scheduling view gets the warning with `reason is None`.
  - `test_basic_apparatus_shift_has_no_warning`: shift on a `BasicApparatus` → `None`, 200.
  - `test_other_org_status_not_read`: the apparatus id resolves only in-org (an `Apparatus` with the same id pattern in another org leaves the field `None`).
- [ ] **Step 2: Run** `cd backend && python -m pytest tests/test_shift_apparatus_unavailable.py -v` — expect FAIL (no field).
- [ ] **Step 3: Implement.** In `resolve_apparatus_display_map`, add `selectinload(Apparatus.status_record)` and fill `unavailable`. In `_enrich_shift_dict`, set `shift_dict["apparatus_unavailable"]` from `apparatus_map[aid].unavailable` (dict with `reason` blanked unless the flag is set); set it to `None` on the else branch. In each endpoint returning shifts, set `service.show_apparatus_status_reason = viewer_sees_apparatus_status_reason(current_user)` before the call.
- [ ] **Step 4: Run** the new tests, then `python -m pytest tests -k "scheduling or shift" -x -q` — expect PASS.
- [ ] **Step 5: Commit** `Show a rig's out-of-service status on its shifts`.

### Task 2: Email schedulers when a rig goes out of service

**Files:**

- Create: `backend/app/services/apparatus_unavailable_notice.py`
- Modify: `backend/app/services/apparatus_service.py` (`change_apparatus_status` at ~984, and the other status writers that change `status_id` — the `ApparatusStatusHistory(` sites at ~601, ~864, ~1139; skip creation and archiving, see Step 3)
- Test: `backend/tests/test_apparatus_unavailable_notice.py` (integration)

**Interfaces:**

- Produces: `async def notify_schedulers_rig_unavailable(db: AsyncSession, organization_id: str, apparatus: Apparatus, status: ApparatusStatus) -> int` — returns the number of schedulers notified (0 when no shifts in the window). Action URL per shift `/scheduling?shift={shift_id}`; the email lists up to 20 shifts by start date/time in the department timezone, then "…and N more".
- Produces: `def went_unavailable(previous: Optional[ApparatusStatus], new: ApparatusStatus) -> bool` — `new.is_available is False and (previous is None or previous.is_available)`.

- [ ] **Step 1: Write the failing tests**
  - `test_going_out_of_service_emails_schedulers`: two `scheduling.manage` holders, one plain member; rig has shifts at +1 day and +13 days, one at +15 days, one cancelled at +2 days, one at −1 day. Change status to an unavailable one via `ApparatusService.change_apparatus_status`. Assert two emails sent (patch `EmailService.send_email`), each to one address, subject `"E1 is Out of Service: 2 shifts in the next 14 days"`, body lists exactly the +1 and +13 day shifts; two in-app copies.
  - `test_unavailable_to_unavailable_sends_nothing`.
  - `test_same_status_twice_sends_once`.
  - `test_return_to_service_sends_nothing`.
  - `test_no_shifts_in_window_sends_nothing`.
  - `test_went_unavailable` (unit, `@pytest.mark.unit` class) covering the four transitions.
- [ ] **Step 2: Run** — expect FAIL (module missing).
- [ ] **Step 3: Implement.** Read the previous `status_record` before the write; after the commit, call the notifier inside `try/except Exception` that logs and never fails the status change (the status change is the record; a lost email is logged). Apparatus creation and archiving do not notify: a new rig has no shifts, an archived one is a retirement, not an outage — state this in a comment.
- [ ] **Step 4: Run** the tests and `python -m pytest tests -k apparatus -x -q` — PASS.
- [ ] **Step 5: Commit** `Email schedulers when a rig with upcoming shifts goes out of service`.

### Task 3: Open a repair from a failed check

**Files:**

- Create: migration via `cd backend && alembic revision -m "link apparatus maintenance to equipment check"`
- Modify: `backend/app/models/apparatus.py` (`ApparatusMaintenance.equipment_check_id`)
- Modify: `backend/app/schemas/organization.py` (`EquipmentCheckAlertSettings.repair_maintenance_type_id`) and the save path in `services/organization_service.py` (validate the id)
- Modify: `backend/app/schemas/equipment_check.py` (request/response), `backend/app/services/equipment_check_service.py` (new method; failure alert `action_url` and copy), `backend/app/api/v1/endpoints/equipment_check.py` (new endpoint)
- Test: `backend/tests/test_check_repair.py` (integration), migration guard tests

**Interfaces:**

- Produces: column `apparatus_maintenance.equipment_check_id String(36) NULL`, FK `shift_equipment_checks.id ondelete="SET NULL"`, indexed. Migration guards the table's existence (Pitfall #26), is idempotent, and its downgrade drops FK, index and column.
- Produces: `EquipmentCheckAlertSettings.repair_maintenance_type_id: Optional[str] = None`; saving a value not naming a maintenance type in the org (or a system type, `organization_id IS NULL`) → 400 `"That maintenance type is not available."`
- Produces: `POST /equipment-checks/checks/{check_id}/repair`, body `CheckRepairRequest { maintenance_type_id: Optional[str] = None }`, response `CheckRepairResponse { maintenance_id: str, apparatus_id: str, created: bool }`. Permissions per Global Constraints; endpoint docstring states them (`scripts/check_endpoint_permissions.py --strict`).
- Produces: `async def open_repair_from_check(self, check_id: str, organization_id: str, created_by: str, maintenance_type_id: Optional[str]) -> tuple[ApparatusMaintenance, bool]` on `EquipmentCheckService`.
- Failure alert `action_url` becomes `/inventory/checklists/apparatus/{apparatus_id}?tab=findings`, and its body adds the line `Open a repair or take the rig out of service from its Findings tab.`

- [ ] **Step 1: Write the failing tests**
  - `test_opens_repair_listing_failed_items`: a check with one `fail` and one `out_of_service` item → 201-style response `created=True`; the record's `apparatus_id` is the check's rig, `equipment_check_id` the check, `maintenance_type_id` the configured setting, `description` equal to the exact copy in Global Constraints.
  - `test_second_request_returns_the_same_repair`: second POST → same `maintenance_id`, `created=False`, one row. A repair already completed does not count: a third POST after completing it creates a new one.
  - `test_body_type_overrides_setting` and `test_no_type_anywhere_is_400` (`"Choose a repair type."`).
  - `test_passing_check_is_400` (`"This check found nothing to repair."`).
  - `test_basic_apparatus_check_is_400` (`"Repairs are recorded on apparatus in the Apparatus module."`).
  - `test_other_org_check_is_404`; `test_other_org_type_is_400`.
  - `test_member_without_permission_is_403`.
  - `test_failure_alert_links_to_findings_tab` — the in-app notification's `action_url`.
  - Settings: `test_repair_type_setting_rejects_foreign_type`.
  - Migration: upgrade on a table that already holds a maintenance row keeps it with `equipment_check_id IS NULL` (Pitfall #35).
- [ ] **Step 2: Run** — expect FAIL.
- [ ] **Step 3: Implement.** Concurrency: lock the check row (`with_for_update()`) before looking for an existing open repair, so two taps cannot both create (Pitfall #27, #36). Audit event `apparatus.repair_opened_from_check` via `log_audit_event` with ids only.
- [ ] **Step 4: Run** the new tests, `tests/test_alembic_migrations.py`, `tests/test_migration_create_all_tables.py`, `python -m pytest tests -k "equipment_check or apparatus" -x -q`, then from the repo root `python3 scripts/check_endpoint_permissions.py --strict` and `cd backend && python scripts/generate_schema_docs.py` — PASS / regenerated.
- [ ] **Step 5: Commit** `Open a repair from a failed equipment check`.

### Task 4: The shift warning on screen

**Files:**

- Create: `frontend/src/modules/scheduling/components/ApparatusUnavailableNotice.tsx` (+ `.test.tsx`)
- Modify: `frontend/src/modules/scheduling/services/api.ts` and the shift type it maps to (field `apparatusUnavailable?: { statusName: string; since: string | null; reason: string | null } | null`)
- Modify: `frontend/src/pages/scheduling/ShiftDetailPanel.tsx`, `pages/scheduling/board/DayDetailPanel.tsx`, `pages/scheduling/board/PhoneDaySheet.tsx`, `pages/scheduling/OpenShiftsTab.tsx`; `ShiftBoard.tsx` shows a compact marker (icon with the same text as `aria-label`/`title`) on the shift chip.

**Interfaces:**

- Consumes: Task 1's `apparatus_unavailable`.
- Produces: `ApparatusUnavailableNotice: React.FC<{ unitLabel: string; unavailable: ShiftApparatusUnavailable; compact?: boolean }>` — full form is an `alert-warning` block with `role="note"` and the exact copy; `compact` renders the icon marker.

- [ ] **Step 1: Write the failing tests**: renders "Engine 1 is Out of Service since Dec 28: pump leak"; omits ": …" when `reason` is null; omits "since …" when `since` is null; compact form exposes the full sentence as its accessible name; `ShiftDetailPanel` renders the notice when the shift carries the field and not otherwise.
- [ ] **Step 2: Run** `cd frontend && npx vitest run src/modules/scheduling/components/ApparatusUnavailableNotice.test.tsx` — FAIL.
- [ ] **Step 3: Implement**, `const tz = useTimezone()` for the date.
- [ ] **Step 4: Run** the tests, `npm run typecheck`, `npx eslint` on changed files — PASS.
- [ ] **Step 5: Commit** `Warn on a shift whose rig is out of service`.

### Task 5: Repair and out-of-service buttons, and the repair type setting

**Files:**

- Modify: `frontend/src/modules/inventory/pages/ApparatusDetailPage.tsx` (Findings tab; honour `?tab=findings`)
- Modify: `frontend/src/modules/inventory/services/equipmentCheckApi.ts` (`openRepair(checkId, maintenanceTypeId?)`)
- Modify: `frontend/src/modules/scheduling/components/SchedulingNotificationsPanel.tsx` (repair type select, listing the department's maintenance types)
- Test: `ApparatusDetailPage.test.tsx` (extend or create), `SchedulingNotificationsPanel.test.tsx`

**Interfaces:**

- Consumes: Task 3's endpoint and setting; the existing apparatus status-change service call and status list (find the existing status-change UI in `modules/apparatus` and reuse its service call).
- The Findings tab shows, when the rig's latest check with findings exists: **Open a repair** (needs one of the Task 3 permissions) and **Take the rig out of service** (needs `apparatus.edit` or `apparatus.manage`; hidden while the rig is already unavailable). Each button is absent, not disabled, without the permission.
- Open a repair: POST for the latest check carrying findings; on `created` toast "Repair opened" with a link to the rig's maintenance list; on `created=false` toast "A repair is already open for this check"; on the 400 "Choose a repair type." open a `PromptDialog`-style select of maintenance types and retry with the chosen id.
- Take the rig out of service: a `ConfirmDialog`-style dialog with a status select limited to statuses where `isAvailable === false` (preselect the system `out_of_service` default when present) and the reason prefilled with the exact copy; confirm calls the status change.

- [ ] **Step 1: Write the failing tests**: buttons shown/absent by permission; repair POST called with the latest finding check's id; the "already open" toast; the type picker path; the out-of-service dialog preselects the out-of-service status and prefills the reason; `?tab=findings` opens that tab; the settings panel saves `repair_maintenance_type_id`.
- [ ] **Step 2: Run** them — FAIL.
- [ ] **Step 3: Implement**, `useConfirm`/`PromptDialog` per Pitfall #16, `form-*` utilities per Pitfall #17.
- [ ] **Step 4: Run** the tests, `npm run typecheck`, `npm run lint` — PASS.
- [ ] **Step 5: Commit** `Offer a repair and out-of-service from a rig's findings`.

### Task 6: Documentation and the completion gate

**Files:**

- Modify: the apparatus and scheduling module docs under `docs/` (find with `ls docs | grep -iE "apparatus|scheduling"`), `docs/KNOWN_LIMITATIONS.md` (a `BasicApparatus` has no status, so its shifts never warn; the email covers the 14 days after the change only — a shift added later to a down rig gets the on-screen warning but no email).

- [ ] **Step 1:** Write the doc changes.
- [ ] **Step 2:** Run the completion gate: `cd backend && flake8` on changed files, the Task 1–3 tests, `cd frontend && npm run typecheck && npm run lint`, the Task 4–5 Vitest files, `sh scripts/check-migration-heads.sh`.
- [ ] **Step 3: Commit** `Document out-of-service warnings and repairs from checks`.
