# Training Compliance Calculations

This document describes every calculation the system uses to determine whether
a member is compliant with training requirements. It covers requirement
evaluation, waiver adjustments, certification expiration handling, and the
final compliance status indicator.

Throughout this document, examples use the following fictitious members of
**Station 7, Riverside Fire Department**:

| Name            | Role                  | Notes                                 |
| --------------- | --------------------- | ------------------------------------- |
| Maria Torres    | Firefighter/EMT       | Experienced, consistently on track    |
| Jake Nguyen     | Probationary FF       | First year, still building hours      |
| Danielle Brooks | Driver/Operator       | Returning from maternity leave        |
| Sam Kowalski    | Firefighter           | Back from 4-month military deployment |
| Carla Mitchell  | Firefighter/Paramedic | Paramedic cert approaching expiration |
| Tom Raines      | Senior Firefighter    | Let his EMT certification lapse       |

All examples assume **today is October 15, 2025** and the department has
**4 active requirements** unless stated otherwise.

> **"Today" is the department's date** _(2026-09-26)_. Wherever this document
> says `today`, the engine uses the calendar date in the organization's
> timezone (`resolve_org_today` / `org_today` in
> `app/utils/org_timezone.py`), not the server's `date.today()`. The server runs
> in UTC, so until this change a US department was graded against tomorrow's
> date every evening — a certificate on its last valid day read as expired, and
> "this month" rolled over early. The whole engine moved at once (matrix,
> dashboard percentage, member status, compliance summary, requirement
> progress, competency matrix (retired 2026-11-21), annual report, forecast, CSV/PDF exports, My
> Training, MCP tools), so no two views disagree about the same member.

---

## Table of Contents

