# Monthly Training Emails Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Send a member summary, a training officer report and a chief's
escalation on the 1st of each month, graded as of the previous month's last
day, each switchable per department and optionally made mandatory.

**Architecture:** A daily scheduled task builds one `MonthlyReport` per
department per period from the shared grader (`grade_org_members`), derives
each unmet requirement's start date from dates the grader and two small tables
hold, renders three emails with `email_theme.build_shell`, and sends each at
most once through a claim table. Settings live on `ComplianceConfig`;
mandatory-ness is the existing department email policy.

**Tech Stack:** FastAPI, SQLAlchemy 2 async, Alembic, pytest; React 19 +
TypeScript, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-05-monthly-training-emails-design.md`

## Global Constraints

- Every standing, status and progress figure comes from
  `training_compliance.grade_org_members`; nothing re-derives compliance
  (CLAUDE.md #29).
- Every requirement is graded as of the period's last day, whatever its
  `include_current_month` (spec "One as-of date for every requirement").
- Days out of compliance count from the lapse date itself; `grace_period_days`
  is not applied.
- Email only (#18). Recipients by position via
  `position_recipients.current_holder_ids`; never typed addresses.
- Opt-outs resolved by `email_policy.member_receives_email(prefs, kind,
department_required_kinds(org))`.
- Each email sent at most once per (org, kind, period, recipient): claim and
  commit, send, delete the claim on a reported failure (#36).
- Sends only on department dates day 1–7 of the month following the period
  (`SEND_WINDOW_DAYS = 7`); later, the period is skipped and logged.
- All three emails default **off** (`monthly_emails` NULL).
- Migration is additive: one nullable column on `training_requirements`, one
  nullable JSON column on `compliance_configs`, two new tables; each step
  guarded on table/column existence (#26).
- Tests touching `db_session` are `@pytest.mark.integration` (#30b); no clock
  read at import (#40); log calls formatted once (#33).
- No `CHANGELOG.md` entry. `docs/UPGRADING.md` and
  `docs/DATABASE_SCHEMA.md` updated.
- `escalate_after_days`: integer 0–365 or null.
  `expiring_within_days`: integer 1–365, default 90.

## Review Focus

1. **A department with a requirement whose `include_current_month` is off** —
   the email must show the member graded through the period's last day, not a
   month earlier (Task 5 test `test_flag_off_requirement_graded_through_last_day`).
2. **A period with no one to escalate** — the chief receives nothing at all, not
   an empty email (Task 7 `test_no_chief_email_when_nothing_to_report`).
3. **A recipient who holds two positions** (training officer and chief, or two
   listed officer positions) — one officer report, one chief email, never two
   of the same (Task 7 `test_one_email_per_kind_for_a_member_in_two_positions`).
4. **The scheduler restarting mid-run, or running twice on the 1st** — nobody
   gets a second copy (Task 7 `test_second_run_sends_nothing`).
5. **A member with no applicable requirements** — their summary says so, and
   does not read "all requirements met" (#29 corollary; Task 6
   `test_member_with_no_requirements_reads_not_applicable`).

---

### Task 1: Schema — columns, tables, migration

**Files:**

- Modify: `backend/app/models/training.py` (`TrainingRequirement`; new `TrainingUnmetSince`)
- Modify: `backend/app/models/compliance_config.py` (`ComplianceConfig`; new `MonthlyTrainingEmailSend`)
- Create: `backend/alembic/versions/20261207_0900_e4a7c2b9d1f3_monthly_training_emails.py` (down_revision `c9f4b7e2a6d3`; re-check `alembic heads` before writing)
- Modify: `docs/DATABASE_SCHEMA.md` (regenerate)
- Test: `backend/tests/test_monthly_training_emails_migration.py`

**Interfaces — Produces:**

- `TrainingRequirement.escalate_after_days: Mapped[Optional[int]]` (Integer, nullable).
- `ComplianceConfig.monthly_emails: Mapped[Optional[dict]]` (JSON, nullable).
- `TrainingUnmetSince` — table `training_unmet_since`: `id` (String 36 PK), `organization_id` (FK organizations CASCADE), `user_id` (FK users CASCADE), `requirement_id` (FK training_requirements CASCADE), `unmet_since: date` NOT NULL, `created_at`. `UniqueConstraint("user_id", "requirement_id", name="uq_training_unmet_since")`.
- `MonthlyTrainingEmailSend` — table `monthly_training_email_sends`: `id`, `organization_id` (FK CASCADE), `kind` String(40), `period` String(7), `recipient_key` String(36) NOT NULL (no FK, comment says why), `status` String(10) NOT NULL default `"claimed"`, `sent_at` nullable, `summary` JSON nullable, `created_at`. `UniqueConstraint("organization_id", "kind", "period", "recipient_key", name="uq_monthly_training_email_send")`.

- [ ] **Step 1: Write the failing migration test.** Pattern: an existing migration test that runs `upgrade()` against prefixed scratch tables (see the module-constants comment in `20261205_1100_c9f4b7e2a6d3_campaign_public_donors.py` and its test). Tests: `test_adds_escalate_after_days_null_on_existing_rows` (insert two requirement rows first; after upgrade both read NULL); `test_creates_both_tables_with_unique_keys` (inserting a duplicate `(org, kind, period, recipient_key)` raises `IntegrityError`); `test_upgrade_twice_is_a_no_op`; `test_downgrade_removes_them`. Mark `integration`.
- [ ] **Step 2: Run** `cd backend && pytest tests/test_monthly_training_emails_migration.py -v` — Expected: FAIL (module/revision missing).
- [ ] **Step 3: Add the model columns and classes, then the migration.** Docstring states: existing rows need no settling (nullable column, new tables); downgrade drops the column and both tables, losing escalation limits and send history.
- [ ] **Step 4: Run** the test file, plus `pytest tests/test_alembic_migrations.py tests/test_migration_create_all_tables.py -q` — Expected: PASS.
- [ ] **Step 5: Regenerate** `python scripts/generate_schema_docs.py`; `flake8` the changed files.
- [ ] **Step 6: Commit** `Add schema for monthly training emails`.

### Task 2: Escalation limit on requirements (API + form)

**Files:**

- Modify: `backend/app/schemas/training.py` (`TrainingRequirementBase` / `TrainingRequirementUpdate` / `TrainingRequirementResponse`)
- Modify: `frontend/src/types/training.ts` (requirement type + create/update payload types)
- Modify: `frontend/src/components/training/RequirementModal.tsx`
- Test: `backend/tests/test_requirement_escalation_limit.py`, `frontend/src/components/training/RequirementModal.escalation.test.tsx`

**Interfaces — Consumes:** Task 1 column. **Produces:** wire field `escalate_after_days: number | null` (snake_case — training schemas carry no camel alias).

- [ ] **Step 1: Failing tests.** Backend (unit, schema-level): `Update(escalate_after_days=30)` valid; `-1` and `366` raise `ValidationError`; `Update(escalate_after_days=None).model_dump(exclude_unset=True) == {"escalate_after_days": None}`. Backend (integration): PATCH a requirement to 30, then to null; the row reads 30 then NULL (proves `apply_updates` path clears). Frontend: entering `30` and saving calls the update with `escalate_after_days: 30`; clearing the field and saving sends `escalate_after_days: null`; the field is labelled "Tell the chief after this many days out of compliance" with hint "Leave blank to never escalate. 0 means at the next month-end."
- [ ] **Step 2: Run** both; Expected: FAIL.
- [ ] **Step 3: Implement.** `Field(None, ge=0, le=365)`. Form uses `numberOrNull` on update and `|| undefined`-equivalent omission on create (#1); `form-input` class (#17); place it under the existing compliance-period controls.
- [ ] **Step 4: Run** the new tests plus `RequirementModal.test.tsx` and `RequirementModal.save.test.tsx`; Expected: PASS.
- [ ] **Step 5: Commit** `Let a requirement set when it escalates to the chief`.

### Task 3: Email kinds and the one-kind "Required" endpoint

**Files:**

- Modify: `backend/app/services/email_policy.py`
- Modify: `backend/app/api/v1/endpoints/email_templates.py`, `backend/app/schemas/` file holding `MemberEmailPolicyUpdate`
- Modify: `frontend/src/services/communicationsServices.ts`
- Test: `backend/tests/test_monthly_training_email_kinds.py`

**Interfaces — Produces:**

- `EmailKind.MONTHLY_TRAINING_SUMMARY = "monthly_training_summary"` (members, optional, `default_on=True`).
- `EmailKind.TRAINING_OFFICER_MONTHLY_REPORT = "training_officer_monthly_report"` (officers, optional, default on).
- `EmailKind.CHIEF_TRAINING_ESCALATION = "chief_training_escalation"` (officers, optional, default on).
- `PUT /api/v1/email-templates/member-email-policy/kinds/{kind}` body `{"required": bool}` → `MemberEmailPolicyResponse`; permission `_EDIT_EMAIL_POLICY`; rejects any kind outside `OPTIONAL_KINDS` with 400; audited `member_email_policy_updated` like the full PUT; changes only that kind in `settings["email_policy"]["required_kinds"]` (`copy.deepcopy`, #12).
- Frontend `communicationsService.setEmailKindRequired(kind: string, required: boolean): Promise<MemberEmailPolicy>`.

- [ ] **Step 1: Failing tests.** `test_new_kinds_are_optional_and_default_on`; `test_required_by_department_overrides_opt_out` (prefs `{"email_kinds": {"monthly_training_summary": false}}` + kind in required → `member_receives_email` True); endpoint (integration): setting one kind required leaves another already-required kind in place; unsetting removes only it; a system-required kind → 400; caller without the permission → 403. Also run the existing `tests/test_member_email_opt_outs.py` — any exhaustive-classification test there must still pass with the new kinds.
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement** the three policies (labels: "Monthly training summary", "Monthly training officer report", "Chief's training escalation"; `includes` and `rationale` in the file's existing voice) and the endpoint. Run `python3 scripts/check_endpoint_permissions.py --strict` from the repo root.
- [ ] **Step 4: Run** the tests plus `tests/test_member_email_opt_outs.py` — Expected: PASS.
- [ ] **Step 5: Commit** `Classify the monthly training emails in the member email policy`.

### Task 4: Monthly email settings on the compliance configuration

**Files:**

- Create: `backend/app/services/monthly_training_settings.py`
- Modify: `backend/app/schemas/compliance_config.py`, `backend/app/services/compliance_config_service.py`
- Modify: `frontend/src/types/training.ts` (`ComplianceConfigData`, `ComplianceConfigUpdate`)
- Test: `backend/tests/test_monthly_training_settings.py`

**Interfaces — Produces:**

- `MonthlyEmailKey = Literal["member_summary", "officer_report", "chief_escalation"]`.
- `DEFAULT_POSITIONS = {"officer_report": ["training_officer"], "chief_escalation": ["chief"]}`; `DEFAULT_EXPIRING_WITHIN_DAYS = 90`.
- `normalize_monthly_emails(raw: Any) -> dict` — returns the canonical shape from the spec for any input; never raises (#19 defensive read): non-dict → all disabled with defaults; unknown keys dropped; bad `expiring_within_days` → 90; positions kept only if non-empty strings, deduped, order kept; empty positions list → default list.
- `monthly_email_enabled(config: Optional[ComplianceConfig], key: MonthlyEmailKey) -> bool`.
- Schema `MonthlyEmailsSettings` (camelCase alias like its module): `member_summary: {enabled, expiring_within_days}`, `officer_report: {enabled, positions}`, `chief_escalation: {enabled, positions}`; on `ComplianceConfigUpdate` as optional `monthly_emails`; on response always present (normalized).
- Write-side validation in `ComplianceConfigService.create_or_update_config`: each position must be an office key known to `position_slugs_for_offices` or a slug of one of the org's positions; otherwise `ValueError` → 400 naming it. Stored value is `normalize_monthly_emails(...)` output.

- [ ] **Step 1: Failing tests.** Unit: the normalizer cases above, table-driven, including `None`, `"x"`, `{"member_summary": {"enabled": "yes"}}` (→ False), `expiring_within_days: 0 / 400 / "30"` (→ 90, 90, 90). Integration: PUT with `monthlyEmails.chiefEscalation.positions = ["chief"]` succeeds; `["nope"]` → 400; GET on a config never given the setting returns all three disabled.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.** The existing config-change audit (`_log_config_changes`) must include `monthly_emails`.
- [ ] **Step 4: Run** plus `tests/` files matching `compliance_config` — PASS.
- [ ] **Step 5: Commit** `Store the monthly training email settings`.

### Task 5: Grade the month and date each lapse

**Files:**

- Create: `backend/app/services/monthly_training_report.py`
- Modify: `backend/app/services/compliance_member_notices.py` (record rolling last-met before the early return)
- Test: `backend/tests/test_monthly_training_report.py`, add one test to `backend/tests/test_compliance_member_notices.py`

**Interfaces — Consumes:** Tasks 1, 4. `grade_org_members`, `requirement_as_of`, `UNGRADED_STATUSES`, `TrainingStatus`, `_is_rolling` (promote to public `is_rolling` in `compliance_member_notices` and import it), `_record_rolling_met` (promote to `record_rolling_met`).

**Produces:**

```python
@dataclass(frozen=True)
class Lapse:
    requirement: TrainingRequirement
    evaluation: RequirementEvaluation
    since: Optional[date]           # None only for a missed period
    missed_period: bool

