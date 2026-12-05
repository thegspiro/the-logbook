# Monthly Training Emails — Design

_2026-12-05. Status: draft for owner approval._

## Intent

On the 1st of each month the department sends three emails describing training
compliance **as of the last day of the previous month**, in the department's
timezone:

1. **Member summary** — to every current member: their own requirements, where
   each stands, what they logged that month, and anything expiring soon.
2. **Training officer report** — to the holders of the training-officer
   position(s): everyone out of compliance at month end, everyone still in
   compliance whose items lapse before the next report, and who came back into
   compliance since last month.
3. **Chief's escalation** — to the holders of the chief position(s): members
   out of compliance on a requirement for longer than _that requirement's_
   escalation limit, plus a warning section of members already out who will
   pass the limit before the next email.

The department turns each email on or off and decides which of them recipients
cannot opt out of. Why: today a member learns their standing only by opening the
app, the officer has a department-wide percentage with no names, and nothing
tells the chief that a lapse has gone unaddressed.

Mockups (sample data): `0-existing-compliance-report`, `1-member`,
`2-training-officer`, `3-chief`, `4-settings` — produced during design, not
committed.

## Goals

- One email per recipient per month per kind, sent on the 1st (department date).
- Every figure is the shared grader's answer as of the month's last day
  (Pitfall #29): `training_compliance.grade_org_members(db, org_id, as_of)` —
  the same population, profiles, thresholds, waivers and catch-up periods as the
  compliance matrix and dashboard.
- Escalation limit is set **per requirement**: "tell the chief after N days out
  of compliance". Blank = never escalates; 0 = at the next month-end.
- Recipients resolved **by position** (whoever currently holds it), never typed
  addresses.
- "Can't be turned off" uses the existing department email policy
  (`email_policy.department_required_kinds`), not a second mechanism.
- Correct from the first send wherever a date exists: a certification that
  lapsed in September shows as out since September on the first email.

## Non-goals

- Replacing or changing the existing compliance auto-report
  (`ComplianceReportService`, `report_email_recipients`). It stays: it is a
  name-free summary that may go to outside addresses.
- SMS or push. Email only (Pitfall #18); the in-app bell is not added.
- PDF attachments.
- Changing how compliance is graded, or making `grace_period_days` take effect
  (see Findings).
- Multi-department handling beyond the existing per-org scoping (owner policy
  2026-11-01).

## Anti-goals

- An email that disagrees with the compliance screen for the same member on the
  same date.
- Sending twice after a scheduler restart or a retried run.
- A chief's list that is wrong for its first months because history was not kept.
- Names of members going to an address outside the department.

## Findings that shape the design

- **`ComplianceConfig.grace_period_days` is stored and read by nothing.** The
  config page already labels it "not yet consulted". Days out of compliance are
  therefore counted **from the lapse date itself**, not lapse + grace — adding
  the grace period here would make the chief's email disagree with the matrix.
  (Earlier conversation said "plus the grace period"; this corrects it.)
- **The grader evaluates only the current window.** Graded as of Dec 31, an
  annual requirement's 2026 window is still current: a member short on hours is
  `in_progress` with a deadline of that same day, i.e. they missed it. From
  January on the grader is looking at 2027 and the shortfall is gone. So a
  missed period is visible on exactly one month-end email. See Open question 1.
- **`include_current_month` moves the grading date.** With it off (org-wide or
  per requirement), `requirement_as_of` grades through the end of the month
  _before_ the date passed in. Calling the grader with the month's last day
  would grade those requirements a month early.
- **`rolling_requirement_last_met` is only written when member notices are on.**
  `send_member_compliance_notices` returns before recording when both
  notification settings are off, so most departments have no last-met dates.
- **`catch_up_deadline` is only reported while it protects the member.** After
  it passes, the grader returns None; the date has to be read from
  `existing_member_deadline` with the member's join date.

## Approaches considered

- **A. Derive "out since" from dates the grader already returns (chosen).**
  Expiry date for a lapsed certification; last-met date
  (`rolling_requirement_last_met`, made to be recorded for every department —
  see below) for a rolling requirement; the passed catch-up deadline
  (`existing_member_deadline`); the window end for a missed period. Where a requirement is unmet with no such date, store
  the first month-end it was seen unmet and count from there. Accurate from the
  first send for certifications, catch-up deadlines and missed periods;
  rolling and dateless requirements start their clock at deployment. Agrees
  with the matrix.
- **B. Month-end snapshot of every member × requirement.** Exact history, but
  knows nothing before launch, so the chief's list is wrong for months.
- **C. Count from the first non-compliance notice sent to the member.** Only
  exists where `notify_non_compliant_members` was on, and only since then.

Owner picked A on 2026-12-05.

## Design

### Data (one Alembic revision, additive only)

1. `training_requirements.escalate_after_days` — `INTEGER NULL`, no default.
   NULL = never escalates. Existing rows stay NULL, so nothing escalates until a
   department sets it (absence means current behaviour, Pitfall #19). Validated
   0–365 in the schema.
2. `training_unmet_since` — fallback start dates.
   `id, organization_id (FK CASCADE), user_id (FK CASCADE), requirement_id
(FK CASCADE), unmet_since DATE NOT NULL, created_at`. Unique
   `(user_id, requirement_id)`. A row is written the first month-end a
   requirement is unmet with no derivable date, and deleted when that
   requirement is next seen met, so a later lapse starts a new clock.
3. `monthly_training_email_sends` — the send record and idempotency key, modelled
   on `leave_notice_sends`.
   `id, organization_id (FK CASCADE), kind VARCHAR(40), period CHAR(7)
('YYYY-MM'), recipient_key VARCHAR(36) NOT NULL (the recipient's user id,
deliberately not a foreign key: a SET NULL key would let deleted members'
rows collide-free under a MySQL unique index, which admits many NULLs),
status ('claimed'|'sent'), sent_at, summary JSON, created_at`. Unique
   `(organization_id, kind, period, recipient_key)`. The officer report's
   department-level record uses `recipient_key = 'org'`. `summary` holds counts
   (and, for the officer report, the ids out of compliance) so next month's
   officer report can list who came back into compliance.

The migration handles existing rows by construction (Pitfall #35): one nullable
column, two new tables. Downgrade drops them. `create_all`-only tables are not
touched (Pitfall #26). `DATABASE_SCHEMA.md` regenerated (Pitfall #30c).

### Settings

Stored on `ComplianceConfig` as a JSON column `monthly_emails` (new, nullable;
NULL = all off), one canonical shape settled at write (Pitfall #20):

```json
{
  "member_summary": { "enabled": true, "expiring_within_days": 90 },
  "officer_report": { "enabled": true, "positions": ["training_officer"] },
  "chief_escalation": { "enabled": true, "positions": ["chief"] }
}
```

Off by default on upgrade: the department turns each on. (The emails are new;
no existing behaviour is withheld.)

"Required — recipients cannot turn this off" is **not** stored here. Three new
`EmailKind`s are added to `email_policy.EMAIL_POLICIES`, all optional by
default, so the department's existing `required_kinds` list governs them:

| Kind                              | Audience | default_on |
| --------------------------------- | -------- | ---------- |
| `MONTHLY_TRAINING_SUMMARY`        | members  | true       |
| `TRAINING_OFFICER_MONTHLY_REPORT` | officers | true       |
| `CHIEF_TRAINING_ESCALATION`       | officers | true       |

The checkbox on the new settings section reads and writes that same
`required_kinds` list, so the Member Emails & Texts page and this section always
agree. It is editable by the permission that page needs (`settings.manage` /
`organization.update_settings`); a training officer who can edit the rest of
the section sees it read-only. Because the existing PUT replaces the whole
list, a narrow endpoint adds or removes one of these three kinds only (builder
call: a save here cannot race an administrator's edit of unrelated kinds). When
the department turns the chief's escalation on, the checkbox starts ticked
(builder call: an escalation its recipient can silence defeats its purpose); it
can be unticked.

`positions` holds office keys or position slugs, as
`position_recipients.current_holder_ids` accepts them — `chief` and
`training_officer` are office keys expanded by `position_slugs_for_offices`, not
slugs. Validation accepts an office key or one of the org's position slugs.

### What each email contains

All three are built with `email_theme.build_shell` (accents: member blue,
officer amber, chief red), with a plain-text alternative, and link into the app.

- **Member summary.** Every requirement the grader applies to the member, with
  status (met / in progress with progress / lapsed with date / excused / not
  applicable), hours and sessions completed in the month, and an "Expiring
  soon" list (`expiring_within_days`, default 90). Sent to fully compliant
  members too.
- **Officer report.** (a) Out of compliance: members whose standing is
  `non_compliant` (the dashboard's definition), each with their unmet
  requirements and how long each has been out where a start date exists;
  (b) Expiring before the next report: members whose certifications expire on
  or before the next month's last day; (c) Back in compliance: ids out last
  month (from last month's send record) who are not now. Department totals on
  top.
- **Chief's escalation.** Only requirements with `escalate_after_days` set.
  "Past the limit": days out ≥ limit as of month end. "Will pass the limit
  before the next report": already out, crosses the limit on or before next
  month's last day (shows the date). **Not sent** in a month where both lists
  are empty.

### "Out since" — how the start date is chosen

For a requirement the grader reports unmet (`status` not completed and not in
`UNGRADED_STATUSES`) as of month end:

| Case                                                         | Start date                                                                 |
| ------------------------------------------------------------ | -------------------------------------------------------------------------- |
| Certification lapsed (`expired`)                             | `expiry_date`                                                              |
| Rolling requirement short                                    | day after `rolling_requirement_last_met.last_met_on`                       |
| Catch-up deadline passed                                     | `existing_member_deadline` (member joined before `new_member_cutoff_date`) |
| Periodic window ended unmet (as-of date is the window's end) | `window_end` — see Open question 1                                         |
| Anything else unmet                                          | `training_unmet_since.unmet_since` (written on first sight)                |

A periodic requirement whose window has not ended at the as-of date is "in
progress" with its deadline ahead: it counts as unmet in the member's standing
(as on the dashboard), but has no start date and is never escalated.

**Rolling last-met dates for every department.** `send_member_compliance_notices`
is changed to record `rolling_requirement_last_met` before its early return, so
the date is kept daily whether or not the department sends member notices. The
date is the last day a run _saw_ the requirement met; "out since" is the day
after. Departments get accurate dates from deployment on; a rolling shortfall
that began before then falls back to `training_unmet_since`.

**One as-of date for every requirement.** Each requirement is graded as of the
period's last day whatever its `include_current_month` says: requirements whose
effective flag is off are graded with `today` = the 1st of the next month, the
rest with `today` = the last day, merged per member. The emails state that
date. The matrix opened on the 1st agrees for flag-off requirements; flag-on
requirements differ only by records completed on the 1st itself.

### Scheduling and idempotency

New task `monthly_training_emails` in `scheduled_tasks.py` (`SCHEDULE`,
`TASK_RUNNERS`, `TASK_INTERVALS_SECONDS`), run through `_for_each_org`. It runs
daily, acts only when the department's date is on or after the 1st and the
period's sends are incomplete, so a day missed while the scheduler was down
still sends (within the first 7 days of the month, after which the month is
skipped and logged — a summary arriving on the 20th is noise).

Per recipient, **at most once**, the same order `leave_notice_sends` uses for
the open-ended-leave digest: insert a claim row (the unique key makes a second
worker or rerun a no-op) and commit; send; on a send that reports failure,
delete the claim and commit so the next run retries; on success mark it sent.
A crash between claim and send loses that one email rather than duplicating
it — the department's own earlier choice for a monthly digest (Pitfall #36). Opt-outs are resolved with `member_receives_email` against the
department's `required_kinds`.

Grading runs once per org per period: `grade_org_members` as of the period's
last day. A dateless unmet requirement seen for the first time is stamped with
that last day, so for that case only the clock starts at the first month-end
after launch — the one place approach A inherits B's limitation.

### Frontend

- `ComplianceRequirementsConfigPage.tsx`: new "Monthly emails" section — three
  cards per mockup `4-settings` (toggle, Required checkbox, positions picker,
  expiring-soon days, read-only summary of which requirements escalate), and a
  "Send me a preview" button (renders the email for the current user's own
  data / a sample, to their own address only).
- `RequirementModal.tsx`: "Tell the chief after this many days out of
  compliance" number field. Update payload uses `numberOrNull` (Pitfall #1).
- Member's email-preferences screen lists the new optional kinds automatically
  via the existing policy table.

### API

- `TrainingRequirement` Create/Update/Response schemas gain
  `escalate_after_days: Optional[int]` (snake_case — the training schemas carry
  no camel alias). Update goes through `apply_updates`.
- `ComplianceConfig` schemas gain `monthly_emails`, validated and normalized;
  positions validated against the org's positions (Pitfall #14c).
- `POST /compliance-config/monthly-emails/preview?kind=` — requires
  `training.manage`; sends only to the caller.

### Testing

- Backend unit: start-date selection per case; limit / warning arithmetic
  across month lengths; settings normalization; policy classification.
- Backend integration (marked `integration`, Pitfall #30b): end-to-end send for
  a seeded org; second run sends nothing (double delivery, Pitfall #36);
  opt-out respected unless required; `training_unmet_since` written and cleared;
  officer "back in compliance" from last month's record; migration with
  existing requirement rows present (Pitfall #35); clock read per test
  (Pitfall #40).
- Frontend Vitest: settings section, requirement field, update payload sends
  `null` on clear.
- No new route, so no registry changes.

### Docs

`docs/UPGRADING.md` (new migration; emails off until enabled), training wiki
page, `docs/DATABASE_SCHEMA.md` regenerated. No `CHANGELOG.md` entry.

## Open questions for the owner

1. **A missed periodic deadline.** A member short on annual hours on Dec 31
   missed the deadline, but from January the grader judges 2027 and the miss
   is gone, so there is no ongoing lapse to count days on. Options:
   (a) periodic requirements never escalate — the escalation field applies to
   certifications, rolling, catch-up and one-time requirements only;
   (b) a missed period is reported once, on the email for the month its window
   ends, as "Missed: 2026 annual hours (38.5 of 48)" with no day count — to the
   officer always, and to the chief when the requirement has an escalation
   limit set; (c) keep a missed period unmet in the grader until made up —
   rejected here, as it changes every compliance screen.
   _Recommended: (b)._

## Left to the builder

Template wording within the mockups' structure; plain-text layout; index
choices; exact preview UX.
