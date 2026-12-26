# Security Review — Compliance

**Prefix:** `CMP` · **Iteration:** 20 · **Reviewed:** 2026-08-26 (pass 1),
2026-08-30 (pass 2), 2026-09-05 (pass 3), 2026-09-11 (pass 4), 2026-09-15
(pass 5), 2026-10-03 (pass 6), 2026-10-07 (pass 7), 2026-10-16 (pass 8),
2026-10-19 (pass 9), 2026-10-24 (pass 10), 2026-10-26 (pass 11), 2026-10-30
(pass 12), 2026-11-02 (pass 13), 2026-11-10 (pass 14), 2026-11-21 (pass 15),
2026-11-25 (pass 16), 2026-11-30 (pass 17), 2026-12-03 (pass 18),
2026-12-06 (pass 19), 2026-12-14 (pass 20), 2026-12-26 (pass 21) ·
**PR:** #1902 (pass 1, merged),
[#2059](https://github.com/thegspiro/the-logbook/pull/2059) (pass 2, merged),
#2245 (pass 3, merged), [#2476](https://github.com/thegspiro/the-logbook/pull/2476)
(pass 4, merged), [#2583](https://github.com/thegspiro/the-logbook/pull/2583)
(pass 5, merged), [#2869](https://github.com/thegspiro/the-logbook/pull/2869)
(pass 6, merged), [#2977](https://github.com/thegspiro/the-logbook/pull/2977)
(pass 7, merged), [#3330](https://github.com/thegspiro/the-logbook/pull/3330)
(pass 8, merged), [#3449](https://github.com/thegspiro/the-logbook/pull/3449)
(pass 9, merged), [#3631](https://github.com/thegspiro/the-logbook/pull/3631)
(pass 10, merged), [#3761](https://github.com/thegspiro/the-logbook/pull/3761)
(pass 11, merged), [#3845](https://github.com/thegspiro/the-logbook/pull/3845)
(pass 12, merged), #3940 (pass 13, merged),
[#4213](https://github.com/thegspiro/the-logbook/pull/4213) (pass 14,
merged), [#4497](https://github.com/thegspiro/the-logbook/pull/4497) (pass
15, merged), [#4695](https://github.com/thegspiro/the-logbook/pull/4695) (pass
16, merged), [#4784](https://github.com/thegspiro/the-logbook/pull/4784)
(pass 17, merged), [#4897](https://github.com/thegspiro/the-logbook/pull/4897)
(pass 18, merged), [#4989](https://github.com/thegspiro/the-logbook/pull/4989)
(pass 19, merged), [#5233](https://github.com/thegspiro/the-logbook/pull/5233)
(pass 20, merged), pass 21 (this PR)

## Pass 21 (2026-12-26) — watchdog pickup; real delta (event count requirements, a whole new sub-feature, plus a wide grading-engine refactor for former members, proration and the excluded-month rule), 0 new findings, 1 test-fixture warning fixed

**Prefix:** `CMP21` · **PR:** see `PROGRESS.md`'s **Open PR** row

The dedicated `/loop 30m /security-review` session was unreachable via
`ListAgents`; this iteration is the scheduled watchdog picking the rotation
up directly, per the standing precedent in `PROGRESS.md`'s Log. `gh api
repos/thegspiro/the-logbook/pulls -f state=open -f per_page=100` returned
zero open `claude/security-review-*` PRs (the prior one, #5814, had just
merged). Row 20 (Compliance) confirmed the next `⬜` row on a freshly fetched
`origin/main`. `validate_migrations.py --strict` confirmed a single head
before any review work started.

### Scope check — a real delta, confirmed by diff rather than assumed

Pass 20's own merge was PR #5233 (merge commit `2cae9ed98`, merged
2026-12-14T14:27:07Z). The working clone was shallow; unshallowed before
diffing, since a shallow `git diff` against a commit outside its history
fails rather than under-reporting. `git diff --name-only 2cae9ed98..HEAD`
(repo-wide, not limited to the previously declared scope-file list; 3,138
commits) found a substantial real delta:

| File (declared scope)                          | Change                                                                                                                      |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `endpoints/compliance_config.py`               | +98/−… (permission model narrowed to `compliance.manage` alone; one new route)                                              |
| `endpoints/compliance_officer.py`              | +18 (CSV export: two new columns, a status-word mapping)                                                                    |
| `models/compliance_config.py`                  | +80 (`count_excluded_month` column; new `EventCountReminderSend` table)                                                     |
| `schemas/compliance_config.py`                 | +167 (typed enums replacing free strings; `EventCountRequirementItem`; `EmailStr` fields)                                   |
| `services/compliance_config_service.py`        | +183 (`_settle_event_count_requirements`; quarterly reports; `only_to` resend semantics)                                    |
| `services/compliance_officer_service.py`       | +585 (former-member grading, rounding-consistency rewrite, quarterly report, account-status fix on instructor summary)      |
| `services/training_compliance.py`              | +627 (proration windows, `counted_through`/`credit_window`, `TierExemptions`, `CreditThrough`, rank-aware profile matching) |
| `services/email_templates_monthly_training.py` | +31 (an at-risk count in the officer report's "all clear" line; an off-by-one on an expiry window)                          |
| `services/monthly_training_report.py`          | +47 (quarterly grading support; "out since" dated as the day _after_ the triggering event, not the event's own day)         |

**Two new service files and two new migrations carry a whole new
sub-feature** — event count requirements ("3 outreach events a year", owner
decisions 2026-12-19) — not yet named in `PROGRESS.md`'s scope-file list,
found by re-reading every migration dated after the baseline rather than
grepping only for the feature's own name (one of the two,
`20261220_0010_..._event_count_reminder_sends.py`, has no "compliance" in
its filename and would have been missed by a name-based grep alone):
`app/services/event_count_requirement_service.py` (418 L — the progress
calculator), `app/services/event_count_reminders.py` (338 L — the quarterly
reminder sender), `app/schemas/event_count_requirement.py`,
`app/utils/event_count_requirements.py` (the normalizer and proration math).
Frontend: a large rewrite of `ComplianceRequirementsConfigPage.tsx`
(+517/−…) adding the event-count-requirement editor, plus smaller changes to
`ComplianceMatrixTab.tsx`, `ComplianceOfficerDashboard.tsx`,
`complianceMatrixModel.ts`, `CompliancePrintPage.tsx`, and the cross-feature
`modules/medical-screening/components/{ComplianceDashboard,ComplianceRoster,
SubjectCompliancePanel}.tsx` and `modules/facilities/components/
ComplianceSection.tsx`.

### Route inventory — re-enumerated by AST, not diffed from the prior count

`(method, handler)` pairs for every `@router.get/post/put/patch/delete`
decorator in both endpoint files, walked fresh: `compliance_config.py`
**15 routes** (14 at pass 20, plus `GET
/event-requirements/members/{user_id}`), `compliance_officer.py` **8
routes** (unchanged) — **23/23 total, up from 22.** Every one of the 23
carries `require_permission(`/`require_all_permissions(` or, for the one
self-scoped route, `get_current_user` plus an in-handler check — none is
gated on a bare, uncontrolled `Depends(get_current_user)` (checked by AST
over both files, not grep).

### The new route — `GET /event-requirements/members/{user_id}`

**Authentication/authorization (dimensions 1–2).** `Depends(get_current_user)`
plus an in-handler check: `user_id != str(current_user.id) and not any(
user_has_permission(current_user, p) for p in ("compliance.view",
"compliance.manage"))` → 403, before any service call
(`compliance_config.py:504-514`). Directly tested —
`test_a_member_reads_their_own`, `test_another_members_needs_a_compliance_permission`
(asserts the 403 **and** that the service is never awaited), and
`test_a_compliance_officer_reads_anyones` parametrized over both permissions
(`backend/tests/test_event_count_requirements_unit.py:272,279,291`). Listed
in `tests/permissionless_route_baseline.txt` (self-scoped-by-handler, not by
a blanket permission). **Tenant isolation (dimension 3).**
`EventCountRequirementService._member` filters
`User.id == user_id, User.organization_id == organization_id` before any
further query runs for that member — a cross-org `user_id` resolves to no
member and an empty list, not another org's data. Every query downstream
(`_counted_events`, `_profiles`) filters `organization_id` directly, read in
full rather than sampled. `_hidden_event_ids` has no org filter of its own,
but every id it receives was already drawn from an org-filtered query, so it
is a visibility check on already-validated ids, not a second lookup
surface.

**Abuse resistance (dimension 6).** `standings()` raises `ValueError` (→ 400,
via `handle_service_errors`) on a range over `MAX_RANGE_YEARS` (5) calendar
years — the module's own comment credits this to Codex/Devin review on
2026-12-20, confirmed present and still enforced. The org-wide report variant
(`reports_service._generate_event_requirements`, reached only through
`POST /reports/generate` behind `reports.view` plus
`_enforce_report_pii_permission`) catches the same `ValueError` and returns
it as a report error rather than a 500.

**Cross-surface consistency (pitfall #29).** The same report type is
registered in `PII_REPORT_PERMISSIONS["event_requirements"] =
"compliance.view"` with `PII_REPORT_ALTERNATES["event_requirements"] =
("compliance.manage",)` (`saved_report_schedule.py:90,97`) — the identical
pair the endpoint itself checks, so the Reports feature cannot open with a
broader permission than the profile screen that shows the same per-member
data.

### Permission narrowing on the rest of `compliance_config.py` — strictly tighter, not a regression

Every other route in the file moved from an OR-gate (various combinations of
`settings.manage`, `training.manage`, `reports.view`, `reports.manage`) to
`compliance.manage` alone (owner decision, CS6-F14, 2026-12-15, the file's
own comment). Confirmed this cannot broaden access: `compliance.manage` and
`compliance.view` are seeded to neither `DEFAULT_POSITIONS["member"]` nor
`OPERATIONAL_RANKS["firefighter"]["default_permissions"]`
(`_LINE_MEMBER_PERMISSIONS`, grepped directly in `core/permissions.py`), so
removing the wider alternates can only shrink who may reach these routes, not
widen it.

### Injection & data exposure (dimensions 4–5) in the new reminder emails

`event_count_reminders.py`'s `_render` (the quarterly progress email) escapes
every member- or department-controlled string with `html.escape()` before
placing it in the HTML body — the event title, the requirement name, the
formatted expiry/period-end date — read in full, not sampled. The subject is
passed through `_one_line()` (collapses whitespace, defeating header
injection), matching the pattern `email_templates_monthly_training.py`
already established. Logging uses an id with positional arguments
(`logger.warning("... member {} ...", item.user_id, ...)`,
pitfall #33) — no free-text in a log line. No `.like()`/raw SQL and no CSV
export in this delta.

### Schema & migration integrity (dimension 7)

Two new migrations, both read in full and guarded for a `create_all`-built
database (pitfall #26): `20261219_2313_..._compliance_profile_event_count_.py`
adds `compliance_profiles.event_count_requirements` (JSON, nullable, no
backfill needed — every existing row reads as "no requirements"), and
`20261220_0010_..._event_count_reminder_sends.py` creates
`event_count_reminder_sends` with `UniqueConstraint(organization_id,
requirement_id, quarter_start, recipient_key)` — the idempotency key
`EventCountReminderSend`'s model declaration matches exactly (pitfall #36,
confirmed by reading the model and the migration side by side).
`recipient_key` is deliberately not a foreign key, for the reason
`MonthlyTrainingEmailSend.recipient_key` already gives. A third migration,
`20261214_2014_..._count_excluded_month_training_rule.py` (dated the same
day as pass 20's merge but landed after it), adds
`compliance_configs.count_excluded_month` as `NOT NULL` with
`server_default="0"` — existing rows settled at the migration itself
(pitfall #35), not left to an implicit default. `generate_schema_docs.py
--check` confirms `DATABASE_SCHEMA.md` reflects all three.

### Idempotency re-verified on the reminder sender (pitfall #36)

`send_event_count_reminders` renders every outgoing email before claiming
any row (so a lost race rolls back a savepoint rather than a loaded value),
inserts the claim in a nested savepoint and commits before sending, and
releases the claim on a reported send failure so the next day's run inside
the window retries — the same shape `monthly_training_emails.py` already
used, read side by side to confirm the pattern was not re-invented with a
new gap. Directly tested: `test_a_claim_held_elsewhere_sends_nothing`,
`test_a_failed_send_is_tried_again`
(`backend/tests/test_event_count_reminders.py:370,381`).

### Account-status gate (pitfall #32) — one new fix, not a regression

`_get_instructor_summary` gained `User.status.in_(ACTIVE_ACCOUNT_STATUSES)`
and `User.deleted_at.is_(None)` filters it did not carry at pass 20 — a
correctness fix (a departed instructor no longer inflates the qualified
count), not a new gate being removed. No literal `== UserStatus.ACTIVE` was
introduced anywhere in the diff (grepped across every changed file).

### A test-fixture artifact, fixed (not a security finding)

`tests/test_reports_service.py::TestComplianceStatusReport`'s two tests
produced `RuntimeWarning: coroutine 'AsyncMockMixin._execute_mock_call' was
never awaited` when run against this pass's code, because
`compute_org_compliance_tally` now calls the new `load_compliance_grading` →
`load_tier_exemptions` → `await db.scalar(...)`, and these tests' `db`
fixture is a bare, unspec'd `AsyncMock()` whose child attributes are
themselves `AsyncMock` by default (verified directly:
`type(AsyncMock().scalar)` is `AsyncMock`). Awaiting an unconfigured child
returns another `AsyncMock`, so `TierExemptions.from_settings` received an
`AsyncMock` as "settings" and called its (also auto-mocked, also async)
`.get()` synchronously — creating a coroutine nothing ever awaits. Not an
application bug: a real `AsyncSession.scalar()` returns the column's actual
value, never a mock object. Fixed by giving both tests an explicit
`service.db.scalar = AsyncMock(return_value=None)`, matching the common case
(no stored settings) and removing the warning
(`python3 -m pytest tests/test_reports_service.py -q -W error::RuntimeWarning
-k TestComplianceStatusReport` — 2 passed, 0 warnings, confirmed after the
fix; both tests' own assertions are unchanged).

### A cross-cutting drift noticed, not this feature's to fix

`backend/requirements.txt` pins `black==26.12.0` / `flake8==7.5.0`, while
`.github/workflows/ci.yml`'s "Install linting tools" step still hard-pins
`flake8==7.4.1` / `black==26.10.1` — the exact drift its own comment
describes happening twice before (2026-08, 2026-10-25) and says must not
recur, now a fourth time. This pass's completion gate was run at CI's actual
pinned versions (installed explicitly) to test what CI tests, not what
`pip install -r requirements.txt` would give a new contributor. Not fixed
here: re-verifying the whole `app/tests/alembic` tree at a new pin, the way
the 2026-10-25 fix did, is a cross-cutting change outside one feature's
scope, and remains a loose pin until someone re-does that verification and
bumps CI's own `pip install` line to match. Surfaced here rather than
silently worked around, per CLAUDE.md's "no acceptable pre-existing errors."

### Standing findings re-verified at their current citation

- **CS-8 (attestation dual control / immutability) — OPEN by design,
  unchanged.** `create_attestation`/`get_attestations`
  (`compliance_officer.py`) remain the only two routes touching an
  attestation.
- **`grace_period_days` unwired — unchanged, OPEN by design.** A fresh
  `grep -rn grace_period_days` across the changed services still returns
  zero hits outside the schema/model declaration.

### Findings

**0 new findings.** The real delta — a whole new sub-feature (event count
requirements: two migrations, two services, a reminder sender, a frontend
editor), a permission-model narrowing, and an extensive but
behavior-correctness-only grading-engine refactor — was read in full against
all seven checklist dimensions. The one new authenticated, self-scoped route
is tested directly for both the self-access and cross-member-with-permission
paths; every new or touched query remains org-scoped; the new email template
escapes consistently; both new migrations are nullable/guarded and match
their models exactly; the idempotency shape on the new reminder sender
matches the one already proven correct elsewhere. CS-8 and
`grace_period_days` remain the only standing OPEN items, re-verified
unchanged. One test-fixture `RuntimeWarning` (not a security defect) was
fixed in the same commit, and a cross-cutting lint-version pin drift was
surfaced for a maintainer decision rather than fixed in scope-creep fashion.

## Completion gate (pass 21)

| Check                                                                                                                                                                                                                                                    | Result                                                                                                                                    |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `flake8==7.4.1` on `app/ tests/ alembic/` (CI's pin, installed explicitly over the newer `requirements.txt` pin — see above)                                                                                                                             | ✅ 0 violations                                                                                                                           |
| `black==26.10.1 --check` on `app/ tests/ alembic/` (CI's pin, same reason)                                                                                                                                                                               | ✅ 4,459 files unchanged                                                                                                                  |
| `isort==9.0.2 --check-only` on `app/ tests/ alembic/`                                                                                                                                                                                                    | ✅ clean                                                                                                                                  |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                                                                                                        | ✅ single head `4d1f8a6b93ce`, 969 revisions                                                                                              |
| `python3 scripts/generate_schema_docs.py --check`                                                                                                                                                                                                        | ✅ `DATABASE_SCHEMA.md` is up to date                                                                                                     |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                                                                                                                                                                                        | ✅ 369 routes, 0 errors, 0 warnings                                                                                                       |
| `python3 scripts/check_endpoint_permissions.py --strict` (repo root)                                                                                                                                                                                     | ✅ 2,581 documented route handlers, 0 errors, 0 warnings                                                                                  |
| `DB_NAME=intranet_test python3 -m pytest tests/ -q -k "compliance or attestation or evaluation_credit or monthly_pace or mandatory_tier or session_attendance or rolling_requirement or credited_seat or seat_hours or monthly_training or event_count"` | ✅ 1,321 passed, 1 pre-existing environment-only skip (`py_vapid`) — 0 passed before the fixture fix carried 2 `RuntimeWarning`s, 0 after |
| `cd frontend && npm run typecheck`                                                                                                                                                                                                                       | ✅ 0 errors                                                                                                                               |
| `cd frontend && npm run lint`                                                                                                                                                                                                                            | ✅ 0 errors, 6 pre-existing warnings in unrelated test files (`testing-library/no-node-access`), under the max-warnings-10 budget         |
| Targeted frontend `vitest run` on every changed Compliance/cross-feature test file (14 files)                                                                                                                                                            | ✅ 255 passed                                                                                                                             |

**Final disposition: 1 fixed (a test-fixture `RuntimeWarning`, not a security
defect), 0 newly flagged. CS-8 and `grace_period_days` (both owner-accepted,
by design) remain the only standing OPEN items, re-verified unchanged. A
cross-cutting lint pin drift (`requirements.txt` vs `ci.yml`) was surfaced
for a maintainer decision; this pass's own gate ran at CI's actual pin.**

## Pass 20 (2026-12-14) — real delta (the monthly training emails: preview endpoint, settings, grader wiring for online knowledge tests), 0 new findings

**Prefix:** `CMP20` · **PR:** see `PROGRESS.md`'s **Open PR** row

Row 20 (Compliance) was confirmed the next `⬜` row on a freshly fetched
`origin/main` (`21cfe5c70`), with 0 open `claude/security-review-*` PRs
(`gh api .../pulls -f state=open -f per_page=100`, 11 open PRs total, none
with that head-branch prefix). `validate_migrations.py --strict` confirmed a
single head (`5c467f71e7e0`, 903 revisions) before any review work started.

### Scope check — a real delta, confirmed by diff rather than assumed from the feature's recent streak

Pass 19's own merge was PR #4989 (`c26c4a6d919b96faf9121ad7bf65068bc258270c`,
merged 2026-12-06T10:31:31Z), confirmed an ancestor of `origin/main` via
`git merge-base --is-ancestor`. 1,844 commits between it and this pass's
start. `git diff --name-only c26c4a6d9..HEAD | grep -i compliance` (repo-wide,
not limited to the previously declared scope-file list) returned a real
delta, unlike pass 19's zero:

| File (declared scope)                    | Change                                                                                                                              |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `endpoints/compliance_config.py`         | +82/-… (new preview route)                                                                                                          |
| `models/compliance_config.py`            | +55 (`monthly_emails` column, `MonthlyTrainingEmailSend`)                                                                           |
| `schemas/compliance_config.py`           | +71 (`MonthlyEmailsSettings`, preview request/response)                                                                             |
| `services/compliance_config_service.py`  | +178 (`_settled_monthly_emails`, `_check_profiles_against_department`, `get_available_positions` holder counts)                     |
| `services/compliance_member_notices.py`  | +25/-… (`is_rolling`/`record_rolling_met` made public; rolling-met date now recorded even with notices off)                         |
| `services/compliance_officer_service.py` | +22 (knowledge-test attempts wired into the annual report; CS9-1's shallow-copy fix, re-confirmed present)                          |
| `services/training_compliance.py`        | +115 (`load_knowledge_test_attempts`, a `KNOWLEDGE_TEST` grading branch, wired into `compute_org_compliance_tally`/`grade_members`) |

**Four new service files carry the bulk of the feature's own logic and were
not yet named in `PROGRESS.md`'s scope-file list** — found by reading every
file the window actually touched rather than trusting the prior list to be
exhaustive, and folded into the row below rather than left for a future pass
to rediscover (the pattern Pitfall-adjacent note at the bottom of
`PROGRESS.md` already describes for orphaned modules):
`services/monthly_training_emails.py` (442 L — the daily sender and the
preview, the idempotency claim, pitfall #36), `services/monthly_training_report.py`
(576 L — one department's graded month, entirely through
`training_compliance.grade_org_members`/`grade_as_of`, pitfall #29),
`services/monthly_training_settings.py` (102 L — the canonical
`monthly_emails` shape, pitfall #20) and `services/email_templates_monthly_training.py`
(818 L — the three emails' HTML/text rendering). Two new migrations also land
in this window: `20261209_0900_e4a7c2b9d1f3_monthly_training_emails.py`
(the two new columns and two new tables) and
`20261212_2119_719128e18512_training_unmet_since_last_reported_on.py` (one
more nullable column on `training_unmet_since`) — neither named
`*compliance*`, so the first pass at the repo-wide migration diff missed
them; found by re-reading every migration dated after the baseline rather
than grepping only for the feature's own name.

Frontend: `ComplianceOfficerDashboard.tsx` (+141/-…, retry affordances +
a Pitfall #29 label fix — "At Risk" was counting expiring certificates while
claiming to count members, now "Certs Expiring in 90 Days"),
`ComplianceRequirementsConfigPage.tsx` (+227/-…, the new Monthly training
emails card, a draft-vs-saved-payload guard against clobbering another
tab's edit, a Report History retry affordance), `complianceMatrixModel.ts`
(+3, a `credited_seat_label` meta string — correctness only). New frontend
files: `components/training/MonthlyEmailsSettings.tsx`,
`monthlyEmailsDefaults.ts`, `monthlyEmailsRecipients.ts` and their test files.

### Route inventory — re-enumerated by AST, not diffed from the prior count

`(router, method, path)` triples for every `@router.get/post/put/patch/delete`
decorator in both endpoint files, walked fresh rather than diffed against
pass 19's count: `compliance_config.py` **14 routes** (13 at pass 19, plus
`POST /monthly-emails/preview`), `compliance_officer.py` **8 routes**
(unchanged) — **22/22 total, up from 21.** Every one of the 22 carries
`require_permission(` or `require_all_permissions(` in its handler body
(checked by AST, not grep) — none is gated on bare `Depends(get_current_user)`
alone, matching the module's standing invariant.

### The new route — `POST /monthly-emails/preview`

**Authorization (dimension 2).** Gated `require_permission("settings.manage",
"compliance.manage")` at the dependency layer, plus an **in-handler** second
check: `data.kind in NAMED_REPORT_KINDS` (`officer_report`/`chief_escalation`,
which list members by name) additionally requires `training.manage`
(`user_has_permission`), raising 403 before any work — a `settings.manage`
caller with no `training.manage` cannot preview a report that names other
members, matching the one multi-permission intentional-OR pattern the
feature already had (`/contributed-hours`). Both halves are directly
tested: `test_a_settings_editor_without_training_manage_is_refused` and the
parametrized `test_the_rest_reach_the_preview`
(`backend/tests/test_monthly_training_emails_preview.py:207,230`).
**Abuse resistance (dimension 6).** `check_rate_limit` runs _after_ the
permission checks (`compliance_config.py`'s own comment: "so a refused
request spends nothing" — verified by
`test_a_refused_preview_spends_nothing`, which asserts the rate-limit spy was
never called on a 403) and _before_ any database or mail work, 20/hour,
`across_addresses=True` keyed on the caller's own id — a member on several
networks does not get the allowance once per network
(`test_a_preview_spends_the_callers_own_allowance`,
`test_over_the_allowance_nothing_is_sent`). **Input validation.** `kind` is a
closed `Literal["member_summary", "officer_report", "chief_escalation"]` on
the request schema — an unknown value is a 422 before the handler runs, not a
`ValueError` from inside `send_preview` (tested directly:
`test_unknown_kind_is_rejected`). **Data exposure (dimension 5).** The
preview is sent only to the caller's own address, nothing is persisted (no
`MonthlyTrainingEmailSend` claim row, no `training_unmet_since` write —
`build_monthly_report(..., persist=False)`), and the audit event
(`monthly_training_email_preview`) carries only `kind`/`sent`/`action`, no
PII. `test_preview_does_not_block_the_real_send` proves the preview and the
real send do not share a claim.

### Tenant isolation (dimension 3) on the new write path

`_settled_monthly_emails` (`compliance_config_service.py:187-224`) is the
feature's one new client-supplied-FK validation surface: a department may
set `officer_report`/`chief_escalation` to send to an office key (`chief`) or
to one of its own `Position.slug`s. Office keys are checked against the
fixed `OFFICE_CATALOG`; anything else is checked with
`Position.slug.in_(sorted(unknown))` filtered by
`Position.organization_id == organization_id` — org-scoped by construction,
matching every other validated FK in this module (Pitfall #14c) — and an
unresolved slug raises `ValueError` (→ 400) rather than silently storing a
setting that would email nobody. Only positions _added_ since the last save
are checked (`named -= positions(normalize_monthly_emails(stored))`), so a
position deleted after being saved does not block an unrelated threshold
change later — both the refusal and the "deleted position doesn't block an
unrelated save" case are tested
(`test_the_first_save_refuses_an_unknown_position`,
`test_a_deleted_position_does_not_block_an_unrelated_save`,
`backend/tests/test_monthly_training_settings.py:223,234`). Every query the
new grader path adds (`load_knowledge_test_attempts`,
`training_compliance.py:2345-2412`; every `TrainingUnmetSince`/
`MonthlyTrainingEmailSend` query in `monthly_training_report.py` and
`monthly_training_emails.py`) filters `organization_id` directly — read in
full, not sampled.

### Injection & data exposure (dimensions 4–5) in the new email templates

`email_templates_monthly_training.py` (818 L, read in full) escapes every
member-, department- or requirement-controlled string before it reaches the
HTML body. Two shapes are used throughout: a value escaped individually with
`html.escape()` before being placed in a table cell
(`html.escape(_name(member))`, `html.escape(_req_name(req))`, etc. — dozens
of call sites), and a composed sentence (e.g. the member's logged-session
list, course names included) passed whole to `_para()`/`_heading()`, both of
which call `html.escape()` on their entire argument — so a course name
containing `<script>` is escaped as part of the sentence it sits in rather
than slipping through unescaped. Checked specifically because `_table()`'s
own docstring says "each row's cells are markup" (i.e. pre-escaped by the
caller) — confirmed every call site does escape first. `_subject_safe()`
collapses whitespace (defeating CR/LF header injection) and every one of the
three renderers' subjects funnels through the shared `_rendered()` helper, so
there is no renderer that could forget it. No `.like()`/raw SQL in the new
code; no CSV export in this delta.

### Schema & migration integrity (dimension 7)

Both new migrations are read in full and match the established pattern:
guarded by `_has_table`/`_has_column` (Pitfall #26, tolerating a
`create_all`-built database), every new column nullable with no settling
needed (Pitfall #35 — explicitly argued in both docstrings), and
`monthly_training_email_sends`' `UniqueConstraint("organization_id", "kind",
"period", "recipient_key")` is the idempotency key the sender's claim-before-
send pattern relies on (Pitfall #36) — `test_upgrade_twice_is_a_no_op` and
the migration's own reversibility are tested
(`test_monthly_training_emails_migration.py`). `recipient_key` is
deliberately **not** a foreign key (the model's own comment: a `SET NULL`
would let a deleted member's rows escape the unique index under MySQL's
many-NULLs rule; a `CASCADE` would erase the send record) — a documented,
reasoned departure from the usual FK convention rather than an oversight.
`MonthlyTrainingEmailSend`/`TrainingUnmetSince` both use `ondelete="CASCADE"`
on their org/user/requirement FKs, so the `SET NULL`-needs-`nullable=True`
rule (Pitfall #2) does not apply to either. `generate_schema_docs.py --check`
confirms `DATABASE_SCHEMA.md` reflects both migrations.

### Account-status gate (Pitfall #32) and separation from the rest of the module's privilege domain

`position_recipients.current_holder_ids` (unchanged, pre-existing, reused by
the new sender) filters `User.status.in_(ACTIVE_ACCOUNT_STATUSES)` — no new
literal `== UserStatus.ACTIVE` introduced. Separately: the new "Required —
recipients cannot turn this off" checkbox on each monthly-email card calls a
**different** endpoint (`PUT /member-email-policy/kinds/{kind}`, Feature 25's
own surface) gated on `settings.manage`/`organization.update_settings` — a
strictly narrower pair than the `settings.manage`/`compliance.manage` OR-gate
on `PUT /compliance/config` that saves the email's on/off toggle and
recipients. Checked specifically because the two settings are edited on the
same card and saved by the same button: a `compliance.manage`-only officer
can turn an email on or change its recipients, but cannot make it mandatory —
the frontend disables the checkbox from the same `can_edit` flag the backend
computes from that permission check (`policy.can_edit`,
`email_templates.py:196`), and the server independently re-enforces it if the
disabled state were bypassed. No privilege-escalation path between the two
endpoints.

### Standing findings re-verified at their current citation

- **CS-8 (attestation dual control / immutability) — OPEN by design,
  unchanged.** `create_attestation`/`get_attestations`
  (`compliance_officer.py:104,121`) remain the only two routes touching an
  attestation.
- **`grace_period_days` unwired — unchanged, OPEN by design.** A fresh
  `grep -rn grace_period_days` across the three services that could read it
  still returns zero hits.
- **CMP2-1** (`compliance_member_notices` / `RollingRequirementLastMet`) —
  unchanged; still delegates to the shared grader and is still registered in
  `scheduled_tasks.py`. The one behavior change this pass makes to that file
  (recording the rolling-met date even when both notice settings are off,
  since the monthly chief's escalation now needs it) is a feature
  requirement, not a tenant-isolation or exposure change, and is covered by
  `test_lapse_clock_starts_while_every_email_is_off`.
- **CS9-2** (app-review, LOW — a failed online knowledge test reads
  "In progress" rather than reflecting the failure, until the window closes)
  is a status-label correctness question, not a checklist-dimension finding;
  left to `docs/app-review/compliance-skills.md`, not duplicated here.

### Findings

**0 new findings.** The real delta (an email preview endpoint, a settings
shape, a grading branch, two migrations, four new service files and one new
frontend component) was read in full against all seven checklist dimensions
rather than sampled, and every security-relevant behavior — the two-tier
permission check on the preview route, the rate limit's ordering and keying,
the in-org FK validation on stored positions, the consistent HTML escaping in
the new templates, the migrations' idempotency and nullability, and the
separation between the two permission domains on one settings card — already
has a test that was read directly (not merely counted) to confirm it asserts
what this write-up claims. CS-8 and `grace_period_days` remain the only
standing OPEN items, re-verified unchanged.

## Completion gate (pass 20)

| Check                                                                                                                                                                                                                                     | Result                                                                                                                                                                                                                                                                                    |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `flake8==7.4.1` on `app/ tests/ alembic/`                                                                                                                                                                                                 | ✅ 0 violations                                                                                                                                                                                                                                                                           |
| `python3.13 -m black==26.10.1 --check` on `app/ tests/ alembic/` (bare `black` on `PATH` resolved a stray `26.5.1`; `python3.13 -m black` resolved the pinned version)                                                                    | ✅ 3,923 files unchanged                                                                                                                                                                                                                                                                  |
| `isort==9.0.2 --check-only` on `app/ tests/ alembic/`                                                                                                                                                                                     | ✅ clean                                                                                                                                                                                                                                                                                  |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                                                                                         | ✅ single head `5c467f71e7e0`, 903 revisions at review start; re-checked after a mid-pass `origin/main` merge (PR #5230/#5221, unrelated — event-request form intake, after-commit savepoints — no conflict with this feature's edits) — still single head, `af7ce2cdcae0`, 904 revisions |
| `python3 scripts/generate_schema_docs.py --check`                                                                                                                                                                                         | ✅ `DATABASE_SCHEMA.md` is up to date                                                                                                                                                                                                                                                     |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                                                                                                                                                                         | ✅ 355 routes, 0 errors, 0 warnings                                                                                                                                                                                                                                                       |
| `python3 scripts/check_endpoint_permissions.py --strict` (repo root, endpoint docstring changed)                                                                                                                                          | ✅ 2,457 documented route handlers, 0 errors, 0 warnings                                                                                                                                                                                                                                  |
| `DB_NAME=intranet_test python3 -m pytest tests/ -q -k "compliance or attestation or evaluation_credit or monthly_pace or mandatory_tier or session_attendance or rolling_requirement or credited_seat or seat_hours or monthly_training"` | ✅ 1,146 passed, 1 pre-existing environment-only skip (`py_vapid`)                                                                                                                                                                                                                        |
| `cd frontend && npm run typecheck`                                                                                                                                                                                                        | ✅ 0 errors                                                                                                                                                                                                                                                                               |
| `cd frontend && npm run lint`                                                                                                                                                                                                             | ✅ 0 errors, 1 pre-existing warning in an unrelated test file (under the max-warnings-10 budget)                                                                                                                                                                                          |

**One environment-only gap closed, not a code fix:** this worktree's
long-lived local `intranet_test` database predated
`20261212_2119_719128e18512` (`training_unmet_since.last_reported_on`) and
failed 29 tests on `Unknown column` before the column was added with
`ALTER TABLE training_unmet_since ADD COLUMN last_reported_on DATE NULL`
(the migration's own declared type, read from the file rather than guessed);
the suite was re-run clean afterward. No application file was changed to
reach the passing result.

**Final disposition: 0 fixed (none needed — the real delta is sound as
written, verified against all seven dimensions with tests read directly, not
counted), 0 newly flagged. CS-8 and `grace_period_days` (both owner-accepted,
by design) remain the only standing OPEN items, re-verified unchanged.**

## Pass 19 (2026-12-06) — watchdog pickup, zero backend/frontend delta since pass 18, 0 new findings

**Prefix:** `CMP19` · **PR:** see `PROGRESS.md`'s **Open PR** row

**Watchdog pickup.** No open `claude/security-review-*` PR existed per a
fresh GitHub check before starting (the dedicated `/loop 30m
/security-review` session is unreachable, consistent with every prior
watchdog note). PR #4985 (Feature 19, Skills testing, pass 19) had already
merged into `main` as `9288d6cc3`; row 20 (Compliance) was confirmed the
next `⬜` row by reading `PROGRESS.md` directly.

### Scope check — zero delta since pass 18

Baseline `2fa953522` (pass 18's own merge, PR #4897) to current `main`
(`9288d6cc3`, 734 commits). `git diff --stat` across every one of this
feature's declared files —
`endpoints/compliance_config.py`, `endpoints/compliance_officer.py`,
`services/training_compliance.py`, `services/compliance_config_service.py`,
`services/compliance_officer_service.py`, `utils/compliance_profiles.py`,
`services/compliance_member_notices.py`, `models/compliance_config.py`,
`schemas/compliance_config.py` — returns nothing. A repo-wide `git diff
--stat` for `*compliance*`/`*rolling_requirement*` (backend, frontend and
`alembic/versions/`) also returns nothing: no other feature's work touched
anything compliance-named in this window, and no migration in range touches
a compliance-prefixed table. This is a genuinely idle window for the
feature, not an unchecked one — the full re-verification below was still
done directly against current code, not cited from pass 18.

### Fresh re-verification (not re-derived from pass 18's write-up)

- **Route enumeration (AST, not grep), rewritten this pass.** `(router, method,
path, handler)` triples for every `@router.get/post/put/patch/delete`
  decorator in both endpoint files: `compliance_config.py` **13 routes**,
  `compliance_officer.py` **8 routes**, **21/21 total**, unchanged from
  every prior pass. Cross-checked against the raw grep of both files for
  `require_permission(`/`require_all_permissions(`: every one of the 21
  routes carries a permission dependency — none gated on bare
  `Depends(get_current_user)` alone, and none left ungated.
- **Permission fit (dimension 2).** Every route requires an elevated
  permission (`training.manage`, `settings.manage`, `compliance.manage`,
  `reports.view`/`.manage`, or `compliance.view`); none is a `.view` gate on
  data that warrants `.manage` (no XC-2). `/contributed-hours`'s three-way OR
  (`training.manage`, `reports.view`, `compliance.view`) is the only
  multi-permission gate in the feature and is intentional/documented in its
  own docstring — not a broadly-seeded baseline grant (checked
  `DEFAULT_POSITIONS["member"]`/`firefighter`: none of the four strings
  appear in either).
- **Tenant isolation (dimension 3, XC-1/XC-3), read directly at the service
  layer, not cited.** Every by-id operation org-scopes: `update_profile`/
  `delete_profile` (`compliance_config_service.py:260,294`) join
  `ComplianceProfile` → `ComplianceConfig` and filter
  `ComplianceConfig.organization_id == organization_id`; `get_report`/
  `delete_report`/`email_existing_report` (`:822,837,858`) filter
  `ComplianceReport.organization_id == organization_id` directly.
  `_validate_profile_fks` (`:162-207`) validates every client-supplied FK
  (`required_requirement_ids`/`optional_requirement_ids` against
  `TrainingRequirement`, `role_ids` against `Position`,
  `admin_hours_requirements[].category_id` against `AdminHoursCategory`) is
  in-org before `create_profile`/`update_profile` persists it — XC-1 intact.
- **Injection (dimension 4).** The one `.like()` call in the feature
  (`training_compliance.py:1965`, certification-code matching) uses
  `like_pattern(code_key, prefix=True)` with `escape=LIKE_ESCAPE_CHAR` —
  Pitfall #25 satisfied. CSV export (`export_annual_report`,
  `compliance_officer.py:161`) uses `SafeCsvWriter`, never bare
  `csv.writer`. Report emails (`_email_report`,
  `compliance_config_service.py:708-709`) `html.escape` the org name and
  report-type label before interpolation.
- **Data exposure (dimension 5).** `/compliance/` is listed in
  `UNCACHEABLE_PREFIXES` (`frontend/src/utils/apiCache.ts:144`) and the
  router is mounted at that exact prefix (`api.py:696-703`) — confirmed by
  reading the mount, not assuming the string matches. `report_email_recipients`
  is redacted (changed/unchanged only, never the addresses) in the config
  audit-log diff (`_REDACTED_FIELDS`, `compliance_config.py:60`).
- **Abuse resistance (dimension 6).** `GET /attestations` and
  `GET /incomplete-records` bound `limit` (`le=100`/`le=200`); `/reports`
  bounds `limit`/`offset`. No unbounded `all()` over an org-wide table in
  either endpoint file.
- **Account-status gate (Pitfall #32).** Every member-roster query in scope
  (`compliance_officer_service.py:244,735,954`;
  `training_compliance.py:3179,3306` plus the in-Python
  `member.status in ACTIVE_ACCOUNT_STATUSES` check at `:2792`) filters
  `ACTIVE_ACCOUNT_STATUSES`, never a literal `== UserStatus.ACTIVE`.
- **Log formatting (Pitfall #33).** `compliance_member_notices.py`'s one
  `logger.info` call (`:610`) passes `sent`/`org_id` as positional arguments,
  never an f-string combined with logger args.
- **Schema/migration integrity (dimension 7).** `SET NULL` FKs in
  `models/compliance_config.py` (`created_by`/`generated_by`, both
  `ForeignKey(..., ondelete="SET NULL")`) are both `nullable=True`
  (`:190-191`, `:359-360`). No migration in range touches this feature.

### Standing findings re-verified at their current citation, not cited from pass 18

- **CS-8 (attestation dual control / immutability) — OPEN by design,
  unchanged.** `create_attestation`/`get_attestations`
  (`compliance_officer.py:104,121`) remain the only two routes touching an
  attestation; grepping the file for `attestation` beside a `@router.`
  decorator confirms no `put`/`patch`/`delete` exists for it.
- **`grace_period_days` unwired — unchanged, OPEN by design.** Declared at
  `models/compliance_config.py:113` and `schemas/compliance_config.py:125,175`;
  a fresh `grep -rn grace_period_days` across
  `training_compliance.py`/`compliance_config_service.py`/
  `compliance_officer_service.py` returns zero hits — still no reader.
  Already mirrored in `docs/KNOWN_LIMITATIONS.md`.
- **CMP2-1** (`compliance_member_notices` / `RollingRequirementLastMet`) —
  unchanged since pass 18; `send_member_compliance_notices` still delegates
  member grading to `grade_org_members` (the shared grader) and is still
  registered in `scheduled_tasks.py`.

No OPEN or FLAGGED item exists beyond CS-8 and `grace_period_days` (both
owner-accepted, by design); neither reopened by this pass.

### Frontend

The feature's declared frontend files (`ComplianceOfficerDashboard.tsx`,
`ComplianceRequirementsConfigPage.tsx`, `ComplianceMatrixTab.tsx`,
`complianceMatrixModel.ts`) are byte-identical to pass 18 per the repo-wide
`*compliance*` diff above — no new `window.confirm`/`alert`/`prompt`, no new
`dangerouslySetInnerHTML`, no new banned `.toLocale*`/`date-fns` import, no
bare `fetch(` to re-check.

### Findings

**0 new findings.** Zero code delta since pass 18's merge across every
declared file, backend and frontend, and across the whole repo for any
other `*compliance*`-named path. Every standing item was re-read at its
current line rather than cited, and both remain accurate.

## Completion gate (pass 19)

| Check                                                                                                                                                                                           | Result                                                           |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `flake8==7.4.1` on `app/ tests/ alembic/`                                                                                                                                                       | ✅ 0 violations                                                  |
| `black==26.10.1 --check` on `app/ tests/ alembic/`                                                                                                                                              | ✅ 3717 files unchanged                                          |
| `isort==9.0.2 --check-only` on `app/ tests/ alembic/`                                                                                                                                           | ✅ clean                                                         |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                                               | ✅ 864 revisions, single head `b911b3aee4e7`                     |
| `python3 scripts/generate_schema_docs.py --check`                                                                                                                                               | ✅ `DATABASE_SCHEMA.md` is up to date                            |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                                                                                                                               | ✅ 351 routes, 0 errors, 0 warnings                              |
| `python3 -m pytest tests/ -q -k "compliance or attestation or evaluation_credit or monthly_pace or mandatory_tier or session_attendance or rolling_requirement or credited_seat or seat_hours"` | ✅ 972 passed, 1 pre-existing environment-only skip (`py_vapid`) |
| `cd frontend && npm run typecheck`                                                                                                                                                              | ✅ 0 errors                                                      |
| `cd frontend && npm run lint`                                                                                                                                                                   | ✅ 0 errors/warnings (`--max-warnings 10`)                       |

**Final disposition: 0 fixed (none needed — zero code delta), 0 newly
flagged. CS-8 and `grace_period_days` (both owner-accepted, by design)
remain the only standing OPEN items, re-verified unchanged.**

## Pass 18 (2026-12-03) — watchdog pickup, real delta ("Excused" status, threshold-order validation, department-local report bounds), 0 new findings

**Prefix:** `CMP18` · **PR:** see `PROGRESS.md`'s **Open PR** row

**Watchdog note.** No open `claude/security-review-*` PR was found via a
fresh `gh api .../pulls` (state=open) check before starting — the five open
PRs at the time were two Dependabot bumps and three unrelated feature/app-
review PRs. PR #4895 (Feature 19, Skills testing, pass 18) had already
merged. No other Claude session was reachable on this machine, consistent
with every prior watchdog pass's note that the dedicated `/loop 30m
/security-review` session remains unreachable. Row 20 (Compliance) was
confirmed the next `⬜` row on freshly-pulled `origin/main`.

### Scope check — real delta since pass 17

Baseline `60820f32e` (pass 17's own merge, PR #4784) to current `main`
(`e8afdf70a`), checked with `git diff --stat`. Of this feature's declared
files, five carry real change:

- `backend/app/services/training_compliance.py` (+60/−6)
- `backend/app/services/compliance_config_service.py` (+76)
- `backend/app/services/compliance_officer_service.py` (+56/−21)
- `backend/app/services/compliance_member_notices.py` (+12/−4)
- `frontend/src/pages/ComplianceRequirementsConfigPage.tsx` (+55/−8)

Both endpoint files, both model/schema files, `compliance_profiles.py` and
the matrix/dashboard support files below are unchanged except where noted.
A repo-wide `git diff --stat` for `*compliance*` also surfaces
`ComplianceOfficerDashboard.tsx` (+125/−53), `ComplianceMatrixTab.tsx` (+9),
`complianceMatrixModel.ts` (+6/−2), and a 4-line addition to
`endpoints/training.py` (Feature 17's own file; Training core already
re-confirmed this lap) threading a new `excused` flag onto the matrix's
response schema. The remaining compliance-named hits
(`ComplianceSection.tsx`/test — Facilities, Feature 12;
`ComplianceRoster.tsx`/`SubjectCompliancePanel.tsx`/tests — medical
screening, Feature 9; `test_compliance_skills_pass6/7*.py` — Skills
testing, Feature 19; `AdminHoursPage.compliance.test.tsx` — Admin hours,
Feature 21; `EquipmentCheckReportsPage.compliance.test.tsx` — Equipment
check, Feature 14) belong to other features, each already ✅ this lap or
reviewed from their own feature's angle, and are out of this pass's scope.
No migration in range touches a compliance-prefixed table (`git diff
--stat` for `backend/alembic/versions/*` against `*compliance*`/
`*rolling_requirement*`: zero hits).

### The real work

- **"Excused for the whole period" status (`training_compliance.py`,
  owner decisions 2026-11-30/2026-12-01).** A new `_excused_for_whole_period`
  helper and `RequirementEvaluation.excused` flag mark a requirement as
  "completed" (counted as met) but distinguishable as excused, when waivers
  or leave cover every month/session of the period (`fully_excused`, from
  `training_waiver_service`) — added at all four prorated-month branches
  (SESSIONS/COURSES/HOURS/CERTIFICATION-with-renewal — read each call site,
  all four pass the same `_waivers`/`waived_months` the existing proration
  logic already computed) and the SESSION_ATTENDANCE tally branch (`tally.held
== 0` stays "not yet held"; the new `tally.charged == 0` branch is excused).
  Pure computation over values already derived from the member's own
  already-fetched, already-org-scoped waiver/record set — no new query, no
  new client input, no tenancy surface. A new `session_counts_for` helper
  (date-window + join-date check) exists so a waiver-eligibility reader
  applies the identical "does this session count" rule the tally itself uses,
  rather than a second, divergent definition — directly in service of
  Pitfall #29 (one definition, not a re-derived one). The response field is
  threaded through `endpoints/training.py`'s matrix schema (+4 lines, additive
  boolean) and consumed as-is by the frontend (`complianceMatrixModel.ts`'s
  `toneOf`/`isMetTone` read `cell.excused` directly rather than
  re-computing it — the Pitfall #29 shape, not a re-derivation) and
  `ComplianceMatrixTab.tsx` (a new, visually-neutral `CellTone.EXCUSED` swatch
  and legend entry, never styled as "met"). No auth/tenancy/injection surface
  in any of it.
- **Threshold-order validation (`compliance_config_service.py`).** A new
  `_check_effective_thresholds`/`_effective` pair refuses an `at_risk_threshold`
  above `compliant_threshold` on `update_config`, `create_profile` and
  `update_profile`, including a **partial** update that names only one side
  (the existing schema-level check only fired when both arrived in the same
  payload) and a profile override that leaves one side inheriting the org
  default. Read `create_profile`/`update_profile`/`update_config` in full:
  `config` is guaranteed non-`None` everywhere `config.compliant_threshold`/
  `config.at_risk_threshold` is dereferenced (an explicit `ValueError` guard
  precedes it in `create_profile`; `update_config`'s own ternary covers the
  create-on-first-save path). `_effective` mirrors `training_compliance.py`'s
  own "`is not None`, not truthy" resolution order from CMP2-3 (pass 2) —
  an explicit override of `0` still stands, a cleared override still falls
  back to the org default — so the new guard checks the same pair the grader
  will actually read, not a stale or differently-resolved one. No new
  by-id query; `organization_id` is the caller's own, unchanged from pass 17.
- **Department-local report period bounds (`compliance_officer_service.py`).**
  A new `_department_period_bounds` helper (org-timezone midnight-to-midnight,
  half-open) replaces three ad-hoc UTC-midnight constructions in
  `ContributedHoursService`/`AnnualComplianceReportService`, matching the
  pattern `admin_hours_service` already uses elsewhere (Pitfall #40's family:
  a UTC calendar boundary disagreeing with the department's own). The same
  commit also added a missing `AdminHoursEntry.user_id.in_(member_ids)`
  filter to the admin-hours-by-category breakdown query, which previously
  summed every org member's approved admin hours in range rather than just
  the report's own cohort — a within-org aggregation bug (the query was
  already `organization_id`-scoped), not a cross-tenant one; confirmed by
  reading the query's existing `AdminHoursEntry.organization_id ==
organization_id` clause, unchanged. `member_ids` itself is unchanged
  by this delta, still the caller's own already-scoped member list.
- **`send_member_compliance_notices` commits per member, not once per org
  (`compliance_member_notices.py`, Pitfall #36).** Previously a single
  `db.commit()` after the whole org loop meant one member's send failure
  rolled back every earlier member's already-sent sent-log row through the
  scheduler's per-org guard, so those members were re-emailed on the next
  run. Now commits after each member who was sent something, narrowing a
  re-send to the one member whose send was in flight when a failure occurred.
  Verified `expire_on_commit=False` is the session-wide default
  (`app/core/database.py:139`) before treating the mid-loop commit as safe —
  the loop's already-loaded `graded`/`org` objects are not expired by the
  earlier commits, so no stray lazy-load mid-async-function. The log call on
  the final line was also changed from an f-string to positional logger
  arguments (`logger.info("... {} ... {}", sent, org_id)`) — not itself a
  finding (the old form had no re-parse risk, since it passed no extra
  positional/keyword arguments to re-parse the f-string against), but brought
  in line with Pitfall #33's house style.
- **Frontend race-condition and accessibility fixes
  (`ComplianceRequirementsConfigPage.tsx`, `ComplianceOfficerDashboard.tsx`).**
  A `configLoadFailed` flag now suppresses the Thresholds/Profiles/Schedule
  tabs (which all save the whole config) when the initial load failed, so a
  save can no longer write the built-in 100/75 defaults over a department's
  real, merely-unfetched thresholds; Report History (which reads its own list)
  stays usable. A `loadSeq` ref on the annual report loader discards a
  superseded year's response if a newer one has already started, so a slow
  first year can no longer overwrite a faster second year's figures. A
  double-send guard (`emailingRef`) disables the Email Report button while a
  send is in flight — a UX nicety, not a security boundary, since mailing a
  report twice has no security consequence. Modal/dialog `role="dialog"`/
  `aria-modal`/`aria-labelledby`/`aria-label` additions are accessibility-only.
  None of this touches an API call's shape, an auth header, or a permission
  check — re-swept the full diff for `window.confirm`/`alert`/`prompt`,
  `dangerouslySetInnerHTML`, banned `.toLocale*`/`date-fns`, a bare `fetch(`:
  zero hits.

### Route re-enumeration

Both endpoint files re-walked by AST (not grep): `compliance_config.py`
**13 routes**, `compliance_officer.py` **8 routes**, **21/21 total**,
unchanged from pass 17. Every route still carries a recognized
`Depends(require_permission(...))`/`Depends(require_all_permissions(...))` —
confirmed by AST (no route in either file's decorator-body dump lacks one).
Permission strings unchanged from pass 17.

### Standing findings re-verified at their current citation

- **CS-8 (attestation dual control / immutability) — OPEN by design,
  unchanged.** `create_attestation`/`get_attestations`
  (`compliance_officer.py:105,122`) remain the only two routes touching an
  attestation; no update or delete route exists.
- **`grace_period_days` unwired — unchanged, OPEN by design.** Fresh
  `grep -rn "grace_period_days" backend/app` hits only this feature's own
  declaration files (`models/compliance_config.py:113`,
  `schemas/compliance_config.py:125,175`) plus `dues_terms.py`,
  `medical_screening_service.py`, `training_enhancement_service.py`, and
  `finance.py`'s own unrelated same-named columns on different models —
  confirmed by model, not by name alone. Still no reader on
  `ComplianceConfig`'s own column. Already mirrored in
  `docs/KNOWN_LIMITATIONS.md`.
- **CMP2-1** (`compliance_member_notices` / `RollingRequirementLastMet`) —
  unchanged since pass 17; still registered in `scheduled_tasks.py`.

No OPEN or FLAGGED item exists beyond CS-8 and `grace_period_days` (both
owner-accepted, by design); neither reopened by this pass's delta.

### Findings

**0 new findings.** All five pieces of this pass's real delta were written
by other work (two owner-decision features, one app-review-style validation
and UX pass) and are already-merged, already-tested; this pass's contribution
is tracing each through this feature's own grading/config/reporting surface
end to end for tenancy, injection and Pitfall #29 correctness, and
re-confirming every standing item unchanged. Every change operates on
already-scoped inputs (an org-filtered query, the caller's own `org_id`, or
already-fetched per-member data) or is pure computation with no new input.

## Completion gate (pass 18)

| Check                                                                                                                                                                                              | Result                                                               |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| `flake8==7.4.1` (CI's pin, via `python3.13 -m flake8`) on `app/ tests/ alembic/`                                                                                                                   | ✅ 0 violations                                                      |
| `black==26.10.1 --check` (via `python3.13 -m black`) on `app/ tests/ alembic/`                                                                                                                     | ✅ 3676 files unchanged                                              |
| `isort==9.0.2 --check-only` (via `python3.13 -m isort`) on `app/ tests/ alembic/`                                                                                                                  | ✅ clean                                                             |
| `python3.13 scripts/validate_migrations.py --strict`                                                                                                                                               | ✅ 857 revisions, single head `f4a8c2e6b9d1`                         |
| `python3.13 scripts/generate_schema_docs.py --check`                                                                                                                                               | ✅ `DATABASE_SCHEMA.md` is up to date                                |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                                                                                                                                  | ✅ 348 routes, 0 errors, 0 warnings                                  |
| `python3.13 -m pytest tests/ -q -k "compliance or attestation or evaluation_credit or monthly_pace or mandatory_tier or session_attendance or rolling_requirement or credited_seat or seat_hours"` | ✅ 972 passed, 1 skipped (pre-existing `py_vapid` optional-dep skip) |
| `cd frontend && npm run typecheck`                                                                                                                                                                 | ✅ 0 errors                                                          |
| `cd frontend && npm run lint`                                                                                                                                                                      | ✅ 0 errors/warnings (`--max-warnings 10`)                           |

**Final disposition: 0 fixed (none needed — all five pieces of the real
delta were already correct), 0 newly flagged. CS-8 and `grace_period_days`
(both owner-accepted, by design) remain the only standing OPEN items,
re-verified unchanged.**

## Pass 17 (2026-11-30) — watchdog pickup, real delta (custom-window date clamping, seat-limited shift credit), 0 new findings

**Prefix:** `CMP17` · **PR:** see `PROGRESS.md`'s **Open PR** row

**Watchdog note.** No open `claude/security-review-*` PR was found via a fresh
`list_pull_requests` (state=open) before starting (only #4782 and #4783, two
unrelated feature PRs). PR #4781 (Feature 19, Skills testing, pass 17) had
already merged, confirmed via its `pull_request.closed`/`outcome: merged`
webhook event with CI green on its final head SHA. Row 20 (Compliance) was
confirmed the next `⬜` row on freshly-pulled `origin/main`.

### Scope check — real delta since pass 16

Baseline `74f6fd0d7` (pass 16's own merge, PR #4695) to current `main`,
checked with `git diff --stat`, not assumed from the commit log (this
repo's clone is not shallow this pass — `git merge-base --is-ancestor
74f6fd0d7 origin/main` resolves directly). Every declared-scope file is
byte-identical to pass 16 except two:

- `backend/app/services/training_compliance.py` (+69/−25)
- `frontend/src/pages/ComplianceRequirementsConfigPage.tsx` (+14/−14,
  checkbox-alignment CSS only — read in full, no logic or API-call change)

Both endpoint files, both model/schema files, `compliance_config_service.py`,
`compliance_officer_service.py` (aside from pass 16's own already-recorded
rename), `compliance_profiles.py`, `compliance_member_notices.py`,
`ComplianceOfficerDashboard.tsx`, `ComplianceMatrixTab.tsx`,
`complianceMatrixModel.ts`, `requirementPace.ts` and `complianceForecast.ts`
are byte-identical to pass 16. No migration touches a compliance-prefixed
table or `RollingRequirementLastMet` since pass 16 (7 new migration files in
range, none matching on `git diff --stat` for `*compliance*`/
`*rolling_requirement*`). A repo-wide `git diff --stat` for `*compliance*`
(excluding this rotation's own docs) surfaces only the two files above plus
`docs/training-compliance-calculations.md` (prose, below) and two
other-module frontend test files
(`AdminHoursPage.compliance.test.tsx`, `EquipmentCheckReportsPage.compliance.test.tsx`
— Feature 21/Equipment-check's own test suites, not this feature's scope).

### The real work — `training_compliance.py`

Two independent pieces, from two different source commits (`be66b5cd9c`, an
app-review pass on Training, and `170f1693e9`, an owner-decision shift-seat
feature), both already reviewed from their own feature's angle
(`docs/security-review/TR-17-training-core.md` pass 17,
`docs/security-review/SCH-15-scheduling.md`), reviewed here for this file's
own compliance-grading angle:

- **`_clamped_date` (date-math robustness fix, `be66b5cd9c`).**
  `_get_custom_annual_window` and `next_window_opens` previously built
  `date(year, month, end_day)` directly from a department's configured custom
  period; an unset `end_day` defaulted via `calendar.monthrange(today.year,
end_month)` — **the wrong year** for a cross-year window's `cycle_start_a`/
  `cycle_end_b`, which read a different year's month length — and an
  explicit `end_day` of 29-31 raised `ValueError` outright in a month that
  does not have it (Feb 29 outside a leap year, June 31, etc.), which would
  have taken every member's grade in the department down at once on the
  unlucky day a custom window's boundary fell in such a month. `_clamped_date`
  now holds the day to `calendar.monthrange(year, month)[1]` using the
  **window's own year**, not `today.year`, for every call site. Pure date
  arithmetic, no new query, no new input — traced each of the four call
  sites (`cycle_end_a/start_a/end_b/start_b`, the same-year branch, and
  `next_window_opens`'s own end/start) to confirm the year passed to
  `_clamped_date` is the cycle's own year, not always `today.year`.
- **Seat-limited shift credit (`170f1693e9`, owner decisions 2026-11-26).**
  `_require_shift_dates` — "every reader of a member's shifts for one
  requirement comes through here" — now narrows `shift_dates` through
  `dates_in_seat(list(shift_dates), getattr(req, "credited_seat", None))`
  before returning them. `load_credited_shift_dates` now outer-joins a new
  shared subquery, `member_seat_on_shift` (`app/utils/shift_seats.py`, new
  file, read in full), to tag each attendance date with the seat
  (`ShiftAssignment.position`, lowest value when seated twice) the member
  held on that shift, wrapping it in `SeatedDate` (a `date` subclass that
  carries a `.seat` and compares/sorts/formats as the date it is — confirmed
  by reading `__new__`/`__reduce__`, no behavior divergence for any of the
  ~50 call sites that read these lists as plain dates); an external
  (another-agency) shift keeps the unconditional `SeatedDate(shift_date,
None)` it already had, so it never counts toward any seat — matching the
  module's own fix-up comment. With no `credited_seat` set (`None`, every
  pre-existing requirement), `seat_key(None)` is `None` and `dates_in_seat`
  returns every date unchanged — confirmed by reading `dates_in_seat`
  directly, not inferred from the commit message — so this is a pure
  narrowing, never a widening, of an existing grade.
  - **Tenancy:** `member_seat_on_shift`'s own subquery carries no org filter
    of its own (by design — it takes `*filters` from the caller and is
    always consumed through a join), but every consumer in this file reaches
    it only by outer-joining on `seats.c.shift_id == Shift.id`, and `Shift`
    is already filtered to `Shift.organization_id == str(org_id)` (the
    caller's own `org_id`, never client-supplied) in the same query — so a
    `ShiftAssignment` row belonging to a different organization's shift
    cannot join (shift ids are UUIDs, not reused across orgs) and cannot
    surface here. This is the same shape already reviewed for
    `duty_shifts_only()` at pass 16, applied to a second shared helper from
    the same new utility module. `member_ids`/`ids` is the caller's own
    already-org-scoped member-id list, unchanged by this delta.
  - **Grading correctness (Pitfall #29 angle — not a security finding, but
    the thing this feature is the one source of truth for):** the SQL
    aggregate's `GROUP BY` gained `seats.c.position`, so two attendances on
    the same calendar day in **different** seats are now counted as two
    separate groups (previously summed into one `count(ShiftAttendance.id)`
    with no seat distinction) — correct, since a seat-limited requirement
    must tell them apart; two attendances the same day in the **same** seat
    still group together (the outer join yields one `seats` row per
    `(shift_id, user_id)`, so every attendance for that shift/user pair
    joins to the identical seat value), so an unlimited requirement's total
    shift count is unaffected. `tests/test_requirement_credited_seat.py`
    (already reviewed and passing per TR-17 pass 17) exercises exactly this:
    a driver-seat requirement reads 1 shift / 12 hours against a year that
    also has an officer-seat shift, a no-seat shift, an external shift and
    an unfinalized shift, while the unlimited sibling requirement still
    reads all 4 finalized-or-external shifts.
  - **Legacy-spelling equivalence** (`seat_key`/`seat_matches`, via
    `canonical_position`/`position_spellings`) means a department's old "EMT"
    assignment still counts toward a requirement configured with the
    canonical "ems" seat — read directly in `app/utils/positions.py`
    (unchanged, out of this diff) rather than assumed from the docstring.

No tenancy, authorization, injection, or data-exposure gap in either piece:
the date-clamping fix is pure arithmetic with no new input, and the
seat-filtering fix narrows an already org-scoped, already-caller-supplied
query without introducing a new unscoped read.

`docs/training-compliance-calculations.md`'s own two new paragraphs (the
double-credit note and the seat-limited-shift note) are prose documenting
code already reviewed elsewhere (the double-credit flag is Training's own
surface, not this feature's; the seat note documents exactly the mechanism
reviewed above) — read in full, no discrepancy found between the doc and the
code it describes.

### Frontend

The one changed file (`ComplianceRequirementsConfigPage.tsx`) re-swept for
`window.confirm`/`alert`/`prompt`, `dangerouslySetInnerHTML`, banned
`.toLocale*`/`date-fns`, a bare `fetch(` — zero hits. The diff is checkbox
vertical-alignment only (`items-center` → `items-start` plus `mt-0.5`/`py-3`
spacing on three wrapping choice-row labels, part of a repo-wide alignment
sweep — see commit `26dd5871f8`): no logic change, no new API call, no new
rendered field.

### Route re-enumeration

Both endpoint files re-walked by AST (not grep): `compliance_config.py`
**13 routes**, `compliance_officer.py` **8 routes**, **21/21 total**,
unchanged from pass 16. Every route still carries a recognized
`Depends(require_permission(...))` — confirmed for each by direct read,
including `get_contributed_hours`, whose permission call spans three lines
and is easy to miss with a single-line grep (verified by reading the
function signature directly, not trusted from a grep that initially missed
it during this pass). Permission strings unchanged from pass 16
(`training.manage`/`settings.manage`/`compliance.manage`/`compliance.view`/
`reports.*` combinations — no broadened grant).

### Standing findings re-verified at their current citation

- **CS-8 (attestation dual control / immutability) — OPEN by design,
  unchanged.** `create_attestation`/`get_attestations`
  (`compliance_officer.py:104,121`) remain the only two routes touching an
  attestation; no update or delete route exists. This is a deliberate
  design choice (an attestation is meant to be immutable once filed, visible
  only through the audit trail), not a gap awaiting a decision, which is why
  it has no dedicated `docs/KNOWN_LIMITATIONS.md` row of its own.
- **`grace_period_days` unwired — unchanged, OPEN by design.** Fresh
  `grep -rn "grace_period_days" backend/app` hits only this feature's own
  declaration files (`models/compliance_config.py:113`,
  `schemas/compliance_config.py:125,175`) plus `dues_terms.py`,
  `medical_screening_service.py`, `training_enhancement_service.py`, and
  `finance.py`'s own unrelated same-named columns on different models —
  confirmed by model, not by name alone. Still no reader on
  `ComplianceConfig`'s own column. Already mirrored in
  `docs/KNOWN_LIMITATIONS.md`'s "Compliance: 'notify non-compliant members' /
  reminder-days settings were stored but never sent" row ("**Not changed:**
  `grace_period_days` is still not consulted by any grading").
- **CMP2-1** (`compliance_member_notices` / `RollingRequirementLastMet`) —
  unchanged since pass 16; still registered in `scheduled_tasks.py`, no diff
  in range.

No OPEN or FLAGGED item exists beyond CS-8 and `grace_period_days` (both
owner-accepted, by design); neither reopened by this pass's delta.

### Findings

**0 new findings.** Both pieces of this pass's real delta were written by
other work (an app-review pass on Training, an owner-decision shift-seat
feature) and already reviewed once each from their own feature's angle; this
pass's contribution is tracing both through this feature's own grading file
end to end for tenancy, injection and Pitfall #29 correctness, and
re-confirming every standing item unchanged. Every grading change operates on
already-scoped inputs (an org-filtered `Shift`/caller-supplied `org_id`) or is
pure computation with no new input.

## Completion gate (pass 17)

| Check                                                                                                                                                                                              | Result                                                                |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `flake8==7.4.1` (CI's pin) on `app/ tests/ alembic/`                                                                                                                                               | ✅ 0 violations                                                       |
| `black==26.10.1 --check` on `app/ tests/ alembic/` (via `python3.13 -m black`; `/root/.local/bin/black` was a stale `uv`-tool install at 26.5.1)                                                   | ✅ 3588 files unchanged                                               |
| `isort==9.0.2 --check-only` on `app/ tests/ alembic/`                                                                                                                                              | ✅ clean                                                              |
| `python3.13 scripts/validate_migrations.py --strict`                                                                                                                                               | ✅ 847 revisions, single head `7c3e9a51b2d4`                          |
| `python3.13 scripts/generate_schema_docs.py --check`                                                                                                                                               | ✅ `DATABASE_SCHEMA.md` is up to date                                 |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                                                                                                                                  | ✅ 345 routes, 0 errors, 0 warnings                                   |
| `python3.13 -m pytest tests/ -q -k "compliance or attestation or evaluation_credit or monthly_pace or mandatory_tier or session_attendance or rolling_requirement or credited_seat or seat_hours"` | ✅ 941 passed, 1 skipped (pre-existing `pywebpush` optional-dep skip) |
| `cd frontend && npm run typecheck`                                                                                                                                                                 | ✅ 0 errors                                                           |
| `cd frontend && npm run lint`                                                                                                                                                                      | ✅ 0 errors/warnings (`--max-warnings 10`)                            |

**Final disposition: 0 fixed (none needed — both pieces of the real delta
were already correct), 0 newly flagged. CS-8 and `grace_period_days` (both
owner-accepted, by design) remain the only standing OPEN items, re-verified
unchanged.**

## Pass 16 (2026-11-25) — watchdog pickup, real delta (monthly-pace proration, shift-credited HOURS, rolling-requirement notice key, former-member standing, department-average classification), 0 new findings

**Prefix:** `CMP16` · **PR:** see `PROGRESS.md`'s **Open PR** row

**Watchdog note.** The dedicated `/loop 30m /security-review` session
(`session_011T1ZyyLrD5HagusgK9uDw2`) remains unreachable (`ListAgents` → "No
reachable agents"). This watchdog merged PR #4694 (Feature 19, Skills
testing, pass 16) after its CI went fully green, then confirmed via a fresh
`list_pull_requests` (state=open) that no `claude/security-review-*` head
remained before starting this feature. Row 20 (Compliance) was confirmed the
next `⬜` row by reading the rotation table directly on freshly-pulled
`origin/main`.

### Scope check — real delta since pass 15

Baseline `38b981470` (pass 15's own merge, PR #4497) to current `main`. Three
backend files and four frontend files carry a real diff; every other
declared-scope file (`compliance_config.py`, `compliance_officer.py`,
`compliance_config_service.py`, `compliance_profiles.py`, both
`schemas`/`models` files, `ComplianceRequirementsConfigPage.tsx`,
`requirementPace.ts`) is byte-identical to pass 15, confirmed by
`git diff --stat`, not assumed from the commit log.

- `backend/app/services/training_compliance.py` (+215/−30, the feature's own
  grading module) — five independent pieces, below.
- `backend/app/services/compliance_member_notices.py` (+98/−7) — the
  rolling-requirement notice key now carries the last date the member met the
  requirement, via a new `RollingRequirementLastMet` table, rather than the
  bare requirement id pass 15 shipped (which told a member only once, ever).
- `backend/app/services/compliance_officer_service.py` (+3/−1) — a
  mislabelled annual-report field renamed from `records_with_certification`
  to `records_with_course_name` (CS-9: it was always a course-name check, no
  certification field fed it).
- `frontend/src/pages/ComplianceMatrixTab.tsx` (+17/−2),
  `frontend/src/pages/training/complianceMatrixModel.ts` (+45/−9),
  `frontend/src/utils/complianceForecast.ts` (new, +23) — certification
  expiry columns on the matrix CSV export, a certification-specific cell
  wording, a tone fix so a met hours/courses cell's _next_ renewal date can no
  longer flip it to "lapsed", and a response-shape guard for the forecast
  endpoint's new `{members, averages}` envelope.
- `frontend/src/pages/ComplianceOfficerDashboard.tsx` (+29/−35) — the
  forecast's department averages and their colouring now come from the
  server's own classification (`ComplianceGrading.classify_average`) instead
  of this screen's locally-computed percentage bands (CLAUDE.md Pitfall #29).

New shared code this delta leans on, read in full: `app/utils/duty_shifts.py`
(`duty_shifts_only()` — a pure `Shift.is_outreach.is_(False)` filter clause,
owned by Scheduling/Feature 15, already ✅; composed into this feature's
already org-scoped `load_credited_shift_dates` query with no scoping effect
of its own).

### The real work — `training_compliance.py`

Read in full, each piece traced for tenancy/injection/exposure even where the
commit message already states intent:

- **`monthly_pace`'s proration fix.** Pass 15 shipped an all-or-nothing
  `waived` filter that dropped an entire month's hours whenever any part of
  it was excused. This pass weights each month by `1 - waived_share`
  (clamped to [0, 1]), so a half-excused month counts half a month and half
  its hours. Pure arithmetic over rows a caller already computed — no query,
  no new input, confirmed `average = hours / active_months` only sums when
  `weight > 0`, so a fully-excused month is still excluded exactly as before
  (division-by-zero guarded by `active_months > 0`).
- **Shift-credited HOURS requirements** (`CreditedHours` dataclass,
  `credited_hours` parameter threaded through
  `evaluate_member_requirement_detail` → `_grade_member_requirement`). A new
  caller (the Scheduling Shift Compliance report — Feature 15, not this
  feature) can substitute shift hours for training records on an HOURS
  requirement. The branch is additive and backward-compatible: every
  existing caller passes `credited_hours=None` and gets the unchanged
  `hours_record_counts` path; the new branch reuses the same `apply_recency`
  cut-off and window bounds, so a shift-credited figure is prorated by
  exactly the same rules as a training-record one (the point, per the
  function's own docstring). No I/O in this file — the caller loads and
  org-scopes the shift rows (Feature 15's concern; this feature's one touch
  is the pure dataclass shape and the grading branch).
- **`load_credited_shift_dates`'s new `duty_shifts_only()` clause** excludes
  outreach-sheet shifts from counting toward shift-credited totals (owner
  decision 2026-11-24, to stop double-counting hours already credited
  through the outreach sheet). Composed inside the pre-existing
  `Shift.organization_id == str(org_id)` filter — no scoping change, the
  query was already org-scoped and remains so.
- **`matching_profiles`/`admin_hours_profile` refactor.** `_find_matching_profile`
  (used by all of this feature's own grading) is now `matching_profiles(...)[0]`
  — identical behavior, confirmed by reading both functions: same
  `ordered_profiles` resolution order, same `is_active`/membership-type/role
  matching, same "first match wins". The new `admin_hours_profile` (consumed
  by `admin_hours_service.py`, Feature 21, not yet in rotation) walks the
  same ordered match list for the first profile that actually sets
  `admin_hours_requirements`. Its one call site
  (`admin_hours_service.py:2389`) resolves both `user` and `config` through
  already org-scoped queries (`UserModel.id == user_id, UserModel.organization_id
== organization_id`; `ComplianceConfig.organization_id == organization_id`)
  before calling it — no client-supplied id reaches `admin_hours_profile`
  unscoped.
- **`classify_standing`/`_standing_for_pct` split** factors the
  pct-to-standing threshold ladder into a shared pure function, called with
  the already-rounded `pct` so a displayed 75.0 still reads the same side of
  a 75 bar as before (Pitfall #29's "one definition" discipline, just
  factored rather than duplicated).
- **`ComplianceGrading.classify_average`** (new) — a department-wide average
  over `(pct, standing)` tuples a caller already computed per member,
  classified by the department's own thresholds/threshold type rather than
  the caller inventing its own bands. Consumed by
  `training_enhancement_service.py`'s forecast report (Feature 18, already
  ✅ this lap, reviewed there) and by `ComplianceOfficerDashboard.tsx` below.
  Pure, no query.
- **`is_current_member`/`STANDING_NOT_CURRENT_MEMBER`** (new) — the one
  definition of "is this a current member" (`ACTIVE_ACCOUNT_STATUSES` per
  CLAUDE.md Pitfall #32, plus `deleted_at is None`), consumed by
  `training.py`'s profile card and `training_module_config.py`'s officer
  member view (both Feature 17, already ✅ this lap) so neither screen grades
  a former member — the exact Pitfall #29 failure mode this feature's own
  pass-15 note flagged as a risk, now closed for these two call sites.

No tenancy, authorization, injection, or data-exposure gap in any of the
above: the only new table write (`RollingRequirementLastMet`, below) is
org-scoped on read and write; every other change is pure computation over
already-scoped, already-loaded inputs.

### The real work — `compliance_member_notices.py` / `RollingRequirementLastMet`

`_record_rolling_met` is called for every graded member (not just those
emailed) once per `send_member_compliance_notices` run, which the scheduled-
task claim mechanism (`app/core/background_claim.py`, CLAUDE.md's standing
table) already prevents from running concurrently for one org. It reads
`RollingRequirementLastMet` filtered by `organization_id == org_id` (the
caller's own org, never client-supplied — this function runs from a
scheduled task, not a request handler), and writes through a lookup-then-
insert-or-advance pattern backed by a `UniqueConstraint("user_id",
"requirement_id")` on the model (`backend/app/models/training.py:5424`,
migration `20261123_0626_07abf8e6553b`) — idempotent per Pitfall #36: a
second run the same day finds the row and only ever moves `last_met_on`
forward (`elif row.last_met_on < today`), never backward, and a row that
already reflects today's date is left untouched. Both FKs
(`organization_id`, `user_id`, `requirement_id`) are `ondelete="CASCADE"`
and `nullable=False`, matching Pitfall #2's shape for a column that is never
optional. The notice key itself (`_unmet_key`) embeds only an id and an ISO
date — no free text, nothing PHI-bearing, consistent with Pitfall #33's "an
id answers the question" preference over logging/keying on free text.

`compliance_officer_service.py`'s `records_with_course_name` rename is a
one-line label fix with no behavior change (the value it reports,
`field_lookup.get("course_name", 0)`, is unchanged) — not a finding, a
correction of CS-9's own residual naming issue.

### Frontend

All four changed files re-swept for `window.confirm`/`alert`/`prompt`,
`dangerouslySetInnerHTML`, banned `.toLocale*`/`date-fns`, a bare `fetch(` —
zero hits, matching every prior pass. No new API call in any of them.
`complianceMatrixModel.ts`'s `toneOf` fix (an hours/courses cell that is
_met_ can no longer be flipped to `LAPSED`/`SOON` by its own next renewal
date — that demotion contradicted the backend's own `status`, the same
Pitfall #29 shape as the standing-colour fixes above) is read-only display
logic over server-sent fields, confirmed by tracing every branch of the
`if (MET_STATUSES.has(cell.status))` block. `complianceForecast.ts`'s new
`isForecastReport` type guard rejects a malformed or captive-portal response
before it reaches the table (confirmed: `generate_compliance_forecast_report`
in `training_enhancement_service.py`, Feature 18's own file, is the only
producer of this shape, and matches the guard's `{members, averages:
{current, days_30, days_60, days_90}}` shape field-for-field). The CSV
export's new per-certification expiry columns (`certificationExpiryText`)
format only a date string or one of three fixed labels — no new free-text
field reaches the exported CSV, so no new Pitfall #15-class concern (this
export already builds client-side via `buildCsv`/`downloadCsv`, not
`SafeCsvWriter`, which is a backend-only mechanism; unchanged by this pass).

### Route re-enumeration

Both endpoint files re-walked by AST: **21 routes** (13 + 8), unchanged from
pass 15. Both files are byte-identical to pass 15 (confirmed via
`git diff --stat`, zero hunks). Every route still carries a recognized
`Depends(require_permission(...))` — re-confirmed by direct grep of both
files, not by trusting the unchanged-file claim alone.

### Standing findings re-verified at their current citation

- **CS-8 (attestation dual control / immutability) — OPEN by design,
  unchanged.** `create_attestation`/`get_attestations`
  (`compliance_officer.py:104,121`) remain the only two routes touching an
  attestation; no update or delete route exists.
- **`grace_period_days` unwired — unchanged, OPEN by design.** Fresh
  `grep -rn "grace_period_days" backend/app` hits only this feature's own
  declaration files (`models/compliance_config.py:113`,
  `schemas/compliance_config.py:125,175`) plus `dues_terms.py`,
  `medical_screening_service.py`, `training_enhancement_service.py`, and
  `finance.py`'s own unrelated same-named columns on different models,
  confirmed by model rather than by name alone. Still no reader on
  `ComplianceConfig`'s own column.
- **CS-8-b / CS-9 residual** — CS-9's naming half (the mislabelled
  "records_with_certification" field) is now fixed, above; the self-attested-
  percentage and monthly-windowing residuals are unchanged.
- **CMP2-1** (`compliance_member_notices`) — re-confirmed above (the
  rolling-requirement notice-key fix), still registered and unchanged in
  `scheduled_tasks.py`.

No OPEN or FLAGGED item exists beyond CS-8 and `grace_period_days` (both
owner-accepted, by design); neither reopened by this pass's delta.

### Findings

**0 new findings.** A real delta across five independent pieces of
`training_compliance.py`, a new idempotent notice-key table, and a
department-average classification fix — all traced end to end: the one new
table write is org-scoped and idempotent, every grading change operates on
already-scoped inputs or is pure arithmetic, the shift-credited HOURS branch
reuses the existing proration rules rather than inventing new ones, and the
frontend changes consume the server's own classification rather than
re-deriving it. Every standing CMP/CS item re-verified unchanged at its
current citation.

## Completion gate (pass 16)

| Check                                                                                                                                                               | Result                                                                |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `flake8==7.4.1` (CI's pin) on `app/ tests/ alembic/`                                                                                                                | ✅ 0 violations                                                       |
| `black==26.10.1 --check` on `app/ tests/ alembic/`                                                                                                                  | ✅ clean                                                              |
| `isort==9.0.2 --check-only` on `app/ tests/ alembic/`                                                                                                               | ✅ clean                                                              |
| `python3.13 scripts/validate_migrations.py --strict`                                                                                                                | ✅ 844 revisions, single head `e9cf8ab7e4e4`                          |
| `python3.13 scripts/generate_schema_docs.py --check`                                                                                                                | ✅ `DATABASE_SCHEMA.md` is up to date                                 |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                                                                                                   | ✅ 344 routes, 0 errors, 0 warnings                                   |
| `python3.13 -m pytest tests/ -q -k "compliance or attestation or evaluation_credit or monthly_pace or mandatory_tier or session_attendance or rolling_requirement"` | ✅ 913 passed, 1 skipped (pre-existing `pywebpush` optional-dep skip) |
| `cd frontend && npm run typecheck`                                                                                                                                  | ✅ 0 errors                                                           |
| `cd frontend && npm run lint`                                                                                                                                       | ✅ 0 errors/warnings (`--max-warnings 10`)                            |

**Final disposition: 0 fixed (none needed — the delta was already correct),
0 newly flagged. CS-8 and `grace_period_days` (both owner-accepted, by
design) remain the only standing OPEN items, re-verified unchanged.**

## Pass 15 (2026-11-21) — watchdog pickup, real delta (evaluated-shift credit, optional requirements, monthly pace), 0 new findings

**Prefix:** `CMP15` · **PR:** see `PROGRESS.md`'s **Open PR** row

**Watchdog note.** The dedicated `/loop 30m /security-review` session
(`session_011T1ZyyLrD5HagusgK9uDw2`) remains unreachable (`ListAgents` → "No
reachable agents"). PR #4496 (Feature 19, Skills testing, pass 15) was
merged by this same watchdog run before this iteration started; a fresh
`list_pull_requests` (state=open) found no `claude/security-review-*` head
afterward, and row 20 (Compliance) was confirmed the next `⬜` by reading the
rotation table directly on a freshly fetched `origin/main`.

**Overlap with an open, unrelated PR, noted but not a blocker.** PR #4493
("My Training, requirement progress, the competency matrix and the matrix
screen report the shared grader's answer") is open as of this pass and
touches `complianceMatrixModel.ts`'s `toneOf` — one of this feature's own
declared files — plus `training_service.py` and `competency_matrix_service.py`,
which belong to Feature 17 (Training core, already ✅ this lap), not to this
feature. This pass reviews `complianceMatrixModel.ts` as it stands on `main`
today, before #4493's changes land; #4493 is an owner-approved correctness
fix (routes two more screens through the shared grader, continuing the same
pitfall-#29 work this feature's own pass 14 and this pass's delta below are
part of), not a security review, so there is nothing to defer the way TRX-18
pass 15 deferred `attendance_waiver_requests.py` to #4481 — reviewing today's
`main` is the correct target either way.

### Scope check — real delta since pass 14

Baseline `2775b491a` (pass 14's own merge, PR #4213) to current `main`. Ten
files across the declared scope carry a real diff (1,124 insertions, 68
deletions) — the largest since pass 11, not a cosmetic-sweep pass:

- `backend/app/services/training_compliance.py` (+807/−30, the feature's own
  grading module) — the real work, below.
- `backend/app/api/v1/endpoints/compliance_config.py` (+70) — audit logging
  on every compliance-config and profile save (`_log_config_changes`),
  redacting `report_email_recipients` to `{"changed": true}` rather than
  logging the recipient addresses.
- `backend/app/schemas/compliance_config.py` (+12) — `ComplianceConfigResponse`
  now re-sorts `profiles` through `ordered_profiles` on the way out, so the
  config editor lists them in the same order grading resolves them.
- `backend/app/services/compliance_config_service.py` (+42) — the backend
  half of profiles with required/optional lists that can overlap
  (`_drop_required_from_optional`) and a pre-existing fix (landed between
  passes, in `82f6f084f`, the cross-cutting pass 17 sweep) that already
  routes `report.error_message` through `safe_error_detail()` and the log
  call's exception through a logger argument rather than an f-string —
  confirmed present, not newly introduced by this pass.
- `backend/app/services/compliance_member_notices.py` (+53/−7) — stops the
  daily repeat of the deadline reminder and the non-compliance notice for a
  rolling requirement (no deadline, one notice key per requirement id rather
  than per window).
- `backend/app/services/compliance_officer_service.py` (+18) — threads the
  new `evaluation_credits` mapping into `AnnualComplianceReportService`'s two
  grading call sites, the same shape pass 14's `held_sessions` threading
  took.
- `frontend/src/pages/ComplianceMatrixTab.tsx` (+24/−7),
  `ComplianceOfficerDashboard.tsx` (+22/−5),
  `ComplianceRequirementsConfigPage.tsx` (+83/−10),
  `training/complianceMatrixModel.ts` (+15/−5) — display-only: a monthly-pace
  figure beside the hours total, a required/optional profile editor UI, a
  same-priority-tie notice, table-reflow classes (`rwd-table-narrow`,
  `data-label`) and an `aria-labelledby`/`sr-only` pass. No new API call, no
  new client input.

New shared, pure-logic files this delta leans on, read in full since
`training_compliance.py` is this feature's own module: `app/utils/compliance_profiles.py`
(`ordered_profiles` — priority desc, then older profile, then smaller id;
no I/O) and `frontend/src/utils/requirementPace.ts` (formats a server-computed
average; no derivation of its own, per its own docstring's pitfall-#29 citation).
`app/services/shift_evaluation_rules.py` (`credit_units`, `evaluation_visible`,
`EVALUATION_REQUIREMENT_TARGETS`) is a pre-existing file belonging to Feature 17
(shift evaluations); only its two new call sites inside `training_compliance.py`
are this feature's own concern, reviewed below.

### The real work — `training_compliance.py`

Read in full (not sampled), each piece traced for the three tenancy/injection/
exposure dimensions even where the commit message already states intent:

- **A new evaluation-credited requirement type** (evaluated shifts,
  transports, refusals, evaluated calls — `is_evaluation_credited`,
  `evaluation_target`, `evaluation_credits_in_window`,
  `latest_evaluation_credit`) is counted from the member's submitted shift
  evaluations rather than training records. The one new query,
  `load_evaluation_credits`, is org-scoped on every table it touches —
  `ShiftEvaluation.organization_id == org`, `ShiftCompletionReport.organization_id
== org`, `Shift.organization_id == org`, `ExternalShiftHours.organization_id
== org` — with `org_id` a caller-supplied parameter (never client-supplied at
  this layer; every caller receives it from `current_user.organization_id`) and
  `member_ids` likewise passed in by an already-scoped caller, matching Pitfall
  #14a's shape. `evaluation_visible` (the pre-existing, already-reviewed
  `shift_evaluation_rules.py`) gates which evaluations are even counted,
  mirroring `ShiftEvaluationService.visible_to_member`'s own rule. No new `LIKE`,
  no new client input, no PII in the result beyond a shift date and a unit
  count.
- **`load_held_sessions`'s new `awaiting_sign_off` guard** — a session whose
  newest completion approval is still `PENDING` is no longer counted as held,
  closing a window where every attendee was charged for a session before its
  sign-off cleared. The correlated `EXISTS`/`NOT EXISTS` pair
  (`pending`/`newer` aliases of `TrainingApproval`) is scoped through
  `pending.training_session_id == TrainingSession.id`, itself inside the
  existing `TrainingSession.organization_id == str(org_id)` filter — no new
  unscoped read.
- **`_waiver_excuses`'s new `SOURCE_SESSION_EXCUSAL` branch** matches an
  approved waiver request to its own session by `event_id`, explicitly
  checking `waiver.event_id is not None` before the comparison (never a bare
  `==` that could pass on two `None`s matching each other). Pure comparison
  over already-scoped, already-loaded waiver and session objects.
- **`monthly_pace`/`MonthlyPace`/`monthly_counts`** are pure, no-I/O
  formatting helpers over rows a caller already computed; displayed beside
  the total, never used to grade (stated in both the Python docstring and the
  frontend `requirementPace.ts` docstring, and confirmed in `_grade_member_requirement`:
  `progress["pace"]` is attached to the dict returned to the caller but the
  `completed`/`in_progress`/`not_started` branches above it still compare
  `total_hours`/`required` as before — the pace is additive, not substituted).
- **`mandatory_tiers_for_requirements`** (event "Mandatory for" pre-fill) is a
  pure projection with no query; reviewed for one thing specifically — that it
  cannot suggest a membership tier a requirement does not actually grade,
  which would make an event look mandatory for members it is not. It returns
  `unmapped` rather than guessing for every case it cannot resolve (class
  words, rank/position-only scope, an inactive requirement, a requirement
  naming no member type) rather than defaulting to "everyone" or silently
  dropping the requirement.
- **`ComplianceGrading.for_member`'s optional-requirements split** — required
  wins when an id appears in both the profile's required and optional lists
  (`required_set` subtraction before building `optional_ids`); the new
  `optional_requirements` field is populated and returned to the caller but is
  never merged into the `requirements` list the grading loop (`grade_members`,
  `compute_org_compliance_tally`, the exports, the matrix) actually iterates —
  confirmed by reading every call site that constructs a `MemberGrading`: none
  reads `optional_requirements` as a grading input. An optional requirement
  cannot move a member's compliance percentage, standing, or at-risk status.
- **`grade_org_members` refactored into a shared `grade_members`** — the one
  grading loop now behind the compliance matrix, `grade_org_members`, and
  (per the function's own docstring) the CSV/PDF/forecast exports, so the
  four screens cannot disagree about one member (the exact discipline Pitfall
  #29 asks for, and the continuation of pass 14's "one definition" work on
  the same module). `waivers_by_user`/`held_sessions` are now parameters
  rather than loaded inside the function, so a caller grading in batches
  loads the org-wide tables once; both are still loaded from `org_id`/already
  org-scoped requirement ids by every call site read, never from a
  client-supplied value.
- **`_find_matching_profile`/`ComplianceGrading.from_config`** now resolve
  profile order through the new shared `ordered_profiles` (priority desc,
  then older profile, then smaller id) instead of an inline
  `sorted(..., key=priority)`. Fixes the finding named in `ComplianceRequirementsConfigPage.tsx`'s
  own UI copy this pass (a tie used to go to whichever row MySQL returned
  first); no tenancy surface — the function takes an already-loaded,
  already-org-scoped `profiles` list and performs no query itself.

No tenancy, authorization, injection, or data-exposure gap in any of the
above: the one new query (`load_evaluation_credits`) is org-scoped on every
table directly, every other change operates on already-scoped, already-loaded
inputs with no query of its own.

### Frontend

`complianceMatrixModel.ts`'s `evaluateCell` attaches a `progressSpoken`/
`totalLabel` pair, built from the server-sent `monthly_average`/
`monthly_needed` fields via the pure `requirementPace.ts` helpers — no new
derivation, no new API call. `ComplianceMatrixTab.tsx` renders the spoken
label in a `sr-only` span beside an `aria-hidden` visual one (accessibility
addition, not a new data flow) and imports the shared `STANDING_TEXT_COLORS`
map in place of a file-local copy. `ComplianceOfficerDashboard.tsx`'s annual
report table gains `rwd-table-narrow`/`data-label` (Pitfall #39) and a
`StandingPct` cell that colours the forecast's current figure by the
server-reported `standing` rather than a locally-computed threshold — the
same "report what the backend decided" discipline. `ComplianceRequirementsConfigPage.tsx`
adds the required/optional-overlap UI and a same-priority tie notice, sending
`required_requirement_ids` only when the officer has touched it (so an
`exclude_unset` update does not flip an unset list to empty) — correct per
Pitfall #1's update-path rule. Grep-swept all four files for
`window.confirm`/`alert`/`prompt`, `dangerouslySetInnerHTML`, banned
`.toLocale*`/`date-fns`, a bare `fetch(` — zero hits.

### Route re-enumeration

Both endpoint files re-walked by AST: **21 routes** (13 + 8), unchanged from
pass 14. `compliance_officer.py` is byte-identical to pass 14 (confirmed via
`git diff --stat`, zero hunks). Every route still carries a recognized
`Depends(require_permission(...))`.
`python3 scripts/check_route_permissions.py --strict` (repo root): **329
total application routes, 0 errors, 0 warnings** — up from pass 14's 305 from
other features' new pages in the interim; this feature contributed no new
route.

### Standing findings re-verified at their current citation

- **CS-8 (attestation dual control / immutability) — OPEN by design,
  unchanged.** `create_attestation`/`get_attestations`
  (`compliance_officer.py:105,122`) remain the only two routes touching an
  attestation; no update or delete route exists.
- **`grace_period_days` unwired — unchanged, OPEN by design.** Fresh
  `grep -rn "grace_period_days" backend/app` hits only this feature's own
  declaration files (`models/compliance_config.py:113`,
  `schemas/compliance_config.py:125,175`) plus `training_enhancements.py`'s
  and `finance.py`'s own unrelated same-named columns on different models,
  confirmed by model rather than by name alone. Still no reader on
  `ComplianceConfig`'s own column.
- **CS-8-b / CS-9 residual (self-attested percentage, monthly windowing,
  recipient allow-list)** — all three unchanged; this pass's only touch to
  `compliance_officer_service.py` is the additive `evaluation_credits`
  threading confirmed above.
- **CMP2-1** (`compliance_member_notices`) — re-confirmed above
  (rolling-requirement fix), still registered and unchanged in
  `scheduled_tasks.py`.

No OPEN or FLAGGED item exists beyond CS-8 and `grace_period_days` (both
owner-accepted, by design); neither reopened by this pass's delta.

### Findings

**0 new findings.** A substantial real delta — a new evaluation-credited
requirement type, a held-session sign-off fix, a session-excusal waiver
source, optional compliance-profile requirements, a shared `grade_members`
grading loop, and a monthly-pace display — all traced end to end: the one new
query is org-scoped on every table it touches, the optional-requirements
field is never read by any grading loop, and the profile-order and
shared-grader refactors both continue work this feature's own earlier passes
already started. Every standing CMP/CS item re-verified unchanged at its
current citation.

## Completion gate (pass 15)

| Check                                                                                                                                        | Result                                                                |
| -------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `flake8==7.4.1` (CI's pin) on `app/ tests/ alembic/`                                                                                         | ✅ 0 violations                                                       |
| `black==26.10.1 --check` on `app/ tests/ alembic/`                                                                                           | ✅ 3367 files unchanged                                               |
| `isort==9.0.2 --check-only` on `app/ tests/ alembic/`                                                                                        | ✅ clean                                                              |
| `python3.13 scripts/validate_migrations.py --strict`                                                                                         | ✅ 803 revisions, single head `7b4e2d9c1a63`                          |
| `python3.13 scripts/generate_schema_docs.py --check`                                                                                         | ✅ `DATABASE_SCHEMA.md` is up to date                                 |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                                                                            | ✅ 329 routes, 0 errors, 0 warnings                                   |
| `python3.13 -m pytest tests/ -q -k "compliance or attestation or evaluation_credit or monthly_pace or mandatory_tier or session_attendance"` | ✅ 886 passed, 1 skipped (pre-existing `pywebpush` optional-dep skip) |
| `cd frontend && npm run typecheck`                                                                                                           | ✅ 0 errors                                                           |
| `cd frontend && npm run lint`                                                                                                                | ✅ 0 errors/warnings (`--max-warnings 10`)                            |
| 13 compliance-scoped frontend test files                                                                                                     | ✅ 180 passed                                                         |

**Final disposition: 0 fixed (none needed — the delta was already correct),
0 newly flagged. CS-8 and `grace_period_days` (both owner-accepted, by
design) remain the only standing OPEN items, re-verified unchanged.**

## Pass 14 (2026-11-10) — watchdog pickup, real delta (session-attendance requirements), 0 new findings

**Prefix:** `CMP14` · **PR:** see `PROGRESS.md`'s **Open PR** row

**Watchdog note.** The dedicated `/loop 30m /security-review` session
(`session_011T1ZyyLrD5HagusgK9uDw2`) was unreachable (`ListAgents` → "No
reachable agents"). `gh api search/issues` for
`is:pr is:open head:claude/security-review` returned 0 results. PR #4198
(Feature 19, Skills testing, pass 14) had just merged (`878b64fb4`). Rotation
row 20 (Compliance) was confirmed the next `⬜` by reading the rotation table
directly on a freshly fetched `origin/main`.

### Scope check — real delta since pass 13

Baseline: `dffccc891` (pass 13's own merge, PR #3940). Across this feature's
declared scope, five files changed (539 insertions, 97 deletions) — a real
delta, not another cosmetic-sweep pass:

- `backend/app/models/compliance_config.py` (+25) — a new `LeaveMonthRule`
  enum (`full_month`/`proportional`/`half`) and
  `ComplianceConfig.leave_month_rule` (`String(20)`, `nullable=False`,
  `server_default="full_month"` — Pitfall #35 handled correctly: existing
  rows get the prior fixed-rule behaviour via the server default, not an
  implicit one).
- `backend/app/schemas/compliance_config.py` (+12) — the mirrored
  `LeaveMonthRuleValue` Literal on `ComplianceConfigBase`/`Update`.
- `backend/app/services/compliance_member_notices.py` (+8/-7) — the
  non-compliant-member notice's unmet-requirement filter now excludes
  `UNGRADED_STATUSES` (catch-up **and** not-yet-held) instead of only
  catch-up, so a session-attendance requirement with no session held yet is
  not listed as an unmet item in the notice email.
- `backend/app/services/compliance_officer_service.py` (+6) —
  `AnnualComplianceReportService` now loads `held_sessions` once per report
  and threads it into both of its own grading call sites.
- `backend/app/services/training_compliance.py` (585 changed, the
  feature's own core grading module) — the real work. See below.

Two large cross-feature commits reached these files but were already
reviewed under other features' own passes, re-confirmed rather than
re-derived:

- **Chief override of a session-attendance requirement** (`ba4c5f7bb`,
  2026-11-05) adds three position-gated routes and
  `requirement_override_service.py` in `training.py` (Feature 17's own
  file) and the override plumbing in `training_waiver_service.py` — both
  inside Feature 17 (Training core) pass 14's own reviewed window
  (`740e7118`..`51e6e1b5`, merged as PR #4151) and named in that PR's own
  summary ("Chief requirement overrides"). Re-verified only this feature's
  own slice: `training_compliance.py`'s 30-line part of that commit (below)
  and the `ComplianceMatrixTab.tsx` rendering of the resulting
  `ChiefOverrideControl` (also Feature 17's own file, reviewed there).
- **`training_match_key`** (part of `71a6fd75c`, "owner's 2026-11-01
  decisions batch 4") replaces a case-insensitive substring match with a
  normalized stored key for certification/fallback-type record matching.
  Falls inside the same TR14 reviewed window. Read in full regardless
  because `training_compliance.py` (this feature's own module) is its
  heaviest caller: pure Unicode normalization (NFKC + casefold + alnum
  filter, applied twice per the Unicode caseless-matching recipe), capped at
  `MATCH_KEY_LENGTH` on both the record and the requirement so truncation
  cannot make one side's key a prefix of the other's, no I/O, no new
  surface.

### The real work — `training_compliance.py`: a new SESSION_ATTENDANCE requirement type

Three commits (`b07e8e51b`, `ba4c5f7bb`'s 30-line slice, `1100d368c`) add a
requirement graded on attendance at its linked training sessions ("attend
60% of company drills this year") and fix an empty-denominator bug in it.
Read in full, not sampled:

- **`load_held_sessions(db, org_id, requirements)`** is the one new query.
  It filters `TrainingSessionRequirement.organization_id == str(org_id)`
  **and** `TrainingSession.organization_id == str(org_id)` directly in the
  query (not merely by trusting that `requirements` was already org-scoped
  by its caller) — defense in depth, and the correct shape per Pitfall #14a.
  `org_id` is never client-supplied at this layer: every caller
  (`compute_org_compliance_tally`, `grade_org_members`,
  `AnnualComplianceReportService`) receives it from a caller already scoped
  to `current_user.organization_id` (unchanged call shape; only a new
  parameter threaded through).
- **`_require_held_sessions`** raises `ValueError` rather than defaulting to
  an empty mapping when a caller grades a SESSION_ATTENDANCE requirement
  without first loading sessions — the fail-loud shape Pitfall #19 asks for,
  since silently reading `{}` would grade every member as owing nothing
  (a department reading 100% compliant on a requirement nobody has sessions
  loaded for).
- **`tally_session_attendance`** is pure (no I/O): a Chief's override
  (`overridden`) is only honoured when `req.allows_chief_override` is true
  _and_ `override_covers(waivers, req_id, as_of)` finds a live override
  covering the evaluation date (both already-reviewed, Feature 17's own
  surface) _and_ only for a member who would otherwise fall short
  (`len(attended) < needed`) — a member who already met it is never
  mislabelled "met by override," matching the commit's own stated intent.
- **`graded_records_clause`**'s new SESSION_ATTENDANCE branch selects
  COMPLETED records by `source_event_id` resolved through a subquery scoped
  to the same `attendance_ids` (requirement ids already drawn from the
  caller's own org-scoped `requirements` list) joined through
  `TrainingSessionRequirement`/`TrainingSession` — no new unscoped read.
- **`_record_match_clause`**'s registry-code branch is the one `LIKE` built
  in this delta: `TrainingRecord.certification_key.like(like_pattern(code_key,
prefix=True), escape=LIKE_ESCAPE_CHAR)` — correctly through
  `like_pattern`/`LIKE_ESCAPE_CHAR` (Pitfall #25), not a hand-built pattern.
- **W80-9 fix (`1100d368c`, owner decision 2026-11-08):** a requirement with
  no linked session held yet in the member's window used to read "0/0
  sessions – Complete," the empty-denominator-as-success shape Pitfall #29
  warns of. Now reports `NOT_YET_HELD_STATUS` ("not_applicable"), and
  `UNGRADED_STATUSES` (`catch_up` ∪ `not_applicable`) is read consistently
  by `tally_standing`, the at-risk/intervention tally, non-compliance
  notices (this feature's own `compliance_member_notices.py`, confirmed
  above), the competency matrix, the forecast and the report cells — one
  definition, not a re-derivation per site (the exact discipline Pitfall #29
  itself asks for). The commit's own tests are stated to have failed against
  the unfixed code (Pitfall #37) and a fresh read of
  `test_session_attendance_requirement.py` confirms the renamed/added cases
  match that description.

No tenancy, authorization, injection or data-exposure gap in any of the
above: the one new query is org-scoped twice over, the one new `LIKE` uses
the escaping helper, and the override/grading logic is pure computation
over already-scoped inputs.

### Frontend

`ComplianceMatrixTab.tsx`/`complianceMatrixModel.ts` (this feature's own
files) gained the `NOT_YET_HELD` tone/legend entry and the
`ChiefOverrideControl` render slot, passing already-present
`memberId`/`memberName`/`requirementId`/window dates from the matrix
response — no new client input introduced at this call site; the control
itself (own POST/DELETE calls) is Feature 17's file, reviewed there.
`isGradedTone` now also excludes `NOT_YET_HELD`, keeping the matrix's
graded/total count aligned with the backend's `tally_standing`. Grep-swept
for `window.confirm`/`alert`/`prompt`, `dangerouslySetInnerHTML`, banned
`.toLocale*`/`date-fns` — zero hits in both files.

### Route re-enumeration

Both endpoint files (`compliance_config.py`, `compliance_officer.py`) are
byte-identical to pass 13 — confirmed via `git diff --stat`, zero hunks.
AST count: **21 routes** (13 + 8), unchanged.
`python3 scripts/check_route_permissions.py --strict` (repo root): **305
total application routes, 0 errors, 0 warnings** — up from pass 13's 289
from other features' new pages in the interim.

### Standing findings re-verified at their current citation

- **CS-8 (attestation dual control / immutability) — OPEN by design,
  unchanged.** `create_attestation`/`get_attestations`
  (`compliance_officer.py:104-138`) remain the only two routes touching an
  attestation.
- **`grace_period_days` unwired — unchanged, OPEN by design.** Fresh
  `grep -rn "grace_period_days" backend/app` hits only the declaration files
  plus `dues_terms.py`/`my_dues.py`/`dues_reminders.py`'s own unrelated
  `DuesSchedule.grace_period_days` (Finance feature) — confirmed by model,
  not by name alone. Still no reader on `ComplianceConfig`'s own column.
- **CS-8-b / CS-9 residual (self-attested percentage, monthly windowing,
  recipient allow-list)** — all three unchanged since pass 13's zero-diff
  confirmation on `compliance_officer_service.py`'s own report-generation
  logic (this pass's only change to that file is the additive
  `held_sessions` threading above).
- **CMP2-1** (`compliance_member_notices`) — re-confirmed above, registered
  and unchanged in `scheduled_tasks.py`.

No OPEN or FLAGGED item exists beyond CS-8 and `grace_period_days` (both
owner-accepted, by design); neither reopened by this pass's delta.

### Findings

**0 new findings.** A substantial real delta — a new requirement type graded
on session attendance, a Chief-override path, and an empty-denominator bug
fix — all traced end to end: the one new query is org-scoped directly (not
merely inherited), the one new `LIKE` uses the project's escaping helper, the
override path only ever turns a miss into a met (never the reverse), and the
bug fix's own tests are stated to have failed pre-fix. Every standing CMP/CS
item re-verified unchanged at its current citation.

## Completion gate (pass 14)

| Check                                                                                   | Result                                                                |
| --------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (`flake8==7.4.1`, CI's pin, installed this pass)          | ✅ 0 violations                                                       |
| `black --check app/ tests/ alembic/` (`black==26.10.1`, CI's pin, already on `PATH`)    | ✅ 3083 files unchanged                                               |
| `isort --check-only app/ tests/ alembic/` (`isort==9.0.2`, CI's pin, already on `PATH`) | ✅ clean                                                              |
| `python3.13 scripts/validate_migrations.py --strict`                                    | ✅ 755 revisions, single head `67ad01c43434`                          |
| `python3.13 scripts/generate_schema_docs.py --check`                                    | ✅ `DATABASE_SCHEMA.md` is up to date                                 |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                       | ✅ 305 routes, 0 errors, 0 warnings                                   |
| `python3.13 -m pytest tests/ -q -k "compliance or attestation or session_attendance"`   | ✅ 723 passed, 1 skipped (pre-existing `pywebpush` optional-dep skip) |
| `cd frontend && npm run typecheck`                                                      | ✅ 0 errors                                                           |
| `cd frontend && npm run lint`                                                           | ✅ 0 errors/warnings (`--max-warnings 10`)                            |
| 14 compliance-scoped frontend test files                                                | ✅ 175 passed                                                         |

**Environment note, not a finding:** this worktree's database was three
migrations behind current `main` at the start of this pass (including
`ac1687769b62`, encrypting medical screening's `screening_type` at rest),
left over from an earlier worktree's schema. `python3.13 -m alembic upgrade
head` resolved it; the 7 failures and 2 errors this caused on the first
scoped-test run (all in `test_medical_screening_*`/`test_admin_hub_db.py`,
none of them this feature's own files, surfaced only because they matched
the `-k "compliance"` filter) all passed cleanly on re-run afterward and are
not recorded as findings.

**Final disposition: 0 fixed (none needed — the delta was already correct),
0 newly flagged. CS-8 and `grace_period_days` (both owner-accepted, by
design) remain the only standing OPEN items, re-verified unchanged.**

## Pass 13 (2026-11-02) — watchdog pickup, near-zero delta, 0 new findings

**Prefix:** `CMP13` · **PR:** see `PROGRESS.md`'s **Open PR** row

**Watchdog note.** The dedicated `/loop 30m /security-review` session
(`session_011T1ZyyLrD5HagusgK9uDw2`) was unreachable. `gh api search/issues`
for `is:pr is:open head:claude/security-review` returned 0 results (the only
two open PRs, #3937/#3938, are unrelated feature work). Rotation row 20
(Compliance) was confirmed the next `⬜` by reading the rotation table
directly on a freshly fetched `origin/main` (row 19, Skills testing, had just
been marked ✅ after PR #3935 merged). This worktree started on an unrelated,
dirty local branch (`claude/friendly-babbage-g2e2fg`, carrying uncommitted-
by-this-session work for the unrelated evaluations PR #3938); a fresh branch
was cut from `origin/main` rather than building on it.

### Scope check — real delta since pass 12

Baseline: `c9d8be24` (pass 12's own merge, PR #3845). Across every file this
feature declares in scope (both endpoint routers, both services,
`compliance_member_notices.py`, `training_compliance.py`, the model, both
schema files, and the five established frontend files), exactly one backend
file changed and two frontend files changed:

- **`83b20820`, "Find a member's tier by membership status; let the junior
  chip match"** — touches `training_compliance.py`'s `_find_matching_profile`
  (11 insertions, 2 deletions). Since membership class and status were split
  (#3833), the legacy `membership_type` has no word for a junior member (it
  derives to `"probationary"`), so a compliance profile's "junior" chip
  matched nobody. The fix adds the member's canonical status to the match set
  only when it is `MemberStatus.JUNIOR`, leaving every other chip matching
  the legacy value exactly as before. Reviewed directly rather than trusted
  from the commit message:
  - **No tenancy surface of its own.** The function takes an already-loaded
    `member` and an already org-scoped `profiles` list from its callers; it
    performs no query. `MemberStatus` (`app/utils/membership.py`) is a plain
    string-constant class, not an Enum, so `MemberStatus.JUNIOR` is the bare
    string `"junior"` and the `set` intersection against
    `profile.membership_types` (also plain strings) works by ordinary string
    equality — no type mismatch that would silently never-match or
    over-match.
  - **Already reviewed once this rotation**, under Feature 17 (Training
    core) pass 13 (PR #3932, merged), which named this exact commit
    (`83b208201`) in its own findings. Re-verified independently here rather
    than deferred to that review, since `training_compliance.py` is also in
    this feature's own declared scope: no cross-tenant read, no new route,
    no change to `_validate_profile_fks` or any by-id query. No new finding.
- **`ab879fc7`, "Move card and list rows onto a wrapping split-row layout"**
  — a repo-wide (87-site) Tailwind layout sweep; touches this feature's
  `ComplianceMatrixTab.tsx` and `ComplianceOfficerDashboard.tsx` only by
  replacing `flex flex-col sm:flex-row sm:justify-between` with the new
  `split-row`/`split-row-main`/`split-row-aside` utility classes on five
  header/card rows. Read every hunk directly: class-string substitutions
  only, no handler, no data flow, no new element. Cosmetic, no finding.
- `compliance_config.py`, `compliance_officer.py` (endpoints),
  `compliance_config_service.py`, `compliance_officer_service.py`,
  `compliance_member_notices.py`, `models/compliance_config.py`,
  `schemas/compliance_config.py`, `schemas/compliance_officer.py`,
  `ComplianceRequirementsConfigPage.tsx`, `complianceMatrixModel.ts`,
  `CompliancePrintPage.tsx` — confirmed byte-identical since `c9d8be24` via
  `git diff --stat`, zero hunks.

`scheduled_tasks.py` grew by 131 lines in the interim, none of them this
feature's own task: `compliance_member_notices` is re-grepped directly at
its three registration sites (`TASK_RUNNERS:8170`,
`TASK_INTERVALS_SECONDS:8265` = 86400, the cron `SCHEDULE:99`) and its
function body is unchanged — the diff's own context lines confirm the added
material (`zeffy_payment_sync`, `budget_request_reminders`, etc.) sits
immediately beside it, not inside it.

### Route re-enumeration

Read both endpoint files in full (not grepped): **21 routes** (13 + 8),
unchanged from pass 12 — no route added, removed, or re-permissioned.
Every route carries `Depends(require_permission(...))`; no bare
`get_current_user`. Every by-id operation
(`update_compliance_profile`/`delete_compliance_profile` via `profile_id`;
`delete_compliance_report`/`email_compliance_report`/`get_compliance_report`
via `report_id`) still passes `organization_id=current_user.organization_id`
into the service layer, and the service-layer queries
(`update_profile`/`delete_profile`/`get_report`/`delete_report`, read in
full this pass) all filter on it directly or via a join to
`ComplianceConfig.organization_id`. `create_profile`/`update_profile` still
call `_validate_profile_fks` before persisting client-supplied
`required_requirement_ids`/`optional_requirement_ids`/`role_ids`/
`admin_hours_requirements[].category_id` (XC-1).
`python3 scripts/check_route_permissions.py --strict` (repo root): **289
total application routes, 0 errors, 0 warnings** — up from pass 12's 280
from other features' new pages in the interim.

### Standing findings re-verified at their current citation

- **CS-8 (attestation dual control / immutability) — OPEN by design,
  unchanged.** `create_attestation`/`get_attestations`
  (`compliance_officer.py:104-138`) remain the only two routes touching an
  attestation; no update or delete route exists.
- **CS-8-b (self-attested percentage) — ✅ still FIXED.** `AttestationCreate`
  (`compliance_officer.py:39-66`) carries no `compliance_percentage` field;
  `create_attestation` is server-computed (file unchanged since pass 7 per
  the zero-diff confirmed above).
- **CS-9 residual — monthly windowing, recipient allow-list — both still
  ✅ FIXED, unchanged.** `_email_report` (`compliance_config_service.py:~572`)
  still calls `audit_external_recipients` on every send (re-grepped
  directly, file unchanged).
- **`grace_period_days` unwired — unchanged, OPEN by design.** Fresh
  `grep -rn "grace_period_days" backend/app` hits only the two declaration
  files (`schemas/compliance_config.py:121,163`,
  `models/compliance_config.py:100`) plus `training_enhancements.py`'s and
  `medical_screening.py`'s own unrelated same-named columns on different
  models, confirmed by model rather than by name alone. Still no reader.
- **CMP2-1** (`compliance_member_notices`) — re-confirmed above, registered
  and unchanged.

No OPEN or FLAGGED item exists beyond CS-8 (original, by design) and
`grace_period_days` (by design) as of pass 12; neither reopened by this
pass's delta.

### Findings

**0 new findings.** The only backend change in scope
(`_find_matching_profile`'s junior-status match) is logic-only with no query
of its own, already independently reviewed by Feature 17's own pass 13, and
re-verified clean here; the only frontend changes are a cosmetic class-name
sweep. Every standing CMP/CS item re-verified unchanged at its current
citation.

## Completion gate (pass 13)

| Check                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Result                                                                |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | ✅ 0 violations                                                       |
| `black --check app/ tests/ alembic/`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | ✅ 2836 files unchanged                                               |
| `isort --check-only app/ tests/ alembic/` (`isort==9.0.2`, already on `PATH`, matching CI's pin)                                                                                                                                                                                                                                                                                                                                                                                                                                                   | ✅ clean                                                              |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | ✅ 698 revisions, single head `6b2f0c9d4e71`                          |
| `python3.13 scripts/generate_schema_docs.py --check` (ambient `python3` lacks project deps; `python3.13` is the interpreter with them installed, as in pass 12)                                                                                                                                                                                                                                                                                                                                                                                    | ✅ `DATABASE_SCHEMA.md` is up to date                                 |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | ✅ 289 routes, 0 errors, 0 warnings                                   |
| `python3.13 -m pytest tests/ -q -k "compliance"`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | ✅ 663 passed, 1 skipped (pre-existing `pywebpush` optional-dep skip) |
| `python3.13 -m pytest tests/test_compliance_member_notices.py tests/test_compliance_grace_period_is_unwired.py tests/test_training_compliance.py tests/test_my_training_records.py tests/test_account_status_gates.py tests/test_compliance_auto_report_idempotency.py tests/test_saved_report_delivery.py tests/test_security_weekly_report.py tests/test_org_local_today.py tests/test_external_recipient_audit.py tests/test_compliance_config_service.py tests/test_compliance_config_permissions.py tests/test_compliance_matrix_endpoint.py` | ✅ 377 passed                                                         |
| `cd frontend && npm run typecheck`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | ✅ 0 errors                                                           |
| `cd frontend && npm run lint`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | ✅ 0 errors/warnings (`--max-warnings 10`)                            |
| 11 compliance-scoped frontend test files                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | ✅ 157 passed                                                         |

**Final disposition: 0 fixed (none needed — the delta was already correct
and independently reviewed), 0 newly flagged. CS-8 (original, by design) and
`grace_period_days` (by design) remain the only standing OPEN items, both
owner-accepted and re-verified unchanged.**

## Pass 12 (2026-10-30) — watchdog pickup, real delta, 0 new findings, 1 doc correction

**Prefix:** `CMP12` · **PR:** see `PROGRESS.md`'s **Open PR** row

**Watchdog note.** `search_pull_requests` (`is:open head:claude/security-review-`)
returned 0 results. PR #3844 (Feature 19, Skills testing, pass 12) had just
merged (`ec634030`). Rotation row 20 (Compliance) confirmed the next `⬜` by
reading the rotation table directly on a freshly fetched `main`. This
worktree's own branch was one merge behind `origin/main` at the start (missing
`ec634030`); fast-forwarded before starting so the review reflects the real
current state, including PR #3844's own content.

**Starting point, per this iteration's task framing.** The orchestrating task
named `docs/module-audit/compliance-skills.md` / `docs/app-review/compliance-skills.md`'s
open items — CS-8 attestation, monthly-windowing, recipient allow-list — as
belonging to this feature. All three were re-checked against current code
rather than assumed open: **monthly-windowing** was fixed pass 7 (2026-10-04,
`e8ccba1bf`); **recipient allow-list** was fixed in the app-review rotation
(2026-08-09, owner decision: allow + audit-log, `audit_external_recipients`);
**CS-8 attestation**'s self-attested-percentage half was fixed 2026-10-05
(`bd7833a78`, server-computed `compliance_as_of`) — this rotation's own pass 7
already recorded all three as closed (labeling the recompute fix "CS-8-b" to
avoid conflating it with the separate, still-open-by-design immutability
point). Re-verified below under "Standing findings," with one genuine finding:
`docs/module-audit/compliance-skills.md`'s own CS-8 section had gone stale —
its header said "✅ FIXED (attestation half 2026-10-05)" but the bullet
underneath still read "Still OPEN," unedited since the fix landed. Corrected
in this pass (see "Documentation correction" below).

### Scope check — real delta since pass 11

Baseline: `be884b71` (pass 11's own merge, PR #3761, on `main`). Across the
declared scope (both endpoint routers, both services, `training_compliance.py`,
model, schema, `compliance_member_notices.py`, and the two established
frontend files), three commits touched four files:

- **`be6b9554`, "feat(compliance): scope compliance profiles by position from
  the config page"** — a real feature addition, not cosmetic. Adds
  `GET /compliance/config/positions` (`compliance_config.py:121-130`) so the
  profile-editing UI can let an officer scope a profile by position, not only
  by membership type (motivation: a Life member who still rides vs. one who
  does not are both membership type "life," and changing class to
  distinguish them would also move the member on class-keyed ballots).
  Reviewed end to end:
  - **Org-scoped.** `ComplianceConfigService.get_available_positions`
    (`compliance_config_service.py:226-245`) filters
    `Position.organization_id == organization_id`; returns only `id`/`name`.
  - **Permission matches the existing sibling route.** Gated on
    `require_permission("training.manage", "compliance.manage")` — the same
    pair as `GET /config/requirements` immediately above it, not a broadened
    grant. Served here rather than reusing `GET /roles` specifically because
    that route needs `positions.view`, which a compliance officer need not
    hold (the endpoint's own docstring says so); the new route exposes only
    id/name, not a position's permission grants, so this does not widen what
    a compliance-only officer can read.
  - **The client-supplied `role_ids` this UI now lets an officer set were
    already validated in-org** before this commit, on both create and update
    — `_validate_profile_fks` (`compliance_config_service.py:88-133`,
    pre-existing, CS-3) checks `role_ids` against `Position` scoped to
    `organization_id` and raises if any id is not in-org. This commit adds
    the UI and the id-lookup endpoint; it does not touch the validation path,
    and a fresh read of `create_profile`/`update_profile`
    (`:135-178`) confirms both still call it before persisting. No new XC-1
    gap.
  - **Frontend** (`ComplianceRequirementsConfigPage.tsx`): a `positions`
    checkbox group feeding `profilePositionIds`, sent as `role_ids` on every
    save (not only when non-empty) so unchecking the last position actually
    clears the stored list on update — the same "always send the list"
    pattern the file already uses for `membership_types`. A position deleted
    after being selected is kept selectable (labeled "Deleted position") so
    it can still be unchecked. Grep-swept for `window.confirm`/`alert`/
    `prompt`, `dangerouslySetInnerHTML`, banned `.toLocale*`/`date-fns` —
    zero hits.
  - Backend tests added in the same commit
    (`test_compliance_config_service.py`, `test_compliance_config_permissions.py`,
    `test_compliance_matrix_endpoint.py`) and frontend
    (`ComplianceRequirementsConfigPage.positions.test.tsx`, 181 lines) —
    all read and all passing (see gate below).
- **`b48d63f2`, "Encrypt email columns and add fingerprint columns to the
  models"** — a repo-wide (20-model) encryption sweep, not this feature's own
  work; touches this feature only via
  `models/compliance_config.py:28,129,323` switching
  `ComplianceConfig.report_email_recipients` and
  `ComplianceReport.emailed_to` from `JSON` to `EncryptedJSON`
  (`app/core/encrypted_types.py`). Positive for dimension 5 (data exposure):
  two columns holding report-recipient email addresses are now AES-256-GCM
  ciphertext at rest rather than plaintext JSON. Checked rather than assumed
  safe given it touches a model this feature owns:
  - Both columns stay `nullable=True`, unchanged from before (Pitfall #2
    n/a — no `ondelete` relationship here; this is a scalar/JSON column
    type change, not a FK).
  - `EncryptedJSON` (`encrypted_types.py:62-105`) is a mature, pre-existing
    `TypeDecorator` (used by other models already): encrypts on write,
    decrypts on read, and on `InvalidToken` (a legacy plaintext row written
    before the migration) falls back to parsing the stored value as plain
    JSON text rather than raising — the correct backward-compatible shape,
    and it fails closed on a genuine crypto error (only `InvalidToken` is
    swallowed).
  - The accompanying migration (`20261026_1211_b8236e29ec44_encrypt_email_addresses_at_rest.py`)
    lists both compliance columns in its `_JSON` table (`nullable=True` for
    both, matching the model), backfills every existing row in place
    (idempotent — re-encrypting an already-ciphertext value is a no-op), and
    refuses outright if `ENCRYPTION_KEY` is unset rather than writing
    ciphertext nobody could read back (Pitfall #35 — existing rows are
    handled, not left to an implicit default). Out of this feature's own
    scope to re-review in full (it is a cross-cutting change across 20
    tables, most belonging to other features), but the two compliance-owned
    columns were read directly and are correctly handled.
- **`f2ea7ba5`, "Stop the remaining pages jumping while they load"** — a
  pure layout-shift (CLS) fix touching
  `ComplianceRequirementsConfigPage.tsx`: the header and section-tab strip
  are now rendered during the loading state too (previously only the
  spinner showed), so the page does not jump ~220px once data arrives. No
  data, no auth, no new API call — read in full, cosmetic only.

No migration in this delta creates a new compliance-prefixed table or alters
anything the service layer reads beyond the two encrypted columns above.

### Standing findings re-verified at their current citation

- **CS-8 original (attestation dual control / immutability) — OPEN by
  design, unchanged.** Route re-enumeration below confirms
  `create_attestation`/`get_attestations` remain the only two routes
  touching an attestation; no update or delete route exists.
- **CS-8-b (self-attested percentage) — ✅ still FIXED**, re-verified against
  current code: `AttestationCreate` (`compliance_officer.py:39-66`) carries
  no `compliance_percentage` field; `create_attestation`
  (`compliance_officer_service.py`, unchanged since pass 7 per the zero-diff
  on that file this pass) still computes `compute_org_compliance_pct`
  server-side and stores `compliance_as_of`.
- **CS-9 residual — monthly windowing, recipient allow-list — both still
  ✅ FIXED, unchanged.** `generate_monthly_report`/`_generate_period_report`
  (`compliance_officer_service.py`, zero-diff this pass) still share the
  period-window logic with the annual report; `_email_report`
  (`compliance_config_service.py:572-578`, read in full above) still calls
  `audit_external_recipients` for every send.
- **CS-9 residual — `grace_period_days` unwired — unchanged, OPEN by
  design.** Fresh `grep -rn "grace_period_days" backend/app` hits only the
  two declaration files (`schemas/compliance_config.py:121,163`,
  `models/compliance_config.py:100`) plus two unrelated models'
  (`medical_screening_service.py`, `training_enhancement_service.py`) own
  same-named columns, confirmed by model rather than by name alone. Still no
  reader.
- **CMP2-1** (`compliance_member_notices`) — re-grepped directly in
  `scheduled_tasks.py`: still registered in `TASK_RUNNERS` (`:8044`),
  `TASK_INTERVALS_SECONDS` (`:8137`, 86400) and the cron `SCHEDULE`
  (`:99`), unchanged function body.

No OPEN or FLAGGED item exists beyond CS-8 (original, by design) and
`grace_period_days` (by design) as of pass 11; neither reopened by this
pass's delta.

### Documentation correction

`docs/module-audit/compliance-skills.md`'s own CS-8 section had drifted: its
heading already read "✅ FIXED (attestation half 2026-10-05)," but the
"Attestations" bullet directly underneath still read "**Still OPEN:**
`compliance_officer_service.create_attestation` is unchanged..." — stale for
over two months after the fix landed (the CS-9 section further down the same
file had the correct, up-to-date description all along). Corrected in place
to match the header and the CS-9 section, and the separate, still-open
immutability/dual-control point (this file's own original CS-8, which is a
narrower claim than the module-audit bullet's "no second approver") is now
called out explicitly as distinct, rather than left implied by the stray
"Still OPEN" text. No code change; a documentation-accuracy fix caught by
re-reading the cited file rather than trusting its own section header.

### Route re-enumeration

AST-walked both endpoint files directly: **21 routes** (13 + 8), up from pass
11's 20 — the one new route is `GET /compliance/config/positions`, added by
`be6b9554` above. Every route carries a recognized `Depends(...)`.
`python3 scripts/check_route_permissions.py --strict` (repo root): **280
total application routes, 0 errors, 0 warnings** — unchanged from the count
reported by PR #3844 (Feature 19)'s own pass, since the new route is a
sub-resource of an existing page (not a new top-level page — Pitfall #30a
n/a) and no other feature merged a new page in the interim.

### Findings

**0 new findings.** The one real feature commit in this delta
(position-scoped compliance profiles) adds a new endpoint that follows the
existing permission and org-scoping pattern exactly, and reuses FK validation
that was already in place; the encryption-sweep commit improves this
feature's own data-exposure posture on two columns; the CLS fix is cosmetic.
One stale documentation inconsistency found and corrected (above); no new
code-level finding. Every standing CMP/CS item re-verified unchanged.

## Completion gate (pass 12)

| Check                                                                                                                                                                                                                                                                                                                                                                                                   | Result                                                                                       |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (`flake8==7.4.1`, CI's pin)                                                                                                                                                                                                                                                                                                                                               | ✅ 0 violations                                                                              |
| `black --check app/ tests/ alembic/` (`black==26.10.1`, CI's pin, installed this pass — ambient `black` resolved to 26.5.1)                                                                                                                                                                                                                                                                             | ✅ 2743 files unchanged                                                                      |
| `isort --check-only app/ tests/ alembic/` (`isort==9.0.2`, CI's pin, already on `PATH`)                                                                                                                                                                                                                                                                                                                 | ✅ clean                                                                                     |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                                                                                                                                                                                                                                                       | ✅ 678 revisions, single head `f90b1124e6f4`                                                 |
| `python3 scripts/generate_schema_docs.py --check` (via `python3.13`, the interpreter with the project's deps installed)                                                                                                                                                                                                                                                                                 | ✅ `DATABASE_SCHEMA.md` is up to date                                                        |
| `python3 scripts/check_route_permissions.py --strict` (root)                                                                                                                                                                                                                                                                                                                                            | ✅ 280 routes, 0 errors, 0 warnings                                                          |
| `pytest tests/ -q -k "compliance or attestation"` (via `python3.13`)                                                                                                                                                                                                                                                                                                                                    | ✅ 676 passed, 1 skipped (pre-existing `pywebpush` optional-dep skip), up from pass 11's 667 |
| `pytest tests/test_compliance_member_notices.py tests/test_compliance_grace_period_is_unwired.py tests/test_training_compliance.py tests/test_my_training_records.py tests/test_account_status_gates.py tests/test_compliance_auto_report_idempotency.py tests/test_saved_report_delivery.py tests/test_security_weekly_report.py tests/test_org_local_today.py tests/test_external_recipient_audit.py` | ✅ 312 passed (unchanged from pass 11)                                                       |
| `pytest tests/test_compliance_config_service.py tests/test_compliance_config_permissions.py tests/test_compliance_matrix_endpoint.py` (this pass's own delta's tests)                                                                                                                                                                                                                                   | ✅ 65 passed                                                                                 |
| `cd frontend && npm run typecheck`                                                                                                                                                                                                                                                                                                                                                                      | ✅ 0 errors                                                                                  |
| `cd frontend && npm run lint`                                                                                                                                                                                                                                                                                                                                                                           | ✅ 0 errors/warnings (`--max-warnings 10`)                                                   |
| 8 compliance-scoped frontend test files                                                                                                                                                                                                                                                                                                                                                                 | ✅ 59 passed, up from pass 11's 55                                                           |

**Environment note, not a finding:** this worktree had no `frontend/node_modules`
at the start of this pass (fresh worktree); `npm ci` from the repo root
resolved it cleanly, 673 packages added, no lockfile change (never
`rm package-lock.json && npm install`, per CLAUDE.md). The backend's own
ambient `python3`/`python3.11` has no project dependencies installed in this
sandbox (`sqlalchemy` missing); `python3.13` (`/usr/bin/python3.13`) is the
interpreter with the full dependency set and was used for every check that
imports the application (pytest, `generate_schema_docs.py`). `check_route_permissions.py`
and `validate_migrations.py` are pure-AST/text scripts with no such
dependency and ran fine under the bare `python3`.

**Final disposition: 0 fixed (none needed — the delta was already correct), 0
newly flagged, 1 documentation correction (module-audit CS-8 staleness).**

## Pass 11 (2026-10-26) — watchdog pickup, real delta, 0 new findings, 1 ride-along fix

**Prefix:** `CMP11` · **PR:** see `PROGRESS.md`'s **Open PR** row

**Watchdog note.** No open PR's head branch starts with
`claude/security-review-` (`search_pull_requests`, 0 results); PR #3760
(Feature 19, Skills testing, pass 11) had just merged. The dedicated
`/loop 30m /security-review` session (`session_011T1ZyyLrD5HagusgK9uDw2`)
was not reachable via `ListAgents`. Rotation row 20 (Compliance) was
confirmed the next pending feature by reading the rotation table directly
on a freshly fetched `main`.

### Scope check — real delta since pass 10

Baseline: `839bca85` (pass 10's own merge, PR #3631, on `main`). Across the
eight-file declared scope, six files changed (349 insertions, 42
deletions) — a genuinely substantial delta, not another cosmetic-sweep
pass. Every real (non-merge) commit touching them read in full:

- **`016d389e` "Make scheduled report delivery retry-safe and idempotent"**
  — the auto-report scheduled task previously advanced `next_run_date`
  before the email sent, so a failed send silently skipped that period
  forever. Now advances only once the email is accepted. Adds
  `ComplianceReportService.auto_report_exists` (later renamed
  `find_auto_report`, see below): locks the org's `ComplianceConfig` row
  first, then does a **locking read** on `ComplianceReport` — correctly
  citing and following CLAUDE.md Pitfall #27 (a plain SELECT under
  REPEATABLE READ answers from the pre-lock snapshot and would not see a
  concurrent run's commit). No unique constraint added by design (manual
  regeneration of a period must keep working); two scheduled runs are
  serialized by the config-row lock instead. Deliberately not scoped to
  this feature's org only — `organization_id` is a parameter, not
  client-supplied, so no tenant-isolation concern.
- **`deb1d3e0` "Report delivery follow-ups"** — `_email_report` now returns
  and records an outcome (`sent`/`no_recipients`/`failed`) instead of
  silently swallowing a send failure; the manual "email this report"
  endpoint now raises (400, via the existing `ValueError`→`safe_error_detail`
  path) when nothing went out, rather than reporting success. Adds
  `record_failed_attempt`, writing a `FAILED` row that survives the
  scheduled task's own rollback-on-exception (previously the only trace of
  a missed period was a log line). The email is now logged to
  `message_history` (positive for dimension 5 — audit trail on a
  report-delivery event that previously left none). `dedupe_addresses`
  (case-insensitive, trimmed, stable order) replaces a bare `set()` — read
  directly: no injection surface, pure string normalization. Touches
  `security_weekly_report.py`/`external_recipients.py`, which are shared
  infrastructure outside this feature's own declared scope (not
  reviewed as this feature's finding) — confirmed the compliance-specific
  portions (above) are the only parts this commit changes inside this
  feature's own files.
- **`43e46010` "Retry the email of a stored scheduled compliance report on
  later days"** — adds `retry_unsent_auto_emails` (7-day window via
  `UNSENT_EMAIL_RETRY_DAYS`), re-sending a report that was generated but
  never emailed. Explicitly documents the fail direction in its own
  docstring (CLAUDE.md Pitfall #36): send precedes the `emailed_at` stamp,
  so a crash between them sends one extra copy rather than silently
  dropping the notice — the correct choice for a non-transactional
  summary email. The lookup is again a locking read on the same
  org-scoped query shape. Nothing here is client-reachable; it only runs
  inside the scheduled task.
- **`0b18dc3f` "limit reminder lead times to 30 days"** — adds the
  `ReminderLeadDays` bound to `notify_days_before_deadline` on
  `ComplianceConfigCreate`/`Update`, part of a cross-feature sweep (also
  touched events/training schemas, out of scope here). Request-only, as
  documented — a response still serializes a pre-existing stored value
  further out. No security surface; a business-rule bound.
- **`a1f8b83d` "Grade hours requirements through one drift-tolerant
  comparison"** — `training_compliance.py`'s `_grade_member_requirement`
  now calls `meets_required_hours` instead of a raw `>=`, fixing a
  float-summation drift bug (ten records of 0.7 summed to 6.99999988 and
  failed a 7-hour requirement). Correctness only — grading still never
  reads a rounded figure, per the module's own rule.
- **`dd4ba98a`** — the same repo-wide numeric-bounds sweep already seen in
  TRX-18/SKT-19 this rotation: `period_quarter` on `AttestationCreate` now
  carries `ge=1, le=4`. Defensive only.

### Frontend surface

`ComplianceRequirementsConfigPage.tsx` (this feature's one established
frontend file) changed: the generate/email-report handlers now surface the
new outcome information — `generateReport`'s response is checked for
`emailedAt` (toasting a distinct warning when the report was stored but
not emailed, rather than claiming unconditional success) and both catch
blocks use `getSaveFailureMessage` instead of a generic string, so the new
backend 400s ("no recipient", "could not be emailed") reach the user.
Correctness/UX mirror of the backend change, not a new security surface.
Five new test files (`*.emailReport.test.tsx`, `*.generateReport.test.tsx`
and others) add coverage; none change production code. Grep-swept for
`window.confirm`/`alert`/`prompt`, `dangerouslySetInnerHTML`, banned
`.toLocale*`/`date-fns`, a bare `fetch(` — zero hits. (`ComplianceDashboard.tsx`/
`SubjectCompliancePanel.tsx` also changed this window but live under
`modules/medical-screening/` — Feature 09's own files, not this feature's,
confirmed by path.)

### Route re-enumeration

AST-walked both endpoint files directly: **20 routes** (8 + 12), unchanged
from pass 10, every one carrying a recognized `Depends(...)`.
`python3 scripts/check_route_permissions.py --strict` (repo root): **279
total application routes, 0 errors, 0 warnings** — up from pass 10's 273
from other features merging in the interim, confirming no new top-level
page from this feature.

### Standing findings re-verified at their current citation

- **CMP2-1** — `compliance_member_notices.py` re-read: still the only
  reader of `notify_days_before_deadline`/`notify_non_compliant_members`
  outside `schemas/`/`models/`; still cron-registered
  (`run-task?task=compliance_member_notices`, `scheduled_tasks.py`).
- **CS-8 (attestation dual control)** — OPEN by design, unchanged: still
  exactly two attestation routes (`create_attestation`, `get_attestations`).
- **CS-9 (`grace_period_days` unwired)** — re-confirmed via a fresh
  `grep -rn "\.grace_period_days" app/` filtered to compliance: zero
  readers of `ComplianceConfig`/`ComplianceProfile`'s own field remain (the
  hits elsewhere in the codebase are `training_enhancements`/
  `medical_screening`/`finance`'s own unrelated `grace_period_days` columns
  on different models — confirmed by model, not by name alone). Still OPEN.

No OPEN or FLAGGED item exists beyond CS-8/CS-9 (both owner-accepted,
unchanged) as of pass 10; none reopened by this pass's six-file diff.

### Ride-along fix — not a Compliance finding

This pass's own completion gate (`validate_migrations.py --strict`) found
the Alembic chain forked into **three** heads (`ce541de8d3da`,
`08e6220f2dce`, `e03f96c98452`) — three concurrent sessions each
independently branched off the same parent (`1ad0b594f3fb`) within the
interim, the same recurring pattern this rotation has hit and fixed before
(passes on Scheduling and Security, audit & IP). Fixed with one more
pure-join merge revision (`f5426e40b955`), verified against a live
database with `alembic upgrade head`, not just the static parser.

### Findings

**0 new findings.** A substantial, real delta since pass 10 — idempotent/
retry-safe scheduled report delivery (explicitly implementing Pitfalls #27
and #36, correctly), an audit-trail addition, a float-drift grading fix,
and two defensive-bounds sweeps — none introduce a new tenancy,
authorization, injection, or data-exposure gap. Every standing CMP finding
re-verified unchanged.

## Completion gate (pass 11)

| Check                                                                                                                                                                                                                                                                                                                                                                                                   | Result                                                                             |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                                                                                                                                                                                                                                                                                                                                                                           | ✅ 0 violations                                                                    |
| `black --check app/ tests/ alembic/`                                                                                                                                                                                                                                                                                                                                                                    | ✅ 2690 files unchanged                                                            |
| `isort --check-only app/ tests/ alembic/`                                                                                                                                                                                                                                                                                                                                                               | ✅ clean                                                                           |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                                                                                                                                                                                                                                                       | ✅ 662 revisions, single head `f5426e40b955` (after the ride-along merge-head fix) |
| `alembic upgrade head` against a live database                                                                                                                                                                                                                                                                                                                                                          | ✅ applies cleanly through the new merge revision                                  |
| `pytest tests/ -q -k "compliance or attestation"`                                                                                                                                                                                                                                                                                                                                                       | ✅ 667 passed, 1 skipped (pre-existing `pywebpush` optional-dep skip)              |
| `pytest tests/test_compliance_member_notices.py tests/test_compliance_grace_period_is_unwired.py tests/test_training_compliance.py tests/test_my_training_records.py tests/test_account_status_gates.py tests/test_compliance_auto_report_idempotency.py tests/test_saved_report_delivery.py tests/test_security_weekly_report.py tests/test_org_local_today.py tests/test_external_recipient_audit.py` | ✅ 312 passed                                                                      |
| `python3 scripts/check_route_permissions.py --strict`                                                                                                                                                                                                                                                                                                                                                   | ✅ 279 routes, 0 errors/warnings                                                   |
| `cd frontend && npm run typecheck`                                                                                                                                                                                                                                                                                                                                                                      | ✅ 0 errors                                                                        |
| `cd frontend && npm run lint`                                                                                                                                                                                                                                                                                                                                                                           | ✅ 0 errors/warnings (`--max-warnings 10`)                                         |
| Scoped frontend tests (7 `ComplianceRequirementsConfigPage.*`/`ComplianceOfficerDashboard` files)                                                                                                                                                                                                                                                                                                       | ✅ 55 passed                                                                       |

## Pass 10 (2026-10-24)

**Watchdog pickup for the security-review rotation** (`/loop 30m
/security-review`): no open PR's head branch starts with
`claude/security-review-` (`search_pull_requests`, 0 results), and the
dedicated loop session (`session_011T1ZyyLrD5HagusgK9uDw2`) was not
reachable (`ListAgents`). PR #3630 (Feature 19, Skills testing, pass 10)
had already merged. Rotation row 20 (Compliance) was confirmed the next
`⬜` by reading `PROGRESS.md`'s table directly on a freshly fetched `main`.

**Not a zero-delta pass, but every change is work already done elsewhere —
0 fixes applied by this pass, 0 new findings.** Baseline `4f346dab` (pass
9's merge, PR #3449). `git diff --stat` across all eight files this feature
declares in scope shows real movement in six of them:

- **`compliance_officer_service.py` and `training_compliance.py` — the
  repo-wide Pitfall #32 sweep (`8a57d069`, 2026-10-20), already landed
  before this pass began.** Every `User.status == UserStatus.ACTIVE` in
  this feature's own query sites (`ISOReadinessService`,
  `ContributedHoursService`, `AnnualComplianceReportService`,
  `compute_org_compliance_tally`, `grade_org_members`) is now
  `User.status.in_(ACTIVE_ACCOUNT_STATUSES)`. Verified by grepping both
  files for `UserStatus.ACTIVE` and `.status ==` directly: zero hits remain
  outside the unrelated `TrainingStatus`/`AdminHoursEntryStatus`/
  `ExternalShiftHoursStatus` comparisons, and `tests/test_account_status_gates.py`
  (its AST sweep over all of `app/`, not just this feature) confirms the
  only standing exception anywhere in the codebase is the admin hub's
  `_members_active` tile. **This closes a real gap this rotation had not
  previously flagged**: a member an officer set to Probationary was
  silently excluded from the ISO-readiness roster, contributed-hours
  tally, annual compliance report and every department-wide compliance
  percentage — undercounting the denominator rather than leaking anything
  cross-tenant, but still a wrong figure. `docs/KNOWN_LIMITATIONS.md`'s
  "Probationary counts as active only where `User.is_active` is read" entry
  named this feature's own files among the still-open sites; corrected in
  this pass (below) now that the sweep is verified complete.
- **`compliance_config.py` (endpoint) — audit logging added
  (unauthored commit landed between passes, not from this pass).**
  `delete_compliance_profile` and `delete_compliance_report` now call
  `log_audit_event` (`compliance_profile_deleted`/`compliance_report_deleted`,
  category `training`, severity `warning`) after the delete, carrying the
  id and the now-deleted row's own name/period label. The service methods
  (`delete_profile`/`delete_report` in `compliance_config_service.py`)
  were widened from `-> None` to `-> str` purely to hand that label back for
  the log entry; the org-scoping query each already ran
  (`ComplianceProfile` joined to `ComplianceConfig.organization_id`;
  `ComplianceReport.organization_id` directly) is byte-identical —
  confirmed by reading both functions in full, not inferred from the
  return-type change. Positive for dimension 5 (data exposure / audit
  trail): a profile or report deletion is now attributable.
- **`compliance_officer.py` and `schemas/compliance_config.py` — the
  repo-wide numeric-bounds hardening sweep** (`74638250`, "bound every
  numeric request field to its column range"), already landed. `year` on
  `AnnualReportExportRequest`, `priority` on `ComplianceProfileBase`/
  `ComplianceProfileUpdate`, and `required_hours` on
  `AdminHoursRequirementItem` now carry `ge=INT32_MIN`/`le=INT32_MAX` or
  `le=FLOAT32_MAX` from `app/schemas/column_bounds.py`, closing an
  unbounded-integer-to-the-database path this rotation had not previously
  flagged as a finding for this feature specifically (dimension 6, abuse
  resistance). No behavior change for any value an officer would plausibly
  enter.
- **`scheduled_tasks.py` — 181 insertions, none of them
  `compliance_member_notices`.** The large diff is entirely other
  features' scheduled-task work (directory account re-suspension, medical
  supplies low-stock/recall emails, a scheduled-email row lock). Re-grepped
  `compliance_member_notices` directly rather than trusting the stat: still
  registered in `TASK_RUNNERS`, `TASK_INTERVALS_SECONDS` (86400) and
  `SCHEDULE`, unchanged function body.
- **Frontend — cosmetic only.** `ComplianceRequirementsConfigPage.tsx`
  adopted the shared `TrainingPageHeader` component and two contrast-ratio
  class fixes (`yellow-600`→`yellow-700`, `green-600`→`green-700` dark-mode
  text, consistent with CLAUDE.md's AA/AAA contrast note); its
  `handleDeleteProfile` now takes the full profile object to name it in the
  confirm dialog and describe the actual fallback behavior (requirement
  profile fallback) instead of a generic warning — a UX improvement, not a
  security change. `training.ts` gained unrelated types for other
  features (prerequisite-pipeline deactivation, enrollment completion
  reason, cert-alert settings); `AnnualReportRequirement` — the type CMP4-4
  named — is byte-for-byte unchanged.

### Standing items re-verified, all still hold

- **CMP2-1 — still ✅ FIXED**, re-verified against current code:
  `compliance_member_notices.py` is unchanged since pass 8/9; still the
  only reader of `notify_days_before_deadline`/`notify_non_compliant_members`
  outside `schemas/`/`models/`; still registered in the scheduler (above).
- **CS-8 (attestation dual control) — OPEN by design, unchanged.** Route
  re-enumeration below confirms `create_attestation`/`get_attestations`
  remain the only two routes touching an attestation.
- **CS-9 residual, `grace_period_days` unwired — unchanged.** A fresh
  `grep -rn "grace_period_days" backend/app` hits only the two declaration
  files (`schemas/compliance_config.py:120,160`,
  `models/compliance_config.py:99`); no reader exists.

### Route re-enumeration

`compliance_config.py` (12 routes) + `compliance_officer.py` (8 routes) =
20/20, re-enumerated by AST walk (not a re-read of prior prose) and
cross-checked against a fresh `grep` for each route's
`Depends(require_permission(...))` argument. Byte-for-byte the same
permission strings as pass 9 — no broadened grant, no route on bare
`get_current_user`. Every by-id write (`update_compliance_profile`,
`delete_compliance_profile` via `profile_id`; `delete_compliance_report`,
`email_compliance_report`, `get_compliance_report` via `report_id`) still
passes `organization_id=current_user.organization_id` into the service
layer alongside the client-supplied id; `delete_profile`/`delete_report`'s
org-scoping queries, read in full above, are unchanged.

### Documentation correction (not a code change)

`docs/KNOWN_LIMITATIONS.md`'s "Probationary counts as active only where
`User.is_active` is read" entry still read "Pending an owner decision per
site," naming training compliance and the compliance officer views among
the sites still excluding probationary members. Per the Pitfall #32 sweep
verified above and `tests/test_account_status_gates.py`'s repo-wide
allowlist (one entry, not this feature's files), the owner decided this
for every site: marked ✅ Resolved, with the one remaining literal
comparison (the admin hub's paired Active/Probationary tiles) named
explicitly rather than left implied.

### 0 fixes needed by this pass itself, 0 new findings

Both substantive changes in this pass's delta (the status-gate sweep, the
numeric-bounds hardening) were already fixed by other work before the pass
began; this pass's own contribution is verifying each against current code
rather than trusting the diff stat or commit message, re-enumerating the
route and org-scoping surface fresh, and correcting a stale
`KNOWN_LIMITATIONS.md` claim this feature's own files disprove.

## Completion gate (pass 10)

| Check                                                                                                                                                                                                    | Result                                                     |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                                                                                                                                                                            | ✅ 0 violations                                            |
| `black --check app/ tests/ alembic/`                                                                                                                                                                     | ✅ 2606 files unchanged                                    |
| `isort --check-only app/ tests/ alembic/`                                                                                                                                                                | ✅ clean                                                   |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                                                        | ✅ 649 revisions, single head `a0195b397bf3`               |
| `pytest tests/ -q -k "compliance or attestation"`                                                                                                                                                        | ✅ 588 passed, 1 pre-existing skip (up from 578 in pass 9) |
| `pytest tests/test_compliance_member_notices.py tests/test_compliance_grace_period_is_unwired.py tests/test_training_compliance.py tests/test_my_training_records.py tests/test_account_status_gates.py` | ✅ 159 passed                                              |
| `python3 scripts/check_route_permissions.py --strict`                                                                                                                                                    | ✅ 273 routes, 0 errors/warnings                           |
| `cd frontend && npm run typecheck`                                                                                                                                                                       | ✅ 0 errors                                                |
| `cd frontend && npm run lint`                                                                                                                                                                            | ✅ 0 errors/warnings (`--max-warnings 10`)                 |
| 8 compliance-scoped frontend test files                                                                                                                                                                  | ✅ 132 passed (up from 131 in pass 9)                      |

## Pass 9 (2026-10-19)

**Watchdog pickup for the security-review rotation** (`/loop 30m /security-review`):
no open PR's head branch starts with `claude/security-review-`
(`search_pull_requests`, 0 results among open PRs) and the dedicated loop
session (`session_011T1ZyyLrD5HagusgK9uDw2`) was not reachable (`ListAgents`).
PR #3448 (Feature 19, Skills testing, pass 9) had just merged, docs-only.
Rotation row 20 (Compliance) was the next pending feature.

**0 fixes applied, 0 new findings — a true zero-delta pass on backend code.**
Baseline `5fabde43` (pass 8's merge commit, PR #3330). `git diff --stat`
across every file this feature declares in scope — both endpoint routers
(`compliance_config.py`, `compliance_officer.py`), both services
(`compliance_config_service.py`, `compliance_officer_service.py`), the
pass-8-added sender (`compliance_member_notices.py`), the model, the schema,
and the shared `training_compliance.py` helper — is **empty**: zero commits
touched any of them since pass 8's merge.

One frontend file in the pass-8 scope list did change:
`frontend/src/types/training.ts` (+4/-1, three commits,
`9b4fcff2`/`67e7bf74`/`9fa7da69`) — all three are Feature 17/18's own
training-session and external-sync-import work (`TrainingSessionCreate.
instructor_id`, `ExternalTrainingSyncLog.sync_type` gaining `'upload'`,
`ExternalTrainingImport.credit_hours`). Confirmed `AnnualReportRequirement`
(the type CMP4-4 named) is byte-for-byte unchanged in this diff — the only
type this feature's own screens read. No new finding.

### Standing items re-verified, all still hold

- **CMP2-1 — still ✅ FIXED, re-verified against current code, not re-cited.**
  `compliance_member_notices.py` (added pass 8, zero-delta since) is still the
  only reader of `notify_days_before_deadline`/`notify_non_compliant_members`
  outside `schemas/`/`models/`; still registered in `TASK_RUNNERS`/
  `TASK_INTERVALS_SECONDS`/`SCHEDULE` in `scheduled_tasks.py` (re-grepped
  directly, not assumed from the zero diff on the sender file itself — the
  registration lives in a different file this feature does not declare in
  scope, so it was checked rather than inferred).
- **CS-8 (attestation dual control) — OPEN by design, unchanged.** Route
  enumeration below confirms `create_attestation`/`get_attestations` remain
  the only two routes touching an attestation; no update or delete route
  exists.
- **CS-9 residual (monthly windowing, recipient allow-list,
  `records_with_certification` mislabel) — unchanged from pass 8.**
  `compliance_config_service.py` (windowing, allow-list) and
  `compliance_officer_service.py` (the mislabel) are both in the zero-diff
  set above.
- **`grace_period_days` still unwired, still correctly labeled.** Zero reader
  sites outside `schemas/`/`models/` — re-swept with a fresh
  `grep -rn "grace_period_days" backend/app` (hits only the two declaration
  files); `test_compliance_grace_period_is_unwired.py` passes (146/146 in the
  targeted run below).

### Route re-enumeration

`compliance_config.py` (12 routes) + `compliance_officer.py` (8 routes) =
20/20, byte-for-byte unchanged from pass 8 (confirmed by re-reading both
files in full and re-grepping every `def` for its `Depends(require_permission(
...))` parameter — not reused from the prior pass's count). No route relies on
bare `get_current_user`; no permission string broadened. Every by-id write
(`update_compliance_profile`, `delete_compliance_profile` via `profile_id`;
`delete_compliance_report`, `email_compliance_report`, `get_compliance_report`
via `report_id`) still passes `organization_id=current_user.organization_id`
into the service layer alongside the client-supplied id.

### 0 fixes, 0 new findings

Everything in this pass's delta (one frontend types file, zero backend files)
is unrelated to this feature's own security surface. This pass's contribution
is re-verifying the four standing items above against current code — not
re-citing pass 8's prose — and re-enumerating the route and org-scoping
surface fresh rather than trusting last pass's count.

## Completion gate (pass 9)

| Check                                                                                                                                                                 | Result                                                     |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                                                                                                                                         | ✅ 0 violations                                            |
| `black --check app/ tests/ alembic/`                                                                                                                                  | ✅ 2471 files unchanged                                    |
| `isort --check-only app/ tests/ alembic/`                                                                                                                             | ✅ clean                                                   |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                     | ✅ 631 revisions, single head `ca0c2111466f`               |
| `pytest tests/ -q -k "compliance or attestation"`                                                                                                                     | ✅ 578 passed, 1 pre-existing skip (up from 546 in pass 8) |
| `pytest tests/test_compliance_member_notices.py tests/test_compliance_grace_period_is_unwired.py tests/test_training_compliance.py tests/test_my_training_records.py` | ✅ 146 passed                                              |
| `python3 scripts/check_route_permissions.py --strict`                                                                                                                 | ✅ 273 routes, 0 errors/warnings                           |
| `cd frontend && npm run typecheck`                                                                                                                                    | ✅ 0 errors                                                |
| `cd frontend && npm run lint`                                                                                                                                         | ✅ 0 errors/warnings (`--max-warnings 10`)                 |
| 8 compliance-scoped frontend test files                                                                                                                               | ✅ 131 passed                                              |

## Pass 8 (2026-10-16)

**Routine pickup** — Feature 20 was the first `⬜` in the Rotation table after
Feature 19 (Skills testing, pass 8, PR #3307) merged with nothing started
since; confirmed via `list_pull_requests` (state=open) and a
`head:claude/security-review-` search that no security-review PR or branch
was open.

**Not a zero-delta pass.** Ten real (non-merge) commits touched this
feature's declared surface since pass 7's merge (`db6716d37`, PR #2977):

- **`afd687449`, 2026-10-11 — CMP2-1 now FIXED.** Pass 1 through 7 each
  re-confirmed `notify_days_before_deadline`/`notify_non_compliant_members`
  as write-only (CLAUDE.md Pitfall #19), with the config screen honestly
  labeled "Not yet active." The owner's decision (build the sender,
  email-first) is now implemented: a new daily scheduled task,
  `compliance_member_notices` (`app/services/compliance_member_notices.py`,
  registered in `TASK_RUNNERS`/`TASK_INTERVALS_SECONDS`/`SCHEDULE`, run
  per-org through the existing `_for_each_org` helper in
  `scheduled_tasks.py`), reads both settings independently and sends email
  only (`EmailKind.TRAINING_REMINDERS`, honouring a member's opt-out unless
  the department requires it). Verified directly rather than trusted from
  the commit message:
  - **Org-scoped throughout.** `send_member_compliance_notices(db, org)` is
    called once per `Organization` row from `_for_each_org` (already
    filtered to active orgs); it loads that org's own `ComplianceConfig`
    (`_load_config`, `ComplianceConfig.organization_id == org_id`) and grades
    members through the new `training_compliance.grade_org_members(db,
org_id, today, config)`, which queries `User`/`TrainingRequirement`
    filtered on `organization_id == org_id` and passes that same
    `org_id`/`member_ids` list into every downstream loader
    (`load_graded_records`, `load_credited_shift_dates`,
    `fetch_org_waivers`). The sent-log dedup query
    (`_sent_logs`) filters `NotificationLog.organization_id == org_id`
    **and** `recipient_id.in_(ids)` where `ids` come only from that org's own
    graded members — no cross-tenant read is possible through this path.
  - **Same evaluator as every other compliance screen** (CLAUDE.md Pitfall
    #29): `grade_org_members` is a new entry point onto the existing
    `ComplianceGrading.from_config`/`for_member`/`classify`,
    `evaluate_member_requirement_detail` and `tally_standing` — the same
    calls `compute_org_compliance_tally` and the matrix use — so a member's
    "non_compliant" in this email is the same standing the dashboard and
    matrix show, not a re-derived one.
  - **HTML-escaped.** `_requirement_rows` passes every requirement name and
    detail string through `html.escape()` before interpolating into the
    email body; `_subject_safe` collapses whitespace (incl. newlines) out of
    the subject line before it reaches the mail header.
  - **Idempotent, not a spam vector.** A reminder is keyed by `(requirement,
deadline, offset)` and a non-compliance notice by the unmet
    `(requirement, window)` set, both read back from `NotificationLog` before
    sending, so a second run the same day (or a scheduler restart) sends
    nothing new; `reminder_offsets()` reads the free-form stored JSON
    defensively (whole ints, 0–365 days, non-bool) rather than trusting it.
  - **No new model/table, no migration** — `NotificationLog` (existing) is
    the only table written. Frontend half (`ComplianceRequirementsConfigPage.tsx`)
    replaces the "Not yet active" warning with a description of how the
    emails go out; `grace_period_days`'s own separate "Not yet active" notice
    (a sibling field this commit did not touch) is unchanged, still correctly
    unwired, still guarded by `test_compliance_grace_period_is_unwired.py`.
  - Mirrored into `docs/KNOWN_LIMITATIONS.md` already (by the owning commit,
    row "Compliance: 'notify non-compliant members'..."), re-verified here
    against current code rather than re-cited.

- **A stale finding corrected, not a code fix — the attestation-history
  over-fetch was already resolved two and a half months before pass 7 said
  it was still open.** Pass 7's "Standing items still open, unchanged"
  section (and the `KNOWN_LIMITATIONS.md` row it mirrors, "Compliance:
  reporting correctness...") both stated that `get_attestation_history`
  "over-fetches globally, blocked on the deferred `audit_logs.organization_id`
  column." Reading `compliance_officer_service.py:502-508` directly shows the
  query already has `.where(AuditLog.organization_id ==
str(organization_id))` — not a global fetch filtered in Python. `git log
-L` on that exact range identifies the fix as `d07a51821`, "Add
  organization_id to the audit log with org-scoped reads," dated **2026-07-30
  — before pass 1 of this very rotation (2026-08-26).** `docs/module-audit/
compliance-skills.md` already had this right ("✅ Unblocked...
  `audit_logs.organization_id` exists..., resolved 2026-07-30"); the
  discrepancy was confined to this file and `KNOWN_LIMITATIONS.md`, which
  both repeated the original finding's wording across six passes without
  re-reading the code it described. **Fixed in this pass**: the
  `KNOWN_LIMITATIONS.md` cell is corrected in place (not re-dated as a new
  resolution — it names the 2026-07-30 commit that actually fixed it) and
  this doc no longer carries the stale claim. No code change; this is a
  documentation-accuracy fix caught by this pass's "re-verify by direct code
  read, not by trusting prior prose" discipline.

- **Six more commits reviewed, no new finding** — real feature work landed
  in the shared `training_compliance.py` (consumed by Training
  core/extended, Feature 17/18, already ✅ in this rotation, not by this
  feature's own endpoints) and three mechanical mypy/typing commits touched
  `compliance_officer_service.py`, `compliance_config_service.py`,
  `models/compliance_config.py`:
  - `52f05fad0` (rolling-hours calendar-month windows + `monthly_hours()`
    breakdown) and `624f4566a` (`next_window_opens()` for a My Training
    split) add pure functions to `training_compliance.py` — no DB query, no
    org-scoping concern of their own; the records/window dates they operate
    on are supplied by an already-scoped caller. Read in full; business-logic
    only.
  - `871ed7d0c` (RPT2-29-2, saved/scheduled reports) touches this feature's
    file list only via a one-line mypy return-type annotation in
    `compliance_member_notices._reminded` — confirmed no behavioral diff.
  - `265a26be3`, `c1b61de67`, `17e289411`, `99a573420` (the mypy-ratchet
    batches) convert `Column()`/`relationship()` to typed
    `Mapped`/`mapped_column()` in `models/compliance_config.py` and narrow
    `Optional[...]` return types in `compliance_config_service.py`/
    `compliance_officer_service.py`/`training_compliance.py`. Every diff
    hunk read directly: no query, no filter, no permission string changed —
    annotation-only, consistent with this rotation's prior treatment of the
    same batches in other features.
  - New endpoint discovered while tracing the My Training split,
    `GET /my-training/records` (`training_module_config.py`, Feature
    17/18's file, not this feature's declared surface) — checked anyway
    since it is new and carries a `search` parameter: self-scoped
    (`TrainingRecord.user_id == current_user.id` **and**
    `organization_id == current_user.organization_id`) and its `search`
    filter already goes through `like_pattern()` +
    `escape=LIKE_ESCAPE_CHAR` (Pitfall #25). No finding; noted for the
    record since it was read, not because it is in scope.

### Standing items re-verified, all still hold

- **CMP2-1 — now ✅ FIXED** (see above; was "OPEN by design" every prior pass).
- **CS-8 (attestation dual control, pass 1's original finding) — OPEN by
  design, unchanged.** `create_attestation`/`get_attestation_history` remain
  the only two routes (`POST`/`GET /attestations`); no update or delete
  route exists, so a filed attestation is immutable except through the
  audit log it is written as. This is pass 1's CS-8 and is **not** the same
  as CS-8-b (pass 7), which closed the separate "officer could attest any
  self-chosen percentage" gap by having the server compute the figure.
- **CS-9 residual (monthly windowing, recipient allow-list,
  `records_with_certification` mislabel) — unchanged from pass 7**: monthly
  windowing and the recipient allow-list were both already fixed (pass 7 and
  earlier); the mislabel is left as ambiguous-intent by design.
- **`grace_period_days` still unwired, still correctly labeled** — zero
  reader sites outside `schemas/`/`models/` (re-swept), UI notice and guard
  test (`test_compliance_grace_period_is_unwired.py`) both present and
  passing.

### Route re-enumeration

`compliance_config.py` (12 routes) + `compliance_officer.py` (8 routes) =
20/20, byte-for-byte unchanged from pass 7 (confirmed by re-reading both
files in full, not diffing). Every route carries
`Depends(require_permission(...))` or (for the two attestation routes and
`get_iso_readiness`/annual-report family, all `training.manage`-gated) an
explicit permission string; no broadened grant anywhere; every by-id
operation (`profile_id`, `report_id`) passes `organization_id =
current_user.organization_id` into the service layer.

### 1 fix verified end-to-end (CMP2-1, landed before this pass began), 1

stale documentation claim corrected, 0 new code findings

Everything substantive in this pass's delta was already fixed by other work
before the pass began. This pass's own contribution: verifying CMP2-1's fix
against current code rather than trusting its commit message or the
`KNOWN_LIMITATIONS.md` row it already updated; catching and correcting a
finding (attestation-history over-fetch) that six consecutive prior passes
had carried forward as open when it had been fixed before the rotation's
own first pass; and reviewing the six remaining commits (rolling-hours,
My Training split, mypy batches) for anything security-relevant, finding
nothing.

## Completion gate (pass 8)

| Check                                                                                                                                                                 | Result                                                                                                                                         |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                                                                                                                                         | ✅ 0 violations                                                                                                                                |
| `black --check app/ tests/ alembic/`                                                                                                                                  | ✅ 2360 files unchanged                                                                                                                        |
| `isort --check-only app/ tests/ alembic/`                                                                                                                             | ✅ clean                                                                                                                                       |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                     | ✅ 607 revisions, single head `f236c56b1b49`                                                                                                   |
| `pytest tests/ -q -k "compliance or attestation"`                                                                                                                     | ✅ 546 passed, 1 pre-existing skip (up from 490 in pass 7, matching new coverage)                                                              |
| `pytest tests/test_compliance_member_notices.py tests/test_compliance_grace_period_is_unwired.py tests/test_training_compliance.py tests/test_my_training_records.py` | ✅ 146 passed                                                                                                                                  |
| `python3 scripts/check_route_permissions.py --strict`                                                                                                                 | ✅ 270 routes, 0 errors/warnings (up from 251 in pass 7, from other features' new routes)                                                      |
| `cd frontend && npm run typecheck`                                                                                                                                    | ✅ 0 errors (after `npm ci` from repo root — sandbox's `node_modules` predated the `@tiptap/*` dependency; environment fix, not a code defect) |
| `cd frontend && npm run lint`                                                                                                                                         | ✅ 0 errors/warnings (`--max-warnings 10`)                                                                                                     |
| 8 compliance-scoped frontend test files                                                                                                                               | ✅ 131 passed                                                                                                                                  |

**Environment note:** this sandbox's `frontend/node_modules` was missing
`@tiptap/react`/`@tiptap/starter-kit`/`@tiptap/pm` (declared in
`package.json`, not installed), failing `npm run typecheck` on an unrelated
rich-text-editor component with no connection to this feature. Fixed by
`npm ci` from the repo root (never `rm package-lock.json && npm install`,
per CLAUDE.md) — resolved cleanly, 673 packages added, no lockfile change.

## Pass 7 (2026-10-07)

**Watchdog pickup.** The dedicated `/loop 30m /security-review` session had
no open PR or branch for this feature: PR #2976 (Feature 19, Skills testing,
pass 7) had merged ~2 hours earlier with nothing started since, past this
rotation's documented ~90-minute stall threshold. Confirmed before starting
via `list_pull_requests` (state=open) and a `head:claude/security-review-`
search that no security-review PR or branch was open.

**Not a zero-delta pass.** Real commits landed in five of the seven
in-scope files since pass 6's merge (PR #2869, base `8f96e5c33`): 1,140
insertions / 266 deletions across `training_compliance.py` (1,043 lines),
`compliance_officer_service.py` (308), `compliance_config_service.py` (29),
`compliance_officer.py` (20) and `schemas/compliance_config.py` (6).
`compliance_config.py` (endpoint) and `models/compliance_config.py` had no
commit in range. This repo's clone was shallow at the start of this pass —
the same pre-existing artifact passes 3/5/6 each noted — so scope was
established from `git diff` (tree comparison) rather than trusted from
`git log`'s path filter, which silently returns an incomplete commit list
against a shallow history; `git fetch --unshallow` was run first to get the
real 13-commit list below, each read individually rather than taken from
its own commit message.

### Three standing findings closed since pass 6 — re-verified against current code

- **CMP4-2 — ✅ now FIXED** (`9817b8eaa`, 2026-10-04). Pass 4/6 flagged that
  `requirement_applies_to_member` never read `required_positions`, so a
  requirement scoped only by position graded nobody. The helper now takes
  `position_slugs` and ORs a slug match against `required_positions` with
  the existing `required_roles` match. Verified both direct callers pass
  it: `training_module_config.py:297` (My Training summary) and
  `scheduling_service.py:8852` (shift-compliance report, already loading
  `user_position_slugs` for its own use); every caller that goes through
  `requirement_applies_to_user` inherits it automatically
  (`member_position_slugs` reads `member.positions`). No caller found that
  still calls the low-level helper without the new parameter.
- **CMP4-3 — ✅ FIXED**, recorded above under "Owner decisions applied
  (2026-10-05)"; re-verified here against current code rather than re-cited:
  `AnnualComplianceReportService._generate_period_report`
  (`compliance_officer_service.py:886-1017`) now builds one
  `ComplianceGrading` from `_load_compliance_config` and resolves every
  member through `grading.for_member`/`grading.classify`, the same calls
  `compute_org_compliance_pct` and the matrix use. `_load_compliance_config`
  is org-scoped (`ComplianceConfig.organization_id == org_id`); the member
  query is unchanged (`User.organization_id == organization_id`, active,
  non-exempt).
- **CMP4-5 — ✅ FIXED**, recorded above under "Owner decisions applied
  (2026-10-06)"; re-verified: `requirement_applies_to_member` now takes
  `rank` in place of position ids, `requirement_applies_to_user` reads
  `member.rank`, and the scheduling shift-compliance report
  (`scheduling_service.py:8849-8859`) dropped its own hand-rolled
  rank/position check for the shared helper — confirmed by reading the
  current function, not the commit message; it also now honours
  `required_membership_types`, which it alone used to ignore.
- **CS-9 (monthly-report windowing) — ✅ now FIXED** (`e8ccba1bf`,
  2026-10-04). Every prior pass (4 through 6) re-confirmed this open: a
  "monthly" report was the annual report under a different label — same
  figures, same year-long window, members graded on training completed
  after the report's own month ended. `generate_monthly_report` now shares
  `_generate_period_report` with the annual report, passing the calendar
  month's own `start_date`/`end_date` and capping `today` at the month's
  last day (or today, if the month is still running) via `as_of_cap`.
  `ComplianceReportGenerate` gained a `model_validator` that refuses a
  monthly request with no `month` (previously it silently fell through to
  the annual figures). Verified in `compliance_config_service.py:245-246`
  (the guard) and `compliance_officer_service.py` (the new
  `generate_monthly_report`, `_attestation_period_bounds`-style month-to-date
  helper feeding `_generate_period_report`).

### A fourth fix landed under the same "(CS-8)" label as a different, older finding — not a relabeling, a new finding

Pass 1's CS-8 is attestation **dual control**: `create_attestation` has no
update/delete route, so a filed attestation is immutable except through the
audit log it's written as. That is unchanged and still open by design —
confirmed against the fresh 8-route enumeration below (`POST`/`GET
/attestations`, nothing else).

`bd7833a78` (2026-10-05) cites "(CS-8)" for a **different, previously
unflagged issue**: `create_attestation` recorded whatever
`compliance_percentage` the officer typed in the form, with only a `0–100`
range check — an attestation could certify a number nobody computed, and
the HTML `number` input made it trivial to attest 100% regardless of
reality. Fixed by dropping the field entirely: the service now computes
`compute_org_compliance_pct` itself, evaluated as of the period's last day
(or today, for a period still running), refuses attesting a period that has
not started, and stores the date it computed as of (`compliance_as_of`). An
older client's `compliance_percentage` is accepted in the payload and
silently ignored (schema no longer declares the field). Verified end to end:
`AttestationCreate` (`compliance_officer.py:36-59`) carries no percentage
field; `ComplianceAttestationService.create_attestation`
(`compliance_officer_service.py:391-465`) computes and stores it;
`ComplianceOfficerDashboard.tsx`'s attestation form
(`frontend diff since pass 6`) dropped the "Compliance %" input and gained
the quarter picker the quarterly path was always missing (without one,
every quarterly attestation was previously refused for a missing
`period_quarter` — a second, smaller bug this same commit closed as a
side effect). This finding and its fix are recorded here under a new id,
**CS-8-b**, to avoid conflating it with pass 1's still-open CS-8 above.

### Remainder of the real delta — reviewed, no new finding

Six more commits touched the shared `training_compliance.py`, none tied to
a standing CMP flag, each read in full rather than trusted from its message:

- `ca2ebb66a` — one rule (course **and** category, OR'd) for which records
  count toward an HOURS requirement, replacing two screens that each
  checked only one. No query change; pure Python filter logic.
- `3a49bb432` — BIANNUAL ("Every 2 Years") requirements now get an actual
  two-year window; three call sites previously read it as unbounded,
  one year, or two years inconsistently. No new query.
- `21bf76f27` (TR4-4's backend half) — `classify_standing` returns
  `(not_applicable, None)` instead of `(compliant, 100.0)` for a member
  with an empty tally, closing the "a member nothing grades counts as
  compliant" shape at its source rather than only in the dashboard's
  display (W29-4 fixed the display earlier; this fixes the figure itself,
  which the annual report, forecast and attestation now all read).
- `39049cf8b` — the dashboard's Department Compliance card now grades
  through the same profile/threshold-aware path as the matrix
  (`get_training_dashboard_summary`), closing the same class of
  dashboard-vs-matrix disagreement CMP4-3 closed for the annual report.
- `87efdf036` — certification name-substring matching (`"CPR Refresher"`
  satisfying a `"CPR"` requirement) is now legacy-only, gated by a new
  nullable `training_requirements.name_match_until` column
  (migration `60aaf273de27`), backfilled to the migration's run date so
  already-published standings don't move retroactively. Migration
  reviewed: guards the table's existence (it predates this feature and is
  migration-managed, not `create_all`-only, but the guard is defensive and
  harmless either way), uses a bound parameter (`:cutoff`) rather than
  string interpolation for the backfill `UPDATE`, nullable column, real
  downgrade. Plain Python substring matching elsewhere in the function —
  no `LIKE`, no injection surface.
- `ea939c38d` — a requirement's grandfathering split now carries
  `name_match_until` along when it copies a row (file predates this pass's
  window but is read here as part of understanding the split path the
  certification fix extends).
- `7489c4865` — SHIFTS ("shifts completed") requirements now count from one
  shared definition (`load_credited_shift_dates`/`credited_shifts_in_window`:
  finalized-shift attendance plus counted external shifts, org-scoped,
  windowed per requirement) instead of three disagreeing sources (training
  records, unconditional attendance rows, and the shift-compliance report's
  own copy). Already recorded in this document under "Owner decisions
  applied (2026-10-06)"; re-verified `load_credited_shift_dates`
  (`training_compliance.py`) filters `Shift.organization_id` and the
  member-id list on every query.
- `9109d6d1f` (TR2-4/TR4-2) — every department-wide grader
  (`get_training_dashboard_summary`, `get_compliance_matrix`,
  `compute_org_compliance_tally`, `get_member_period_status`, the
  annual/monthly report, `get_compliance_summary`) now loads training
  records through `load_graded_records`, bounded by `graded_records_clause`
  to each requirement's own window, instead of every record each member
  ever had. Positive for dimension 6 (abuse resistance / unbounded load):
  `load_graded_records` (`training_compliance.py:999-1033`) still filters
  `TrainingRecord.organization_id == org_id` and `user_id.in_(member_ids)`
  before the window clause — confirmed the bound did not come at the cost
  of the org filter.

No new migration in this delta touches a compliance-prefixed table or the
`compliance_officer_service.py`/`compliance_config_service.py` tables
(`security_alerts`, MCP OAuth, knowledge-tests, custom-seat and election
migrations landed in the same large owner-decision PR #2965 belong to other
features' scope).

### Standing items still open, unchanged

- **CMP2-1 — OPEN by design.** `notify_non_compliant_members` and
  `notify_days_before_deadline` are still write-only: a repository-wide
  `grep -rn "notify_days_before_deadline\|notify_non_compliant_members"
backend/app` still hits only `schemas/compliance_config.py` and
  `models/compliance_config.py`. The "Not yet active" notice is still
  present in `ComplianceRequirementsConfigPage.tsx`. Needs a scheduled
  sender (KNOWN_LIMITATIONS' own framing) — a product decision, not a
  drive-by fix.
- **CS-8 (attestation dual control) — OPEN by design, unchanged.** See
  above — still only `POST`/`GET /attestations`.
- **Attestation history over-fetches globally** (KNOWN_LIMITATIONS,
  blocked on the deferred `audit_logs.organization_id` column) —
  unchanged; an availability gap, not a cross-tenant leak, per the existing
  entry's own framing.

### Route re-enumeration

`compliance_config.py` (12 routes) + `compliance_officer.py` (8 routes) =
20/20, unchanged from pass 6. Every route carries
`Depends(require_permission(...))`; permission strings unchanged from every
prior pass (`training.manage`/`settings.manage`/`compliance.manage`/
`compliance.view`/`reports.*` combinations, no broadened grant).

### 0 fixes needed by this pass itself; 1 new finding identified and already fixed (CS-8-b); 0 new findings left open

Everything above was already fixed by other work before this pass began;
this pass's own contribution is verifying each fix against current code
(not trusted from its commit message), re-confirming the two standing
by-design items, and documenting CS-8-b so it is not confused with the
unrelated, still-open original CS-8.

## Completion gate (pass 7)

| Check                                                                                                                                     | Result                                       |
| ----------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| `flake8 app/ tests/ alembic/`                                                                                                             | ✅ 0 violations                              |
| `black --check app/ tests/ alembic/`                                                                                                      | ✅ 2027 files unchanged                      |
| `isort --check-only app/ tests/ alembic/`                                                                                                 | ✅ clean                                     |
| `python3 scripts/validate_migrations.py --strict`                                                                                         | ✅ 538 revisions, single head `8c4f2a6e1d93` |
| `pytest tests/ -q -k "compliance or attestation"`                                                                                         | ✅ 490 passed, 1 pre-existing skip           |
| `pytest tests/test_graded_records_bounded_load.py tests/test_certification_name_match_cutoff.py tests/test_requirement_grandfathering.py` | ✅ 45 passed                                 |
| `python3 scripts/check_route_permissions.py --strict`                                                                                     | ✅ 251 routes, 0 errors/warnings             |
| `cd frontend && npm run typecheck`                                                                                                        | ✅ 0 errors                                  |
| `cd frontend && npm run lint`                                                                                                             | ✅ 0 errors (`--max-warnings 10`)            |
| 8 compliance-scoped frontend test files                                                                                                   | ✅ 131 passed                                |

**Environment-only issue found and resolved, not a code defect:** this
sandbox's database had been migrated (`alembic upgrade head`, 538
revisions, clean) but never booted through the application itself, so it
was missing 12 columns across `events`, `event_rsvps`,
`shift_completion_reports` and `training_module_configs` that `main.py`'s
`_add_missing_model_columns` startup repair — not Alembic — backfills for
columns added to a model without their own migration (the same class of
gap TR-17 pass 7 hit and documented). Running it once fixed
`tests/test_training_compliance_not_set_up.py`,
`test_program_linked_requirement_reads_compliance.py` and
`test_compliance_matrix_endpoint.py`'s failures, all against
`events.recurrence_exceptions`/`is_draft` or unrelated tables, confirmed
unrelated to anything this pass reviewed. Separately, this session's
`alembic` CLI invocation needed to go through the `alembic` console script
directly rather than `python3 -m alembic`: the sandbox's bare `python3` in
`$PATH` resolves to a Python 3.11 install with no `alembic` package, while
the backend's actual dependencies (including `alembic` itself) are
installed under `/usr/bin/python3` (3.13, the project's declared
language version per CLAUDE.md). The `alembic` script's own shebang
already points at the correct interpreter, so invoking it directly (not
through `python3 -m`) side-steps the issue.

## Owner decisions applied (2026-10-05)

Standing flags the owner decided, each implemented in its own commit:

- **CMP4-3 — ✅ FIXED.** The owner chose to apply compliance profiles in the
  annual report. `_generate_period_report` (behind both the annual and the
  monthly report) now loads the configuration once into
  `ComplianceGrading.from_config` and grades each member through
  `ComplianceGrading.for_member` and `ComplianceGrading.classify` — the same
  calls `compute_org_compliance_tally` and `get_compliance_matrix` make — so
  profile narrowing (`required_requirement_ids`) and threshold overrides
  reach the report. The requirement analysis counts a member under a
  requirement only when that member's grading includes it. **This moves the
  report's figures for every department using compliance profiles** (overall
  percentage, standing counts, member rows, per-requirement
  `members_total`); departments without profiles see no change, and stored
  reports keep the figures they were generated with.
  `tests/test_annual_report_compliance_profiles.py` asserts the report, the
  matrix and `compute_org_compliance_pct` agree for a profile org.
- **CMP4-5 — ✅ FIXED.** The owner chose to match `required_roles` against
  the member's rank slug (`User.rank`) — the model's and schema's stated
  intent — rather than migrate the column to position ids.
  `requirement_applies_to_member` now takes the member's `rank` where it
  took position ids, `requirement_applies_to_user` reads `member.rank`, and
  `member_role_ids` is gone. Every grader goes through the helper, so all
  of them changed at once; the scheduling shift-compliance report, which
  already matched the rank in its own copy of the check, now calls the
  helper too (and so also honours `required_membership_types`). **Reported
  numbers change**: rank-scoped requirements start grading the members of
  those ranks on every training screen and in the annual report.
  `tests/test_required_roles_rank_matching.py` covers My Training, the
  matrix, `compute_org_compliance_tally`, the annual report and the
  shift-compliance report.

## Owner decisions applied (2026-10-06)

- **shifts-three-sources — ✅ FIXED.** The owner chose `ShiftAttendance` as
  the authority for a SHIFTS requirement. `load_credited_shift_dates` in
  `training_compliance.py` is the one count — attendance on the
  department's own finalized shifts plus counted external shifts, scoped
  through `Shift.organization_id`, bounded by the requirement windows, one
  grouped query per source per request — and every grader takes it,
  including the annual and monthly report (`_generate_period_report`, which
  also caps it at the monthly report's as-of day). **The annual report's
  figures move** for any department with a shift-credited SHIFTS requirement:
  a member's training records no longer stand in for shifts.
  `tests/test_shift_requirement_counts_attendance.py` asserts the report, the
  matrix, `compute_org_compliance_tally`, My Training, the profile card, the
  period roster, the competency matrix and the shift-compliance report give
  each member the same count.

## Pass 6 (2026-10-03)

**Not a zero-delta pass** — real commits landed in this feature's declared
surface since pass 5's merge (PR #2583). The shallow clone here does not
resolve pass 5's merge commit (`621bd36a0`) directly — the same pre-existing
artifact passes 3 and 5 both noted — so scope was established by walking
`git log` on each of the seven in-scope files individually:

- `backend/app/services/compliance_officer_service.py` and
  `backend/app/services/training_compliance.py` — a department-local-"today"
  pass (`d8afb4c3d`, 2026-09-25) replaced every `date.today()` this feature
  used to compute a report year, a record-completeness window end date, and
  the annual report's own "as of" date with `resolve_org_today(db, organization_id)`
  from `app/utils/org_timezone.py`. All three call sites
  (`ISOReadinessService.get_iso_readiness:189`,
  `RecordCompletenessService.evaluate_completeness:509`,
  `AnnualComplianceReportService.generate_annual_report:816`, plus
  `compute_org_compliance_pct`'s own `training_compliance.py:946`) pass the
  caller's own `organization_id` — never a client-supplied value — into a
  function that only reads that org's own `Organization.timezone` column.
  This is the CLAUDE.md Pitfall #29 "a derived date is a value" corollary
  applied correctly: previously a UTC midnight boundary could put a record
  completed just after local midnight in the wrong report year for an
  org west of UTC. No new finding.
- `backend/app/services/compliance_config_service.py` — the shared
  "solid-tab" email redesign (`6d2a24ec6`, 2026-09-27) rewrote the compliance
  report email (`_email_report`) onto `wrap_email_body`/`fact`/`facts()`
  instead of a hand-built `<div>`. Read in full rather than trusted from the
  commit message, specifically for CS-9's escaping guarantee: `org_name` and
  `report_type_label` are still `html.escape()`d before interpolation;
  `period_label` is now folded into the _title_ argument
  (`f"Compliance Report — {report.period_label or ''}"`), and
  `wrap_email_body` itself does `_html.escape(title)` before handing it to
  `build_shell` (`app/services/email_service.py:327`) — confirmed by reading
  `wrap_email_body`'s body directly, not by trusting its comment. The single
  shared send path (`_email_report`, called by both `generate_report` and
  `email_existing_report`) is unchanged; `email_existing_report` still
  resolves the target report via `get_report(report_id, organization_id)`
  before sending (14a). No new finding.
- `backend/app/services/training_compliance.py` — a first-time-user-guidance
  change (`880191a53`, 2026-09-30) added one new function,
  `count_active_requirements(db, org_id)`, org-scoped on
  `TrainingRequirement.organization_id` directly. Not called from either of
  this feature's own files (its callers are `admin_hub_service.py` and
  `dashboard.py`, Features 32/29's scope) and, per the commit's own message,
  does not change `compute_org_compliance_pct`'s contract — confirmed by
  re-reading that function: unchanged. No new finding.
- `frontend/src/pages/ComplianceRequirementsConfigPage.tsx` — a copy-only
  toast-wording change (`640285fc1`, 2026-09-29): `'Report generated
successfully'` → `'Report generated'`. No security content.
- `frontend/src/pages/ComplianceRequirementsConfigPage.tsx` and
  `ComplianceOfficerDashboard.tsx` — **W29's workflow review**
  (`617e1d424`, 2026-09-29, `docs/workflow-review/W29-compliance.md`) fixed
  four findings in this same frontend surface. One of them,
  **W29-4, directly closes CMP4-4** (see below) — a product/display decision
  this rotation had deliberately left to a UI call, exactly as pass 4 flagged
  it. The other three (W29-1 printed-matrix re-derivation, W29-2 a swallowed
  422 reason, W29-3 missing field labels/`aria-pressed`) are workflow/UX
  findings outside this rotation's seven checklist dimensions; re-read for
  anything security-relevant and found none. Confirmed directly in the
  current tree rather than trusted from the doc: `ComplianceOfficerDashboard.tsx:436-437`
  renders `members_total === 0` as "Not applicable" rather than a red 0%;
  `ComplianceRequirementsConfigPage.tsx:260,354` toast
  `getErrorMessage(err, …)` instead of a fixed string; `:511` carries
  `aria-pressed` on the tab buttons.
- `frontend/src/types/training.ts` — four external-training-sync commits
  (`644d93a9a`, `f4a298940`, `90475f4e9`, `10d16b5f9`, 2026-09-28 to
  2026-10-01) touched this file for TargetSolutions integration and
  event-attendance linking. Grepped each commit's diff for
  `compliance`/`annual` — no hit in any of the four;
  `AnnualReportRequirement` (`training.ts:2586-2593`) is unchanged
  (`compliance_pct: number`, not widened to `number | null` — consistent
  with W29-4's fix being a frontend `members_total === 0` check rather than
  a backend/type change). No new finding.
- `backend/app/api/v1/endpoints/compliance_config.py`,
  `compliance_officer.py`, `backend/app/models/compliance_config.py`,
  `backend/app/schemas/compliance_config.py` — no commit in this feature's
  per-file `git log` since pass 5 other than the shallow-clone boundary
  commit (`a13cd0cc4`, which reflects the fetch depth, not a real change —
  its diff is the entire repository as "added", the same artifact pass 5
  itself worked around). Re-enumerated both route files from scratch rather
  than re-reading prior prose: 12 + 8 = 20/20 routes, every one gated by
  `Depends(require_permission(...))`, identical permission strings to every
  prior pass. No migration touches a compliance table since pass 5
  (`git log` on every matching `alembic/versions/*.py` file returns only the
  same shallow-boundary commit).

**Standing findings re-verified by direct code read, not re-cited from prior
prose:**

- **CMP4-4 — ✅ now FIXED (by W29-4, outside this rotation).** Pass 4 flagged
  the backend's `0.0` fallback for a zero-denominator requirement rendering
  as a failing red percentage on the dashboard, and deliberately left the
  frontend display decision unmade. W29-4 made it:
  `ComplianceOfficerDashboard.tsx:436` now reads `req.members_total === 0 ?
<span>Not applicable</span> : <span className={...}>{req.compliance_pct}%</span>`.
  The backend's `0.0` (`compliance_officer_service.py:1038`) is unchanged —
  this is the same "screen decides how to read a value the backend already
  sends" shape as the rest of this rotation's own fixes, not a backend
  change, and matches the in-repo precedent (`complianceMatrixModel.ts`'s
  `rollUpRequirements`) pass 4's own write-up already pointed to.
- **CMP4-2 — OPEN, unchanged.** `requirement_applies_to_member`
  (`training_compliance.py:700-731`) still has no `required_positions`
  branch — confirmed by reading the function in full, reproduced above.
- **CMP4-3 — OPEN, unchanged.** `generate_annual_report` still never
  resolves a member's `ComplianceProfile` — `grep -n "profile\|Profile"
compliance_officer_service.py` still returns nothing in either loop.
- **CMP4-5 — OPEN, unchanged.** `requirement_applies_to_member`'s `role_ids`
  parameter is still compared against `req.required_roles` as position ids,
  while every write path still stores rank slugs there; no sibling feature's
  pass since (TR-17 pass 4, TRX-18 pass 6, SKT-19 pass 6) has touched this.
- **CMP2-1 — OPEN by design, unchanged.** `notify_non_compliant_members`/
  `notify_days_before_deadline` are still only in `schemas/compliance_config.py`
  and `models/compliance_config.py` — a repository-wide
  `grep -rn "notify_days_before_deadline\|notify_non_compliant_members"
backend/app` still hits only those two files. The "Not in effect yet"
  notice is still present in `ComplianceRequirementsConfigPage.tsx`.
- **CS-8 (attestation dual control) — unchanged.** `ComplianceAttestationService.create_attestation`
  (`compliance_officer_service.py:369-443`) still has no update/delete route
  — confirmed against the fresh 8-route enumeration above (`POST
/attestations`, `GET /attestations`, nothing else) — so a created
  attestation is immutable except through the audit log it's written as.
- **CS-9 (monthly-report windowing) — unchanged.** Not re-derived from
  prose; `report_type` is still constrained to the known set and
  `_email_report` (read in full above for the email-redesign change) still
  windows and escapes the same fields.

**0 fixed by this pass** (CMP4-4 was fixed by W29, outside this rotation —
re-verified and recorded above, not re-claimed as this pass's own fix).
**0 new findings.** Four standing flags (CMP4-2, CMP4-3, CMP4-5, CMP2-1)
re-confirmed open and unchanged; CS-8/CS-9 re-confirmed open-by-design.

## Completion gate (pass 6)

| Check                                                | Result                                       |
| ---------------------------------------------------- | -------------------------------------------- |
| `flake8` on the 7 in-scope backend files             | ✅ 0 violations                              |
| `black --check` on the 7 in-scope backend files      | ✅ 7 files unchanged                         |
| `isort --check-only` on the 7 in-scope backend files | ✅ clean                                     |
| `python3 scripts/validate_migrations.py --strict`    | ✅ 498 revisions, single head `8464e9962f76` |
| `pytest tests/ -q -k "compliance"`                   | ✅ 429 passed, 1 pre-existing skip           |
| 6 targeted compliance-officer/report test files      | ✅ 138 passed (identical count to pass 4)    |
| `cd frontend && npm run typecheck`                   | ✅ 0 errors                                  |
| `cd frontend && npm run lint`                        | ✅ 0 errors, 0 warnings                      |

No backend or frontend source file was modified by this pass itself — this is
a documentation-only re-verification pass, matching this rotation's "match
the verification to the change" guidance.

## Pass 5 (2026-09-15)

**Scope check.** Diffed the current tree against `36c160f4c` (pass 4's merge
commit, PR #2476) across all seven files this feature declares in scope —
`compliance_config.py`/`compliance_officer.py` (endpoints),
`compliance_config_service.py`/`compliance_officer_service.py` (services),
`models/compliance_config.py`, `schemas/compliance_config.py`, and the shared
`training_compliance.py` helper. `git diff --stat` and `git log` both return
no output for all seven — **byte-identical to pass 4's merge, zero commits
since.** Also checked the two frontend files pass 4 touched
(`ComplianceRequirementsConfigPage.tsx`, `ComplianceOfficerDashboard.tsx`) and
`frontend/src/types/training.ts` (the `AnnualReportRequirement` type CMP4-4
named) — all three also byte-identical since pass 4's merge. This is a
zero-delta pass, the same shape as pass 3.

**Re-verification, by direct code read rather than by trusting the diff
alone** (per this pass's instructions to re-check, not just re-diff):

- **CMP4-1 (member/requirement applicability filtering) and its role_ids
  correction — confirmed intact.** Read `generate_annual_report` in full
  (`compliance_officer_service.py:802-1133`). Both loops still filter through
  `requirement_applies_to_member`; the member query still eager-loads
  `User.roles` via `selectinload` and both call sites still pass
  `[str(r.id) for r in member.roles]`. `TestGenerateAnnualReportRoleScopedRequirements`
  and `tests/test_annual_report_membership_scoped_requirements.py` both still
  pass (see completion gate below).
- **Org-scoping (#14a/b/c) — re-checked by fresh reading, not by re-running
  pass 1-4's own inventory.** Every by-id read/update/delete in both service
  files (`get_config`, `create_or_update_config`, `update_profile`,
  `delete_profile`, `get_report`, `delete_report`, `email_existing_report`)
  filters on `organization_id` directly or joins through
  `ComplianceConfig.organization_id`. Every list/aggregate query
  (`ISOReadinessService`, `ContributedHoursService`,
  `RecordCompletenessService`, and all of `AnnualComplianceReportService`'s
  `_get_*_summary` helpers) filters `organization_id` on its own model, or —
  for the one join without its own explicit filter,
  `ContributedHoursService`'s admin-hours-by-category query
  (`AdminHoursEntry` joined to `AdminHoursCategory`) — the join key is
  `AdminHoursEntry.category_id`, and `AdminHoursEntry` itself is already
  filtered to the caller's org, so the join cannot cross tenants. FK
  validation on profile writes (`_validate_profile_fks`, 14c) still checks
  `required_requirement_ids`/`optional_requirement_ids` against
  `TrainingRequirement`, `role_ids` against `Position`, and
  `admin_hours_requirements[].category_id` against `AdminHoursCategory`, all
  org-scoped. No endpoint in either router takes a target member/user id —
  every result is scoped to `current_user.organization_id`, confirmed again
  by a fresh read of both endpoint files (20/20 routes, unchanged from pass
  1-4).
- **JSON columns (#12) — re-checked, not just assumed from "no diff."**
  `ComplianceConfig.report_email_recipients`/`notify_days_before_deadline`
  and `ComplianceProfile.membership_types`/`role_ids`/
  `required_requirement_ids`/`optional_requirement_ids`/
  `admin_hours_requirements` are all whole-value replacements via
  `apply_updates`/constructor kwargs — no call site reads one of these
  columns, shallow-copies it, mutates a nested key, and reassigns. Pitfall
  #12 does not apply to this feature's JSON columns; re-confirmed by reading
  every write site in `compliance_config_service.py`, not by pattern-matching
  for `dict(`.
- **Re-derivation (#29) — CMP4-2/CMP4-3/CMP4-5 (the three standing flags)
  re-checked against the shared helper they name, not just against last
  pass's prose.** `requirement_applies_to_member` in `training_compliance.py`
  is unchanged (byte-identical file) and still has no `required_positions`
  branch (CMP4-2) and still compares `required_roles` against role/position
  ids rather than `user.rank` (CMP4-5); `generate_annual_report` still never
  calls `_find_matching_profile` (CMP4-3, confirmed again by `grep -n profile
compliance_officer_service.py` returning nothing). Also checked whether a
  sibling feature's own pass 5 (Feature 17/Training core, Feature 18/Training
  extended) closed any of these cross-feature gaps since pass 4 — it has not:
  `training_compliance.py`'s last commit is still `569348ef2` (TR-17 pass 4,
  the same commit pass 4 of this feature already read), and no later commit
  touches it. All three remain open exactly as pass 4 left them; nothing new
  to add or widen in `docs/KNOWN_LIMITATIONS.md`.
- **Route registries (#30a) — not applicable.** Both files under this
  feature's scope are backend API routers (`/api/v1/...`), not frontend
  pages; #30a's three registries (`APPLICATION_PAGES.md`,
  `testingRegistry.ts`, `e2e/mobile-route-inventory.ts`) govern frontend
  routes only. Confirmed no new frontend route was added for this feature
  since pass 4 (the two compliance-facing pages are unchanged, per the scope
  check above).
- **CS-8/CS-9/CMP2-1 (standing, non-CMP4 flags) — re-verified still open,
  unchanged**, same conclusion as pass 4: the attestation dual-control
  pattern (audit-log-backed, no update/delete path) is intact in
  `ComplianceAttestationService`; report-generation windowing (`report_type`
  constrained to the known set, `html.escape()` on org name/type/period) is
  intact in `ComplianceReportService`; the "Not yet active" notice for
  `notify_non_compliant_members`/`notify_days_before_deadline` — this pass
  confirmed the frontend file carrying it
  (`ComplianceRequirementsConfigPage.tsx`) is byte-identical to pass 4, so the
  notice is still present.

**No new findings this pass.** Nothing to fix, nothing new to flag —
0 fixes, 0 flagged, matching pass 3's shape.

## Completion gate (pass 5)

| Check                                                | Result                                |
| ---------------------------------------------------- | ------------------------------------- |
| `flake8` on the 7 in-scope backend files             | ✅ 0 violations                       |
| `black --check` on the 7 in-scope backend files      | ✅ 7 files unchanged                  |
| `isort --check-only` on the 7 in-scope backend files | ✅ clean                              |
| `pytest tests/ -q` (full backend suite)              | ✅ 12578 passed, 21 skipped, 0 failed |

No frontend files were modified this pass (zero in-scope delta), so no
frontend suite run was needed — matching this repo's "match the verification
to the change" guidance for a documentation-and-re-verification-only pass.

## Pass 4 (2026-09-11)

**Scope check.** Diffed the current tree against `062464a` (pass 3's merge
commit, PR #2245) across all seven files pass 1-3 declared in scope. The six
backend files (`compliance_config.py`, `compliance_officer.py`,
`compliance_config_service.py`, `compliance_officer_service.py`, the model,
the schema) are **byte-identical** to pass 3's merge — `git diff --stat` on
all six returns no output. Two files did change:

- `training_compliance.py` (+266/-52) — a substantial rewrite, but entirely
  **Feature 17 (Training core)'s own pass 4** (PR #2455, merge commit
  `569348ef2`, findings doc `docs/security-review/TR-17-training-core.md`),
  not this rotation's. It extracts a shared `requirement_applies_to_member`
  helper (`applies_to_all` / `required_membership_types` / `required_roles`,
  matching `TrainingService.get_applicable_requirements`'s precedence) and
  applies it to `compute_org_compliance_pct`, plus fixes a real bug in
  `_find_matching_profile` — the compliance-profile matcher this feature owns
  — where `role_ids` matching read a nonexistent `Position.role_id` (Position
  has no such column) instead of `Position.id`, so **every** compliance
  profile carrying `role_ids` silently matched no one. Re-verified both fixes
  are intact and correct by direct code read; not re-flagged as new since
  they're TR-17's fixes, not this pass's, and TR-17-training-core.md already
  documents them. Confirmed this pass's own test run (`-k compliance`, 381
  passed) exercises the now-fixed `_find_matching_profile` path without
  regression.
- `ComplianceRequirementsConfigPage.tsx` (+11/-7) — cosmetic only: an
  unrelated `Breadcrumbs` rollout and a `green-600`→`green-700` contrast bump
  on the "Generate Report" button (a one-off inline class, not the shared
  `btn-success` utility CLAUDE.md's contrast note governs). No security or
  correctness content.

**New finding this pass** — see CMP4-1 below: `training_compliance.py`'s
`requirement_applies_to_member` extraction states in its own docstring that it
replaced four independent, incomplete reimplementations of the same
applicability check. A fifth reimplementation, in this feature's own
`compliance_officer_service.py`, was not one of the four TR-17 found or fixed.

**Re-verified still open, unchanged:** CS-8 (attestation dual-control), CS-9
(monthly windowing), CMP2-1 (notify settings stored/unread, "Not yet active"
notice still present) — all in files confirmed byte-identical to pass 3, so
nothing to re-derive beyond confirming that.

**Route inventory re-enumerated** (fresh `grep` over both endpoint files, not
a re-read of prior prose): `compliance_config.py` — 12 routes, all
`Depends(require_permission(...))`; `compliance_officer.py` — 8 routes, all
`Depends(require_permission(...))`. 20/20, unchanged from pass 1-3. No route
relies on bare `get_current_user`. `get_contributed_hours`'s three-permission
OR (`training.manage`/`reports.view`/`compliance.view`) is unchanged and
remains the pass-1 design observation, not re-flagged. List endpoints
(`GET /reports`, `GET /attestations`) are still bounded (`limit: ge=1, le=100`).
CSV export (`export_annual_report`) still routes through `SafeCsvWriter`
(Pitfall #15); report email still `html.escape()`s org name/type/period
(CS-6). Org-scoping unchanged (byte-identical files) — every by-id
read/update/delete still resolves through `current_user.organization_id`
directly or via an org-scoped parent join; no compliance-officer endpoint
takes a target member id.

### CMP4-1 — MED — `generate_annual_report` graded every member against every requirement, ignoring `applies_to_all`/`required_membership_types`/`required_roles` — ✅ FIXED

**What:** `AnnualComplianceReportService.generate_annual_report`
(`compliance_officer_service.py`) has two loops that each independently
reimplement "which requirements count for this member" without the
applicability check `requirement_applies_to_member` exists to centralize
(see that helper's own docstring, added this cycle by TR-17 pass 4, which
names four other call sites it replaced — this file's annual report was a
fifth, uncaught reimplementation):

- The per-member loop built `req_total = len(requirements)` from **every**
  active org requirement, regardless of whether that requirement's
  `applies_to_all`/`required_membership_types`/`required_roles` actually
  named the member being graded.
- The "Requirement Analysis" loop computed each requirement's
  `members_compliant / members_total` against `total_members` — the org's
  entire active roster — rather than the subset of members the requirement
  applies to.

**Where:** `app/services/compliance_officer_service.py:882-919` (member loop,
was `:882-905`), `:983-1030` (requirement-analysis loop, was `:965-1000`).

**Failure scenario:** an "Officer Continuing Education" requirement is scoped
to `required_membership_types: ["officer"]`. A regular ("active") member is
graded against it anyway — `evaluate_member_requirement` almost always
returns `not_started` for a requirement the member was never asked to
satisfy — so that member's own compliance percentage, and the org-wide
percentage this annual report (and its ISO/grant-facing export) is built to
state authoritatively, are both understated by a requirement that was never
theirs to begin with. Separately, that same requirement's row in the
"Requirement Analysis" section reports `members_compliant / total_members`
(every active member, officer or not) instead of `members_compliant /
<members actually scoped to it>`, diluting the percentage for any
membership- or role-scoped requirement with every member outside its scope.
Both numbers reach a compliance officer's annual report, its CSV export, and
its emailed executive summary.

**Fix:** both loops now filter through the same
`requirement_applies_to_member` helper `training_compliance.py` already
exports. The per-member loop's `req_total`/`met_count` are now computed only
over requirements applicable to that member; the requirement-analysis loop's
`members_total`/`members_compliant` are computed only over members the
requirement applies to. The zero-denominator fallback for a requirement that
(rare edge case) currently applies to no active member is left at the
pre-existing `0.0`, unchanged — redefining that as "not applicable" is a
product-level display decision beyond this fix's scope.

**Correction, same review round (Codex, PR #2476):** the fix as first pushed
omitted the helper's third `role_ids` argument, reasoning (wrongly) that no
requirement in this codebase is `required_roles`-only with no
`required_membership_types` fallback. `requirement_applies_to_member` returns
`False` outright when `required_roles` is set but `role_ids` is falsy (see its
body: `if req.required_roles and role_ids:`) — so a `required_roles`-only
requirement (reachable: the requirement-config UI lets an admin name roles
without also naming membership types) matched **nobody**, member loop or
requirement-analysis loop alike. That is the same failure shape as CMP4-1
itself, just for the role branch instead of the membership-type branch: a
role-scoped requirement silently dropped out of every member's denominator
(inflating their `compliance_pct`) while its own "Requirement Analysis" row
showed zero applicable members — including for a member who actually held the
role. Fixed by eager-loading `User.roles` (`selectinload`, a synonym for
`positions`) on the member query and passing each member's role ids
(`[str(r.id) for r in member.roles]`) into both `requirement_applies_to_member`
calls, matching the pattern already used at `training.py:1507` (`GET
/compliance-summary/{user_id}`, the one other call site that resolves a
single member's role ids the same way). Guard tests:
`TestGenerateAnnualReportRoleScopedRequirements` (new, 3 tests) in the same
file, covering a role-holder being graded, a non-holder being excluded, and
the requirement-analysis denominator counting only role holders.

Guard test: `tests/test_annual_report_membership_scoped_requirements.py` (new)
— a member outside a requirement's scope is graded against nothing
(`requirements_total == 0`, `compliant`, pre-fix would have shown `0%`/
`non_compliant`); the same setup with a member actually inside scope is still
graded and still fails it (so the first assertion can't pass by excluding
every requirement unconditionally); and the requirement-analysis row's
`members_total` counts only the in-scope member, not every active member in
the org.

### CMP4-2 — MED — OPEN — `required_positions` is a third, unhandled applicability dimension

**What:** `TrainingRequirement` has three independent applicability columns —
`applies_to_all`, `required_membership_types`, `required_roles` — plus a
fourth, `required_positions` (`app/models/training.py:566-568`, "positions:
probationary, driver_candidate, officer, aic, etc."), a JSON array of
**position slugs** the training-program requirements API
(`training_program_service.py:599-601`) already lets an admin populate on its
own — a third, distinct representation from both `required_roles` (which is
itself stored as **rank slugs**, matched against `user.rank`; see CMP4-5
below — not position ids, correcting this section's own earlier draft) and
`User.positions`/`roles` (position UUIDs). `requirement_applies_to_member`
has no `required_positions` branch at all — it was never one of the three
dimensions its docstring names — so a requirement scoped only through
`required_positions` (`applies_to_all=False`, no `required_membership_types`,
no `required_roles`) matches **nobody**, in every caller of this shared
helper, not just this one: `get_compliance_matrix`, `compute_org_compliance_pct`,
`get_member_period_status`, `get_compliance_summary`, and now this pass's two
`generate_annual_report` loops.

**Not this pass's to fix.** `requirement_applies_to_member` lives in
`training_compliance.py`, shared infrastructure Feature 17 (Training core)
extracted; this pass's own two call sites are consistent with — and no worse
than — its four pre-existing siblings, all of which share this same gap.
Confirmed by direct code read: `scheduling_service.py:7342-7345` is the one
place `required_positions` currently _is_ matched against a member (comparing
`req.required_positions` against that member's own position **slugs**, for
shift-eligibility, an unrelated purpose) — that comparison shape is the
template a fix should follow, but writing it correctly, and re-verifying it
across all five now-shared call sites, is a cross-feature change beyond a
single pass's scope. Flagged rather than guessed at, per this rotation's own
rule against a wrong fix in an ambiguous area.

**Where:** `app/services/training_compliance.py:699-730`
(`requirement_applies_to_member`, needs a fourth branch); every caller listed
above inherits the gap unchanged.

### CMP4-3 — MED — ✅ FIXED 2026-10-05 — `generate_annual_report` never considers compliance profiles (pre-existing, not this pass's regression)

_Fixed by owner decision; see "Owner decisions applied (2026-10-05)" at the top of this file. The text below is the original finding._

**What:** `AnnualComplianceReportService.generate_annual_report` has never
looked up `ComplianceProfile` rows or called `_find_matching_profile` —
confirmed by `grep` for `profile`/`ComplianceProfile` in
`compliance_officer_service.py`: no matches, before or after this pass's
fix. `compute_org_compliance_pct` (`training_compliance.py:935-959`), by
contrast, resolves each member's matching profile first and — when the
profile sets `required_requirement_ids` — grades that member against only
those named requirements, plus applies any `compliant_threshold_override`/
`at_risk_threshold_override`. An org using compliance profiles (e.g. a
"recruit" profile requiring only CPR out of the org's full requirement set)
gets a different, disagreeing percentage from the annual report than from
the compliance dashboard or matrix for the exact same members — the
cross-surface disagreement CLAUDE.md's "A screen reports what the backend
decided" pitfall exists to name. Both this pass's new filters (the per-member
loop and the requirement-analysis loop) inherit the gap identically, since
neither derives its working requirement set through
`_find_matching_profile` first.

**Pre-existing, not introduced by CMP4-1/CMP4-1's role_ids follow-up.** This
gap predates every pass of this feature — `generate_annual_report` never had
profile awareness even before any applicability filtering existed. This
pass's fix is narrower in scope (making the report agree with
`requirement_applies_to_member`'s intrinsic scoping) and does not claim to
close this separate, larger gap, which requires deriving each member's
requirement set through `_find_matching_profile` and its override before
applying `requirement_applies_to_member` — a genuine second filtering pass,
not a one-line addition, and one that changes the report's numbers for every
org currently using profiles. Flagged for a dedicated fix rather than folded
into this pass.

**Where:** `app/services/compliance_officer_service.py:882-919` (member
loop), `:983-1030` (requirement-analysis loop); the profile-aware reference
implementation is `app/services/training_compliance.py:831` (function start)
`:935-959` (the profile-resolution block)
(`compute_org_compliance_pct`).

### CMP4-4 — LOW — OPEN — a requirement with zero currently-applicable members renders as a red 0% instead of "not applicable"

**What:** `ComplianceOfficerDashboard.tsx:433-438` colors a `requirement_analysis`
row's `compliance_pct` red below 50%, including the `0.0` this pass's fix
now emits whenever an active, scoped requirement currently applies to zero
active members (e.g. an "officers only" requirement in an org with no
current officers) — a real, if uncommon, state this pass's applicability
filter newly makes reachable (before the filter, `members_total` was always
the org's whole roster, never zero, unless the org had no active members at
all). The row reads as a failed cohort rather than as "nobody to grade."

**Deliberately flagged, not fixed, this pass** — this is the same
"rare edge case" the fix's own write-up above already named and deferred:
representing "not applicable" distinctly from "0% compliant" needs a
frontend decision (a nullable `compliance_pct` type change in
`frontend/src/types/training.ts`'s `AnnualReportRequirement`, plus a
`null`-safe muted rendering to replace the hard-coded red/yellow/green
thresholds) that a backend-only security-review pass shouldn't make
unilaterally. That said, this is not uncharted territory: per
`docs/KNOWN_LIMITATIONS.md`'s TR4-4 entry, this codebase's own
`complianceMatrixModel.ts` already draws exactly this distinction —
`rollUpRequirements`'s per-_requirement_ percentage returns `null` ("not
applicable") for an empty cohort, while `evaluateMember`'s per-_member_
percentage uses the "0 total is 100%" convention — so a future fix here has
a working, in-repo precedent to follow rather than a novel design. The two
levels (member vs. requirement) are not symmetric for exactly that reason:
`member_compliance` rows keep `"compliant"`/`100%` on purpose (see the
"Considered, not changed" note below), while `requirement_analysis` rows are
the level this codebase already treats as needing "not applicable" instead.

**Where:** `app/services/compliance_officer_service.py:1038` (the
`compliance_pct` computation), `frontend/src/pages/ComplianceOfficerDashboard.tsx:433-438`
(the rendering), `frontend/src/types/training.ts:2585` (`AnnualReportRequirement.compliance_pct: number`,
would need to widen to `number | null`).

### CMP4-5 — MED — ✅ FIXED 2026-10-05 — `required_roles` is stored as rank **slugs** everywhere it's written, but matched as position **UUIDs** everywhere the role_ids fix (and its canonical precedent) compares it

_Fixed by owner decision; see "Owner decisions applied (2026-10-05)" at the top of this file. The text below is the original finding._

**What:** a fourth Codex round on this same PR caught that CMP4-1's own
role_ids follow-up — passing `[str(r.id) for r in member.roles]` (position
UUIDs) into `requirement_applies_to_member`'s `role_ids` parameter — cannot
match a real `required_roles` value, because every place that _writes_
`required_roles` stores **rank slugs**, not position ids:

- The model's own column comment: `required_roles = Column(JSON)  # List of
role slugs this applies to (if not all)` (`app/models/training.py:565`).
- The training-program requirements schema, explicitly: `required_courses /
required_skills / required_roles are stored as JSON arrays of scalar
id/slug strings ... required_roles holds role slugs, not UUIDs — a UUID
type here would fail to serialize a slug-based value`
  (`app/schemas/training_program.py:49-54`).
- The one place that already _reads_ `required_roles` correctly for its own
  purpose, `scheduling_service.py:7336-7339`, matches it against
  `user.rank` (a plain string column, `app/models/user.py:312`, e.g.
  `"fire_chief"`, `"captain"`, `"firefighter"`) — not against `User.positions`/
  `roles` (the UUID-keyed org-chart Position relationship) at all.

**This is not specific to CMP4-1's fix or this pass.** `requirement_applies_to_member`'s
own docstring says it matches `TrainingService.get_applicable_requirements`
(the canonical, member-facing `/my-training` path) "exactly" — and it does:
`get_applicable_requirements` (`training_service.py:1446`,
`user_role_ids = [str(role.id) for role in user.roles]`) and the one other
real call site passing real ids, `training.py:1507`
(`GET /compliance-summary/{user_id}`), both compare `required_roles` against
position UUIDs the identical, wrong way. Since `required_roles` is only ever
_written_ as slugs (confirmed above — there is no creation path that writes
position ids into it), this means a `required_roles`-only requirement has
apparently never correctly applied to anyone through **any** of these six
call sites (`/my-training` itself, `get_compliance_matrix`,
`compute_org_compliance_pct`, `get_member_period_status`,
`get_compliance_summary`, and now this pass's `generate_annual_report`) —
only `scheduling_service.py`'s unrelated shift-eligibility check has ever
compared it correctly. My CMP4-1 role_ids follow-up is internally
consistent with the (apparently long-mistaken) canonical precedent it cites,
and its own guard tests (`TestGenerateAnnualReportRoleScopedRequirements`)
pass — but only because they construct a `required_roles` value
(`[position.id]`) that no real admin action in this codebase would ever
produce. The tests correctly pin `requirement_applies_to_member`'s current
contract; they do not prove `required_roles`-only targeting works
end-to-end against real data, and should not be read as doing so.

**Not fixed here.** Determining the _correct_ fix — whether the canonical
definition should switch to matching `user.rank` against `required_roles`
(aligning with the model/schema's own stated intent and
`scheduling_service.py`'s working implementation), or whether `required_roles`
itself should be migrated to store position ids consistently with how
`get_applicable_requirements` already reads it — is a decision that changes
behavior at the member-facing `/my-training` endpoint and every one of the
five other callers, all outside this feature's declared scope
(`compliance_config.py`/`compliance_officer.py`). Guessing wrong here is
worse than leaving it flagged: CLAUDE.md's own guidance is to prefer an
accurate finding over a wrong fix in an ambiguous area, and this is that
area.

**Where:** `app/models/training.py:565` (column comment),
`app/schemas/training_program.py:49-54` (schema comment),
`app/services/training_service.py:1446` (`get_applicable_requirements`),
`app/api/v1/endpoints/training.py:1507` (`GET /compliance-summary/{user_id}`),
`app/services/training_compliance.py:699-730` (`requirement_applies_to_member`),
`app/services/scheduling_service.py:7336-7339` (the one caller that already
matches it correctly, against `user.rank`),
`app/services/compliance_officer_service.py:882-919,983-1030` (this pass's
own two call sites, no worse than their five siblings).

### Considered, not changed — a member with zero applicable requirements reads `compliant`/`100%`, matching the rest of the app on purpose

Codex additionally suggested excluding a member with `requirements_total == 0`
from `fully_compliant`/`overall_compliance_pct`, since counting them
"compliant" can inflate the org-wide percentage (e.g. every regular member in
an org whose only requirement is officers-only). **This is not a new question
this pass discovered** — it is already tracked as
`docs/KNOWN_LIMITATIONS.md` → "Training — A Member With No Applicable
Requirements Counts As 'Compliant'" (TR-17 pass 4, TR4-4, 2026-09-10, one day
before this pass): `training_compliance.py`'s `classify_standing`
(`:751-752`, `if total_count <= 0: return "compliant", 100.0`) and
`_evaluate_member_compliance` (`:782-783`, `if not member_reqs: return
"compliant", 100.0`) are the canonical definitions `compute_org_compliance_pct`
and `get_compliance_matrix` already use for this exact situation, org-wide,
today, and that entry already concludes changing it is "a product decision
spanning every caller of `classify_standing`," not a drive-by fix.
`generate_annual_report`'s per-member loop (this pass's own CMP4-1 fix)
intentionally mirrors that same convention — its own write-up above says so
("matching `compute_org_compliance_pct`'s own call") — so changing only the
annual report here would **create** a fourth caller disagreeing with the
other three, the exact cross-surface split TR4-4 and CMP4-3 above both warn
against, rather than resolve anything. Added a cross-reference from TR4-4 to
this pass, below, rather than a duplicate entry.

## Completion gate (pass 4)

| Check                                                                                                                                                                                                                                                               | Result                                                                                                                                                        |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                                                                                                                                                                                                                                       | ✅ 0 violations                                                                                                                                               |
| `black --check app/ tests/ alembic/`                                                                                                                                                                                                                                | ✅ 1579 files unchanged                                                                                                                                       |
| `isort --check-only app/ tests/ alembic/`                                                                                                                                                                                                                           | ✅ clean (`isort==9.0.1`, CI's pin, already installed)                                                                                                        |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                                                                                                                   | ✅ 443 revisions, single head `0533644945cd`                                                                                                                  |
| `pytest tests/ -q -k "compliance"`                                                                                                                                                                                                                                  | ✅ 381 passed, 1 skipped (pre-existing optional-dependency skip; the guard-test file's name doesn't match this keyword — see the 138-test targeted run below) |
| `pytest tests/test_iso_readiness_framing.py tests/test_iso_readiness_user_scoping.py tests/test_compliance_config_service.py tests/test_compliance_officer.py tests/test_compliance_report_period.py tests/test_annual_report_membership_scoped_requirements.py -q` | ✅ 138 passed (every test file touching `compliance_officer_service.py` or `generate_annual_report`)                                                          |
| `pytest tests/ -q` (full backend suite, re-run after the role_ids follow-up fix)                                                                                                                                                                                    | ✅ 12361 passed, 21 skipped (pre-existing Docker/no-MySQL/optional skips)                                                                                     |
| `cd frontend && npm run typecheck`                                                                                                                                                                                                                                  | ✅ 0 errors                                                                                                                                                   |
| `cd frontend && npm run lint`                                                                                                                                                                                                                                       | ✅ 0 errors, 0 warnings                                                                                                                                       |

No frontend file was modified by CMP4-1 through CMP4-5 themselves
(`ComplianceRequirementsConfigPage.tsx`'s only diff since pass 3 is the
unrelated cosmetic change noted above). Two frontend files were touched
later in this same PR, but for CI health, not a compliance finding:
`frontend/src/pages/scheduling/board/PhoneMonth.tsx` (a one-line
`opacity-45` → `opacity-65` port from open PR #2477, fixing a pre-existing,
date-sensitive WCAG AA contrast failure already red on `main` before this
PR branched — unrelated to the Compliance feature; `main` itself gained the
identical fix via #2477 shortly after, merged into this branch as a
same-content conflict) and `frontend/src/e2e/mobile-accessibility.spec.ts`
(recording the resulting AAA-only contrast node in `AAA_CONTRAST_BUDGET`).

That budget went through two more corrections, both from Codex review, and
both worth recording since they reverse each other: first widened from a
single day's measured count of 1 to the mathematical maximum of 6, since
`/scheduling` defaults to the week view and the count of dimmed prior days
is calendar-dependent (0 Sunday, up to 6 Saturday) — then Codex correctly
pointed out that a wide budget defeats the ratchet on every day but the
worst one (a Sunday run has 0 real findings and 6 slots of unused headroom
for an unrelated regression to hide in). Fixed properly: the test now
freezes `/scheduling`'s render to a fixed Monday via
`page.clock.setFixedTime()` (reset to a fresh real timestamp right after
this route's own iteration, so no other route inherits the frozen date —
Playwright's Clock API has no explicit "uninstall"), making exactly one
dimmed prior day (Sunday) deterministic on every run. The budget is back to
1, this time reproducible rather than a single day's measurement — see the
`/scheduling` entry's own comment in that file for the full reasoning.

Both frontend files are validated by the `Frontend E2E (Playwright)` CI job
directly, not by a local run of the ~20-minute suite in this review
session; the completion gate row below reflects what was actually run
locally (typecheck, lint) versus what CI validates.

**One environment wrinkle, not a code finding:** this worktree initially had no
`node_modules` of its own (only the base checkout's, five directories up), and
under that state `npm run lint` reported 1,382 phantom
`@typescript-eslint/no-unsafe-*` warnings across dozens of unrelated files —
typescript-eslint's type-aware project service failing to resolve Node
built-in types for every `*.test.ts(x)` file that imports `fs`/`path`/etc.
`npm run typecheck` was unaffected (Node's own runtime module resolution
walks up to the ancestor `node_modules` correctly; the TS "Project" build for
ESLint's parser evidently did not). Running `npm ci` at the repo root
(materializing `frontend/node_modules` and the root `node_modules` directly in
this worktree, matching the committed lockfile exactly — no lockfile changes,
confirmed via `git status`) resolved it completely: `npm run lint` came back
clean. Recorded here rather than as a finding because it is a property of this
review session's worktree layout, not of the reviewed code.

Diff-scoped against pass 2's merge commit (`4931fbb54cb85fa30f0108cbe16f659ed47a6155`,
PR #2059) rather than re-reading the whole surface. All four declared backend
files (`compliance_config.py`, `compliance_officer.py`,
`compliance_config_service.py`, `compliance_officer_service.py`) and all three
declared frontend files (`ComplianceOfficerDashboard.tsx`, the
compliance-related exports of `trainingServices.ts`, and their test files) are
**byte-identical** to pass 2's merge. `training_compliance.py` (CMP2-3's own
fix site) is also unchanged.

**One file did change: `ComplianceRequirementsConfigPage.tsx` (+19/-3),
already fixed correctly, not by this rotation.** The diff adds an explicit
"Not yet active" notice under the Grace Period (days) field
(`grace_period_days`), plus a matching backend guard test
(`backend/tests/test_compliance_grace_period_is_unwired.py`, new). This is the
exact CLAUDE.md Pitfall #19 shape CMP2-1 already flagged for the two
notification settings on the same page — `grace_period_days` is stored
(`compliance_configs.grace_period_days`) and read by nothing in the backend,
unlike its sibling fields on the same screen. The fix was made outside this
rotation (git blame: not part of any `security-review-compliance*` branch) and
does exactly what Pitfall #19 prescribes: labels the field as not yet in
effect rather than silently shipping a dead setting, with a guard test that
fails in either direction (a reader appearing, or the notice being removed
while the gap remains). Re-verified both halves hold: `grep`/AST-walked
`grace_period_days` outside `schemas/`/`models/` — zero reader sites; the
notice text is present in the component. No finding — this is a correctly
applied instance of an already-established pattern, not a new gap.

**Re-verified, all still hold, no code change needed:**

- CMP-1 through CMP-7 (pass 1) — `apply_updates`/`exclude_unset` on both
  update endpoints (`compliance_config.py:69,162`), still routed correctly.
- CMP2-2/CMP2-3/CMP2-4/CMP2-2-A/CMP2-B (pass 2) — the frontend clear-to-null
  fix, the `required_requirement_ids is not None` / threshold-override fix in
  `compute_org_compliance_pct` (`training_compliance.py:752,764-767`, exact
  code shown above still present), the `loadConfig` null-fallback fix, and the
  behavioral (not source-scanning) guard test are all unchanged.
- CMP2-1 (notification settings unwired) — still open by design, still
  correctly labeled "Not yet active" in the UI. No reader has appeared;
  re-confirmed via the same `grep -rn "notify_days_before_deadline\|notify_non_compliant_members" backend/app`
  sweep pass 2 used — hits only in `schemas/`/`models/`, same as before.
- CS-8 (attestation dual-control) / CS-9 (monthly-report windowing) — still
  open by design; the file is unchanged so there is nothing new to
  re-verify beyond confirming that.
- Route inventory — `compliance_config.py` (12 routes) +
  `compliance_officer.py` (8 routes) = 20/20, unchanged from pass 1/2's
  count; all still gated by `require_permission(...)`.
- `scheduled_tasks.py`'s only compliance touch-point
  (`ComplianceReportService` for `auto_report_frequency`/
  `report_email_recipients`) is unchanged — the file grew substantially this
  cycle but entirely in unrelated scheduled-task logic (feature 31's scope,
  not this feature's).

**No new findings, no code changes this pass.**

## Pass 1 (2026-08-26)

**Backend:** `app/api/v1/endpoints/compliance_officer.py` (283 L),
`app/api/v1/endpoints/compliance_config.py` (288 L),
`app/services/compliance_officer_service.py` (1,290 L),
`app/services/compliance_config_service.py` (538 L),
`app/services/training_compliance.py` (771 L),
`app/models/compliance_config.py` (337 L), `app/schemas/compliance_config.py` (248 L)
**Frontend:** compliance/officer admin screens; not reviewed this pass — backend
only, per rotation scope
**Migrations:** none touched this iteration

---

## Scope

Read in full via three parallel background agents: (A) `compliance_officer.py`

- `compliance_officer_service.py`, (B) `training_compliance.py`, (C)
  `compliance_config.py` + `compliance_config_service.py` + the model + schema.

This module already carries the deepest prior coverage of any feature in this
rotation so far: `docs/module-audit/compliance-skills.md` (iteration 22, one
of three parallel readers) plus **four** `docs/app-review/compliance-skills.md`
passes (2026-08-06 through 2026-08-09), the last of which did an exhaustive
client-FK re-audit. Both were read in full first. This pass explicitly does
not re-derive CS-1 through CS-7, CS-10, CS-11, or CS2-1 — all confirmed FIXED
and re-verified spot-intact by the background agents — and starts from the
two items those passes left **open by design**, plus whatever grew in the
~140 combined lines added since 2026-08-09 that no prior pass ever saw.

## Verified good ✅ (re-confirmed, not re-derived)

- **CS-1** — non-officer confined to own skills tests (feature 19's territory,
  confirmed still intact, out of scope here).
- **CS-3 / XC-1** — `_validate_profile_fks` still validates every
  client-supplied FK (`required/optional_requirement_ids`, `role_ids`,
  `admin_hours_requirements[].category_id`) in-org before persisting, on both
  `create_profile` (`compliance_config_service.py:132`) and `update_profile`
  (`:158`).
- **CS-6** — `_email_report` still `html.escape()`s org name, report_type, and
  period_label before interpolating into the report email
  (`compliance_config_service.py:371-373`).
- **CS-7** — the threshold-order `model_validator` still rejects
  `at_risk_threshold > compliant_threshold` on both the create and update
  schemas.
- **CS-9 recipient audit** — every email-report send path (`generate_report`,
  `email_existing_report`) still routes through `audit_external_recipients`,
  auditing any non-org-member recipient rather than restricting them.
- **CS-8 skills half** — `assert_different_person` still blocks
  examiner == candidate on `create_test`/`validate_test` (feature 19's
  territory).
- **No cross-tenant IDOR** — every by-id read/update/delete in all three
  files is org-scoped (direct filter or an org-scoped parent join); no
  compliance-officer endpoint accepts a target member id at all — reads are
  org-wide aggregates, not per-member lookups by id.
- **No SQL injection** — no raw/f-string SQL anywhere in the module; the only
  substring matching (`certification_record_matches` in
  `training_compliance.py`) is plain Python `in` on in-memory strings, not a
  LIKE query.
- **`training_compliance.py` is genuinely read-only** — confirmed via a full
  grep for `db.add`/`db.commit`/`setattr` across the file: none present. No
  write-path risk class applies to it at all.

## Findings

### CMP-1 — MED — `create_or_update_config`'s update path silently dropped explicit nulls — ✅ FIXED

**What:** the endpoint called `data.model_dump(exclude_none=True)` before
handing the payload to the service, which then applied it with
`for key, value in data.items(): if hasattr(config, key): setattr(...)`.
`exclude_none=True` strips an explicit JSON `null` from the payload before it
ever reaches the service — so there was no way to clear a nullable
`ComplianceConfig` field (`report_email_recipients`, `report_day_of_month`,
`notify_days_before_deadline`) via `PUT /config` at all; every save either
left the field untouched or overwrote it with another non-null value.
**Where:** `app/api/v1/endpoints/compliance_config.py:66`,
`app/services/compliance_config_service.py:63-66` (was).
**Fix:** endpoint now uses `exclude_unset=True` (omitted key = untouched,
explicit null = clear it, per CLAUDE.md Pitfall #1's update-path rule); the
service's update branch now routes through `apply_updates(config, data)`,
which additionally rejects an explicit null against a NOT NULL column with a
clean `ValueError` instead of a flush-time `IntegrityError`.

### CMP-2 — MED — `update_profile` had the identical bug, on a field with no other way to reset — ✅ FIXED

**What:** same `exclude_none=True` + blind-`setattr`-with-`value is not None`
pattern on `update_profile`. `ComplianceProfile.compliant_threshold_override`
and `at_risk_threshold_override` are documented as _"null = use org
default"_ — a caller who wanted to reset a profile back to the org default
had no way to do it: `PUT /config/profiles/{id}` could never send a value
that actually cleared the override, only another number that replaced it.
**Where:** `app/api/v1/endpoints/compliance_config.py:156`,
`app/services/compliance_config_service.py:159-161` (was).
**Fix:** same two-part fix as CMP-1 (`exclude_unset=True` at the endpoint,
`apply_updates(profile, data, skip={"config_id", "id"})` in the service).
Guard tests confirm `name` (NOT NULL) still rejects a null and
`compliant_threshold_override` (nullable) now actually clears.

### CMP-3 — LOW — first-write race on `ComplianceConfig` surfaced as a raw 500 — ✅ FIXED

**What:** `create_or_update_config`'s insert branch does a plain
read-then-insert with no row lock: `config = await self.get_config(...)` then
`if config is None: self.db.add(ComplianceConfig(...))`. Two concurrent
first-time saves for the same org (`PUT /config` and/or
`POST /config/initialize`, which both route through this method) can both
observe `config is None` and both attempt an insert.
`ComplianceConfig.organization_id` is `unique=True`, so the loser's insert
fails closed — no duplicate row, no data corruption — but the raw
`IntegrityError` was unhandled and surfaced as a generic 500 rather than a
clean 400 (`handle_service_errors` only special-cases `ValueError`).
**Where:** `app/services/compliance_config_service.py:53-61` (was).
**Fix:** wrapped the insert's `flush()` in `try/except IntegrityError`,
rolling back and raising `ValueError("Compliance configuration already
exists for this organization")` — the endpoint's existing `ValueError` → 400
handling covers the rest.

### CMP-4 — MED — `get_incomplete_records` silently invisible past 500 completed records — ✅ FIXED

**What:** fetched only the 500 most-recently-completed `TrainingRecord`s
(`.order_by(completion_date.desc()).limit(500)`), then filtered for missing
fields in Python and stopped once `limit` (default 50, caller-capped at 200)
incomplete ones were found. For any organization with more than 500
completed training records, incomplete records **older** than the 500 most
recent were permanently invisible to this tool — with no signal to the
caller that the scan didn't cover the full dataset. This is a
compliance-officer-facing "what's missing" report; a silent, undocumented
truncation on exactly that tool defeats its purpose for any department with
enough history.
**Where:** `app/services/compliance_officer_service.py:564-610` (was).
**Failure scenario:** a department with 3 years of training records has an
incomplete record from 18 months ago (missing instructor). Every call to
`GET /incomplete-records` scans only the newest 500 rows, which are all
recent and complete — the old gap is never surfaced, and nothing about the
response indicates the scan was partial.
**Fix:** the missing-field predicate (`instructor` empty, `location` **and**
`location_id` both empty, `hours_completed` empty/≤0, `course_name` empty) is
now evaluated in SQL, and `.limit(limit)` applies to the actual incomplete
rows rather than to an arbitrary pre-filter window — every incomplete record
in the org is now reachable (in `completion_date` descending order, capped
only by the caller's own `limit` param), not just those inside a fixed
recent-records scan. Response shape is unchanged.

**Revised after Codex review:** the first version of this fix's SQL location
clause checked only `location IS NULL`, but the Python fallback logic
(`not r.location`) also treats `location=""` as missing — an input the
training schemas allow. A completed record with `location=""` and no
`location_id` was silently excluded from the SQL scan by the initial fix,
the opposite of what the endpoint exists to surface. Corrected to
`location IS NULL OR location = ''` (alongside `location_id IS NULL`),
matching the Python check exactly. Guard test:
`test_empty_string_location_is_included_in_the_sql_predicate` compiles the
statement with literal binds and asserts both branches are present.

### CMP-5 — LOW — `report_type`'s accepted set drifted between schema, model comment, and prior audit docs — ✅ FIXED

**What:** the service's runtime check accepts `"monthly"`, `"annual"`, **and
`"yearly"`** — added after the 2026-08-09 audit (which documented "monthly/
annual only") for a scheduled auto-report task
(`scheduled_tasks.py:4176-4184`) that calls `ComplianceReportService.generate_report`
directly with `report_type="yearly"`, bypassing the Pydantic schema
entirely. But `ComplianceReportGenerate.report_type` (the HTTP-facing schema)
was still a bare `str`, so the real 3-value constraint existed only inside
the service's own `if report_type not in (...)` check — a 422 from the
schema layer never happened, and the `ComplianceReport.report_type` column
comment still said `"monthly or yearly"` (missing `"annual"` entirely, the
value nearly every request-path report actually uses).
**Where:** `app/schemas/compliance_config.py:207-210` (was),
`app/models/compliance_config.py:274` (was).
**Impact:** none functionally — "yearly" and "annual" behave identically
everywhere they're consumed (verified: `generate_report`'s
`period_label`/monthly-annotation branch only special-cases `"monthly"`) —
but the schema no longer documented or enforced the real constraint, and the
model comment actively contradicted it.
**Fix:** `ComplianceReportGenerate.report_type` is now
`Literal["monthly", "annual", "yearly"]`, giving a clean 422 for an unknown
value at the HTTP boundary instead of relying solely on the service's
`ValueError` → 400. The service's own check is **kept** (not redundant — it's
the only guard on the scheduled-task call path, which never goes through the
schema). Model comment and schema description corrected to name all three
values.

### CMP-6 — NIT — dict-key type-drift fragility reintroduced in code added after the CS-9 fix — ✅ FIXED

**What:** `ISOReadinessService.get_iso_readiness` carries an explicit,
commented fix (`compliance_officer_service.py:269-273`, CS-9/officer #6) for
exactly this pattern: normalize a queried id to `str()` before using it as a
dict key, because nothing guarantees a `String(36)` column always comes back
as a Python `str` across every load path. The newer `ContributedHoursService`
and `AnnualComplianceReportService._get_admin_hours_summary` (added after the
2026-08-09 audit — see the "genuinely new surface" note below) reintroduced
the un-normalized version of the same pattern: `member_ids = [m.id for m in
members]`, `training_by_user[uid] = ...`, `admin_by_user[uid] = ...`, and
`user_mins[uid] = ...` all used the raw queried id as a dict key with no
`str()` wrapper.
**Where:** `app/services/compliance_officer_service.py` — `get_contributed_hours`
(was `:642,672,695,735-736`), `_get_admin_hours_summary` (was `:1131`).
**Impact:** not a live bug today — every id involved is a `String(36)`
column, so SQLAlchemy always returns a plain `str` in practice — but it is
the identical latent-fragility shape CS-9 was written to close, reintroduced
in code that postdates the fix. Left uncorrected, a future refactor that
changed any one load path to hand back a `UUID` object would silently drop
that member's contributed-hours or admin-hours totals from the report, the
same way CS-9's bug did for ISO readiness.
**Fix:** wrapped every id at both the write side (dict assignment) and read
side (dict lookup) in `str(...)`, matching the ISO readiness precedent
exactly. Guard test constructs a member whose `.id` is a real `uuid.UUID`
object (not a string) and asserts training/admin hours still match — this
would have failed before the fix and does not depend on the DB layer's
actual return type.

### CMP-7 — NIT — `create_attestation`'s percentage bound was schema-only — ✅ FIXED

**What:** `compliance_percentage` is range-bounded at
`AttestationCreate.compliance_percentage: Field(ge=0, le=100)` — the one
current HTTP call site — but `ComplianceAttestationService.create_attestation`
itself only checked `if compliance_pct is None`, with no range check of its
own. Every other field this method validates (`period_type`, `period_year`,
`period_quarter`) is checked at the service layer, not left to the caller's
schema.
**Where:** `app/services/compliance_officer_service.py:406-408` (was).
**Impact:** latent only — there is exactly one call site today, which does
go through the bounding schema — but the service method itself was not safe
to call directly with an unbounded value, unlike its sibling checks in the
same function.
**Fix:** added `if not 0 <= compliance_pct <= 100: raise ValueError(...)`,
consistent with the function's existing validation style. Guard tests cover
both out-of-range rejection and the 0/100 boundary being accepted.

## Confirmed still open — flagged, not fixed (product/workflow decisions)

- **CS-8 attestation dual-control / server-side recompute** — re-confirmed
  via direct inspection of `create_attestation`'s exact signature and the
  fields it persists: an attestation record carries exactly **one** party id
  (`attested_by`) and no "subject" field at all — it's an officer's own claim
  about the _organization's_ aggregate compliance for a period, not a record
  about another person. This is why `assert_different_person` (the pattern
  that closed CS-10/FIN-4/AH-4/TR-5) genuinely does not apply here without
  first adding a second-approver field and a review workflow — confirmed
  across two independent lines of reasoning (this pass's agent, and the
  identical conclusion in the 2026-08-08/09 app-review passes). Still needs a
  product decision on which of "server-side recompute" or "second approver"
  the department wants; already tracked in `docs/KNOWN_LIMITATIONS.md`.
- **CS-9 monthly windowing** — monthly reports still return the annual
  dataset relabeled; a real monthly view needs `generate_annual_report`
  to accept a month window (data-layer feature). Untouched, out of scope for
  this pass.
- **`records_with_certification` mislabel** — confirmed still present at its
  documented location, deliberately left as ambiguous-intent per the prior
  audit; not re-flagging as new.

## Design observations raised for owner awareness (not bugs — likely intentional)

Surfaced by this pass's read of the genuinely new `ContributedHoursService` /
admin-hours-in-annual-report code (added after the 2026-08-09 audit, which
never saw it). Both read as deliberate given the docstrings, but are real
divergences from the rest of the module worth a second pair of eyes:

- **`GET /contributed-hours` accepts a broader permission set** than every
  other endpoint in this file — `training.manage` **or** `reports.view` **or**
  `compliance.view`, where the rest of the module (aside from the two report
  reads) is `training.manage`-only. `reports.view` in particular is a much
  more generic grant, and this endpoint returns every active member's name
  plus their individual training/admin hour totals.
- **`ContributedHoursService.get_contributed_hours` does not filter
  `compliance_exempt` members**, unlike `ISOReadinessService.get_iso_readiness`
  and `AnnualComplianceReportService.generate_annual_report`, which both do.
  Per the docstring ("fundraising teams who need total hours contributed by
  all members") this looks deliberate — compliance-exempt status shouldn't
  matter for a total-hours report — but it means the same member can appear
  in one report and be silently absent from a sibling report with no
  explanation visible to either.

## Schema & migration notes

n/a — no model or migration changes; `apply_updates` reads existing column
nullability, and the `report_type` Literal is a schema-layer constraint with
no column change.

## Guard tests added

- `tests/test_compliance_config_service.py::TestConfigService::test_update_profile_applies_fields_and_clears_an_explicit_null` — rewritten from the old
  (buggy) expectation "None is ignored" to the corrected "None clears the
  field."
- `tests/test_compliance_config_service.py::TestConfigService::test_update_profile_name_cannot_be_nulled` — a NOT NULL column rejects an
  explicit null with `apply_updates`'s clean `ValueError`, using a real
  `ComplianceProfile` ORM instance (mirrors FAC-7's `TestNullabilityGuard`
  precedent — a bare `SimpleNamespace` has no inspectable mapper for the
  NOT-NULL check to see).
- `tests/test_compliance_config_service.py::TestConfigService::test_update_profile_threshold_override_can_be_reset_to_default` — the nullable
  override field actually clears now.
- `tests/test_compliance_config_service.py::TestCreateOrUpdateConfig` (new
  class) — the update branch routes through `apply_updates`; the first-write
  race raises a clean `ValueError` and rolls back.
- `tests/test_compliance_config_service.py::TestReportTypeSchema` (new
  class) — all three known `report_type` values accepted at the schema
  layer; an unknown value raises `ValidationError` (422), not a 400 from the
  service.
- `tests/test_compliance_officer.py::TestGetIncompleteRecords` (new class) —
  the query's `LIMIT` binds to the caller's own `limit` param (not a
  hardcoded 500), the missing-field predicate is evaluated in the compiled
  SQL, and per-record `missing_fields` are still reported correctly.
- `tests/test_compliance_officer.py::TestComplianceAttestationValidation::test_out_of_range_compliance_percentage_raises` /
  `test_boundary_compliance_percentage_is_accepted` — the new service-layer
  range check.
- `tests/test_compliance_officer.py::TestContributedHoursService::test_hours_still_match_when_member_id_is_a_uuid_object` — a member whose
  `.id` is a real `uuid.UUID` object still has training/admin hours matched
  correctly; would have failed before the `str()` normalization fix.
- `tests/test_compliance_officer.py::TestGetIncompleteRecords::test_empty_string_location_is_included_in_the_sql_predicate` — the SQL
  predicate matches `location = ''` as well as `location IS NULL`, guarding
  the Codex-caught regression in the first version of CMP-4's fix.

## Completion gate

| Check                                             | Result                  |
| ------------------------------------------------- | ----------------------- |
| `flake8` (changed files)                          | clean                   |
| `black --check` (changed files)                   | clean                   |
| `isort --check-only` (changed files)              | clean                   |
| `python3 scripts/validate_migrations.py --strict` | PASSED (no migrations)  |
| backend tests, compliance scope (`-k compliance`) | 270 passed, 1 skipped   |
| backend tests, full suite                         | 8834 passed, 22 skipped |

---

## Pass 2 (2026-08-30)

**Prefix:** `CMP2` · **PR:** [#2059](https://github.com/thegspiro/the-logbook/pull/2059)

**Scope check:** diffed the current tree against `bf63018b` (the pass-1 merge
commit for PR #1902) across the full backend surface named in pass 1's scope
line — both endpoint files, both service files, `training_compliance.py`, the
model, and the schema. `git diff --stat bf63018b..HEAD -- <those 7 files>`
returns **no output — byte-for-byte unchanged**. Two commits that touched
compliance-adjacent code did land since pass 1 (`250c7905`, shift-compliance
rounding in `scheduling_service.py` — a different feature's file entirely, not
in this feature's scope; `16a23823`, a docs-only schema regen for an unrelated
grants column), neither touches any of the seven files above. Given zero
backend diff, this pass is re-verification of the seven pass-1 fixes plus the
frontend, which pass 1 explicitly did not review — not a first read of grown
files.

### Re-verification of pass-1 fixes (CMP-1 through CMP-7)

Re-read the current code directly for each, not re-cited from the doc:

- **CMP-1 / CMP-2** — `update_compliance_config` and `update_compliance_profile`
  still dump with `exclude_unset=True` (`compliance_config.py:69,162`) and
  route through `apply_updates` (`compliance_config_service.py`), which still
  rejects an explicit null against a NOT NULL column and clears a nullable one.
- **CMP-3** — `create_or_update_config`'s insert branch still wraps its
  `flush()` in `try/except IntegrityError`, raising a clean `ValueError` rather
  than surfacing a raw 500 on a concurrent first-write race.
- **CMP-4** — `get_incomplete_records`'s SQL predicate still reads
  `location IS NULL OR location = ''` alongside `location_id IS NULL` (the
  Codex-caught regression fix), and `LIMIT` still binds to the caller's own
  `limit` rather than a hardcoded pre-filter window.
- **CMP-5** — `ComplianceReportGenerate.report_type` is still
  `Literal["monthly", "annual", "yearly"]`; the service's own three-value check
  is still present as the scheduled-task call path's only guard.
- **CMP-6** — every dict-key id in `get_contributed_hours` and
  `_get_admin_hours_summary` is still wrapped in `str(...)` at both the write
  and read side.
- **CMP-7** — `create_attestation` still rejects `compliance_pct` outside
  `[0, 100]` with its own `ValueError`, independent of the schema's `Field`
  bound.

**Route auth coverage re-enumerated independently** (a fresh AST walk over
both endpoint files, not a re-read of pass 1's prose): all 8 routes in
`compliance_officer.py` and all 12 in `compliance_config.py` carry
`Depends(require_permission(...))` — 20/20, matching pass 1's inventory
route-for-route. No route relies on `get_current_user` alone. No
`require_permission(...)` OR-gate in either file has grown a third alternative
since pass 1; `get_contributed_hours`'s three-permission OR
(`training.manage`, `reports.view`, `compliance.view`) is unchanged and remains
the design observation pass 1 already raised (not re-flagged as new).

**Org-scoping re-swept mechanically.** Every by-id read/update/delete in both
endpoint files resolves through `current_user.organization_id`, either as a
direct filter or via an org-scoped parent join in the service layer (profile
update/delete join through `ComplianceConfig.organization_id`; report
get/delete/email filter `organization_id` directly). No compliance-officer
endpoint accepts a target _member_ id at all — unchanged from pass 1's "no
cross-tenant IDOR" finding, re-confirmed rather than re-derived.

**CS-8 / CS-9 — still open by design, re-confirmed.** `create_attestation`
persists exactly one party id (`attested_by`) and no "subject" field; the
dual-control question (server-side recompute vs. a second approver) still
needs a product decision and is unchanged in `docs/KNOWN_LIMITATIONS.md`.
Monthly reports still relabel the annual dataset (CS-9's data-layer gap).
Neither is re-flagged here.

### Frontend scope — established for the first time this pass

Pass 1 was backend-only ("not reviewed this pass — backend only, per rotation
scope"). Traced every frontend file that imports `complianceOfficerService` or
`complianceConfigService` (the two service objects that call the 20 endpoints
above; `trainingServices.ts` is a shared file also serving training core/
extended, so only the compliance-related exports and their two consuming pages
are in scope — `ComplianceMatrixTab.tsx`, `MemberTrainingStatusPage.tsx`, and
the rest of the ~100-file `grep -ri compliance` surface call `/training/*`
endpoints owned by features 17/18, not this feature): `services/
trainingServices.ts` (compliance sections only), `pages/
ComplianceOfficerDashboard.tsx` (1,195 L), `pages/
ComplianceRequirementsConfigPage.tsx` (1,400 L), and their four test files.

- **Both service objects call the shared `api` client** (`services/api.ts`) —
  `withCredentials: true`, the CSRF double-submit interceptor, and the
  stale-while-revalidate GET cache all apply. Not a bespoke per-module axios
  instance, so CLAUDE.md Pitfall #7 does not apply.
- **Cache exclusion verified against the live route table, not assumed.**
  `'/compliance/'` is already a full-prefix entry in `UNCACHEABLE_PREFIXES`
  (`utils/apiCache.ts` — "compliance attestations, member compliance data
  (PII)"), and the check is a `url.startsWith(prefix)` test, so every one of
  the 20 `/compliance/*` routes — including `/compliance/annual-report` and
  `/compliance/contributed-hours`, both of which return every member's name
  alongside individual hours — is covered. No gap found.
- **Standard sweep, both pages and the service file: zero hits** for
  `window.confirm`/`window.alert`/`window.prompt` (the delete-profile and
  delete-report confirmations both go through `useConfirm()`, matching Pitfall
  #16), `dangerouslySetInnerHTML`, banned `.toLocale*`/`date-fns`/
  `new Date().toISOString().slice(0,10)` (both pages use `formatDate`/
  `formatDateCustom` from `utils/dateFormatting.ts` with `useTimezone()`),
  direct `fetch(`, and `localStorage`/`sessionStorage`. The email-report
  modal (`ComplianceRequirementsConfigPage.tsx`) is a hand-rolled
  `fixed inset-0 flex items-center justify-center` overlay but already uses
  `modal-panel-scroll` on the panel, so Pitfall #21's height-cap defect does
  not apply.

No new finding in either dimension above — both re-confirm an existing
invariant rather than surface a gap.

### CMP2-1 — MED — Two compliance notification settings are stored and displayed, and read by nothing — 🚩 FLAGGED (UI labeled this pass; reader is a product decision)

**What:** `ComplianceRequirementsConfigPage.tsx`'s Notifications panel lets an
officer toggle "Notify members when they become non-compliant"
(`notify_non_compliant_members`) and set a "Reminder Days Before Deadline"
list (`notify_days_before_deadline`, e.g. "30, 14, 7"). Both persist to
`ComplianceConfig` via `PUT /config` and come back on every `GET /config`, so
the toggle shows as checked and the day list shows as saved. **No code
anywhere in the backend reads either column.** Verified two ways: `grep -rn
"notify_days_before_deadline\|notify_non_compliant_members"
backend/app --include="*.py"` returns hits only in `schemas/compliance_config.py`
and `models/compliance_config.py`; and a read of every `compliance` reference
in `scheduled_tasks.py` shows exactly one compliance-related task
(`run_compliance_auto_reports`, registered at `scheduled_tasks.py:5498`), which
handles `auto_report_frequency`/`report_email_recipients` only — a distinct,
already-wired pair of settings on the same config row.

This is CLAUDE.md Pitfall #19 ("A Config Switch Must Have a Reader Before It
Has a UI") on a second module: exactly the `notification_rules` shape the
pitfall was written from — a chief can create/enable a rule and believe it is
active. Here there is no separate rule table, but the effect is identical: the
switch is stored, displayed as on, and inert.

**Where:** `frontend/src/pages/ComplianceRequirementsConfigPage.tsx:632-658`
(the Notifications panel); `backend/app/models/compliance_config.py:136-144`
(the two unread columns); `backend/app/services/scheduled_tasks.py` (no
reader registered).

**Failure scenario:** a compliance officer, worried that members are missing
their training deadlines, opens Compliance → Configuration → Thresholds,
checks "Notify members when they become non-compliant", sets reminder days to
"30, 14, 7", and saves. The page shows a success toast and the checkbox stays
checked on reload. No member is ever notified — there is no code path that
evaluates a member's compliance status against these settings and sends
anything. The officer has no way to discover this short of reading the
backend source; nothing in the UI indicated the setting was inert.

**Disposition:** **partially FIXED, reader FLAGGED.** Building the reader
(a scheduled task that evaluates org compliance state against
`notify_days_before_deadline`, resolves recipients, and sends per Pitfall #18
— email always, SMS only via an `SmsAlert` allowlist entry if ever added) is a
real feature with cadence and message-content decisions to make, not a
drive-by fix — flagged rather than implemented, and mirrored into
`docs/KNOWN_LIMITATIONS.md`. What _is_ fixed this pass, as the pitfall itself
sanctions ("mark it in the UI as not yet in effect"): the panel now carries an
explicit "Not yet active" notice
(`ComplianceRequirementsConfigPage.tsx:632-638`) so the page stops implying
the feature works. Guard test:
`ComplianceRequirementsConfigPage.clearFields.test.tsx`'s "unwired
notification settings" block pins the notice's presence inside the
Notifications section specifically (not merely somewhere on the page), so it
cannot be silently deleted; it does not and cannot assert a reader exists —
that remains this finding's open half.

### CMP2-2 — MED — The compliance config/profile forms have the frontend half of CMP-1/CMP-2's bug: clearing a field and saving silently keeps the old value — ✅ FIXED

**What:** CMP-1 and CMP-2 (pass 1) fixed the _backend_ half of CLAUDE.md
Pitfall #1's update-path rule for this module — `apply_updates` clears a
nullable column on an explicit JSON `null`, and does nothing on an omitted
key. Pass 1 never reviewed the frontend, and the frontend was never updated to
match: every "blank box" field in both save handlers on
`ComplianceRequirementsConfigPage.tsx` coerced an empty value to `undefined`
(`value || undefined`, `list.length > 0 ? list : undefined`), which
`JSON.stringify` drops from the request body entirely — the exact omission
the backend fix exists to distinguish from an explicit clear. Six fields on
the profile save (`description`, `membership_types`, `required_requirement_ids`,
`optional_requirement_ids`, `compliant_threshold_override`,
`at_risk_threshold_override`) and two on the config save
(`report_email_recipients`, `notify_days_before_deadline`) all had this shape.
All eight columns are `nullable=True` (`models/compliance_config.py`), so the
backend was ready to clear them the whole time — the frontend simply never
asked it to.

**Where:** `frontend/src/pages/ComplianceRequirementsConfigPage.tsx` —
`handleSaveConfig` (was `:224-235`) and `handleSaveProfile` (was
`:303-315`).

**Failure scenario:** a compliance officer opens a profile that overrides the
compliant threshold to 90%, decides the override should go away (revert to
the org default), clears the "Compliant Threshold Override" box, and clicks
"Update Profile". The success toast fires; `PUT
/config/profiles/{id}` receives a payload with `compliant_threshold_override`
_absent_ (not `null`); the backend's `exclude_unset=True` + `apply_updates`
combination — working exactly as CMP-2 intended — treats the absent key as
"leave alone" and the 90% override survives. The same mechanism means an
officer can never fully remove all required-training selections or all
membership-type restrictions from an existing profile (unchecking every box
and saving leaves the old list stored), and a compliance officer clearing the
report email recipients to stop auto-emailing a former officer can save
successfully while the old address keeps receiving reports.

**Fix:** the two scalar override fields and `description` now send an
explicit `null` when blank (`value || null` / `value ? parseFloat(value) :
null`) instead of `undefined` — correct on both the create and the update
path, since a `null` and an omitted key are equivalent on `create_profile`'s
full (non-`exclude_unset`) dump, so there is no branch to get wrong. The four
list-typed fields (`membership_types`, `required_requirement_ids`,
`optional_requirement_ids`, `report_email_recipients`,
`notify_days_before_deadline`) now always send the current array — including
empty — matching the already-correct `admin_hours_requirements` pattern this
same file used (with an explanatory comment) for exactly this reason.

~~Verified against the read side: every consumer of these columns
(`training_compliance.py` `if profile.membership_types:`, `if profile and
profile.required_requirement_ids:`, `compliance_config_service.py`'s
`_validate_profile_fks`, `if config and config.report_email_recipients:`)
does a truthiness check, so `[]` and `None` are read identically — the switch
from "omit when empty" to "always send, possibly empty" changes nothing about
create-path behavior and only fixes the update path.~~ **Correction (Codex
review on PR #2059, CMP2-2-C): this generalization was wrong for one of the
four fields it named.** `membership_types` and `report_email_recipients` are
_additive restriction_ lists, where "no restriction" and "empty restriction"
are the same state by design (the page's own copy says as much: "Leave empty
to apply to all membership types") — `[]` and `None` really are equivalent
there, and `_validate_profile_fks` no-ops on either regardless of meaning.
`required_requirement_ids` is a _substitution_ list: `None` means "no
override, grade against every org-wide requirement" and `[]` means "this
group requires nothing" — two opposite instructions that the truthy check in
`compute_org_compliance_pct` (`training_compliance.py`) could not tell apart,
silently taking the `None` branch either way. Because CMP2-2 is exactly what
makes an officer's `[]` reach that column for the first time (pass 1 fixed
only the backend's own update-path handling, not this frontend omission),
this pass made a pre-existing, previously-unreachable backend bug reachable
without noticing. Fixed as CMP2-3 below, found in Codex's review of this PR
rather than by this pass's own verification. Two frontend types
(`ComplianceProfileCreate`/`ComplianceProfileUpdate`'s three scalar fields,
`ComplianceConfigUpdate`'s two array fields) were widened to `| null` to
accept the new payload shape — `exactOptionalPropertyTypes` requires the
property's declared type to include `null` before a `null` value can be
assigned to it.

Guard test:
`ComplianceRequirementsConfigPage.clearFields.test.tsx` — originally asserted
against the page's source (matching this file's own established pattern in
`.tab.test.tsx`/`.adminHours.test.tsx`, since reaching these lines via a full
render needs five mocked services) that the config and profile payload blocks
send `null` and not `undefined` for the three scalar fields, and that the
four list fields are sent unconditionally rather than hidden behind a
`.length > 0 ? … : undefined` guard. **Rewritten (Codex review, CMP2-2-A):**
a source-text scan would keep passing even if the Save button stopped calling
the service, or reverted to sending `undefined` — it asserts what the code
_says_, not what it _does_. The file now renders the real page with the five
services mocked (the "needs five mocked services" reason the original test
gave for not doing this no longer holds it back), drives each field through
an actual clear via `@testing-library/user-event`, clicks Save, and asserts
the exact request body `updateConfig`/`updateProfile` received — per CLAUDE.md
rule #13, real arguments via `toHaveBeenCalledWith(...)`, not a bare/zero-arg
call. It also gained a second describe block, `reading a cleared field back
after reload (CMP2-4)`, covering the read-path fix below.

### CMP2-3 — HIGH — A compliance profile with zero required requirements graded members against every org requirement instead of none, and its threshold overrides were silently skipped — ✅ FIXED

**What:** `compute_org_compliance_pct` (`training_compliance.py`) matched a
member to their highest-priority compliance profile and then read two things
off it behind a single guard:

```python
if profile and profile.required_requirement_ids:
    member_reqs = [reqs_by_id[rid] for rid in profile.required_requirement_ids if rid in reqs_by_id]
    if profile.compliant_threshold_override is not None:
        member_compliant_threshold = profile.compliant_threshold_override
    if profile.at_risk_threshold_override is not None:
        member_at_risk_threshold = profile.at_risk_threshold_override
```

`if profile.required_requirement_ids:` is a truthy check, so `[]` (an officer
explicitly unchecked a profile's last required requirement — "this group
requires nothing") and `None` (the profile never overrode the requirement
list at all — "no override, use every org requirement") took the _same_
branch: `member_reqs` stayed `list(requirements)`, every active org-wide
requirement. An officer who believed they had zeroed out a group's
requirements instead graded that group against the full org list. The same
guard also skipped the threshold overrides for a profile that set only
`compliant_threshold_override`/`at_risk_threshold_override` and never touched
`required_requirement_ids` — a lenient- or strict-threshold-only profile
never actually changed the pass bar.

Before CMP2-2, the `[]` half of this was **unreachable in practice**: the
frontend's `.length > 0 ? list : undefined` guard meant an officer clearing
every checkbox sent `undefined` (dropped from the request body), and the
stored value never became `[]` — it silently kept whatever the profile had
before. CMP2-2 fixed that omission so the clear actually persists, which is
what makes CMP2-3 the bug an officer can now actually trigger. The
threshold-override half was reachable independently of CMP2-2, on any profile
that set an override without also setting `required_requirement_ids`.

**Where:** `backend/app/services/training_compliance.py:744-767` (was
`:743-756` pre-CMP2-2; the compliance-percentage evaluation loop inside
`compute_org_compliance_pct`).

**Failure scenario:** a training officer creates an "Admin only" profile for
members who do no field training, unchecks every required requirement so the
profile shows 0 required, and saves — the officer now believes the org
dashboard grades this group against nothing. `compute_org_compliance_pct`
instead evaluates every admin-only member against the full active-requirement
list, so members who cannot mechanically complete field-only requirements
(apparatus checks, driving evaluations) show as chronically non-compliant on
the org-wide compliance percentage, and a chief pulling that number for a
grant or ISO submission gets a materially wrong figure. Separately, a "New
recruit" profile set up with only a lenient `at_risk_threshold_override: 50`
(no required-list override) never actually got the lenient threshold — every
recruit was still graded at the org default.

**Fix:** decoupled the two reads. `required_requirement_ids is not None` (not
truthy) governs the requirement-list substitution, so an explicit `[]` is
honored as "grade against nothing" instead of falling through to "grade
against everything." The threshold overrides moved out from under that guard
entirely — they now apply whenever a profile matched the member at all,
independent of whether that profile also overrides the requirement list.
`optional_requirement_ids` was checked for the same class of bug: it is
tracked on the model and validated on write (`compliance_config_service.py`'s
`_validate_profile_fks`) but has no reader anywhere in
`training_compliance.py`, so there is no truthy-vs-`is not None` distinction
to get wrong there — it is reporting-only today, unrelated to this fix.

Guard test: `backend/tests/test_compute_org_compliance_pct_profile_overrides.py`
— three integration tests against a real database (`db_session`, no mocked
query layer): a profile with `required_requirement_ids: []` grades its one
matched member as fully compliant against an otherwise-unmet requirement
(fails pre-fix at 0%, per the bug above); the same setup with
`required_requirement_ids: None` still grades against every org requirement
(so the first test cannot pass merely by always returning 100, and this half
was already correct pre-fix); and a profile with only threshold overrides set
(no required-list override) has that override actually applied (fails
pre-fix, since the org default's 100%/75% thresholds still governed).

### CMP2-4 — MED — A cleared reminder-days list reappeared with its old-looking default text immediately after reload — ✅ FIXED

**What:** CMP2-2 makes clearing "Reminder Days Before Deadline" and saving
send/store an explicit `null` in `notify_days_before_deadline`. `loadConfig`'s
response mapping did not honor that: `data.notifyDaysBeforeDeadline?.join(',
') ?? '30, 14, 7'` falls back to the suggested-default string whenever the
field is `null` (optional chaining turns `null` into `undefined`, same as a
missing key, so `??` cannot tell "never configured" apart from "explicitly
cleared"). `'30, 14, 7'` is only supposed to be the pre-save placeholder — the
component's initial `useState` for a config that has never been saved at
all — but the same fallback fired every time a _saved_ config's field came
back `null`, so an officer who cleared the box, saved, and reloaded the page
saw the old-looking default value sitting in the box again, even though the
database correctly held no reminder schedule. `report_email_recipients` and
every profile-side field mapped by this same load function
(`description`, both threshold overrides, `membershipTypes`,
`requiredRequirementIds`, `optionalRequirementIds`) were checked for the
identical shape and do not have it — each already falls back to `''`/`[]` on
`null`, not to a value that looks like real data.

**Where:** `frontend/src/pages/ComplianceRequirementsConfigPage.tsx:165`
(`loadConfig`, inside the `handleSaveConfig`-adjacent form-state hydration).

**Fix:** the fallback for a loaded (non-null `data`) config is now `''`, not
`'30, 14, 7'` — the suggested text only ever shows before a config has been
saved for the first time, never as a stand-in for an explicit clear.
`ComplianceConfigData.reportEmailRecipients`/`notifyDaysBeforeDeadline` were
widened to `| null` (they were `| undefined`-only) to type the value the
backend's `Optional[List[...]] = None` response schema actually sends over
the wire, matching the pattern the update-payload types already used.

Guard test:
`ComplianceRequirementsConfigPage.clearFields.test.tsx`'s "reading a cleared
field back after reload (CMP2-4)" block — a config with
`notifyDaysBeforeDeadline: null` renders the reminder-days box empty (fails
pre-fix, shows `'30, 14, 7'`); the same config with a real list still shows it
(so the first assertion cannot pass by rendering every list as empty); and a
config with `reportEmailRecipients: null` renders that box empty too
(already-correct behavior, pinned so it cannot regress).

## Completion gate (pass 2)

| Check                                             | Result                                                                   |
| ------------------------------------------------- | ------------------------------------------------------------------------ |
| `flake8 app/ tests/ alembic/`                     | ✅ 0 violations                                                          |
| `black --check app/ tests/ alembic/`              | ✅ 1335 files unchanged                                                  |
| `isort --check-only app/ tests/ alembic/`         | ✅ clean (`isort==8.0.1`, CI's pin, already installed)                   |
| `python3 scripts/validate_migrations.py --strict` | ✅ 394 revisions, single head `f6a7b8c9d0e1`                             |
| `pytest tests/ -q -k "compliance or attestation"` | ✅ 290 passed, 1 skipped (pre-existing optional-dependency skip)         |
| `pytest tests/ -q` (full backend suite)           | ✅ 9268 passed, 22 skipped (pre-existing Docker/no-MySQL/optional skips) |
| `cd frontend && npx tsc --noEmit`                 | ✅ 0 errors                                                              |
| `cd frontend && npx eslint .`                     | ✅ 0 errors, 10 pre-existing warnings (none in files this pass touched)  |
| `cd frontend && npx vitest run` (full suite)      | ✅ 5458/5458 passed, 415/415 files — see below                           |

Backend code changed after Codex review (CMP2-3, `training_compliance.py`);
figures above reflect that fix and its new test file
(`test_compute_org_compliance_pct_profile_overrides.py`).

**Beyond the declared gate — one pre-existing, unrelated frontend failure,
originally escalated and now fixed instead (Codex review, CMP2-B):** the full
`npx vitest run` (not itself part of the eight-command gate above, run as
extra diligence since this pass touches frontend types) originally came back
5456/5457 passing. The one failure —
`src/pages/scheduling/EquipmentCheckTemplateBuilder.test.tsx > EquipmentCheckTemplateBuilder movement persistence > keeps a rejected item in its source and does not show a success toast`
(`EquipmentCheckTemplateBuilder.test.tsx:465`, a `findByRole('button', { name:
'Collapse Oxygen mask' })` that timed out) — was in the scheduling/equipment-
check module (feature 14, already reviewed in an earlier rotation pass), not
compliance, and confirmed pre-existing on the untouched base tree.

This pass's first version of this document treated that as a Hard Stop under
CLAUDE.md and reported it without fixing it. **That was the wrong call.**
CLAUDE.md's Hard Stop is for a fix that "genuinely exceeds the current scope"
— its own example is "hundreds of strict-mode violations across unrelated
files" — and does not carve out an exception for a fix that happens to sit in
a different feature's file; "pre-existing" and "unrelated" are explicitly
_not_, on their own, grounds to skip a fix ("There Are No Acceptable
Pre-Existing Errors"). Investigating the actual cause took a few minutes: the
`movement persistence` describe block's `beforeEach` was the one block in this
test file that never overrode `window.matchMedia` to simulate a laptop
viewport, unlike two sibling blocks in the same file (`EquipmentCheckTemplateBuilder.test.tsx:166,223`)
that already do exactly this. Left at the suite-wide default
(`matches: false`, from `src/test/setup.ts`), the component's `isLaptop` flag
was permanently false for every test in that block, so the item-row toggle's
accessible name could only ever read "Edit X" — never "Collapse X" — no
matter how the failed-move error handler expanded the item. Copying the same
override already used twice in this file into that block's `beforeEach` (a
five-line, no-production-code change, confined to one test file) makes the
assertion reachable; the fix does not touch
`EquipmentCheckTemplateBuilder.tsx` at all, only its test. All 32 tests in
that file pass, including the previously-failing one — not merely restored to
its old (broken) state.

`git stash`-ed this pass's changes and re-ran the test against the untouched
base tree to confirm it failed identically there first (same assertion, same
line, same timeout) before concluding it was pre-existing and safe to fix
alongside this pass's own changes rather than a symptom of something this
pass broke.