@dataclass(frozen=True)
class MemberMonth:
    graded: MemberCompliance
    lapses: tuple[Lapse, ...]
    expiring: tuple[tuple[TrainingRequirement, date], ...]  # within the member window
    hours_logged: float
    sessions_logged: tuple[str, ...]  # course names, completion_date in period

@dataclass(frozen=True)
class MonthlyReport:
    organization_id: str
    period: str          # "YYYY-MM"
    as_of: date          # period's last day
    next_as_of: date     # next period's last day
    members: tuple[MemberMonth, ...]

def period_for(today: date) -> tuple[str, date, date]  # previous month: (period, as_of, next_as_of)
def is_missed_period(req, ev, as_of: date) -> bool
def lapse_since(req, ev, member: User, *, last_met: Optional[date], unmet_since: Optional[date]) -> Optional[date]
async def grade_as_of(db, org_id: str, as_of: date, config) -> list[MemberCompliance]
async def build_monthly_report(db, org: Organization, today: date, *, expiring_within_days: int) -> MonthlyReport
```

Rules the implementer cannot infer:

- `is_missed_period`: not rolling, status in `{"not_started", "in_progress"}`, `window_end == as_of`.
- `lapse_since` order: `expired` + `expiry_date` → that date; rolling with `last_met` → `last_met + 1 day`; member `hire_date`/join date before `req.new_member_cutoff_date` and `req.existing_member_deadline` set and `< as_of` → that deadline; else `unmet_since`. (Use the same join-date attribute `grade_org_members` passes as `join_date`.)
- A requirement counts as unmet when status is not completed and not in `UNGRADED_STATUSES`; an in-progress periodic requirement whose window ends after `as_of` is unmet for standing but is **not** a `Lapse`.
- `grade_as_of`: one `grade_org_members(db, org_id, as_of, config)` call; if any graded requirement's effective `include_current_month` is False, a second call with `as_of + 1 day` and, per member, the evaluations for those requirements are taken from the second call; standing recomputed with the member's grading (`ComplianceGrading.from_config(config).for_member(member)` + `tally_standing` + its classify — read `grade_members` for the exact calls and mirror them). Comment names `grade_members` as the other caller.
- `build_monthly_report` maintains `training_unmet_since`: insert `(user, req, as_of)` for each unmet requirement with no other date and no row; delete the row for each requirement now completed. Flush, no commit.

- [ ] **Step 1: Failing unit tests** (stub evaluations as `test_compliance_member_notices.py` does): `test_period_for_dec_1` → `("2026-11", 2026-11-30, 2026-12-31)`; also for Jan 3 → `("2026-12", 2026-12-31, 2027-01-31)` and Mar 1 → Feb 28/Mar 31; `test_expired_cert_since_expiry`; `test_rolling_since_day_after_last_met`; `test_passed_catch_up_since_deadline`; `test_dateless_unmet_uses_stored_row`; `test_window_ending_on_as_of_is_missed_period`; `test_window_ending_later_is_not_a_lapse`.
- [ ] **Step 2: Failing integration tests:** `test_flag_off_requirement_graded_through_last_day` (requirement with `include_current_month=False`, a record completed on the period's last day: the report shows it met); `test_unmet_since_written_once_and_cleared_when_met` (build twice → one row with the first as_of; complete the requirement, build again → row gone); `test_hours_logged_counts_only_the_period`. In `test_compliance_member_notices.py`: `test_rolling_last_met_recorded_with_notices_off` (config with both notification settings off → `rolling_requirement_last_met` row written, zero emails).
- [ ] **Step 3: Run** — FAIL.
- [ ] **Step 4: Implement.** In `send_member_compliance_notices`, move the early return for "no offsets and notices off" below grading and `record_rolling_met`, and commit the recorded dates before returning 0; update its module docstring paragraph that says the date is recorded "each run".
- [ ] **Step 5: Run** both files fully — PASS.
- [ ] **Step 6: Commit** `Grade a training month and date each lapse` (body names the notice-task behaviour change).

### Task 6: Render the three emails

**Files:**

- Create: `backend/app/services/email_templates_monthly_training.py`
- Test: `backend/tests/test_email_templates_monthly_training.py`

**Interfaces — Consumes:** Task 5 dataclasses. **Produces:**

```python
@dataclass(frozen=True)
class RenderedEmail:
    subject: str
    title: str
    subtitle: str     # "As of November 30, 2026 · 4 of 6 requirements met"
    body_html: str    # pre-escaped content for wrap_email_body
    text: str
    accent: str
    chip: str

