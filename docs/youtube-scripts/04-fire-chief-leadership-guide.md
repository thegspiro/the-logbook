# Script 4: Fire Chief & Department Leadership Guide

**Video Type:** Role-Based Guide (Medium-Form)
**Estimated Length:** 25–30 minutes
**Target Audience:** Fire Chiefs, Deputy/Assistant Chiefs, Presidents, Vice Presidents
**Roles Covered:** fire_chief, deputy_chief, assistant_chief, president, vice_president
**Chapters:** 8 (each designed as a standalone clip)

---

## CHAPTER 1: Introduction — Leading with The Logbook (0:00 – 2:00)

### HOOK (0:00 – 0:30)

**[SCREEN: Dashboard showing upcoming events, member attendance stats, training
compliance percentages, and scheduling overview. The view of a leader who can
see the big picture at a glance.]**

> "As Fire Chief or department president, your job is the big picture — are we
> staffed, are we trained, are we compliant, and are we running efficiently? The
> Logbook puts all of that in one place. In this video, I'll show you everything
> you can do as a department leader — and how to do it fast."

### WHAT THE CHIEF SEES (0:30 – 2:00)

**[SCREEN: Show the sidebar — highlight the modules accessible to the Chief
role. Most modules are visible but some admin-only sections like IP Security
or Platform Analytics are absent.]**

> "As Fire Chief, you have near-full access to the platform — but you're not
> the IT Manager. You can manage members, events, training, scheduling,
> apparatus, and elections. You can view reports and analytics. What you
> typically _don't_ have is access to system settings like server configuration,
> integrations, or IP security — that's the IT Manager's domain."

> "The President has a similar access level but is more focused on governance —
> elections, meeting minutes, and financial oversight. Since these roles overlap
> significantly, this guide covers both."

> "If someone handles the office side for you, there's an Administrative Aide
> position for the Chief, and one for the President. An aide runs events,
> meetings, minutes and forms, and doesn't approve anything in your name. In
> Role Management you can add to what they may do, or take some away."

