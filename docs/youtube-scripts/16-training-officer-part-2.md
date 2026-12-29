# Script 16: Training Officer, Part 2 — Evaluating, Reporting & Running the Calendar

**Video Type:** Role-Based Guide (Medium-Form)
**Estimated Length:** 15–18 minutes
**Target Audience:** Training Officers, Safety Officers, Compliance Officers
**Roles Covered:** training_officer, safety_officer
**Chapters:** 4 (each designed as a standalone clip)
**Requires permission:** `training.manage`. Since 2026-08-25 there is a narrower alternative, `training.configure`, which grants **the member-disclosure policy and nothing else**; every other training setting returns 403 without `training.manage`. **A take saying the visibility panel is behind "training management" is wrong; so is a take implying `training.configure` covers the module's other settings.**

> **This is Part 2 of two.** [Part 1](./05-training-officer-guide.md) covers the
> dashboard, building programs and requirements, and recording completions —
> setting the system up so it knows what your department owes. This one covers
> using it: evaluating members, proving compliance to the people who ask, and
> putting training on the calendar.
>
> They were one 26-minute video. Splitting it means a new training officer can
> finish Part 1, go and actually build their requirements, and come back — rather
> than watching half an hour of features they can't use yet.

> **Chapter 2 is a summary, not the deep dive.** Skills testing has its own video
> — [Script 15](./15-skills-testing-evaluations.md) — covering result disclosure,
> the void/cancel/delete lifecycle, attempt limits and scorecard integrity. If you
> run psychomotor evaluations, watch that one after this.

---

## CHAPTER 1: Where We Left Off (0:00 – 1:15)

### COLD OPEN (0:00 – 0:35)

**[SCREEN: The Compliance Matrix triage rail — the compliant group collapsed,
with the at-risk and non-compliant groups open above it.]**

**[EDITOR NOTE (2026-09-05): the grid of coloured cells this shot described was
replaced by a triage rail grouped by standing. Re-shoot the cold open; the old
footage shows a screen that no longer exists.]**

**[PRODUCTION NOTE — 2026-12-18. Filmed as `16-training-00-cold-open` over
the Compliance Matrix queue with Part 1's closing data (the data of
`05-officer-05-bookends`). The queue opens on the worst member, so no tap is
needed. The narration says "six of twenty-four hours" and that the CPR
certificate "has lapsed". It does not say "41 days ago", because that figure
is relative to the render day.]**

> "At the end of Part 1 you had a training program, a set of requirements, and a
> way to record completions. Which means the system now knows what your department
> owes — and, for the first time, it can tell you who hasn't paid up."

**[SCREEN: Open the first member in the non-compliant group; their unmet
requirements list with the figures behind each one — "6 of 24 hours",
"Lapsed 41 days ago".]**

> "That's this. And it's the difference between _having_ a training program and
> being able to _prove_ you have one."

### WHAT PART 2 COVERS (0:35 – 1:15)

**[CALLOUT: "Evaluate · Prove · Schedule"]**

> "Three things. **Evaluating** members with skills tests — a summary here,
> because it earned its own video. **Proving** compliance: the reports you hand a
> chief, an insurer, or a state inspector. And **scheduling** — putting training on
> the calendar so completions record themselves instead of you typing them in."

> "We finish with the weekly, monthly and quarterly routine that ties all of it
> together. If you only take one thing from this video, take that."