@dataclass(frozen=True)
class EscalationRow:
    member: User
    requirement: TrainingRequirement
    since: Optional[date]
    days_out: Optional[int]
    crosses_on: Optional[date]
    missed_detail: Optional[str]   # "38.5 of 48 hours"

@dataclass(frozen=True)
class Escalation:
    past_limit: tuple[EscalationRow, ...]
    will_pass: tuple[EscalationRow, ...]
    missed: tuple[EscalationRow, ...]
    def is_empty(self) -> bool

def escalation_for(report: MonthlyReport) -> Escalation
def officer_sections(report: MonthlyReport, previous_out_ids: frozenset[str]) -> OfficerSections  # out_of_compliance, expiring_before_next, back_in_compliance
def render_member_summary(org: Organization, month: MemberMonth, report: MonthlyReport, link_base: str) -> RenderedEmail
def render_officer_report(org: Organization, sections: OfficerSections, report: MonthlyReport, link_base: str) -> RenderedEmail
def render_chief_escalation(org: Organization, escalation: Escalation, report: MonthlyReport, link_base: str) -> Optional[RenderedEmail]
```

Rules:

- `escalation_for`: only requirements with `escalate_after_days is not None`. `days_out = (as_of - since).days`. Past when `days_out >= limit`. Will pass when not past and `since + limit days <= next_as_of` (`crosses_on` = that date). Missed rows when `lapse.missed_period`. Sort by member last, first name, then requirement name.
- `officer_sections`: out = members with standing `non_compliant`, each with their lapses and in-progress unmet requirements; expiring = certifications with `expiry_date` in `(as_of, next_as_of]` for members not out; back = `previous_out_ids` − current out ids, current members only.
- Accents/chips/titles match the mockups: member `ACCENT_BLUE` chip "Monthly training summary"; officer `ACCENT_AMBER` "Training officer report"; chief `ACCENT_RED` "Chief's escalation". The sender wraps with the existing `email_service.wrap_email_body(org, title, body_html, header_color=accent, chip=chip, subtitle=subtitle)` — it has no summary-card or callout slots, so the mockups' summary figures go at the top of the body as `email_theme.facts(...)` and the lapse callout as an `email_theme.callout(...)` at the end of the body. Do not extend `wrap_email_body` for this. Every member- or org-supplied string through `html.escape`. Plain text mirrors the sections. Subject passes through the notices module's `_subject_safe` equivalent (strip CR/LF).
- Links: member → `/training/my-training`; officer and chief → `/training/admin/compliance`.

- [ ] **Step 1: Failing tests:** limit arithmetic table (limit 45, since Nov 20, as_of Nov 30 → will pass, crosses Jan 4; since Sep 3, limit 30 → past, 88 days; limit 0 → past on the first month-end; no limit → absent); `test_missed_period_listed_once_without_days`; `test_no_chief_email_when_nothing_to_report` (`render_chief_escalation` → None); `test_member_with_no_requirements_reads_not_applicable` (text contains "No training requirements apply to you" and not "requirements met"); `test_names_are_escaped` (`<script>` last name appears escaped in html); `test_back_in_compliance_from_previous_ids`; `test_fully_compliant_member_still_gets_summary_with_expiring_section`.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `Render the monthly training emails`.

### Task 7: The scheduled send

**Files:**

- Create: `backend/app/services/monthly_training_emails.py`
- Modify: `backend/app/services/scheduled_tasks.py` (`SCHEDULE`, cron comment block, `TASK_RUNNERS`, `TASK_INTERVALS_SECONDS`)
- Test: `backend/tests/test_monthly_training_emails.py`

**Interfaces — Consumes:** Tasks 3–6. **Produces:**

- `SEND_WINDOW_DAYS = 7`; kinds `KIND_MEMBER = "member_summary"`, `KIND_OFFICER = "officer_report"`, `KIND_CHIEF = "chief_escalation"`, `KIND_OFFICER_SNAPSHOT = "officer_snapshot"` (org-level record, `recipient_key="org"`, `summary={"out_ids": [...]}`, status `sent`).
- `async def send_monthly_training_emails(db: AsyncSession, org: Organization) -> int` — emails sent.
- `async def run_monthly_training_emails(db) -> Dict[str, Any]` via `_for_each_org(db, "monthly_training_emails", send_monthly_training_emails)`; `SCHEDULE` entry daily, `"cron": "15 9 * * *"`; interval 86400.

Flow: config missing or all three disabled → 0. `today = org_today(org)`; `today.day > SEND_WINDOW_DAYS` → log once at info with org id and period, return 0. Build the report once. Recipients: members — graded members with an email and `member_receives_email(..., MONTHLY_TRAINING_SUMMARY, required)`; officer/chief — `current_holder_ids(db, org.id, positions)` loaded as `User`s with an email, deduplicated by id, filtered by `member_receives_email`. Previous out ids from the prior period's `officer_snapshot`. Per recipient: claim (insert + commit; `IntegrityError` → rollback, skip), send via `EmailService(organization=org).send_email(..., template_type=<kind>)` wrapped like `compliance_member_notices._send`; reported failure → delete claim + commit; success → `status="sent"`, `sent_at`, commit. Write the period's `officer_snapshot` once, after the officer sends, whenever the officer report is enabled. Comment states at-most-once and why.

- [ ] **Step 1: Failing integration tests** (mailer fixture as in `test_compliance_member_notices.py`; grading stubbed where noted, real where noted; dates from a `_clock()` per #40 or fixed literals): `test_sends_each_enabled_kind_on_the_first`; `test_second_run_sends_nothing`; `test_one_email_per_kind_for_a_member_in_two_positions`; `test_opted_out_member_skipped_unless_required`; `test_failed_send_is_retried_next_run` (mailer returns `(0, 1)` once); `test_nothing_after_the_seventh`; `test_disabled_kinds_send_nothing`; `test_officer_report_lists_back_in_compliance_next_month`; `test_end_to_end_with_the_shared_evaluator` (no stubs: expired certification, limit 30, lapsed 60 days before as_of → chief email names it as past the limit). Unit: `test_the_task_is_registered_daily`.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the file plus `tests/test_scheduled_task_coverage.py` — PASS.
- [ ] **Step 5: Commit** `Send the monthly training emails`.

### Task 8: Preview endpoint

**Files:**

- Modify: `backend/app/api/v1/endpoints/compliance_config.py`, `backend/app/schemas/compliance_config.py`, `backend/app/services/monthly_training_emails.py`
- Test: `backend/tests/test_monthly_training_emails_preview.py`

**Produces:** `POST /api/v1/compliance/monthly-emails/preview` body `{"kind": "member_summary" | "officer_report" | "chief_escalation"}` → `{"sent": bool, "detail": str}`; permission `settings.manage` or `compliance.manage` (same as `PUT /config`); docstring "Requires: …" line for the permissions check. Service `send_preview(db, org, user, key) -> tuple[bool, str]`: builds the report for the period `period_for(org_today(org))` without writing `training_unmet_since` (pass a flag `persist=False` to `build_monthly_report` — add it in Task 5's signature as keyword `persist: bool = True`), renders the kind (member summary = the caller's own; chief with nothing to report → `(False, "Nobody would be on this month's escalation.")`), sends only to `user.email`, writes no send record, subject prefixed "[Preview] ". Audit with `log_audit_event` as `monthly_training_email_preview`.

- [ ] **Step 1: Failing tests:** sends exactly one email, to the caller only; records no `MonthlyTrainingEmailSend` and no `TrainingUnmetSince`; 403 without permission; unknown kind → 422.
- [ ] **Step 2–4: Run → implement → run** (`check_endpoint_permissions.py --strict` too).
- [ ] **Step 5: Commit** `Preview a monthly training email`.

### Task 9: Settings section on the compliance configuration page

**Files:**

- Create: `frontend/src/components/training/MonthlyEmailsSettings.tsx`
- Modify: `frontend/src/pages/ComplianceRequirementsConfigPage.tsx`, `frontend/src/services/trainingServices.ts` (`complianceConfigService.previewMonthlyEmail(kind)`)
- Test: `frontend/src/components/training/MonthlyEmailsSettings.test.tsx`

**Interfaces — Consumes:** Task 3 `setEmailKindRequired`, `getMemberEmailPolicy`; Task 4 types; Task 8 endpoint; `complianceConfigService.getAvailableRequirements()` (needs `escalate_after_days` in its items — add it in `get_available_requirements` and its test) and `getAvailablePositions()`.

Props: `{ value: MonthlyEmailsSettings; onChange(next): void; canEditRequired: boolean; requiredKinds: string[]; onToggleRequired(kind, required): Promise<void>; positions: {key: string; label: string}[]; escalatingRequirements: {name: string; days: number}[] }`. Three cards per mockup `4-settings`: enable toggle (`toggle-track`/`toggle-knob`), "Required — recipients cannot turn this off" checkbox (disabled with a tooltip "Changed on Member Emails & Texts by an administrator" when `!canEditRequired`), positions multi-select for officer and chief, "Expiring soon looks ahead (days)" for the member summary, a read-only list "Requirements that escalate" (`None yet — set a limit on a requirement`). Turning the chief email on while its kind is not required calls `onToggleRequired('chief_training_escalation', true)` once. "Send me a preview" per card. Saved through the page's existing Save footer (the section writes `monthly_emails` in the same update payload); the Required checkbox saves immediately. `canEditRequired` = user has `settings.manage` or `organization.update_settings`.

- [ ] **Step 1: Failing tests:** renders three cards from props; toggling officer report calls `onChange` with `officerReport.enabled` flipped; the Required checkbox is disabled when `canEditRequired` is false; enabling the chief email calls `onToggleRequired('chief_training_escalation', true)`; preview button calls `previewMonthlyEmail('member_summary')` and toasts the returned detail; empty escalation list shows the "None yet" text. Mocks reset per block (#28).
- [ ] **Step 2: Run** `cd frontend && npx vitest run src/components/training/MonthlyEmailsSettings.test.tsx` — FAIL.
- [ ] **Step 3: Implement**, then wire into the page's Notifications area.
- [ ] **Step 4: Run** the test, the page's existing tests, `npm run typecheck`, `npm run lint` — PASS.
- [ ] **Step 5: Commit** `Add the monthly training emails settings section`.

### Task 10: Documentation and final gate

**Files:** `docs/UPGRADING.md`, the training wiki page covering compliance configuration (find with `grep -ril "compliance configuration" wiki`), `docs/superpowers/specs/2026-12-05-monthly-training-emails-design.md` (Prettier only).

- [ ] **Step 1:** `UPGRADING.md` entry: new migration (additive), emails off until enabled, and the notice task now records rolling last-met dates for every department.
- [ ] **Step 2:** Wiki section: what each email contains, the send window, how escalation limits count.
- [ ] **Step 3:** Prettier over changed `.md`/`.ts(x)`; `flake8`/`black --check`/`isort --check` over changed Python; `npm run typecheck`, `npm run lint`; backend tests for every new file plus `test_compliance_member_notices.py`, `test_member_email_opt_outs.py`, `test_scheduled_task_coverage.py`, `test_log_call_shape.py`, `test_import_time_clock_sweep.py`, `test_org_scoping_ratchet.py`; frontend vitest for touched components.
- [ ] **Step 4: Commit** `Document the monthly training emails`.
