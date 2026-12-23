# Compliance Requirements Configuration

Configure organization-wide compliance thresholds, profiles, and automated reporting.

## Overview

The Compliance Requirements Configuration module allows organizations to define how compliance is calculated, create targeted compliance profiles for different membership types and roles, and schedule automated compliance reports.

---

## Configuration

### Threshold Types

| Type           | Description                                                                                |
| -------------- | ------------------------------------------------------------------------------------------ |
| `percentage`   | Compliance based on percentage of requirements met (e.g., 80% of requirements = compliant) |
| `all_required` | Every requirement must be met for compliance                                               |

### Organization Config Settings

| Setting                        | Default       | Description                                                                                                                                                                                                                                                                           |
| ------------------------------ | ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `threshold_type`               | `percentage`  | How compliance is measured                                                                                                                                                                                                                                                            |
| `compliant_threshold`          | `100.0`       | Percentage at or above which a member is compliant                                                                                                                                                                                                                                    |
| `at_risk_threshold`            | `75.0`        | Percentage below which a member is at-risk                                                                                                                                                                                                                                            |
| `grace_period_days`            | `0`           | Days after deadline before marking non-compliant                                                                                                                                                                                                                                      |
| `include_current_month`        | `true`        | Evaluation-period boundary. `true` counts the in-progress current month; `false` evaluates as of the **end of the previous month** so members are not flagged non-compliant mid-month before they have had a chance to train. See "Evaluation Period (`include_current_month`)" below |
| `count_excluded_month`         | `false`       | With the current month excluded, whether training dated in it counts now (`true`) or waits until the month closes (`false`)                                                                                                                                                           |
| `leave_month_rule`             | `full_month`  | How a month partly covered by leave or a training waiver reduces a target: `full_month` excuses the whole month, `proportional` takes off the share of its days on leave, `half` halves it from 15 days on leave                                                                      |
| `auto_report_frequency`        | `none`        | Automatic report scheduling: `monthly`, `quarterly`, `yearly`, `none`                                                                                                                                                                                                                 |
| `report_email_recipients`      | `[]`          | JSON array of email addresses for report delivery                                                                                                                                                                                                                                     |
| `report_day_of_month`          | `1`           | Day of month for scheduled reports                                                                                                                                                                                                                                                    |
| `notify_non_compliant_members` | `false`       | Email a member when their standing becomes `non_compliant`, listing what is unmet (daily `compliance_member_notices` task; once per unmet set)                                                                                                                                        |
| `notify_days_before_deadline`  | `[30, 14, 7]` | JSON array of days before an unmet requirement's deadline to email the member a reminder (daily `compliance_member_notices` task; the most urgent begun window, once per deadline and offset)                                                                                         |
| `monthly_emails`               | `null`        | Settings for the three monthly training emails (member summary, officer report, Chief's escalation). `null` means all three are off                                                                                                                                                   |

---

## Evaluation Period (`include_current_month`) (2026-05-03)

Departments run training on different cadences. A department that drills at the
**end** of every month would, under a naive mid-month dashboard, see members
flagged non-compliant simply because the in-progress month has not had its drill
yet. The `include_current_month` control lets an org choose where the compliance
evaluation window ends.

### Org default vs per-requirement override

| Setting                  | Location                                      | Type                               | Meaning                                                                                                                   |
| ------------------------ | --------------------------------------------- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Org default              | `compliance_configs.include_current_month`    | `Boolean` NOT NULL, default `true` | Applies to every requirement that does not set its own value                                                              |
| Per-requirement override | `training_requirements.include_current_month` | `Boolean` nullable                 | `NULL` inherits the org default; `true`/`false` explicitly overrides for that one requirement (migration `20260503_0002`) |

### Resolved "as-of" date

The two values are resolved by pure helpers in `app/services/training_period.py`:

- `effective_include_current_month(requirement_value, org_default)` — returns the
  requirement value when it is not `NULL`, otherwise the org default.
- `resolve_as_of_date(today, include_current_month)`:
  - `True` → `today` (the in-progress month counts).
  - `False` → last day of the previous month, computed as
    `today.replace(day=1) - timedelta(days=1)`.

The resolved as-of date drives the requirement date window, waiver proration
(active vs waived months), and overdue checks. It is threaded through
`training_compliance.py` (`get_org_include_current_month`,
`evaluate_member_requirement`, `_evaluate_member_compliance`),
`TrainingService.evaluate_requirement_detail`,
`AnnualComplianceReportService`, and the `get_compliance_summary`,
`get_compliance_matrix`, and `get_my_training_summary` endpoints.

### Deliberate exception: certificate "expiring soon" lookahead

The certificate "expiring soon" lookahead **always uses the actual current
date**, never the resolved as-of date. For example,
`GET /training/certifications/expiring` looks `days_ahead` (90 by default)
from the department's date from `resolve_org_today()`, independently of
`include_current_month`. Excluding the current month must not
hide a certificate that is genuinely about to expire.

### Legacy behavior

An organization with no `compliance_configs` row has the current month
**included** (`get_org_include_current_month` returns `True` when no config
exists), preserving pre-2026-05 behavior.

> **Note:** This is distinct from the rolling "Evaluation Period (Date Windows)"
> concept documented in `training-compliance-calculations.md`, which governs how
> far back a requirement's window reaches. `include_current_month` only moves the
> _end_ of that window between today and the end of last month.

---

## Compliance Profiles

Profiles allow different compliance standards for different groups within the organization.

| Field                          | Type      | Description                                                       |
| ------------------------------ | --------- | ----------------------------------------------------------------- |
| `name`                         | `string`  | Profile name (e.g., "Line Officers", "Probationary Members")      |
| `description`                  | `string`  | Profile purpose                                                   |
| `membership_types`             | `JSON`    | Array of membership types this profile applies to                 |
| `role_ids`                     | `JSON`    | Array of role IDs this profile applies to                         |
| `compliant_threshold_override` | `float`   | Override org-level compliant threshold (null = use org default)   |
| `at_risk_threshold_override`   | `float`   | Override org-level at-risk threshold (null = use org default)     |
| `required_requirement_ids`     | `JSON`    | Array of requirement IDs that are mandatory for this profile      |
| `optional_requirement_ids`     | `JSON`    | Shown on the member's training page, never graded (see below)     |
| `admin_hours_requirements`     | `JSON`    | Approved admin hours per category and period                      |
| `event_count_requirements`     | `JSON`    | Events of chosen kinds to attend per period (see below)           |
| `is_active`                    | `boolean` | Whether this profile is currently enforced                        |
| `priority`                     | `integer` | Higher wins; a tie goes to the older profile, then the smaller id |

### How profiles are applied _(2026-10-05)_

One resolution decides what grades a member, and every screen that shows a
standing reads it (`ComplianceGrading` in `app/services/training_compliance.py`):
the matching profile's `required_requirement_ids` narrow the requirements, its
threshold overrides replace the org's, and then each remaining requirement is
checked with `requirement_applies_to_user` (join date, rank, membership type).
It is the same for the dashboard percentage, the compliance matrix, the
**Department Compliance** card (TR4-3), the annual and monthly compliance
reports (CMP4-3), and — since 2026-11-16 (D10) — a member's own **My Training**
page, the officer's view of one member's requirements, the member profile's
compliance card, and requirement progress (`/training/requirements/progress`,
the per-member training report and the MCP `get_member_requirements_progress`
tool). Since 2026-11-20 the profile card's green / yellow / red colour is the
member's matrix standing too, so it follows the profile's threshold overrides
and the department's threshold type. Also since 2026-11-20 the officer views
read it: the period roster (`/training/records/member-status`) and the
compliance forecast take both the narrowing and the threshold overrides (the
forecast reports the current figure's standing as `current_standing`), while
the compliance CSV and PDF exports and Scheduling's
Shift Compliance report show no member standing (as did the competency matrix
until it was retired on 2026-11-21), so they apply the narrowing
only — a requirement outside the member's profile reads not applicable, prints
N/A, or does not list the member. Before 2026-10-05 the Department
Compliance card graded every member against every
applicable requirement at 100%, and the reports used the fixed 100% / 75%
thresholds, so a department using profiles read different figures in each place.
Stored reports keep the figures they were generated with; departments without a
profile see no change.

- **`role_ids` are position ids** and are matched against the member's
  positions. A requirement's own `required_roles` are **rank slugs** and are
  matched against the member's rank (CMP4-5) — two different fields; do not put
  one in the other.
- **Positions are selectable on the profile form** _(2026-10-29)_. Until then
  `role_ids` could only be set through the API. Membership types and positions
  are AND'd, which is how a department separates Life members who still ride
  from Life members who let their certifications lapse without changing either
  one's member class (election eligibility reads class): give the non-riding
  members a position with no permissions — e.g. "Life Member – Non-Operational"
  — and add a profile for membership type `life` holding that position, with a
  higher priority than any profile a riding Life member matches, listing only
  the requirements they still owe (or none, which reads "not applicable").
  Removing the position returns the member to operational grading.
- **Which profile applies** _(owner decision 2026-11-21)_: the first active
  matching profile in one order — the higher `priority`, then the older profile
  (`created_at`), then the smaller id. Grading, the admin-hours lookup and the
  configuration response all use `app/utils/compliance_profiles.py`, and the
  response lists profiles in that order. The older profile wins so that adding
  a new profile at an existing priority never re-grades the members an
  existing one already covers. Before this a tie went to whichever row the
  database returned first. A save that creates a tie is accepted; the editor
  warns under **Priority** and on each tied profile's card.
- **Admin-hours targets follow the grading profile** _(owner decision
  2026-11-23)_: `training_compliance.admin_hours_profile` returns the profile
  that grades the member's training when its `admin_hours_requirements` are
  set, otherwise the first matching profile (same order) that sets them. Both
  come from one `matching_profiles` list, so admin hours honour grading's
  `junior` membership-type option. Before, `get_user_hours_compliance` matched
  profiles itself and ignored it, so a junior member graded under a junior
  profile took a probationary profile's admin-hours targets.
- **Optional requirements are shown, never graded** _(owner decision
  2026-11-21)_. The matched profile's `optional_requirement_ids` that apply to
  the member (`requirement_applies_to_user`) are listed on My Training and on
  the officer's view of the member, marked Optional, in the response's
  `optional_requirements_detail`. They count toward no standing, percentage,
  reminder, notice, matrix cell or export. An id in both lists is required:
  the grader reads it so, and a save stores it in the required list only —
  on a partial update the stored optional list is rewritten without it. With
  no required list set (`null`, only possible through the API), the profile
  grades every applicable requirement except its optional ones. The compliance
  matrix shows no optional cells (see `docs/KNOWN_LIMITATIONS.md`), and
  requirement progress (`/training/requirements/progress`, the MCP
  `get_member_requirements_progress` tool) lists graded requirements only.
- **A member nothing grades is "not applicable", not compliant** (TR4-4): none
  applies, a profile selects none, or every one is still in its catch-up period.
  They are out of every percentage and show N/A. The percentage is `null` when
  nobody is graded; with no members and no requirements the documented defaults
  stand.
- **The attestation records the server's figure** (CS-8): the department's
  percentage as of the period's last day, not a typed one.
- **Event attendance requirements** _(owner decisions 2026-12-19)_. A
  profile's `event_count_requirements` is a list (at most 20, distinct names)
  of `{id, name, event_types, custom_categories, required_count, period,
period_start_month, period_start_day, proration, proration_percent,
quarterly_reminders}`, settled on write by
  `app/utils/event_count_requirements.normalize_event_count_requirements`
  (pitfall #20). `period` is `year`, `half_year`, `quarter` or `month`,
  starting on the month and day given (day 1 to 28); `required_count` is 1 to
  1000; at least one event type or custom category is required, and a custom
  category must be one the department defines, unless the profile already
  stores it. Each requirement keeps a stable `id`, and an id another profile
  of the department holds is replaced on save, because rosters, the report and
  reminders look a requirement up by id alone. A member's validated check-in
  counts (`checked_in`, or an officer's `override_check_in_at`) at an event of
  a listed type or category that is not cancelled, not a draft, and starts
  inside the period on the department's calendar. A member who joins
  mid-period owes the full count (`none`), a share by the days left
  (`time_left`, the default) or `proration_percent` of it (`fixed_percent`),
  rounded up and never below one; one who joined after the period ended owes
  nothing. Status is `met`, `in_progress`, `not_met` (period over) or
  `not_applicable`. The profile that applies is chosen like admin hours'
  (`matching_profiles`). It is separate from training grading: no standing,
  percentage or matrix cell changes. `EventCountRequirementService.standings`
  is the one computation behind the member profile card, the roster endpoint,
  the **Event Attendance Requirements** report, the evaluation data sources
  `events.requirements` and `events.requirements_met_pct`, and the reminders
  (pitfall #29).
- **Quarterly event attendance reminders** _(2026-12-19)_. With
  `quarterly_reminders` on, the daily `event_count_reminders` task (09:20)
  emails each member whose standing is `in_progress`, on the first seven days
  of each quarter counted from the requirement's own start month and day: one
  email per member listing count, target, period end and the counted events,
  linking to their profile. It is the optional member email kind
  `event_requirement_reminders` (**Event attendance requirement reminders**,
  on by default; the department can make it required), email only.
  `event_count_reminder_sends` is unique on organization, requirement, quarter
  start and member, and is claimed before sending, so a rerun or a second
  worker sends nothing; a failed send releases its claim for the next day.
- See [Training compliance calculations](./training-compliance-calculations.md)
  for the per-requirement rules, including name matching, which after
  2026-10-05 applies only to legacy records (`name_match_until`), after
  2026-11-04 compares stored match keys rather than text, and now applies to
  skills-evaluation, checklist and knowledge-test requirements too.

---

## Automated Reports

### Report Types

| Type      | Description                 |
| --------- | --------------------------- |
| `monthly` | Monthly compliance snapshot |
| `annual`  | Annual compliance summary   |

### Report Statuses

| Status       | Description                                    |
| ------------ | ---------------------------------------------- |
| `pending`    | Report generation requested                    |
| `generating` | Report is being generated                      |
| `completed`  | Report generated successfully                  |
| `failed`     | Report generation failed (see `error_message`) |

### Report Data

Each report stores:

- `report_data` (JSON): Full compliance data at time of generation
- `summary` (JSON): Aggregated statistics
- `emailed_to` (JSON): Recipients who received the report
- `generation_duration_ms`: How long report generation took

### Delivery and retries

The daily `compliance_auto_reports` task generates a period's report on its configured day and emails it to `report_email_recipients`. A report is stored before it is emailed, so a mail outage leaves a stored report with no `emailed_at`. Every daily run first re-sends the scheduled reports from the last 7 days that are still unsent, and then does the day's generation:

- Only scheduled reports are retried (no `generated_by`); a report an officer generated by hand is theirs to send again.
- Nothing is retried when no recipients are configured.
- A failed send is written to the Error Monitor ("Compliance auto-report email") and shown as `email: failed` in the task result; the report is tried again on the next run until it is sent or is 7 days old.
- A second worker running the task at the same moment waits for the first and then finds nothing to send. A crash between the send and the commit that records it sends one extra copy.

---

## API Endpoints

| Method   | Path                                                      | Permission                                      | Description                                                                                                             |
| -------- | --------------------------------------------------------- | ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `GET`    | `/api/v1/compliance/config`                               | `training.manage`                               | Get org compliance config                                                                                               |
| `PUT`    | `/api/v1/compliance/config`                               | `settings.manage`                               | Create/update compliance config                                                                                         |
| `POST`   | `/api/v1/compliance/config/initialize`                    | `settings.manage`                               | First-time setup (errors if already exists)                                                                             |
| `GET`    | `/api/v1/compliance/config/requirements`                  | `training.manage`                               | Available training requirements for profile setup                                                                       |
| `GET`    | `/api/v1/compliance/config/positions`                     | `training.manage`                               | Positions (id and name only) a profile's `role_ids` can select                                                          |
| `POST`   | `/api/v1/compliance/config/profiles`                      | `settings.manage`                               | Create compliance profile                                                                                               |
| `PUT`    | `/api/v1/compliance/config/profiles/{id}`                 | `settings.manage`                               | Update compliance profile                                                                                               |
| `DELETE` | `/api/v1/compliance/config/profiles/{id}`                 | `settings.manage`                               | Delete compliance profile                                                                                               |
| `POST`   | `/api/v1/compliance/reports/generate`                     | `training.manage`                               | Generate report (body: `type`, `send_email`, `additional_recipients`)                                                   |
| `GET`    | `/api/v1/compliance/reports`                              | `training.manage`                               | List stored reports (filter: `type`, `year`; pagination: `limit`, `offset`)                                             |
| `GET`    | `/api/v1/compliance/event-requirements`                   | `compliance.view` or `compliance.manage`        | Event attendance requirements on active profiles                                                                        |
| `GET`    | `/api/v1/compliance/event-requirements/{id}/roster`       | `compliance.view` or `compliance.manage`        | Every current member the requirement applies to, with progress                                                          |
| `GET`    | `/api/v1/compliance/event-requirements/members/{user_id}` | own, or `compliance.view` / `compliance.manage` | A member's progress on each requirement, with the events that counted; another member's is a 403 without the permission |

> **Permissions tightened 2026-08-13.** Report **generation** accepts
> `training.manage` only — `reports.manage` was removed, because generating a
> report returns full member-level compliance data while `reports.manage` only
> manages saved report definitions. Config and report **reads** dropped
> `compliance.view`: config reads accept `training.manage` / `compliance.manage`
> and the stored-report list accepts `training.manage` / `reports.view`, so
> organization-level configuration and member summaries are no longer exposed to
> baseline members holding only `compliance.view`. Elected officers who
> previously used these actions through `reports.manage` or `compliance.view`
> need one of the accepted permissions granted explicitly.

---

## Data Models

### `compliance_configs` Table

| Column                         | Type                      | Description                                                                                                                                                                                                   |
| ------------------------------ | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                           | `String(36)`              | UUID primary key                                                                                                                                                                                              |
| `organization_id`              | `String(36)`              | FK to organizations (unique)                                                                                                                                                                                  |
| `threshold_type`               | `ComplianceThresholdType` | `percentage` or `all_required`                                                                                                                                                                                |
| `compliant_threshold`          | `Float`                   | Default: 100.0                                                                                                                                                                                                |
| `at_risk_threshold`            | `Float`                   | Default: 75.0                                                                                                                                                                                                 |
| `grace_period_days`            | `Integer`                 | Default: 0                                                                                                                                                                                                    |
| `include_current_month`        | `Boolean`                 | NOT NULL, default `true`. When `false`, evaluation stops at the end of the previous month (migration `20260503_0001`)                                                                                         |
| `count_excluded_month`         | `Boolean`                 | NOT NULL, default `false`. With the current month excluded, whether credit dated in it counts now (`true`) or waits for month-end (`false`); nothing after today counts either way (migration `952e0f6eb47e`) |
| `leave_month_rule`             | `String(20)`              | NOT NULL, default `full_month`. `full_month`, `proportional` or `half`                                                                                                                                        |
| `auto_report_frequency`        | `ReportFrequency`         | `monthly`, `quarterly`, `yearly`, `none`                                                                                                                                                                      |
| `report_email_recipients`      | `EncryptedJSON`           | Array of email addresses, stored encrypted                                                                                                                                                                    |
| `report_day_of_month`          | `Integer`                 | 1-28                                                                                                                                                                                                          |
| `notify_non_compliant_members` | `Boolean`                 | Default: false                                                                                                                                                                                                |
| `notify_days_before_deadline`  | `JSON`                    | Array of day counts                                                                                                                                                                                           |
| `monthly_emails`               | `JSON`                    | Nullable. The three monthly training emails; NULL means all off                                                                                                                                               |
| `updated_by`                   | `String(36)`              | FK to users                                                                                                                                                                                                   |

### `compliance_profiles` Table

| Column                         | Type          | Description                                                        |
| ------------------------------ | ------------- | ------------------------------------------------------------------ |
| `id`                           | `String(36)`  | UUID primary key                                                   |
| `config_id`                    | `String(36)`  | FK to compliance_configs (cascade delete)                          |
| `name`                         | `String(200)` | Profile name                                                       |
| `membership_types`             | `JSON`        | Targeted membership types                                          |
| `role_ids`                     | `JSON`        | Targeted role IDs                                                  |
| `compliant_threshold_override` | `Float`       | Nullable override                                                  |
| `at_risk_threshold_override`   | `Float`       | Nullable override                                                  |
| `required_requirement_ids`     | `JSON`        | Required training requirements                                     |
| `optional_requirement_ids`     | `JSON`        | Shown, never graded                                                |
| `admin_hours_requirements`     | `JSON`        | Admin-hours targets                                                |
| `event_count_requirements`     | `JSON`        | Event attendance requirements (nullable, migration `9b25eda5923e`) |
| `is_active`                    | `Boolean`     | Default: true                                                      |
| `priority`                     | `Integer`     | Default: 0                                                         |

### `compliance_reports` Table

| Column                   | Type           | Description                                    |
| ------------------------ | -------------- | ---------------------------------------------- |
| `id`                     | `String(36)`   | UUID primary key                               |
| `organization_id`        | `String(36)`   | FK to organizations                            |
| `report_type`            | `String(50)`   | monthly or annual (validated server-side)      |
| `period_label`           | `String(50)`   | Human-readable period label                    |
| `status`                 | `ReportStatus` | `pending`, `generating`, `completed`, `failed` |
| `report_data`            | `JSON`         | Full compliance data                           |
| `summary`                | `JSON`         | Aggregated statistics                          |
| `error_message`          | `Text`         | Error details if `failed`                      |
| `generated_by`           | `String(36)`   | FK to users                                    |
| `generation_duration_ms` | `Integer`      | Processing time                                |

### `event_count_reminder_sends` Table _(2026-12-19)_

| Column            | Type         | Description                                              |
| ----------------- | ------------ | -------------------------------------------------------- |
| `id`              | `String(36)` | UUID primary key                                         |
| `organization_id` | `String(36)` | FK to organizations (cascade delete)                     |
| `requirement_id`  | `String(36)` | The requirement's `id` inside `event_count_requirements` |
| `quarter_start`   | `Date`       | First day of the reminder quarter                        |
| `recipient_key`   | `String(36)` | The member reminded (not a foreign key)                  |
| `status`          | `String(10)` | `claimed`, then `sent`; a failed send deletes the claim  |
| `sent_at`         | `DateTime`   | When the email went                                      |
| `created_at`      | `DateTime`   | When the claim was made                                  |

Unique on organization, requirement, quarter start and recipient: one
reminder per member, requirement and quarter.

---

## Edge Cases

| Scenario                                                                  | Behavior                                                                                                                                                                                                                        |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| First-time initialization via `/config/initialize` when config exists     | Returns error — use `PUT /config` for updates                                                                                                                                                                                   |
| Member matches multiple compliance profiles                               | The higher `priority` wins; on a tie the older profile, then the smaller id (2026-11-21)                                                                                                                                        |
| Profile threshold override is null                                        | Uses organization-level default threshold                                                                                                                                                                                       |
| Report generation failure                                                 | Status set to `failed` with `error_message`; can be regenerated                                                                                                                                                                 |
| Grace period applied                                                      | Members remain compliant during grace period after deadline                                                                                                                                                                     |
| `notify_days_before_deadline` empty array                                 | No pre-deadline notifications sent                                                                                                                                                                                              |
| Organization has no compliance config                                     | Compliance calculations use hardcoded defaults until config is created; the in-progress current month **is** included (legacy behavior preserved)                                                                               |
| `include_current_month = false` mid-month                                 | Compliance evaluates as of the last day of the previous month; the in-progress month does not count against members                                                                                                             |
| `include_current_month = false`, `count_excluded_month = true`            | Deadlines read as of last month-end; training, shifts, sessions and tests dated this month through today still count (`counted_through`). A rolling window's end moves to today (`credit_window`); a calendar period's does not |
| `include_current_month = false`, `count_excluded_month = false`           | Every kind of credit stops at last month-end until the month closes                                                                                                                                                             |
| Record dated after today                                                  | Never counts, under any setting                                                                                                                                                                                                 |
| Requirement `include_current_month = NULL`                                | Inherits the org-level `include_current_month` default                                                                                                                                                                          |
| Certificate expiring within 90 days while `include_current_month = false` | Still surfaces as "expiring soon" — the lookahead uses the department's actual date, not the resolved as-of date                                                                                                                |

---

## Frontend Page

**URL**: `/training/compliance-config` (the screen calls `GET`/`PUT /api/v1/compliance/config`)
**Permission**: `compliance.manage` **or** `settings.manage`

The `ComplianceRequirementsConfigPage` provides:

- Organization-level threshold and notification settings
- An **"Evaluation Period"** checkbox on the Thresholds tab that toggles the org
  `include_current_month` default (2026-05-03)
- Compliance profile management (create/edit/delete), including **Required
  Event Attendance** (`components/training/EventCountRequirementsEditor.tsx`,
  2026-12-19); the member's progress is the **Event Attendance Requirements**
  card on the member profile (`components/member-profile/EventAttendanceRequirementsSection.tsx`)
- Report scheduling configuration
- On-demand report generation
- Stored report history

The per-requirement override (`inherit` / `include` / `exclude`) is set in the
shared `components/training/RequirementModal` — reachable from the Training
Admin requirements page and, since 2026-08-08, from the **Requirements tab on
`/training/programs`** as well (each requirement card there has an Edit
button; registry-imported requirements stay read-only because the backend
refuses to update them).

Linked from the compliance officer dashboard navigation.

**Saving shows the server's reason** _(2026-09-29)_. A refused save used to say
only "Failed to save configuration" — for example an At-Risk Threshold of 95
above a Compliant threshold of 90, which the server rejects with
"at_risk_threshold must be less than or equal to compliant_threshold". Both the
configuration save and the profile save now show that reason. Every field on the
four tabs is labelled for screen readers, and the tab buttons report which is
open.

**A department save is checked against every profile** _(2026-12-10, #5100)_.
A profile that overrides only one threshold inherits the other from the
department, so lowering the department's Compliant under a profile's own
At-Risk override, or raising the department's At-Risk above a profile's own
Compliant override, used to leave that profile's at-risk band empty: a member
below compliant went straight to non-compliant with no warning period.
`ComplianceConfigService._check_profiles_against_department` now works out
each profile's effective pair (its override where set, an override of 0
included; the department value about to be saved where null) and refuses the
save with a 400: "at_risk_threshold must be less than or equal to
compliant_threshold: the _name_ profile would grade at-risk from 90% but
compliant from 85%. Change that profile's override first." Inactive profiles
are checked too, since reactivating one does not re-check it. The check runs
only when the save names a threshold, and refuses only an inversion this save
causes: a profile already stored inverted blocks no other save and is caught
when it is next edited.

**On a phone** _(2026-10-03)_ the tabs, **Save Configuration**, **Save
Schedule** and its icon buttons meet the 44px touch minimum, and the status words
pass AA contrast. A configuration response that is not the expected shape (a
captive-portal page on station Wi-Fi) now takes the page's load-error path
instead of filling the form with "Compliant: >= undefined%" and crashing the
Profiles tab; the requirements and report lists degrade to empty.

---

**Last Updated**: 2026-12-23
**Maintainer**: Development Team