1. [Compliance Status Indicator](#1-compliance-status-indicator)
2. [Requirement Progress Evaluation](#2-requirement-progress-evaluation)
3. [Evaluation Period (Date Windows)](#3-evaluation-period-date-windows)
4. [Waiver Adjustments](#4-waiver-adjustments)
5. [Certification Expiration & Alerts](#5-certification-expiration--alerts)
6. [Compliance Matrix](#6-compliance-matrix)
7. [Edge Cases & Special Handling](#7-edge-cases--special-handling)

---

## 1. Compliance Status Indicator

Each member's profile card (also shown on My Crew and the member training
print page) carries the member's **standing on the Compliance Matrix** in
traffic-light form. The card and the matrix use one rule, so they cannot
disagree about a member (owner decision 2026-11-20):

| Status           | Label          | Matrix standing                                   |
| ---------------- | -------------- | ------------------------------------------------- |
| `green`          | Compliant      | `compliant` — meets the compliant threshold       |
| `yellow`         | At Risk        | `at_risk` — below it, at or above the at-risk one |
| `red`            | Non-Compliant  | `non_compliant` — below the at-risk threshold     |
| `not_applicable` | Not Applicable | nothing grades the member                         |
| `exempt`         | Exempt         | the member is exempt from compliance tracking     |

`not_current_member` (label **Not a Current Member**, _2026-11-23_) is a sixth
status for a person who is not a current member: an account status outside
`ACTIVE_ACCOUNT_STATUSES` (active, probationary), so `suspended`
too, or a deleted account. A member on a leave stays active and is graded, less
the months the leave excuses. The matrix already left these people out; the card
now does the same instead of grading them. The officer's member view
(`standing` / `standing_label`) reports it too, with empty requirement lists.

### Decision Logic

The requirements counted are the ones that grade the member: their
highest-priority matching compliance profile narrows the set (at equal
priority the older profile, then the smaller id — owner decision 2026-11-21,
`app/utils/compliance_profiles.py`), then each
requirement must apply to them by membership type, rank, position and join
date. A profile's optional requirements are never in the set; a profile with
no required list grades every requirement except its optional ones. A
requirement in the member's catch-up period, or a session-based one
not yet held, counts neither way. `requirements_met` is the number graded
completed; `requirements_total` the number graded at all.

The thresholds are the matching profile's overrides, else the department's
compliance settings, else 100% compliant / 75% at risk. Each half is chosen
on its own, so a profile overriding only one half takes the other from the
department. Since 2026-12-10 a department save that would leave such a
profile's at-risk threshold above its compliant one is refused, naming the
profile ([COMPLIANCE_CONFIG.md](./COMPLIANCE_CONFIG.md)), so the at-risk band
the grader sees is never empty because of a department change.

```
IF member is not a current member:       → NOT A CURRENT MEMBER  (2026-11-23)
ELSE IF member is compliance-exempt:     → EXEMPT
ELSE IF requirements_total = 0:          → NOT APPLICABLE
pct = round(requirements_met / requirements_total × 100, 1)
IF threshold type is "all required":
     compliant = requirements_met ≥ requirements_total
ELSE:
     compliant = pct ≥ compliant threshold
IF compliant:                            → GREEN  (Compliant)
ELSE IF pct ≥ at-risk threshold:         → YELLOW (At Risk)
ELSE:                                    → RED    (Non-Compliant)
```

Certificates affect the colour only through a requirement that grades them.
A certification requirement whose latest matching certificate has expired is
graded `expired`, which is unmet and lowers `pct`. The certificate counts
(`certs_expired`, `certs_expiring_soon`) are reported for information on the
card's Expiring Soon tile and do not set the colour.

### Example: Three Members, Three Statuses

Riverside FD has 4 active requirements for the year and no compliance
profiles, with the default thresholds (100% compliant, 75% at risk). Here is
where Maria, Jake, and Tom stand on October 15:

**Maria Torres** has completed all 4 requirements. One of her two
certifications expires in 60 days:

```
requirements_met = 4, requirements_total = 4 → pct = 100.0
100.0 ≥ 100 (compliant)                       → GREEN (Compliant)
```

Her expiring certificate shows as "1" on the Expiring Soon tile; it does not
turn her yellow, because nothing she is graded on has lapsed.

**Jake Nguyen** has met 3 of 4 requirements. He still needs 6 more
continuing-education hours to finish the annual hours requirement:

```
requirements_met = 3, requirements_total = 4 → pct = 75.0
75.0 < 100 (compliant); 75.0 ≥ 75 (at risk)   → YELLOW (At Risk)
```

**Tom Raines** has met 2 of 4. One of the two he has not met is the EMT
certification requirement, whose certificate expired last month:

```
requirements_met = 2, requirements_total = 4 → pct = 50.0
50.0 < 75 (at risk)                           → RED (Non-Compliant)
```

Tom's expired certificate counts once, through the EMT requirement it fails.
Had the department set its at-risk threshold to 50%, Tom would read yellow
on the card, as he does on the matrix, and the tile would still say
"(1 expired)".

### Edge Case: What if Carla Has Both an Expiring and an Expired Cert?

Carla Mitchell holds two certifications: a Paramedic cert that expired
last week and an ACLS cert expiring in 45 days. The tile shows "1" expiring
and "(1 expired)" either way. Her colour depends on what grades her:

- If a Paramedic certification requirement grades her, it reads `expired`,
  which is unmet and lowers her percentage. She is red only if that takes
  her below the at-risk threshold.
- If no requirement grades the Paramedic cert — or a renewal has replaced
  the expired record, since the grader reads the latest matching record —
  it does not affect her colour.
- The ACLS cert is still valid, so it never lowers her standing.

**The tile and the colour agree on a lapsed certificate.** Since 2026-12-14
(#5270, §2b) the grader reads a certificate's expiry against the
department's real date even when the current month is left out of
compliance, so a certificate that lapsed earlier this month is graded expired
at once, as the tile counts it. Before, it was graded completed until the
month ended. A certificate is in force through its last day, on the tile and in
the grade alike.

### Output Fields

| Field                   | Type    | Description                                                                           |
| ----------------------- | ------- | ------------------------------------------------------------------------------------- |
| `requirements_met`      | integer | Requirements that grade the member and are completed                                  |
| `requirements_total`    | integer | Requirements that grade the member (profile-narrowed, applicable, not in catch-up)    |
| `certs_expiring_soon`   | integer | Certificate records expiring within 90 days (informational)                           |
| `certs_expired`         | integer | Certificate records past expiration, including any a renewal replaced (informational) |
| `compliance_status`     | string  | `green`, `yellow`, `red`, `not_applicable`, or `exempt`                               |
| `compliance_label`      | string  | `Compliant`, `At Risk`, `Non-Compliant`, `Not Applicable`, or `Exempt`                |
| `hours_this_year`       | float   | Total training hours completed in the current year                                    |
| `active_certifications` | integer | Count of non-expired certifications                                                   |

**Source:** `GET /training/compliance-summary/{user_id}`
(`backend/app/api/v1/endpoints/training.py`)

---

## 2. Requirement Progress Evaluation

Each training requirement is evaluated individually. The evaluation method
depends on the requirement type.

> **One grader decides met and expired** _(2026-11-21)_. The rules below are
> applied once, in `app/services/training_compliance.py`. My Training and the
> officer's member view (`TrainingService.evaluate_requirement_detail`) take
> the status from it and keep only their display figures (progress bar,
> monthly average, due date). Requirement progress
> (`check_requirement_progress`, which feeds the user training report and the
> MCP progress tool) is built from that detail and follows the
> include-current-month setting. Before this, each kept its own copy of the
> rules, and they disagreed with the matrix: a certification never held read
> "Expired — Renew ASAP", one logged hour met a zero-hour target, and an
> unrelated certificate outside a biannual window lapsed the requirement.

### 2a. Hours-Based Requirements

The most common type. A member must accumulate a target number of training
hours within an evaluation period.

```
completed_hours = SUM(record.hours_completed)
    WHERE record.user_id = member
      AND record.status = COMPLETED
      AND record.completion_date BETWEEN period_start AND period_end
      AND record matches requirement filters (training_type, course_id)

required_hours = requirement.required_hours (adjusted for waivers, see §4)

percentage = (completed_hours / required_hours) × 100
is_complete = completed_hours >= required_hours
```

**Requirement filters applied in order:**

1. `training_type` — if the requirement specifies a type, only records of
   that type count
2. `required_courses` — if the requirement lists specific course IDs, only
   those course records count
3. `category_ids` — if the requirement specifies category IDs, records with
   matching `course_id` count

**Every 2 Years:** a lapsed certificate overrides the hours — see
[Biannual Requirements](#biannual-requirements).

**Possible double credit counts twice until an officer decides**
_(2026-11-23)_. Finalizing a Training event writes the attendee their own
record and never merges it into a self-report, an imported record or a hand-entered record of the
same class. When the two share the event's day and the same library course or
the same name (case, spacing and punctuation ignored), the pair is flagged
under **Records → Possible Double Credit**, but both records stay `COMPLETED`
and both are summed above. The sum drops to one record only when an officer
voids the other; **Keep both** leaves both counted on purpose. Nothing in the
calculation de-duplicates a pair on its own.

**The monthly average shown beside the total** _(2026-11-20)_. My Training's
requirement card and the Compliance Matrix detail lead an hours requirement
with the member's average against the department's monthly pace, from one
function, `training_compliance.monthly_pace`:

```
active_share(m) = 1 - waived_share(m)        (0 for a wholly excused month,
                                              1 for a month nothing excused)
active_months   = months in the window, through the as-of date, with
                  active_share > 0
monthly_average = SUM(hours in active_months) / SUM(active_share)
                  (null when every month so far was wholly excused)
monthly_needed  = requirement.required_hours (unadjusted) / months in the
                  whole window
```

**A year-crossing window** _(2026-12-14, #5247 and #5250)_. A custom annual
window such as November to January stays open after January so a late
completion still counts (`_get_custom_annual_window`), but the target is owed
for the months the requirement names. `proration_window()` returns that cycle
(start through the end month after it) for an annual, non-rolling requirement
whose end month is before its start month, and leave proration, excused months
and `monthly_needed` use it: November to January is three months. Records are
still counted over the whole stretched window. A month row after the cycle
adds its hours to `monthly_average` but not a month, so an empty gap month
does not drag the average down. Before, on 1 February a member on leave all
December went from owing 8 of 12 hours to 11 of 12, and a member on pace
(4 of 4 a month) read 2.67.

Hours earned in a wholly excused month stay in `completed_hours` but are left
out of the average, which measures the member's pace while active. **A partly
excused month** _(2026-11-23)_ counts for its unexcused share with all of its
hours — a half-excused month is half a month — because hours cannot be split
by the day; the average can read slightly high for it. Before, any excused
month, however little of it was excused, was left out. The officer's monthly
breakdown applies the same weighting to shift and call requirements, which
have no server average. The waiver
does not lower `monthly_needed`: leave reduces what a member owes, not the
pace the department set. Both figures are display only; `is_complete` above
still decides the status.

```
Maria: annual 72 hours, Jan–Dec window, as of Oct 15 (10 months, none excused)
  completed_hours = 69           → 69 of 72, in progress
  monthly_average = 69 / 10 = 6.9
  monthly_needed  = 72 / 12 = 6  → card reads "6.9/6 hrs/mo avg", "69/72 hrs total"
```

#### Example: Maria vs. Jake on Annual Hours

Riverside FD requires **36 hours of continuing education** per year
(Jan 1 – Dec 31, 2025). The requirement has
`training_type = continuing_education`.

**Maria Torres** completed the following CE sessions in 2025:

| Date   | Course                     | Type                 | Hours |
| ------ | -------------------------- | -------------------- | ----- |
| Feb 12 | Hose Operations Drill      | continuing_education | 4.0   |
| Mar 22 | Hazmat Awareness Refresher | continuing_education | 8.0   |
| May 10 | Live Fire Exercise         | continuing_education | 6.0   |
| Jun 14 | Vehicle Extrication        | continuing_education | 4.0   |
| Aug 03 | Search & Rescue Scenarios  | continuing_education | 6.0   |
| Sep 18 | Ladder Operations          | continuing_education | 4.0   |
| Oct 05 | EMS Refresher Lecture      | continuing_education | 4.0   |

```
completed_hours = 4 + 8 + 6 + 4 + 6 + 4 + 4 = 36.0
required_hours  = 36.0
percentage      = (36.0 / 36.0) × 100 = 100.0%
is_complete     = 36.0 >= 36.0 → true
```

Maria has exactly met the requirement.

**Jake Nguyen** started in March and has fewer records:

| Date   | Course                     | Type                 | Hours |
| ------ | -------------------------- | -------------------- | ----- |
| Mar 22 | Hazmat Awareness Refresher | continuing_education | 8.0   |
| May 10 | Live Fire Exercise         | continuing_education | 6.0   |
| Jul 19 | Pumper Operations          | continuing_education | 4.0   |
| Sep 18 | Ladder Operations          | continuing_education | 4.0   |
| Oct 01 | Forcible Entry Drill       | skills_practice      | 3.0   |

Note: Jake's October 1 drill is `skills_practice`, not `continuing_education`.
Because the requirement filters on `training_type = continuing_education`,
that 3-hour session does **not** count.

```
completed_hours = 8 + 6 + 4 + 4 = 22.0   (skills_practice excluded)
required_hours  = 36.0
percentage      = (22.0 / 36.0) × 100 = 61.1%
is_complete     = 22.0 >= 36.0 → false
```

Jake still needs 14 more CE hours before December 31.

### 2b. Certification Requirements

A member must hold a valid (non-expired) certification.

```
matching = completed records that match the requirement (rules below)
latest   = the matching record with the latest completion_date

is_complete = latest exists
              AND (latest.expiration_date IS NULL
                   OR latest.expiration_date >= real_today)
status      = "expired" when latest exists and has expired
```

`real_today` is the department's actual date, not the as-of date of §3
_(owner decision D2, 2026-12-14, #5270)_. With the current month excluded, a
certificate that lapsed on the 3rd of this month is expired from the 4th;
before, it was read against the end of last month and stayed completed until
the month ended. The same date is used by the fallback branch and the
every-2-years lapsed-certificate check below, in both the shared grader and
My Training's requirement detail; the Compliance Matrix measures a cell's
expiry from the department's today rather than the cell's `as_of`.

Certification matching considers:

- a course linked on the requirement (`required_courses`)
- `training_type` match (if the requirement specifies one)
- the requirement's name, by **match key** — **legacy records only**: a
  record completed on or before the requirement's `name_match_until` (an
  undated record by when it was entered) whose stored `match_key` equals the
  key of the requirement's name. That date is the day the installation
  upgraded past migration `60aaf273de27`, set on the requirements that existed
  then; requirements created since never match by name. A key is the text
  with case, spacing and punctuation removed (NFKC, Unicode case folding,
  letters and digits only — `app/utils/training_match_key.py`), so "c.p.r."
  matches "CPR" and "CPR Refresher" does not. Until 2026-11-04 this was a
  substring test.
- `registry_code` at the **start** of `certification_number`, by key: the
  record's stored `certification_key` begins with the code's key ("NFPA 1001"
  matches "NFPA-1001-0042"). Until 2026-11-04 the code could appear anywhere.

**How the card shows it** _(2026-11-21)_. My Training and the officer's view
of a member show a certification requirement as a state rather than "1/1" or
"0/1": **On file** (with "Expires _date_" when the graded certificate has
one), **Expired** (with its expiry date), or **Not recorded** when no
matching certificate exists. The requirement detail's `expiry_date` field is
the graded certificate's expiration date.

#### Example: Carla vs. Tom on EMT Certification

Riverside FD has a requirement: **"EMT Certification"**
(`requirement_type = certification`, `training_type = certification`,
`registry_code = "NREMT"`).

**Carla Mitchell** holds:

| Course Name             | Cert Number   | Expiration   |
| ----------------------- | ------------- | ------------ |
| Paramedic Certification | NREMT-P-88421 | Nov 30, 2025 |

The system checks:

1. Training type matches (`certification` = `certification`)
2. Requirement name "EMT Certification" has the same key as
   "Paramedic Certification"? No. However:
3. Does "NREMT-P-88421" begin with registry code "NREMT"? **Yes**

Match found. Expiration date Nov 30, 2025 >= today Oct 15, 2025 → **valid**.
Carla passes this requirement.

**Tom Raines** holds:

| Course Name             | Cert Number   | Expiration   |
| ----------------------- | ------------- | ------------ |
| EMT-Basic Certification | NREMT-B-67230 | Sep 30, 2025 |

Match via registry code "NREMT" in "NREMT-B-67230" — yes. But the
expiration date Sep 30, 2025 < today Oct 15, 2025 → **expired**.
Tom fails this requirement.

### 2c. Shifts / Calls Requirements

A member must complete a minimum number of shifts or calls.

**Shifts are counted from shifts worked (2026-10-06, owner decision
"shifts-three-sources").** A `shifts` requirement used to be counted three
ways: the training screens counted every completed _training record_ in the
window (or every record of the requirement's training type) as a shift, the
scheduling Shift Compliance report counted attendance rows whether or not the
shift had been closed out, and a training program counted shift completion
reports. The department chose `ShiftAttendance` — the measured figure the hours
reports already use — as the one source. One shift worked is:

- an attendance row on one of the department's own shifts that an officer has
  **finalized** (the rule the member hours report and My Hours apply before
  hours become credit), or
- a **counted** external shift logged on another jurisdiction's apparatus
  (a rejected one counts for nothing),

dated by the shift's date and counted inside the requirement's own window
(frequency window narrowed by any freshness cutoff, as of the requirement's
cut-off — exactly the window a training record is held to). The requirement's
`training_type`, if any, does not filter shifts: a shift has none. The shared
code is `load_credited_shift_dates` and `credited_shifts_in_window` in
`app/services/training_compliance.py`; every grader — the compliance matrix,
the dashboard percentage, the Department Compliance card, the period roster,
the profile card, My Training, `/training/requirements/progress` (and the MCP
tool on it), the annual and monthly reports, the
compliance exports and forecast, and the scheduling Shift Compliance report —
reads it.

`shift_credited` decides it. It defaults on for a `shifts` requirement (and the
2026-10-05 migration set it on every existing one). An officer who unticks
"Shift attendance satisfies this requirement" keeps that requirement on
training records on every screen instead, and it stays off the Shift
Compliance report, as before. `calls` requirements still count matching
training records.

**A shift-credited `hours` requirement on the Shift Compliance report**
_(2026-11-23)_ is graded by the same shared grader, with the member's credited
shift hours (`CreditedHours`, loaded by `SchedulingService._credited_shift_hours`)
in place of training records: hours of finalized attendance on the
department's own shifts, minutes of counted external shifts
(`ExternalShiftHoursService.counted_minutes_by_user_and_date`), and approved
pre-shift work on finalized shifts, each dated and counted inside
`completion_window(requirement, as_of)`. Freshness, waiver proration (leave
**and** training waivers, by the department's **Months on leave** rule),
cut-off and catch-up are the grader's own. Before, the report counted
attendance on shifts not yet finalized, used its own period, and applied a
leave-only adjustment to rolling requirements only. The training screens still
grade an hours requirement from training records.

**A requirement limited to one seat** _(2026-11-26)_ — `credited_seat` on a
shift-credited `hours` or `shifts` requirement — counts only the shifts the
member held that seat on. The seat is `member_seat_on_shift`
(`app/utils/shift_seats.py`), the member's own `ShiftAssignment` on the shift,
the same derived table Hours by Position reads. `load_credited_shift_dates`
returns each date as a `SeatedDate` carrying that seat, and
`_require_shift_dates` — which every reader of a member's shifts for one
requirement goes through — keeps only the dates in the requirement's seat.
`_credited_shift_hours` takes the seat for an `hours` row. Shifts with no seat
recorded and counted external shifts carry no seat and never count toward
one. Seats compare after `canonical_position`, case-folded, so a legacy `EMT`
assignment counts toward the `ems` seat. The seat's display name reaches each
screen as `credited_seat_label` — on every requirement in the member
requirement breakdown (`_evaluate_member_requirements`, behind My Training and
the officer's view of a member) and on the compliance matrix's requirements —
from `credited_seat_labels` in `app/services/requirement_seat.py`, which
applies the department's Position Names; null where any seat counts, and
null on an `hours` requirement, which these screens grade from training
records rather than seated shift hours.

```
shifts (shift_credited):
  count = shifts worked inside completion_window(requirement, as_of)
          [held in credited_seat, when one is set]
shifts (not shift_credited), calls:
  count = COUNT(records matching requirement filters within period)
required = requirement.required_shifts OR requirement.required_calls
    (adjusted for waivers, see §4)

is_complete = count >= required
```

A rolling `shifts` requirement's due date on My Training is anchored on the
member's latest shift worked, not on a training record.

#### Example: Maria vs. Jake on Annual Shift Requirement

Riverside FD requires **12 shifts per year** for all members.

Maria has worked 11 finalized shifts so far this year. Jake, who started in
March, has worked 7.

```
Maria:  count = 11, required = 12 → is_complete = false (11 < 12)
Jake:   count = 7,  required = 12 → is_complete = false (7 < 12)
```

Neither has completed this requirement yet with two and a half months
remaining. Maria is at 91.7% while Jake is at 58.3%. Both still have time
to finish.

### 2d. Course Completion Requirements

A member must complete all courses in a specified list.

```
required_course_ids = requirement.required_courses
completed_course_ids = {record.course_id for completed records in period}
matched = count of required_course_ids found in completed_course_ids

is_complete = matched >= len(required_course_ids)
```

**Every 2 Years:** a lapsed certificate on one of the counted completions
overrides the count — see [Biannual Requirements](#biannual-requirements).

#### Example: Jake's Probationary Coursework

Jake's probationary program includes a requirement to complete 3 specific
courses: **Firefighter Safety Orientation** (ID: `course_A`), **SCBA
Operations** (ID: `course_B`), and **Department SOGs Review**
(ID: `course_C`).

Jake has completed `course_A` and `course_B` but not yet `course_C`.

```
required_course_ids  = [course_A, course_B, course_C]
completed_course_ids = {course_A, course_B}
matched              = 2

is_complete = 2 >= 3 → false
percentage  = (2 / 3) × 100 = 66.7%
```

Jake needs to finish the SOGs Review before the period ends.

### 2e. Session Attendance Requirements

A member must attend a set percentage of the sessions linked to the
requirement (`required_attendance_pct`).

```
held     = finalized linked sessions in the window, on or before the cut-off and on or
           after the member's join date
charged  = held − sessions excused by a leave, waiver or approved request
attended = sessions whose finalized attendance credited the member

is_complete = attended meets required_attendance_pct of charged,
              or a Chief's override covers the as-of date
```

With no session held yet the requirement is not graded. With sessions held and
every one excused, the member owes nothing and the cell reads **Excused**. The
rule is `tally_session_attendance`.

### 2f. Shift-Evaluation Requirements

`evaluated_shifts`, `evaluated_calls`, `transports` and `refusals` are counted
from submitted shift evaluations, never from training records. The window and
waiver adjustment are the same as for shifts, with the target rounded down to a
whole number. An evaluation at the lowest rating can be left out of
`evaluated_shifts` (`evaluation_excludes_lowest_rating`).

### 2g. Knowledge Test Requirements

A passed online attempt from a test that counts toward the requirement meets
it, when the attempt falls inside the window. A submitted attempt that did not
pass, or one still open or awaiting review, reads in progress. Without one, the
requirement falls through to the rule below, so a paper exam recorded as a
training record still counts.

### 2h. Fallback (Other Types)

Skills evaluation, checklist, a knowledge test with no passed online attempt,
and every other type not covered above, are met by the latest completed record in the window that is
of the requirement's `training_type`; when none is, by a record matched by
name under the certification rule — on or before the requirement's
`name_match_until`, with the same match key (see Certification Matching
Rules). The upgrade past migration `bd8fc0c4a941` (2026-11-04) set that date
on the requirements of these types that existed then; before it, these types
matched any record whose course name contained the requirement's name, at any
date. With nothing completed, a matching IN_PROGRESS record reads in
progress.

**Source:** `TrainingService.check_requirement_progress()`
(`backend/app/services/training_service.py`)

---

## 3. Evaluation Period (Date Windows)

Each requirement defines a frequency that determines the date window over
which progress is measured.

| Frequency   | Period Start                                                               | Period End                                           |
| ----------- | -------------------------------------------------------------------------- | ---------------------------------------------------- |
| `annual`    | Jan 1 of requirement year (or current year)                                | Dec 31 of that year                                  |
| `quarterly` | First day of current quarter                                               | Last day of current quarter                          |
| `monthly`   | First day of current month                                                 | Last day of current month                            |
| `biannual`  | Jan 1 of the year before the requirement year (or before the current year) | Dec 31 of the requirement year (or the current year) |
| `one_time`  | No date window                                                             | All-time evaluation                                  |

### Quarter Calculation

```
quarter_month = ((today.month - 1) ÷ 3) × 3 + 1

Examples:
  January (1)   → quarter_month = 1  → Q1: Jan 1 – Mar 31
  May (5)       → quarter_month = 4  → Q2: Apr 1 – Jun 30
  August (8)    → quarter_month = 7  → Q3: Jul 1 – Sep 30
  November (11) → quarter_month = 10 → Q4: Oct 1 – Dec 31
```

### Rolling Period Requirements

Some requirements use a rolling evaluation window instead of fixed calendar
periods:

```
IF requirement.due_date_type = "rolling"
   AND requirement.rolling_period_months is set:

   period_start = the first day of the month, rolling_period_months − 1
                  months before today's month
   period_end   = today
```

The window is whole calendar months, ending with the current one
(`rolling_window`): 12 months on October 15, 2025 starts on November 1, 2024.

#### Example: Calendar Year vs. Rolling Window

Riverside FD is considering switching their 36-hour CE requirement from a
calendar-year period to a 12-month rolling window. Here is how the change
would affect Jake Nguyen on October 15, 2025.

**Calendar year** (`frequency = annual`, `year = 2025`):

```
Period: Jan 1, 2025 – Dec 31, 2025
```

Jake's training from 2024 does not count. Only his 2025 records apply.
He has 22 hours so far (see §2a).

**Rolling 12 months** (`due_date_type = rolling`, `rolling_period_months = 12`):

```
Period: Nov 1, 2024 – Oct 15, 2025
```

Now Jake's records from late 2024 (before he was even hired) would count if
he had any. He does not, so his total is still 22 hours. But for a member
like Maria, who completed a 4-hour drill on November 8, 2024, the rolling
window would capture that session while the calendar-year window would not.

```
Maria (calendar year): 36.0 hours → 100%
Maria (rolling 12 mo): 36.0 + 4.0 = 40.0 hours → 111% (capped display)
```

The rolling window is more forgiving for members who train consistently
across the calendar boundary.

#### Example: Quarterly Requirement Timing

Riverside FD also has a quarterly **EMS skills practice** requirement
(4 hours per quarter). On October 15, 2025, the current quarter is Q4:

```
quarter_month = ((10 - 1) ÷ 3) × 3 + 1 = 10
Period: Oct 1, 2025 – Dec 31, 2025
```

Maria completed a 2-hour EMS drill on September 28 (Q3). That session falls
outside Q4 and does **not** count toward the Q4 requirement. She needs to
log all 4 hours between October 1 and December 31.

Jake completed a 3-hour EMS session on October 3 (Q4). He only needs 1 more
hour this quarter.

**Source:** `get_requirement_date_window()` and `rolling_window()`
(`backend/app/services/training_compliance.py`)

### Including or Excluding the In-Progress Month (2026-05-03)

Everything above describes how _wide_ the date window is. This setting controls
where the window **ends** — at today, or at the end of last month.

Many departments hold their drills at the _end_ of each month. For those
departments, a dashboard that counts the in-progress current month makes members
look behind for up to 30 days every month, before they have even had a chance to
train. The `include_current_month` control fixes this by letting compliance be
evaluated as of an earlier "as-of" date.

| `include_current_month` | Resolved as-of date                                                 | Effect                                                                                       |
| ----------------------- | ------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `true` (default)        | `today`                                                             | The in-progress current month counts toward windows, proration, and overdue checks           |
| `false`                 | Last day of the **previous** month (`today.replace(day=1) - 1 day`) | The in-progress month is excluded; members are evaluated as they stood when this month began |

It is configured at two levels (see `COMPLIANCE_CONFIG.md` for the data model):

- **Org default** — `compliance_configs.include_current_month` (default `true`).
- **Per-requirement override** — `training_requirements.include_current_month`
  (`NULL` inherits the org default; `true`/`false` overrides).

The resolved as-of date replaces `today` wherever the date window, waiver
proration (active vs. waived months), and overdue checks are computed. One
deliberate exception: the certificate **"expiring soon" lookahead always uses
the actual current date** — the department's today, not the resolved as-of date
(e.g. `today + 90 days` in the compliance matrix) — so excluding the current
month never hides a certificate that is genuinely about to expire. Since
2026-12-14 (#5270) a certificate's **expiry** is read against the actual date
as well (§2b), so excluding the current month never keeps a lapsed one
graded as held.

A record dated after the as-of date is not counted, even where the window runs
on past it _(2026-12-14, #5268)_: an annual, quarterly or biannual window ends
on 31 December (or the quarter's end), but the hours and records summed stop
at `min(period_end, as_of)`. Before, with the current month excluded, this
month's hours still reached the total, so the month-by-month rows, which stop
at the as-of date, did not add up to it.

**Counting the excluded month** _(2026-12-15, #5335)_. With the current month
excluded, `compliance_configs.count_excluded_month` decides whether credit
dated in it counts. Every grader reads one date,
`counted_through(real_today, as_of, count_excluded_month)`:

| `count_excluded_month` | Last day counted       | Effect                                                                                      |
| ---------------------- | ---------------------- | ------------------------------------------------------------------------------------------- |
| `false` (default)      | `min(as_of, today)`    | Records, credited hours, shifts, evaluations, sessions and tests all stop at last month-end |
| `true`                 | the department's today | This month's credit counts through today; only the deadline (the as-of date) moves back     |

The cut-off for windowed records and the month rows is
`min(period_end, counted_through)`, so the rows still add up to the total.
A rolling window's end moves to the counted-through date (`credit_window`);
its start, the months it spans and waiver proration are still measured from
`as_of`. A calendar period is not stretched. A session held after the
cut-off is in the tally only once attended, so a missed one is charged only
when the month closes. Nothing dated after today counts under either value.
The setting is the **Training done in an excluded month** choice on
Compliance Settings → Thresholds; its column has migration `952e0f6eb47e`.

> This is _distinct_ from the rolling-window concept above. Rolling windows
> change how far **back** the period reaches; `include_current_month` only moves
> the **end** of the period between today and the end of last month.

#### Example: Maria's End-of-Month Drill, Two Settings

Riverside FD drills on the **last Saturday of every month**. Their monthly
24-hours-per-year CE requirement is evaluated on **October 15, 2025**, before
October's drill has happened.

Maria trained 2 hours at the **September 27** drill (the prior month's last
Saturday) and nothing yet in October.

**`include_current_month = true`** (resolved as-of = **Oct 15, 2025**):

```
Window includes October. October target is due, October hours = 0.
Maria shows a gap for the current month and is flagged at-risk,
even though Riverside's October drill is still 10 days away.
```

**`include_current_month = false`** (resolved as-of = **Sep 30, 2025** —
last day of the previous month):

```
Window stops at the end of September. October is not yet evaluated.
Maria's September 27 drill (2 hours) counts; she is compliant for the
period that has actually closed. October is reassessed on Nov 1.
```

Now contrast a member who **only** trains mid-current-month. Jake logged a
3-hour session on **October 3, 2025** but had nothing in September.

| Setting | As-of date   | Does Jake's Oct 3 session count?                                                   |
| ------- | ------------ | ---------------------------------------------------------------------------------- |
| `true`  | Oct 15, 2025 | **Yes** — the current month is in the window                                       |
| `false` | Sep 30, 2025 | **No** — Oct 3 is after the as-of date; it counts once the window includes October |

So `include_current_month = false` protects members who train end-of-month from
premature at-risk flags, at the cost of not yet crediting brand-new
current-month training until the month closes. With
`count_excluded_month = true` (**Counts now**), Jake's October 3 session
counts on October 15 as well; the as-of date, and so the deadline, is still
September 30.

**Edge case:** an organization with **no** `compliance_configs` row is treated as
`include_current_month = true` (the current month is included), preserving the
pre-2026-05 behavior.

**Source:** `resolve_as_of_date()` / `effective_include_current_month()`
(`backend/app/services/training_period.py`),
`get_org_include_current_month()`
(`backend/app/services/training_compliance.py`)

---

## 4. Waiver Adjustments

When a member has an active waiver (training waiver or leave of absence),
their required targets are reduced proportionally.

### 4a. Data Sources

Waivers come from two database tables:

| Table                      | Scope                                    |
| -------------------------- | ---------------------------------------- |
| `training_waivers`         | May target specific requirement IDs      |
| `member_leaves_of_absence` | Applies to **all** training requirements |

Both are merged into a unified `WaiverPeriod` for calculation purposes. A
Chief's override of a session-attendance requirement
(`training_requirement_overrides`) is loaded the same way, for the one
requirement it names.

### 4b. Counting Waived Months

How much of a month a waiver excuses is a department setting,
**Months on leave** on the compliance settings page
(`compliance_configs.leave_month_rule`, added 2026-11-02). It applies to
leaves of absence and training waivers alike, and to every hours, shift and
call and shift-evaluation requirement on every screen. Since 2026-12-24 a leave
of absence, but not a training waiver, lowers an admin hours requirement by the
same rule (see
[Leave and waiver proration](./CALCULATIONS.md#leave-and-waiver-proration)).

| Rule                         | A month partly covered by leave…                                   |
| ---------------------------- | ------------------------------------------------------------------ |
| `full_month` (default)       | is excused in full if leave covers **any** day of it               |
| `proportional` (15-day rule) | is excused by the share of its days on leave (10 of 30 days = 1/3) |
| `half` (15-day rule)         | is half excused at **15 or more** days, not at all below 15        |

Under every rule a month leave covers entirely is excused in full. Before
2026-11-02 a month was excused in full at 15 or more covered days and not at
all below that; that rule is no longer offered, and every department moved to
`full_month` with the migration.

```
For each waiver period:
  1. Skip if the waiver targets specific requirements and this requirement
     is not in that list (blanket waivers always apply)
  2. Calculate overlap with the evaluation period:
       overlap_start = MAX(waiver.start_date, period_start)
       overlap_end   = MIN(waiver.end_date, period_end)
  3. Record, per (year, month), the days the overlap covers

For each (year, month) touched:
  covered_days  = days covered, overlaps merged so no day counts twice
  days_in_month = days of that month inside the evaluation window
  share         = by the rule above (0, a fraction, or 1)

waived_months = count of months with share > 0
waived_share  = sum of the shares
```

Overlapping waivers are automatically deduplicated — two waivers covering
the same days count those days once. Each month also records whether a leave
of absence or a training waiver covered it, so the screens can say "on leave"
only where a leave is the reason.

Training completed during an excused month still counts toward the total.
The monthly breakdown lists it under a **Leave** (or **Waived**) label, so
the leave and the hours earned during it are both on the record.

### 4c. Adjusting the Required Target

```
total_months  = months in evaluation period
                = (end.year - start.year) × 12 + (end.month - start.month) + 1

active_months = MAX(total_months - waived_share, 0)

adjusted_required = base_required × (active_months / total_months)
```

For a year-crossing annual window the evaluation period here is the
configured cycle from `proration_window()`, not the window stretched to keep
late completions counting (see "A year-crossing window" in §2a).

**A wholly excused period is met, shown as Excused** (owner decisions
2026-11-30 and 2026-12-01). When `fully_excused` finds every month of the
period excused, the grader does not apply the formula above, whose floor of
one active month would still leave a share owed. It returns `completed` with
`excused = True` for an hours, shifts, calls or evaluation requirement, and
for a session-attendance requirement whose held sessions were all excused.
It counts as met in the percentage and standing; the screens read
**Excused**, never met.

Shift and call targets are counted in whole units, so their adjusted target
is **rounded down** (owner decision 2026-11-02): 3 shifts a year with half a
month excused is 2.875, so 2 are owed. A target that rounds down to 0 is met.
Hours targets keep two decimals.

> **Rolling windows** span exactly `rolling_period_months` calendar months, the
> current one included, and `total_months` is that number, so waived months can
> never exceed it.

> **Permanent waivers (2026-02-24):** Waivers with no end date (permanent) use a far-future sentinel (9999-12-31) internally. The overlap calculation naturally caps at `period_end`, so only months within the evaluation period are counted as waived.

### Example: Danielle's Maternity Leave vs. Maria (No Leave)

Danielle Brooks was on maternity leave from **March 10 to July 25, 2025**.
The department created a leave of absence, which automatically generated a
blanket training waiver for the same dates. Both Danielle and Maria are
evaluated against the **36 hours/year** CE requirement.

**Step 1: Count Danielle's waived months**

| Month | Waiver Coverage | Days Covered | Waived? |
| ----- | --------------- | ------------ | ------- |
| March | Mar 10 – Mar 31 | 22           | Yes     |
| April | Apr 1 – Apr 30  | 30           | Yes     |
| May   | May 1 – May 31  | 31           | Yes     |
| June  | Jun 1 – Jun 30  | 30           | Yes     |
| July  | Jul 1 – Jul 25  | 25           | Yes     |

Waived months = 5

**Step 2: Adjust Danielle's requirement**

```
total_months     = 12  (Jan – Dec)
active_months    = 12 - 5 = 7
adjusted_required = 36 × (7 / 12) = 21.0 hours
```

**Step 3: Compare**

| Member   | Required Hours | Completed Hours | Percentage | Met? |
| -------- | -------------- | --------------- | ---------- | ---- |
| Maria    | 36.0           | 36.0            | 100%       | Yes  |
| Danielle | 21.0           | 18.0            | 85.7%      | No   |

Danielle's bar is significantly lower — 21 hours instead of 36 — but she
still has 3 more hours to complete. Without the waiver, she would need to
make up all 36 hours even though she was away for nearly half the year.

### Example: Sam's Targeted Military Waiver

Sam Kowalski was deployed from **February 1 to May 31, 2025**. His training
officer created a waiver targeting only the **annual CE hours** and **shift
attendance** requirements (IDs: `req_hours` and `req_shifts`). The
department decided Sam's **EMT certification** requirement should not be
waived because he could renew it remotely.

Riverside FD has 4 requirements. Here is how Sam's waivers apply to each:

| Requirement            | ID           | Waiver Applies? | Why                         |
| ---------------------- | ------------ | --------------- | --------------------------- |
| CE Hours (36/yr)       | `req_hours`  | Yes             | Listed in `requirement_ids` |
| Shift Attendance       | `req_shifts` | Yes             | Listed in `requirement_ids` |
| EMT Certification      | `req_cert`   | No              | Not in `requirement_ids`    |
| EMS Skills (quarterly) | `req_ems`    | No              | Not in `requirement_ids`    |

**Waived months for `req_hours` and `req_shifts`:**

- Feb: Feb 1–28 = 28 days → waived
- Mar: Mar 1–31 = 31 days → waived
- Apr: Apr 1–30 = 30 days → waived
- May: May 1–31 = 31 days → waived
- Waived months = 4

**CE Hours adjustment:**

```
adjusted_required = 36 × (MAX(12 - 4, 1) / 12) = 36 × (8/12) = 24.0 hours
```

**Shift Attendance adjustment (12 shifts/year):**

```
adjusted_required = 12 × (8 / 12) = 8 shifts
```

Sam needs 24 CE hours and 8 shifts instead of 36 hours and 12 shifts. His
EMT certification and quarterly EMS requirements remain at their original
targets.

### Edge Case: A Partly Covered Month

What if Sam's deployment ended on **May 14** instead of May 31? May has 14
of its 31 days covered, and the department's rule decides what that means:

| Rule           | May excused | Waived share | CE hours owed        | Shifts owed (12/yr)     |
| -------------- | ----------- | ------------ | -------------------- | ----------------------- |
| `full_month`   | all         | 4            | 36 × 8/12 = 24.0     | 12 × 8/12 = 8           |
| `proportional` | 14/31       | 3.45         | 36 × 8.55/12 = 25.65 | 12 × 8.55/12 = 8.55 → 8 |
| `half`         | none (< 15) | 3            | 36 × 9/12 = 27.0     | 12 × 9/12 = 9           |

Ending May 15 instead changes only the `proportional` row (15/31 of May)
and the `half` row (now half of May: 36 × 8.5/12 = 25.5 hours, 8.5 → 8
shifts).

### Edge Case: Overlapping Waivers

Suppose Danielle also had a short-term medical waiver (ankle injury) from
**June 20 to July 10** that overlapped with the tail end of her maternity
leave (which ended July 25). The system counts June and July as waived
months only once:

```
Maternity leave covers June fully → June waived
Medical waiver also covers June 20-30 → those days already counted
Maternity leave covers July 1-25 → July waived
Medical waiver covers July 1-10 → those days already counted

Waived months = still 5  (Mar, Apr, May, Jun, Jul)
```

The overlapping waivers do not double-count any month.

### Requirement-Specific vs. Blanket Waivers

- **Blanket waiver** (`requirement_ids = null`): Applies to every
  requirement during the waiver period.
- **Targeted waiver** (`requirement_ids = ["req_1", "req_3"]`): Only
  adjusts the listed requirements. Other requirements are unaffected.

**Source:** `training_waiver_service.py`
(`backend/app/services/training_waiver_service.py`)

---

## 5. Certification Expiration & Alerts

The system monitors certification expiration dates and sends tiered alerts.

### 5a. Expiration Classification

| Condition                                     | Classification |
| --------------------------------------------- | -------------- |
| `expiration_date > today + 90 days`           | Current        |
| `today <= expiration_date <= today + 90 days` | Expiring Soon  |
| `expiration_date < today`                     | Expired        |

### Example: Classifying Three Members' Certifications

On October 15, 2025:

| Member | Certification | Expiration   | Days Until | Classification |
| ------ | ------------- | ------------ | ---------- | -------------- |
| Maria  | EMT-B         | Jun 15, 2027 | +608       | Current        |
| Carla  | Paramedic     | Nov 30, 2025 | +46        | Expiring Soon  |
| Tom    | EMT-B         | Sep 30, 2025 | -15        | Expired        |

- Maria's cert is more than 90 days out → **Current**, no alerts
- Carla's cert is within 90 days → **Expiring Soon**, alerts triggered
- Tom's cert is past due → **Expired**, escalation triggered

### 5b. Alert Tiers

Alerts are sent at decreasing intervals as expiration approaches:

| Days Until Expiration | Recipients                       | Channels           |
| --------------------- | -------------------------------- | ------------------ |
| 90 days               | Member only                      | In-app, email      |
| 60 days               | Member only                      | In-app, email      |
| 30 days               | Member + training officer        | In-app, email + CC |
| 7 days                | Member + training + compliance   | In-app, email + CC |
| Expired               | Member + all escalation officers | In-app, email + CC |

Each tier is sent only once (tracked by `alert_*_sent_at` timestamps on
the record). During each daily run, the system processes one tier per
certification — the most urgent tier that hasn't been sent yet. A reminder
whose email fails is retried on the next three daily runs, without a second
in-app notice. The CC is sent even when the member has turned these emails off;
the officers are then the only recipients. Changing the record's expiration
date clears the timestamps, so the tiers start again for the new date
_(all 2026-12-23)_.

#### Example: Carla's Alert Timeline

Carla's Paramedic certification expires November 30, 2025. Here is the
alert schedule:

| Alert Date   | Days Left | Tier    | Recipients                           |
| ------------ | --------- | ------- | ------------------------------------ |
| Sep 1, 2025  | 90        | 90-day  | Carla only                           |
| Oct 1, 2025  | 60        | 60-day  | Carla only                           |
| Oct 31, 2025 | 30        | 30-day  | Carla + Lt. Davis (training officer) |
| Nov 23, 2025 | 7         | 7-day   | Carla + Lt. Davis + Chief Warren     |
| Dec 1, 2025  | expired   | Expired | Carla + all escalation officers      |

If Carla renews her certification before November 30 and a new training
record is created with an updated expiration date, the system stops sending
further alerts. Any alerts already sent remain in the log but no new tiers
fire.

If Carla misses the deadline and the cert expires on November 30, the system
sends the expired escalation on December 1 (the first daily run after
expiration). Lt. Davis, Chief Warren, and the compliance officer all receive
the notification with instructions to follow up.

### 5c. Expired Escalation

When a certification has already expired and `escalation_sent_at` is null:

- In-app notifications sent to member and escalation officers (training,
  compliance, chief)
- Email sent to member's primary and personal email
- CC'd to training + compliance officers

### 5d. Auto-Calculated Expiration Dates

When a training record is created without an explicit expiration date and
the course defines `expiration_months`:

```
base_month = completion_date.month - 1 + expiration_months
year  = completion_date.year + (base_month ÷ 12)
month = (base_month % 12) + 1
day   = MIN(completion_date.day, last_day_of(year, month))

expiration_date = date(year, month, day)
```

#### Example: Tom Renews His EMT

Tom completes his EMT-Basic recertification on **October 20, 2025**. The
EMT-B course defines `expiration_months = 24`.

```
base_month = 10 - 1 + 24 = 33
year       = 2025 + (33 ÷ 12) = 2025 + 2 = 2027
month      = (33 % 12) + 1 = 9 + 1 = 10
day        = MIN(20, 31) = 20

expiration_date = October 20, 2027
```

If Tom had completed it on **January 31, 2025** with a 1-month expiration
(hypothetical):

```
base_month = 1 - 1 + 1 = 1
year       = 2025 + (1 ÷ 12) = 2025
month      = (1 % 12) + 1 = 2
day        = MIN(31, 28) = 28   (Feb 2025 has 28 days)

expiration_date = February 28, 2025
```

The system adjusts for shorter months so the date is always valid.

**Source:** `cert_alert_service.py`
(`backend/app/services/cert_alert_service.py`)

---

## 6. Compliance Matrix

The compliance matrix provides a grid view: members (rows) × requirements
(columns), with a status for each cell.

### Cell Statuses

| Status        | Meaning                                                                                                                                                                                                                |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `completed`   | Requirement fully met within the evaluation period. With `excused` true _(2026-12-01)_, met because the whole period (or every held session) was excused: the cell reads **Excused** in a neutral colour, never as met |
| `in_progress` | Some progress but not yet fully met                                                                                                                                                                                    |
| `not_started` | No relevant records found                                                                                                                                                                                              |
| `expired`     | Had a certification but it has expired                                                                                                                                                                                 |
| `catch_up`    | Existing member, requirement not yet met, still inside its `existing_member_deadline` (see [Grandfathering](#grandfathering-existing-members-2026-10-03)). Left out of both sides of the member's standing             |

### Evaluation by Requirement Type

**Hours:**

```
total_hours = SUM(matching records' hours within period)
required = adjusted for waivers

IF biannual AND the counted record with the
   latest expiry date has expired      → "expired"
IF total_hours >= required             → "completed"
IF total_hours > 0                     → "in_progress"
ELSE                                   → "not_started"
```

**Certification:**

```
matching = records matched by training_type, name, or registry_code
IF matching AND latest is not expired  → "completed"
IF matching AND latest is expired      → "expired"
ELSE                                   → "not_started"
```

**Shifts / Calls:**

```
count = shifts worked in the window (shift-credited shifts, §2c)
     OR COUNT(matching records within period) (calls, other shifts)
required = adjusted for waivers

IF count >= required  → "completed"
IF count > 0          → "in_progress"
ELSE                  → "not_started"
```

**Courses:**

```
matched = count of required courses found in completed records (in window)
IF biannual AND the counted record with the
   latest expiry date has expired     → "expired"
IF matched >= total required courses  → "completed"
IF matched > 0                        → "in_progress"
ELSE                                  → "not_started"
```

### Example: Riverside FD Compliance Matrix (October 15, 2025)

The training officer pulls up the compliance matrix for Station 7. The
department has 4 active requirements. Danielle's CE hours and shift targets
are waiver-adjusted (shown in parentheses).

```
                   CE Hours    EMT Cert    Shifts      EMS Skills
                   (36/yr)     (cert)      (12/yr)     (4 hrs/qtr)
                   ─────────   ─────────   ─────────   ─────────
Maria Torres       completed   completed   in_progress completed
Jake Nguyen        in_progress completed   in_progress in_progress
Danielle Brooks    in_progress completed   in_progress completed
  (waiver adj.)    (21 hrs)    (no adj.)   (7 shifts)  (no adj.)
Sam Kowalski       in_progress completed   completed   not_started
  (waiver adj.)    (24 hrs)    (no adj.)   (8 shifts)  (no adj.)
Tom Raines         in_progress expired     in_progress not_started
Carla Mitchell     completed   completed   completed   completed
```

**How each cell is determined — selected highlights:**

**Maria / Shifts = `in_progress`:**
Maria has 11 of 12 required shifts. 11 > 0 but 11 < 12 → `in_progress`.

**Danielle / CE Hours = `in_progress`:**
Danielle's requirement is adjusted from 36 to 21 hours (5 months waived).
She has 18 hours completed. 18 > 0 but 18 < 21 → `in_progress`.

**Tom / EMT Cert = `expired`:**
Tom has a matching EMT-B record, but expiration_date (Sep 30) < today
(Oct 15) → `expired`.

**Sam / EMS Skills = `not_started`:**
Sam has no EMS skills practice records in Q4 (Oct 1 – Dec 31). He returned
from deployment in June but has not logged any Q4 EMS training yet →
`not_started`.

**Sam / Shifts = `completed`:**
Sam's shift requirement was waiver-adjusted from 12 to 8 shifts. He has
completed 9 shifts since returning in June. 9 >= 8 → `completed`.

### Member Completion Percentage

Each member row shows an overall `completion_percentage`:

```
completed_count = number of "completed" cells for the member
completion_percentage = (completed_count / total_requirements) × 100
```

**Applied to the matrix above:**

| Member          | Completed Cells | Total | Completion % |
| --------------- | --------------- | ----- | ------------ |
| Maria Torres    | 3               | 4     | 75%          |
| Jake Nguyen     | 1               | 4     | 25%          |
| Danielle Brooks | 2               | 4     | 50%          |
| Sam Kowalski    | 2               | 4     | 50%          |
| Tom Raines      | 0               | 4     | 0%           |
| Carla Mitchell  | 4               | 4     | 100%         |

Note that `expired` and `in_progress` cells do **not** count toward
`completed_count`. Only cells with `completed` status contribute.

**Source:** `GET /training/compliance-matrix`
(`backend/app/api/v1/endpoints/training.py`)

---

## 7. Edge Cases & Special Handling

### Division by Zero Protection

- A requirement with **no positive target** — `required_hours = 0`, no shifts
  or calls target, or a courses requirement with no course linked — is
  **never met**. It reads not started, or in progress once something matching
  is logged, at 0%. (A shifts or calls target that leave prorates down to
  zero is different: the member owes nothing for the window and it reads
  met.) Until 2026-11-21
  My Training counted one logged hour as meeting a zero-hour target while the
  matrix did not.
- If `total_months = 0`, no adjustment is applied (original requirement
  stands).
- `active_months` is never negative. It has no floor of one month (owner
  decision 2026-12-15, TR2-5): a period excused in full owes nothing and
  reads **Excused**, and a target that prorates to zero is met.
- A department with **no active requirements** still gets 100 from
  `compute_org_compliance_pct` — arithmetically true — but no screen shows it
  _(2026-09-29)_. Callers check `count_active_requirements()` first: the
  Training Officer Dashboard's compliance widget reads **Not set up**, the
  administration hub's metric "no requirements set up yet", and the admin
  summary withholds the figure. An empty set is not a passing set.

#### Example: Zero-Hour Requirement

Riverside FD creates a new continuing-education requirement mid-year with
`required_hours = 0` (they plan to set the value later). In the meantime,
nobody meets it: a zero target is a misconfiguration, not a free pass, so
every graded member reads it as not met and their standing counts it against
them. Set the real target, or deactivate the requirement until it is known.

### Biannual Requirements

A `biannual` ("Every 2 Years") requirement is measured over two calendar
years: the requirement's year and the year before it, or this year and last
when it names none (`biannual_window`). What else applies depends on the type.

- **Certification** requirements ignore the window, as every certification
  requirement does: the latest matching certificate is judged on its expiry
  date (§2b).
- **Hours and Courses** requirements are often recertifications, so a lapsed
  certificate fails them whatever the count says. Among the records the
  requirement counts in its window, the one with the latest expiration date
  is read; if that date is before the department's real date (not the as-of
  date, since 2026-12-14), the status is `expired`.
  Records outside the window are not looked at. This rule is one function,
  `training_compliance.lapsed_biannual_certificate`, which the compliance
  grader, My Training's requirement detail and the requirement-progress check
  all call (2026-11-21). Before, My Training read every completed record of
  the training type, in or out of the window, for hours, and had no check at
  all for courses, so it could disagree with the matrix in either direction.

#### Example: Biannual CPR Certification

Riverside FD has an every-2-years CPR **certification** requirement. The
system does not ask "did you complete CPR training this year?" — it only asks
"do you hold a valid CPR cert right now?"

**Maria** completed CPR recertification on March 15, 2024. Her cert expires
March 15, 2026 (24-month validity). On October 15, 2025:

- Expiration (Mar 15, 2026) >= today (Oct 15, 2025) → **completed**

**Tom** completed CPR on January 10, 2023. His cert expired January 10, 2025.
Even though Tom logged 50 hours of general training this year, his CPR
requirement shows:

- Expiration (Jan 10, 2025) < today (Oct 15, 2025) → **expired**

Tom must recertify.

#### Example: Biannual EMT Refresher Hours

Riverside also has an every-2-years **hours** requirement: 40 hours of EMT
refresher (training type `refresher`) in 2024–2025.

**Jake** logged 44 refresher hours in 2024–2025. One of those records, his EMT
refresher from February 2024, carries an expiration date of February 28, 2025. On October 15, 2025:

- 44 ≥ 40, but the counted record with the latest expiry (Feb 28, 2025) has
  lapsed → **expired**, on the matrix and on My Training alike.

**Ana** also logged 44 refresher hours in 2024–2025, none carrying an expiry date.
Her only dated refresher record is from 2022, with a certificate that lapsed in 2023. It is outside the window, so it is not read:

- 44 ≥ 40 → **completed**. (Before 2026-11-21, My Training read the 2022
  record and showed her expired while the matrix showed her met.)

### A Partly Covered Month

How a month that leave covers only partly is counted is the department's
**Months on leave** setting (section 4b). Under the default, `full_month`,
any day of leave excuses the month: a leave ending September 1 excuses all of
September, and one starting July 15 excuses all of July.

#### Example: The One-Day Difference

Sam Kowalski's military deployment officially ended May 14 in one scenario
and May 15 in another. The department's annual CE requirement is 36 hours.

| Scenario    | `full_month` | `proportional`       | `half`             |
| ----------- | ------------ | -------------------- | ------------------ |
| Ends May 14 | 24.0 hrs     | 36 × 8.55/12 = 25.65 | 36 × 9/12 = 27.0   |
| Ends May 15 | 24.0 hrs     | 36 × 8.52/12 = 25.55 | 36 × 8.5/12 = 25.5 |

Under `full_month` the day makes no difference; under `half` it moves Sam's
target by 1.5 hours.

### Overlapping Waivers

Multiple waivers covering the same days are deduplicated. The system merges
the covered day ranges within each month, so overlapping waivers never
double-count a day or a month.

#### Example: Two Waivers, Same Month

Danielle has a maternity leave waiver (Mar 10 – Jul 25) and a medical
waiver for a sprained ankle (Jun 20 – Jul 10). Both cover June and July:

```
Waived set after maternity leave:  {Mar, Apr, May, Jun, Jul}
Processing medical waiver:
  Jun 20–30 → June already in set, skip
  Jul 1–10  → July already in set, skip

Final waived months = 5  (not 7)
```

Without deduplication, June and July would be double-counted, producing 7
waived months and reducing Danielle's requirement to 36 × (5/12) = 15 hours.
With deduplication, the correct result is 36 × (7/12) = 21 hours.

### Requirement Applicability

Before evaluating a requirement for a member, the system checks, in this
order (`requirement_applies_to_member` in
`backend/app/services/training_compliance.py`, shared by every screen):

1. The requirement must be `active = true` and belong to the member's
   organization, and its grandfathering dates must not exempt the member.
2. If `applies_to_all = true`, it applies regardless of anything below.
3. Otherwise, if it lists `required_membership_types`, it applies exactly
   when the member's membership type is one of them.
4. Otherwise it applies when the member's **rank** (`User.rank`, e.g.
   `captain`) is listed in `required_roles`, or the member holds a position
   whose slug is listed in `required_positions`.
5. A requirement naming none of these applies to nobody.

`required_roles` holds rank slugs, not position ids. Until 2026-10-05 the
training graders compared it against the member's position ids, which
nothing writes there, so a requirement scoped only by `required_roles`
applied to nobody on My Training, the compliance matrix, the dashboard
percentage or the annual report; only the scheduling shift-compliance report
matched the rank. All of them now match the rank, so **departments with
rank-scoped requirements see those requirements start grading the members of
that rank**, and their compliance figures change accordingly.

#### Example: Rank-Specific Requirements

Riverside FD has a **Company Officer Continuing Education** requirement with
`applies_to_all = false` and `required_roles = ["lieutenant", "captain"]`.

| Member          | Rank         | Requirement Applies? |
| --------------- | ------------ | -------------------- |
| Danielle Brooks | captain      | Yes (rank listed)    |
| Maria Torres    | firefighter  | No (rank not listed) |
| Jake Nguyen     | probationary | No (rank not listed) |

Maria and Jake are never evaluated against this requirement. It does not
appear in their compliance summary or matrix row. Danielle sees it as one
of her active requirements.

This means different members can have different `requirements_total` values.
If the department has 4 universal requirements plus 1 officer-only
requirement, Danielle's total is 5 while Maria's total is 4.

### Grandfathering Existing Members (2026-10-03)

A requirement can separate members who were already on the roster from new
ones by **join date** — `member_join_date()`: the member's `hire_date`, or the
UTC date their account was created when no hire date is recorded. Three nullable
columns on `training_requirements` drive it (all `NULL` on rows created before
migration `d058b5e7c1f4`, which keeps the old behaviour):

| Column                     | Effect                                                                                                                                                          |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `new_member_cutoff_date`   | Members who joined **before** it are existing members for this requirement                                                                                      |
| `existing_member_deadline` | With a cutoff: `NULL` → existing members are **exempt** (step 4 below). A date → they are held to it, but an unmet requirement reads `catch_up` until it passes |
| `applies_to_joined_before` | Set on the original when an edit is saved for new members only: members who joined **on or after** it are graded by the newer copy instead                      |

Applicability gains two checks after the role check above:

4. **Join date** (`requirement_applies_by_join_date`): the requirement does not
   apply if the member joined on or after `applies_to_joined_before`, or joined
   before `new_member_cutoff_date` when there is no deadline. An unknown join
   date is held to the requirement rather than silently dropped.
5. **Catch-up** (`catch_up_deadline`): for an existing member while today is on
   or before `existing_member_deadline`, an **unmet** requirement is reported as
   `catch_up` with the deadline as its due date. `tally_standing()` skips
   `catch_up` in both the met and the total counts, so it neither helps nor
   hurts the member's standing. A met requirement counts as met as usual. From
   the day after the deadline it is graded normally.

Every screen that decides who a requirement grades goes through
`requirement_applies_to_member` / `requirement_applies_to_user` with the join
date — dashboard, matrix and print view, profile card, My Training, progress
and MCP, compliance-officer report, member status, scheduling hours report,
forecast, and the CSV/PDF exports, which print N/A where a
requirement does not apply. Most reach it through
`ComplianceGrading.for_member`, which first narrows to the member's compliance
profile; the member status roster, forecast, exports and
scheduling report joined them on 2026-11-20. `tests/test_requirement_grandfathering.py` sweeps
`app/` for a call that omits it. Passing role ids through the same helper also
fixed the dashboard, matrix and member-status views, which had ignored
role-scoped requirements that My Training already enforced.

Since 2026-11-21 the compliance CSV and PDF exports also take each status cell
from `training_compliance.grade_members`, the loop the matrix uses, as of the
department's today. Their report period (1 January to today by default)
scopes only the hours and completed-record columns. Before, they graded each
requirement from the period's records alone, so a certification earned before
1 January printed **Not Met** beside a matrix showing it met.

#### Example: Riverside Raises Its Annual Hours

On **January 1, 2026** Riverside creates "Annual Live-Fire Hours" (12 h) with a
cutoff of Jan 1, 2026 and a catch-up deadline of **June 30, 2026**. Evaluated on
March 15, 2026:

| Member       | Join date          | Hours | Status        | Counts toward standing? |
| ------------ | ------------------ | ----- | ------------- | ----------------------- |
| Maria Torres | 2018 (hire date)   | 4     | `catch_up`    | No — until June 30      |
| Tom Raines   | 2015 (hire date)   | 12    | `completed`   | Yes, as met             |
| Jake Nguyen  | Feb 2, 2026 (hire) | 4     | `in_progress` | Yes, as not met         |

On July 1 Maria's cell becomes `in_progress` and counts against her. Had the
requirement no deadline, Maria and Tom would not be graded on it at all.

> **Caveat:** an imported roster with no hire dates reads every imported member
> as joining on the import day. If that day is on or after the cutoff, veterans
> are graded as new members. See KNOWN_LIMITATIONS.md.

### Certification Matching Rules

When determining if a training record satisfies a certification requirement,
the system checks (in order):

1. **Linked course** — the record's course is one of `required_courses`
2. **Training type** — record's `training_type` matches requirement's
   `training_type` (if specified)
3. **Name match** — legacy records only (on or before `name_match_until`):
   the record's `match_key` equals the key of the requirement's name
4. **Registry code** — the record's `certification_key` begins with the key
   of the requirement's `registry_code`

#### Example: Matching Ambiguity

Requirement: **"HAZMAT Operations"** (`registry_code = "HAZMAT-OPS"`), every
record completed before its `name_match_until`

| Record Course Name         | Cert Number        | Match? | How                                    |
| -------------------------- | ------------------ | ------ | -------------------------------------- |
| hazmat operations          | HO-2025-41         | Yes    | Same name key                          |
| Advanced HAZMAT Operations | AHO-2025-99        | No     | Different key (contains is not enough) |
| HAZMAT Awareness           | HAZMAT-OPS-2025-22 | Yes    | Number begins with "HAZMAT-OPS"        |
| General Safety Training    | GS-2025-88         | No     | Neither name nor code                  |

The third record ("HAZMAT Awareness") matches on registry code even though
its course name is different. This is intentional — some agencies reuse cert
number prefixes across related courses. Training officers should ensure
registry codes are specific enough to avoid false matches.

### Hours Rounding

Adjusted required hours are rounded to 2 decimal places. This prevents
floating-point comparison issues when checking completion.

#### Example: Rounding in Practice

Sam's adjusted requirement:

```
36 × (8 / 12) = 24.000000000000004   (floating point)
Rounded: 24.0
```

Without rounding, a member with exactly 24.0 completed hours might fail the
comparison `24.0 >= 24.000000000000004`. Rounding eliminates this.

**The total is compared as shown** _(owner decision 2026-12-12, #5204)_.
`meets_required_hours` (`app/utils/hours.py`) rounds the member's total to the
quarter hour before comparing it, so 473 minutes (shown 8) meets an 8-hour
target and 472 minutes (shown 7.75) does not. The target is not rounded.
Admin hours compliance grades through the same function. A training program's
completion is the exception and uses the recorded total
(`meets_recorded_hours`; owner decision 2026-12-13). See
`docs/CALCULATIONS.md`.

A more pronounced example with a 7-month active period:

```
36 × (7 / 12) = 20.999999999999996
Rounded: 21.0
```

### Leave-of-Absence Auto-Linking

When a leave of absence is created, the system automatically creates a
linked training waiver (same date range) unless the leave has
`exempt_from_training_waiver = true`. Changes to the leave's dates, type or
reason automatically update the linked waiver. Deactivating the leave also
deactivates the linked waiver.

#### Example: Danielle's Leave Changes

Danielle's maternity leave was originally entered as **March 10 – July 25**.
The system automatically created a training waiver for those same dates.

On July 10, Danielle notifies the department she is returning early on
**July 15** instead of July 25. The training officer updates the leave
end date to July 15. The linked waiver automatically updates to
Mar 10 – Jul 15.

This changes July's coverage from 25 days to 15. Under the default
`full_month` rule July is still excused in full and Danielle's requirement
stays at 21.0 hours. Under `half` July stays half excused at 15 days, but a
return on July 14 would leave July owed in full (waived share 4 → 3.5,
requirement 24.0 → 25.5 hours); under `proportional` each day moves the
target by a thirty-first of a month.

---

### Program Progress for a Linked Requirement (2026-10-06)

A department requirement linked into a training program (the wizard's
"Link existing") is not a separate tally. Its progress row is the
member's compliance result, mapped by `compliance_projection` in
`training_program_service.py`:

```
ev = evaluate_member_requirement_detail(requirement, records, today,
        waivers, include_current_month, join_date, shift_dates)
met                  → completed, 100%
counted, not met     → value = progress_current,
                       % = progress_current / progress_required
                       (0% when the evaluation is "expired")
status-only, not met → not started, 0%
```

So a member with 4 of 6 annual Hazmat hours enrolled today reads 4 of 6
(67%) in the program, exactly as on My Training. The window is the
requirement's own compliance window, not the enrollment date. A requirement
a program created for itself keeps the program's own ledger. Completed,
withdrawn, failed and expired enrollments keep the progress they finished
with.

## Appendix: Integration Points

All compliance calculations must consistently use the shared waiver service
(`training_waiver_service.py`). The following endpoints and reports integrate
with it:

| Endpoint / Feature                         | Uses Waiver Adjustments |
| ------------------------------------------ | ----------------------- |
| `GET /training/compliance-summary/{id}`    | Yes                     |
| `GET /training/compliance-matrix`          | Yes                     |
| `GET /training/requirements/progress/{id}` | Yes                     |
| `GET /training/reports/user/{id}`          | Yes                     |
| `POST /reports/generate` (training types)  | Yes                     |
| `GET /my-training` (member self-view)      | Yes                     |
| Program enrollment progress recalculation  | Yes                     |
