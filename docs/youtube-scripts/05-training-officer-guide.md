# Script 5: Training Officer, Part 1 — Building Your Training Program

**Video Type:** Role-Based Guide (Medium-Form)
**Estimated Length:** 13–15 minutes
**Target Audience:** Training Officers, Safety Officers, Compliance Officers
**Roles Covered:** training_officer, safety_officer
**Chapters:** 5 (each designed as a standalone clip)
**Requires permission:** `training.manage`. Since 2026-08-25 there is a narrower alternative, `training.configure`, which grants **the member-disclosure policy and nothing else** — how much of an officer's written assessment the assessed member may read. Every other training setting (shift reports, the report form, apparatus mapping, the rating scale, the review workflow) returns 403 without `training.manage`, which on its own still covers the full payload. So a Membership Coordinator can be given `training.configure` for that one panel without gaining the power to edit anybody's records. **A take saying the visibility panel is behind "training management" is wrong; so is a take implying `training.configure` covers the module's other settings.**

> **This is Part 1 of two.** Part 1 sets the system up: the dashboard, building
> programs and requirements, and recording completions.
> [Part 2](./16-training-officer-part-2.md) uses it: evaluating members, proving
> compliance, and putting training on the calendar.
>
> They were one 26-minute video. The break is where a training officer has
> something to go away and do — build their real requirements — rather than
> fourteen more minutes of features that need those requirements to exist first.

---

## CHAPTER 1: Introduction — The Training Officer's Mission (0:00 – 1:30)

### HOOK (0:00 – 0:30)

**[SCREEN: Training Officer Dashboard (TrainingOfficerDashboard) showing
compliance percentages, expiring certifications, upcoming training sessions,
and skills testing status.]**

> "Is everyone certified? Who's expiring next month? Did the new members
> complete their probationary requirements? If those questions keep you up at
> night, this video is for you. I'm going to show you how The Logbook makes
> training management actually manageable."

### OVERVIEW (0:30 – 1:30)

> "As Training Officer, you have manage access to the Training & Certifications
> module, plus view access to Members, Events, and Scheduling. You can create
> training programs, record completions, track certifications, manage
> requirements, and run skills testing — all from one place."

**[CALLOUT: Training Officer capabilities list]**

> "This is Part 1 of two, and it's the setup half. We'll cover the Training
> Officer Dashboard, building training programs and the requirements inside them,
> and every way a completion gets recorded — by you, in bulk after a class, or by
> a member submitting their own."

> "By the end of it the system knows what your department owes and what's been
> paid against it. **Part 2** is about using that: skills testing, compliance
> reporting, and putting training on the calendar."

**[CALLOUT: "Part 1: build it · Part 2: run it"]**

**[TRANSITION: Dashboard walkthrough]**

---

## CHAPTER 2: The Training Officer Dashboard (1:30 – 4:00)

### DASHBOARD OVERVIEW (1:30 – 2:30)

**[SCREEN: Navigate to Training → Dashboard (TrainingOfficerDashboard)]**

> "Your dashboard is your mission control. Let's break down what you're
> seeing."

**[SCREEN: Point to each section as you describe it]**

> "**Department Compliance** — the big number at the top. This is the percentage
> of your department that's compliant, graded the same way the Compliance
> Matrix grades it — a member's compliance profile and your own thresholds
> decide who counts, not a flat hundred percent. The goal is 100%, but in
> reality, you'll spend most of your time managing the gap."

> "One detail: a member nothing applies to — no requirement covers them yet, or
> every one is still in its catch-up period — is **not applicable**, not
> compliant. They're left out of the percentage rather than flattering it."

**[PRODUCTION NOTE — 2026-10-06. Reworded (TR4-3, TR4-4). The card used to
count a member compliant only at exactly 100% and ignored profiles and
thresholds; it now agrees with the matrix it links to. Departments using
profiles, or a threshold under 100%, will see the number move on upgrade, and a
member with nothing to be graded on no longer counts as compliant. Do not
narrate a pre-upgrade figure as current.]**

**[CALLOUT: Arrow pointing to compliance percentage]**

> "On a brand-new department that number reads **Not set up** instead — with no
> requirements there's nothing to measure anyone against, and a hundred percent
> would be a lie. Until you've built the basics, a **Set up training for your
> department** checklist sits at the top of this page and walks you through it
> in order."

