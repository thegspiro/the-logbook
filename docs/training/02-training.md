# Training & Certification

The Training module keeps your department's training records. It tracks
courses, certifications, required training, program enrollments, outside
training systems and compliance reports. Members use it to log and check their
own training. Training officers use it to review records and manage the
department's requirements.

## Lesson at a Glance

|                   |                                                                                |
| ----------------- | ------------------------------------------------------------------------------ |
| **Audience**      | Members completing training; training officers managing records and compliance |
| **Permissions**   | Members use their own records; officer tasks need **Manage training records**  |
| **Prerequisites** | Training module turned on; at least one course set up for submission practice  |
| **Member path**   | About 15 minutes                                                               |
| **Officer path**  | About 30 minutes; the full reference is longer                                 |
| **Last verified** | 2026-10-14                                                                     |
| **Owner**         | Department training officer                                                    |

In this guide, a **training officer** means anyone whose role includes the
**Manage training records** permission.

By the end of the essential path, members can submit training and check its
status. Officers can review the submission, make a decision they can defend,
and confirm that approved credit appears in history and compliance.

> **Practice safely.** Use a practice course or a demo department. Do not
> approve invented training in your live department. If the live department is
> your only option, read the steps and look at an existing pending record
> without changing it.

### 15-Minute Member Path

1. Review [My Training](#my-training-dashboard) and note one active
   requirement.
2. Follow [Submitting Training Records](#submitting-training-records) using a
   real completed activity or a practice course.
3. Return to My Training and confirm the record is waiting for review.
4. After an officer acts, check the decision and the credited hours in your
   history.

### Officer Review Path

1. Open the [Officer Dashboard](#officer-dashboard) and find the pending
   submission.
2. Use [Reviewing Submissions](#reviewing-submissions) to check the course,
   date, hours, notes and evidence.
3. Approve only when the evidence supports the record. Otherwise send it back
   or reject it with a useful reason.
4. Confirm that the approved record appears in the member's history. If it
   matches an active requirement and its counting window, verify the credit
   on the [Compliance Matrix](#compliance-matrix).

### Try It: Submission to Credit

- **Starting state:** A practice member has submitted a two-hour practice
  drill.
- **Task:** The member finds the submission's status. An officer reviews the
  evidence and decides. The member then checks the result.
- **Success:** Both people can point to the record's saved status and credited
  hours, not only a pop-up success message.
- **Variation:** The certificate shows a different date than the submission.
  What should the reviewer check before deciding?

## Find the Right Training Workflow

<!-- video: 16-training-05-workflow.mp4 -->
<!-- /video -->

| What you need to do                                          | Where to start                                                                                                                                                                                          |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Check what you owe or what has already been credited         | **Training → My Training**; see [My Training](#my-training-dashboard) and [History](#the-history-tab).                                                                                                  |
| Log a class you took outside the department                  | **Training → Submit Training**; see [Submitting Training Records](#submitting-training-records).                                                                                                        |
| Log an on-shift drill for everyone who attended              | **Training → Submit Training → Record crew training**, if you can serve as a shift officer or manage training records; see [Recording Crew Training](#recording-crew-training).                         |
| Record credit for a scheduled Training event                 | [Finalize the session](#finalizing-a-training-session) instead of submitting the drill again.                                                                                                           |
| Ask to miss a session that counts toward attendance          | Open the event and [ask to be excused](#asking-to-be-excused-from-a-training-session-2026-11-11). This is separate from an officer-granted [training waiver](#waivers).                                 |
| Schedule a course made up of several classes                 | **Training Administration → Records → Course Cohorts**; see [Multi-Class Courses & Cohorts](#multi-class-courses--cohorts).                                                                             |
| Set a member obligation or build a phased path toward a role | **Training Administration → Curriculum → Requirements** or **Programs**; see [Training Requirements](#training-requirements) or [Training Pipelines](#training-pipelines).                              |
| Review credit or investigate a compliance shortfall          | **Training Administration → Records → Submissions to Review** or **Overview → Compliance Matrix**; see [Reviewing Submissions](#reviewing-submissions) and the [Compliance Matrix](#compliance-matrix). |
| Bring in training from another system                        | **Training Administration → Settings & Data**: [Integrations](#external-training-integrations) for a connected provider, or [Import History](#historical-import) for a file of historical records.      |

If a page or action is missing, check whether the training module is enabled,
whether you have the required permission, and whether your department has
enabled that feature or chosen that practical-skills method.

---

## Table of Contents

1. [My Training Dashboard](#my-training-dashboard)
2. [Submitting Training Records](#submitting-training-records)
3. [Course Library](#course-library)
4. [Multi-Class Courses & Cohorts](#multi-class-courses--cohorts)
5. [Training Programs](#training-programs)
6. [Training Pipelines](#training-pipelines)
7. [Training Requirements](#training-requirements)
8. [Officer Dashboard](#officer-dashboard)
9. [Reviewing Submissions](#reviewing-submissions)
10. [Finalizing a Training Session](#finalizing-a-training-session)
11. [Compliance Matrix](#compliance-matrix)
12. [Evaluation Period (Current vs. Prior Month)](#evaluation-period-current-vs-prior-month)
13. [Expiring Certifications](#expiring-certifications)
14. [Waivers](#waivers)
15. [Compliance Summary](#compliance-summary)
16. [Shift Completion Reports](#shift-completion-reports)
17. [Manual Shift Report Entry](#manual-shift-report-entry)
18. [Officer Training Record Exports](#officer-training-record-exports)
19. [External Training Integrations](#external-training-integrations)
20. [Historical Import](#historical-import)
21. [Competency Matrix](#competency-matrix)
22. [Recertification Tracking](#recertification-tracking)
23. [Instructor Management](#instructor-management)
24. [Training Effectiveness Scoring](#training-effectiveness-scoring)
25. [Multi-Agency Training](#multi-agency-training)
26. [xAPI (Tin Can) Integration](#xapi-tin-can-integration)
27. [Compliance Officer Dashboard](#compliance-officer-dashboard)
28. [Training Record Attachments](#training-record-attachments)
29. [Troubleshooting](#troubleshooting)
30. [Recurring Training Sessions](#recurring-training-sessions)
31. [Skills Testing](#skills-testing)
32. [Training Record Categories & Virginia NCCR Standards](#training-record-categories--virginia-nccr-standards)
33. [Printing Training Records, Programs & Compliance](#printing-training-records-programs--compliance)
34. [If You Learned an Older Version](#if-you-learned-an-older-version)

---

## My Training Dashboard

<!-- video: 6-member-04-training.mp4 -->

> **Video:** [Training & Certifications](https://www.youtube.com/watch?v=6i2-uIWYwjY)

<!-- /video -->

<!-- video: 8b-compliance-vertical.mp4 -->

> **Short:** [Are Your Certs Current?](https://www.youtube.com/shorts/atuyyfoEicY)

<!-- /video -->

Select **Training > My Training** to see your own training page.

The page has tabs under its title:

- **My Training**: what you need to do now.
- **History**: everything on your record. It appears when your department
  shows training history to members.

Officers choose what members see on this page under **Training Administration →
Settings & Data → Member Visibility**. _(2026-12-30; it was a third tab here
before.)_

The **My Training** tab shows:

- **Summary tiles.** **Completed Courses** and **Completed Hours** count the
  calendar year so far; each tile is labelled with the year. Only completions
  dated in the current calendar year count; a record dated next year is not
  added. **Required
  Training** is your average progress across your requirements (one that is half done counts as 50%). Your lifetime
  totals are on the History tab. The tiles use the calendar year because there
  is no department-wide "training year". Each requirement keeps its own
  counting window.
- **Upcoming Expirations & Due Dates**: the next six months, soonest first,
  with anything overdue at the top. See below.
- **Training Requirements**: your progress toward each requirement. An hours
  requirement has a **Show monthly hours** control. _(2026-11-08)_ A
  **Courses** requirement counts in courses, not hours ("1/4 courses"), and has
  a **Show required courses (n)** control: it opens a checklist of every course
  the requirement names, in order, with a tick and **Completed** and the date
  for each one you have finished and **Not yet completed** for the rest. The
  ticks use the same test as the count, so they always add up to the figure on
  the card. A course an administrator has since deleted reads **Course no
  longer in the library**. Skills evaluations and other done-or-not
  requirements show no unit ("0/1"). The control appears
  only when your department shows the requirement breakdown. Officers see the
  same checklist on a member's requirement card, and the **Upcoming
  Expirations & Due Dates** line uses the same unit ("1/4 courses complete").
  See [How a requirement card reads](#how-a-requirement-card-reads-2026-11-21)
  for hours, certification and optional requirements.
- **Recent Training**: your five newest records, with a **View full
  history** link to the History tab.
- **Certifications**: collapsed, because its expiring entries already appear
  in the upcoming list.
- **Skills Tests**: your own official and practice skills-test results. Each
  opens a read-only scorecard. Your department decides which results appear
  and how much of each you see; see
  [Who Sees a Result](./09-skills-testing.md#who-sees-a-result-disclosure-settings).
- **Pipeline Progress**, **Shift Statistics** and **Shift Completion
  Reports**.
- **Self-Reported Training**: collapsed at first. Every training you
  submitted, with its **Course**, **Date**, **Hours**, **Status** and
  **Submitted** date. It is a table on a tablet or larger and one card per
  submission on a phone _(2026-11-24; it used to be cards on every tablet)_.
  A certificate the department's retention period or the malware scan
  removed is noted under the course name (see
  [What Records Officers Should Know About Certificate Files](#what-records-officers-should-know-about-certificate-files)).

![My Training as a member: this year's course and hour tiles, Required Training with its "3 of 4 requirements met" line, upcoming expirations, the requirements and the sections below them](./images/02-01-my-training.png)

**Required Training** shows your average progress across your requirements (one
that is half done counts as 50%), with "X of Y requirements met" beneath it for
the ones you have fully met. When no requirement
applies to you, it reads **None assigned**: "Your department has not assigned
you any required training yet." This means nothing is asked of you yet. It is
not a fault.

**A record with nothing on it yet** explains itself. Under "Nothing is on your
training record yet" it lists the three ways training reaches the page:

1. **Attend a department training.** The hours arrive once an officer approves
   the attendance.
2. **Submit training you did elsewhere.**
3. **Take a skills test.**

It also offers **Submit External Training** and a link to the Learning Center's
training walkthrough.

The card shows only when nothing at all is on file. A member whose only results
are skills tests no longer sees it _(2026-12-13; before, it appeared directly
beneath their skills-test results)_.

![My Training for a brand-new member: Required Training reading None assigned with the line that nothing is asked of them yet, and the Nothing is on your training record yet panel with its three numbered ways, Submit External Training and the Learning Center walkthrough link](./images/02-123-my-training-new-member.png)

> **What if a requirement says "Due by" a date instead of overdue?** Your
> department added the requirement after you joined and gave existing members
> until a deadline (see
> [Existing members](#existing-members-exempting-or-giving-a-catch-up-deadline)).
> The card says "You joined before this requirement took effect. You have until
> _date_ to complete it, and it won't count against your compliance before
> then." A requirement your department exempted you from does not appear on the
> page at all.

> **Hint:** Your department's training settings control which sections of this
> page members see. Your officers may show or hide some of them.

### How a requirement card reads _(2026-11-21)_

<!-- video: 8fm-reading-a-requirement-card-vertical.mp4 -->

> **Short:** [Reading a Requirement Card](https://www.youtube.com/shorts/KQLBxYvdZ_o)

<!-- /video -->

Each card in **Training Requirements** shows one requirement and where you
stand on it. Officers see the same cards when they open a member's training.

**An hours requirement leads with your monthly average** _(2026-11-20)_. The
big figure reads, for example, **6.9/6 hrs/mo avg**: you have averaged 6.9
hours a month, and the requirement needs 6 a month (its yearly hours divided
by the months in its window). Your total sits on the line beneath it, for
example "62/72 hrs total".

- **The total still decides whether the requirement is met.** A member ahead
  of pace can still be short of the total, and the card goes green only when
  the total is reached. The average is there to show whether you are keeping
  up.
- Months that leave or a waiver excused are left out of the average, and the
  hours you trained in those months are left out with them. The pace needed
  is always the department's full rate. See
  [Checking an Hours Requirement Month by Month](#checking-an-hours-requirement-month-by-month).
- A requirement with no monthly rate shows the average alone ("6.9 hrs/mo
  avg"). If every month so far was excused, the card shows the total as
  before. If every month of the whole period is excused, the card reads
  **Excused** with no figure and no progress bar _(2026-12-01)_.
- The Compliance Matrix prints the same average for the same member. Both
  screens get it from the server, so they cannot disagree.
- **The total is the quarter-hour figure it is graded on** _(2026-12-14)_.
  Hours are graded on the total rounded to the nearest quarter hour (see
  [Hours are graded on the figure you see](#leave-of-absence-adjustments)),
  and the card now prints that figure: "7.75/8 hrs total", not "7.9/8".
  Before, the card printed the raw total, so a member at 7.9 hours (graded
  met, because it rounds to 8) and one at 7.85 (graded short, because it
  rounds to 7.75) both read "7.9/8". A target reduced by leave can sit off the
  quarter, such as 1.83 hours; a total that meets it is shown as 1.83 rather
  than rounded down beneath it. The average is not recorded time and keeps
  one decimal.

![An hours requirement card on My Training: Annual Minimum Training Hours leading with the monthly average against the monthly pace needed, the total in hours on the line beneath, and its progress bar](./images/02-148-requirement-card-hours-average.png)

**A certification reads as a state, not a count** _(2026-11-21)_. Instead of
"1/1" or "0/1", a certification requirement reads:

| The card reads               | Meaning                                                                                           |
| ---------------------------- | ------------------------------------------------------------------------------------------------- |
| **On file** (Expires _date_) | A valid certificate is on your record. A certificate with no expiry date reads **On file** alone. |
| **Expired** (_date_)         | Your latest matching certificate expired on that date. The footer reads **Expired — Renew ASAP**. |
| **Not recorded**             | No matching certificate is on your record. The warning reads "No certification on file".          |

Before, a missing certificate was described as "expired" too.

**A missing certificate is warned about as plainly as a lapsed one**
_(2026-12-20)_. The red box under a **Not recorded** card reads "No
certification on file — record one ASAP. This may prevent you from signing up
for shifts." (an officer viewing your training reads "...may prevent the
member from signing up for shifts."), and the footer reads **Not recorded**.
From 2026-11-21 until this fix the red box appeared only for an expired
certificate, so a member who had never recorded one was warned less than a
member whose certificate had lapsed. The card still does not call a missing
certificate expired.

![Three certification requirement cards on My Training: Expired with the date it lapsed and Expired — Renew ASAP, Not recorded with its No certification on file warning, and On file with the date it expires](./images/02-149-requirement-card-certification-states.png)

**Optional requirements** _(2026-11-21)_. If your compliance profile lists
optional requirements, they appear under an **Optional** heading after the
others: "Your department lists these for you. They do not count toward your
compliance." Each carries an **Optional** badge and reads **Not required for
compliance** until it is complete. It is never shown as overdue or due soon,
it does not change your percentage or your "X of Y requirements met", and no
reminder email is sent for it. An officer sees the same group on your
training, worded "Listed for this member by their compliance profile."

![The Optional group under Training Requirements on My Training: the line saying the department lists these and they do not count toward compliance, and two cards with the Optional badge, one complete and one reading Not required for compliance](./images/02-150-optional-requirements-group.png)

### Upcoming Expirations & Due Dates

This is one list for everything with a date on it, so you do not have to read
three sections to find what is next. It looks six months ahead, soonest first.
Amber means due within 90 days. Red means overdue or expired.

| Row                                       | What it means                                                                                                                                                  |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Due _date_ · N days**                   | A requirement you have not met yet, with its deadline.                                                                                                         |
| **Expires _date_ · N days**               | A certification, or any training record with an expiry date. A renewed certification is listed once, from its newest record.                                   |
| **Expires _date_ · N days** (skills test) | A passing official skills test whose skill has a validity period. An officer sets it in the skill sheet's **Valid for (months)** field.                        |
| **Opens _date_ · N days**                 | A requirement you have already met whose next completion window is about to open (see [When a Yearly Class Isn't Counted](#when-a-yearly-class-isnt-counted)). |
| **_N_ hrs to go**, with no date           | An hours, shift or call requirement counted over a rolling window; it reads "2 shifts to go" for shifts. It has no deadline and is listed last.                |

The hours on these rows are the requirement card's own figures, at
quarter-hour precision _(2026-12-14)_. Before, a row printed the raw sum, such
as "19.6/72", beside a card reading 19.5, and worked out the hours to go from
that sum.

![The My Training upcoming list with a skills test row reading Skills test expires, its date and the days remaining](./images/02-89-my-training-upcoming-skills-test.png)

Once a date passes, the row reads **Overdue N days ago** or **Expired N days
ago**. When nothing is due, the list says so.

### Your Skills Tests

<!-- video: 15a-my-results-vertical.mp4 -->

> **Short:** [Your Skills Test Results Are on My Training Now](https://www.youtube.com/shorts/sM6eOcnW15U)

<!-- /video -->

A skills test is not a training record, so it does not appear in the History
tab. Your own results are in the **Skills Tests** section instead, which is
closed until you select it. Each row shows the skill, the examiner and the
date, with **Passed** or **Failed** on the right. A practice run carries a
**Practice** badge. A test still waiting on an officer reads **Under review**
until it is validated. Select a row to open the scorecard.

![The member's own skill test results on My Training: official attempts badged Passed with their scores, and practice and awaiting-validation rows](./images/09-21-my-skill-test-results.png)

If an officer gave the skill a validity period, a passing test also appears in
the upcoming list above, with the date it expires. What you can see of each
result is set by your department; see
[Who Sees a Result](./09-skills-testing.md#who-sees-a-result-disclosure-settings).

### The History Tab

Select **History** under the page title to see everything the department has on
record for you.

1. Records are **grouped by year, newest first**. The newest year is open and
   older years are closed. Select a year to open it. Each year's header shows
   how many records it holds and their hours.
2. A year with more than 25 records loads 25 at a time. Select **Show more**
   for the rest.
3. **Search courses** filters by course name. **Type** filters by training
   type. Both narrow the years and the lists together.
4. A record **with no completion date** is grouped under **No completion date**,
   above the years, whatever you filter by. This includes a record still waiting
   for approval and a completed record imported without a date; each row shows
   its own status. (The group was headed "Awaiting approval" before 2026-10-21.)

_Added 2026-11-10._ **Where a record came from.** Training lists, the print page
and the individual CSV and PDF exports say whether a record was **synced from a
training provider** (for example "Target Solutions"), written by an import
("Imported"), or entered in The Logbook. The CSV adds a **Source** column at the
end; the PDF prints it under the course name.

_Updated 2026-11-16._ The Historical Data Import has always read "Imported".
Since 2026-11-15, records written by the two Training CSV importers (the
**CSV import wizard** and **Import CSV** on training records) read "Imported"
too. Records those importers wrote before that date were not marked at the time
and still read "The Logbook"; nothing can tell them apart afterwards. Since 2026-11-19
the department-wide exports carry the same column; see
[Bulk and Reporting Exports](#bulk-and-reporting-exports-reports-tab).

The top of the tab shows your **all-time** courses and hours and how many years
are on record. The History tab reads your whole record, however long it is.

If your department allows member exports, **Export CSV** and **Export PDF** sit
beside the search. An export always covers your **entire** history, whatever is
filtered on screen. That is what an outside audit or a new employer wants.

> **Hint:** The export buttons appear only when an officer has turned on
> **Allow Report Export** ("Members can download their own training data") in
> [Member Visibility](#visibility-configuration). If you do not see them, ask an officer to
> export your records for you.

![The History tab on My Training: all-time totals, the course search and Type filter, the No completion date group above the years, this year's records open and earlier years closed with their counts and hours](./images/02-107-my-training-history-tab.png)

![My Training's Upcoming Expirations & Due Dates list, soonest first, with a row for each kind of item, including an hours requirement reading hours to go](./images/02-124-my-training-upcoming.png)

![Annual Minimum Training Hours with Show monthly hours open: a bar for each month, the month of leave labelled Leave and keeping its hours, which count toward the total, and the average taken over the months not excused](./images/02-108-monthly-hours-leave.png)

### Checking an Hours Requirement Month by Month

On an hours requirement, select **Show monthly hours**. You see:

- every month of the requirement's window, including empty months, with the
  hours counted in each;
- your total, your average per month, and the pace the requirement needs.
  Since 2026-11-20 the average and the pace are the same figures the card
  leads with ("6.9/6 hrs/mo avg"), worked out once by the server.

Each bar is scaled to that pace. The pace is the requirement's yearly hours
divided by the months in its window: 72 hours over 12 months is 6 a month. A
**full bar is a month that kept pace**.

The months use the same records as the total on the card, so they add up to
it. If a month looks short, it is short: the class is missing, not yet
approved, or counted somewhere else.

- **The panel's total is the card's** _(2026-12-14)_, at the same
  quarter-hour precision. Before, the panel added the months again and could
  read 4.8 beside the card's 4.75.
- **Hours after the grading date are not counted** _(2026-12-14)_. When your
  department leaves the current month out (see
  [Evaluation Period](#evaluation-period-current-vs-prior-month)), an annual,
  quarterly or every-two-years requirement is graded as of the end of last
  month, and hours logged this month wait until the month closes. Before, they
  counted toward the card's total anyway, so the months did not add up to it.
  A department that chose **Counts now** under
  [Training done in an excluded month](#training-done-in-an-excluded-month-2026-12-15)
  _(2026-12-15)_ counts them through today, in the card and the months alike.
- **No pace, no pace line** _(2026-12-14)_. A requirement with no monthly
  pace no longer reads "0 hrs/month needed"; the bars are scaled to the
  busiest month instead.
- **A cross-year requirement's gap months are not in the average**
  _(2026-12-14)_. A requirement counted November to January keeps taking late
  training after January (see
  [When a Yearly Class Isn't Counted](#when-a-yearly-class-isnt-counted)), so
  its panel lists those later months too. Hours in them still count, but the
  months themselves do not lower your average. Before, a member who kept pace
  through January read 2.67 of 4 on February 1 while owing nothing.

**Months on leave keep their hours** _(2026-11-02)_. A month that leave or a
training waiver excused has a label above its hours:

| Label             | Why the month was excused                                 |
| ----------------- | --------------------------------------------------------- |
| **Leave**         | A leave of absence covered it                             |
| **Waived**        | A training waiver covered it, and no leave of absence did |
| **Partial leave** | Leave excused only part of it                             |
| **Partly waived** | A training waiver excused only part of it                 |

How much of a month is excused is your department's
[**Months on leave**](#months-on-leave-the-department-rule-2026-11-02)
setting. Training you did while on leave still counts toward the total, and the
summary line says how much of the total was earned on leave. The average is
your pace while active. A wholly excused month and its hours are left out.
_(2026-11-23)_ A partly excused month counts as the part not excused, with
all of its hours: half a month excused counts as half a month. The summary
then reads, for example, "average 2 shifts/month in the 1.5 months not
excused". Before, a partly excused month was left out of the average
altogether. Hours in such a month cannot be split by the day, so the average
can read slightly high. The pace still uses the department's full yearly
hours. A partly excused month's bar is scaled to the part of the pace it still
owes.

These are the same months the card's "Adjusted for …" note counts when it
reduces your target. The note names the reason: "3 months on leave", "1 waived
month", or both.

**Shift and call requirements month by month** _(2026-11-14)_. A shifts or
calls requirement has the same control, reading **Show monthly shifts** (or
calls). Each month shows the count and its leave label, for example "Dec 2025:
leave, 2 shifts", and the summary reads "3 shifts over 12 months (2 on
leave)". The months are counted from the same dates as the card's total, so
they add up to it.

**Nothing owed** _(2026-11-14)_. When leave reduces a shift or call target to
zero, the card reads **Nothing owed (on leave)** and its note ends "so nothing
is owed for this period", instead of "0/0 shifts". _(2026-12-20)_ When a
training waiver, not leave, brought it to zero, it reads **Nothing owed
(waived)**, and **Nothing owed (on leave and waived)** when both did. When leave and waivers
excuse **every** month of the period, the card reads **Excused** instead (see
**Excused for the whole period** under
[Creating a Waiver](#creating-a-waiver)).

**Your leave on My Training** _(2026-11-14)_. Under the requirement details,
My Training lists your own leaves of absence (dates and type, never the
reason) and the department's **Months on leave** rule, so you can see which
leave reduced a target. A leave that does not excuse training is listed as
keeping the requirements in force. It shows only where your department shows
the requirement breakdown.

---

## Submitting Training Records

Select **Training > Submit Training** to log training you completed somewhere
else. The page is titled **Submit External Training**.

1. Type the **Course or class name**. Suggestions appear as you type.
2. Choose the **Training type** and, if asked, the **Category**.
3. Enter the **Date** and **Start time**.
4. Set **How long did it run?** with the duration stepper. One entry has a
   maximum length; log a longer course one day at a time.
5. Under **Details**, add the instructor, location and a short description
   where asked.
6. If the training earned a certification, tick **This training earned a
   certification** and fill in its details.
7. If required, or if you have supporting evidence, attach it on the same
   form. It can be a PDF, JPG, PNG or HEIC (an iPhone photo, kept as a JPEG
   named `.jpg`), up to 10 MB. A photo is kept without the hidden details a
   phone records, such as where it was taken; see
   [Location in the Photos You Upload](./17-privacy-data-rights.md#location-in-the-photos-you-upload). If the form says _"Attach a
   PDF, JPG, PNG, or HEIC."_, the file is another type.
8. Select **Submit Training**.

Your department decides which fields are required. Required fields are marked
with a red asterisk.

![Submit External Training: the class, when and details sections beside the This Submission panel, where the certificate attaches](./images/02-03-submit-training.png)

**After you submit:**

- Your record waits for an officer's review. The note under the submit button
  says so before you send it. A department can let short entries straight onto
  your record; a certification or an entry with a category is always reviewed.
- A training officer approves it, rejects it, or sends it back to you.
- You are told in the app if the officer rejects it, sends it back, or approves
  it with changes. A plain approval sends no notice: the hours appear on My
  Training.
- Approved records join your training history and count toward requirements.
- _(2026-12-23)_ If you submit with no signal, the message reads **Saved on this
  device** and the entry is sent when the device is back online. It is not in
  your list until then, so do not enter it again. A certificate you attached is
  not sent with it: add it to the entry afterwards.

> **What if an officer sends it back?** A notice appears at the top of Submit
> Training with the officer's note. It says "Your hours are not counted yet".
> Each returned entry has its own notice. Select **Fix and Resubmit** to
> correct it and send it with **Resubmit for Review**, or **Withdraw** to remove it.

> **Hint:** If you are submitting for a certification, attach the certificate.
> It helps officers check and approve your record faster.

**The start time is kept** with the record, so an officer can tell a morning
class from an evening one. An entry submitted before the form asked for a start
time shows the start time as blank.

![The member's inbox with the training-submission stack open: "Training submission approved with changes", the Hours 3 → 2 line, the officer's notes and View My Submissions](./images/02-109-approved-with-changes-notice.png)

![Submit External Training with a returned submission at the top: the officer's note, "Returned … · Your hours are not counted yet", and Fix and Resubmit / Withdraw](./images/02-110-returned-submission.png)

### Recording Crew Training

If you can serve as a shift officer, or have **Manage training records**,
open **Training → Submit Training → Record crew training**. You do not
have to be the officer assigned to that shift.

1. Enter the drill's topic, date and length.
2. If you link a shift, check the people selected from its crew. Under
   **Members present**, keep only the people who actually trained. If you then
   pick a different shift, **Not tied to a shift** or a new date, the first
   shift's crew is unticked again; anyone you ticked yourself stays ticked
   _(2026-12-13; before, the first crew stayed ticked and would have been
   credited)_.
3. Select **Send for review**. **Sent for review** confirms how many member
   entries were created. None counts as credit yet.

If **Fix these before sending** appears, use the messages beside the fields
to correct the topic, date, length or attendance before trying again. If
you leave the page with unsaved changes, the browser asks before closing
or reloading it.

### What Records Officers Should Know About Certificate Files

- **Certificates are kept forever unless your department sets a retention
  period.** In **Review Submissions → Settings → Certificate Files**, enter how
  many days after an approval or rejection the uploaded files are kept. The
  minimum is 90 days. A daily task then deletes older files from the
  submission and the member's training record. The record itself, its hours and
  its dates stay. Leave the box empty to keep files forever. Every change to
  the period, and every file the task deletes, is in the audit log. A
  submission approved straight away (because approval is not required, or its
  hours are within **Auto-approve up to (hours)**) counts from the day it was
  submitted _(2026-11-20)_. Before, its files were never deleted, because no
  officer decision ever dated it.
- **A deleted certificate leaves a note where it was** _(2026-11-23)_. When
  the retention period deletes a file, the submission and the training record
  no longer just lose it. In its place they read _"Certificate file removed
  under the department's retention policy on_ date _."_ The member sees this
  under the class on **My Training** (in their training history and their
  submissions), and officers see it in the submission's files on **Review
  Submissions** and in the record's **Files** on a member's training history.
  The date is in your department's time zone. The note cannot be opened or
  removed; a link to the old file answers that it was removed under the
  retention policy. Files deleted before 2026-11-23 left no note.
- **Files can be scanned for viruses.** Every file is checked to be the type it
  claims, and is stored under a name The Logbook chooses. If your
  administrator has turned on ClamAV scanning, each certificate is also scanned
  before it is saved:
  - A file the scanner flags is refused with _"This file was flagged as
    malicious…"_ and never stored. The refusal is in the audit log.
  - If the scanner is briefly unavailable, the member sees _"Files cannot be
    checked for malware right now…"_ and can try again in a few minutes. The
    file is not saved unscanned.
  - Without scanning turned on, a certificate an officer opens is exactly what
    the member uploaded.
  - Files stored before scanning was turned on are scanned once afterwards,
    in the background. A certificate that scan finds infected is deleted, and
    in its place the submission and record read _"Certificate file removed by
    the malware scan on_ date _: it was found to be infected."_
    _(2026-11-23)_ The record and its hours stay.
- **Voiding a record keeps its file.** Deleting a record marks it cancelled
  instead of removing it. The correction stays traceable, and its evidence
  stays with it. A voided record cannot take a new file: an upload to it is
  refused with "A voided training record can't take new attachments"
  _(2026-11-20)_.
- **A certificate another record still uses is kept** _(2026-11-20)_. After an
  officer reverses an approval, the submission can be changed again while the
  voided record still names the same certificate. If the member then removes
  that certificate from the submission, or deletes the submission, the file
  stays for the voided record; only the submission's link to it goes. Such a
  file is no longer reached by the retention period above. It leaves when the
  member's personal data is anonymised or the member is permanently deleted.
- **Removing a certificate is safe to repeat** _(2026-11-21)_. Each file on a
  submission or record now has its own id, and removing or downloading names
  that file rather than its place in the list. A removal repeated after a
  dropped connection does nothing, instead of removing the next file. A
  member's change and an officer's approval of the same submission now wait
  for each other, so an approval can no longer carry onto the record a file
  the member removed at the same moment.

---

## Course Library

Select **Training > Course Library** to browse your department's courses.
The page is the same for everyone _(2026-12-30)_. Training officers also see a
**Manage courses** link, which opens **Training Administration → Curriculum →
Course Library**, where courses are added and edited.

The library shows every active course your department has created, as a grid of
cards you can narrow with the search box and **Filters** (type and category).
Each course shows:

- its name and description;
- its category;
- its required hours;
- whether it is a certification course;
- **Certifies:** and the qualification, when completing the course grants one.

The **Certifies** field on the course form names the qualification that
completing the course grants. The qualification is dated from the training
record's completion and expiry dates. It decides which shift positions the
member may fill. Who may set it is covered under
[Department Qualifications](#department-qualifications-2026-12-11); see
[Rank and Qualification Are Different Things](./01-membership.md#rank-and-qualification-are-different-things).

![Course Library showing course cards grouped by category](./images/02-04-course-library.png)

**Only training officers see the management controls.** **Add Course**, and
the **Edit**, **Deactivate** and **Manage classes** controls on each card,
appear only for officers. Other members can read every course card.

![The Course Library as an ordinary member: every course card readable, with no Add Course button and no Edit, Delete or Manage classes controls on the cards](./images/02-106-course-library-member.png)

A member who opens an empty library sees "Your department has not added any
courses yet" and what the page will show once an officer adds courses. An
officer sees "No courses in your library yet" with a prompt to create one.

**Clearing a field on a course saves the empty value.** Empty an optional field
(instructor, expiry, code, description, hours) and select **Update Course**.
The field stays empty. An emptied category or materials list is also saved
empty.

**When the course form finds a problem** _(2026-11-23)_. **Add New Course**
and **Edit Course** name each problem under its field (a blank name, negative
hours, **Max Participants** below 1, or **Expires After (months)** that is not
a whole number) and list them in **Check these fields** at the top. A new
course is created only once nothing is flagged. Editing saves everything
else: the form stays open and says, for example, _"Course saved, except code.
Fix it and save again."_, the refused field keeps its stored value, and the
library behind it refreshes. The name (255 characters), code (50) and
instructor (255) count toward their limits as you type. **Expires After
(months)** now accepts **0**. Escape, the **X** and **Cancel** ask before
throwing typed changes away (**Keep editing** / **Discard changes**).

**Deactivating a course** hides it from new training records. To bring it back,
open **Filters**, tick **Show inactive courses**, and select **Reactivate** on
the course.

Courses made up of several classes (a recruit school, a five-night EMT
refresher) show a class count and a **Manage classes** action. See
[Multi-Class Courses & Cohorts](#multi-class-courses--cohorts).

### Training Categories _(2026-12-23)_

A category is what training is filed under, such as Fire or EMS. A
requirement can count the hours in the categories you choose on it.

Open **Training Administration → Settings & Data → Categories**. Anyone who can
manage training can use this page.

- **Add a category.** Select **Add**, give it a name and select **Save
  category**. The short code and description are optional. Choose another
  category under **Inside** to make it a subcategory. Members choose from the
  main categories only, and a subcategory cannot hold another.
- **Rename or change one.** Select the pencil. A new name shows everywhere, on
  training already filed under it too.
- **Retire one.** Select the box icon, then **Retire**. It is no longer offered
  when training, courses or requirements are entered. Training already filed
  under it stays there and still counts toward the requirements that use it. A
  requirement or course that uses it shows it as "(retired)" until you take it
  off. Retire or move its subcategories first.
- **Bring one back.** Select **Restore** in the **Retired** list.

Two categories in use cannot have the same name. If the name belongs to a
retired one, restore that one instead. Every change is in the audit log.

### Department Qualifications _(2026-12-11)_

<!-- video: 16-compliance-04-qualifications.mp4 -->
<!-- /video -->

<!-- video: 16-compliance-06-withdraw.mp4 -->
<!-- /video -->

The Logbook comes with a fixed list of qualifications: Firefighter I and II,
Driver / Operator, EMT, Advanced EMT, Paramedic, Officer in Charge, Driver
Trainer and Officer Trainer. A department qualification is one you add
yourself, for a speciality your department trains for, such as Rescue Swimmer
or Tiller Operator.

Open **Training Administration → Curriculum → Qualifications**. Anyone who can manage
training can use this page. It has two cards: **Department qualifications**,
which you edit, and **Built-in qualifications**, which lists the fixed ones
for reference.

1. Select **Add**.
2. Enter a name, and optionally a description of what a member must do to
   earn it.
3. Save.

A name cannot be the name of a built-in qualification or of another one your
department has defined. It also cannot be written the way an import file
writes a qualification's code, such as `Driver_Operator` or
`dept_rope_rescue`. Write it with spaces instead. Names that differ only by
an accent, such as "Cote Rescue" and "Côte Rescue", are two names.

Adding a qualification does not change who can fill any seat. To use it:

- **Put it on a member.** Open the member's profile and add it on the
  **Qualifications** card (see
  [01: Membership](./01-membership.md)). Officers who can manage training can
  do this for department qualifications.
- **Have a course certify it.** See **From a course** below.
- **Make it clear a seat.** In **Scheduling Settings → General → Position
  Names**, tick it under **Certifications that qualify** for one of the seats
  your department added (see [03: Scheduling](./03-scheduling.md)). It cannot
  clear a built-in seat such as driver or officer.

Each qualification on the page shows how many members have it, which seats
require it and which courses certify it, for example _"3 members have it ·
qualifies for Rescue Swimmer · certified by Swiftwater Technician"_. A
department can define up to 100.

![Department and built-in qualifications, with holder, seat and course details and a disabled Delete button on the in-use qualification](./images/02-206-department-qualifications.png)

![Add a qualification form with the name and description retained after the server refuses a duplicate name](./images/02-207-department-qualification-add.png)

**Renaming.** Select the pencil. The new name appears everywhere. Members who
hold it and seats that require it keep it. If the new name cannot be used (it
is blank, or another qualification already has it), the qualification keeps
its current name, a change to the description is still saved, and the name
stays flagged until you fix it.

**Deleting.** Select the bin, then **Delete** (or **Keep it**). A
qualification cannot be deleted while a member has it on record, a seat
requires it, a course certifies it or it is a seat's trainer card (see
[03: Scheduling](./03-scheduling.md#trainers-for-other-seats-2026-12-11)).
The bin is greyed out for the first three. For a trainer card it is not, and
the refusal names the seat: _"… cannot be deleted while it is the trainer card
for the Rescue Swimmer seat"_. Remove it from those members, seats, courses
and trainer cards first. Members whose accounts have been deleted do not
count.

**From a course.** In the Course Library, a course's **Certifies** field
lists your department's qualifications under the built-in ones. Completing the
course then grants it, as for a built-in qualification.

**From a spreadsheet.** **Import Qualifications** accepts a department
qualification by its name.

**Who can put a qualification on a course.** Setting **Certifies** grants the
qualification to everyone recorded as completing the course. Anyone who can
manage training can set it to a department qualification. Setting it to a
built-in qualification, or changing a course away from one, also needs the
**Manage member profiles** permission. Without it the built-in choices are
greyed out, and the rest of the course can still be edited.

**You cannot record your own training** _(2026-12-22)_. An officer who can
manage training can no longer add, import or edit a training record for
themselves, so nobody can grant themselves a qualification this way. Use
**Submit Training**, which another officer approves, or ask another training
officer to record it. In a group entry or an imported file your own rows are
left out and listed, and everyone else's go in.

![A training officer's open Certifies list shows the locked built-in choices and the department's Rescue Swimmer qualification](./images/02-208-course-certifies-built-in-locked.png)

**Changing what a course certifies.** A member who already completed the
course keeps the qualification it certified at the time. Completions recorded
after the change earn the new one, or nothing if the field was cleared. If you
later void or fail one of the earlier completions, the qualification it earned
is removed, unless another completion or an entry on the member's profile
still supports it. A completion from before the course certified anything
earned nothing then and does not start counting later, so it cannot keep a
card in place once the completion that earned it is gone.

**Completions that arrive by import.** A completion imported from a provider
onto a mapped course, or brought in by the historical import onto a course
the import matched, earns the course's qualification the same way a
completion recorded in a class does.

**Cards an officer entered.** A qualification you added on a member's
profile keeps its note and its dates. A training record never changes them
and never removes the card. When a completed course also supports the same
qualification, its dates are kept beside yours, and the profile shows them as
**Also supported by completed training until …**. The member is qualified
while either set of dates is current. If that completion is later voided or
unmapped, only the training dates go; your card reads as you verified it.
Removing the card yourself removes your entry. If completed training still
supports the qualification, the card stays, now marked **From a training
record**, and follows those records from then on. Sending the same removal
twice does not remove that remaining card: the second request is refused and
the list is read again.

**Withdrawing a card that training earned.** On a card marked **From a
training record**, the remove button reads **Withdraw**. You can give a
reason; it is optional. The card stays on the member's profile, marked
**Withdrawn** with the date, your name and the reason, and it no longer
clears the member for any shift seat. Training does not bring it back:
saving the member's record again, or the member completing the course
again, leaves it withdrawn. Only an officer does, in one of two ways:

- **Restore** counts the card again on whatever the member's completed
  training supports now. If no completed training supports it any more, the
  card is removed from the profile instead.
- **Edit** and save it brings it back as your own entry, on the dates you
  give it.

A qualification import does not bring a withdrawn card back. A row for one
is listed as an error in the preview, and nothing is written for it until the
card is restored on the member's profile. If members' records change between
the preview and **Import**, so that the import would write something the
preview did not show, it is refused and the file is checked again.

A withdrawn card does not stop a department-defined qualification from being
deleted.

The confirmation is titled **Withdraw qualification?**, with a **Reason
(optional)** box of up to 500 characters; **Restore** asks **Restore
qualification?**, with **Restore** and **Leave withdrawn**. The import's error
for a withdrawn card reads "this qualification was withdrawn from the member by
an officer; restore it on their profile first". Withdrawing and restoring are
recorded in the audit log.

![Withdraw qualification confirmation explaining the member will no longer be cleared for the seats, with the optional reason filled in](./images/02-211-qualification-withdraw-dialog.png)

A completion with no expiry date of its own takes its expiry from the
course's renewal cycle. A completion with no completion date either, on a
course that has a renewal cycle, earns nothing until it is given a date:
there is nothing to count the cycle from. If you correct the cycle, cards already earned follow
it the next time one of that member's records for the course is saved. Once
the course certifies something else, earlier cards keep the cycle they were
earned under.

Undoing a course link takes back any qualification the linked records earned
through that course. If you link them again later, they earn what the course
certifies at that time.

### Course Links: Records That Name No Course _(2026-11-16)_

<!-- video: 8ff-course-links-vertical.mp4 -->

> **Short:** [Training Records That Name No Course](https://www.youtube.com/shorts/t-kSaiWNL4Q)

<!-- /video -->

**Who can do this:** roles with `training.manage`.

A course or certification requirement counts a training record only when the
record is linked to a library course. Records typed with a free-text course
name, and imported records whose name matched no library course, are linked to
nothing, so they count toward no course or certification requirement (and,
since they carry no category, toward no category-based hours either).

Open **Training Administration → Curriculum → Course Links**. The page lists each course
name that unlinked records carry, most records first:

- Spellings that differ only in capitals, punctuation, a trailing provider id
  or a "CAPCE" prefix are one row: "CPR Refresher", "C.P.R. refresher" and
  "CAPCE CPR Refresher (3088740)" are one name. The row says **Also spelled …**
  for the others.
- Each row shows how many records and members carry it, and their date range.
- Where a library course looks like a match, the row says **Suggested:** and
  the course. Nothing is linked until you say so.

To link one name, choose the library course in its list and select **Link**,
then confirm (**Link records** / **Not yet**). **Link all suggested (N)** at
the top links every name that has a suggestion, after one confirmation; check
the suggestions first. **Search names** finds a name by any of its spellings, or by the name of
the course it is suggested for.

**What linking does.** Every record under that name, in every spelling, gets
the course, the course's category and its training type, so course,
certification, category and training-type requirements count it from then on.
The record keeps its own name, date and hours. A record an officer already
linked to a course by hand keeps its course. A course that grants a
qualification updates the members' qualifications. Each link is audited.

Linking changes members' compliance; that is its purpose. Because it can be
wrong (a suggestion that looked right, a course chosen from the wrong row),
each link can now be undone _(2026-11-19)_.

#### Undoing a link

Below the names, **Recent links** lists the department's links, newest first,
ten to a page: the name and the course it went to ("CPR Refresher → CPR for
Healthcare Providers"), how many records it changed, and who linked it and
when. Select **Undo** on a link and confirm (**Undo link** / **Keep it**).

A link is listed under the name its row showed, the spelling most of the
records used, whether you linked that one row or used **Link all suggested**
_(2026-12-20)_. Before, linking a single row recorded whichever of its
spellings came first alphabetically, so a row reading "Vehicle Extrication"
could appear in **Recent links** as "Capce Vehicle Extrication (3088740)".
Links already made keep the name they were recorded under.

![Recent links on Course Links: Pump Ops linked to Pump Operations with an Undo button, and CPR Refresher's link to CPR for Healthcare Providers reading undone with the date and who undid it](./images/02-152-course-links-recent.png)

![The Undo confirmation for the Pump Ops link to Pump Operations, with Keep it and Undo link](./images/02-153-course-links-undo-confirm.png)

- Each record goes back to **no course**, with the category and training type
  it had before the link, so it stops counting toward the requirements that
  name that course.
- **A record edited since the link keeps its course.** If an officer changed
  the record after linking it (more than two minutes after, so the link's own
  write does not count), the edit is theirs and is left alone. The message
  after undoing counts both: "12 records unlinked; 2 records changed since
  kept CPR for Healthcare Providers."
- Members' qualifications are re-checked. A qualification that only the link
  supported is removed, exactly as voiding the record would.
- A link can be undone once. The row then reads "undone <date> by <name>" and
  has no **Undo** button; link the name again to restore it.
- **Links made before 2026-11-19 are not listed and cannot be undone**: they
  were not recorded. Edit those records one at a time.

**Two officers at once** _(2026-11-20)_. A link records, and an undo reverts,
only the records it actually changed:

- If two officers link the same name at the same moment (or one selects
  **Link all suggested** while another links a single name), the second waits
  for the first and then finds those records already linked. A link that
  changed nothing is not added to **Recent links**, so undoing one link can
  never unlink records another link made.
- If the two collide outright, nothing is linked and the message reads
  "Another course link was changing these records at the same time. Nothing
  was linked; try again." Select **Link** again.
- An undo leaves alone any record that was re-linked or edited while the undo
  ran, and counts it among the records kept.

#### The Training Administration badge

When the course library has a suggested match for any unlinked name, Training
Administration's attention list shows "N training names can be linked to a course,
across N records" with **Review links**, and **Curriculum → Course Links**
carries the count as a badge. Only names with a suggestion count: **Link all
suggested** clears every one of them, whereas a name the library cannot match
would hold the badge up for good with nothing to click. The count is read
whenever the hub loads, so a provider sync or CSV import that brings in a new
name shows next time, and it drops as soon as you link, link all or undo.

![Training Administration's attention list with "3 training names can be linked to a course, across 14 records" and its Review links button](./images/02-154-course-links-attention.png)

When every record names a library course, the page says "Every training record
names a library course."

---

## Multi-Class Courses & Cohorts

A recruit school is one _course_ made up of many _classes_. Instead of creating
fifteen training sessions by hand for every new intake, you describe the course
once and generate each intake from it.

**Your classes** _(2026-11-01)_. If you are on the roster of a multi-class
course, such as a recruit school, it appears under **My classes** on My
Training. Open it to see the class schedule: every class with its date, time,
instructor and credit hours, and a link to its calendar event. You do not see
the roster, your classmates or anyone's progress. Your own progress is under
Pipeline Progress.

There are two pieces:

- A **syllabus**: the ordered list of classes, written once. It has no dates,
  only "how long after the course starts".
- A **cohort**: one run of the course, such as "Recruit School — Fall 2026".
  Generating a cohort turns the syllabus into real, dated training events.

### Building a Course Syllabus

<!-- video: 14-cohorts-01-syllabus.mp4 -->
<!-- /video -->

**Who can do this:** training officers.

1. Open **Training Administration → Curriculum → Course Library**.
2. Find the course. Create it first if needed. This is the _container_ course,
   such as "Recruit School".
3. Select **Manage classes**.
4. Select **Add class** and fill in:
   - **Course taught**: the library course this class covers, such as "SCBA
     Operations". This is required. It supplies the class's credit hours,
     certification settings and categories. If the course does not exist yet,
     select **+** to create it without leaving the builder.
   - **Title** _(optional)_: defaults to the course name. Use it when the same
     course appears twice ("SCBA — night evolution").
   - **Section** _(optional)_: groups classes, such as "Orientation &
     Safety". Sections become phases if you generate a pipeline.
   - **Day**: how many days after the course start this class happens. Day 1
     is the first day.
   - **Start time** and **Duration**. Either may be left blank; the class then
     takes the default start time or class length you give the cohort when you
     generate it.
   - **Credit hours** _(optional)_: defaults to the library course's hours.
   - **Room** _(optional)_: only for a class that always meets somewhere
     else, such as live fire at the burn tower. Every cohort books this room
     for this class instead of the cohort's own room. Otherwise leave it on
     the cohort's room.
   - **Counts toward certification requirements**: leave this on for classes
     taught the way a certifying body accepts. Turn it off for an informal
     in-house drill. Attendance still earns hours, but the class will not
     advance a certificate.
5. Repeat for each class. Use the up and down arrows to reorder.

Each class shows the gap since the one before it: **"Next day"**, **"2 days
later"**, the way most officers describe a schedule out loud.

> **Hint:** If your course meets on a regular pattern, do not count days by
> hand. Select **Fill from pattern**, pick the meeting days (for example,
> Tuesday and Thursday), and say which weekday the course starts on. Every
> class is spaced out for you. You can still adjust single days afterwards.

![The syllabus builder listing a recruit school's classes with their day offsets and gaps](./images/02-85-syllabus-builder.png)

### Generating a Cohort

<!-- video: 14-cohorts-02-generate.mp4 -->
<!-- /video -->

**Who can do this:** training officers.

1. Open **Training Administration → Records → Course Cohorts**.
2. Select **New cohort**. The wizard has five steps.
3. **Course**: pick the course and name the cohort. _(2026-11-17)_ Only
   courses with at least one class on their syllabus are offered; a
   single-session course with an empty syllabus used to be listed and then
   failed at the preview step. If the course you want is missing, add its
   classes in the Course Library first. Name the cohort, such as "Recruit School —
   Fall 2026". _(2026-11-04)_ You may also add a **Description**, which
   everyone on the cohort sees on its page, and **Notes**, which only training
   officers see.
4. **Schedule**: set the start date. You may also choose the meeting days, a
   default start time, a **Default class length (minutes)** _(2026-11-04)_
   (a whole number from 1 to 1440, used only for classes with no length of
   their own) and what happens when a class lands on a day you do not
   train:
   - _Keep the computed date_: leave it where it falls.
   - _Move weekends to the next weekday_.
   - _Move to the next meeting day_: uses the meeting days you chose.

   **Room** _(optional)_: the room the cohort meets in. It is booked for
   every class that has no room of its own on the syllabus.

5. **Preview**: the important step. Every class is listed with the date it
   will actually get. Anything that had to move (a weekend, a holiday) is
   flagged, along with archived courses and rooms already booked. You can:
   - change any single date and time;
   - pick a different **room** for one class. The preview checks again
     straight away, so you see at once whether the room is free. Each class
     shows the room it will book and why: _chosen for this class_, _from the
     syllabus_, or _the cohort's room_, in that order of priority;
   - tick **Skip this class** to leave one out of this intake;
   - tick any suggested holidays to skip them. The dates are worked out again
     at once, and a class that falls on one moves to the next open day.
6. **Roster**: select the members taking the course. They are enrolled in
   the pipeline and added to every class on their calendar. Only current
   members (active or probationary) are listed; a former member sent anyway
   by an out-of-date screen is skipped with a warning that names them.
   _(2026-11-19)_
7. **Generate**: review the summary. If the course has no pipeline yet,
   **Build a matching pipeline** is ticked for you (untick it if you do not want
   one); if it already has one, members are enrolled in that pipeline instead.
   _(2026-11-04)_ Two more boxes, both ticked to start with: **Ask members to
   RSVP** (each class event asks the roster to confirm attendance) and **Start
   an in-progress training record when members check in** (records are
   completed when attendance is finalized either way). Then select **Generate
   N classes**. Anything that needs a second look, such as a member who could
   not be enrolled in the pipeline, is shown as soon as the cohort is made.

Generating creates **one training event per class**, each with a linked
training session. Students see the classes on their calendar, sign in and out
with the QR code as usual, and the hours flow into their program.

![The cohort wizard's Preview step: computed class dates, a weekend-move warning, and the holidays offered as blackout dates](./images/02-104-cohort-preview-step.png)

### Running a Cohort

<!-- video: 14-cohorts-03-changes.mp4 -->
<!-- /video -->

<!-- video: 8bs-late-recruit-vertical.mp4 -->

> **Short:** [Added a Recruit Late? Decide the Classes They Missed](https://www.youtube.com/shorts/sgCSzcRwc4Y)

<!-- /video -->

Open a cohort to see its **Classes** timeline and its **Roster**. The
cohort's description, and for training officers its notes, show above the
tabs _(2026-11-04)_. There is no screen to edit them after the cohort is
generated.

A cohort reads **Scheduled** until its first class begins, **In progress**
until its last class ends, and **Completed** after that. A class reads
**Completed** once its end time has passed. Cancelled classes are left out of
the cohort's class count and its dates.

The class timeline numbers each class. It shows the class's date and start
time, status, credit hours, instructor, how many members signed up, and an
**Event** link to the calendar entry. From here you can:

| Action                        | What it does                                                                                                                                                                                                                              |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Reschedule**                | Moves the class and its calendar event together. Everyone who signed up stays signed up.                                                                                                                                                  |
| **Cancel class**              | Cancels the event instead of deleting it, so anyone signed up sees the cancellation. The class stays listed for the record.                                                                                                               |
| **Shift remaining**           | Moves every class that has not happened yet later (or earlier) by a number of days, up to 14 either way _(2026-10-29)_. Classes that already ran keep their dates. A longer move is a rescheduled course: reschedule the classes instead. |
| **Create _N_ missing events** | Appears only when a class has no event, because scheduling it failed, or someone deleted the event. It only fills gaps.                                                                                                                   |

**Reschedule** and **Cancel class** are the two icon buttons at the right of
each row. On a healthy cohort the missing-events button is absent, as in the
picture below.

![A cohort's class timeline with dates, credit hours and sign-up counts](./images/02-86-cohort-classes.png)

**Shift remaining** opens a small panel above the tabs. Type the number of
days and select **Apply**.

![A cohort page with Shift remaining opened above its tabs: Move upcoming classes by, 7 typed, the note that it goes up to 14 days either way, and Apply](./images/02-143-cohort-shift-remaining.png)

The **Roster** tab lists each member with their progress through the pipeline,
a link to their full progress, and a **Remove** action. **Add member** puts
someone on a cohort that is already running. A member who was removed stays
listed as **Withdrawn**, is not counted in the tab's number, and has **Add
back** in place of **Remove**: they return to the roster and to every class
still to come.

_(2026-12-07)_ **Add member** opens **Add a member to this cohort**: type at
least 2 letters of the member's name in **Search members by name** and choose
them from the list. Where a membership number is on file, it shows beside the
name (for example "#1042"), so two members with the same name can be told
apart. Before, the window loaded the department's inventory member list, which
a training officer without inventory access could not open.

**A member who joins late** is signed up for every class still to come, but not
for classes already held. Each missed class needs a decision from you. The
roster shows how many are waiting ("2 classes held before they joined —
decide"). The panel opens by itself when you add someone who missed classes.
For each class, choose:

- **Credit as completed**: they covered the material elsewhere. They get a
  completed training record for the class, dated the day it was held and worth
  its credit hours. The hours count toward their pipeline requirement. The
  class's own attendance does not change.
- **Schedule make-up**: pick when it runs. A class held as a
  [restricted event](./04-events-meetings.md#restricted-events-who-can-see-an-event-2026-12-20)
  cannot have one _(2026-12-21)_: _"A class held as a private meeting has no
  make-up session; credit it instead."_ Otherwise, a copy of the class ("Make-up: …")
  is added to the cohort, with the same course, hours and pipeline link, and
  put on that member's calendar only. They are credited the usual way, when
  the make-up's attendance is finalized. If you cancel the make-up, the class
  asks for a decision again.

**Credit as completed** asks first: **Credit this class?**, with **Credit as
completed** and **Keep deciding**. The dialog is drawn as information, not as
a deletion warning, because crediting adds a record and removes nothing
_(2026-12-13; it used to show the red delete style)_. Once a class is credited,
you cannot undo the decision from this panel.

**A class you cannot see** _(2026-12-21)_. If a change to a cohort would reach
a class held as a restricted event you are not invited to, moving or canceling
that class, **Shift remaining** and **Cancel cohort** are refused, and nothing
changes: _"This includes a private meeting you cannot see, so only an events
manager can change it."_

> **What students see on a cohort page.** A member on the roster opens the
> cohort from **My classes** on My Training and sees its class schedule and
> its description, not the roster, the notes, classmates' names, progress or
> attendance. A member who is not on the roster cannot open it.

### Cohorts vs. Recurring Sessions

<!-- video: 14-cohorts-04-gotchas.mp4 -->
<!-- /video -->

These solve different problems, and it is easy to reach for the wrong one:

- A **recurring training session** repeats **the same class** on a fixed
  pattern, a monthly CPR refresher. See
  [Recurring Training Sessions](#recurring-training-sessions).
- A **cohort** runs **an ordered series of different classes**, once, a
  recruit school covering orientation, then SCBA, then ladders.

If each meeting covers a different subject, you want a cohort.

### Edge Cases

| What happened                                             | What it means / what to do                                                                                                                                                                                                    |
| --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| You reorder classes but the dates do not change           | Order and timing are separate. Moving a class up the list does not move it earlier on the calendar; the builder shows "2 days earlier" to make that visible. Use **Fill from pattern**, or edit the day numbers, to re-space. |
| You fix the syllabus while a cohort is running            | The running cohort does not change, so a class in progress is never rescheduled under the students. Your fix applies to the next cohort. Edit the current one from its own page.                                              |
| You delete a class from the syllabus                      | Cohorts already generated keep their copy of the class. Nothing is unscheduled and nobody loses credit.                                                                                                                       |
| You skip a class during preview                           | The cohort numbers its classes 1, 2, 3… with no gaps, so cohort class 4 may be syllabus class 5.                                                                                                                              |
| One class cannot be scheduled (room double-booked)        | Only that class fails. The rest are created, the cohort lists the class with a **No event** badge, and you see the reason. Free up the room, then use the missing-events button.                                              |
| Someone deletes a generated event                         | The cohort lists the class as **No event**. The missing-events button rebuilds it.                                                                                                                                            |
| The course runs across a daylight-saving change           | A 19:00 class stays at 19:00 all the way through.                                                                                                                                                                             |
| Two classes land on the same day                          | Weekend and holiday moves shift each class on its own, so two can end up on one date. The preview shows it; adjust a day number before generating.                                                                            |
| A blackout date is skipped with weekend-moving off        | Correct. "Keep the computed date" only covers weekends. A blackout date always applies.                                                                                                                                       |
| You run a second cohort of the same course                | It reuses the pipeline the first one built. A member already enrolled keeps their existing progress. That suits someone repeating the course. For a fresh start, use **Start new cycle** on their enrollment.                 |
| A member cannot be enrolled (missing a prerequisite)      | They are still added to the roster and you see the reason. They are not enrolled in the pipeline until they finish the prerequisite.                                                                                          |
| You add a member half-way through                         | They are added to the classes still to come. Each missed class waits for you to credit it or schedule a make-up. See **A member who joins late** above.                                                                       |
| You remove a member                                       | Their records and any class they attended are kept. Upcoming classes come off their calendar.                                                                                                                                 |
| **Shift remaining** refuses a number past 14 or below -14 | The shift form says why. For a larger move, shift in steps or **Reschedule** the class.                                                                                                                                       |
| **Shift remaining** does not move everything              | It only moves classes that have not started, and never moves cancelled ones.                                                                                                                                                  |
| **Shift remaining** across a daylight-saving change       | The class keeps its local time. A 19:00 class moved a week across the November change is still at 19:00, and so are its event, RSVPs and check-in window.                                                                     |
| **Shift remaining** is refused as "attendance finalized"  | One class it would move has attendance already finalized and credited. Nothing moves. Reopen that event's attendance first, or leave the class out.                                                                           |
| A shift or a cancel is refused partway                    | Nothing changes. If any class refuses (a room taken on the new date, a finalized class in a cancel), every class stays as it was. A class whose event was already cancelled from the calendar stays cancelled.                |
| A class should not count toward a certificate             | Turn off **Counts toward certification requirements** on that class. Members still get the hours.                                                                                                                             |
| The course has no classes yet                             | Generating is refused with a clear message. Build the syllabus first.                                                                                                                                                         |
| A course has more than 200 classes                        | It is refused. Past 200, it is a data-entry mistake, not a course.                                                                                                                                                            |

---

## Training Programs

Select **Training > Programs** to see your department's training programs.
In **Training Administration**, the **Curriculum → Programs** tab shows the
same list, so an officer sees the programs that already exist first. **New
Pipeline** (or **Create Your First Pipeline**) opens the wizard in the same
tab, and choosing **Programs** in the hub returns to the list. _(2026-10-25)_
**Import from Registry** (NFPA, Pro Board, NREMT) now lives on **Curriculum →
Requirements**. The panel sits **below** the requirements list _(2026-11-04)_,
so the department's own requirements come first.
_(2026-12-30)_ **Training > Programs** is a list to read, the same for
everyone. Creating, importing and exporting programs, and editing
requirements, are done in **Training Administration → Curriculum**. Training
officers see a **Manage programs** link that opens it. The page has no breadcrumb;
the Training sections strip at the top marks **Programs**. A program's own
page has a breadcrumb that starts at **Programs**. Both used to show a
**Training Administration** link to training officers only. To reach the admin
page, use **Training Administration** in the Administration menu.

![Training Administration → Curriculum → Programs: the department's existing pipelines listed with their codes and phases, New Pipeline above them](./images/02-136-curriculum-programs.png)

Training programs are structured courses of study in stages, such as
"Probationary Firefighter Program" or "Officer Development". Each program has:

- **Phases**: stages of the program, in order;
- **Requirements**: training requirements linked to each phase;
- **Milestones**: key checkpoints in the program.

**Members see the programs list only.** The **Requirements** and **Templates**
tabs, and the **Import**, **New Pipeline** and **New Requirement** buttons,
appear only for training officers. So does the export icon on each program and
**Add to my department** on the sample templates. The lists themselves stay
readable for everyone.

When your department has published no programs, a member sees "Your department
has not published any training programs yet" and a short explanation of what a
program is. Members are not offered a create prompt. A search that matches
nothing shows "No programs found" to everyone.

### Viewing Your Enrollment

If you are enrolled in a program, select it to see:

- your overall progress percentage;
- your progress phase by phase;
- whether each requirement is complete;
- skill evaluations and check-offs;
- hours logged against hours required.

![Training program detail with phases, requirements, and progress](./images/02-09-program-detail.png)

> **Hint:** Some requirements are credited automatically from shift completion
> reports. If you work a qualifying shift, your hours or shift count may be
> credited toward program requirements without you doing anything.

---

## Training Pipelines

A **training pipeline** is a program built as **program → phases in order →
requirements → milestones**. Members enroll, work through each phase in order,
and The Logbook tracks their progress. This section covers building a pipeline,
enrolling members and tracking their progress. The
[Training Programs](#training-programs) section above covers what members see.

Every requirement in a pipeline has a **type** that decides how it is
completed: **hours, courses, shifts, calls, skills evaluation, certification,
checklist** or **knowledge test**. See [Requirement Types](#requirement-types)
for what each type tracks.

### Building a Training Pipeline

<!-- video: 11-build-01-program.mp4 -->
<!-- /video -->

<!-- video: 11-build-02-requirements.mp4 -->
<!-- /video -->

<!-- video: 11-build-03-launch.mp4 -->
<!-- /video -->

**Who can do this:** training officers.

Select **Training Administration → Curriculum → Programs** and then **New
Pipeline** to open the pipeline wizard. The wizard builds the whole program and **saves everything in one
step**. Its steps are:

1. **Program Info**: enter the **Program Name** (the only required field),
   description, program type and **Program Code**. The code is a short name
   such as `PROB-FF` used in reports and imports. **Target Position** says
   who the program is aimed at; it does not limit who you can enroll. When it
   names a crew seat, enrolled members can take that seat's training seat on a
   shift (see
   [03: Scheduling](./03-scheduling.md#training-shifts-a-training-seat-for-the-driver-or-officer)). Since
   2026-12-11 the list also offers **EMT**, **Paramedic** and your
   department's own seats. You can also:
   - tick **Prerequisite programs**: programs a member must finish before
     enrolling;
   - untick **Allow members to be enrolled in other programs at the same
     time** if this should be someone's only program.

   See [Enrolling Members](#enrolling-members) for what each does.

2. **Phases**: select **Add Phase** for each phase, in the order members
   complete them. Give each a name. Tick **Require officer approval to
   advance** if an officer must sign off before a member moves on (see
   [Phases & Advancing](#phases--advancing)).
3. **Requirements**: inside a phase, add requirements and choose each one's
   type. Enter the type's target, such as required hours, the course list, or
   a knowledge test's passing score and maximum attempts.
4. **Milestones**: select **Add Milestone** for checkpoints that mark key
   achievements.
5. **Review**: check everything, then select **Create Pipeline**. The
   program, its phases, requirements and milestones are created together.

   _(2026-11-09)_ The wizard keeps your progress as a **draft in this browser**,
   saved about a second after your last change. **Save draft** saves it on
   demand. When you come back you resume on the same step with a notice offering
   **Start over**. The draft is removed when the program is created (kept if
   creating it fails) and when you sign out, because station computers are
   shared. It lives only in this browser, so it does not follow you to another
   device. Milestones can now also wait on courses, skills tests and knowledge
   tests and choose who is told; see
   [Training Programs](../TRAINING_PROGRAMS.md).

![Training pipeline wizard with program details and phase list](./images/02-11-pipeline-wizard.png)

> **Hint:** The **Program Code** is optional, and nothing stops two programs
> sharing one, so pick a code that is distinct. It is shown in upper case, up to
> 50 characters. It appears on printed program pages and travels with
> the program when it is exported and shared with other departments.

**Deleting a pipeline** (**Delete pipeline** on its page) depends on whether
anyone has graduated. A pipeline with graduates is **deactivated**: completed
enrollments are kept, in-progress enrollments are withdrawn, and recertification
resets skip it so graduates' records stay. A pipeline nobody has graduated from
is deleted, with its phases, milestones, enrollments and every enrolled
member's progress, and that cannot be undone. The confirmation and the toast say
which happened. To bring a deactivated pipeline back, turn on **Show inactive**
on the Programs list (training managers only) and select **Reactivate**, or use
**Reactivate** on the pipeline's own page. Reactivating changes only the flag:
withdrawn enrollments stay withdrawn. Requirements created inside the pipeline go with it, unless
another program uses them. A requirement the pipeline only linked from the
library is not deleted. It stays in Training Requirements.

![Curriculum → Programs with Show inactive ticked: the deactivated Rope Rescue Technician pipeline listed with its Inactive badge and a Reactivate button](./images/02-138-programs-show-inactive.png)

#### Adding a requirement to a program members are already in

When you select **Add requirement** on a program's page, The Logbook asks a
question under **Members already enrolled**:

- **Hold them to it too — it is added to their progress now.** This is the
  default.
- **Only members who enroll from now on — it is recorded as waived for
  everyone already enrolled.** Every active or on-hold enrollment gets the
  requirement marked **waived**. It does not lower their progress or stop them
  advancing a phase. Members who enroll later must complete it.

The question is asked only when adding, not when editing an existing link. The
waiver is recorded in the audit log.

> **A requirement linked from the library shows the member's real standing.**
> If you link "Annual Hazmat Hours" into a program and enroll a member who
> already has 4 of its 6 hours, both their Training Requirements card and their
> pipeline show 4 of 6. The program reads the same result as the compliance
> pages. Because of that, an officer cannot type a value for it or mark it
> complete inside the program; credit the member's training record instead.
> You can still waive it for the program. Completed, withdrawn, failed and
> expired enrollments keep the progress they finished with.

### Enrolling Members

<!-- video: 09-pipelines-officer-01-enrolling.mp4 -->
<!-- /video -->

<!-- video: 11-build-03-launch.mp4 -->
<!-- /video -->

**Who can do this:** training officers.

1. Open the program and select **Enroll**, in the header beside **Edit** and
   **Duplicate**.
2. Search by name or membership number, and select each member. Each one
   appears as a removable chip above the search box. The button at the bottom
   counts them: **Enroll 3 Members**.
3. Optionally set a **Target Completion Date**. It applies to everyone you
   selected.
4. Select the button to enroll them.

**The eligibility check happens before you enroll.** The picker counts what it
found: "18 of 22 eligible". **Show eligible only** is on at first and hides
the rest. Turn it off to see members who cannot be enrolled, with the reason on
the row. They cannot be selected. A member cannot be enrolled when they:

- have **not completed every prerequisite program**;
- are already on this program (marked **Enrolled**), including an enrollment
  that is on hold _(2026-12-23)_; or
- have left the department (dropped, deceased or archived). They are no longer
  offered at all _(2026-12-01)_; before, they were listed as eligible, could be
  enrolled and were sent the notice.

An inactive program takes no new enrollments _(2026-12-01)_: enrolling into
one is refused with _"This training program is no longer active."_, and a
member who has left with _"This member is no longer with the department."_

Members on leave or suspended can be enrolled. The project owner decided on
2026-12-15 to keep it that way (TR2-24).

**Program emails** _(2026-12-22)_. A member is emailed, as well as told in the
app, when they complete a program, when a program's deadline passes, and when a
recertification cycle starts again. Enrolled and phase-advanced notices stay in
the app only. A member who turned training reminder emails off gets the in-app
notice alone. When a member leaves the department, their enrollments are left
as they stood: no deadline or recertification change is made and no notice is
sent.

**What an officer decided stands** _(2026-12-22)_. A member cannot change the
status of a requirement an officer verified, waived or marked complete, and
cannot waive one of their own. Only an officer can.

If a program's **Allow members to be enrolled in other programs at the same
time** box is unticked, nobody becomes ineligible. A member already active in
another program is marked **In another program**, and you can still enroll
them.

Both settings are shown under the program's name on its page. Change them with
**Edit**. A program cannot require itself. A circular choice (Driver Operator
requiring Recruit School while Recruit School requires Driver Operator) is
refused with a message naming the program that already requires this one.

You can see who would be skipped, and why, before you commit. Once the member
finishes the missing prerequisite program, they can be selected.

![The Enroll Members picker: members selected, the ineligible listed with their reason, and the button counting the selection](./images/02-96-bulk-enroll-picker.png)

### Tracking a Member's Progress

**Who can do this:** training officers.

On the program's **Enrollments** tab, select an enrolled member to open their
progress. From here you can:

- **Log completed activity**: record hours, shifts, calls or courses
  completed toward a requirement.
- **Change a requirement's status**: mark it complete, set it back to in
  progress, or reopen one that was completed.

Completing any requirement, of **any** type, counts toward the member's
**overall progress percentage**.

The controls on each requirement are **In progress**, **Mark complete**,
**Reopen** and **Reset**. **Reopen** appears once the requirement is complete.
**Reset** appears on anything that has been started. There is no separate
Verify button: when an officer marks a requirement complete, it is verified in
the same step and shows a **Verified** badge. A requirement counted in hours,
shifts, calls or courses also has its own number box and **Save**, so you can
credit part of it without completing it. Saving a number below the target on a
completed requirement puts it back to in progress _(2026-12-23)_.

> **Only officers can complete or credit a requirement.** Entering a number,
> recording a test score, or marking a requirement complete, verified or waived
> needs **Manage training records**. A member viewing their own progress can
> mark a requirement **in progress**. To get credit, they submit their training
> for review. They cannot set their own requirement to 100%.

![The officer's view of a member's pipeline progress, with the controls that credit and verify each requirement](./images/02-94-officer-progress-detail.png)

### Completing a Pipeline by Hand

**Who can do this:** members with **Manage training records**
(`training.manage`).

A pipeline normally completes a member by itself when every required item is
done. Sometimes it cannot: the pipeline has no active requirements, or the member
earned the credential elsewhere. For those cases an officer can finish the
enrollment by hand.

1. On the program's **Enrollments** tab, choose **Mark pipeline complete** beside
   an **Active** or **On hold** enrollment, or use the same button in the member's
   progress dialog.
2. Type the **reason**. It is required.
3. Confirm. The member gets the usual completion notice, and the action is
   recorded in the audit log with the reason and how many required items were
   still unmet.

Officers then see **Completed by hand: <reason>** on the enrollment and in the
progress dialog. Members do not see the reason, because it is an officer's note.
A completed, withdrawn, failed or expired enrollment cannot be completed this way;
reopen or start a new cycle first. A later recalculation does not undo a hand
completion, even if the member is below 100%. Starting a new cycle, reopening or
withdrawing the member clears the note.

**A program can clear a member to staff** _(2026-12-27)_. If your department
chose the program for it, completing it, by itself or by hand, ends **Still in
training** and emails the member. See
[Members in Training](./01-membership.md#members-in-training-2026-12-27).

**A new cycle gets a new deadline** _(2026-12-23)_. **Start new cycle**, and an
automatic recertification reset, move the target date to the program's next
reset date or, if it has none, give the program's full time limit again from
that day.

**Advance to next phase**, **Start new cycle** and **Reopen enrollment** in the
progress dialog also need **Manage training records**. Without it the dialog is
read-only, and an expired enrollment still shows its deadline-passed note.

![Ingrid Solberg's progress on the Hazmat Operations Refresher, which has no active requirements, with Mark pipeline complete selected: the prompt saying what completing her does, a reason typed, Keep in progress and Mark complete](./images/02-139-mark-pipeline-complete.png)

![The Hazmat Operations Refresher's Enrollments tab: Priya Raman completed, with Completed by hand and the officer's reason, and Ingrid Solberg active, reading No active requirements, with Mark pipeline complete beside her](./images/02-140-completed-by-hand.png)

### Inactive Requirements and Pipelines

- **A pipeline, or a phase, with no active requirements completes nobody.** An
  empty set of requirements is not a passing set. Progress shows **No active
  requirements** instead of a percentage. Add a requirement, reactivate one, or
  use **Mark pipeline complete**. To move a member out of such a phase, use the
  audited **Force** option when advancing. A phase with nothing required at all
  is still complete.
- **A deactivated requirement is no longer required** for the pipeline or phase,
  as in the compliance grade. Deactivating or reactivating one recalculates the
  affected enrollments, so members who had finished everything else now complete.
  It shows **Inactive — not currently required** and carries no due date.
- **A deactivated pipeline used as a prerequisite no longer blocks anyone.**
  Reactivating it restores the requirement.
- **Deactivating a pipeline from its edit form withdraws members who are still in
  it,** the same as deleting it. The confirmation says how many members are
  affected.
- **Automatic enrollment with a missing prerequisite.** When a member becomes
  Probationary and a pipeline's prerequisite is unmet, they are not enrolled in
  that pipeline, but the conversion goes ahead. Training officers get an email
  naming the member, the pipeline and what is missing. Manual enrollment from
  the old enrollment screen refuses the same way.

![The Hazmat Operations Refresher pipeline page: the notice that it has no active requirements and completes nobody by itself, and its one requirement tagged Inactive — not currently required](./images/02-141-no-active-requirements.png)

![The Deactivate pipeline confirmation for the EMT Field Internship: three members are in progress on it and will be withdrawn, graduates are kept, with Keep it active and Deactivate and withdraw](./images/02-142-deactivate-pipeline-confirm.png)

### Working Through a Checklist Requirement

A **checklist** requirement holds the list of things a member has to do: "tour
the apparatus bay", "meet the duty officer", "SCBA fit test on file". Both the
member and the officer can read the steps, and the steps are **signed off one
at a time**.

- The officer's progress row shows a **checkbox per step**.
- The member's page **lists the steps and whether each is done**.
- Completion is **steps ticked ÷ total steps**, so the requirement fills up as
  the work happens.

![A checklist requirement expanded to its steps, each with its own tick box](./images/02-87-checklist-steps.png)

![A member's progression view of a checklist, with the officer-only steps summarised beneath](./images/02-88-member-checklist-view.png)

#### Steps only the officer sees

Some steps are not the member's business: **references called**,
**background check returned**. In the requirement editor, the **eye button** on
a step hides it from the member.

**Hidden steps still count toward the total.** Otherwise a requirement could
read 100% while the background check was still outstanding. So the member sees
**"+ 3 more steps your officer records"**, and the total still matches.

In the editor, an officer-only step is **marked in amber, with the eye crossed
out**. It stays where it was in the list. You can still edit, rename and
reorder it; the eye button only changes who can read it.

![The requirement editor's checklist steps, each with its own eye toggle, the officer-recorded ones switched to officer-only](./images/02-100-checklist-steps-editor.png)

#### Edge cases

| What happened                                        | What it means                                                                                                                                    |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| You rename a step, or move it with the arrows        | The ticks already recorded stay with it. Moving or rewording a step does not reset it.                                                           |
| A checklist written long ago, as plain lines of text | It still works. Each line becomes a step. Nothing needs re-entering.                                                                             |
| Every step is hidden                                 | The member sees 0 visible steps and a "your officer records" line. It works, but the requirement probably should not be shown to members at all. |

### Recording a Knowledge Test

Use this for an exam taken **on paper**. A test the member took online records
its own score on every requirement it is linked to, so do not type that one in
as well: it would use up another of the member's attempts.

For a **knowledge test** requirement, the officer records the result:

1. Open the member's progress and find the knowledge-test requirement.
2. Type the **score percentage** and select **Record**. There is no Pass/Fail
   button. Pass or fail comes from the score. The field's label shows the
   threshold: "Test score (%) · pass ≥ 70%".
3. The score is compared to the requirement's **passing score** (70% unless
   set otherwise). A score at or above it is a **pass**, and a pass
   **completes the requirement**.
4. Each entry counts against the requirement's **maximum attempts**. The count
   shows as **"Attempts: X / N"**, and the latest result as **"Last score: 86%
   (pass)"**. Once the maximum is reached, the field and **Record** are greyed
   out and the count says "no attempts remaining".

Members can also take the test online. Once grading is final, an eligible
linked requirement can receive the member's score. Online and officer-entered
scores share the requirement's attempt allowance; an online test can set a
passing score that overrides the requirement's threshold for that attempt.
See [Online Knowledge Tests](#online-knowledge-tests).

![A knowledge-test requirement: the last score with its pass, the attempts used, and the score field that records the next](./images/02-95-knowledge-test-entry.png)

### Online Knowledge Tests

<!-- video: 16-training-07-knowledge-tests.mp4 -->
<!-- /video -->

<!-- video: 27-testing-02-knowledge-test.mp4 -->
<!-- /video -->

Training officers build and publish written tests under **Training Administration →
Evaluations → Knowledge Tests**. Members take published tests from **Training →
Knowledge Tests**. See the [Online Knowledge Tests guide](./02-knowledge-tests.md)
for all 19 question types, banks and draw quotas, linked requirements, and how
to submit, review or retake a test. _(2026-12-27)_ A member who leaves an open
test is warned, and the third time submits it, unless you change
[Leaving the test](./02-knowledge-tests.md#keep-members-in-the-test). Tests you
already had were given the same limit of 3.

### Phases & Advancing

<!-- video: 09-pipelines-officer-02-progress.mp4 -->
<!-- /video -->

A **phase completes** when all its required items are done. What happens next
depends on the phase's approval setting:

- **No approval required**: the member **moves on automatically** to the
  next phase.
- **Require officer approval to advance**: the phase stays complete until an
  officer opens the member's progress and selects **Advance to next phase**.

When a member advances, the **member** gets an in-app notification.

**Advance to next phase** sits at the top of every phased member's progress,
beside **Start new cycle**, for any training officer. It is there whatever the
approval setting. The setting only decides whether advancing _also_ happens on
its own. The button is greyed out on the last phase, where it reads **Final
phase reached**.

The button appears in the "reopen" picture further down, the same header, on
an enrollment that has also expired.

#### Phase prerequisites

A phase can name **other phases in the same program that must be finished
first**. This is not the same as the phase order:

|                         | What it answers                                   |
| ----------------------- | ------------------------------------------------- |
| **Phase number**        | The order phases are worked through               |
| **Phase prerequisites** | What must be **finished** before this phase opens |

They mean the same thing until a program has an optional or parallel track, or
someone was force-advanced past a phase. Then the order says "next" and the
prerequisite says "not yet".

Prerequisites apply whether an officer advances the member or the member
advances automatically. An officer using **Advance to next phase** with
**force** can still override them; that is what force is for.

![A phase's prerequisite picker, with the helper text separating phase order from prerequisites](./images/02-90-phase-prerequisites.png)

**Edge cases**

| What happened                                                                               | What it means                                                                   |
| ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| A phase requires itself, a phase in another program, or phases require each other in a loop | Refused when you save, with the reason.                                         |
| You delete a phase that others list as a prerequisite                                       | It is removed from their prerequisites, so nobody behind it is blocked forever. |
| You delete a phase that members are on                                                      | They move to the next phase, or to the one before if it was the last.           |
| A prerequisite points at a phase that no longer exists                                      | It is ignored. A member is never stranded by it.                                |
| The program is exported and imported into another department                                | Prerequisites carry over correctly, matched by phase number.                    |

#### Requirement prerequisites

Inside a phase (or in the program's own list, for a program with no phases) a
requirement can be marked as the one to **do first**. The other requirements in
that same phase are then **locked** until it is done.

Each requirement row on the pipeline page has a chip that works as a switch. It
reads **Any order** until you select it, and **Do this first** afterwards. You
can see at a glance which item gates the phase. There is no separate
prerequisites screen.

![A phase on the pipeline detail page: one requirement chipped 'Do this first', the rest 'Any order'](./images/02-98-requirement-prerequisite.png)

- An officer trying to sign off a locked requirement is **refused, and told
  which requirement is blocking it**.
- The member sees the step **greyed out**, reading "Locked until you finish
  …". It is not hidden, because a hidden step looks like a step that does not
  exist. This greying is on the member's own progress page. On the pipeline
  page, the officer sees the chip.

![A member's progression view: the gated requirement greyed out and reading 'Locked until you finish Firefighter I Written Exam'](./images/02-99-member-locked-requirement.png)

A requirement the member has **already finished** is never greyed out. The lock
holds back work not yet done; it does not take back credit already given.

**Edge cases**

| What happened                                     | What it means                                                                                                  |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| A requirement is used in several phases           | It is locked only when it is locked in every one of them. A shared requirement does not block unrelated work.  |
| Credit arrives automatically from logged training | It is **not** blocked. The hours really happened. Throwing them away would be worse than crediting them early. |

### When an Enrollment Runs Out of Time

<!-- video: 09-pipelines-officer-04-alerts.mp4 -->
<!-- /video -->

A program can have a **target completion date**. Members are warned as it gets
close. Once the date passes, the enrollment becomes **Expired**.

- This happens **as soon as anyone opens the enrollment**, and also in a
  **daily check** for enrollments nobody opens.
- Both the **member** and the **training officers** are told.
- Officers can **filter the Enrollments tab by status**, including expired.
  If no enrollment has the chosen status, the tab says so and offers **Show
  all statuses**.

#### Reopening an expired enrollment

Expired is not a dead end. An officer can **reopen** an enrollment. This is how
you give an extension to a member who ran out of time. Give it a new deadline of
today or later: with the old one already past, reopening is refused with _"The
deadline has passed. Set a new one to reopen."_ _(2026-12-27)_ **Reopen
enrollment** stays off until you enter a **New deadline**.

- **Nothing the member finished is lost.** Their completed requirements stay.
- Overall progress is **worked out again on reopen**. A member who finished the
  work while expired comes back marked complete.

There is no separate reopen window. Opening the member's progress from the
Enrollments tab shows it all at the top: how far they got before the deadline,
the new deadline, and the button.

![An expired enrollment opened by an officer: the deadline it ran past, and the reopen control with its new date](./images/02-101-expired-enrollment-reopen.png)

#### Deadline reminders, per program

<!-- video: 11-build-04-rules.mp4 -->
<!-- /video -->

Each program sets its **own** reminder schedule. Select **Edit** on the program:

| Setting                                                        | Effect                                                                                                     |
| -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| **First warning (days before the due date)**                   | The first reminder.                                                                                        |
| **All reminder days (optional)**                               | Several days, such as "30, 14, 7". Left blank, it uses the first warning plus reminders 14 and 7 days out. |
| **Only remind members below this percent complete (optional)** | Skips members already on track, so a reminder means something when it arrives.                             |

The schedule you set is the schedule that is used.

#### A due date per requirement

When you add or edit a requirement in a pipeline (in the wizard, or with
**Edit requirement** on the program page) the **In this program** section has
three settings that apply only to this program:

| Setting                         | Effect                                                                                                                                              |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Due after enrollment (days)** | The requirement is due this many days after each member enrolls. Changing it moves the date for everyone already enrolled. Blank means no due date. |
| **Description members see**     | Shown to members on their progress page instead of the requirement's own description. Use it to say how _this_ program wants it done.               |
| **Message when completed**      | Emailed to the member, once, when they complete the requirement. Members do not see it before then.                                                 |

A member with a due date is reminded by email on the program's reminder
schedule above, then told **once** if the date passes. The member's progress
page and your **Manage progress** view show each requirement's due date, and
**Overdue** once it has passed. A requirement that is completed, verified or
waived is never overdue and gets no reminders.

![Edit requirement on a program: the In this program section with Due after enrollment (days) set to 30, the description members see and the message sent when it is completed](./images/02-111-program-requirement-settings.png)

### What Automatically Updates Progress

<!-- video: 10-pipelines-02-automatic.mp4 -->
<!-- /video -->

These actions credit pipeline progress without anyone editing the enrollment:

- **Completing a shift report.** A filed and approved shift completion report
  credits matching hours, shifts, calls and skills (see
  [Shift Completion Reports](#shift-completion-reports)).
- **Approving a linked training session.** Approving a session that is
  **linked to the program** credits progress, matched by a specific
  **requirement** or by training **category**.
- **Passing a linked skills test.** Passing a skills test **linked to a
  requirement** completes it (see the
  [Skills Testing](./09-skills-testing.md) guide). Any member may run an
  official skills test, so the credit lands when a **training officer
  approves the result**, not when the examiner submits it. An unapproved pass
  waits in the officer's review queue and credits nothing yet. When a training
  officer runs the test themselves, it is approved in the same step and
  credits straight away.
- **An approved outside course.** A course brought in from an outside system,
  such as Vector Solutions, credits any requirement it matches by category, if
  the requirement accepts outside credit.

> **No double counting.** Each credit is tied to where it came from: the shift
> report, the session, the imported record, the submission. If the same source
> is processed again (a course synced twice, a report filed again, a
> submission approved again), it is recognized and **not** credited twice.

> **A correction can reopen a requirement** _(2026-11-23)_. If a shift report
> is corrected, a training session is finalized again, or a credited record is
> voided, and that leaves a member below a requirement they had completed, the
> requirement goes back to **In Progress**. Training officers get an email and
> a notification. Nothing else changes: certificates already issued stand, the
> program stays completed if it was, and any phase the member reached is kept.
> A correction that still leaves them at or above the target changes nothing.
> A requirement a training officer marked **Verified** or **Waived** is never
> reopened this way, and neither is one with no number to fall below (a
> certification or a checklist). If a later correction brings the member back
> up to the target, the requirement completes again by itself. The officers
> told are current members holding a training-officer role; the email goes to
> those who have not turned off **Training officer duties** email, and its
> wording is the
> **Program Requirement Reopened** template under **Communications > Email
> Templates > Training & Certifications**, which a department can switch off
> there. The in-app notification is always sent.

### Viewing Your Own Progress (Members)

<!-- video: 10-pipelines-01-progress.mp4 -->
<!-- /video -->

On **Training > My Training**, find your program in **Pipeline Progress** and
select **View full progress**. On the card, each program and requirement
carries a status in plain words: **Not started**, **On hold**, **Withdrawn**, **Waived**,
**Verified** (green, as completed) or **Expired** (red) _(2026-12-13; these used
to print as codes such as `on_hold`)_. The full progress page shows:

- your **current phase**, marked **"You are here"**;
- your **overall percentage** complete;
- **time remaining** in the program;
- your **next milestones**;
- **every requirement grouped by phase**, with whether each is complete;
- each requirement's **due date**, where your program sets one, and
  **Overdue** once it has passed;
- the program's own description of a requirement, where it has one.

![A member's full pipeline progress: the current phase marked You are here, with milestones and every requirement](./images/02-93-member-full-progress.png)

![One program on the Pipeline Progress card of My Training: Recruit School Pipeline with its status chip and 60%, each requirement as "name · N%" with its status, and View full progress](./images/02-112-pipeline-progress-card.png)

### Attending a session for a phase you have not reached

<!-- video: 10-pipelines-03-pace.mp4 -->
<!-- /video -->

A training session can be **tied to a phase** of a program. That tie is what
credits your attendance to the right requirement.

**Nothing warns you, and nothing stops you, if the session belongs to a later
phase than yours.** You can RSVP and attend, and the hours are recorded.
Attending early is rarely wrong: a recruit sitting in on a later drill loses
nothing. But the session list is not filtered to what you are ready for. An
officer planning a session for one phase should say so in its description.

---

## Training Requirements

<!-- video: 05-officer-04-programs.mp4 -->

> **Video:** [Training Programs and Requirements](https://www.youtube.com/watch?v=Q-E-K_oSiG0)

<!-- /video -->

**Who can do this:** training officers.

Open **Training Administration → Curriculum → Requirements** to manage the department's
training requirements. The **Import from Registry** panel is below the list
_(2026-11-04)_ (see
[NCCR Recertification Standards](#nccr-recertification-standards)).

**Inactive requirements are hidden** _(2026-11-08)_. The list shows active
requirements only. Tick **Show inactive** beside the filters to see the
inactive ones, for example to reactivate one or delete it.

**When the list cannot be loaded** _(2026-11-27)_. The page shows the reason
in a red box with **Retry**, in place of the list. Before, a failed load
showed **No Requirements Found**, which looked like a department with no
requirements and invited creating them again.

**Duplicating a requirement.** The copy button on a requirement makes a new
one named "_name_ (Copy)" with the same settings. _(2026-11-27)_ It now also
copies **Sessions to Attend (%)** and the Chief's-override setting, so a
session-attendance requirement can be duplicated; before, that copy always
failed with _"Failed to duplicate requirement"_. _(2026-12-11)_ It also copies
**Tell the chief after this many days out of compliance** (see
[Monthly Training Emails](#monthly-training-emails-2026-12-09)). If the copy and another
session-attendance requirement cover the same members, the overlap warning
appears, as it does after a save.

**Deleting a requirement** _(2026-11-08)_. Select the delete button and the
dialog checks what uses the requirement first.

- **Nothing uses it:** confirm, and it is deleted.
- **Something uses it** (a pipeline, member progress, tests, sessions, Chief
  overrides, waivers or compliance profiles): the dialog lists each with a
  count and gives two choices.
  - **Deactivate (recommended)** stops grading anyone against it and keeps
    every record. Use this to retire a requirement members have been graded
    against. You can reactivate it later.
  - **Permanently delete** is for a requirement created by mistake or while
    setting up. It shows what is **deleted with it** (pipeline links, member
    progress toward it, recertification pathways, session attendance links,
    Chief overrides) and what is **kept, without this requirement** (tests,
    sessions, course classes, compliance profiles, waivers). A waiver that
    excused only this requirement is deactivated. Type the requirement's name
    to confirm. This cannot be undone.

**When the requirement form finds a problem** _(2026-11-23)_. The requirement
form (opened from **Curriculum → Requirements**, and from a program's
page) names each problem under its own field, and lists them
all in **Fix these and save again** at the top. Before, it showed one message
at a time in a pop-up that vanished and pointed at no field. The fields it
checks are the name, the target the type needs (hours, shifts, calls, the
evaluation counts, **Sessions to Attend (%)**, the passing score, or a course
for a Courses requirement), who the requirement applies to, the
grandfathering date and catch-up deadline, and a year outside 2020–2100.

- **A new requirement is created only once nothing is flagged.** Nothing is
  saved until you fix every field.
- **Editing saves everything else.** If one field is refused, the rest of your
  changes are saved, the form stays open and says, for example,
  _"Requirement saved, except name. Fix it and save again."_ The refused field
  keeps its stored value.
- **A refused target holds back the type with it.** If the target is refused,
  the requirement keeps its stored type and target, so a new type is never
  saved with the wrong kind of target. The grandfathering date and the
  catch-up deadline are likewise saved together or not at all.
- **Saving for new members only** makes a new copy of the requirement (see
  ["Who does this change apply to?"](#who-does-this-change-apply-to-saving-a-change-for-new-members-only)),
  so it saves whole or not at all: _"Saving for new members makes a new copy,
  so fix these first."_
- **Closing asks first.** Escape, the **X** and **Cancel** ask before throwing
  typed changes away (**Keep editing** / **Discard changes**). The name counts
  toward its 255-character limit as you type.

### Requirement Types

| Type                                  | What the member must do                                           | What you enter                                                              |
| ------------------------------------- | ----------------------------------------------------------------- | --------------------------------------------------------------------------- |
| **Hours**                             | Build up a number of training hours                               | Required hours                                                              |
| **Courses**                           | Complete a specific list of courses                               | Courses picked from the course library                                      |
| **Certification**                     | Get or keep a specific certification                              | Courses that earn it, from the course library (**Certification earned by**) |
| **Shifts**                            | Complete a number of qualifying shifts                            | Required shifts                                                             |
| **Calls**                             | Respond to a number of qualifying calls                           | Required calls                                                              |
| **Skills Evaluation**                 | Pass a hands-on skills evaluation                                 | —                                                                           |
| **Checklist**                         | Complete a set of check-off items                                 | Checklist items                                                             |
| **Knowledge Test**                    | Pass a written test                                               | Passing score (%), optional max attempts                                    |
| **Evaluated Shifts**                  | Complete a number of shifts with a submitted shift evaluation     | Required evaluated shifts                                                   |
| **Transports**                        | Record a number of transports on submitted shift evaluations      | Required transports                                                         |
| **Refusals**                          | Record a number of refusals on submitted shift evaluations        | Required refusals                                                           |
| **Evaluated Calls** _(2026-11-15)_    | Record a number of calls on submitted shift evaluations           | Required evaluated calls                                                    |
| **Session Attendance** _(2026-11-04)_ | Attend a share of the training sessions linked to the requirement | **Sessions to Attend (%)**                                                  |

The form shows the right value box for the type you choose, and checks it
before saving. **Required Hours** appears only when the type is **Hours**
_(2026-12-13)_. Before, the requirement editor showed it on every type, but a
number typed there on any other type was quietly not saved.

The four shift-evaluation types (**Evaluated Shifts**, **Transports**,
**Refusals** and **Evaluated Calls**) count what submitted shift evaluations
record. **Calls** counts calls from shift reports; **Evaluated Calls** counts
calls on evaluations; neither counts the other's. See
[What a submitted evaluation credits](#what-a-submitted-evaluation-credits-and-when-it-changes).

### Session Attendance: Attend a Share of the Linked Drills _(2026-11-04)_

<!-- video: 8ft-attend-a-share-of-drills-vertical.mp4 -->

> **Short:** [Attend 60% of the Drills](https://www.youtube.com/shorts/IUFhklLhEL4)

<!-- /video -->

Use a **Session Attendance** requirement when the rule is "attend 60% of the
department's drills", not a number of hours. It counts sessions, so a two-hour
drill and a four-hour drill count the same.

**Creating one:**

1. Open **Training Administration → Curriculum → Requirements** and create a
   requirement.
2. Set **Requirement Type** to **Session Attendance**. The **Training Type** box
   disappears: this type does not read it. (**Required Hours** shows only on an
   **Hours** requirement.)
3. Enter **Sessions to Attend (%)**, from 1 to 100. It is required; the form
   refuses to save without it ("Enter the share of linked sessions to
   attend.").
4. Set the frequency and who it applies to as for any requirement, and save.

**Linking the sessions it counts.** Only sessions linked to the requirement
count. A session linked to none is optional and counts against nobody. One
session can count toward several attendance requirements at once; the same
drills graded at 60% for active members and 30% for senior members, say.

- **When you create the session.** On the training-event form's **Training
  Info** step, under **Counts toward attendance**, tick each attendance
  requirement the session counts toward. The box appears only once the
  department has a Session Attendance requirement. For a recurring session, the
  ticks apply to every session in the series. Leave them all unticked and the
  session counts toward no attendance requirement.
- **Counting is not the same as mandatory** _(2026-11-11)_. A tick makes
  attendance count toward that requirement's percentage; it does not make
  attending the session mandatory. That is **Mandatory attendance** on the
  **Settings** step. Your ticks suggest who it is mandatory for there; see
  [Mandatory for, suggested from the ticks](#mandatory-for-suggested-from-the-ticks-2026-11-11).
  An approved attendance waiver still leaves the session out of that member's
  percentage.
- **Afterwards, from the event page** _(2026-11-11)_. The event's **Training
  details** card lists the linked requirements with their percentages, or
  "None: this session is not graded against an attendance requirement."
  Officers who can manage events select **Edit training details**, which opens
  the training-event form on **Training Info**; tick or untick, then **Save
  Changes** on **Review**. Unlike the other training details, this can be
  changed after attendance is finalized; it changes how the session is graded,
  not any record. That is how you link drills held before the requirement
  existed.

**Who sees which sessions count.** A session linked to an attendance
requirement carries a **Counts toward attendance** badge on its event card in
the events list, on the calendar and on its event page, so members know which
drills they are expected at. _(2026-11-18)_ The badge shows only while at least
one linked requirement is **active**. A session linked only to deactivated
requirements counts against nobody, so it no longer carries the badge. The
session editor still lists those old links so you can remove them.

**How compliance counts it.** For each member, in the requirement's current
period:

- A session counts once its attendance is **finalized** and its event was not
  cancelled. An open session does not yet count for or against anyone.
- Sessions held before the member joined are not charged to them.
- A member attended a session when finalizing it gave them a **completed**
  training record. Under **Require sign-off** that is after an officer approves
  the attendance.
- A session on a day covered by a training waiver or leave of absence (one
  covering this requirement, or every requirement) is not charged, unless the
  member attended anyway, in which case it counts.
- The member needs the percentage of the sessions charged to them, rounded up:
  60% of 5 sessions is 3, 60% of 4 is 3.
- With no linked session held yet in the period, the requirement is not
  graded: the member's card reads **No sessions held yet** and "Not graded
  until a session is held".
- With every session excused, it counts as met but reads **Excused for the
  whole period** rather than met, on the card and in the Compliance Matrix.

The Compliance Matrix describes the requirement as, for example, "60% of
sessions", and counts a member's progress in sessions.

> **A requirement must apply to someone.** If **Applies to all members** is
> unticked, choose at least one member category. The form will not save a
> requirement that applies to nobody, because it would quietly vanish from
> every member's compliance view.

**Applying a requirement to every operational member** _(2026-10-27)_. Under
**Member Categories**, the **Operational members** button ticks **Active**,
**Probationary** and **Life** in one go (the operational members still
serving) and **Senior** too, if your department has a **Senior** membership
tier _(2026-11-17)_. The hint beside the button names what it ticks ("Active,
Probationary, Life and Senior Member" where the tier exists). A department
without that tier sees no change. The button leaves **Retired** out: a
[Retired Life member](./01-membership.md#retired-life-members-2026-12-29) is
excused from every requirement, so ticking it changes nothing for them. When all of them are ticked (Senior included, where
it exists), the button shows a check mark; selecting it again unticks them.
Requirements scoped with the button before 2026-11-17 do not have Senior
ticked: open each one and select the button again, or tick **Senior** by hand.
**Retired**, **Administrative**
and **Honorary** are left as you set them either way.

**Your department's own membership tiers are listed too** _(2026-11-14)_.
**Member Categories** lists the built-in categories followed by any tiers
your department has added (for example **Senior**). Before, only the built-in
ones were listed, so a requirement scoped to Active and Probationary quietly
left out every Senior member with no box to bring them back. Open a scoped
requirement and check the new boxes. A category a requirement already carries
is always shown, so it can be unticked even if the tier list fails to load.

Requirements saved before 2026-11-06 with **Retired** ticked keep it. Retired
Life members are not graded on them either way _(2026-12-29)_, so there is
nothing to change.

![A new requirement's Member Categories with Applies to all members unticked and Operational members selected: its check mark, and Active, Probationary and Life ticked while Retired, Administrative and Honorary are not](./images/02-135-requirement-operational-members.png)

### The Chief's override of a session attendance requirement

<!-- video: 04-chief-20-override.mp4 -->
<!-- /video -->

Waiving a missed drill stays routine and goes through
a [training waiver](#waivers). An override is the rare exception: the
Chief counts a member as meeting the requirement over dates the Chief chooses,
however short their attendance, with a reason on record.

1. Tick **Allow the Chief to override it for a member** on the requirement form
   (off by default).
   Switching it off later suspends every override on it without erasing them.
2. A member holding a **Chief** position opens the member in the Compliance
   Matrix and uses **Chief override**: dates (starting from the requirement's
   current period), a required reason, and **Revoke**. This is tied to the Chief
   position, not a permission, so no role, wildcard or the IT Manager's access
   reaches it.
3. The cell then reads **Met by the Chief's override**. The real attendance
   count is still shown, and a member who met the requirement on their own is
   never labelled overridden. An override excuses no month and no other drill.

The Chief cannot override their own requirement _(2026-11-15)_: the grant is
refused with "You cannot grant an override on your own requirement". The
Chief's own absence goes through a [training waiver](#waivers) instead, which
someone else decides.

**Revoke** asks first _(2026-12-30)_: choose **Revoke override** or **Keep it**.
Overrides are revoked, never deleted; grant and revoke are audited with ids and
dates only, and the reason is stored encrypted.

![The Create Requirement form with Session Attendance selected, the attendance percentage field, and the option to allow a Chief override](./images/02-209-session-attendance-requirement.png)

![The create-session checklist with Quarterly Drill Attendance selected](./images/02-216-session-attendance-checklist.png)

![The Compliance Matrix shows Met by the Chief's override and the Chief override control](./images/02-217-session-attendance-override.png)

![The Quarterly Ladder Drill calendar card shows Counts toward attendance](./images/02-218-session-attendance-event-card.png)

### Never Use an Hours Requirement for a Required Topic

> **Warning: read this before creating any yearly refresher.** An **Hours**
> requirement counts **every** completed hour that matches its filters. If the
> only filter is a training type such as _Continuing Education_ or
> _Refresher_, then **any** course of that type satisfies it, whatever the
> course was about. The member shows as compliant. The requirement is not met.

**This has happened.** A department set up its yearly _HIPAA Privacy &
Security Awareness_ refresher as "1 hour of Continuing Education". It then
imported its members' Target Solutions completions. One member had taken two
medical courses, _Hematology_ and _Sepsis_, and **no HIPAA training at all**.
The HIPAA refresher showed as complete: **2 of 1 hours**. Nothing on the screen
looked wrong. Every member with an hour of medical continuing education read the
same. The department believed its HIPAA training duty under 45 CFR 164.530(b)
was met when it was not. The mistake shows only when someone opens a member's
record and asks _which_ courses met the requirement, or when an auditor does.

**The rule:** when a law, a standard or your own policy names a **subject**
(HIPAA, bloodborne pathogens, hazmat, harassment prevention, a code of conduct,
whistleblower protections), the requirement must name the **course**, not an
amount of time.

| The rule says…                                         | Use                                                                                                                                |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| "Complete HIPAA training each year"                    | **Courses**, linked to your HIPAA course in the library                                                                            |
| "Read and acknowledge the code of conduct each year"   | **Courses**, linked to that policy's library course                                                                                |
| "36 hours of continuing education a year, any subject" | **Hours**, filtered by training type: here "any course counts" really is the rule                                                  |
| "8 hours of hazmat refresher training"                 | **Courses** linked to a course of that length, or **Hours** limited to a Hazmat **category** that holds nothing but hazmat courses |

An Hours requirement is only safe for a topic when it is limited to a
**training category** (or course) that holds nothing but that topic. A category
such as _EMS_ or _Medical_ is not narrow enough.

**Check your department now:**

1. Open **Training Administration → Curriculum → Requirements**. Look for any
   requirement named for a subject (HIPAA, Bloodborne Pathogens, Hazmat,
   Harassment, Code of Conduct…) whose type badge reads **Hours**.
2. A requirement made from the older HIPAA, Bloodborne Pathogens or Hazmat
   templates shows a **yellow warning** on its card. Treat that warning as a
   compliance finding, not a suggestion.
3. Edit each one: change the type to **Courses** and pick the library course.
   If the course is not in the library yet, add it first.
4. If the course comes from a training provider, match the provider's course
   to that library course on the integration's **Courses** tab (see
   [Training Integrations](./16-integrations.md#course-mappings)).
   Otherwise completions of it will not count.
5. Open the compliance view for a few members. Confirm the requirement is met
   by the right course, and unmet for anyone who never took it.

Expect some members to drop out of compliance when you make this change. That
is the point: they were never compliant, and the screen was hiding it.

### Picking Courses from the Library

<!-- video: 8z-course-ids-vertical.mp4 -->

> **Short:** [Your Course Requirement Shows Everyone Incomplete](https://www.youtube.com/shorts/EwEfSF8ofSk)

<!-- /video -->

**Courses** and **Certification** requirements pick from the department's
course library. You do not type course names. The same picker appears in all
three places a requirement is set up: the pipeline wizard, the pipeline's
requirement window, and the department Requirements page.

So one completion can satisfy two rules. A recruit-school phase can point its
"CPR" requirement at the same CPR library course the department-wide
requirement uses. A member who takes CPR once is credited against both.

> **The NIMS/ICS Initial Certification template** lists its four courses
> (ICS-100, ICS-200, IS-700, IS-800) in its description for you to link. A
> shared template cannot know your department's own library courses.

> **Changing a requirement's type away from Courses or Certification clears
> its course links.** A leftover link would quietly limit the hours count to
> that one course.

> **Changing the due-date type away from Fixed Date clears the old due date.**
> The deadline then comes entirely from the period you chose.

### Freshness Window: "taken within the last N days"

<!-- video: 8y-freshness-vertical.mp4 -->

> **Short:** [Taken Within the Last 180 Days](https://www.youtube.com/shorts/b77qUUnLYHE)

<!-- /video -->

Beside the course picker is an optional freshness setting, **Require a recent
completion**. It makes a requirement demand that the completion itself be
recent: _"CPR taken within the last 180 days"_. It is off unless you turn it
on.

A **One Time** requirement cannot express this on its own. A one-time
requirement has no time limit, so a member who took CPR three years ago counts
as satisfied forever. A recruit school needs to reject that.

> **This is not the same as a rolling period.** It is easy to mix them up:
>
> |                      | Asks                             | Applies to                               |
> | -------------------- | -------------------------------- | ---------------------------------------- |
> | **Rolling period**   | "How often must this be redone?" | A repeating duty on the **member**       |
> | **Freshness window** | "How old may the completion be?" | How long a **single record** stays valid |
>
> Because they are separate, your department's one-time CPR requirement and a
> recruit pipeline's 180-day one can point at the **same course** and disagree
> about the **same record**. That is intended.

**Edge cases:**

- The freshness window only ever _removes_ records. The narrower of the
  freshness window and the requirement's period always wins.
- **An officer signing off a record cannot get around it.** Applying a record
  or approving a submission checks the completion date first. Crediting a
  three-year-old record to a 180-day requirement is refused before anything is
  saved.
- **A record with no completion date fails the check**, because its age cannot
  be checked. At the approve step you see: "That training has no completion
  date, so it can't be credited toward this requirement's N-day window."
  Nothing is saved. Ask the member to resubmit with the date, or enter the date
  yourself before applying.
- **You can turn the window off again** by clearing the field.

### Requirement Templates

Select **Use Template** on the Requirements page to start from a ready-made
requirement based on a common standard. Choosing a template opens the form
already filled in. Check the hours, the due-date settings and who it applies to
(narrow it to member categories if needed) before saving.

Built-in templates:

| Template                               | Standard              | Starting settings                                    |
| -------------------------------------- | --------------------- | ---------------------------------------------------- |
| NFPA 1001 Firefighter Annual Training  | NFPA 1001             | 36 hours, yearly, calendar period                    |
| NFPA 1500 Occupational Safety Training | NFPA 1500             | 8 hours, yearly, calendar period                     |
| NREMT EMT Recertification              | NREMT                 | 40 hours, 24-month rolling period                    |
| CPR/BLS Certification                  | —                     | Certification, 24-month rolling period               |
| Hazmat Operations Refresher            | OSHA 29 CFR 1910.120  | Courses (link your hazmat course), yearly            |
| Bloodborne Pathogens Annual Refresher  | OSHA 29 CFR 1910.1030 | Courses (link your BBP course), yearly               |
| HIPAA Privacy & Security Awareness     | 45 CFR 164.530(b)     | Courses (link your HIPAA course), yearly             |
| SCBA Fit Test & Respiratory Protection | OSHA 29 CFR 1910.134  | Checklist (4 items), yearly                          |
| NIMS/ICS Initial Certification         | FEMA NIMS             | Courses (ICS-100, ICS-200, IS-700, IS-800), one time |
| New Member Orientation Checklist       | —                     | Checklist (5 items), one time, probationary members  |

Each template in the picker carries the same badge as a requirement card:
**One Time** for a one-off template (NIMS/ICS, New Member Orientation),
otherwise **Rolling** or **Calendar Period**. Its frequency reads as the form
words it (**Every 2 years**, **One time**), and a template that needs no hours
shows no hours figure rather than a bare "0". _(2026-12-13: one-time templates
used to be badged "Calendar Period".)_

Templates based on a national standard show where they came from (NFPA,
NREMT, OSHA, HIPAA, FEMA) with the standard or legal citation. Requirements
made from them carry a source badge, so they do not look like rules your
department invented.

**Single-topic templates are Courses requirements.** HIPAA, Bloodborne
Pathogens and Hazmat each require training on one subject. Their templates ask
you to pick that course from the library, and the form will not save until you
do. Requirements made from older versions of these templates were Hours
requirements and are **not** changed for you. Their cards show a warning until
you edit them into a Courses requirement linked to the right course. Fix them;
do not ignore the warning. When the provider releases a new version of the
course, match it on the integration's **Courses** tab so it keeps counting.

### Frequency and Due Dates

| Frequency         | What it means                                                                   |
| ----------------- | ------------------------------------------------------------------------------- |
| **Annual**        | Starts again each year                                                          |
| **Every 2 Years** | Counted over the requirement's year and the year before (or this year and last) |
| **Quarterly**     | Starts again every quarter                                                      |
| **Monthly**       | Starts again each month                                                         |
| **One Time**      | Must be completed once                                                          |

**Leave Year empty to mean "the current year".** A requirement with no
**Year** rolls over by itself each January. A new requirement starts with this
year filled in, so clear the box if you want it to roll over. Editing a
requirement now keeps an empty **Year** empty _(2026-12-01)_: before, the form
filled in this year and saved it, so fixing a typo pinned the requirement to
that year and it kept grading against it after New Year. If you edited a
yearless requirement before this date, open it and check its **Year**.

A new requirement starts with your device's current year filled in, not an
empty "current year". The project owner decided on 2026-12-15 to keep it that
way (TR2-27), so clear **Year** if the requirement should follow each year.

| Due-date type       | What it means                                          |
| ------------------- | ------------------------------------------------------ |
| **Calendar Period** | Based on the calendar year, quarter or month           |
| **Rolling**         | The last N whole calendar months, ending with this one |
| **Cert Period**     | Based on certification expiry dates                    |
| **Fixed Date**      | A specific due date                                    |

**Fixed Date** needs a due date and **Rolling** needs its number of months (1 to
120): the form asks for either one before it saves. Changing the type away from
Certification also puts back the training type and due-date type that choosing
Certification had filled in.

![Training requirements management table](./images/02-16-requirements.png)

### When a Yearly Class Isn't Counted

A member took the yearly class (HIPAA in December, say) and the requirement
still reads unmet. Work down this list in order. Each cause is a setting on the
requirement (**Training Administration → Curriculum → Requirements**, then edit) or on
the record.

**1. Which window is the requirement counted over?** The window decides which
completion dates can count at all.

| Requirement settings                                   | Window on 2026-10-13                  | A class taken 2025-12-02 counts for                                                    |
| ------------------------------------------------------ | ------------------------------------- | -------------------------------------------------------------------------------------- |
| **Calendar Period**, start month January, no end month | Jan 1 – Dec 31, 2026                  | 2025 only. It does not count today.                                                    |
| **Calendar Period**, start November, end **December**  | Nov 1 – Dec 31, 2026 (or the end day) | Nothing yet. Only a Nov–Dec 2026 class counts, and the requirement resets every Jan 1. |
| **Calendar Period**, start November, end **January**   | Nov 1, 2025 – Oct 31, 2026            | The whole year, until Oct 31, 2026. The next window opens Nov 1.                       |

If your practice is "everyone takes it in November or December and is covered
until the next one", you want the last row, a **cross-year window**:

1. Set **Period Start Month** to November and **Period Start Day** to 1.
2. Set **Period End Month** to a month **before** the start month. January
   works, and the form notes "Cross-year window". An end month in the same
   year, such as December, gives the middle row instead.
3. Leave **Period End Day** blank, which means the last day of the month. A
   leftover **1** there ends the window on the first. _(2026-11-27)_ A day
   the month does not have, such as June 31, is read as that month's last
   day. Before, one such requirement made the Compliance Matrix, the
   dashboard, My Training and the profile card fail to load for the whole
   department. _(2026-12-08)_ Saving such a day is now refused: the form marks
   **Period start** or **Period end** with, for example, _"June has no day 31
   (end of the period)"_. A requirement saved before keeps being read as the
   month's last day until someone edits it.

From November 1 the new window is open, and the requirement reads unmet until
the member takes the class again. Before then, the member's upcoming list shows
the requirement as **Opens Nov 1**, so they know when to do it.

**Leave and pace are worked out over the months you named** _(2026-12-14)_.
The window stays open after January only so that a late class still counts.
What a member owes is still spread over November to January: leave and
waivers reduce the target over those three months, and the monthly pace is
the target divided by three. Before, the stretched window was used from
February 1, so with nothing else changed a member on leave all December owed
8 of 12 hours on January 31 and 11 of 12 the next day, and their pace fell
from 4.0 to 1.0.

**2. Is the record linked to the requirement's course?** A **Courses**
requirement credits only records linked to the library course it names. It does
not match by name, on purpose: a "CPR Refresher" must not credit a "CPR"
requirement. A record imported from an outside provider (TargetSolutions,
CAPCE) is linked only once the provider's course has been **matched** to a
library course.

- Open **Training Administration → Settings & Data → Integrations**. Check that the
  provider's course is matched to the **same** library course the requirement
  lists under **Courses to complete**. The provider's Course ID is in the
  name, for example "CAPCE HIPAA Awareness (3088740)". Similar names are easy to
  mix up, and the list cuts off long ones.
- Matching a course also links the records already imported from it. It leaves
  alone a record an officer linked to a different course by hand.
- A provider that issues a **new version** under a new Course ID needs the new
  ID matched too. Members who took it are credited as soon as it is.

**3. Is a freshness window turned on?** **Require a recent completion** (see
[Freshness Window](#freshness-window-taken-within-the-last-n-days)) can make a
record too old to count even inside the window. It only matters when it is
shorter than the window. With 180 days, a class from December 2, 2025 stops
counting on May 31, 2026, even though a November–January window runs to
October 31. A setting of 365 days or more never outlasts a yearly window.

**4. Does the requirement accept imported credit?** Under **External /
Imported Training Credit**, the box **Accept external / imported training
credit for this requirement** is **off** unless you tick it. While it is off, a
record imported from an outside provider is not credited to the requirement by
category. The requirement must be met in-house or by an officer's sign-off.
Turn it on for a requirement that online or outside training may satisfy;
HIPAA is the usual example.

**5. Is the record completed?** Only **completed** records count. A record
waiting for approval has no completion date, so it is listed under **No completion
date** on the member's History tab until an officer approves it.

The member can see most of this themselves. **My Training** shows the
requirement's progress and, for a window about to open, an **Opens** row. The
**History** tab shows each record's status.

### Existing Members: Exempting or Giving a Catch-Up Deadline

When a department raises its training standard, it does not have to turn its
whole roster non-compliant overnight. The requirement form has an **Existing
Members** section. It separates members already on the roster from new ones by
**join date**. A member's join date is their hire date, or the date their
account was created when no hire date is recorded.

| Choice                       | What it does                                                                                                                                                                                                   |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Apply to everyone**        | The default. Every member it applies to is held to it now.                                                                                                                                                     |
| **Exempt existing members**  | Members who joined before the date in **Existing members joined before** are not graded on it at all. It is left off their My Training page, profile card and the Compliance Matrix, and reads N/A on exports. |
| **Give a catch-up deadline** | Existing members are held to it, but have until **Existing members must meet it by**. Until then, an unmet requirement reads as due by that date and counts **neither for nor against** their standing.        |

On the requirement card, a requirement with a catch-up deadline carries a line
such as "Members who joined before Jan 1, 2027 have until Jun 30, 2027".

In the Compliance Matrix, an existing member inside the catch-up period shows a
blue **Catching up** mark ("Existing member · not yet met", "Due by _date_").
On the printed matrix the cell reads **Due**, and the legend reads _"Due —
existing member, before their catch-up deadline"_. On the scheduling module's
report, a member in this state shows as **blue** on the requirement bars.

The same rule decides which requirements count for a member everywhere: the
dashboard, the Compliance Matrix and its print view, the member profile's
training card, My Training, the compliance officer report, the scheduling
shift and hours report, the forecast, and the CSV and
PDF exports. Where a requirement does not apply to someone, the exports and
forecast print **N/A**. Requirements limited to certain roles are respected on
all of these screens too.

> **Check hire dates before you rely on a cutoff.** A member with no hire date
> is dated from the day their account was created. If your roster was imported
> without hire dates, every imported member seems to have joined on the import
> day. If that day is on or after your cutoff, long-serving members are graded
> as new members. Record hire dates first, or choose a cutoff earlier than the
> import. See [KNOWN_LIMITATIONS.md](../KNOWN_LIMITATIONS.md).

![The Existing Members section of a requirement: Give a catch-up deadline selected, with the joined-before date, the catch-up deadline and the note beneath](./images/02-113-requirement-existing-members.png)

#### "Who does this change apply to?": saving a change for new members only

Every time you save an **existing** requirement, The Logbook asks **Who does
this change apply to?**

- **Everyone**: "Update this requirement for every member it applies to,
  starting now." The button reads **Save for everyone**.
- **New members only**: members who joined before the date you give stay on
  the requirement as it was. The date is **New standard applies to members who
  joined on or after**, and starts at today in your department's time zone. A
  **copy** with your change applies to everyone who joins on or after that
  date. The button reads **Save for new members**, and the message confirms
  "Saved for new members. The current standard stays in place for existing
  members."

Both requirements then appear on the list and are edited separately. The
original is marked "This is the earlier standard. It only applies to members
who joined before _date_; a newer copy covers everyone after." Program links
stay on the original.

**New members only** is not offered when:

- the requirement already **is** the earlier standard from a previous split.
  Edit the newer copy instead;
- the same save also changes the **Existing Members** choice. Save that for
  everyone first, then change the standard for new members separately.

The window explains why in place of the option. **Keep editing** closes it
without saving. Setting or changing the existing-member dates, and every split,
is recorded in the audit log.

When you add a requirement to a **training program**, a similar question asks
about **Members already enrolled**; see
[Adding a requirement to a program members are already in](#adding-a-requirement-to-a-program-members-are-already-in).

![Who does this change apply to? with New members only selected, the date the new standard starts from, and Keep editing / Save for new members](./images/02-114-change-scope-dialog.png)

### Shift Credit

An **Hours** or **Shifts** requirement has a **Shift attendance satisfies this
requirement** box, under **Shift Credit** on the requirement form. It decides
whether the scheduling module's **Shift Compliance** report counts shift
attendance toward the requirement.

- **Shifts** requirements are ticked unless you untick them.
- **Hours** requirements are unticked unless you tick them. Training hours,
  such as yearly hazmat hours, are counted from training records, and ordinary
  duty shifts should not count toward them. Tick it on an Hours requirement
  that should appear on Shift Compliance.

_(2026-11-23)_ On Shift Compliance a ticked **Hours** requirement is graded
exactly like a Shifts one: hours on shifts an officer has **closed out**, plus
counted outside shifts and approved pre-shift work on closed-out shifts,
inside the requirement's own period, with training waivers and leave applied.
Hours on a shift not yet closed out stop counting there until it is closed
out.

_(2026-11-26)_ Once the box is ticked, **Only time in this seat** can limit
the requirement to one seat, such as **Driver/Operator** for "24 driver hours
a year". Only shifts the member held that seat on count, on Shift Compliance
and, for a Shifts requirement, on every compliance screen. Shifts with no seat
recorded, and time on another agency's apparatus, carry no seat and do not
count toward one. Leave it on **Any seat** to count every shift. One seat per
requirement: make a second requirement for a second seat.

_(2026-12-12)_ The seat is named wherever the requirement's progress is read,
so a member with twenty shifts worked who reads "3 of 12" can see why. The
member's card on My Training, and the officer's view of the same member, read
**Only time as Driver/Operator counts** under the requirement's name; the
compliance matrix adds **as Driver/Operator** to the requirement's details;
and the requirement's own details on this page list **Counts Time As**. Each
uses the department's own name for the seat from Position Names. My Training
and the matrix name the seat only on a **Shifts** requirement: they grade an
Hours requirement from training records, which hold no seat, so its seat
applies in Scheduling's Shift Compliance report alone.

![My Training shows 3 of 12 shifts credited toward the requirement, with only time as Driver/Operator counting](./images/02-210-requirement-seat-named.png)

![Shift Credit on an Hours requirement with Shift attendance satisfies this requirement ticked: Only time in this seat set to Driver/Operator, with its help text](./images/02-181-requirement-seat-limit.png)

See [Shifts & Scheduling](./03-scheduling.md#compliance-report).

![Shift Credit on an Hours requirement: Shift attendance satisfies this requirement, unticked, with its help text](./images/02-115-shift-credit-box.png)

### Rolling Period Requirements and Leave of Absence

A **Rolling** requirement counts the last N **whole calendar months**, ending
with the current one. On October 13, 2026, a 12-month rolling window starts on
**November 1, 2025**, not October 13. A month is either in the window or not.
Hours leave the count when the month they were earned in leaves the window.
The grading, the compliance screens and the member's monthly hours all use
this one window.

**An hours requirement that rolls has no due date.** "72 hours in any 12
months" is a running count, met or short on any day. The member's card shows
"Counting Nov 2025 – Oct 2026" instead of a deadline. An unmet one is listed in
[Upcoming Expirations & Due Dates](#upcoming-expirations--due-dates) by the
hours still to go. A shift or call requirement that rolls is listed the same way,
by the shifts or calls still to go _(2026-12-23)_. A rolling requirement of **any other type** (a
certification, a course, a checklist) keeps its due date: the member's last
completion plus the interval.

**A rolling requirement credited by shift evaluations falls due from the
latest evaluation** _(2026-11-17)_. For a rolling **Evaluated shifts**,
**Evaluated calls**, **Transports** or **Refusals** requirement, My Training's
due date is the latest evaluation that counts toward it plus the rolling
period. Before, the date was taken from training records, which never count
toward these types, so the member saw no due date or a date from an unrelated
record. An evaluation older than the window still sets the date, so the
requirement shows as overdue rather than with no date. A rolling **Shifts
worked** requirement already worked this way, from the latest shift.

If a member has an active **Leave of Absence** during part of the window, the
months on leave are excused and the requirement is reduced to match. How much
a partly covered month is excused is the department's
[**Months on leave**](#months-on-leave-the-department-rule-2026-11-02)
setting. Those months are marked **Leave** in the member's monthly hours, and
training done in them still counts.

**Example:** A requirement of 12 hours over 12 rolling months, for a member
with 3 whole months of leave, becomes 9 hours (12 × 9/12).

See [Membership > Leave of Absence](./01-membership.md#leave-of-absence) for
managing leave.

---

## Officer Dashboard

<!-- video: 05-officer-01-dashboard.mp4 -->

> **Video:** [The Training Officer Dashboard](https://www.youtube.com/watch?v=jmoMHiFoipQ)

<!-- /video -->

**Who can do this:** training officers.

Open **Training Administration** from the Administration menu. It opens on **Overview → Dashboard**, the
**Training Officer Dashboard**. It gives a department-wide overview:

- training completion rates;
- members behind schedule;
- upcoming deadlines;
- recent submissions waiting for review.

![Training Administration's Dashboard: summary cards and the Needs Attention list with submissions awaiting approval](./images/02-17-officer-dashboard.png)

**Dates on the dashboard cards** _(2026-11-23)_. Each row of **Upcoming
Expirations** shows the expiry date beside the countdown, for example
**Dec 19, 2026 · 26d**, so you can plan a renewal class without opening
**Expiring Certs**. **Recent Completions** shows the completion date as
**Nov 20, 2026**, and **Requirements Status** shows the due date the same way,
or **Ongoing** for a requirement with no due date. These used to print dates
as `2026-11-20`. They are calendar dates, so they never move a day for your
timezone.

**The Department Compliance figure has one decimal** _(2026-11-23)_, for
example **66.7%**. It is the same figure the administration hub shows, so the
two no longer differ by rounding.

### The top of the Training Administration page

<!-- video: 05-officer-05-bookends.mp4 -->

> **Video:** [Introduction and What's Next](https://www.youtube.com/watch?v=bIux4RVSY58)

<!-- /video -->

Training Administration opens the same way as the other administration pages:
its name, the **headline figures** and a red **needs attention** button on one
line, then the areas and their pages as tabs. It also has a **Create Session** button, which
opens **Records → Sessions**.

_(2026-12-26)_ The row of Training links that other Training pages show is no
longer drawn above Training Administration or **Compliance Settings**. Those
pages are under **Training** in the menu. **Course Library** still sends a
training officer to the **Curriculum → Course Library** tab here.

The areas are:

| Area                     | What is in it                                                                                                                                            |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Overview**             | Dashboard, Compliance Matrix, Expiring Certs, Training Waivers                                                                                           |
| **Records**              | Submissions to Review, Waiver Requests, Waiver Report, Sessions, Possible Double Credit, Course Cohorts, Shift Reports, Monthly Status                   |
| **Curriculum**           | Requirements, Course Library, Course Links, Programs, Qualifications                                                                                     |
| **Evaluations**          | Practical-skills tools, Knowledge Tests                                                                                                                  |
| **Program Management**   | Recertification, Competency, Instructors, Effectiveness, Multi-Agency, Reports                                                                           |
| **Compliance Reporting** | Annual Report, ISO Readiness, Record Quality, Attestations, Forecast, and **Configure**                                                                  |
| **Settings & Data**      | Manual Entry, Practical Skills, Session Waivers, Shift Evaluations, Categories, Requirements, Compliance, Integrations, Import History, Headline Metrics |

**Evaluations** shows **Skill Evaluations** or **Skills Test Templates** and
**Skills Test Records**, depending on which practical-skills system your
department runs (see [Skills Testing](#skills-testing)).

_(2026-11-08)_ Three **Settings & Data** tabs carry shorter names to keep the
row short; arrows at its ends reach the tabs that do not fit: **Manual Entry** (was Manual Entry Rules),
**Compliance** (was Compliance Settings) and **Import History** (was Import
Past Training). The command palette still finds each by its old name.
**Requirements** there opens **Curriculum → Requirements**.

**Compliance** _(2026-11-04)_ is listed under **Settings & Data** only
for an officer who can also change the department's settings or holds
"Manage compliance records", because only they can save it. It lists what the
compliance settings hold (the department-wide threshold, compliance profiles
for membership types and positions, and scheduled compliance reports) and
**Open compliance settings** opens **Compliance Settings**,
the same page **Configure** opens from **Compliance Reporting**. The
requirements members are graded against are not set there but under
**Curriculum → Requirements**.

Three of the four headline figures are your department's choice. The fourth is
always the count the **Needs attention** list is about, so the page cannot hide
the number its own list measures. Training's built-in three are
**Compliance**, **Hours this quarter** and **Active programs**. A department
that changes nothing keeps them. Change them under **Settings & Data →
Headline Metrics**.

Only training officers can open the page, and only while the Training module
is turned on. See
[Administration Hubs](./08-admin-reports.md#administration-hubs)
in the administration guide, which covers choosing the figures and who can see
the list.

Every tab works on a phone as narrow as 320 pixels, without scrolling
sideways.

#### Setting up a new department

On a department that has not set up training, the dashboard opens with **Set up
training for your department**. It is a numbered checklist, in the order the
pieces depend on each other. Each step links straight to the screen that does
it:

1. **Add the courses your department teaches or accepts** → _Open the Course
   Library_
2. **Create your training requirements** → _Open Requirements_
3. **Put a first training session on the calendar** → _Create a session_
4. **Build a training program** → _Open Pipelines_ (optional)

Each step ticks itself off once the dashboard counts at least one of that
thing. The guide reports "N of 3 steps done". It disappears by itself once the
three required steps are done (the optional program step never keeps it open)
or when an officer selects the **×** (**Hide the setup guide**). Hiding is
remembered in that browser only.

![Training Administration Overview for a department that has set up one course: the Set up training for your department guide reading 1 of 3 steps done with step 1 ticked and steps 2 to 4 linked, and the Department Compliance widget reading Not set up](./images/02-122-training-setup-guide.png)

**No requirements means "Not set up", not 100%.** With no requirements, the
**Department Compliance** card reads **Not set up** ("No training requirements
exist yet, so there is nothing to measure members against. Add one under Setup
→ Requirements.") and links to **Curriculum → Requirements**. The
administration hub's compliance figure reads "no requirements set up yet".

> **What if the dashboard says "Failed to load the dashboard"?** The full
> message is "Failed to load the dashboard. Check your connection and refresh
> the page." It often happens on station Wi-Fi that asks you to sign in to the
> network first. The dashboard does not show zeros instead, because "0%
> compliant" is a figure an officer would act on. Sign in to the network and
> refresh.

> **Automatic "falling behind" alerts.** A weekly check flags members who are
> behind pace or close to a deadline. It notifies **both the member and the
> training officers**, so someone can step in. A member is not alerted again
> every week while they stay behind. A member who just started a new
> recertification cycle is not flagged as overdue on day one: pace is measured
> from the current cycle, not their original enrollment date.

---

## Reviewing Submissions

<!-- video: 05-officer-03-submissions.mp4 -->

> **Video:** [Member Submissions and Fixing Mistakes](https://www.youtube.com/watch?v=wfmKAo4qhHQ)

<!-- /video -->

**Who can do this:** training officers.

Open **Training Administration → Records → Submissions to Review** to see training that
members submitted and that is waiting for review.

1. Open a submission to see its details.
2. Check the training information, hours and any uploaded certificate.
3. Select **Approve** to accept, **Request Revision** to send it back, or
   **Reject** to refuse it.
4. If you send it back or reject it, explain why in the notes box ("Explain
   why (required for rejection or revision request)..."). The member receives
   your note in an in-app notification. On an approval the note is optional.

![Review Submissions page listing pending training submissions](./images/02-18-review-submissions.png)

**Approved submissions show the record as it now stands** _(2026-12-07)_.
Under **All Submissions** (or with the status filter on **Approved**), an
approved submission shows the course, hours, dates and certificate details of
the training record it created, and **Edit Training Record** starts from those
values. Before, it kept showing what the member first submitted, so hours
changed at approval or edited afterwards looked as if they had not been saved.

**Hours are checked before they are saved** _(2026-12-08)_:

- Under **Override values before approving**, **Hours** of 0 are refused with
  _"Override hours must be more than 0. Clear the box to keep the submitted
  hours."_ Before, the approval failed with an unclear error. The overrides
  are sent only with **Approve**, never with a revision request or a
  rejection.
- In **Edit Training Record**, an emptied **Hours Completed** box is refused
  with _"Enter the hours completed (0 or more)."_ Before, it was saved as 0
  hours. The other fields still save, and the message says _"Training record
  saved, except the hours. Fix them and save again."_
- **Edit Training Record** reads **Loading the record…** while it fetches the
  stored record, so the form always starts from what is saved.

**If the list cannot be loaded** _(2026-12-01)_, the page says _"The
submissions could not be loaded, so some may be waiting that are not shown."_
with **Try again**. Before, a failed load read **All caught up!**, so
submissions could sit unseen. If the settings fail, _"The review settings
could not be loaded."_ appears with its own **Try again**.

_(2026-12-06)_ After you approve a submission, or a crew's training, the
pending count in **Training Administration**'s summary and the badge on **Submissions
to Review** drop straight away. Before, they kept showing the old count until you
reloaded the page.

> **You cannot approve your own submission.** If you submit your own training,
> a **different** officer must approve it. You can still reject your own
> submission or send it back.

**Crew drills are grouped.** Find the **Crew training: [topic]** card to
check who attended. Open a member's entry to adjust their hours or reject it, then
select **Approve all N** to accept the remaining pending entries as recorded.
The person who recorded the drill cannot approve it. If the reviewing
officer attended, their own entry stays pending for a different officer.

### Who Is Told, In-App

Both officers and members get in-app notifications (the bell and the dashboard
inbox) about submissions. Submissions do not send email.

**Officers.** Every active member holding the **Training Officer** position
gets one notification per submission: "Training submission awaiting approval
— _name_", with a **Review Submission** button that opens this list. These are
the same people who receive the session-approval email. Several notifications
stack in the inbox as "training submissions awaiting approval".

It is sent when a submission goes into review: when it is submitted, when a
draft is handed in, and when it is resubmitted after a revision request. It is
**not** sent for a submission approved automatically, or to the member who
submitted it. As soon as anyone approves, rejects or sends it back (or the
member withdraws it), the notification is archived for every officer. The
inbox does not keep asking for work already done.

**The member** is told only when the outcome differs from what they sent. The
notification has a **View My Submissions** button:

| Decision              | The member's notification                                                                                                                 |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Rejected              | "Training submission not approved — _course_", with the officer's reason                                                                  |
| Approved with changes | "Training submission approved with changes — _course_", listing each changed value as before → after (hours, credit hours, training type) |
| Revision requested    | "Changes requested on your training submission — _course_", with the officer's notes. It is archived once they resubmit                   |

A plain approval sends nothing: the hours appearing on My Training is the
answer. Nothing is sent when an officer decides their own submission.
Withdrawing a submission archives its notifications.

**Switching these off** _(2026-12-13)_. **Review Submissions → Settings →
Notifications** has two checkboxes, and both now take effect. **Notify officer
when a submission is created** controls the officers' prompts above, including
the ones for crew training and for a decision being reversed. **Notify member
when their submission is changed, sent back or not approved** controls the member's notices. Both are on
until someone turns them off. Before, the boxes were saved but nothing read
them, so the notifications went out whatever they said.

![The Training Officer's inbox: training submissions awaiting approval stacked, one opened to its message and Review Submission](./images/02-116-officer-review-prompts.png)

> **Hint:** Submissions reviewed here are separate from finalizing a training
> session. Whether a session needs a second officer to confirm depends on its
> **Require sign-off** setting (see
> [Finalizing a Training Session](#finalizing-a-training-session)).

### Fixing a Mistaken Approval or Record

You can correct a training record without hand-editing anyone's progress. Open
the member's **Training History** page (from their profile):

- **Void a record.** A record entered in error, or one the member should never
  have been credited for (a course they cheated on, say), can be removed from
  credit with **Void**. It is marked cancelled, not deleted, so the audit trail
  stays. Any pipeline credit it gave is taken back automatically. Because
  compliance only counts completed records, a voided record stops counting
  straight away.
- **Edit a record.** **Edit** corrects the course name, training type,
  completion date, hours, credit hours, expiry date or certification number of
  any record, including one imported from a training provider. It does not
  change the record's status, so a **Scheduled** record stays scheduled.

**A record started by a reimbursement request** _(2026-12-24)_. When a
reimbursement request is approved and its type names a training course, the
member gets a **Scheduled** record for that course, with no hours, or keeps the
scheduled one they already had (see
[Training Reimbursement Requests](./11-finance.md#reimbursement-requests)). It earns no
credit. When the member finishes the course, their credit arrives the usual way,
from a finalized session, an import or their own submission, as a separate
record. **Void** the scheduled one then, so it does not stay listed as still to
come.

Both need **Manage training records** and are recorded in the audit log.

**A record that reads "Private meeting"** _(2026-12-23)_. A restricted meeting can
give training credit. If you were not invited to it, another member's record from it shows
**Private meeting** in place of the course name, with no code, instructor or
notes. The hours still count, and the member sees their own record in full.
Editing it does not overwrite the name.

**Voiding and editing tell the member:**

- **A void needs a reason.** The member gets a bell notice and an email with
  the reason. The record stays in their history (My Training and Training
  History) marked **Voided**, with the reason under it. This email is a
  required kind (_Changes to your training record_), so a member who has
  turned email off still receives it.
- **A voided record is final.** It cannot be edited back into credit. It has no
  Edit button.
- **A void survives later imports.** A record from a training provider keeps
  its provider number (Target Solutions' Transcript ID) when voided. If the
  same completion is synced or uploaded again, it links to the voided record
  instead of crediting it again. A genuinely new completion (a retake) has a
  new number and is credited normally.
- **A void takes away a qualification the record gave.** If the record's
  course grants a qualification (EMT, for example) and no other record
  supports it, the qualification is removed.
- **An edit lists what changed.** When a value the member can see changes,
  they get a bell notice and an email listing each change, before and after,
  with your note if you add one. An edit to something they cannot see sends
  nothing.

> **What if you approved a submission by mistake?** There is no button on
> screen to reverse an approval. Void the training record the approval created
> on the member's **Training History** page, with a reason. Then ask the member
> to submit again if part of it should count. If you also applied the
> submission to a program requirement when you approved it, the void takes
> that credit back too _(2026-12-13; before, the requirement stayed credited)_.

---

## Finalizing a Training Session

<!-- video: 05-officer-06-sign-off.mp4 -->

> **Video:** [Finalizing a Session with Sign-off](https://www.youtube.com/watch?v=BIiHcqpMZCo)

<!-- /video -->

<!-- video: 16-training-01-events.mp4 -->
<!-- /video -->

**Who can do this:** officers who can manage all events, and _(2026-10-27)_
anyone with **training.manage** (a training manager), finalize; training
officers approve. On a training session a training manager also gets **Edit**,
**End Event**, **Record Times**, **Check In**, **Edit Times** and **Reopen
Attendance**, without needing to manage all events. The session's organizer
and alternate can check members in but not correct their times. See
[Who runs an event's attendance](./04-events-meetings.md#who-runs-an-events-attendance-2026-10-27).

A training session is finalized from its **event page**, with **Finalize
Attendance** (or **End Event**, or by recording the event's actual end time).
This is the same step that closes any event's attendance. Every checked-in
member is credited the time they attended:

1. the times set with **Edit Times**; otherwise
2. their real check-out; otherwise
3. from check-in to the event's end.

A member with no time to credit gets no record, and is named in the finalize
message, which says to reopen attendance, set their times with **Edit Times**,
then finalize again.

What happens next depends on the session's **Require sign-off** box
_(2026-11-11; it was called Require instructor confirmation, on the third
step)_. It is on the second step of the training-event form, **Training
Info**, under _Training completion_. The form is under **Training Administration →
Records → Sessions**, or the **Create Session** button at the top of Training
Administration, and **Events → Create Event** opens the same form when the
type is **Training**. **Edit** on the event page changes it later.

- **Unticked (the default)**: finalizing **immediately completes** every
  attendee's training record. There is no separate approval step and no
  confirmation email.
- **Ticked**: the attendance goes to the department's training officers for
  approval. Members see the class as **In Progress** until an officer approves
  it on the **approval page**. Officers reach that page from the emailed link,
  or from **Review and approve** on the event's **Training details** card. The
  page lists each member's credited time. The officer can change the
  approved minutes (0 gives that member no credit) before selecting **Approve
  and record**.

  _(2026-12-14)_ The approval page opens under the Administration header (trail
  **⌂ › Administration**). Its title is the event's
  name, and the line beneath it reads **Approve training credit · Open the
  event**, linking back to the event. **Course Cohorts** and **Manual Shift
  Report Entry** use the same header.

  While that approval is waiting, the session does not count as held for the
  attendance requirement _(2026-11-21)_. Before, every attendee was charged
  with the session from the moment it was finalized and credited only once
  an officer approved, so members could read as short until someone acted.
  Approving or rejecting decides it as before.

  **A sign-off left waiting is chased** _(2026-11-23)_. If nobody has approved
  or rejected the attendance a week after it was finalized, the training
  officers get a reminder email, _"Still waiting for sign-off:"_ and the
  course name. It says how many days it has waited and how many members are
  waiting on credit, and its **Review and Approve** button opens the same
  approval page. One more follows at two weeks, and then the reminders stop:
  a sign-off nobody has acted on in a fortnight needs someone to follow it up
  in person. Members are still credited only when an officer approves. The
  email goes to current members holding a training-officer role who have not
  turned off **Training officer duties** email, and its wording is the
  **Training Approval Reminder** template under **Communications > Email
  Templates > Training & Certifications**, which a department can switch off
  there. Re-finalizing the session sends a new approval link, and the
  reminders count from that finalize; the old link is never chased.

![Approve training credit for the Ventilation Drill: course, event date and approve-by date, the roster with credited and approved minutes (one member set to 0 with a note), the approval notes and Approve and record](./images/02-117-approve-training-credit.png)

![Training completion on the training-event form's Training Info step: Counts toward certification requirements, Start an in-progress training record when members check in, and Require sign-off](./images/02-91-session-confirmation-toggle.png)

> **Hint:** Leave **Require sign-off** off for routine drills
> you want completed as soon as you finalize them. Turn it on only when a
> second officer must sign off before records count.

**Correcting a finalized session.** Someone who can reopen finalized event
attendance (usually the chief ranks), or any training manager, reopens the
event's attendance with **Reopen Attendance**. Correct the times or the
links, then finalize again. Each member's record is updated in place. A member taken off the roster has their record marked **Cancelled**,
with the hours it had noted. Reopening cancels an approval link that was still
waiting; finalizing again sends a new one.

**Possible double credit** _(2026-11-23)_. A member may already have the class
on their record from another route: a self-report you approved, or a record
an import wrote or an officer entered by hand. Finalizing never merges the event's credit into
that record and never takes it over; the member gets the event's record beside
it. When the two look like the same class, the pair is set aside for you to
decide:

- both records are completed and dated the event's day;
- they name the same Course Library course, **or** their names match once
  case, spacing and punctuation are ignored ("CPR", "c.p.r." and "C-P-R"
  match; "CPR Refresher" and "CPR" do not). The event's title counts as a
  name too.

Records from a training provider import are never paired. With **Require
sign-off** ticked, the pair is found when the officer approves, because that is
when the event's records are completed.

Open **Training Administration → Records → Possible Double Credit**. The hub's **Needs
attention** list also shows _"N possible double credits to review"_ with a
**Review** link. Each pair names the member, says **Same course** or **Same
name** and when it was found, and shows **From the event** beside
**Self-report**, **Imported** or **Entered by hand**, each with its course name, hours and
date. Until you decide, **the member's hours count twice**.

- **Keep both**: they really were two different classes. Both records stand,
  and finalizing the event again does not raise the pair a second time.
- **Void the event's record** or **Void the self-report record** (**Void the
  hand-entered record**): type a reason, which is shown to the member, and
  select **Void record**. This is the ordinary record void: the member is told,
  and any program credit the record fed is taken back.

Voiding either record anywhere else also takes the pair off the list.

![Possible Double Credit compares the event record and self-report for Esme Caldwell, with options to keep both or void either one.](./images/02-177-possible-double-credit.png)

### Choosing the Course _(2026-11-11)_

<!-- video: 8fv-choosing-the-course-vertical.mp4 -->

> **Short:** [Let the Course Fill In the Session](https://www.youtube.com/shorts/JF1MflaynwA)

<!-- /video -->

The course is optional. On **Training Info**, under **Course**, choose one of
three:

- **No course yet (filed under the event title)**, the default. Members'
  records are filed under the event's title, with the training type you pick.
- **From the Course Library**. Pick a course and the form fills in the
  training type, credit hours, instructor, expiry, category, program and
  maximum attendees, and shows a card of what it took. You can change any of
  them. Credit hours come from the course's credit hours, or from its duration
  when it has none, so a course saved with only a duration does not give a
  session worth 0 hours. Choosing this option without picking a course is
  refused under the **Course** field.
- **One-off course name (not added to the Course Library)**. A name, and an
  optional code, used for this session only. It never adds a course to the
  library.

**Training Type**, **Lead Instructor** and **Credit Hours** are offered
whichever you choose. **Credit Hours** follow the event's length until you type
a value. The **Review** step shows times in your department's time zone and
names the course.

### Linking a Session to What It Counts Toward

<!-- video: 16-training-03-links.mp4 -->
<!-- /video -->

What finalizing credits depends on the session's links. Set them on the
training-event form's second step, **Training Info**, under **Connect to
Requirements & Programs**. All are optional:

- the **course** it teaches;
- the **Training Category** its hours count under;
- the **Requirement** attendance credits directly;
- the **Training Program** whose enrolled members it advances, with an
  optional **Program Phase**;
- _(2026-11-04)_ under **Counts toward attendance**, the **Session
  Attendance** requirements whose members are expected to attend it (see
  [Session Attendance](#session-attendance-attend-a-share-of-the-linked-drills-2026-11-04)).

![The training-event form's Training Info step: From the Course Library chosen with a course and its card, the training type and credit hours it filled in, the category, requirement and program links under a line saying what attendance will advance, and the certification and Training completion settings](./images/19-29-training-session-linkage.png)

- **A summary line** under the pickers says what the links will do, in plain
  words. For a program and a requirement it reads: _Attendance will advance
  "requirement" for members enrolled in program_. It changes as you change the
  links.
- **Choosing a course fills in** the category and program that course names,
  without overriding a choice you already made. Requirements the course counts
  toward are offered as one-tap suggestions.
- **Everything offered is your department's own.** The pickers list only your
  department's categories, requirements and programs. Anything else is
  refused with a plain "Invalid training program" (or category, requirement,
  phase) message.
- **A phase does not have to match the program above it.** Sessions created
  from a course cohort can carry a phase from a different program, so this is
  allowed.

- **Counts toward attendance** _(2026-11-04)_. When the department has
  [session attendance requirements](#the-chiefs-override-of-a-session-attendance-requirement), a tick box
  for each appears here, so the session is linked the moment it is created.
- **The Requirement list leaves out Session Attendance requirements**
  _(2026-11-11)_. Those are linked under **Counts toward attendance** instead.
  A session linked to one the old way keeps it, shown as "(currently linked, no
  longer offered)", until you pick another.

**Changing the links later** _(2026-11-11)_. The event page's **Training
details** card is a read-only summary of the session: course (or "No course
yet (filed under the event title)"), training type, credit hours, lead
instructor, certification, how records are completed, the links and **Counts
toward attendance**. Officers who can manage events select **Edit training
details** (or **Add training details** on a Training event with no session
yet) which opens the training-event form on **Training Info**. That is where
you fix a session created before a requirement existed, or linked to the
wrong pipeline. Changes apply the next time the event's attendance is
finalized, which rewrites the members' records under the new links. While
attendance is finalized, everything on **Training Info** except **Counts
toward attendance** is locked; reopen attendance to change it. A Training
event with no session cannot be given one while finalized.

**Who can change training details.** Saving them needs the **Manage all
events** permission. A training manager without it can still edit a Training
event's schedule, location and settings, and sees **Training Info**
read-only: "Training details are changed by an event manager." In Training
Administration, **Create Session** shows them a notice saying who can create
one, instead of the form.

**A series.** Editing a Training event that is part of a series asks, on the
**Review** step, whether to apply the changes to **This event only** or **This
and all future events**. The choice covers the training details as well as the
event's own fields. If a later occurrence is finalized and its locked training
details would change, the save is refused and says how many. On a rolling
series, the occurrences added afterwards copy the latest one, training details
and attendance links included.

### Mandatory for, suggested from the ticks _(2026-11-11)_

<!-- video: 8fy-mandatory-from-the-ticks-vertical.mp4 -->

> **Short:** [Mandatory For, From Your Ticks](https://www.youtube.com/shorts/00xawS0H6N4)

<!-- /video -->

Ticking requirements under **Counts toward attendance** suggests who the
session is mandatory for, on the **Settings** step:

- **Mandatory for** is filled with the member types the ticked requirements
  apply to, or **All members** when one applies to every member. A note under
  it says it was pre-filled from **Counts toward attendance**.
- A requirement no member type stands for (one for administrative or honorary
  members, a membership type with no tier on your ladder, or one scoped only by
  rank or position) is named in the note with the reason, and adds nothing.
  So is one that grades no member at all: a requirement with no member
  categories, ranks or positions set, or one that is no longer active.
  If nothing ticked maps, **Mandatory for** is left as it was, and the note
  saying it was not pre-filled sits above **Mandatory for** instead of under it.
- Ticking requirements never ticks **Mandatory attendance** itself. The
  suggestion is written in when it is ticked, or the moment you tick it.
- Once you change **Mandatory for** yourself, the ticks stop changing it.
  Opening an existing event never re-runs the suggestion; only changing its
  ticks does.

It is a suggestion: a requirement and an event decide who is expected in
slightly different ways, so check it, and change it if your requirement is
narrower or wider than the member types shown.

---

## Compliance Matrix

<!-- video: 16-training-00-cold-open.mp4 -->
<!-- /video -->

<!-- video: 27-testing-06-audit-day.mp4 -->
<!-- /video -->

**Who can do this:** training officers.

Open **Training Administration → Overview → Compliance Matrix** to work through who is
short. It is a list you work down, not a grid. Members are grouped by standing:
Non-compliant, At risk, Compliant, worst first, and you step through them one
at a time. Each row shows the numbers behind the status: _"6 of 24 hours"_,
_"1 of 1 shifts"_, or for a certification **On file** _"(Expires Mar 14,
2027)"_.

- Each member's row shows how many of their requirements they meet, with a
  strip of colored marks: green met, amber short, orange due soon, red
  lapsed. Blue **Catching up** marks an existing member still inside a
  requirement's catch-up deadline (see
  [Existing Members](#existing-members-exempting-or-giving-a-catch-up-deadline)).
  _(2026-12-01)_ A neutral **Excused** mark is a requirement the member was
  excused from for the whole period: it counts as met but is never green (see
  **Excused for the whole period** under
  [Creating a Waiver](#creating-a-waiver)). A session requirement with no
  session held yet is listed in the legend as **No sessions yet**; the legend
  called it **Not graded** before.
- Opening a member shows each requirement's figure (_"44 of 24 hours"_,
  _"Not recorded"_, _"1 of 1 shifts"_) with its status and the date or
  window it was judged against. Since 2026-11-20 an hours requirement leads
  with the member's monthly average against the monthly pace (_"3.7/2 hrs/mo
  avg"_) with the total on the line beneath (_"44 of 24 hours total"_). The
  colour and the progress bar still follow the total. My Training shows the
  same average (see
  [How a requirement card reads](#how-a-requirement-card-reads-2026-11-21)).
  _(2026-12-14)_ The total is printed at the quarter hour it is graded on
  (_"83.25 of 72 hours total"_, not _"83.3"_), and a met cell's bar is full.
  Before, a member graded met at 7.9 hours of 8 read _"7.9 of 8"_ with a 99%
  bar, the same figure as a member graded short at 7.85.
- **A certificate's expiry is read against today** _(2026-12-14)_, even when
  your department leaves the current month out of compliance. A card that
  lapsed earlier this month reads **Lapsed** now, rather than staying green
  until the month ends.
- A requirement the member meets stays green even when the date shown under
  it has passed _(2026-11-21)_. On an hours or courses requirement that date
  is the expiry of the latest record counted, and it does not lapse the
  requirement. A certification that has lapsed reads red **Lapsed**, because
  the requirement itself is then expired. Before, the screen turned such a
  cell red on its own, while the dashboard counted the member as meeting it.
- A cell met by an override reads **Met by the Chief's override**; a Chief sees
  the **Chief override** control on a requirement that allows it (see
  [Session attendance requirements](#the-chiefs-override-of-a-session-attendance-requirement)).
- **A certification reads by its expiry date** _(2026-11-23)_. Opening a
  member, a certification requirement reads **On file** with _"(Expires Mar
  14, 2027)"_, **Expired** with the day it lapsed, _"(Mar 14, 2026)"_, or **Not
  recorded** with no date at all. These are the same words the member sees on
  their own requirement card in My Training, so the two of you read one
  certificate the same way. A certificate that never expires shows the day it
  was earned instead (_"Completed …"_). A missing certificate no longer shows
  the requirement's frequency window, because a certification is valid until
  it expires rather than for a window. A member inside a catch-up deadline
  still reads **Due by …**, and every other kind of requirement keeps its
  usual wording. On **By requirement**, the expiry date sits under each
  member's name.
- **Exempt members have their own group** _(2026-12-15)_. A member marked
  exempt from compliance is graded and listed under **Exempt** in grey, below
  the other groups, with their real figures and an **Exempt** badge in place of
  the open count. They count in no department figure: not in the
  "_n_ tracked members" line (which adds ", _n_ exempt"), the **By
  requirement** rollups, or the behind-only list. The printout lists them last
  as **Exempt · _nn_%** and prints **Exempt: _n_** under **Total Members**,
  which leaves them out.
- **A cell is met only when its figure reaches the target** _(2026-12-15)_:
  _"6 of 6 hours"_ is met, _"5.75 of 6"_ is not, and the **By requirement**
  rollups count only such cells as met.
- **By requirement** turns it around: requirements grouped by how many members
  are behind on them.
- Arriving from the dashboard's non-compliant link filters the list and shows a
  **Only members with something open** chip (**Only requirements someone is
  behind on** under **By requirement**). It can include a member whose overall
  standing is compliant but who still has a requirement open. Clear the chip to
  see everyone. A refresh after clearing it does not bring the filter back.
- **Export CSV** downloads the members on the list, so a class, a search or the
  chip narrows the file too. From **By requirement** it downloads everyone in
  the chosen class.
- **Reviewing one member class** _(2026-10-27)_. When your roster holds more
  than one member class, a switch above the list offers **All**,
  **Operational**, **Administrative** and **Social** (only the classes you
  have). Choosing a class lists only its members, and only the requirements
  that grade at least one of them, so administrative members are not read
  against a column of operational requirements. The summary line names the
  class ("12 tracked operational members"), and the rollups narrow to the same
  class. The choice stays in the page address (`?class=`), so a refresh or a
  shared link opens on the same class. A member whose class is not recorded is
  listed only under **All**.

![The Compliance Matrix with the member-class switch on Administrative: the summary line reading tracked administrative members, and only the department's two administrative members listed](./images/02-134-compliance-matrix-member-class.png)

The actions available are **Print**, a CSV export, and links to each member's
training records. Both **Print** and the CSV follow the class switch, and the
CSV has a **Member class** column. _(2026-11-23)_ The CSV also has one
**_name_ expiry** column for each certification requirement in view (for
example **CPR/BLS Certification expiry**), so you can sort the sheet to see
whose card runs out first without opening every member. Each cell holds the
expiry date as YYYY-MM-DD, **No expiry** for a certificate that never lapses,
**Not recorded** when none is on file, or nothing when the requirement does
not apply to that member. With a class chosen, the printout carries
that class alone and says so in its subtitle. With **All**, a roster that
spans more than one class prints one heading per class (Operational,
Administrative, Social, then Unclassified), each table carrying only the
requirements that apply to its members; a roster of one class prints a single
table with every requirement.

![The Compliance Matrix triage rail opened from the dashboard's non-compliant deep link: the filter chip, members grouped by standing worst first, and Bram Hollis's detail with each requirement's figure, 208 of 24 hours, Not recorded, 0 of 1 shifts](./images/02-66-compliance-matrix.png)

![The Compliance Matrix with an Exempt group below the others: Jonah Whitfield's detail with his requirement figures and the grey Exempt badge, and the summary line counting 21 tracked members and 1 exempt](./images/02-251-compliance-matrix-exempt-group.png)

> **Hint:** Use this view for yearly reporting, and to find members who need
> attention before compliance deadlines.

### One definition of "compliant" everywhere

The dashboard, the matrix, the compliance reports and the annual report all use
the same rules, so their figures agree:

- **A member's percentage counts only the requirements asked of them.** A
  member a requirement's **Member Categories** leave out can still reach
  100%. The figure is shown alongside as met / total.
- **A certification that is valid today is met today.** A card expiring in 26
  days counts as met; the orange **Due soon** mark is a renewal warning.
- **A member nothing grades is _Not applicable_, not compliant.** If no
  requirement applies to someone (none matches their rank or member category,
  a compliance profile selects none, or every requirement is still inside their
  catch-up period), they sit in their own **Not applicable** group on the
  matrix. Reports and CSVs show **N/A**. They are left out of the percentage
  altogether: "X of Y members current" counts only members who are graded.
  When nobody is graded, the percentage reads N/A rather than 100%.
- **The Compliance Report export shows today's standing** _(2026-11-21)_. Each
  requirement column in the CSV and PDF reads exactly what the matrix shows for
  that member today: a certification earned last year reads **Met**. The
  report's period (1 January to today unless the API is given another) sets
  only the hours and completed-record columns, whose CSV headers carry the
  dates, e.g. **Total Hours (2026-01-01 to 2026-11-21)**.
- **A session-attendance requirement with no session held is not graded**
  _(2026-11-10)_. It reads **No sessions held yet** and is left out of the
  percentage until a linked session is held in the member's window, instead of
  "0/0 sessions, Complete". If sessions were held and every one was excused, it
  counts as met and reads **Excused** _(2026-12-01; before, it read
  **Complete**)_.
- **Session wizard review and credit** _(2026-11-10)_: the final step lists the
  requirements ticked on step 2 as **Counts toward attendance**; the Credit Hours
  hint says attendees are credited the time each attended. An officer checking a
  member in starts the same in-progress record a self check-in does. Credit taken
  back (event deleted or cancelled, member removed) shows a reason, such as
  "Credit withdrawn: removed from 'Drill' attendance.", beside the cancelled record.
- **The dashboard's Department Compliance card is graded like the matrix it
  opens.** It uses compliance profiles (a profile's own list of requirements
  and thresholds) and your department's compliant and at-risk thresholds.
- **The annual and monthly compliance reports also use compliance profiles**,
  with the same thresholds. The figure you file for the year matches the
  dashboard. A report already generated keeps the figures it was generated
  with.
- **My Training uses compliance profiles too** _(2026-11-18)_. When a member
  matches a compliance profile that lists its own required requirements, their
  **My Training** page, the officer's view of that member's requirements, the
  member profile's compliance card and the per-member training report list
  only that profile's requirements (those that also apply by type, rank,
  position and join date). Before, those pages listed every requirement, so a
  Life member on a non-riding profile saw shift and call requirements the
  department never grades them on, and their "X of Y requirements met" and
  average progress disagreed with the Compliance Matrix. Nothing changes for a
  department without profiles, for a profile that sets only thresholds, or for
  a member who matches no active profile. Since 2026-11-20 the profile card's
  green, yellow or red colour is the member's standing on the Compliance
  Matrix as well (see [Compliance Summary](#compliance-summary)).
- **The remaining officer views use compliance profiles too** _(2026-11-20)_.
  The monthly member status roster, the Compliance
  Report CSV and PDF, the compliance forecast and the **Shift Compliance**
  report in Scheduling now read each member's profile, as the matrix does.
  The roster colours a member with the profile's own thresholds when it sets
  them. Elsewhere a requirement outside the member's profile reads **N/A** or
  **Not applicable**, or the member is not listed against it. The exports and
  the forecast also follow your department's **Evaluation Period** setting;
  before, they always counted the current month. In a department with
  profiles, expect these figures to move to match the matrix.
- **The per-member training report grades like the profile card**
  _(2026-12-08)_. It no longer lists as pending a requirement the member is
  still in a catch-up period for, or a session-attendance requirement with no
  session held yet; the card counts neither. Expect fewer pending
  requirements on some reports. _(2026-12-15)_ A member marked exempt from
  compliance is graded there, with the Exempt label, and a former member is
  graded through their last day of service, as on the card.
- **Monthly Status says when it could not load** _(2026-12-01)_. On
  **Training Administration → Records → Monthly Status**, a failed load now shows
  _"Failed to load member training status"_ with **Try again**, instead of the
  previous month's rows or "No members to show". Stepping quickly through
  months can no longer leave one month's rows under another month's heading,
  and **Export CSV** names its file after the period the rows were loaded for
  (`training-status_<start>_to_<end>.csv`); it is greyed out while nothing is
  loaded. _(2026-12-14)_ The CSV writes each member's hours as the table
  shows them, at the quarter hour, rather than a raw sum such as
  7.333333333333333.

  ![Monthly Status after a failed load, with the month picker, disabled Export CSV button, and Try again beside the error.](./images/02-195-monthly-status-load-failed.png)

- **Optional requirements are listed, never graded** _(2026-11-21)_. A
  profile's **Optional Requirements** appear on the member's My Training page
  and on the officer's view of the member, marked **Optional** (see
  [How a requirement card reads](#how-a-requirement-card-reads-2026-11-21)).
  They count toward no standing, percentage or report, and no reminder is
  sent for them. A requirement ticked both Required and Optional is required.
- **An "every two years" hours or courses requirement is failed by a lapsed
  certificate the same way on every screen** _(2026-11-21)_. Such a
  requirement is often a recertification, so if the certificate expiring last
  among the records it counts has lapsed, it reads **Expired** however many
  hours or courses are on file. Only the records inside the requirement's
  two-year window are looked at. Before, My Training also looked at older
  records outside the window, so an old lapsed certificate could fail a
  member the matrix showed as met; and for a courses requirement only the
  matrix checked, so My Training could read met where the matrix read
  expired.
- **My Training gives the matrix's answer** _(2026-11-21)_. My Training, the
  officer's view of a member and the member training report now take met,
  short and expired from the same calculation as the Compliance Matrix,
  instead of working it out again. You may see a few requirements change:
  - a certification the member never held reads **Not recorded**, not
    **Expired — Renew ASAP**;
  - an hours requirement whose target is 0 is not met by logging an hour. A
    target of 0 is a mistake to fix on the requirement, not a free pass;
  - when your department leaves the current month out (see
    [Evaluation Period](#evaluation-period-current-vs-prior-month)), a due
    date that has already passed this month reads **Overdue**, not upcoming.
- **A requirement limited to certain ranks applies to those ranks.** The
  **Required roles** on a requirement are **ranks**. Members of those ranks
  are graded on it on My Training, the matrix, the dashboard, the member
  profile card and the annual report. The Shift
  Compliance report also respects the requirement's member categories.
- **A Certification requirement is credited through the course picked on it,
  the training type or the registry code.** It does not match a course just
  because the course's name _contains_ the requirement's name (a "CPR
  Refresher" event counting for "CPR"). A registry code counts only at the
  **start** of the certification number _(2026-11-04)_: "NFPA 1001" matches
  "NFPA-1001-0042", not "TX-NFPA-1001". Link the course on any requirement you
  rely on.
- **Matching by name is for older records only, and must be the same name**
  _(2026-11-04)_. On a requirement that existed before its upgrade, a record
  completed by the upgrade still counts by course name, but only when the
  name is the same as the requirement's once capitals, spaces and punctuation
  are ignored: "CPR", "cpr" and "C.P.R." match, "CPR Recertification" does not.
  This covers **Certification** requirements (cut off on the day the
  2026-10-05 upgrade was installed) and, from 2026-11-04, **Skills
  Evaluation**, **Checklist** and **Knowledge Test** requirements (cut off on
  the day the 2026-11-04 upgrade was installed), which otherwise need their
  **Training Type**. A requirement created since never
  matches by name. **A member can lose credit on upgrade** if a name like that
  was their only match; link the course on the requirement, or set its
  training type, to credit them.

![The Compliance Matrix triage rail with a Not applicable group beneath Compliant holding the one member no requirement asks anything of, and that member's detail panel saying nothing grades them](./images/02-125-compliance-matrix-not-applicable.png)

![The Training dashboard Overview: the Compliance figure in the header and the Department Compliance card both read 95%, with the Compliance Matrix tab beside the Dashboard tab](./images/02-118-compliance-card-and-matrix.png)

> **Compliance is judged on your department's date.** "Is it expired? Is it
> this month?" is answered using the date in your department's time zone. A
> certificate is valid **through** its expiry date, and the first of the month
> arrives at midnight local time. The same applies to every compliance screen,
> report and export, and to program deadlines, recertification windows,
> instructor and member qualification expiry and EVOC operator certificates.
> Each requirement can also move its own cut-off (see
> [Evaluation Period](#evaluation-period-current-vs-prior-month)), and the
> matrix shows the date each figure was judged on.

### Scoping a Compliance Profile by Position _(2026-10-29)_

<!-- video: 8gd-profile-by-position-vertical.mp4 -->

> **Short:** [A Compliance Profile for One Position](https://www.youtube.com/shorts/ZQd3tiLa_2I)

<!-- /video -->

**Who can do this:** officers who hold "Manage compliance records", or who can
change the department's settings and also hold "Manage training records". The
settings permission alone opens the page, but the page cannot load its
settings without one of the other two, so it shows an error instead of the
profiles.

A compliance profile can be limited to the members who hold a particular
position, not only to membership types. Use it when two groups share a class
and status but owe different training: for example, life members who still
ride and life members who have stopped.

1. Open **Training Administration → Settings & Data → Compliance** and select
   **Open compliance settings** _(2026-11-04)_. (**Configure** under
   **Compliance Reporting** opens the same page.)
2. Open the **Profiles** tab and select **Add Profile** (or **Edit** on an
   existing profile).
3. Under **Applies to Members Holding a Position**, tick one or more positions.
   Leave them all unticked to apply the profile regardless of position.
4. Select **Create Profile** or **Update Profile**.

![A new compliance profile, Life Members (Non-Riding): life ticked under Applies to Membership Types and one position ticked under Applies to Members Holding a Position](./images/02-133-compliance-profile-positions.png)

The profile's card then lists **Positions:** beside **Types:**. The rest of
the form is described in
[Creating Compliance Profiles](./08-admin-reports.md#creating-compliance-profiles).

**How a member matches a profile:**

| The profile names           | A member matches when                                               |
| --------------------------- | ------------------------------------------------------------------- |
| Neither types nor positions | Always: the profile applies to everyone                             |
| Membership types only       | Their membership type is one of those ticked                        |
| Positions only              | They hold **any one** of the ticked positions                       |
| Both types and positions    | Their type is ticked **and** they hold at least one ticked position |

The membership types on a profile are worked out from the member's **Member
class** and **Membership status**: **life** means any member with life status _(whatever
their class since 2026-12-26; only operational ones before)_, while
**administrative** covers every administrative member and **honorary** every
social member, whatever their status. An administrative life member therefore
matches both **life** and **administrative**. **junior** matches a
member whose status is Junior _(2026-11-01; it matched nobody before)_.

**When a member matches more than one profile**, only the one with the highest
**Priority** grades them; the others are ignored, not combined. Give each
overlapping profile a different priority. **At equal priority the profile
created first wins** _(2026-11-21)_, so adding a new profile never re-grades
members an older one already covers. Before, a tie went to whichever profile
the database happened to return. The form warns under **Priority** when the
number you type matches another active profile: "'Line Officers' (created
_date_) also has priority 10. A member who matches both is graded by the
profile created first; give one a higher number to choose.", and a tied
profile's card says "Same priority as …". The save is still allowed. A member
who matches no active profile is graded against every requirement that
applies to them, at the department's thresholds.

**Required and optional requirements.** Under **Required Training
Requirements** tick what the profile grades; under **Optional Requirements**
tick what its members should see but are not graded on. A requirement can be
in only one of the two lists: ticking it in one takes it out of the other.
Optional requirements are shown on the member's training page, marked
Optional, and never graded or reminded _(2026-11-21)_.

**Example: life members.** The Life tier excuses only members who don't ride:
administrative and social members, and operational members whose record has
**No longer rides** ticked _(2026-12-26)_. A life member who still rides is
graded like any other riding member. To hold riding life members to a shorter
list:

1. Add a profile with **life** ticked under **Applies to Membership Types**.
2. Tick only the requirements they still owe under **Required Training
   Requirements**.
3. Set its **Priority** higher than any other profile a life member matches.

Members the tier excuses stay excused; a profile does not bring them back.

> **The list shows every position the department has.** A compliance officer
> does not need permission to view positions to pick from it. A position
> deleted after it was ticked shows as **Deleted position** until you untick it
> and save.

### Leave of Absence Adjustments

When a member has an active **Leave of Absence** (created in
**Members > Admin > Waivers**), every compliance view adjusts the requirements
counted in amounts: hours, shifts and calls. The member is not penalized for
time they were inactive. This includes the Compliance Matrix, the Competency
Matrix, training reports and the Shift Compliance report in Scheduling.

The adjustment is:

> required amount × (active months ÷ total months)

For example, a member who takes 3 months of leave during a 12-month yearly
requirement of 24 hours needs 24 × (9 ÷ 12) = 18 hours.

How much of a month that leave covers only partly is excused is the
department's **Months on leave** setting, below. Courses and certifications are
not adjusted, because they are either done or not.

**Shift and call targets are rounded down** _(2026-11-02)_ to whole shifts and
calls. A target of 3 shifts a year with half a month excused is 2.875, so the
member owes 2. A target that rounds down to 0 is met. Hours targets keep two
decimals.

**Hours are graded on the figure you see** _(2026-12-12)_. Hours are shown to
the nearest quarter hour, and an hours requirement is met when the shown total
reaches the target: 7 hours 53 minutes shows as 8 and meets an 8-hour
requirement. Before, it read "8 / 8 hrs" and still not met. This applies to
training hours and to admin hours on a compliance profile. **A training
program is the exception:** its hours step is complete only once the recorded
hours reach the target, so a member 7 minutes short sees the requirement met on
**My Training** but still in progress in the program _(2026-12-13)_.

**Training done during leave still counts.** It is added to the member's total
like any other training, and the monthly hours show it under the month's
**Leave** label, so the leave and the hours are both on the record.

### Where leave shows beside training hours _(2026-11-02)_

<!-- video: 8ga-leave-beside-training-hours-vertical.mp4 -->

> **Short:** [Your Leave, Beside Your Hours](https://www.youtube.com/shorts/n5HyKh3FbEM)

<!-- /video -->

- **My Training**: each requirement card the leave reduced has a blue note,
  "Adjusted for 3 months on leave" (or "… waived months" where a training
  waiver was the reason), with the original and adjusted targets. **Show
  monthly hours** labels each excused month (see
  [Checking an Hours Requirement Month by Month](#checking-an-hours-requirement-month-by-month)).
  _(2026-11-14)_ Shift and call requirements have the same breakdown, under
  **Show monthly shifts** or **Show monthly calls**. A target that leave brings
  down to zero reads **Nothing owed (on leave)**. My Training also lists the
  member's own leaves and the department's rule for a partly covered month; a
  leave that does not waive training is marked "(training requirements stay
  in force)".
- **The member's Training History page** (from their profile), for officers
  with `training.manage`: a **Requirements** section above the records lists
  the member's requirements with the same cards the member sees on My
  Training, and "N of M met". If the member has leave, a **Leave of absence**
  box lists each leave's type and dates, and says in one sentence what the
  department's rule does with a partly covered month. A member opening their
  own history does not see this section; their requirements are on My
  Training.
- **The Compliance Matrix**: a reduced cell's note names the months as "on
  leave" only where a leave of absence covered them, and as "waived months"
  where a training waiver did.
- **The Annual Training report** _(2026-11-14)_: a **Leave** column gives
  each member's leave dates and the months of the year it excused, by the
  same department rule, beside their hours. See
  [Reports > Annual Training Summary](./08-admin-reports.md#realistic-example-generating-the-annual-training-summary-report).
- **The member's email** _(2026-11-14)_: when an officer records, changes or
  removes a member's leave, the member is emailed **Leave of absence
  recorded** (or updated, or removed) with the dates and what the leave does
  to their training requirements, including the department's rule for a
  partly covered month. It is always sent, under **Changes to your training
  record**, and never includes the leave's reason or type. An officer
  recording their own leave is not emailed. The wording is the **Leave of
  Absence Notice** template under **Communications > Email Templates >
  Training & Certifications**.
- **The Shift Compliance report** (Scheduling) excuses each month by the
  same department rule, so a month reads the same there as on the member's
  training screen. _(2026-11-23)_ Its **hours** rows now also take training
  waivers into account, as its shifts rows already did, and are measured over
  the requirement's own period. Before, an hours row counted leaves of absence
  only, and only on a rolling requirement.

### Months on leave: the department rule _(2026-11-02)_

<!-- video: 8fi-months-on-leave-vertical.mp4 -->

> **Short:** [How Months on Leave Count](https://www.youtube.com/shorts/r71nkmccwEc)

<!-- /video -->

**Who can do this:** compliance officers (`compliance.manage`) or
administrators (`settings.manage`).

1. Open **Training Administration → Settings & Data → Compliance** and select
   **Open compliance settings** _(2026-11-04)_. (**Configure** under
   **Compliance Reporting** opens the same page.)
2. On the **Thresholds** tab, find **Months on leave**.
3. Choose one:

   | Option                        | A month that leave covers only partly …                                                                                |
   | ----------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
   | **Full month (default)**      | is excused in full if leave covers **any** day of it. A leave ending September 1 excuses all of September.             |
   | **15-day rule: proportional** | is excused by the share of its days on leave. 10 days of a 30-day month on leave leaves two thirds of that month owed. |
   | **15-day rule: half**         | is half excused at 15 or more days on leave, and owed in full below 15.                                                |

4. Select **Save Configuration**.

Under every option, a month that leave covers entirely is excused in full. The
rule applies to leaves of absence and training waivers alike, and to every
hours, shift and call requirement on every screen above.

> **A period excused in full is met; a period nearly excused owes only what
> is left.** When leave or waivers excuse every month of a requirement's
> period (the whole of a monthly requirement's month, or a whole annual
> period), the requirement counts as met and reads **Excused**. A period
> excused for all but part of a month owes that part: under the **Half** or
> **Proportional** option, eleven and a half months on leave in a year leaves
> half of one twelfth owed _(2026-12-22, TR2-5; a whole twelfth was owed
> before)_.

**Example.** A member's leave covers February through April and May 1–14. The
requirement is 36 hours a year.

| Option                        | May excused     | Hours owed           |
| ----------------------------- | --------------- | -------------------- |
| **Full month (default)**      | all of it       | 36 × 8/12 = 24.0     |
| **15-day rule: proportional** | 14 of 31 days   | 36 × 8.55/12 = 25.65 |
| **15-day rule: half**         | none (under 15) | 36 × 9/12 = 27.0     |

> **What changes on upgrade?** Every department starts on **Full month
> (default)**. Before 2026-11-02 a month was excused only when leave covered 15
> or more of its days, and that rule is no longer offered. So a member whose
> leave covers part of a month (fewer than 15 days of it) now has that whole
> month excused, and their hours, shift and call targets may drop. Shift and
> call targets are also now rounded down, so some drop by one. Choose a 15-day
> rule if your department's policy needs one.

For creating and managing leaves of absence, see
[Membership > Leave of Absence](./01-membership.md#leave-of-absence).

---

## Evaluation Period (Current vs. Prior Month)

**Who can do this:** training officers.

Departments that hold drills late in the month can see members flagged
non-compliant mid-month, before they had a chance to train. The **Evaluation
Period** setting decides whether compliance counts the current, unfinished
month or stops at the end of last month.

### Setting the Department Default

1. Open **Training Administration → Settings & Data → Compliance** and select
   **Open compliance settings** _(2026-11-04)_. This opens **Compliance
   Settings**. (**Configure** under **Compliance Reporting** opens the same
   page.)
2. On the **Thresholds** tab, find **Evaluation Period**.
3. Leave **Count the current (in-progress) month in compliance calculations**
   ticked to measure members against this month's training (the default). Or
   untick it so the count stops at the end of last month.
4. Under **Training done in an excluded month** _(2026-12-15)_, choose what
   happens to training dated in a month that is left out (see
   [Training done in an excluded month](#training-done-in-an-excluded-month-2026-12-15)).
5. Select **Save Configuration**.

![Compliance thresholds configuration including the evaluation-period setting](./images/02-66-compliance-thresholds.png)

If the configuration cannot load (for example, on station Wi-Fi that asks you
to sign in first), the **Thresholds**, **Profiles** and **Auto Reports** tabs
show _"Failed to load compliance configuration"_ with a **Try again** button
in place of the form _(2026-12-01)_. Before, they showed the built-in
thresholds (100% and 75%) as if they were your department's, and saving would
have written them over the real ones. **Report History** reads its own list
and still works. If that list fails to load, it says _"Failed to load
reports"_ with **Try again** _(2026-12-08)_; before, it read **No reports
generated yet**.

![The Thresholds tab shows Failed to load compliance configuration and a Try again button in place of the form](./images/02-193-compliance-config-load-failed.png)

**Emailing a stored report.** On **Report History**, the send icon on a stored
report (**Email report**) opens an **Email Report** dialog: type
comma-separated addresses under **Recipients** and select **Send**. Since
2026-12-01, **Send** is greyed out while the email goes, so a second tap
cannot send it twice.

The email goes only to the addresses you type, and the report's "emailed to"
list shows the same ones. Before 2026-12-22 it also went to every address in
**Email Recipients** on the **Auto Reports** tab without saying so.

**Which period each report covers** _(2026-12-22)_. A **Monthly** report covers
the month just ended. A **Quarterly** report is made in January, April, July and
October and covers the whole quarter just ended; before, it covered only the
quarter's last month. A **Yearly** report is made in January for the year before.
If the report cannot be made on its day, The Logbook tries again every day until
the end of that month. You can also make a quarterly report by hand: choose
**Quarterly** and the quarter under **Report History**.

### Compliance Emails to Members

The **Notifications** panel on the same **Thresholds** tab sends these by
email, once a day:

- **Reminder Days Before Deadline**: for each requirement a member has not
  met, a reminder when its deadline is that many days away. With `30, 14, 7`, a
  member behind on a yearly requirement hears at 30, 14 and 7 days before the
  end of the year. If The Logbook was down on a reminder day, the reminder goes
  out on the next run. A member never gets two reminders for the same deadline
  on one day. **Leave the box empty to send no reminders.**
- **Notify members when they become non-compliant**: a notice listing every
  requirement they have not met, sent when their standing turns
  **non-compliant**. An at-risk member is not sent it. They are not told again
  every day. They are told again when they fall short of another requirement,
  or of the same one in a new period.

The deadline is the end of the requirement's current period, or the member's
catch-up deadline while one protects them. Members are judged exactly as the
Training dashboard and the Compliance Matrix judge them: profiles, thresholds,
waivers and catch-up deadlines included. A member who turned off **Training and
certification reminders** in their own email settings is not sent these,
unless the department has made that email required.

**Rolling requirements** _(2026-11-21)_. A requirement counted over a rolling
window ("72 hours in any 12 months") has no deadline: it is met or short on
any given day. It therefore gets no deadline reminder, unless a catch-up
deadline protects the member. The non-compliance notice lists it once and
does not list it again while it stays short. Before this fix, a member short
of a rolling requirement was sent both emails every day, with the requirement
"due today".

**A rolling requirement missed again is notified again** _(2026-11-23)_. Each
day The Logbook notes the last date each member met each rolling requirement.
All the days of one lapse count as one, so the member is told once per lapse.
If they catch up and later fall short again, that is a new lapse, and the
non-compliance notice lists it again. Before, a member was told about a
rolling requirement once, ever: falling short a second time a year later sent
nothing unless some other requirement triggered a notice. The dates start
with the first daily run after the upgrade, so a member who was already told
before the upgrade is not emailed again until they have met the requirement
once and then lapsed.

Optional requirements are never in either email.

> **Important.** If your department saved its compliance configuration with
> `30, 14, 7` in the reminder box, reminders go out daily from then on. Clear
> the box if you do not want them.

### Monthly Training Emails _(2026-12-09)_

<!-- video: 16-compliance-05-monthly-emails.mp4 -->
<!-- /video -->

Three emails go out in the first week of each month, each showing compliance
as it stood on the last day of the month before, graded the way the Compliance
Matrix grades it. They are set under **Monthly training emails**, at the foot
of the **Thresholds** tab on **Compliance Settings**. Every one is off until
you switch it on and select **Save**.

| Email                       | Goes to                                                                | What it holds                                                                                                                                                                |
| --------------------------- | ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Member summary**          | Every member graded on a requirement, compliant or not                 | Each requirement and its status, the hours and sessions logged in the month, and certificates expiring soon                                                                  |
| **Training officer report** | The members holding the positions you tick (Training Officer to start) | Every member out of compliance at month end and since when, what expires before the next report, and who came back into compliance                                           |
| **Chief's escalation**      | The members holding the positions you tick (Chief to start)            | Members out of compliance on a requirement longer than that requirement's limit, and those who will pass it before the next email. Not sent in a month when nobody qualifies |

Each email has its own card with a switch and:

- **Required — recipients cannot turn this off.** Ticked, members cannot
  turn that email off in their own email settings. Like the rest of the
  section it takes effect when you select **Save Configuration** _(2026-12-12;
  before, it saved the moment you ticked it)_, so a box ticked and then left
  unsaved changes nothing. Only someone who can change **Member Emails &
  Texts** may tick it; for anyone else it reads _"Changed on Member Emails &
  Texts by an administrator"_. Switching **Chief's escalation** on ticks it
  for you. If the settings save but the Required boxes do not, the page says
  _"The settings were saved, but the Required boxes were not: …"_ and keeps
  your ticks, so **Save Configuration** again tries them again.
- **"Expiring soon" looks ahead (days)** (member summary only). Certificates
  expiring within this many days of month end are listed. It starts at 90.
- **Send to positions** (officer report and chief's escalation). A member
  holding two of the ticked positions gets one copy. At least one position
  must stay ticked. When no current member with an email address holds any
  of the ticked positions, the card warns _"Nobody holds the selected
  positions, so this email would reach no one. Choose a position a current
  member holds."_ _(2026-12-12)_
- **Requirements that escalate** (chief's escalation). The requirements that
  have a limit, with the limit in days, or _"None yet — set a limit on a
  requirement"_.
- **Send me a preview** emails you this month's version, marked
  "[Preview]", from the saved settings. It records nothing, so the real email
  still goes out. The officer report and the chief's escalation name members,
  so previewing them also needs training management access. Each person may
  send twenty previews an hour _(2026-12-12)_, counted once however many
  networks or devices they use _(2026-12-13)_.

**What the member summary says.** Its first line reads "_n_ of _m_
requirements met". A member whose requirements are all in their catch-up
period, or have had no session held yet, reads "None of your requirements are
graded yet" instead of "0 of 0 requirements met" _(2026-12-12)_. Beneath the
list, a **Needs your attention** box names lapsed requirements, and a
**Missed last period** box names a periodic requirement whose window
closed unmet, with the day that window ended, for example "You did not meet
Annual Hours (period ended December 31, 2026)."

**Setting a requirement's limit.** On a requirement's form, **Tell the chief
after this many days out of compliance** sets how long a member may be out of
compliance on it before the chief's escalation names them. Leave it blank to
never escalate; 0 escalates at the next month end; the most is 365. Duplicating
a requirement copies the limit _(2026-12-11; before, the copy had none)_.

**How "out since" is worked out.** A lapse is dated from the first day the
member was out: the day after a certificate's expiry date, the day after a
rolling requirement was last met, or the day after a catch-up deadline
_(2026-12-22; before, a certificate and a deadline were dated a day early)_. Otherwise it dates from the first month end the requirement
was seen unmet. That date starts again after any month in which the lapse was
not reported (the member met the requirement, or it did not apply to them), so
a later lapse is never dated from an earlier one _(2026-12-12)_. A periodic requirement whose period ended unmet in the month
(an annual hours total, say) is listed once as missed, for example "Missed:
38.5 of 48 hours", with no day count.

**When it is sent.** Every day from the 1st to the 7th the email for the
month just ended is sent to anyone who has not had it. A send the mail server
refused is tried again the next day. No one gets the same month's email twice.

**Turning them off as a member.** Unless the department made it required, a
member turns off **Monthly training summary** under **My Account →
Notifications → Emails you can turn off**, and an officer turns off **Monthly
training officer report** or **Chief's training escalation** the same way. A
required one is listed under **Always emailed to you** instead.

![Monthly training email settings with the Chief’s escalation on and required, its position controls, an escalating requirement, and the preview buttons](./images/02-203-monthly-training-emails-settings.png)

![Training requirement form with the chief escalation limit and the hint about month-end](./images/02-204-requirement-escalation-limit.png)

### Requirements with several categories

A requirement can be linked to more than one training category. A finalized
session or an imported outside course in **any** of those categories counts
toward it.

> **What if a member says a class never counted toward a requirement with
> several categories?** Credit for older classes may have been missed. A system
> administrator can run a one-time correction; see
> [Upgrading](../UPGRADING.md). Expect some members' percentages, and their
> pipeline phase, to move up when it runs.

### Per-Requirement Override

Each requirement can override the department default. When adding or editing a
requirement (**Training Administration → Curriculum → Requirements**), use the
**Evaluation Period** choice:

- **Use department default**: follows the department setting above.
- **Count the current (in-progress) month**: always includes this month for
  this requirement.
- **Stop at the end of the previous month**: leaves out the unfinished month.
  Useful for drills held late in the month, so members are not flagged early.

![The Evaluation Period selector on a requirement, with the note on what it changes](./images/02-92-requirement-evaluation-period.png)

> **Hint:** This setting only affects requirement windows, leave adjustments
> and overdue checks. Certifications that are **expiring soon** are always
> flagged using your department's actual date, whatever the Evaluation Period
> says. _(2026-12-14)_ So is a certificate's **expiry**: a card that lapsed on
> the 3rd reads **Expired** from the 4th, even while compliance stops at the
> end of last month. Before, it read completed until the month ended.

### Training done in an excluded month _(2026-12-15)_

<!-- video: 8ct-excluded-month-training-vertical.mp4 -->

> **Short:** [Training Done This Month, With the Month Left Out](https://www.youtube.com/shorts/HvpkV_dUPYk)

<!-- /video -->

When the current month is left out, by the department setting or by a single
requirement, the department chooses whether training dated in that month
still counts. The choice is under **Training done in an excluded month**, just
below **Evaluation Period** on the **Thresholds** tab:

| Option                                     | Training, shifts, sessions and tests dated this month                                                                   |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| **Waits until the month closes (default)** | Nothing dated after the end of last month counts yet. This month's credit starts counting when the month is over        |
| **Counts now**                             | Counts as soon as it is recorded. Only the deadline moves back to the end of last month, so nobody is flagged mid-month |

Every kind of credit follows the same choice: training records, credited
hours, shift hours, evaluations, session attendance and knowledge tests, on My
Training, the matrix and the reports alike. Before 2026-12-15 they did not all
stop at the same date, so one kind of credit dated this month could count
while another did not.

- **Anything dated after today never counts**, whichever option you pick, so
  a record entered with a future date cannot meet a requirement early.
- With **Counts now**, a rolling requirement ("72 hours in any 12 months")
  takes this month's training too: its window starts where it did and ends
  today instead of at the end of last month. A calendar period does not
  stretch: a monthly requirement graded for November does not take December's
  training, which belongs to December.
- A session missed this month is charged only when the month closes, under
  either option.

With **Waits until the month closes**, training logged this month does not
count toward an annual, quarterly or every-two-years total until the month
closes _(2026-12-14)_. Before, it was added to the total anyway, although the
requirement was graded as of the end of last month.

![Compliance Settings, Thresholds tab: Training done in an excluded month under Evaluation Period, with Waits until the month closes (default) selected](./images/02-250-training-done-in-excluded-month.png)

Since 2026-11-21 two more places follow the setting. The member training
report's requirement progress used to always count the current month; it now
counts what My Training and the matrix count. And with the current month left
out, the days until a due date are counted from today's real date, so a due
date that passed earlier this month reads **Overdue** rather than upcoming.

---

## Expiring Certifications

**Who can do this:** training officers.

Open **Training Administration → Overview → Expiring Certs** to see certifications
expiring soon. Choose the window: 30, 60, 90 (the default), 180 days or 1
year. Summary cards count **Expired**, **Critical (≤30d)** and **Warning**.
The Warning card runs from 31 days to the end of the window you chose, and its
title says so: **Warning (31–90d)** at 90 days, **Warning (31–365d)** at 1
year. With the 30-day window it reads just **Warning**. Every certificate in the
list is counted on one of the three cards. A renewed certificate is not listed
_(2026-12-22)_: a later completed record for the same course, or with the same
course name when either has no course chosen, replaces the old one here, in the
expiry alerts, on My Training and in the reports. _(2026-12-13: Warning used to stop at
90 days, so the 180-day and 1-year windows listed certificates no card counted.)_

![Expiring Certifications set to 1 year, with Expired, Critical and Warning cards above the list](./images/02-214-expiring-certs-one-year.png)

The list shows only each member's **latest** copy of a card, and only current
members. A certificate the member has already renewed, or one held by a member
who has left, is no longer listed as expired. The Administration hub's
"_N_ certifications already expired" row, which links here, counts the same
way, so the two agree. _(2026-12-13)_

If a load fails, the tab shows "Failed to load expiring certifications". Choose
another window, or reopen the tab, to try again: a later load that succeeds now
replaces the message.

The list shows:

- member name;
- certification name;
- expiry date;
- days until expiry.

A certificate is valid **through** its expiry date. It is expired only once
your department's date has moved past it. The member's training history,
profile and printed record all follow this rule. _(2026-11-27)_ So do the
**Active Certifications**, expiring-soon and expired counts on the printed
record; before, they counted a certificate as expired on its expiry day.

![Expiring certifications table sorted by expiration date](./images/02-21-expiring-certifications.png)

### Automated Certification Alerts

**Who can do this:** training managers (`training.manage`).

The Logbook emails members automatically as their certifications get close to
expiry, and gives them a notice in the app each time. There is no button to send
them by hand.

**They are off until you turn them on.** Open **Training Administration → Overview →
Expiring Certs**. At the top, **Expiry alert emails** has a switch,
**Email members when a certification is close to expiring**. Tick it and select
**Save**; nothing is sent for a department that has not. Two more choices apply
to the notice sent once a certification has expired, and they are available
only while the switch is on:

- **Copy the chief officers on the expired notice**
- **Also send the expired notice to the member's personal email address**

All three start off. A member who has turned off training reminder emails in
their own preferences is not emailed unless your department requires those
emails; they still get the notice in the app.

_(2026-11-27)_ Alerts go only to current members, probationary included. A
member who has left, or who is suspended, is no longer emailed or
notified. The notice's **View Training** button and the email's link open the
member's own **My Training** page; before, both opened a Not Found page.

_(2026-12-13)_ The alerts also need the **Training** module switched on in
**Settings → Modules**. A department that switched Training off kept receiving
the daily expiry emails before; it no longer does, whatever the switch above
says.

![The Expiry alert emails panel on the Expiring Certs tab: Email members when a certification is close to expiring ticked, with the two copy options for the expired notice available beneath it](./images/02-121-cert-alert-settings.png)

| Days before expiry | Who is told                               | How                              |
| ------------------ | ----------------------------------------- | -------------------------------- |
| 90 days            | Member only                               | In-app + email                   |
| 60 days            | Member only                               | In-app + email                   |
| 30 days            | Member + training officer                 | In-app + email (officer copied)  |
| 7 days             | Member + training and compliance officers | In-app + email (officers copied) |
| Expired            | Member + all escalation officers          | In-app + email (officers copied) |

Each stage is sent only once per certification _(2026-12-08: this now holds
even when two alert runs overlap; before, both runs sent each notice)_. An
officer who is both the
training and the compliance officer gets one notice at the 7-day stage, not
two _(2026-12-01)_. If a reminder's email cannot be sent, it is tried again on
the next three days, without repeating the notice in the app. Changing the
certification's expiry date starts the reminders again for the new date
_(both 2026-12-23)_. A member who has turned these emails off, or has no
address, is told in the app only; the officers still get their email at the
30- and 7-day stages _(2026-12-23)_. An expired certification is
escalated to the training and compliance officers. The chief officers are
copied, and the member's personal email address is added, only if you ticked
those two choices above.

---

## Waivers

**Who can do this:** officers who can manage member profiles open the page.
Creating or changing a training waiver also needs the training-manage
permission (`training.manage`), and nobody can create or change their own.

Open **Members > Admin > Waivers** to manage every waiver in the department.
This one page covers:

- **Training waivers**: adjust training requirements for members on leave;
- **Meeting and shift waivers**: leave meetings out of attendance figures,
  and keep members off the schedule, during leave.

### Asking to be excused from a training session _(2026-11-11)_

<!-- video: 8en-asking-to-be-excused-vertical.mp4 -->

> **Short:** [Can't Make Training? Ask to Be Excused](https://www.youtube.com/shorts/VWYB68NIpVY)

<!-- /video -->

<!-- video: 19-events-15-waivers.mp4 -->
<!-- /video -->

A member can ask to be excused from one training session that counts toward
their session-attendance requirement. An approved request takes that session
out of both what they attended and what was held, so missing it does not
count against them. It is off until a training officer turns it on. The full
rules are in `backend/app/docs/TRAINING_WAIVERS.md`, under "Session Waiver
Requests".

**Turning it on** (training officers with `training.manage`):

1. Open **Training Administration > Settings & Data > Session Waivers**.
2. Tick **Members may ask to be excused**. Off, a training session's page
   says _"This department does not take requests to be excused from training
   sessions."_ instead of offering a button _(2026-12-02; before, it showed
   nothing at all, so a member who declined could not tell the feature was
   off)_, and nothing else changes.
3. Under **Deadline to ask**, choose **Before the session starts**, **Up to 24
   hours after it ends** or **Up to 7 days after it ends**.
4. Under **Limit**, tick **Limit how many waivers a member can have** to set
   **Most waivers per member** (1 to 365) and whether it is **Counted over**
   **Each calendar year** or **Any 12 months in a row**. Only approved
   requests count, including a denial the Chief overrode, and only while
   they still excuse something _(2026-11-30)_: see **An approval gives its
   waiver back** below.
5. Under **What a request asks for**, add **Reason categories** (such as
   Work, Illness or Family) with **Add a category**, tick **A member must
   choose a category** if one is needed, and set **Written explanation** to
   **Not asked**, **Optional** or **Required**. It starts at **Required**
   _(2026-11-29)_; a department that saved another choice keeps it.
6. Set **Supporting documents** to **Not taken**, **Optional** or
   **Required**, and how long to **Keep documents for** (365 days unless you
   change it).
7. Under **Who decides**, tick the positions whose holders decide. With none
   chosen, or nobody holding them, requests go to the Chief, and failing a
   Chief the training managers. _(2026-11-30)_ Until the department's
   positions have loaded, this list and **Copy decisions to** read
   **Loading positions…**, and nothing you save then clears your choices.
8. Select **Save**.

![A training event tells the member that this department does not take requests to be excused from training sessions.](./images/02-196-waivers-off-notice.png)

**Asking** (any member):

1. Open the training session's event page. When the session counts toward
   your attendance requirement, a card reads "This session counts toward …
   Can't make it? Ask to be excused.", with the deadline and, when your
   department sets a limit, how many waivers you have left.
2. Select **Request to be excused**. The **Ask to be excused** dialog shows
   only the fields your department asks for: **Reason category**,
   **Explanation** and **Supporting document**. Only you and the officers who
   decide can see them.
3. Select **Send request**.

**Declining a session that counts** _(2026-12-05, replacing the two-step
form of 2026-11-29)_. Answering **Not going** on the session's RSVP does not
excuse you, so when you could ask to be excused (the card above offers
**Request to be excused**), the RSVP form itself grows an **Ask to be excused**
section. It says that Not going does not excuse you, has a checkbox **Ask to
be excused from this session**, ticked to start with, shows how many waivers
you have left (_"You have used 0 of 3 waivers for 2026 (3 left)"_, when your
department sets a limit), and below it the request's own fields: **Reason
category**, **Explanation** and documents, whichever your department asks
for. One **Submit RSVP** saves your answer and sends the request. Nothing is
saved until the request is complete: a missing category or explanation is
pointed out first. If the RSVP saves but the request does not, the form stays
open and says _"Your RSVP is saved as Not going, but your request to be
excused was not sent"_; submit again to send just the request.

- **Your reason is private.** It goes only into the request, which you and
  the officers who decide it see. The RSVP's **Notes** box is for the event's
  organizers, and its hint says so: write there only what they need to know,
  such as _"Covering at Station 2"_. Before this change the note was the
  reason, and organizers could read it; a decline saved that way keeps its
  note until you change it.
- **Not asking.** Untick the box to decline without asking; the request
  fields disappear and no reminder to ask is sent to you.
- **Changing your mind.** Answering **Going** (or joining the waitlist) while
  your request is waiting withdraws it; the form says _"Your request to be
  excused from this session will be withdrawn when you save."_ An approved
  request is left for the officers.
- **A series** _(2026-12-05)_. Tick **Apply to all future events in this
  series** with **Not going**, and the checkbox reads **Ask to be excused from
  each session in this series**: one submit sends a separate request for every
  future session you can ask about, with the same category, explanation and
  documents, and each is decided on its own. Above the fields the form says
  _"This sends 3 requests, one for each session. Each is decided on its own."_,
  lists any session it leaves out with the reason (_"1/24/2030: You have
  already asked to be excused from this session."_), and warns when approving
  them all would take you past your limit: _"You do not have enough waivers
  left for all of them: if every request were approved, 1 would be past your
  limit."_ The officers decide each one, so sending them is still allowed.
  Unticked, no reminder to ask is sent for any of them.
- **A series is sent all at once** _(2026-12-11)_. The requests go in one
  submission: either every one is made or none is. If one session cannot be
  asked about, the form gives that session's title, date and reason (for
  example, the deadline has passed for November 27), and says _"Your RSVP is
  saved as Not going, but your requests to be excused were not sent. None of
  them was made. Correct it below and submit again."_ Submitting again sends the whole series. The
  officers who decide get **one** notice and one email for the series rather
  than one per session. It lists the dates and its **Review requests** button
  opens the Waiver Requests list, where each request is still approved or
  denied on its own. The notice clears once none of the series is waiting.
- **After the RSVP closes.** The RSVP form closes at the event's RSVP
  deadline, but asking does not: until your department's request deadline,
  use **Request to be excused** on the session's card, as in the steps above.

![A recurring training session's RSVP form at Not Going with Apply to all future events in this series ticked: Ask to be excused from each session in this series, This sends 3 requests, the limit warning and the one session left out](./images/02-198-rsvp-ask-to-be-excused-series.png)

The **Can't** button on the Dashboard and **Not Going** on an Events list card
open this same form, set to Not going, on a session you could ask to be
excused from _(2026-11-30)_. On any other event, or if the app cannot tell
whether the session counts, they still save in one tap, and so does **Leave
Waitlist** on every event: a member on the waitlist never held a seat, so
leaving it asks for nothing. Business meetings work the same way: see
[Events & Meetings](./04-events-meetings.md#declining-a-business-meeting-that-counts-2026-11-30).

![The training RSVP at Not Going with Ask to be excused checked, the waiver limit, category and explanation fields](./images/02-190-rsvp-ask-to-be-excused.png)

**Already on leave** _(2026-11-30)_. When a leave of absence covers the
session's day, or a training waiver covers every requirement the session
counts toward, you can still ask to be excused, but the card warns you:
_"You are already on an approved leave of absence for this training session.
Asking to be excused may count against your limit of 3 waivers in 2026."_
(the limit sentence appears only when your department sets one). When it is
a training waiver rather than a leave, it starts _"A training waiver already
covers this training session."_ Answering
**Not going** then starts with the **Notes** box filled in with _"On an
approved leave of absence"_, which you can change, and with **Ask to be
excused** unticked; tick it if you want to ask anyway. The Dashboard's
**Can't** and the Events list's **Not Going** open the same form. A business meeting
works differently: a leave already excuses it, so you cannot ask, and the RSVP
note starts with the same text.

![The training session warns that the member is already on leave and asking to be excused may count against the waiver limit](./images/02-187-waiver-card-already-on-leave.png)

![The training RSVP at Not Going has a prefilled leave note and Ask to be excused unchecked](./images/02-188-rsvp-on-leave-prefilled.png)

**The On leave badge** _(2026-12-01)_. On the Events list, the Dashboard and
the session's own page, a session on a day your leave covers shows **On
leave** instead of asking whether you are going, and RSVP reminders leave you
out; see [Events & Meetings → On leave](./04-events-meetings.md#viewing-and-rsvping-to-events).
For the badge, a training waiver counts when it covers every requirement or
names at least one the session counts toward, which is wider than the warning
above: a waiver naming only some of them shows the badge, while the card still
offers **Request to be excused** without the warning.

![The Dashboard RSVP dialog after choosing Can't on a counting training session, with Not Going selected](./images/02-184-dashboard-cant-opens-rsvp.png)

The card then shows the request as waiting, approved or not approved, with
who decided and their note. While it is waiting you can **Withdraw request**
and ask again before the deadline. A member who has checked in cannot ask,
and the card says why when the deadline has passed or no waivers are left.
When there is nothing to excuse, the card says that too, instead of showing
no button and no reason _(2026-11-20)_: "This session does not count toward
an attendance requirement that applies to you." or "You are exempt from
training requirements, so this session does not count against you."
_(2026-11-30)_ The first one also covers a session held before you joined, or
outside the period a requirement is counted over: grading never charges you
with those, so there is no waiver to spend on them.
Every request you have made is listed under **My Waiver Requests** on **My
Training**. **View request** _(2026-12-22)_ on each one opens the request's own
page, with your reason, your documents and the officer's decision.

**Withdrawing a whole series** _(2026-12-15)_. The requests you made for
several sessions of one series in one go are listed together under one line,
for example _"Ladder Drill series · 3 sessions"_, earliest session first.
While two or more of them are still waiting, the line has **Withdraw all**.
You confirm first, in a dialog titled **Withdraw _n_ requests?** that names
every date, with **Withdraw all** and **Keep them**. Only the waiting
requests listed are withdrawn; one already decided stays as it is. Each is
withdrawn as withdrawing it alone would be, so you can ask again for any of
them before its deadline. The officers your request reached get **one**
email for the batch, naming every session withdrawn, for example _"Sam
Member withdrew their requests to be excused from 3 sessions of "Ladder
Drill": November 20, November 27 and December 4, 2026."_ A toast then says
how many were withdrawn.

![My Waiver Requests on My Training: a line reading Ladder Drill series · 3 sessions with its three waiting requests beneath and the Withdraw all button](./images/02-240-my-waiver-requests-series-withdraw-all.png)

**Supporting documents.** A request can carry up to three documents (PDF,
JPEG, PNG or HEIC, 10 MB each), filed with the request or added while it is
waiting. Only the member and the people who decide it can open them, and the
file name is not kept. A HEIC photo (an iPhone's usual format) is kept as a
JPEG _(2026-11-26)_, turned the right way up, and without the photo's hidden
details such as where it was taken. If the photo cannot be read, the upload
says _"We couldn't read this photo. Save it as a JPEG and try again (on an
iPhone, choose Most Compatible under Settings, Camera, Formats)."_ A
photo over 25 megapixels (an iPhone's optional 48 MP setting, for example) is
refused with _"This photo is too large to accept. Save a smaller copy as a
JPEG and try again"_; the iPhone's default 24 MP photo is accepted. If
several members are uploading photos at once, an upload can say _"Photos are
being converted for other uploads. Please try again in a moment."_: send it
again. A JPEG or PNG photo is kept without its hidden details too
_(2026-11-26)_: where it was taken, the camera, any embedded preview and
comments are removed, while the picture itself is not re-compressed and
still shows the right way up. If such a photo cannot be read, the upload says
_"We couldn't read this photo. Save it again and retry."_ Photos filed
before 2026-11-26 were kept as filed, and a PDF is always kept as filed.
They are deleted when the **Keep documents for**
period ends after the decision; the request itself is kept.

- **Viewing a document** _(2026-11-23)_. On the request's page, under
  **Supporting documents**, a JPEG or PNG has a **View** (eye) button that
  opens it in a window on the page, and a PDF's **View** button opens it in a
  new browser tab. Either way it is a copy fetched through the same protected,
  logged download as the **Download** button; nothing is published at a
  public address, and the copy is let go when you close the window. A HEIC
  photo filed before 2026-11-26 was kept as filed and has no **View**
  button, because most browsers cannot show one: download it instead. If your browser blocks the new tab, it says _"Allow
  pop-ups for this site to view the document, or download it."_
- **Removing a document** _(2026-11-23)_. While your request is still
  waiting, each of your documents on its page has a **Remove** (bin) button.
  Confirm with **Remove document** (or **Keep it**); the document is taken off
  the request and deleted, and the officers no longer see it. Once the request
  is decided nothing can be removed. If your department requires a document,
  the last one cannot be removed; file the replacement first. Only the member
  who asked can remove a document.
- **After the documents are deleted** _(2026-11-23)_. The request's page
  still shows **Supporting documents**, reading _"2 documents removed under
  retention on_ date _."_ (the number deleted, and the day in your
  department's time zone) instead of _"No documents are on file for this
  request."_ Everyone who can see the request sees it. A request whose
  documents were deleted before 2026-11-23 still says nothing, because the
  older records cannot be split back into a count per request.

![An approved waiver request records that two supporting documents were removed under retention, with no document rows.](./images/02-179-waiver-documents-removed.png)

**Deciding** (the holders of the positions under **Who decides**, and the
Chief and the President):

1. Each new request is emailed to you with **Approve** and **Deny** buttons.
   They open the request's page and only pre-select a choice: nothing is
   decided until you confirm. The email never contains the member's reason.
   Training officers can also open **Training Administration > Records > Waiver
   Requests**, which shows how many are waiting on you.
2. On the request's page, under **Decide**, choose **Approve** or **Deny**.
   A denial needs a **Note to the member** _(2026-11-30: also refused with
   "Say why the request is denied. The member sees this note." when sent
   without one through the API or an email link)_.
3. Select **Record decision** and confirm.

**The member's limit is on the request's page** _(2026-12-10)_. Under a
policy with a limit, a pending request you may decide shows **Waivers used**,
for example _"Pat Doe has had 1 of 3 waivers approved for 2026 (2 left)."_ It
counts the member's approved requests for this session's year, or under a
rolling limit the fullest 12 months that include the session, and leaves
this request out. When nothing is left, **Decide** warns before you choose
that the member has used all their waivers: _"Approving this would go past the
department's limit and will be refused. You can deny it; a Chief can still
approve a denial on override."_ When approving uses the member's last
waiver, the confirmation says so. The figure is not on the **Waiver
Requests** list, and the member does not see it here: they see their own
count on the request form.

![A pending attendance waiver shows three approved waivers with none left and the amber warning in Decide](./images/02-205-waiver-decision-limit-reached.png)

The first decision stands: another decider cannot change it. It is decided
again only if the session moves (see
[When a session you asked about is moved](#when-a-session-you-asked-about-is-moved-2026-11-13)).
The Chief alone can approve a request that was
denied, with a **Reason for the override**, under **Chief override**. Nobody
decides their own request. The member is emailed the decision. The email
does not repeat your note _(2026-11-30)_: it reads _"Shown on the request page
after you sign in"_, because an email can be forwarded or read on a shared
screen. When you wrote no note it reads _"None"_. A business-meeting decision
email is sent even to a member who turned **Event changes and cancellations**
emails off _(2026-11-30)_; a training decision already was.

**An approval gives its waiver back** _(2026-11-30)_. Under a limit, an
approved request counts only while it still excuses something. It stops
counting when its session is cancelled or deleted, when the member is made
exempt from training requirements, or when the session no longer counts
toward any requirement that applies to them. A member near the limit can then
ask again.

### A reminder when you declined and have not asked _(2026-11-30)_

<!-- video: 8fb-declined-and-not-asked-vertical.mp4 -->

> **Short:** [Declined, but Not Excused](https://www.youtube.com/shorts/Aych_9qLQ4k)

<!-- /video -->

If your RSVP to a session that counts against you says **Not going** and you
have not asked to be excused, you are reminded 24 hours before requests for
the session close: in the app and by email, headed **Waiver Reminder** and
titled _"You declined "*session*" — ask to be excused by_ date _"_, with the
deadline, how many waivers you have left (when your department sets a
limit) and an **Ask to Be Excused** button that opens the session's event
page. Decline later than that, while requests are still open, and the
reminder comes within 15 minutes. You are reminded once per session, and once more if
the session moves to a new time, because the deadline moves with it
_(2026-12-22)_. You are never reminded if you change your answer, ask to be excused, untick **Ask to be
excused** when you decline _(2026-12-05)_, check in, have no waivers left, are already on leave for the session _(2026-11-30)_, or the
deadline has passed, or while the department has session waivers turned off. A member who never answered the RSVP is not
reminded. The email is a **Training and certification reminders** email, so
you can turn it off under **My Account → Notifications** unless your
department requires it; the reminder in the app stays. It never repeats your
RSVP note.

![The Notifications inbox opened from the bell, with an expanded training reminder to ask to be excused before the deadline](./images/02-185-decline-reminder-notification.png)

![The Waiver Reminder email for a training session shows the deadline, one of three waivers used, and Ask to Be Excused](./images/02-186-decline-reminder-email.png)

### Requests nobody decides close after seven days _(2026-11-13)_

<!-- video: 8er-undecided-requests-close-vertical.mp4 -->

> **Short:** [When Nobody Decides a Waiver](https://www.youtube.com/shorts/zBs2JdZglG8)

<!-- /video -->

A member's request to be excused that nobody has approved or denied by seven
days after the session closes on its own. Its status becomes **Expired**, the
session counts as missed, and the member is told in the app and by email. It
cannot be decided after that, and the Chief's override applies only to a
denial. _(2026-11-30)_ That holds from the moment it closes, even before the
hourly check marks it **Expired**: approving, denying, asking or answering a
question, or confirming a moved date is refused with _"This request closed
undecided and can no longer be acted on. The session counts as missed."_, and
the request's page stops offering them. When the request was waiting on the
member to confirm a moved date, the member's notice says so rather than
saying the officers did not decide.

- **When.** At the end of the seventh day after the session, in your
  department's timezone, or later if your deadline would still let the member
  ask by then (for a session that runs over several days). A request still
  waiting on a question to the member, or on the member to confirm a moved
  date, closes the same way.
- **Where you see it.** A pending request shows **Closes undecided on** and
  the date and time on the member's **My Waiver Requests** list, in the
  approver's queue and on the request's own page (under **If nobody
  decides**). The time is the department's midnight that ends the seventh
  day, so a request whose last open day is a Monday reads "Closes undecided
  on Tuesday … at 12:00 AM" _(2026-12-19)_. Expired requests are listed with
  the decided ones.
- **In the annual review** the waiver summary counts them as **expired**, on
  their own, not as denials.

_(2026-12-15)_ **The people who decide are warned first.** Two days before a
request's last open day, and again on that day, everyone the request was sent
to gets a friendly list of the requests of theirs that close then: one email
and one notice in the app each time, however many requests are on it, naming
each member, session and the day it closes. The list goes out from 8:00 in
your department's timezone and links to **Waiver Requests**. Left off it:

- a request waiting on the member to confirm a moved date, since nobody can
  decide it until they answer;
- a request made after the two-days list was due, which is left off that
  list, and one made on its last open day, which is left off that day's list:
  its deciders were only just sent it.

Each request is listed at most once two days ahead and once on the day, or
again for its new day if its session moves. A session that runs over several
days can close at an hour other than midnight; the list then gives that
time. One that closes by 9:00 in the morning, before that day's list could
reach anyone, is listed a day earlier each time.

_(2026-12-15)_ **On the last day, the Chief hears about it too.** With the
second list, the Chief gets one of the requests still undecided that close
that day, so somebody who can decide any request knows. The Chief is left
off for a request already sent to them, and for their own. _(2026-12-16)_ A
request made on its last day is included too: the people who decide it were
only just sent it and get no list, but the Chief is still told, at any hour, so a request made in its last hour is not missed. _(2026-12-20)_ The Chief is told five minutes after the request is filed. If you withdraw and ask again within those five minutes, the wait starts over, so the Chief hears about the request you leave in place, once; a request you withdraw within the five minutes is never mentioned. A request that closes in less than about seven minutes, too soon for the wait to finish in time, is told straight away.

_(2026-12-15)_ **The member is reminded when the request waits on them.** If
an officer asked you a question, or your session moved and you have not yet
confirmed you still need to be excused, you get the same friendly reminder
two days before the request closes and again on that day, in the app and by
email, from 8:00. It lists each request waiting on you and links to where you
answer it. Answer, confirm or withdraw before the time it gives: a request
still waiting then closes, and the session counts as missed.

### Finding the requests you decide _(2026-11-14)_

<!-- video: 8ev-finding-the-requests-you-decide-vertical.mp4 -->

> **Short:** [Find the Requests You Decide](https://www.youtube.com/shorts/jLr-pxvZeZs)

<!-- /video -->

**Who sees it:** anyone who decides session waiver requests: a holder of a
position chosen under **Who decides**, the Chief or President, the alternate,
or a training manager when the chain reaches them.

**Training → Waiver Requests** lists the requests waiting on you and, under
**Decided and closed**, the ones already settled: decided by you or by someone
else, withdrawn, voided or closed undecided _(corrected 2026-12-19)_. It
appears only for members who decide requests; at the top of every Training
page it carries the number waiting on you. The email about a new request links
to that request's own page, and the email about a series links to this list.
Training officers also reach the same list from **Training Administration →
Records → Waiver Requests**.

_(2026-11-23)_ **Waiting for a decision** and the decided list each load 50
requests at a time, with their own **Show more waiting requests** and **Show
more decided requests** buttons. Before, a page of decided requests could come
up short, and waiting requests past the 200th could not be reached at all.

### Approving a whole series at once _(2026-12-12)_

<!-- video: 8cg-excuse-whole-series-vertical.mp4 -->

> **Short:** [One Tap Excuses the Whole Series](https://www.youtube.com/shorts/BHq1I30h2U4)

<!-- /video -->

**Who can do this:** anyone who decides the member's requests.

When a member asks to be excused from several sessions of one series in one
go, **Waiting for a decision** shows those requests together under one line,
for example _"Sam Member · Company Drill series · 3 sessions"_, earliest
session first. Each request still opens its own page, where you can approve,
deny or ask about it on its own.

**Approve all** on that line approves the requests listed under it. You
confirm first. The list loads 50 waiting requests at a time, so a long series
can carry on past the bottom of the list. When it does, the line reads
_"… · 2 shown"_, with the note _"More sessions of this series are further down
the queue. Approve all covers only the sessions shown."_ and a **Show all
sessions** button _(2026-12-15)_, which loads the rest of the series under the
same line. Requests you have not loaded are not approved, and the member's
notice counts them as still waiting. Then:

- The requests are approved earliest first, each checked as approving it alone
  would be. A request that cannot be approved stays waiting, and the page says
  how many and why, for example _"1 request is still waiting, to be decided on
  its own: Approving this would exceed the department's cap: the member has
  already had 2 of 2 waivers approved in 2026."_ So a limit is used up in date
  order. A request that has closed undecided, or is waiting on the member to
  confirm a moved session, also stays as it is.
- Each request gets its own entry in its decision log, as if you had approved
  it on its own.
- The member gets **one** notice and **one** email for the batch, listing the
  approved dates, for example _"Your requests to be excused from 3 sessions of
  "Company Drill": November 20, November 27 and December 4, 2026 were
  approved."_ If any were left waiting, the notice adds how many. It opens
  **My Training**, where the member's requests are listed. The email uses your
  department's decision template.
- Holders of the **Copy decisions to** positions get one copy for the batch,
  without the member's reason or category.

There is no **Deny all**: a denial needs its own reason, so each one is denied
on its own page. Documents filed with a series are still stored with each
request.

The confirmation is titled **Approve all _n_ requests?**, with **Approve all**
and **Go back**. A toast then says how many were approved, for example "3
requests approved".

![The waiver queue groups Sam Member’s three Company Drill requests with an Approve all button](./images/02-212-waiver-series-approve-all.png)

![After approving a series, one Company Drill request remains pending because the member reached the waiver cap](./images/02-213-waiver-series-left-waiting.png)

![The waiver queue with a Company Drill series reading 2 shown, the note that more sessions are further down the queue and Approve all covers only the sessions shown, and the Show all sessions button](./images/02-242-waiver-series-show-all-sessions.png)

### Asking a member for more information _(2026-11-13)_

<!-- video: 8ep-asking-for-more-information-vertical.mp4 -->

> **Short:** [Ask Before You Decide a Waiver](https://www.youtube.com/shorts/PMF0QtBfJ6Y)

<!-- /video -->

**Who can do this:** anyone who decides a member's request to be excused.

Sometimes a request needs one more detail before you can decide it. On the
request's page (the **Waiver Requests** tab, then the request), use **Ask for
more information**, type your question and select **Ask the member**.

- The request stays **pending**. The queue shows it with a **Waiting on
  member** badge, and its page says it is waiting on the member's answer.
- The member is told by email and in the app that you asked, with a link to
  My Training. **The email and the notice never contain your question**: it
  may concern something medical, so it is shown only on the request, to the
  member and the people who decide it.
- The member answers under **My Waiver Requests** on **My Training** (the
  section opens itself while a question is waiting). Everyone who decides the
  request is then told, again without the answer itself, and the request is
  back in their queue.
- _(2026-11-21)_ If the Chief or the President asked the question, the answer
  is sent to them too, even though they decide outside the chosen positions,
  as long as they may still decide it.
- You may ask again after each answer, one question at a time. Every question
  and answer stays on the request's page under **Questions and answers**, and
  on the member's list.
- You do not have to wait for the answer: approving or denying closes the
  open question. So does the member withdrawing the request, or the session
  being cancelled.

### When a session you asked about is moved _(2026-11-13)_

<!-- video: 8gb-when-a-session-moves-vertical.mp4 -->

> **Short:** [When a Session You Asked About Moves](https://www.youtube.com/shorts/EJSAAQSwx8Y)

<!-- /video -->

If a training session moves to a new start (its date or start time is edited,
its series is edited from that session on, or it is postponed) a request to be
excused from it that is **pending** or **approved** comes back to you. You get a
notice in the app and by email, and **My Training** shows **This session moved
to _new date_. Do you still need to be excused?**

- **Confirm** if you still cannot make it. The request goes back to the
  officers and is decided again; an approval for the old date does not carry
  over.
- **Withdraw** if you can make the new date.
- If you do neither, the request closes on its own seven days after the new
  date, and the session counts as missed. _(2026-11-21)_ You always get at
  least seven days from the notice: when an officer corrects the start of a
  session held weeks ago, the request no longer closes within the hour.

**When an approval stands** _(2026-11-23)_. An **approved** request is not
reopened when the move does not change your reason for missing the session:

- **a correction to a session already held**: the start is changed after the
  session had started, for example an officer fixing the recorded time
  afterwards; or
- **a move on the same day**: the new start falls on the same date, in your
  department's timezone, as the old one.

The approval stays, nobody is told, and the request just takes the session's
new title, start and date. A **pending** request still comes back to you on
any move. _(2026-11-30)_ The same two cases keep a denial. **Postpone** never
keeps a decision, even on the same day or for a session already started: the
session did not happen, so an approved request always comes back to you.

**When a denied request's session moves** _(2026-11-30, replacing "a denied
request is not reopened")_. Any other move closes a **denied** request as
**Voided**: the denial was for the old date. You are told in the app and by
email: _"Your request to be excused was denied for the old date, so it is
closed. If you cannot attend on the new date, you may ask again."_

Officers cannot approve or deny the request until you confirm; their page says
it is waiting for you. Confirm
is refused if you have already checked in to the session: withdraw it instead.
_(2026-11-23)_ Confirm is also refused for the same reasons a new request would
be: if you have since been made exempt from training requirements, or the
session no longer counts toward an attendance requirement that applies to you.
See [Moving an event that members asked to be excused from](./04-events-meetings.md#moving-an-event-that-members-asked-to-be-excused-from-2026-11-13)
for the officers' side.

**When the session is cancelled** _(2026-11-16)_. Cancelling or deleting the
session closes every request still pending for it; there is nothing left to be
excused from. The member is told in the app and, from 2026-11-16, by email.
_(2026-11-23)_ An **approved** request is closed the same way and **given
back**: it no longer counts toward the member's limit of waivers, and the
member's notice says so ("It had been approved; since nothing is held, it no
longer counts toward your limit of waivers."). Before, an approval for a
session that never happened used up one of the member's waivers for the year.
_(2026-11-30, replacing "a denied request is kept")_ A **denied** request is
closed as **Voided** too ("It had been denied; since nothing is held, the
denial no longer applies."), and the Chief can no longer override it: the
request's page stops offering **Chief override**, and an override sent anyway
is refused with _"This session was cancelled or deleted, so there is nothing
to excuse and the denial cannot be overridden."_

![A denied waiver now marked Voided, with a history note explaining that the drill was cancelled and no Chief override form](./images/02-189-denied-request-voided-cancelled.png)

_(2026-11-21)_ Undoing a historical
import that created the session closes its requests the same way, and now
emails the member too.

**Who moved or cancelled it** _(2026-12-02)_. The request's **History** names
the officer whose move, postponement, cancellation or deletion reopened or
closed it, for example _"Session rescheduled by Morgan Lee"_ or _"Voided by Morgan
Lee"_, and so does the department's audit log. Before, these entries named
nobody, and only the event's own audit entry said who acted. A change the
system makes on its own, rather than an officer, still names nobody. Two
entries written in the same second, such as a Chief's override followed at
once by a move, now stay in the order they happened; entries from before
this version can still show such a pair in the wrong order.

**Emails a member cannot switch off** _(2026-11-21)_. Three of these notices
change how the member's attendance is graded, so they are sent under the
required **Changes to your training record** email kind, like the decision
itself: the request closing undecided (the session now counts as missed), a
moved session waiting on the member to confirm, and an officer's question
waiting on an answer. A member who turned off **Training and certification
reminders** still receives them. A cancelled session's notice stays optional:
nothing is graded.

**An officer who no longer decides** _(2026-11-21)_. Someone who decided a
request and has since left the deciding position can still open it and see
its status, the outcome, who decided and when, and their own note, but no
longer the member's reason, documents or anyone else's notes.

### Requests from the Chief or the President _(2026-11-13)_

<!-- video: 8et-requests-from-the-chief-vertical.mp4 -->

> **Short:** [When the President Asks to Be Excused](https://www.youtube.com/shorts/yrHIzAR3GN0)

<!-- /video -->

**Who can set this up:** training officers with `training.manage`.

The Chief and the President can decide any member's request to be excused
from a training session, alongside the positions your department chose. Their
own requests work differently:

- The **Chief's** request goes to the **President**, and the **President's**
  goes to the **Chief**. The positions chosen under **Who decides** do not
  decide either one.
- If that other office is empty, the request goes to the member you name as
  the **alternate**.
- The **Chief** can also approve their own request to be excused from a
  training session _(2026-12-26)_. Once it is filed, the session page links to
  it: open the request and select **Excuse myself**. The history shows that the
  Chief approved it. If the President has already denied it, that decision
  stands.
- The **President** cannot approve their own training request. If your
  department has no Chief and no alternate is named, or the named member is no
  longer a current member, the President cannot file one. The session page
  tells them why: "No one can decide this request: your department has no Chief
  and no alternate is named in the waiver settings. Ask an officer to name
  one."
- A member who holds both offices is decided by anyone else who holds either
  one, and goes to the alternate only when nobody else does.
- Nobody else decides their own request. Naming the President as the alternate
  does not help them: the session page says the alternate named is the member
  themselves, and to name someone else _(2026-12-19)_.

To name the alternate:

1. Open **Training Administration > Settings & Data > Session Waivers**.
2. Under **The Chief's and President's own requests**, choose a member in
   **Who decides the Chief's or President's own request when the other office
   is vacant**. Choose **No one named** to clear it.
3. Select **Save**.

Only current members (active or probationary) can be named. If the member you
named later leaves, the settings show a warning: nobody stands in for an empty
office until you choose someone else. Saving without a new choice clears the
alternate.

The Chief alone can still approve a request that was denied. The President
cannot.

### Creating a Waiver

1. Select the **Create Waiver** tab.
2. Choose the member and the leave type: **Leave of Absence**, **Medical**,
   **Military**, **Personal**, **Administrative**, **New Member** or
   **Other**.

   _(2026-11-23)_ If you choose yourself, a note appears under the member
   list at once: _"You cannot excuse your own requirements. Ask another
   officer to record your waiver, or submit a leave request for someone else
   to decide."_ The link opens **Leave Requests**, and **Create Waiver** stays
   greyed out until you choose someone else. Before, you only learned this
   from the refusal after filling in the whole form. For the same reason the
   waiver list offers no **Edit** on your own leave.

3. Set the date range, or tick **Permanent (no end date)** for a waiver that
   never ends. Permanent waivers show a purple **Permanent** badge.
4. Under **Applies To**, tick one or both:
   - **Training Requirements**: adjusts the member's training requirements.
   - **Meeting Attendance & Shift Requirements**: creates a leave of absence.
     It covers both meetings and shifts; they cannot be separated.

   | You tick                                     | What is created                                                  |
   | -------------------------------------------- | ---------------------------------------------------------------- |
   | Both                                         | A leave of absence and a linked training waiver                  |
   | Training Requirements only                   | A training waiver only; meetings and scheduling are not affected |
   | Meeting Attendance & Shift Requirements only | A leave of absence that does not waive training                  |

5. Select **Create Waiver**.

A training waiver limited to some requirements says which under its coverage in
the list, for example _"Only: CPR Certification"_ _(2026-12-23)_.

_(2026-11-30)_ Editing a waiver so its end date falls before its start date
is refused with _"The end date cannot be before the start date"_, as creating
one already was. Before, the edit was saved, and the waiver excused nothing while it was
still listed.

**Never your own waiver** _(2026-11-22)_. Nobody can create a waiver for
themselves, whatever they tick under **Applies To**. Choosing yourself with
**Training Requirements** only is refused with _"You cannot grant or change
your own training waiver. Ask another training officer, or submit a leave
request."_ A waiver that includes **Meeting Attendance & Shift Requirements**
is a leave of absence, which was already refused for yourself (see
[Leave of Absence](./01-membership.md#leave-of-absence)). A waiver you already
hold cannot be extended, widened to more requirements or turned back on by
you either. You can still **Deactivate** your own waiver, because ending it
excuses nothing.

> **A one-officer department.** If the Chief is the only person who can manage
> training, the Chief can no longer excuse their own training this way. Give
> the training-management permission to another officer, or have the Chief
> submit a leave request on **Leave Requests**.

**The member is told** _(2026-11-30)_. Granting, changing or ending a
member's training waiver sends them a notification titled **Training waiver
granted**, **changed** or **ended**, and an email headed **Training Waiver**
with a **View My Training** button. Both name the officer, the dates and the
requirements covered ("all of your training requirements" when none were
picked). Neither gives the reason or the waiver's type. The email is a
**Changes to your training record** email, which members cannot turn off.
Saving a waiver without changing its dates, requirements or whether it is
active sends nothing, and neither does deactivating one that was already
inactive. An officer's own waiver sends them nothing.

**A leave's waiver follows its leave** _(2026-11-30)_. The training waiver a
leave of absence creates (**Auto (LOA)**) cannot be changed or deactivated on
its own. Change or end the leave instead. An attempt through the API is
refused with _"This waiver follows a leave of absence. Change or end the
leave instead."_ Before, such an edit was saved but changed nothing, because
the leave itself still excused the member.

**Without the training permission** _(2026-11-30)_. The Waivers page needs
the members-management permission, but listing training waivers needs
**Manage training**. An officer without it now sees _"Training waivers are
not listed: viewing them needs the Manage training permission. Leaves of
absence are shown."_ instead of an empty list. If the list fails to load for
any other reason, the page says _"Training waivers could not be loaded.
Refresh the page to try again."_ When the department does not run the
Training module, an officer who holds **Manage training** sees neither note;
one without it still sees the first.

**Excused for the whole period** _(2026-11-30, changed 2026-12-01)_. When
waivers and leave excuse every month of a requirement's period, or every
session of a session-attendance requirement that was held, the member owes
nothing for it. The requirement reads **Excused** and counts as met in their
percentage and standing, but no screen shows it as met: no green tick, no
**Complete**. My Training's card says _"Excused for the whole period"_ and
**Excused**, with no progress bar. The Compliance Matrix cell says _"Excused
for the whole period"_ in a neutral colour, with its own **Excused** entry in
the legend. The printed matrix marks it **Exc**, and the Compliance Report
CSV and PDF print **Excused** _(2026-12-02; they printed **Met** before)_. Before, a member excused for
the whole period still owed a twelfth of an annual target and showed as short,
and a member excused from every session read **Complete**. A requirement with
even part of one month left, or one session still charged, is graded on what
is left. A session requirement with no session held yet still reads **No
sessions held yet** and is not graded.

![A My Training hours requirement reads Excused for the whole period, with a grey clock, an Excused footer, and no progress bar.](./images/02-191-requirement-card-excused.png)

![The Compliance Matrix shows Excused for the whole period, with Excused and No sessions yet in the legend](./images/02-192-compliance-matrix-excused.png)

**Reading waiver reasons is logged** _(2026-11-30)_. Listing training waivers
(on the Waivers page or the **Training Waivers** tab), and opening the training
or meeting waiver requests you decide (the list or one request), writes an entry to the audit log when it shows another member's
reason or notes. The entry names the records read, never their text. Reading
your own request is not logged. Leave reads were already logged this way.

### Training Waivers Tab (Officer View)

Training officers also have a **Training Waivers** tab under **Training Administration →
Overview**. It shows:

- summary cards (Active / Future / Expired / Total);
- a table you can filter, with status badges;
- where each waiver came from: **Auto (LOA)** for waivers created from a leave,
  **Manual** for waivers created on their own;
- links to the full Waivers page.

### The Waiver Report _(2026-12-15)_

<!-- video: 8ci-waiver-report-vertical.mp4 -->

> **Short:** [Every Waiver Request in One Report](https://www.youtube.com/shorts/6DKLLF8wSGI)

<!-- /video -->

**Who can do this:** training officers (`training.manage`).

**Training Administration → Records → Waiver Report** lists every waiver request in the
department, latest session first: the member, the session and its date, the
status, when it was asked, and who decided it and when. Filter it by session
dates and status, and **Export CSV** downloads the same rows, with times on the
department's clock.
**Export CSV** is greyed out while no request matches the filters, or while
the end date is before the start date.

The member's reason and category are not in the report or the file, because
either can be medical. Open the request from **Waiver Requests** to read them.
Each page of the report you view, and each export, is recorded in the audit
log.

![Training Administration, Records, Waiver Report: the session date and Status filters, Export CSV, and rows listing members, sessions, statuses and who decided each](./images/02-241-waiver-report.png)

### Copying Waiver Request Decisions to Positions _(2026-11-13)_

<!-- video: 8ex-copying-decisions-to-positions-vertical.mp4 -->

> **Short:** [Copy Waiver Decisions to Your Captains](https://www.youtube.com/shorts/kMttsIsCe4s)

<!-- /video -->

**Who can do this:** training officers (`training.manage`).

A department can have other officers told how each waiver request ends without
letting them decide it. Open **Training Administration > Settings & Data > Session
Waivers** and, under **Copy decisions to**, tick the positions to inform (for
example the Captains), then select **Save**. The positions here are separate
from **Who decides**: ticking a position here does not let its holders approve
or deny anything.

When a request is approved, not approved, or approved by the Chief on review,
everyone holding a ticked position gets a notification in the app saying who
asked, for which session and date, and the outcome. Each person gets one
notice, however many ticked positions they hold. The member who asked and the
officer who decided are not copied, and neither is anyone whose account is no
longer current.

- **What the copy leaves out.** The member's reason, the category they chose
  and the decider's note are never in it. Copied officers cannot open the
  request; the notice links to the session's event page, or to nothing if the
  event has since been deleted.
- **What is not copied.** A request the member withdrew, or a pending or
  denied one voided because the session was cancelled or deleted, is not a
  decision, so nobody is copied.
- **An approval that is undone is copied** _(2026-11-30, replacing the
  2026-11-23 rule)_. When a cancelled or deleted session withdraws an approved
  request, or a move reopens one, the ticked positions' holders get a notice
  in the app: _"Sam Member's approved request to be excused from "Hose Drill"
  on November 20, 2026 no longer stands: the training session was
  cancelled."_ or _"… was reopened: the training session moved to …, so it
  will be decided again."_ No email, and nobody decided it, so the officer who
  approved hears too if they hold a ticked position. The member is not
  copied: they get their own notice.
- **Email** _(corrected 2026-12-19)_. The copy is a notice in the app only. To
  email the decision to the same people, add their positions to the **CC
  positions** of the **Training Waiver Decided** email template in
  Communications.
- **How it is labelled** _(2026-12-19)_. Waiver notices, the copy included,
  are labelled **Event** in the notifications list, as attendance requests
  are. Before, a copy read "Attendance Waiver Cc".
- **A position that was deleted** after being ticked is listed as "no longer
  exists" and is removed the next time you save.

Business-meeting requests carry the same setting in their own policy, set
under **Events Administration → Settings → Attendance → Meeting waivers**; an
emailed copy comes from the **Meeting Waiver Decided** template's CC positions.

---

## Compliance Summary

The **Training** tab of each member's profile has a **compliance summary card** showing their
training status at a glance. Its colour is the member's standing on the
**Compliance Matrix**, so the two always agree _(2026-11-20)_. The thresholds
are those of the member's compliance profile when it sets its own, otherwise
the department's compliance settings (100% compliant and 75% at risk when
nothing is configured):

| Indicator                | Meaning                                                                   |
| ------------------------ | ------------------------------------------------------------------------- |
| **Green (Compliant)**    | Compliant on the matrix: meets the compliant threshold                    |
| **Yellow (At Risk)**     | At risk on the matrix: below the compliant threshold, at or above at-risk |
| **Red (Non-Compliant)**  | Non-compliant on the matrix: below the at-risk threshold                  |
| **Not Applicable**       | No requirement grades the member                                          |
| **Exempt**               | The member is marked exempt from compliance tracking                      |
| **Not a Current Member** | _(2026-11-23)_ The person has left the department                         |

The same colour shows on **My Crew** and on the member's printed training
record.

**Former members are graded through their last day of service**
_(2026-12-15)_. For anyone whose account is not current (any account status
other than active or probationary, including **Suspended**) or whose account was deleted, the card reads **Not a Current
Member** in grey, and above the figures: _"This person is not a current member
of the department. Their requirements are graded as of_ (date)_, their last
day of service."_ The requirements met and the rest of the card are the
member's standing on that day; nothing they did after it counts. The last day
is the end of their last service period, or the day their status changed when
there is none. A member who returns finds the figures they left with. This
comes before **Exempt**. On the member's **Training History** page, the
officer's **Requirements** section lists the requirements as of that day and
says so: _"Not a Current Member: this person has left the department. Their
requirements are shown as of_ (date)_, their last day of service."_ The live
Compliance Matrix and the dashboard still list current members only. Between
2026-11-23 and 2026-12-15 the card graded a former member on nothing.

**Exempt members are graded too** _(2026-12-15)_. A member marked exempt from
compliance shows their real progress (requirements met, hours) with the grey
**Exempt** label, and the note _"This member is exempt from compliance
requirements, so this progress is not held against them or counted in the
department's figures."_ Before, the card showed the note in place of any
figures. The figures are there the day the exemption ends.

![A former member's profile: the Compliance Summary card badged Not a Current Member, saying their requirements are graded as of their last day of service, above their requirements met, hours and certification figures](./images/02-252-profile-card-former-member-graded.png)

The expiring-certificate figure is shown for information and does not set the
colour. An expired certificate lowers the standing when a requirement grades
it, because that requirement then reads **Expired**. A certificate that a
renewal has replaced, or that no requirement grades, does not. A
certificate's expiry is checked against today's date even when the
department leaves the current month out of compliance _(2026-12-14)_, so one
that lapsed this month lowers the standing straight away. Before, it counted
as met until the month ended while the figure already showed it as expired.

The card also shows:

- requirements met / total;
- training hours completed this year;
- the number of active certifications;
- certifications expiring soon.

For the full details of how compliance is worked out, see
[Training Compliance Calculations](../../docs/training-compliance-calculations.md).

---

## Shift Completion Reports

<!-- video: 16-reports-00-completion.mp4 -->
<!-- /video -->

**Who can do this:** training officers see and manage all reports. A shift's
assigned Shift Officer can file reports for that shift. Every member can read
reports about themselves.

Shift reports are filed and managed on the **Shift Reports** tab of Shift
Scheduling. **Training Administration → Records → Shift Reports** has three tabs:

- **New Report**: a card with **Go to Shift Reports**, which opens the form in
  Shift Scheduling. Without the Scheduling module, the card offers **Log Shift
  Report** instead (see [Manual Shift Report Entry](#manual-shift-report-entry)).
- **Filed**: reports you filed.
- **My Reports**: reports about you, with your totals above them.

Shift officers file shift completion reports after each shift. A report
records:

- the **trainee** and the shift;
- **hours on shift**, filled in from the member's attendance unless the officer
  changes them;
- **calls responded**, filled in for each member, from the call log, or from
  the call count at close-out for departments that record a count;
- **call types**, taken from the calls on the shift;
- a **performance rating** (1–5; your department sets its label and style);
- **areas of strength** and **areas for improvement**;
- an **officer narrative**: a free-form assessment;
- **skills observed**: only when your department records skills on shift
  reports (see the note below). Each skill can be scored 1 to 5: 1 =
  Unsatisfactory, 2 = Developing, 3 = Competent, 4 = Proficient, 5 = Exemplary,
  or your department's own names for the scale. Scores
  feed the member's sign-offs and competency history;
- **tasks performed**, each with a description and comment.

The strengths, improvement areas, narrative and reviewer notes are stored
encrypted.

> **Important: skills on shift reports.** Your department runs one
> practical-skills system (see
> [A department runs one practical-skills system](#a-department-runs-one-practical-skills-system)).
> Under **Skills Testing**, the default, the shift report form shows **no
> skills list**, and skills on a report record nothing. The skills list, its
> scores and the sign-offs they create exist only when the department has
> chosen **Shift report sign-offs**.

Reports **update training program progress automatically** for enrolled
members. When a report is filed (or a draft is completed), The Logbook credits
hours, shift count and call count toward matching requirements.

A calls requirement can name **Call types that count**. It then counts only
calls of those types. Calls are matched by **type, not spelling**: a report's
calls match whether they were recorded under the type's short code, its name,
or the same words typed long ago. A requirement naming "Motor Vehicle Accident"
counts every MVA the trainee is credited with. Calls saved on a report
without any type count toward a plain calls requirement, but not toward one
that names types.

The screens do not show which requirements a report advanced. Check the
member's program progress to see the credit arrive.

![Filed shift reports listing trainee, date, hours, calls and rating](./images/02-31-shift-reports-filed.png)

### One call-type list

A department has **one** list of call types, edited in **Scheduling → Settings
→ General → Call types**. There you can add a specialized type, rename one,
turn off one that does not apply (it stops being offered, but history keeps
it), or delete one that has never been used. Everything else uses that list:

- the call count at close-out (for departments that record a count);
- the call log's **Incident type** (for departments that log each call);
- the shift report's **Call Types** chips, including manual reports;
- a calls requirement's **Call types that count**.

Requirements match by type, so it does not matter where a report's calls came
from. Pick, say, **Motor Vehicle Accident** on a pipeline requirement for 5
calls, and every MVA a trainee is credited with on a shift report counts toward
it.

You cannot delete a type that a training requirement counts. Turn it off
instead, or take it off the requirement first.

### Closing Out the Shift First

Before filing reports, an officer **closes out the shift** with **Close out
shift** on the shift's detail panel. Closing out fixes the shift's hours and
calls, credits each member's calls, locks the shift, and **creates a draft
shift report for each trainee** on it. The officer is notified how many drafts
were made. After close-out, a green badge reads **Shift finalized on** and the
date.

For the full steps (the checklist, the end-of-shift equipment-check rule,
reopening a shift and the three-step wizard some departments use), see
[Closing Out a Shift](./03-scheduling.md#closing-out-a-shift) in the
scheduling guide.

**Driver and officer trainees on a training shift** _(2026-12-10)_. A member
in a driver or officer program can ride a **Driving Candidate** or **Officer
Candidate** seat beside the qualified member, who should be a
designated **Driver Trainer** or **Officer Trainer**. Only a member with an
active enrollment in a program for that seat may take it, and the trainee's
own program is recorded on the seat, so the draft made at close-out is filed
against it. Once the trainer is seated, an officer is offered **Make … the
evaluator for …'s report** when that trainer could finish the report. The
trainee counts toward the crew only when they use a crew seat they are cleared
for. See
[Training shifts](./03-scheduling.md#training-shifts-a-training-seat-for-the-driver-or-officer)
in the scheduling guide; give trainers their qualification on the member's
profile.

![The pre-finalization checklist with attendance hours, call count, pass-down notes and the Finalize Shift button](./images/02-39-finalize-checklist.png)

![A finalized shift showing the green finalized badge with its date and the pass-down note](./images/02-43-finalized-badge.png)

### Auto-Population from Shift Data

The form starts from the shift. You pick the shift, and the form fills itself
in from what the shift already knows.

1. Go to **Shift Scheduling → Shift Reports → New report**. Pick a shift from
   the last two weeks. Each row names the apparatus, the date, and how many
   members and calls it had.
2. **Hours on Shift** is filled in from the shift, for anyone with no recorded
   attendance, and **the crew comes with it**. Each member is tagged with the position they rode and, if they are in
   a pipeline, the pipeline they are a trainee on.
3. Each crew member's row has their own **Hours**, from their attendance, and
   their own **Calls** figure, marked _from
   close-out_ or _from call log_. That number is saved unless you change it.
   Change it for anyone whose number is wrong; only that member's report takes
   your figure. A changed count is saved without call types, because nothing
   records which calls were added or dropped. Before close-out, a member the
   close-out never adjusted is credited the apparatus's full count, the same
   default closing out uses.
4. Everything can be edited before you file. The tick box beside each member
   decides who gets a report. **Evaluate** opens the rating and narrative
   fields for a trainee.

There is no "(auto)" badge: the filled-in values are ordinary fields. The
Logbook does record which values were carried over and which the officer typed.

**Hours are the shift's length, not the crew's total.** A three-person,
12-hour shift credits each rider 12 hours, not the crew's 36.

> **Reports filed by the officer on the rig.** The setting **Scheduling →
> Settings → Shift Reports → Filing & Validation → Reports are filed by the
> officer on the rig** limits a shift's reports to its assigned **Shift
> Officer**:
>
> - the form lists only shifts you were officer on;
> - anyone else is refused, with the reason (a whole batch is refused, not
>   skipped member by member);
> - drafts made at close-out are assigned to the Shift Officer, not to whoever
>   closed out the shift;
> - a shift with no Shift Officer cannot have reports until one is set.
>
> It is off unless turned on. Reports not linked to a shift are not affected.

> **Only the Shift Officer sees File Shift Report.** The button on a finished
> shift's detail panel appears only for that shift's assigned Shift Officer.
> Scheduling managers file from **Shift Reports → New report** instead. The
> Shift Officer can file their own shift's reports and finish the drafts
> assigned to them **without** being a training officer, so an acting officer
> is not stuck. A **Drafts** switch appears beside "Shift reports about you"
> when they have drafts to finish. This only covers their own shift, no other
> shift, and none of the review, analytics or list screens.

> **You are never on your own crew list.** A report is an officer's account of
> someone else's shift. One about yourself would credit your own hours, calls
> and ratings with nobody else checking. So the form leaves you off the crew, a
> report whose trainee is its author is refused (a batch skips that member and
> files the rest), and close-out does not draft one for a trainee who closed
> out that shift themselves and has no evaluator named on their training seat.

![A shift completion report: the hours and calls carried over from the shift, its crew listed with a shift evaluation status line under each EMT intern, and the buttons that file the batch](./images/02-102-shift-report-crew-form.png)

### The crew comes from the shift

The form has no trainee dropdown. Picking the shift loads **its crew**: the
members who were on it, each with their position. You tick the ones a report
is for.

A report **not** tied to a shift is filed with
[Manual Shift Report Entry](#manual-shift-report-entry), which searches the
whole member list because there is no shift to take a crew from.

### Draft Reports and Review Workflow

A shift report moves through these stages:

1. **Draft**: created at close-out, or saved by an officer. The officer fills
   in the evaluation (rating, narrative, skills, tasks).
2. **Pending Review**: sent to a training officer for review, when your
   department requires review.
3. **Approved**: final, and visible to the trainee (subject to the visibility
   settings below).
4. **Flagged**: marked by a reviewer for correction or concern.

**For officers:**

- Open the **Drafts** view to see drafts waiting to be finished. **Submit All
  Drafts** files the whole batch, **your own** drafts only.
- Open a draft (the arrow on its right expands it in place) and select
  **Complete Draft** to fill in the evaluation.
- Submitting moves the draft to approved, or to pending review.
- A draft credits no program progress. Progress is credited when it is
  submitted.
- **Status moves only through review** _(2026-10-24)_. Submitting a draft is
  the only way its filing officer changes its status. **Require report review
  before trainee visibility** decides whether it goes to pending review
  or straight to approved. A filing officer cannot approve their own report,
  clear a reviewer's flag, or send an approved report round again. Content
  edits still work as before.
- **A report signs its skills off once.** Approving the same report again does
  not add another sign-off or move the trainee up another competency level.
  Competency moves only with a new sign-off from a new report.
- **Editing an approved report corrects its credit** _(2026-11-04)_. With
  review off, an edit to an approved report that changes its hours, calls,
  call types, skills observed or program enrollment recalculates what the
  report credits the trainee: each requirement holds the report's latest
  figure once, however many times it is edited; a requirement the report no
  longer feeds loses the report's credit; and a sign-off for a skill no longer
  listed is removed. Two things do not go back: a requirement the report had
  already completed stays completed even if the new figure falls short, and a
  competency level is not lowered. With review on, the edited report goes
  back to review, and the corrected credit applies when it is approved again.
- If the officer who filed a draft has been permanently deleted, someone who
  can **Manage training records** can complete it. **Complete Draft** appears
  only on drafts you are allowed to complete.

**For reviewers:**

- Who reviews: anyone who can manage training, and, since 2026-10-31,
  members holding the **Reviewer role** chosen in Shift Report settings. A
  reviewer by role does not see or review reports about themselves.
- Open the **Review Queue** view. It appears only while **Require report
  review before trainee visibility** is on in Shift Report settings.
  **Flagged** appears whenever review is on. It also appears with review off
  while any report is still flagged, so a flag set earlier is never lost.
- Review reports and approve or flag them. The review window shows the whole
  report: hours, calls, rating, strengths, improvements, narrative, skills
  with scores, and tasks.
- **Review several at once:** tick reports (or tick select-all), then select
  **Approve Selected** or **Flag Selected**. Up to 100 reports at a time.
- The **Flagged** view lists reports flagged earlier, for follow-up. Select
  **Re-Review** to look again and approve.
- Optionally **hide fields**: clear sensitive content from chosen fields
  before the trainee sees the report.
- Add **reviewer notes**. Trainees never see them.

![Shift reports review queue with select-all ticked and the batch approve and flag controls showing](./images/02-30-shift-reports.png)

![A flagged shift report expanded to show the reviewer's note and the Re-Review action](./images/02-32-shift-reports-flagged.png)

**For trainees:**

- Open **About me** to see approved reports about you.
- Select **Acknowledge** to confirm you have read a report, with an optional
  comment.
- See your own totals: hours, calls, average rating and a monthly breakdown.

![A draft shift report expanded to its Complete Draft action, with Submit All Drafts above](./images/02-33-shift-reports-drafts.png)

![The shift report review modal with approve and flag actions, redaction checkboxes and reviewer notes](./images/02-36-shift-report-review-modal.png)

![A trainee's own shift reports with the personal statistics card above them](./images/02-35-shift-reports-my-reports.png)

![Shift reports about you, for a member with none yet: No shift reports yet, what a report will hold, and no view toggle](./images/02-119-no-shift-reports-member.png)

### Save as Draft

Officers can save an unfinished report as a draft:

1. Start filling in the report form. The two buttons sit together at the
   bottom: **Save as Draft** (outlined) and **Submit Report** (filled). With
   more than one crew member ticked, it counts them: **Submit Reports (3)**.
2. Select **Save as Draft**. A draft can be saved with fields missing; the
   required fields are checked when you submit. No program progress is
   credited yet.
3. Find it later in the **Drafts** view of the Shift Reports tab.
4. Open the draft to finish and file it, or use **Submit All Drafts**.
5. On submission, the report is approved or sent for review, and program
   progress is credited.

![The Drafts view: each draft with its shift date, trainee, hours and calls, and the control that opens it to finish](./images/02-103-shift-report-drafts.png)

Drafts are also **made for you**: closing out a shift creates one per trainee
on it. That is why the view can have rows before you have saved anything.

### Officer Analytics Dashboard

The analytics sit at the top of the **Written by me** view and cover only the
reports you filed. Officers who may see department-wide figures also get a
**Department** view beside it, which sums every officer's reports. The cards
are:

- **Summary cards**: total reports, total hours, total calls, average rating;
- **Per-trainee table**: each trainee's report count, hours, calls and
  average rating;
- **Status counts**: how many reports are draft, pending review, approved and
  flagged;
- **Monthly trend**: reports, hours and calls per month.

![Your reporting summary: reports written, shift hours covered and calls covered, the crew summary table and reports written per month](./images/02-34-shift-report-analytics.png)

### Trainee Statistics Dashboard

Trainees see a personal totals card at the top of **About me**:

- **total reports** received;
- **total hours** across all reports;
- **total calls** responded to;
- **average rating** across rated reports;
- a **monthly breakdown**: a small bar per month, under the four totals. It
  appears only once the trainee has reports in **more than one** month.

![A trainee's shift progress card with reports, hours, calls and average rating](./images/02-37-trainee-stats-card.png)

### Visibility Configuration

Training officers control what trainees see under **Training Administration →
Settings & Data → Member Visibility** _(moved from the My Training page on
2026-12-30)_. An officer who may change these settings but cannot open Training
Administration finds the same page as **Training Visibility** in the
Administration menu. The panel is laid out as one card per group. While any
change is unsaved, a bar at the bottom of the window shows "N unsaved changes"
and **Save N Changes**. The count is of real changes: put a setting back to
its saved value and it stops counting, and once nothing differs the bar goes
away _(2026-12-13; before, it counted every setting touched, and saving
rewrote the unchanged ones)_. _(2026-11-27)_ If the save is refused, a message now
says why (or _"Could not save the visibility settings."_) and your changes
stay in the panel; before, the button returned with nothing said.

The shift-report settings control:

| What it controls      | Effect                                                                            |
| --------------------- | --------------------------------------------------------------------------------- |
| Performance rating    | Whether rating stars appear on reports the trainee sees                           |
| Officer narrative     | Whether the officer's free-form assessment is visible to the trainee              |
| Areas of strength     | Whether strengths are visible to the trainee                                      |
| Areas for improvement | Whether improvement areas are visible to the trainee                              |
| Skills observed       | Whether skills observations appear                                                |
| Shift statistics      | Whether the trainee totals card appears                                           |
| Shift reports         | Whether the shift reports section appears at all                                  |
| Review required       | Whether reports need a reviewer's approval before the trainee sees them           |
| Rating label          | A custom name for the rating, such as "Performance" or "Readiness"                |
| Rating style          | Star icons, or labelled buttons                                                   |
| Rating level labels   | Your own words for each level, such as 1 = "Needs Improvement", 5 = "Exceptional" |

If labelled buttons are chosen but no labels are entered, the levels show as
numbers 1–5.

The review, rating label and rating style settings can also be changed under
**Scheduling > Settings > Shift Reports**. Both places change the same
setting.

### Report Form Section Toggles

Separately from what trainees see, officers choose which **optional sections
appear on the report form** itself. These are tick boxes under **Scheduling >
Settings > Shift Reports > Form Sections**. All seven start ticked:

- performance rating;
- areas of strength;
- areas for improvement;
- officer narrative;
- skills observed;
- tasks performed;
- call types.

![The shift report form's optional sections, each with its own toggle](./images/02-76-report-form-sections.png)

An unticked section is removed from the form completely; officers cannot enter
anything for it. With every section unticked, only the core fields remain
(trainee, shift date, hours, calls), and the form can still be submitted. The
trainee visibility settings above are separate. They control what trainees see
after a report is filed.

The **skills observed** section appears only under **Shift report sign-offs**,
whatever this tick box says.

### Per-Apparatus-Type Skills and Tasks

**Applies only under Shift report sign-offs.** The report form can fill in
skills and tasks for the type of apparatus on the shift. On an engine, for
example, it might offer "Pump operations", "Hose deployment" and "Hydrant
connection".

1. Open **Scheduling > Settings > Shift Reports** and then **Apparatus
   Skills**.
2. Pick an apparatus type from the row of chips across the top. Each shows how
   many skills it already has (Ambulance, Boat, Brush, Chief, Engine, Hazmat,
   Ladder, Rescue, Tanker).
3. Skills and tasks appear as chips below. The pencil renames one, the ×
   removes it, and the box underneath adds another.
4. Select **Save Apparatus Skills & Tasks**.
5. When an officer files a report for a shift with that apparatus type, the
   form fills in those skills and tasks.

![Per-apparatus-type skills and tasks, with one type expanded](./images/02-77-apparatus-skills.png)

If the apparatus type has no list, the form uses the department-wide default
lists (**Observable Skills** under **Feedback Defaults**). If neither exists,
the skills and tasks sections are empty but still shown, unless turned off in
Form Sections.

Under **Skills Testing**, both lists can still be edited, but they do nothing.
Each carries a note saying so, with a link to the Practical Skills setting. The
lists are kept and apply again if the department switches to sign-offs.

Each apparatus skill shows green when its name matches a skill under **Skill
Evaluations** (ignoring capitals), and amber when it does not. An amber skill is
still recorded on reports but does not count toward competency.

### Skill Evaluations

**Who can do this:** training officers add, edit, deactivate and delete
skills. Anyone with **Manage training records** or **Configure training module
settings** can view them. This area appears only under **Shift report
sign-offs**.

A skill score on a shift report counts toward a trainee's competency history
and program progress only when the skill is defined here. Open **Training Administration
→ Evaluations → Skill Evaluations** and select **Add skill**:

| Field                           | What it does                                                                                                         |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| **Name**                        | How a shift report's skill is matched to this one. Capitals are ignored: "Pump Operations" matches "pump operations" |
| **Category**                    | Optional grouping (Driver, EMS, Firefighting…)                                                                       |
| **Description**                 | Optional                                                                                                             |
| **Criteria**                    | Optional, one per line. What the evaluator looks for                                                                 |
| **What counts as passing**      | Optional free text                                                                                                   |
| **Who can sign this skill off** | Whoever files the shift report (the default), members holding chosen positions, or named members                     |

Each skill card shows who can sign it off, how many criteria it has, and how
many sign-offs have been recorded.

If the list cannot be loaded, the page shows the error with **Try again**
instead of _"No skills defined yet"_ _(2026-12-01)_, so nobody re-creates
skills the department already has.

**Who can sign this skill off is enforced** _(2026-12-22)_. When a shift report
is filed by someone the skill does not name, the sign-off waits under **Skill
sign-offs waiting for an evaluator**, here and at the top of **Shift Reports**,
and counts for nothing until a named evaluator selects **Sign off** or **Not
met**. A skill left on **Whoever files the shift report (default)** is signed
off when the report is approved.

> **Renaming a skill unlinks it.** The match is by name. Renaming "Pump
> Operations" turns every apparatus skill still spelled the old way amber until
> you rename it too. The editor warns you when you change a name.

> **Two active skills cannot share a name.** A shift report's skill would match
> both, so the second is refused. Deactivating a skill frees its name.

> **Deactivate rather than delete.** A skill with sign-offs, competency history
> or instructor qualifications cannot be deleted, because that would erase the
> history. **Deactivate** stops new shift-report scores from creating sign-offs
> and keeps everything already recorded. **Reactivate** brings it back.
> **Delete** is offered only for a skill nothing has used.

> **Program requirements.** A _Skills Evaluation_ requirement moves forward by
> one for each matching skill signed off on a shift report. A requirement that
> names specific skills counts only those.

### Edge Cases

| What happened                                                   | What it means / what to do                                                                                                |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| You file a second report for the same trainee on the same shift | Refused, with a message. Each trainee gets one report per shift.                                                          |
| End-of-shift equipment checks are outstanding                   | They block close-out only if your department requires them. Start-of-shift checks never block it.                         |
| You try to edit or delete a closed-out shift                    | Not allowed. A shift with reports also cannot be deleted.                                                                 |
| A reviewer hides fields on a report                             | The hidden values are erased before the trainee sees the report. They cannot be recovered.                                |
| The trainee is not in the shift's attendance                    | Hours and calls start at zero. Enter the hours by hand. The same happens when a member was assigned but never checked in. |
| The shift has no calls logged                                   | Calls start at 0 and no call types are filled in.                                                                         |
| The report's date does not match its shift's date               | Refused. A report linked to a shift must carry that shift's date.                                                         |
| A report is filed without a shift                               | It is saved as an "ad hoc" report. Nothing is filled in for you.                                                          |
| One trainee's draft fails at close-out                          | The others still get theirs.                                                                                              |
| A skill score outside 1–5                                       | Not possible on screen; the form offers buttons 1 to 5.                                                                   |
| You select more than 100 reports to review                      | Refused. Select fewer and try again.                                                                                      |
| Some selected reports were already reviewed                     | The rest are reviewed. You are told how many could not be.                                                                |
| An approved report is flagged                                   | The program progress it credited is taken back until it is approved again.                                                |
| A flagged report is approved                                    | It leaves the Flagged view. If it is linked to a program enrollment, progress is credited then.                           |
| The trainee's enrollment ended before the draft was submitted   | The report is submitted, but no program progress is credited.                                                             |
| A shift already has submitted or reviewed reports               | No new drafts are made for it, so nobody is credited twice.                                                               |
| Someone else tries to open a report                             | Only the trainee, the officer who filed it and training officers can open it.                                             |
| A trainee opens their own report                                | They see only what the visibility settings allow. Reviewer notes are never shown to them.                                 |
| No skills are defined under Skill Evaluations                   | Every apparatus skill shows amber. Add skills under [Skill Evaluations](#skill-evaluations).                              |

---

## Shift Evaluations _(2026-10-31 / 11-01)_

<!-- video: 8gm-shift-evaluation-vertical.mp4 -->
<!-- /video -->

A shift evaluation is the department's own form, filled out for a member after
a shift. It is not the same as a skills evaluation or a member's yearly
performance evaluation (see [Member Performance Evaluations](#member-performance-evaluations)).

**Building the forms.** **Training Administration → Settings & Data → Shift
Evaluations** lists the department's forms (needs `training.configure` or
`training.manage`). A form holds the rating scale and labels, an N/A option, the
rating below which a comment is required, header fields, statistics, and
sections of items. **Start from the example** gives a ready template. Set the
**general form**, whether it is optional or required, and whether one combined
evaluation may cover several programs.

![Training Administration → Settings & Data → Shift Evaluations: Outside shifts awaiting an evaluation reading Nothing waiting, the general shift evaluation settings, and the Evaluation templates list with the EMT Field Internship Evaluation listed against the program that uses it](./images/02-126-shift-evaluation-settings.png)

![The evaluation form editor open on the EMT Field Internship Evaluation: its name, the four-level rating scale and labels, the Not Observed option, the comment threshold and the first section's items](./images/02-127-shift-evaluation-form-editor.png)

**Linking a form to a program.** The create-pipeline wizard and the
edit-program dialog have a **Shift evaluation form** picker. Leaving it blank
means no form. A form from another department is refused.

![Edit pipeline details for the EMT Field Internship, with the Shift evaluation form picker set to the EMT Field Internship Evaluation and the note on where forms are built](./images/02-128-program-evaluation-form-picker.png)

![The create-pipeline wizard's Program Info step with a program name typed and the EMT Field Internship Evaluation chosen in the Shift evaluation form picker](./images/02-129-pipeline-wizard-evaluation-form.png)

**After a shift.** In the **Shift Completion Report**, each member who needs an
evaluation has a status line (not started, in progress, submitted, optional)
linking to their evaluation page. A member enrolled in a program with a form is
evaluated on it, once per program (or once for all, if combined). A member in
no such program, in a seat the general form covers, gets the general form.
_(2026-11-13)_ A shift counts only toward the programs the member had joined
by the shift's date. _(2026-11-14)_ Opening an evaluation from the report and
coming back keeps everything you had typed on the report, each trainee's
ratings, notes and calls included.

_(2026-11-14)_ Only crew who worked the shift (**Assigned** or **Confirmed**)
are asked for a trainee report or an evaluation. A trainee marked **No-show**,
or still **Pending**, no longer holds up close-out, and close-out writes them
no draft report. They are still listed on the report, so you can file for a
pending member who did work.

![The Shift Completion Report's crew list with an EMT Field Internship Evaluation status line under each of three interns: Submitted with its average, In progress with how many items are rated, and Not started, required before close-out](./images/02-130-shift-evaluation-status-lines.png)

- The shift officer or a `training.manage` holder fills it out; **never your own**.
- Rating buttons are full-size touch targets; required comments open by themselves.
- Drafts autosave while you work, and also when you move to another crew
  member, follow a back link or leave the page _(2026-11-13)_. Switching to
  another form with unsaved answers asks first. **Submit evaluation** files it
  and fixes which form it is on. A submitted evaluation can still be corrected: the button then reads
  **Save changes**, and the credit follows the correction. _(2026-12-23)_
  Corrections are not autosaved: the badge reads **Changes not saved**, and
  leaving before you save asks first.
- _(2026-12-23)_ If every form an evaluation could be filled out on has been
  deleted, and none was started, the evaluation stays listed but no longer
  holds up close-out.
- A **print** view gives the paper layout.
- Ratings and comments are encrypted at rest.

![A shift evaluation in progress: the intern, shift and unit at the top, the Shift (A, B, C) choice, and each Clinical Performance item with its row of rating buttons, a required comment open beneath a low rating](./images/02-131-shift-evaluation-page.png)

![The printable shift evaluation: the shift details and statistics, the rating key, Clinical Performance and Professionalism & Affect as tables of ratings and comments, and the closing comments](./images/02-132-shift-evaluation-print.png)

#### What a submitted evaluation credits, and when it changes

A submitted evaluation counts toward the member's program requirements of four
types:

- **Evaluated shifts** counts it as one shift (or none, where the requirement
  leaves out an evaluation with any item at the form's lowest rating).
- **Transports** and **Refusals** take the counts on the form's statistics.
- **Evaluated Calls** _(2026-11-15)_ takes the calls recorded on the form's
  statistics. Enter the target as a number of calls; the program shows
  progress as "x / N calls on evaluations". A draft counts nothing. The
  existing **Calls** type still counts calls from shift reports, and never
  from evaluations, so no call is counted twice: pick **Calls** for calls run,
  **Evaluated Calls** for calls an evaluator watched.

**Department requirements linked into a program** _(2026-11-14)_. An
**Evaluated shifts**, **Transports** or **Refusals** requirement of the
department's own, added to a program with **Link existing**, is credited by
shift evaluations the same way as the program's own. A training record no
longer satisfies one. An evaluation that counts for several programs counts
once toward a department requirement, and general-form evaluations count too. The
compliance matrix, dashboards, reports and My Training all count it this way,
within the requirement's own window, and a flagged evaluation's credit is taken
back from the linked row at once.

**A requirement reopens when its credit falls** _(2026-11-13)_. When credit is
taken back and a completed requirement drops below its target, it returns to
**In progress**. A requirement an officer marked complete by hand stays
complete. A leave or waiver reduces an evaluation target to a whole number.

**When the member sees it** _(2026-11-13)_. Where your department reviews
trainee reports before they count, a member with a report on file sees the
evaluation, and gets its credit, once that report is approved. A member with
no report sees it once the shift is closed out. Being the shift officer or a
training manager does not let you read an evaluation about yourself sooner:
your own opens read-only with no answers, and its line on the report shows
the status without the scores.

**Credit follows later changes** _(2026-11-16)_:

- Change a requirement's type, or switch its "leave out the lowest rating"
  setting, and every evaluation's credit toward it is worked out again. If the
  new type does not take evaluation credit, the credit is removed.
- Take a member off an ended shift, or mark them **No-show**, and that shift's
  evaluation stops crediting them. The evaluation itself stays readable. Only
  a seat the member worked (Assigned or Confirmed) earns credit.

- _(2026-11-16)_ Drop a program out of a **combined** evaluation (clear its
  form while the member stays enrolled), and the next time that evaluation is
  saved, the credit it gave the dropped program is taken back. A requirement
  that credit had completed reopens. The programs it still counts for keep
  theirs. A shift's evaluations are fixed once it ends, so in practice this
  happens on a shift still under way, or on an outside shift.

One case keeps its credit on purpose (owner decision, 2026-11-16): an outside
shift moved to an agency that does not evaluate shifts keeps the evaluation
credit it already earned. Tying credit to the agency's switch would take back
every past credit the day an agency is switched off.

**The evaluations a department shift asks for are fixed when it ends**
_(2026-11-15)_. Before the shift ends, the list follows the current settings.
After it ends, each crew member's list is stored on the first look, so turning
on **combine evaluations**, a member joining another program, or a form
attached later no longer changes what that shift asks for: submitted
evaluations are not orphaned and a close-out that passed stays passed. The
crew is still read live: a member taken off the crew is not asked for, and a
member added afterwards is worked out by the settings of the day. A deleted
form drops out. A shift that ended before the upgrade is fixed from the
settings in force the first time it is read afterwards. Outside shifts are always
worked out live.

**A form in use cannot be deactivated** _(2026-11-15)_. Deactivating an
evaluation form that a training program, or the department's general-form
setting, still uses is refused, naming what uses it: for example "'EMT Shift
Evaluation' is still in use by Driver Candidate. Choose another form there
before deactivating this one." An inactive form cannot be newly chosen as the
general form or for a program. A program that already held one keeps it, so its
other fields still save.

**Switching forms on an evaluation** _(2026-11-16)_ closes any comment boxes
you had opened on the old form, so the new form starts with only the comments
it requires open.

### Shifts on an outside agency's unit _(2026-11-02)_

<!-- video: 8gc-outside-agency-evaluations-vertical.mp4 -->

> **Short:** [Evaluating Shifts With Another Agency](https://www.youtube.com/shorts/Wxr_ekrqVGo)

<!-- /video -->

A member in a training program can ride another department's unit (an
internship on a neighbouring agency's ambulance, say) and log it under
**Shifts with other departments** (see
[Shifts & Scheduling](./03-scheduling.md#shifts-with-other-departments)). That
agency's preceptor evaluates them, either on paper for a training officer to
type in, or _(2026-11-13)_ through a no-login preceptor link (below).

**Turning it on, per agency.** A scheduling officer (`scheduling.manage`) opens
**Scheduling Administration → Settings → Outside Apparatus** and ticks **Evaluate shifts
on _agency_'s units** under the agency. It is off for every agency to start
with, so a mutual-aid neighbour asks for nothing.

**Which shifts need one.** Once it is on, each shift a member logs on that
agency's units needs an evaluation if:

- the member is enrolled in a program with a **Shift evaluation form**, and was
  already enrolled on the shift's date; and
- the shift still counts; a rejected one drops off the list. _(2026-11-13)_
  A shift still awaiting approval is listed too, so it can be evaluated
  straight away; its credit, and the member's view of it, wait for the
  approval.

The department's general form is never used for an outside shift, because the
general form is chosen by seat and an outside shift has none. Nothing is
blocked while an evaluation is outstanding: an outside shift has no close-out
to hold.

**Where it shows.** The shift carries a badge in the member's own **Shifts with
other departments** list and in the officers' review on Member Hours:
**Evaluation needed**, **Evaluation started** or **Evaluated**.

**Entering the preceptor's form** (needs `training.manage`):

1. Open **Training Administration → Settings & Data → Shift Evaluations**. The list
   **Outside shifts awaiting an evaluation** is at the top, newest shift first,
   with each member, the date and times, and the agency and unit. Each reads
   **Not started** or **Started**.
2. Select **Enter evaluation** (or **Continue** on one already started).
3. Type the **Preceptor**: the agency's preceptor who filled out the paper
   form. It is required to submit. You are recorded as the person who entered
   it.
4. Fill out the form as on paper. The statistics are typed in, since there is
   no call log here for an outside shift. Drafts autosave.
5. Select **Submit evaluation**. You return to the list. **Back** (or **Back to
   outside shifts** at the top) leaves without submitting.

Nobody enters an evaluation of their own shift: on your own, the form is
read-only.

**A preceptor link** _(2026-11-13)_. Instead of typing in a paper form, the
agency's preceptor can fill the evaluation out themselves, with no account.

1. The member selects **Preceptor link** on the shift in **Shifts with other
   departments** (see
   [Shifts & Scheduling](./03-scheduling.md#shifts-with-other-departments)),
   or a training officer selects it on the shift in **Outside shifts awaiting
   an evaluation**.
2. In the **Preceptor link** dialog, select **Make link**, or type the
   **Preceptor's email (optional)** and select **Make and email link**. Show
   the preceptor the QR code, or **Copy** the link.
3. The preceptor opens it, enters **Your name** and fills out the form. It can
   be submitted once.

A link stays open for the number of days after the shift set in **Training
Administration → Settings & Data → Shift Evaluations**, **Preceptor links stay open for
(days after the shift)**: 7 unless you change it, 1 to 60. Each shift has one
open link: **Make a new link** stops the old one, and **Turn off link** closes
it. Rejecting the shift, or the member leaving the department, closes it too.
A member can email a link at most 10 times an hour. A submitted evaluation
credits the program and reads as entered by the named preceptor through a
preceptor link, and says so when the member made the link.

_(2026-11-23)_ If a training officer types in the same evaluation at the
moment the preceptor submits, the preceptor's answers are saved onto it and
the link still closes, attached to the evaluation, with the submitting
device's address and browser recorded. Before, that collision could leave the
link open with no evaluation attached.

**Credit and visibility.** A submitted outside-shift evaluation credits the
member's program exactly as a department shift's does (above). The member sees
it as soon as it is submitted, while the logged shift counts; there is no
shift report for it to wait on. If an officer rejects the logged shift, the
evaluation stops crediting the program; restoring the shift gives the credit
back. If the member deletes the entry, the evaluation stays on record but no
longer credits anything.

**Changes after submitting** _(2026-12-22)_. A submitted evaluation can still be
corrected by the shift's officer or a training officer. Each change is listed
under **Changes since it was submitted**, with who made it, when, and each
answer before and after. The member it is about sees the same list. Saving
without changing an answer adds nothing. Changes made before this update were
not recorded.

## Manual Shift Report Entry

**Who can do this:** training officers.

Departments that do not use the Scheduling module can file shift reports on a
separate **Log Shift Report** page. Officers type in the shift's details
instead of picking a scheduled shift.

### Filing a Manual Shift Report

1. Go to **Training Administration → Records → Shift Reports**, open the **New Report**
   tab and select **Log Shift Report**. (With the Scheduling module turned on,
   that tab points to Shift Scheduling instead, the form described above.)
2. Choose the **apparatus**. It is **required unless an administrator turns
   that off** (see the settings below). The list is your department's own
   units, each labelled with its unit number and type.
3. Enter the **start date and time** and the **end date and time**. Enter an
   overnight shift as it happened: set the end date to the next day. The page
   does not guess a crossover from the times.
4. The **shift duration** is worked out from those four fields and shown
   beneath them.
5. Enter **calls responded** and pick **call types** from the row of tags.
6. Add an **overall shift narrative**.
7. **Search for each crew member and select them to add them.** A member you
   add arrives ticked. The tick box decides who gets a report, and the **✕**
   removes the member from the list. The search finds current members only
   (active or probationary) _(2026-11-19)_; a report not tied to a scheduled
   shift is refused if it names a former member ("Only current members can be
   chosen as crew members"). A report filed against a scheduled shift is not
   checked, since someone who worked that shift may have left since.
8. For each crew member who needs one, select **Evaluate** to open their
   section:
   - performance rating (1–5 stars);
   - strengths;
   - areas for improvement;
   - remarks.
9. Select **Save as Draft** or **Submit Report**. With more than one member
   ticked, the button counts them, for example **Submit Reports (2)**.

![Manual Shift Report page with date, apparatus, and hours entry](./images/02-38-manual-shift-report.png)

![The manual shift report form: an apparatus chosen from the department's units, the shift's start and end, and the duration the page works out from them](./images/02-97-manual-entry-apparatus.png)

> **The apparatus does not bring skills or tasks with it.** This page files
> hours, calls and a written evaluation. The skills and tasks lists belong to
> the shift-linked form above. The manual form records your apparatus choice at
> the top of the shift narrative: "Apparatus: Brush 5 (B-5)", so the report
> says which unit the crew was on.

### Admin Configuration

Administrators set up manual shift entry under **Training Administration → Settings &
Data → Manual Entry**:

| Setting                 | What it does                                                                            |
| ----------------------- | --------------------------------------------------------------------------------------- |
| **Enable Manual Entry** | Turns the feature on or off for the department                                          |
| **Require Apparatus**   | Makes choosing an apparatus required on the manual form                                 |
| **Allowed Apparatus**   | Tick the individual units the form offers, not types. Leave all unticked for every unit |
| **Default Start Time**  | Fills in the start time, for example "07:00"                                            |
| **Default Duration**    | Fills in the shift length, and works out the end time from it                           |

**Everything except the on/off box is hidden while the feature is off**, which
is how it starts. The apparatus rules and shift defaults appear only once
**Enable Manual Shift Entry** is ticked. A panel showing one unticked box is
the feature turned off, not a broken page.

![Manual entry settings with its enable toggle, apparatus rules and shift defaults](./images/02-67-manual-entry-settings.png)

### Edge Cases

| What happened                                             | What it means / what to do                                                                                                                   |
| --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| You file a manual report for a day with a scheduled shift | Nothing stops or warns you. The manual form does not check the schedule, so a shift reported both ways is credited twice.                    |
| The shift ends before it starts                           | The duration reads zero and submitting is refused with "End time must be after start time". Shifts can be at most 48 hours.                  |
| An overnight shift                                        | Set the **end date** to the next day: 19:00 on the 11th to 07:00 on the 12th is 12 hours. Leaving the end date on the start date gives zero. |
| A default duration that runs past midnight                | With a 07:00 start and a 24-hour default, the form opens with the end date already on the next day.                                          |
| A shift in the future                                     | Refused. You cannot file a report for a shift that has not happened.                                                                         |

---

## Officer Training Record Exports

**Who can do this:** training officers.

Officers can export training records for state reporting, yearly reviews or
one member, as CSV or PDF files.

### Exporting a Single Member's Records

<!-- video: 27-testing-06-audit-day.mp4 -->
<!-- /video -->

1. Open the member's **Training History** page (from their profile or the
   member list).
2. Choose a period in the **Period** list: **This Month**, **This Quarter**,
   **This Year**, **Last 12 Months** or **All Time**. _(2026-11-06)_ The period
   now scopes the page as well as the export: **Total Records**, **Completed**,
   **Total Hours** and the record list all follow it. Before, only the export
   did, so **This Year** sat above a lifetime hour total.
   **Scheduled**, **Expiring Soon** and **Expired** always show today's state, and
   the Expired and Expiring Soon filters search every record so they agree with
   those cards. The status filter also offers **Failed**, **Cancelled** and
   **Voided** _(2026-12-23)_. _(2026-11-27)_ **Expiring Soon** and **Expired** count only
   certificates the member holds: a completed record that has not been
   voided. Before, a voided or cancelled record with an expiry date was
   counted and listed as expired. Only the period's start applies to the list, so upcoming
   scheduled classes stay visible. **Last 12 Months** is twelve whole calendar
   months ending with this one, the window a rolling requirement uses, so its
   total matches that requirement's card.
3. Select **Export CSV** or **Export PDF** to download that member's records
   for the period.

_(2026-11-08)_ The record list is now a compact list rather than a table: each
record is two or three lines, with the course name and code, then the type, date
and hours ("Continuing education · 3/14/2026 · 2 hrs"), then **Expires** or
**Expired** with the date, the status badge and any notes. Before, the table
reflowed into eight label-and-value rows per course on a phone and a tablet, and
a long list ran to many screens. Filters, the period and the exports are
unchanged.

![A member's Training History: the period list on This Year beside Export CSV, Export PDF and Print Record, the period's totals and requirement, and the compact list of the period's records](./images/02-40-member-training-history.png)

### Bulk and Reporting Exports (Reports Tab)

<!-- video: 16-compliance-03-reports.mp4 -->
<!-- /video -->

Open **Training Administration → Program Management → Reports** for department-wide
exports:

1. **Member Records (All Members)**: choose a period, then select **CSV** or
   **PDF**. The CSV combines every active member's completed records. The PDF
   puts each member's section into one document.
2. **Hours Summary**: a CSV of training hours by member, category and
   training type. It suits state and yearly reporting.
3. **Certification Report**: a CSV of all certifications marked valid,
   expiring soon or expired, for tracking renewals.
4. **Compliance Report**: each member's current standing on every
   requirement, as the Compliance Matrix shows it, with their training hours
   and completed records since 1 January. The period sets only those two
   columns; the status columns are today's standing.

**A Source column on the record exports** _(2026-11-19)_. The **Member
Records** CSV and the **Certification Report** CSV end with a **Source**
column: the training provider's name for a synced record, **Imported** for one
the Historical Data Import wrote, and **The Logbook** for everything else. It
is the last column, so a spreadsheet that reads the columns by position keeps
working. The Hours Summary and Compliance Report add up records rather than
listing them, so they have no Source column.

![Training admin reports tab with the compliance, hours, and certification cards](./images/02-41-training-admin-reports.png)

> **Hint:** A bulk PDF for a period with no records still downloads, as a
> valid placeholder file. It is useful as proof that a quiet period was
> reviewed.

> **Hint:** The CSV downloads have no row limit. A large export starts
> straight away and grows while it runs. Leave the tab open until your browser
> shows the download has finished. PDFs are built in full before they
> download.

---

## External Training Integrations

<!-- video: 16-training-02-external.mp4 -->
<!-- /video -->

**Who can do this:** training officers.

Open **Training Administration → Settings & Data → Integrations** to connect outside
training providers. You can:

- set up a provider's connection;
- match the provider's categories to your own;
- match the provider's user accounts to your members;
- match the provider's courses to your library courses;
- see sync history and imported records.

**Syncing is not the same as awarding credit.** Target Solutions adds
completions to training history automatically when the member is matched.
Other providers stage their completions for an officer to import. Check
**Sync History** to see what a run did and **Import Queue** for anything still
waiting.

The page has four tabs:

- **Providers**: one card per provider, with its name and platform, whether
  it is active, when it last synced and how often it syncs on its own. Along
  the bottom are **Test**, **Sync Now** and **Mappings**, and for Vector
  Solutions **Fetch Categories**: no other provider has a category list to
  fetch.
  _(2026-12-07)_ An **Inactive** (deactivated) provider's card has no **Sync
  Now** or, for Target Solutions, **Upload Report**; before, both were shown
  and failed when used.
- **Import Queue**: per provider, the records waiting for review and the ones
  that failed. A count that reaches the page limit means "at least this many".
- **Sync History**: the provider's last 25 runs (scheduled pulls, daily
  reviews, manual syncs and uploaded reports), each with when it ran, how it
  ended, its fetched / new / updated / skipped / failed counts and any error.
  **Show classes** lists the classes that run brought in: the class and its
  code, the member, the completion date, the hours and what happened to it
  (**Added to records**, **Waiting for review**, **Failed**, **Skipped** or
  **Already on file**). A class that a later run synced again is listed under
  that later run, so an older run can show fewer classes than its counts.
  With more than one provider, pick one from **Provider** at the top. A sync
  that is still going reads **Running**, and **Sync Now** is refused until it
  ends. One cut off by a restart is marked failed when the next sync starts.
- **All Mappings**: per provider, how many categories, users and courses are
  matched and unmatched, with the names of the unmatched ones.

**Mapping a user credits their history.** When you match an external user to a
member, that member's pending and failed records are imported at once, so their
training page fills in and older records outside the provider's lookback are
not left under Import Queue. **Import matching pending records** on a provider's
Import Queue imports every pending record whose member is already known.

**Import Queue** and **All Mappings** each have an **Open mappings** button
that opens the same matching window as the provider card. Both stay empty until
a sync has run.

For a **Target Solutions** provider, the sync line reads "Every 1h · review
daily at 02:00". That is a frequent pull of new completions plus a daily
re-check of the last 30 days, because Target Solutions lets a completion be
recorded for a past date. Its setup form asks for an **API Key** and an **API
Secret** (both required for API pulls). The sync tries the email on the
completions report, then the Employee ID against the Logbook membership
number. See
[Integrations › Setting up Target Solutions](./16-integrations.md#setting-up-target-solutions).

**Zero-hour completions take the course's hours** _(2026-11-08)_. A provider
reports a policy acknowledgment (Code of Conduct, Whistleblower) as 0 hours, so
it used to land on the member's record as 0 whatever the course said. When a
completion is mapped to a Course Library course and the provider reported no
hours, the import now credits the course's **Credit Hours**, or its duration when
Credit Hours is blank. Hours the provider did report still win. Mapping,
re-mapping or unmapping a course applies the same rule to the records already
imported from it, except a record whose hours an officer changed or that is
linked to another course by hand. _(2026-11-18)_ Each import now remembers the
hours it took from its course, so editing a course's hours later no longer
confuses a re-map: the course's original figure is moved or removed as it
should be, and an officer's value that happens to equal the new figure is left
alone. Records whose course was edited before this upgrade are treated as an
officer's, as before. An upgrade backfills records imported before
this change. The Course Library's **Credit Hours** help text now says imports
read the field as well as sessions.

The icon beside Active / Inactive is a **separate** fact: it shows whether the
sign-in details have been proved to work. A newly saved provider has an amber
triangle reading _Connection not verified_. It is active; it has just never
been tested. Select **Test** to turn it green.

**Which edits need a new Test** _(2026-11-18)_. Only a change to the connection
itself returns a provider to _Connection not verified_: a different API URL,
client ID or authentication type, a new secret, or clearing a saved secret.
Changing the sync interval, the daily review time or the provider's name keeps
it verified. **Automatic syncs run only for a verified provider**, and before
this change any save un-verified it, so a provider whose schedule was edited
silently stopped syncing on its own while **Sync Now** still worked. If a
provider's last scheduled pull is older than its interval, open it and select
**Test**.

**When the provider form finds a problem** _(2026-11-23)_. **Add Provider**
and **Edit Provider** name each problem under its field and list them in
**Check these fields** at the top, instead of the browser's pop-up bubbles.
**Add Provider** still needs a name, the API address, the key (the AccessToken
for Vector Solutions) and, for Target Solutions or Basic Auth, the API secret,
and the address must be a full one starting with `https://` in production. A new
provider is added only once nothing is flagged. Editing saves everything else
and says, for example, _"Provider saved, except name. Fix it and save
again."_; the refused field keeps its stored value. The name (255 characters)
and address (500) count toward their limits. Closing a form with typed changes
asks first, and **Add Provider** opens again at the choice of platform rather
than on the half-filled form.
**Clearing a provider's description now sticks**: before, the edit reported
success and kept the old text.

**Manual pulls are labelled** _(2026-11-18)_. In **Sync History**, a pull an
officer started with **Sync Now** reads **Manual pull**. Before, it read
**Scheduled pull**, so a provider that had dropped off the schedule looked as
if it was still syncing by itself.

![The Integrations tab with a saved provider: its platform, last sync, auto-sync interval and sync actions](./images/02-42-external-integrations.png)

### Vector Solutions

- **Enter your Site ID.** Records can't sync without it. If you don't know it,
  add the provider first and select **Test**: the message lists each site your
  AccessToken can reach. Then select **Edit provider**, enter the **Site ID**
  and save. Test again to confirm it.
- **Fetch the category list first.** Before the first sync, select **Fetch
  Categories** on the provider card to load all of Vector Solutions'
  categories. The message says how many are new, how many were already listed
  and how many still need matching. Then match each one to one of your training
  categories.
- **Credit hours and clock hours are both kept.** Vector Solutions' **credit
  hours** (for continuing-education credit) are stored alongside the
  **clock hours** used for compliance. A 2-hour course that awards 3 credits
  keeps both numbers.
- **Course types carry over** to your training types on import, with
  certification details and expiry dates.
- **Failed and unfinished courses.** A course still assigned or in progress is
  left for a later sync. One the provider reports as failed is kept on the
  member's record as **Failed** and counts toward nothing.
- **Dates are your department's.** A class finished on the evening of March 2
  is recorded on March 2, even when the provider sends the time in UTC.
- **Syncs** can be started by hand with **Sync Now**, or run on a schedule.

**Where the matching happens:** select the provider's **Mappings** button. The
window has **Categories**, **Users** and **Courses** tabs, each counting what
is still unmatched: "Categories (7 unmapped)".

- **Categories.** One card per outside category, with its name, its outside
  number and code, and a **list of your own training categories**. Picking one
  saves at once. Setting it back to **Not mapped** removes the match. Unmatched
  cards have an amber outline. A matched card shows a green **Mapped**, with
  **(auto)** when the sync matched it for you.
- **Users.** Each outside user with their email and outside number, **Mapped**
  / **(auto)** once matched, and a **list of your members** (name and member
  number). Picking a member saves at once. That user's completions still
  waiting for review move to that member straight away, including ones older
  than the provider's sync window, which a later sync would never bring back.
  Setting it back to **Not mapped** removes the match and takes their waiting
  completions off the member again. Completions already imported keep the
  member they were imported to. A deleted member cannot be chosen, and the
  list offers current members only (active or probationary) _(2026-11-19)_; a
  user already matched to someone who has since left stays matched and still
  shows that member's name.

Users are also matched automatically by email on each sync. Putting the email
the provider uses on the member's profile still works. Once you set or clear a
match by hand, the sync leaves it alone.

_No screenshot: the matching list is filled by a sync with a live Vector
Solutions account, so picturing it would mean inventing an outside provider's
data. See `docs/KNOWN_LIMITATIONS.md`._

**Edge cases:**

- A Vector Solutions category with no match is imported marked "Unmapped",
  and the officer is asked to finish the matching.
- Duplicates are spotted by member + course name + completion date. A matching
  record is skipped, and the reason is logged.

### National Registry (NREMT) Standard Linkage

Requirements can carry a **National Registry (NREMT) National Continued
Competency Requirements (NCCR)** code, so they can be tracked against national
recertification rules.

Registry codes are **not typed in by hand.** They come with requirements you
import from a standards registry, and stay with the requirement:

1. Open a program and add a requirement from the **requirement library**.
2. Pick a registry requirement. The library shows its registry code in
   brackets after the name. The search box matches on that code, so typing
   `NCCR` narrows the list to registry entries.
3. The imported requirement keeps its registry code and where it came from.
4. The Compliance Matrix shows NCCR progress alongside your department's own
   requirements.

You can add and rename training categories yourself (see
[Training Categories](#training-categories-2026-12-23)), but the registry code
on a category comes only from an import.

The registries use the official NREMT names, such as **"Cardiology"**, and the
official NCCR hour splits for EMT, Advanced EMT (AEMT) and Paramedic.

### Training Program Export/Import

Officers can share training programs between departments.

**Exporting a program:**

1. Open **Training Administration → Curriculum → Programs**.
2. On the program's row in the list, select the **download icon** ("Export as
   JSON"). It is at the right of each row, beside the arrow, and only training
   officers see it.
3. A file is saved holding the program's phases, requirements, milestones and
   recertification cycle.
4. Share the file with the other department.

![Training Programs page listing programs with an export action](./images/02-45-training-programs.png)

**Importing a program:**

1. Open **Training Administration → Curriculum → Programs**.
2. Select **Import** and choose the file.
3. The file is checked, and a **preview** opens before anything is created.
   It shows the program's name and structure, each phase with its number of
   requirements, the number of milestones, the requirements the import will
   **create** in your department, and the existing requirements it will
   **link** to.
4. Select **Confirm Import** to create the program, or **Cancel** to leave your
   department unchanged. A message names the program that was created.

The preview runs the real import and then throws it away, so a file the
preview accepts is a file the import accepts. A file that is not a program
export, or that has an invalid value or another department's category, is
refused at the preview, with the reason, and nothing is created. New
requirements are listed by name because they outlast a regretted import:
deleting the program afterwards leaves them in your requirement list.

**Edge cases:**

- The file does not say which courses a requirement needs, because the other
  department's library is not yours. After importing, edit each course or
  certification requirement the import created and choose your own courses.
- Phases are created with the names in the file, even if another of your
  programs has a phase of the same name.
- If your department has two requirements with the same name as one in the
  file, the import links to the active one, or failing that the oldest
  _(2026-12-01)_. Before, the preview and the import both failed with a server
  error.
- Registry codes from the other department come with it.

---

## Historical Import

**Who can do this:** training officers.

Open **Training Administration → Settings & Data → Import History** to bring in past
training records from a CSV file.
Training hours that sit in a previous records system's all-hours export,
alongside shifts and administrative time, come in through **Integrations →
Historical Data Import** instead; see
[Training Hours from a Previous System's Export](#training-hours-from-a-previous-systems-export-2026-11-04).

1. **Choose how members are matched**: by **Membership Number** (the default,
   and more reliable) or **Email Address**. Choose this _before_ uploading. A
   file set up the other way is refused, with a message naming the column it
   expected and the columns it found.
2. Upload the CSV file. One file can hold up to 5,000 rows, not counting blank
   lines _(2026-12-22)_. A longer one is refused before anything is read in:
   _"The CSV file has more than 5,000 rows. Split it into files of 5,000 rows
   or fewer and import each one."_ Keep the heading row at the top of each
   file.
3. **Match the course names** in the file to courses in your library, or let
   each one create a new course.
4. Select **Continue to Preview**. It reads **Checking rows…** while each row
   is compared with the records already on file _(2026-12-15)_.
5. Check the **preview**: how many rows will import, how many members
   matched, and which did not. The filters are **All**, **Ready**, **Needs
   Review**, **Already Recorded**, **No Match** and **Errors**, each with its
   count.
6. Confirm the import.

**Every row needs a completion date.** A row whose date is blank, missing or
unreadable is listed under **Errors** in the preview and is not imported, and
a file with no date column has every row flagged. Each record is imported as
completed, and a completed record with no date would show in the member's
history while counting toward no requirement and no month or year total.

**A bad value does not stop the import.** A row whose training type is not a
recognised type is imported with the import's default training type instead.
Capitals and spaces are forgiven, so _"Certification"_ is kept as a
certification. Every record takes the import's single default status. A course
set to be created with an invalid training type creates nothing, and the rows
that use it fail with a message such as _"Row 12: Invalid training_type
'Certifcation'. Valid values: …"_. Every other row still imports. A bad **default**
training type or status (which would apply to every row) stops the whole
import before anything is saved.

**Your own rows are listed under Errors** _(2026-12-22)_. You cannot record
your own training, so another training officer has to import those rows.

**A class the member did not pass is recorded as failed** _(2026-12-23)_. When
the file has a **passed** or **result** column, a row that says _no_, _fail_ or
_F_ is imported with the status Failed, and the preview reads _"Ready. Did not
pass, so no hours are credited"_. Before, it was imported as completed training
and its hours counted. A fail and a pass of the same course on the same day are
two attempts, and both are kept. A result that can't be read, such as _"see
notes"_, is an error on that row; a blank one is accepted.

**A row listed under Errors is not imported** _(2026-12-14)_. Confirming
imports only the rows the preview showed as ready. Before, a row with an
error could still be imported: _"abc"_ in the hours column became a record of
0 hours. Hours and credit hours must be a number of 0 or more; a negative
value, or _"nan"_ or _"inf"_, is an error on that row (_"Hours cannot be
negative: -2"_ or _"Invalid number: nan"_). A negative score, and text longer
than a record can hold, are errors too _(2026-12-23)_. Before, a negative value was
imported as it stood and subtracted from the member's totals. A course set to
**create new** is created with the first record imported under it, so a
course whose every row is refused is not left in your library.

![Historical training import Preview with the Errors filter showing negative and nonnumeric hours and the count that will import](./images/02-215-historical-import-hours-errors.png)

**How hours are read** _(2026-12-15)_. The **hours** column (or a
**duration** column) can hold a plain number (`2`), hours and minutes
(`1:30`), or a figure with a unit (`90 min`, `2 hours`, `1 hr 30 min`). A row
with both a **start_time** and an **end_time** takes its hours from them, even
when it also has an hours figure. The two times must both be clock times or
both carry a date; clock times that run past midnight (22:00 to 02:00) are a
session that ran overnight. A start and end at the same time, or an end before
the start on dated times, is an error on that row.

**A record already on file is not imported twice** _(2026-12-15)_. Each row is
compared with the member's records for the same course and date, and with the
rows above it in the file:

- **Already Recorded**: the same member, course, date and hours are already
  on file, or repeat an earlier row of the file. The row reads, for example,
  _"Already recorded for 3/14/2025 (2 hours)"_ or _"Same as row 4 in this
  file"_, and is never imported.
- **Needs Review**: the same member, course and date are on file with
  different hours, or under another course with the same name, or an earlier
  row of the file has them with different hours. The row reads _"Needs
  review: Already recorded for 3/14/2025 with 2 hours; this row has 3"_.
  It is left out unless you tick **Import anyway** on that row.

![The Import History preview with Needs Review selected: a row reading Needs review: Already recorded with 2 hours; this row has 3, its Import anyway box, and the filter row showing Already Recorded (2)](./images/02-253-historical-import-needs-review.png)

After the import, the result lists each row left out under **Skipped**, with
its reason. Uploading the same file a second time therefore imports nothing
new: every row reads **Already Recorded**.

**Members see your library's course names.** A row matched to a library course
keeps the file's own spelling on the record, but the member's **My Training**
pages and their own training records show the library course's name instead,
and their history search finds it by either name. Officers still see the
record's stored name, which is what the record editor saves. A row left
unmatched shows the name from the file, and counts toward no course or
certification requirement until you link it under **Course Links** (see
[Course Links](#course-links-records-that-name-no-course-2026-11-16)).

![The historical-import wizard on its Preview step: parsed rows, matched members, and the confirm button](./images/02-02-historical-import-preview.png)

### Training Hours from a Previous System's Export _(2026-11-04)_

<!-- video: 03-admin-16-historical-import.mp4 -->

> **Video:** [Historical Data Import](https://www.youtube.com/watch?v=qomNAG9Za6o)

<!-- /video -->

**Who can do this:** the IT Manager by default; anyone holding the Historical
Data Import permission (`integrations.historical_import`).

A department moving from another records system usually has one export with
every kind of hours in it. **Integrations → Historical Data Import** reads that
export (see
[Historical Data Import](./16-integrations.md#historical-data-import)
for uploading it and marking its columns). Once a column is marked as
**training** hours, its rows are imported as training records from the
**5. Training** section of the import's page:

1. Select **Set up training**. The button is available only when a column is
   marked as training hours.
2. Check the three detected columns, and change any that are wrong:
   - **Subject**: what the class was. It becomes the record's course name
     unless you map it.
   - **Instructor**: kept as the file writes it.
   - **Taught the class**: a yes/no column. On a row where it is set and the
     instructor is "me" (or blank), the record names the member as the
     instructor and its notes say they taught the class.
3. **Map subjects to courses.** Each distinct subject is listed once
   (spellings that differ only in capitals and punctuation count as one) with
   its number of records and hours. For each, choose a library course or leave
   **Import as written**. A mapped subject takes the course's name, code,
   training type and category, so its records count toward requirements that
   name the course. An unmapped subject is imported under its own name, as
   continuing education; you can link it to a course later under **Course
   Links**. Where a subject's name closely matches a course,
   **Use** _course_ offers it; **Accept all suggestions** maps every such
   subject at once. **Find a subject** searches the list.
4. **Decide the training provider rows.** A row whose instructor names Target
   Solutions or Vector Solutions may already be in The Logbook through the
   provider's own sync. A row with a synced record for the same member within
   a day is left out automatically, so it is not counted twice. For rows no
   synced record matches, choose **Import them as ordinary training records**
   or **Leave them out — the sync is the record**. The import waits until you
   choose.
5. **Settle the members** nothing matched, under **Members (N to decide)**: map
   each to an existing member, or **Create as an archived former member**
   (**Create all unmatched as archived** does every one).
6. Select **Import training records** and confirm. Every row becomes a
   **completed** training record dated the day in the file. There is no batch
   undo; records are corrected one at a time.

**Your own rows wait for another officer** _(2026-12-22)_. The import leaves out
any rows that are yours and says how many. Another officer opens the same
import and selects **Import training records** to bring in just those.

Running the same export again leaves out the rows already imported, as long as
you named the same source system. Rows flagged as company drills come in as
ordinary training records; they are not recorded as drill attendance.

---

## Competency Matrix

**Who can do this:** training officers.

Open **Training Administration → Program Management → Competency** to set the skill
levels each position is expected to hold.

A competency matrix belongs to one position. It has a name, the position, and a
list of skills with the level expected for each. The tab lists your
department's matrices; **Add Matrix** creates another. Levels use the Dreyfus
scale, shown in the legend above the list:

- **Novice**
- **Advanced Beginner**
- **Competent**
- **Proficient**
- **Expert**

![The Competency tab: the Dreyfus legend above one card per matrix, each naming its position and how many skills it requires, with Add Matrix beside the heading](./images/02-67-competency-matrix.png)

### Department Readiness Heat-Map

Below the matrices, **Department Readiness** shows every active member down the
side and every active skill across the top. Each cell is the member's current
level, shortened: **N** Novice, **AB** Advanced Beginner, **C** Competent,
**P** Proficient, **E** Expert, or a dash where no evaluation is on record.
Point at or tab to a cell to see the full level, when the member was last
evaluated, and when they are due again.

Filter the rows by **Station** or **Rank**, and the columns by **Skill
category**, to look at one crew or one discipline.

The cells are the levels already stored for each member, exactly what that
member's own competency view shows. The heat-map does not grade anything. It
does not compare a level against a matrix's required level, apply waivers, or
mark a skill as not applying to a member's role. A member who has left the
department is not on the map.

### Edge Cases

- The heat-map is read when the tab opens. Switch away and back to see an
  evaluation recorded since.
- **On a phone or narrow window** _(2026-11-20)_ the map stays a grid and
  scrolls both ways inside its own box. The member column is pinned on the
  left and the skill names along the top, so you always know whose row and
  which skill a cell is; a fade and chevron on an edge mean there is more that
  way. Long member names wrap within the pinned column rather than being cut
  off. On a keyboard, tab into the map and use the arrow keys to scroll it.

  ![Department Readiness on a 390px phone: the member column pinned on the left with long names wrapping, skill names pinned along the top, and a fade with a chevron on the right edge where more skills lie](./images/02-155-competency-heatmap-phone.png)

- An active member with no evaluations appears as a row of dashes, not left
  off, so a gap in the roster is visible.

---

## Recertification Tracking

**Who can do this:** training officers.

The Logbook tracks certification expiry dates and creates renewal tasks ahead
of them.

### Recertification Pathways

Open **Training Administration → Program Management → Recertification** to set up
recertification pathways. Each pathway has:

- **Name** and **Description**;
- **Renewal Type**: Hours, Courses, Assessment or Combination;
- **Required Hours**: what must be completed in the cycle;
- **Renewal Window (days)**: how far ahead of expiry the pathway opens (90
  unless changed). Reminders are sent from this point;
- **Grace Period (days)**: how long after expiry a member may still renew
  (30 unless changed). Zero means the qualification lapses on the day.

**Generate Tasks** looks for expiring certifications and creates the renewal
tasks.

**The Add dialogs say what is wrong on the field** _(2026-11-23)_. **Add
Recertification Pathway** (and, the same way, **Add Competency Matrix**,
**Add Instructor Qualification** and **Add Multi-Agency Exercise**) names
each problem under its own field and moves to the first one: a blank name, a
**Renewal Window (days)** outside 1–365, a **Grace Period (days)** outside
0–365, negative **Required Hours**, a matrix with no **Position**, a
qualification with no **Member**, an exercise with no **Exercise Date**, or a
**Total Participants** that is not a whole number. Before, a pop-up message ("Name is required") vanished and
pointed at no field. Nothing is created until every flagged field is fixed. A
problem the server finds is shown on its field too, and anything else inside
the dialog. Text boxes count toward their limits (names 255 characters,
position 100). Enter submits, and Escape, the **X** or **Cancel** after typing
asks **Keep editing** / **Discard changes**. A blank renewal window means 90
days; a blank grace period means none.

![Recertification pathways with renewal type, window and grace period](./images/02-68-recertification-pathways.png)

### Where A Member Sees Their Own Renewal Tasks

**My Renewal Tasks** appears in this same Recertification section, under
the pathway list, once **Generate Tasks** has found something for **you**. It
lists your own renewals only, not the department's; an officer here sees their
own tasks and nobody else's. Each row shows the pathway, the expiry date, and a
progress bar.

Members who are not training officers cannot open this section, so they cannot
see their own renewal tasks. My Training has no renewal section.

### Edge Cases

- Recertification reminders are sent by email, so email must be set up for
  your department.
- If a member holds several certifications of the same kind (for example from
  different issuers), each is tracked separately. The earliest expiry is
  reminded first.
- Permanent waivers do not stop recertification reminders. Certifications must
  still be kept current even if training hours are waived.
- If a certification is renewed before the renewal tasks are finished, the
  tasks are closed and marked as superseded.

---

## Instructor Management

**Who can do this:** training officers.

Open **Training Administration → Program Management → Instructors** to manage instructor
qualifications.

### Instructor Qualifications

Each instructor qualification records:

| Field                    | What it holds                                    |
| ------------------------ | ------------------------------------------------ |
| **Member**               | The qualified instructor                         |
| **Qualification type**   | Instructor, Evaluator, Lead Instructor or Mentor |
| **Qualifies for**        | The course they may teach, if it is just one     |
| **Certification level**  | The level held                                   |
| **Certification number** | The number on the certificate                    |
| **Issuing agency**       | Who issued it                                    |
| **Issued date**          | When the qualification was earned                |
| **Expiration date**      | When it expires, if it does                      |

![Instructor qualification roster with type, agency and expiry](./images/02-69-instructor-qualifications.png)

The list's **Qualifies for** column names the course or skill a qualification
covers when one is linked; choose the course under **Qualifies For** when you
add the qualification. **Status** reads:

- **Expired** once the expiry date has passed (by your department's date),
  whether or not it was verified;
- **Inactive** for a turned-off qualification;
- **Verified** once an officer has confirmed it;
- **Pending** until then.

### Assigning Instructors to Sessions

When creating a training session, choose a **Lead Instructor**. The list shows
every current member (active or probationary); it does not check instructor
qualifications. Check the Instructors list yourself before you assign someone.

Former members (the archived, deceased and dropped accounts a roster
import brings in) are not offered, here or when adding an instructor
qualification _(2026-11-19)_. A session that already names an instructor who
has since left keeps them, shown as "(former member)", and saves unchanged; the
server refuses only a newly chosen former member ("Only current members can be
chosen as the lead instructor"). A course's named instructor fills the field
only when it matches a current member.

### Edge Cases

- If an instructor's qualification expires before the session, nothing removes
  them from it. The training officer should assign someone else.
- Instructors are not checked against the shift schedule. An instructor may be
  on shift at the time of the class; check the schedule too.

---

## Training Effectiveness Scoring

**Who can do this:** training officers.

Open **Training Administration → Program Management → Effectiveness** to see and record
training evaluations.

The Logbook uses the **Kirkpatrick Model**, which measures training at four
levels:

| Level | Name         | What it measures                         |
| ----- | ------------ | ---------------------------------------- |
| 1     | **Reaction** | How participants felt about the training |
| 2     | **Learning** | Knowledge or skills gained               |
| 3     | **Behavior** | Using the training on the job            |
| 4     | **Results**  | The training's effect on the department  |

### Submitting Evaluations

The page shows one card per level, with its number of evaluations and average
rating, above a table of the most recent evaluations.

![Training effectiveness evaluations across the four Kirkpatrick levels](./images/02-70-effectiveness-evaluations.png)

To record one, select **Submit Evaluation**. Choose the member whose training
you are evaluating, then the level. The form asks only for that level's
measure:

- **Reaction**: an overall rating (1–5);
- **Learning**: before and after scores (0–100);
- **Behavior**: a behavior rating and observations;
- **Results**: a description of the outcome.

Link it to a course if it concerns one.

### Viewing Summaries

The cards show, for each level, the average score and the number of
evaluations.

### Edge Cases

- Nothing appears until at least one evaluation is submitted.
- Behavior and Results evaluations usually come weeks or months after the
  training. Evaluations can be dated in the past.
- With no evaluations, the summary is empty rather than zero, so "not
  measured" is not mistaken for "scored zero".

---

## Multi-Agency Training

**Who can do this:** training officers.

Open **Training Administration → Program Management → Multi-Agency** to record joint
training with other departments: joint training, mutual aid drills, regional
exercises, tabletops and full-scale exercises.

![Multi-agency exercises, each listing its participating agencies and their roles and a single total participant count](./images/02-71-multi-agency-training.png)

Each card shows the exercise type, date and total participants. Each taking-part
organization has a chip with its role (host, participant, observer,
evaluator). A **NIMS Compliant** badge marks an exercise recorded as such.
Exercises have no planned / in progress / completed status; the date tells you
whether it has happened.

### Creating a Multi-Agency Session

1. Select **Add Exercise**.
2. Enter the **Exercise Name**, **Exercise Type** and **Exercise Date**, and
   optionally a description and **Total Participants** (one number for the whole
   exercise).
3. Under **Participating Organization**, enter one organization's name and its
   role (Host, Participant, Observer or Evaluator).
4. Enter the **Lead Agency** responsible for reporting, and tick **NIMS/ICS
   Compliant** if it applies.
5. Select **Create Exercise**.

### Edge Cases

- A taking-part organization does not need to use The Logbook. Its name is
  recorded on the exercise.
- _(2026-11-23)_ A missing name or date, or a **Total Participants** that is
  not a whole number, is named under its field and nothing is created until it
  is fixed. **Add Matrix** and **Add Qualification** work the same way; see
  [Recertification Pathways](#recertification-pathways).

---

## xAPI (Tin Can) Integration

The Logbook can **receive** training activity from outside learning platforms
that use the Experience API (xAPI, also called Tin Can). Those platforms send
"statements" about completed activities to The Logbook, which stores them.

There is no screen to set this up or to view the statements. It is configured
by your system administrator together with the learning platform. Ask them if
you want a platform connected.

**A completion is credited 48 hours at most** _(2026-12-15)_. A learning
platform reports how long a course sat open, which can run to days. A
statement reporting more than 48 hours becomes a training record of 48 hours,
and the record's notes say so: _"Reported duration of 120 hours was capped at
48 hours; check the real figure."_ Edit the record to enter the real hours.

---

## Compliance Officer Dashboard

**Who can do this:** training officers.

Open **Training Administration → Compliance Reporting** for the compliance officer
views: **Annual Report**, **ISO Readiness**, **Record Quality**,
**Attestations** and **Forecast**. The **Configure** button at the top right
opens **Compliance Settings**: thresholds, compliance
profiles, automatic reports and report history (see
[Setting the Department Default](#setting-the-department-default)). Its usual
home is now **Settings & Data → Compliance → Open compliance
settings** _(2026-11-04)_; both open the same page.

On **Annual Report**, **Active Instructors** counts people, each once, who are
current members holding at least one active, unexpired qualification;
**Qualifications** counts those qualifications. The **CSV** gives each member's
standing in words, and says who is a former member and whose row is left out of
the department figures.

### ISO Readiness

Track how ready the department is for an Insurance Services Office (ISO)
review:

- an overall readiness score, and an estimate of the Fire Suppression Rating
  Schedule (FSRS) training credit earned;
- each category assessed against the NFPA standard it maps to, with the
  department total, the average per member, and how many members meet the
  yearly requirement.

![ISO readiness dashboard broken down by NFPA training category](./images/02-72-iso-readiness.png)

This scores training only — FSRS Section 580, 9 points out of about 105.5. It
is **not** a Public Protection Classification, as the banner on the page says.

Hours count toward an ISO category through the training **category** on the
record, or else the categories on its course. A department that files pump
training under Fire Suppression will see Driver/Operator read zero. NFPA 1002
is scored separately from NFPA 1001, so give driver/operator training its own
category to get credit for it.

### Compliance Attestations

Officers can submit and track compliance attestations: formal statements that
specific compliance requirements have been checked.

![New Attestation open with Quarterly chosen and the Quarter picker, the sentence saying the percentage is calculated on submit, and the history with each entry's figure as of its date](./images/02-73-compliance-attestations.png)

**The Logbook works out the percentage; you do not type it.** Select **New
Attestation**. Choose **Annual** or **Quarterly**; a **Quarter** picker, Q1
(Jan–Mar) to Q4 (Oct–Dec), appears for quarterly. Add **Areas Reviewed** and
**Notes**, and submit. The form explains: _"The compliance percentage is
calculated when you submit: the department figure as of the period's last day,
or today for a period still running. It is the same figure the compliance
dashboard reports."_

Each entry in the history shows that figure and the date it was measured
(_"as of …"_). A period that has not started is refused. When no member is
graded, the entry shows **N/A**. Older attestations keep the figures that were
typed at the time.

### Annual Compliance Report

Generate a full yearly compliance report covering:

- department-wide training completion rates;
- certification status across all members;
- admin hours by category, and recertification, instructor, multi-agency and
  effectiveness summaries;
- record completeness against NFPA 1401;
- a breakdown requirement by requirement, and each member's compliance status.

Pick the year (the current one or either of the two before it). **Export CSV**
downloads the report. Waivers are applied when each member is graded, but the
report has no separate waiver summary and no comparison with the previous year.

**Admin hours are counted by your department's calendar** _(2026-12-01)_. The
annual and monthly reports, the contributed-hours figures and the
effectiveness summary file admin hours by the year and month in your
department's time zone, as a member's own compliance does. Before, they used
UTC, so an evening shift on 31 December could count toward the next year.

**If a year fails to load** _(2026-12-01)_, the heading and the **Report
year** picker stay on screen above _"Failed to load annual compliance
report"_ and a **Try again** button, so you can retry or pick another year.
Before, the error replaced the whole section, picker included.

![Annual Compliance Report with the Report year picker and Export CSV above the failed-load notice and Try again](./images/02-194-annual-report-load-failed.png)

A requirement nobody is held to (usually one used only inside a training
program) reads **Not applicable** in the breakdown, not "0/0 — 0%".

**A past year is graded as it stood on December 31** _(2026-12-14)_. Before,
picking last year graded members against this year's window while adding up
last year's hours, so a calendar-year requirement read unmet for every member.
A year, or a month in the monthly report, that has ended is graded with its
last month counted, even when your department leaves the current month out: a
closed December is not a month in progress. The instructor summary still shows
today's instructor qualifications, because no history of them is kept.

**Members who left during the year are listed** _(2026-12-15)_. The annual and
monthly compliance reports list a member who left during the period, with
"(former member)" after their name, graded on what they did through their
last day of service. A member who left before the period began is not listed.
The department figures (member count, compliance percentage, at-risk and
non-compliant counts, the requirement breakdown) count the members serving at
the end of the period, or today for one still running. Exempt members are not
listed. Recorded hours are shown to the quarter hour, and a total is the sum
of the rows above it.

![Annual compliance report with department-wide summary statistics](./images/02-74-annual-compliance-report.png)

### Compliance Forecast

<!-- video: 16-compliance-01-forecast.mp4 -->
<!-- /video -->

The forecast grades each member as the Compliance Matrix would 30, 60 and 90 days
from now, using only the training already logged _(2026-11-21)_. A certification
that will have lapsed counts against the member, and so do hours that will have
dropped out of a rolling window, a catch-up period that will have ended, and a
new calendar period with nothing logged in it yet. A certificate no requirement
uses, or an old card a renewal has replaced, does not. It does not model training
pace or scheduled sessions: it answers "where will each member stand if nothing
new is logged?" The line under the heading says so: "Each member's standing 30,
60 and 90 days from now if nothing new is logged".

> **Why a compliant member can drop at 60 or 90 days.** Late in the year, the
> 60 and 90-day points fall in next year's period, where nothing is logged yet.
> A member who has met this year's annual requirement therefore reads it unmet
> there. That is the honest answer to "if nothing new is logged", not a fault.

It looks **30, 60 and 90 days** ahead: summary cards across the top, then one
row per member showing each period alongside the certifications expiring in
it.

Each member is graded on what their compliance profile requires, as on the
Compliance Matrix _(2026-11-20)_. The **Current** figure is coloured by the
member's standing there (the profile's thresholds when it sets its own,
otherwise the department's), so the same member reads the same here, on the
Training Enhancements forecast and on the matrix. The 30, 60 and 90-day
figures are coloured the same way, by that member's thresholds _(2026-11-21)_.
The **Expiring Certs** column lists every certificate expiring within 90 days,
for information; only the ones a requirement uses move the projections.

The four summary cards are the department's averages over the members who are
graded, coloured by the **department's** thresholds. When the department
requires every requirement (**All required**), an average reads compliant only
when every graded member is compliant at that point. A member measured against
their profile's lower bar can therefore read green while the department card
beside them reads red; that is intended.

A fifth card, **Certs Expiring in 90 Days**, counts certificates, not members:
the total of the **Expiring Certs** column. It is red when any are due. It used
to be titled "At Risk" while counting members with a certificate expiring, which
disagreed with the standing coloured on each row. _(2026-12-13)_

![Compliance forecast projecting each member's compliance over 90 days](./images/02-75-compliance-forecast.png)

### Edge Cases

- Yearly reports include waiver adjustments. If a waiver's end date changes
  after the fact (a member returns from leave early), the report reflects the
  new adjustment.
- **Record Quality** lists training records missing key details (hours,
  certification numbers, completion dates). Incomplete records may not count
  toward compliance.

---

## Training Record Attachments

<!-- video: 05-officer-02-recording.mp4 -->

> **Video:** [Recording Training](https://www.youtube.com/watch?v=1wBzEUPT1u0)

<!-- /video -->

Members and officers can attach supporting documents (certificates,
transcripts, completion letters) to a training record and download them
later.

### Uploading and Downloading Attachments

1. On the member's **Training History** page, find the record and select its
   **Files** action to open its attachments.
2. Select **Upload certificate** and choose the file. Allowed types are PDF,
   JPEG, PNG, GIF, WEBP, HEIC (kept as a JPEG named `.jpg`), DOC and DOCX, up
   to **25 MB** each. Photos are kept without their hidden location details
   _(WebP and GIF since 2026-12-09)_; see
   [Location in the Photos You Upload](./17-privacy-data-rights.md#location-in-the-photos-you-upload).
3. The file appears in the list. Select **Download** beside any attachment to
   get it.

![The attachments panel for a training record, listing an uploaded certificate](./images/02-79-training-attachments.png)

> **Hint:** You can manage attachments on **your own** records. Training
> officers can manage attachments on any member's records.

### Removing an Attachment _(2026-11-21)_

<!-- video: 8es-removing-an-attachment-vertical.mp4 -->

> **Short:** [Remove a File From a Training Record](https://www.youtube.com/shorts/UVmzgd45_WI)

<!-- /video -->

Select the bin icon beside a file, then **Remove file** to confirm (or
**Keep it** to cancel). The file is deleted; the training record stays.

- A training officer can remove any file uploaded to the record.
- A member can remove only a file they uploaded themselves.
- A certificate that came with an approved self-report cannot be removed
  here: the approval rests on it. It has no bin icon.
- A voided record keeps all its files.

### Edge Cases

- A file over 25 MB is refused with "File too large. Maximum size is 25MB."
- The file's type is checked from its contents, not its name. A file of a
  type that is not allowed is refused even if it is renamed.
- A voided (cancelled) record cannot take a new file: "A voided training
  record can't take new attachments" _(2026-11-20)_.
- The certificate that came with an approved self-report, and any file on a
  voided record, cannot be removed from this panel. They leave only through
  the department's retention period (for a self-report's file), the member's
  anonymisation or permanent deletion. Other files can be removed as
  described in [Removing an Attachment](#removing-an-attachment-2026-11-21)
  _(2026-12-19)_.
- A file the retention period or the malware scan removed is listed as a note
  instead of a file: _"Certificate file removed under the department's
  retention policy on_ date _"_, or _"…removed by the malware scan on_ date _:
  it was found to be infected"_, with no **Download** and no bin icon
  _(2026-11-23)_.

![The Training History attachments dialog shows when the certificate was removed under the department's retention policy, with no Download option.](./images/02-178-certificate-removed-notice.png)

---

## Training Submission & Compliance Edge Cases

These are the less common situations in how submissions are handled, how
compliance is worked out, and how waivers affect requirements.

### Self-Reported Submission Processing

Officers set these in **Review Submissions → Settings** (**Self-Report
Configuration**).

| What happened                                                                | What it means / what to do                                                                                                                                                                                                                                                         |
| ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Require officer approval for submissions** is turned off                   | Submissions are approved straight away, with no officer review, and a training record is created on submit. One that any active requirement would credit still goes to an officer _(2026-12-22)_, and so does a certification, or an entry with certificate details or a category. |
| The hours are at or under **Auto-approve up to (hours)**                     | Approved straight away, even when approval is otherwise required, with the same exceptions as the row above.                                                                                                                                                                       |
| The entry has waited longer than **Approval deadline (days)** _(2026-12-23)_ | It is marked **Overdue** in **Pending Review**. The days count from when the member last sent it, so an entry returned and sent again starts over. Nothing is decided automatically.                                                                                               |
| The hours are over **Max hours per submission**                              | Refused: "One submission can hold at most _N_ hours." Submit again with corrected hours. With the setting empty, the form stops at 24 hours _(2026-12-23)_.                                                                                                                        |
| The training type is not one the department allows members to submit         | Refused: "Your department doesn't take _type_ by self-report."                                                                                                                                                                                                                     |
| A member edits a submitted (not yet decided) entry _(2026-12-08)_            | The same two limits apply to the new hours and type. Before, an entry could be edited past them once filed. A draft is still saved without checks; the limits apply when it is submitted.                                                                                          |
| An officer tries to decide a submission that was already decided             | Refused: the submission has already been reviewed.                                                                                                                                                                                                                                 |
| An older entry is not in **All Submissions**                                 | It shows the newest 100. Select **Show older submissions** for the rest _(2026-12-23)_.                                                                                                                                                                                            |

### Compliance Calculation

| What happened                                                                           | What it means                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| --------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The member's membership tier has **Exempt from training requirements** ticked           | The member's own training report shows no training requirements, and so do the Compliance Matrix, the dashboard, the profile card, My Training and the compliance reports, where the member reads **Not applicable** _(2026-12-22; before, only the member's own report followed the setting)_. If the tiers cannot be read, everyone is graded without exemptions and the report says so. _(2026-10-29)_ The tier is found from the member's **Membership status**, whatever their class, so an administrative or social Life member gets the Life tier's exemption _(2026-11-01)_. _(2026-12-26)_ With **Only members who don't ride** also ticked, as it is on the shipped Life tier, members of the tier who still ride are graded. |
| The membership tier is exempt from some training types                                  | The member is not graded on requirements of those types on any screen; other requirements still apply.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| The membership tier's settings cannot be read                                           | The member is treated as **not** exempt and must meet every requirement. Officers may see unexpected non-compliance for senior members; check the tier under **Members Admin → Settings → Membership Tiers**.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| A **Courses** requirement with no courses picked                                        | Nobody can meet it: it reads as not started (0%) until you pick the courses on the requirement.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| A **Certification** requirement                                                         | Credited through a course linked on the requirement, the training type, or the registry code at the start of the certification number. Older requirements also match by course name, but only for records completed before they were upgraded, and _(2026-11-04)_ only when the name is the same once capitals, spaces and punctuation are ignored. If nothing matches, the member shows non-compliant.                                                                                                                                                                                                                                                                                                                                 |
| A **Skills Evaluation**, **Checklist** or **Knowledge Test** requirement _(2026-11-04)_ | Credited through the requirement's training type. A requirement that existed when the 2026-11-04 upgrade was installed also matches a record completed by that day whose course name is the same as the requirement's (capitals, spaces and punctuation ignored); a newer record, or a newer requirement, never matches by name.                                                                                                                                                                                                                                                                                                                                                                                                        |
| A **Session Attendance** requirement _(2026-11-04)_                                     | Counts finalized, linked sessions the member attended, against the percentage of those held in the period since they joined. See [Session Attendance](#session-attendance-attend-a-share-of-the-linked-drills-2026-11-04).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| An **Every 2 Years** hours or courses requirement with an expired certification         | If the certificate expiring last among the records the requirement counts in its two-year window has lapsed, it reads **Expired** and progress goes back to 0, even with enough hours or courses, until it is renewed. A lapsed certificate on a record outside the window does not count against the member. My Training and the Compliance Matrix apply this the same way _(2026-11-21)_.                                                                                                                                                                                                                                                                                                                                             |
| The member joined before an **Exempt existing members** cutoff                          | The requirement does not grade that member anywhere. Join date is the hire date, else the date the account was created.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| The same, with a catch-up deadline not yet passed                                       | Shown as catching up, due on the deadline. It counts neither for nor against the member until the deadline passes; then it counts normally.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| The department has no requirements                                                      | Department compliance reads **Not set up** / "no requirements set up yet", not 100%.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| A **One Time** requirement                                                              | No date window: every training record the member has ever had counts. (**Every 2 Years** counts the requirement's year and the year before.)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |

### Waiver Behavior

| What happened                                 | What it means                                                                                                                           |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| A waiver covers only part of a month          | Decided by the department's **Months on leave** setting. Under **Full month (default)** any day excuses the whole month. _(2026-11-02)_ |
| A waiver covers 15 or more days of a month    | Under **15-day rule: half**, half the month is excused; under **15-day rule: proportional**, the share of its days on leave.            |
| A waiver covers fewer than 15 days of a month | Under **15-day rule: half**, the month is owed in full. Under the other two options it is still excused, in full or in part.            |
| A permanent waiver (no end date)              | Shows as **Permanent** and never ends.                                                                                                  |
| A leave of absence is turned off by an edit   | Its linked training waiver is turned off in the same save. Turning the leave back on restores it. Deleting the leave also removes it.   |
| A leave with an unusual leave type            | Its linked training waiver is typed **Other**. It still works.                                                                          |
| A leave with its linked training waiver       | Counted once, as the leave. It no longer reads as both months on leave and waived months. _(2026-11-13)_                                |
| A leave that does not waive training          | Excuses no training: the member owes the full target for those months. Before 2026-11-13 it still excused them.                         |

---

## Troubleshooting

| Problem                                                           | What to do                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ----------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "My training submission was rejected"                             | Read the reason in your notification. Fix the problem and submit again.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Hours are not counting toward a requirement                       | Check the record's course is linked to the right requirement, and that the record is approved.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| A yearly class is not counted (HIPAA, yearly training)            | Work through [When a Yearly Class Isn't Counted](#when-a-yearly-class-isnt-counted): the requirement's window, the course link and the provider's course matching, the freshness window, and the imported-credit setting.                                                                                                                                                                                                                                                                                                                                                               |
| An hours requirement shows no due date                            | This is intended for an hours requirement that rolls. It is a running count, so the card shows the months it counts and the upcoming list shows the hours still to go.                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Program progress does not update after a shift                    | A shift completion report must be filed. Automatic credit only works for enrolled members with matching requirement types.                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| The Compliance Matrix looks wrong                                 | Check the requirement's frequency and due-date type. Rolling periods count whole months ending with this one.                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| A member on leave still shows non-compliant                       | Check the leave of absence is active under **Members > Admin > Waivers**. Check the department's **Months on leave** setting: under a 15-day rule, a month with only a few days of leave is still mostly or wholly owed. Only requirements with a count are adjusted: hours, shifts, calls, and evaluated shifts, calls, transports and refusals.                                                                                                                                                                                                                                       |
| A leave was created but training was not adjusted                 | The leave may have been created with **Meeting Attendance & Shift Requirements** only. Its training waiver should appear on the Training Waivers tab. If it is missing, create a training waiver on the Waivers page.                                                                                                                                                                                                                                                                                                                                                                   |
| A duplicate training record warning                               | The Logbook spots records with the same member, the same course name (ignoring capitals) and a completion date within a day. Check the warning, then go ahead or skip the duplicate.                                                                                                                                                                                                                                                                                                                                                                                                    |
| The compliance card shows the wrong color                         | The colour is the member's standing on the Compliance Matrix: green is compliant, yellow at risk and red non-compliant, at the percentages set in Compliance Settings. A certification that is only expiring soon does not change it. Check each requirement's progress on the matrix.                                                                                                                                                                                                                                                                                                  |
| A certification alert was not received                            | Each alert stage (90, 60, 30, 7 days) is sent only once. If all stages have been sent, no more alerts come.                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| A rank shows as unrecognized                                      | Open Members Admin to see the rank check. Change the member's rank to one of the ranks set up in Settings.                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| You cannot see the Training module                                | Training is an optional module. Your administrator must turn it on in Settings > Modules.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| An outside integration is not syncing                             | Check the provider's settings and sync history, select **Test**, and check the user matching.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Recertification reminders are not sending                         | Check: (1) the certification has an expiry date; (2) a pathway's renewal window is set; (3) email is set up for your department. If all three are right, ask your system administrator to check the reminder schedule.                                                                                                                                                                                                                                                                                                                                                                  |
| The competency heat-map is out of date                            | It is read when the Competency tab opens. Switch away and back to see an evaluation recorded since.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Reordering said **Failed to reorder requirements**                | Moving a pipeline requirement up or down showed this, yet the order had changed. Fixed 2026-11-19: the new order was always saved; the error came from building the reply. Reload the pipeline to confirm the order, then carry on.                                                                                                                                                                                                                                                                                                                                                     |
| A linked course name was wrong                                    | Open **Curriculum → Course Links**, find it under **Recent links** and select **Undo**. Links made before 2026-11-19 are not listed; edit those records individually.                                                                                                                                                                                                                                                                                                                                                                                                                   |
| A member who has left is missing from a member list               | Pickers offer current members only (active or probationary). A record that already names a former member still shows them, usually marked "(former member)", and saves unchanged.                                                                                                                                                                                                                                                                                                                                                                                                       |
| An hours requirement shows a smaller figure than before           | Since 2026-11-20 the card leads with the monthly average ("6.9/6 hrs/mo avg"). The total is on the line beneath and still decides whether the requirement is met.                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Members got the same compliance email every day                   | That happened with rolling requirements before 2026-11-21. A rolling requirement now gets no deadline reminder and is listed in the non-compliance notice once.                                                                                                                                                                                                                                                                                                                                                                                                                         |
| The Compliance Report CSV changed its headers                     | Since 2026-11-21 the status columns are today's standing, as on the matrix; the hours and record columns carry the report period in their headers, e.g. **Total Hours (2026-01-01 to 2026-11-21)**. "Completed Courses" is now **Completed Records**.                                                                                                                                                                                                                                                                                                                                   |
| Course Links said "try again"                                     | Another officer was linking the same records at that moment. Nothing was linked; select **Link** again.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Effectiveness scores are not showing                              | Scores appear only once at least one evaluation has been submitted.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| A Training page shows _"…could not be loaded"_ with **Try again** | The list did not load, often a dropped connection; it is not empty. Select **Try again**. _(2026-12-08)_ Training Programs, External Training and its **Mappings** dialog, a record's **Files** dialog, the member's programs under **Apply this training toward a pipeline requirement**, and the Recertification, Competency, Instructors, Effectiveness and Multi-Agency tabs used to show a failed load as an empty list, or said the member "isn't enrolled in any active training program". The **Files** dialog also no longer offers **Upload certificate** on a voided record. |

---

## Recurring Training Sessions

Training sessions can repeat on a schedule, like events. You do not have to
create each session by hand for ongoing training such as weekly drills,
monthly CPR refreshers or quarterly hazmat reviews.

> **Recurring session or cohort?** A recurring session repeats **the same
> class**: the same subject and credit hours, again and again. If you have an
> ordered series of **different** classes that runs once (a recruit school:
> orientation, then SCBA, then ladders), you want a course cohort. See
> [Multi-Class Courses & Cohorts](#multi-class-courses--cohorts).

### Creating a Recurring Training Session

Select **Create Session** at the top of **Training Administration**, or open
**Training Administration → Records → Sessions**; **Events → Create Event** with the
type set to **Training** opens the same form. It is the **training-event
form**, in four steps: **Event Details**, **Training Info**, **Settings**,
**Review**, with its steps shown across the top. **Next** checks the step
and moves forward; **Previous** goes back. Steps 1 to 5 below are on **Event
Details**; the course is on **Training Info**. **Event Details** also sets
[how members attend](./04-events-meetings.md#virtual-and-hybrid-meetings) and,
for officers who can manage events,
[who can see the session](./04-events-meetings.md#restricted-events-who-can-see-an-event-2026-12-20)
_(2026-12-22)_.

> **Starting from a template** _(2026-11-20)_. While **Event Details** is
> open, **Start from a Template** above the form offers the department's
> active Training templates. Picking one fills the event's details and, when
> the template saved them, **Training Info**: the course, training type,
> credit hours, lead instructor and certification settings, and since
> 2026-11-23 the category, the program and phase, the requirement link,
> **Counts toward attendance** and the **Training completion** settings
> (**Counts toward certification requirements**, **Start an in-progress
> training record when members check in**, **Require sign-off** and its
> **Approval deadline (days)**). It replaces what was already typed. If the
> template's course is no longer in the Course Library, **Training Info**
> starts on **No course yet**; if its lead instructor is no longer a current
> member, **Lead instructor** starts empty. A category, program or requirement
> that is no longer active, or a phase no longer in its program, is left out.
> A note on **Training Info** says which. The session is still created; and if
> one of those lists failed to load, the template's choice is kept rather than
> dropped. Templates are made and edited under
> **Events → ⋯ → Event Templates**, or with **More → Save as Template** on a
> Training event's page (see
> [Templates](./04-events-meetings.md#templates)).

1. Give the session a **Title** and, if you like, a description. With no
   course chosen, the title is also what members' records are filed under.
2. Set the **Start Date & Time**. The time is three lists: hour, minute and
   AM/PM. Minutes can only be `:00`, `:15`, `:30` and `:45`.

![The start date/time control: a date field beside hour, minute and AM/PM dropdowns](./images/02-81-session-quarter-hour.png)

3. Use one of the **Quick Duration** buttons (1 hour, 2 hours, 4 hours, 8
   hours) to fill in the end time, or set the End Date & Time yourself. With
   no start time set, a button says "Set a start date first" instead.

![The Quick Duration row: 1 hour, 2 hours, 4 hours and 8 hours](./images/02-82-session-quick-duration.png)

4. Tick **Make this a recurring event** and choose from the **Repeats** list:
   - **Daily**
   - **Weekly**
   - **Every 2 Weeks**
   - **Monthly (same date)**
   - **Monthly (by weekday)**: adds **Which Occurrence** and **Day of Week**,
     so "2nd" + "Tue" gives the second Tuesday of each month
   - **Annually (same date)**
   - **Annually (by weekday)**: as above, plus a **Month** list
   - **Custom Days**: adds a row of weekday buttons to switch on and off

   Under **Duration**, set the date the series ends, or tick **Rolling
   12-month cycle** _(2026-11-11)_ to keep the series running a year ahead;
   each occurrence added later copies the training details and attendance
   links from the latest one. Add any **Exception Dates (dates to skip)**.

![The recurrence block with Monthly (by weekday) chosen: the series end date beside Rolling 12-month cycle, the 2nd Tuesday picked, and the Exception dates field](./images/02-83-session-recurrence.png)

5. Set the location, then select **Next**.
6. On **Training Info**, choose the course (see
   [Choosing the Course](#choosing-the-course-2026-11-11)): **No course
   yet** is selected at first; **From the Course Library** fills in the
   training type, credit hours, instructor, expiry and maximum attendees from
   the course and shows a card of what it took.

![Training Info's course choice on From the Course Library: a course picked and its details card underneath, noting that type, hours, instructor and expiry were filled from it](./images/02-80-session-course-autopopulate.png)

7. On **Settings**, set attendance, RSVP, check-in and reminders. A new
   Training event starts with RSVP off, check-in opening 60 minutes before and
   manual check-out off _(2026-11-11; the old Create Session form started with
   RSVP on, 15 minutes and check-out on)_. Then check **Review** and submit
   from the last step. Every section on **Review** has an **Edit** link back to
   its step. A save refused for a field goes back to the step holding it.

The Logbook creates one event for each occurrence, each with its own linked
training session. Each session takes its training type, credit hours and other
details from the form.

### Edge Cases

| What happened                                      | What it means                                                     |
| -------------------------------------------------- | ----------------------------------------------------------------- |
| You delete the parent event                        | The linked training session is deleted with it.                   |
| A time from imported data is not on a quarter hour | It is rounded to the nearest quarter hour.                        |
| The form fills in details from a course            | Nothing is locked. You can change any filled-in value.            |
| No start date is chosen                            | A Quick Duration button says "Set a start date first".            |
| An occurrence falls after **Repeat Until**         | It is not created.                                                |
| The course is changed later                        | Sessions already created keep the details they were created with. |
| No course is chosen                                | Records are filed under the event's title.                        |

---

## Skills Testing

The Training module includes **Skills Testing** for structured hands-on
(psychomotor) evaluations, the digital version of National Registry skill
sheets.

With Skills Testing, examiners can:

- choose a published skill sheet template (for example, "Patient Assessment —
  Trauma");
- score each step as the candidate performs it;
- track critical criteria that fail the test automatically;
- have pass or fail worked out from the scoring rules.

> **Any member can be the examiner.** Departments often use senior members as
> evaluators. Building templates stays with officers, and an official result
> only counts once a training officer **approves** it.

For a full guide, with a worked National Registry example, see
**[Skills Testing & Psychomotor Evaluations](./09-skills-testing.md)**.

![Skills Testing section within Training Administration showing the template list](./images/02-64-skills-testing-admin.png)

### A department runs one practical-skills system

Two tools record practical skills:

- **Skills Testing**: station sheets, scored step by step and approved by an
  officer;
- **Shift report sign-offs**: the shift officer ticks the skills a member
  showed on a shift report, which raises their competency level.

A department picks one, so officers always know which one counts.

**Where:** **Training Administration → Settings & Data → Practical Skills**.
**Who can do this:** training officers.

| Choice                     | What stays                                                                                       | What is hidden                                                                                                                                              |
| -------------------------- | ------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Skills Testing**         | Skill test templates and records, critical criteria, retest limits, results on My Training       | The skills list on shift reports, and the Skill Evaluations those skills match                                                                              |
| **Shift report sign-offs** | The skills list on shift reports, competency levels that rise with each sign-off, program credit | The Skills Testing menu item and search entries, the skills-test pages under Evaluations in Training Administration, and My Training's Skills Tests section |

**Skills Testing is the default.** A department that already had shift-report
sign-offs and had never run a skill test starts on sign-offs instead.

**Under Skills Testing, the shift report form shows no skills list**, and any
skills on a report record nothing. This is the one place this guide and the
[Skills Testing guide](./09-skills-testing.md) describe it; everything about
skills on shift reports applies only under **Shift report sign-offs**.

If the current setting cannot be loaded, the panel shows _"Failed to load
settings"_ with **Try again**, and offers neither choice nor **Save** until it
loads _(2026-12-01)_. Before, it offered a choice and **Save** against a
setting it had not read.

Changing the choice **deletes nothing**. The hidden system keeps what it
recorded and shows it again if you switch back. The Training Administration
page's skills-test approval row and its tests-passed figure follow the choice.
So does the **Evaluations** card on the Training Administration home: it
describes only what the area holds under your method.

**Under shift report sign-offs, no new skills test can be started**, practice
runs included. A link or bookmark to a Skills Testing page opens a short
explanation instead of the page. A test that was already under way when you
switched can still be scored and finished, and results already on file can
still be validated, released or voided. Members find their own past results on
**My Training** under **Past skills test results**; the section appears only for
a member who has some.

Under Skills Testing, the **Shift Reports** settings still let you edit the
**Observable Skills** list (**Feedback Defaults**) and the per-apparatus lists
in **Apparatus Skills**, but they do nothing. Each carries a note saying so,
with a link to the Practical Skills setting. The lists are kept and apply again
under sign-offs.

![Practical Skills under Settings & Data: Skills Testing marked Current, Shift report sign-offs chosen, and the confirmation saying nothing is deleted](./images/02-120-practical-skills-confirm.png)

---

## Training Record Categories & Virginia NCCR Standards

### Training Record Categories

Training records carry a **Training Category**. It appears on the Submit
External Training form and on the officer's review screen. Compliance groups
hours by it.

**The categories are your department's own**, not a fixed list. The list on
your form is whatever was set up for your department. There is no screen to
add or rename categories. The demo department has six:

| Category            | Code    | Covers                                      |
| ------------------- | ------- | ------------------------------------------- |
| Fire Suppression    | FIRE    | Fire suppression and prevention training    |
| Emergency Medical   | EMS     | Emergency Medical Services training         |
| Technical Rescue    | RESCUE  | Technical rescue training                   |
| Hazardous Materials | HAZMAT  | Hazardous materials response training       |
| Officer Development | OFFICER | Officer development and leadership training |
| Driver/Operator     | DRIVER  | Apparatus operation and EVOC training       |

Categories line up with state reporting rules, and are used where a
jurisdiction requires minimum hours in each category. Driver/Operator is its
own category on purpose, not folded into fire training. ISO scores
driver/operator hours against NFPA 1002 separately, so a department that files
pump training as fire training looks as if it did none.

![The Training Category dropdown on the submission form, listing the organization's categories](./images/02-84-record-category-field.png)

### NCCR Recertification Standards

The National Continued Competency Requirements (NCCR) model comes as **four
registries you can import**, one per National Registry provider level, so a
department imports only what it staffs:

| Registry      | Covers                                |
| ------------- | ------------------------------------- |
| **EMR**       | Emergency Medical Responder           |
| **EMT**       | Emergency Medical Technician          |
| **AEMT**      | Advanced Emergency Medical Technician |
| **Paramedic** | Paramedic                             |

Import them the same way as NFPA and Pro Board: on **Training Administration →
Curriculum → Requirements**, scroll past the requirements list to the **Import from Registry**
panel _(2026-11-04)_. Each
registry is its own button; then tick the requirements you want. Each registry
names its NCCR topic areas (Airway, Cardiology, Trauma, Medical, Operations)
sets a total hours target for the level, and sets a minimum number of hours in
each topic area. Importing also creates a training category for each topic area
in your department, so courses and sessions can be tagged to them, and brings in
the level's certification requirements (for example CPR/BLS).

![The Import from Registry panel on Curriculum → Requirements, with a button for NFPA, Pro Board and each NREMT level](./images/02-137-requirements-registry-import.png)

The registries are national ones; there is no Virginia-specific version. There
is no separate NCCR progress card. Track category minimums the usual way, as
requirements with an evaluation period, and see them on the Compliance
Matrix.

### EVOC Certification Levels

Emergency Vehicle Operations Course (EVOC) levels are recorded **per
apparatus**, on a member's operator record for that rig. They are not on the
member's profile or in this module. Set them under **Operations > Apparatus >
_(a rig)_ > Operators**. Each department sets up its own levels.

Each apparatus can name a required EVOC level. The Scheduling module checks
driver/operator assignments against it and, by default, blocks a member who
does not hold it. A chief can approve a time-limited driving exception, and a
department can turn off **Enforce EVOC for drivers** so the check only warns.

For how the check picks a member's level and what happens when it has expired,
see [Membership > EVOC Certification](./01-membership.md#evoc-certification).

A level can be linked to a training program. Completing the program lists the
member as an operator on every rig that level covers, and raises a lower level
they already hold there _(2026-12-23)_. See
[Apparatus > Operators](./06-apparatus-facilities.md#apparatus-operators).

### Edge Cases

| What happened                        | What it means                                                                                                                                                                                                             |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A training record has no category    | It is not counted toward requirements limited to a category.                                                                                                                                                              |
| A member has no EVOC level for a rig | By default they are blocked from the driver seat of that rig unless a chief has approved a driving exception. If the department has turned off **Enforce EVOC for drivers**, they can be assigned and a warning is shown. |

---

## Printing Training Records, Programs & Compliance

Three print pages give you paper copies of training data for audits,
regulatory filings, yearly reviews and member files.

### Printing a Member's Training History

1. Open the member's **Training History** page.
2. Select **Print Record** in the page header.
3. A new tab opens with a paper layout of the member's training records.

The printed record includes:

- the member's name and the date printed, with their overall compliance status.
  A member exempt from compliance prints **Exempt** in grey, as **Not
  applicable** does, not in the at-risk amber _(2026-11-21)_;
- a summary of Total Hours, Hours This Year, Active Certifications and Completed
  Courses;
- how many requirements are met, and how many certifications are expiring soon
  or expired;
- the member's program enrollments with status and progress;
- a table of certifications with number, issuing agency and expiry;
- every training record, with course, type, date, hours, instructor and status.

![Print layout for a member training history](./images/02-62-print-member-history.png)

### Printing a Training Program

1. Open **Training > Programs** and select a program.
2. Select **Print** in the page header.
3. A new tab opens with a paper layout of the program.

The printed program includes:

- the program's name, description, code and version;
- its structure, target position, time limit and the number enrolled, which
  counts active and on-hold members;
- a table of phases, and a table of every requirement with its phase and whether
  it is required;
- the enrolled members with status, progress percentage, enrollment and target
  dates and current phase.

Milestones are not printed.

![Print layout for a training program with phases and requirements](./images/02-63-print-program.png)

### Printing the Compliance Matrix

**Who can do this:** training officers.

1. Open **Training Administration → Overview → Compliance Matrix**.
2. Optionally pick a member class with the class switch (see
   [Compliance Matrix](#compliance-matrix)).
3. Select **Print** above the list.
4. A new tab opens with the compliance matrix laid out for paper.

The printed matrix includes:

- a summary of **Compliant**, **At Risk** and **Non-Compliant** members, and
  the number of **Requirements**, the same standing the screen shows;
- every member as a row, with their completion percentage, and the active
  requirements as columns. Requirement names wrap in full instead of being cut
  off;
- _(2026-10-27)_ **one table per member class** when you print with **All**
  chosen and the roster holds more than one class: **Operational Members**,
  **Administrative Members**, **Social Members**, and **Unclassified Members**
  for anyone whose class is not recorded, each with its member count. Each
  table has only the requirements that grade someone in that class. A roster
  of one class prints as a single table against every active requirement;
- _(2026-10-27)_ only the chosen class when you print with a class chosen. The
  subtitle reads, for example, "Operational Members — Compliance Matrix"
  instead of "Department-Wide Compliance Matrix", and **Requirements** counts
  only the requirements that grade that class;
- one mark per cell, explained in a key under the table: **✓** met, **◐** in
  progress, **✗** not started, **Exp** expired, **Due** an existing member
  before their catch-up deadline, **Exc** excused for the whole period and
  counted as met _(2026-12-01)_, **None held** a session requirement with no
  session held yet, and **—** only where the requirement does not apply to
  that member;
- _(2026-11-23)_ under the mark in a certification column, the date the
  member's certificate expires in short form (for example _3/14/27_), and a
  line in the key saying so. A certificate with no expiry date, or none on
  file, shows the mark alone;
- a **landscape** layout on letter-size paper;
- column headings repeated on every page when the matrix runs over several
  pages.

![The printed compliance matrix with All chosen: the summary counts, then an Operational Members table and an Administrative Members table, each with only the requirements that grade its members, and the key beneath](./images/02-65-print-compliance.png)

The print is useful for:

- **yearly training audits**: print the matrix at year end for your records;
- **regulatory filings**: give agencies printed proof of compliance;
- **officer reviews**: a paper overview for planning meetings;
- **insurance**: a record of department-wide training compliance.

### Edge Cases

| What happened                       | What it means                                                   |
| ----------------------------------- | --------------------------------------------------------------- |
| A member has no training records    | The records section is left out of the print.                   |
| A program has no enrollments        | The enrollment section is left out of the print.                |
| The matrix runs over several pages  | The column headings repeat on each page.                        |
| The browser blocks the print window | The page stays open. Press Ctrl+P (or Cmd+P on a Mac) to print. |

---

## Realistic Example: Completing a Probationary Training Program

<!-- video: 09-pipelines-officer-06-journey.mp4 -->
<!-- /video -->

This walkthrough follows **FF Alex Rivera**, a probationary firefighter at
Oakville Fire Department, through a 6-month training program run by **Capt.
Davis** (Training Officer). It shows enrollment, moving through phases, credit
from shift reports, outside certifications and graduation. Oakville records
skills with **Shift report sign-offs** (see
[A department runs one practical-skills system](#a-department-runs-one-practical-skills-system)).

### Part 1: Enrollment (March 25)

Capt. Davis opens **Training > Programs** and selects the "Probationary
Firefighter Program". It has 4 phases and 15 requirements. He selects
**Enroll**, searches for Alex Rivera, selects her, and enrolls her.

After enrollment, Alex's progress shows:

| Field            | Value                                 |
| ---------------- | ------------------------------------- |
| Program          | Probationary Firefighter Program      |
| Enrolled         | March 25, 2026                        |
| Overall Progress | 0%                                    |
| Phases           | 4, with Phase 1 marked "You are here" |
| Requirements     | 0 of 15 complete                      |

Alex sees her program on **My Training** under **Pipeline Progress**. **View
full progress** shows every phase at once.

> **Phases are not locked as a whole.** A member can work on any phase. What
> **is** locked is a single **requirement** set to wait for another one. It is
> greyed out and says what it is waiting for ("Locked until you finish
> Firefighter I Written Exam"). The current phase is marked **You are here**,
> and **Next milestones** at the top lists the phase completions still ahead.

![A member's program enrollment: overall progress, and every requirement grouped by phase with the locked ones marked](./images/02-105-program-enrollment-progress.png)

> **Why the count and the bar disagree.** The header shows two measures side
> by side. "7 of 13 requirements complete" counts requirements that are
> **finished**. The percentage beside it averages how far along **every**
> requirement is. A checklist four steps into six moves the bar but not the
> count, so the bar usually runs ahead. Both figures are right.

**Edge case: enrolling twice:** Later that week, Lt. Park tries to enroll Alex
in the same program. The picker shows her as already **Enrolled** and does not
let him select her. If a second enrollment reaches The Logbook another way, it
is refused with an error saying the member is already enrolled in this program. A member can have only
one active enrollment per program.

### Part 2: Phase 1, Orientation (March 25 – April 5)

Phase 1 asks Alex to complete 4 orientation tasks, each done a different way:

| #   | Requirement               | How it is completed                  | Hours |
| --- | ------------------------- | ------------------------------------ | ----- |
| 1   | Department History Course | Submitted by the member              | 2     |
| 2   | SOPs Review               | Submitted by the member, with a file | 3     |
| 3   | Facility Tour             | Marked complete by an officer        | 1     |
| 4   | Radio Procedures          | Marked complete by an officer        | 1     |

**Training Alex submits (requirements 1 and 2):**

Alex opens **Training > Submit Training**, types "Department History", sets
2 hours, and selects **Submit Training**. The record waits for review. Capt.
Davis sees it in **Training Administration → Records → Submissions to Review**, checks
the details, ticks **Apply this training toward a pipeline requirement**, picks
the program and "Department History Course", and selects **Approve**. Alex's
hours count from then on. Approval alone would file the record but would not move
the program requirement.

For the SOPs Review, Alex submits but forgets to attach the signed
acknowledgment form. Capt. Davis notices and selects **Request Revision** with
the note "Please upload your signed acknowledgment form." Alex sees the note at
the top of Submit Training, selects **Fix and Resubmit**, attaches the PDF and
submits again. Capt. Davis approves it, applying it to "SOPs Review" the same
way.

**Requirements an officer marks complete (3 and 4):**

After walking Alex through the facility tour, Capt. Davis opens the program's
**Enrollments** tab, selects Alex, and selects **Mark complete** on "Facility
Tour". He does the same for Radio Procedures once Alex shows she can do it.

After all four are done:

| Measure          | Value                           |
| ---------------- | ------------------------------- |
| Phase 1          | 100% (4 of 4 complete)          |
| Overall Progress | 27% (4 of 15 complete)          |
| Current phase    | Phase 2, moved on automatically |
| Total hours      | 7                               |

Alex moves on to Phase 2 (Basic Skills) automatically because everything in
Phase 1 is complete. No officer action is needed unless the phase is set to
**Require officer approval to advance**.

### Part 3: Phase 2, Basic Skills via Shift Reports (April – June)

Phase 2 covers fireground skills seen during regular shifts. Over 12 shifts,
shift officers file completion reports recording the skills Alex showed. Each
approved report that shows a skill is recorded as a sign-off and raises Alex's
competency level for it. A skills requirement is not completed by the count:
Capt. Davis reviews the sign-offs and selects **Mark complete** on it.

**How shift reports credit requirements:**

After each shift, the shift officer closes out the shift, which creates a draft
report for each trainee. The officer then finishes Alex's report, scoring the
skills she showed from 1 to 5. When the report is submitted and approved, The
Logbook records a sign-off for each skill ticked as demonstrated and moves the
matching Phase 2 requirements to In Progress.

**Progress after 12 shifts** (a summary of the example, not a screen):

| Requirement       | Sign-offs done | Scores    | Status                                  |
| ----------------- | -------------- | --------- | --------------------------------------- |
| Hose Operations   | 3              | 2 → 3 → 4 | Marked complete by Capt. Davis          |
| Ladder Operations | 3              | 2 → 3 → 3 | Marked complete by Capt. Davis          |
| SCBA              | 3              | 3 → 4 → 4 | Marked complete by Capt. Davis          |
| Forcible Entry    | 2              | 3 → 3     | In Progress, waiting for a third report |
| Search & Rescue   | 3              | 3 → 3 → 4 | Marked complete by Capt. Davis          |
| Ventilation       | 3              | 2 → 3 → 4 | Marked complete by Capt. Davis          |

There is no separate phase page and no chart of scores. A member's phases
appear together on their progress page, each requirement with a percentage
and a bar. A skill's score history is on the member's skill sign-offs.

**Edge case: a call type no requirement names:** On April 18, Engine 1
responds to a carbon monoxide alarm. The shift's 2 hours count toward Alex's
hours requirements. The "CO Investigation" call does not count toward any
calls requirement, because none names that call type.

**Edge case: skill not ticked as shown:** On May 3, Lt. Park files a report
saying Alex did ladder work, but forgets to tick the skill as demonstrated.
The skill is not credited. Only skills ticked as demonstrated count.

### Part 4: Phase 3, EMS Certifications (June – July)

Phase 3 has 3 requirements:

| #   | Requirement            | How it is completed                                        |
| --- | ---------------------- | ---------------------------------------------------------- |
| 1   | CPR/AED Certification  | Outside certificate, submitted                             |
| 2   | First Responder Course | Submitted by the member (40 hrs)                           |
| 3   | Patient Assessment     | Shift report sign-offs, then marked complete by an officer |

**Outside certification (requirement 1):** Alex already holds CPR/AED from a
previous employer. She opens **Training > Submit Training**, enters the
course, ticks **This training earned a certification**, adds the dates, and
attaches the certificate PDF. Capt. Davis approves it and applies it to the
Phase 3 CPR/AED requirement.

**Course (requirement 2):** Alex finishes a 40-hour First Responder course at
the community college. She submits it with 40 hours and the completion
certificate. Capt. Davis approves it and applies it to the First Responder
requirement.

**Shift report sign-offs (requirement 3):** On two medical calls in June, shift
officers record Alex's patient assessment in their reports. Each approved report
adds a sign-off and raises her competency level; once Capt. Davis is satisfied he
selects **Mark complete** on the requirement.

Phase 3 is now 100% complete, and Alex moves on to Phase 4.

**Edge case: certification expiring soon:** Alex's CPR/AED card expires in
September. It appears on **Expiring Certs**, and on her list of upcoming
expirations. If your department has turned on **Email members when a certification is close to expiring**, Alex gets an in-app and email alert at 90 days before expiry. The
warning does not lower her compliance: the certification counts as met until the
day after it expires.

### Part 5: Phase 4, Live Fire & Graduation (August – September)

Phase 4 has 2 final requirements:

| #   | Requirement      | Target           | How it is completed                 |
| --- | ---------------- | ---------------- | ----------------------------------- |
| 1   | Supervised Hours | 40 hours         | Counted from approved shift reports |
| 2   | Officer Sign-Off | Final evaluation | Marked complete by an officer       |

**Supervised hours:** The Logbook adds up the hours on Alex's approved shift
reports. By late August she has 40.5 hours from 18 reports. The requirement
shows 100%. Nobody types anything in.

**Officer sign-off:** Capt. Davis holds a final evaluation with Alex, reviews
her work across all phases, and marks the sign-off requirement complete.

**Program completion:**

| Measure          | Value                              |
| ---------------- | ---------------------------------- |
| Overall Progress | 100% (15 of 15 complete)           |
| Program Status   | Completed                          |
| Total Hours      | 98.5                               |
| Duration         | March 25 – September 12 (171 days) |

Alex's **Membership status** can now be moved from **Probationary** to
regular, **Active Member** on the shipped tier ladder (see
[Member Class and Member Status](./01-membership.md#member-class-and-member-status)).
The Compliance Matrix shows her green on every requirement.

> **A finished program leaves the dashboard.** The enrollment card on My
> Training lists only **active** enrollments, so a program drops off when it is
> completed. Check a completion on the enrollment itself, or on the Compliance
> Matrix.

**Edge case: not enough hours:** If Alex had only 38 of the 40 supervised
hours, the requirement would show 95% (38 of 40). Capt. Davis would schedule
more supervised shifts.

**What happened automatically, and what needed a person:**

| What                              | How       | Started by                                 |
| --------------------------------- | --------- | ------------------------------------------ |
| Moving to the next phase          | Automatic | Everything in the phase complete           |
| Shift report hours, calls, skills | Automatic | Approved shift completion reports          |
| Approving submitted training      | Officer   | Review in Submissions to Review            |
| Crediting an outside certificate  | Officer   | Review of the uploaded certificate         |
| Stopping a second enrollment      | Automatic | The Logbook's own check                    |
| Final sign-off                    | Officer   | Officer marks the requirement complete     |
| Changing membership status        | Officer   | Administrator change on the member profile |

---

## Realistic Example: Running a Quarterly Training Drill

This walkthrough follows **Lt. Santos** (Training Officer) as he plans and runs
a department-wide, multi-company drill at Oakville Fire Department. It uses
Events, Training, Scheduling, Inventory and Apparatus together. Oakville
records skills with **Shift report sign-offs**.

### Part 1: Planning (2 Weeks Before)

Lt. Santos opens **Events > Create Event** and fills in the drill:

| Field                | Value                                                 |
| -------------------- | ----------------------------------------------------- |
| Title                | Q2 Structural Fire Drill — Acquired Structure         |
| Event Type           | Training                                              |
| Recurring            | No                                                    |
| Date                 | Saturday, June 13, 2026                               |
| Time                 | 08:30 – 12:30                                         |
| Location             | 415 Industrial Pkwy (acquired structure)              |
| RSVP Required        | Yes                                                   |
| RSVP Fields          | Dietary restrictions, accessibility needs (for lunch) |
| Maximum Participants | 30                                                    |

Choosing **Training** opens the step-by-step training-event form, with what he
has typed carried over. On **Training Info** he picks the "Structural
Firefighting Operations" course **From the Course Library**, with 4 credit
hours, so finalizing attendance gives everyone training credit (see
[Linking a Session to What It Counts Toward](#linking-a-session-to-what-it-counts-toward)),
and saves the event.

The drill falls on Shift B's duty day. Lt. Santos tells Shift B's officer, so
the members on duty know they are expected at both.

### Part 2: Scheduling & Equipment (1 Week Before)

**RSVPs:** Members are notified and reply in the app. Over the week, 28 of the
30 places fill. Lt. Santos sees the RSVP list on the event page's **Attendance** tab, including
dietary notes (3 vegetarian, 1 gluten-free) and one accessibility request (a
ground-level staging area).

**Crews:** Lt. Santos sets up shifts for the drill and splits the 28 members
across the 3 apparatus:

| Apparatus | Members                  | Focus                                          |
| --------- | ------------------------ | ---------------------------------------------- |
| Engine 1  | 8 members                | Pump ops, hose advancement, hydrant connection |
| Engine 3  | 8 members                | Search & rescue, ventilation, RIT              |
| Ladder 1  | 10 members + 2 observers | Aerial ops, ground ladders, ventilation        |

**Equipment:** Lt. Santos signs out the training equipment in Inventory:

| Item                    | Quantity   | How it goes out             | Due back       |
| ----------------------- | ---------- | --------------------------- | -------------- |
| SCBA units              | 6          | Temporary (same-day return) | June 13, 16:00 |
| Thermal imaging cameras | 2          | Temporary (same-day return) | June 13, 16:00 |
| Attack hose (1.75")     | 12 lengths | Issued from stock           | June 13, 16:00 |

> **Choosing Temporary.** Serialized gear such as the SCBA units goes out from
> **Quartermaster > Member Gear**: open the member and select **Hand out**. Under **Intended duration**, choose
> **Temporary loan** (or **Temporary assignment**, for gear held through a
> posting) and set the **Expected return**. Assigning one item from its own
> page asks **Permanent** or **Temporary** after you pick the member;
> Temporary asks for a return date. Stock items such as the hose are issued
> from stock either way.

**Edge case: equipment out of service:** SCBA unit #14 is marked as in
maintenance after a failed inspection, so it is not available. Lt. Santos
takes SCBA unit #22 from another station instead.

### Part 3: Drill Day Check-In (Morning)

Members arrive at 07:30. Lt. Santos has the event's QR code open on a
tablet at staging.

**QR check-in:** Members scan the code on the tablet with their phones. Each scan records their arrival time.

By 08:15, 24 of the 28 have checked in. Two more arrive by 08:20 and scan in.

**Checking someone in by hand:** At 08:25, FF Thompson arrives with a broken
phone camera. Lt. Santos opens the event's check-in list on his tablet, finds
Thompson, and checks him in.

Final attendance at 08:30: 27 present out of 28. FF Garcia, one of the two
observers, called in sick.

### Part 4: Drill Execution & Documentation

The 4-hour drill runs from 08:30 to 12:30 in 3 rotations of about 75 minutes,
with 15-minute changeovers.

| Rotation | Time        | Engine 1                           | Engine 3                | Ladder 1                        |
| -------- | ----------- | ---------------------------------- | ----------------------- | ------------------------------- |
| 1        | 08:30–09:45 | Hydrant connection & supply line   | Primary search drill    | Ground ladder deployment        |
| 2        | 10:00–11:15 | Interior attack (hose advancement) | RIT activation & rescue | Aerial operations & ventilation |
| 3        | 11:30–12:30 | Overhaul & salvage                 | Ventilation (PPV setup) | Roof-level ventilation          |

Two simulated structure-fire scenarios are run. The apparatus officers note
each trainee's skills, scores and areas to improve. These notes go into the
shift reports afterwards.

### Part 5: Post-Drill Reports (Same Evening)

After the drill, Lt. Santos finalizes the event's attendance, which credits
everyone the 4 hours of "Structural Firefighting Operations". The three
apparatus officers then file shift completion reports for their crews.

Each officer starts from the drill shift. The form fills in the date, hours and
crew, and the officer adds each trainee's evaluation.

**Engine 1 officer: 8 trainees:**

| Trainee  | Skills shown                    | Score | Hours  |
| -------- | ------------------------------- | ----- | ------ |
| Rivera   | Pump ops, hydrant connection    | 4     | 4      |
| Chen     | Hose advancement, nozzle work   | 3     | 4      |
| Okafor   | Hydrant connection, supply line | 3     | 4      |
| (5 more) | Various fire skills             | 3–4   | 4 each |

**Engine 3 officer: 8 trainees:** search and rescue, ventilation and RIT
activation. All 8 get 4 hours.

**Ladder 1 officer: 10 trainees:** aerial operations, ground ladder throws and
roof ventilation. All 10 get 4 hours.

**The result:**

| Measure            | Value                                       |
| ------------------ | ------------------------------------------- |
| Reports filed      | 26 (one per trainee; the observer has none) |
| Credit hours each  | 4                                           |
| Total hours logged | 104 before the correction below, 102 after  |
| Linked course      | Structural Firefighting Operations          |

![The Crew summary table on Scheduling > Shift Reports: one row per crew member with report count, hours, calls and average rating](./images/02-90-crew-summary-table.png)

There is no table for one drill. **Scheduling > Shift Reports** totals the
reports per crew member (Crew member, Reports, Hours, Calls and average
rating), and the individual reports are in the **Review Queue** beside it.

**Edge case: leaving early:** FF Patel leaves at 10:30, during
Rotation 2, because of a family emergency, so she trained 2 of the 4 hours. Before finalizing, Lt.
Santos uses **Edit Times** to set her real time, and the Ladder 1 officer
changes her report to 2 hours. She is credited 2 hours, and her compliance
reflects the partial credit.

### Part 6: Follow-Up

**Equipment returns:** Lt. Santos checks the equipment back in through
Inventory:

| Item                    | Returned   | Status            |
| ----------------------- | ---------- | ----------------- |
| SCBA units              | 6 of 6     | All returned      |
| Thermal imaging cameras | 2 of 2     | All returned      |
| Attack hose             | 12 lengths | Returned to stock |

**Edge case: damaged equipment:** SCBA unit #09 comes back with a cracked
facepiece lens. Lt. Santos changes its condition and adds a maintenance note:
"Facepiece lens cracked during Q2 drill; needs replacement before next use."
See the Inventory guide for how a unit is taken out of service and returned.

**Compliance:** Once the reports are approved, Lt. Santos opens **Training
Administration → Overview → Compliance Matrix** and switches to **By requirement** to
look at "Structural Firefighting":

| Before the drill               | After the drill  | Change |
| ------------------------------ | ---------------- | ------ |
| 14 members green (compliant)   | 26 members green | +12    |
| 8 members yellow (in progress) | 0 members yellow | −8     |
| 4 members red (non-compliant)  | 0 members red    | −4     |

Twelve members who were yellow or red on "Structural Firefighting" are now
green, thanks to the 4 hours from the drill.

**Drill figures:** The event page has no summary panel for a drill. Worked out
by hand, this drill's figures are:

| Measure            | Value                                |
| ------------------ | ------------------------------------ |
| Attendance rate    | 96% (27 of 28 who replied)           |
| Average hours      | 3.9 per trainee (one 2-hour partial) |
| Total participants | 27 (26 trainees and 1 observer)      |
| Skills sign-offs   | 78 (about 3 per trainee)             |
| Apparatus used     | 3 (Engine 1, Engine 3, Ladder 1)     |

The department-wide events analytics page (from the Events page's menu) shows attendance trends across
all events. An event's own analytics page reports QR check-in activity (scans,
success rate and devices), not hours or skills.

For the state fire marshal, Lt. Santos prints the Compliance Matrix and exports
the **Member Records (All Members)** PDF for the quarter from **Training Administration
→ Program Management → Reports**.

---

## Member Performance Evaluations

<!-- video: 16-training-04-evaluations.mp4 -->
<!-- /video -->

_Added 2026-11-02._ A periodic, signed review of a member (a probationary
review, an annual review) that is separate from the per-shift **Shift
Evaluations** above. The department builds the form once, drafts one evaluation
per member for a review period, and each person completes their part in turn.

### Where things are

| You are...                | Go to                                                                                     |
| ------------------------- | ----------------------------------------------------------------------------------------- |
| Setting up forms, periods | **Evaluations → Templates & periods** (`evaluations.configure` or `evaluations.manage`)   |
| Drafting and conducting   | **Evaluations → Evaluations I conduct** (**All evaluations** for `view_all` and `manage`) |
| A member reading your own | **Evaluations → My evaluations** (every member), with your figures for this period        |

The navigation carries one **Evaluations** entry for everyone. It opens **My
evaluations**, and a strip across the top offers **Evaluations I conduct** (or
**All evaluations**) and **Templates & periods** to those who hold the matching
permission. A member with no evaluation permission sees no strip. **Reports**
no longer lights up while you are on an evaluation page.

_(2026-11-04)_ The strip's links carry a count when something is waiting:
**My evaluations** shows how many of your own evaluations are waiting on you,
and the conduct list how many of those you can see there are overdue. On a
tablet or computer the strip names the page you are on, so the page's large
title is not repeated above it; on a phone the title still shows. On
**Templates & periods**, **New review period** (evaluation managers) and **New
template** (those who configure evaluations) are at the top of the page,
beside the title, not in the Templates and Review periods sections below.

**First-time setup.** A chief opening an empty evaluations area gets a **Getting
started** checklist, a **preview** of how the form will look to the member, the
evaluator and the officer, and three starter templates: an **Annual Member
Evaluation** (graded by section _(2026-11-04)_: each section's ratings give a
score out of 5 and a grade, and the sections' weights, adding to 100, give the
overall; with suggested ratings from training hours, required training and
meeting attendance), an **Annual Evaluation with Officer Sections**
_(2026-11-20)_ and a **Probationary Check-in**.
Choosing a starter fills the first draft, and each publishes as it stands.
_(2026-11-21)_ Both annual starters now open their **Development** section
with a **Last year's goals** item, and the check-in opens its **Next steps**
with **Since the last check-in** (see
[Rating last year's goals](#rating-last-years-goals-2026-11-21)). Templates
made from a starter before then are unchanged; add the item in the builder if
you want it.

**The officer starter** _(2026-11-20)_ is the annual form with a fourth,
officer-only section, **Leadership and supervision**: crew leadership,
developing members, and administrative duties (crew leadership shows the
member's positions held, and administrative duties their administrative
hours). Because the Logbook cannot know which of your ranks are officers,
choosing it adds an **Officer ranks** list of tick boxes to the **New
template** dialog, and **Create and open builder** stays greyed out until you
tick at least one. Members holding a ticked rank get the
leadership section; everyone else is graded on the other three sections alone,
which keep nearly the plain annual form's weights. If your department has no
ranks set up yet, the dialog says so; set ranks up first. You can change the
ranks later in the builder. _(2026-12-03)_ If the ranks cannot be loaded, the
dialog says so with **Try again**.

**Builder fixes** _(2026-12-03)_:

- A rank deleted after the form named it stays ticked under **Ranks that
  receive officer-only sections**, marked **(no longer defined)**. Untick it,
  or the form will not save; it used to be hidden, so there was nothing to
  untick.
- An approval step whose position has been deleted reads **Choose a
  position…** instead of silently showing the first position. Pick one before
  saving.
- On **Preview**, **Download PDF** with a member chosen always asks first
  (**Download with a member’s figures?**), even if that member's preview
  failed to load.
- Refreshing or closing the tab with an unsaved edit on **Details & matching**
  now asks first. _(2026-12-22)_ So do the links on the page itself, such as
  **Templates & periods**. The sidebar still does not ask, so save before you
  use it.

_(2026-12-05)_ The preview PDF lets a section run on to the next page between
two items, instead of moving the whole section and leaving most of a page
blank. A section's heading stays with its first item. A signed evaluation's
PDF keeps a section on one page when it fits; since 2026-12-18 one that does
not runs on under a "(continued)" heading too (see step 3 of the workflow
below).
_(2026-12-07)_ A page a section runs onto opens with the section's heading
again, marked "(continued)", so a reader knows which section the page carries
on. An item is split only when it is too long to fit on a page of its own, and
the page it spills onto is headed "(continued)" too. Before, that page had no
heading.

![The New template dialog with Annual Evaluation with Officer Sections chosen as the starter: the Officer ranks tick boxes, none ticked yet, and Create and open builder greyed out until one is](./images/02-147-evaluation-officer-starter.png)

![The Annual Member Evaluation builder shows a section weight and the item's weight within the section](../../wiki/images/evaluations-template-builder.png)

### How an evaluation moves

1. **Draft.** A manager (`evaluations.manage`) or conductor drafts it. If a
   manager does not name an evaluator, the member's current supervisor
   (**Reports To**) is used when they hold `evaluations.conduct`; otherwise the
   manager is the evaluator. **Draft a review period** previews every current
   member with the form and evaluator that would be used (or why they are left
   out), lets you untick people, then drafts the rest; a member who cannot be
   drafted is reported and the others still go ahead (500 at most).
   _(2026-11-24)_ **New evaluation** has a **Form** choice. Left at
   **Matched to the member's class and status**, the form is chosen for you;
   pick one when no form fits the member, or when two fit equally well (both
   used to stop the draft with no way round). Only current members, Active or
   Probationary, can be drafted for or named as the evaluator. In **Draft a
   review period**, the note saying why **Draft** is greyed out (a ticked
   member with no evaluator) now sits beside the button, not at the foot of
   the list.

   ![Draft a review period shows an eligible member and one excluded because their evaluation already exists](./images/02-229-evaluation-draft-exclusions.png)

2. **Self-evaluation, evaluator, calibration.** Each part is filled in on the
   evaluation page. Every item shows the member's figure and a suggested rating;
   a rating that departs from the suggestion needs a reason, and some levels need
   an example. _Updated 2026-12-07:_ beside **Suggested:** the evaluator sees
   the range of the form's scoring rule the figure fell in, for example "the
   form's rating for 40 h or more". The words come from the form's scoring
   rule, so you no longer need to open the form builder to see why a figure
   earns its rating. An evaluation whose figures were taken before 2026-12-07
   shows the range once someone selects **Update figures**. _Updated
   2026-12-17:_ under the suggestion the form now lists every range of that
   rule with the rating each gives, lowest first, and shows the member's own
   range highlighted. An evaluation whose figures were taken before 2026-12-17
   shows the list once someone selects **Update figures**. _Updated 2026-11-10:_ the **Training session attendance** figure
   now counts only the sessions linked to the member's session-attendance
   requirement, uses finalized attendance, and leaves out every session a
   waiver or leave excuses (a member who came anyway is credited). It is a
   percentage for the review period, no longer a met / not met verdict, and
   reads "unavailable" when no single requirement applies to the member. Evaluations opened before the change keep
   the old figure until someone selects **Update figures**.
   _(2026-11-24)_ **Update figures** saves your unsaved answers first; it
   used to throw them away and save nothing. Answer, comment and reason boxes
   stop at 5,000 characters, the most a save accepts. Leaving the page, or
   opening another evaluation from **Last review** or **Review history**,
   with unsaved changes asks you first.
   At calibration the reviewer (a holder of `evaluations.view_all`, or the
   person a manager named on the step, never the evaluator) may **tick the
   evaluator's items to revisit** (ticks only, no notes). The evaluator is told items are flagged;
   the member sees the ticks once the evaluation is released to them.
   _(2026-11-24)_ While calibration is open, the evaluator is not reminded
   and their step is not reported overdue: the evaluation reads as waiting
   on calibration, whose due date is the one that counts.
   _(2026-11-14)_ Three more figures can be added to a template's items:
   **events attended by type** ("Training: 12 events"; a count, since not
   every event is one a member is expected at), **certifications expiring
   soon** (held at the end of the period and expiring within 90 days after
   it) and **field shift evaluation averages** (the average on each shift
   evaluation form, with how many, e.g. "EMT Shift Evaluation: 3.4 / 4 (12
   evaluations)"). These three are lists, so they are shown but not scored.
   In the builder, a figure from a module or setting your department has
   turned off (Training, Scheduling or call tracking) reads **(turned off)**
   and says why once chosen. If a scoring rule's bands leave a gap, the
   builder lists the values that would get no suggested rating, including
   exactly 100% when a percentage band stops at 100. The PDF's list of
   left-out dates (leave and gaps in membership) now prints dates like the
   rest of the page (Aug 10, 2026); PDFs already frozen are unchanged.
   _(2026-12-19)_ Two figures read the member's
   [event attendance requirements](./08-admin-reports.md#event-attendance-requirements-2026-12-19)
   ("3 community outreach events a year"): **Event attendance
   requirements** lists each requirement and period that overlaps the
   review, with the count, the target and whether it was met (a list, so
   shown but not scored), and **Event attendance requirements met** is the
   share of those periods met, which can carry a scoring rule. A period
   still open and not yet met is left out of the share, as is one the member
   joined too late to owe. A member with no requirement reads
   "unavailable". The figures are the ones the member's profile shows; a
   period is counted whole, so a leave of absence does not lower its target.

   ![The evaluator’s form shows the member’s figures, the suggested rating, and the step list](../../wiki/images/evaluations-in-progress.png)

   ![Training participation shows the training hours and Suggested: Outstanding for 40 hours or more](./images/02-202-evaluation-suggested-range.png)

   ![Complete calibration with Training participation ticked for review](./images/02-219-evaluation-calibration-flags.png)

   ![The evaluator’s Training participation item displays Flagged at calibration](./images/02-228-evaluation-calibration-mark.png)

3. **Approvals and signing.** The approving position signs; the member
   acknowledges receipt or refuses with a reason. Signing asks you to re-verify
   your session and type your own name. The last signature finalizes the
   evaluation and freezes a **PDF** on the department letterhead, numbered
   "Page X of Y" in its footer _(2026-11-20)_.
   _(2026-12-07)_ An answer, summary or reason close to the character limit
   (5,000 for an answer, 2,000 for a sign-off or amendment reason) is now
   carried on to the next page. Before, such long text stopped the PDF being
   made at all, and **Download PDF** failed. An evaluation affected by this
   gets its PDF the next time someone downloads it.
   _(2026-12-18)_ The signed PDF is often handed round as loose pages, so
   every page now says what it carries. A section that fits a page stays on
   one; a longer one (a long form section, a summary with a long comment, many
   signatures) runs on, and each later page opens with the section's heading
   marked "(continued)". In **Signatures** and **Amendments** a row is broken
   only when it is too tall for any page; a row that would not fit at the foot
   of a page moves whole to the next. A reason that does run past a page
   repeats its step and signer (or revision and author), marked "(continued)",
   on each later page.
   _(2026-11-16)_ **The evaluator never calibrates or approves their own
   evaluation, and nobody signs two approvals on one evaluation**, even when
   they hold the approving position. See
   [Naming who takes a step](#naming-who-takes-a-step-2026-11-16) for a
   department where that leaves nobody to sign.

   ![The member can acknowledge receipt or refuse, and must type their own name to sign](./images/02-222-evaluation-acknowledge.png)

4. **Member's response.** For 30 days (the form's setting) after finalization the
   member may write a response: **Save draft** (only they see it), then
   **Submit response** (final). A second PDF carries the response; **Signed PDF,
   without response** downloads the original.

   ![A finalized evaluation shows the written response and both PDF download buttons](./images/02-227-evaluation-response-pdfs.png)

   _(2026-12-07)_ Once a draft is saved, **Discard draft** throws it away. It
   asks first (**Discard your draft response?**, with **Keep it** and
   **Discard draft**), and also clears anything typed since the last save.
   Nobody else has seen a draft, and you can still write a new response until
   the window closes. Before, a saved draft could be replaced but never
   removed.

   ![Discard your draft response? over the member's saved draft, with Keep it and Discard draft](./images/02-182-evaluation-discard-draft-response.png)

5. **Amending.** An evaluations manager may reopen a finalized evaluation with a
   written reason (not their own). It becomes a new revision: the evaluator's
   part returns as a draft with their earlier answers, and calibration,
   approvals and acknowledgement run again. The figures stay as they were
   first taken, and **Update figures** is not offered _(2026-12-28; before,
   it replaced them with today's)_. The earlier text and PDF are
   **not kept**; the reason and who amended it are shown on the evaluation and
   printed in the next PDF. _(2026-12-05)_ Because amending throws away the
   signed PDF and any response, you are asked to confirm your identity
   (password, passkey or authenticator) before it goes ahead, as for
   deleting. A manager who signs in only through Google or Microsoft and has
   no password or MFA cannot confirm, and must enroll in MFA first.

   ![Amend this evaluation? explains what is replaced and asks for a reason](./images/02-220-evaluation-amend.png)

   ![The Amendments panel shows the revision, date, and reason](./images/02-226-evaluation-amendments-panel.png)

6. **Deleting.** Only the Chief (`evaluations.delete`) can delete, with a reason
   and a re-verified session. A record of who, when and why is kept and shown
   under **Removed evaluations**; the member is emailed without the reason.
   _(2026-11-24)_ After deleting, you go back to the page the evaluation's
   own back link names (**My evaluations**, the conduct list or **My
   crew**), not always the conduct list, which `evaluations.delete` alone
   cannot open.

   ![Delete this evaluation? explains the permanent removal and asks for a reason](./images/02-221-evaluation-delete.png)

   ![All evaluations filtered to Complete, with a separate Deleted evaluations record and its reason](./images/02-225-evaluation-removed-list.png)

A PDF frozen before 2026-11-20 keeps its old "Page N" footer; only PDFs made
from then on read "Page X of Y".

### Naming who takes a step _(2026-11-16)_

<!-- video: 8dw-naming-who-takes-a-step-vertical.mp4 -->

> **Short:** [When the Only Captain Wrote the Review](https://www.youtube.com/shorts/tG3LNkMGlqo)

<!-- /video -->

Because the evaluator can no longer calibrate or approve their own evaluation,
a small department can end up with nobody eligible for a step: the only Captain
wrote the evaluation, and the approval step is the Captain's. An evaluations
manager (`evaluations.manage`) fixes that on the evaluation itself:

1. Open the evaluation. In its list of steps, an approval or calibration step
   that is not yet done shows **Assign** (or **Change**, if someone is already
   named).
2. In **Who takes "…"**, choose a member under **Completed by**. The list
   leaves out the member, the evaluator and, on an approval, anyone who signed
   another approval on this evaluation.
3. Select **Assign** and confirm your identity.

The step then reads **Assigned to** _name_. That person is the only one who can
complete the step on this evaluation, in place of the position's holders (or,
for calibration, the `evaluations.view_all` holders). They can read the
evaluation as an approver does, and are emailed straight away if the step is
already open. To hand the step back, choose **No one named** (it reads "No one
named: the holders of the step's position", or for calibration "anyone who may
read every evaluation") and select **Hand back**, which asks you to confirm
your identity in the same way. Each change is recorded in the audit log. An amendment starts its new
revision with no one named. A position holder replaced by a name no longer sees
the evaluation unless they have another part in it.

![An evaluation's page with the Who takes “Calibration” dialog open from the Assign button on the step list's Calibration step: who can and cannot be named, the Completed by list still on No one named, and Cancel beside a greyed button](./images/02-144-evaluation-step-assign.png)

> **After the upgrade:** an evaluation already waiting on an approval whose
> only position holder is its own evaluator stays open until a manager names
> someone.

### Handing over open work _(2026-11-21)_

<!-- video: 8dr-hand-over-open-work-vertical.mp4 -->

> **Short:** [Hand Over a Departing Evaluator's Work](https://www.youtube.com/shorts/nAj1oKMzrrg)

<!-- /video -->

When an evaluator or approver leaves the department or changes role, you no
longer have to reassign their evaluations one at a time. An evaluations
manager (`evaluations.manage`) hands everything they still have open in one
review period to someone else:

1. On **Evaluations I conduct** / **All evaluations**, select **Hand over
   work**.
2. In **Hand over open work**, choose the **Review period**, then under
   **Hand over the work of** the person leaving. The list shows only people
   who hold open work in that period, with how many evaluations each, and
   includes someone who has already left the department. Under **To**,
   choose who takes it.
3. Select **Preview**. Nothing changes yet. Each evaluation is listed with
   what would move (**Evaluator**, or the name of an approval or calibration
   step), or **Skipped:** and the reason it cannot move.
4. Select **Hand over N evaluations** and confirm your identity. The result
   lists what moved and, still with its reason, anything skipped; select
   **Done**.

What moves, on evaluations still in progress:

- **The evaluator's part**, while the evaluator has not submitted it. Any
  draft they started stays, for the new evaluator to finish and submit as
  their own.
- **Approval and calibration steps not yet done that name the person** (see
  [Naming who takes a step](#naming-who-takes-a-step-2026-11-16)). A step that
  goes to whoever holds a position follows the position and is not moved:
  change the position's holder instead.

An evaluation moves whole or not at all. It is skipped, with the reason shown,
when the new person is the member being evaluated, cannot conduct evaluations
(when the evaluator's part would move), is already named on its approval or
calibration (an evaluator never approves their own work), or is its evaluator
or signed another approval on it (when an approval would move). The new person
gets the usual **Evaluation Waiting on You** email for any step already open.
The member is not emailed; they see the new name on the evaluation. Each
evaluation moved is recorded in the audit log.

**An evaluator whose account was deleted** _(2026-12-07)_. If an evaluator's
account was deleted outright rather than archived, their evaluations in
progress are left with no evaluator, and before this the only thing you could
do with one was delete it. **Hand over the work of** now also lists **Deleted
account**, after the people, with how many such evaluations the period holds.
Choose it, choose who takes the work under **To**, and continue as above: the
evaluator's part of each moves to that person, any draft included. Approval
and calibration steps are not moved from **Deleted account**; a step with
nobody named follows its position.

### The last review _(2026-11-20)_

<!-- video: 8fu-the-last-review-vertical.mp4 -->

> **Short:** [See Last Year's Review While You Write This One](https://www.youtube.com/shorts/b3TvF41cuLE)

<!-- /video -->

When a member has an earlier finalized evaluation on the same form (any
version) for a period that ended before this one began, the evaluation page
shows a **Last review** card beside the steps (under them on a phone): that
review's period, its overall grade and each section's grade as they stood (the
evaluator's where they changed the calculated one), and each of its goals with
its target date under **Goals set then**, so this year's review can say
whether they were met. **Open the last
review** opens it.

You see the card only if you could open that earlier review yourself, by the
same rules as opening it. For example, an evaluator who did not
write last year's review and does not hold `evaluations.view_all` usually does
not get it. The card
is not printed on the PDF, which records this review alone.

![The Last review card shows the previous period and grades, a goal with its target date, and Open the last review](../../wiki/images/evaluations-last-review.png)

### Rating last year's goals _(2026-11-21)_

<!-- video: 8ee-rating-last-years-goals-vertical.mp4 -->

> **Short:** [Rate Last Year's Goals](https://www.youtube.com/shorts/CDBBENkcumw)

<!-- /video -->

The **Last review** card lets you read last year's goals; a **Last review's
goals** item lets you rate them, on the record. In the builder, choose
**Last review's goals** as an item's **Evaluation tool**. A form can have one. It
shows no figure and cannot be marked N/A as a whole, and the builder hides
the comment and data settings it does not use.

On the evaluation, the item lists each goal the member's previous review on
the same form set ("Goals set in the review for" and the period's name), and for
each one asks for a result: **Met**, **Partly met**, **Not met** or **No
longer applies** (for a goal an assignment change made moot), with an
optional **Comment on** that goal. You cannot submit your part until every goal has a
result. If the item is in the self-evaluation, the member rates them too.

- **The goals are copied into this evaluation** when it is drafted, and copied
  again by **Update figures**, run by the evaluator or a manager, until the
  evaluator locks their part. After
  that, amending last year's review does not change them.
- **Everyone who reads this evaluation's content sees the goals it rates**,
  including an evaluator who cannot open last year's review (unlike the **Last
  review** card). A manager on that permission alone, and a supervisor before
  the review is released to the member, are not sent them. The department chose this so the record and its PDF carry the goals
  they rate.
- **The goals and results are printed on the PDF** and covered by the
  signatures, but **do not count toward any grade**.
- When the previous review set no goals, or there is no previous review, the
  item reads "There are no goals from an earlier review on this form, so there
  is nothing to rate here." and asks for nothing. It is set apart in a
  dashed, shaded box marked **Not asked on this review**.
- The builder's preview follows the member picked under **Figures from**: it
  shows the goals that member's last finalized review on this form set, or the
  sentence above when there is none, as on a first review. With sample
  figures it shows one example goal. A form that has not been saved yet has no
  earlier reviews, so every member shows the sentence.

![Preview with Delia Okonkwo chosen under Figures from; Last year's goals sits in a dashed box marked Not asked on this review and explains that there is nothing to rate on a first review](./images/02-197-evaluation-preview-goal-review-member.png)

### Period results and export _(2026-11-20)_

<!-- video: 04-chief-22-evaluations.mp4 -->
<!-- /video -->

On **Evaluations I conduct** / **All evaluations**, a **Period** list beside
**Show** filters the list to one review period. A holder of
`evaluations.view_all` also sees:

- an **Overall grade** column, filled in for finalized evaluations (blank, —,
  while a review is still in progress, since its grade is not settled);
- with a period chosen, a **Period results** card: how many of its reviews are
  complete ("12 of 15 complete") and how many stand at each grade (a review
  on a form graded as a weighted percentage gets a chip of its own, such as
  "84% (weighted)"); and
- **Export CSV** on that card, which downloads the period as
  `evaluation-results.csv`, one row per evaluation with its grade. Each export
  is recorded in the audit log.

`evaluations.manage` alone does not show grades: a manager runs the process
without reading what is in the evaluations. Your own evaluation is left out of
both the list and the export.

![All evaluations for 2025 with Export CSV, Download signed PDFs, and grades for three evaluators](./images/02-146-evaluation-period-results.png)

### Grades by evaluator _(2026-11-23)_

<!-- video: 8dn-grades-by-evaluator-vertical.mp4 -->

> **Short:** [Spot the Evaluator Who Grades Everyone the Same](https://www.youtube.com/shorts/YP5JybRE_rc)

<!-- /video -->

With a period chosen, a holder of `evaluations.view_all` also sees **Grades by
evaluator** at the foot of the **Period results** card. The first line,
**Whole department**, counts the period's finalized reviews at each of the
five grades (**Unsatisfactory**, **Needs improvement**, **Meets
expectations**, **Exceeds expectations**, **Outstanding**), with the period's
total in brackets. Below it, each evaluator has a line of their own, with how
many reviews they finalized in brackets. Use it to spot an evaluator who rates everyone the same, or much
harder or softer than everyone else, before the results go further.

- The counts come from the same reviews and grades as the list and the CSV, so
  the three always agree. Your own evaluation is left out, as it is there.
- A review is counted under the evaluator it stands under today, so work
  handed to someone else counts under them.
- A form graded as a weighted percentage, or with no overall grade, has no
  place on the five grades. Those reviews are counted as **Not on the five
  grades**.
- The Logbook shows the spread and does not judge it: nothing flags an
  evaluator. The section appears once the period has a finalized review.

### Downloading a period's signed PDFs _(2026-11-22)_

<!-- video: 8dz-period-signed-pdfs-vertical.mp4 -->

> **Short:** [Every Signed Review in One Download](https://www.youtube.com/shorts/utp4xQnyrU4)

<!-- /video -->

Beside **Export CSV** on the **Period results** card, a holder of
`evaluations.view_all` can select **Download signed PDFs**. It downloads
`evaluation-pdfs.zip`, holding the signed PDF of every finalized evaluation in
the period, for your records or an auditor.

1. On **All evaluations**, choose the review period under **Period**.
2. On the **Period results** card, select **Download signed PDFs**. The button
   is greyed out until at least one evaluation listed is finalized.
3. Confirm your identity when asked. The button reads **Preparing…** while the
   zip is built.

- Each PDF is **the signed copy**: the record exactly as it was signed,
  without any response the member added afterwards. Open the evaluation to
  download the copy with the response.
- Files are named _Member - Form - period end.pdf_. Characters that cannot go
  in a file name are replaced with `_`, and a second file of the same name gets
  " (2)".
- The zip holds what the list shows _(2026-12-22)_: the finalized evaluations that
  match both **Period** and **Show**. Your own is left out, as on the list.
  Set **Show** to **All** for the whole period. Before, the zip ignored
  **Show**.
- If a PDF cannot be read from storage, it is named in a **NOT INCLUDED.txt**
  file inside the zip instead of the download failing. Tell your system
  administrator if you see one.
- Every download is recorded in the audit log, with how many PDFs it held.

### Review history _(2026-11-23)_

<!-- video: 8du-review-history-vertical.mp4 -->

> **Short:** [See a Member's Reviews Over the Years](https://www.youtube.com/shorts/jgHgai9tr5Y)

<!-- /video -->

The **Last review** card shows only the review before this one, on the same
form. For a holder of
`evaluations.view_all`, the evaluation page also shows a **Review history**
card below it, listing every other finalized review of the member, newest
first and on any form. Each entry gives the review period (select it to open
that review), the form's name, and **Overall:** with the grade that stood, or
**No overall result** for a form without one. A member with no other
finalized review reads "No other finalized reviews of this member."

- Grades from different forms are listed side by side with each form's name,
  since a member may have moved from one form to another (from probationary
  to annual, say). Read them with that in mind.
- A review you could not open yourself is left out.
- The card is not printed on the PDF.

### Self-evaluation beside the evaluation _(2026-11-22)_

<!-- video: 8ed-self-evaluation-beside-vertical.mp4 -->

> **Short:** [Their Self-Evaluation Beside Your Ratings](https://www.youtube.com/shorts/bl9JayStP00)

<!-- /video -->

Once the member has submitted their self-evaluation, the evaluation page shows
a **Self-evaluation beside the evaluation** card. It lists every rated item
(a scale or meets / does not meet) the self-evaluation includes, with **Self:** their rating and
**Evaluator:** the evaluator's, and marks **Far apart** on the items where the
two are two or more levels apart on a scale, or opposite on meets / does not
meet. Those are the points worth raising when you sit down to discuss the
review. The line under the heading says how many there are (or "No rated item
is far apart."), and **Show only those**, offered only while at least one
item is far apart, hides the rest.

- An item left unrated, or marked not applicable, reads **Not rated** or
  **Not applicable** and is never marked far apart.
- While the evaluator is writing their part, the card follows their ratings
  as they change them, before they save.
- **No card at all** while the self-evaluation is not yet submitted, or when
  the self-evaluation has no rated item. Nothing on the page stands in for it.
- **Rerating the last far-apart item** _(2026-12-19)_ with **Show only those**
  ticked lists every item again. Before that the list was left empty, with no
  box to untick.
- It shows nobody anything new. Anyone but the member who may read the
  review's contents, the evaluator included, sees it only once the
  self-evaluation is submitted, and the member only once the evaluator's
  ratings are released to them.
- It is not printed on the PDF, which carries both parts in full.

### Setting goals _(2026-11-22)_

<!-- video: 8do-setting-goals-vertical.mp4 -->

> **Short:** [Set Goals, Each With Its Own Date](https://www.youtube.com/shorts/cZfmjgEZ8Ck)

<!-- /video -->

A **Goals** item is now a list of goals, each with its own target date,
instead of one box of text.

1. On the item, select **Add a goal**.
2. Write the goal in the **Goal 1** box. Optionally set **Target date for goal
   1**.
3. Select **Add a goal** again for each further goal, up to 20. **Remove goal
   _N_** takes one out.

You cannot submit your part until the item has at least one goal: the message
reads "Set at least one goal in '…'." A goal left blank is dropped when you
save. Readers see the goals as a numbered list, each with "(by _date_)" where it
has a target, and the PDF prints them the same way.

- **Next year's review** reads each goal on its own. The **Last review** card
  and a **Last review's goals** item list them one by one, with **Target:**
  and the date beneath each goal that had one. When an item held more than one
  goal, each is labelled with its place, for example "Goals for the coming
  year, goal 2".
- **Goals written before 2026-11-22** were one block of text. An evaluation
  still being written opens that text as **Goal 1**, and saving stores it as
  one goal. A part already submitted keeps its text exactly as signed, and
  next year's review reads it as one goal.

![Three graded Review history entries on two forms, below Last review](./images/02-163-evaluation-review-history.png)

![Self-evaluation beside the evaluation, with two Far apart ratings](./images/02-164-evaluation-self-comparison.png)

![Two goals with target dates and the Add a goal button](./images/02-165-evaluation-goals-list.png)

### Figures on the form _(2026-11-14)_

<!-- video: 8fw-figures-on-the-form-vertical.mp4 -->

> **Short:** [Figures on the Form](https://www.youtube.com/shorts/UF4nbCfTWNU)

<!-- /video -->

When you build a template, an item's **Data shown with this item** list is
grouped by area: Training, Business meetings, Events, Shifts, Calls,
Administrative hours, **Apparatus & equipment** and **Inventory**
_(2026-11-21)_, and Membership. It now also offers **field shift
evaluation scores** (an average per form, shown but never scored),
**certifications expiring soon** (within 90 days after the period ends),
**event attendance by type**, and the member's **waiver requests** for
training sessions and business meetings (never scored, and never with the
member's reason or a decider's note).

- A source whose module or call tracking is off reads "(turned off)" in the
  list, and the editor says the figure may have nothing to measure.
- When the score bands leave values uncovered, the editor warns: "No rating
  is suggested for values …". A member whose figure falls there is rated
  without a suggestion.
- On the evaluation and in the PDF, a figure shows the counts behind it, for
  example "6 of 8 meetings attended".
- The **call response rate** leaves out calls during a member's leave or a
  gap in membership, on both sides. Evaluations already taken keep the figure
  they hold.
- _(2026-11-20)_ A **waiver request**'s line ends "attachment on file" when at
  least one document was on file for it, and says nothing else about the file:
  not its name, type or how many. Waiver attachments are deleted a set time after a request closes
  (a year by default), so this reports what was on file when the figures were
  taken. An evaluation drafted after the attachment was deleted reads no.
- _(2026-11-21)_ Four more figures are offered, each counted the way its own
  module already counts it:
  - **Hours for other agencies** (Shifts): hours the member worked for other
    agencies that the department counted, with how many shifts. **Shift
    hours** never include them.
  - **Knowledge tests passed** (Training): each test counted once however
    many attempts it took, with its best passing score.
  - **Equipment checks completed** (Apparatus & equipment): checks the member
    signed off, at the start or end of a shift or on their own, with how many
    found a failed item.
  - **Property overdue at period end** (Inventory): items the member had
    checked out past their due date and not returned on the period's last
    day, with each due date. A loan with no due date is not counted, nor is a
    temporary item assignment.

  None of the four reads "(turned off)": turning the Apparatus or Inventory
  module off does not stop their data, and the other two follow their groups.

- _(2026-12-23)_ **Private meetings attended** (Business meetings) lists the
  private meetings the member was invited to, one line for each audience, for
  example _"Board of Trustees meetings attended: 9 of 10"_. It names positions,
  never a meeting's title. Private meetings are not part of **Business meeting
  attendance**, and this list is shown but never scored.

### Grading by section _(2026-11-04)_

<!-- video: 8fo-grading-by-section-vertical.mp4 -->

> **Short:** [Graded by Section](https://www.youtube.com/shorts/S1LlLRj_isc)

<!-- /video -->

A form can be **Graded by section** instead of showing one percentage. This
fixes the old weighted total, where "Meets expectations" counted as 50% and a
member rated Meets on every item read as failing.

- Every rating is placed on a 1–5 grade scale (3 of 5 is 3.0; the middle of a
  3-level scale is 3.0; meets / does not meet is 5 / 1). A section's score is
  the weighted average of its rated items; the overall is the weighted average of
  the sections, whose weights share 100%.
- **Grade ranges** turn a score into a grade. The defaults are halfway points:
  Outstanding from 4.5, Exceeds from 3.5, Meets from 2.5, Needs improvement from
  1.5. The grade is read from the score as shown to one decimal, so a printed
  "3.5" never sits beside "Meets expectations". Change them per form in the
  builder.
- **The evaluator may give a section, or the overall, a different grade.** A
  reason is required at submit, both grades are reported, and a regraded section
  counts in the overall at the grade given.
  _(2026-12-07)_ The **Your grade** list opens on the calculated grade by
  name, marked "(calculated)" (for example **Meets expectations
  (calculated)**), which follows your ratings as they change. Below it every
  grade is listed by name, the calculated one included. A grade you pick by
  name is kept as your own: picked at the calculated grade it needs no reason,
  and a note under the list says it will stay if later ratings change the
  calculated grade, when you will be asked why. Choose the "(calculated)"
  entry to go back to following the calculation. The record and the PDF show
  your grade only where it differs from the calculated one.
  _(2026-12-18)_ A grade you picked by name at the calculated level is marked
  as yours: the finished record shows **Confirmed by the evaluator.** under
  it, and the PDF prints "Confirmed by the evaluator." under the section
  grade and "(confirmed by the evaluator)" beside it in the summary table and
  beside the overall grade. A grade left on the "(calculated)" entry carries
  no such note, so a reader can tell a grade a person decided from one the
  ratings alone produced.
- The builder has **Graded by section**, a weight per section, per-section and
  across-section totals, and a live preview. The evaluation screen, the preview
  and the PDF all use one calculation, so they agree. The PDF shows a grade line
  under each section, the evaluator's grade and why where changed, and a
  section / weight / grade table in the summary.
- The **Annual Member Evaluation** starter is graded by section.

![The template builder set to Graded by section, with grade range boundaries](./images/02-223-evaluation-grade-ranges.png)

![A section’s calculated grade is Meets expectations; the evaluator chose Exceeds expectations and entered a reason](./images/02-224-evaluation-section-grade.png)

![A finalized evaluation's section grade, read-only: the calculated grade, Meets expectations, with Confirmed by the evaluator. beneath it](./images/02-256-evaluation-grade-confirmed.png)

### The page header _(2026-11-04)_

<!-- video: 8gq-evaluations-header-vertical.mp4 -->
<!-- /video -->

The section strip shows counts: evaluations waiting on you and, for a conductor
or manager, overdue ones. **New review period** and **New template** sit in the
header (for `evaluations.manage` and `evaluations.configure`); on a phone each
fills the row. The **Where evaluations happen** box is gone; the **Email
Templates** link is in the subtitle.

### Emails

Editable under **Communications → Email Templates**, group **Performance
Evaluations**: Waiting on You, Step Due Soon, Step Overdue, Finalized, Amended,
Response, Deleted. They name the member, period, step, due date and a link, never
a rating or comment. A daily task sends reminders and overdue notices once each.

![The Performance Evaluations group in Email Templates lists all seven evaluation notices](./images/02-230-evaluation-email-templates.png)

The member being evaluated is labelled **Member evaluated** in these emails
_(2026-12-13; it was just **Member**)_, so an evaluator greeted by name is not
taken for the one under review. Previewing one of these templates for a chosen
member puts that member in the greeting only, as a test send does; the member
evaluated stays the sample. A department that already has its own copy of a
template keeps the old **Member** label until it uses **Reset to Default** on
that template.

### Edge cases

- Nobody evaluates, amends or deletes their own evaluation, and the evaluator
  never calibrates or approves it _(2026-11-16)_.
- An evaluation is listed for its member, evaluator, approvers at an open step,
  anyone named on a step, the member's current supervisor (under **My Crew**)
  and holders of view-all or manage; anyone else sees "not found". A manager
  without view-all runs the process but does not read what is written, and a
  supervisor reads only what the member can read, once it is released to them.
- Shift-evaluation credit (**Evaluated shifts**, **Transports**, **Refusals**
  requirement types) is described under Shift Evaluations, not here.

### More evaluation screens

![My evaluations shows the member's open and completed reviews beside their figures for the current period](../../wiki/images/evaluations-my-evaluations.png)

![The hand-over preview shows one evaluation moving and one skipped because the recipient is the member being evaluated](./images/02-160-evaluation-hand-over-preview.png)

![Last year's goals shows two earlier goals with ratings and a comment](./images/02-161-evaluation-goal-review.png)

![The open Data shown with this item list includes Apparatus & equipment and Inventory](./images/02-162-evaluation-data-sources-new.png)

![The open Form list in New evaluation offers matching by member class and status or choosing one of two annual forms](./images/02-180-evaluation-new-form-choice.png)

For more examples, see [Performance Evaluations](../../wiki/Module-Evaluations.md).

---

## If You Learned an Older Version

If you are following older notes, an older recording or an SOP, these things
have moved, been renamed or work differently.

### Renamed or moved

- **Training Administration is organized into areas**: Overview, Records,
  Curriculum, Evaluations, Program Management, Compliance Reporting, and
  Settings & Data. There is no **Setup** or **Advanced** area. Requirements,
  the Course Library and Programs are under **Curriculum**; Knowledge Tests and
  Skill Evaluations under **Evaluations**; Integrations, Import History, Manual
  Entry, Practical Skills, Session Waivers, Shift Evaluations and Compliance under
  **Settings & Data**; Recertification,
  Competency, Instructors, Effectiveness, Multi-Agency and Reports under
  **Program Management**. Old links still open the right page.
- **Compliance settings** are reached from **Settings & Data → Compliance
  → Open compliance settings** _(2026-11-04; the tab read Compliance Settings
  until 2026-11-08)_, or from **Compliance
  Reporting → Configure**, not a "Compliance Requirements" tab.
- **Import from Registry** sits **below** the requirements list on **Curriculum
  → Requirements**, not above it _(2026-11-04)_.
- **Closing out a shift** uses **Close out shift**, not "Finalize Shift". The
  steps are in the [scheduling guide](./03-scheduling.md#closing-out-a-shift).
- **New programs** start from **New Pipeline**, and the wizard ends with
  **Create Pipeline**. A program is exported from the **download icon** on its
  row in the Programs list, not from inside the program.
- **Training Administration → Records → Shift Reports** has **New Report**, **Filed**
  and **My Reports** tabs. Reports are filed from Shift Scheduling's **Shift
  Reports** tab.
- **The two-year frequency** reads **Every 2 Years** in the requirement form's Frequency list (it was "Biannual"). It
  means once every two years, not twice a year. Since 2026-12-13 the
  requirement and template cards on **Training Requirements** say **Every 2
  years** too, and **One time** for a one-off. Since 2026-12-23 so do the
  Compliance Matrix, the requirement library picker, My Training and the
  scheduling report's requirement list.
- **The member export period** "Lifetime" reads **All Time**.
- **Create Session is the training-event form** _(2026-11-11)_. The same
  step-by-step form opens from **Events → Create Event** when the type is
  **Training**, and from **Edit** on a Training event. The course is optional
  ("No course yet" is the default); "Create new course for this training" is
  now **One-off course name (not added to the Course Library)**, which is what
  it always did. **Require instructor confirmation** is **Require sign-off**,
  on **Training Info** under _Training completion_, not on **Settings**. A new
  session starts with RSVP off, check-in from 60 minutes before and manual
  check-out off.
- **The event page's Requirements & Programs card is now Training details**
  _(2026-11-11)_, a read-only summary. Its **Change** and **Edit** buttons are
  replaced by **Edit training details**, which opens the training-event form.
- **The Compliance Matrix** is a list grouped by standing that you step
  through, not a grid of icons. **Notify** and **Assign** buttons are gone.
- **My Training's summary tiles** count the calendar year so far. Lifetime
  totals and the date-range picker moved to the **History** tab, which shows
  your whole record grouped by year.
- **Submit External Training** asks for a start time and a length (one
  stepper), and the certificate attaches on the same form.
- **The shift report form** no longer has a single shift-wide calls box; each
  crew member has their own **Calls** figure.

### Works differently now

- **Since 2026-11-23:** a member who falls short of a rolling requirement
  again after catching up is sent a new non-compliance notice; cancelling a
  session gives back an approved request to be excused instead of keeping it;
  a former member's compliance card reads **Not a Current Member** rather than
  a grade; and the training setup forms (requirements, courses, providers,
  crew training and the Program Management **Add** dialogs) name each problem
  on its field, and an edit saves everything except the refused field.
- **Practical skills:** a department runs either Skills Testing or Shift
  report sign-offs. Under Skills Testing (the default), shift reports show no
  skills list.
- **An official skills test credits a program only once a training officer
  approves it.** Any member can be the examiner.
- **Single-topic requirement templates** (HIPAA, Bloodborne Pathogens, Hazmat)
  create **Courses** requirements. Requirements made from the older templates
  were Hours requirements and still show a warning until you fix them.
- **Course and Certification requirements pick courses from the library.** A
  Courses requirement made long ago with typed course names showed everyone as
  incomplete. Reopen it and pick the courses.
- **Records with a typed course name are linked from Course Links**
  _(2026-11-15)_. Rather than editing such records one at a time, link each
  name to a library course under **Curriculum → Course Links**; see
  [Course Links](#course-links-records-that-name-no-course-2026-11-16).
- **Records from Import History now read "Imported"** _(2026-11-15)_, not "The
  Logbook". Older ones are unchanged.
- **A shift's evaluations are fixed when it ends** _(2026-11-16)_, and a
  requirement or crew change re-counts evaluation credit without the
  evaluation being saved again. A form a program uses cannot be deactivated.
- **A performance evaluation's evaluator cannot calibrate or approve it**
  _(2026-11-16)_, even when they hold the approving position, and nobody signs
  two approvals on one evaluation. A manager names someone else on the step;
  see [Naming who takes a step](#naming-who-takes-a-step-2026-11-16).
- **A Goals item on a performance evaluation is a list** _(2026-11-22)_: one
  box per goal, each with an optional target date, added with **Add a goal**.
  It was one box of text. See [Setting goals](#setting-goals-2026-11-22).
- **Nobody creates, extends or re-enables their own training waiver**
  _(2026-11-22)_, as nobody records their own leave. See
  [Creating a Waiver](#creating-a-waiver).
- **A Certification requirement no longer credits a course just because its
  name contains the requirement's name**, not even for older records, since
  2026-11-04. An older record on an older requirement counts by name only when
  the name is the same, ignoring capitals, spaces and punctuation. Skills
  Evaluation, Checklist and Knowledge Test requirements follow the same rule
  from 2026-11-04. Link the course, or set the training type.
- **Rolling requirements** count whole calendar months, and a rolling hours
  requirement has no due date.
- **A month of leave no longer needs 15 days to count** _(2026-11-02)_. By
  default any day of leave excuses the month; a department can choose a 15-day
  rule under **Months on leave**. Shift and call targets reduced for leave are
  rounded down, and the hours a member earned on leave stay in their monthly
  hours instead of reading just **Leave**.
- **A member nothing grades** reads **Not applicable**, not 100% compliant,
  and is left out of department percentages. A department with no
  requirements reads **Not set up**.
- **Compliance percentages count only the requirements asked of each member**,
  and a certification valid today is met today. Some members' figures went up
  when this changed.
- **Requirements limited by rank** apply to members of those ranks.
- **Dashboards and the annual report use compliance profiles and your
  thresholds**, so their figures agree with the Compliance Matrix. Since
  2026-11-20 so do the profile compliance card, the member status roster, the
  forecast, the Shift Compliance report and the
  Compliance Report export, which now shows today's standing.
- **An hours requirement leads with the monthly average** _(2026-11-20)_, and
  **a certification reads On file, Expired or Not recorded** _(2026-11-21)_
  instead of 1/1 or 0/1. See
  [How a requirement card reads](#how-a-requirement-card-reads-2026-11-21).
- **A profile's Optional Requirements are shown to its members** _(2026-11-21)_,
  marked Optional and never graded. Before, members never saw them.
- **Compliance is judged on your department's date**, not a date that rolled
  over in the evening.
- **Expired enrollments:** an enrollment past its target date becomes
  **Expired**, and can be reopened.
- **A program's deadline reminders follow the program's own schedule.** If a
  schedule you set long ago seemed to be ignored, it was; it is used now.
- **Compliance emails** (reminders before a deadline, and a notice on turning
  non-compliant) are sent when set on the **Thresholds** tab.
- **A requirement linked into a program from the library** shows the member's
  real standing, not a fresh count from zero.
- **Attestations** take their percentage from The Logbook; you no longer type
  it.
- **The printed Compliance Matrix** groups members by the same standing as the
  screen, prints **✗** for unmet, and wraps full requirement names. A print
  kept from before cannot be compared with a new one. Since 2026-11-23 it also
  prints each certificate's expiry date under its mark, and the matrix screen
  reads a certification **On file**, **Expired** or **Not recorded** with its
  date, as My Training does.
- **Shift report hours** are the shift's length, not the crew's total. Check
  the hours on reports filed long ago: a three-person 12-hour shift could have
  credited each rider 35.6 hours.
- **Students open their own cohort's class schedule** from **My classes** on
  My Training, not the officer's cohort page with its roster.
- **Older notes describing these screens were wrong:** a Proceed-anyway
  warning for attending a later phase, a "Filtered to shift members" badge, a
  "Process Alerts" button on Expiring Certs, a renewal section on My Training,
  a Virginia NCCR progress card, a category edit screen, a bulk training-entry
  form, an EVOC field on profiles, and a per-event drill report with a
  **Generate PDF Report** button. None of these exist.

---

**Previous:** [Membership Management](./01-membership.md) | **Next:** [Shifts & Scheduling](./03-scheduling.md)