**[CALLOUT: "Chief = operational authority. President = governance authority.
Both = leadership oversight."]**

> "Let's start with the dashboard — your daily command view."

**[TRANSITION: Cut to dashboard walkthrough]**

---

## CHAPTER 2: The Leadership Dashboard (2:00 – 5:00)

### DASHBOARD OVERVIEW (2:00 – 3:30)

> **📷 B-ROLL NOTE (2026-08-11) — narration is correct, the screen is not.** The
> **Open Shifts** panel is capped at five with an "N more" line as of
> 2026-08-10; before that it rendered every open shift in the next 30 days, so
> any capture taken earlier shows a page several thousand pixels tall. Re-shoot
> the screen, keep the audio. Nothing in the script below needs changing.

**[SCREEN: The main Dashboard page with all widgets visible.]**

> "The dashboard is the first thing you see when you log in. It's designed to
> give you a situational awareness snapshot — like a status board in the
> firehouse."

**[SCREEN: Point to each widget area as you describe it]**

> "**Upcoming Events** — the next few events on the calendar with RSVP counts.
> At a glance, you can see if tonight's drill has enough people coming."

**[CALLOUT: Arrow pointing to the upcoming events widget]**

> "**Training Compliance** — a percentage showing how many members are current
> on their required certifications. If this number drops below your threshold,
> you know you need to schedule training."

> "Two things about that number changed in November 2026. A month a member spent
> on leave is excused as soon as they have a single day of leave in it — your
> department can go back to a fifteen-day rule under **Months on leave** in the
> compliance settings. And a member nothing is asked of reads **Not
> applicable** rather than a free hundred percent, and is left out of the
> department figure."

> "**Your work** is at the top of the **My Department** tab. It lists what's
> waiting because of the positions you hold: shifts without an officer,
> requests to approve, an apparatus out of service. A red edge means urgent.
> The buttons underneath open the areas with more waiting, and Choose areas
> lets you put what matters most to you at the top."

**[PRODUCTION NOTE — 2026-12-26. Replaces the Member Stats line: the dashboard
no longer shows plain totals such as active members or upcoming events (#5822).
Not filmed yet. Choose areas is a button on the section's heading.
2026-12-27: the list moved from Personal to the top of My Department (#5826).
The guide `04-chief-01-dashboard` is written for it: its `shots.json` is the
narration.]**

**[SCREEN: My Department tab, below Your work: the department pulse cards (money, grants,
outreach) under one section heading; then Critical exceptions and Pending
approvals, each listing what is waiting with the clear checks folded into one
line ("2 other checks clear", or "All clear · N checks"), opened to show its rows]**

> "Since November the money, grant and outreach cards live here, on **My
> Department**, instead of crowding the top of your own page — so your shifts and
> training are the first thing you see on **Personal**. The one period they cover
> is named once, in the section description, not on every card. And in
> **Critical exceptions** and **Pending approvals**, only what's waiting takes a
> row. The checks that came back clean fold into one line. Select it and each
> one is still there. If Scheduling Operations has a Platoon filter, it is now a
> dropdown of values your shifts really carry, not a box you type a guess into."

**[PRODUCTION NOTE — 2026-11-05. New, about 35 seconds (2026-11-05 dashboard
changes). Re-capture the My Department tab; `00-24` and `00-25` are queued for
replacement.]**

> "**Scheduling Overview** — who's on shift today, any open slots that need
> filling."

> "**Recent Activity** — a feed of what's happened recently: new events created,
> training recorded, documents uploaded."

### ANALYTICS DASHBOARD (3:30 – 5:00)

**[SCREEN: Navigate to the Analytics Dashboard (AnalyticsDashboardPage)]**

> "For deeper numbers, click into the Analytics Dashboard. This gives you trend
> data over time."

**[SCREEN: Show charts — attendance over time, training completion rates,
event participation, member activity]**

> "You can see attendance trending up or down over the last three, six, or
> twelve months. Training compliance by category — is Hazmat current but CPR
> falling behind? Event participation rates — which events get strong turnout
> and which ones are struggling?"

> "This is the data you bring to your officers' meetings. Instead of guessing
> whether the department is healthy, you have the numbers."

**[CALLOUT: "Export any chart or report as PDF for officer meetings"]**

**[TRANSITION: Events section]**

---

## CHAPTER 3: Managing Events (5:00 – 10:00)

### CREATING AN EVENT (5:00 – 7:00)

**[SCREEN: Navigate to Events → Create Event (EventCreatePage)]**

> "Events are the heartbeat of any fire department — drills, business meetings,
> trainings, fundraisers, community events. Let's create one."

**[SCREEN: Fill in the event creation form step by step]**

> "**Event Name** — 'March Monthly Drill.' **Event Type** — select 'Training'
> from the dropdown. The types were configured during setup. **Date and Time** —
> set the start and end time. Remember, the system handles timezone conversion
> automatically, so enter times in your local timezone."

**[PRODUCTION NOTE — 2026-12-22. Since #5524 the Location section starts with
**How members attend** (In person, Virtual, Both), and **Who Can See It** below
it can limit an event to invited positions and members. Show the current form
when this is re-recorded. Nothing said here is wrong. Optional add, about 8
seconds: _"Officers' meeting? Tick **Only invited members** and pick the
positions. Nobody else sees it."_]**

**[SCREEN: With Training chosen, the form switches to the four-step
training-event form; show its **Training Info** step — Course (No course yet /
From the Course Library / One-off course name), category, requirement.]**

> "Choosing Training switches you to the training-event form — the same one
> Training Administration uses. Its **Training Info** step holds the course,
> category and requirement this drill counts toward. When the organizer
> finalizes attendance, every member who checked in is credited on their
> training record. Leave the course as **No course yet** and records are filed
> under the event's title. And training events don't count toward admin hours
> — they count toward training."

**[PRODUCTION NOTE — 2026-11-16. Rewritten for the one training-event form
(#4347, merged 2026-11-16): the "Training details (optional)" group on Create
Event is gone, and the old "Continuing Education" default is now "No course
yet (filed under the event title)" with a training type you pick. Saving
training details needs **Manage all events**. New footage needed.]**

**[SCREEN: Set date and time fields]**

> "**Location** — select from your department's locations, or enter a custom
> address. **Description** — add details about what the drill will cover."

> "**RSVP Settings** — you can require RSVPs with a deadline, cap the headcount
> with **Max Attendees**, and allow guests. If you tick **Require RSVP** on a
> one-off event, the deadline is required too — the form marks it with an
> asterisk and won't create the event without it."

**[SCREEN: Configure RSVP settings]**

> "Right below that, **Who can see who's going**. Leave it on **Use
> organization default**, or pick **Everyone in the department** for a drill
> where members want to know who else is coming. They see names only — never
> contact details, notes or accessibility information. The department-wide
> default lives under **Events Administration → Settings → Attendance**, and it starts
> out as **Only event managers**."

**[SCREEN: The Who can see who's going dropdown on the event form, open on its
three choices; then Events Administration → Settings → Attendance.]**

**EDITOR (2026-09-24):** This beat adds about 0:20 to Chapter 3. Fold it into
the re-timing of later chapters that the elections note below already calls
for, rather than re-timing twice.

> "**QR Check-In** — there's nothing to switch on. Every event gets a QR code.
> Members scan it, and one tap on **Check In to This Event** records their
> attendance. **Check-In Settings** decides when that window opens."

**[CALLOUT: "QR Check-In = no more paper sign-in sheets"]**

**[SCREEN: The Organizer and "Alternate (optional)" pickers on the create form;
then, on a saved event, the "Organized by" card with "Transfer event"]**

> "Last on the form: the **Organizer** — you, unless you pick somebody else —
> and an optional **Alternate**. They matter after the event. A member who
> missed the check-in can press 'I was there', and that request goes to the
> organizer, then the alternate. If the person running it changes, **Transfer
> event** on the event page hands it over."

**[PRODUCTION NOTE — 2026-10-04. New beat (2026-10-02), about 15 seconds; fold
it into Chapter 3's pending re-timing. Requests that neither organizer
answers fall back to a position set per event type in Event settings, then
the Secretary, then anyone with events.manage.]**

### GUEST CHECK-IN FOR AN OPEN HOUSE (added 2026-08-09)

**[SCREEN: The Check-In Settings section of the event form, ticking "Allow guest
check-in" and "Create a prospective member from each guest".]**

> "That QR code is for **members**. Scan it without an account and you land on the
> login page — which is exactly the wrong thing to hand a visitor at a volunteer
> interest night."

> "So there's a second one. Tick **Allow guest check-in** and the room display
> shows a **guest QR code** beside the member one. A visitor scans it, types their
> name, and they're signed in. No account, no login."

**[SCREEN: The room display showing both QR codes side by side.]**

> "And the second toggle is the one I'd actually pay for. **Create a prospective
> member from each guest** — every visitor who leaves an email address gets a card
> in your recruitment pipeline, linked back to the event, with a referral source
> reading 'Attended: Volunteer Interest Night'. Your open-house sign-in sheet
> becomes your recruiting list, automatically."

**[CALLOUT: "Sign-in sheet → recruiting pipeline, automatically"]**

**[SCREEN: The two toggles, both off, on a business meeting event.]**

> "One warning, and it's the reason both of these are **off by default**. Turning
> guest check-in on means anyone who can reach that QR code can write to your
> attendance list without logging in. That's the right trade for an open house. It
> is the **wrong** trade for a business meeting or a training session, where
> attendance drives member records. Leave it off there."

> "It's protected — rate limits, a cap of three hundred sign-ins per event per
> day, and the department is worked out from the room's own display code rather
> than from anything the visitor sends. But the judgment about which events get it
> is yours."

### GUEST CODE ON THE EVENT'S OWN QR PAGE (added 2026-11-05)

**[SCREEN: An open house at an outside venue: the event's QR page with the member
code, then the **Guest Check-In** card — the guest code, its link, **Show full
size**, **Reset code** and **Print Guest QR Code**. The member code has no
print button since 2026-12-22.]**

> "That guest code used to exist only on a room's kiosk display, so an open
> house at an outside venue had none. Now every event has its own. Open the
> event's QR page and the **Guest Check-In** card shows it — you need
> **events.manage** to see it, and members who aren't managers never receive
> it."

> "Like the member code, it stays hidden until check-in opens, so nobody scans
> it early. **Reset code** issues a new one and kills every printed copy — use
> it if the flyer leaked before the night."

**[SCREEN: The event page's **Staffing & outreach** tab, the Guests card:
**Add guest** beside the heading, a guest row with its **Sign in** button.]**

> "At a recruitment event the guest page asks for an **email address** instead of
> a name. An applicant types the one they applied with, confirms 'Is this you?',
> and they're checked in against their application. Anyone else — a first-time
> walk-in — is told to see a member of staff. That's your person at the door:
> **Add guest** on the Guests card takes a name, optionally an email and phone,
> and signs them in. Give an email and it opens their application, marked as
> entered by staff."

**[PRODUCTION NOTE — 2026-11-05. New beats (2026-10-25 → 10-28), about 45
seconds; fold into the pending Chapter 3 re-timing. The two switches in the
beat above are unchanged. Guests are not counted in event attendance — the card
says so.]**

**[PRODUCTION NOTE — 2026-12-18. Filmed as `04-chief-21-guest-qr`. On the
event's QR page the Guest Check-In card has **Print Guest QR Code** and **Reset
code**, but not **Show full size**: that button is on the event page's copy of
the card, where it links to this page. The narration leaves it out. The public
guest page is shown at a recruitment event: an applicant's email is answered
"Is this you, Taylor Q.?", **Yes, check me in** signs them in against the
application, and a walk-in's email gets "We couldn't find you. Please see a
member of staff to sign in." **Add guest** is narrated over that, since
`04-chief-03-events` already shows the dialog. Both QR codes on screen are
decoys and the link reads a `.invalid` address.]**

**[PRODUCTION NOTE — 2026-12-24. Narrated and filmed again, because the member
code now changes every minute and cannot be printed: the page is left up on a
screen, and only the guest code has a print button.]**

### EVENT TEMPLATES (7:00 – 8:00)

**[SCREEN: Navigate to Events → Templates (EventTemplatesPage)]**

> "If you run the same type of event every month — like a monthly business
> meeting or weekly drill night — create a template. Templates pre-fill all the
> fields so you just pick a date and go."

**[SCREEN: Show creating or using a template]**

> "Create a template once, reuse it all year. It saves time and ensures
> consistency."

**[SCREEN: The Starter templates gallery at the top of Event Templates; select
Add on Station Tour, then start a new event from it and scroll to the Volunteer
Sign-Up section, already filled in]**

> "For outreach there are five starters — station tour, school fire safety
> visit, CPR class, smoke alarm install day and open house. Add one and it is
> yours to change. An outreach template carries its volunteer signup sheet, so
> the event opens its sheet the moment you save it."

**[PRODUCTION NOTE — 2026-12-12. New beat, about 20 seconds (#5152). The
opening narration's "Navigate to Events → Templates" is the Events page's ⋯
menu → Event Templates. A starter whose name your department already uses
reads "In your templates" instead of Add, so record on a department without
them.]**

**[PRODUCTION NOTE — 2026-12-23. Since #5537 a template can also be limited to
chosen positions and carry a meeting link; the form has a new **Who Can See It**
section. Nothing said here is wrong. Optional add, about 10 seconds: _"Board
meets every month? Put the invited positions and the meeting link on the template,
and every meeting you make from it starts private."_]**

**[PRODUCTION NOTE — 2026-12-14 (#5237). Re-shoot the top of the page.
Event Templates, Check-In Monitoring and Attendance Trends are officer pages
and now open with the administration header: a trail starting "Administration
› Events" above the Events sections row, then the title,
with no icon beside it (the small ADMINISTRATION label was removed on 2026-12-27). Footage from before shows the Events
header with an icon. Narration unchanged.]**

**[PRODUCTION NOTE — 2026-12-18. Filmed as its own guide,
`04-chief-12-templates`. "Pre-fill all the fields so you just pick a date"
holds for the event's own fields: a template sets the type, title,
description, place, RSVP and attendance settings, and its length sets the end
time an hour after the next full hour; the date is yours to pick. The
recording creates the Monthly Business Meeting template beside an existing
Weekly Drill Night, adds the Station Tour starter, and starts an event from
it.]**

**[PRODUCTION NOTE — 2026-12-18 (#5409). Optional extra line, about 10
seconds, while the new event's Volunteer Sign-Up section is on screen: "Each
starter also sets a **Volunteer Setup** time, so the sheet starts before the
public does: fifteen minutes for a station tour, up to an hour for an open
house. The public is told the start time; volunteers see when to arrive." The
starters carry 15 (Station Tour), 30 (School Fire Safety Visit, CPR / First Aid
Class) and 60 minutes (Smoke Alarm Install Day, Open House). Footage from
before shows no Volunteer Setup select on the event form.]**

### MONITORING ATTENDANCE (8:00 – 9:00)

**[SCREEN: Navigate to an event's detail page (EventDetailPage): the summary
strip under the title with its response counts, then open the **Attendance**
tab for the list of names and check-in status]**

> **PRODUCTION NOTE (2026-11-29):** Re-shoot. The event page is in tabs
> (#4759): the counts are in the strip under the title and the names are on
> the **Attendance** tab, one line per member (#4755). **View QR Code**, **Add to
> Calendar** and the two reminders moved under **More** (#4733), beside
> **Duplicate Event**, **Cancel Event** and **Delete Event**, which were
> already there.

> "Once an event is live, you can monitor it in real time. The strip under the
> title counts who has RSVPed yes, no, or maybe, and the Attendance tab lists
> them by name. Once check-in starts, you see who's actually arrived."

**[SCREEN: The Attendance tab — the member list with the All / Checked in /
Not checked in filters]**

> "And while members are checking in, there's a monitoring view."

**[SCREEN: Navigate to Event Check-In Monitoring (EventCheckInMonitoringPage)]**

> "This is great to have on a tablet at the door. It shows a live feed of
> check-ins as they happen."

> "One more thing on the door: the event's own **organizer** and alternate run
> check-in for their event even without event-manager rights, and training
> managers run Training events."

**[SCREEN: Events Administration — the area cards across the top (**Events**,
**Community Outreach**, **Check-ins**, **Settings**) with a page strip beneath;
open **Check-ins → Card Check-ins**.]**

**[PRODUCTION NOTE (2026-11-26): since #4721 the Events section row (**Events**,
**Attendance Requests**, **Event Templates**, **Attendance Trends**, **CRR
Activities**) sits above the Events Administration title. Footage recorded
before then lacks it; re-shoot the opening pan. Narration unchanged.]**

**[PRODUCTION NOTE (2026-11-30): since #4793 a Chief's section row also ends
with **Youth Firesetter Cases**, and the **Community Outreach** card's strip
gains a **Youth Firesetter Cases** page between **CRR Activities** and
**Outreach Impact**. Both are shown only to holders of
`youth_firesetter.manage` (by default the Chief, the Youth Firesetter
Interventionist and the IT Manager). Record the pan in a test department with no
real child's details on screen. Narration unchanged.]**

> "Events Administration is laid out in areas, one tab each, the same as
> Training and Inventory: Events, Community Outreach, Check-ins and Settings.
> An area's pages are in the row below. A count on a tab means something in
> that area needs attention."

**[PRODUCTION NOTE — 2026-12-18. Re-shot as its own guide,
`04-chief-13-monitoring`. The monitoring view is the event page's **More →
Monitoring Dashboard**, and it needs Manage events: an organizer without that
grant runs check-in from the event page, not from this view. Its rate is out of
the department's members who can attend events, not out of the RSVPs, so it
reads lower than the strip suggests; the narration says "out of the
department's members". It refreshes every ten seconds rather than streaming,
and it lists anyone who tapped in ten or more minutes early, whose hours are
credited from the start. The recording adds that beat and opens **Check-ins →
Card Check-ins** with tonight's kiosk taps.]**

### DRILL ATTENDANCE THAT COUNTS, AND THE CHIEF'S OVERRIDE (added 2026-11-05)

**[SCREEN: The training-event form's **Training Info** step, **Counts toward
attendance** with a tick box for a session attendance requirement; then the event list card with
the **Counts toward attendance** badge beside **Mandatory**.]**

> "Some drills are about turning up, not hours logged — 'attend sixty percent of
> the company drills this year.' That's a **Session Attendance** requirement. You
> tick it when you create the drill, under **Counts toward attendance** on the
> **Training Info** step, and a **Counts toward attendance** badge appears on
> the event so members can see this one is graded. A drill linked to nothing is
> optional and charges nobody. You can still change the links with **Edit
> training details** on the event page, even after attendance is finalized."

**[EDITOR — 2026-11-17. Re-record this beat. The "Connect to Requirements &
Programs" section and the event page's attendance editor were replaced by the
training-event form's **Training Info** step and the event's **Training
details** card (#4347, merged 2026-11-16). Narration updated.]**

**[SCREEN: Compliance Matrix → a member's cell reading "2 of 3 sessions"; the
**Chief override** control with dates and a required reason; the cell now
reading **Met by the Chief's override**.]**

> "A missed drill is normally a training waiver. The override is the rare
> exception, and it's yours alone: on a requirement where **Allow the Chief to
> override it for a member** is ticked, you open the member in the Compliance
> Matrix, choose **Chief override**, pick the dates and write the reason. The
> cell reads **Met by the Chief's override** — the real attendance count is
> still shown. It's tied to the Chief position, not a permission, so not even
> the IT Manager can use it. You can **Revoke** it; it's never deleted."

**[PRODUCTION NOTE — 2026-11-05. New, about 1:15 (2026-11-04). The Matrix and
the Counts toward attendance badge are Training Officer territory too — Scripts
05 and 16.]**

**[PRODUCTION NOTE — 2026-12-18. The override half is filmed as
`04-chief-20-override`: Training Admin → Compliance Matrix, a member at "2 of 3
sessions" on a Session Attendance requirement, **Chief override** with the
dates pre-filled from the requirement's period, a reason, **Record override**,
then the cell reading **Met by the Chief's override** with "2 of 3 sessions"
still shown and **Revoke** beside the override. The tick box is named in the
narration rather than shown. The Counts toward attendance half is left to the
Training Officer scripts, as the note above says.]**

**[PRODUCTION NOTE — 2026-12-30. **Revoke** now asks "Revoke this override?" first,
with **Revoke override** and **Keep it**. The recorded line is still true; show the
question at the next capture.]**

### EVENT ANALYTICS (9:00 – 10:00)

**[SCREEN: Navigate to Event Analytics (EventAnalyticsPage)]**

> "The Event Analytics page shows attendance and check-in rates across your
> events: **Total Events**, **Avg Attendance Rate**, **Total RSVPs** and
> **Check-in Rate** across the top, then an **Event Type Distribution**, a
> **Monthly Event Trend**, and **Top Events by Attendance**."

**[SCREEN: Show the four stat cards, then the three charts, with the Period
selector]**

> "Use it to see which kinds of event draw people and how that moves month to
> month. It doesn't break attendance down by member or by day of the week — for
> an individual's record, open their profile. The average attendance rate only
> counts events that have already happened: for each one, who checked in out
> of who said they were going. The Event Attendance report on the Reports page
> works it out the same way, so the two always agree."

**[PRODUCTION NOTE — 2026-12-15. Narration changed, about 5 seconds longer.
The old caution ("counts RSVPs to events that haven't happened yet as
no-shows") has been wrong since 2026-10-11 (W21-6); the Reports page's Event
Attendance report has used the same rule since 2026-12-15 (#5269). Top Events
by Attendance still lists upcoming events at 0%. Re-shoot also for the
administration header (#5237, see the Event Templates note).]**

**[PRODUCTION NOTE — 2026-12-18. Filmed as `04-chief-11-analytics`. The page
is titled **Attendance Trends** (Events → Attendance Trends,
`/events/analytics`), so the narration names it that rather than "Event
Analytics". Top Events by Attendance is the ten events with the most
check-ins, so an upcoming event (0 checked in) appears there only when fewer
than ten events had anyone check in; with a year of data it does not, and the
"upcoming at 0%" aside was not narrated. The **Period** selector is a start and
end date with a **Presets** menu (Today, Last 7 days, Last 30 days, This month,
Last 90 days, This year); the shoot uses Last 90 days. Filming also found the
Monthly Event Trend's month labels cut to "Jan 2…" once a year of months was on
screen; they now show the month over the year.]**

**[TRANSITION: Member management]**

---

## CHAPTER 4: Member Oversight (10:00 – 14:00)

### VIEWING THE ROSTER (10:00 – 11:00)

**[SCREEN: Navigate to Members list page]**

> "As Chief or President, you can view the full member roster. You can see every
> active member, their position, their station assignment, and their
> membership — a member **class** (Operational, Administrative or Social) and a
> **status** (Probationary, Regular, Life, or one of your own tiers)."

**[SCREEN: Show the members list with sorting and filtering]**

> "Filter by position to see all your Captains, or by station to see who's
> assigned where. The search bar lets you find anyone instantly."

**[PRODUCTION NOTE — 2026-11-05. "Membership type" is now two fields on the
edit page, **Member class** and **Membership status** (2026-10-29). Setting
the status to Probationary sets the account status to Probationary too. Searching
by email needs the complete address; part of one no longer matches.]**

### MEMBER PROFILES (11:00 – 12:00)

**[SCREEN: Click into a member's profile (MemberProfilePage)]**

> "Click on any member to see their full profile. You'll see their personal
> information, position history, training records, attendance history, equipment
> assignments, and certifications."

**[SCREEN: Scroll through the profile tabs]**

> "As a leader, this is where you check on individual readiness. Is this member
> current on all their certifications? How's their attendance? Have they
> completed the required training for their position?"

**[SCREEN: Scroll to the Emergency Contacts section on the profile]**

> "Two things on this page you're seeing because of your position, and ordinary
> members are not: date of birth, and emergency contacts. Chiefs, captains, the
> president, vice-president, secretaries and the membership coordinator can see
> them. Everyone else gets nothing — the section isn't even rendered."

> "There's no setting to change that, and that's deliberate. Emergency contacts
> aren't really your members' data — they're a spouse's name and phone number,
> a parent's, a neighbor's. Those people never joined your department and have
> no account here to remove themselves. So the system doesn't offer you the
> option of putting them on the roster."

> "The other half of that: when you open a member's profile, the system records
> that you saw those fields. Not to police you — you have a legitimate reason,
> that's why you have the access. But if a member ever asks who's been looking
> at their family's phone number, you want that to be a question with an
> answer."

**[SCREEN: History in the sidebar (module switched on under Settings → Modules →
Additional Modules): Overview, **Member Records**, **Honor Roll**.]**

> "And when someone leaves, they're not simply gone. If your department turns on
> the **History** module, it keeps your past members, their titles and service,
> and an **Honor Roll** for members who died in the line of duty. Any signed-in
> member can read what's been published; a historian drafts it, and anything
> marked Historian only stays hidden. Nothing on the Honor Roll is shared until
> someone chooses to share it — date, circumstances and resting place each have
> their own setting."

**[SCREEN: Reports → Evaluations. Templates & periods; draft a review period; an
evaluation page with the member's figures and suggested ratings; the sign
dialog; the finalized PDF.]**

> "One more thing you do each year, and used to do outside the Logbook: member
> performance evaluations. Under **Evaluations** you build a form once — an
> **Annual Member Evaluation**, an annual form with an extra **officer
> section** for the ranks you tick, and a **Probationary Check-in** come as
> starters — then **Draft a review period** to create one for every current
> member. The
> member does a self-evaluation, the evaluator rates, and at calibration you can
> tick items the evaluator should revisit. Each item shows the member's own
> figures with a suggested rating, and a rating that departs from it needs a
> reason."

**[PRODUCTION NOTE — 2026-12-18 (#5407). Under each suggested rating the form
now lists every range of that item's scoring rule, lowest first, with the
member's own range in bold — for example "under 24 h", "24 h to under 40 h",
"40 h or more". Hold on it for a beat when filming the evaluation page;
footage from before shows the suggestion line alone. Optional added line:
"Under the suggestion you see the whole scale, so you know what a different
figure would have suggested." An evaluation snapshotted before the change shows
no list until its figures are updated.]**

**[PRODUCTION NOTE — 2026-12-18. Filmed as `04-chief-22-evaluations`.
Evaluations is its own side-navigation entry, not under Reports, and opens on My
evaluations; **Draft a review period** is on All evaluations. Drafting previews
the members first, leaves out anyone already drafted, without a matching form or
without a full month's service (saying why), and the drafter's own row must be
given an evaluator or unticked. The Annual Member Evaluation's hours scale has
five ranges (0, 12, 24, 36 and 48 h), each line led by its rating, with the
member's range marked current; the example ranges above are illustrative. The
reason for departing from the suggestion is required at submit, not at Save
draft. Deleting needs `evaluations.delete`, which the Chief holds by default and
can be granted to others. Period results are filmed on last year's closed
period, since a freshly drafted period has nothing complete.]**

> "The approving position signs, the member acknowledges, and the last signature
> freezes a PDF on your letterhead. The member then has thirty days to write a
> response. Nobody evaluates, amends or deletes their own — and only the Chief
> can delete one, with a reason that's kept on record."

> "And the officer who wrote an evaluation never calibrates or approves it. If
> your only Captain wrote it and the approval is the Captain's, whoever manages
> evaluations taps **Assign** on that step and names someone else. When the
> period's done, **Period results** shows how many are complete and how many
> landed at each grade, with a CSV export."

> "If an evaluator retires mid-cycle, you don't chase their reviews one by one.
> **Hand over work** takes their open evaluations in a period, shows you what
> moves and what can't, and hands the lot to someone else. And this year's
> review can rate last year's goals — met, partly met, not met, or no longer
> applies — right on the form and the PDF."

> "Forms can be **Graded by section**: each rating is put on a one-to-five scale,
> each section gets a score, and your grade ranges turn the score into a grade —
> so a member rated Meets on every item reads as Meets, not as failing. The
> evaluator may regrade a section, with a reason, and both grades are shown."

> "Once the reviews are in, the **Period results** card does two more things.
> **Grades by evaluator** lays out how each evaluator's reviews fell across the
> five grades, beside the whole department — so if one officer rated everybody
> Outstanding, you'll see it before it goes in the file. The Logbook doesn't
> flag anyone; reading it is your call. And **Download signed PDFs** gives you
> the whole period's signed copies in one zip, for the records room or an
> auditor. It asks you to confirm it's you first, because that's a year of
> personnel files leaving at once."

> "On any one review you'll also find **Review history** — every earlier
> review of that member, with the grade each one stood at — and, once the
> member has done their self-evaluation, their ratings beside the evaluator's,
> with the items that are **far apart** marked. That's your agenda for the
> sit-down. And goals are a list now, each with its own target date."

**[PRODUCTION NOTE — 2026-11-23. New beat, about 40 seconds (2026-11-22 –
23); re-time this chapter. Needs `evaluations.view_all` and a period with
finalized reviews by at least three evaluators. Film: the **Period results**
card with **Export CSV** and **Download signed PDFs**, and **Grades by
evaluator** beneath; the identity check after **Download signed PDFs**; an
evaluation's **Review history** card under **Last review**; the
**Self-evaluation beside the evaluation** card with a **Far apart** badge; a
Goals item with two goals and target dates. Any take showing a Goals item as
one text box is dated.]**

**[PRODUCTION NOTE — 2026-11-05. New, about 1:45 (2026-11-02 → 11-04). Members
read their own under **My evaluations** — Script 06. The evaluation emails are
a template group, **Performance Evaluations**, under Communications → Email
Templates. Film the grading-by-section builder and the PDF's section table.]**

**[PRODUCTION NOTE — 2026-11-21. Added the starter with officer sections and a
second beat (about 20 seconds) on separation of duties and period results.
Film: the **New template** dialog with **Annual Evaluation with Officer
Sections** chosen and its **Officer ranks** boxes; a step's **Assign** button
and the **Who takes "…"** dialog; the conduct list with a period chosen,
showing **Period results** and **Export CSV** (needs `evaluations.view_all`).
Re-time this chapter.]**

**[PRODUCTION NOTE — 2026-11-22. Added a third beat (about 15 seconds) on
handing over open work and rating last year's goals. Film: **Hand over work**
on the conduct list and the **Hand over open work** preview with a
**Skipped:** row; an evaluation's **Last year's goals** item with its
**Met / Partly met / Not met / No longer applies** choices.]**

### MEMBER ID CARDS (12:00 – 12:30)

**[PRODUCTION NOTE — 2026-12-18. No chief-specific cut. The cards are filmed for
administrators as `03-admin-15-id-cards`; link that video here.]**

**[SCREEN: Navigate to Member ID Card page (MemberIdCardPage)]**

> "The platform can generate member ID cards. These are printable cards with the
> member's photo, name, rank, station, membership number, and a QR code and
> barcode an officer can scan to pull that member up — issuing gear, say."

**[SCREEN: Show a generated ID card]**

> "Tapping in at a door is a different card: if your department issues NFC ID
> cards, a check-in station or a room's kiosk reads those. And a member can
> open their own card any time, but another member's needs **members.manage**
> or **members.manage_id_cards** — it's a scannable badge, so it isn't handed
> to everyone. The code on it is a random one the server issues — not the
> membership number — and a lost badge is cancelled with **Reissue badge**.
> Printing badge labels or plastic ID cards for other members takes the same
> two permissions."

**[PRODUCTION NOTE — 2026-10-04. The previous take said the card's QR code was
"scanned for check-in"; nothing checks a member in from it (pre-existing). The
gate on viewing someone else's card is new (2026-09-30). The card shows rank,
not position.]**

### PROSPECTIVE MEMBERS PIPELINE (12:30 – 14:00)

**[SCREEN: Navigate to Prospective Members section]**

> "If your department is actively recruiting, the Prospective Members Pipeline
> tracks applicants from initial interest through to full membership."

**[SCREEN: Show the pipeline view — kanban board or table with stages]**

> "Each applicant moves through configurable stages — Application Received,
> Background Check, Interview, Probationary Period, Full Member. You can see
> where everyone is at a glance."

**[SCREEN: A board with a large intake — full columns, and the truncation notice
if the pipeline exceeds 200.]**

> "And you're now seeing **all** of them. That board used to be built from one
> page of applicants — twenty-five — so a big recruiting class meant cards were
> just missing from columns, with nothing on screen saying so. If you ran a large
> intake before August 2026 and the numbers looked light, that's why."

> "If you go past two hundred active applicants, the board tells you what it
> isn't showing rather than dropping them quietly. At that scale, work from the
> table view."

**[SCREEN: Click into an applicant to show their detail view]**

> "Click on any applicant to see their progress, notes, documents, and next
> steps. You can advance them to the next stage, add notes from their interview,
> or mark them as rejected with a reason."

**[SCREEN: An applicant on a checklist stage — the drawer lists the stage's
items as checkboxes and reads "2 of 5 items done"; tick the rest and press
Advance]**

> "If a stage is a checklist — fingerprints taken, physical scheduled — the
> drawer shows each item as a checkbox, with a count of how many are done. Tick
> them and advance from the drawer; that's what lets the stage pass. Dragging
> the card across the board doesn't send the ticks, so a checklist stage with
> items is advanced from the drawer."

**[SCREEN: Pipeline Settings → the "Automatic Transfer to Membership" card]**

> "And in the pipeline's settings, **Automatic Transfer to Membership** decides
> whether completing the final stage makes the applicant a member on the spot.
> A recorded vote or sign-off on that last stage creates the member; skipping
> it never does; and every required stage has to be complete first. Until now
> the setting existed but the screen couldn't show or change it."

**[PRODUCTION NOTE — 2026-10-06. Two new beats, about 40 seconds total; re-time
this chapter and film the drawer's checklist and the settings card (backend
fac8959a, a61a6ad6). An upgrade also resets old stage rows left "in progress"
ahead of an applicant's current stage (migration 99b16109d44c), so an applicant
no longer shows chips for stages they haven't reached — retake any older
drawer [SCREEN] that does.]**

**[PRODUCTION NOTE — 2026-12-18. The beats above, from the opening through the
settings card, are filmed as their own guide, `04-chief-14-pipeline`, about
1:20. It drops the "before August 2026" history line: the board's reach is
narrated as it is now, up to two hundred applicants with a notice past that.
The stages are the pipeline's own names, so the recording uses an example
department's (Application Received, Background Check, Orientation Checklist,
Officer Interview, Membership Vote) rather than the list in the narration. On a
tablet the table shows each applicant as a card, and its page arrows now have
names a screen reader can read ("Previous page", "Next page"), fixed while
filming. The settings card is reached by picking the pipeline from the list on
Pipeline Settings first. The bulk advance and the beats after it are not in
this cut.]**

**[PRODUCTION NOTE — 2026-12-18. The bulk advance, the meeting stage, the
membership vote, Sign-offs and Convert to Member are filmed as a second guide,
`04-chief-15-pipeline-decisions`, about 1:40, on a six-stage example pipeline
whose vote stage comes before a Chief's Sign-off. The bulk advance's result is
two notices: "Advanced 10 applicants", and "Skipped 2:" with each name and the
server's reason (here, a checklist short of its five items). The meeting
refusal is the server's text for an applicant who checked in at an event
nobody has finalized; the narration keeps "tell your event organizers to
finalize" and drops the history lines (the old single-click exemption, the
pre-August false success). The vote beat shows the drawer's "was not elected"
banner and Advance refusing, as the 2026-09-24 correction asks; Convert is not
in that frame. Conversion's refusal names the unfinished stage, not who still
has to sign, so the narration does not claim it does: the Sign-offs page is
where the signers find it, and the recording signs there as the chief. The
password choices are the dialog's three: email a temporary password, set one
now, or set it later. The Follow-up Form, view-all and public status page
beats are not in either cut.]**

**[SCREEN: Select twelve applicants; run a bulk advance; the itemized result
appears — ten advanced, two named and skipped with reasons.]**

> "Selecting a group and advancing them is one action now, and — more usefully —
> it **tells you who didn't move and why.** It used to come back as a bare count
> with no names, so a partial failure was something you found out about later."

**[CALLOUT: "Bulk actions name who was skipped, and why"]**

**[SCREEN: An applicant on a "Business Meeting" stage — the drawer's hint reads
"The applicant must be checked in at this stage's event, and that event's
attendance must be finalized…". Press Advance; the refusal names the event.]**

> "Meeting stages changed in September 2026, and it's worth knowing how. If a
> stage names the event an applicant has to attend — a business meeting, an
> orientation night — then **nobody moves them past it until they were
> actually there.** Not the automation, not a bulk advance, and not you clicking
> Advance on one card. Before, a single click was exempt, which meant the way
> past a meeting somebody skipped was just to click the cards one at a time."

> "And 'there' means the department has settled it. Signing in at the door
> isn't enough on its own — the applicant moves when the organizer closes the
> event out. End Event, record the actual end time, or Finalize Attendance. If
> nobody ever does, a week after the event it settles on its own."

> "So the practical advice for a chief is one line: **tell your event organizers
> to finalize.** That's now the thing that moves your recruits along."

> "A stage that doesn't name an event — 'meet with the chief' — still takes your
> word for it. Nothing records a one-on-one, so there's nothing to check."

**[CALLOUT: "Meeting stages move when the event is finalized"]**

> "One thing worth knowing if you're auditing past decisions: before August 2026,
> pressing Advance on somebody already at the final stage reported success and
> wrote an audit entry saying they'd been advanced, when nothing had happened.
> It now refuses, and the audit entry is only written after a real move. If
> you're reconstructing a membership decision from before that date, check the
> applicant's stage history rather than trusting the audit line alone."

> "When an applicant completes the pipeline, you can convert them directly to a
> full member — their data carries over. Two things to expect. Convert waits
> until every **Required** stage is done, sign-offs included — it tells you
> who still has to sign. And the officer converting chooses how the new member
> gets a password: emailed, set by hand, or left for later."

**[CALLOUT: "Pipeline → Convert to Member = seamless onboarding"]**

**[SCREEN: Prospective Members → Sign-offs: "Applicants waiting on your
approval before they can become members."; then the dashboard's Needs you row
for the same sign-off]**

> "If you're one of the officers a sign-off stage names, you'll find it on your
> dashboard under **Needs you**, and on the **Sign-offs** page — sign there."

**[PRODUCTION NOTE — 2026-10-04. New material (2026-09-27 and 09-28), about 20
seconds; re-time Chapter 4. "Their data carries over automatically" was
incomplete: conversion is refused while a Required stage is unfinished.]**

**[SCREEN: An applicant on the Membership Vote stage whose election package
reads Not Elected — the red pill and banner — with **Advance** refusing.
Corrected 2026-09-24: Convert cannot be in this frame. It appears only on the
pipeline's final stage, while the election-package panel shows only on the vote
stage. Both buttons carry the same gate, so the refusal is the same.]**

> "With one limit worth knowing, added in September 2026. If your pipeline ends
> in a **membership vote**, Convert waits for the ballot. An applicant whose
> package is still **on** a ballot can't be converted, and one the membership
> voted **down** can't be converted at all — the button refuses and says why."

> "That sounds obvious. It wasn't true before. The package status was there,
> the Elections module was writing it, and nothing read it when you moved
> somebody — so an applicant your department had voted down could be converted
> on a click, right next to a panel saying they weren't elected. If your
> pipeline also has auto-transfer on approval, that click made them a member."

> "If you hold your vote at a meeting and record the outcome by hand, none of
> this touches you. A stage with no election package — or one still Draft or
> Ready — converts exactly as it always did."

**[SCREEN: A pipeline's stage picker with **Follow-up Form** chosen; an applicant's
Interview page with the follow-up answers panel.]**

> "Three more pipeline changes. First, a **Follow-up Form** stage: the applicant
> is emailed a personal link to a form pre-filled with what you already have on
> file, and any answers they change update their record. It advances them when
> they submit, unless you switch that off for a stage you want a coordinator to
> close by hand. Reminders go out, a coordinator is told when it comes back, and
> the answers show on the Interview page."

> "Second, who sees whom. Seeing every applicant now takes
> `prospective_members.view_all`. An officer with only view or manage sees just
> the applicants assigned to them, and a board member you've named a case
> manager or interviewer finds theirs under **My Applicants**. The upgrade gave
> view-all to every position that already had view or manage, so nobody's list
> shrank — check Positions if you want one narrowed."

**[SCREEN: The public application status page: the **Your next step** card with
the next meeting, **Add to calendar** and **Get directions**.]**

> "Third, the applicant's own status page now names the next meeting they should
> attend, with the date in your time zone, the address, an **Add to calendar**
> download and **Get directions**. If they miss it, the card moves to the next
> one."

**[PRODUCTION NOTE — 2026-11-05. New, about 1:00 (2026-10-29 → 11-01). Re-time
Chapter 4. Applicant emails are editable templates under Prospective Members
in Email Templates; switching one off stops it, except Application Follow-up
Form and Application Contact Details Changed, which cannot be switched off.]**

**[PRODUCTION NOTE — 2026-12-18. The Follow-up Form and "Your next step"
beats are filmed as a third guide, `04-chief-16-follow-up`, about 1:10. It
adds the stage in Pipeline Settings (Add Stage, Follow-up Form, a published
form, "Advance the applicant when they submit the form" left on), opens the
applicant's link pre-filled, corrects a phone number and submits, shows the
answers in the Interview page's **Follow-up Forms** panel, and ends on a
status page's **Your next step** card with **Add to calendar** and **Get
directions**. The reminders and the coordinator's notice are not shown, and
the view-all change (the "Second, who sees whom" paragraph) is not in any cut:
it changes who sees a list, which a single signed-in recording cannot show.]**

**[TRANSITION: Elections section]**

---

## CHAPTER 5: Running Elections (14:00 – 18:00)

> **Producer note:** this chapter is the overview. The canonical elections
> deep-dive — including eligibility, proxies, runoffs, and auditing — is
> **Script 12** (with its edge-case shorts pack 12a–12j). Keep this chapter
> high-level and point viewers to Script 12 in the end card.

### CREATING AN ELECTION (14:00 – 15:30)

**[SCREEN: Navigate to Elections (ElectionsPage)]**

> "Officer elections are a core part of fire department governance. The Logbook
> handles the entire process — creating the election, managing candidates,
> collecting votes, and tabulating results."

**[SCREEN: Click "Create Election"]**

> "Let's set up an annual officer election. Enter the election name — 'Annual
> Officer Election 2026.' Set the voting period — when voting opens and when it
> closes."

**[SCREEN: Fill in the election creation form]**

> "Then **How is the Winner Determined?** One dropdown sets both how votes are
> counted and what it takes to win. Most Votes Wins is the most common — each
> voter picks one candidate per office, and the plurality wins. Majority
> Required, Supermajority Required — two-thirds — Ranked Choice, Approval
> Voting, where members can approve as many candidates as they like, and a
> custom threshold are the others. And if you enable runoffs, the system
> automatically creates a runoff election when no candidate meets the bar."

> "Set eligibility rules — who can vote? Active members only? Minimum tenure of
> one year? The system automatically determines eligible voters based on your
> rules."

> "Who may vote now has department-wide rules too. In **Election Settings →
> Voter Eligibility** there's a row for each kind of member: may they vote, a
> waiting period, and meeting-attendance rules — say, six of the last twelve
> meetings. A new election copies the rules for its **Kind of vote** — a
> regular business meeting, the annual meeting, a bylaws amendment or a
> special meeting — and you can adjust them on the election's **Eligibility**
> tab until voting opens. After that they're fixed."

**[PRODUCTION NOTE — 2026-11-05. New, about 25 seconds (2026-10-29). Detail in
Script 12.]** **[PRODUCTION NOTE — 2026-11-16. Rows per member type and Kind of
vote since 2026-11-13; administrative and social members must now pass both
their status row and their class row.]**

### MANAGING CANDIDATES AND OFFICES (15:30 – 16:30)

**[SCREEN: Navigate to the election detail page (ElectionDetailPage)]**

> "Now add the offices being contested — Chief, Captain, President,
> Treasurer — whatever positions are up for election."

**[SCREEN: Add offices/positions to the election]**

> "For each office, add the candidates. Candidates can self-nominate if you
> enable that option, or you can add them manually."

**[SCREEN: Add candidates to an office]**

> "Each candidate can have a profile — a photo and a brief statement that voters
> see on the ballot."

### THE VOTING EXPERIENCE (16:30 – 17:30)

**[SCREEN: Show the ballot voting page from a member's perspective
(BallotVotingPage)]**

> "When voting opens, eligible members see a notification on their dashboard.
> They click into the election, see the ballot with all candidates organized by
> office, and cast their votes."

**[SCREEN: Walk through voting on a sample ballot]**

> "Votes are recorded securely. Members can only vote once per election. The
> ballot is confidential — only the aggregate results are visible."

> "As the election administrator, you can monitor voting progress in real time —
> how many eligible voters have cast ballots, the participation percentage —
> without seeing individual votes."

### CLOSING & PUBLISHING RESULTS (17:30 – 18:00)

> "When voting ends — automatically at the scheduled time, or when you close it
> manually at the end of the meeting — the system tabulates the results. If no
> candidate meets the victory condition and runoffs are enabled, a runoff
> election is created automatically."

**[SCREEN: Show the closed election with the Results & Publishing panel:
"Results are visible to members" and **Send Me a Copy**]** **[PRODUCTION NOTE
— 2026-11-16. There is no Publish Results button any more: closing the
election, early or on schedule, releases the results. Re-shoot this cue.]**

> "Review the results. Closing the election is what shows them to the
> membership — whether you close it early at the meeting or it ends on
> schedule — and the results report is emailed to the election's creator and
> leadership. **Send Me a Copy** on the Results & Publishing panel sends you
> another."

> "Results are recorded permanently, every vote carries a cryptographic
> signature, and a full forensic audit trail is available if an election is
> ever disputed."

**[CALLOUT: "Election results are permanently archived with a tamper-evident audit trail"]**

**[TRANSITION: Communications]**

### DEPARTMENT ANNOUNCEMENTS (17:45 – 18:00)

**[SCREEN: Navigate to Communications → Messages]**

> "When you need to reach the whole department fast, use Communications →
> Messages. Every post shows up in the app and goes out by email — that email is
> your record that members were notified. Mark it Urgent and it also goes out by
> text message, so a mandatory callback or a station closure reaches people who
> aren't logged in. Target everyone, a specific role, or individual members."

> "For anything members must confirm — a policy change, an inspection deadline —
> turn on Require acknowledgment. You'll get a report of exactly who has and
> hasn't signed off, which is your paper trail for compliance. You can also
> schedule an announcement to go out at a set time."

**[SCREEN: Show an urgent message and the acknowledgment report]**

---

## CHAPTER 6: Scheduling & Shift Oversight (18:00 – 22:15)

### VIEWING THE SCHEDULE (18:00 – 18:45)

**[SCREEN: Navigate to Scheduling (SchedulingPage)]**

> "The Scheduling module gives you a calendar view of all shifts, duties, and
> coverage. As a Chief, you're looking at the big picture — are all shifts
> covered? Are there any gaps?"

**[REWRITTEN 2026-08-24 — the Schedule tab is a board now. The previous take
described week/month/individual views and a colour key that no longer matches.
Re-shoot.]**

**[SCREEN: Show the month board. Point at each chip state in turn.]**

> "Every shift carries a chip, and the chip is the answer to the only question
> you're asking. Red or amber with a number: that many seats open, and red
> means it's urgent. Green: staffed. Blue: you're on it."

**[SCREEN: Point at a grey shift]**

> "Grey with a plain headcount is the one to understand. That's a shift that
> never said how many people it wants — no positions, no minimum staffing.
> It's not short. It's unspecified, and it stays out of your open-seat count
> and out of the urgent flag entirely."

**[CALLOUT: "Grey means unspecified, not empty"]**

> "That distinction is worth a moment. Before this release, a shift that named
> neither would be assumed to want four people and show four open in critical
> red. If your department doesn't configure crew sizes, you opened this page to
> a wall of red that meant nothing at all — and a warning that always fires is
> a warning nobody reads."

**[SCREEN: Filter by station; show shifts dimming rather than disappearing]**

> "Filters dim rather than hide, so the month keeps its shape and you can still
> see what you filtered out."

**[SCREEN: Select a day; show the crew panel]**

> "Pick a day and you get the crew. Cancelled, finalized and past shifts read
> as closed — their empty chairs used to count toward the day's shortfall and
> the urgent flag, which is exactly the kind of false alarm that trains people
> to ignore the real ones."

### APPROVING SHIFT SWAPS (18:45 – 19:45)

> "When members request shift swaps, the requests come to the designated
> approver — usually a Captain or Chief officer. You'll see pending swap
> requests in your dashboard notifications."

**[SCREEN: Show a swap request notification. Click into it to show the details:
who's swapping, which shifts, and the impact on coverage.]**

> "Review the swap: does it leave the shift understaffed? Is the replacement
> qualified? If everything checks out, approve it. If not, deny it with a
> reason."

**[SCREEN: Show approving a swap request]**

> "For a two-way exchange, the Requests card names the other member, and The
> Logbook checks that **both** are cleared for the seat they'd be taking —
> when it's submitted, and again when you approve. If one of them stopped
> qualifying while it sat there, Approve is refused with the reason, and you get
> **Approve anyway**. That waives only the position check; it's recorded on the
> request and in the audit log."

**[PRODUCTION NOTE — 2026-10-06. New beat, about 25 seconds; re-time Chapter 6
and film the Approve-anyway confirmation (37721521). The code is LB-SCHED-002.]**

**[SCREEN: Scheduling → Requests. Point to one row reading "→ Open swap" and
one reading "→ Offered to <name>"]**

> "Know what your Approve actually does, because it depends on the row. A
> trade, or a row that says **Offered to** somebody, moves the seat when you
> approve it. A row that says **Open swap** does not — the member asked you to
> find cover, and approving it records your decision but leaves them on the
> roster. Find the cover first, then put that member on it."

**[PRODUCTION NOTE — 2026-10-04. New beat, about 20 seconds; re-time Chapter 6.
2026-10-05: W33-4 is fixed, so this beat is now wrong — revise it before
recording. An open swap row reads "→ Open to any member cleared for the seat"
and has no Approve button: a member cleared for the seat picks it up from their
own Requests tab and the seat moves then. The officer can still Deny it.]**

### SETTING SHIFT CLOSE-OUT RULES (19:45 – 20:15)

**[SCREEN: Administration → Scheduling → Settings → General → Close-out rules
card]**

**[EDITOR NOTE (2026-09-05): this used to be reached from a strip of "Officer
tools" on the member-facing Scheduling page. Scheduling administration moved
into the **Administration** section, and each settings section is now its own
route — `/scheduling/admin/settings/general`. The old `/scheduling/settings`
address lands on the dashboard with no error.]**

> "Here's where you set your department's standards for closing out a shift. You
> can require that end-of-shift equipment checks are done before an officer can
> finalize a shift — so every apparatus is verified ready and nothing slips
> through."

**[SCREEN: Toggle on "Require end-of-shift equipment checks"]**

> "It's off by default. When you turn it on, an officer who tries to finalize
> with checks outstanding is stopped — but they can still override in a genuine
> emergency, and that override is written to the audit log with their reason."

**[CALLOUT: "Accountability without getting in the way of the run."]**

**[SCREEN: Same card, scroll to "Record a call count at close-out". Toggle it
on. — ADDED 2026-08-19]**

> "There's a second setting on this card, and it matters most if your department
> doesn't run incident-reporting software. Turn on **Record a call count at
> close-out** and your officers stop logging calls one at a time. Instead, when
> they close a shift out, they're asked one question: how many calls did this
> apparatus run."

**[SCREEN: The three-step close-out wizard, stepping through attendance, then
the call-count rows, then the per-member confirmation.]**

> "Close-out becomes three screens instead of one. Who was actually on, and
> when. How many calls, by type. Then confirm what each member takes away — and
> the important part for a chief is that **each screen saves as it advances**.
> Your officer is doing this at seven in the morning after twenty-four hours
> awake, on a phone, in an apparatus bay. If that phone locks, they come back to
> the screen they left, not the beginning."

**[CALLOUT: "This changes what your officers see at 0700 the same morning you
turn it on. Tell them first."]**

> "What it records is a date, a call type, and which units went — and
> deliberately nothing else. No address, no patient details, no narrative, no
> response times. Those are the fields that turn a call log into protected
> health information, and if your department declined to keep that kind of
> record, this doesn't quietly start keeping it for you."

### WHAT'S EXPIRING ON YOUR TRUCKS (20:15 – 21:30)

**[SCREEN: Scheduling → Supply. The "Expiring on Apparatus" page loads.]**

> "While we're here — this page answers a question you've probably asked out
> loud and not been able to get a straight answer to. What's about to expire on
> my apparatus?"

**[SCREEN: Point to the three summary pills at the top]**

> "Everything on your trucks that's expiring, expired, running short, or that a
> crew has reported using. In one list."

**[SCREEN: Point to a row with ready stock, then to one without]**

> "And here's the bit that makes it useful rather than just alarming. Each row
> tells you **whether you've actually got a replacement on the shelf**."

**[CALLOUT: "'Swap it' and 'order it' are different jobs"]**

> "Because those are two different jobs. The rows with stock behind them are a
> job for whoever's on today — go and swap them. The rows without are a
> purchase order. You plan your week around which is which, and until now you
> had to work that out by walking the building."

**[SCREEN: Point to the 30/60/90 window selector]**

> "Thirty, sixty or ninety days ahead, depending on how far out you want to
> think."

**[SCREEN: Point to a struck-through expired row]**

> "Anything already expired on the shelf shows struck through, and the system
> won't let a crew put it on a truck. That's not a suggestion — the swap is
> refused."

> "And you get this as a **weekly notification**, so nobody has to remember to
> come and look. Weekly rather than daily on purpose: something that's _already_
> expired fails its truck on the next check and tells you that way. This alert
> exists to get ahead of the date."

**[PRODUCTION NOTE: The demo seeder's `seed_supply_tracking` step produces rows
in all four states — expiring with stock, expired, short of par, and reported
used by a crew member. Without it this page is empty and the beat has nothing
behind it.]**

**[PRODUCTION NOTE — 2026-12-18. Filmed as `04-chief-10-expiring`, with the
screen directions corrected to the app. The page is under **Inventory
Administration → Readiness & Compliance → Expiring on Apparatus**
(`/inventory/admin/checklists/supply`), not Scheduling → Supply: it moved with
the equipment pages. The "three summary pills" are four count chips that are
also the filters — **All**, **Needs restock**, **Used or short**, **Expired**.
What shows struck through is an expired **lot on the shelf**, in a row's lot
list (tooltip "Expired — cannot be deployed"); an expired item on the truck
carries a red **Expired** badge instead. The weekly notification is an email
on Mondays at 07:15, with an in-app copy. The narration says "Under Inventory"
and "every Monday morning" to match.]**

> "You can also require that only rostered members check in, so attendance
> matches the crew that actually worked. And if something needs fixing after a
> shift is closed, an officer can reopen it, make the correction, and finalize
> again — every reopen is logged too."

### SCHEDULING REPORTS (21:30 – 22:15)

**[SCREEN: Navigate to Scheduling Reports (SchedulingReportsPage)]**

> "Scheduling reports show you staffing patterns over time — who's working the
> most hours, who's consistently available, where your coverage gaps tend to
> fall."

**[SCREEN: Show scheduling report charts]**

> "This data feeds into shift planning. If you consistently have gaps on
> Saturday mornings, you know to either recruit more weekend availability or
> adjust the schedule."

**[SCREEN: The Call Volume report for a count-only department. HOLD on the stat
cards long enough that "Unit Responses" is readable. — ADDED 2026-08-19]**

> "One caution on the call volume report, and this one is worth a funding
> application. If your department records call counts at close-out, **read the
> label on that number**. It says _unit responses_, not calls — and it means it.
> When an engine and a medic both roll on the same MVA, and each crew closes out
> their own shift, that one incident shows up twice."

**[CALLOUT: "Unit responses ≠ incidents. Reconcile mutual responses before this
goes in a grant application."]**

**[PRODUCTION NOTE (2026-08-19, from the Codex review of PR #1573): three
constraints on this beat. **(a)** Do **not** cut to a per-incident-mode report
as the "correct" contrast — that figure sums per-trainee shift completion
reports, so a shift with two enrolled trainees counts twice; neither mode yields
a quotable incident count. **(b)** Do **not** show a CSV export here: it still
labels the column "Total Calls" in both modes and would contradict the tile on
screen. **(c)** Do **not** promise a per-apparatus breakdown — the API returns
one, the screen does not render it. SCHED-13/15/16 in
`docs/KNOWN_LIMITATIONS.md`.]**

> "And one more thing before you quote any of this. If you export it to a
> spreadsheet, the column still comes out headed 'total calls' — the export
> hasn't caught up with the label on screen. Rename it before you send it
> anywhere. Same goes if your department switched how it records calls part-way
> through the year: this report only covers the way you record them **now**, so
> run each period separately rather than trusting one date range across the
> change."

**[CALLOUT: "Exported column still says 'Total Calls' — rename it"]**

> "So it's the right number for 'how hard did we work this truck.' It is not the
> department's call count, and if you're filling in a grant application or an
> ISO submission, reconcile your mutual responses first."

**[TRANSITION: Reports section]**

---

### THE NUMBERS AT THE TOP OF EVERY ADMIN PAGE (ADDED 2026-08-24)

**[SCREEN: The Members administration page, then Training, then Inventory, then
Events — same frame each time]**

> "Something changed across four screens at once, and it's aimed at you more
> than anyone. Members, Training, Inventory and Events administration pages all
> open the same way now: a line of numbers under the title, a red button that
> counts what needs attention, then the tabs. Press the red button. Each item
> in the list says what's waiting and how long, and its button takes you to it.
> Learn one page, and you know them all."

**[SCREEN: Open the metrics settings]**

> "Three of the numbers are yours to choose. The fourth is always the count of
> what needs attention. You can't set a page up to hide it, and you shouldn't
> want to."

**[CALLOUT: "Department default, or let each officer pick their own"]**

> "There are two scopes. You set a department default that everybody sees. And
> you decide whether individual officers may keep their own selection on top of
> it — turn that off and the whole command staff is looking at the same
> numbers, which is sometimes exactly what you want before a meeting."

> "If you change nothing, you keep the built-in ones. This upgrade does not
> blank anybody's page."

**[SCREEN: The Members page under an account without `medical_screening.view`,
showing a dash for the screening number]**

> "One change to know before somebody reports it as broken. The screening
> compliance number and the members attention queue read medical information,
> and until this release anybody with member management could see them. Now
> they need `medical_screening.view` as well."

> "Notice what it does without it: the number shows as a dash. It doesn't
> vanish. That's deliberate — a number that disappears makes people hunt for it
> and file a ticket. A number that says it can't tell you is answering the
> question."

**[PRODUCTION NOTE — 2026-12-18. Recorded as `04-chief-18-admin-numbers`. The
number shows a dash (`—`, `UNKNOWN_VALUE` in `admin_hub_service.py`), and the
members attention queue is empty for that account. 2026-12-27: the four cards
and the always-open list became one line of numbers and a button (#5856); the
guide's `shots.json` has the new wording and is not filmed yet. The metrics settings are the page's
**Settings** tab, under **Headline metrics**; the scope switch is "Apply these
four metrics to everyone who can see this page", and "keep their own" is that
switch turned off. The video saves the department default with the switch on.]**

### THE STAFFING TILES ON YOUR DASHBOARD (ADDED 2026-08-24)

**[SCREEN: The dashboard, showing the four scheduling tiles]**

> "Four staffing numbers, on the dashboard: future coverage gaps, open slots,
> pending changes and incomplete closeouts."

**[SCREEN: Click one; show the schedule opening already filtered]**

**[PRODUCTION NOTE — 2026-12-24. Not filmed yet, and it now can be. The page a
tile opens is filtered to the tile's platoon and days and shows a "Filtered to
…" chip with **Clear** (#5562). The Station filter and the Special Operations
tile are gone. Click any tile except **Incomplete Closeouts**: that one counts
shifts already over, but opens Shift Reports from today onward, so the list
does not match the number. Since 2026-12-26 there are four tiles: Today's Staffing
and Workload Balance are gone (#5822).]**

> "Click open slots and the schedule opens already filtered to what that
> number counted. That's the part that matters — a number you then have to go
> and find is a number you stop clicking. Each tile keeps its own horizon and
> its own filters, so if you watch the whole department and your station
> captain watches one platoon, you're not fighting over one setting."

## CHAPTER 7: Reports & Decision-Making (22:15 – 25:15)

### GENERATING REPORTS (22:15 – 23:45)

**[SCREEN: Navigate to Reports (ReportsPage)]**

> "The Reports module aggregates data from across the entire platform. You can
> generate reports on membership, attendance, training compliance, equipment
> status, scheduling, and more."

**[SCREEN: Show the report type selection]**

> "Let's check certifications. Under **Compliance**, select **Generate Report**
> on **Certification Expiration**. It doesn't use the date range — only
> reports marked **Date Range** do."

**[SCREEN: Generate the report from the Certification Expiration card. Show the
table with its Days Left column.]**

> "It lists every member's certifications and expiration dates, and flags the
> expired and expiring ones. For whether members meet your training
> requirements, the card beside it is **Compliance Status**."

> "Download it as a PDF for your officer meeting, or as an Excel workbook or a
> CSV for further analysis in a spreadsheet."

**[SCREEN: Show the export options]**

**[PRODUCTION NOTE — 2026-11-17. RE-RECORD the export shot and the line above.
Since 2026-11-15 the buttons read **CSV** and **PDF** (was **Print / PDF**),
and **PDF** downloads a server-built file with page numbers and a header on
every page instead of opening the print window. Narration changed from "Print
it to PDF".]**

**[PRODUCTION NOTE — 2026-12-10. RE-RECORD the export shot and the line above
again. Since 2026-12-09 (#5090) there are three buttons, **CSV**, **Excel**
and **PDF**, so the 2026-11-17 note's "the buttons read **CSV** and **PDF**"
no longer matches the screen. **Excel** downloads an `.xlsx` with the same
columns as the CSV, typed number and date cells and a frozen, filterable
header. Narration now names the Excel workbook; about 2 seconds longer.]**

**[PRODUCTION NOTE — 2026-12-13. Since #5201 a fourth button, **Google
Sheets**, appears when the department's Google Workspace integration has a
reports folder set; it sends the report to that Shared Drive folder and shows
**Open the sheet**. Record the export shot on a demo department without a
reports folder so the three buttons match the narration, or add: "If your
department connected Google Workspace, Google Sheets sends it straight to your
shared drive."]**

### SHIFT REPORTS (23:45 – 24:15)

**[SCREEN: Scheduling → Shift Reports tab. Show the view strip — About me,
Written by me, Review Queue, Flagged, Drafts — and the New report button]**

> "Shift reports give you a detailed breakdown of each shift — who was on duty,
> what happened, any incidents or notes. They live on the **Shift Reports** tab
> in Scheduling: **Written by me** for the ones you filed, **Review Queue** and
> **Flagged** when your department reviews reports before trainees see them."

**[PRODUCTION NOTE — 2026-10-04. Re-record. The previous cue pointed at
"ShiftReportPage", the Training Administration view that now only forwards to
Scheduling. Review Queue and Flagged appear only when report review is switched
on.]**

### DECISIONS THAT NEED A SECOND PERSON (added 2026-11-05)

**[SCREEN: Finance → Budget requests, a request the viewer submitted; then a
minutes page where the submitter is told "Waiting for another officer to
approve."]**

> "A few decisions can't be made by the person who started them. A budget
> request can't be decided by whoever submitted it, or by the owner of the line
> it's for — and an IP exception can't be approved by the member it's for or the
> officer who filed it. Minutes work the same way: the officer who circulated
> them can't adopt them. If your department has one finance manager, grant
> **finance.manage** to a second member, because the refusal is deliberate."

> "And when a second officer does select **Adopt Minutes**, the meeting those
> minutes record is approved in the same step, in their name. The meeting card
> stops reading Draft, and an approved meeting can't be deleted."

**[PRODUCTION NOTE — 2026-11-05. New, about 40 seconds (2026-10-27, 11-03).
Budget requests and IP exceptions have no new screen; the refusal appears as a
message on **Record decision**. Reimbursement approvals already refuse the
requester in the same way.]**

**[PRODUCTION NOTE — 2026-12-18. Filmed as `04-chief-19-second-person`, on
Finance → Budget requests (`/finance/budget-requests/review`) as the
Treasurer. Record decision on the Treasurer's own request, and then on a line
the Treasurer position owns, is refused in the API's words: "You cannot decide
a request for a line you own or a request you submitted. Another finance
manager has to decide it." A request someone else made, for someone else's
line, is approved. The minutes half is narrated over the list rather than shown
again: `07-secretary-02-publishing` films the waiting notice, Adopt Minutes and
the meeting reading Approved.]**

### GRANT MONEY GOES THROUGH FINANCE (added 2026-12-18)

**[SCREEN: Finance → a new purchase request: **Paid from grant** set to an
open grant, then **Grant budget line**; the request submitted and approved.]**

> "If you run on grants, the money for a grant purchase now goes through
> Finance like everything else. On a purchase request, a check request or an
> expense report, **Paid from grant** names the grant and the budget line it
> comes out of. Only grants that are awarded, active or in reporting are
> offered."

**[SCREEN: The grant's page → **Budget** tab: the **Reserved** card, "Approved
in Finance, not yet paid"; then the **Expenditures** tab, a row whose
**Source** reads Finance with the document number as a link.]**

> "Final approval reserves the amount on that line. When the treasurer pays it,
> the grant's expenditure is written for you and links back to the document.
> Void or cancel it, and the grant gives the money back. One trail, so the grant
> report and the books can't disagree."

**[SCREEN: An approval with the warning "Over a grant's budget. It can still be
approved and paid."]**

> "Going over a line warns the approver and the treasurer. It doesn't block
> them — that's your call."

**[PRODUCTION NOTE — 2026-12-18. New, about 45 seconds (#5394). The member
raising the request sees grant and line names only, never amounts. Spending
Finance records is read-only on the grant page; **Record Expenditure** by hand
needs `finance.manage`. Each line's QuickBooks accounts are set under Finance's
QuickBooks export settings, **Grant accounts**. Details:
docs/FINANCE_MODULE.md and docs/GRANTS_FUNDRAISING_MODULE.md.]**

**[PRODUCTION NOTE — 2026-12-18. Filmed as `04-chief-23-grant-finance`. A
requester cannot approve their own request (`assert_different_person`), so
"submitted and approved" is two people: a member raises and submits it, and the
chief approves it on Finance › **Approvals**. Choosing a grant line hides the
**Budget** box (and the restricted-fund box, which this demo department does
not have). Payment, void and cancel are narrated over the **Expenditures** tab
rather than performed. The over-budget warning is filmed on the Approvals row;
it also shows on the document's own page and in the payment dialogs.]**

**[PRODUCTION NOTE — 2026-12-21. Since #5494 a purchase or check request that
is more than its grant line has left says so on the form ("This request is more
than this grant line has left. Add a second account to cover the difference.")
and offers a department budget line to cover the rest. That line's owner
approves the cover first on **Approvals**; at final approval the grant line
takes what it has left and the cover line the rest. Expense reports cannot name
a cover. The cover is optional, so "It doesn't block them" is still right, and
the filmed request fits its line, so no take is wrong. The guide's "The Budget
box goes away, because the grant line is the only charge" is true only while
the request fits the line. A pickup showing the cover picker is optional.
Details: docs/FINANCE_MODULE.md, "Covering a grant overrun".]**

### YEAR-END AWARDS: THE HOURS BOARD (added 2026-12-16)

**[SCREEN: Members Admin → Settings → **Hours Board**. Turn on **Show the
board**, set **Year starts in** January, **On day** 1, **Each board covers** A
year; then **Add list**, name it "Officers", leave **Who can see it** on
**Leadership only** and tick the officer ranks under **Rank**.]**

> "Picking the top responder used to mean a weekend with spreadsheets. Turn on
> the Hours Board and every member gets a page with each member's shift,
> training and admin hours and calls for your award year — ranked, with medals
> for the top three if you want them."

> "Set up a list for each award — officers, firefighters, administrative
> members — by member class, rank or position. A new list starts as
> Leadership only, so nobody sees it until you switch it to Every member.
> Leadership means anyone who manages settings or the roster or can run
> reports."

**[SCREEN: The Hours Board page with the Officers tab open, ranked by **Total
hours**.]**

> "The figures are the same ones your evaluations use, so the board and a
> member's evaluation never disagree. Other-agency hours can be shown, but
> they're never added to the total. There's no export yet — for a file, run the
> Annual Training Report or Hours by Position."

**[PRODUCTION NOTE — 2026-12-16. New, about 50 seconds (#5383). Needs officers
with **members.manage** or **settings.manage** to set up; see guide 01, "Hours
Board".]**

**[PRODUCTION NOTE — 2026-12-18. Recorded as `04-chief-17-hours-board`, about
1:20. The settings screen saves each change as it is made, so the video has no
Save step. **Ranked by** and **Places** sit under **Order**, after the time
frame; the video shows them before adding the list. The board is shown on the
Officers tab, which carries a "Leadership only" badge.]**

### USING DATA FOR DECISIONS (24:15 – 25:15)

> "Here's the bigger picture on reports. The Logbook replaces the filing cabinet,
> the spreadsheets, and the notebooks. Every data point your officers collect —
> attendance, training completions, equipment maintenance, shift hours — is
> searchable, sortable, and exportable."

**[CALLOUT: Key reports for officer meetings]**

> "For your monthly officer meeting, I recommend three standing reports:
> **Compliance Status** — who's current and who's not. **Event Attendance** —
> who came out of who said they were going, event by event. And on Scheduling
> Reports, **Coverage** — where are the gaps and how are we addressing them."

**[PRODUCTION NOTE — 2026-12-15 (#5269). Narration changed ("participation
trends across events" → "who came out of who said they were going, event by
event"), about 1 second longer. The Event Attendance report now grades each
ended event as checked in ÷ Going, leaves out cancelled and draft events,
shows "-" for an event with no rate, and has a new Going column. If the
report is on screen, re-record it.]**

**[PRODUCTION NOTE — 2026-12-18. Re-recorded in `04-chief-07-reports`: the
Event Attendance table now has its Going column, each rate is checked in out
of Going, and the narration says so.]**

> "And if your members help staff other departments' units, Scheduling Reports,
> **Member Hours** now shows it under **Outside apparatus staffed** — shifts,
> hours and member counts per unit. Those outside shifts count toward the
> scheduling compliance report, and officers can reject any that shouldn't."

**[SCREEN: A Chief's escalation email in an inbox: members past a
requirement's limit, members who will pass it before the next email, and
requirements missed this period.]**

> "And one report comes to you without asking. If your training officer
> switches on the **Chief's escalation**, you get an email in the first week of
> each month naming the members who've been out of compliance on a requirement
> longer than the limit set on it — and the ones about to be. No one on that
> list? No email that month."

**[PRODUCTION NOTE — 2026-12-11. New beat, about 20 seconds (#5095). The
department sets it up under Compliance Settings → Thresholds → Monthly
training emails (Script 16, Chapter 3), and the limit is per requirement.
Film a "[Preview]" copy sent from that page rather than a real member list,
and blur names.]**

**[PRODUCTION NOTE — 2026-12-18. The escalation email is shown in
`16-compliance-05-monthly-emails` (Training Officer Part 2, Chapter 3): a
"[Preview]" copy, rendered by the backend from invented lapses. It shows one
member past the limit, one who will pass it before the next report, and one
missed monthly window. Link that video here rather than filming this beat
again.]**

> "Having this data readily available transforms officer meetings from guessing
> games into informed decision-making."

**[TRANSITION: Wrap-up]**

---

## CHAPTER 8: Daily Workflow Summary (25:15 – 27:15)

### THE CHIEF'S DAILY ROUTINE (25:15 – 26:45)

> "Let me put it all together with what a typical day looks like on The Logbook
> as Fire Chief or President."

**[SCREEN: Dashboard view]**

**[CALLOUT: Daily routine steps appearing one at a time]**

> "**Morning:** Open the dashboard's My Department tab and read Your work:
> what's waiting on you, urgent things first, with training compliance under
> the list. Review any shift swap requests in it. Then open Events to see
> tonight's RSVPs."

> "**Before Events:** Pull up the event detail to see who's coming. If it's a
> training event, verify the instructor and materials are set."

> "**During Events:** Members scan the QR code and tap Check In; the event
> manager checks in anyone without a phone."

> "**After Events:** Review attendance, then **finalize** it. That locks the
> roster, credits the hours — and, if any applicants were in the room, it's what
> moves them to their next pipeline stage. After that, you can still fix a
> typo in the title or the description from the edit form — but a change to
> what the credited hours were worked out from, the times, the type or the
> check-in rules, is refused with a sentence saying attendance is finalized.
> Reopening it is a department leader's permission — correct it, then finalize
> again."

> "**Weekly:** Review analytics for trends. Check prospective member pipeline
> progress. Review any pending actions from the previous meeting minutes."

> "**Monthly:** Generate standing reports for the officer meeting. Review member
> certifications approaching expiration. Check equipment maintenance schedules."

### WRAP-UP (26:45 – 27:15)

> "The Logbook isn't meant to create more work — it's meant to replace the
> scattered paper records, spreadsheets, and group texts with a single source of
> truth. As a department leader, you see the full picture in one place."

> "In the next video, we'll look at The Logbook from the Training Officer's
> perspective — managing certifications, tracking compliance, and running
> training programs."

**[SCREEN: End card with subscribe, next video link, and playlist link]**

---

## CHAPTER 9: Clearance to Staff _(added 2026-12-31)_

Three short videos, each filmed on its own. The handbook page for all three is
[Clearance to Staff](../training/22-clearance-to-staff.md).

### DECIDE WHO IS CLEARED TO STAFF

**[SCREEN: **Members Admin → Settings → Clearance to Staff**, at the top.]**

> "Clearance to staff is whether a member may take a crew seat. This page, in
> the Members Admin settings, is where your department decides what counts.
> Every change saves by itself."

**[SCREEN: Under **What counts against clearance**, turn on **A certification expires**, then tick **CPR and AED**.]**

> "Every lapse starts off. Turn on the ones your bylaws already treat as a
> reason to stand down. Here, that's an expired certification. Then choose
> which one, CPR."

**[SCREEN: **Warn the member**: 60 days before. **Grace period**: 14 days after.]**

> "Set how early the member is warned, here sixty days before, and the grace
> period, here fourteen days after. The member is emailed first, and always."

**[SCREEN: **Shortest notice anyone gets**.]**

> "Shortest notice is for a card that lapsed long before you turned this on.
> The member still gets this many days after the first email."

**[SCREEN: **Clear a member as soon as everything is fixed**, left off.]**

> "Leave this switch off, and an officer confirms each return. Turn it on, and
> a member is cleared as soon as everything is fixed."

**[SCREEN: **Members in training**: **New probationary members start not cleared** is on. Tick the recruit academy.]**

> "New probationary members start not cleared. Tick your recruit school here,
> and finishing it clears them."

**[SCREEN: **What a member who is not cleared cannot do**, at **Out of compliance**: **Stop training seats** is on.]**

> "Last, choose what each reason stops. Crew seats always stop. A member who
> is out of compliance can't ride in a training seat either. If you'd rather
> have them riding along while they catch up, turn that off."

**[SCREEN: The rest of the list.]**

> "You can change any of this later. Members keep the seats and sign-ups they
> already have, and every change is kept in the audit log."

**[SCREEN: Back at the top of the page.]**

> "One tip. Tell your members before you turn a lapse on, because everyone
> near the limit is emailed the next day."

### CONFIRM OR DISMISS A CLEARANCE CHANGE

**[SCREEN: **Members → Clearance to Staff**, the list of members waiting on a decision.]**

> "When something lapses, the app never stops a member by itself. It warns
> them, waits, and then asks an officer. This list is where you decide."

**[SCREEN: Casey's entry, with the lapsed CPR card.]**

> "Casey's CPR card ran out. Casey was warned in advance, and the time to fix
> it is up. Casey is still cleared until you say otherwise."

**[SCREEN: **Mark not cleared**. The dialog counts the shifts Casey comes off. Type a note, then **Mark not cleared and email them**.]**

> "Choose Mark not cleared. It tells you how many shifts Casey comes off. Add
> who can help, then mark and email."

**[SCREEN: Casey's profile, **Cleared to staff**: **Not cleared to staff**, with the reason.]**

> "Casey's profile now says Not cleared to staff, and why. Other members see
> that much, but never the reason. Casey can still sign in, take classes and
> vote."

**[SCREEN: Back on the list, **Keep them cleared**, with a written reason.]**

> "Is there a good reason to wait? Choose Keep them cleared, and write down
> why. That note is kept on record, and it isn't emailed."

**[SCREEN: Drew's entry, **This is resolved**.]**

> "When the lapse is fixed, the member comes back to this list. Drew's new
> card is on file, so choose This is resolved, and Drew is emailed."

**[SCREEN: The viewer's own entry, with no buttons to decide it.]**

> "You can't decide about yourself. Your own entry waits for another officer,
> so give at least two people this permission."

**[SCREEN: The list, finished.]**

> "For anything the app doesn't watch, use Mark not cleared on the member's
> profile."

### SET WHAT SENIOR AND LIFE TAKE

**[SCREEN: **Members Admin → Settings → Membership Tiers**.]**

> "Senior and Life are membership tiers. What it takes to reach them is set
> here, in the Members Admin settings, under Membership Tiers."

**[SCREEN: **Senior Member**, **Show details**.]**

> "Every tier starts with years of service. For more than years, choose Show
> details."

**[SCREEN: **What it takes to get here**: **Total calls**, type 150.]**

> "Oakville's Senior members need ten years and a hundred and fifty calls, so
> type the calls. Total hours works the same way. Leave a box empty, and it
> isn't asked for."

**[SCREEN: **A member needs**: **All of these**. The line beneath reads "Reached with 10 years of service and 150 calls."]**

> "Then choose whether a member needs all of these, or any one. The line
> beneath puts the whole rule in one sentence."

**[SCREEN: Tick **An officer confirms each member**, then save.]**

> "The Logbook works out who qualifies. With this box ticked, an officer still
> confirms each member. Then save the tiers."

**[SCREEN: **Members Admin → Tier Confirmations**. On Taylor Quinn, **Confirm**.]**

> "Members who qualify appear under Tier Confirmations. Taylor has twelve
> years and two hundred and four calls, so choose Confirm."

**[SCREEN: **Date granted**, then **Confirm Senior Member**.]**

> "Enter the date it was granted, which can be the night of the vote, and
> confirm. The new tier applies right away."

**[SCREEN: **Not now** on the next member.]**

> "If it isn't time yet, choose Not now. The member is set aside, and you can
> put them back whenever you like."

**[SCREEN: The list.]**

> "A tier isn't clearance to staff. A Life member who still rides needs to be
> cleared like anyone else."

---

## Clip Extraction Guide

| Clip                           | Timecode    | Standalone Title                                |
| ------------------------------ | ----------- | ----------------------------------------------- |
| Dashboard Overview             | 2:00–5:00   | "Your Leadership Dashboard Explained"           |
| Creating an Event              | 5:00–7:00   | "Creating an Event with QR Check-In"            |
| Event Templates                | 7:00–8:00   | "Save Time with Event Templates"                |
| Running an Election            | 14:00–18:00 | "How to Run a Department Election"              |
| Scheduling Overview            | 18:00–22:15 | "Managing Shifts & Scheduling"                  |
| Shift Close-Out Rules          | 19:45–20:15 | "Require End-of-Shift Checks Before Finalizing" |
| What's Expiring on Your Trucks | 20:15–21:30 | "What's About to Expire on Your Apparatus"      |
| Generating Reports             | 22:15–23:45 | "Generating Reports for Officer Meetings"       |
| Chief's Daily Routine          | 25:15–26:45 | "The Chief's Daily Routine on The Logbook"      |

## AUGUST 14 RELEASE INSERTS — DASHBOARD, EVENTS, AND ELECTION BOUNDARIES

### Replace “DASHBOARD OVERVIEW”

**[SCREEN: Personal tab, then Organization tab. Keep the same leader signed in.]**

> "The dashboard is two deliberate data scopes. Personal is my equipment,
> training, activity, and attention items. Organization loads department-wide
> reporting only when an authorized leader opens it. A summary card can be
> visible without granting its management action, and conditional cards stay
> absent when their module or data is unavailable."

### Add to “CREATING AN EVENT”

**[SCREEN: Notifications → Who should receive reminders? Show all three choices; then Check-In Settings.]**

> "Choose who receives reminders separately from when they go out. Members who
> sign up means RSVP Going or Maybe—not waitlisted, or no response. All active
> members stays inside this department, and for a training session or business
> meeting it skips anyone on leave that day unless they answered anyway. No reminders disables delivery. Optional
> events default to sign-ups; mandatory events default to all active members
> until I make an explicit choice. Email still follows each member's own Event
> reminders switch — unless you make it mandatory: Administration, Forms and
> Communications, Member Emails & Texts, Require Event reminders for every member."
>
> "Flexible self-check-in now opens sixty minutes early. Strict opens at the
> actual or scheduled start; Window defaults to fifteen minutes on either side.
> If a prior meeting overlaps that hour, the create flow can shorten the lead to
> fifteen minutes. A known member may receive an early informational notice;
> anonymous guests remain blocked until the configured window."

### Add to Elections

> "The voter roll freezes when voting opens. Ballot email issuance and token
> redemption both enforce that snapshot. A secretary override is the explicit
> way to admit a late eligibility change; a legacy election with no snapshot is
> the compatibility exception."

**EDITOR:** Add 2:30 and fix the pre-existing 17:30–18:00 / 17:45–18:00 overlap while re-timing every later chapter.

---

## NEW CHAPTER — "WHO RUNS WHAT": THE ORGANIZATIONAL CHART (ADDED 2026-08-31)

**Placement:** after the governance chapter, before elections. ~2:30.

**[SCREEN: Governance → Organizational Chart, outline view, a four-level chart]**

> "This is new, and it is the screen your members will actually open. Governance,
> Organizational Chart — your department's chain of command, drawn."

> "Read it as an outline, or flip to the diagram. Same chart, two ways of
> looking at it, and which one people prefer turns out to be about fifty-fifty."

**[SCREEN: Toggle to the diagram view]**

**[CALLOUT: "Every member can read it. That is the point."]**

> "Reading it needs no permission beyond being signed in. That is deliberate,
> and I want to be clear about why: this screen exists so a member who joined
> six weeks ago can work out who is in charge of an area without asking three
> people first. Put a permission on it and you have locked out exactly the
> audience it was built for."

> "Editing is a different matter — that's `orgchart.manage`, or
> `settings.manage`. Without either, the page just opens read-only. No edit
> buttons to tease anyone with."

**[SCREEN: A seat holding two deputy chiefs]**

> "A box on the chart is a **seat**, and a seat holds however many people fill
> it. If you run two deputy chiefs, they share one box — you do not have to
> invent two boxes that mean the same thing."

**[SCREEN: A seat whose holder is a name with no member account]**

> "And a holder does not have to be a member here at all. Your town attorney,
> a mutual-aid liaison, the county fire marshal — type the name and they appear
> on the chart. Nothing else about them is stored, and they get no access to
> anything."

**[SCREEN: Linking a seat to the Quartermaster position; the holders populate]**

> "If a seat matches a position you already maintain, link it, and the chart
> fills the holders in from that position's assignees. You are not retyping a
> roster you already keep."

**[CALLOUT: "Unlink, and the linked names go with it."]**

> "But know what unlinking does before you press it. **The people you typed in
> stay. The people the link supplied go.** They were never stored on the seat —
> they were being resolved through the link each time the chart drew. So a seat
> whose holders all came from its position goes **vacant** when you unlink it.
> Type the names in first if you want to keep them."

> "The link is an assist, not the box's identity — most departments' org charts
> and their permission structures do not match, so the chart has to be able to
> say what is actually true rather than what your permissions imply."

**[SCREEN: An empty chart, first seat being added]**

> "It starts empty. Nothing is guessed from your positions or your member list,
> because a permission structure is not an org chart, and a guessed diagram is
> one nobody recognises — you'd spend longer correcting it than drawing it.
> Start at the top and work down. Twenty minutes, once."

**PRODUCTION:** shoot the outline and the diagram as **two separate captures**
— they are not interchangeable and a single shot cannot stand in for both. The
demo chart needs a shared seat and a non-member holder visible, because those
are the two things a chief will ask about within the first minute.

---

## ADD TO THE ELECTIONS CHAPTER (ADDED 2026-08-31)

> "One change to your electorate, and it goes in both directions. A member's
> standing is now two facts — their **class**, and their **status** on the
> ladder."

> "Ballots restricted to your **operational members** reach exactly who they
> reached before; that category still means operational class in regular
> standing. But **a life member now qualifies for a `regular` ballot** — under
> the old single field, 'life' and 'regular' were competing values, so your
> life members were dropping out of those restrictions without anyone
> noticing."

> "And going the other way: **an administrative member with regular standing no
> longer qualifies for a `regular` ballot.** If your bylaws intend them to vote
> on those items, that now takes an override or an explicit voter list.
> **Check your next ballot's recipient list against your roster** — it will
> have moved in both directions."

---

## ADD TO THE ADMINISTRATION CHAPTER (ADDED 2026-08-31)

> "Two things to expect after the August 31 upgrade. Your line officers lose
> the Facilities workspace unless you re-grant it — `facilities.view` came off
> the operational officer positions. And the Testing Checklist page is switched
> off; it is a module now, and it comes back at Settings, Modules. Nothing
> anybody recorded in it is lost."

---

## EDITOR — 2026-09-30 PASS

Rewritten in place because the old take was **wrong**: the **QR Check-In**
beat (there is no toggle; every event has a code), the RSVP headcount beat
(there is no minimum headcount or shortfall warning — only **Max Attendees**),
the **Event Analytics** beat (no per-member or day-of-week view), and the
**Generating Reports** beat (there is no "Training Compliance" report and no
member-group picker — film **Certification Expiration**). Added: Training
details on a Training event, the RSVP-deadline requirement, the Required-stage
hold and **Sign-offs** before Convert, the Convert dialog's class, status and
password choices, one-way swap offers, outside-apparatus hours, the
finalized-attendance refusal, and the mandatory Event reminders switch. Adds
~1:30; re-time Chapters 3–8 and the clip table from the recorded take.

---

## EDITOR — 2026-11-05 PASS

Applied the 2026-10-25 → 11-05 currency flags: the event QR page's guest code,
**Add guest** and email sign-in at recruitment events; organizer-run check-in;
Events Administration area cards; **Session Attendance**, **Counts toward
attendance** and the Chief's override; **Months on leave** and **Not
applicable**; member class and status; History and the Honor Roll; member
performance evaluations (graded by section); Follow-up Form stages, My
Applicants and the applicant's next meeting; Voter Eligibility; and the
second-person rules, including Adopt Minutes approving the meeting. Adds about
7 minutes of narration if every beat is filmed; the beats are separable. Re-time
Chapters 3, 4, 5 and 7 from the recorded take.