**[B-ROLL: A fresh department's Training dashboard — the "Set up training for
your department" guide and the Department Compliance card reading "Not set
up". Added 2026-10-04; about 12 seconds, re-time Chapter 2.]**

> "**Upcoming Expirations** — this is your early warning system. It looks
> ninety days ahead and shows you the next five, each with its expiry date and
> the number of days left. If you see a cluster of CPR certs going in the same
> month, that's your cue to schedule a class."

**[PRODUCTION NOTE — 2026-11-23. Narration changed: each Upcoming Expirations
row now reads the date beside the countdown, "Dec 19, 2026 · 26d", and the
Recent Completions and Requirements Status cards print "Nov 20, 2026" instead
of "2026-11-20". Any take showing a bare "26d" or a raw date is dated; re-shoot
the dashboard cards.]**

**[CALLOUT: "Ninety days ahead — and nothing behind you"]**

> "One thing to know about that card, because it will catch you out. It only
> looks **forward**. A member whose cert lapsed last month has already fallen
> off it — they're past their date, so they're not 'upcoming' any more. Don't
> use this as your overdue list. It's the ninety days in front of you, and
> that's all it is."

> "**Members Needing Intervention** — this is a different question. Not 'whose
> card expires soon' but 'who has requirements they haven't met.' That's where
> you'll find the people who need a conversation."

> "**Recent Completions** — training that's been recently recorded, either by you
> or by members submitting their own external training."

**[PRODUCTION NOTE — CORRECTED 2026-08-23: this dashboard was rebuilt into a
nine-widget grid. The card is titled **Department Compliance** on screen even
though the Customize panel lists it as "Compliance Overview" — read the on-screen
title. There is no longer any "Expiring Soon" or "Overdue Training" card; the
previous narration named both. `expiring_records` is **not sorted**, so do not
say "soonest first" on camera.]**

### EXPIRING CERTIFICATIONS TAB (2:30 – 3:30)

**[SCREEN: Click into the Expiring Certifications tab (ExpiringCertsTab)]**

> "The Expiring Certifications tab gives you a detailed view. Pick the window —
> thirty, sixty or ninety days, six months, or a year — and the list shows every
> current card expiring inside it, plus the ones already expired."

**[SCREEN: Change the window from 90 days to 1 year; point at the three summary
cards — Expired, Critical (≤30d), and Warning, whose title follows the window
(Warning (31–365d))]**

> "The three cards add up to the list: expired, due within thirty days, and
> everything else in the window. A card somebody has already renewed doesn't
> show up as expired, and neither does anyone who has left."

**[PRODUCTION NOTE — 2026-12-14. Narration rewritten against the screen. The
previous take filtered by certification type and exported a CSV; the tab has
neither, only the window picker. Since 2026-12-13 (#5151) the Warning card runs
to the chosen window (it stopped at 90 days, so the 180-day and 1-year windows
listed certificates no card counted), and the list leaves out renewed cards
and former members. Re-film with the window changed to show the Warning title
moving.]**

### COMPLIANCE MATRIX (3:30 – 4:00)

**[SCREEN: Navigate to the Compliance Matrix tab]**

**[EDITOR NOTE (2026-09-05): REWRITTEN. This beat described a member ×
requirement grid of coloured cells. **That grid no longer exists** — it was
replaced by a triage rail, so any take walking the matrix is wrong, not merely
dated. Re-shoot; do not re-use the old footage.]**

> "The Compliance Matrix isn't a wall of coloured squares any more — it's a
> queue. Members grouped by where they stand, worst first, and you work down it."

**[SCREEN: The triage rail. Point at the top group.]**

> "The old grid could tell you _that_ somebody was short. It couldn't tell you
> **by how much**, and it gave you nowhere to go next. Now every row carries the
> number behind it — 'six of twenty-four hours', 'lapsed forty-one days ago',
> 'expires in twenty-six days.'"

**[SCREEN: Step through two members using the rail.]**

> "You step through them one at a time, worst first. That's the whole change:
> it went from a thing you read to a thing you work."

**[CALLOUT: "The Compliance Matrix = your work queue, worst first"]**

**[SCREEN: Come in from the dashboard's Needs Attention widget instead, and
land already filtered.]**

> "One more. If you get here from the dashboard's non-compliant link, it now
> lands filtered on exactly those members. It always sent the filter — the grid
> just ignored it and dropped you in the full roster."

**[SCREEN: Above the list, the member-class switch set to Administrative; the
summary line reads "tracked administrative members". Then Print, with the switch
back on All.]**

> "Does your roster have more than one member class? Then there's a switch above
> the list — **All**, **Operational**, **Administrative**, **Social**, only the
> classes you have. Pick one and you see just those members, against just the
> requirements that grade them, so an administrative member isn't read against a
> column of operational drills. **Print** and the CSV follow the switch, and
> printing with **All** gives one table per class."

**[SCREEN: A member's detail with a reduced hours requirement; the note
"Adjusted for 3 months on leave".]**

> "And when a member has been on leave, the cell says so — 'Adjusted for three
> months on leave', with the original and the adjusted target side by side. How
> a month that's only partly covered by leave is treated is a department setting
> called **Months on leave**. Part 2 shows where."

**[SCREEN: A member's detail: CPR/BLS Certification reading "On file" with
"(Expires Mar 14, 2027)"; then another member reading "Expired" "(Mar 14,
2026)"; then the CSV open in a spreadsheet, sorted on the CPR/BLS
Certification expiry column.]**

> "Certifications read the way your members see them on My Training: **On
> file** with the date it expires, **Expired** with the date it lapsed, or
> **Not recorded**. And the CSV has an expiry column for each certification,
> so sort it and you know whose card runs out first. The printout puts the
> date under the mark, too."

**[PRODUCTION NOTE — 2026-11-23. New beat, about 20 seconds; re-time
Chapter 2. Since 2026-11-23 the matrix no longer shows "Expires in 26 days" or
a window date on a certification; a take showing those on a certification row,
or a printout with no dates under the certification marks, is dated.]**

**[PRODUCTION NOTE — 2026-11-21. Footage check, no narration change required.
Since 2026-11-20 an hours requirement in a member's detail leads with the
monthly average against the monthly pace — "2/2 hrs/mo avg" — and the total
moves to the line beneath ("6 of 24 hours total"); the colour still follows
the total. Any take showing an hours cell with only "6 of 24 hours" is dated.
Optional one-line add after "the number behind it": _"For hours you also get
their monthly average against the pace you need, so you can see who's falling
behind before the year runs out."_]**

**[PRODUCTION NOTE — 2026-12-15. Footage check, no narration change required.
Since #5241 an hours total in a member's detail prints at the quarter hour it
is graded on ("83.25 of 72 hours total", not "83.3"), and a met cell draws a
full bar. Since #5270 a certificate's expiry is read against today even when
the current month is excluded, so a card that lapsed earlier this month reads
**Lapsed**, not green. A take with an hours total to one decimal, or a
just-lapsed certificate still green, is dated.]**

**[PRODUCTION NOTE — 2026-11-05. Two new beats, about 35 seconds; re-time
Chapter 2. The member-class switch (2026-10-27) and the class-split printout
need a department with more than one member class. Leave beside the hours is
2026-11-02: a reduced cell names its months "on leave" only where a leave of
absence covered them, "waived months" where a training waiver did. Upgrade
note: every department starts on **Full month (default)**, so a member with
part of a month on leave may now owe less than before.]**

**[EDITOR NOTE: two grading fixes shipped with this, both in the members'
favour, so a department's percentages may **rise** after the upgrade. A member
exempt from a requirement could never reach 100%, because the percentage divided
by every active requirement while counting only the applicable ones. And a
certification with weeks left counted as a failure — a member holding a card
valid for another 26 days rendered under "Compliant" reading "1 of 2 met · 1
open item". Do not narrate a pre-upgrade percentage as the current one.]**

**[TRANSITION: Programs section]**

---

## CHAPTER 3: Training Programs & Requirements (4:00 – 8:00)

### UNDERSTANDING PROGRAMS VS. REQUIREMENTS (4:00 – 5:00)

> "Before we create anything, let's understand the hierarchy. **Training
> Programs** are collections of requirements. Think of a program as a
> curriculum — 'Firefighter I Certification' or 'Annual Recertification.'"

> "**Training Requirements** are the individual items within a program — 'CPR
> Certification,' 'Hazmat Awareness,' 'Ladder Operations.' Each requirement has
> a recurrence interval — how often it needs to be renewed."

**[CALLOUT: Two-level diagram: "Program" → contains → "Requirements"]**

### CREATING A TRAINING PROGRAM (5:00 – 6:30)

**[SCREEN: Navigate to Training Administration → Curriculum → Programs. The department's
existing programs are listed; click "New Pipeline."]**

> "Programs live under **Curriculum**. That tab shows the programs you already
> have, so you see what exists before you add another. Let's create an annual
> recertification program. Click **New Pipeline** — the wizard opens right there."

**[SCREEN: Fill in the Program Info step]**

> "**Program Name:** 'Annual Firefighter Recertification.' That's the only
> required field. **Description:** 'Required annual training and certification
> renewals for all active firefighters.' There's also a **Program Code** if your
> department uses short codes."

> "**Time Limit (days):** You can set a program-level deadline or let individual
> requirement deadlines govern."

**[PRODUCTION NOTE — 2026-11-05. Corrected against the screen. The previous take
clicked "Create Program" and filled a Target Audience picker; neither exists.
The Programs tab lists existing programs (2026-10-25) and **New Pipeline** opens
the wizard. Script 11 walks the wizard in full; keep this beat short.]**

### ADDING REQUIREMENTS (6:30 – 7:30)

**[SCREEN: Navigate to Training Requirements (TrainingRequirementsPage)]**

> "Now let's add the individual requirements. The fastest way is 'Use
> Template' — The Logbook ships with templates for the standards most
> departments run every year: NFPA annual training, NREMT recertification,
> CPR/BLS, OSHA bloodborne pathogens, HIPAA awareness, SCBA fit testing,
> NIMS/ICS courses, and more."

**[SCREEN: Open the template picker, select a template, and show the create
form pre-filled with its values]**

> "Picking a template doesn't save anything yet — it pre-fills the create form
> so you can confirm the hours, the due date setup, and who it applies to
> before it goes live."

> "For anything department-specific, click 'Create Requirement' instead and
> build it from scratch."

**[SCREEN: Fill in a requirement form]**

> "**Requirement Name:** 'CPR/AED Certification.'
> **Category:** 'Medical' — categories help organize and filter.
> **Frequency:** 'Every 2 Years' — the system will automatically flag members
> when their completion date is approaching the two-year mark.
> **Required Hours:** If there's a minimum hour requirement, enter it here."

**[PRODUCTION NOTE — 2026-12-14. Since 2026-12-13 (#5151) **Required Hours**
shows only when **Requirement Type** is **Hours**; on a Certification or any
other type the box is gone (a number typed there was never saved). Film this
form with the type set to **Hours**, or drop the Required Hours line for a
CPR/AED certification. The template picker's one-time templates now carry a
white **One Time** badge (they read "Calendar Period"), and cards say **Every 2
years** rather than "biannual"; re-film the picker if it is in shot.]**

**[SCREEN: Scroll to the "Shift Credit" section of the form — the checkbox
"Shift attendance satisfies this requirement"]**

> "One box to know about on an hours or shifts requirement: **Shift Credit**.
> Tick it when time on shift should count toward this requirement. Leave it
> unticked for ordinary training hours — annual hazmat hours, say — so a member
> can't look compliant on the scheduling Shift Compliance report just because
> they worked duty shifts. A shifts requirement starts ticked; an hours one
> starts unticked."

**[PRODUCTION NOTE — 2026-10-06. New beat, about 20 seconds; re-time Chapter 3
and re-record the form (W37-2). The Shift Compliance report now grades only the
shift-credited requirements, so an existing hours requirement drops off that
report until somebody ticks the box. Also: a requirement scoped by **role** is
matched against the member's **rank**, and a certification requirement matches a
course by its linked course, training type or registry code — not by the
course's name containing the requirement's name (name matching survives only
for requirements that existed at the upgrade, up to that day). Neither needs
narration; both can move a department's percentages.]**

**[SCREEN: Scroll to the "Existing Members" section: Apply to everyone /
Exempt existing members / Give a catch-up deadline]**

> "And decide what happens to the people already on your roster. **Existing
> Members** gives you three choices: hold everyone to it now, exempt anyone
> who joined before a cutoff, or give existing members a catch-up deadline.
> Adding a requirement in March shouldn't make half the department
> non-compliant overnight."

**[PRODUCTION NOTE — 2026-10-04. The field is labelled **Frequency**, not
"Recurrence" (pre-existing). Existing Members is new (2026-10-03), about 15
seconds; re-time Chapter 3 and re-record the form.]**

> "Create requirements for each item: CPR, Hazmat Awareness, SCBA Fit Testing,
> Blood-Borne Pathogens, Ladder Operations — whatever your department and state
> require."

**[SCREEN: Show several requirements created in a list]**

**[SCREEN: Open Create Requirement and choose the type "Session Attendance". The
form shows "Sessions to Attend (%)" and no hours box.]**

> "One more type, for drills. Not every requirement is about hours. 'Attend sixty
> percent of the company drills this year' is about turning up. Choose
> **Session Attendance**, and instead of hours you enter **Sessions to Attend**,
> as a percentage."

> "A drill counts toward it only if it's linked, so when you create a training
> session, tick the requirement under **Counts toward attendance** on the
> **Training Info** step. Ticking it also suggests who the session is
> mandatory for, on the next step — check that suggestion. You can change the
> links later with **Edit training details** on the event page, even after
> attendance is finalized. Members see a **Counts toward attendance** badge beside
> **Mandatory** on the event."

**[CALLOUT: "Session Attendance = turn up, not hours logged"]**

> "A member isn't charged for a drill held before they joined, and a leave or
> waiver covering the day excuses it unless they came anyway. Missed one for a
> good reason? That's a training waiver. The rare exception is the Chief's
> override, which the Chief uses from the member in the Compliance Matrix — and
> only if you ticked **Allow the Chief to override it for a member** on the
> requirement."

**[EDITOR — 2026-11-22. Footage and wording check, no re-record required. A
training officer cannot give **themselves** a training waiver, nor extend or
turn back on one they hold: the Waivers page answers "You cannot grant or
change your own training waiver. Ask another training officer, or submit a
leave request." Do not film an officer waiving their own requirements. If a
line is wanted after "That's a training waiver": _"— recorded by another
officer if it's your own."_]**

**[EDITOR — 2026-12-11. Footage check, no re-record required. Two things now
show that older footage lacks. The requirement form has a **Tell the chief
after this many days out of compliance** field (the chief's monthly
escalation, #5095; covered in Script 16, Chapter 3); a form filmed before it
is fine as long as the field is not described. And a session waiver request's
decision page shows **Waivers used** under a limit, with a warning in
**Decide** when the member has none left (#5127). If a waiver line is wanted:
_"The request page tells you how many the member has already had, before you
decide."_ Since 2026-12-11 (#5146) a member excusing a whole recurring series
sends it as one submission, and the deciding officer gets one notice and one
email for the series with a single **Review requests** button, not one per
session. Footage of a bell full of per-session waiver notices is out of date.
Since 2026-12-12 (#5192) the Waiver Requests queue groups a series' waiting
requests under one line with **Approve all**, which approves them earliest
first up to the member's limit and tells the member once; denials are still
one at a time. Do not narrate "each request is decided on its own" over the
queue.]**

**[PRODUCTION NOTE — 2026-11-05. New beat, about 45 seconds; re-time Chapter 3
and record the requirement form and the create-session checklist. The override
is tied to holding a Chief position, not a permission, so no role reaches it.
The cell reads "Met by the Chief's override". Details: docs/training/02-training.md,
"Session attendance requirements".]**

**[SCREEN: Scroll below the requirements list to the Import from Registry panel.]**

> "And if you'd rather not type the standards in: below your list there's
> **Import from Registry** — NFPA, Pro Board and the NREMT levels. It sits below
> the list on purpose, so your own requirements are the first thing you see."

**[PRODUCTION NOTE — 2026-11-05. Registry import moved to Curriculum →
Requirements (2026-10-25) and below the list (2026-11-05). About 10 seconds.]**

### PICKING THE COURSE, NOT TYPING ITS NAME (7:00 – 7:20)

**[SCREEN: A Course requirement; the course library picker open, filtering to
"CPR".]**

> "If the requirement type is Courses or Certification, you pick from your course
> library. Don't type a course name — pick it."

**[CALLOUT: "Check any Course requirement you built before August 2026"]**

> "And this is worth pausing on if you've been running The Logbook a while. This
> page used to take typed-in course names, one per line. But compliance matches on
> the course **record**, not on the text — so a typed name never matched anything,
> and the requirement showed **everyone** as permanently incomplete. If you've got
> a course requirement with a whole column of red that you can't explain, that's
> almost certainly it. Re-open it, pick the courses, done."

> "The same picker is in the pipeline wizard, which means a recruit-school phase
> and your department-wide rule can point at the _same_ CPR course. One completion
> satisfies both."

### "TAKEN WITHIN THE LAST 180 DAYS" (7:20 – 7:45)

**[SCREEN: The freshness window field beside the course picker; set it to 180.]**

> "Next to the picker there's a freshness window. 'Taken within the last hundred
> and eighty days.' It's off by default."

> "This is the thing a one-time requirement genuinely can't express. One-time
> means done once, done forever — so somebody's 2023 CPR reads as satisfied. For
> your annual roster that might be fine. For a recruit school it's exactly wrong."

**[CALLOUT: "Rolling period = how often. Freshness window = how old."]**

> "Don't mix it up with a rolling period. Rolling asks _how often must this be
> redone_ — that's an obligation on the member. Freshness asks _how old may this
> completion be_ — that's about one record. They're independent on purpose, so
> your department's one-time CPR rule and a recruit pipeline's 180-day one can
> point at the same course and disagree about the same record."

**[SCREEN: Attempt to apply an old record to the requirement; refused before
saving.]**

> "And you can't sign around it. Applying a three-year-old record to a 180-day
> requirement gets refused before anything saves — which is the point, since
> otherwise the officer sign-off quietly defeats the rule the officer set."

### LINKING REQUIREMENTS TO PROGRAMS (7:45 – 8:00)

> "Once your requirements exist, add them to your program. Open the program,
> click 'Add Requirements,' and select the ones that belong."

**[SCREEN: Show adding requirements to a program]**

> "Now when a member views this program, they see every requirement with their
> completion status — green checks for completed, warnings for expiring, red X's
> for missing."

**[TRANSITION: Recording training]**

---

## CHAPTER 4: Recording Training Completions (8:00 – 12:00)

### RECORDING FOR INDIVIDUAL MEMBERS (8:00 – 9:30)

**[SCREEN: Navigate to a member's training history
(MemberTrainingHistoryPage)]**

> "There are several ways to record training completions. The most direct: go
> to a member's profile, click on their training history, and add a completion."

**[SCREEN: Click "Record Training" or "Add Completion"]**

> "Select the requirement — 'CPR/AED Certification.' Enter the completion date,
> the expiration date if applicable, any notes, and optionally upload a copy of
> the certification document."

**[SCREEN: Fill in the completion form with a sample cert]**

> "Having the cert document attached is a best practice — it's your proof of
> completion for audits and compliance checks."

**[SCREEN: On the member's training history, click the "Files" action on a
record to open the Attachments panel]**

> "On any existing record, the **Files** action opens its attachments. You can
> upload a certificate, transcript, or completion letter — PDF, image, or Word
> doc, up to 25 megabytes — and download it again later. Uploaded the wrong
> file? The bin icon beside it removes it, and the record stays. A member can
> remove a file they uploaded themselves; as a training officer you can remove
> any file uploaded to a record. The one thing nobody removes here is a
> certificate that came in with an approved self-report — the approval rests
> on it, so it has no bin icon."

**[EDITOR — 2026-11-21. Re-record the end of this line (about 15 seconds of
new narration): removing a file from a training record is new. Show the bin
icon beside an uploaded file, select it, and the "Remove file" / "Keep it"
confirmation. Any take that says files can only be uploaded and downloaded is
dated.]**

![Training record attachments with an uploaded certificate, Download and delete controls, and Upload certificate](../training/images/02-79-training-attachments.png)

### FINALIZING A TRAINING SESSION (9:00 – 9:30)

**[SCREEN: Show the training-event form's **Training Info** step (step 2),
highlighting the **Require sign-off** checkbox under _Training completion_]**

> "When you create a training session, the second step, **Training Info**, has a
> **Require sign-off** box under _Training completion_. This controls what happens when the class is over and
> someone presses **Finalize Attendance** on the event page. Leave it unchecked
> — the default — and finalizing completes every checked-in attendee's training
> record, with the minutes they were actually there. Check it, and those
> records stay in progress until an officer who holds training management
> approves them — from the emailed link, or **Review and approve** on the
> event's training card — and they can adjust each member's minutes before
> they do."

**[SCREEN: An ended Training event: Finalize Attendance, then the training
card's "Review and approve" opening the approval page with per-member
minutes]**

**[PRODUCTION NOTE — 2026-10-04. Rewritten. Credit now comes from finalizing
the Training event's attendance (2026-09-29); before that, finalizing wrote
no record for most events, and the emailed link opened nothing. A Training
event can be finalized only after it ends. Approving needs `training.manage`,
not `events.manage`. New footage needed; re-time Chapter 4.]**

**[PRODUCTION NOTE — 2026-11-16. The box was renamed from "Require instructor
confirmation" and moved from step 3 to step 2 when Create Session became the
training-event form (#4347). The training card on the event page is now the
read-only **Training details** card; **Review and approve** is still on it.]**

**[PRODUCTION NOTE — 2026-12-19. Filmed as guide `05-officer-06-sign-off`
(about three minutes). The recording follows the app where this beat is
silent or loose: (1) it turns the box on from **Edit training details** on an
ended, not-yet-finalized event, since the box is locked once attendance is
finalized; (2) ticking it shows an **Approval deadline (days)** field,
default 7, which the narration names; (3) the box, the review step and the
card said "the instructor or a training officer" until 2026-12-19, but the
approval page and its endpoints need **Training management**
(`training.manage`) and the email goes to holders of the Training Officer
position, so an instructor without that permission could never approve; the
app now says "a training officer", as the narration does; (4) the approval page's per-member column is **Approved minutes**,
starting at the credited minutes, with an optional **Note** per member; 0
gives no credit; **Approve and record** asks "Record training credit?" before
recording, and the card then reads "Approved _date_"; (5) an officer who is
on the roster cannot approve it — another training officer or the Chief must,
which the closing line adds. The recording also covers what the script does
not: **Approve by** is the class's end plus the deadline days; while the
sign-off waits nobody is credited and the class does not count as held for a
Session Attendance requirement; reminders go out at one and two weeks; a
figure above the scheduled length is flagged "More than the 240-minute
session" as a warning, not an error; and **Approval notes** are optional.]**

![Training completion settings with the Require sign-off checkbox and its explanation](../training/images/02-91-session-confirmation-toggle.png)

> "Use the default for routine drills you want closed out the moment you
> finalize. Turn it on only when a second officer must sign off."

### BULK RECORDING AFTER A CLASS (9:30 – 11:00)

**[SCREEN: Navigate to Training Administration (TrainingAdminPage)]**

> "After running a training session — say you just did a department-wide CPR
> class — you don't want to enter completions one member at a time. Use the
> bulk recording feature."

**[SCREEN: Show bulk training recording interface]**

> "Select the training requirement — 'CPR/AED.' Set the completion date and
> expiration date. Then select all the members who attended — you can select
> individually or use 'Select All' for the whole roster."

**[SCREEN: Select multiple members, then submit]**

> "One click and everyone's records are updated. This is the fastest way to
> process training after a class."

**[SCREEN: Training Administration → Settings & Data → Import History, the preview
step.]**

> "Moving over from another system? **Import History**, under Settings and
> Data, brings in years of records from a CSV. Match members by membership
> number, check the preview, confirm. Every row needs a completion date. A row
> without one is listed under Errors and isn't imported."

**[EDITOR — 2026-12-22. Since #5483 a file of more than 5,000 rows is refused
at upload. Optional add, about 5 seconds: _"More than five thousand rows? Split
it into smaller files."_]**

**[EDITOR — 2026-12-15. Since #5268 no row listed under Errors is imported
(before, "abc" in the hours column was imported as a 0-hour record), and a
negative hours value is now an error too. Optional add to the last line, about
5 seconds: _"The same goes for a row whose hours aren't a number, or are
below zero — anything listed under Errors stays out."_]**

**[EDITOR — 2026-11-17. Re-record the first line: the tab reads **Import
History** since 2026-11-08 (it was "Import Past Training"). Records it imports
since 2026-11-15 show the source "Imported". A name that matches no course can
be linked later under Curriculum → **Course Links** — a candidate one-line add
here, about 8 seconds.]**

**[PRODUCTION NOTE — 2026-11-05. New beat, about 20 seconds; re-time Chapter 4.
The department's historical data import also turns training rows into completed
records and company drills into held, finalized sessions, so session attendance
grades past drills. That belongs to the IT Manager's script (03), not here.]**

**[EDITOR — 2026-12-16. Since #5290 the preview's filters are **All**,
**Ready**, **Needs Review**, **Already Recorded**, **No Match** and **Errors**;
footage showing only four filters is dated. A row the member already has on
file for the same course and date is held back as **Already Recorded**, and
one with different hours waits under **Needs Review** until **Import anyway**
is ticked. Hours read `1:30` and `90 min` as well as plain numbers, and a
start and end time win over an hours figure. Optional add, about 8 seconds:
_"Upload the same file twice and nothing comes in twice — anything already on
file is held back, and you decide on rows whose hours differ."_]**

### MEMBER SELF-SUBMISSION (11:00 – 11:30)

**[SCREEN: Navigate to Submit Training page (SubmitTrainingPage) — show from
a member's perspective]**

> "Members can also submit their own external training. If someone takes a CPR
> class through the Red Cross on their own time, they can submit it through the
> platform."

**[SCREEN: Show the member submission form]**

> "The member selects the requirement, enters the details, and uploads their
> certificate. The submission goes to you for review and approval."

> "Each new submission sends everyone holding the Training Officer position a
> notification, and they queue on **Review Submissions**. Review the
> documentation, then **Approve**, **Request Revision** or **Reject** with
> notes, and the member's record is updated. If you change their hours or turn
> it down, they're told why; a plain approval just lands on their record."

**[PRODUCTION NOTE — 2026-10-04. The in-app notices both ways are new
(2026-09-28). Re-record the review cue to show the three buttons.]**

**[PRODUCTION: RE-SHOOT this beat. The Submit Training form was rebuilt on
2026-08-23 — nothing narrated above is wrong, but every frame of the old form
is. — ADDED 2026-08-24]**

**[SCREEN: The rebuilt form — the certificate field on the form itself, the
duration stepper, the start-time field]**

> "Two things changed on the member's side that make your review easier."

> "The certificate is attached **on the form** now, not as a second step
> afterwards. That second step is why so many submissions used to land on your
> desk with nothing behind them — it was skippable, and people skipped it."

> "And the start time is kept. The form always asked for a start time and a
> length and worked the hours out from the pair, but only the date and the
> hours were stored — so a four-hour entry gave you no way to tell a morning
> class from an evening one. Now it does."

**[CALLOUT: "Entries submitted before this have no start time — blank, not 9am"]**

> "One thing not to misread: submissions from before this release show a blank
> start time. That's honest. The old edit screen used to assume nine in the
> morning, which was a guess dressed up as a record."

**[SCREEN: A member's approved record showing its attached certificate]**

**[PRESENTER NOTE — say this once, it is a records question your chief will
ask. Uploaded files are checked to be genuinely the file type they claim but are
**not scanned for malware**. Approved certificates are still kept indefinitely
unless the department opts in: **Review Submissions → Settings → Certificate
Files → Delete certificate files after (days)** (minimum 90, counted from the
approval or rejection; empty means keep forever). A daily job then deletes the
uploaded files from the submission and from the member's training record — the
record itself stays. Nothing is deleted on upgrade; a department has to set a
number. Updated 2026-10-06; the earlier take said retention was not a setting
in the product. **Corrected 2026-11-21:** uploads are also malware-scanned
when ClamAV is on, which it is by default, so do not say "not scanned". A
submission approved automatically (no approval required, or under the
auto-approve hours) counts from the day it was submitted. A certificate a
voided record still names is kept when the
member removes it from the submission, and the retention period no longer
reaches it.]**

**[CALLOUT: "Member submissions require Training Officer approval"]**

> "One rule worth knowing: you **can't approve your own** self-reported training.
> If you submit a class you took, a **different** officer has to sign it off — so
> nobody grants themselves hours unchecked. You can still reject or ask for a
> revision on your own submission."

### FIXING A MISTAKE (11:30 – 12:00)

_Production note: this beat is folded into the back half of Chapter 4; downstream
chapter timings are unchanged._

**[SCREEN: Open the member's Training History and show the "Void" action on the
record the approval created]**

**[PRODUCTION NOTE: Corrected 2026-12-07. An earlier take filmed a "Reverse
Approval" action on the submission. The app has no such button — the API has
`POST /training/submissions/{id}/reverse-approval`, but no screen calls it.
Guide 02 ("What if you approved a submission by mistake?") gives the on-screen
route: void the record, then ask the member to submit again.]**

> "Approved the wrong thing? It happens. Open the member's **Training
> History**, void the record that approval created, and give a reason. Any
> pipeline credit it applied comes back off. If part of it should still count,
> ask the member to submit it again."

**[SCREEN: On a member's training history, show the "Void" action on a record]**

> "And any record entered by mistake can be **voided** — it's marked cancelled
> and kept for your audit trail, never truly deleted, and any progress it counted
> toward a program comes back off automatically. You don't have to hand-fix
> anyone's numbers."

**[CALLOUT: "Void a record with a reason — mistakes are easy to undo"]**

**[TRANSITION: Wrap-up]**

---

## CHAPTER 5: What You've Built, and What's Next (12:00 – 13:00)

### WHERE THAT LEAVES YOU (12:00 – 12:30)

**[SCREEN: The Training Officer Dashboard again — the same view from Chapter 2,
now populated with real programs, requirements and recorded completions.]**

> "Stop here for a moment and look at what changed. Same dashboard we opened on.
> But now it knows what your department owes — every requirement, who it applies
> to, and how often it comes due — and it knows what's been paid against that."

> "That's the whole foundation. Everything else builds on it."

**[CALLOUT: "Go build your requirements before Part 2"]**

> "So here's my honest advice: **stop the video here and go do it.** Set up your
> real programs and your real requirements, on your real roster. It'll take an
> afternoon. Part 2 is about using what you just built, and it'll make a lot more
> sense with your own department's data in front of you than with mine."

### WHAT PART 2 COVERS (12:30 – 13:00)

**[SCREEN: Quick cuts — the Compliance Matrix, a generated PDF compliance
report, the cohort wizard, a skills test scorecard.]**

> "Part 2 picks up from exactly here. Evaluating members with skills tests.
> Proving compliance — the reports you hand a chief, an insurer, or a state
> inspector. Putting training on the calendar so completions record themselves.
> And the weekly, monthly and quarterly routine that keeps it all current."

> "That's **Script 16 — Training Officer, Part 2**. Link's below."

**[SCREEN: End card with subscribe, Part 2 link, and playlist link]**

---

## CHAPTER 6: Clear Recruits When They Finish School _(added 2026-12-31)_

A separate short video. The setting it uses needs **Manage settings**. The
handbook page is [Clearance to Staff](../training/22-clearance-to-staff.md).

**[SCREEN: Riley Thompson's profile, **Cleared to staff**: **Not cleared to staff**, **Still in training**.]**

> "Riley is a recruit, so Riley's profile says Not cleared to staff, still in
> training. The app set that when Riley joined. Riley can take classes, but
> not a crew seat."

**[SCREEN: **Members Admin → Settings → Clearance to Staff**.]**

> "Finishing recruit school can end that by itself. It's one box, in the
> Members Admin settings, under Clearance to Staff."

**[SCREEN: **Training programs that clear a member in training**: tick **Recruit Academy, Spring Class**.]**

> "Under Members in training, tick the program that is your recruit school. If
> you run two schools, tick both. Either one is enough."

**[SCREEN: **Driver Operator**, left unticked.]**

> "Don't tick a driver program. A driver trainee already staffs. And if
> nothing is ticked, an officer clears each recruit by hand."

**[SCREEN: The program's **Enrollments**, Riley's progress. Mark the last requirement complete.]**

> "Now the program itself. Riley has one thing left, the Firefighter I
> certification. It's in hand, so mark it complete."

**[SCREEN: The enrollment reads **Completed**, 100%.]**

> "That was the last requirement, so the program is complete, and so is the
> wait. Riley is emailed right away."

**[SCREEN: Riley's profile again: **Cleared to staff**. Open **Earlier**.]**

> "Riley's profile now says Cleared to staff, and Riley can take a crew seat.
> The reason is kept under Earlier, with the program that ended it."

**[SCREEN: The same card.]**

> "One limit. If a member completes their own enrollment, it doesn't clear
> them. An officer has to confirm it."

---

## Clip Extraction Guide

| Clip                             | Timecode    | Standalone Title                              |
| -------------------------------- | ----------- | --------------------------------------------- |
| Training Dashboard Overview      | 1:30–4:00   | "The Training Officer Dashboard Explained"    |
| Creating Training Programs       | 5:00–6:30   | "Setting Up a Training Program"               |
| Picking Courses From the Library | 7:00–7:20   | "Your Course Requirement Shows Everyone Red"  |
| The Freshness Window             | 7:20–7:45   | "'Taken Within the Last 180 Days'"            |
| Bulk Recording Training          | 9:30–11:00  | "Recording Training for Multiple Members"     |
| Fixing a Mistake                 | 11:30–12:00 | "Undo a Mistaken Approval or Training Record" |

---

## Production Notes

- **This was one 26-minute video** and is now two. The split point is
  deliberate: Part 1 ends at the moment a training officer has something to go
  away and do. Sending them off to build requirements, rather than carrying them
  through fourteen more minutes of features that need those requirements to
  exist, is the whole reason for the break.
- The Chapter 5 close is new. Shoot it against the same demo data Chapter 2 opens
  on, so the "look what changed" beat actually shows a changed dashboard.
- Chapters 3's course-picker and freshness-window beats (7:00–7:45) are the two
  most likely to be watched as standalone clips by _existing_ users — the course
  picker fixes requirements that silently never matched anything. Give both clean
  in-points.
- **2026-09-30 pass.** "Finalizing a training session" was rewritten: a Training
  event credits records when its **attendance is finalized** on the event page,
  and a ticked **Require instructor confirmation** holds them for **Approve and
  record** on the approval page, which the training officers' email and
  **Review and approve** on the event both open. Also added: the **Not set up** compliance card and the setup
  checklist for a new department (film against an empty demo org), and the
  **Review Submission** notification. Adds ~0:40; re-time Chapters 2 and 4.
