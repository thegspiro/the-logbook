# Shifts & Scheduling

The Scheduling part of The Logbook is where your department plans shifts,
fills seats, tracks who showed up, logs calls, handles time off and swaps,
closes out shifts with a report, and runs equipment checks.

## Lesson at a Glance

|                     |                                                                                                                 |
| ------------------- | --------------------------------------------------------------------------------------------------------------- |
| **Who this is for** | Every member, for using the schedule. Shift officers, for close-out and reports. Scheduling officers, for setup |
| **What you need**   | A Logbook account. Setup tasks need a position that lets you manage schedules                                   |
| **Essential path**  | Members: about 20 minutes. Shift officers: about 45 minutes. Scheduling officers: about 90 minutes              |
| **Full guide**      | About 3 hours                                                                                                   |
| **Last verified**   | 2026-10-11                                                                                                      |
| **Owner**           | Your department's scheduling officer                                                                            |

**Members:** read [Schedule Overview](#schedule-overview) through
[Open Shifts](#open-shifts), then [Time-Off Requests](#time-off-requests),
[Shift Swap Requests](#shift-swap-requests) and
[Equipment Checks](#equipment-checks).

**Shift officers:** add [Shift Assignments](#shift-assignments),
[Attendance Tracking](#attendance-tracking), [Call Logging](#call-logging),
[Closing Out a Shift](#closing-out-a-shift) and
[Shift Reports and Compliance](#shift-reports-and-compliance).

**Scheduling officers:** read the whole guide, especially
[Shift Templates and Patterns](#shift-templates-and-patterns),
[Scheduling Settings](#scheduling-settings),
[Platoon Management](#platoon-management) and
[Position Eligibility](#position-eligibility).

**New to these words?** The [Glossary](./GLOSSARY.md) explains terms such as
_open shift_, _platoon_, _swap_ and _shift report_.

---

## Table of Contents

1. [Schedule Overview](#schedule-overview)
2. [Calendar Views](#calendar-views)
3. [The Schedule Board and Standing Shifts](#the-schedule-board-and-standing-shifts)
4. [My Shifts](#my-shifts)
5. [Open Shifts](#open-shifts)
6. [Shifts with Other Departments](#shifts-with-other-departments)
7. [Shift Assignments](#shift-assignments)
8. [Printing Station Documents](#printing-station-documents)
9. [Shift Notifications](#shift-notifications)
10. [Attendance Tracking](#attendance-tracking)
11. [Call Logging](#call-logging)
12. [Time-Off Requests](#time-off-requests)
13. [Shift Swap Requests](#shift-swap-requests)
14. [Closing Out a Shift](#closing-out-a-shift)
15. [Shift Reports and Compliance](#shift-reports-and-compliance)
16. [How Shift Hours Feed Training Compliance](#how-shift-hours-feed-training-compliance)
17. [Equipment Checks](#equipment-checks)
18. [Shift Templates and Patterns](#shift-templates-and-patterns)
19. [Minimum Staffing and Coverage Rules](#minimum-staffing-and-coverage-rules)
20. [Scheduling Settings](#scheduling-settings)
21. [Platoon Management](#platoon-management)
22. [Position Eligibility](#position-eligibility)
23. [Bulk Actions and Staffing View](#bulk-actions-and-staffing-view)
24. [Edge Cases](#edge-cases)
25. [Troubleshooting](#troubleshooting)
26. [Realistic Example: Setting Up a 24/48 Platoon Rotation](#realistic-example-setting-up-a-2448-platoon-rotation)
27. [If You Learned an Older Version](#if-you-learned-an-older-version)

---

## Schedule Overview

Select **Shift Scheduling** in the menu. The page has these tabs:

| Tab               | What it shows                                                                                                                                                    |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Schedule**      | The schedule board, by week or by month, with every shift                                                                                                        |
| **My Shifts**     | Your own shifts, in three views: **Upcoming**, **Past** and **Hours**. **Hours** is your hours for the year and your shifts with other departments               |
| **Open Shifts**   | Shifts with a free seat that you are cleared to fill. Officers who can manage schedules see every short-staffed shift instead                                    |
| **Requests**      | Time-off and swap requests                                                                                                                                       |
| **Shift Reports** | End-of-shift reports about you. Officers who can manage training records also see the reports they write and review. Hidden if your department does not use them |

Shift templates, patterns, reports and settings are not on this page. They are
under **Scheduling Administration** in the Administration menu. See
[Scheduling Administration](#scheduling-administration).

> **No Scheduling module?** Departments that do not use scheduling can still
> file shift reports on the **Manual Shift Report** page. See
> [Training > Manual Shift Report Entry](./02-training.md#manual-shift-report-entry).

![Scheduling page tab bar with the schedule view below it](./images/03-01-scheduling-tabs.png)

Links into scheduling open the right tab. For example, a link in a
notification can open **Shift Reports** or **Requests** directly. If a link
points to a tab that doesn't exist, or to **Shift Reports** in a department
that has turned shift reports off, you land on **Schedule** instead.

---

## Calendar Views

The **Schedule** tab shows shifts on a calendar. Choose **Month** or **Week**
at the top. Use the arrows to move back or forward, and **Today** to come back
to the current date. _(2026-12-06)_ The arrows move the selected day with
you: in **Week** it moves to the same weekday in the new week, and in
**Month** it keeps the day number (the 31st becomes the last day of a shorter
month). Before, the day panel stayed on the old date and said "No shifts
scheduled". Switching from **Week** to **Month** on a week that spans two
months opens the month of the day you selected. _(2026-12-19)_ A link or a
refresh that opens the schedule on a week or month that today is not in now
selects the day in the link. Before, the day panel stayed on today, a day not
on screen, and read "No shifts scheduled" beside a month of shifts. On a phone you get the month view, with a coloured bar
for each shift. Both views list every shift in the range; a busy month is no
longer cut off after 500 shifts.

_(2026-10-18)_ An empty week or month looks up the first shift after it and offers
**Go to the next shift**, so a member is not told nothing is published when next
Monday is scheduled. An officer's button reads **Create a shift** once any shift
exists, and creating one moves the board to that shift's date.

![The Schedule tab on an empty week: Nothing is scheduled for this week yet, the date of the next shift on the schedule, and the Go to the next shift button beside the officer's Create a shift button](./images/03-124-empty-week-next-shift.png)

If you refresh the page, or send someone a copied link, it opens on the same
week or month you were looking at, not on today.

Four counts sit above the calendar: **Shifts on record (all dates)**,
**Shifts this week**, **Shifts this month** and **Department hours this
month**.

- **Shifts this week** and **Shifts this month** leave out cancelled shifts
  _(2026-12-15)_. A week of three shifts, one of them cancelled, reads 2.
  Before, it read 3.
- **Shifts on record (all dates)** still counts a cancelled shift: it is
  still on record.
- All four figures cover duty shifts only _(2026-12-22)_. A community
  outreach signup sheet is not counted as a shift; before, the three counts
  included signup sheets and the hours figure did not.

![Month calendar of shifts with the week and month view toggle](./images/03-44-month-calendar.png)

**The legend.** A row above the calendar says what each colour means, and how
many seats are open this week or month:

| Colour | Legend label          | Meaning                                      |
| ------ | --------------------- | -------------------------------------------- |
| Red    | **2+ seats open**     | Two or more seats still to fill              |
| Amber  | **1 seat open**       | One seat still to fill                       |
| Green  | **Fully staffed**     | Every seat is filled                         |
| Blue   | **You're on it**      | You are on this shift                        |
| Grey   | **Crew size not set** | Nobody said how many people this shift needs |

The grey entry appears in the legend only when a grey shift is on screen.

**Filters.** Choose **All shifts**, **Needs staffing** or **My shifts**. A
filter dims the days that don't match. It does not hide them, so the month
keeps its shape. Past days are dimmed too.

**Opening a shift.** Select a day to see its shifts in the panel beside the
calendar. On a screen narrower than 1280 pixels, such as a tablet, the panel is
below the calendar so the days stay large enough to tap. Select **Shift
details** on a shift to open the full **Shift Details** window.

![The Shift Details window over the schedule: readiness, time, crew, apparatus and shift officer, then the crew board with each seat](./images/03-02-shift-detail-panel.png)

### The Shift Details window

Shift Details opens as a window in the middle of the screen. On a phone it
fills the screen. It scrolls inside itself. To close it, press **Escape** or
select the **X**.

If another window is open on top of it, such as the driver warning, Escape
closes only that top window. If you are editing a note on the shift, Escape
cancels the note first.

![The Shift Details modal at laptop width, centred over the schedule, with the shift's time and apparatus at the top and the crew board of seats below](./images/03-102-shift-details-modal.png)

![The same Shift Details modal at 390px phone width, filling the screen with the crew board stacked beneath the shift's details](./images/03-103-shift-details-modal-phone.png)

**The Readiness line.** On a shift that is running today, or has run and is
not yet finalized, a **Readiness** line at the top answers an officer's first
questions. For example: _"2 of 3 crew checked in · 3 of 4 positions filled —
running short · 1 start-of-shift check pending"_. Below it, the crew board is
headed by its apparatus, and each open seat is listed by its position.

**Heading of the seat list** _(2026-11-25)_. A duty shift's seats are headed
**Crew Board — E-5**, naming the apparatus, or just **Crew Board** when no
apparatus is assigned (it used to read "Crew Board —" with nothing after the
dash). A community outreach sheet is headed **Volunteers**, with a people
icon instead of the truck, and the window's title is the event's name with
the **Community outreach** tag rather than **Shift Details**. A seat on an
outreach sheet shows its role, and its position cannot be changed, since
every seat there has the same one.

![Station Tour for Lincoln Elementary shows a filled Tour Guide role, an open Greeter role and event signup](./images/03-156-outreach-sheet-details.png)

**Seat names.** Every screen calls a seat by the same name. The EMT seat reads
**EMT** on the board, the phone day sheet, **My Shifts**, shift reports, the
printed roster and emails. A seat your department created shows the name your
administrator gave it.

**If the crew does not load** _(2026-12-01)_. The window says _"The crew could
not be loaded, so who is on this shift is not shown."_ with a **Try again**
button, in place of the crew board and the crew list. Before, a failed load
read **No crew assigned yet** and invited you to sign up for a shift that
might already be full. Until the crew loads, the window also does not offer
an officer the close-out of a past shift, because close-out builds its list of
members to credit from that crew.

![A past shift's details show a failed crew load and Try again in place of the crew board, with no Close out button.](./images/03-162-shift-details-crew-load-failed.png)

**When a change saves but the crew list can't refresh** _(2026-12-07)_. After
you confirm, decline, sign up, withdraw or assign someone, the window reloads
the crew. If that reload fails, you see _"Saved, but the crew list could not
be refreshed. Close and reopen the shift to see the latest."_ Your change was
kept. Before, the window said the change had failed and put the row back,
although it had been saved.

### Past shifts lock

<!-- video: 8gv-past-shifts-lock-vertical.mp4 -->
<!-- /video -->

After a shift is over, its roster locks. You can't confirm, decline or
withdraw, and officers don't see **Remove** beside each name.

| Question                           | Answer                                                                                                                                                                                                                                                                                                      |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| When does it lock?                 | At the shift's **end time**, plus the grace period your department set for officers to add late members. An overnight crew keeps every control through the night                                                                                                                                            |
| What if the shift has no end time? | It is treated as running for 12 hours after it starts, then the grace period. If your department lets check-in stay open longer than 12 hours, that longer time is used, up to 72 hours                                                                                                                     |
| What does it say?                  | _"This shift ended too long ago to change its roster. A scheduling administrator can still correct it."_                                                                                                                                                                                                    |
| Who can still change it?           | Officers who can manage schedules. Fixing an old roster is record-keeping, and that is their job. **Remove** also needs the permission to assign members, which most such officers hold as well _(2026-12-21)_. Once the shift is closed out (finalized), not even they can: reopen it first _(2026-12-07)_ |

The lock is enforced by The Logbook itself, not just hidden on screen.

**A closed-out shift's crew is locked for everyone** _(2026-12-07)_. Once a
shift is finalized, nobody can add, remove or edit a crew member, and nobody
can confirm, decline or withdraw. That includes officers who manage
schedules, and it applies even inside the grace period. In Shift Details the
crew is still listed, but the form to assign a member is gone, and so are
**Remove**, **Withdraw**, the confirm and decline buttons, and the **Edit
notes** pencil beside each name.
Anything sent anyway is refused with "Shift was finalized". To correct the
crew, [reopen the shift](#after-close-out), fix it, and close it out again.
Before, an administrator could still change the crew of a closed-out shift
after its hours had been saved.

> **What if the controls vanish while The Logbook is still loading?** Until
> your department's settings load, The Logbook keeps the controls showing. It
> does not guess and hide them.

**Reopening signup.** If a shift is short and someone can still get there, an
officer who can assign members (but does not manage schedules) sees **Signup
is closed for this shift** with **Reopen for 15 min**, **Reopen for 30 min**
and **Reopen for 60 min**. While it is open, the banner reads **Late signup is
open until** a time, with **Close it now**. These buttons disappear once the
roster locks.

---

## The Schedule Board and Standing Shifts

<!-- video: 6-member-05-scheduling.mp4 -->

> **Video:** [Scheduling, Shifts & Your Gear](https://www.youtube.com/watch?v=y51F4JZglbM)

<!-- /video -->

The **Schedule** tab is a board. It tells you whether each shift still needs
somebody, and lets you take the seat without leaving the page. For the phone
layout, see
[The schedule on a phone](./10-mobile-pwa.md#the-schedule-on-a-phone).

### Reading the month

<!-- video: 8h-schedule-board-vertical.mp4 -->

> **Short:** [Read the Schedule Board](https://www.youtube.com/shorts/sOfkvas2qPA)

<!-- /video -->

Each shift carries a small label (a _chip_):

| Chip              | Colour      | Meaning                                     |
| ----------------- | ----------- | ------------------------------------------- |
| `2 open`          | red / amber | Seats still to fill. Red means two or more  |
| `Full 4/4`        | green       | Fully staffed                               |
| `You + 2/4`       | blue        | You are on it, with two others, out of four |
| `3 on` (no ratio) | **grey**    | **This shift never stated a crew size**     |
| `Cancelled`       | grey        | The shift is not happening                  |

A day with three or more open seats across its shifts is flagged as urgent.

**Grey means "nobody said how many".** The shift has no positions and no
minimum staffing set. You can still join it. It does not count toward open
seats or the urgent flag.

Select a day. The panel shows each crew and **one button that takes the first
open seat you are cleared for**. There is no position list to search.

- The button reads **Take a seat on this shift**.
- On a grey shift it reads **Join this shift**.
- When it works, you see **Seat claimed.**

When you can't take a seat, the panel tells you why instead of showing a
greyed-out button:

| Message                                                      | What it means / what to do                                 |
| ------------------------------------------------------------ | ---------------------------------------------------------- |
| **This crew is full. Nothing to claim here.**                | Every seat is taken. Check again later                     |
| **You are not cleared for any seat on this shift.**          | None of its positions match your rank or qualifications    |
| **The open seats need a qualification you do not hold yet.** | You could ride this shift once you earn that qualification |
| **You have approved time off on this day.**                  | Your approved time off covers the shift. Ask an officer    |

**Open seats on a shift you are already on** _(2026-12-07)_. If you already
hold a seat on a shift, its other open seats can't be tapped. Point at one (or
use a screen reader) and it says _"you already hold a seat on this shift"_.
Before, it said you were not cleared for the seat, which was not the reason.

**Closed shifts.** Cancelled, finalized and past shifts read as closed and
have no claim button. The panel says **This shift was cancelled.**, **This
shift has been finalized.**, or why signup has closed, for example **This
shift has already started.** or **This shift has already run.** Their empty
seats don't count toward the day's open seats.

Every shift still has a **Shift details** link. Editing, attendance and
finalizing all happen in Shift Details.

![The September board: urgent days of red open-seat chips, the member's own blue You + 0 chip, past days struck through as closed, and the selected day's panel listing each crew's open seats, one badged Closed to signups](./images/19-34-schedule-board-desktop.png)

### Standing shifts

<!-- video: 8ai-standing-shift-vertical.mp4 -->

> **Short:** [Every Tuesday Night, Once](https://www.youtube.com/shorts/FXLT7x6wEYo)

<!-- /video -->

A _standing shift_ is a repeating claim on a seat, such as "every Tuesday
night". To start one, select a day, then **Make this every Tuesday night…**
(the words match the shift). The link appears only on a shift you could sign
up for.

1. Choose how often: **Every week**, **Every other week** or **Once a month**.
2. Choose the last date it covers. It starts one year out. You can pick from
   one week to one year ahead.
3. Check the preview. Each date reads **Will be claimed**, **Already yours**,
   **Skipped — you already hold a shift that day**, **Skipped — every seat is
   taken** _(2026-12-23)_, or **No shift scheduled that day yet**.
4. Select **Save this standing shift**.

How it behaves:

- **Giving up one date does not end the series.** The rest stay in place.
- **To end the series,** give up one of its dates and tick **Also remove me
  from the rest of this standing series** ("Ends the series and gives up its
  remaining dates"). _(2026-12-16)_ The series ends first, and stays ended
  even if one of the later dates cannot be given up. Each later date is given
  up as if you withdrew from it yourself, so the same rules apply. Before, one
  refused date could leave the series running after you were told it had
  ended, and new shifts kept seating you.
- **It works both ways.** It seats you on matching shifts already on the
  schedule. When officers create new shifts later, it seats you on those too.
- **It counts from the shift you started it on**, not from today. "Every
  other Tuesday" means every other one of _those_ Tuesdays.
- **It can cover dates nobody has scheduled yet.** That is what it is for.
- **It goes through the same checks as signing up by hand**: whether you are
  cleared, whether a seat is free, whether the shift is open, and whether the
  date has passed.
- **One refused seat doesn't stop the others** _(2026-12-07)_. When an
  officer creates a shift that several standing shifts match, and one member
  is refused (for example, a driver without the vehicle's EVOC level), the
  other members are still seated and the shift is saved normally. Before, the
  refusal could leave the rest unseated and show the officer an error for a
  shift that had in fact been created.

![The Give up this shift dialog on a date in a standing series: the warning that the crew drops by one, and Also remove me from the rest of this standing series ticked above Ends the series and gives up its remaining dates](./images/03-640-give-up-end-standing-series.png)

![The Add a standing shift dialog on a Tuesday night shift: every week, the horizon left at its default a year out, a preview of the dates it will claim, and the dialog's own action row in frame](./images/19-36-standing-shift-dialog.png)

### Trades somebody can actually accept

When you give up a shift and pick someone to cover it, the list already leaves
out anyone who couldn't accept. That means anyone who is already on the shift,
on approved leave, not cleared for the position, or working a shift that runs
right up against this one. The least busy members are listed first.
On a shift that is open to all members, every current member is considered,
not only those in the seat's position _(2026-10-24)_.

- **The member you offer a seat to can accept it.** A duty officer can also
  approve the offer, which hands the seat to that member. On the **Requests**
  tab it reads "→ Offered to _name_".
- **An exchange needs both of you qualified.** On **My Shifts**, **Swap →
  Exchange With a Member** lists only seats you are qualified for, held by
  members qualified for yours. A driver can trade with another driver seat,
  but not with a firefighter who isn't cleared to drive. Giving your shift away
  without taking one back is not an exchange, so this limit doesn't apply.
- **The other member answers first** _(2026-12-22)_. They select **Accept** or
  **Decline** on the **Requests** tab. Officers see the exchange only once they
  accept. Declining closes it, and they can still decline after accepting,
  until an officer decides.
- An exchange is refused when you submit it if it names a seat the other
  member doesn't hold, or a training seat. If nothing qualifies, the list says
  _"No upcoming seat you could exchange for. Both members must be qualified
  for the seat they would take."_
- **Qualification is checked again at approval.** If one of you stopped being
  qualified while the request waited, the officer's approval is refused with
  the reason. The **Requests** tab then asks _"Approve without
  qualification?"_ with **Approve anyway** and **Keep it pending**. Approving
  anyway seats the member. It skips only the position check, and the override
  is noted on the request and in the audit log. Exchange cards name the other
  member.

![The Request Shift Swap dialog as a member, with Exchange With a Member chosen and the Exchange With list naming the member and seat to trade with](./images/03-106-exchange-swap-dialog.png)

![The Approve without qualification? confirmation over the Requests tab, naming the seat the member is not cleared for, with Keep it pending and Approve anyway](./images/03-107-approve-without-qualification.png)

- **A request ends when its seat does.** If you leave a shift for any reason
  (you withdraw or decline, take approved time off, go on leave, or an officer
  removes or moves you), any pending swap or offer for that seat is cancelled.
  You and the member it was offered to are both told.
- **You can't give up a seat while your own offer of it stands.** Select
  **Withdraw the offer** first. Otherwise the first member would hold an offer
  that can't be kept.
- **A pending offer keeps you on the shift.** You stay on the roster, and
  nobody else can claim the seat, until the member accepts or the offer
  closes. **An offer nobody accepts closes the day before the shift.** Both
  members and the duty officer are told.
- **A training seat can't be traded.** It carries the trainee's program and
  evaluating officer, so moving only the member would file one person's
  training against another.
- Approved time off is checked again when the member accepts, not only when
  the list was made.
- **A seat that changes hands is unconfirmed** _(2026-12-22)_. After a swap, an
  accepted offer or a pick-up, the seat reads **Assigned** until its new holder
  selects **Confirm**. Before, it kept the last holder's confirmation.

### Seat limits and who may sit where

**Named seats are a hard limit for everyone.** If a shift lists its positions,
each position has a set number of seats. Nobody can fill a seat that is
already taken, whether they sign up or an officer assigns them.

**A headcount limit applies only to members.** If a shift has no named
positions, only a minimum staffing number, members can't sign up past that
number. An officer can still add an extra person on purpose.

**Custom seats** _(2026-11-04)_. An officer with **Manage schedules** may seat
anyone in a department-defined seat that nothing grants. A reason is required and
the action is audited; caps, leave, overlap and EVOC rules still apply. A
certification can confer a custom seat, and notifications, reminders and printed
rosters show the department's own seat label.

**Position rules apply to officers too.** If your department has set which
ranks may fill a position, that rule also applies when an officer assigns
somebody. The refusal names the missing qualification. The one exception is
one of your department's own seats that nothing grants at all: an officer who
can manage schedules may seat somebody in it by override, with a reason
_(2026-11-05)_. See
[Seating a member by officer override](#seating-a-member-by-officer-override-2026-11-05).

Officers who manage schedules can still add people to a past or closed shift
to correct records. The position rules still apply, because being cleared for
a seat is a safety question that doesn't go away when the shift ends.

### On the dashboard

Officers who can manage schedules see four staffing tiles on the dashboard's
**My Department** tab when Scheduling is turned on: Future Coverage Gaps, Open
Slots, Pending Changes and Incomplete Closeouts. Each opens a scheduling tab already filtered to the tile's platoon and
days _(2026-12-22)_. Each tile remembers its own time range and filters, for
each person. _(2026-12-23)_ The Special Operations tile and the **Station**
filter were removed, because no shift records either.

**Incomplete Closeouts counts differently** _(2026-12-23)_. It counts every
shift that has ended and is not closed out, however old, and only its platoon
filter narrows it. It opens **Shift Close-Out** in Scheduling Administration,
which lists those shifts for every platoon _(2026-12-27)_.

A label above the list says what it is filtered to, such as **Filtered to
Platoon A, next 14 days**, and **Clear** removes it. The days are counted from
today, today included. On each tab:

- **Schedule** and **Open Shifts** show only the shifts that match. Cancelled
  shifts and outreach events are left off the calendar while it is filtered.
  **Open Shifts** includes a shift that began yesterday and is still running.
- **Requests** shows swaps that give up or ask for a matching shift. Time off is
  kept when it overlaps those days and, with a platoon chosen, when
  the member is rostered on a matching shift in the dates asked for.
- **Shift Reports** shows reports about matching shifts in every list. The
  **Department** totals are not filtered, and **Submit All Drafts** is hidden
  while a filter is on because it submits every draft.

A trainee in a [training seat](#training-shifts-a-training-seat-for-the-driver-or-officer)
does not fill a crew seat on Open Slots or Future Coverage Gaps _(2026-12-11;
before, a shift with an empty crew seat and a trainee read as staffed)_.

_(2026-12-26)_ The **Today's Staffing** and **Workload Balance** tiles were
removed. To see who is on duty today, open the schedule.

---

## My Shifts

The **My Shifts** tab shows only your own shifts. It has three views:
**Upcoming**, **Past** and **Hours**.

For each shift you see:

- the date and time;
- the shift and its apparatus;
- your status: **Assigned** (waiting for you to confirm), **Confirmed** or
  **Declined**; and
- whether you have checked in.

**Confirming a shift.** When you are put on a shift, it shows as **Assigned**.
Select **Confirm** to say you will be there, or **Decline** if you can't.
If more than one shift is waiting, a bar at the top lets you select them all
and use **Confirm All** or **Decline All**.

From here you can also **Swap** a shift or **Request Time Off**. See
[Shift Swap Requests](#shift-swap-requests) and
[Time-Off Requests](#time-off-requests).

![My Shifts tab listing upcoming shifts with status badges](./images/03-04-my-shifts.png)

_Added 2026-11-10._ **Upcoming** is sorted soonest first and sits under pinned
month headers such as **December 2026 · 2 shifts**. The year is in every header,
so a schedule that runs past New Year reads December, then January. The cards
and their Confirm, Decline, Swap and Details actions are unchanged.

**Past view by year and month** _(2026-11-09)_. **Past** opens on your newest
year. Pick another year, or **All time**, from the **Year** dropdown; the three
stat tiles follow it. A bar chart shows hours worked by month (by year under
**All time**); tap a bar to jump to that month, or to open that year. Shifts are
listed under pinned month headers carrying the month's shift count and credited
hours, plus any hours awaiting close-out. Each shift's pill reads **Xh
credited** or **Xh · awaiting close-out** _(2026-11-17; it read "Xh worked")_.
Shifts you declined or that were cancelled no longer appear in Past, because you
did not work them; a seat you declined but then worked still shows, with its
hours.

**Past now shows credited hours, the same figures as Hours** _(2026-11-17)_.
Past used to add up the raw time between check-in and check-out. **Hours**
credits a shift only once an officer closes it out (finalizes it), plus any
approved pre-shift prep, so a year with a shift still awaiting close-out read
higher on Past than on Hours, with nothing to say why. Now:

- The tiles read **Hours credited**, **Credited shifts** and **Avg
  hours/shift**, and match the **Hours** view. Time not yet credited is shown
  beneath, for example "+12 hrs awaiting close-out".
- Each shift card says **Xh credited**, or **Xh · awaiting close-out** in amber
  for a shift an officer has not closed out yet.
- Month headers read, for example, "4 shifts · 36.5 hrs credited · 12 hrs
  awaiting close-out".
- If your credited hours cannot be loaded, a yellow notice says so, the hours
  read "—", and your shifts are still listed.
- **Older shifts are no longer cut off.** Past used to load only your 50 most
  recent attended shifts, so a member with more lost the older ones, and their
  hours, without warning. Every shift is now loaded.

![My Shifts on Past: the Year picker, the Hours credited, Credited shifts and Avg hours/shift tiles with the hours awaiting close-out beneath, the hours-by-month chart, and past shifts under month headers giving each month's shifts and credited hours, one shift's pill reading awaiting close-out in amber](./images/03-145-my-shifts-past-credited.png)

_Added 2026-11-10._ **End-of-shift summary.** The email and the in-app notice
list call types as counts, most frequent first ("3 × EMS, 1 × Fire Alarm"),
instead of one line per call. Every distinct type is listed; the old notice cut
off after five calls and the email after ten.

### Your hours and calls for the year

_Added 2026-11-04._ The same figures appear on a member's profile as **Shift &
Call History** (hours, calls and outside-agency hours by month, year and all
time), for the member themself and for holders of **View shift reports and
analytics** (`scheduling.report`).
It shows on-call (recall) hours and outside-unit calls separately; they are
part of the totals, never added to them.

Select **Hours** to see your own totals. You don't need any special
permission. It shows only your own record.

- **Three cards:** **This month**, **This year** and **All time**. If you
  pick another year, the middle card is titled with that year.
- **Show as table** opens a table of every month of the chosen year:
  **Shifts**, **Hours**, **Calls**, and a **vs. busiest month** bar. (Until
  2026-11-20 the table was always shown; a chart now leads, below.)
- **Hours count once an officer finalizes the shift.** This matches the
  department's own report, so your number and your officer's number agree.
- **Hours on shifts not yet closed out** show on their own line, for example
  _"6 more hours are logged on shifts your officer has not closed out yet."_
  They are never added into your total, so your total never drops without a
  reason.
- **No Calls column** appears if your department does not track calls.
- **Shifts with other departments** are added into each card's total, with
  the split shown under it. See
  [Shifts with Other Departments](#shifts-with-other-departments).

**The Hours view was redesigned on 2026-11-20.** What changed, and why:

- **The three cards now total everything you worked.** The big number on
  **This month**, **This year** and **All time** is your department's credited
  hours **plus** your counted shifts with other departments, and the shift and
  call counts beneath it add both too. A thin bar under the number splits it:
  violet for your own department, blue for the others. When you have outside
  hours, the line under the bar reads, for example, "36 FCVFD" on the left and
  "+24 with other departments" on the right. Before, the card showed only your own department's hours with
  the outside hours as a separate "+N" line, so a member who rides mostly with
  a neighbour saw a misleadingly small number. **Your department's own report
  is unchanged**: the Member Hours report still keeps outside hours in their
  own column, and hours awaiting close-out are still never added in.
- **Previous year / Next year arrows** step through the years you have shifts
  in, beside the year picker.
- **"<year> at a glance"** is a bar chart of the year by month, stacked the
  same two colours. Select a month's bar to open that month in the list below
  and highlight its shifts. Under the chart: **Busiest month**, **Months with
  shifts** ("9 of 12"), **Avg per active month**.
- **The month-by-month table is now behind Show as table** (Hide table to
  close it). It has the same columns as before, plus "(+N outside)" in the
  Hours cell for months with outside shifts.
- **All shifts** replaces the separate **Shifts with other departments** card.
  It is one list, newest first, of every shift you worked: your department's
  (violet edge, labelled with the department's short name) and other
  departments' (blue edge, labelled with that department). Each year is a
  row you open, showing its counts, its hours and any hours awaiting
  close-out. Each shift shows its day, times, hours, unit or template,
  position, calls, and **On call**, **Awaiting close-out**, **Awaiting
  approval** or **Not counted** where they apply. **All**, your department, and
  **Other departments** filter the list. **Log outside shift**, and **Edit**,
  **Delete** and **Preceptor link** on your own outside entries, now live here.
- **The department's short name** is the label beside your own department's
  shifts. An administrator sets it under Settings → Profile → **Short Name**
  (see [Administration](./08-admin-reports.md#general-settings)). If nobody
  has, the full department name is used.

The same layout is used for a member's **Shift & Call History** on their
profile, for the member and for officers with **View shift reports and
analytics** (`scheduling.report`);
an officer sees the list but not **Log outside shift**.

**Hours by position** _(2026-11-23)_. Under the year-at-a-glance chart, a
card breaks your credited shifts down by the seat you held on each one, such
as Driver/Operator or Officer. Each row reads as one line: the seat, its hours,
its number of shifts and, if your department tracks calls, its calls. The
year button (for example **2026**) shows the year you picked above, and
**All time** shows everything.

- Rows are listed most hours first. Shifts where no seat was recorded come
  last, as **No position recorded**.
- Shifts with other departments are one row, **Other departments**, so the
  rows add up to the cards above.
- As on the cards, only shifts an officer has finalized count. Approved
  pre-shift work counts under the seat you held on that shift.
- Imported history counts too: the staffing roster's import records which seat
  each member sat in.

It also appears on a member's **Shift & Call History** on their profile.
Officers with **View shift reports and analytics** (`scheduling.report`) and
access to Reports can see the same figures for every member at once in
**Reports > Hours by Position**, one row per member per seat for a chosen
period (see [Reports](./08-admin-reports.md#available-report-types)).

![My Shifts on its Hours view: This month, this year and all-time cards with the two-colour split bar, the year picker between its Previous year and Next year arrows, the year-at-a-glance chart with its Busiest month, Months with shifts and Avg per active month tiles, and All shifts below](./images/03-104-my-shifts-hours.png)

![The Hours view with October's bar selected on the year-at-a-glance chart, its tooltip giving the month's hours, shifts and calls: the other months dimmed, and October's shift highlighted in All shifts below](./images/03-146-hours-month-selected.png)

### Your shifts on the dashboard

<!-- video: 8bp-not-eligible-vertical.mp4 -->

> **Short:** ["Not Eligible" Before You Tap](https://www.youtube.com/shorts/C3mM-pIb5fE)

<!-- /video -->

The dashboard's **Next 30 Days** list shows your own shifts (marked **Yours**),
open shifts you can sign up for, and upcoming events. A line at the bottom
says how many more lie beyond 30 days. **All Shifts** opens the schedule on
the month view. Select a shift in the list to open its details, with the crew
and the shift's actions _(2027-01-01)_.

Shifts you declined, and shifts that were cancelled, don't appear. The
dashboard doesn't show whether you have confirmed a shift yet. Check **My
Shifts** for that.

![The dashboard's Next 30 Days timeline, listing the member's own shifts alongside open slots and events](./images/03-60-dashboard-my-shifts.png)

---

## Open Shifts

<!-- video: 8ah-claim-shift-vertical.mp4 -->

> **Short:** [Claim a Shift in One Tap](https://www.youtube.com/shorts/fVD12yshFO8)

<!-- /video -->

The **Open Shifts** tab lists shifts that still need people. The top of the
tab says: _"Shifts with open seats. Sign up for one and it goes straight onto
your schedule."_

1. Use **From** to pick a start date. The list shows the next 30 days from
   that date, and outreach signup sheets (volunteer roles for a public
   education or community event) for the next 60 days, because those events
   are booked weeks ahead _(2026-11-21)_.
2. Select **Sign Up** on a shift.
3. Choose the **Position**, then select **Confirm Sign Up**.

**When the rig is out of service** _(2026-12-30)_. A shift on a vehicle that
cannot respond to calls carries a yellow warning, for example _"Engine 1 is Out
of Service since Dec 28: pump leak"_. You see it on Shift Details, on the day's
list, here on **Open Shifts** and in the sign-up window. The month and your
next-shift card show a small warning icon instead. The reason after the colon
shows only to members who can view the Apparatus module.

It is a warning only. You can still sign up, and officers can still assign,
because the shift may run on another rig. Vehicles on the simpler **Apparatus &
Vehicles** list have no status, so they never show it.

**An outreach sheet asks for a role, not a seat** _(2026-11-22)_. Opening an
outreach sheet from the calendar shows "Sign yourself up for this event"
(worded "this outreach event" before 2026-12-12): pick the role you will do (tour guide, educator) and sign up. It
replaces the per-seat **Sign myself up** the panel used to offer, which the
server refused because it named no role. The same control is on the event's
own page. See the events guide,
[Signing up to volunteer at an outreach event](./04-events-meetings.md#signing-up-to-volunteer-at-an-outreach-event-2026-11-22).
The role list puts the roles the event cannot run without first, and shows an
optional role as, for example, **Greeter (1 open, optional)** _(2026-11-23)_.

**An outreach sheet's waiting list, time and assigning** _(2026-12-12)_. A
full role on a sheet has a waiting list, joined from the event's page, not
from here: an open seat held for the line is not offered for signup on the
schedule. The sheet's date and times follow its event, so **Edit Event** on
the sheet refuses a new date or time with "This signup sheet follows its
event. Change the date and time on the event and the sheet moves with it."
_(2026-12-17)_ When the event has a **Volunteer Setup** time, the sheet starts
that much before the event, which is when its volunteers are due. Their hours
still credit from the event's start, as described under "Time on an outreach
sheet" below.
The **Community Outreach Manager** can assign and remove members on a sheet,
but not on a duty shift. See
[Signing up to volunteer at an outreach event](./04-events-meetings.md#signing-up-to-volunteer-at-an-outreach-event-2026-11-22).

**An outreach sheet is named by its event, not as a shift** _(2026-11-24)_. A
station tour or school visit is staffed from the schedule but is not duty
coverage. Everywhere in Scheduling (the Open Shifts card, the board's day
panel and phone day sheet, **Your next shift** (**Your next event** since
2026-12-05), **My Shifts** (upcoming and
past), the give-up dialog, the shift report picker and the printed roster),
the sheet is headed by the event it staffs, for example **Station Tour for
Lincoln Elementary**, with a **Community outreach** tag, instead of a crew
name such as "Day Duty Crew". A **Recruitment** event's sheet _(2026-12-12)_
is handled the same way and carries the same tag; its note opens
"Recruitment: _event title_" rather than "Community outreach: …", and its
hours go to whatever category the department maps Recruitment events to. A request not yet on the calendar reads
"_type_ for _requester_". Each seat is named by its role (**Tour Guide**,
**Educator**) rather than "Volunteer", and an open one reads **Open role**.
On the board, an open seat claims the role it names; when more than one role
is still open the panel says "Choose a role above to sign up." (with the
on-leave note above it on a day you are on leave) instead of one
**Take a seat on this event** button (before, that button sent no role and
was refused with "Choose what you would like to do").

**An outreach sheet's buttons and messages say "event"** _(2026-12-05)_. On a
community outreach sheet, wording that used to say "shift" now says "event",
and the person running it is the **Event lead** rather than the **Shift
Officer**. A duty shift's wording is unchanged. For example, on a sheet:

- The details window offers **Edit Event** (since 2026-12-07; it read **Edit
  Shift** before), **Cancel event**, **Close out event**, **Reopen
  event** and **Delete Event**, and its confirmations read "Cancel this
  event?" (**Keep Event** / **Cancel Event**) and "Delete this event?". The
  edit form's fields are **Event Date**, **Event notes** and **Event lead**
  (with **No event lead** to leave it empty).
- A member on the sheet sees "You are assigned to this event", and
  **Withdraw** asks "Withdraw from this event?" (**Stay on event** to back
  out). When signup has closed it reads "Signup is closed for this event".
- On the calendar, the day panel reads **Your next event**, **Give up event**
  and **Event details**; the seat list offers **Give up this event**, **Take
  a seat on this event** or **Join this event**; the phone day sheet lists
  the others under **Volunteering with you** instead of **Riding with you**;
  and the give-up dialog is titled **Give up this event**.
- On **Open Shifts**, the signup dialog is titled **Sign Up for Event**.
- The check-in and signup messages say "event" too, for example "This event
  has not started yet. Check-in opens 2 hours before the event starts." or
  "Late signup for this event has closed. Ask a duty officer to add you."

**What is sent about a sheet says "event" too** _(2026-12-07)_. The bell
entries and emails name the event and its date ("Station Tour for Lincoln
Elementary on Dec 5") instead of "the Dec 5 shift": the signup confirmation,
the check-out reminder, swap and offer notices, the coverage, assignment and
attendance-validation notices officers get, and the end summary. A volunteer
the event's own reminder or cancellation notice has reached is not sent the
sheet's as well; a sheet cancelled from here, with its event still standing,
tells every volunteer **Volunteer Seat Cancelled**. See
[What you are sent says "event"](./04-events-meetings.md#signing-up-to-volunteer-at-an-outreach-event-2026-11-22).

The four editable shift email templates under **Communications → Email
Templates** (assignment, coverage needed, reminder, attendance validation)
take this wording from new variables: `{{shift_noun}}`,
`{{shift_noun_title}}`, `{{shift_officer_label}}`, `{{arrival_place}}`,
`{{event_html}}` and `{{event_text}}`. On a duty shift they print the old
words. A copy your department never edited was updated on upgrade. **A copy
you edited still says "shift" on a sheet** until you add the variables or
reset the template.

Still reading "shift" on a sheet, and recorded in `docs/KNOWN_LIMITATIONS.md`:
the reminder email's **Shift briefing** label, the **Shift notices** email
setting, the line in a preliminary summary about the shift officer
finalizing, a day's count in the calendar header ("2 shifts"), and the
**Open Shifts** tab name. _(Before 2026-12-07 the reminder, check-out and
cancellation emails and notifications said "shift" too.)_

![The station tour names its event lead and offers Cancel event and Close out event](./images/03-165-outreach-sheet-event-wording.png)

**Time on an outreach sheet is outreach hours, not shift hours**
_(2026-11-24)_. Checking in and out on the sheet credits the event it staffs,
and the hours go to the Admin Hours category the event's type is mapped to
(by default only **Public Education** maps to Community Outreach; an event type
with no mapping credits nothing). The sheet's time is left out of every
shift-hours figure (**Department hours this month**, **My Shifts → Hours**, the Member
Hours report, the Shift Compliance report) and out of the shifts that count
toward a shift requirement. This applies to sheets worked before the change
too, so a member's shift hours can drop on upgrade; their outreach hours
appear in Admin Hours once the event is ended, or once an officer has
[credited past outreach sheets](#crediting-past-outreach-sheets). Hours
credit from the event's start (the actual start if one is recorded), as any
event check-in does, so set
an early arrival right with **Edit Times** on the event.

You see **Signed up for shift**, and the shift appears on **My Shifts**,
where you can confirm it.

**There is no officer approval step.** Your signup goes on the roster exactly
as if an officer had assigned you, and it is saved as **confirmed** straight away
(_2026-10-18_), as the tab promises. An officer's assignment, or a standing
claim, still waits for the member to confirm. You leave a shift you signed up for the
same way as one you were assigned to.

If you sign up for a driver's seat without the driver training the apparatus
needs, or the shift puts you over your hours, you may see a warning after you
sign up.

**Signing up again after you declined.** If you declined a shift, or lost the
seat because it was cancelled or because of approved time off, you can sign up
for it again. _(2026-11-27)_ You can also take a seat on it through a swap:
picking up an open swap, accepting an offer, or an officer approving a swap
for a shift you once declined used to fail with "An unexpected error
occurred".

**Shifts while you are on leave** _(2026-12-27; from 2026-12-02 until then you
could sign yourself up)_. You can't take a shift inside your leave dates. You
can sign up for shifts before the leave starts and after it ends. On the board,
a shift on a day you are on leave has no signup button and says _"You are on a
leave of absence on this day. You can sign up for shifts before or after your
leave."_ The **Open Shifts** tab, and the open shifts on the dashboard, leave
out the days you are on leave, and you aren't sent the **Open shift you can
pick up** notice for open swaps on those days. (An officer who can manage
schedules still sees every open shift in both.) An officer can't assign you
during your leave, a standing claim won't seat you, and you can't take a seat by
picking up an open swap or accepting a trade offer (the offer says _"You are
on a leave of absence on this day. You can still decline so they know."_).

**Your department can allow it.** An officer can let members on leave sign
themselves up, under **Members Admin → Settings → Clearance to Staff** (see
[01: Membership](./01-membership.md#what-each-reason-stops-2026-12-27)). The
board then keeps the signup button on those days, with a note that you are on
leave. The lists above still leave the days out, and an officer still can't
assign you.

A **community outreach** sheet is an event, so leave doesn't stop you joining
one unless your department has chosen to stop events during a leave. It keeps its button, with the note _"You are on a leave of absence on this
day. You can still sign up."_

When a leave is approved or recorded, you are taken off the shifts it covers
that have not started, their seats open again, and you are **emailed the
dates**. That email always goes out, whatever your email settings. When a leave
is extended or its dates are changed, you are taken off shifts only on the days
newly added. Seats you already held during the leave stay yours, and the crew
board marks them with an amber **On leave** badge.

![The crew board shows an amber On leave badge beside a member who is on leave that day](./images/03-160-crew-on-leave-badge.png)

_(2026-10-18)_ A shift that has already ended no longer appears on the board, for
anyone, including scheduling officers (before, a shift dated today stayed listed
after its end time, with a live **Sign Up** button for an officer).

![Open Shifts tab showing shifts with vacant positions](./images/03-05-open-shifts.png)

![The Open Shifts tab as an ordinary member sees it, each card carrying its own Sign Up button](./images/03-59-open-shifts-signup.png)

> **Tip.** Open shifts are a good way to pick up extra hours toward
> shift-based training requirements.

### What the board lists, and what it leaves out

**A shift appears on your list only when one of its free seats is a position
you are cleared for.** Shifts you are already on are left out too. For
example, a shift that still needs a driver, where every firefighter seat is
taken, does not appear for a firefighter. Signing up would be refused.

- **The position list offers only seats you can actually get.**
- **Two different messages** tell you why you can't sign up:

| Message                                                                                                                                      | What to do                                           |
| -------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| _"Every seat you are cleared for on this shift has been filled. Other positions may still be open, but not ones you are qualified to ride."_ | Come back later. A seat may free up                  |
| _"You are not eligible to sign up for this shift. Ask a scheduling admin if you think that is wrong."_                                       | Talk to an officer about your qualifications or rank |

**Officers who can manage schedules see every short-staffed shift instead.**
This tab is also where they look for staffing gaps. So if an officer and a
member compare lists and see different shifts, that is why.

![Open Shifts as an ordinary member (a firefighter): only the shifts with a seat her rank can fill](./images/03-100-open-shifts-member.png)

![The same Open Shifts tab as the scheduling administrator: every short-staffed shift in the department, including the officer and driver seats the firefighter's list leaves out](./images/03-105-open-shifts-admin.png)

> **What if signup has closed?** You see why, for example _"Signup for this
> shift has closed."_, followed by _"Ask a duty officer to add you."_

---

## Shifts with Other Departments

<!-- video: 8bn-outside-shift-vertical.mp4 -->

> **Short:** [Rode With Another Department? Log It](https://www.youtube.com/shorts/2k-Vg5zg1cI)

<!-- /video -->

If you ride a neighbouring department's apparatus, you can log that time so
it counts toward your hours.

**Where:** **My Shifts → Hours**, in the **All shifts** list. Select **Log
outside shift**. (Until 2026-11-20 this was a separate **Shifts with other
departments** card; your outside entries are now listed among your own
department's shifts, with a blue edge and the other department's name, and
**Other departments** shows them alone.)

1. Enter the **Start** and **End**. **+12 hours** and **+24 hours** set the
   end from the start, for standard shifts. If you move the start, the end
   moves with it. The form shows what the entry **Counts as** in hours.
2. Choose the **Department**, then the **Apparatus**. Both come from a list
   your scheduling officers keep. If yours is missing, the form says: _"Don't
   see it? Ask a scheduling officer to add it under Scheduling → Settings →
   Outside Apparatus."_
3. If you like, add a **Position** (for example, Driver) and **Notes**. Then
   select **Log shift**.

**The rules:**

- A shift can't start in the future.
- It must end after it starts.
- One entry covers at most 48 hours. The form says to _"log a longer stretch
  as the shifts it was"_.
- A night shift counts on the day it **began**, by your department's
  calendar.

**It counts as soon as you save it**, unless your department requires
approval. You can edit or delete your own entry. If an officer decides an
entry should not count, they reject it with a reason. It then reads **Not
counted**, with the reason below it, and you can no longer change it. An
officer can restore it.

**If your department requires approval** _(2026-11-05)_, a new entry is
marked **Awaiting approval**, with the line _"Not in your totals yet: it
counts once a scheduling officer approves it."_ The confirmation reads
"Shift logged; it counts once an officer approves it". Until it is approved it
counts toward nothing: not your hours, not compliance, not a shift
evaluation. You can still edit or delete it while it waits. You are not told
when it is approved; it stops being marked.

- **Editing a counted entry can send it back.** Changing its date, times,
  hours or unit puts it back to **Awaiting approval** ("Shift updated; it
  counts once an officer approves it"), because the approval was for the
  hours you first logged. Changing only the position or notes leaves it
  counted. This holds even when an officer approves the entry at the very
  moment you save your edit _(2026-12-01)_: your edit waits for the approval,
  sees it, and sends the entry back for review. Before, the new hours could
  land on the approved entry without a second look.
- **Entries logged before your department switched approval on keep
  counting.**

**Saving again after a poor connection is safe** _(2026-12-22)_. If **Log
shift** fails or seems to hang, select it again without changing anything: the
shift is logged once. Changing the entry first makes it a new shift, so if the
first one did go through, delete the extra from **All shifts**. Two real shifts
on one unit on one day still log separately.

**Shift evaluations** _(2026-11-02)_. If your department evaluates shifts on
that agency's units and you are in a training program with an evaluation form,
the shift carries a badge: **Evaluation needed**, **Evaluation started** or
**Evaluated**. The agency's preceptor fills out the paper form, and a training
officer enters it. Nothing about logging the shift changes, and nothing waits
on the evaluation.

**Preceptor link** _(2026-11-13)_. While a shift reads **Evaluation needed**
or **Evaluation started**, it has a **Preceptor link** button. It opens a
dialog with a QR code and the **Link**, which you can **Copy**, or type the
**Preceptor's email (optional)** and select **Make and email link**. The
preceptor opens it without an account, enters their name, fills out the form
and submits it once. The link works for the number of days your department
sets after the shift ends (7 by default) and says until when. **Make a new
link** stops the old one; **Turn off link** stops it outright. A training
officer can make the same link. A shift still **Awaiting approval** can be
evaluated too, but the credit waits for the approval. See
[Training > Shifts on an outside agency's unit](./02-training.md#shifts-on-an-outside-agencys-unit-2026-11-02).

> **A submitted shift evaluation can still be changed.** A training officer, or
> that shift's officer, can save over it. _(2026-12-22)_ Each change is kept
> with its author, its time and the answers it replaced, and everyone who may
> open the evaluation, the member included, sees that list. Changes made before
> that date were not recorded.

> **What if an old entry has only a date and hours?** Some entries were logged
> that way. They open with _"This shift was logged as a date and hours,
> without its start and end times."_ Select **Enter start and end times
> instead** to add the times.

**Where it shows up.**

- On your **Hours** view _(changed 2026-11-20)_, outside hours are **added
  into** the big number on each card, with the split shown under it ("36
  FCVFD" and "+24 with other departments"), and the shifts are in **All shifts**.
- On the Member Hours report they stay **beside** your department's figures,
  in an **Outside Hours** column.

The Shift Compliance report **does** add them into each member's shift and
hour totals.

![All shifts on a member's Hours view: the All, department and Other departments filter, Log outside shift, and the year opened to a department shift labelled with the department's name beside outside shifts on a blue edge, one of them Not counted with the officer's reason](./images/03-108-member-outside-shifts.png)

![The Log a shift with another department dialog: Start filled in, End set by the +12 hours button, Counts as 12 hours, and Township Fire Company and Engine 21 chosen](./images/03-109-log-outside-shift-dialog.png)

### For scheduling officers: the list and the review

You need to be able to manage schedules for both of these.

- **The list.** Go to **Scheduling Administration → Settings → Outside Apparatus**.
  Select **Add a department**, then add its units. Members can pick only an
  active unit of an active department. Turn an entry off to hide it from
  members. An entry that shifts have been logged on can't be deleted: _"Shifts
  have been logged on it, so it stays on record. Turn it off to hide it from
  members instead."_ Each logged shift keeps the names it was logged under, so
  renaming an entry never changes past records.
- **One department listed twice** _(2026-11-16)_. If the same department is on
  the list under two names (say _Arlington County_ and _Arlington County Fire
  Department_), select the merge button beside the one to remove, choose the
  department to keep under **Merge into**, and read **What happens** before
  selecting **Merge departments**. Its units move to the kept department, and a
  unit both list becomes one. Every shift logged with the removed department
  then shows the kept name, on members' hours and in reports. The old name is
  not kept on those shifts, so a merge cannot be undone from the screen; the
  audit log records both names.
- **Evaluations on an agency's units** _(2026-11-02)_. Under each department in
  the list, tick **Evaluate shifts on _agency_'s units** if its preceptors
  evaluate your trainees. It is off to start with. With it on, a member in a
  training program with a shift evaluation form needs one for each shift they
  log there, and a training officer enters the preceptor's paper form. See
  [Training > Shifts on an outside agency's unit](./02-training.md#shifts-on-an-outside-agencys-unit-2026-11-02).
- **The review.** **Scheduling Reports → Member Hours** has two sections under
  the table. **Outside apparatus staffed** shows shifts, hours and members per
  unit for the period. **Shifts with other departments** lists every entry,
  with a **Show** filter (All / Awaiting approval / Counted / Not counted) and
  **Reject** (with a reason) or **Restore**. Officers who can only view
  reports see the list but can't approve, reject or restore.
  An entry that needs a shift evaluation carries the same badge as on the
  member's list _(2026-11-02)_.
- **Approving** _(2026-11-05)_. To make members' outside shifts wait for an
  officer before they count, switch on **Require approval for
  outside-department shifts** under **Scheduling Settings → General → Shift
  close-out rules**. It is off unless you turn it on. With it on:
  - each new entry is **Awaiting approval** and counts toward nothing until
    an officer selects **Approve** on it ("Shift approved; it counts now").
    _(2026-12-22)_ An officer cannot approve or restore their own outside
    shift; another officer has to;
    **Reject** works on a waiting entry too;
  - every officer who can manage schedules gets a bell entry and an email,
    _"An outside shift is waiting for approval"_, naming the member, the hours,
    the unit and the date, with a link to the report. The member who logged it
    is not told, even if they are an officer. The email is the **Scheduling
    officer duties** kind, which an officer can switch off unless your
    department has made it required; the bell entry still comes;
  - the **Awaiting approval** filter lists every waiting entry, whatever date
    range the report is set to. With none waiting it says "Nothing is waiting
    for approval.";
  - **Restore** on a rejected entry makes it count straight away, without a
    second approval.

  Switching the setting on leaves entries already logged counting. Switching
  it off does **not** approve the ones waiting: an officer still has to
  decide each of them. Shifts an officer imports from a shift history file
  count as before.

![Scheduling Settings on Outside Apparatus: the Add a department field above Lakeside Volunteer Rescue with Ambulance 58, and Township Fire Company with Engine 21 on and Tanker 23 switched off and marked hidden from members; each department has its on/off switch, edit, merge and delete buttons and an Evaluate shifts box](./images/03-110-outside-apparatus-settings.png)

![Member Hours scrolled to Outside apparatus staffed, one row per outside unit with its shifts, hours and members, and below it Shifts with other departments with a Reject button on each counted row](./images/03-111-member-hours-outside-tables.png)

![Shifts with other departments with Show set to Awaiting approval: two waiting entries, each with Approve and Reject](./images/03-167-outside-shifts-awaiting-approval.png)

![The Log a shift with another department dialog at phone width, filled in: Start, an End set with +12 hours, Counts as 12 hours, Township Fire Company, Engine 21 and Position Driver](./images/03-112-member-outside-dialog-driver.png)

![A member's Hours view with outside hours: each card's figure includes them, split under the bar into the department's own hours and +24 with other departments, above the year chart and All shifts with one Not counted entry](./images/03-113-member-hours-with-outside.png)

---

## Shift Assignments

**Who can do this:** officers whose position includes **Assign members to
shifts**, and the shift officer named on that shift. **Manage schedules** alone
does not let you assign anyone, and the buttons below are not shown to you.

1. On the calendar, open the shift's **Shift details**.
2. On an open seat in the crew board, select **Assign someone** (on a narrow
   screen it just says **Assign**). On a shift with no named seats, the
   button is beside **Crew Roster**.
3. The form asks for the **Position** first. It starts on the seat you
   selected. Open seats are marked "(open)".
4. Find the member. Type in **Search members...** to narrow a long list.
5. Select **Assign**.

On a shift with more than one open seat, **Fill All Open** lets you fill them
in one go.

The member is notified and can confirm or decline.

**If you take a member off a shift, they are told** _(2026-12-23)_. The notice
says they are "no longer expected". It is not sent for a shift that is already
over, or when **Shift Assignment Alerts** are off. If you delete a shift that
has not started, its crew gets a cancellation notice in the bell and by email,
the same as when you cancel it.

![The Assign someone form on a shift, with its position and member pickers](./images/03-58-assign-member-form.png)

![Assignment form in the shift panel with member and position selectors](./images/03-05-assignment-form.png)

**Who appears in the member list.** The list leaves out members who can't work
the shift at all, for example because they are on leave or already on a
shift at the same time. It does not filter by qualification. If the member
isn't cleared for that position under your department's rules, the
assignment is refused and the message names what is missing. For a
department's own seat that nothing grants, see
[Seating a member by officer override](#seating-a-member-by-officer-override-2026-11-05).

**Members who have asked for leave** _(2026-11-21)_. A member with a leave
request that is not decided yet, covering the shift's date, stays in the list
with **— leave requested** after their name. Choose them and a note says:
_"Leave requested: this member has asked for leave covering this date, and it
is not decided yet. You can still assign them; if the leave is approved, the
assignment is dropped."_ The request may still be denied, so you are not
stopped. You are told now so the seat does not empty without warning later. See
[Membership > Leave of Absence](./01-membership.md#leave-of-absence).

![The selected member is marked leave requested, and the form explains what happens if leave is approved](./images/03-157-assign-leave-requested.png)

**Drivers and EVOC.** An apparatus can require a level of Emergency Vehicle
Operations Course ([EVOC](./GLOSSARY.md)) training for its driver. If you put
someone in the driver's seat without it:

| Your department's setting                           | What happens                                                                                                                                              |
| --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Enforce EVOC for drivers** on (the usual setting) | The assignment is refused. A window explains what is missing, names who can approve an exception, and lets you request one for that member, unit and date |
| A chief has approved an exception                   | The assignment goes through, with a warning showing the exception's end date and any restrictions                                                         |
| **Enforce EVOC for drivers** off                    | The assignment goes through, with a warning afterwards                                                                                                    |

You may also see a warning if the assignment puts the member over their hours.
Warnings don't stop the assignment.

> **What if the member is on leave or off?** The assignment is refused. If you
> can assign members to every shift, the message for a leave gives its dates
> _(2026-12-27)_: _"Member is on a leave of
> absence from Nov 06, 2026 to Nov 09, 2026, so they cannot be assigned to this
> shift. They can be assigned before or after it."_ The officer of a
> single shift, and someone who only fills outreach sheets, read _"Member is on
> leave of absence for this date"_ instead. For time off everyone reads
> _"Member has approved time off for this date"_. See "Shifts while you are on
> leave" under [Open Shifts](#open-shifts), and
> [Membership > Leave of Absence](./01-membership.md#leave-of-absence).

**Changing a member's position.** You can change a member's position (for
example, Officer, Driver or Firefighter) right on their row in the crew
board.

**Editing a shift.** Officers who can manage schedules can select **Edit** at
the top of Shift Details. You can change the date, start and end times,
apparatus, minimum staffing, colour, notes, shift officer and positions. Edit
is offered only on a shift that is today or later and is not finalized or
cancelled.

_(2026-12-16)_ A negative minimum staffing is refused. Before, it was saved.

---

## Printing Station Documents

<!-- video: 8al-watch-desk-printer-vertical.mp4 -->

> **Short:** [Print the Roster at the Watch Desk](https://www.youtube.com/shorts/vv5u9e0KNVI)

<!-- /video -->

Two things crews read on paper can be printed on a **receipt printer** at the
watch desk: the **shift roster** and an **apparatus check sheet**. Both use a
receipt printer added under **Organization Settings → Label Printers**. See
[Direct printing to a network label printer](./05-inventory.md#direct-printing-to-a-network-label-printer)
for how to add one.

**The print buttons appear only once a receipt printer is added.** A
department with only a label printer doesn't see them at all.

### Shift roster

**Who can do this:** anyone whose position includes **View schedules** or
**Manage schedules**.

Open a shift and select **Print roster**. The sheet shows:

- the date, hours, apparatus and platoon;
- the shift officer;
- the crew, **officers first**, then the driver. A roster is read at shift
  change to find out who is in charge, so that name is at the top;
- the crew count against minimum staffing, so a short crew is easy to spot;
- any shift notes; and
- the pass-down notes from the outgoing crew, **but only for people allowed to
  read them**: officers who can manage schedules, the shift officer, and
  members on the shift. Everyone else gets the roster without that section.

**Who is left off.** Anyone who declined, was cancelled or was marked a
no-show is **not** printed. The oncoming crew should not look for someone who
isn't coming.

**Who is marked.** A seat nobody has confirmed is printed and marked
**(unconfirmed)**. That is the difference between a crew of four and a crew of
three. Training seats are marked too.

Times print in your department's time zone. On a narrow roll, a long seat name
is shortened. A name like "Driver/Operator" keeps only the part before the
slash.

### Apparatus check sheet

**Who can do this:** anyone who can open the checklist template on screen.
That means positions with any of **View equipment check templates and
results**, **Submit equipment checks on shifts** or **Create and edit
equipment check templates**. A member who can only submit checks gets the
checklists for the positions they check, just as on screen.

On **Equipment Check Templates**, select the printer icon on a template. The
sheet is the checklist to carry round the truck:

- one section per compartment, in the template's order;
- a container inside a compartment (a bag inside a cabinet) stays **under the
  same heading, indented**. It is a place inside the compartment already open,
  not a new trip round the truck;
- a tick box for every item, a `*` on required ones, and a short note of what
  "correct" looks like, such as `qty 6` or `min 4500psi`. A header row prints
  in bold and a line of instructions prints as text, neither with a tick box
  _(2026-12-05)_. An expiry item prints the date on record, such as
  `exp 08 Oct 2026`, so the checker compares it with the date on the item, or
  `exp ________` when no date is recorded, to write one in; and
- a line at the bottom to sign and date, because an unsigned sheet proves
  nothing.

### Before it prints

Both buttons show a **preview** first. It is laid out exactly as the printer
receives it. The preview is 48 characters wide, which fits an 80 mm roll. A
58 mm roll fits 32 characters, so lines wrap differently on narrow paper.
Select **Print** to send it.

After printing, The Logbook asks the printer how it is. You see **Sent to**
_printer name_. If the printer has a problem, such as **Out of paper**, a
second message names the problem. Check the printer before you assume the
sheet came out.

---

## Shift Notifications

Shift notifications in your **Notifications** inbox open and close like cards.

- **Pinned notifications come first.**
- **A closed card** shows only the subject, one line of the message, the time,
  and a pin marker if it is pinned. Open a card to act on it.
- **An open card** ends with a button for where the notification leads, then
  **Pin** (or **Unpin**).
- **A notification is marked read** when you close it after opening it, or
  when you select one of its buttons. Opening it alone does not mark it read,
  so a quick look doesn't lose it.
- **A notification with no link** has no buttons.

| Notification          | Buttons on the open card                                                                                              |
| --------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Shift assignment      | **View Shift**, which opens the schedule with that shift's Shift Details showing                                      |
| Shift reminder        | **View Shift**. During the start-of-shift checklist window, also **Start Checklist** (only while Inventory is on)     |
| After-shift follow-up | **View Shift**, **Start Checklist** if the checklist window is open (only while Inventory is on), and **File Report** |
| Swap request          | **Review Swap**                                                                                                       |

A button that leads to Training, Shift Scheduling or My Equipment is hidden
while that module is switched off.

A shift reminder carries the shift's full briefing: your crew by position, the
apparatus, and the start-of-shift checklists assigned to it, or a line saying
_"No equipment checklists are assigned for this shift."_

The reminder goes to everyone on the shift except members who declined, were
cancelled or were marked a no-show _(2026-12-22)_. The crew list in it leaves
the same members out. A member whose assignment is still pending is reminded,
but only assigned or confirmed members can submit the shift's checks.

![The notification inbox with a shift reminder expanded: the crew by position, the apparatus checklists, and a View Shift button, between collapsed cards showing only a summary line](./images/03-97-shift-reminder-expanded.png)

> **What if a shift link doesn't open the shift?** The schedule says _"That
> shift could not be opened. The full schedule is shown below instead."_
> Select **Retry** to try again, or **Dismiss** to close the notice.

### When a rig goes out of service _(2026-12-30)_

**Who gets this:** everyone who can manage schedules.

When a rig's status changes to one that cannot respond to calls, The Logbook
looks for shifts on it that start in the next 14 days. If there are any, you get
one email and one notice in the app, listing up to 20 of them. Decide whether to
move those shifts to another rig or cancel them. Nothing is changed for you.

- A shift put on the rig **later** shows the on-screen warning but sends no
  email.
- One rig sends at most one of these in 30 minutes. If it goes back in service
  and out again inside that time, no second notice is sent.
- No text message is sent. The email follows your scheduling email preference,
  unless your department requires it.

## Attendance Tracking

The Logbook records who was on each shift and for how long. Members check
themselves in and out. Nobody can check in or out for someone else.

**To check in and out from the shift:**

1. Open the shift from the calendar.
2. Under your own assignment, select **Check In**.
3. The button changes to **Check Out**, with "Checked in at" and your arrival
   time beside it.
4. At the end of the shift, select **Check Out**. The panel then shows the
   hours recorded.

The Logbook works out the time between the two for you.

**To check in from the apparatus QR code:** scan the code on the apparatus.
It opens **Shift Check-In** for the shift that apparatus is running, with the
same **Check In** and **Check Out** buttons.

### Where attendance shows up

You cannot edit attendance in any of these places. They only show it.

| Where                                          | What it shows                                                                                                                                           |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The **crew board**, on each member's row       | A badge: **In** and the arrival time while they are on shift, then **12h worked** (for example) once they are out. Point at the badge to see both times |
| The **Readiness** line at the top of the panel | For example, **1 of 1 crew checked in**. It appears once the shift has started, or as soon as someone checks in                                         |
| The close-out checklist                        | For example, **1 of 1 checked in, 1 checked out**, plus a warning if anyone never checked in (pictured under [Shift Finalization](#shift-finalization)) |

### Checking out early

A check-out cannot be undone. You cannot check back in to the same shift.

So on the **Shift Check-In** page, if you select **Check Out** before the
shift's scheduled end, The Logbook asks first:

- Title: **"Check out early?"**
- Message: "Your shift runs until _time_. Checking out now records your hours
  up to now, and you cannot check back in to this shift."
- Buttons: **Stay checked in** and **Check out now**.

At or after the scheduled end, it checks you out without asking.

_(2026-12-23)_ **Check Out** under your assignment on the shift panel asks the
same question. Before, one tap there ended your shift. If you check out by
mistake, ask an officer to fix your hours.

![Shift Check-In on a phone during a shift: the Check out early? dialog saying when the shift runs until, with Stay checked in and Check out now](./images/03-114-check-out-early.png)

> **What if I forget to check out?** You get a reminder when the shift ends.
> Thirty minutes later, anyone still checked in is checked out
> automatically at the shift's end time. The close-out checklist warns the
> officer about this.
>
> _(2026-12-22)_ If you check out yourself more than an hour after the shift
> ended, your time counts to one hour after the end and no later, and the
> screen says so. Before, every hour until you checked out was recorded: five
> days late on a 12-hour shift read 120 hours. An officer can correct the
> record if you really did stay longer.

> **What if I never checked in?** The officer closing out the shift sees
> **Add hours for members who didn't check in**. They enter a number of hours
> for you (up to 48), not exact times.

> **What if Check In is greyed out?** Check-in only opens around the shift's
> times. The reason shows under the button. If the shift ended too long ago,
> ask an officer to record your attendance.

### Post-Shift Validation

After a shift ends, its shift officer gets a notification asking them to check
the attendance and times. This makes sure the records are right before they
are used for compliance reports.

- It goes only to a shift that has a named shift officer.
- It is not sent for a cancelled shift, or one already closed out.
- By default it is sent within 2 hours of the shift ending.
- When reports are still owed, it says how many, for example "2 shift
  completion reports still needed." _(2026-12-16)_ That is one report for
  each member in a training seat who is assigned or confirmed, counting a
  report anyone has filed for them, the same rule close-out uses. Before, it
  counted every crew member the officer had not personally written up, so an
  officer with no trainee aboard was told four reports were still needed.
- It names any end-of-shift checklists still outstanding. _(2026-12-16)_ A
  check saved as a draft but not submitted counts as outstanding, as it does
  at close-out and in the crew's own end-of-shift reminder. Before, a draft
  dropped the checklist from the officer's notice.
- Administrators can turn it off, or change the window, under **Administration
  → Scheduling Administration → Shift Report Options** (**Enable post-shift
  validation** and **Validation window (hours after shift end)**).
- The email copy is part of the **Scheduling officer duties** kind of email.
  An officer can switch that email off and still get the in-app notice, unless
  the department has made it required.

---

## Call Logging

During a shift, officers can log each call the crew ran. The **Calls** section
is on the shift detail panel.

**Who can log calls:** officers who can manage schedules, and the shift's own
shift officer.

1. Open the shift from the calendar.
2. Scroll to the **Calls** section. A number beside the heading shows how many
   calls are logged.
3. Select **Log Call** to open the form.
4. Fill in the call:
   - **Incident Type** _(required)_. Pick it from your department's call
     types. These are set under
     [Name your own call types](#name-your-own-call-types).
   - **Incident #** _(optional)_. Your dispatch or run number.
   - **Dispatched** and **Cleared** _(optional)_. Enter them in your local
     time.
   - **Cancelled en route** and **Medical refusal**. Tick either if it
     applies.
   - **Notes** _(optional)_.
5. Select **Save Call**.

The call appears as a card. It shows the type and number, any badges (amber
**Cancelled en route**, blue **Refusal**), the dispatched and cleared times,
and the notes. Use the pencil to edit a call and the bin to remove it.

A call logged before the picker existed keeps its own wording when you edit
it.

Calls logged on a shift count toward **call-based training requirements** for
the members on it.

> **Important.** Once a shift is **finalized**, the Calls section is
> read-only. **Log Call**, edit and remove all disappear. Log calls before you
> finalize the shift.

![Calls and runs logged against a shift](./images/03-08-calls-runs-section.png)

![Inline log call form with incident type and times](./images/03-09-log-call-form.png)

> **This is the department default.** You can only log calls while **How calls
> are recorded** is set to **Log individual calls**. On either other setting
> there is no **Log Call** button. Calls already logged are kept. They still
> show, with a note, and can still be removed, but not added to or edited. A
> shift with no calls on record shows no Calls section at all. See
> [Counting Calls Without an RMS](#counting-calls-without-an-rms) below.

### Counting Calls Without an RMS

Many departments have no records management system (RMS) for incident
reports. They still need to answer _"how many calls did we run last year, and
what did each apparatus go on?"_ That number is needed for grant applications,
Insurance Services Office ([ISO](./GLOSSARY.md#abbreviations)) ratings,
apparatus replacement, and budget hearings.

**Record a call count at close-out** is for that department. The officer
enters a number when closing out the shift. Nothing else is collected.

#### Turning it on

Go to **Administration → Scheduling Administration → General → Shift close-out rules →
How calls are recorded**. Then choose **Record a call count at close-out**.

There are three choices:

| Choice                               | What officers get                                                                                  |
| ------------------------------------ | -------------------------------------------------------------------------------------------------- |
| **Log individual calls** _(default)_ | The Calls section on the shift panel. Each call has a type, incident number, times and notes       |
| **Record a call count at close-out** | The three-step close-out wizard asks for a number, with an optional breakdown by type. No call log |
| **Don't track calls**                | No call log and no close-out question. For a department that records calls in an RMS, or runs none |

Switching never deletes anything. Calls already recorded stay visible and can
still be removed. Your call types are kept, even through **Don't track
calls**.

![Scheduling Settings, General section: the 'How calls are recorded' choices, with 'Record a call count at close-out' selected](./images/03-74-settings-call-count-toggle.png)

The change applies at once in **your own** browser. **Tell your officers
before you switch.** It changes what they see at close-out: the usual
checklist is replaced by a three-step wizard.

> **Important: anyone already signed in must reload the page.** The Logbook
> loads these settings once, when the page opens. An officer who had it open
> when you switched still sees the old checklist. The old checklist never asks
> for a call count. A shift closed out from that old page is finalized with
> **no calls recorded**, and nothing warns you. Switch at a shift change, or
> tell everyone on duty to refresh.

If your department never touches this setting, it keeps logging individual
calls as before.

#### What is recorded, and what is not

Recorded: the **date**, an optional **call type** from your own list, and
**which units responded**.

Not recorded, and there is nowhere to record it:

- no address or cross streets;
- no patient, caller or complainant names;
- no narrative;
- no dispatch, on-scene or clear times; and
- no dispatch incident number that anyone can read on screen.

This is on purpose. Those are the details that turn a call record into
protected health information ([PHI](./GLOSSARY.md#abbreviations)). A
department that wants full incident records needs a proper incident system,
with its own access controls.

**The date is only a date, not a time.** A time would let someone work out
response times, which is the first step back to an incident record.

#### Call types

Nine types come ready to use: Fire, EMS, Motor Vehicle Accident, Rescue,
Hazmat, Service Call, Alarm / Good Intent, Mutual Aid, and Other. You can
change them to suit your department. See
[Name your own call types](#name-your-own-call-types).

#### The three numbers, and why they will not add up

This causes arguments in budget meetings. Get it straight before anyone
quotes a figure.

| Number                     | What it counts                                      | Where you see it                           |
| -------------------------- | --------------------------------------------------- | ------------------------------------------ |
| **Department call volume** | One call is one call, however many units went on it | **Reports → Incident / Call Volume**       |
| **Apparatus runs**         | One per unit, per call                              | The same report, under **Runs by Unit**    |
| **Member credit**          | Calls each member was actually on                   | The member's own hours and training credit |

A 400-call department can truly show **380 engine runs and 240 medic runs**.
Those do not add up to 400, and they should not. Both units went on the same
car crash. It was one call for the department and one run for each unit.

Member credit is different again. A member who came on at 0300 was not on the
2200 call.

![Call Volume for a count-only department: Total Calls, Avg Calls/Day and Peak Calls, with no per-unit footnote](./images/03-82-call-volume-count-only.png)

![The same department and period in detailed mode: the cards read Member-Reported Calls, Avg Member-Reported/Day and Peak Member-Reported, with a note that a shift two members reported is counted once for each](./images/03-83-call-volume-detailed.png)

In count-only mode the report cards read **Total Calls**, **Avg Calls/Day**
and **Peak Calls**. When you log individual calls, they read **Member-Reported
Calls**, **Avg Member-Reported/Day** and **Peak Member-Reported** instead (see
below for why). The CSV export uses the same names.

#### The count is only as good as the ticks

In count-only mode, **Total Calls** counts each incident once. That works
because the second unit on an incident ticks the first unit's call at
close-out, instead of counting its own (see
[Claiming a call another unit logged](#claiming-a-call-another-unit-logged)).

So it depends on the closing officer ticking it. If a second unit types the
car crash into its own count, instead of ticking the one Medic 1 already
logged, the department total counts it twice. Nothing can catch this later.
The two calls have no details to match on, on purpose. Before you put a
figure in a grant application, ask the officers whether they ticked shared
calls.

> **What if my date range spans a change of setting?** The report uses your
> department's **current** setting for the whole range. It does not switch
> part-way. A department now on close-out counts sees **nothing** from its
> earlier months of logged calls, and the other way round. From 2026-10-11,
> The Logbook records the date of every change of setting. If your range
> starts before that date, the report opens with **Part of this range is
> missing** and names the date. A change made before 2026-10-11 was never
> dated, so it gets no warning: the number is just smaller. Either way, run
> each period separately.

> **Is "Member-Reported Calls" an incident count?** No. When you log
> individual calls, the report adds up the call counts on **shift reports**.
> Those are filed per member, so a shift two members reported counts its calls
> twice. Reports filed by hand are added as well. That is why it is not called
> Total Calls, and why a note sits under the cards. Neither mode gives a number
> you can hand to a funder without explaining how it was worked out.

#### Claiming a call another unit logged

Step 2 of the close-out wizard asks, for example, **How many calls did
Engine 5 run?** If another unit recorded a call while your shift was on, it
starts with a list called **Already logged by another unit**. Each line shows
the unit, the call type and the date, such as **Medic 1 · EMS · Aug 19**.

- **Tick any call your unit was also on.** The department counts it once, and
  your unit gets the run. The tick adds to your total straight away.
- **Do not type it into the rows below as well.** The rows are only for calls
  your unit logged itself. A ticked call keeps the type the other unit gave it.
- **Untick to take it back.** When you save, your unit is removed from the
  call. It stays on the other unit's record.
- A call only your unit was on is not in the list. Lower your count instead.

If you do not split your calls by type, enter them all under
**Not categorised**.

The list matches on when the shifts ran, not on the date of the call. So a
medic who came on at midnight still sees a 0300 call that a 24-hour engine
crew dated the day before. The list is not shown after a shift is closed out.
Reopen the shift to change what it claims.

#### Name your own call types

Go to **Administration → Scheduling Administration → General → Call types**. There you
can rename, reorder, add, retire and delete types.

![The Call types editor: each type with rename field and up and down controls, Service Call switched off as retired, and the delete control greyed out on every type with calls on record while Other, with none, can be deleted](./images/03-101-call-types-editor.png)

- **Rename freely.** Renaming does not change history. Reports, the
  spreadsheet export, the shift report badges, the printed report and the
  end-of-shift summary email all show your current name.
- **Retire, don't delete, a type with history.** A type with calls or a filed
  shift report behind it cannot be deleted. Turn it off instead. That removes
  it from the close-out screen and keeps every report that names it.
  Retired types still show their names in old reports.
- **Delete** works only for a type nothing refers to.
- **Turn every type off** if you want close-out to ask for a total only, with
  no breakdown.
- Select **Save call types** when you are done. _(2026-11-27)_ The call-type
  pickers on your own screen show the new list at once; before, an added type
  was missing, and a retired one still offered, until you reloaded.

> **What about reports filed while logging individual calls?** They keep the
> officer's own wording, such as "MVA w/ entrapment". Renaming a type never
> rewrites them.

---

## Time-Off Requests

You request time off from the **My Shifts** tab.

1. Select **Request Time Off**.
2. Enter the **Start Date** (required).
3. Enter the **End Date** if it is more than one day. Leave it blank for a
   single day.
4. Add a **Reason** if you like. It helps your officer understand the request.
5. Select **Submit Request**.

![Time-off request modal with its date range and reason](./images/03-43-time-off-request-form.png)

Your requests, and their statuses, are listed under **Requests → Time Off**.
An officer reviews each one and approves or denies it. You get a notification
when they do.

**Request statuses:**

| Status        | Meaning                                           |
| ------------- | ------------------------------------------------- |
| **Pending**   | Waiting for an officer                            |
| **Approved**  | Time off granted                                  |
| **Denied**    | Not granted. The officer may add notes saying why |
| **Cancelled** | You withdrew it                                   |

To withdraw a pending request, select the **✕** at the end of its row and
confirm.

> **What happens to my shifts when time off is approved?** Any shift you are
> assigned to in those dates that has not started is cancelled automatically.
> The officer's notes say how many, for example "(2 conflicting assignments
> auto-cancelled)". Any pending swap for those seats is cancelled too. While
> the time off stands, nobody can assign you to a shift in those dates.
>
> _(2026-12-22)_ A shift that has **already started**, or is over, is left
> alone, closed out or not: you keep the seat and the hours. Before, a shift
> today was cancelled even after it had begun.

---

## Shift Swap Requests

<!-- video: 8c-shift-swap-vertical.mp4 -->

> **Short:** [Swap a Shift](https://www.youtube.com/shorts/nSK5RFiS3pg)

<!-- /video -->

A swap starts from the shift you are giving up.

**A swap on an outreach sheet moves the RSVP too** _(2026-11-23)_. When the
shift is a volunteer role at an outreach event, the member who takes the seat
becomes the event's RSVP and the member who gave it up is taken off, so the
event's volunteer list matches the roster.

1. Go to **My Shifts** and stay on **Upcoming**. The **Swap** button only
   appears on shifts that have not happened yet.
2. Select **Swap** on the shift you want covered. The **Request Shift Swap**
   window opens. Its subtitle names that shift, for example "Ask to swap your
   shift on Tue, Oct 6". There is nothing to pick here.
3. Choose a **Swap Type** (see the table below).
4. Give a **Reason**, then select **Submit Request**.

| Swap type                  | What it means                                                                                                                                                            |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Open Swap** _(default)_  | "Offered to members cleared for your seat; it stays yours until one picks it up". The first to pick it up takes the seat                                                 |
| **Specific Shift**         | "Choose which shift you want". Pick a shift under **Select Shift**. If an officer approves, you move to that shift in the same seat, and your original seat becomes open |
| **Exchange With a Member** | "Trade seats: you take theirs, they take yours". Pick a member's seat under **Exchange With**. Only seats you are both qualified for, in the next 90 days, are listed    |

![The Request Shift Swap dialog: the three swap-type cards (Open Swap, Specific Shift, Exchange With a Member) with Specific Shift chosen, the shift picker and the reason field](./images/03-67-swap-request-dialog.png)

The request then appears under **Requests → Swap Requests**, where you can
follow it or cancel it.

**A shift that has ended cannot be offered** _(2026-12-23)_. The request is
refused with "That shift has ended, so its seat cannot be offered".

**Specific Shift** lists neither cancelled shifts nor shifts you are already
on, and says so when the list was cut at 50. A request for a cancelled shift,
for a shift you already hold, or from a seat you no longer hold is refused
_(2026-10-24)_.

### Picking up an open swap

When another member's open swap is a seat you are cleared for, **Requests →
Swap Requests** starts with **Open shifts you can pick up**. Each card shows
the day and start time, the apparatus, the seat, who is asking, and their
reason.

1. Select **Pick up**.
2. Confirm with **Pick it up**.
3. The seat moves onto your schedule and off theirs straight away. They are
   told who took it.

**A bell entry, no email** _(2026-11-04)_. When an open swap appears that you could
pick up, you get one bell notification per seat. This is a deliberate exception to
the email-first rule, because an open swap is time-sensitive and a second message
adds nothing.

**Who is offered an open swap.** The same rule decides this as decides who can
sign up for a seat: your rank, your qualifications and completed training,
Emergency Vehicle Operations Course ([EVOC](./GLOSSARY.md#abbreviations))
for a driver seat, and any positions your department leaves open to everyone.
So a firefighter is not offered a driver seat, but a lieutenant is offered an
engineer's.

You are **not** offered:

- a shift you are already on;
- a training seat; or
- a shift more than 90 days away.

**You are told in the bell** _(2026-11-05)_. When an open swap is posted,
every member it is offered to gets a notification, "Open shift you can pick
up": "_Name_ is looking for cover on the _date_ shift, in a seat you are
cleared for. Pick it up from your Requests tab." It opens the Requests tab.
It is in-app only: there is no email, text or push for an open swap, so a
member who doesn't open The Logbook can miss one. You are told about a seat
once, however many times it is posted. A member who becomes cleared after
it is posted is not told, but still finds it on the Requests tab.

> **What if the pick-up is refused?** The Logbook checks again at the moment
> you pick it up: a leave of absence, approved time off, an overlapping
> shift, the seat limit, and whether sign-up for that shift has closed. The
> reason is shown. If two
> members pick up the same shift at once, the second is told it is no longer
> open.

To hand your seat to one particular member instead, offer it from the shift
on the board. See
[Trades somebody can actually accept](#trades-somebody-can-actually-accept).

### How each kind of swap is completed

| Kind of swap                                 | How it is completed                                                                                                                                                         | How the request reads on the Requests tab                     |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| **Open Swap**                                | The first cleared member picks it up. An officer cannot approve it, because there is nobody to move the seat to. An officer can **Deny** it, or assign cover from the shift | "→ Open to any member cleared for the seat"                   |
| **Specific Shift**                           | An officer approves it. You move to the shift you chose                                                                                                                     | The shift you asked for                                       |
| **Exchange With a Member**                   | The other member accepts, then an officer approves it. The two of you trade seats                                                                                           | The other member's shift                                      |
| **Offer to a named member** (from the board) | That member accepts or declines it themselves, or an officer approves it, which hands them the seat                                                                         | "→ Offered to _name_", then "→ Taken by _name_" once approved |

When a swap is approved or picked up, The Logbook updates the assignments
automatically.

> **What if the member in an exchange isn't qualified for the seat?** When the
> officer selects **Approve**, The Logbook asks **"Approve without
> qualification?"** The choices are **Approve anyway** and **Keep it
> pending**. An override is recorded on the request and in the audit log.

> **When is a pending swap cancelled automatically?** As soon as the seat it
> names goes away. That happens if you withdraw or decline, an officer removes
> or reassigns you, the shift is cancelled, your time off is approved, you go
> on leave, or another swap of the same seat is approved. Both members are
> told.

### Reviewing requests (officers)

**Who sees what.** Officers who can manage schedules see the department's
whole queue of swap and time-off requests, and can approve or deny them.
Everyone else sees only their own requests (and, for swaps, ones offered to
them).

**You cannot review a request you are part of.**

- On a swap, the member who asked **and** the member it names are both
  blocked.
- On time off, the member who asked is blocked.
- Holding the permission does not override this. One person cannot be both
  sides of a decision.
- You **can** review a swap between two other members, even on a shift you
  are working yourself.

A blocked attempt changes nothing. The request stays pending for someone else.

![The Requests tab refusing the administrator's press of Approve on the swap they raised themselves; their own row carries an extra cancel control the member's row below it does not](./images/03-78-swap-review-blocked.png)

_**Approve** and **Deny** do not tell you which requests you can review. They
show on every pending request for officers who can manage schedules, your own
included. The refusal only appears after you press one. What does differ is
the small **✕** at the end of your own row. Only the requester can cancel, so
that ✕ marks your own request, which you cannot review._

> **Plan for a second approver.** If only one person in your department can
> manage schedules, and that person also asks for swaps or time off, nobody
> can approve their requests. Give the permission to a second person before a
> Saturday morning finds this out.

**Using the Requests tab:**

- It opens on **Pending**, so answered requests drop out of view. To see
  history, set the status filter to **All Statuses**.
- An empty filtered list says "Showing pending requests only. Choose All
  Statuses to see the rest."
- The number beside **Swap Requests** and **Time Off** is the full total, not
  just what is on screen.
- The tab shows 20 requests at a time. Select **Load more swap requests** (or
  **Load more time-off requests**) under them to see more. There are no page
  numbers. The button is not shown when there is nothing more.
- Use **+ Notes** to add reviewer notes before you approve or deny.
- Pressing **Approve** or **Deny** twice by accident sends it only once.

![The bottom of the Requests tab's first page of time-off requests, with the Load more time-off requests control beneath the twentieth row](./images/03-79-requests-load-more.png)

![The Requests tab for a member whose only swap request was approved: No swap requests on the default Pending filter, with the line Showing pending requests only. Choose All Statuses to see the rest.](./images/03-115-requests-nothing-pending.png)

> **For administrators: which permissions does this need?** On the Role
> Management screen:
>
> - Asking for and cancelling swaps and time off needs **Request and manage
>   shift swaps**.
> - Reviewing them needs **Manage schedules**. That alone is enough to see the
>   queues.
>
> Every built-in rank and position that has **Manage schedules** also has
> **View schedules**. If you built an officer position by hand, check it has
> the permissions it needs.

---

## Closing Out a Shift

When a shift is over, an officer **closes it out**. Closing out locks the
shift's attendance, hours and calls, so they can count toward members' hours
and training. The Logbook calls a closed-out shift **finalized**.

**Who can close out a shift:**

- officers who can manage schedules (the **Manage schedules** permission on
  the Role Management screen); and
- the officer named as the shift's **Shift Officer**, for that shift only.

The named Shift Officer can run their own shift without a department-wide
scheduling permission. They can assign and adjust the crew, record attendance,
log calls, close the shift out and cancel it. Editing or deleting the shift
itself still needs an officer who can manage schedules.

**A Shift Officer who leaves the crew stops being its Shift Officer**
_(2026-12-16)_. The moment their seat on the shift ends, the shift has no
Shift Officer, whatever ended it: they declined or gave up the seat, were
removed, had time off approved, swapped the seat to someone else, had it moved
to another shift, or released a standing claim. They lose the powers above for
that shift with it, and nobody is named in their place: name a new Shift
Officer from **Edit**. Moving the officer to another seat by removing them and
adding them back counts as leaving, so name them again afterwards. Moving the
officer into a training seat on the same shift does not end their seat, so
they stay named. Cancelling the whole shift is the other exception: a cancelled shift
keeps the name, as a record of who was running it. Before, a member who had
left the crew stayed named and could still run the shift.

**Who can be named Shift Officer** _(2026-12-22)_. Naming a Shift Officer puts
them in the officer seat, so it is checked as any other seat is. The save is
refused for a member who is on leave or has approved time off that day, or who
is not eligible for the Officer seat. A shift at the same time does not stop
it: one duty officer can be named on two units' shifts. If naming them moves
the previous officer to another seat, that member is checked for the seat they
would move to, and the save is refused if they cannot take it.

**A Shift Officer does not record their own hours** _(2026-11-20)_. When you
run a shift only because you are its Shift Officer (you do not hold
`scheduling.manage`), the close-out takes **your own** times from your own
check-in and check-out. You cannot change them, type hours for yourself, or
add yourself as an attendee. Everyone else on the crew you record as before.
If you forgot to check in or out, ask a scheduling administrator to correct
your hours. On a one-person shift that means the administrator records them.
This matches pre-shift work and event attendance, where nobody approves their
own time. An officer who does hold `scheduling.manage` can still record
everyone, themselves included.

**Which screen you get** depends on how your department records calls. An
administrator sets this under **Scheduling Settings → General → Shift
close-out rules → How calls are recorded**:

| Setting                              | What **Close out shift** opens                                               |
| ------------------------------------ | ---------------------------------------------------------------------------- |
| **Log individual calls**             | A one-page checklist, **Before you close this shift** (below)                |
| **Don't track calls**                | The same one-page checklist                                                  |
| **Record a call count at close-out** | A [three-step wizard](#the-three-step-close-out-wizard) that saves as you go |

Everything else in this section applies to both.

### Shift Finalization

#### How to close out a shift

1. Open the shift's detail panel. The shift must have ended, and must not be
   cancelled or already closed out.
2. Select **Close out shift**. A checklist headed **Before you close this
   shift** opens in the panel.
3. Read the checklist. It is in two groups:
   - **Must be resolved first** appears only when something blocks the
     close-out (see "End-of-shift equipment checks" below).
   - **Noted on the record** shows things that are recorded but do not block
     you.
4. Add any pass-down notes for the next crew (optional).
5. Select **Close out shift** at the foot of the checklist. If it is greyed
   out and the checklist says _"A shift evaluation is still needed for:"_ or
   names trainees without a shift report, see the note on required reports
   under [Shift Reports Settings](#shift-reports-settings).

![The close-out checklist with the equipment-check block, attendance, call count, pass-down notes and the Close out shift button](./images/03-45-finalize-checklist.png)

**What "Noted on the record" shows:**

- **Equipment checks.** How many end-of-shift checks are done, or a warning
  that some are not. If your account cannot read equipment checks, it says
  so. "No end-of-shift equipment checklist applies to this shift" appears only
  when the shift has no end-of-shift check at all. When a required check is
  still open, it is listed once, under **Must be resolved first**, and nothing
  here contradicts it _(2026-12-13; before, this group could say no checklist
  applied while a required one was pending)_.
- **Attendance.** For example, "3 of 4 checked in, 2 checked out". It names
  how many never checked in.
- **Anyone still checked in.** They are checked out automatically at the
  shift's end time when you close out.
- **Add hours for members who didn't check in.** A box for each assigned
  member with no attendance. Type the hours they worked (up to 48). A Shift
  Officer without `scheduling.manage` cannot enter hours for themselves here
  _(2026-11-20)_. The close-out is refused with "You cannot record your own
  hours on a shift you run".
- **Calls.** The number of calls recorded on the shift.
- **Staffing.** If the shift ran short, a warning such as "Ran understaffed —
  1 of 4 positions filled". This does not block the close-out. It keeps the
  shortage on the record.

**End-of-shift equipment checks.** Outstanding end-of-shift checks only
_block_ a close-out if your department has turned on **Require end-of-shift
equipment checks**. It is off unless an administrator turns it on.

- **Rule off:** you see a tip and can close out anyway.
- **Rule on:** the **Close out shift** button stays greyed out. To go ahead,
  tick **Finalize anyway, with equipment checks outstanding** and type a
  reason. The reason goes on the shift's record and in the audit log.

Start-of-shift checks never block a close-out. For how the checks themselves
work, see [Equipment Check System](#equipment-checks).

#### What happens when you close out

| What happens                        | What it means                                                                                                                    |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| **Hours and calls are fixed**       | The shift's total hours and call count are saved as they stand. Later changes need the shift reopened                            |
| **Each member's calls are counted** | Each member is credited with the calls they were on                                                                              |
| **The shift is locked**             | The Logbook records who closed it out and when. The crew is locked too _(2026-12-07)_; see [Past shifts lock](#past-shifts-lock) |
| **Draft shift reports are created** | A draft [shift report](./GLOSSARY.md) is made for each trainee on the shift (see below)                                          |
| **You get a notification**          | If any drafts were made: "Shift Finalized: N draft reports created". No drafts, no notification                                  |
| **The reminder is cleared**         | The post-shift reminder asking you to close the shift out is archived                                                            |

**Who gets a draft report.** A member gets a draft if they are in an active
training program, or if they were assigned to a **Training position** seat
(see [Training positions](#training-positions-on-the-crew)). Members with
neither get no draft. If one trainee's draft fails, the others still get
theirs. Only crew who took the shift (**Assigned** or **Confirmed**) get one;
a trainee marked **No-show**, or still **Pending**, gets no draft
_(2026-11-14)_.

#### After close-out

A green badge shows **Shift finalized on** and the date. Officers who can
manage the shift also see a **Reopen** link beside it. The **Close out shift**
button is gone.

![A finalized shift showing the green finalized badge with its date, the Reopen link, and a crew board with no Remove buttons or assign form](./images/03-46-finalized-badge.png)

**Reopening a shift.** Made a mistake? An officer who can manage schedules, or
the shift's Shift Officer, can reopen it:

1. Select **Reopen** beside the green badge.
2. Type a reason in **Reason for reopening (logged)**. The reason is optional,
   but it is kept in the audit log.
3. Select **Reopen shift**.
4. Correct the attendance or crew, then close the shift out again.

Reopening keeps any draft reports already made. Closing out again re-saves the
hours and calls. The post-shift reminder can be sent again for a reopened
shift.

#### Shift finalization: what if …?

| What happened                                                                                                                                            | What it means / what to do                                                                                                                                                     |
| -------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| End-of-shift checks are not done, rule **off**                                                                                                           | You can close out. A tip explains the rule                                                                                                                                     |
| End-of-shift checks are not done, rule **on**                                                                                                            | **Close out shift** is greyed out until you finish the checks, or tick the override and give a reason                                                                          |
| Start-of-shift checks are not done                                                                                                                       | Does not block close-out                                                                                                                                                       |
| The shift has not ended yet                                                                                                                              | **Close out shift** is not shown                                                                                                                                               |
| The shift is cancelled                                                                                                                                   | **Close out shift** is not shown                                                                                                                                               |
| The shift is already closed out                                                                                                                          | The green badge replaces the button                                                                                                                                            |
| You want to edit a past or closed-out shift                                                                                                              | **Edit** and **Delete** are hidden once a shift is in the past. Reopen a closed-out shift to correct it                                                                        |
| Someone tries to delete a closed-out shift                                                                                                               | Refused: "Cannot delete a shift that has started; its attendance and calls would be lost." A closed-out shift has always started, so this is the answer it gets                |
| Someone tries to delete a shift that has reports                                                                                                         | A shift that has started is refused with the line above. One that has not started is refused with "Cannot delete shift with N completion report(s). Remove the reports first." |
| You try to reopen a shift that was never closed                                                                                                          | Refused: "Shift is not finalized"                                                                                                                                              |
| Anyone, a scheduling administrator included, assigns, removes or edits a crew member, or a member confirms, declines or withdraws, on a closed-out shift | Refused _(2026-12-07)_: "Shift was finalized". The crew stays listed, without the controls. Reopen the shift to correct it                                                     |
| Someone adds, edits or removes attendance, or adds or edits a call, on a closed-out shift                                                                | Refused _(2026-10-24)_. Close-out has already credited the hours. Reopen the shift to correct it                                                                               |
| Someone tries to close out, or check in to, a cancelled shift                                                                                            | Refused. A cancelled shift did not run, so it credits no hours. Close-out answers "Unable to finalize shift. Cannot close out a cancelled shift." _(2026-12-16)_               |
| An officer adds attendance for a member who already checked in                                                                                           | Refused, instead of creating a second row. A check-out earlier than the check-in is refused too                                                                                |
| A Shift Officer without `scheduling.manage` adds attendance or hours for themselves                                                                      | Refused _(2026-11-20)_: "You cannot record your own hours on a shift you run. Check in and out yourself, or ask a scheduling admin."                                           |
| A trainee's draft report fails to create                                                                                                                 | The other trainees still get theirs                                                                                                                                            |
| A member has no active training enrollment                                                                                                               | No draft report is made for them                                                                                                                                               |

### The three-step close-out wizard

Departments that **Record a call count at close-out** get a three-step wizard
instead of the checklist. It is the same **Close out shift** button, for the
same people, on the same ended shifts.

**Each step saves when you select Next.** Close-out often happens early in the
morning, on a phone, after a long tour. If the phone locks, the battery dies or
a call comes in, reopen the shift. The wizard opens on the step you left, with
your answers kept.

Use **Back** to return to an earlier step, or **Cancel** on step 1 to close
the wizard.

If the close-out cannot be loaded, the wizard says _"The close-out could not
be loaded."_ with **Cancel** and **Try again** _(2026-12-07)_. Before, it
showed nothing at all.

#### Step 1: When was everyone on?

The crew is listed with their **Start** and **End** times. These are filled in
from check-in and check-out, and you can change them.

- Anyone with **no check-out recorded** is flagged.
- Anyone who was assigned but **never checked in** is listed too, with empty
  times. Fill them in, or that member gets no hours and no call credit.
- Members who declined, are pending, or were no-shows are not listed.
- **Your own row is read-only** _(2026-11-20)_ when you are closing out as the
  Shift Officer without `scheduling.manage`. Its **Start**, **End** and
  **Hours** boxes are greyed out, there is no **Until shift end** or **Full
  shift** button, and a line under it reads "Your own times come from your
  check-in and check-out. A scheduling admin can correct them." Your times are
  saved as they stand and you can still go on to step 2.

![Close-out step 1 as a Shift Officer who cannot manage scheduling: their own row's Start, End and Hours read-only, with no Until shift end or Full shift button and the line that their times come from their check-in and check-out, under the crew member's row, which they can still change](./images/03-138-closeout-own-row-locked.png)

**The Hours box.** Each row also has an **Hours** box. For someone who forgot
to check in or out, type the hours they worked instead of picking two times.
The hours are counted from their check-in time. If they never checked in, they
are counted from the shift's scheduled start. The end time fills itself in.

- Rows missing a time offer a one-tap button: **Until shift end** (forgot to
  check out) or **Full shift** (never checked in).
- Hours must be between 0.25 and 48. Anything else shows a message and holds
  **Next** until you fix it.
- The footer counts anyone who still has no hours. Step 3 marks them **no
  hours recorded**, so nobody is closed out with zero hours by accident.
  _(2026-12-23)_ A member closed out with no hours is not recorded as having
  worked the shift, and is not credited with its calls.

Step 1 may also list pre-shift work logged against the shift, for you to
review.

![Close-out wizard step 1: each member's on and off times, the combined-hours figure for the crew, one member flagged for a missing check-out and one assigned member with empty times](./images/03-75-closeout-step1-attendance.png)

> **"Combined hours" is not the shift's length.** It adds up every member's
> time. A 24-hour tour with four people present approaches 96 combined hours.
>
> A combined figure well short of crew × hours is a warning. In the picture
> above it reads 47.8 because two members have missing times. Members with no
> times add nothing until someone fills them in.

#### Step 2: How many calls did the apparatus run?

There is one row per call type, plus **Not categorised**. Enter a number
against each type you ran. The **Total calls** figure is added up from the rows.
You cannot type it directly.

![Close-out wizard step 2: per-call-type rows with three EMS and one fire entered, and the total derived from them shown read-only above](./images/03-76-closeout-step2-calls.png)

**Calls another unit already logged.** If another unit logged a call while
your shift was on, it may appear under **Already logged by another unit**.
Tick any your apparatus was also on. The department counts each call once, and
your apparatus gets credit for the run. Do not enter those calls again in the
rows below.

**Calls you cannot classify go under "Not categorised".** Say you ran six calls
and only remember that four were emergency medical services (EMS). Enter `4`
against EMS **and `2` against Not categorised**. The total is the sum of the
rows. If you enter only the four, the shift records **four calls, not six**,
and nothing on screen warns you.

> **Blank and zero end up the same.** Leaving every row blank means "we did not
> track it". Entering `0` means "we ran none". Once saved, both record no
> calls, and both read back as `0` if the shift is reopened. **If a quiet tour
> matters for your records, say so in the pass-down notes on step 3.**

**The limit is 100 calls for one shift.** This stops a typing slip such as
"500" from skewing every report.

> **Important.** The calls are added to the department's call record as soon
> as you select **Next** on this step. If you stop there and never close out,
> the call-volume report already includes them.

#### Step 3: Does this look right?

Step 3 shows the **Combined hours** and **Calls** totals. Every member starts
credited with the apparatus's full call count. Lower the number for anyone who
came on late or left early.

![Close-out wizard step 3: every member credited with the apparatus's four calls except the first, lowered to two for a late arrival, with the pass-down notes field below](./images/03-77-closeout-step3-confirm.png)

- If nobody is credited with every call, a warning says so. That is right if
  the crew changed mid-shift. Otherwise, a member is credited too low or the
  total is too high.
- A member's credit is never added into the department's total.
- **Give everyone all _N_ calls** _(2026-10-11)_. When you reopen a finalized
  shift and raise the call count, each member's credit still starts at the
  figure saved at the first close-out. Instead of retyping every row, select
  **Give everyone all _N_ calls** on this step. It appears whenever anyone is
  below the total, and the hint above the list says when the numbers shown are
  the saved credit rather than the apparatus's count. Lower individual rows
  afterwards for anyone who came on late.
- **A member credited with fewer calls than the apparatus ran gets a count,
  but not call types.** The Logbook does not know which calls they were on, so
  it does not guess. Guessing would wrongly count calls toward type-specific
  training requirements.

Type any notes for the next crew in **Pass-down to next crew (optional)**.
Then select **Close out shift**. You see "Shift closed out".

**If your department requires end-of-shift equipment checks,** step 3 shows
the outstanding checks. To close out anyway, tick **Close out anyway, with N
equipment checks outstanding** and type the reason. The reason is required,
and it goes on the shift's record. _(2026-12-15)_ The override is written to
the audit log only when it let the close-out past a check that was still
outstanding; if the checks were finished by the time you closed out, no
override is logged. **Close out anyway** for missing trainee reports and
shift evaluations is logged the same way.

![Close-out wizard step 3 with the rule in force: the outstanding equipment check named in red, the override ticked, and the reason field it requires before the shift can be closed](./images/03-81-closeout-override.png)

#### Wizard: what if …?

| What happened                                                                           | What it means / what to do                                                                                                                                                                                                                                                                                                                                         |
| --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| The phone locks or the browser closes mid-way                                           | Reopen the shift. The wizard resumes on the step you left. Anything saved is kept                                                                                                                                                                                                                                                                                  |
| You lower the call count below the calls shared with another unit                       | Refused, with a message naming the number. Untick the shared call first. A lower total never silently removes another unit's call                                                                                                                                                                                                                                  |
| The shift's date or apparatus is corrected after close-out                              | The calls move with the shift to the new date and unit                                                                                                                                                                                                                                                                                                             |
| A member declined, is pending, or was a no-show                                         | Not listed, so they are not credited with calls                                                                                                                                                                                                                                                                                                                    |
| An administrator removes a call type while you are working                              | The Logbook drops counts against that type rather than failing the save                                                                                                                                                                                                                                                                                            |
| You reopen a closed-out shift                                                           | The wizard starts again at step 1                                                                                                                                                                                                                                                                                                                                  |
| The department switches back to logging individual calls                                | Calls already recorded stay recorded. Reports read whichever source matches the current setting. They never add the two together, so no call is counted twice                                                                                                                                                                                                      |
| More than 100 members on the shift are credited with fewer calls than the apparatus ran | _(2026-11-05)_ Refused with "A close-out can adjust the call credit of at most 100 members. _N_ are adjusted; credit the rest with the full count." A larger crew is fine as long as no more than 100 are lowered                                                                                                                                                  |
| The close-out saves but the shift cannot be read back afterwards                        | _(2026-12-11)_ "Shift closed out, but it could not be refreshed. Close and reopen it to see the latest." The close-out is saved; reopen the shift to see it closed. Before, nothing was said and the shift still looked open                                                                                                                                       |
| You run the shift as its Shift Officer and your own check-out is missing                | _(2026-11-20)_ Your row is read-only, so you cannot fill it in. Ask a scheduling administrator to record your hours: before you close out, or afterwards by reopening the shift, since a closed-out shift's attendance is locked. A save that changes your row anyway (from a page opened before the upgrade, say) is refused, and nothing in that save is applied |

### Cancelling, Hand-Offs and Training Seats

#### Cancelling a shift instead of deleting it

Use **Cancel shift** to call a shift off without losing the record. It is
offered to officers who can manage the shift, on shifts that are not yet past
or closed out. You can add an optional reason.

Cancelling:

- keeps the shift for history;
- marks everyone's assignment cancelled;
- notifies the assigned crew with a bell notice and an email, with the reason
  if you gave one (the email is under **Shift notices**, so a member who
  turned those off gets only the bell notice); and
- removes the shift from the Open Shifts list. It shows a **This shift is
  cancelled** banner.

A closed-out shift cannot be cancelled. Reopen it first.

**A shift with attendance cannot be cancelled** _(2026-12-16)_. Once anyone
has checked in, or an officer has recorded times or hours for them, the
cancel is refused:

> "Unable to cancel shift. This shift has attendance recorded for Pat Lee.
> Remove their attendance to cancel it, or close the shift out so their hours
> count."

The message names the members with attendance (a long list ends "and 4
more"). A cancelled shift cannot be
closed out, so those hours would never be credited. Remove the attendance
first if the shift really did not run, or close it out so the crew's hours
count. A close-out row left blank for a member who never checked in is not
attendance and does not stop the cancel. Before, the shift was cancelled and
the recorded hours showed as awaiting close-out for good.

A volunteer signup sheet is the exception: when its event or event request is
cancelled, the sheet is still cancelled with it, attendance or not, so it does
not go on taking signups for an event that is not happening. A volunteer's
outreach time is credited through the event, not the sheet.

A cancelled shift keeps its **Shift Officer**, as a record of who was running
it.

![Shift Details after Cancel shift on a shift one member has checked in to: the confirmation still open, and the error Unable to cancel shift. This shift has attendance recorded for the member, with what to do instead](./images/03-650-cancel-shift-attendance-refused.png)

#### Pass-down notes for the next crew

When you close out, you can leave a pass-down note: apparatus problems,
ongoing incidents, staffing notes. The next crew sees it in a blue banner,
**Handoff from the previous shift**, at the top of their shift. The banner
gives the note's date and how long ago it was written.

The banner shows the most recent pass-down left on the same apparatus. If that
note is three or more days old, the banner says it is the most recent note on
this apparatus, not one from the last crew on duty.

If a shift is reopened, its note is still in the box when you close the shift
out again. Change it, or clear the box to remove it _(2026-12-23)_.

#### Training positions on the crew

When assigning a seat, an officer can tick **Training position (supervised
rider)**. They can then pick:

- **Program (optional)**: the trainee's training program; and
- **Evaluating officer (optional)**: who writes the report. If left blank,
  the officer who closes out the shift writes it.

When the shift is closed out, a draft report is made for that member against
the chosen program, ready for the evaluator to finish.

#### Training shifts: a training seat for the driver or officer

<!-- video: 09-pipelines-officer-05-training-seats.mp4 -->
<!-- /video -->

A member working towards the driver or officer seat cannot hold that seat
until they finish their program. A **training shift** gives them a seat of
their own beside it. On the crew board the driver's seat reads **Driver
Trainer** and the trainee's seat, straight after it, reads **Driving
Candidate** _(2026-12-22)_. An officer's training seat works the same way:
**Officer Trainer** and **Officer Candidate**. A four-seat engine reads
Officer, Driver Trainer, Driving Candidate, Firefighter. An ambulance reads
the same with an EMT in place of the firefighter.

**Everyone on a training shift has a seat on the apparatus** _(2026-12-22)_.
The trainee uses a spare seat when the apparatus has one. When it has none,
they use one of the crew's seats, and the shift manager chooses which. A
four-seat engine never carries five people. The number of seats is the
apparatus's **Seating Capacity**, or the number of crew positions it lists
when no capacity is entered.

**To build a shift as a training shift**, choose the seat under **Training
shift** in the **Create Shift** form, such as **Yes, train a Driving
Candidate**. **The trainee uses** then shows where the trainee will sit, and
**Seats on this shift** lists the whole crew in order before you save.

**To make an existing shift a training shift**, open the shift and find **Training
seats** under the crew. Under **Make this a training shift**, tick
**Driver/Operator training seat**, **Officer training seat**, or the training
seat for any other seat the shift's crew has, including your department's own
seats _(2026-12-11)_. This is
for scheduling officers and the shift's officer, on a shift that is not past,
cancelled or roster-locked. Untick a seat to remove it. A seat with a trainee
in it shows **(in use)** and cannot be removed until the trainee is moved or
removed.

If the shift already needs more seats than the apparatus has, no training seat
can be added, and a note says so in place of the choices _(2027-01-01)_. Use
**Edit** on the shift to take off a crew seat, or correct the number of seats
on the apparatus's record: its **Seating Capacity**, or its crew positions when
no capacity is entered. Then open the shift again.

If the apparatus has no spare seat, you are asked which crew seat **the trainee
uses**. The seat they are training for is not offered unless the shift has more
than one, because the qualified member sits in it. If somebody already holds
the seat you choose, you are asked **Who comes off the shift?** Choose the
member, press **Add the training seat** and confirm. They come off the shift
and are notified. Nobody comes off when the seat is free. An open training seat reads **Open to members in the program**.

![The Driver/Operator training seat is enabled and open, with Assign and a crew move form](./images/03-631-training-seats-section.png)

**Who can take a training seat.** Only a member with an active enrollment in
a training program for that seat, such as a driver candidate for the driver's
training seat. A program trains for one of your department's own seats when
that seat is its **Target Position** _(2026-12-11)_. Such a member sees a **Sign up** button on the open training
seat, and can claim it from the calendar as well. An officer can also assign them with **Assign**. The program recorded is
always the member's own program for that seat. A member who is not
enrolled is refused, and an officer's override does not change that.

**To convert a shift that is already filled**, use **Move a crew member into
a training seat**, in the same section. Pick the member and the seat, then
**Move**. The member moves into the training seat, which is added if the shift
does not have one free. If the apparatus has a spare seat, the seat they left
shows as open again. If it is full, they stay in the seat they ride in, and
nobody else comes off the shift _(2026-12-22)_. The member must be enrolled in the program for that seat. A
past, cancelled or roster-locked shift offers neither the tick boxes nor the
move. Moving the shift's Shift Officer into a training seat leaves them named
as Shift Officer; name someone else if they should no longer run the shift.

**Whether the trainee counts towards the crew** _(2026-12-22)_ depends on the
crew seat they are using. A qualified firefighter learning to drive, in a
firefighter's seat, still counts as that firefighter. A member who is not
cleared for that seat does not count, and the calendar shows the shift as
short, such as **Short 3/4**, although no seat is open. A trainee in a spare
seat does not count. Nor does one in a seat your department blocks on medical
clearance, so that the schedule never shows who is cleared. A trainee is never counted as the shift's driver or
officer. The trainee's training program is recorded on the assignment, so the
draft report at close-out is made against it.

**The trainer rides in the real seat** _(2026-12-10)_. A driver trainee is
there to drive under a trainer who can take over if something goes wrong. On
an ambulance, that crew is the officer, the driver trainer, the driver trainee
and perhaps a fourth EMT. The same holds for an officer trainee and an officer
trainer.

- **Naming your trainers.** Give a member the **Driver Trainer** or **Officer
  Trainer** qualification on their profile, with an expiry if your department
  reviews it. The trainer qualification includes the seat: a Driver Trainer may
  take the driver's seat on any shift, and an Officer Trainer the officer,
  captain and lieutenant seats. These are the defaults; your department can
  choose another qualification for either seat, or name a trainer for any
  other seat, under [Trainers for other seats](#trainers-for-other-seats-2026-12-11).
- **From the moment a training seat is added** _(2026-12-11)_, only a
  designated trainer can sign up for the real seat beside it, whether or not a
  trainee has signed up yet. Other qualified members do not see **Sign up** on
  that seat. A member who tries from the calendar is told _"This shift has a
  Driver/Operator training seat, so the Driver/Operator seat is for a
  designated Driver/Operator trainer. An officer can assign you if no trainer
  is available"_. Before this date the seat stayed open to any qualified
  member until a trainee signed up.
- **The shift says when a trainer is needed.** It shows **Driver/Operator
  trainer needed** (or **Officer trainer needed**, or the name of your own
  seat followed by **trainer needed**) on the training seat until
  a designated trainer holds the real seat. That includes a shift where the
  member already in the real seat is not a designated trainer. They keep the
  seat, and the notice stays.
- **A trainee may sign up before a trainer has.** The notice stays until a
  designated trainer takes the real seat.
- **An officer may still assign a member who is not a trainer** to the real
  seat with **Assign**, for the day no trainer is available. The shift keeps
  showing that a trainer is needed.
- **The trainee's report.** Once the trainer is seated, the shift names them
  under the trainee. If someone else is the evaluator on the trainee's report,
  an officer is offered **Make … the evaluator for …'s report**. Nothing
  changes unless they press it. The offer appears only when the trainer could
  finish that report: they manage training or are the shift's officer, and
  your department has not reserved reports for the shift's officer. Otherwise
  the shift says the report stays with its current evaluator.

![A Driver/Operator trainee has no designated trainer in the seat beside them](./images/03-632-training-seat-trainer-needed.png)

![The trainee's designated trainer is named and can be made their report evaluator](./images/03-633-training-seat-trainer-evaluator.png)

**A trainee loses the seat if their enrollment ends** _(2026-12-22)_. When a
trainee completes the program, is withdrawn from it or runs past its deadline,
or the program itself is deactivated or deleted, they are taken off their
training seats for it on every shift that has not started. The trainee is told,
and so is each shift's Shift Officer; if a shift has none, the people your
department tells about declined shifts are told instead. A trainee who is still
active in another program for the same seat keeps it. Their ordinary seats are
not touched.

#### Trainers for other seats _(2026-12-11)_

<!-- video: 8cp-trainers-for-other-seats-vertical.mp4 -->

> **Short:** [A Trainer for Your Rescue Swimmer Seat](https://www.youtube.com/shorts/Et_dp8UFULM)

<!-- /video -->

Any seat can have a trainer, not only the driver's and the officer's. Your
department chooses which qualification makes a member a seat's trainer. That
qualification is the seat's **trainer card**.

Open **Scheduling Settings → General** and find the **Seat trainers** card,
below **Position Names**. It is saved with the rest of General. Each seat
your department uses is listed, as **<seat> trainer card**. For each one,
choose a qualification, either a
built-in one or one your department defined (see
[Department Qualifications](./02-training.md#department-qualifications-2026-12-11)), or leave it at **No trainer
card**. Save.

- **Driver/Operator** and **Officer** start set to **Driver Trainer** and
  **Officer Trainer**. You can change them or clear them.
- **A seat with no trainer card has no trainer rule.** A training seat can
  still be added for it, and the real seat is filled as on any shift.
- **The trainer must also be qualified for the seat.** Apart from Driver
  Trainer and Officer Trainer, a trainer card does not clear a member for the
  seat itself. A member needs both.
- **A department qualification that is a seat's trainer card cannot be
  deleted.** Choose another card for the seat first, or clear it.
- **Removing one of your department's own seats** removes its trainer card
  setting with it.

![Seat trainers settings showing Driver Trainer, Officer Trainer, a department's Rescue Swimmer Trainer qualification, and seats without a trainer card](./images/03-634-seat-trainers-card.png)

![The department's Rescue Swimmer training seat shows that a designated trainer is needed](./images/03-635-custom-seat-trainer-needed.png)

| What if …                                                           | What happens                                                                                   |
| ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| You name a trainer card for a seat that already has training shifts | Those shifts follow the new rule straight away. Members already in the real seat keep it       |
| You clear a seat's trainer card                                     | Any qualified member can sign up for the real seat again, and the notice goes away             |
| A trainer's card expires before the shift                           | They are not a trainer on that shift. The shift shows that a trainer is needed                 |
| Nobody holds the seat's trainer card                                | Nobody can sign up for the real seat on a training shift. An officer can still assign a member |

### Close-Out Rules and Other Shift Settings

<!-- video: 8j-end-of-shift-checks-vertical.mp4 -->

> **Short:** [Require End-of-Shift Checks](https://www.youtube.com/shorts/PQvkzMpaJBM)

<!-- /video -->

These settings are under **Scheduling Settings → General**, for administrators
who can manage scheduling settings.

![Scheduling settings General tab with the close-out rules, overtime cap and shift generation options](./images/03-32-settings-general-closeout.png)

**Shift close-out rules:**

- **Require end-of-shift equipment checks.** When on, outstanding end-of-shift
  checks block a close-out unless the officer overrides with a reason. Turn it
  on if you want every apparatus verified ready at the end of each shift, and
  complete equipment records.
- **Restrict check-in to assigned members.** When on, only members rostered on
  a shift can check in, so attendance reflects the real crew. Open shifts are
  exempt. Anyone else sees "You are not assigned to this shift."
- **How calls are recorded.** Chooses the checklist or the wizard, as
  described at the start of this section.
- **Require approval for outside-department shifts** _(2026-11-05)_. Off
  unless you turn it on. When on, a shift a member logs with another
  department counts only once a scheduling officer approves it. See
  [For scheduling officers: the list and the review](#for-scheduling-officers-the-list-and-the-review).

**Overtime advisory.** Set a cap on scheduled hours over a window of time. If
assigning a member, or a member signing up, would push them over the cap, a
warning appears. It does not stop the assignment.

**Automatic shift generation.** When on, active patterns keep creating shifts
a chosen number of weeks ahead (up to 52). A new pattern gets its shifts when you
save it _(2026-12-31)_, and every active pattern is topped up daily at 4:00 AM.
Nobody needs to select **Generate** each cycle.

### Before and During the Shift

#### Subscribe to your shifts in your calendar

<!-- video: 8i-calendar-feed-vertical.mp4 -->

> **Short:** [Shifts in Your Phone Calendar](https://www.youtube.com/shorts/bZHS5HDPce4)

<!-- /video -->

You can see your shifts in Google Calendar, Apple Calendar or Outlook.

1. Open **My Shifts**.
2. Select **Subscribe to my shifts**.
3. Copy the link. Add it to your calendar app as a subscribed (or "Internet")
   calendar.

Disconnecting the feed stops the link working for every calendar that
subscribed to it, and subscribing again issues a new link. The link also stops
answering when you are no longer an Active or Probationary member
_(2026-12-22)_. Your shifts then appear and stay up to date. The feed shows your assigned,
non-cancelled shifts from 60 days ago to a year ahead. You cannot edit shifts
from your calendar.

> **Important.** The link is private to you. Do not share it. If it leaks,
> select **Reset link**. The old link stops working at once and you get a new
> one.

> **Screenshot omitted for security:** Expanding this card reveals a private
> calendar-feed credential. Do not capture or publish the expanded card.

#### The Readiness line

Open a shift that has started and you see a **Readiness** line at the top:

- how many assigned members are **present** (checked in) out of those
  assigned;
- **staffing** against the target, flagged if the shift is short; and
- any **start-of-shift equipment checks** still outstanding.

#### Shift lifecycle: what if …?

| What happened                                              | What it means / what to do                                                                                                         |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Close out with end-of-shift checks not done, rule **off**  | Allowed. A tip appears                                                                                                             |
| Close out with checks not done, rule **on**                | Blocked unless the officer overrides with a reason                                                                                 |
| Cancel a closed-out shift                                  | Not allowed. Reopen it first                                                                                                       |
| Cancel a shift someone has checked in to, or has hours on  | Refused _(2026-12-16)_: "Unable to cancel shift. This shift has attendance recorded for …". Remove the attendance, or close it out |
| A member who is not rostered checks in, restriction **on** | Refused: "You are not assigned to this shift." Open shifts are the exception                                                       |
| Reopen a shift that was never closed out                   | Refused: "Shift is not finalized"                                                                                                  |
| Your calendar link was shared or leaked                    | Select **Reset link**. The old link stops working immediately                                                                      |
| An officer tries to confirm a shift on a member's behalf   | Refused. Members confirm their own shifts                                                                                          |

---

### End-of-Shift Summaries

After a shift is closed out, each member who attended gets a summary by email
and in The Logbook: the date, times, vehicle, their hours, the calls they ran,
and a link to their report. The Logbook checks every 30 minutes for shifts
that ended in the last 4 hours. If the email fails, it tries again at the next
check, and the in-app notice is repeated each time. A member who can't be
emailed (no address, shift notices turned off, or the department can't send
email) gets the in-app notice once. A run that fails for your department shows
in [Error Monitoring](./08-admin-reports.md#error-monitoring).

**A shift closed out late still sends its summary** _(2026-12-16)_. The 4-hour
window is also measured from when the shift was closed out, so a shift that
ended in the evening and was closed out the next morning sends its crew their
summaries then. Before, such a shift sent no summary at all. Each member still
gets one summary per shift: a shift reopened and closed out again does not
send a second one.

**Imported history sends no summaries.** Shifts brought in through a history
import are already closed out, for dates long past. They never send a summary,
so a large import does not email every member about shifts from years ago.
The same rule means a shift an administrator adds by hand after it has ended
(Monday's shift entered on Tuesday) sends no summary either. That was already
so, and the owner has not yet decided whether to change it (SCH2-100 in
[Known Limitations](../KNOWN_LIMITATIONS.md)).

## Shift Reports and Compliance

This section covers two things:

- **Scheduling Reports**, the department-wide reports on hours, coverage,
  calls, availability and compliance; and
- **Shift reports**, the officer's write-up of each crew member after a shift.

**An edit to a reviewed shift report sends it back to review** _(2026-10-27)_.
When the filing officer changes any field of a submitted report, it returns to
**Pending review** and the earlier reviewer and review date are cleared (the
reviewer's notes are kept). A flagged report always goes back; an approved one
goes back where the department requires review. Saving unchanged values keeps
the approval, and training credit is not granted twice.

### Scheduling Reports

<!-- video: 04-chief-07-reports.mp4 -->
<!-- /video -->

Open **Scheduling Reports** from the Scheduling Administration hub, or search
for it in the command palette. You need **scheduling.report** ("View shift
reports and analytics"); the **Availability** tab also needs
**scheduling.assign** and is hidden without it _(2026-12-22; before, the page
needed **Manage schedules**)_. It has five tabs:

| Report               | What it shows                                                                                |
| -------------------- | -------------------------------------------------------------------------------------------- |
| **Member Hours**     | Hours each member _worked_ in a date range, with scheduled hours and outside hours beside it |
| **Coverage**         | Shift staffing levels and gaps                                                               |
| **Call Volume**      | Calls by day, week or month                                                                  |
| **Availability**     | Member availability over the dates you pick                                                  |
| **Shift Compliance** | Each member's progress against shift and hours requirements                                  |

Three things to know when you quote these figures (recorded 2026-11-27 in
[Known Limitations](../KNOWN_LIMITATIONS.md); the owner decided each on
2026-12-15; the first two are built, the third is not yet):

- **Coverage** counts duty shifts only _(built 2026-12-22)_: an outreach
  signup sheet is not a shift to cover.
- **Avg Response** on **Call Volume** is the average over every call in the
  dates you chose _(2026-12-22)_. The table under it still shows each period's
  own average.
- The page opens with **Manage schedules**, but the reports themselves need
  **View shift reports and analytics** (and **Availability** needs **Assign
  members to shifts**). The built-in positions that have the first have all
  three; a position you built with only **Manage schedules** opens the page
  and is then refused. Decided: the page will open with **View shift reports
  and analytics**, and **Availability** keeps **Assign members to shifts**.

_(2026-11-18)_ On a phone, the **Coverage**, **Call Volume** and
**Availability** tables show each row as a labelled card, led by its date,
period or member. Coverage and Availability do the same on a tablet with the
side navigation open. The figures are unchanged.

![Coverage on a 390px phone: each day a card headed by its date, with Total Shifts, Assigned, Confirmed and Understaffed labelled beneath and understaffed days counted in red](./images/03-168-coverage-report-phone.png)

![Availability on a 390px phone: each member a card headed by their name with the email wrapping beneath, and Shifts Assigned, Time Off Days, Available Days and Unavailable Days labelled](./images/03-169-availability-report-phone.png)

### Member Hours: worked vs. scheduled

The headline figures, **Shifts Worked** and **Hours Worked**, come from shift
check-in and check-out. They count **closed-out shifts only**, so attendance
an officer has not yet reviewed is left out.

**Scheduled Hours** is the length of the shifts a member was assigned. A
**Difference** column shows the gap.

These will not match, and they are not meant to. A shift can run short or long,
and a member can be rostered for a shift they never work. Anything that
credits a member uses the worked figure.

Time on a community outreach signup sheet is in neither figure _(2026-11-24)_:
it is outreach, credited to Admin Hours through the event the sheet staffs.

> **What if a member worked a shift they weren't assigned to?** They still
> appear in the report. Hours are not lost because the roster did not match
> what happened.

**Outside Hours** is a column for time members logged on other departments'
apparatus. Below the table are **Outside apparatus staffed** and **Shifts with
other departments**. See
[Shifts with other departments](#shifts-with-other-departments).

![Member Hours for a range containing outside shifts: the Outside Hours column in the member table, the Outside apparatus staffed table with its Total row, and Shifts with other departments with Reject buttons and one Not counted row](./images/03-122-member-hours-report-outside.png)

### Compliance Report

The **Shift Compliance** report checks each member against active
requirements of two kinds:

- **Shifts** requirements (a number of shifts); and
- **Hours** requirements (a number of hours).

A requirement only appears here if **Shift attendance satisfies this
requirement** is ticked. This is the **Shift Credit** box on the requirement
form.

- **Shifts requirements are ticked by default.**
- **Hours requirements are not.** Training hours, such as annual hazardous
  materials (hazmat) hours, are graded from training records on the training
  screens. Duty shifts do not count toward them. Tick the box on an hours
  requirement only when hours on shift are what it measures.

A requirement limited to one seat (**Only time in this seat** on the
requirement form) counts only the shifts the member held that seat on: its
shift and hours columns leave out other seats, shifts with no seat recorded
and outside shifts.

**The summary cards** count **requirement checks**: one for each member under
each requirement that applies to them. A member under three requirements is
three checks. **Checks Met** and **Checks Not Met** split that total. They are
not head counts of members.

**For each requirement, the report shows:**

- the required number of shifts or hours;
- each member's completed number;
- a percentage; and
- whether the member is compliant.

_(2026-12-15)_ On an **hours** row the percentage is of the completed figure
shown, which is rounded to the quarter hour, and a compliant member always
reads **100%**. Before, it was worked out from the exact minutes, so a member
with 53 minutes against a one-hour target read 1.0 hours and compliant
beside **88.3%**.

A requirement no member is held to reads **Not applicable**. Members a
requirement exempts, because they joined before it, are left out. See
[Training](./02-training.md).

> **Know what this report counts.**
>
> - A **shifts** requirement is counted exactly as on the Training screens:
>   shifts an officer has **closed out**, plus counted outside shifts, inside
>   the requirement's own period, with training waivers applied. So the count,
>   the target and "compliant" match the compliance matrix and My Training.
> - A shift that has not been closed out does not count until it is.
> - A one-time shifts requirement shows **All shifts on record** as its
>   period.
> - An **hours** requirement is graded here from shift attendance only when it
>   is ticked. The Training screens still grade it from training records.
>   _(2026-11-23)_ A ticked hours row now counts the same hours as My Hours:
>   shifts an officer has closed out, counted outside shifts and approved
>   pre-shift work, inside the requirement's own compliance period, with
>   training waivers and leave applied the way the Training screens apply
>   them. Before, it counted open shifts too and used the report's own period,
>   so its figure could disagree with My Hours.

![Shift Compliance: the Requirements, Requirement Checks, Checks Met and Checks Not Met cards above each requirement, a requirement nobody is held to reading Not applicable](./images/03-14-scheduling-reports.png)

> **Tip:** Members on an active leave of absence have their requirements
> reduced. The report shows the adjusted target and the number of leave months.

### The Shift Reports tab

A **shift report** is an officer's write-up of a member's shift. It records
the hours and calls worked. For a trainee, it can also hold a rating, notes,
skills and tasks. Shift reports live on the **Shift Reports** tab in
Scheduling.

What you see on the tab depends on whether you can **Manage training
records** (a permission on the Role Management screen).

#### What a member sees

A member without that permission sees one heading, **Shift reports about
you**: "Feedback your officers write after shifts you worked. Open a report to
read it and acknowledge it."

- An approved report you have not acknowledged shows **Needs
  Acknowledgment**. Open it and acknowledge it. You can add a comment.
- With no reports yet, the page says: "When an officer files a report for a
  shift you worked, it will show up here." If your department reviews reports
  first, it adds: "Each report is reviewed before it is shared with you." It also lists what a report holds.

![Shift Reports for a member with no reports: the Shift reports about you heading and the No shift reports yet explanation with its three cards](./images/03-116-shift-reports-none-yet.png)

**If you were the Shift Officer** on a shift but cannot manage training
records, you can still file that shift's reports. Follow the link from your
close-out notification. The page heading becomes **File this shift's
reports**, and you also get a **Drafts** view for the drafts assigned to you.

#### What an officer sees

Officers who can manage training records get a strip of views:

| View              | What it lists                                                                                                    |
| ----------------- | ---------------------------------------------------------------------------------------------------------------- |
| **About me**      | Reports other people wrote about your shifts                                                                     |
| **Written by me** | Reports you wrote about your crew, under **Your reporting summary**. This is the starting view                   |
| **Department**    | Totals for every officer's reports. Needs the **View department-wide shift report analytics** permission as well |
| **Review Queue**  | Reports waiting for review. Shown where the department requires review, or while any still wait                  |
| **Flagged**       | Reports flagged for follow-up (see [Flagged Reports View](#flagged-reports-view))                                |
| **Drafts**        | Drafts, including those made when a shift is closed out, with a count badge                                      |

The **New report** button sits beside the strip.

**Written by me:**

- **Your reporting summary** shows tiles for **Reports written**, **Shift
  hours covered** and **Calls covered**.
- **Drafts to finish →** and **Awaiting review →** appear only when there are
  some. Select one to open that view.
- A chart shows **Reports written per month**.
- The list is headed **Reports you've written (N)**: "Most recent shift first.
  Select a report to read it in full."
- An approved report the member has not acknowledged shows **Not acknowledged
  yet**.
- With nothing written yet, the page offers **Write a report**.

The **Department** view shows the same tiles under **Department reporting
summary**, for every officer. It shows totals only, not a list.

![Shift Reports on Written by me: Your reporting summary tiles including Drafts to finish, the Reports written per month chart, and the start of the Reports you've written list](./images/03-117-reporting-summary.png)

**What a report card shows.** Each card shows, without opening it:

- the member's name and the shift date (in **About me**, your own name is
  left off);
- the shift's apparatus and start time, where known;
- hours, calls and the rating;
- the officer who filed it, and "Reviewed by" once reviewed; and
- status badges: **Draft**, **Pending Review**, **Approved** or **Flagged**.

A report waiting for review, or flagged, also shows **Waiting N days**. This
turns amber at 3 days and red at 7.

On a phone, the status badges sit on their own row under the name.

![A shift report card on Written by me naming the member in its header, expanded to its rating, call types, narrative, skills and tasks](./images/03-49-report-card-names.png)

![A shift report card at 390px phone width: the member's full name on its own line and the status badges on a row beneath it](./images/03-118-report-card-phone.png)

The view you pick is kept in the page address. Refreshing, sharing the link or
using the back button returns you to the same view.

**If the list does not load** _(2026-12-01)_, the view says _"The shift
reports could not be loaded, so none are shown here."_ with a **Try again**
button. Before, a failed load looked like an empty list, so the **Review
Queue** could read "All reports have been reviewed" while reports were
waiting. Switching views quickly also no longer leaves the previous view's
reports under the new heading: only the view you picked last fills the list.

![The Shift Reports Review Queue shows a failed-load notice with Try again instead of an empty-queue message.](./images/03-163-shift-reports-load-failed.png)

### Writing Shift Reports for a Crew

You write reports for a whole crew at once, starting from the shift.

1. On **Shift Reports**, select **New report**.
2. **Select a Shift.** The list shows shifts from the last two weeks, newest
   first. Each card names the apparatus, the date and start time, and how
   many members, calls and hours it had. You can search by apparatus name or
   unit number ("E-1"), by date as it is written ("Dec 22") or by officer.
   Choosing a shift loads its crew.
3. Check **Hours on Shift**. This is the only required field. It is used for a
   member with no recorded attendance. You can also write an **Overall Shift
   Narrative** about the shift as a whole.
4. Check each member's **Hours** and **Calls**. The hours are filled in from
   their attendance, and the calls from the shift's call log or its close-out.
   Change either if it is wrong, and your figure is the one saved.
5. For each **trainee**, select **Evaluate** to open their panel. Depending on
   your department's settings, it holds:
   - remarks for that trainee;
   - a performance rating, on the department's scale;
   - areas of strength and areas for improvement;
   - skills observed, each with a 1–5 score; and
   - tasks performed.
6. **Other crew members** (not in a training program) get a **Remarks
   (optional)** box only. They still get hours and calls credit, but no
   evaluation.
7. Untick anyone who was not really on the shift.
8. Select **Submit Reports (N)** to file them all, or **Save as Draft** to
   finish later.

![The batch shift-report form: shared hours and calls, the whole crew, and one trainee's evaluation open](./images/03-63-batch-report-form.png)

A message confirms how many reports were created. Crew who already have a
report for that shift show **Already reported** and are skipped, not
duplicated. The message says how many were skipped.

**Who counts as a trainee.** A member in an active training program, as long
as **Include Training Evaluations** is on in the settings. If it is off,
nobody gets the evaluation panel.

**If your department has reports filed by the officer on the rig,** the list
only offers shifts where you were the Shift Officer.

#### Skills and tasks for the apparatus

The **Skills Observed** list matches the shift's apparatus type. A ladder crew
is asked about aerial placement and forcible entry. A medic crew is asked
about patient assessment and airway management. If no list is set up for that
apparatus type, the department's general list is used.

**Adding a task.** Select **+ Add** beside **Tasks Performed**. A new row is
added with the next task from the apparatus type's list already filled in. Add
another and you get the next one. The name is an ordinary text box, so type
over it to record a task the list does not include.

In the picture above, the filled-in row at the foot of the panel reads
"Aerial inspection", the first task in that department's ladder list.

#### Score Labels

Selecting a skill marks it as observed, and a **Score:** row of five numbered
buttons appears under it. Scoring is optional. Select a chosen score again to
clear it.

The buttons show numbers, not words. The label for the score you pick appears
beside the row, and hovering over a button shows its label. Until your
department saves its own labels, they are:

| Score | Label          |
| ----- | -------------- |
| 1     | Unsatisfactory |
| 2     | Developing     |
| 3     | Competent      |
| 4     | Proficient     |
| 5     | Exemplary      |

A department that has set its own labels in **Shift Reports settings → Rating
Scale** sees its own wording everywhere the scale appears.

![Skills Observed: three skills scored 1-5, each showing the department's label for the score chosen](./images/03-64-skill-score-buttons.png)

**Where skill scores go.** Scores are saved on the report and shown wherever
the report is read. A score also counts in the Training module (as a skill
check-off, in the competency history and in program progress) when the
skill's name matches a skill under **Training Administration > Evaluations >
Skill Evaluations**. A skill with no match stays on the report only. See
[Skill Linkage Status in Settings](#skill-linkage-status-in-settings).

#### Drafts

**Save as Draft** keeps reports in the **Drafts** view.

- Drafts give no training credit.
- You can come back and finish them at any time.
- Credit is applied when the report is submitted (or approved, if your
  department requires review).
- In the Drafts view, **Submit All Drafts** files every draft of yours at once.
  When the list also holds other officers' drafts, the button reads **Submit My
  Drafts (N)**. A
  message says how many were submitted.

Drafts are also made automatically when a shift is closed out. See
[What happens when you close out](#what-happens-when-you-close-out).

#### Writing reports: what if …?

| What happened                                                                         | What it means / what to do                                                                                                                                                                                |
| ------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The crew mixes trainees and other members                                             | Other members get hours and calls only, with no evaluation                                                                                                                                                |
| Some crew already have a report for this shift                                        | They show **Already reported** and are skipped                                                                                                                                                            |
| Every optional section is turned off in settings                                      | Only the core fields remain: member, shift, hours and calls                                                                                                                                               |
| The shift has no apparatus, or its type has no list                                   | The department's general skills and tasks are used                                                                                                                                                        |
| The report date does not match the shift's date                                       | Refused: "Report date does not match the linked shift date"                                                                                                                                               |
| The member has no attendance or assignment on the shift                               | Refused: "Trainee has no attendance or assignment record for this shift"                                                                                                                                  |
| The member has no attendance, and declined, cancelled or was a no-show for their seat | Refused with the same message _(2026-12-01)_. Before, the report gave them attendance from the seat they gave up, which then counted toward shift requirements and hours                                  |
| The shift is already closed out, and a member who held a seat has no attendance       | No report can be filed for them _(2026-12-22)_. Their row says why and has no tick box. If they worked the shift, reopen it and correct its close-out, then file the report                               |
| No crew loads                                                                         | Select **Retry** or **Refresh**                                                                                                                                                                           |
| You pick a second shift before the first one's crew has loaded                        | Only the shift you picked last fills the crew list _(2026-12-01)_. Before, the first shift's crew could appear under the second, every one was skipped as **Already reported**, and the draft was deleted |
| You change a member's **Hours**                                                       | Their report keeps your figure _(2026-12-22)_, as it keeps a changed call count. Their attendance on the shift is not changed. **Hours on Shift** at the top does not replace anyone's recorded hours     |

### Working Offline

Shift reports are built to survive a poor signal.

**Your work is saved on the device as you type.** This covers the shift you
picked, all the fields, who is ticked, each trainee's evaluation, each
member's calls and the remarks. If the connection drops, the tab closes or the
browser crashes, open the same shift again and your work comes back.

**Going to a shift evaluation and back keeps it all** _(2026-11-14)_. The
report also saves the moment you leave it, for example by following a
trainee's evaluation link. Coming back restores every trainee's rating, notes,
skills and tasks, and each member's calls, not just the crew and the
narrative. Crew no longer on the shift are skipped.

- The device keeps up to 20 saved forms. When there are more, the oldest is
  removed.
- A saved form is kept for 24 hours, then discarded.
- **Signing out clears saved forms from the device.** This protects shared
  station computers.

**Submitting with no signal.** If you select **Submit** while offline, the
reports are held on the device:

1. A message says: "You're offline — the report is saved and will be sent
   automatically when you're back online".
2. A banner shows "You're offline. Reports are saved on this device and sent
   automatically when you're back online." with **(N pending)**.
3. When the signal returns, a banner reads "Syncing N queued reports…".
4. A message confirms "Synced N offline reports".

**Save as Draft** needs a connection. Only submitting can be held offline.

![The Shift Reports tab offline banner: reports are saved on this device and sent automatically when you're back online](./images/03-63-offline-banner.png)

Held reports are not listed one by one. The banner count is how you know they
are waiting.

> **Important.** Do not sign out while reports are waiting to be sent. Signing
> out removes them from the device, and they are lost. Only the member who
> wrote them can send them; another member signing in on the same device does
> not.

#### Offline: what if …?

| What happened                                  | What it means / what to do                                   |
| ---------------------------------------------- | ------------------------------------------------------------ |
| The browser closed with an unsent form         | Open the same shift within 24 hours and your work comes back |
| A 21st form is saved on the device             | The oldest saved form is removed                             |
| The signal returns with reports waiting        | They send automatically. No duplicates are created           |
| The same shift is submitted online and offline | The second set is skipped as already reported                |

### Reviewing Shift Reports

<!-- video: 16-reports-01-batch.mp4 -->
<!-- /video -->

If your department requires review, reports wait for a reviewer before the
member can see them. Reviewers are officers who can manage training records.
Training credit is given only when a report is approved.

A reviewer who holds the review role but cannot manage training records does
not see reports they filed themselves, in the queue or anywhere else, and
cannot review them _(2026-11-15)_. Someone else reviews those. Such a
reviewer can review only reports that are pending review or flagged; a draft
or an approved report is refused with "This report is not awaiting review".

#### Reviewing one report

Open a report and select review to open the review window. It shows the whole
report:

- hours on shift, calls and call types (a type run more than once is shown
  once with a count, such as "EMS ×2");
- the performance rating (with your department's labels);
- areas of strength and improvement;
- the officer's narrative;
- skills observed, with scores and notes;
- tasks performed;
- the member's comments, if they have acknowledged it; and
- program requirements it moved forward, if linked to a program.

Below the report are:

- **Redact Fields (clear before approving).** Tick any of these to remove
  them: the rating, Areas of Strength, Areas for Improvement, Officer
  Narrative and Skills Observed. They are removed only when you approve;
  flagging leaves the report as it was written.
- **Reviewer Comment.** "Visible to the officer who filed the report. Not shown
  to the trainee." The box is labelled for screen readers too _(2026-12-01)_.
- Three buttons: **Cancel**, **Flag for Revision** and **Approve**.

The window is taller than the screen, so scroll down to reach the controls.

![The review modal scrolled to its foot: the redaction choices, the reviewer comment box, and Flag for Revision and Approve](./images/03-65-review-modal-full.png)

> **Important.** Redacting a field **deletes it from the report**. It is gone
> for everyone, including officers and the printed copy, not just hidden from
> the member.

**Flagging needs a comment.** If you select **Flag for Revision** with no
comment, a message asks you to add one. The filing officer is notified that
the report was flagged, with your comment. The member is not shown the
comment.

**Approving** sends the member a notification that the report is ready to read
and acknowledge. If the rating is low or the report names areas for
improvement, the training officers are told too, however the report was
released: filed directly, finished from a draft, or approved in review.

#### Batch Review

You can review several reports at once in the **Review Queue** or **Flagged**
view. The batch bar appears when the list has more than one report.

1. Tick each report you want, or use **Select all (N)**.
2. The bar shows "N selected" and the actions:
   - in the Review Queue: **Flag Selected** and **Approve Selected**;
   - in Flagged: **Approve Selected**.
3. Type a comment in the box under the bar. It applies to every selected
   report. A comment is **required to flag**. Approving without one is fine.
4. Select the action. There is no confirmation step. A message says how many
   were reviewed.

You can review up to 100 reports in one batch. If some fail, the others are
still reviewed.

![The Review Queue with several reports selected and the batch approve and flag actions above them](./images/03-61-review-queue-batch.png)

> **Tip:** Batch review cannot redact fields. For a report that needs a field
> removed, review it on its own.

#### Flagged Reports View

The **Flagged** view lists every flagged report. Each card has a red
**Flagged** badge, the filing officer and the reviewer.

- **Open a card to see why.** The reason is under the report, in **Reviewer
  Comment — Flagged**. Below it, **Review History** lists every review with
  its date and note.
- If the reviewer left no comment, the card says instead: "This report is
  flagged. Review it again to approve it or add notes."
- **Re-Review Report**, at the foot of the opened card, reopens the review
  window. Approve it, or flag it again with a new note.
- Approving a flagged report gives the training credit, if it is linked to a
  program.

**When a report of yours is flagged**, you get a notice with the reviewer's
comment. Select it to open the report, then **Revise Report**. Change what the
comment asks for and select **Save and Send for Review**; the report goes back
to **Pending Review**.

The reason and the **Re-Review Report** button are inside the opened card in
every view, not only in Flagged.

**Flagged stays available when review is turned off.** If any flagged reports
remain after an administrator turns review off, officers still see the
**Flagged** view until they are cleared. It stays while you are in it, even
after you clear the last one.

![The Flagged view: two reports, one expanded to its reviewer's reason and Re-Review Report button](./images/03-62-flagged-queue.png)

#### Reviewing: what if …?

| What happened                                 | What it means / what to do                                                                                      |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| You try to flag without a comment             | A message asks for one. Nothing is flagged until you add it                                                     |
| You select more than 100 reports in a batch   | Refused. Review them in smaller groups                                                                          |
| Some reports in a batch fail                  | The rest are still reviewed                                                                                     |
| A flagged report is approved                  | Training credit is applied, if it is linked to a program                                                        |
| An approved report is flagged                 | _(2026-12-22)_ The training credit it gave is taken back until it is approved again                             |
| Two reviewers approve the same report at once | _(2026-12-07)_ It is approved once and the training credit is counted once. Before, both approvals could add it |

**Flagging a report that is already approved** hides it from the member and
takes back the training credit it gave _(2026-12-22)_. Approving it again
returns the credit, once.

### Printing a Shift Report

1. On **Shift Reports**, find the report.
2. Open its card and select **Print Report** at the foot of the opened card.
   There is no print button on the closed card.
3. The print page opens. Your browser's print window opens on its own a moment
   later.
4. Choose your printer and print. The app's menus are left off the printed
   page.

The sheet is formatted for letter-size paper (8.5 × 11 inches).

![The print layout of a shift report: its sections, the skills and tasks tables, and the two signature lines](./images/03-66-print-report.png)

**What the printed report includes:**

- **Header:** "Shift Completion Report", the report's reference, the date it
  was filed and its review status. It does not show your department's name or
  logo.
- **Shift:** the shift date only. Start and end times, apparatus and station
  are not printed.
- **People:** the member and the filing officer, by name. Ranks are not
  printed.
- **Performance:** hours, calls, call types, and the rating as a number such as
  "3 / 5". The rating's word label is not printed.
- **Assessment:** areas of strength, areas for improvement and the officer's
  narrative.
- **Skills Observed:** a table of skill, score out of five and comment.
- **Tasks Performed:** a table of task and description.
- **Signature lines:** one for the filing officer, and one headed **Member
  Acknowledgment**. It reads **(Pending)** until the member acknowledges the
  report in the app.
- **Reviewed by:** the reviewer's name, if reviewed.

| What happened                             | What it means / what to do                                     |
| ----------------------------------------- | -------------------------------------------------------------- |
| A field was redacted at review            | It is not printed, because it no longer exists on the report   |
| Optional sections are empty or turned off | Those sections are left off the sheet                          |
| Your browser blocks the print window      | The page stays open. Press Ctrl+P (or Cmd+P on a Mac) to print |

### Shift Reports Settings

Administrators set up shift reports under **Scheduling Settings → Shift
Reports**. This links Scheduling to the Training module and controls how
officers file reports.

Pick one section at a time from the list. There are seven:

| Section                 | What it controls                                          |
| ----------------------- | --------------------------------------------------------- |
| **What's turned on**    | Whether shift reports and training evaluations are on     |
| **Filing & Validation** | Who files reports, and the post-shift reminder            |
| **Feedback Defaults**   | The general lists of call types, skills and tasks         |
| **Apparatus Skills**    | Skills and tasks for each apparatus type                  |
| **Form Sections**       | Which optional parts the report form shows                |
| **Review Workflow**     | Whether reports need approval before the member sees them |
| **Rating Scale**        | The rating's name, style and levels                       |

#### What's turned on

- **Enable Shift Reports.** Lets officers file reports. Every crew member gets
  hours and call credit. Turning it off hides the Shift Reports tab.
- **Include Training Evaluations.** Gives trainees the fuller evaluation
  panel. Needs the Training module.

#### Filing & Validation

| Setting                                         | Starts as | What it does                                                                                                                                            |
| ----------------------------------------------- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Reports are filed by the officer on the rig** | Off       | Only the shift's Shift Officer can file its reports, and close-out drafts go to them. A shift with no Shift Officer can't have reports until one is set |
| **Enable post-shift validation**                | On        | Sends the Shift Officer a reminder after the shift ends, to check the records and close it out                                                          |
| **Require officer shift completion report**     | Off       | Each trainee needs a report before the shift can be closed out (see the note below)                                                                     |
| **Validation window (hours after shift end)**   | 2         | How long after a shift ends it still gets a reminder. From 1 to 24 hours                                                                                |

> **Require officer shift completion report** blocks close-out while any member
> in a training seat on the shift has no shift completion report for it, and
> the close-out screen names them. A shift with no training seats closes as
> normal. The reminder also says a report is required. A shift officer has to
> file the reports first; an officer with **Manage schedules** can tick **Close
> out anyway** and give a reason, which goes on the record. The box only
> applies while **Enable post-shift validation** is on.
>
> A trainee whose program has a required shift evaluation form blocks
> close-out the same way until the evaluation is submitted. The close-out
> screen lists them under _"A shift evaluation is still needed for:"_ with
> **Open the shift report to fill them in**. See
> [Training > Shift Evaluations](./02-training.md#shift-evaluations-2026-10-31--11-01).
>
> **Who counts as crew for this** _(2026-11-14)_: only members whose
> assignment is **Assigned** or **Confirmed**. A trainee marked **No-show**,
> or still **Pending**, no longer blocks close-out, is not written a draft
> report, and is not owed a shift evaluation for a shift they did not work.
> Declined and cancelled members were already left out. The Shift Completion
> Report still lists pending members, so you can file for one who did work.
>
> **Evaluations already submitted** _(2026-11-16)_: taking a member off the
> shift, or marking them **No-show**, takes back the program credit that
> shift's evaluation gave them. Once the shift's end time passes, which
> evaluations it needs is fixed, so changing evaluation settings or a member's
> program afterwards does not hold up its close-out. See
> [Shift Evaluations](./02-training.md#shift-evaluations-2026-10-31--11-01).

The reminder goes only to shifts that have a Shift Officer. In departments
that record a call count at close-out, it also asks the officer to record the
number of calls.

#### Feedback Defaults

The general lists of call types, skills and tasks. These are used when a
shift's apparatus type has no list of its own. Save with **Save Training
Defaults**.

#### Apparatus Skills

Lists of skills and tasks for each apparatus type. These replace the general
lists on reports for shifts with that apparatus.

1. Pick an apparatus type from the row of buttons. The row lists your
   department's active apparatus types and some built-in examples. Each button
   shows how many skills and tasks it has. One type is shown at a time.
2. See the skills and tasks for that type.
3. Add one by typing it and selecting **+ Add**. You can also copy from the
   general lists.
4. Rename one with the pencil, or remove it with **×**.
5. Select **Save Apparatus Skills & Tasks**. This section has its own save
   button.

![Shift Reports settings Apparatus Skills, showing the skills and tasks tracked for Engine](./images/03-36-settings-apparatus-skills.png)

**How this reaches the report form.** An officer opens a report for an engine
shift. **Skills Observed** offers engine skills (pump operations, hose
deployment and so on), and **Tasks Performed** offers engine tasks. If the
shift has no apparatus, or the type has no list, the general lists are used.

#### Skill Linkage Status in Settings

Each skill under **Apparatus Skills** has a coloured tag:

- **Green**: the name matches a skill under **Training Administration > Evaluations >
  Skill Evaluations**. Scores count toward competency, check-offs and program
  progress.
- **Amber**: no match. The skill is recorded on reports but goes no further.

A key below the list explains the colours. It only appears once your
department has at least one skill evaluation set up.

**To turn a tag green,** add the skill under **Training Administration > Evaluations >
Skill Evaluations** with exactly the same name. Capital letters do not matter, so
"Pump Operations" and "pump operations" match. "Pump ops" does not. See
[Skill Evaluations](./02-training.md#skill-evaluations) in the
training guide.

#### Form Sections

Choose which optional sections appear on the report form. Each is a checkbox,
and all start ticked. A change saves as soon as you tick or untick it.

| Section                   | What officers see                   |
| ------------------------- | ----------------------------------- |
| **Performance Rating**    | Stars or labelled buttons           |
| **Areas of Strength**     | A box for what went well            |
| **Areas for Improvement** | A box for what to work on           |
| **Officer Narrative**     | A longer written assessment         |
| **Call / Incident Types** | A choice of call types responded to |
| **Skills Observed**       | A list of skills, each with a score |
| **Tasks Performed**       | A list of tasks completed           |

The core fields (member, date and hours) are always shown.

![Shift Reports settings Form Sections, toggling which parts of the report form appear](./images/03-35-settings-form-sections.png)

**When to turn sections off:**

- A small department may not need detailed skills tracking. Turn off
  **Skills Observed** and **Tasks Performed**.
- A department that does not track call types separately can turn off
  **Call / Incident Types**.
- A department with a separate evaluation system can turn off **Performance
  Rating**.

A section that is off disappears from the form completely. Officers cannot
enter anything in it.

#### Review Workflow

**Require report review before trainee visibility.** When on, reports must be
approved before the member can see them, and the **Review Queue** view
appears.

**Reviewer role** _(2026-10-31)_ appears once review is required. Choose
**Training Officer**, **Captain** or **Chief**. Members holding that position or
rank can review reports, in addition to anyone who can manage training. Chief
covers the fire chief, deputy chief and assistant chief positions. A member who
reviews by role sees the **Review Queue** and **Flagged** views on Shift
Reports, but not reports about themselves, which someone else reviews.

#### Rating Scale

| Setting           | Starts as            | What it does                                                                            |
| ----------------- | -------------------- | --------------------------------------------------------------------------------------- |
| **Field label**   | "Performance Rating" | The name shown above the rating                                                         |
| **Display style** | **Stars (1-5)**      | Choose **Stars (1-5)** or **Labeled Bubbles**                                           |
| **Rating levels** | Five levels          | A name for each level. Add, remove and rename, from two to five levels. Numbered from 1 |

The level names only appear when you choose **Labeled Bubbles**. Select
**Save Rating Scale** to save this section.

![Shift Reports settings Rating Scale, choosing the scale style and its per-level labels](./images/03-37-settings-rating-scale.png)

> **What if we never save a rating scale?** The report form uses its built-in
> labels: Unsatisfactory, Developing, Competent, Proficient, Exemplary. The
> settings editor starts from the same names.

#### Settings: what if …?

| What happened                               | What it means / what to do                                                  |
| ------------------------------------------- | --------------------------------------------------------------------------- |
| Every form section is turned off            | Core fields (member, date, hours, calls) remain. Reports can still be filed |
| An apparatus type has no skills listed      | The general skills are used. If those are empty too, the section is empty   |
| A draft is saved with fields missing        | It saves. Required fields are only checked when you submit                  |
| **Labeled Bubbles** with no level names     | Levels show as "Level 1" to "Level 5"                                       |
| A member was assigned but has no attendance | Their hours start at zero. Type the hours in                                |

---

## How Shift Hours Feed Training Compliance

Shift attendance feeds the Training module in two separate ways. Knowing which
is which explains why accurate attendance, prompt close-outs and filed shift
reports all matter.

### Path 1: Department-wide compliance

This is the compliance matrix, My Training and the
[Compliance Report](#compliance-report) above.

| Requirement type | What counts toward it                                                                                                                               |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Shifts**       | Closed-out shifts the member attended, plus counted outside shifts, if **Shift attendance satisfies this requirement** is ticked (it is by default) |
| **Hours**        | Training records. Shift hours count only on the Scheduling **Shift Compliance** report, and only if the box is ticked                               |
| **Calls**        | Training records, not the shift call log                                                                                                            |

For a shift to count toward a shifts requirement:

1. **The member must have attendance on the shift.** A shift with no check-in
   (and no hours entered at close-out) gives nothing.
2. **An officer must close out the shift.** Attendance on a shift that is not
   closed out does not count.
3. **The requirement must be active**, and the shift must fall inside its
   period.
4. **It must be a duty shift.** Since 2026-11-24 a community outreach signup
   sheet never counts toward a shifts requirement, or toward shift hours on
   the Shift Compliance report; its time is credited as outreach hours through
   the event instead (see
   [An outreach sheet is named by its event](#open-shifts)).

### Path 2: Training program progress

A member in a training program moves forward through **shift reports**, not
through raw attendance. When a shift report is approved (straight away, or
after review if your department requires it), it adds to the member's program
requirements:

| Program requirement | What one approved report adds                                                                                         |
| ------------------- | --------------------------------------------------------------------------------------------------------------------- |
| **Shifts**          | 1 shift                                                                                                               |
| **Hours**           | The report's hours on shift                                                                                           |
| **Calls**           | The report's calls. If the requirement names call types, only matching calls count; calls saved without a type do not |
| **Skills**          | Skills on the report that match the program's skill evaluations                                                       |

Drafts and reports still waiting for review add nothing until approved.

The whole flow:

```
Members check in and out
    ↓
Officer closes out the shift  →  Shifts requirements count it
    ↓
Officer files shift reports (drafts are made for trainees at close-out)
    ↓
Report approved  →  Training program requirements move forward
```

### Leave of Absence Adjustments

When a member has an active leave of absence, shift requirements are reduced
the same way as training hours:

```
adjusted target = base target × (active months ÷ total months)
```

For example, take a requirement of 8 shifts per quarter. A member with 1 month
of leave has 2 active months out of 3. The target becomes 8 × 2/3 = 5.33.
Because shifts are whole, the target is **rounded down** _(2026-11-02)_: the
member needs **5 shifts**. (Before 2026-11-02 the member needed 6.)

How much of a month that leave covers only partly is excused is the training
department's **Months on leave** setting _(2026-11-02)_. By default any day of
leave excuses the whole month; the two 15-day rules excuse it by share or by
half. This report and the Training screens use the same rule, so a month reads
the same on both. See
[Training > Months on leave](./02-training.md#months-on-leave-the-department-rule-2026-11-02).

> For full details on leave adjustments, see
> [Membership > Leave of Absence](./01-membership.md#leave-of-absence) and
> [Training > Compliance Matrix](./02-training.md#compliance-matrix).

**Who is away this month** _(2026-11-22)_. Officers who manage leave can see
the whole department's leave on one month's calendar: **Leave Requests →
Calendar** shows who is on recorded leave and whose request is still waiting
(marked **(requested)**), which is worth checking before you build next
month's schedule. **Export leave records** under it downloads the same records
as a CSV. See
[Membership > Leave of Absence](./01-membership.md#leave-of-absence).

---

## Equipment Checks

An equipment check is a walk around a truck, or through a kit, with a list.
The crew answers each item. The Logbook files the answers as a signed report,
marks anything that failed, and tells the people who fix or restock it.

Equipment checklists are part of the **Inventory** module, because a checklist
is a list of inventory items. Your department must have Inventory turned on to
use them. Crews still reach their checks from their shift, as described below.

This section is in three parts:

1. [Doing your shift checks](#doing-your-shift-checks): for every crew member.
2. [Supply tracking](#supply-tracking-keeping-the-truck-and-the-shelf-in-step):
   what is on each truck, and restocking it.
3. [Building a check template](#building-a-check-template) and
   [reports](#for-officers-reports): for officers and the quartermaster.

### Where Equipment Checks Live

| Screen                    | Where to find it                                                                      | Who can open it                                                                         |
| ------------------------- | ------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| **My Checklists**         | Menu: **Operations → My Checklists**                                                  | Every member                                                                            |
| **Apparatus Inventory**   | Menu: **Operations → Apparatus Inventory**                                            | Every member who can submit equipment checks (the default member position can)          |
| **Fleet Readiness**       | Menu: **Operations → Fleet Readiness**                                                | Officers who can view equipment check results, and scheduling managers                  |
| **Equipment Checklists**  | **Administration → Inventory Administration**, then the **Equipment Checklists** card | Officers who can create and edit equipment check templates, including the Quartermaster |
| **Check Reports**         | **Inventory Administration**, **Check Reports** card                                  | Officers who can view equipment check results                                           |
| **Expiring on Apparatus** | **Inventory Administration**, **Expiring on Apparatus** card                          | Officers who can view equipment check results, and inventory managers                   |

The full list of checklist screens and who can open each one is in the
Inventory guide, under
[Equipment Checklists](./05-inventory.md#equipment-checklists).
The settings that decide when crews are prompted, and how early or late a
member may check in, are under
[Checklist Settings](./05-inventory.md#checklist-settings).

---

### Doing Your Shift Checks

#### Opening a check

Open **Operations → My Checklists**. The page is headed **My Equipment
Checklists**. It lists the checks you owe under **Due now and coming up**,
soonest first.

You can also get there from your shift:

- After you check in, the check-in screen offers **Start-of-shift checklist**
  when one is outstanding, and **Open today's checklists**.
- The shift's detail panel offers **Complete Checklists** while any check is
  still open.

Both take you to My Checklists with that shift's checks at the top.

On a phone the list is compact: one row per checklist under a heading for each
day (**Today**, **Tomorrow**, then the date). A day is marked overdue once one
of its shifts has ended with a check still unfiled, and you can still start
that check from it. An overnight shift is not overdue at midnight: its
end-of-shift check stays under the day the shift started, unmarked, until the
shift ends. A missed check stays on your list for seven days; after that it
drops off your list, though the fleet board and compliance report still count
it. **Unscheduled checklist** sits beside
the title (shortened to **Unscheduled**), and **Apparatus Inventory** and
**Manage Templates** (shown only to those who manage checklists) fold into a
**⋯** menu. Completed checklists are grouped
by the day checked. The **All / Start / End** filter is gone; every row carries
its own **Start** or **End** badge. On a laptop the cards below are unchanged.

![My Checklists on a phone: day headings with the overdue marker, each row's Start or End badge, and the ⋯ menu open over Apparatus Inventory](./images/03-126-my-checklists-phone.png)

Each card shows:

- the truck, and whether it is a **Start of shift** or **End of shift** check;
- the shift date, with a label such as **Today**, **Tomorrow** or **2 days ago**;
- how many items are answered, with a progress bar; and
- a status: **Not Started**, **In Progress** (with a percentage), **Passed** or
  **Failed**.

The button follows the status:

| Card shows                   | Button                                   |
| ---------------------------- | ---------------------------------------- |
| Not started                  | **Open checklist**                       |
| Part answered                | **Continue checklist**                   |
| Already filed for this shift | **Submitted for this shift** (no button) |

Your finished checks are under **Completed checklists** at the bottom.

If nothing is due, the page says: _"Nothing to check right now. When one of
your shifts has an equipment checklist, it will show up here. If you expected
one, ask your shift officer."_

_(2026-11-30)_ If your checks could not be loaded, the page says instead:
_"Your checklists could not be loaded, so a check may be due that is not shown
here."_ with **Try again**. Do not take that as nothing due. Before, a failed
load showed "Nothing to check right now", and crews skipped the shift check.

**Which checks you see.** A checklist can be set for the whole crew or for
certain seats only. If it names seats, such as Driver/Operator, only members
in those seats see it.

#### Checks without a shift

You do not need a shift to run a check. Select **Unscheduled checklist** at the
top of My Checklists. It offers every published checklist. If trucks share the
one you pick, it asks **Which apparatus?** _(2026-12-22)_. The check is saved
with no shift attached, and it still counts in the reports.

_(2026-11-30)_ If **Submit** says _"Could not submit the check. Try again."_,
submitting again with the same answers no longer files a second check when the
first one had in fact reached the server. If you leave the form before
retrying, look in your check log first: reopening starts a new submission.

#### The check form

The form is one page you scroll. Each compartment has a heading, and any
compartment stored inside another appears under its parent. A **section
header** shows as a bold label for grouping. It has no pass or fail buttons and
does not count towards your progress.

A **statement** is text for you to read, such as "Verify all compartment doors
are secure before moving apparatus". You do not answer it, and it is not
scored.

![The flat check form on a phone: a compartment heading, a bold section header beneath it, and the items it groups](./images/03-73-flat-check-form-header.png)

#### Answering each item

Every item asks for one of five kinds of answer:

| Type         | What you do                                                                      | What passing means                                                                                                                                   |
| ------------ | -------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Function** | Select **Pass** or **Fail**                                                      | It works. Selecting an answer moves you straight on to the next item                                                                                 |
| **Count**    | Set the count with the stepper                                                   | The count is at or above its **Min to Pass**. Short of _par_ but at the minimum passes and becomes a restock line                                    |
| **Level**    | Enter the reading, then pass or fail                                             | The reading meets its minimum. An empty box means "not read yet", not zero. The reading is kept, so trends show                                      |
| **Expiry**   | Check the serial number, lot number and expiry date on record, then pass or fail | The date on record has not passed. Items close to their date show amber on every shift until they are replaced                                       |
| **Present**  | Select **Present** or **Absent**                                                 | It is on the truck. **Absent** fails the item without a note; it already says what is wrong. **Not on truck** and **Out of service** are not offered |

![The Utility 1 Walkaround check form on a phone: the Cab's Portable radio, Hand light and Traffic vest, each with Present and Absent buttons](./images/03-136-check-form-present.png)

For an item linked to the department's stock, the expiry date, lot and serial
number come from the stock records and you cannot change them on the check
form. To record a replacement, use **Swap** (below) or
[Apparatus Inventory](#apparatus-inventory-what-the-truck-is-carrying-right-now).

**Replaced an expiring item that is not linked to stock?** Select **Put in a
replacement? Record its date** and enter the date printed on the unit you put
aboard, and its lot number if you read one. The item then reads as in date and
passes. When you submit, the new date replaces the old one on the checklist,
and the checklist's change log records that you made the change. A date that
has already passed is refused.

![The Eyewash bottle Date line on a phone, expiring in ten days and not linked to stock: Put in a replacement opened to its Replacement expires and lot number boxes](./images/03-137-check-form-replacement-date.png)

**Items with no location.** Some items sit directly on the checklist rather
than in a compartment or bag, such as the radios or the map book. They appear
between the locations, wherever the checklist places them, with no heading of
their own.

**When an item fails.** After you select **Fail**, two more choices appear:

- **Not on truck**: it is not on this truck, or does not apply to it. This
  counts as answered, not as a failure. _(2026-12-22)_ It is offered only on
  optional items; a required item has to be checked.
- **Out of service**: it is on the truck but cannot be used. This counts as a
  failure.

Neither choice is offered on an expired item.

**A failure needs a note.** If you chose **Fail** or **Out of service**
yourself, you must say what is wrong before you can submit. The **Note** button
reads **Note required**, and the box asks _"What's wrong with it?
(required)"_. A failure that a count, a reading or an expiry date already
explains does not need a note.

**Photos.** Select **Note** on an item, then **Add photo (max 3)**. Each photo
can be up to 5 MB, in JPEG, PNG or WebP format. Select the **✕** on a photo to
remove it before you submit. Only the member who did the
check, or an officer who can edit checklists, can add photos to it.

![Check items on a phone: a quantity stepper, the note panel open with its photo button, and a pass/fail item below](./images/03-72-check-item-controls.png)

**Par, Min to Pass and Critical Min.** A count item can carry three numbers,
and they answer two different questions:

| Number           | What it does                                                                                                                                                 |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Par**          | What the truck should carry. A count below par shows **Restock _N_** and goes on the restock list. It does **not** fail the item                             |
| **Min to Pass**  | A count below it fails the item, shown as **Below minimum (_N_) — fails**                                                                                    |
| **Critical Min** | A count below it fails the item even when Min to Pass is blank, shows a red **CRITICAL — below minimum** warning, and alerts leadership in the failure email |

_(2026-12-22)_ A **required** count with neither number set fails at zero, because
a count of zero is how a crew says a required item is missing. A line whose par
is 0 is the exception.

For example, with par 10 and Min to Pass 6, a count of 8 passes and asks for 2
more; a count of 5 fails. With only a par of 10 set, a count of 3 still passes
and asks for 7. A count exactly at a minimum is not below it, and a count that
meets par is never critical.

**Count units.** A count item can say what is counted: each, rolls, boxes,
pairs, packs, bottles, or the department's own word, and the count reads with
it, for example "8/10 each". Count a partly used pack in the smaller unit (12
each rather than half a box). An item linked to an inventory item always counts
in that item's unit.

#### Counts carried over from last time

A count item opens showing **what the truck is carrying right now**. This
includes anything a crew recorded as used since the last check. It reads
against par with its unit, for example "2/4 Box".

A carried-over count is a starting point, not an answer. Every count item
opens unmarked. A line at the top of the form says: _"Counts are carried over
from the last recorded count. Change what is different — anything you leave
alone still needs a tap to confirm you looked."_ The line goes away once
nothing is left unconfirmed.

![The check form's carry-over banner above a compartment of quantity items, each reading against par with its unit and none yet marked](./images/03-70-check-form-carryover.png)

#### Confirm Counts vs. Set All to Par

A compartment with count items has two buttons. They say different things:

| Button             | What it records                                                     |
| ------------------ | ------------------------------------------------------------------- |
| **Confirm Counts** | "The numbers shown are right." It cannot record stock nobody has    |
| **Set All to Par** | "It is all full." It writes the par over whatever number is showing |

A compartment with no count items has **Pass All** instead.

**These buttons leave your findings alone** _(2026-12-23)_. An item you already
marked **Fail**, **Not on truck** or **Out of service** keeps that answer. So
does every **Level** item: nobody has read the gauge until you enter the
reading. The exception is a count that failed on its number, which is judged
again from the number. An intact seal follows the same rule.

**Set All to Par asks first** if it would raise any count. It names each item
and the change, for example `18 → 24`. Choose **Keep the counts** or **Yes,
they are full**. A compartment already at par does not ask.

The status always comes from the number. Confirming 18 of 24 files a
**failure** if the item's Min to Pass or Critical Min is above 18. Otherwise it
passes and asks for 6 more.

![The Set All to Par confirmation, naming each item it would raise and by how much](./images/03-71-set-all-to-par-confirm.png)

#### Sealed Containers

<!-- video: 8ak-seal-not-full-vertical.mp4 -->

> **Short:** [The Seal Says Nothing Was Touched — Not That It's Full](https://www.youtube.com/shorts/XEPGbCbuZPs)

<!-- /video -->

A drug bag, trauma kit or sealed pack can be marked as **closed with a numbered
tamper seal**. On the check, it shows a seal card:

1. Read the number on the tag and type it in.
2. If it matches the last check and that seal was intact, select **Seal intact
   — clear _N_ checks**. Every count inside is answered in one tap.
3. If there is no earlier seal to compare, or the number is different, or the
   last check found the seal broken, the button reads **Record seal**. The seal
   number is filed, and you count the contents by hand.
4. If the seal is broken or gone, select **Broken or missing** and count the
   contents.

Three rules keep this safe:

- **A seal clears counts, Function items and Present items** _(Present since
  2026-12-23)_. Expiry dates and readings still need checking, because they
  change while the bag is shut. So does a count nobody has recorded before.
  They stay on the form under **Still needs eyes on**.
- **A seal proves the bag is unchanged, not full.** It carries the last counts
  forward. A bag that was three short last time is still three short: the
  shortage goes on the restock list, and is filed as a failure if the count is
  below the item's minimum.
- **A bag inside a bag gets its own card.** A broken outer seal says nothing
  about an intact inner one.

_(2026-12-05)_ "The last check" here, and for any answer a new check opens
with from last time, is the check most recently **finished** on that truck and
checklist. A check that was started earlier but finished later now counts as
the later one, and a check done away from a shift that did not cover the whole
checklist is passed over. A checklist assigned to a vehicle type rather than to
one truck keeps this separately for each truck _(2026-12-22)_, so the numbers
and seals a check opens with are always this truck's.

![Two sealed bags on one check: the drug bag's tag matches the last count and offers Seal intact — clear 1 check; the trauma bag's number differs and offers only Record seal, so its contents are counted by hand](./images/19-40-seal-panel.png)

#### Swapping stock during a check

An item linked to inventory shows a **Swap** button. It takes fresh units off
the shelf and puts them on the truck.

- Any crew member can swap in fresh stock for an **expired** item, and say what
  happened to the old unit. They can also top up a **short** count, up to what
  is missing.
- Topping up an item that is neither expired nor short needs an officer who can
  edit checklists, or the quartermaster.

You can only replace a lot that is actually on that item.

#### Submitting

Select **Submit Report** at the bottom of the form.

- **Submit Report stays greyed out** until every _required_ item is answered.
  A line under it counts what is still outstanding. _(2026-12-22)_ The Logbook
  also refuses a check with a required item unanswered when it is sent, whichever
  screen it came from.
- **Optional items** can be skipped. If any are unanswered, The Logbook asks
  _"Submit an incomplete check?"_, says how many items are unchecked, and warns
  that the report will be filed as incomplete. Choose **Go back** or **Submit
  anyway**.

![The confirmation before filing an incomplete equipment check: how many of the items are unanswered, and the choice between going back and submitting anyway](./images/03-98-incomplete-check-warning.png)

**Only one check per checklist per shift.** Whoever on the crew files it first,
that is the check for the shift. A check already filed shows **Submitted for
this shift** on My Checklists.

![One submitted engine check read back on a phone: passed overall, who signed it, when, and every item in the order the checklist walks the truck](./images/03-80-submitted-check-phone.png)

#### Checks without signal

If you lose signal, the button reads **Save Offline**. The check is kept on
your phone and sent when the signal returns. The phone labels each check before
sending it. So a check sent twice (from a double tap, a dropped connection or
a resend after reconnecting) still files only once.

_(2026-12-05)_ The same holds with signal on a check that is not part of a
shift. If you select **Submit** and the answer never comes back, leave the
check and open it again: your answers are restored, and submitting them
unchanged files the check once, not twice. Change an answer first and it is
sent as a new check. A draft saved before this change does not carry the
label, so it is sent as a new check.

The time of the check, and whether any item had expired, are decided by The
Logbook when the check arrives, from the department's own records. A lot that
expires later does not change a check already filed.

#### Resuming In-Progress Checks

Your answers are saved on your phone as you go. If you leave the form part-way,
open the same check again and The Logbook restores them. A message says how
long ago they were saved and how many items are done.

A check filed incomplete shows **In Progress** on My Checklists, with its
percentage. To finish it:

1. Open **Operations → My Checklists**.
2. Select **Continue checklist** on the card. The form opens with your answers
   already filled in.
3. Answer what is left and submit.

_(2026-11-26)_ Answers you gave after the check was last filed are kept when
you select **Continue checklist**; before, the filed copy replaced them. A
count you have not answered is not recorded, even though its box shows a
number. Finishing the check sends the failure notice and sets or clears the
rig's **Deficiency** badge like any other check, and until you finish it you
still get the end-of-shift reminder.

Only the member who started a check, or an officer who manages checks, can
finish it. Everyone else on the crew sees **Started by** _member_ on the card
and no **Continue checklist** button.

_(2026-12-22)_ **If an officer edits the checklist while you are part-way
through**, you finish the version you started. It opens with the same questions
you were answering, and it can be filed even though the checklist is off the
shift until the officer publishes it again. A check saved offline is filed the
same way when you reconnect. What is on the truck, such as lots and dates, is
always today's. While the checklist is off the shift, answers saved on your
device are listed under **Unfinished on this device**: select **Continue
checklist** there to finish it.

![My Equipment Checklists: a part-answered check with its progress and Continue checklist button, a finished one reading Passed, and the untouched ones offering Open checklist](./images/03-99-checklists-resume.png)

> **What if the checklist changed while I was part-way through?** Answers to
> items that did not change are restored. A notice lists the items that were
> removed or changed, and you must check those again. Your old answers are never
> scored against questions that have since changed.

#### What makes an item fail

The Logbook marks some items failed whatever you selected:

- an item whose expiry date on record has passed;
- a count below its **Min to Pass** or **Critical Min**. A count short of par
  only goes on the restock list.

**The truck's deficiency flag.** When a check has any item failed or out of
service, officers are alerted and the truck is flagged with a **Deficiency**
badge. _(2026-12-22)_ This happens even if the check was filed incomplete or had
no shift. The flag clears only when every checklist's
latest check on that truck is free of open findings, as Fleet Readiness judges
it, so a pass on one checklist does not clear a failure on another. A checklist
the truck's crews are no longer given does not hold the flag up. A check filed incomplete with no failure leaves the flag as it was.
Logging a repair does not clear it.

**After a failed check** _(2026-12-30)_. The alert links to the rig's
**Findings** tab, where an officer can open a repair or take the rig out of
service. See
[After a Failed Check](./06-apparatus-facilities.md#after-a-failed-check-repair-or-out-of-service-2026-12-30).

#### Equipment Check Edge Cases

| What happened                                              | What it means / what to do                                                                       |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| No checklist covers the truck on your shift                | No checklist appears for that shift                                                              |
| The checklist names seats you don't hold                   | You don't see it. Members in those seats do                                                      |
| You marked an expired item **Pass**                        | It is filed as failed, with "expired" as the reason                                              |
| You entered a count below par, at or above its minimum     | It passes, and the shortfall goes on the restock list                                            |
| You entered a count below Min to Pass or Critical Min      | It is filed as failed. You cannot mark it **Pass**                                               |
| Every item passes                                          | The truck's deficiency flag clears, if it was set                                                |
| You try to open a check someone already filed              | My Checklists shows **Submitted for this shift**. Only one check per checklist per shift is kept |
| A checklist has only optional items, and you answered none | You can still submit, after confirming the warning                                               |

---

### Standalone Equipment Checks

A standalone check is any check run with no shift attached, for example,
after a call, or when a truck comes back from the shop. Any member who can
submit equipment checks can run one:

1. Open **Operations → My Checklists**.
2. Select **Unscheduled checklist**.
3. Pick the checklist. If it asks **Which apparatus?**, choose the truck.
4. Complete the check and submit.

The check is saved with no shift and still counts in the reports. A failed or
out-of-service item alerts officers, as on a shift check.

**Fleet Readiness** (for officers) shows each truck, its last check and
anything it is due or owes. Select a truck to see its outstanding checks,
findings and inventory. It does not start checks. Its own page points you to
My Checklists for that.

![Fleet Readiness listing each apparatus with its check status](./images/03-25-equipment-checks-tab.png)

---

### Supply Tracking: Keeping the Truck and the Shelf in Step

An equipment check is a scheduled pass over a whole truck that produces a
report. It is a poor fit for "we just used two of these at three in the
morning." Supply tracking covers that. It gives you two screens outside a
check, and keeps them and the check form telling the same story:

- **Apparatus Inventory**, where the crew records what they used; and
- **Expiring on Apparatus**, the supply officer's worklist.

> **Important.** Everything here depends on a checklist item being **linked to
> an inventory item**. An unlinked item has no expiry tracking, no lots, no
> ready stock and no restock reports. See
> [Linking a checklist item to the catalog](#linking-a-checklist-item-to-the-catalog).

#### Apparatus Inventory: what the truck is carrying, right now

Open **Operations → Apparatus Inventory** and pick a truck. You can also open it
from **Apparatus Inventory** at the top of My Checklists. Its subtitle reads:
_"Record what you used when you use it, and put fresh stock in the bracket. No
check required."_

You see the truck's tracked items compartment by compartment: what is aboard,
the lot and expiry date, and the ready stock on the shelf. **No check and no
shift are needed.** It is open to every member who can submit equipment checks;
the default member position can. Recording what you just used is crew work,
and it should not wait for an officer.

![Apparatus Inventory on a phone: counted positions with what is aboard against par, the short ones called out](./images/03-95-apparatus-inventory.png)

The header counts the truck three ways: how many items are **tracked**, how
many **need restock**, and how many are **expiring** (within 30 days).

Each item states its count, for example "2 of 2 Box aboard". An item under par
has an orange **Short** badge and an orange count, for example "18 of 24 Box
aboard". Other badges are **EXPIRED**, **Expiring** and **Needs restock**.

**On a phone** _(2026-10-14)_ each item stacks under 640 pixels wide: its name
and badges, then its details on one wrapped line, then the buttons. Each
location heading stays pinned under the app header as you scroll. The three
header counts (**expired**, **need restock**, **expiring**) are filter chips in
a sideways-scrolling row; tap one to see only those items, and a location with
nothing matching drops out. There is **no Save button**: every tap already
saves on its own, and a line under the list reads **Saving…**, then **All
changes saved**, or **Last change didn't save** if it failed (tap again).

![Apparatus Inventory on a phone with the need restock chip selected: the chip row under the header, and the location heading pinned under the app header above only the items that need restock](./images/03-125-apparatus-inventory-filtered.png)

The lot number shown is **the lot the date belongs to** (the one expiring
soonest), not the last one put aboard.

> **What if a truck shows nothing?** Tracked items come from a checklist set up
> for **that one truck**. A checklist that applies to every engine, by vehicle
> type, gives shifts their checks but stocks no particular truck. A truck with
> only type-wide checklists shows an empty inventory. The truck list shows the
> trucks in your Apparatus module.

Headers and statements do not appear here. They are checklist layout, not
things anyone stocks.

#### Recording what you used, and the report it raises

<!-- video: 8ab-tell-the-truck-vertical.mp4 -->

> **Short:** [You Used the Last One — Tell the Truck](https://www.youtube.com/shorts/ADV961569bM)

<!-- /video -->

Each item offers these actions:

| Action       | What it records                                                                                                                                                 | Who can use it                                                                                                      |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| **−**        | **You used one.** The count drops and a restock report goes up, so the supply officer sees the gap without anyone filling in a form                             | Crew                                                                                                                |
| **+**        | You put one back yourself                                                                                                                                       | Crew                                                                                                                |
| **Flag**     | On a counted item: damaged, contaminated, missing or recalled. It raises a restock report **without** changing the count; use **−** for units actually used     | Crew                                                                                                                |
| **Used**     | On an item with no count: report it used or pulled                                                                                                              | Crew                                                                                                                |
| **_N_ lots** | Opens the lots aboard. An item carrying lots shows this **instead of** the − and + buttons, because two units with two dates cannot move with one plus or minus | Crew                                                                                                                |
| **Swap**     | Takes units off a shelf lot and puts them on the truck. It suggests the shortfall, so filling a gap needs no arithmetic                                         | Crew, up to the shortfall on a counted item. Any other swap: officers who can edit checklists, or the quartermaster |
| **Undo**     | Withdraws a restock report without restocking                                                                                                                   | Officers who can edit checklists, or the quartermaster                                                              |

**Flag** and **Used** open a box for an optional note, such as "used two on a
call". The report shows who raised it, when, and the note. It appears on the
supply worklist next to the expiring items.

![The Flag sheet on a counted position: it raises the restock report with an optional note, leaving the count to the minus button](./images/03-60-report-used-sheet.png)

**A report clears only when the truck is back at par.** Two of four back is
still a truck two short, so the report stays open. When the count reaches par
(by **+**, a swap or a check), the report clears, along with the reporter's name
and note. An item with no par clears on any restock.

#### Lots Aboard

<!-- video: 8ae-lots-aboard-vertical.mp4 -->

> **Short:** [Three Boxes, Three Expiry Dates, One Bracket](https://www.youtube.com/shorts/7ShvvKNssAk)

<!-- /video -->

One item can carry units from several lots with different expiry dates. The
Logbook records each lot aboard separately:

- The item's **count** is the total of its lots.
- The item's **expiry date** is the earliest of them. Every screen shows that
  date, and the check's expiry verdict uses it.
- **Units used come off the soonest-expiring lot first.** That is the order a
  crew should draw from.
- **Lots with no date go last.**

![The lots-aboard sheet on a phone: two lots on one position, each with its own count and expiry](./images/03-96-lots-aboard-sheet.png)

The sheet lists lots soonest to expire first. On Apparatus Inventory:

- **Correct** fixes a lot that was miscounted or mistyped. It sets the count,
  lot number and expiry date together.
- **Remove** takes the lot off the truck.
- A lot counted down to nothing disappears on its own.

Any crew member can lower a lot's count or remove it. **Raising a count, or
changing a lot number or expiry date, needs an officer who can edit checklists,
or the quartermaster.** On the check form, the lots aboard are shown for
reference only.

#### Expiring on Apparatus: the supply officer's worklist

<!-- video: 04-chief-10-expiring.mp4 -->
<!-- /video -->

Open **Administration → Inventory Administration** and select **Expiring on Apparatus**.
A truck's own page also has **Open the supply worklist**.

The page lists items on the trucks that need attention: expiring, reported
used, or short of par, **with the ready replacement stock for each**. "Swap
it" and "order it" are different jobs, and this shows which each row is.

| Control    | Options                                       |
| ---------- | --------------------------------------------- |
| Look-ahead | 30 / 60 / 90 days                             |
| Filter     | All · Needs restock · Used or short · Expired |
| Sort       | Soonest expiry · By apparatus                 |

**Needs restock** shows only rows with no ready stock behind them.

Summary pills sit above the list: how many rows need attention, and how many
have ready stock. A third, red pill (**_N_ need restock**) appears only when
something has no ready stock. If you never see it, there is nothing you have to
order this week.

![Expiring on Apparatus: the summary pills, the 30, 60 and 90 day windows, the positions on the trucks that are expiring, reported used or short of par, and the stock room's expired, expiring and recalled lots beneath](./images/03-59-supply-worklist.png)

**Expired shelf stock is struck through and cannot be swapped.** Swapping it in
would fail the item on the next check. It is also left out of the ready-stock
count, so the count never hides a shortage.

#### Working from the item instead of the truck

The worklist answers "what is expiring on my trucks?" A recall, or a lot in
your hand, works the other way round. An inventory item's **Stock** tab lists
every truck and compartment that carries it, and what each one has aboard. See
[Inventory → Which trucks carry this item](./05-inventory.md#which-trucks-carry-this-item).

#### Alerts

Every Monday morning, The Logbook emails a **Supplies to Replace** alert to the
people who get the department's stock alerts. It covers both ends of the loop:

- items on the trucks expiring within 30 days;
- items a crew reported **used or pulled**;
- items counted **below par**; and
- shelf lots that are expiring.

The subject and opening line count each kind separately and name only the
kinds present, for example _"1 expiring on apparatus, 2 to restock on
apparatus, 1 stock lot expiring"_. Truck items are split into **On apparatus —
no replacement stock** (order these) and **On apparatus — replacement ready**
(swap these in).

The **Status** column says why each row is there:

| Row              | Status reads                                       |
| ---------------- | -------------------------------------------------- |
| Expiring         | The date, and the days left                        |
| Reported by crew | **Restock reported**, with the crew's note         |
| Short of par     | **Short**, with the count, such as "2 of 4 aboard" |

It is weekly on purpose. An item that has **already** expired fails its truck
on every check and is reported that way. This alert is for getting ahead of the
date.

#### Supply Tracking Edge Cases

| What happened                                               | What it means / what to do                                                                                                                           |
| ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Nobody has ever counted an item                             | It reads as not counted, and par stands in. It is _not_ shown as zero, which would make every untouched truck look stripped                          |
| A crew reports more used than the record held               | It takes what was there. The count never goes below zero                                                                                             |
| An item has units with no lot recorded, then a lot is added | The existing units get their own lot row first, so they do not vanish behind the new lot's count                                                     |
| A count comes out **over** the record                       | The extra units go in a row with no date. Nobody knows when found stock expires                                                                      |
| A count comes out **under** the record                      | The difference comes off the soonest-expiring lot first, like any use                                                                                |
| A lot is counted down to zero                               | The lot is removed, so a spent box stops setting the item's date                                                                                     |
| A restock puts the truck part-way back                      | The restock report **stays open**                                                                                                                    |
| A counted item is below par and nobody reported it          | It reaches the supply worklist anyway, with the numbers                                                                                              |
| Shelf stock has expired                                     | Left out of the ready-stock count, struck through, and **refused by the swap**                                                                       |
| Everything on an item has expired                           | It counts as **expired**, apart from _expiring_. Its count shows **red**: two of two expired units are still nothing a crew can use                  |
| A unit was replaced from stock The Logbook does not track   | Ask an officer or the quartermaster to correct the lot's date on Apparatus Inventory. Until then the old date stands, and the item fails every check |
| A checklist is cloned to a second truck                     | Each item's inventory link comes with it                                                                                                             |
| A shelf lot is deleted while units from it are on a truck   | The truck's record keeps its lot number and expiry date                                                                                              |
| A member can submit checks but cannot manage inventory      | They can record use, recount down, flag, and swap within the limits above. They cannot create a new catalog item from the quick-add bar              |

---

### Building a Check Template

<!-- video: 8ap-check-template-vertical.mp4 -->

> **Short:** [Build a Check Template in One List](https://www.youtube.com/shorts/ZigxePyvAjs)

<!-- /video -->

This part is for officers who can create and edit equipment check templates.
The seeded **Quartermaster** position can. Building a checklist does not, on
its own, let you see **Check Reports** or **Fleet Readiness**. Those need the
permission to view equipment check results.

Open **Administration → Inventory Administration** and select **Equipment Checklists**.
The list of checklists opens. Select **Create Template** to open the builder.
The same page has links to **Fleet readiness**, **Check log**, **Check
reports**, **Expiring on apparatus** and **Checklist settings**, for the
officers who can open them.

> **Important.** Editing a published checklist takes it **off every shift**
> until you publish it again. A banner says so, with **Publish now**. See
> [Inventory → Building a checklist](./05-inventory.md#building-a-checklist)
> for the full behaviour.

#### Which checklists a shift gets

The Logbook decides which checklists a shift carries in this order. The first
rule that applies wins.

1. **The shift template names them.** On a shift template, under the vehicle
   picker, tick the **Equipment checklists** that shifts from it should carry.
   Naming them **replaces** the truck's own. Crews see them in the order you
   ticked them, and the shift reminder follows that order. Leave them all
   unticked to keep using the truck's own.
2. **A checklist made for that one truck.** If any published checklist names
   the truck, the shift gets those.
3. **A checklist for the truck's type**, such as every engine. These apply only
   when step 2 finds none.

_(2026-11-30)_ The shift reminders now follow these rules for trucks set up in
the setup wizard too. Before, such a truck's start-of-shift reminder named
every type-wide checklist with that timing, the Ladder's on an Engine shift
for example, and the end-of-shift reminder listed them as outstanding though
the crew was never offered them.

> **Important: a truck's own checklist replaces its type's.** As soon as one
> truck has a published checklist of its own, every type-wide checklist stops
> applying to it. Say Medic 3 has its own supply check, and your department also
> runs an "Ambulance Close-Out" for every ambulance. Medic 3's crew see only the
> supply check. The close-out is still listed and still published, but never
> asked for on Medic 3. Give a truck with its own checklist the full set by name.

> **What if a shift template names checklists that are all unpublished?** The
> shift gets no checklists. The Logbook does not fall back to the truck's own.

#### Setting what a checklist applies to

Name the checklist. The **Applies to** chips beneath the name show its
settings. Select any chip to change them:

- **Timing:** **Start of shift** or **End of shift**.
- **Scope:** **Equipment Check**, **Vehicle Check** or **Combined**,
  optionally for one truck or for every truck of a type.
- **Seats:** **Whole crew**, unless you name seats; for example, only the
  Driver/Operator sees this checklist.
- **Description.**

#### The row is the editor

The builder is **one list, in the order a crew walks the truck**. Sections,
locations and items are all rows in it.

- **Add location** adds a physical area, such as "Officer Door Entry", "Pump
  Panel" or "Cab Interior". Adding the first location opens it ready for items.
- **Add section** adds a heading.
- To store one location inside another, use the **indent** button on its row
  ("Nest inside the location above"). To move a location a long way, use the
  move option in the row's actions menu.

Edit an item's **name**, **answer type** and **the number it is graded
against** right in the row. The five answer types are:

| In the row  | On the check form | What it records             | Example                 |
| ----------- | ----------------- | --------------------------- | ----------------------- |
| **Works**   | Function          | Pass / fail                 | "PA system"             |
| **Count**   | Count             | A quantity against a par    | "SCBA bottles — par 4"  |
| **Level**   | Level             | A reading against a minimum | "Fuel — gallons"        |
| **Date**    | Expiry            | The expiry date on record   | "EpiPen — exp: 2026-09" |
| **Present** | Present           | Present / absent            | "Wheel chocks"          |

The builder shows what each type stores beside its label. A **statement**
(text the crew reads) and a **section header** are layout rows, not checks.

Numbers keep their labels once they hold a value: "par 4" and "min 2" on a
count, "30 days" on an expiry warning. So two numbers side by side are never
confused.

Everything else sits behind a **disclosure on the row**: description, serial
and lot numbers, image, critical minimum and the inventory link. You never need
to open it to finish an item. You can fill a whole truck's names and answer
types without opening anything.

> **What if the numbers are out of order?** They should run Critical Min ≤
> Min to Pass ≤ Par. The item editor says so as soon as they do not, and when
> you publish, The Logbook lists the item in a **Publish with warnings?** box. You
> can go back and fix it, or publish anyway. Equal numbers are allowed.

![Equipment check template builder with the template header and sections](./images/03-22-equipment-check-builder.png)

#### Adding items

**One box per location.** Type an item and press **Enter**. Or paste a whole
list, one per line. A preview names every line and lets you set the answer
type for all of them at once.

The box also searches the inventory catalog as you type (see
[Linking a checklist item to the catalog](#linking-a-checklist-item-to-the-catalog)).

Drag a saved row by its handle to reorder it among the rows beside it. Tick
**Sealed** on a location that is a tamper-sealed bag or kit (see
[Sealed Containers](#sealed-containers)).

**Items directly on the checklist.** When you delete or move out the last item
in a group of items that sit directly on the checklist, the group goes too.
It has no heading, so there would be nothing left to find it by.

**Older "in place" checks.** Lines that asked the crew to "Confirm the item is
in place." were Works checks before the **Present** type existed. When a
checklist still has any, **Tools** offers **Switch "in place" checks to
Present** with the number found. It lists the lines first, and switches all of
them in one step. Other Works lines are never changed. The built-in vehicle
layouts and equipment kits already add these lines as **Present**.

#### Starting from a vehicle layout

On an empty checklist, a **How would you like to start?** card offers **Use a
vehicle layout**, **Import a list** and **Build from scratch**. **Use a vehicle
layout** appears on **Vehicle Check** and **Combined** checklists only.

It offers nine ready-made checks: Engine / Pumper, Ladder / Tower, Ambulance /
Rescue, Tanker / Water Tender, Rescue / Heavy Rescue, Brush / Wildland, Boat /
Watercraft, Utility / Command and Generic Vehicle. Each shows how many
locations and items it adds before you pick it. The picker replaces the card.

Inside a location, you can also add a ready-made **equipment kit**, such as an
SCBA kit or an AED.

![The vehicle preset picker listing each pre-built check with its section and item counts](./images/03-50-vehicle-preset-picker.png)

#### Publishing

Beside the checklist, a **Before publishing** list names each thing you must
fix, such as "A count check needs a par or a minimum to compare against".
Select an entry to jump to that row, open its location, and put your cursor in
the empty field.

On tablets and smaller laptops (narrower than 1440 pixels), the list is a bar
along the bottom of the checklist that opens as a sheet.

![The checklist builder on an unpublished checklist: the Cab location, two items placed directly on the checklist with no heading, Compartment 2 holding a Date line with no date, and the Before publishing list naming Burn kit needs an expiration date](./images/03-135-builder-publish-list.png)

#### The preview

The preview shows the checklist the way a crew will walk it.

- On screens **1440 pixels wide or more**, it sits beside the checklist and
  updates as you edit.
- On narrower screens (tablets, many laptops (a 1366-pixel screen included)
  and phones), select **Preview** to open it in a window.

On a phone, the builder uses compact rows, a full-height item editor and a
search-inventory add sheet.

> **Note.** The preview can also show a stop-by-stop walk of the truck. Crews
> do not see this yet. Their check form is the scrolling list described in
> [The check form](#the-check-form).

#### Linking a checklist item to the catalog

Supply tracking works only for items linked to an inventory item. There are two
ways to link them.

**1. While adding an item.** The add box searches the catalog as you type.
Pick a result to link it. The item takes the catalog's name, whether it is
counted, and whether it carries dated stock. Typing a name nobody stocks still
adds a plain checklist line; plenty of lines are not stock. If the catalog has
no exact match, the box offers **Create "_name_" in inventory**. That adds it to
the catalog and links it in one step. This option needs permission to manage
inventory.

![The template builder's quick-add bar, its catalog matches listed beneath and the create-in-inventory option under them](./images/03-69-catalog-quick-add.png)

**2. For a checklist you already have.** Open **Tools** in the builder's top
bar and select **Link to inventory (_linked_/_linkable_)**. Or select **link
the rest** beside the "_N_ of _M_ items linked to inventory" line. A dialog
proposes a catalog item for every unlinked item. Read down the list once and
apply it.

_(2026-12-05)_ If the proposals cannot be loaded, the dialog shows the error
with **Try again** instead of "Everything is already linked.", and the link
button stays at **Link 0 items**. Reopening the dialog starts afresh, so
proposals and ticks from the last time it was open are never applied.

![The bulk inventory-match dialog: coverage in the header, exact matches pre-selected, a close match left for the reader to decide](./images/03-68-inventory-match-dialog.png)

- **Only exact name matches are pre-selected.** A close match never is.
  "Oxygen Mask" scores high against both the adult and the child's mask, and
  picking the wrong one would put the wrong expiry on a truck.
- Items with nothing like them in the catalog are grouped in one panel at the
  bottom: "_N_ items have nothing like them in inventory". Add them to
  inventory, or leave them as plain lines if they are not stock.

#### Copying, bulk changes and drafts

- **Clone** (on the checklist list, or **Clone checklist** under **Tools**)
  makes an unpublished copy, with all its locations, items, section headers,
  critical minimums and inventory links.
- **Duplicating a location** makes an independent copy. Editing the copy does
  not change the original. _(2026-12-23)_ The locations stored inside it are
  copied too; before, a cabinet holding three bags was copied empty.
- **Bulk edit** saves every item you selected.
- **Bulk delete** is safe to retry. If it is sent twice (a weak connection, a
  double tap), the second one cannot delete rows you did not select.
- **A check already started keeps its version of the checklist.** If you change
  the checklist while someone is part-way through, they finish and file the
  version they started, including a question you have since deleted (see
  [Resuming In-Progress Checks](#resuming-in-progress-checks)). The next check
  uses your new version, once you publish it.

---

### For Officers: Reports

Open **Administration → Inventory Administration** and select **Check Reports**. Pick a
date range at the top. It applies to all three tabs.

| Tab             | What it shows                                                                                                                                                                 |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Compliance**  | Total checks, pass rate, overdue checks and average items per check. Then each truck, with its **Deficiency** badge if flagged, and each member's checks, passes and failures |
| **Failures**    | Every failed item in the date range, a page at a time. Search by item name. An item marked out of service says **Out of service**                                             |
| **Item Trends** | Pick a checklist and an item to see its pass/fail history over the date range                                                                                                 |

**Compliance** and **Failures** export as **CSV** or **PDF**. **Item Trends**
exports as CSV. Standalone checks are included. An export of **Failures** holds
only the items your search matches.

The pass rate, for the department and for each member, counts finished checks
only: one filed part-way is neither a pass nor a failure. With none finished in
the date range there is no rate to show.

![Equipment Check Reports page with the compliance dashboard](./images/03-24-equipment-check-reports.png)

> **What if a shift won't finalize?** Your department can turn on **Require
> end-of-shift equipment checks** in Scheduling settings. Then a shift cannot
> be finalized while any end-of-shift check is outstanding. Officers can still
> override it, with a reason that is logged. See
> [Shift Finalization](#shift-finalization).

## Shift Templates and Patterns

**Who can do this:** officers who can manage schedules (**Manage schedules**
on the Role Management screen).

A _template_ describes one kind of shift: its hours, its crew seats and its
vehicle. A _pattern_ repeats a template on a rotation, so you can put weeks of
shifts on the calendar at once.

Both live under **Administration → Scheduling Administration → Shift Planning**, which
has three tabs: **Staffing gaps**, **Templates** and **Patterns**. The hub
also has its own **Shift Templates** and **Shift Patterns** cards that open the
same tabs.

**Patterns are made and edited only on the Patterns tab** _(2026-11-17)_. The
**Templates** tab used to carry its own **Templates / Patterns** switch, with a
second pattern list, a second pattern form and a second **Generate** dialog.
The two copies had drifted apart, and only the one on the Templates tab could
edit an existing pattern. Now the **Templates** tab shows templates only, and
its heading points to **Shift patterns**. Each pattern on the **Patterns** tab
has an **Edit** button, which opens **Edit Pattern** and saves exactly as the
old form did: emptying a field clears it, a field the server refuses stays
flagged while the rest saves, and an inactive template is warned about. The
form has no fields for a weekly pattern's days or a custom pattern's dates, and
says so: they stay as they are, and changing them means making a new pattern
with **New Pattern**. The Patterns tab picture under **Deleting a template or
a basic vehicle**, below, shows a pattern card open with its **Edit** button,
and the one after it shows **Edit Pattern**.

### Templates

Select **New Template** to create one, or select a template to edit it.

**The template dialog** _(2026-11-20)_:

- **Closing asks first.** Escape, the X and **Cancel** ask before throwing
  typed changes away (**Discard changes**). A dialog you have not changed
  closes at once.
- **The name counts toward 200 characters.** A longer name used to be
  accepted by the form and then fail when saved.
- **Editing saves what it can.** If one field is refused (a blank name, no
  vehicle on a specialty template, a missing time, a crew below one), the rest
  of your changes are still saved, the refused field keeps its stored value
  and stays flagged, and the dialog stays open with _"Template saved, except
  …"_. Fix the field and save again. A refused start or end time also holds
  back the shift length, so a template never stores a length its times
  contradict. A **new** template is created only once nothing is refused.

![Editing the Day Shift template with its name cleared: the Name box flagged "Enter a name for the template." and the dialog reading "Template saved, except name."](./images/03-143-template-saved-except-name.png)

![Cancelling the template dialog after typing: the confirmation asking whether to throw the changes away, with Discard changes](./images/03-144-template-discard-changes.png)

**Deleting a template or a basic vehicle.** A shift template used by any shift
or pattern, and a basic apparatus named by any template, shift, pre-work
session, equipment check or call, is **deactivated** rather than deleted, so
existing shifts keep their checklists and templates keep saving. Inactive
records are hidden from pickers for new records. Unused ones are deleted. The
confirmation and toast say which happened. A pattern that uses an inactive
template (as its own template, or as its day or night template) **stops
generating shifts**: automatic generation skips it, **Generate shifts** is
refused, and the pattern shows _Template inactive — this pattern is not
generating shifts_. Shifts it already made stay. It resumes once the template is
reactivated or the pattern is pointed at another template. To reactivate a
template, select **Reactivate** on its card under **Shift Templates** in Shift Planning
_(2026-10-24; location corrected 2026-12-19)_; patterns using it generate shifts again.

![Deleting the Day Shift template: the confirmation explaining that a template any shift or pattern uses is deactivated instead of deleted, its shifts keeping it and its patterns pausing, and that an unused one is deleted for good, with Keep it and Delete](./images/03-147-template-delete-confirm.png)

![The Patterns tab with the Reserve Engine Weekend Cover pattern, its Generate shifts button disabled and the warning that its template is inactive and the pattern is not generating shifts](./images/03-132-pattern-template-inactive.png)

![Edit Pattern for Reserve Engine Weekend Cover: the Reserve Engine — Out of Service template chosen and marked inactive, with the Template inactive warning beneath it](./images/03-133-pattern-form-template-inactive.png)

**Pausing a pattern** _(2026-10-24)_. Each pattern has **Pause** and
**Resume**. A paused pattern reads **Paused**, generates nothing when automatic
generation runs (daily, for a department that has it turned on), and its
**Generate** button is disabled _(corrected 2026-12-19)_. Shifts it already made stay.
_(2026-12-19)_ Pausing, resuming, editing or deleting a pattern refreshes the
list in place: it no longer blanks to a spinner, so the page keeps its scroll
position and the next card does not slide under your finger or pointer.
**Generate** is also disabled while the pattern's template is inactive.

![Shift Templates with the Reserve Engine — Out of Service template marked inactive and its Reactivate button](./images/03-129-template-reactivate.png)

On the basic apparatus list, anyone with scheduling manage rights can turn on
**Show inactive** and select **Reactivate**; reactivating changes only the flag
and re-adds nothing to shifts.

![Apparatus & Vehicles with Show inactive ticked: Reserve Engine 9 marked Inactive, with its Reactivate button](./images/03-134-basic-apparatus-inactive.png)

| Field                                                              | What it does                                                                                                                                                                                                                   |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Name**                                                           | Required, for example "Day Shift A"                                                                                                                                                                                            |
| **Description**                                                    | Optional                                                                                                                                                                                                                       |
| **Category**                                                       | **Standard**, **Specialty Vehicle** or **Event / Special**                                                                                                                                                                     |
| Vehicle                                                            | Optional. Choose one of your department's vehicles, and its seats and minimum crew load from it. A department with no vehicles set up chooses a vehicle type instead, which loads that type's default seats from your settings |
| Start and end times                                                | The shift's hours. The length is worked out for you; you type it only for a shift longer than a day                                                                                                                            |
| Colour                                                             | How the template's shifts are tinted                                                                                                                                                                                           |
| **Smallest crew that can run**                                     | Required. Below this number the shift is flagged as running short. An Event / Special template with resources has no such box: its crew is every seat on its resources                                                         |
| **Crew Positions**                                                 | The seats on every shift made from this template (not shown for Event / Special templates, which list resources instead)                                                                                                       |
| **Set as default template**                                        | Makes this the template picked first                                                                                                                                                                                           |
| **Open to all operational members regardless of rank or training** | Any operational member may take any seat on these shifts                                                                                                                                                                       |

Select **Save Template** when you are done.

![Shift Templates tab listing templates with start and end times, under the heading's pointer to Shift patterns for repeating a template](./images/03-12-shift-templates.png)

#### Required and optional seats

Under **Crew Positions**, each row is a seat: a drop-down list and a badge
beside it. **The badge is the control.** Select it to switch the seat between
**Required** and **Optional**.

- **Required** (violet badge): the seat counts towards minimum staffing.
- **Optional** (grey badge): the seat is there to fill, but an empty one does
  not make the shift short.

The drop-down list offers Officer, Driver/Operator, Firefighter, EMT,
Probationary, Volunteer and Other, plus any seats your department has added
(see [Scheduling Settings](#scheduling-settings)). **Add Position** adds a
row, and the **−** removes one.

Each row also has an **Administrative access** box. Administrative members can
take only the seats where that box is ticked.

![Template crew positions, each with a button reading Required or Optional](./images/03-53-template-position-required.png)

> **What about templates made before seats could be optional?** Every seat on
> them counts as required until you change it.

### Template Positions Carry to Crew Roster

When a shift is made from a template, by hand or by a pattern, it copies the
template's seats and its smallest crew size. The shift's crew board is built
from them.

> **When the template names no seats, the vehicle's are used.** In the full
> Apparatus module, each vehicle has crew positions in riding order, set on the
> vehicle's form. A shift made from a template with no seats copies those, and
> their smallest crew. The crew board always shows the shift's own seats, which
> are the seats members can sign up for. Its subheading names the vehicle, for
> example "Crew positions for E-2, as set for this shift". With seats on
> neither, the shift has no crew board.

The board is pictured under
[Structured Position Slots & Decline Handling](#structured-position-slots--decline-handling).

| What if…?                                  | What happens                                                         |
| ------------------------------------------ | -------------------------------------------------------------------- |
| You edit a template after shifts were made | Shifts already made keep their seats. Only new shifts get the change |
| A shift was made before seats were copied  | It has no seats of its own, so the board uses the vehicle's seats    |

### Times on the shift form

Shift times are stored once and shown in your department's time zone. The
times you see when you edit a shift are the local times. A shift starting at
2:30 PM shows as 14:30, wherever you are.

![Shift edit form showing start and end times in the department timezone](./images/03-31-shift-edit-times.png)

**Overnight shifts.** When you edit a shift and its end time is at or before
its start (19:00 to 07:00), the end is saved on the next day, at the time you
typed. On the night the clocks change, a 07:00 end now stays 07:00
_(2026-12-01)_. Before, the edit form added 24 hours, which saved it as 06:00
when the clocks went back.

**Shifts of more than one day.** _(2026-12-23)_ The edit form has an **Ends
On** date under the two times. Move a 48 or 72 hour shift to another day and
its last day moves with it. To shorten or lengthen the shift, change **Ends
On**. Before, moving the shift cut it down to a single day.

> **What if my department has no time zone set?** The screens use your own
> device's time zone instead.

### Patterns

On the **Patterns** tab, select **New Pattern**. There are three ways to build
one:

| Choice                | Use it for                                                                                                                                        |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Fire Dept Presets** | Common schedules ready to use: 24/48, 48/96, 12-hour 4 on / 4 off, Kelly, California Swing, 6-day, 9-day, 21-day, 10/14-hour and forward rotating |
| **Custom Builder**    | Your own cycle, built day by day as day, night or off                                                                                             |
| **Manual Setup**      | One of four basic pattern types (below)                                                                                                           |

The four basic pattern types in **Manual Setup**:

| Pattern type         | What it does                       | Common use                                                         |
| -------------------- | ---------------------------------- | ------------------------------------------------------------------ |
| **Daily**            | A shift every day                  | Stations staffed every day                                         |
| **Weekly**           | Shifts on the weekdays you pick    | Volunteer departments with set drill nights (for example Tuesdays) |
| **Platoon Rotation** | Rotates on and off days in a cycle | Career departments on 24/48, 48/96 or Kelly schedules              |
| **Custom Dates**     | Only the dates you choose          | One-off details, special events, holiday cover                     |

For **Custom Dates**, add each date on the form. A date before the start date
or after the end date is refused, because the pattern would never reach it.
For **Platoon Rotation**, enter **Days On** and **Days Off**; the rotation is
the two added together. The form says whether exactly one platoon is on duty
for each shift, and warns you when the number of platoons does not share the
cycle evenly.

**Weekly patterns can separate day and night shifts** _(2026-10-12)_. In Manual
Setup, choose **Weekly**, then tick **Separate day and night shifts**. Each weekday
you pick carries **Day**, **Night** or both, so one weekday (Saturday) can
generate both shifts. Day and night shift templates are required for whichever
shift types you use. Each shift is built from the template chosen for its side
_(2026-10-25)_: its hours and colour, its positions, minimum staffing,
apparatus, whether it is open to all members, and its equipment checklists. A
night side staffed with three positions generates night shifts with three
seats, even when the day side has four. Night shifts generated before this
change carry the day template's positions; delete them and generate again to
rebuild them from the night template. The **Weekend Only** preset under **Fire Dept Presets** builds the common
case: Friday night, Saturday day and night, Sunday day. In the pattern list, a
weekly pattern shows sun and moon glyphs on the covered weekdays, and its expanded
details list the shifts per weekday.

**The start date means different things by type.** Rotations count their cycle
from it. Daily, weekly and custom-date patterns have no cycle, so for them the date
only bounds when automatic generation begins.

![New Pattern in Manual Setup, Weekly: Friday, Saturday and Sunday active, Separate day and night shifts ticked, Friday carrying only the night shift, Saturday both and Sunday only the day shift](./images/03-127-pattern-weekly-split.png)

![The Weekend Duty Rotation weekly pattern in the pattern list, expanded: the sun and moon glyphs beside each covered weekday, and the weekly shifts listed as Sunday: Day, Friday: Night and Saturday: Day + Night](./images/03-128-pattern-list-glyphs.png)

Select **Create Pattern** to save it.

_(2026-12-16)_ A pattern's name can be up to 200 characters, as a template's
can. A longer one is flagged under **Name** and the pattern is not saved.
Before, it failed with a general error that named no field.

**To change a pattern later,** select **Edit** on its card. The form is the
same one **New Pattern** uses, titled **Edit Pattern**.

**A pattern needs a template.** Generating from a pattern with no template
linked is refused: _"A shift template must be linked to the pattern before
generating shifts"_.

**With automatic shift generation on, you do not have to do anything else**
_(2026-12-31)_. Saving the pattern creates its shifts straight away, out to the
**Weeks ahead** set in Scheduling Settings, and a run every morning at 4:00 AM
keeps adding to them. The pattern reads _Shifts are added automatically every
day, 12 weeks ahead_. **Generate shifts** stays as a smaller button for dates
further out. A pattern that starts beyond the weeks ahead gets its shifts once
its start date is within them. Turning the setting on, or resuming a paused
pattern, takes effect at the next morning's run.

**To put shifts on the calendar yourself:**

1. Find the pattern and select **Generate Shifts**.
2. Enter a **Start Date** and an **End Date**.
3. Select **Generate**.

The shifts are created straight away. There is no review step, so check the
dates before you select **Generate**. Afterwards, The Logbook tells you:

| Message                                                                                                                                                                    | What it means                                                                                                                                                                                  |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **"Generated N shifts"**                                                                                                                                                   | The number of shifts created                                                                                                                                                                   |
| **"No new shifts. Dates already on the schedule are skipped, as are dates outside the pattern's own start and end and dates whose generated shift was deleted or moved."** | The normal answer when you run a range again. Nothing is wrong                                                                                                                                 |
| **"N driver seats were left unfilled: …"** (red, stays 8 seconds)                                                                                                          | A member in the rotation doesn't hold the Emergency Vehicle Operations Course (EVOC) level the vehicle needs. The driver seat was left empty and each one is named. Fill them before the shift |

![The shift patterns page: each pattern with its type badge, rotation settings and Generate Shifts action](./images/03-13-shift-patterns.png)

![Shift Patterns after generating a range already on the schedule: the No new shifts. Dates already on the schedule are skipped… message over the pattern list](./images/03-119-pattern-generate-nothing-new.png)

**To extend a schedule,** generate the same pattern again for the next range.
Dates already on the schedule are skipped, so overlapping ranges are safe.

**A pattern generates each occurrence once** _(2026-10-31)_. The Logbook keeps a
record of every shift a pattern has made. If you delete one of those shifts, or
move its start time, generating again does not put the original back, whether
you select **Generate** or automatic generation runs. To restore a deleted
occurrence, add the shift by hand. Shifts generated before 2026-10-31 have no
such record, so deleting one of those and generating again still rebuilds it.

**Or let The Logbook do it.** Under **Scheduling Settings → General →
Automatic shift generation**, active patterns keep generating shifts ahead by
themselves. It is off unless you turn it on. **Weeks ahead** sets how far
(1 to 52; 4 when first turned on).

**When automatic generation leaves a seat empty** _(2026-10-31)_, everyone who
can manage schedules gets a bell notification, _"Automatic shift generation
left N seats unfilled"_. That includes _(2026-12-15)_ members who can manage
schedules only through their rank, such as a captain or lieutenant with no
position that grants it; before, they were left out. It names each pattern,
date and member, with the reason. Those who keep **Scheduling officer duties**
email also get the list by email. A seat is left empty for the same reasons a
manual **Generate** reports one: the member's rank, qualifications or open
positions don't fit the seat, the seat is full, the member is on leave or
already working, the driver seat needs an EVOC level the member does not
hold, or _(2026-12-14)_ the seat
[needs medical clearance](#seats-that-need-medical-clearance-2026-12-14) the
member does not have under **Block**. The seats stay open on the schedule for
you to fill.

#### Pausing a pattern and reactivating a template _(2026-10-25)_

<!-- video: 8eu-pausing-a-pattern-vertical.mp4 -->

> **Short:** [Pause a Shift Pattern](https://www.youtube.com/shorts/mvQTbK8teXw)

<!-- /video -->

- **Pause** on a pattern stops it generating shifts, by schedule or by hand;
  **Resume** starts it again. Manual **Generate** is disabled on a paused
  pattern, or on one whose template is deactivated.
- A template deactivated because it was in use shows **Reactivate**. Creating a
  shift from an inactive template is refused.
- A pattern with separate day and night templates builds each side from its
  own template: seats, minimum staffing, apparatus, open-to-all setting, colour
  and times. Before, a night shift took only the night hours and colour, so a
  night side set up with three seats came out with the day side's four.
- Generated shifts are checked against each member's seat, eligibility, leave and
  overlapping shifts. A platoon member who cannot take a seat is left off, and the
  message after **Generate** lists who was not seated and why.
- An open-to-all shift that names no seats now lets anyone sign up for the
  built-in seats. It used to offer nobody anything.
- Shift dates are calendar days. They no longer shift by one day when your
  device's time zone is far from the department's.

A paused pattern on **Shift Patterns**, opened to its **Resume** button:

![Shift Patterns with the Summer Reserve Rotation pattern open: it reads Paused, its Generate buttons are disabled, and Resume sits beside them](./images/03-130-pattern-paused.png)

![Shift Patterns after Generate on the A/B/C Platoon Rotation: Generated 3 shifts, and beneath it the message that two members were not seated, each with the date and the reason](./images/03-131-pattern-generate-not-seated.png)

### Understanding Platoon Rotations

A platoon pattern repeats a fixed on/off cycle:

| Schedule  | Days on                               | Days off           | Cycle length | Average hours a week |
| --------- | ------------------------------------- | ------------------ | ------------ | -------------------- |
| **24/48** | 1 day (24 hours)                      | 2 days             | 3 days       | about 56             |
| **48/96** | 2 days (48 hours)                     | 4 days             | 6 days       | about 56             |
| **Kelly** | 1 on, 1 off, 1 on, 1 off, 1 on, 4 off | (built into cycle) | 9 days       | about 56             |

**How the cycle works.** For a 24/48 rotation with three platoons (A, B, C):

```
Day:     Mon   Tue   Wed   Thu   Fri   Sat   Sun   Mon   Tue
A:        ON   off   off    ON   off   off    ON   off   off
B:       off    ON   off   off    ON   off   off    ON   off
C:       off   off    ON   off   off    ON   off   off    ON
```

Each platoon works every third day. You set the pattern's start date and its
platoons, and The Logbook works out the rest.

> **Tip:** For a Kelly schedule, choose **Kelly Schedule** under **Fire Dept
> Presets**. It already holds the 9-day cycle (1 on, 1 off, 1 on, 1 off, 1 on,
> 4 off).

**Who is put on generated shifts:**

- Each platoon's shifts are filled with that platoon's current members, read
  when you generate.
- Members who are no longer active are never put on generated shifts. The
  one exception _(2026-12-16)_: a **Suspended** member is included when the
  department has turned on **Suspended members may be scheduled for shifts**
  (Members Admin → Settings → **Suspension**; see the Membership guide's
  [What a Suspension Blocks](01-membership.md#what-a-suspension-blocks-2026-12-16)).
- A member on approved time off or leave is left off the shifts in that time.

> **What if a departed member shows on future shifts?** They were put there
> before they left. Remove them from those shifts. Generating the dates again
> changes nothing, because dates already on the schedule are skipped.

> **What if a pattern shows no platoons where you expect some?** Its platoon
> list could not be read. Open the pattern and save it again.

More on platoons: [Platoon Management](#platoon-management).

---

## Minimum Staffing and Coverage Rules

**Who can do this:** officers who can manage schedules.

The Logbook tells you when a shift is short. It does not stop a short shift
from going ahead. Officers decide what to do.

### Configuring Minimum Staffing

You say how big a crew should be in three places:

| Where                                         | What you set                                                                     |
| --------------------------------------------- | -------------------------------------------------------------------------------- |
| **The template** (Shift Planning → Templates) | **Smallest crew that can run**, and which seats are **Required** or **Optional** |
| **Scheduling Settings → Apparatus**           | Default seats (in seat order) and a minimum crew for each vehicle type           |
| **The vehicle itself** (Apparatus module)     | Its riding positions, which the crew board uses first                            |

A shift with neither seats nor a minimum crew size has never said how big
its crew is. It shows as **Crew size not set**, and nothing can call it
short.

### How Understaffing Is Handled

When a shift has fewer people than it needs:

- **On the schedule,** the shift's chip turns **amber** (1 seat open) or
  **red** (2 or more seats open). See
  [Bulk Actions and Staffing View](#bulk-actions-and-staffing-view).
- **On the shift itself,** the **Readiness** line reads, for example, _"2 of
  4 positions filled — running short"_. An optional seat nobody took does not
  make a shift short, here or at close-out _(2026-12-23)_.
- **At close-out,** a shift that ran short gets a recorded warning. It does
  not block close-out.
- **On Shift Planning → Staffing gaps,** every upcoming short shift is listed,
  with an assign control on each row.
- **In Scheduling Reports → Coverage,** each day shows how many shifts were
  understaffed in the dates you choose.

> **Important.** The Logbook does not create extra open shifts for you. An
> empty seat on a shift is already open: eligible members can sign up for it,
> and officers can assign someone.

---

## Scheduling Settings

**Who can do this:** officers who can manage schedules.

Open **Administration → Scheduling Administration** and choose the **Settings** area
card. Its strip lists **General**, **Apparatus Defaults**, **Platoon Rosters**
(only once platoon scheduling is on), **Outside Apparatus** and
**Notifications**. The other two settings sections sit with the work they
govern: **Eligibility Rules** under **People & Eligibility**, and **Shift
Report Options** under **Reports**. Each opens under the hub's header, with no
second list of sections below it _(2026-10-25)_.

| Section               | What it holds                                                                                                                       |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| **General**           | Platoon switch, overtime advisory, automatic shift generation, close-out rules, the EVOC switch, department defaults and seat names |
| **Apparatus**         | Default seats and minimum crew for each vehicle type and resource type                                                              |
| **Platoon Rosters**   | Platoon rosters and assignments. Only shown once platoon scheduling is on                                                           |
| **Eligibility**       | Who may sign themselves up for a shift, and how late                                                                                |
| **Notifications**     | Shift reminders and alerts                                                                                                          |
| **Shift Reports**     | End-of-shift reporting options                                                                                                      |
| **Outside Apparatus** | Other departments members ride with. See [Shifts with other departments](#for-scheduling-officers-the-list-and-the-review)          |

Equipment-check checklists and their timing are not here. They are managed in
**Inventory Administration**, from the checklist console.

![Scheduling settings on desktop: the Settings area chosen, its page strip, and the selected section's card beneath](./images/03-47-settings-desktop.png)

![Scheduling settings at phone width: the area cards and page strip scroll sideways above the selected section's card](./images/03-48-settings-phone.png)

**Each section has its own web address.** You can bookmark it, reload it, and
use your browser's **Back** button to return to the section you came from.

**A section for something your department has switched off** (usually
Platoons) opens General instead of an empty page. A saved link to it works
again once the feature is turned back on. Turning platoons off while you are
on that section also takes you back to General.

### Saving your changes

- **General** and **Apparatus** have a **Save** / **Reset** bar at the foot of
  the page for their main settings.
- The switches and smaller boxes in General save on their own, or with their
  own **Save** button.
- Every other section has its own save control.

**These settings belong to the department, not to your browser.** Every
administrator sees the same values on any device. Your browser keeps a copy of
the last saved values in case The Logbook can't be reached. The copy is marked
with your department, so another department signing in on the same station
computer never sees your values.

**If the settings do not load** _(2026-12-01)_. On **General** and
**Apparatus**, a red notice says _"The department's shift settings could not
be loaded, so what is shown may not be theirs. Saving is off until they
load."_ with a **Try again** button, and **Save Settings** and **Reset to
defaults** stay greyed out. What you see then is your browser's copy or the
built-in defaults. **Save Settings** writes the whole page, so saving it would
have replaced the department's own seats and vehicle defaults with that copy.

**Reset asks first** _(2026-12-01)_. **Reset to defaults** opens **Reset shift
settings?**: _"This replaces the department's custom positions, default shift
length and staffing, seat trainer cards, medical clearance rules, and
apparatus and resource defaults with the built-in ones, for everyone."_ Choose
**Reset settings** to go ahead, or **Keep settings**. Before, one tap reset them.

![Scheduling General settings with the Reset shift settings confirmation and the Keep settings and Reset settings buttons](./images/03-164-settings-reset-confirm.png)

### What is in General

| Setting                                            | What it does                                                                                                                                                                                                                                                                                                                                               |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Platoon Scheduling**                             | Turns on A/B/C platoons. See [Platoon Management](#platoon-management)                                                                                                                                                                                                                                                                                     |
| **Overtime advisory**                              | Warns, without blocking, when you assign a member whose scheduled hours in the **Window (days)** go over the **Hours limit**. Set the limit to 0 to turn it off                                                                                                                                                                                            |
| **Automatic shift generation**                     | Keeps active patterns generating shifts **Weeks ahead**                                                                                                                                                                                                                                                                                                    |
| **Require end-of-shift equipment checks**          | Blocks closing out a shift while an end-of-shift check is outstanding. Officers can override with a logged reason. Off unless you turn it on                                                                                                                                                                                                               |
| **How calls are recorded**                         | What officers are asked about calls at close-out                                                                                                                                                                                                                                                                                                           |
| **Enforce EVOC for drivers**                       | On unless you turn it off. See [Position Eligibility](#position-eligibility)                                                                                                                                                                                                                                                                               |
| **Restrict check-in to assigned members**          | Only members on a shift's roster can check in to it (open shifts are exempt)                                                                                                                                                                                                                                                                               |
| **Require approval for outside-department shifts** | _(2026-11-05)_ Off unless you turn it on. A shift a member logs with another department waits for a scheduling officer's approval before it counts. See [For scheduling officers](#for-scheduling-officers-the-list-and-the-review)                                                                                                                        |
| **Allow pre-shift work**                           | Lets a member time prep work, such as an early equipment check, before check-in opens. An officer approves the time before it counts                                                                                                                                                                                                                       |
| **Department Defaults**                            | **Default Shift Duration (hours)** and **Default Min Staffing**. Since 2026-10-31 a new shift template starts with them: the end time is set that many hours after the 08:00 start, and minimum staffing is filled in. The built-in Day, Night and 24 Hour shift types use the minimum staffing too. Overtime is set under **Overtime advisory**, not here |
| **Community outreach hours**                       | _(2026-11-24)_ A one-off catch-up that credits time worked on outreach signup sheets before outreach hours were credited through their events. See [Crediting past outreach sheets](#crediting-past-outreach-sheets)                                                                                                                                       |
| **Position Names**                                 | Add your own seats under **Add Custom Position**, and tick the **Certifications that qualify** for each _(2026-11-05)_. See [Your department's own seats](#your-departments-own-seats). The on/off ticks for built-in seats are saved but marked **Not in effect yet**: templates and shifts still offer the full built-in list                            |
| **Seat trainers**                                  | _(2026-12-11)_ The qualification that makes a member a seat's trainer, per seat. Defaults to **Driver Trainer** and **Officer Trainer** on those two seats. See [Trainers for other seats](#trainers-for-other-seats-2026-12-11)                                                                                                                           |
| **Medical clearance**                              | _(2026-12-14)_ The seats a member must be medically cleared for duty to take, and whether that is **Off** (the default), **Warn** or **Block**. See [Seats that need medical clearance](#seats-that-need-medical-clearance-2026-12-14)                                                                                                                     |

**The typed numbers are checked** _(2026-11-20)_. **Hours limit** (0 to 336),
**Window (days)** (1 to 31) and **Weeks ahead** (1 to 52) must be whole
numbers. A value outside that is named on its own box (_"Enter a whole number
from 1 to 31."_) and is not sent. Before, clearing the **Hours limit** box saved
it as 0, which quietly turned the overtime advisory off. Each setting saves on
its own, so if one is refused the other on the same card still saves, and the
card says _"Saved, except the flagged setting, which keeps its stored value."_
Pressing Enter in a box saves its card.

![Scheduling settings, General, the Overtime advisory card after saving with Hours limit cleared: the box flagged Enter a whole number from 0 to 336., Window (days) beside it, and the line that the card saved except the flagged setting, which keeps its stored value](./images/03-142-overtime-hours-limit-error.png)

### Crediting past outreach sheets

**Who can do this:** officers who can manage scheduling.

Since 2026-11-24, check-ins on a community outreach signup sheet are credited
as outreach hours through the event the sheet staffs, as they happen. Sheets
worked before then were not, and nothing credits them on upgrade. To credit
them once:

1. Open **Settings → General** and find the **Community outreach hours** card.
2. Select **Check past outreach sheets**. Nothing is written yet: the card
   lists **To credit**: how many volunteers on how many sheets, and the hours.
   It also says how many sheets belong to an event that is still open (their
   hours are written when the event is ended) and how many have no event yet
   (nothing to credit until the request is scheduled).
3. Select **Credit the hours**, and confirm (**Credit past outreach
   sheets?**, with **Credit the hours** or **Not now**). Each volunteer is
   recorded as attending their event, and hours are written for events that
   have already ended, to the category each event type is mapped to. The card
   then reads **Credited**, with how many Admin Hours entries were written or
   corrected.

It is safe to run again: a volunteer already credited, or checked in on both
the sheet and the event, is counted once. Taking a sheet check-in away later
does not remove the event attendance; remove the attendee on the event too.

![The Community outreach hours card reports six volunteers on three sheets and one event still open, with Check again and Credit the hours.](./images/03-155-outreach-credit-card.png)

### What the settings do not do

- **There is no "Require assignment confirmation" setting.** Assignments are
  never held waiting for confirmation.
- **Notifications has no on/off switches for single scheduling notices** such
  as "Time-Off Approved" or "Swap Request". Those notices are always sent. The
  section only controls the alerts described below.

### Notifications

The **Notifications** section has four groups. In each, **Also send email
notification** adds an email, and **CC additional email addresses** appears
once email is ticked.

| Group                           | Who is told                                                                                                                            |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| **Shift Decline / Drop Alerts** | The shift officer (if ticked) and the ranks you pick, when a member declines or drops a shift, or approved time off empties their seat |
| **Shift Assignment Alerts**     | The member, when an officer assigns them to a shift or takes them off one                                                              |
| **Start-of-Shift Reminders**    | Members assigned to a shift that is about to start                                                                                     |
| **Equipment Check Alerts**      | Chosen ranks and the shift officer, when an equipment check fails                                                                      |

**Shift Decline / Drop Alerts** _(2026-11-11)_. A rank you pick reaches every
current member who holds that position, including a Chief seeded as **Fire
Chief**; former members are never told. A department that has never saved this
group gets the boxes the screen already shows ticked (**Chief**, **Deputy
Chief** and **Captain**). Before, those departments told nobody. Equipment
Check Alerts match ranks the same way.

**Repair type** _(2026-12-30)_, under Equipment Check Alerts, is what a repair
opened from a failed check is filed under. Leave it at **Ask each time** and
the officer picks a type for each repair. Saving anything in this section takes
permission to change the department's settings; **Manage schedules** alone opens
the section but cannot save it.

**The section shows what is saved** _(2026-11-18)_. Before this date the
Notifications section never received the department's saved choices: it
always showed the built-in defaults, and saving it wrote those defaults over
whatever had been configured. If your department set up these alerts and then
saved this section, check each group and set it again. The section is shown
to settings administrators and holders of **Manage schedules**.

**Equipment Check Alerts when nobody has saved them** _(2026-11-18)_. The
section shows **Chief** and **Captain** ticked in a department that has never
saved it, and those positions are now what is alerted, in the app, when an
equipment check fails. Before, a department that had never saved the section
alerted nobody, although the screen said otherwise. Email still goes only
when **Also send email notification** is ticked.

![Equipment Check Alerts as a department that never saved it sees them: Notify on equipment check failure and Notify the shift officer ticked, and Chief and Captain ticked among the ranks](./images/03-166-equipment-check-alerts-defaults.png)

**Shift Assignment Alerts.** The in-app notice gives the seat, the shift date
and its start time in your department's time zone. If the shift has
start-of-shift checklists, it names them too.

![Scheduling notification settings showing the shift assignment alert options](./images/03-38-notifications-assignment.png)

**Start-of-Shift Reminders.** The Logbook checks every 30 minutes for shifts
starting soon. **How long before the shift starts** sets how early the
reminder goes: 1, 2, 3, 4, 6, 12 or 24 hours (2 hours unless you change it).
The reminder gives the shift time, seat, vehicle and the equipment checklists
to complete.

- Each shift is reminded once. _(2026-12-05)_ Before, an error on one shift
  could undo the record that the shifts before it had been reminded, so their
  crews were reminded again on the next run. Each shift is now recorded as
  reminded on its own.
- _(2026-12-05)_ The reminder, and the end-of-shift summary, name the vehicle
  for departments that use the full Apparatus module; before, the line was
  left out for them. Only the department's own units are named.
- A shift that has already started is skipped.
- A shift with nobody on it yet is not counted as reminded. A member added
  later, still before the start, gets the reminder.
- _(2026-12-18)_ A community outreach signup sheet is reminded per
  volunteer (owner decision of 2026-12-14). One who takes a seat after the
  sheet's reminder went out, whether they signed up, an officer added them or
  they picked the seat up through a swap or an offer, is reminded on the next
  check, once, and nobody already reminded is told again. A volunteer who
  takes a seat less than an hour before the start gets the signup
  confirmation and no reminder; this applies to the sheet's first reminder
  too. Where **Enable assignment notifications** (**Shift Assignment
  Alerts**) is switched off no confirmation goes out, so that volunteer is
  reminded after all. A duty shift is still reminded once, and a member added
  to it afterwards is not reminded. The
  addresses copied on reminders are sent the full roster again whenever a
  volunteer has joined since their last copy, including one who joined in
  the last hour. They are not told when a volunteer leaves.
- **The CC addresses get one roster per shift** _(2026-12-16)_. Each address
  in **CC additional email addresses** gets a single email for the shift,
  titled "Shift Roster" (or your department's own word for a shift), with the
  date, time, vehicle, the crew by position and the checklists. Before, the
  address was copied on every member's own reminder, so a chief copied on an
  eight-person shift got eight emails. The roster lists the crew on the
  schedule; it does not say which of them were emailed. An address saved
  twice in different capitals gets one roster, not two. It goes only when
  reminder emails are on. The roster's wording is fixed: your edits to the
  shift reminder email template change the members' reminders, not the
  roster. A CC set on the reminder template itself, under **Communications →
  Email Templates**, still copies every member's reminder, as a template CC
  does for any email.

![Scheduling notification settings showing the start-of-shift reminder options](./images/03-39-notifications-reminders.png)

> **What if nobody has ever saved the reminder settings?** Reminders are then
> emailed as well, and **Also send email notification** shows ticked. Untick
> it to stop the emails. The change saves at once, and the in-app reminder
> still goes out.

### Scheduling Administration

<!-- video: 04-chief-06-scheduling.mp4 -->
<!-- /video -->

Everything an officer sets up for the schedule is under **Administration →
Scheduling Administration**, beside Training Administration and Inventory Administration. Every page there
needs **Manage schedules**. A named shift officer still closes out their own
shift from the shift itself.

The hub shows its headline numbers on one line (**To close out**,
**Short-staffed** and **Hours this month**), ending in a red **needs attention**
button that opens the list. Below them are the same tabs Training
Administration and Inventory Administration use _(2026-10-25)_: seven **area tabs**, then a strip of the chosen area's
pages, and a line naming the page you are on and what it is for.

| Area                     | Pages in its strip                                                                                    |
| ------------------------ | ----------------------------------------------------------------------------------------------------- |
| **Overview**             | Dashboard, Headline Metrics                                                                           |
| **Planning**             | Shift Planning, Shift Templates, Shift Patterns                                                       |
| **On the Shift**         | Equipment Checklists, Checklist Timing (both open Inventory's own pages)                              |
| **Close-Out & History**  | Shift Close-Out, Shift History Import, Imported Sign-ups                                              |
| **People & Eligibility** | Who Can Fill What, Platoons, Eligibility Rules                                                        |
| **Reports**              | Scheduling Reports, Shift Report Options                                                              |
| **Settings**             | General, Apparatus Defaults, Platoon Rosters (once platoons are on), Outside Apparatus, Notifications |

Every page in the strip opens under that same header, so the area tabs are
always there to move to another page. Selecting an area tab opens its first
page. **On the Shift** is the exception: both its pages belong to Inventory,
so the tab shows the strip and leaves you on the page you were on. Those two
links carry an arrow to say they open a page of their own.

**Imported Sign-ups** _(2026-12-28)_ lists past shift sign-ups brought in from an
old system with no recorded time behind them. None count as attended until you
answer. See
[Sign-ups with no recorded time](./16-integrations.md#sign-ups-with-no-recorded-time).

The red **Create Shift** button at the top right opens the Create Shift form
on the Schedule page.

You only see the areas and pages your permissions and your department's
modules allow.

![The Scheduling Administration hub: the headline metrics, the seven area cards with Overview chosen, and the Dashboard and Headline Metrics strip above the setup guide](./images/20-16-scheduling-admin-hub.png)

**Setting up for the first time.** Until your department has what it needs to
schedule, the hub opens with **Set up scheduling for your department**, which
says "N of 2 required steps done":

1. **Create a shift template**: **Open Shift Templates**
2. **Set up a repeating pattern** _(optional)_: **Open Shift Patterns**
3. **Put shifts on the calendar**: **Go to the Schedule**

Each step ticks itself off once it is done (an active template, an active
pattern, a shift on the calendar). The guide disappears when the two required
steps are done; the optional pattern does not keep it open. The **×** hides it
on that browser.

![The Scheduling Administration hub for a department with nothing set up: the Set up scheduling for your department card reading 0 of 2 required steps done, its three numbered steps with their links, and the close button in the corner](./images/03-123-scheduling-setup-guide.png)

**Empty screens say so.** On a department with no shifts yet:

- the close-out number reads **"no shifts scheduled yet"**;
- **Shift Planning** says **"No shifts are scheduled in this range"** and how
  to fill it; and
- **the schedule, for a member,** says _"Your scheduling officer has not
  published shifts for these dates. Once they do, shifts with open seats show
  up here and you can sign up for them."_ Officers see **Create the first
  shift** instead. Neither message shows if the page failed to load.

**Shift Planning** lists every upcoming shift with fewer people than it needs,
over the dates you choose, with an assign control on each row. You can fill
ten gaps without opening ten shifts. Assigning from a row works exactly like
assigning from the shift: you get the same EVOC and overtime warnings, and the
same **Driver qualification required** window (see
[Position Eligibility](#position-eligibility)). Shift Templates and Shift
Patterns sit beside it in the **Planning** strip, because the reason to open a
template is usually a shift that keeps coming up short.

> **Why does the hub's Short-staffed number not match Shift Planning?** A
> shift with neither seats nor a minimum crew size reads **Crew size not set**
> on the schedule. Shift Planning leaves it out, because nothing says how big
> its crew should be. The hub's **Short-staffed** number does count it. To make
> the two agree, give every template a crew size.

![Shift Planning under the Scheduling Administration header, Planning chosen: a date range, the count of short shifts and open seats, and each short shift with its empty seats and an assign control](./images/20-17-staffing-gaps.png)

**Shift Close-Out** lists every ended shift not yet closed out, oldest first,
beside the close-out settings.

![The shift close-out queue: ended shifts that were never closed out, oldest first, beside the close-out settings](./images/20-06-scheduling-closeout-queue.png)

Every page in Scheduling Administration opens under the hub's header, with the area
cards and page strip above it, in place of the back arrow and page title each
one used to carry. That includes the review screen for a history import
_(2026-12-14)_: you still reach it from an import in the list, and it now
opens under the same header, with **Shift History Import** marked in the page
strip and **Review Shift History Import** and the file name above the review.
Before, it had its own title and trail.

![A scheduling admin page under the hub's header: the area cards with its area chosen, and the strip naming the open page](./images/03-51-admin-subpage-header.png)

---

## Platoon Management

A _platoon_ is a group of members who work the same rotation, such as A, B or
C. Each member belongs to one platoon, and the schedule is built from those
memberships.

### Enabling Platoons

Platoons are off unless you turn them on.

1. Open **Scheduling Administration → Settings → General**.
2. Turn on **Platoon Scheduling**.
3. **Platoon Rosters** appears in the **Settings** strip, and platoon details
   show across scheduling.

![Scheduling settings with the platoons toggle and related options](./images/03-15-scheduling-settings.png)

### Assigning Members to Platoons

**Who can do this:** officers who can manage schedules.

1. Open **Scheduling Administration → Platoons**. The page shows a card for each
   platoon and one for **Unassigned** members, with a member count on each.
2. Tick the members you want to move.
3. Choose the platoon from the drop-down list (Platoon A to D, plus any other
   platoon names already in use).
4. Select **Assign to platoon**.
5. To take members out of their platoon, tick them and select **Clear
   platoon**.

You can also change members one at a time under **Settings → Platoon Rosters**,
which lists members with a platoon drop-down beside each, and a **Save**
button.

**Your own platoon names.** To use a name other than A to D, type it in the
**Platoon** field on the member's record (up to 20 characters). It then
appears in the drop-down lists.

If platoon scheduling is off, the Platoons page still works. A notice says
platoon features won't appear until you turn them on.

If the page cannot load the platoons, it says _"The platoons could not be
loaded."_ with **Try again** _(2026-12-07)_, instead of an empty page. A
position's qualification roster does the same, for example _"The Driver
roster could not be loaded."_

![Platoon Management page showing platoon columns and their members](./images/03-16-platoon-management.png)

### How Platoon Shift Generation Works

When you generate shifts from a platoon pattern:

- Every platoon runs the same cycle, started a few days apart, so one platoon
  is on each day:
  - 24/48 with three platoons: days 0, 1 and 2;
  - 48/96 with three platoons: days 0, 2 and 4;
  - Kelly (9 days) with three platoons: days 0, 3 and 6.
- Each shift is filled with that platoon's members. A member on approved time
  off or leave is left off shifts in that time.
- **Approving time off cancels the member's shifts in that time,** whether the
  shift was generated or made by hand. The number cancelled is added to the
  reviewer's notes. Shifts that have already started are skipped
  _(2026-12-22)_. The people chosen under **Shift Decline / Drop Alerts**, the
  shift officer included, are told of each empty seat _(2026-12-23)_.

### Who Can See the Platoon Roster

A shift that belongs to a platoon has a second list under its crew board:
every active member of that platoon, and what each is doing that day. Officers
use it when a shift comes up short.

The roster comes from who is on approved leave, so it says something about
individual members. It is staffing information, not a member list.

| Screen                                                             | Who sees it                                                                                                |
| ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| **Platoons** page (department-wide roster and bulk assignment)     | Officers who can manage schedules                                                                          |
| The platoon roster on a shift                                      | Officers who can manage schedules or assign members to shifts, and **the officer named on that shift**     |
| Everything else on a shift (time, vehicle, who is on it, check-in) | Any member who can open the shift (see [Which shifts you can open](#which-shifts-you-can-open-2026-12-15)) |

- A shift officer sees the roster **only on their own shift**. It appears and
  disappears as they are named on and taken off the shift.
- A member without permission sees no error and no empty panel. The roster is
  not there, and the rest of the shift page works normally.

![Platoon Management refusing a member who does not hold scheduling.manage: an Access Denied page offering Return to Dashboard](./images/19-01-platoons-permission-error.png)

_A member without permission who opens the Platoons page gets **Access
Denied**, not an empty roster._

### The Roster on a Shift

The roster appears only when platoon scheduling is on **and** the shift
belongs to a platoon. Each member has one of four labels:

| Label         | Meaning                                                              |
| ------------- | -------------------------------------------------------------------- |
| **On shift**  | Already assigned to this shift                                       |
| **On leave**  | Has an active leave of absence covering the date                     |
| **Time off**  | Has approved time off covering the date _(2026-12-02)_               |
| **Available** | In the platoon and free. An **Assign** button puts them on the shift |

Before 2026-12-02, **On leave** covered both a leave of absence and approved
time off. The roster lists members on shift first, then available, then on
leave, then on time off. A member on leave who kept a seat reads **On
shift** here; the crew board marks them **On leave**.

![The scheduler's Platoon A roster distinguishes On leave from Time off.](./images/03-161-platoon-roster-time-off.png)

Members on leave are listed, not hidden, because "why is this shift short?"
and "who can I call?" are the same question. The **Assign** button shows only
to officers who can assign, and not on a shift that has been closed out.

![Platoon A's roster on a shift, as a scheduler: five members on shift, two available with an Assign button beside them, and one on time off](./images/03-84-platoon-roster-scheduler.png)

_As a scheduler: six on shift, one on leave, and one available with
**Assign** beside them._

![The same shift as an ordinary member: the crew board is there, the platoon roster is not, and nothing marks its absence](./images/03-85-platoon-roster-member.png)

_As an ordinary member: the crew board is there, the roster is not, and
nothing marks its absence._

**A shift only has a platoon if a platoon pattern made it.** The pattern must
be a **Platoon Rotation** that names its platoons. A shift created by hand has
no platoon and no roster, however your members are organized.

> **What if my department doesn't run platoons?** Fill a gap from the crew
> board: the **Assign someone** button on the open seat, or **Assign
> someone** under the board. Both are pictured under
> [Permission Model](#permission-model).

> **Screenshot held back.** Picturing the roster with platoons switched on
> needs a department that generates shifts from a platoon pattern, which the
> demo department does not run. See
> [KNOWN_LIMITATIONS.md](../KNOWN_LIMITATIONS.md).

### Platoon Badge on Shifts

A shift made by a platoon pattern shows its platoon on its calendar card, and a
**Platoon A** (or B, C…) badge in the shift's details.

### Platoon Edge Cases

| What if…?                                   | What happens                                                         |
| ------------------------------------------- | -------------------------------------------------------------------- |
| Platoons are turned off                     | No platoon fields or roster show; scheduling works as normal         |
| A member is in no platoon                   | They are listed under **Unassigned** and left off platoon shifts     |
| Two platoons share a calendar day           | Each shift shows its own platoon correctly                           |
| Time off is approved after shifts were made | The member's shifts in that time that have not started are cancelled |
| You use your own platoon names              | They work alongside A to D                                           |
| You move 50 or more members at once         | It is done in one step and recorded in the audit log                 |

---

## Position Eligibility

**Who can do this:** officers who can manage schedules, and administrators who
manage operational ranks.

A member can take a seat on a shift only if they are _eligible_ for it. A
member is eligible for a seat if any of these gives it to them:

- their **rank**;
- a current **qualification** (certified on the date of the shift);
- **training** they have completed that unlocks the seat; or
- the department's **open positions**, which any eligible member can fill.

The shift must also have that seat. When members sign up for an open shift,
they see only the seats they are eligible for.

**Some members are not eligible for anything:**

- a member whose account is not active;
- a member whose membership type is excluded from self-signup (see below),
  unless the shift is open to all members.

**An open-to-all shift that names no seats** _(2026-10-24)_ offers the
built-in seats to everyone. It used to offer nothing, so nobody could sign up.
A department's own custom seat has to be named on the shift to be filled.

**The same checks apply however a member is seated** _(2026-10-24)_: signing
up, an officer's assignment, a standing claim, an offer, a pickup, a swap, a
pattern, and changing someone's seat or reviving a declined one. A firefighter
can no longer be placed in an officer's seat by one of the side routes. Only
officers who can manage schedules can seat someone on a cancelled or
closed-out shift. A member can confirm only a seat that is assigned or pending,
on a shift that is neither cancelled nor closed out. Seat names are capped at
100 characters.

### Shift Position Eligibility

**To choose which seats a rank can fill:**

1. Open **Members Administration → Settings → Operational Ranks**.
2. On the rank, select **+ Choose shift positions this rank can fill** (or
   **Edit** beside the seats it already has).
3. Select each seat to turn it on or off. Each change saves as you make it.
   Quick taps are saved in order, so tapping two seats one after the other
   keeps both _(2026-12-01; before, the second tap could undo the first)_. If
   a save fails, "Failed to update eligible positions" appears. Any taps you
   made on that rank after the failed one are not saved either, and once they
   have finished the list is read again, so it shows what is really stored
   _(2026-12-03; before, a tap queued behind a failed one could still save the
   seat you were told had failed)_.
4. Select **Done**.

You set one rank at a time. The list of seats shows the built-in seats first,
then your department's own.

> **Important.** A rank with no seats ticked can fill nothing through its
> rank. Members of that rank can still be eligible through a qualification,
> training or an open position.

**Which seats a qualification clears.** A qualification on a member's profile
clears these seats while it is in force on the day of the shift. One an
officer has withdrawn _(2026-12-12)_ clears nothing until it is restored; see
[01: Membership](./01-membership.md#entering-qualifications-directly).

| Qualification                 | Seats it clears              |
| ----------------------------- | ---------------------------- |
| Firefighter I, Firefighter II | Firefighter                  |
| Driver / Operator             | Driver/Operator              |
| EMT, Advanced EMT             | EMT                          |
| Paramedic                     | EMT, Paramedic               |
| Officer in Charge             | Officer, Captain, Lieutenant |
| Driver Trainer                | Driver/Operator              |
| Officer Trainer               | Officer, Captain, Lieutenant |

**Driver Trainer** and **Officer Trainer** _(2026-12-10)_ also name the
members who may hold the real seat beside a training seat. Your department
can name a trainer for any other seat _(2026-12-11)_. See
[Training shifts](#training-shifts-a-training-seat-for-the-driver-or-officer).

A qualification also clears any of your department's own seats you have
ticked it on under **Position Names** _(2026-11-05)_. See
[Your department's own seats](#your-departments-own-seats).

**Officer in Charge** _(2026-10-29)_ is how a member with no officer rank is
cleared to lead a shift: give it on the profile, with an expiry if your
clearance has one. A held office such as Quartermaster or Treasurer never
clears a seat; an office says nothing about what its holder is trained to do
on a rig.

![Operational Ranks settings, listing each rank with the shift positions it may fill](./images/03-33-settings-eligibility.png)

**Who Can Fill What** (on the Scheduling Administration hub) shows the result: which
seats each member is cleared for, and why. Its **Driver exceptions** tab is
covered under [EVOC Certification](#evoc-certification-and-driver-seats).

### Your department's own seats

A seat you add under **Scheduling Settings → General → Position Names**, such
as "Rescue Technician", is a real seat. Members can sign up for it, officers
can assign it, and it can be swapped, offered, picked up and claimed as a
standing shift like any built-in seat.

**Nobody is eligible for a new seat until you say who is.** Do one or more
of these:

- tick it on the ranks that should fill it (see above);
- tick the certifications that qualify for it (see below); or
- open it to everyone under **Scheduling Settings → Eligibility → Open
  Positions**.

A shift that is open to all members also opens it. Paramedic is never on
either list: that seat comes from a member's certification, not their rank.

**Certifications that qualify** _(2026-11-05)_. Under each of your own seats
in **Position Names**, tick the certifications that should clear a member
for it, for example **Paramedic** for a "Flight Medic" seat. Every member
holding a ticked certification on the day of the shift is then eligible for
the seat, however they are seated: signing up, an officer's assignment,
**Who Can Fill What**, swaps and pickups. A certification that has lapsed by
the shift date clears nobody. The certifications offered are the same as in
the table under [Shift Position Eligibility](#shift-position-eligibility).
Ticks are kept with the rest of General, so save them with the bar at the
foot of the page (see [Saving your changes](#saving-your-changes)). Since
2026-12-11 a training program's **Target Position** can name one of your own
seats. A member enrolled in it can take that seat's training seat, and a
member who completes it is cleared for the seat, as for a built-in one.

**Your department's own qualifications** _(2026-12-11)_. A qualification your
department defined under **Training Administration → Curriculum → Qualifications**
(see [02: Training](./02-training.md#department-qualifications-2026-12-11))
is offered here too, after the built-in ones. Tick it for the seat it should
clear. This is the only place it clears a seat, and only a seat you added
yourself can list it: it never clears a built-in seat such as driver or
officer.

**A seat cannot take a built-in seat's name** _(2026-12-11)_. A seat of your
own cannot be saved under the name of a built-in seat, such as "officer",
"driver" or "EMT". Give it a name of its own. Before this, such a seat counted
as the built-in one, so a certification ticked for it cleared its holders for
the real seat.

**Seat names in notices and on paper** _(2026-11-05)_. Assignment, decline
and confirmation notices (in the bell and by email), the start-of-shift
reminder and its crew list, swap refusal messages and the printed shift
roster now name your own seat the way **Position Names** does, for example
"Rescue Technician". They used to print a name made from the stored value,
such as "Rescue Tech".

**A seat that drives the vehicle needs Drives apparatus ticked** _(2026-10-31)_.
If your department calls its wheel seat something other than Driver, such as
"Engineer", tick **Drives apparatus** beside it under **Position Names**. That
seat then gets the same EVOC check as the Driver seat: a member without the
vehicle's EVOC level is refused, a generated shift leaves the seat empty, and
the position roster shows each member's EVOC card. Without the tick, the seat
is not checked.

**A member can only be put in a seat the shift has.** Asking for a seat the
shift doesn't have is refused with _"'…' is not a seat on this shift. Choose
one of the seats the shift lists, or add the seat to the shift first."_
(support code **LB-SCHED-003**). This happens if the seat was removed from the
shift, or only another template has it. Add the seat to the shift, or to the
template or vehicle it comes from, first.

#### Seating a member by officer override _(2026-11-05)_

<!-- video: 8di-seat-by-officer-override-vertical.mp4 -->

> **Short:** [Seat a Member by Officer Override](https://www.youtube.com/shorts/IQEdgvCGu8g)

<!-- /video -->

A seat of your own that **nothing** grants (no rank, no ticked
certification, no training program, not an open position) is still eligible
for nobody, and no member can sign up for it. An officer can now put a member
in it anyway.

Assign the member as usual from **Assign someone**. The assignment is refused
with _"No rank, certification, training program or open position grants the
… seat, so nobody is eligible for it. A scheduling manager can seat this
member in it anyway with an override, which is recorded in the audit log."_
(support code **LB-SCHED-004**).

- **If you can manage schedules,** a window opens instead: **Seat by officer
  override?**, with that message and a required **Reason** (for example,
  "Only rope-qualified member on tonight"). Select **Assign anyway** to seat
  the member, or **Keep the seat open** to back out. The assignment's notes
  start with "[Seated with officer override]" and your reason, and the
  override is recorded in the audit log.
- **If you can assign members but not manage schedules** (a delegated
  assigner, or the shift officer), you see only the refusal. Grant the seat,
  or ask a scheduling officer.

The override waives only the eligibility check for that seat. The seat limit,
leave, approved time off, another shift at the same time and, on a seat
marked **Drives apparatus**, the EVOC check all still apply. It is never
offered for a built-in seat, or for one of your own seats that something
does grant: there, the usual refusal stands, because somebody can fill it.

Changing a member's seat on their row into such a seat is refused with the
same message, and the screen offers no override there. Remove them from the
shift and assign them again from **Assign someone** instead.

To stop needing the override, grant the seat: a rank, a certification under
**Position Names**, or **Open Positions**.

### Seats that need medical clearance _(2026-12-14)_

<!-- video: 8ce-medical-clearance-seats-vertical.mp4 -->

> **Short:** [Only Cleared Members in the Firefighter Seat](https://www.youtube.com/shorts/elsGegDoztQ)

<!-- /video -->

<!-- video: 21-physicals-04-cleared.mp4 -->

> **Video:** [Decide Who's Cleared for Duty](https://www.youtube.com/watch?v=0qMOQf06YFw)

<!-- /video -->

**Who can do this:** officers who can manage schedules.

Your department can require a member to be **medically cleared for duty**
before they take certain seats, such as the interior firefighter seats. A
member is cleared when they meet every medical screening requirement marked
**Required for duty** that applies to them, grace periods included. Those
requirements are set up in Medical Screening; see
[13: Medical Screening](./13-medical-screening.md#required-for-duty-2026-12-14).

**To set it up:**

1. Open **Scheduling Settings → General** and find the **Medical clearance**
   card, below **Seat trainers**.
2. Under **Enforcement**, choose:
   - **Off**: nobody is checked. The default.
   - **Warn**: anyone can take the seats. People who can view medical
     screening see who is not cleared.
   - **Block**: a member who is not cleared cannot take the seats. A
     scheduling manager can seat them anyway with a reason, which is
     recorded in the audit log.
3. Under **Seats that need clearance**, tick each seat. Every seat your
   department uses is listed, your own seats included; training seats are
   not. With **Warn** or **Block** chosen and no seat ticked, the card says
   "No seat is marked, so nobody is checked yet."
4. Save with the **Save Settings** bar at the foot of General.

**How a member is graded.** Clearance is checked for the **date of the
shift**, not today, so a member whose physical lapses next week can be
refused a shift next month. A member who has no **Required for duty**
requirement that applies to them has nothing to meet and can take the seat.

**Under Block, what each person sees:**

- **A member signing up** is refused with _"You do not currently meet a
  requirement the department set for the … seat, so you cannot take it. An
  officer can tell you what is needed."_ The seat still shows as open in the
  sign-up picker, on the calendar and on **Open Shifts**: they learn only when
  they select it.
- **A scheduling manager assigning** a member who is not cleared gets the
  **Seat by officer override?** window, with _"This member does not currently
  meet a requirement the department set for the … seat. A scheduling manager
  can seat them anyway with an override and a reason, which is recorded in
  the audit log."_ (the refusal's support code is **LB-SCHED-005**, which the
  window itself does not show) and a required **Reason** (for example, "Chief approved
  until the requirement is met"). Select **Assign anyway** to seat them, or
  **Keep the seat open**. The reason goes **only** to the audit log, never on
  the assignment's notes, which the whole crew can read. A member who also
  needs the [officer override for a seat nothing grants](#seating-a-member-by-officer-override-2026-11-05)
  is asked about each in turn, with a separate reason.
- **Anyone else who can assign** (a delegated assigner, or the shift's
  officer) cannot put another member in a marked seat at all, cleared or
  not: _"Only a scheduling manager can seat another member in the … seat."_
  This stops anyone finding out a member's clearance by trying to seat them.
  A role that can view medical screening can seat a cleared member, but only a
  scheduling manager can override.
- **No message names medical screening.** Anyone who can see which seats are
  marked can still work out what the requirement is.

The same check applies however a member reaches the seat: signing up, an
officer's assignment, changing their seat, a swap, an offer or an open-swap
pickup. A shift generated from a pattern leaves the seat empty, as it does for
any other refusal, and reports it. Changing a member's seat into a marked one
is refused the same way, but the screen offers no override there: remove them
and assign them again from **Assign someone**.

**Who sees who is cleared.** Under **Warn** or **Block**, a person who can
view medical screening sees **Medically cleared** or **Not medically
cleared** beside each member in a marked seat, on the crew board and the crew
list. Nobody else sees either badge, and every look at them is written to
the audit log. If the badges cannot be loaded, the panel says "Medical
clearance could not be loaded, so no seat shows whether its member is
cleared." A member who needs no clearance gets no badge.

**A daily email lists who is not cleared** _(2026-12-15)_. Under **Warn** or
**Block**, with at least one seat ticked, the people who can view medical
screening are emailed each morning the members in marked seats over the next
14 days who will not be cleared on the day of their shift: name, date and
seat only. See
[13: Medical Screening](./13-medical-screening.md#daily-clearance-digest-2026-12-15).

| What if …                                                        | What happens                                                                                                                                                                                                            |
| ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| You name a shift officer who is not cleared for the officer seat | Under **Block** the shift save is refused. It is refused too if the member it moves out of the officer seat is not cleared for the firefighter seat. Seat them from the crew board first, where the override is offered |
| You move a shift to another date                                 | Under **Block**, the move is refused if a member in a marked seat is not cleared on the new date, naming them and the seat. That includes one seated by override: remove and reseat them                                |
| A member marked their own physical done                          | It does not clear them for duty until someone who can manage medical screenings saves the record                                                                                                                        |
| A member who is not cleared is put in the matching training seat | _(2026-12-22)_ Treated as the seat it trains for: refused under **Block**, with the same override, and badged on the shift                                                                                              |
| A member who is not cleared looks for a shift to pick up         | _(2026-12-22)_ Under **Block**, the seats they would be refused are left out of what they are offered. Officers still see every seat                                                                                    |
| **Warn** is chosen                                               | Nobody is told at the moment of assignment. The badges on the shift are the only warning                                                                                                                                |

![Medical clearance settings with Block selected and clearance required for the Firefighter and Officer seats](./images/03-636-medical-clearance-card.png)

![The officer override confirmation shows the Firefighter requirement, a reason, and the audit-log notice](./images/03-637-clearance-override-prompt.png)

![Medical clearance is shown for two firefighters but not the driver seat](./images/03-638-crew-clearance-badges.png)

### Eligibility settings

**Scheduling Settings → Eligibility** is a different control from rank
eligibility. Don't confuse the two:

| Setting                       | What it does                                                                                                                       |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| **Excluded from Self-Signup** | Types that can't sign up or be assigned, except to a shift open to all. By default: Prospective, Retired, Honorary, Administrative |
| **Open Positions**            | Seats any eligible member can sign up for, whatever their rank or training                                                         |
| **Members can sign up until** | When a shift stops taking sign-ups: when it starts, or 15 minutes to 1 day before                                                  |

Select **Save Eligibility Settings** to save the first two.

The seats that need medical clearance are not set here but under **General**;
see [Seats that need medical clearance](#seats-that-need-medical-clearance-2026-12-14).

- **Administrative members** can take only seats marked **Administrative
  access** on the template. A volunteer signup sheet for an outreach event is
  the exception _(2027-01-01)_: administrative and social members can sign up
  for it, or be assigned to it, like anyone else.
- **Probationary members are active, and new ones start not cleared to staff**
  _(2026-12-27)_. A new operational member who is probationary can sign in and
  take a **training seat**, but not a crew seat until they are cleared. See
  [Members in Training](./01-membership.md#members-in-training-2026-12-27).
  Members already on the roster were not changed. To stop probationary members
  signing themselves up at all, tick **Probationary** under **Excluded from
  Self-Signup**.
- **A Life member marked Retired takes no shifts** _(2026-12-29)_, whatever is
  ticked here. An officer cannot assign them either. See
  [Retired Life members](./01-membership.md#retired-life-members-2026-12-29).

> **What if an officer needs to put an excluded member on a shift?** The
> screen says admins can still assign them. The Logbook checks eligibility on
> officer assignments too, so an excluded member is refused unless the shift
> is open to all members.

A member marked **No longer rides** on their record is left out of shifts the
same way, including shifts open to all members _(2026-12-26)_. See
[Members who no longer ride](./01-membership.md#members-who-no-longer-ride).

![Scheduling settings Eligibility tab, excluding membership types from self-signup and listing open positions](./images/03-40-settings-position-eligibility.png)

### How it affects shift signup

- The dashboard's **Next 30 Days** list checks each open shift when it loads.
  A shift you can take shows **Sign Up**; one you can't shows **Not
  eligible**.
- **Sign Up** opens a drop-down list with **only the seats you are eligible
  for**, and a confirm button beside it.
- If the check couldn't run when the list loaded, **Sign Up** still shows. The
  check runs when you select it. If you are eligible for none of the seats,
  you see _"Not eligible for this shift."_ instead of a drop-down list.

![An open shift row expanded after pressing Sign Up, its position dropdown holding only the positions the member's rank qualifies for](./images/03-62-dashboard-signup-positions.png)

### Permission Model

Two permissions cover most of an officer's work here. On the Role Management
screen:

| Permission                   | Lets you                                                                              | Usually held by             |
| ---------------------------- | ------------------------------------------------------------------------------------- | --------------------------- |
| **Manage schedules**         | Create, edit and delete shifts, templates and patterns; use Scheduling Administration | Scheduling officers         |
| **Assign members to shifts** | Assign members, change their seat, remove them, edit notes                            | Shift officers, crew chiefs |

- With **Assign members to shifts** only, you can fill existing shifts but not
  create or delete them.
- **Assigning always needs Assign members to shifts** (or being the officer
  named on that shift). With **Manage schedules** alone, the crew board's
  assign controls are not shown. Give scheduling officers both.
- **The officer named on a shift** can manage that shift's crew, attendance,
  calls and close-out without either permission. Editing or deleting the shift
  itself still needs **Manage schedules**.
- **Signing yourself up** needs no special permission. Any member can sign up
  for a shift they are eligible for.

On the shift panel, the two sets of controls are easy to tell apart. **Assign
members to shifts** gives you everything on the crew board: the pencil beside a
member's seat, the ⊗ that removes them, **Assign someone** on an open seat and
**Assign someone** under the board. **Manage schedules** gives you only the
pencil and bin in the panel's header. Without the permission, those controls
are not shown.

![A shift's crew board with its per-member controls, an open seat, and the Edit and Delete buttons in the header](./images/03-57-shift-assignment-controls.png)

#### Which shifts you can open _(2026-12-15)_

<!-- video: 8cm-shifts-you-can-open-vertical.mp4 -->

> **Short:** [Why a Shift Isn't on Your Schedule](https://www.youtube.com/shorts/_gCB2DHkP_I)

<!-- /video -->

| Who                                                  | Sees on the calendar and lists, and can open                                |
| ---------------------------------------------------- | --------------------------------------------------------------------------- |
| **Manage schedules** or **Assign members to shifts** | Every shift                                                                 |
| The **Community Outreach Manager**                   | Every outreach signup sheet, plus the shifts any member could open          |
| Any other member                                     | A shift they hold a seat on, are the named officer of, or could sign up for |

- **A member who can assign sees every shift.** Before, someone with **Assign
  members to shifts** but not **Manage schedules** saw only the shifts they
  could sign up for themselves, so they could staff shifts they could not
  find on the schedule. The **Open Shifts** tab is the exception: it lists
  shifts with an open seat you could take yourself, unless you hold **Manage
  schedules**, which shows every open shift.
- **A shift's crew, check-in times and calls open only with the shift.** A
  member who cannot open a shift is refused its crew list, attendance and
  calls too, with _"You are not eligible to view this shift"_. Before, those
  were readable by a direct link even when the shift itself was refused.
- **Checking in does not open a shift.** If you checked in to a shift you
  hold no seat on and could not have signed up for, **My Shifts** lists it
  under Past, but **Details** shows _"The crew could not be loaded, so who is
  on this shift is not shown."_ Your hours are still recorded. Ask an officer
  if they need checking. A fix that shows you your own attendance there is
  planned.

### Structured Position Slots & Decline Handling

A shift's seats appear on the shift panel as a **Crew Board**, headed with
the vehicle and a count of open seats. Each seat is a row:

- **A filled seat** names the member and their seat, with an **Assigned**
  badge and a remove control.
- **An open seat** reads **Open position** (or **Optional position**) and has
  its own **Assign someone** and **Sign myself up** buttons. On a phone they
  read **Assign** and **Sign up**.

When a member declines, is removed or has time off approved for that day:

- the people chosen under **Shift Decline / Drop Alerts** are told;
- the seat goes back on the board as an open seat; and
- another eligible member can sign up for it, or an officer can assign
  someone.

> **The board only appears once the shift has seats.** They come from the
> vehicle's riding positions plus any changes made for this shift; the panel
> says so under the heading. A shift with no seats shows a plain **Crew
> Roster** of whoever is assigned, with no open seats to fill.

![A shift's crew board: open positions each offering Assign someone and Sign myself up, with the bulk Fill All Open action beneath them](./images/03-54-crew-board-open-slots.png)

**Other things to know about shift lists:**

- **My Upcoming Shifts** on the dashboard hides shifts you declined and
  shifts that were cancelled. **Open Shifts** hides shifts you already signed
  up for, and shifts that have already ended, even one dated today.
- If you cancelled a sign-up, you can sign up for the same shift again.
- A shift's head count leaves out cancelled and no-show members.

### EVOC Certification and Driver Seats

The Emergency Vehicle Operations Course (EVOC) certifies a member to drive
apparatus. The Logbook checks it in three places:

1. **Operator records.** A member's EVOC level is kept on each vehicle's
   **Operators** tab, one record per vehicle, not on the member's profile.
   Your department sets up its own EVOC levels. See
   [Membership → EVOC Certification](./01-membership.md#evoc-certification).
2. **The vehicle.** Each vehicle can say which EVOC level is needed to drive
   it.
3. **Scheduling.** The two are compared when someone is put in a
   **Driver/Operator** seat.

**How the check works.** The Logbook takes the highest level from the
member's operator records that are active, certified and not expired **on the
date of the shift**. It compares that with the vehicle's required level. A
certificate that runs out before the shift does not count.

**What happens when a member falls short:**

| **Enforce EVOC for drivers** (Settings → General) | What happens                                                                                                        |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| **On** (unless your department turns it off)      | The member cannot be assigned, or sign up, as driver. Pattern generation leaves the driver seat empty and tells you |
| **Off**                                           | The assignment goes ahead with a warning naming the required level                                                  |

A vehicle with no required level is never checked, and nor is a vehicle added
during setup rather than in the Apparatus module.

**A shift whose vehicle was deleted** _(2026-10-31)_ refuses its driver seat (or
warns, with enforcement off): _"This shift's vehicle no longer exists, so its
EVOC requirement cannot be checked. Choose the shift's vehicle again before
seating a driver."_ Pick the vehicle again in the shift's edit form. A vehicle
can no longer be deleted while a shift names it, so this only affects shifts
from before that rule.

**When an officer is refused,** a **Driver qualification required** window
opens. It says the member was not assigned as driver, and lists **who can
approve an exception**. Officers who can assign shifts, manage schedules or
manage apparatus can select **Request an exception**:

1. Choose a **Reason** (for example a parade).
2. Write a **Justification**, which is required.
3. Add any **Operating restrictions**.
4. Send it. It covers that member, that vehicle and that shift date only.

_"Exception requested — it takes effect only once a chief approves it."_ The
member stays off the driver seat until it is approved. A request does not page
anyone, so contact the approver as you normally would.

- _(2026-12-09)_ If you start typing a justification or restrictions and then
  close the window with Escape or the X, it asks before throwing the request
  away.
- _(2026-12-09)_ If the list of approvers cannot be looked up, the window
  says _"Could not look up who can approve an exception. You can still
  request one below."_ Before, a failed lookup read as if nobody held the
  permission.

**Approving exceptions.** Only members holding **Approve exceptions to the
EVOC driving requirement** can approve. By default, that is the chief ranks.
Requests are reviewed on **Who Can Fill What → Driver exceptions**, with
**Approve**, **Deny** and **Revoke**.

The same tab has **Request exception**, for a request made ahead of time
rather than from a refused assignment. Its **Apparatus** list _(2026-12-09)_
offers the vehicles in the Apparatus module, or **Any apparatus (broader —
prefer a specific unit)**. Before, it listed the scheduling rigs, and picking
any of them was refused, so only **Any apparatus** could be sent. A department
without the Apparatus module asks for **Any apparatus**. If the vehicles cannot
be loaded, the form says only **Any apparatus** is offered; close and reopen
the form to try again.

![The open Apparatus list in New exception request shows Any apparatus above the department’s vehicles, including Engine 1 and Ladder 4](./images/03-630-driver-exception-request-apparatus.png)

If the exceptions themselves cannot be loaded _(2026-12-09)_, the tab says
_"Driver exceptions could not be loaded."_ with **Try again**. Before, it
showed an empty list, which read as nobody needing an exception.

- You cannot approve your own request, or an exception for yourself. Another
  chief must do that.
- You can take back a request you raised with **Withdraw request**, and turn
  down one raised for you with **Deny** _(2026-12-28; before, only another
  chief could)_. Both need the approval permission. The request is then listed
  as denied, by you.
- Every exception has an end date, at most a year ahead. There is no
  permanent exception.
- After **Revoke**, the member is blocked from the driver seat again
  straight away. Shifts they are already on are not changed.
- A member driving under an exception is shown with a warning that gives the
  end date and any restrictions.

> **What if nobody can approve?** The window says _"Nobody currently holds
> the approval permission."_ A system administrator must give that
> permission to a chief first.

**Setting the requirement.** Edit the vehicle (**Operations → Apparatus →**
_a vehicle_ **→ Edit**) and choose a **Required EVOC Level**. The control is on
the edit form, not the detail page. It appears only once your department has
EVOC levels set up.

![The Required EVOC Level control on an apparatus, set to the level needed to drive it](./images/03-52-apparatus-required-evoc.png)

| What if…?                            | With **Enforce EVOC for drivers** on                 | With it off              |
| ------------------------------------ | ---------------------------------------------------- | ------------------------ |
| The member has no EVOC record        | Refused as driver, unless an exception is approved   | Assigned, with a warning |
| The member's certificate has expired | Refused as driver, unless an exception is approved   | Assigned, with a warning |
| The vehicle has no required level    | No check                                             | No check                 |
| The shift has no vehicle             | No check: the seat is a label, not a seat at a wheel | No check                 |

---

## Bulk Actions and Staffing View

### Bulk Confirm/Decline on My Shifts

When two or more of your assigned shifts are waiting for you to confirm, a bar
appears above them on **My Shifts**:

1. Tick the shifts one by one, or tick **Select all N awaiting your
   confirmation**.
2. Select **Confirm All** or **Decline All**. Before it gives up your seats,
   **Decline All** asks you to confirm.

The Logbook works through them one at a time, then tells you, for example,
_"4 shifts confirmed"_ and _"1 shift could not be confirmed"_.

Only shifts still waiting for an answer have a box. A confirmed shift shows a
green **Confirmed** badge and drops out of the selection, so the count always
matches what is still waiting.

![The My Shifts bulk bar: every pending assignment selected, with Confirm All and Decline All](./images/03-56-bulk-confirm-shifts.png)

> **What if one of them fails?** If you confirm five and one was cancelled by
> an officer meanwhile, the other four are confirmed. The fifth is reported as
> not confirmed and stays as it was.

When you ask for time off on **My Shifts**, the form warns you in amber if you
already have shifts in those dates, and lists them. **Alerts** on My Shifts
opens your scheduling notifications.

### Inline Approve/Deny on Requests

**Who can do this:** officers who can manage schedules.

Swap and time-off requests on the **Requests** tab have **Approve** and
**Deny** buttons on the card. Select **+ Notes** to open the review window and
add comments for the member.

- **An open swap has no Approve button.** It names nobody to take the seat, so
  it is completed when an eligible member picks it up. **Deny** still works.
- **Approving a swap with a member who isn't qualified for the seat** asks
  **Approve without qualification?** first. **Approve anyway** puts them in
  the seat and records the override. **Keep it pending** leaves the request
  as it is.

![Scheduling requests tab with swap and time-off requests](./images/03-11-swap-requests-tab.png)

### Staffing Status on Shift Cards

On the schedule, each shift is a chip coloured by its staffing, with a legend
above the grid:

| Colour | Legend                | Meaning                                        |
| ------ | --------------------- | ---------------------------------------------- |
| Red    | **2+ seats open**     | Two or more seats still empty                  |
| Amber  | **1 seat open**       | One seat still empty                           |
| Green  | **Fully staffed**     | Every seat filled                              |
| Blue   | **You're on it**      | You have a seat on this shift                  |
| Grey   | **Crew size not set** | No crew size set, so there is nothing to count |

The chip reads **N open** while a shift is short, **Full 4/4** once every seat
is taken, and **You + 2/4** on a shift you are on.

- A shift that has already run, or is closed to sign-ups, is grey and crossed
  out, and reads **N on**. There is nothing on it to act on.
- A shift with no crew size also reads **N on**, because there are no seats to
  count.
- A cancelled shift reads **Cancelled**.
- **Crew size not set** appears in the legend only when a shift on screen is
  in that state.

Switch between **Month** and **Week** at the top of the schedule. The day you
select is outlined in red.

![The weekly schedule, each shift a chip tinted by its staffing, with the legend above the grid](./images/03-55-staffing-status-cards.png)

### Assigning a Member to a Seat

**Who can do this:** officers who can assign members to shifts, and the
shift's own officer.

1. On the crew board, select **Assign someone** under the board, or **Assign
   someone** on an open seat to pick that seat for you.
2. Choose the **Position**. Open seats are marked **(open)**, and the first
   open seat is chosen for you.
3. Search for and choose the **Member**.
4. Select **Assign**.

**Fill All Open.** When two or more seats are empty, **Fill All Open (N)**
appears under the board, next to **Assign someone**. It opens one member
drop-down list per open seat, so you can fill them all at once.

> **Who is left out of the member list?** Members on leave, members with
> approved time off covering the shift date, and members already on the shift.

> **What if the member isn't allowed in that seat?** The Logbook checks
> eligibility on officer assignments too, and refuses a member not cleared for
> the seat. A driver short of the vehicle's EVOC level opens the **Driver
> qualification required** window (see
> [Position Eligibility](#position-eligibility)). For one of your own seats
> that nothing grants, an officer who can manage schedules is offered **Assign
> anyway** with a reason (see
> [Seating a member by officer override](#seating-a-member-by-officer-override-2026-11-05)).

### Other things you may notice

- **Creating a shift by hand** shows only the dates at first. Custom times,
  vehicle, officer and notes are under **Additional Options**.
- **Custom Times on Create Shift** _(2026-11-27)_. Under **Additional
  Options**, **Custom Times** has a **Start Time** and an **End Time** that
  replace the template's for this one shift; **Reset to template times** clears
  them. The end date and the line under the dates (for example "8:00 AM →
  4:00 PM (same day)") now follow the times you typed. Before, they followed
  the template: 08:00 to 16:00 typed on a night template was saved ending the
  **next** afternoon, a 32-hour shift. If you made shifts this way before the
  upgrade, open them and check the end date.

  ![Create Shift on a night template with Additional Options open: Custom Times set to 8:00 AM and 4:00 PM with Reset to template times, and the times line reading same day](./images/03-158-create-shift-custom-times.png)

- **Create Shift waits for the shift templates** _(2026-12-22)_. If they cannot be
  loaded, the form says so with **Try again**, and **Create Shift** stays off
  until they load. Before, it could offer built-in shift types that were not
  your department's.
- **A shift made by hand matches one a pattern makes.** It takes the
  template's seats and smallest crew when the template has seats, and runs the
  template's full length, so a 48-hour template ends two days later. An
  **Event / Special** template can be used with no vehicle.
- **A new, deactivated or deleted template shows in Create Shift at once**
  _(2026-11-27)_. Before, Create Shift kept its old list until the page was
  reloaded, and choosing a template that had since been deactivated was
  refused.
- **Picking a template** when creating a shift: if your department has more
  than 5 templates, a search box appears.
- **Asking for a swap** offers two cards to choose between: an open swap or a
  swap with a named member.
- **Buttons are at least 44 pixels** on phones and touch screens, so they are
  easy to tap.

## Edge Cases

These describe what The Logbook does in unusual situations when members are
assigned, time off is approved, shifts are generated, and staffing is checked.

### Assigning members to shifts

| What happened                                                                         | What it means / what to do                                                                                                                                                                                                                                                      |
| ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "Member is already assigned to this shift"                                            | They already hold a seat on it. A seat they declined, or that was cancelled, does not count. They can sign up again after declining, being cancelled, or approved time off                                                                                                      |
| Two officers add the same member at the same moment                                   | The second one gets "Member is already assigned to this shift". Nothing is doubled                                                                                                                                                                                              |
| "Member has a conflicting shift on …" with one or more dates                          | Their times overlap another shift they hold on the day before, the same day, or the day after. All the clashing dates are listed                                                                                                                                                |
| A shift has no end time                                                               | The Logbook cannot compare times, so any other shift that member holds on the same date counts as a clash                                                                                                                                                                       |
| "Member is on leave of absence for this date"                                         | They have an active leave of absence on the shift's date. Only the date is checked, not the hours                                                                                                                                                                               |
| A member with approved time off is assigned                                           | Refused. Approved time off blocks assignments in those dates                                                                                                                                                                                                                    |
| A member's name in the picker ends **— leave requested**                              | They have asked for leave covering the shift's date and it is not decided yet. You can still assign them. If the leave is approved, that assignment is cancelled                                                                                                                |
| An officer assigns an Officer, Captain or Lieutenant to a shift with no shift officer | That member becomes the shift officer automatically, with no notification. This never happens when a member signs themselves up                                                                                                                                                 |
| The shift officer is changed to someone else                                          | Anyone else in the **Officer** seat is moved to **Firefighter**. Nobody is notified                                                                                                                                                                                             |
| A probationary member signs up or is assigned                                         | A new one starts not cleared to staff and can take only training seats, until training or an officer clears them _(2026-12-27)_. After that it is allowed. To stop them signing themselves up, exclude their membership type under **Eligibility** in Scheduling Administration |
| An evening shift today shows as already past                                          | It should not. The Logbook dates "today" by your department's time zone, for the open shifts list, the calendars, swap expiry, leave and the compliance report. Ask an administrator to check the department time zone                                                          |

### When time off is approved

| What happened                                | What it means / what to do                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Time off is approved                         | Every shift the member is assigned to in those dates that has not started is cancelled. The officer's notes say how many, e.g. "2 conflicting assignments auto-cancelled"                                                                                                                                                                                                                                                                                                                                                                                           |
| Which assignments are cancelled              | Only active ones. Seats they already declined or that were already cancelled are left alone                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| The dates include a shift already closed out | _(2026-11-27)_ That seat is kept, with its hours. Before, it was cancelled although the shift had been worked and credited. _(2026-12-22)_ Any shift that has already started, or is over, is kept too, closed out or not                                                                                                                                                                                                                                                                                                                                           |
| Pending swaps for those seats                | Cancelled, and both members are told                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| "Time-off request is no longer pending"      | Someone has already approved, denied or cancelled it. Only pending requests can be reviewed or cancelled. _(2026-12-16)_ A member who cancels at the same moment an officer approves now gets "Unable to cancel time-off request. Time-off request is no longer pending." and the approval stands. Before, the cancel could overwrite an approval that had already cancelled the member's seats. A swap cancelled as it is approved or picked up answers "Unable to cancel swap request. Swap request is no longer pending." the same way, and the seat stays moved |

### Generating shifts from a pattern

| What happened                                                        | What it means / what to do                                                                                                                                                                                                                                                                                                                                         |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A template ends earlier in the day than it starts (e.g. 19:00–07:00) | The shift ends the next morning. The Logbook handles this for you                                                                                                                                                                                                                                                                                                  |
| Some dates got no shift, or "no new shifts" were created             | The Logbook skips a date that already has a shift **from this pattern's template** starting at the same time, including one that was cancelled. Since 2026-10-24 another unit's shift, or a shift added by hand, at the same time no longer stops the pattern's shift being made. Since 2026-10-31 it also skips a date whose generated shift was deleted or moved |
| The toast says some members were not seated                          | Each platoon member is placed in the first seat they are cleared for, with the same checks as assigning by hand: rank and seat eligibility, the seat's cap, leave, time off, another shift at the same time and the driver rule. The toast names who was left off and why. Their seat stays open                                                                   |
| An overnight or 24-hour shift on a daylight-saving day               | It ends at its usual clock time, not an hour early or late                                                                                                                                                                                                                                                                                                         |
| A shift made from a template that is open to all members             | The shift is open to all members too                                                                                                                                                                                                                                                                                                                               |
| A pattern is saved with a negative **Days On** or **Days Off**       | _(2026-11-27)_ Refused. Both must be 0 or more. Before, "2 on, -2 off" was accepted and made a cycle of no days, which generation could not run                                                                                                                                                                                                                    |
| Generating the same range twice                                      | Safe. Shifts that already exist are skipped                                                                                                                                                                                                                                                                                                                        |
| A platoon member is on approved time off or leave                    | They are left off the generated shifts on those dates. Their seat stays open for someone to fill                                                                                                                                                                                                                                                                   |

### Staffing counts

| What happened                                              | What it means / what to do                                                                                                         |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| The shift has named crew positions                         | Staffing is checked seat by seat: each required position must be filled by someone in that position (capital letters don't matter) |
| The shift has no named positions                           | Staffing compares the number of people against the shift's minimum crew (or the apparatus's minimum)                               |
| Some members are pending, declined, cancelled or a no-show | They do not count. Only members whose assignment is **assigned** or **confirmed** count toward staffing                            |

---

## Troubleshooting

| What happened                                                                                                                                                    | What it means / what to do                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| You cannot sign up for an open shift                                                                                                                             | Check that the shift still has an open seat your rank can fill, and that your membership type is not excluded from signing up. See the rows below                                                                                                                                                                                                                                                                                                                                                                  |
| **Sign Up** button missing, or signup shows no positions                                                                                                         | Your rank may not be cleared for the seats still open, or your membership type may be excluded from self-signup. An administrator checks the operational ranks in Members administration and **Eligibility** in Scheduling Administration                                                                                                                                                                                                                                                                          |
| "Member is on leave of absence for this date"                                                                                                                    | The member has an active leave covering the shift date. The leave must end, or be turned off, before an officer can assign them. The member cannot sign themselves up either, unless the department allows it _(2026-12-27)_                                                                                                                                                                                                                                                                                       |
| Attendance hours are missing                                                                                                                                     | The member needs both a check-in and a check-out. If they never checked in, the officer can add hours at close-out                                                                                                                                                                                                                                                                                                                                                                                                 |
| Shift hours do not appear in training compliance, or look wrong                                                                                                  | Hours come from attendance. A shift with no check-in and check-out adds no hours. Check the attendance times on the shift                                                                                                                                                                                                                                                                                                                                                                                          |
| Generated shifts do not appear on the calendar                                                                                                                   | Move the calendar to the dates you generated. Also see "Some dates got no shift" under [Edge Cases](#edge-cases)                                                                                                                                                                                                                                                                                                                                                                                                   |
| The platoon rotation seems a day off                                                                                                                             | Platoon A starts on the pattern's **Start Date**, then B the next day, then C. If the wrong platoon is on day 1, the pattern's start date is wrong. Delete the shifts it made that have not happened yet, delete the pattern (deleting a pattern leaves its shifts), and create it again with the right start date                                                                                                                                                                                                 |
| A staffing warning on a fully staffed shift                                                                                                                      | A member whose assignment is still pending does not count toward staffing. Check every member on the crew is assigned or confirmed                                                                                                                                                                                                                                                                                                                                                                                 |
| A swap request is stuck on pending                                                                                                                               | It depends on the kind. An open swap waits for an eligible member to pick it up. A Specific Shift waits for an officer. An exchange waits for the other member to accept, then for an officer. An offer to a named member waits for that member or an officer. See [Shift Swap Requests](#shift-swap-requests)                                                                                                                                                                                                     |
| A swap is still pending after the member left the shift                                                                                                          | It should not be. Removing, declining, reassigning or cancelling the seat cancels its swaps and tells both members. Refresh the page                                                                                                                                                                                                                                                                                                                                                                               |
| Scheduling screens show old information                                                                                                                          | Since 2026-10-24, a change made in the shift panel also refreshes **My Shifts** and **Open Shifts**, and the board's "today" follows your department's calendar day, moving over at midnight on a tablet left open. Since 2026-11-27 the **Today** button and the day the schedule opens on use the department's day too, not the device's clock, and stepping quickly through weeks or months no longer leaves one month's shifts under another month's heading. If something still looks stale, refresh the page |
| A shift's date reads a day early or late                                                                                                                         | Fixed on 2026-10-24: shift, leave and pattern dates now show as the calendar day they were set for, whatever time zone the device is in                                                                                                                                                                                                                                                                                                                                                                            |
| You cannot find scheduling settings                                                                                                                              | They are under **Administration → Scheduling Administration**. You need the **Manage schedules** permission. Ask your administrator                                                                                                                                                                                                                                                                                                                                                                                |
| **Decline** answers "Unable to decline assignment." followed by "Shift was finalized", "Shift was cancelled" or "This assignment is no longer active to decline" | _(2026-11-27)_ A seat on a closed-out or cancelled shift can no longer be declined, and neither can a seat that was already cancelled or marked a no-show. Nothing changed and no officer was told a seat opened. If your hours on a closed-out shift are wrong, ask a scheduling administrator                                                                                                                                                                                                                    |
| Shift Templates shows a red message with **Retry** instead of your templates                                                                                     | _(2026-11-27)_ The list failed to load; your templates are still there. Select **Retry**. Before, a failed load read **No Templates Yet**, which looked as if they had been deleted                                                                                                                                                                                                                                                                                                                                |
| "Too many requests" or a similar message when signing up                                                                                                         | You sent too many requests in a short time. Wait a minute and try again                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| You need to change a shift's times                                                                                                                               | Officers who can manage schedules can edit start and end times, apparatus, colour and notes from the shift detail panel                                                                                                                                                                                                                                                                                                                                                                                            |
| You need to change a member's position on a shift                                                                                                                | Change it directly on the shift's crew list. You do not need to remove and re-add them                                                                                                                                                                                                                                                                                                                                                                                                                             |
| You can see assignment controls but get "Access Denied" or an error                                                                                              | Editing the shift needs **Manage schedules**. Adding members to it needs **Assign members to shifts**; **Manage schedules** alone is not enough. The shift's own shift officer can manage its crew. Ask your administrator                                                                                                                                                                                                                                                                                         |
| An equipment check template does not appear for the shift                                                                                                        | The template must be assigned to the shift's apparatus (or its type), and your position must match one of the template's positions                                                                                                                                                                                                                                                                                                                                                                                 |
| An equipment check fails an item that works                                                                                                                      | Check the item's expiration date. Expired items fail automatically, whatever result you enter                                                                                                                                                                                                                                                                                                                                                                                                                      |
| The apparatus shows a deficiency badge although a check passed                                                                                                   | A later full check must pass every item to clear it. A partial check does not clear it                                                                                                                                                                                                                                                                                                                                                                                                                             |
| An equipment check photo will not upload                                                                                                                         | Photos must be JPEG, PNG or WebP, and 5 MB or smaller. You can add up to 3 photos per item                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Equipment check reports show no data                                                                                                                             | At least one check must have been submitted. Check the date range                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Barcode or QR scan does not work on a desktop                                                                                                                    | On a desktop or laptop, The Logbook uses the built-in front camera. Allow camera access in your browser                                                                                                                                                                                                                                                                                                                                                                                                            |
| You get too many scheduling emails                                                                                                                               | Shift reminders and assignment emails are the **Shift notices** kind. An officer's "a member declined a shift" and "shift drafts finalized" emails are **Scheduling officer duties**. You can switch a kind off and still get the in-app notice, unless your department has made it required                                                                                                                                                                                                                       |
| You cannot write the apparatus NFC tag from the shift panel                                                                                                      | Writing the tag needs the **Write NFC shift check-in tags for apparatus** permission. Printing the QR card does not                                                                                                                                                                                                                                                                                                                                                                                                |
| You use a screen reader and the buttons sound alike                                                                                                              | Each row's buttons name their shift or member, such as "Sign up for shift on Sun, Oct 4, 7:00 AM (E-1)" or "Approve swap for _name_"                                                                                                                                                                                                                                                                                                                                                                               |

---

## Realistic Example: Setting Up a 24/48 Platoon Rotation

This walk-through shows a full scheduling setup, from template to a month of
shifts, for a typical department.

### Background

**Oakville Fire Department** is moving from a paper schedule to The Logbook.
Captain **Mike Reilly**, the scheduling officer, needs a three-platoon, 24/48
rotation for **Station 1**, starting April 1. The station runs one engine
(Engine 1) with a crew of at least 4.

The three platoons are:

- **A Platoon**: Lt. Davis, FF Carter, FF Nguyen, FF Patel
- **B Platoon**: Lt. Morrison, FF Brooks, FF Kim, FF Walsh
- **C Platoon**: Lt. Hernandez, FF Cooper, FF Yamada, FF Schmidt

Platoons are turned on for the department (see
[Enabling Platoons](#enabling-platoons)). Each member has been given their
platoon (see
[Assigning Members to Platoons](#assigning-members-to-platoons)).

---

### Part 1: Creating the Shift Template

Capt. Reilly goes to **Administration → Scheduling Administration → Shift Planning →
Templates** and selects **New Template**.

| Field                          | Value                                       |
| ------------------------------ | ------------------------------------------- |
| **Name**                       | Station 1 — 24-Hour Shift                   |
| **Category**                   | Standard                                    |
| **Vehicle**                    | Engine 1                                    |
| **Starts at**                  | 07:00                                       |
| **Ends at**                    | 07:00 (next day)                            |
| **Smallest crew that can run** | 4                                           |
| **Crew Positions**             | 1 Officer, 1 Driver/Operator, 2 Firefighter |

Under the two times the form reads _"7:00 AM to 7:00 AM — 24 hours, a full
day."_ It works the length out from the times, so there is no hours box to
fill in. (**Total hours on duty** appears only when you tick **This shift runs
longer than the times above**, for a 48-hour tour.)

He selects **Create Template**. The template is now in the list and can be
reused for any 24-hour shift at Station 1.

---

### Part 2: Generating the April Schedule

Next he opens **Shift Planning → Patterns** and selects **New Pattern**. He
chooses **Manual Setup** and fills in:

| Field                  | Value                     |
| ---------------------- | ------------------------- |
| **Pattern Type**       | Platoon Rotation          |
| **Days On**            | 1                         |
| **Days Off**           | 2                         |
| **Pattern Name**       | Station 1 24/48           |
| **Shift Template**     | Station 1 — 24-Hour Shift |
| **Start Date**         | April 1                   |
| **Number of platoons** | 3 (A, B and C)            |

The **Start Date** is the day the cycle starts counting from. Platoon A works
that day, B the next day, and C the day after. The platoon list shows how many
members each platoon has, so he can see nobody is missing.

He selects **Create Pattern**. Then, on the new pattern, he selects **Generate
shifts**, enters **Start Date** April 1 and **End Date** April 30, and selects
**Generate**.

The Logbook creates 30 shifts, one per day, straight onto the calendar:

```
April Schedule — Station 1

  Sun   Mon   Tue   Wed   Thu   Fri   Sat
              1(A)  2(B)  3(C)  4(A)  5(B)
  6(C)  7(A)  8(B)  9(C)  10(A) 11(B) 12(C)
  13(A) 14(B) 15(C) 16(A) 17(B) 18(C) 19(A)
  20(B) 21(C) 22(A) 23(B) 24(C) 25(A) 26(B)
  27(C) 28(A) 29(B) 30(C)
```

Each platoon works every third day. A Platoon works April 1, 4, 7, 10, 13, 16,
19, 22, 25 and 28 (10 shifts). B and C also work 10 shifts each.

---

### Part 3: Checking the Crews

Because the members already belong to platoons, each generated shift is
already staffed with its platoon. Anyone on approved time off or leave that
day is left off, and their seat stays open.

Each member is placed in the first seat they are cleared for. So Lt. Davis,
who is cleared for the officer's seat, is in **Officer**, and a firefighter
who is not cleared to drive is in a **Firefighter** seat. A member who cannot
be seated is left off, and the message after generating names them and says
why.

Capt. Reilly opens the first A Platoon shift (April 1) from the calendar to
check it. To move someone, he selects the pencil beside their position on the
crew list.

The **Crew** box at the top reads **4 assigned / 4 positions**. If a seat
were empty it would read **3 assigned / 4 positions**, and the **Crew Board**
heading would show **1 open**. (The **Readiness** line, with _"4 of 4
positions filled"_, appears on the day of the shift, not before it.)

To fill an empty seat, he uses **Assign someone** on that seat.

Each member sees their shifts on their **My Shifts** tab.

---

### Part 4: Handling a Swap Request

On April 8, FF Brooks (B Platoon) wants to trade his April 8 shift for
FF Nguyen's April 10 shift (A Platoon):

1. FF Brooks opens **My Shifts**, and selects **Swap** on his April 8 shift.
2. He chooses **Exchange With a Member**, and picks FF Nguyen's April 10 seat
   under **Exchange With**.
3. He gives a reason and selects **Submit Request**.

FF Nguyen gets a notice, opens the **Requests** tab and selects **Accept**. Only
then does Capt. Reilly see the exchange there, and select **Approve**. The
Logbook updates both shifts:

- April 8: FF Nguyen works, instead of FF Brooks.
- April 10: FF Brooks works, instead of FF Nguyen.

Both members see the change on their **My Shifts** tab.

---

### Part 5: End-of-Month Compliance Check

At the end of April, Capt. Reilly opens **Administration → Scheduling Administration →
Scheduling Reports → Shift Compliance** and selects **Check Compliance**.

The department has a training requirement: **"Minimum 8 shifts per month"**
(type: Shifts, every month).

For April, the report shows (simplified):

| Member        | Required Shifts | Completed | Status    |
| ------------- | --------------- | --------- | --------- |
| Lt. Davis     | 8               | 10        | Compliant |
| FF Carter     | 8               | 10        | Compliant |
| FF Nguyen     | 8               | 10        | Compliant |
| FF Patel      | 8               | 10        | Compliant |
| Lt. Morrison  | 8               | 10        | Compliant |
| FF Brooks     | 8               | 10        | Compliant |
| FF Kim        | 8               | 10        | Compliant |
| FF Walsh      | 8               | 10        | Compliant |
| Lt. Hernandez | 8               | 10        | Compliant |
| FF Cooper     | 8               | 10        | Compliant |
| FF Yamada     | 8               | 10        | Compliant |
| FF Schmidt    | **4** (leave)   | 5         | Compliant |

FF Schmidt was on a leave of absence from April 1 to 15. This department's
**Months on leave** setting is **15-day rule: half**, which excuses half of a
month once leave covers 15 days of it, so the requirement was reduced from 8 shifts to 4. FF Schmidt worked 5
shifts in the rest of the month and is Compliant. (Under the default setting,
any day of leave excuses the whole month.) See
[Leave of Absence Adjustments](#leave-of-absence-adjustments).

> **Tip.** These numbers feed the Training module's Compliance Matrix too.
> Members and training officers see the same figures in both places. Nobody
> needs to type shift data into training records.

---

## If You Learned an Older Version

If you are following older notes, an older recording or an SOP, these things
have moved, been renamed or work differently.

### Renamed or moved

- **Scheduling setup moved.** Settings, templates, patterns, reports,
  platoons and "who can fill what" are under **Administration → Scheduling
  Administration**, not tabs on the scheduling page. The old addresses for those
  pages show **Page not found**. Open the page from the menu and update any
  bookmark or SOP link.
- **Equipment checks are part of Inventory.** The **Equipment Checks** tab and
  the **Supply** tile on the scheduling page are gone. Crews use **Operations →
  My Checklists**; officers use **Operations → Fleet Readiness** and
  **Inventory Administration → Equipment Checklists**. The supply worklist is
  **Inventory Administration → Expiring on Apparatus**. Old links to the equipment pages
  show **Page not found**.
- **Checklist settings** (prompting crews at shift start and end, and how long
  the check-in link works) are at **Inventory Administration → Equipment Checklists →
  Checklist settings**.
- **Buttons with new names:** **Assign someone** (there is no Add Assignment),
  **Close out shift** (not Finalize), **Calls** and **Log Call** (not Calls /
  Runs), and on the Shift Reports tab **About me** and **Written by me**.
- **Shift Reports settings sections** are **What's turned on**, **Filing &
  Validation** and **Form Sections**.
- **Shift Details** opens as a window in the middle of the screen.
- **"Trade" is now "swap"** on screen.
- **The Hours cards** read **This month / This year / All time**.
- **The dashboard's "My Upcoming Shifts" panel** is part of the **Next 30
  Days** list.
- **The checklist builder was rebuilt.** Item types are five: Function, Count,
  Level, Expiry and Present. "Text" is a read-only statement. Nesting a location uses
  the **indent** button.

### Works differently now

- **Signing up for an open shift puts you straight on the roster.** No
  officer reviews it.
- **Open Shifts lists only shifts with a seat you are cleared for.** Officers
  who manage schedules still see every gap.
- **An Open Swap is picked up by an eligible member**, not approved by an
  officer. A **Specific Shift** swap is decided by an officer only. An
  **Exchange With a Member** needs the other member's **Accept** first, then an
  officer's approval _(2026-12-22)_.
- **EVOC blocks an uncertified driver** unless a chief approves an exception or
  the department turns off **Enforce EVOC for drivers**. Assignments that went
  through before may now be refused.
- **Past shifts lock.** Once the roster locks, confirm, decline, withdraw and
  remove are no longer offered.
- **Probationary members can sign in and be scheduled**, once they are cleared to
  staff. One added since 2026-12-27 starts not cleared, unless your department
  turned that off.
- **Outside-department shifts can wait for approval** _(2026-11-05)_, if your
  department switches on **Require approval for outside-department shifts**.
  It is off after an upgrade, so nothing changes until someone turns it on.
- **An open swap now puts a bell notification in front of every member it is
  offered to** _(2026-11-05)_. There is still no email or text for it.
- **A seat of your own that nothing grants can be filled by officer
  override** _(2026-11-05)_, and a certification can now clear a member for
  one of your own seats. Seats saved before the upgrade have no
  certifications ticked, so nobody's eligibility changes until you tick one.
- **The Platoons page and a shift's platoon roster need permission** to manage
  schedules (or, for the roster, to assign members or be the shift officer).
- **A failed equipment-check item needs a note** before you can submit.
  **Set All to Par** asks first when it would raise a count.
- **The call volume report counts a call once** even when several units logged
  it. A figure quoted from an older report may count shared calls twice.
- **Seats can require medical clearance** _(2026-12-14)_. A member refused a
  seat they could always take, with "does not currently meet a requirement
  the department set", is not cleared for duty in Medical Screening. It is
  **Off** after an upgrade, so nothing changes until someone turns it on. See
  [Seats that need medical clearance](#seats-that-need-medical-clearance-2026-12-14).
- **A compliant member reads 100% on an hours row of the Shift Compliance
  report** _(2026-12-15)_. A percentage quoted from an older report may be a
  little lower for the same hours.

### Things to check if your department has used The Logbook for a while

- **Hours requirements on the Shift Compliance report.** An hours requirement
  appears there only if **Shift attendance satisfies this requirement** is
  ticked. Tick it once on each hours requirement that should stay on the
  report.
- **Apparatus-type skill and task lists** on the shift report form once had no
  effect. If you set some up and gave up on them, they work now.
- **Skill evaluations** can now be added under **Training Administration →
  Evaluations → Skill Evaluations** (once **Training Admin → Setup**), so skill
  tags no longer all read amber.
- **Outside shifts logged as a date and hours** offer **Enter start and end
  times instead**. Update them when convenient.
- **Shifts created with Custom Times before 2026-11-27.** A shift whose
  custom times ended earlier in the day than the template's (a day shift made
  from a night template) may have been saved ending a day late. Check its end
  date; see [Other things you may notice](#other-things-you-may-notice).
- **Six scheduling notification switches and "Require assignment
  confirmation" were removed** because they did nothing. The notices they
  seemed to control are always sent.

---

**Previous:** [Training & Certification](./02-training.md) | **Next:** [Events & Meetings](./04-events-meetings.md)

## Pre-Shift Work and Importing Shift History _(2026-10-11)_

### Timing work you do before check-in opens

<!-- video: 8gj-pre-shift-work-vertical.mp4 -->

> **Short:** [Prep Work Before Check-In Opens](https://www.youtube.com/shorts/QsYERQVZeyY)

<!-- /video -->

Vehicle check-in opens two hours before a shift. A member who does the
equipment check the afternoon before a 04:00 start used to have no way to record
that hour. Now they can, without stretching their shift attendance back over the
night in between.

**As a member**

1. Scan the vehicle's QR code or tap its NFC tag while check-in is still closed.
2. Under the disabled **Check In** button, choose **Doing pre-shift work?**.
   It asks **Which shift is this work for?** and lists your rostered shifts
   starting in the next 48 hours (the scanned vehicle's shift first). Pick
   one and choose **Start pre-shift work**.
3. When you finish, scan the vehicle again (or choose **End pre-shift work**).
   Checking in to the shift also ends a session still running. A session left
   open for more than 24 hours needs an officer to enter when it ended.

**Nothing counts until an officer approves it.** The shift officer, or anyone
with `scheduling.manage`, approves, adjusts or rejects the time from the
close-out wizard, the shift panel, or the **Pre-shift time awaiting review**
queue on Shift Close-Out. A shift officer cannot approve their own time; it
waits for someone with `scheduling.manage`, who may approve anyone's, their
own included. A shift can
be finalized with sessions still waiting; approving one afterwards updates the
shift's total hours.

> **Hint:** Approved pre-shift time adds **hours, never a shift**. It shows in
> the member hours report, My Hours, the scheduling summary, the administration
> hub's monthly hours and the Shift Compliance hours column, but it does not
> make a member "present" for an extra shift.

**Turning it off.** Shift Settings → **Allow pre-shift work** (on by default).
Off stops new sessions; running ones can still be ended and reviewed.

### Importing years of past shifts

<!-- video: 8gl-shift-history-import-vertical.mp4 -->
<!-- /video -->

A department moving off another scheduling system can bring its history in
rather than starting from zero. It needs `scheduling.manage`.

1. Go to **Administration → Scheduling → Close-Out & History → Shift History
   Import** (`/scheduling/admin/history-import`).
2. Download the CSV template (one row per member per shift), fill it in and
   upload it. Every time in the file is read in the department's time zone,
   which the form names under **Times in the file**; export the file in that
   zone _(2026-12-21; before, the form let you choose another zone)_. The
   upload is a **draft**; nothing is written yet.
   A file the reader cannot handle, such as one with a single huge cell or
   one that is not plain text, is refused with _"The file could not be read
   as CSV: a cell may be too large, or the file may not be plain text. Save
   it again as CSV and upload that."_ _(2026-12-01; it used to answer "An
   unexpected error occurred")_.
3. Open the draft and work through its tabs. Each issue links to the tab that
   settles it: **Members** (map to an existing member, or create a former member
   as an **archived** former member with no password, who is sent no email;
   the record keeps the file's email address when it has one. They stay off the current roster; the Members list opens on **All Current**, and **Archived** or **All Statuses** still show them. A bulk create handles names
   nobody matches), **Units** (your own apparatus, another agency's unit, or add
   a new outside unit; names must match exactly, so `A106` is not `A106E`),
   **Positions**, **Shifts** (the shifts the import proposes; a member's entry
   joined to a shift on anything short of a full match shows its score, such
   as **85% match**, with **Same shift** and **Keep separate**), joined entries
   and duplicates, and **Rows** (edit, revert
   or exclude any row).
   _Added 2026-11-10, date added 2026-11-21._ A row flagged for **overlapping
   times** shows its date, start and end as boxes right in the **Date** and
   **Times** cells, with one **Save** button. An overlap is nearly always one
   mistyped value, often the date of an overnight shift typed on the same day
   as the one before it, so you can fix it without opening the row's edit
   dialog. Press Enter in any box, or select **Save**; only the values you
   changed are sent, as one ordinary row edit, so **Revert** still brings back
   the file's value. Only the fields your column mapping reads are offered (a
   file with a date column but no time columns gets the date alone). An
   excluded row keeps its plain text.
4. Choose **Commit import**. The dialog says plainly that the commit **cannot
   be undone as a batch**; each shift it adds is corrected one at a time like
   any other.
   The exception _(2026-11-19)_: batches sent here by a **Historical Data
   Import** can be undone together from that import's page, with **Undo this
   step** under its shift hours step. See
   [Integrations > Undoing a step](./16-integrations.md#undoing-a-step).
   _(2026-12-06)_ The message after a commit counts everything it wrote, for
   example "Imported 42 attendance records on 12 shifts and 3 outside-agency
   entries; added 1 outside unit". It reads "Import committed" when the batch
   wrote nothing new.

![A draft import's Rows tab on Need attention, filtered to Overlapping times: Sofia Marchetti's two E-2 rows, the night shift and the next morning's 06:00 entry, each with its date, start and end as boxes and a Save button](./images/03-141-history-import-rows-overlap.png)

How it reads your file: an end time at or before the start time means the shift
crossed midnight; back-to-back entries for one member on one unit with a gap of
30 minutes or less are **joined** into one (use **Split apart** on the Shifts
tab, or **Rejoin** on the Rows tab, to override); crews are grouped by unit and
day; a score of 90 or more is accepted automatically and 60–89 is held for you.
Shifts already in the system, and hours already recorded for another agency's
unit, are matched so importing the same file twice adds nothing.

**Taking back an answer about a shift already on the schedule** _(2026-11-20)_.
When a proposed shift is a 60–89% match for one already on your schedule, the
**Shifts** tab asks **Add to that shift** or **Import separately**. Once you
answer, the card says what you chose ("You chose to add these members to that
shift." or "You chose to import it as a separate shift (_N_% match).") with an
**Undo** link. On the **Rows** tab, and in a row's edit dialog, every row of
that shift shows "Decided: add to the shift already on the schedule" (or
"import separately from…") with the same **Undo**. Undo puts the question back,
so a wrong click no longer means discarding the draft and its other decisions.
A match of 90% or more is joined without asking and has nothing to undo.

![A draft import's Shifts tab: the proposed E-1 shift on August 7, a 75% match for the shift already on the schedule, answered Add to that shift and now reading "You chose to add these members to that shift." with an Undo link](./images/03-139-history-import-existing-undo.png)

**Every outside-agency entry on the Shifts tab** _(2026-11-22)_. Rows on
another agency's unit are listed under **Outside-agency hours** at the bottom
of the **Shifts** tab, 50 to a page, with page buttons once there are more
than 50. Before, the list stopped at the first 200 and sent you to the
**Rows** tab for the rest.

**Remembered decisions.** Departments usually import over several files from the
same old system. Once an import is committed, its member, unit and position
decisions are remembered, and later drafts apply them (marked **Remembered**)
beneath whatever you decide on that draft. A discarded draft teaches nothing.

**Adding an outside unit** _(2026-11-08)_. On the **Units** tab, **Add as an
outside agency's unit…** asks for the agency from a list of the agencies you
already have, so a misspelling cannot create a second one. Choose **New
agency…** in that list to type a name instead. A unit the import adds starts
**hidden from members**: an old file names vehicles that have been retired as
well as ones still in service. If members should still log hours on it, switch
it on in **Outside Apparatus** settings after you commit. Units already hidden
stay pickable in the import, marked **hidden from members**. Names that are not
a vehicle at all (`POV`, `Other EMS`) can each be sent to **Catch-all: Other**.
That puts all of them on a single outside unit named **Other**, under an agency
named **Other**, created on the first commit and reused after that.

![A draft import's Units tab: POV and Other EMS both recorded on the catch-all Other unit, and Medic 7 open on Add as an outside agency's unit with Lakeside Volunteer Rescue picked from the Agency list, Medic 7 in the Unit box, and the note that a unit added here starts hidden from members](./images/03-140-history-import-units.png)

**Shift notification CC boxes** _(2026-11-09)_. The four **CC additional email
addresses** boxes in Scheduling notification settings now refuse text that is
not an email address, and a duplicate, and say why under the box. Each saved
address has a **Remove** button named for the address. Before, "bob" was
accepted and saved onto the CC list.
_(2026-12-11)_ Adding or removing an address saves at once, and the section
is locked while it saves. The cursor now returns to the box when the save
ends, so you can type the next address straight away. It does not move if you
had already clicked or tabbed somewhere else.

**End-of-shift summary groups call types** _(2026-11-09)_. The email and the
in-app notice now list each call type once with a count, most frequent first
("EMS ×10"), instead of one line per call. Every type is listed; the old notice
stopped after five calls and the email after ten.

**Retired units of your own.** To stop a unit of your own being scheduled,
**archive** it in the Apparatus module, or **deactivate** it on the basic
apparatus list. Either one removes it from the shift and template pickers. The
import still offers it, marked **retired**, because years of history ran on it.

Imported shifts are written already finalized: they count toward hours and shift
compliance, but send no notifications and skip the equipment-check gate and
completion-report drafts.

**Review-screen wording** _(2026-10-14)_. Issue messages now read "an 85% match"
(the article follows how the number is spoken). Seats show your department's
label (**EMT**) rather than the stored token (`ems`) on the **Shifts** and
**Positions** tabs and in the seat dropdown. A shift that ends on a later day
dates its end in the card heading, so a 25.5-hour attendance no longer reads as
"6:00 AM - 7:30 AM". Counts read "1 shift", "1 entry" and "1 archived
former-member record".

![Shift History Import: the upload form, with its note naming the time zone the file is read in, above the list of imports, one draft waiting for review](./images/03-120-history-import-list.png)

_(2026-12-21)_ The upload form no longer offers a time zone. Every file is read
in the department's time zone, which the form names; export the file in that
zone. The picker in the screenshot above is gone. If the department's zone was
changed after you opened the page, the upload is refused with _"Files are read
in the department's time zone, …. Export the file in that time zone and upload
it again."_ Reload the page so it names the new zone.

**A draft uploaded before a time zone correction** _(2026-12-21)_. The
**Columns & time zone** tab no longer has a zone picker either. It reads
"Times are read in _zone_, the department's time zone." If the hours look an
hour or more off, the file was written in another zone: export it again in the
department's zone and upload that. If someone changed the department's zone in
Settings after a draft was uploaded, the tab shows a warning and a **Re-read
in** _new zone_ button, and the **Issues** tab lists "This file was read in
_old zone_, but the department's time zone is now _new zone_…", which blocks
the commit. Select **Re-read in** _new zone_, then check the times. Member,
unit and position decisions and row edits are kept. Answers to probable
matches with shifts already on the schedule (**Add to that shift** /
**Import separately**) are cleared and asked again, because the new times can
pair a row with a different shift. Batches sent from a **Historical Data
Import** follow the same rule _(2026-12-22; before, they were committed in the
old zone with no warning)_.

![The Time zone box of a draft's Columns & time zone tab: Times are read in America/Chicago, and a warning that the department's time zone is now America/New York, with the Re-read in America/New York button](./images/03-651-history-import-stale-zone.png)

![A draft import's Members tab with Show settled ticked: three names from the file marked No match, each with a Choose… picker, above the names matched automatically to members on file](./images/03-121-history-import-members.png)
