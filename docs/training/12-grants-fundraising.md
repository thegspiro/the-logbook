# Grants & Fundraising

The Grants & Fundraising module follows a fire department grant from start to
finish: finding the program, applying, the award, tracking spending, and the
reports the grantor asks for. It also handles fundraising: campaigns, donors,
donations, pledges and fundraising events, and it can read in the donations,
tickets and memberships a department sells through Zeffy.

---

## Table of Contents

1. [Grants & Fundraising Overview](#grants--fundraising-overview)
2. [Grants Dashboard](#grants-dashboard)
3. [Grant Opportunities Library](#grant-opportunities-library)
4. [Grant Applications](#grant-applications)
5. [Grant Application Pipeline](#grant-application-pipeline)
6. [Budget Items & Expenditure Tracking](#budget-items--expenditure-tracking)
7. [Compliance Tasks](#compliance-tasks)
8. [Application Notes & Activity](#application-notes--activity)
9. [Fundraising Campaigns](#fundraising-campaigns)
10. [Donor Management](#donor-management)
11. [Recording Donations](#recording-donations)
12. [Pledges](#pledges)
13. [Fundraising Events](#fundraising-events)
14. [Zeffy: Online Donations, Tickets and Memberships](#zeffy-online-donations-tickets-and-memberships)
15. [Reports & Analytics](#reports--analytics)
16. [Realistic Example: Applying for an AFG Grant](#realistic-example-applying-for-an-afg-grant)
17. [Troubleshooting](#troubleshooting)
18. [If You Learned an Older Version](#if-you-learned-an-older-version)

---

## Grants & Fundraising Overview

Select **Grants & Fundraising** in the **Administration** section of the menu
_(2026-12-30; it was among the member pages before)_. Your
administrator must first turn the module on in the department's module
settings. Beneath it are **Dashboard**, **Opportunities**, **Applications**,
**Campaigns**, **Donors**, **Donations**, **Pledges**, **Events**, **Zeffy** and
**Reports**. The top bar lists the same pages in its **Admin** menu.

![The sidebar with Grants & Fundraising expanded: Dashboard, Opportunities, Applications, Campaigns, Donors, Donations, Pledges, Events, Zeffy and Reports, with Zeffy selected](./images/12-18-grants-menu-zeffy.png)

### Permissions

Two permissions control the module. The Role Management screen lists them as:

| Permission                | What it allows                                                                                                                |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| **View fundraising data** | Open every page: the dashboard, opportunities, applications, campaigns, donors, donations, pledges, events and reports        |
| **Manage fundraising**    | Adding and changing opportunities, applications, budget items, tasks, notes, campaigns, donors, donations, pledges and events |

The two permissions are separate. **Manage fundraising** does not include
viewing. An officer who has only **Manage fundraising** cannot open the
dashboard, the lists or the reports. Give officers who run fundraising **both**
permissions.

Members with view access only do not see the add and edit buttons: **New
Campaign**, **Add Donor**, **New Application**, **Add Budget Item**, **Add
Task**, **Add Note** and the rest. Those appear only for officers who can
manage fundraising.

**Grant spending is a Finance permission.** Recording, editing or deleting an
expenditure by hand (**Record Expenditure**), and setting a budget line's
posting accounts and class, need the Finance manager permission ("Manage
budgets, fiscal years, categories, and process payments"), usually held by the
Treasurer. **Manage fundraising** alone no longer covers them: most grant
spending now arrives from Finance on its own (see [Spending Recorded by
Finance](#spending-recorded-by-finance)).

---

## Grants Dashboard

**Dashboard** shows the figures at a glance:

- **Total Raised YTD** and **Total Raised (12mo)**
- **Active Campaigns** and **Total Donors**
- **Total Grant Funding**, **Active Grants** and **Pending Applications**
- **Outstanding Pledges**
- **Upcoming Deadlines**: grant deadlines in the next 90 days, with how many
  days are left
- **Compliance Tasks Due**: open tasks (Pending, In Progress or Overdue) due
  in the next 30 days or already past due, soonest first. _(2026-12-23)_ Every
  such task is listed; before, the list stopped at ten.
  _(2026-11-27)_ A task you marked **Overdue** used to drop off this list
- **Recent Donations**
- **Grant Pipeline**: applications in each stage

_(2026-12-05)_ **Recent Donations** names a donor from the donor directory
instead of "Unknown", and _(2026-12-23)_ shows each gift to the cent with its
campaign's name. **Grant Pipeline** lists every stage, including
Internal Review and Denied. A deadline or task due today reads **Due today**,
counted in the department's own calendar day, not from midnight UTC. If the
dashboard cannot be loaded it says so with **Try again**, instead of showing
every figure as $0.

Dates on the dashboard use the department's own date, from the time zone in the
organization's profile settings (Eastern time if none is set). So an evening
look at the dashboard does not count from tomorrow.

_(2026-11-27)_ **Total Raised YTD** counts completed gifts from the
department's midnight on January 1, and **Total Raised (12mo)** from the
department's midnight 365 days ago. Both used to start at midnight UTC,
so a gift on the evening of December 31 counted in the new year's figure here
and in the old year's on the report.

**Outstanding Pledges** is what is still owed on every open pledge: Pending,
Partly received and Overdue. _(2026-11-27)_ Overdue pledges used to be left
out, so marking a pledge Overdue took it off the figure. A pledge that has
received more than its pledged amount counts as zero; it no longer subtracts
from the others.

Selecting **Active Grants**, **Pending Applications** or **Total Grant Funding**
opens the application list filtered to the same applications the card counted.
**Outstanding Pledges** opens the Pledges list.

![Grants dashboard with KPI cards for raised funds and active campaigns](./images/12-02-grants-dashboard.png)

---

## Grant Opportunities Library

**Opportunities** ("Browse grant programs and start an application") lists
your department's grant programs, with their award range, deadline and match
requirement. Every department starts with four well-known programs already in
the list, as ordinary opportunities you can start an application from, edit
(add this year's award range, match and dates) or retire:

| Program                                                       | Agency                    | Category   |
| ------------------------------------------------------------- | ------------------------- | ---------- |
| Assistance to Firefighters Grant (**AFG**)                    | FEMA                      | Equipment  |
| Staffing for Adequate Fire and Emergency Response (**SAFER**) | FEMA                      | Staffing   |
| Fire Prevention & Safety (**FP&S**)                           | FEMA                      | Prevention |
| Firehouse Subs Public Safety Foundation                       | Firehouse Subs Foundation | Equipment  |

Retiring one keeps it under **Show retired**; it is not added back.

### Browsing Opportunities

1. Select **Grants & Fundraising → Opportunities**.
2. Filter by category: Equipment, Staffing, Training, Prevention, Facilities,
   Vehicles, Wellness, Community or Other.
3. Search by name, agency or description. _(2026-11-27)_ Searching used to
   crash the page when any opportunity had no agency, and hid matches found
   only in the description.
4. Check the deadline. Within 14 days it shows in red as days left, such as "9d left"; within 30
   days, in amber. A deadline today reads **Due today** _(2026-12-05;
   before, an evening west of UTC showed it **Expired**)_. A past deadline reads **Expired**, and a program with no date
   reads **Recurring deadline** (an application cycle that repeats, such as
   the four programs above), **Rolling deadline**, or _(2026-12-06)_ **Not
   known** when its **Deadline** was left on **Not known**. Before, a program
   whose deadline nobody had entered read **Rolling deadline**, as if it took
   applications at any time.
5. Select **Details** to see eligible uses, eligibility, match details, the
   federal program code, notes, and the application and program links.
6. Select **Start Application** to open a new application already linked to the
   program.

### Adding an Opportunity

<!-- video: 8ij-grant-opportunity-vertical.mp4 -->
<!-- /video -->

**Required Permission:** Manage fundraising

1. Select **Add Opportunity**. The form is titled **Add Grant Opportunity**.
2. Enter the **Program name**, the only required field. As you know them, add
   the agency or funder, category (it starts on **Other**), federal program
   code, description, eligible uses and who is eligible.
3. Enter the typical award range (smallest and largest). The largest cannot be
   below the smallest: the form marks it and adds nothing until it is fixed.
   Tick **The department must contribute a local match** to give the match
   percentage and a note about it.
4. Choose the **Deadline**: **Fixed date** (the date is then required),
   **Recurring (each cycle)** (enter the next deadline if known), **Rolling —
   no deadline** (no date), or leave it on **Not known**.
5. Add the application and program-information links (they must start with http
   or https) and any notes.
6. Select **Add opportunity**. "Opportunity added" shows and you return to the
   library, where the new program is listed. The library is sorted by
   deadline, earliest date first; programs with no date come last.

The form has no place for a required-documents list, tags or a recurring
schedule.

### Editing or Retiring an Opportunity

<!-- video: 8iq-retire-opportunity-vertical.mp4 -->
<!-- /video -->

**Required Permission:** Manage fundraising

To correct a program, such as a mistyped deadline, select the pencil (**Edit**)
on its card. The same form opens as **Edit Grant Opportunity**. Change what you
need and select **Save changes**. "Opportunity saved" shows and you return to
the library. A field you clear is saved empty.

![Edit Grant Opportunity for the Assistance to Firefighters Grant: its program name, agency, category and description, the award range and local match, the deadline and links, with Save changes](./images/12-16-edit-opportunity.png)

When a program closes, select the archive box (**Retire**) on its card. On a
phone it sits on its own row below **Start Application**. **Retire this
opportunity?** asks you to confirm; select **Retire** (or **Keep it**), and
"Opportunity retired" shows. A retired program:

- leaves the library, so nobody can start a new application from it;
- keeps its record, so applications already started from it still name it.

To see retired programs, tick **Show retired**. They are marked **Retired** and
have no **Start Application** button. Their archive button is now
**Reinstate**: select it to bring the program back, without a confirmation.

An opportunity cannot be deleted. Retire it instead. _(2026-12-12)_ The
unused delete behind the scenes was removed too, so nothing can delete a
program and leave the applications started from it without one (#5178).

![The opportunities library with Show retired ticked: the department's programs, each card with its edit (pencil) and Retire buttons and Start Application, and the Volunteer Fire Assistance Grant marked Retired with Reinstate and no Start Application](./images/12-03-opportunities.png)

---

## Grant Applications

### Creating an Application

<!-- video: 8in-grant-application-vertical.mp4 -->
<!-- /video -->

**Required Permission:** Manage fundraising

1. Select **Grants & Fundraising → Applications**, then **New Application**
   (shown only to officers who can manage fundraising _(2026-11-27)_). As
   the form says: _"Only the program name and agency are required. You can add
   the rest later."_ Or select **Start Application** on a program's card under
   **Opportunities**: the form, titled **New Grant Application**, opens with
   that program chosen under **Grant Opportunity**. Only the link carries
   over; the program name, agency and deadline are still typed.
2. Fill in:
   - **Grant Program Name**: required, even when a program is chosen under
     **Grant Opportunity**
   - **Grant Agency**: the funding organization; required
   - **Amount Requested**: what you are asking for
   - **Amount Awarded**: what the funder granted, once you know it
   - **Match Amount** / **Match Source**: the local match
   - **Application Deadline**: when it must be submitted
   - **Project Description**: what the grant will pay for
   - **Priority**: Low, Medium (the default), High or Critical
   - **Assigned To**: the member managing the application, chosen from the
     member list (the list needs permission to view members; without it the
     field keeps whoever is already assigned). Only current members (active
     or probationary) are listed _(2026-11-19)_. An application already
     assigned to someone who has since left keeps them, shown as a former
     member, and saves unchanged; newly choosing a former member is refused
     ("Only current members can be chosen as the assignee").
   - once decided, **Submitted** and **Award Date**, and
     under **Reporting** the **Next Report Due** and **Final Report Due**
   - **Grant Start Date** and **Grant End Date**; the end cannot be before the
     start
3. Select **Create Application**. The application starts in **Researching**
   unless you chose another **Application Status** on the form.
   When you edit it later, save with **Save Changes**. _(2026-12-23)_ Leaving
   this form, the donation form or the opportunity form with something entered
   asks before discarding it.

![Create grant application form with program, agency, and amount fields](./images/12-04-create-application.png)

---

## Grant Application Pipeline

Applications move through 10 stages:

| Status              | Meaning                                      | Next step                    |
| ------------------- | -------------------------------------------- | ---------------------------- |
| **Researching**     | Checking the fit and the requirements        | Move to Preparing when ready |
| **Preparing**       | Writing the application, gathering documents | Send for internal review     |
| **Internal Review** | Department leadership reviews it             | Submit to the grantor        |
| **Submitted**       | Filed with the funding agency                | Wait for a response          |
| **Under Review**    | The grantor is evaluating it                 | Wait for a decision          |
| **Awarded**         | The grant was approved                       | Begin spending and reporting |
| **Denied**          | The application was not selected             | Note lessons learned         |
| **Active**          | The grant period is running; money is spent  | Track expenditures           |
| **Reporting**       | Performance reports are due                  | File the required reports    |
| **Closed**          | The grant period is over                     | Final closeout               |

### Moving an Application Between Stages

<!-- video: 8hs-application-stages-vertical.mp4 -->
<!-- /video -->

An application can only move to the stages that make sense next. The
**Application Status** list on the edit form offers only those, plus the stage
it is in now:

| From                                      | Can move to                                    |
| ----------------------------------------- | ---------------------------------------------- |
| Researching, Preparing or Internal Review | either of the other two, or Submitted          |
| Submitted                                 | Under Review, Awarded or Denied                |
| Under Review                              | Submitted (a resubmission), Awarded or Denied  |
| Awarded                                   | Active, or Closed (an award declined/returned) |
| Active                                    | Reporting or Closed                            |
| Reporting                                 | Active or Closed                               |
| Denied                                    | Researching (try again next cycle)             |
| Closed                                    | Reporting (a report asked for after closeout)  |

**An application cannot be deleted.** Its budget lines, expenditures,
compliance tasks and notes are the records a grant audit asks for, so they are
kept. An application that went nowhere moves to **Denied**; one that is over
moves to **Closed**. Both take it out of the working stages. _(2026-12-12)_
The unused delete behind the scenes, which removed all of those records with
the application, was taken out (#5178).

So a submitted application cannot slip back into drafting, and a closed grant
cannot return to Researching. Any other move is refused with a message naming
the stages that are allowed. A **new** application can start at any stage,
useful when entering a grant the department already has.

### Pipeline View vs Table View

You can view applications two ways:

- **Pipeline**: one column per stage. Each column's header shows how many
  applications are in that stage. A column shows 25 cards at a time; **Show
  more** at the bottom shows the next batch. A passed deadline is red only until
  the application is submitted. Change an application's stage from
  its own page.
- **Table**: a sortable, filterable list with status badges, one page at a
  time. The pager under the table moves between pages and sets how many rows a
  page shows (25 by default). Sorting by a column sorts every application, not
  only the page you are on. On a phone or tablet, where the table shows as
  cards, a **Sort by** list and an arrow button above the cards do the same
  _(2026-11-26)_. The list is always sorted by some column, by **Deadline**
  soonest first unless you choose another, so it offers no **Default order**.

Every application matching your filters can be reached in either view, however
many the department has.

**Filtering.** Search matches the program name or the agency. The **Status**
filter offers single statuses and three groups:

- **Active grants**: Active and Reporting
- **Pending**: Researching through Under Review
- **Funded**: Awarded, Active, Reporting and Closed

**Clear filters** resets them.

![Grant applications in pipeline view with a column per status](./images/12-05-applications-pipeline.png)

---

## Budget Items & Expenditure Tracking

Each application has a **budget** made of line items, and the spending recorded
against it. Open the application to see its tabs: **Overview**, **Budget**,
**Expenditures**, **Compliance & Follow-Up** and **Activity Log**.

### Budget Items

<!-- video: 8io-grant-budget-items-vertical.mp4 -->
<!-- /video -->

On the **Budget** tab, select **Add Budget Item** and enter:

| Field           | What it is                                                                                         |
| --------------- | -------------------------------------------------------------------------------------------------- |
| **Category**    | Personnel, Equipment, Supplies, Travel, Training, Contractual, Construction, Indirect Costs, Other |
| **Description** | What the money is for                                                                              |
| **Amount**      | Planned spending on this line                                                                      |

**Add Budget Item** shows only to people with **Manage fundraising**. All three
fields are required: saved blank, the dialog says _"Choose a category."_,
_"Describe what this line pays for."_ and _"Enter the amount budgeted."_ under
the empty ones and sends nothing. The amount may be zero (a line kept for the
record) up to $100,000,000. A new line starts with nothing spent, so all of it
is remaining, and the totals above the table and its **Total** row include it
at once. The form has no federal share or local match boxes.

The tab shows **Total Budgeted**, **Reserved** ("Approved in Finance, not yet
paid"), **Total Spent** and **Remaining**, and the table gives each line's
**Budgeted**, **Reserved**, **Spent**, **Remaining** and **Progress**.
Spending on a line is added up from the expenditures linked to it.
**Progress** is rounded down, so 100% means the line is fully spent; an overspent
line shows how far over it is, such as 150%, and a line with spending but no
budget reads **Over**.
**Remaining** is budgeted less spent less reserved, so money approved in
Finance but not yet paid is already off it.

Finance managers also see a **Class** column, for the line's functional class
in the Finance reports, and a **Posting accounts** button on each line, for
the QuickBooks accounts its spending posts to. See
[Grant Accounts](./11-finance.md#grant-accounts).

_(2026-11-06)_ Each line has **Edit** and **Delete** buttons for people with
**Manage fundraising**, so a wrong category or amount no longer needs a new line.
Deleting a line asks you to confirm. A line that any Finance request is charged
to cannot be deleted: _"Finance documents, including closed ones, are charged
to this grant line, so it cannot be deleted."_

### Expenditures

<!-- video: 8ib-grant-expenditure-vertical.mp4 -->
<!-- /video -->

Spending paid through Finance is recorded here on its own (see below). Record
by hand only money spent outside Finance, such as a purchase the county made or
a funder paying a vendor directly. **Record Expenditure** needs the Finance
manager permission; the same entry can be made from **Record outside
spending** under Grant accounts in Finance.

On the **Expenditures** tab, record spending against the budget:

1. Select **Record Expenditure**.
2. Enter the **Description**, **Amount** and **Date**. All three are required.
   **Vendor (optional)** and **Invoice / PO Number (optional)** can be added
   too.
3. Optionally choose a line under **Budget Item (optional)**. **None** leaves it
   unlinked.
4. Save with **Record Expenditure**.

_(2026-11-16)_ **A dialog that cannot save says why inside it.** A missing
description, amount or date is named on its box ("Enter the amount spent.")
before anything is sent. A refusal from the server is shown on the field it is
about, or at the top of the dialog, and the dialog stays open with what you
typed. This applies to **Add Budget Item**, **Record Expenditure**, **Add
Task** and **Add Note**. Editing a budget line or an expenditure saves all of
it or none of it: if one field is refused, the stored line is left exactly as
it was, so a grant's money is never half-changed. The overspend warning below
still appears after a save.

_(2026-11-06)_ A recorded expenditure has **Edit** and **Delete** buttons too.
Deleting one asks you to confirm with **Delete expenditure**, and the totals
fall by that amount. Only hand-entered expenditures have them.

### Spending Recorded by Finance

<!-- video: 04-chief-23-grant-finance.mp4 -->
<!-- /video -->

When a purchase request, check request or expense line is charged to one of
this grant's budget lines in Finance (see
[Paying From a Grant](./11-finance.md#paying-from-a-grant)):

1. **Approval reserves it.** Once the request is fully approved its amount
   shows under **Reserved** on the line and comes off **Remaining**.
2. **Payment records it.** When the treasurer pays it, the reservation becomes
   an expenditure on the **Expenditures** tab, with the date it was paid.
3. **Undoing it undoes the grant too.** A denial, cancellation, voided check or
   reversed payment takes back whatever was reserved or recorded.

**A request the line cannot fully pay.** A purchase request or check request
that is more than a line has left can name a department budget line to cover
the difference (see
[Covering a Grant Overrun](./11-finance.md#covering-a-grant-overrun)). The
grant line then reserves, and records as spent, only what it still had left at
final approval; the department line carries the rest, so the grant is not
taken over its budget.

The **Source** column says where each expenditure came from: **Finance** with
the request number, linked to the request, or **Recorded outside Finance**. A
Finance row has no **Edit** or **Delete**; it changes only through its Finance
request. Changing it through the API is refused with _"This spending was
recorded by (request) (number); change it there."_

![Expenditures tab of the Fire Prevention & Safety Grant with two rows: one whose Source is Finance with the purchase request number as a link, and one entered by hand reading Recorded outside Finance with Edit and Delete buttons](./images/12-29-expenditures-source.png)

![Grant application budget tab with budgeted, spent, and remaining columns](./images/12-06-application-budget-tab.png)

**Spending over the award or a budget line is recorded, with a warning.** An
expenditure is never refused for being over. By the time it is entered the money
has been spent, and refusing it would only make the books disagree with the
bank. Instead:

- after you record an expenditure that puts the grant over its **Amount
  Awarded**, or a budget line over its amount, a warning says by how much;
- the application page shows a standing warning while total spending is over
  the amount awarded;
- each overspend is written to the audit log.

> **Enter the award on the application form.** Edit the application and fill
> in **Amount Awarded** under **Funding Details**. Until an awarded amount is on
> record, the application shows none, the over-award warning cannot appear, and
> the dashboard's **Total Grant Funding** and the report's **Total Awarded**
> leave that grant out. Both totals count only grants in Awarded, Active,
> Reporting or Closed. The budget-line warning works either way.

### Edge Cases

| Situation                              | What happens                                                               |
| -------------------------------------- | -------------------------------------------------------------------------- |
| An expenditure goes over its line      | Recorded, with a warning                                                   |
| An expenditure is not linked to a line | It still counts toward the grant's total spending, but not toward any line |

_(2026-12-01)_ **"Saved, but the grant could not be refreshed."** After a
budget line, expenditure, compliance task or note is saved, the page re-reads
the grant to update its totals. If only that re-read fails, the red box at the
top says _"Saved, but the grant could not be refreshed. Reload the page to see
the latest totals."_ The entry **is** saved; reload rather than enter it
again. Before, this read as a failed save, and officers entered the same line
twice.

---

## Compliance Tasks

An awarded grant comes with reporting and other obligations. The Logbook tracks
these as tasks on the **Compliance & Follow-Up** tab.

### Task Types

| Type                | What it is                                       |
| ------------------- | ------------------------------------------------ |
| Performance Report  | A regular progress report to the grantor         |
| Financial Report    | A spending report with receipts or documentation |
| Progress Update     | An informal status update                        |
| Site Visit          | An on-site inspection by the grantor             |
| Audit               | A financial or program audit                     |
| Equipment Inventory | A count of items bought with the grant           |
| NFIRS Submission    | A National Fire Incident Reporting System filing |
| Closeout Report     | The final report at the end of the grant period  |
| Other               | Anything else                                    |

### Task Statuses

| Status      | Meaning                      |
| ----------- | ---------------------------- |
| Pending     | Not started yet              |
| In Progress | Work under way               |
| Completed   | Finished and documented      |
| Overdue     | Past its due date, not done  |
| Waived      | Excused (with documentation) |

You set a task's status yourself from the list on each task. **Mark Complete**
records the completion date (the department's date) and adds an entry to the
**Activity Log**. A task's status does not become **Overdue** by itself,
although the [Grant Report](#grant-report) counts an open task past its due
date as overdue.
Moving a completed task back to an open status clears its completion date. A
passed due date is red only while the task is open, and the task shows its
**Report Template** if one was entered.
_(2026-12-01)_ The button greys out while the completion saves, so a double
click no longer records it twice.

### Tasks created when a grant is awarded

<!-- video: 8hn-award-creates-tasks-vertical.mp4 -->
<!-- /video -->

When an application is **Awarded**, whether it moves to that status or is
created in it, The Logbook creates its compliance tasks for you:

- **Performance Report #1, #2…**: one per reporting period, if the application
  has a **Reporting Frequency** (monthly, quarterly, semi-annual or annual), a
  grant start date and a grant end date. The first is due one period after the
  start date; the last falls on or before the end date. Each date is counted
  from the start date, so a grant starting January 31 with monthly reports has
  them due February 28, March 31, April 30 and so on. _(2026-11-27)_ Before,
  every report after a short month stayed on the 28th. Tasks already created
  keep their dates.
- **Grant Closeout Report**: due on the application's **Final Report Due**
  date, if one is entered. Otherwise it is due 120 days after the grant end
  date, the federal deadline (2 CFR 200.344). With neither date, it is not
  created.
- **Grant-Funded Equipment Inventory**: if the application is linked to an
  opportunity in the Equipment or Vehicles category. It is due on the grant end
  date. If no end date is set, it is still created, due on the day of the award
  (the department's date).

The Activity Log notes how many tasks were created.

_(2026-12-22)_ You can enter the dates later. When you add a **Reporting
Frequency**, grant dates or **Final Report Due** to a grant that is already
Awarded, Active or Reporting, The Logbook adds the tasks they call for that are
not there yet. It does not duplicate a task or bring back one you deleted.
Changing the grant end date or **Final Report Due** also moves an open Grant
Closeout Report, unless you have set its due date yourself. Other tasks keep
their dates. Before, tasks were created only on the move to Awarded, and the
closeout report was due 90 days after the end date.

### Managing Tasks

<!-- video: 8hw-compliance-tasks-vertical.mp4 -->
<!-- /video -->

1. Open the **Compliance & Follow-Up** tab on the application.
2. To add a task, select **Add Task** and enter the **Task Type**, **Title**,
   **Description (optional)**, **Due Date**, **Priority** and **Report Template
   (optional)**.
   _(2026-11-06)_ The form has an **Assigned To (optional)** choice, so a task
   can name its member when it is created, not only afterwards. Only current
   members of your department (active or probationary) are offered; someone who
   has left is refused with "Only current members can be chosen as the
   assignee" _(2026-11-21)_. A task already assigned to someone who has since
   left keeps them, and can still be edited. The choice appears only if you can
   view the member list; without it the task is created unassigned.
   A missing **Title** or **Due Date** is named on its box when you select
   **Add Task**.
3. Change a task's status as the work moves along, and select **Mark Complete**
   when it is done.
4. _(2026-12-12)_ To take a task off the grant, select the bin (**Delete**)
   at the end of its row. "Delete this compliance task?" asks first, and
   reminds you to mark the task complete instead if the work was actually
   done. Select **Delete task**, or **Keep it** to back out. Use it for a
   task added by mistake, or a duplicate of one created at the award. A
   deleted task is gone; it is not kept as completed. Only people who can
   manage fundraising see the button.

![Compliance task deletion confirmation with Keep it and Delete task](./images/12-27-compliance-task-delete.png)

### Task Reminders

The Logbook emails a reminder about each task that is not Completed or
Waived:

- **Before it is due**: 14 days before the due date. The **Grant Closeout
  Report** and **Grant-Funded Equipment Inventory** tasks created at the award
  start 30 days before. The **Add Task** form does not change this.
- **On the due date.** If that day's reminder could not go out, it is sent on
  a later day, up to a week after the due date.

Each reminder is sent once. If you change a task's due date, its reminders
start again for the new date.

The reminder goes to the member the task is assigned to, if they are active
and can open Grants & Fundraising. A task assigned to no one, or to someone who
cannot receive it, sends its reminder to every active member with **Manage
fundraising**. Reminders are email only. Each member can turn them off under
their email preferences (_Grants and fundraising reminders_), unless your
department has made them required.

Use **Compliance Tasks Due** on the dashboard (the next 30 days) and
**Upcoming Deadlines** to see everything coming up.

![Grant application compliance tasks tab with due dates and status badges](./images/12-07-application-compliance-tab.png)

---

## Application Notes & Activity

The **Activity Log** tab on each application is a timeline. It shows:

- every status change
- the compliance tasks created at the award
- each compliance task marked complete
- the notes members add with **Add Note** ("Add an update or a call summary...")

Each entry shows who made it and the date.

### Note Types

Each entry is labelled with its type:

| Type           | What it records                       |
| -------------- | ------------------------------------- |
| General        | A note a member added                 |
| Status Change  | A move from one stage to another      |
| Document Added | A document added                      |
| Contact Made   | A conversation with the grantor       |
| Milestone      | A key project milestone               |
| Financial      | A financial event or update           |
| Compliance     | Compliance tasks created or completed |

![Grant application activity log with its timeline of status changes and notes](./images/12-08-application-activity-log.png)

---

## Fundraising Campaigns

A campaign groups fundraising around one goal. **Campaigns** ("Track each
campaign's progress toward its goal") lists them with a progress bar toward
each goal, rounded down so it reads 100% only once the goal is met. Filter by status or type.

### Creating a Campaign

<!-- video: 8ie-create-campaign-vertical.mp4 -->
<!-- /video -->

**Required Permission:** Manage fundraising

1. Select **Grants & Fundraising → Campaigns**, then **New Campaign**.
2. Fill in:
   - **Name** (required), for example, "2026 Annual Fund Drive"
   - **Campaign Type**: General (the default), Equipment, Training,
     Community, Memorial, Event or Other
   - **Goal Amount** (required, more than zero)
   - **Start Date** (required)
   - **End Date**: optional, and not before the start date. A campaign
     without one reads "Ongoing"
   - **Status**: Draft (the default), Active, Paused, Completed or Cancelled
   - **Description**: the campaign's purpose and story
   - **Restricted fund — donors are giving for a stated purpose**: tick it when
     donors are giving for something specific, then say what under **What the
     donors are giving for** (required when ticked)
3. Select **Create Campaign**.

The new campaign's card shows its type and status, **$0 of** the goal **(0%)**
and its dates. Two things move the bar: a **Completed** donation filed under the
campaign, and what a [fundraising event](#tracking-results) linked to it made
after expenses _(2026-12-26)_. A pledge counts as its gifts are recorded.

**Restricted funds.** A restricted campaign appears in the Finance module's
**Restricted funds** report, and payments can be charged to it. See
[Finance → Restricted Funds](./11-finance.md#restricted-funds). On an existing
campaign, **Mark as restricted fund** and **Make unrestricted** change it.
Making a campaign unrestricted asks first: "Payments will no longer be charged
to it, and it will leave the Restricted funds report. Only do this if its donors
did not give for a stated purpose."

![Fundraising campaigns, each card with its goal progress bar](./images/12-09-campaign-detail.png)

### Removing a campaign entered by mistake _(2026-12-12)_

<!-- video: 8cs-remove-a-campaign-vertical.mp4 -->

> **Short:** [Remove a Campaign Entered by Mistake](https://www.youtube.com/shorts/G5cccVICO5E)

<!-- /video -->

**Required Permission:** Manage fundraising

Each campaign card has a bin (**Remove campaign**) beside its pencil. It is
for a campaign created by mistake, such as a duplicate or a test, that nothing
has been recorded against.

1. Select the bin on the campaign's card.
2. "Remove this campaign?" explains that the campaign will disappear from the
   campaign list, the dashboard and the campaign pickers, and **cannot be
   brought back from the app**.
3. Select **Remove campaign**, or **Keep it** to back out.

A campaign that has been used cannot be removed. If it has donations, pledges,
fundraising events, a Zeffy fundraiser link, a linked grant application, or a
Finance purchase request, expense line or check request charged to it, the
removal is refused and the message names what is in the way, for example "This
campaign has donations and pledges recorded against it, so it cannot be
removed. Set its status to Completed or Cancelled instead." To end a campaign
that was used, change its **Status** to **Completed** or **Cancelled**; its
totals, donations and restricted-fund balance keep working.

![Campaign card with edit and remove controls behind the Remove this campaign confirmation](./images/12-28-campaign-remove.png)

### Showing a campaign on the public website _(2026-12-05)_

<!-- video: 8ea-campaign-on-public-website-vertical.mp4 -->

> **Short:** [Put a Campaign on Your Website](https://www.youtube.com/shorts/w10gzomccwY)

<!-- /video -->

**Required Permission:** Manage fundraising

If your department uses the Public Website, its Support page can list a
campaign under **What we are raising for**. Nothing is listed until you choose
it, campaign by campaign and figure by figure.

1. On the campaign's card, select **Public website**.
2. Tick **Show this campaign on the public website**. The campaign's name and
   description will be listed.
3. Under **Figures the public may see**, tick any you want shown:
   - **Show the goal**: "The amount the campaign is trying to
     raise. The progress bar needs it."
   - **Show the amount raised**: "Completed donations, plus what linked
     fundraising events made after expenses, as this page shows it."
   - **Show a progress bar**: "How far along the campaign is, as a
     percentage of its goal. Shown only while the goal is: beside the
     amount raised it would give a hidden goal away."
4. _(2026-12-06)_ Under **Donors**, choose what the page says about the
   people who gave:
   - **Say nothing about donors**: "No count and no names." This is where
     every campaign starts.
   - **Show the number of gifts**: "How many completed gifts the campaign has
     received. Names nobody." The page reads, for example, "42 gifts so far".
   - **Show the names you have approved**: "Each name is shown only after it
     is approved below. Never an amount, and never a gift marked anonymous."
     The names are listed under **With thanks to** on the campaign's own page
     _(2026-12-09)_, not on the Support page itself.
5. Select **Save**. The message **Campaign is marked for the public website**
   confirms it.

A marked campaign carries a **Marked for the public website** badge on its
card. _(2026-12-09)_ Beneath it the card also gives the campaign's own page
address, for example **Its own page on the website: /support/a-new-engine**.

**Each campaign has a page of its own** _(2026-12-09)_. On the Support page,
the campaign's name is a link, and its card ends with **More about** and the
campaign's name. Both open the campaign's own page, at `/support/` followed by
words from the campaign's name. That page shows the same name, description and
figures you chose, the department's **Give with …** buttons, and, if you chose
**Show the names you have approved**, the approved names under **With thanks
to**. The approved names are printed only there now; before 2026-12-09 they
were on the Support page.

**Changing the address** _(2026-12-22)_. The address is cut from the name the
campaign was created under, and renaming the campaign does not change it. Until
the campaign is first listed you can change it yourself: select **Public
website** on the campaign's card and edit **Web address**, using lowercase
letters, numbers and hyphens. Once the campaign has been marked for the
website, is Active and has reached its start date, the address is fixed, even
if you unmark it later, so a link you have printed or shared keeps working.

- **Renaming never changes the address.** It is made from the campaign's name
  when the campaign is created, and a later rename keeps the old address, so a
  link printed on a flyer or shared on social media keeps working. A
  second campaign with the same name gets `-2` on the end. Campaigns created
  before the upgrade were given an address by it.
- **The page follows the same rules as the Support page.** It is there only
  while the campaign is listed. The moment the campaign is paused, completed,
  cancelled, unmarked or removed, or **List fundraising goals** or the Support
  page is switched off, the address shows "Page not found".
- A removed campaign keeps its address, so the address can never come to show
  a different campaign.

![The public Rescue equipment fund page shows the amount raised, progress, giving links and approved donor names](./images/12-25-campaign-public-page.png)

- **It is listed only while it is Active and within its dates.** A draft,
  paused, completed or cancelled campaign is not listed, and neither is one
  before its start date or after its end date. Its card says "Listed there
  only while the campaign is Active and within its dates."
- **The website must list goals too.** An officer with settings access turns
  on **List fundraising goals** in the Public Website settings. See
  [Administration → Fundraising goals on the Support page](./08-admin-reports.md#fundraising-goals-on-the-support-page-2026-12-05).
- **The amount raised is the campaign's own total**, the figure on this screen:
  completed donations, plus what linked fundraising events made after expenses.
  A pending donation is not counted.
- **Nothing about a donor is shown unless you choose it under Donors.** Even
  then the page never shows an amount per gift, a date or a dedication. A
  count includes anonymous gifts, because a number names nobody. A refunded or
  pending gift is neither counted nor named.
- **A small campaign can give a donor away.** While a campaign has only a few
  gifts, the amount raised beside a count or a short list of names can tell a
  reader what one person gave. The dialog says so when you choose both; the
  decision is yours.
- **Hiding the goal hides the progress bar too** _(2026-12-22)_, on the Support
  page and on the campaign's own page. Beside the amount raised, the bar would
  let anyone work the goal out.
- **A campaign with no goal** shows no goal line and no progress bar. The
  percentage is rounded down, so the bar reads 100% only once the goal is met.
- To take a campaign off the website, select **Public website** again and
  untick **Show this campaign on the public website**. The message reads
  **Campaign is not on the public website**.
- **Each change is in the audit log** _(2026-12-05)_, naming who made it and
  what each choice was before and after. _(Corrected 2026-12-10: until this
  date the **Donors** choice was the one setting left out of the record; it
  is now written with the rest.)_

![Campaign website settings with the goal, the amount raised and a progress bar ticked, and Say nothing about donors chosen](./images/12-22-campaign-public-website.png)

#### Approving donor names _(2026-12-06)_

<!-- video: 8df-approving-donor-names-vertical.mp4 -->

> **Short:** [Approve Donor Names Before They Go Public](https://www.youtube.com/shorts/-yxQD2P3iTA)

<!-- /video -->

**Required Permission:** Manage fundraising

A donor's name is free text, typed by whoever recorded the gift or by the
donor at a payment provider, so no name reaches the website until somebody has
read it. When **Show the names you have approved** is chosen, the dialog shows
**Names to review** below the choices.

- Each completed gift that carries a name is listed once: the gift's **Name
  to show publicly** if one was typed _(2026-12-09)_, otherwise the name typed
  on the gift, otherwise the linked donor's name, with "Gift of"
  and its date and a badge: **Waiting for review**, **Approved** or
  **Declined**. A line above the list says how many are waiting, or "Every
  name has been reviewed."
- Select **Approve** or **Decline** on a name. An approved name can be taken
  down again with **Stop showing**. Each decision is saved the moment you make
  it, not with the dialog's **Save**.
- _(2026-12-07)_ **Several at once.** Tick the names, or tick **Select all
  waiting**, then select **Approve selected** or **Decline selected**. A
  message says how many were approved or declined.
- Gifts marked anonymous, or from a donor marked anonymous, are never listed
  and never named, even one approved before it was marked. _(2026-12-22)_ If
  the mark is taken off again, or the gift is moved to another campaign, the
  name waits for a fresh review before it is shown.
- **A decision belongs to the exact name you read.** If the gift's name, or
  its **Name to show publicly**, is edited or cleared later, it goes back to
  **Waiting for review** and leaves the website
  until it is approved again. In a batch, a name that changed after the list
  was loaded (or whose gift was marked anonymous or refunded meanwhile) is
  left as it was; the others are saved, a message says how many were left,
  and the list reloads.
- The website lists approved names alphabetically, each once, so the order
  says nothing about who gave what or when. _(2026-12-09)_ The newest 2,000
  gifts of each campaign are read (it was 500), and each campaign is read on
  its own, so a busy campaign cannot push a quieter one's approved names off
  the website. A batch decision takes up to 2,000 names at once.
- _(2026-12-07)_ **You are told when names are waiting.** See
  [When names are waiting](#when-names-are-waiting-2026-12-07) below.

#### When names are waiting _(2026-12-07)_

<!-- video: 8ei-donor-names-waiting-vertical.mp4 -->

> **Short:** [Donor Names Waiting for Review](https://www.youtube.com/shorts/vbnn-PT36l4)

<!-- /video -->

**Required Permission:** Manage fundraising

A new gift's name does not reach the website until someone approves it, so
The Logbook now tells your fundraising managers when names are waiting. It
counts names only on a campaign that is Active, marked for the public website
and set to **Show the names you have approved**. Names on a Draft or Paused
campaign are counted once you make it Active _(2026-12-18)_; you can still
open **Public website** on a Draft or Paused campaign and approve or decline
its names before then. Anonymous gifts are never counted.

- **On the Campaigns page.** A note at the top says how many donor names are
  waiting and in how many campaigns, for example _"3 donor names are waiting
  for review in 2 campaigns. A name is not shown on the public website until
  it is approved: open **Public website** on a campaign marked below."_ Each
  of those campaigns has a badge beside its **Public website** button, such
  as **2 names to review**. The count updates as you approve or decline
  names, and when you pause, complete or cancel a campaign or make it
  Active.
- **By email.** Once a day, members with **Manage fundraising** get one email,
  _"3 donor names are waiting for review"_, listing each campaign and how many
  names wait on it, with an **Open Campaigns** button. The email never
  contains a donor's name.
- **Not repeated.** You are emailed only when something new is waiting since
  your last notice: a new gift, or a name that was edited. A backlog you have
  not worked through yet does not send the same email every day.
- The email is part of _Grants and fundraising reminders_ in each member's
  email preferences. A member can turn it off, unless your department has
  made those reminders required.

![Campaigns shows a donor-name review summary and a badge for two names beside Public website](./images/12-24-campaign-names-waiting.png)

![Campaign donor-name review shows one approved name and two selected names waiting for review](./images/12-23-campaign-donor-names.png)

### Edge Cases

| Situation                                       | What happens                                                                                                                                                                                                      |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A campaign passes its goal or its end date      | Nothing changes by itself. The campaign keeps its status                                                                                                                                                          |
| A campaign's status needs to change             | Use the **Status** list on the campaign's card (managers only). Nothing moves it by itself                                                                                                                        |
| A campaign cannot be removed                    | _(2026-12-12)_ Something is recorded against it. Set its status to **Completed** or **Cancelled** instead. See [Removing a campaign entered by mistake](#removing-a-campaign-entered-by-mistake-2026-12-12)       |
| A donation is not linked to a campaign          | It does not count toward any campaign's total                                                                                                                                                                     |
| The list cannot be loaded                       | _(2026-12-01)_ The page says _"The campaigns could not be loaded."_ with **Try again**. Before, it looked like you had no campaigns                                                                               |
| A marked campaign is not on the website         | It must be **Active**, the website's **List fundraising goals** must be on, and the Support page must be on. See [Showing a campaign on the public website](#showing-a-campaign-on-the-public-website-2026-12-05) |
| Approved names are not on the Support page      | _(2026-12-09)_ Expected. They are printed on the campaign's own page, linked from its card on the Support page                                                                                                    |
| A campaign's web address still has its old name | _(2026-12-09)_ Renaming does not change the address. _(2026-12-22)_ Before the campaign is first listed, change it under **Public website**; after that it is fixed, so links already shared keep working         |

---

## Donor Management

**Donors** ("Look up donors and what each has given") lists every person,
business and organization that supports the department.

### Creating a Donor Record

<!-- video: 8hy-business-donor-vertical.mp4 -->
<!-- /video -->

1. Select **Grants & Fundraising → Donors**, then **Add Donor**.
2. Fill in the name, email, phone and address, and the **Donor Type**:
   Individual, Business, Foundation, Government or Other.
3. Names depend on the type. An **Individual** needs a first and last name.
   Any other type (Business, Foundation, Government, Other) needs the
   **Organization Name** or a contact's first and last name, so the
   organization's name alone will do; the contact is optional. The list sorts an
   organization by its name among the surnames and leads with that name when
   there is no contact.
4. Select **Save Donor**. A missing or refused field is flagged on the field
   itself, and **Cancel** asks before throwing away what you typed
   _(2026-11-11)_.

![The New Donor form with Donor Type Business: Organization Name Oakville Lumber & Supply filled in, Contact First Name and Contact Last Name left empty because a contact is optional, and the email and address fields](./images/12-17-donor-business.png)

**Editing a donor or campaign** _(2026-11-05)_. Each donor and campaign row has an
**Edit** button for people with **Manage fundraising**. It opens the same form,
filled in. An emptied box clears the stored value (an email or end date removed
here is removed, not kept). A campaign's status and restriction keep the
controls already on its card.

**Editing a donation** _(2026-11-06)_. People with **Manage fundraising** see a
pencil in the **Donations** list's last column. It opens **Edit Donation**, the
same form as **Record Donation**, filled in, with **Save changes** at the foot.
Use it to fix an amount, a date, a donor or a campaign typed wrongly. A donation
cannot be deleted from the page. _(2026-12-05)_ Saving sends the amount and the
payment status only if you changed them. So a form opened before a Zeffy refund
arrived no longer marks the gift **Completed** again.

### What the donor list shows

For each donor: their contact details, **total donated**, how many donations,
and the date of their last donation. Search by name or a complete email address
(part of an address no longer matches, since addresses are stored encrypted),
or filter by type.
Contact details (email, phone and address) are shown only to people with
**Manage fundraising**. With view access alone the email column reads
**Managers only**, and a search matches names only _(2026-10-22)_.
A donor's first and last donation dates use the department's date, so an evening
gift is dated the day it was given.

![Donor list with contact details and giving summaries](./images/12-10-donors.png)

### Edge Cases

| Situation                 | What happens                                                                                                                                                                                                                                                                                                   |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| An anonymous donor        | Members with view access only see **Anonymous donor** with no contact details, and searching by the donor's name does not find them. _(2026-12-18)_ Every gift of theirs reads **Anonymous** too, whether or not the gift itself was marked anonymous. Officers who can manage fundraising see the full record |
| Duplicate donors          | The Logbook does not spot duplicates, and they cannot be merged. Search before adding                                                                                                                                                                                                                          |
| The list cannot be loaded | _(2026-12-01)_ The page says _"The donors could not be loaded."_ with **Try again**, instead of "No donors yet"                                                                                                                                                                                                |

**What view access hides about an anonymous gift** _(2026-12-22)_. Members with
view access only see no name behind a gift that is anonymous, or that came from
a donor marked anonymous, on any of these screens:

- **Donations**: the donor and the gift's notes are withheld.
- **Pledges**: a pledge that an anonymous gift pays toward, or that an anonymous
  donor made, reads **Anonymous donor**, and its notes are withheld.
- **Zeffy → Payments**: the payer reads **Anonymous** and the receipt link is
  left out.

The Zeffy tax-receipt address is no longer copied into the donation's notes.
Officers who can manage fundraising still see everything.

---

## Recording Donations

### Creating a Donation Record

<!-- video: 8im-record-donation-vertical.mp4 -->
<!-- /video -->

1. Select **Grants & Fundraising → Donations**, then **Record Donation** (shown
   only to officers who can manage fundraising).
2. Fill in:
   - **Amount** and **Date received** (both required; the date defaults to
     today)
   - **Payment method**: Cash, Check, Credit Card, Bank Transfer, PayPal, Venmo
     or Other; it starts at Check
   - **Payment status**: defaults to Completed. Only a completed gift counts
     toward the campaign's raised total and the donor's giving history
   - **Campaign**: optional
   - **Donor**: choose from the donor directory, or leave it as "Not in the
     donor directory" and enter a name and email for a one-time gift
   - **Pays toward a pledge**: shown once you choose a donor who has an open
     pledge (Pending, Partly received or Overdue). Pick the pledge this gift
     pays; a completed gift is added to the pledge's amount received, and the
     pledge becomes Fulfilled once it is paid in full
   - **Anonymous**: the box reads "Anonymous — keep the donor's name out of
     public views". It hides who gave from members with view access only. The
     Donations list and the dashboard's recent donations show **Anonymous** to
     everyone, officers included. Officers who can manage fundraising still
     see the donor on the gift's edit page, so receipts and thank-you letters
     can go out. _(2026-12-18)_ A gift from a donor marked anonymous is shown
     the same way to view-only members, even with this box unticked: the
     donor and any pledge it pays are withheld, while the amount, date and
     campaign still show
   - _(2026-12-09)_ **Name to show publicly (optional)**: how the donor asked
     to be named on the public website, such as "The Smith Family", when that
     differs from the donor's own name. The hint reads: "Leave it blank to
     offer the donor's own name. Either way a name appears only after it is
     approved, and an anonymous gift is never named." It changes nothing on
     receipts or in the donor list, which keep the donor's own name. See
     [Approving donor names](#approving-donor-names-2026-12-06)
   - **Dedication**: In honor of or In memory of, with the name
   - **Tax deductible**: on by default
   - **Notes**
3. Select **Record donation**. You return to the Donations list.

![Record Donation shows The Smith Family as the requested public name and explains that names are reviewed](./images/12-26-donation-public-name.png)

The form has no place for a recurring-gift schedule, a check number or a
transaction ID. Put a check number in **Notes**.

_(2026-11-27)_ The figure above the Donations list reads **Total received (N
completed gifts)** and adds up only the Completed gifts among those listed.
It used to read "Total (N donations)" and included pending, failed, refunded
and cancelled ones, so it ran higher than the campaign, donor and report
totals.

### Payment Statuses

| Status    | Meaning                                     |
| --------- | ------------------------------------------- |
| Pending   | Payment started, not yet confirmed          |
| Completed | Payment received and confirmed              |
| Failed    | The payment attempt failed                  |
| Refunded  | The payment was returned to the donor       |
| Cancelled | The payment was cancelled before processing |

### Donation Acknowledgments

The Logbook does not send tax receipts or thank-you letters or record that they
were sent, so keep track of those in your own records. _(2026-12-23)_ The
Donations list no longer has a **Receipt** column: nothing could ever mark a
receipt as sent.

### Edge Cases

| Situation                               | What happens                                                                                                                            |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| An anonymous donation with a dedication | The dedication is shown. The donor's name and email are hidden from members with view access only; amount, date and campaign still show |
| A donation to a campaign that has ended | Allowed, and counted toward the campaign's total                                                                                        |
| A check donation                        | Put the check number in **Notes**                                                                                                       |

---

## Pledges

A pledge is a promise to give that has not been fully paid yet.

Open **Grants & Fundraising → Pledges**, or select the **Outstanding Pledges**
figure on the dashboard. The list shows each pledge's donor, campaign, amount
pledged, amount received, what remains, due date and status. Filter it by
status.

### Recording a Pledge

<!-- video: 8hv-record-a-pledge-vertical.mp4 -->
<!-- /video -->

**Required Permission:** Manage fundraising

1. Select **Record Pledge**.
2. Choose the **Donor** and **Campaign** (both optional). Enter the **Amount
   pledged** and **Pledge date** (required) and a **Due date** (optional).
3. Leave **Send reminders** ticked to have the pledge's due date reminded (see
   below).
4. Select **Record pledge**. A new pledge starts as Pending.

_(2026-12-05)_ If a pledge is linked to a donor or campaign the list does not
offer, the dialog shows **Linked donor (not in this list)** or **Linked
campaign (not in this list)** rather than the first name in the list, and
saving keeps the link. The same applies to a fundraising event's campaign,
and to a grant application linked to a retired opportunity: the form lists
it, marked **— retired**, so you can remove the link. If the Pledges or
Fundraising Events list cannot be loaded, the page says so with **Try again**
and shows no rows from an earlier filter.

### Recording What Came In

<!-- video: 8hl-pledge-payments-vertical.mp4 -->
<!-- /video -->

Record each payment as a donation and choose the pledge under **Pays toward a
pledge**: the pledge's **Received**, **Remaining** and **Status** then follow on
their own. It reads Partly received while money is still owed, Fulfilled once paid
in full. If that donation is later refunded or its amount corrected, the
pledge moves back by the difference. A Cancelled pledge stays Cancelled, and
an Overdue one stays Overdue until it is paid in full.

For money that arrived some other way, select the pencil on a pledge and enter
the **Amount received so far** and the **Status** yourself; donations
recorded against it afterwards add to what you entered. Clearing the due date
or notes and saving removes them.

_(2026-11-27)_ Changing a pledge's **Amount pledged** or **Amount received so
far** now updates its status by the same rule, unless you change the
**Status** in the same edit. A Fulfilled pledge raised from $300 to $900
becomes Partly received again, so the $600 still owed shows in the totals and
reminders and the next gift can be recorded against it; one lowered to what
has been received becomes Fulfilled. Before, the status stayed as it was. An
edit that changes neither amount leaves the status alone.

_(2026-12-22)_ A pledge's **Donor** cannot be changed while gifts from another
donor are recorded against it: _"Gifts from another donor are recorded against
this pledge. Unlink them before changing the pledge's donor."_ Open each
donation and clear **Pays toward a pledge** first.

### Pledge Reminders

When a pledge has a due date, **Send reminders** ticked and money still to
come in, The Logbook emails every active member with **Manage fundraising**
14 days and 1 day before the due date. A Fulfilled or Cancelled pledge gets no
reminder, and nothing is sent after the due date. Each reminder is sent once;
changing the due date starts them again.

**The donor is never emailed.** The reminder tells your fundraising officers
to follow up; how to contact the donor is up to them. Each member can turn the
emails off under their email preferences (_Grants and fundraising reminders_),
unless your department has made them required. To stop reminders for one
pledge, edit it and untick **Send reminders**.

![The Record pledge dialog with a donor, an amount pledged and a due date filled in, and Send reminders ticked above its note that fundraising managers are emailed 14 days and 1 day before the due date and the donor never is](./images/12-15-record-pledge-reminders.png)

### Pledge Statuses

| Status          | Meaning                           |
| --------------- | --------------------------------- |
| Pending         | Pledged, nothing received yet     |
| Partly received | Some of it received               |
| Fulfilled       | The full amount received          |
| Cancelled       | The pledge was withdrawn          |
| Overdue         | Past its due date, not fully paid |

A pledge never becomes **Overdue** by itself; you set that. The dashboard's
**Outstanding Pledges** figure is what remains on Pending, Partly received and
Overdue pledges _(2026-11-27; Overdue pledges used to be left out)_.

---

## Fundraising Events

Fundraising events (dinners, galas, auctions, raffles and the like) can be
tied to a campaign.

Open **Grants & Fundraising → Events**. Each event shows its type, date and
time, location, campaign, revenue goal, money raised, expenses, net (raised less
expenses) and attendance, newest first. Filter the list by status.

### Adding a Fundraising Event

<!-- video: 8id-fundraising-event-vertical.mp4 -->
<!-- /video -->

**Required Permission:** Manage fundraising

1. Select **Add Event**.
2. Enter the **Name**, **Type** and **Date and time** (required). Optionally add
   the location, campaign, ticket price, capacity, revenue goal, registration
   link (starting http or https), description and notes.
3. Select **Add event**. A new event starts in Planning.

### Event Types

Dinner, Gala, Auction, Raffle, Golf outing, Walkathon, Other

**Type** starts at Dinner. An event that fits none of the others, a pancake
breakfast say, is Other.

### Tracking Results

<!-- video: 8ip-event-results-vertical.mp4 -->
<!-- /video -->

**Required Permission:** Manage fundraising

Select **Edit** on the event. The **Results** section, which only editing
shows, sets:

- **Status**: Planning, Open, Sold out, Completed or Cancelled
- **Attendance**
- **Money raised**
- **Expenses**

Select **Save event**. The event's card then shows **Raised**, **Expenses**,
**Net** (money raised less expenses) and **Attendance** (as "214 of 250" when
the event has a capacity).

**The net counts toward the event's campaign** _(2026-12-26)_. If the event is
linked to a campaign, its money raised less its expenses is added to the
campaign's raised total as soon as you save, and follows the event if you change
its campaign. It also shows in the campaign progress on the main dashboard, on
the event's date, and, for a restricted campaign, in what the fund has received.

- **Do not also record the takings as a donation**, or they count twice. Either
  leave a gift out of **Money raised** and record it as a donation, so the donor
  gets a giving history, or leave it in and record no donation.
- **An event that lost money adds nothing.** It never takes away from what
  donors gave.
- **Do not charge an event's costs to a restricted fund as well.** They already
  come off through **Expenses**.
- **Total Raised** on the Grants dashboard and the Fundraising report still count
  completed donations only.

The form has no place for sponsors or a link to a calendar event.

_(2026-11-27)_ Saving the form changes **Money raised**, **Expenses** and
**Attendance** only if you changed them. Before, every save wrote back the
figures the form had opened with, which erased any Zeffy sales that arrived in
the meantime.

If the event's tickets are sold through Zeffy and its Zeffy campaign is linked
to this event, **Money raised** and **Attendance** go up by themselves as
tickets sell, and back down if a sale is refunded. Zeffy adds to the figures
rather than replacing them, so you can still enter money raised another way
(cash at the door, say) and it is kept. See [Zeffy](#zeffy-online-donations-tickets-and-memberships).

---

## Zeffy: Online Donations, Tickets and Memberships

[Zeffy](https://www.zeffy.com) is a zero-fee fundraising platform: donation
forms, event ticketing and membership sales. A department that sells through
Zeffy keeps doing so, and Zeffy keeps issuing the tax receipts. The Logbook
reads what Zeffy received and records each payment here, so campaign totals,
donor history, event results and member dues stay in one place.

Nothing is ever changed in Zeffy, and no card details reach The Logbook.

### Before You Start

An administrator connects Zeffy first, on the Integrations page; see
[Zeffy in the Integrations guide](./16-integrations.md#zeffy-fundraising-payments).
Until then, the Zeffy page says Zeffy is not connected.

Open **Grants & Fundraising → Zeffy**.

| To                                                                       | You need                                                                                                           |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| See which campaigns are linked, and every payment Zeffy reported         | **View fundraising data**                                                                                          |
| See Zeffy's own list of campaigns, link or unlink them, run **Sync now** | **Manage fundraising** as well                                                                                     |
| Link a campaign to **member dues**, or change or remove such a link      | **Manage budgets, fiscal years, categories, and process payments** and **View financial data and budgets** as well |
| **Confirm member** on a dues payment waiting for confirmation            | **Manage budgets, fiscal years, categories, and process payments**                                                 |

A dues link credits members' dues, which is a finance action, so it needs the
finance permissions too. A fundraising manager without them sees a dues link
with the note _Changing a member dues link needs finance access._ in place of
its buttons.

### The Connection Panel

At the top of the page:

- **Instant updates**: _On_ when the Zeffy webhook is set up, so payments
  arrive within seconds. _Off_ means payments arrive on the hourly sync.
- **Last sync**: when The Logbook last read from Zeffy.
- **Needs attention**: how many payments are **Awaiting confirmation** or
  **Needs review** (see below).

**Sync now** reads Zeffy at once instead of waiting for the hour.

![The Zeffy page: the Connection panel with Instant updates on, the last sync and one payment needing attention; four Zeffy campaigns, two linked (Fill the Boot to the Fill the Boot campaign, Annual Membership to the year's Annual Member Dues) and two Not linked; and the Payments list with its status filter and payments that are Applied, Campaign not linked, Awaiting confirmation, Processing and Reversed](./images/12-19-zeffy-page.png)

### Linking a Campaign

**Required Permission:** Manage fundraising

**Campaigns** lists the campaigns in your Zeffy account, read live from Zeffy,
with what each has raised. A campaign shows **Not linked — payments are
recorded only** until you link it.

1. Select **Link** on the campaign.
2. Under **Record payments as**, choose what its payments become:

   | Record payments as       | Each payment becomes                                                                                                                                                              |
   | ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
   | **Fundraising campaign** | A **donation** on that campaign, from a donor matched to the payer by email, or a new donor if there is none. The campaign's total and the donor's giving history update as usual |
   | **Fundraising event**    | An addition to the event's **Money raised**, and one to **Attendance** for each ticket                                                                                            |
   | **Member dues**          | A payment that waits on the **Payments** list until someone with finance access confirms whose dues it pays; it then settles that member's oldest open dues on the schedule       |

   A ticketed campaign is offered as **Fundraising event** first, and a
   membership campaign as **Member dues** if you have the finance permissions;
   you can change either.

3. Choose the campaign, event or dues schedule.
4. Decide **Apply payments made on or after** (see below).
5. Select **Save link**.

![Link Zeffy campaign for the Equipment Fund Appeal: Record payments as Fundraising campaign, with the note that each payment becomes a donation from a donor matched by email; the year's Equipment Fund chosen; and Apply payments made on or after left blank, with its warning that an earlier date can count hand-entered gifts twice](./images/12-20-zeffy-link-dialog.png)

Payments Zeffy already reported for that campaign are applied straight away, if
they fall on or after the start date.

#### Choosing the start date

The start date is what stops a gift being counted twice.

- **Leave it blank** to apply only payments from now on. Use this if anyone has
  been typing Zeffy gifts in by hand; those are already in The Logbook.
- **Choose an earlier date** to bring in that campaign's history from that date.
  Do this only for payments nobody has entered by hand.

Payments made before the start date are still listed, as **Before link start**,
and applied if you later move the date back.

#### Changing or removing a link

**Change** lets you point the campaign somewhere else or move its start date.
Clearing the date on an existing link means "from now on" again. **Unlink**
asks you first, then stops applying the campaign's new payments; they are
recorded only.

Either way, **payments already applied stay where they were applied**. Moving
money from one record to another is a decision for the treasurer, made by hand,
not something a link change does.

### The Payments List

**Payments** lists every payment Zeffy reported, newest first, with its date,
payer, Zeffy campaign (and ticket count), amount (and anything refunded) and
status. An amount in Canadian dollars is marked **CAD**; nothing is converted.
The payer's email address is never shown here. Filter by status with the
buttons above the list. _(2026-12-05)_ If the list cannot be loaded it says so
with **Try again**, instead of "No Zeffy payments".

| Status                    | Meaning                                                                                                                                                 | What to do                                                                                                                                       |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Applied**               | Recorded on the linked record; the line under it says which kind                                                                                        | Nothing                                                                                                                                          |
| **Processing**            | Zeffy has not finished the payment                                                                                                                      | Nothing; it is applied once Zeffy reports it succeeded                                                                                           |
| **Campaign not linked**   | Its Zeffy campaign has no link, or the record it was linked to was deleted                                                                              | Link the campaign. Waiting payments are applied at once                                                                                          |
| **Before link start**     | Made before the link's start date                                                                                                                       | Nothing, unless it should count; then move the start date back                                                                                   |
| **Awaiting confirmation** | A dues payment waiting for someone with finance access to confirm whose dues it pays. The line under it says whether the payer's email matches a member | **Confirm member** (see below). Generate the member's dues first if they have none open, or record the payment by hand, then **Mark as handled** |
| **Not counted**           | Failed, deleted, or refunded before anything was applied                                                                                                | Nothing                                                                                                                                          |
| **Reversed**              | Applied, then refunded, deleted in Zeffy, or lost to a dispute, and taken back                                                                          | Nothing                                                                                                                                          |
| **Needs review**          | Changed in Zeffy after it was applied, in a way The Logbook will not undo by itself                                                                     | The line under the status says what changed. Put the record right by hand, then **Mark as handled** (see below)                                  |
| **Handled**               | Needed review or a confirmation, and a treasurer has dealt with it by hand. The line under it says who, when and what was done                          | Nothing                                                                                                                                          |

### Confirming a Dues Payment

<!-- video: 17-treasurer-09-dues.mp4 -->
<!-- /video -->

**Required Permission:** Manage budgets, fiscal years, categories, and process
payments

Anyone paying through a Zeffy membership form can type any member's email. So,
since 2026-11-21, a dues payment is never credited on the email alone: it waits as **Awaiting
confirmation** until you say whose dues it pays.

1. On the **Payments** list, select **Confirm member** under the payment's
   status.
2. The **Confirm member dues** window says who paid and how much. Under
   **Member**, the member whose email the payer typed is already chosen if they
   have open dues on the linked schedule ("Pre-selected because the payer's
   email matches this member."). Each member is listed with what they still
   owe.
3. Choose someone else if the payment is for them: a parent paying for a junior
   member, or a spouse paying from their own address. Any current member with
   open dues on the schedule is offered.
4. Select **Credit dues**. The payment settles that member's oldest open dues
   and shows **Applied**.

If no current member has open dues on the schedule, the window says so.
Generate the dues first, or record the payment by hand in Finance and then mark
it as handled here (see below).

**More than they owe.** If the payment is larger than the chosen member's
balance, the window says by how much. **Credit dues** stays greyed out until you
tick **Record the extra … as a donation from** that member. If the extra should
not be a donation, record the payment by hand in Finance, then mark it as
handled here instead of confirming it.

**Not your own dues.** You cannot confirm a payment onto your own dues; ask
another treasurer.

The confirmation is recorded in the member's payment history under your name,
and in the audit log. Dues payments credited automatically before 2026-11-21
stay as they were.

![Confirm member dues with the suggested member already selected and Credit dues available](./images/12-21-zeffy-confirm-dues.png)

### Marking a Payment as Handled

**Required Permission:** Manage budgets, fiscal years, categories, and process
payments

_(2026-12-25)_ A payment stays at **Needs review**, and in the **Needs
attention** count at the top of the page, until you say it has been dealt with.

1. Read the line under **Needs review**. It says what changed.
2. Put the record right first: the member's dues, the donation or the event.
   Marking a payment as handled moves no money.
3. Select **Mark as handled** under the payment's status.
4. Under **What was done**, write a short note (up to 500 characters), then
   select **Mark as handled**.

The payment now shows **Handled**, with your name, the date and your note under
it. People who can only view fundraising see your name and the date, not the
note. The audit log keeps all three.

**A membership payment you recorded by hand.** _(2026-12-26)_ A payment at
**Awaiting confirmation** has **Mark as handled** too, beside **Confirm
member**. Use it when you have already recorded the payment in Finance, so it
does not wait here for good. It credits nobody's dues, and afterwards no member
can be credited from that payment, so do not use it on one that still needs to
be recorded.

If Zeffy changes the payment while the window is open, it is not marked. The
window shows the new reason and any amount refunded, so you can check it and try
again. If Zeffy changes
the payment later, for example with a second refund, it goes back to **Needs
review**.

### Refunds and Disputes

A refund in Zeffy is followed here:

- **Donations**: a partial refund lowers the donation; a full refund marks it
  **Refunded**, which takes it out of the campaign's total and the donor's
  history.
- **Fundraising events**: exactly what Zeffy added to **Money raised** and
  **Attendance** is taken back. Anything you entered by hand is untouched.
- **Member dues**: **not** reversed. The payment shows **Needs review** with
  the amounts, because undoing a payment a member has been told was received is
  the treasurer's decision. Reverse it from the member's payment history (see
  [Reversing a Payment](./11-finance.md#reversing-a-payment)); after a partial
  refund, also record the part that was kept. If part of the payment was
  recorded as a donation, the message says how much: correct that donation too,
  so the two together come to what was kept. Then use **Mark as handled**.

A dispute the department loses is treated like a full refund. A refund made
more than seven days after the sale reaches The Logbook only if the Zeffy
webhook is set up; ask your administrator if **Instant updates** reads _Off_.

_(2026-12-22)_ **Your corrections to a Zeffy donation stay.** If you mark one
**Refunded** for a refund made outside Zeffy, or correct its amount, the sync
leaves it alone until Zeffy's own figure for that payment changes, for example
when a refund is made in Zeffy. Then the donation takes Zeffy's new figure.
Before, the next sync put Zeffy's figure back within the hour.

### What a Zeffy Payment Looks Like Elsewhere

- **A donation** carries the note _Received through Zeffy._ followed by the web
  address of the Zeffy tax receipt. Its payment method is read from Zeffy (a card payment shows
  **Credit Card**). A Zeffy in-honour or in-memory tribute becomes the
  donation's **Dedication**, and a recurring gift is marked as recurring.
- **A donor** is matched by email. A payer with no email match is added as a
  new donor; one who gave a business name is added as a business. A payer with
  no usable name stays on the donation as a name only, not a donor record.
  _(2026-12-01)_ A new donor is added only if the donation is recorded too. A
  payment that cannot be recorded, typically because its linked campaign was
  retired, no longer leaves an empty donor behind each hour it is retried.
- **A dues payment** appears in the member's **Payment history** with the
  method **zeffy**, a reference starting `zeffy:` and the note "Paid through
  Zeffy; confirmed by a treasurer." The treasurer who confirmed it is shown as
  having recorded it. (Payments credited automatically before 2026-11-21 show
  no officer.)

### Edge Cases

| Situation                                                               | What happens                                                                                                                                                         |
| ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The same payment arrives twice, from the webhook and the hourly sync    | Recorded once. A payment is never applied twice                                                                                                                      |
| A member paid dues with a different email than the one on their profile | **Awaiting confirmation**, with nobody pre-selected. Choose the member under **Confirm member**                                                                      |
| A member has two open dues on the schedule                              | Each confirmed payment settles the oldest one still open                                                                                                             |
| A dues payment is more than the member owes                             | Confirmed only if you tick the box to record the extra as the member's donation. Otherwise leave it unconfirmed and record it by hand                                |
| A payment was also entered by hand in Zeffy (a cash sale, an import)    | It is read like any other. Leave the start date after it, or it is counted twice                                                                                     |
| A peer-to-peer team or participant page                                 | Counts toward the main campaign's link when the webhook reports it. The hourly sync may not see these pages, so set up the webhook if you run peer-to-peer campaigns |

---

## Reports & Analytics

Select **Grants & Fundraising → Reports**: _"Grant results and fundraising
totals for the dates you choose"_. Choose a **Start date** and **End date**. The
range includes the whole end date, and dates are counted in the department's
time zone (UTC if none is set). An end date before the start date is pointed out
under the dates. The page has two tabs.

### Grant Report

The **Grants** tab shows:

- **Total Applications**, **Total Requested** and **Total Awarded**
- **Awarded / Denied** and **Success Rate**
- **Total Spent**
- **Compliance Summary**: tasks by status. **Overdue** counts the tasks you
  marked Overdue and every open task (Pending or In Progress) whose due date
  has passed; **Pending** counts the open tasks not yet past due; **Waived**
  counts the excused ones _(2026-12-23)_. A task due
  today is not yet overdue. _(2026-12-14)_ Before, an open task past its due
  date was counted as pending, so a financial report a month late left
  Overdue at 0
- **Spending by Category**: spending against budget lines. An expenditure
  with no budget line is in **Total Spent** but in no category, so the
  categories can add up to less

### Fundraising Report

The **Fundraising** tab shows:

- **Total Raised**, **Donation Count**, **Unique Donors** and **Average Gift**
- **Donations by Payment Method**, with each method's share
- **Monthly Totals**

_(2026-12-05)_ If a tab cannot be loaded it says so with **Try again**,
instead of showing the previous date range's figures.

![Fundraising report with donation trends and top campaigns](./images/12-14-fundraising-reports.png)

---

## Realistic Example: Applying for an AFG Grant

### Background

**Oakville Fire Department** needs to replace aging SCBA equipment. Chief
**Morrison** asks Lt. Walsh to apply for an Assistance to Firefighters Grant
(AFG).

### Part 1: Research (January)

Lt. Walsh opens **Opportunities**. The AFG program is one of the four every
department starts with, and last year an officer filled in its award range and
local match:

- **Agency:** FEMA
- **Category:** Equipment
- **Deadline:** Recurring (applications accepted January to March)
- **Typical award:** $50,000–$500,000
- **Local match:** yes, 15%

He selects **Start Application** and fills in:

- **Grant Program Name:** "SCBA Replacement — AFG 2026"
- **Amount Requested:** $180,000
- **Match Amount:** $31,765 (15% of the total project cost of $211,765)
- **Priority:** Critical

The application starts in **Researching**.

### Part 2: Application Preparation (February)

Lt. Walsh moves the application to **Preparing** and:

1. Adds budget items:
   - Equipment (SCBA units): $165,000
   - Training (SCBA certification): $15,000
2. Writes the project description.
3. Gathers supporting documents (department profile, cost quotes, needs
   assessment).
4. Adds a note: "Contacted regional FEMA office for guidance on narrative
   format".

### Part 3: Submission (March 1)

Chief Morrison reviews it in **Internal Review** and approves. Lt. Walsh
submits it to FEMA and sets the status to **Submitted**, two weeks before the
deadline.

### Part 4: Award (June 15)

FEMA approves the full $180,000. Before changing the status, Lt. Walsh edits
the application and fills in:

- **Grant Start Date:** July 1, 2026
- **Grant End Date:** June 30, 2027
- **Reporting Frequency:** Quarterly

Then he sets the status to **Awarded**. The Logbook creates the compliance
tasks:

- Performance Report #1 (due October 1, 2026)
- Performance Report #2 (due January 1, 2027)
- Performance Report #3 (due April 1, 2027)
- Grant-Funded Equipment Inventory (due June 30, 2027)
- Grant Closeout Report (due October 28, 2027)

He adds the quarterly **Financial Report** tasks FEMA also asks for with **Add
Task**.

### Part 5: Grant Period (July–December)

He moves the application to **Active**. As SCBA units arrive, he records
expenditures:

- July 15: MSA Safety invoice, $82,500 (30 SCBA units, first shipment)
- August 20: training vendor, $7,500 (SCBA certification course)
- October 1: MSA Safety invoice, $82,500 (30 SCBA units, second shipment)

Spent so far: $172,500 of $180,000 (95.8%).

He files the first reports on time and selects **Mark Complete** on each task.

### Part 6: Closeout (July 2027)

Lt. Walsh files the final closeout report:

- Total spent: $175,200
- Equipment inventory checked: all 60 SCBA units accounted for
- The remaining $4,800 returned to FEMA
- Status: **Closed**

---

## Troubleshooting

| Problem                                               | What to do                                                                                                                                                                                                                                                                                 |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| An opportunity shows no deadline                      | Check its **Deadline** setting. A Rolling deadline has no date, and a Recurring one shows a date only when the next deadline was entered. **Not known** means no deadline type was chosen: edit the program and choose one.                                                                |
| You cannot create an application                      | You need the **Manage fundraising** permission, and the module must be turned on.                                                                                                                                                                                                          |
| Budget lines do not match the expenditures            | Link each expenditure to its budget item. Unlinked expenditures count toward the grant's total, but not toward any line.                                                                                                                                                                   |
| No compliance tasks were created at the award         | They need a **Reporting Frequency** and grant dates. Enter them on the application and the missing tasks are added when you save.                                                                                                                                                          |
| A campaign's progress does not change                 | Link the donation to the campaign, and make sure its **Payment status** is Completed. Unlinked or pending donations do not count.                                                                                                                                                          |
| A donor appears twice                                 | The Logbook does not catch duplicates and cannot merge them. Search before adding a donor.                                                                                                                                                                                                 |
| A pledge's status is wrong                            | A donation moves its pledge only when it names the pledge under **Pays toward a pledge** and is Completed. For money that arrived another way, edit the pledge, enter the **Amount received so far**, and set the status.                                                                  |
| A report shows $0 for a period                        | Check the start and end dates include the donations or applications you expect.                                                                                                                                                                                                            |
| **Total Awarded** or **Total Grant Funding** reads $0 | Edit each awarded grant and fill in **Amount Awarded**. Only grants in Awarded, Active, Reporting or Closed count. See [Expenditures](#expenditures).                                                                                                                                      |
| A Zeffy payment is not on its campaign                | Open **Grants & Fundraising → Zeffy** and find the payment's status. Usually its campaign is not linked, or it was made before the link's start date.                                                                                                                                      |
| A Zeffy gift was counted twice                        | It was also entered by hand. A donation cannot be deleted: open the one entered by hand in the Donations list and set **Payment status** to **Cancelled**, so it is no longer in the totals. Prevent it by leaving the start date blank when linking a campaign whose gifts were typed in. |
| Nobody was reminded about a deadline                  | Only tasks and pledges are reminded. See [Task Reminders](#task-reminders) and [Pledge Reminders](#pledge-reminders) for who gets them.                                                                                                                                                    |

---

## If You Learned an Older Version

If you are following older notes, an older recording or an SOP, these things
work differently from what they may say.

- **Grant spending is entered in Finance now.** Older material has a
  fundraising officer record every grant purchase with **Record
  Expenditure**. Charge it on the Finance request instead (**Paid from
  grant**); the grant records it when the treasurer pays. **Record
  Expenditure** is now for money spent outside Finance and needs the Finance
  manager permission.
- **Buttons were renamed.** **Start Application** (was Apply), **Add Budget
  Item** (was Add Item), **Save Changes** (was Update Application), **Clear
  filters** (was Clear). The application summary reads **Match Amount** (was
  Match Required). The report tabs read **Grants** and **Fundraising** (were
  Grant Reports and Fundraising Reports), and the first figure is **Total
  Raised** (was Total Donations).
- **Re-run older reports that ended on the day they were run.** At one time a
  report whose range ended today left out everything recorded later that day,
  and the payment-method breakdown showed 0.0% for every method. If you still
  rely on such a report, run it again.
- **Only compliance tasks and pledges are reminded.** Older material may
  promise reminders about opportunity or application deadlines. The Logbook
  does not send them. See [Task Reminders](#task-reminders) and
  [Pledge Reminders](#pledge-reminders) for what is sent.
- **Campaigns and compliance tasks can be removed from their screens**
  _(2026-12-12)_. Older notes may say neither could be. A campaign can be
  removed only if nothing is recorded against it. Opportunities and
  applications still cannot be deleted: retire an opportunity, and move an
  application to **Denied** or **Closed**.
- **Zeffy dues payments are no longer credited by themselves** _(2026-11-21)_.
  Older material says a membership payment is credited to the member matched
  by email, and that an unmatched one shows **No member match**. Every dues
  payment now waits as **Awaiting confirmation** until a treasurer selects
  **Confirm member**. See [Confirming a Dues Payment](#confirming-a-dues-payment).

---

**Previous:** [Finance](./11-finance.md) | **Next:** [Medical Screening](./13-medical-screening.md)