**[CALLOUT: "Haven't watched Part 1? Build your requirements first — this video
assumes they exist."]**

**[TRANSITION: Skills testing]**

---

## CHAPTER 2: Skills Testing (1:15 – 5:15)

**[PRODUCTION NOTE — 2026-12-18. Not filmed as a Part 2 cut. The script asks for a
summary, and the Skills Testing series already films every beat in depth:
`15-skills-01-sheet` (templates), `15-skills-02-running` (conducting a test),
`15-skills-03-validate` and `15-skills-09-member` (records and results). Link
those here rather than re-shooting a shorter version of them.]**

### WHAT IS SKILLS TESTING? (1:15 – 2:15)

**[SCREEN: Navigate to Skills Testing (SkillsTestingPage)]**

> "Skills testing goes beyond certifications — it's hands-on evaluation of a
> member's practical skills. Can they throw a ladder? Can they perform a search
> pattern? Can they operate the pump?"

> "The Logbook lets you create skills testing templates, conduct tests, and
> record results — all digitally."

### CREATING SKILL TEMPLATES (2:15 – 3:45)

**[SCREEN: Navigate to Skills Testing Templates
(SkillsTestingTemplatesTab). Click to create a new template.]**

> "First, create a template. The Skill Template Builder lets you design a
> testing protocol."

**[SCREEN: Navigate to the Skill Template Builder
(SkillTemplateBuilderPage)]**

> "**Template Name:** 'Annual SCBA Proficiency Test.'
> **Skills to Evaluate:** Add each skill being tested — 'Don and doff SCBA in
> under 60 seconds,' 'Navigate a zero-visibility environment,' 'Emergency air
> management.'"

**[SCREEN: Add several skills to the template with pass/fail criteria]**

> "For each skill, set the evaluation criteria — pass/fail, scored 1-5, or
> timed. You can add detailed instructions for the evaluator and the member."

**[PRODUCTION NOTE — 2026-12-12. If the builder's **Visibility** field is in
frame or named, **Assigned Members Only** now means officers plus any member
who is the candidate on a test run from the sheet (#5161). Until 2026-12-12 it
behaved as **Officers Only**, so do not say a member "can't open an assigned
sheet". Details: docs/training/09-skills-testing.md, "Who can see a sheet".]**

### CONDUCTING A SKILLS TEST (3:45 – 4:45)

**[SCREEN: Navigate to Start Skill Test (StartSkillTestPage)]**

> "When it's time to test, select the template and search for the member being
> evaluated. The system presents each skill in order."

> "That candidate field is a **search**, not a dropdown of the whole department.
> Type two letters of the name. You can confirm somebody you already know; you
> can't browse the roster from here, and it only shows the first fifteen matches
> — so type more of the name rather than scrolling."

> "One thing you'll notice: you can't select **yourself** as the candidate.
> Skills testing is somebody observing you perform — so the examiner and the
> candidate have to be two different people. If you want to run through a
> sheet on your own to practice, switch the test into **practice mode**;
> practice attempts don't touch anyone's record."

**[SCREEN: An ordinary member's account, no training permissions, starting an
official test.]**

> "And since August 2026 you are not the only person who can do this. **Any
> member can run an official skills test** — because in most departments the
> person holding the clipboard is a senior member, not an officer."

> "What comes back to you is the sign-off. A test a member ran arrives in your
> queue as a **submission**: it's scored and stored, but it credits nothing, uses
> none of the candidate's attempts, and doesn't move your pass rate. You read the
> scorecard and **validate** it — or **void** it, with a reason. Your own tests
> validate the moment you submit them, so nothing changes about your workflow."

**[CALLOUT: "Anyone can examine. Only an officer can validate."]**

**[SCREEN: Show the active skill test interface (ActiveSkillTestPage)]**

> "Walk through each skill — mark it as pass or fail, add notes on performance,
> record the time if it's a timed evolution."

**[SCREEN: Show marking skills and adding notes]**

> "Your scoring saves itself as you go — that screen's meant to be used
> one-handed, outdoors, while you're actually watching somebody, so it doesn't
> wait for you to remember to press Save."

> "When the test is complete, the results are saved to the member's training
> record. You can see a history of all their skills test results over time — and
> so can **they**, on My Training."

### TEST RECORDS (4:45 – 5:15)

**[SCREEN: Navigate to Skills Testing Test Records
(SkillsTestingTestRecordsTab)]**

> "The Test Records tab gives you a complete history of all skills testing
> conducted. Search by template, candidate or examiner name, filter by date
> range or by result, and page through the list."

**[SCREEN: Point to the date range (opens on the last twelve months) and the
Export button]**

> "Export gives you a CSV of exactly the rows you're looking at — and it needs a
> date range of no more than a year. Outside that, the button is disabled and
> tells you why."

**[PRODUCTION NOTE — 2026-10-06. New beat, about 15 seconds; re-record the
Test Records screen (SKT3-2): paged list, server-side search, date range
defaulting to twelve months, Export disabled with a reason when the range is
missing or over 366 days.]**

**[PRODUCTION NOTE — 2026-12-19. Filmed as `16-training-08-test-records`
(about 1:05), covering this beat, the NFPA line and the Needs Validation
filter; the Delete / Void / Cancel rows stay with `15-skills-07-withdraw`.
Differences from the lines above, which the narration follows the app on: the
tab is **Skills Test Records**, under Training Administration → Evaluations;
the filter is a **status** filter (All Statuses, Needs Validation, In
Progress, Completed, Cancelled, Voided), not a result filter; the export takes
the search, status and date range across every page, not just the page on
screen, and writes one row per scored step; Export is also disabled when the
start date is after the end date. The Needs Validation card opens the tab with
no date range, so Export is disabled there until one is chosen.]**

**[SCREEN: Show filtering and browsing test records]**

> "This is your documentation for NFPA compliance — proof that your members are
> tested and proficient."

**[SCREEN: Filter the records list to "Needs Validation".]**

> "There's a filter here for results **waiting on you** — the ones a member ran.
> The count also shows on the Skills Testing dashboard, so it comes and finds you
> rather than sitting there unnoticed."

**[SCREEN: Hover three rows showing Delete, Void and Cancel respectively.]**

> "And notice each row offers exactly one way to take it off the books. Practice
> attempts you delete. A scored official result you **void** — the record stays,
> with a reason you type and your name on it, and any training requirement that
> pass had completed goes back to incomplete. An evaluation you abandoned
> mid-session you **cancel**. You can't delete an official result: an examiner
> observed something, so you withdraw it rather than erase it."

> "Void doubles as your **reject** button on the validation queue. Same reasoning
> — somebody sat for that evaluation, so you refuse it with a reason attached
> rather than erasing it."

**[CALLOUT: "Full deep-dive: Script 15 — Skills Testing"]**

> "There's a lot more here than fits in this chapter — who can run a test and who
> signs it off, deciding how much of a result the candidate sees and when,
> attempt limits, and one genuinely nasty bug that used to let editing a published
> sheet rewrite scorecards you'd already finished. That's all in **Script 15**,
> the skills-testing deep dive. If you've been running skills testing since before
> August 2026, watch that one."

### MEMBER PERFORMANCE EVALUATIONS (about 0:50)

**[SCREEN: Reports → Evaluations → Templates & periods; open the Annual Member
Evaluation starter in the builder. The Graded by section switch, a weight on
each section, the live preview.]**

> "Skills tests check a skill. A probationary or annual review checks the
> person, and it lives under **Reports, Evaluations**. You build the form once,
> draft a review for each member in a period, and each person fills in their part
> in turn: self-evaluation, evaluator, calibration, signatures, then a PDF. The
> member can write a response afterwards."

> "Turn on **Graded by section** and the form stops giving you one muddy
> percentage. Each rating sits on a one-to-five scale, each section gets a score,
> and the sections are weighted to a hundred. **Grade ranges** turn the score into
> a grade — Outstanding, Exceeds, Meets, Needs improvement. A member rated Meets
> on every item now reads as Meets, not as failing."

> "The evaluator can give a section, or the whole evaluation, a different grade.
> A reason is required, and both grades are reported."

**[CALLOUT: "Graded by section · grade ranges · the evaluator can regrade, with a reason"]**

**[PRODUCTION NOTE — 2026-11-05. New beat, about 50 seconds; re-time Chapter 2.
Member performance evaluations (2026-11-02) and grading by section (2026-11-04)
are in docs/training/02-training.md under "Member Performance Evaluations". The
old weighted total counted "Meets expectations" as 50%, so a department's
earlier evaluation percentages are not comparable to the new grades. Do not
film a pre-2026-11-04 form.]**

**[PRODUCTION NOTE — 2026-11-23. Footage check, no narration change required.
If the builder preview or an evaluation is on screen, a **Goals** item is now a
list (**Add a goal**, a **Target date** per goal), not one text box, and an
evaluation whose self-evaluation is submitted shows a **Self-evaluation beside
the evaluation** card. Optional line after "then a PDF": _"Once the member's
self-evaluation is in, the page lines it up beside the evaluator's ratings and
marks where you're far apart."_ The period tools (grades by evaluator, signed
PDFs, review history) belong to the Chief's script, Script 04.]**

**[PRODUCTION NOTE — 2026-12-18. Filmed as `16-training-04-evaluations`, with
two wording changes to match the app. **Graded by section** is not a switch:
it is an option of the builder's **Overall rating** list, beside "Calculated
from item weights (percentage)", "Chosen by the evaluator" and "No overall
rating". And the Annual Member Evaluation starter's workflow is
self-evaluation, evaluator and **Member acknowledgement**; calibration and
approval are steps you add on **Workflow & deadlines**, so the narration says
so rather than listing calibration as a default step. The regrade beat is shown
in the builder's Preview, where the evaluator's controls are live.]**

**[TRANSITION: Compliance and reporting]**

---

## CHAPTER 3: Compliance Reporting (5:15 – 8:15)

### COMPLIANCE OFFICER DASHBOARD (5:15 – 6:15)

**[SCREEN: Navigate to Compliance Officer Dashboard
(ComplianceOfficerDashboard)]**

> "The Compliance Officer Dashboard is the big-picture compliance view. It
> aggregates data from training, certifications, and skills testing into a
> single compliance score."

**[SCREEN: Show the compliance dashboard with metrics and charts]**

> "You'll see overall compliance percentage, broken down by category —
> medical certifications, operational certifications, safety training, and
> skills testing. Each category shows how many members are current versus
> how many are overdue."

**[SCREEN: Scroll to Predictive Compliance Forecast — the line under the
heading reading "Each member's standing 30, 60 and 90 days from now if nothing
new is logged", the four Current / 30 Days / 60 Days / 90 Days cards, and the
member rows]**

> "Further down is the **forecast**. It grades every member the way the
> Compliance Matrix does, thirty, sixty and ninety days from now — counting
> only training that's already logged. So it catches more than expiring cards:
> hours dropping out of a rolling window, a catch-up deadline running out, a
> new year starting with nothing in it yet. Each member's figure is coloured
> by their own thresholds; the four cards on top are the department's
> averages, coloured by the department's. Use it to see who needs a class
> before they lapse, not as a prediction of what people will do."

**[PRODUCTION NOTE — 2026-11-21. New beat, about 30 seconds; re-time
Chapter 3. The forecast re-grades at today + 30/60/90 and takes standing
colours as of 2026-11-21. Film it between January and September if you can:
from early October the 90-day column, and from early November the 60-day
column, fall in next year's period, where every annual requirement reads unmet.
That is correct but needs explaining on camera.]**

**[PRODUCTION NOTE — 2026-12-14. A fifth card sits beside the four averages
(#5151, 2026-12-13): **Certs Expiring in 90 Days**, counting certificates. It
used to read "At Risk" while counting members with an expiring certificate.
Footage showing an "At Risk" card is out of date. The narration can stay; if
the card is in shot, add: "and the last card counts certificates expiring in
the next ninety days — certificates, not people."]**

### COMPLIANCE REQUIREMENTS CONFIGURATION (6:15 – 7:15)

**[SCREEN: Training Administration → Settings & Data → Compliance, then the
Configure page it opens (ComplianceRequirementsConfigPage)]**

> "This is where you define what 'compliance' means for your department. Which
> certifications are mandatory? Which are optional? What are the recurrence
> intervals?"

**[SCREEN: Show the requirements configuration with mandatory/optional toggles]**

> "You might have state-mandated requirements — like annual Hazmat refresher
> for all members — and department-specific requirements — like monthly
> apparatus familiarization for Engineers. Configure both here."

**[SCREEN: On the Thresholds tab, highlight the "Evaluation Period" checkbox]**

> "One setting on the Thresholds tab worth knowing: the **Evaluation Period**.
> If your drills land late in the month, leaving the current month in the
> calculation makes members look non-compliant before they've even had the
> class. Uncheck **Count the current (in-progress) month in compliance
> calculations** and compliance stops at
> the end of last month, so members are measured against where they stood when
> the month began. It's a department-wide default, and any single requirement
> can override it from its own Evaluation Period dropdown."

**[PRODUCTION NOTE — 2026-12-15. Two changes behind this beat; optional
narration add, about 10 seconds: _"Training logged this month waits until the
month closes. Certificates are the exception — an expiry is always checked
against today's date."_ Since #5268 hours dated this month no longer reach an
annual, quarterly or two-year total while the month is excluded (before, they
counted anyway). Since #5270 (owner decision D2) a certificate that lapsed
this month reads expired straight away instead of at month end. No footage
change.]**

**[PRODUCTION NOTE — 2026-12-16. Since #5335 a choice sits under the
checkbox, **Training done in an excluded month**: **Waits until the month
closes (default)** or **Counts now**. Footage of the Thresholds tab without it
is dated (re-shoot with `02-250`). The optional add above now needs a clause:
_"Training logged this month waits until the month closes — unless you pick
**Counts now**, which counts it straight away and only moves the deadline
back."_ Under the default, shifts, sessions and tests dated this month now
wait too, as training records already did.]**

![Compliance thresholds with the Evaluation Period checkbox and its explanation](../training/images/02-66-compliance-thresholds.png)

> "You'll find all of this in two places: **Compliance Reporting, Configure**, or
> **Settings and Data, Compliance**. The second is the same page —
> it's there so you can find it with the rest of your settings. You need the
> manage-settings or manage-compliance permission to save; manage-training alone
> opens the hub but doesn't show Configure."

**[EDITOR — 2026-11-17. Re-record this line: the Settings & Data tab reads
**Compliance** since 2026-11-08 (it was "Compliance Settings").]**

**[SCREEN: Thresholds tab, the Months on leave choice: Full month (default),
15-day rule: proportional, 15-day rule: half.]**

> "Right below it, **Months on leave**. When a member's leave covers only part of
> a month, does that month still count? **Full month**, the default, excuses the
> whole month if leave touches any day of it. The two 15-day rules excuse it by
> the share of days, or by half at fifteen days. A month leave covers entirely is
> always excused. It applies to leave and training waivers alike, on every
> screen — the matrix, My Training and the shift compliance report — so a month
> reads the same everywhere."

**[CALLOUT: "Months on leave: Full month by default"]**

**[SCREEN: Profiles tab → Edit on a profile; the "Applies to Members Holding a
Position" ticks.]**

> "One more tab: **Profiles**. A compliance profile used to apply by membership
> type. It can now also apply to the members holding a position — handy when two
> groups share a class and status but owe different training, say life members
> who still ride and life members who've stopped. Tick the positions and leave
> them all unticked to apply it regardless of position."

**[PRODUCTION NOTE — 2026-12-29. Use another example at the next re-record. Life
members who have stopped riding are now marked **No longer rides** on Edit
Member, and the Life tier excuses them from training, so they need no position
or profile of their own. The rest of this beat is unchanged.]**

**[SCREEN: The same profile form: the Priority field showing the amber "also
has priority …" warning, then the Optional Requirements list.]**

> "Two more things on that form. If two profiles share a **Priority**, the one
> you created first wins, and the form warns you as you type — give one a
> higher number if you want to choose. And **Optional Requirements** are ones
> these members see on their training page, marked Optional, but are never
> graded on and never reminded about. A requirement can be Required or
> Optional, not both."

**[PRODUCTION NOTE — 2026-11-21. New beat, about 20 seconds. Equal priorities
used to resolve in no defined order, and optional requirements were stored but
shown to nobody. The opening line of this section — "Which certifications are
mandatory? Which are optional?" over "mandatory/optional toggles" — has no
such toggle on screen: film the profile's Required and Optional lists for that
shot instead.]**

**[PRODUCTION NOTE — 2026-11-05. Three new beats, about 1:15 together; re-time
Chapter 3 and the clip table. Compliance Settings under Settings & Data is
2026-11-05; Months on leave is 2026-11-02 (before it, a month was excused only at
15 or more days, and that rule is no longer the default, so some members' hours,
shift and call targets drop on upgrade); profiles by position is 2026-10-29.
Say nothing about a specific percentage.]**

> "One thing this never touches: certifications that are expiring soon are
> always flagged against the real calendar date, no matter how you set this."

**[SCREEN: Thresholds tab, scrolled to Monthly training emails: the Member
summary, Training officer report and Chief's escalation cards, each with its
switch, Required — recipients cannot turn this off, and Send me a preview.]**

> "At the bottom of the same tab: **Monthly training emails**. Three of them,
> each off until you switch it on. The **Member summary** tells every member
> where they stood at the end of last month. The **Training officer report**
> lists everyone out of compliance and since when, what's expiring, and who came
> back. And the **Chief's escalation** names members who've been out of
> compliance on a requirement longer than you allow — you set that limit on each
> requirement, under **Tell the chief after this many days out of compliance**.
> Tick **Required** and recipients can't turn it off. **Send me a preview**
> before you switch one on."

**[CALLOUT: "Monthly emails: off until you switch them on"]**

**[PRODUCTION NOTE — 2026-12-11. New beat, about 35 seconds (#5095); re-time
Chapter 3 and the clip table. They go out in the first week of the month,
graded as of the month before's last day. Switching the chief's escalation on
ticks Required for it. Previewing the officer report or the chief's
escalation needs training management access, because they name members.
Details: docs/training/02-training.md, "Monthly Training Emails".
Since 2026-12-12 (#5194) the **Required** box, like the rest of the card, takes
effect only on **Save Configuration**: if the beat shows ticking it, show the
save too. A card whose positions nobody holds now carries a warning; film with
a position someone holds.]**

**[PRODUCTION NOTE — 2026-12-18. Filmed as `16-compliance-05-monthly-emails`
(about 1:50). It shows all three switches turned on, Required ticked by the
chief's switch, Save Configuration, CPR given a 60-day limit on its
requirement form, and the chief's preview sent. The email on screen is the
backend's own rendering of invented lapses. The narration names "Requirements
that escalate", the list of limits on the chief's card, which the script does
not mention. It also says that 0 means the next month end, which is the form's
own hint.]**

### GENERATING COMPLIANCE REPORTS (7:15 – 8:15)

> "When it's time for an annual report, a state inspection, or an insurance
> audit, generate a compliance report."

**[SCREEN: Navigate to Reports → Training Compliance report]**

> "The report lists every member with their standing on every requirement as
> of today — exactly what the Compliance Matrix shows — plus their training
> hours and records since the first of January. Export it as PDF for
> inspectors or as CSV for your records."

**[PRODUCTION NOTE — 2026-11-21. Narration rewritten (#4477). The status
columns are today's standing from the matrix's own grader; the period sets
only the hours and record columns, whose CSV headers now carry the dates
("Total Hours (2026-01-01 to …)", "Completed Records (…)"; it was "Completed
Courses"). A certification earned before January used to print Not Met here.
Re-film the CSV if its header row is on screen. The exports also follow each
member's compliance profile and the department's Evaluation Period setting
since 2026-11-20.]**

**[PRODUCTION NOTE — 2026-10-06. The annual and monthly compliance reports now
grade each member through their compliance profile, the same as the dashboard
and the matrix (CMP4-3), and members nothing grades are shown as N/A and left
out of the overall percentage (TR4-4). A department that uses profiles will
see the report's figures change; reports already generated keep the figures
they were made with. Do not film an old report next to a new one. No narration
change needed unless the take mentions a percentage.]**

**[SCREEN: Compliance → Attestations: the create form with the quarter picker]**

> "And when an officer attests to the numbers for a period, the attestation
> records the department's compliance figure **as the system worked it out** for
> the last day of that period — you don't type a percentage in. Choose the year
> and, for a quarterly attestation, the quarter."

**[PRODUCTION NOTE — 2026-10-06. New beat, about 15 seconds, only if the
attestation screen is already in the take (CS-8): the Compliance % box is gone
and a quarter picker was added. Needs fresh footage of the form.]**

**[SCREEN: Generate and show the report, then demonstrate the export]**

> "The Reports tab has more than the compliance report. **Member Records (All
> Members)** lets you pick a period — month, quarter, year, or lifetime — and
> export every member's completed records: CSV gives you one combined
> spreadsheet, PDF merges a section per member into a single document. There's
> also a **Hours Summary** CSV — hours by member, category, and type, which is
> exactly what most states want — and a **Certification** CSV listing every
> cert as valid, expiring soon, or expired."

**[SCREEN: Show the Member Records period selector with CSV and PDF buttons,
then the Hours Summary and Certification report cards]**

![Training Reports with Compliance, Hours Summary and Certification cards and the Member Records period selector and export buttons](../training/images/02-41-training-admin-reports.png)

> "And if you need just one person's training — say a member is moving to
> another department and wants their history — open their training history page,
> pick a period, and export their records as CSV or PDF right there."

**[SCREEN: On a member's training history, show the export period dropdown with
the CSV and PDF buttons]**

> "Having this at your fingertips replaces hours of digging through filing
> cabinets and spreadsheets. When the state inspector shows up, you hand them
> a comprehensive PDF in thirty seconds."

**[CALLOUT: "State inspection? PDF report in 30 seconds."]**

**[TRANSITION: Integration with events]**

---

## CHAPTER 4: Integrating Training with Events & Wrap-Up (8:15 – 15:15)

### TRAINING EVENTS (8:15 – 9:15)

> "Training and Events are connected. When you create an event with the type
> 'Training,' the form switches to the training-event form — the same four
> steps Training Administration uses. Its **Training Info** step holds the
> course, category and requirement it counts toward. Once the event exists,
> **Edit training details** on its **Training details** card opens the same
> step."

**[SCREEN: Events → Create Event, type "Training", the switch to the
training-event form, then its Training Info step with a course from the Course
Library and a requirement picked.]**

**[PRODUCTION NOTE — 2026-11-16. Rewritten for the one training-event form
(#4347). The "Training details (optional)" section and the Requirements &
Programs card are gone; the event page shows a read-only **Training details**
card. Saving training details needs **Manage all events**. New footage
needed.]**

> "After the event, **Finalize Attendance** — or **End Event** — writes a
> training record for every member who checked in, for the time they actually
> attended. Somebody left early? Fix their times with **Edit Times** first. Anyone
> with no time to credit is named in the finalize message. Have attendance
> reopened, set their times with **Edit Times**, and finalize again."

**[SCREEN: The event page after Finalize Attendance on a Training event — the
toast naming the records written, and the Training details card.]**

> "If the session was set to need an officer's confirmation, the attendance comes
> to you instead: **Review and approve** on the event's Training details
> card opens the approval page, where you can adjust anyone's minutes before you
> record it. Until then members see the class as **In Progress**."

> "One more change: Training events no longer add **admin hours**. The same
> hours were being counted twice — once as training, once as admin time."

**[CALLOUT: "Event attendance → automatic training credit"]**

**[SCREEN: The training-event form's Training Info step → Counts toward
attendance, a Session Attendance requirement ticked. Then the event card with the "Counts
toward attendance" badge.]**

> "If you run a Session Attendance requirement — 'attend sixty percent of the
> drills' — a drill only counts if it's linked. So when you create the session,
> tick the requirement under **Counts toward attendance**, for a single
> session or a recurring series. Forgot? Select **Edit training details** on
> the event page and change the ticks, even after attendance is finalized.
> Members see a **Counts toward attendance** badge on the event."

**[PRODUCTION NOTE — 2026-11-05. New beat, about 25 seconds; re-time Chapter 4.
Only a finalized, uncancelled session is "held". Past drills can arrive through
the department's historical import, which creates held sessions from company
drills enough members logged. See the Session Attendance beat in Script 05.]**

**[PRODUCTION: Rewritten 2026-09-30 because finalizing a Training event now
writes the training records. The beat now runs about 1:30 rather than 1:00 —
re-time Chapter 4 and the clip table when it is re-recorded.]**

### MULTI-CLASS COURSES & COHORTS (9:15 – 10:45)

**[PRODUCTION NOTE — 2026-12-18. Not filmed as a Part 2 cut: this summarizes Script 14,
filmed as `14-cohorts-01-syllabus` and `14-cohorts-02-generate`. Link those.]**

> "That works beautifully for a single class. But what about a recruit school?
> Fifteen classes, over two months, every one a different subject. Are you
> going to build fifteen events by hand — and then do it again next spring?"

**[SCREEN: Navigate to Training > Setup > Course Library, hover the "Manage
classes" icon on a course card named "Recruit School"]**

> "You don't have to. A course can carry its own class list. Click Manage
> classes on any course and you get a syllabus — every subject the course
> covers, in order."

**[SCREEN: Course Syllabus Builder (CourseSyllabusBuilder) showing an ordered
list of classes with day numbers and gap labels]**

> "Here's the part that makes it reusable: you don't put dates on these
> classes. You say how far apart they are. Orientation is day one. SCBA is the
> next day. Ladders is two days after that. Notice the builder even says it
> that way — 'Next day,' 'Two days later' — because that's how you'd describe
> it to somebody standing in front of you."

**[CALLOUT: "No dates on the syllabus — only spacing"]**

> "And if your school meets on a regular cadence, don't count days at all.
> Fill from pattern — Tuesdays and Thursdays — and it spaces every class out
> for you."

**[SCREEN: Click "Fill from pattern", select Tue and Thu, click Apply]**

> "Now the payoff. When a new class of recruits starts, go to Records, Course
> Cohorts, New cohort. Pick the course, pick a start date."

**[SCREEN: Navigate to Training > Records > Course Cohorts > New cohort, select
the course, set a start date, click Next]**

> "And stop right here, because this next screen is the one that saves you.
> Before anything is created, you see every single date the system worked out.
> This one got moved — it would have landed on a Saturday. This one's flagged
> because the classroom is already booked. And Labor Day is sitting right in
> the middle of your course, so it's offered to you as a day to skip."

**[SCREEN: The Preview step, scrolling the computed class list, pointing at an
amber warning, a per-class room picker and the suggested holiday chips]**

**[CALLOUT: "Preview shows every date — before a single event exists"]**

> "You can move any individual class, or skip one entirely. If the cohort meets
> in one room, set it once on the Schedule step; a single class can go to a
> different room here, and the preview checks it's free straight away. Then pick
> your recruits, and generate."

**[SCREEN: Cohort Detail → Roster tab: the "Add member" button; a member row
reading "N classes held before they joined — decide"]**

> "A recruit shows up a week late? Open the cohort's Roster tab and add them.
> For every class already held, you decide: credit it as completed, or schedule
> a make-up session for just that member. The decision panel opens on its own
> when somebody added late missed any."

**[CALLOUT: "Shift or cancel a cohort — all or nothing"]**

> "And if you shift or cancel the rest of a cohort and one class can't move — a
> finalized class, a room that's taken that day — nothing moves. You get the
> reason and the cohort is exactly as it was."

**[PRODUCTION NOTE — 2026-10-06. Two new beats, about 40 seconds total; re-time
this chapter and film the Roster tab (W27-3). Make-up credit is applied the
usual way when its attendance is finalized; "Credit as completed" writes the
training record straight away.]**

**[SCREEN: Roster step selecting members, then the Generate button; cut to the
Cohort Detail page with the full class timeline]**

> "Fifteen training events, on the calendar, each with its own training
> session. Your recruits see the whole schedule, they check in with the QR code
> the same as always, and when each class's attendance is finalized the hours
> flow into their pipeline. One screen instead of an afternoon."

### WHEN PLANS CHANGE (10:45 – 11:15)

**[PRODUCTION NOTE — 2026-12-18. Not filmed as a Part 2 cut: `14-cohorts-03-changes`
films Reschedule and Shift remaining. Link it.]**

> "And they will. Your SCBA instructor calls out. Weather kills a live-fire
> night. Somebody joins two weeks late."

**[SCREEN: Cohort Detail page, click Reschedule on one class, then show the
Shift remaining control]**

> "Reschedule one class and its calendar event moves with it — nobody loses
> their spot. Cancel one and everybody signed up sees a cancellation, not a
> class that quietly vanished. Or push everything that hasn't happened yet back
> a week, in one click — **Shift remaining** goes up to fourteen days either way.
> For a bigger move, reschedule the classes instead. A make-up night that was never on the syllabus goes on
> the calendar as an ordinary Training event, and a late joiner can't be added
> to a running cohort's roster from the app yet — settle the roster before you
> generate."

**[CALLOUT: "Reschedule · Cancel · Shift remaining"]**

> "One thing worth knowing: editing the course's syllabus does not change a
> school that's already running. That's on purpose — you don't want a recruit
> class re-scheduled underneath the recruits. Fix the syllabus and it applies
> to the next intake."

**[TRANSITION: External training]**

### EXTERNAL TRAINING (11:15 – 11:45)

**[SCREEN: Training Administration → Records → Submissions to Review]**

> "Training taken outside the department — courses at the fire academy,
> conferences, mutual aid training — reaches you two ways. Members submit it
> themselves with **Submit Training**, and it waits for you on **Submissions
> to Review**. Once approved, it counts toward any requirements it matches,
> just like internal training."

**[SCREEN: Training Administration → Settings & Data → Integrations (External Training
Integrations): a provider card with Sync Now and Mappings, then the Import
Queue]**

> "Or, if your members train on a platform like Target Solutions or Vector
> Solutions, connect it under **Integrations** and verify the connection to
> use scheduled sync. Target Solutions credits matched members automatically
> and rechecks the last thirty days daily for backdated completions. With
> other providers, new completions wait in the **Import Queue** for review."

**[SCREEN: Mappings window, matching an external user to a member; then the
provider's Import Queue with the **Import matching pending records** button]**

> "Matching is what credits the history. When you map an outside user to a member,
> that member's waiting records come in at once, so older training outside the
> sync window isn't left stranded in the queue. And **Import matching pending
> records**, on the provider's Import Queue, brings in every waiting record whose
> member you've already matched."

**[PRODUCTION NOTE — 2026-11-05. New, about 25 seconds (2026-10-22 row). The
provider needs a resolvable API host to capture the Import Queue screen.]**

**[PRODUCTION NOTE — 2026-10-04. Rewritten. The previous take described
**External Training Integrations** (ExternalTrainingPage) as the member
submission queue — it is the provider sync screen; member submissions are
Submit Training / Review Submissions. Wrong before this window; found, not
caused, by it. A Target Solutions provider saved before 2026-09-29 needs its
API Key and API Secret re-entered. About 15 seconds longer; re-time this
chapter and record both cues.]**

### SHIFT COMPLETION REPORTS & SKILL SCORING (11:45 – 13:15)

> "After each shift, officers file shift completion reports on their trainees.
> Let me show you the workflow."

**[SCREEN: Scheduling → Shift Reports → "New report". Pick a shift card from
the list.]**

> "Reports start from the shift, not the trainee. Go to Scheduling, open
> **Shift Reports**, click **New report**, and pick the shift — hours and calls
> auto-populate from attendance records for the whole crew. Then, for each
> trainee, note strengths and areas for improvement, and write a narrative."

**[SCREEN: The crew list. Under each intern a status line — Not started, In
progress, Submitted — linking to their evaluation page.]**

> "And the rating? If your department has a **shift evaluation form** and the
> trainee is in a program that uses it, they get that form instead of a single
> rating box. Each trainee who needs one has a status line under their name —
> not started, in progress, submitted — that opens their evaluation. You build the
> forms under **Training Administration, Settings and Data, Shift Evaluations**, link one to a
> program, and you can never fill one out for yourself. A trainee with no form
> still gets the 1-to-5 performance rating."

**[PRODUCTION NOTE — 2026-11-05. Re-record this cue. A member evaluated on a
department form is not offered the generic rating panel too (2026-10-31 / 11-01).
About 35 seconds; re-time Chapter 4. A submitted evaluation can still be
corrected (button reads Save changes). Evaluated shifts, Transports and Refusals
program requirements are credited from submitted evaluations.]**

**[PRODUCTION NOTE — 2026-10-04. Re-record this cue. The previous take filmed
"Training Admin > Shift Reports > Create"; there is no Create there. Training
Administration's **New Report** tab only points to Scheduling (**Go to Shift Reports**),
or, for a department without the Scheduling module, to **Log Shift Report**.
Wrong before this window; found, not caused, by it.]**

**[SCREEN: Show the skills section with 1-5 score buttons]**

> "New as of this update — you can now score each observed skill on a 1-5
> scale. **1 is 'Needs work', 3 is 'Competent', 5 is 'Excellent.'** These
> scores flow directly into the trainee's competency score history."

**[SCREENSHOT NEEDED]:** _Close-up of the skills scoring section showing
3-4 skills, each with violet 1-5 score buttons, score labels as tooltips,
the demonstrated checkbox, and comment field._

> "Skills highlighted in **green** are linked to formal SkillEvaluations — those
> scores feed competency tracking and pipeline progress. **Amber** skills are
> observed on reports but aren't formally tracked."

![Apparatus Skills settings for Engine showing a green linked skill, amber unlinked skills, and their legend](../training/images/video-16-apparatus-skill-linkage.png)

### BATCH REVIEW (13:15 – 14:15)

> "When you have a pile of pending reports — say, after a busy weekend — you
> can batch-review them."

**[SCREEN: Scheduling > Shift Reports > Review Queue]**

> "Check the reports you want to approve, or hit Select all. Then click
> 'Approve Selected' — up to 100 at a time. You can also batch-flag reports
> that need follow-up, with a comment saying why."

![Review Queue with three reports selected, Flag Selected and Approve Selected buttons, and a shared comment field](../training/images/03-61-review-queue-batch.png)

> "Flagged reports appear in their own tab, and you can re-review them later."

**[SCREEN: Show the Flagged tab with a few flagged reports]**

### TRAINING OFFICER'S WORKFLOW (14:15 – 14:45)

> "Let me summarize the Training Officer's workflow."

**[CALLOUT: Workflow steps appearing one at a time]**

> "**Weekly:** Check the dashboard and your notifications for new submissions
> and approaching expirations. Approve or reject any member-submitted external training.
> Review pending shift reports — batch-approve routine ones, flag any that
> need a closer look."

> "**Before Training Events:** Ensure the event is linked to the correct
> requirement. Prepare any skills testing templates needed."

> "**After Training Events:** Finalize the event's attendance — that writes
> every attendee's record — and approve it if the session needs your
> confirmation. Update
> skills testing records if practical evaluations were conducted. File shift
> completion reports with skill scores for any on-shift training observations."

> "**Monthly:** Review the Compliance Matrix — or, if you switched it on, the
> training officer report that lands in your inbox on the first. Identify
> members falling behind. Plan next month's training calendar to address gaps."

**[PRODUCTION NOTE — 2026-12-11. Line extended for the monthly training emails
(#5095); keep the original if the take predates them.]**

**[PRODUCTION NOTE 2026-12-18: filmed as `16-training-05-workflow`, with the
extended monthly line. The callout runs as the closing card ("Weekly · Before
events · After events · Monthly · Quarterly") rather than one step at a time,
and each step plays over the screen it uses: the Overview, the Skills Testing
templates, an accepted scorecard, the Compliance Matrix queue and Reports. The
weekly review of submissions and shift reports is narrated over the
administration areas rather than opened. It ends on an added line, "That's
the rhythm. The system does the tracking, so your routine stays short."]**

> "**Quarterly:** Generate compliance reports for the Chief and officers.
> Review and update training requirements if state mandates have changed."

### WRAP-UP (14:45 – 15:15)

> "The Training Officer role is about keeping the department ready. The Logbook
> automates the tracking, the reminders, and the reporting — so you can focus
> on the actual training."

> "That's both halves of the Training Officer guide. If you run psychomotor
> evaluations — NREMT skill sheets, department checkoffs — **Script 15** is your
> next one; it goes considerably deeper than Chapter 2 did. If you're setting up a
> recruit school, **Script 11** builds the pipeline and **Script 14** builds the
> class schedule."

> "And if you want to see what all of this looks like from the other side, the
> member's guide shows the platform as a firefighter experiences it — RSVP, check
> your training, view the schedule."

**[SCREEN: End card with subscribe, next video link, and playlist link]**

**[PRODUCTION NOTE — 2026-12-18. Recorded as `16-training-06-wrap-up`, as title
cards. "Script 15 / 11 / 14" are named by their series titles (Skills Testing,
Building a Training Pipeline, Multi-Class Courses & Cohorts), and "RSVP" is
"replying to events". "The Logbook automates…" is narrated as "The system
handles…": the transcriber hears the product name as "law book".]**

---

## Clip Extraction Guide

| Clip                          | Timecode    | Standalone Title                                         |
| ----------------------------- | ----------- | -------------------------------------------------------- |
| Skills Testing Walkthrough    | 1:15–5:15   | "Running a Skills Test in The Logbook"                   |
| Compliance Reporting          | 5:15–8:15   | "Generating Compliance Reports"                          |
| Multi-Class Courses & Cohorts | 9:15–10:45  | "Schedule a Whole Recruit School in One Shot"            |
| When Plans Change             | 10:45–11:15 | "Rescheduling a Class Series Without Touching 15 Events" |
| Shift Reports & Skill Scoring | 11:45–13:15 | "Filing Shift Reports with 1-5 Skill Scoring"            |
| Batch Review                  | 13:15–14:15 | "Batch Reviewing Shift Reports"                          |
| Training Officer Workflow     | 14:15–14:45 | "The Training Officer's Weekly Routine"                  |

---

## Production Notes

- **Record the Chapter 1 cold open last.** It refers back to Part 1's closing
  state, so shoot it against the same demo data Part 1 ends on — otherwise the
  Compliance Matrix won't match what viewers just watched you build.
- Chapter 2 deliberately stops short. Resist re-covering disclosure settings or
  the void/cancel distinction here; that is Script 15's job and duplicating it
  means two videos to re-record every time the feature moves.
- The workflow beat (14:15) is the most-clipped segment of the original
  26-minute cut. Give it a clean in-point.

## AUGUST 14 RELEASE INSERTS — HONEST SKILL STATE AND LINKED SESSIONS

### Add to Skills Testing — 1:00

**[PRODUCTION NOTE — 2026-12-18. Not filmed separately, per the note to keep Script 15
canonical: the timer and two-examiner beats are `15-skills-04-conflict`, and
the export beat is `6-member-08-your-scope`.]**

> "A failed step can cost points without automatically failing the entire test;
> critical criteria and the configured passing rule still control the result.
> Resume conflicts are scoped to the current test and require refresh/reconcile,
> not a blind retry. Result visibility and official-test policy are enforced by
> the server, including what appears in a trainee's personal export."

### Add to Training Events — 0:45

**[SCREEN: session editor with Requirement, Course, and Program.]**

> "Link a session to the requirement, course, and program it should advance.
> Before attendance is finalized, **Edit training details** on the event page
> opens the whole Training Info step. The server checks every link when it
> saves: a category, program, phase or requirement from outside this
> department is refused. A Session Attendance requirement is not linked here
> at all — it goes under **Counts toward attendance**."

**[PRODUCTION NOTE — 2026-12-18. Narration brought into line with the filmed
`16-training-03-links` (#5410). Two lines of the earlier wording are cut, not
re-recorded: "mismatched links are rejected" is wrong — the service
deliberately does not require the phase to belong to the program — and the
claim that deleting a program cannot take a requirement it does not own was
not verified against the code. Shoot the session editor with
`16-training-03-links`.]**

## DECEMBER 2026 INSERT — DEPARTMENT QUALIFICATIONS

### Add after Compliance Requirements Configuration — about 0:40 (optional)

**[SCREEN: Training Administration → Curriculum → Qualifications. Add "Rescue Swimmer",
then the Course Library with a course's Certifies set to it.]**

> "Not every speciality is on the built-in list. Under Curriculum,
> Qualifications, add your own — say, Rescue Swimmer. Put it on a member from
> their profile, have a course certify it, and tick it for one of your own
> seats in Scheduling Settings. It never clears a built-in seat like driver or
> officer."

**[PRODUCTION NOTE — 2026-12-12 (#5150). Film as a training officer without
**Manage member profiles**, so the built-in choices in the course's
**Certifies** list show greyed out — that is the permission split, and it is
correct. If a card on the member profile is shown, an officer-entered one
with **Also supported by completed training until …** is the clearest
example. Details: docs/training/02-training.md, "Department
Qualifications".]**

**[PRODUCTION NOTE — 2026-12-12 (#5186). If a **From a training record** card
is shown, its remove button is now **Withdraw**: the card stays on the profile
marked **Withdrawn**, and only an officer's **Restore** brings it back. Do not
narrate "remove it" over that button.]**

**[PRODUCTION NOTE — 2026-12-19. Filmed as `16-compliance-06-withdraw`, about
1:35 on its own, as an officer holding **Manage member profiles** (EMT is a
built-in qualification, which a training manager alone cannot change). Where
the app differs from the note above: **Withdraw** and **Restore** are icon
buttons (the bin, and a circular arrow) whose names show only as their tooltip
and accessible label, so the take hovers the bin before selecting it. The
**Withdraw qualification?** dialog has an optional **Reason** and the buttons
**Keep it** / **Withdraw**; the card then reads "Withdrawn _date_ by _name_:
_reason_". **Restore qualification?** (**Leave withdrawn** / **Restore**)
counts the card again only while completed training still supports it, and
removes it otherwise; editing and saving a withdrawn card also brings it back,
as a direct entry. An **Entered directly** card keeps **Remove** with no
reason field and is deleted — unless completed training also supports it, in
which case a **From a training record** line stays.]**

**EDITOR:** Add 1:45 and re-time Chapters 2–4 and the clip table. Keep Script 15 as the canonical detailed skills-testing demonstration.

## DECEMBER 2026 INSERT — ONLINE KNOWLEDGE TESTS

### Add after Skills Testing (Chapter 2) — about 1:00

**[SCREEN: Training Administration → Evaluations → **Knowledge Tests**. The
section buttons **Tests**, **Question Banks & Topics** and **Grading Queue**;
select **New test**.]**

> "Skills testing is hands-on. For the written side there are **Knowledge
> Tests**, under Evaluations. Select **New test**, give it a name and a passing
> score, and choose **All or nothing** or **Partial credit** — partial credit
> means three right matches out of four earns three points, not zero."

**[SCREEN: Adding a question: the question-type list open; then a scenario
block with **Locked progression** on.]**

> "There are nineteen question types — multiple choice, matching, ordering,
> numeric with a tolerance, a hotspot on a photo, even a file or video upload.
> Group questions into a scenario, like a dispatch report followed by the
> questions it raises, and turn on **Locked progression** so members answer
> one at a time and can't go back."

**[SCREEN: Test **Settings**: **Counts toward requirements** with two
requirements ticked; **Reusable question banks**; **Draw and shuffle** with a
draw quota row; **Retake rules**.]**

> "Under **Settings**, tick the requirements it **Counts toward** — one test
> can credit up to twenty-five, each with its own passing score. Link a
> reusable question bank, so radio terminology lives in one place and every
> test can draw from it. **Draw and shuffle** gives each member a different
> paper, with quotas by topic or question type. And **Retake rules** decide
> whether a retake draws a fresh paper, waits a cooldown, or needs an officer
> to unlock it."

**[SCREEN: **Publish**; then **Grading Queue** with an attempt under **Pending
review** → **Grade questions** → **Finalize attempt**.]**

> "Publish it. If the banks and quotas can't make a complete paper, publishing
> is refused rather than handing someone a short test. Open-ended answers and
> uploads wait in the **Grading Queue**: grade them against your rubric, then
> **Finalize attempt**. Until you do, the member sees **Awaiting officer
> review**, and no pass and no credit are recorded."

**[PRODUCTION NOTE — 2026-12-18. New, about 1:00 (#5347, #5352). Use a seeded
test like the one behind the user guide's screenshots
(`scripts/screenshots/seed_knowledge_tests.py`): a bank, a scenario block and
one attempt awaiting review. Details, including how each type is scored:
docs/training/02-knowledge-tests.md. The member's side is in Script 06's
December insert and short 8BX; do not repeat it here.]**

**[PRODUCTION NOTE — 2026-12-18, as filmed (`16-training-07-knowledge-tests`).
Four differences from the beats above. Linked requirements, banks, draw quotas
and retake rules are all set in the one **New knowledge test** form, not a
separate settings step. A test's own passing score overrides every linked
requirement's for an online attempt, so the take leaves **Passing score**
blank and lets each requirement keep its own. Partial credit on a matching
question is the question's points times the share matched — three of four
right earns three quarters of the points, which is three only on a
four-point question. And "Grade questions" is a screen-reader label; the
on-screen steps are **Review attempt**, **Enter grade**, **Finalize
attempt**, then **Finalize**.]**

**EDITOR:** Add 1:00 and re-time Chapters 2–4 and the clip table.
