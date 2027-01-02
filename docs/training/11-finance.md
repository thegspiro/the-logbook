# Finance

The Finance module runs your department's money: budgets, purchase requests,
expense reports, check requests, cash advances, dues and approvals. It covers
everything from planning next year's budget to tracking what is spent, with
multi-step approval chains and a QuickBooks export for your accounting
software.

---

## Table of Contents

1. [Finance Overview](#finance-overview)
2. [Finance Dashboard](#finance-dashboard)
3. [Fiscal Years](#fiscal-years)
4. [Budget Categories](#budget-categories)
5. [Creating and Managing Budgets](#creating-and-managing-budgets)
6. [Approval Chains](#approval-chains)
7. [Purchase Requests](#purchase-requests)
8. [Expense Reports](#expense-reports)
9. [Check Requests](#check-requests)
10. [Paying From a Grant](#paying-from-a-grant)
    - [Covering a Grant Overrun](#covering-a-grant-overrun)
11. [Reimbursement Requests](#reimbursement-requests)
12. [Cash Advances](#cash-advances)
13. [Dues & Assessments](#dues--assessments)
14. [Board Reports](#board-reports)
    - [Screening Costs](#screening-costs)
    - [Screening Invoices](#screening-invoices)
15. [QuickBooks Export](#quickbooks-export)
16. [Realistic Example: Annual Budget Cycle](#realistic-example-annual-budget-cycle)
17. [Troubleshooting](#troubleshooting)
18. [If You Learned an Older Version](#if-you-learned-an-older-version)

---

## Finance Overview

<!-- video: 17-treasurer-14-routine.mp4 -->
<!-- /video -->

Finance is an optional module. Your department administrator turns it on in the
organization's module settings. Once it is on, **Finance** appears in the menu.

### Who Uses What

| Who                                     | What they do                                                                                                    |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| **All members**                         | Raise, submit and track their own purchase requests, expense reports, check requests and reimbursement requests |
| **Finance viewers**                     | See budgets, the finance dashboard, dues, and every member's purchase and check requests                        |
| **Finance managers** (the Treasurer)    | Create and edit budgets, fiscal years and budget categories; mark payments; run dues; run exports               |
| **Approvers**                           | Approve or deny purchase requests, expense reports, check requests and reimbursement requests                   |
| **Approvals administrators**            | Set up approval chains and their steps                                                                          |
| **Budget reviewers** (President, Chief) | Adjust next year's budget requests during leadership review, and confirm budget amendments                      |

The **Treasurer** position comes with all four officer finance permissions, so
a new department's Treasurer can build the approval chain and act on it. Nobody
can approve or pay their own request, whatever they hold.

Every member holds the permission to raise requests, which is what lets them
raise their own. A member who holds nothing else sees **Finance > My Purchase
Requests**, **My Expense Reports** and **My Check Requests** (only the
requests they raised, never anyone else's) and picks a budget line by its name
and, if they own the line or hold `finance.view` / `finance.manage`, the amount
left on it ("Training — $1,250.00 remaining"), without seeing the budget pages.
_(2026-10-18)_ Everyone else sees the line's name alone; the remaining amount is
no longer sent to them. An expense report or check request is routed only
through a chain set for its own type (a purchase-request chain never catches
them); with no chain for the type it waits in Pending Approval to be decided by
hand. Finance timestamps (Created, Updated) were corrected to UTC; see
`UPGRADING.md`. They can edit a request until they submit it and withdraw a
draft; once submitted, only the finance office can cancel it. A department that
does not want members raising requests removes that permission from the
**Member** position.

**A suspended member** _(2026-12-18)_ whose department lets suspended members
sign in can still open their own purchase requests, expense reports, check
requests, cash advances and reimbursement requests, with their files, and their
own dues. They see no **New**, **Edit**, **Submit**, **Cancel** or **Claim**
button, and anything they try to change is refused with _"Your membership is
suspended. You can view your own records, but not make changes."_ They see
nothing else in Finance (not the department's funds, approval chains or
budget lines) and cannot act as an approver. See [Membership: What a
Suspension Blocks](./01-membership.md#what-a-suspension-blocks-2026-12-16).

### Permissions

The Role Management screen describes the finance permissions like this. This
guide calls their holders by the short names in brackets.

| Permission as described on Role Management                                                | Called here             |
| ----------------------------------------------------------------------------------------- | ----------------------- |
| "Create, submit and track your own purchase requests, expense reports and check requests" | (every member)          |
| "View financial data and budgets"                                                         | finance viewer          |
| "Manage budgets, fiscal years, categories, and process payments"                          | finance manager         |
| "Approve purchase requests, expenses, and check requests"                                 | approver                |
| "Manage approval chains and routing configuration"                                        | approvals administrator |
| "Adjust next year's budget requests during leadership review"                             | budget reviewer         |

### Key Concepts

- **Fiscal Year** -- The accounting period your department uses for budgeting. All budgets, requests, and reports are tied to a fiscal year.
- **Budget Category** -- A classification for budget line items (e.g., "Apparatus Maintenance", "Training", "Uniforms"). Categories can have parent-child hierarchies and map to QuickBooks accounts.
- **Budget** (or budget line) -- An amount set aside for one category in one fiscal year. It tracks what is spent, committed and remaining.
- **Approval Chain** -- A configurable sequence of approval and notification steps that requests must pass through before they are approved. Different chains can apply to different request types and dollar thresholds.
- **Encumbrance** (shown as **Committed** or **Encumbered**) -- When a purchase request is approved, its estimated amount is reserved against the budget. This lowers what is left without counting as spent until the request is marked paid.

### Navigation

The **Finance** menu holds your own dues, requests and budgets. A finance
officer's pages open from **Finance Administration** in the Administration menu.
_(2026-12-30; the dashboard, budget requests, amendments and approvals were in
the Finance menu before.)_

| Menu item                  | Who sees it                                                                                                |
| -------------------------- | ---------------------------------------------------------------------------------------------------------- |
| **My Budgets**             | Anyone whose position owns a budget line                                                                   |
| **Next year's budget**     | Line owners while next year's budget is being planned                                                      |
| **My Dues**                | Everyone                                                                                                   |
| **Purchase Requests**      | Everyone. Members who only raise requests see **My Purchase Requests**                                     |
| **Expense Reports**        | Everyone. Anyone but a finance manager sees **My Expense Reports**                                         |
| **Check Requests**         | Everyone. Members who only raise requests see **My Check Requests**                                        |
| **Reimbursement Requests** | Everyone. Members who only raise requests see **My Reimbursement Requests**                                |
| **Approvals**              | Budget-line owners asked to cover a grant overrun. An approver uses **Finance Administration > Approvals** |

_(2026-12-22)_ A finance officer's pages are drawn inside **Finance
Administration**, with a row of area tabs at the top. An officer is anyone who
is a finance viewer, finance manager, approver, budget reviewer or approvals
administrator. The pages keep their addresses, so old links and bookmarks still
work. Each card opens one area, and a second row lists that area's pages:

| Area          | Pages                                                                                                                                                   |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Overview**  | **Dashboard**; for a finance manager who is also a viewer, **Headline Metrics**                                                                         |
| **Budgets**   | **Budgets**, **Budget Requests**, **Amendments**                                                                                                        |
| **Approvals** | **Approvals**                                                                                                                                           |
| **Dues**      | **Dues**                                                                                                                                                |
| **Reports**   | **Finance Reports**                                                                                                                                     |
| **Settings**  | **Fiscal Years & Categories** (this guide's **Finance Administration > Settings**), **Approval Chains**, **Reimbursement Types**, **QuickBooks Export** |

You see only the areas and pages your permissions open. A finance manager also
sees the headline figures and what needs a decision above every page. A member
who only raises requests, or who owns a budget line, does not see Finance
Administration; their pages keep their own header.

_(2026-11-27)_ **When a finance page cannot load.** A purchase request,
expense report or check request that fails to load now shows the reason with a
**Retry** button. "... not found" is shown only when the record really is
missing; before, every failure read that way. A list or the dashboard that
fails to load shows the error alone, without the "create your first" prompt.
The dues, request and budget lists now show up to 1,000 rows; they used to
stop at 100 without saying so, and searching the requests searched only
those.

> **When a setting cannot be saved** _(2026-11-16)_. The cards on **Finance >
> Settings**, the fiscal-year and category dialogs, the approval step dialog,
> **Who can charge**, the dues and advance exports, and the QuickBooks **Post
> payments made on or after** date name a missing or refused value under its
> own box. Any other reason is said inside the card or dialog, where it stays,
> rather than in a message that disappears. A rule that is one decision (the
> second approver for large requests, the receipt rule, who can charge a
> category) saves all of it or none of it, so a half-changed rule is never in
> force. Editing a category is the exception: its other settings save, the
> refused box keeps its stored value, and the dialog says _"Saved, except the
> field flagged below"_. Its charge rule and position list still save or fail
> together. Nothing changes about the amounts, statuses or permissions that are
> sent.

---

## Finance Dashboard

<!-- video: 17-treasurer-01-your-job.mp4 -->
<!-- /video -->

Open **Finance**, or **Overview** in Finance Administration, to view the
department-wide financial dashboard.

The dashboard provides a high-level summary of your department's financial health:

- **Budget Health** -- **Total Budgeted**, and **Spent**, **Encumbered** and **Remaining** each as an amount and a percent of Total Budgeted, across all budgets in the active fiscal year
- **Pending Approvals** -- How many requests across the department are waiting on an approval step. For an approver, the card opens the [Approvals](#approving-and-denying-requests) screen
- **Pending Purchase Requests**, **Pending Expense Reports**, **Pending Check Requests** and **Pending Reimbursement Requests** -- how many of each are waiting for approval
- **Dues Collection** -- the percentage of expected dues collected

_(2026-12-22)_ A finance manager finds the totals in the headline figures above
the area tabs; other viewers see them as cards on the dashboard, where an
approver's **Pending Approvals** card opens the
[Approvals](#approving-and-denying-requests) screen. Under **Requests**, the
dashboard links to the four request lists. Every other finance page opens from
the area tabs, which replaced the dashboard's **Quick Links**.

![The Finance dashboard inside Finance Administration: the headline figures and area cards, Budget Health bars, the requests pending by type, and links to the four request lists](./images/11-01-finance-dashboard.png)

> **Hint:** The dashboard automatically scopes to the active fiscal year. If no fiscal year is active, the budget health section displays zeroes. Set up your fiscal year first (see [Fiscal Years](#fiscal-years)).

---

## Fiscal Years

<!-- video: 17-treasurer-02-fiscal-year.mp4 -->
<!-- /video -->

**Required Permission:** finance manager

Open **Finance Administration > Settings** to manage fiscal years.

A fiscal year defines the accounting period for your department. All budgets, purchase requests, expense reports, and check requests are tied to a fiscal year. Most fire departments use either a calendar year (January--December) or a government fiscal year (July--June or October--September).

### Fiscal Year Statuses

<!-- video: 8ks-year-statuses-vertical.mp4 -->
<!-- /video -->

| Status      | Meaning                                                                                                                                                                          |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Draft**   | Being set up. Lines are added and edited; from Board review on, an amount changes only by a confirmed amendment. Members can already file requests for it, such as a new course. |
| **Active**  | The fiscal year is open for business. Requests can be submitted, budgets track spending, and approval workflows run. Only one fiscal year can be active at a time.               |
| **Closing** | The year is in its year-end close. Late requests can still be filed and submitted; everything submitted must be decided, and paid or cancelled, before the year is locked.       |
| **Closed**  | The year is locked. Nothing can be filed, paid or changed in it, apart from a budget line's notes, station and owner; the request forms no longer offer it.                      |

_(2026-12-22)_ The request forms list a draft year by its name alone, the
active year with **(Active)** on the purchase request and expense report
forms, and a closing year with **(Closing)**. A draft request still in a year
when it is locked can no longer be submitted or edited. _(2026-12-26)_ It can
still be cancelled, by the member who raised it or by the finance office, since
a draft moved no money.

### Creating a Fiscal Year

<!-- video: 8ir-create-fiscal-year-vertical.mp4 -->
<!-- /video -->

1. Open **Finance Administration > Settings**.
2. Select **New Fiscal Year**.
3. Enter a **name** (for example, "FY 2026-2027").
4. Set the **Start Date** and **End Date**.
5. Select **Create**.

The new fiscal year is created in **Draft** status and listed first. It
starts in the **Taking requests** stage with no request deadline, so its row
reads **Requests open** and line owners can make budget requests for it at
once (see [Planning Next Year](#planning-next-year-treasurer)). Nothing checks
that it does not overlap another year's dates.

_(2026-11-16)_ A missing name or date is named under its box before anything
is sent, and so is an **End Date** before the **Start Date** ("The end date
cannot be before the start date."). That order used to be accepted and stored
as typed. _(2026-11-27)_ The server now refuses it too, on create and on edit:
"A fiscal year's end date cannot be before its start date."

_(2026-12-22)_ Two fiscal years cannot share a day, or its payments would
count in both years' reports. Creating or editing a year whose dates overlap
another's is refused with the other year's name and dates. A year may start the
day after another ends.

![Fiscal year settings listing fiscal years with status badges](./images/11-02-fiscal-year-settings.png)

### Adopting and Starting a Fiscal Year

<!-- video: 8jb-adopt-fiscal-year-vertical.mp4 -->
<!-- /video -->

Adopting the budget and starting the year are separate steps. The board usually adopts next year's budget before the year begins; the year becomes spendable when you start it.

**Record the board's adoption:**

1. Move the draft year to **Board review** (see [Planning Next Year](#planning-next-year-treasurer), step 4).
2. Once the board has voted, select **Record adoption** on the year's row.
3. Enter the date the board adopted it (not in the future) and the motion or minutes reference, and optionally notes such as the vote count.
4. Select **Record adoption**.

The year stays a **Draft**; its stage badge reads **Adopted** and its row
shows _"Adopted by the board {date} · {reference}"_. The adoption cannot be
edited and the stage can no longer be moved back. As since board review, a
line's amount changes only through an amendment another officer confirms.

**Start the year** on or after its start date:

1. Begin the current year's year-end close first (below): only one year can be active, and starting a new one never closes the old one for you.
2. Select **Start the year** on the adopted draft and confirm with **Start the year**.

The year reads **Active** and becomes the current period for all financial
operations, and each line owner is emailed the lines their position owns with
the adopted amounts (unless they have turned off the _Next year's budget
requests_ email kind). Starting is refused before the year's start date
(_"{year} starts on {date}; it can be started on or after that day."_), while
another year is still active (_"{year} is still the active fiscal year. Begin
its year-end close first."_), if the board's adoption has not been recorded,
or while a line is too small for the reimbursement requests approved against
it while the year was planned. _(2026-12-22)_

### Closing and Locking a Fiscal Year

<!-- video: 8hr-close-fiscal-year-vertical.mp4 -->
<!-- /video -->

<!-- video: 17-treasurer-13-close.mp4 -->
<!-- /video -->

When the year ends, the Treasurer closes it in two steps. Once the end date has passed, a banner on **Finance Administration > Settings** reminds you, and every finance manager is emailed once, _"{year} has ended: begin its year-end close"_. Likewise, when an adopted year reaches its start date you are emailed _"{year} can be started"_. Neither step happens on its own; the emails come under the _Finance duties_ email kind.

**1. Begin year-end close.** Select **Begin year-end close** on the active year and confirm with **Begin close**. The year's badge reads **Closing**. From now on:

- Members can still raise, edit and submit purchase requests, expense reports, check requests and reimbursement requests against it, for the last purchases that arrive while the books close. A request draws on the budget only once it is approved, and every submitted request must be decided, and paid or cancelled, before the year can be locked. On the request forms the year is listed as _"FY 2026 (Closing)"_, so members can tell it from the new year. The year's row reads _"Year-end close began {date}. Late requests are still taken; everything must be decided and paid or cancelled before it is locked."_
- What was already submitted can still be approved, and what was approved can still be paid, issued, voided or cancelled.
- Budget amendments are still allowed.

If you began the close by mistake, **Reopen** makes it the active year again (as long as no other year has been started).

**2. Lock it.** Once everything is settled, select **Lock**. The dialog lists anything still open: submitted requests awaiting a decision (reimbursement requests included), approved purchases, reports or reimbursement requests not yet paid, approved checks not yet issued, budget amendments still awaiting a second officer's confirmation, each linked so you can finish it. The lock stays disabled until the list is empty. Below it, the year's **cash advances still outstanding** are listed apart, with what each member still owes and whether it is overdue. They do **not** stop the lock: a member can still account for an advance, or hand back the cash, after the year is locked. Use the list to see what may have to go on a member's W-2. Then enter your **reconciliation notes** (for example, _"Reconciled to the June 30 bank statement; reviewed by the audit committee"_) and select **Lock the year**.

> **Hint:** _(2026-12-22)_ An **approved** reimbursement request stops the lock until its last stage is paid, because nothing in a locked year can be paid or cancelled. The dialog shows what is left to pay on it. One already paid in full, waiting only for the member's completion to be verified, does not stop the lock. Open the request and pay its remaining stages, or cancel it if the member no longer needs it. A request with a stage already paid cannot be cancelled, so pay the rest, or let it lapse if it has a completion deadline. Before, an approved request did not stop the lock.

A locked year's badge reads **Closed**, and its row shows _"Locked {date} · {notes}"_ with who locked it kept on record. A locked year cannot be reopened, nothing in it can be paid or changed, and its budget amounts are final. A line's notes, station and owner can still be edited. A draft year cannot be locked.

> **Hint:** Create and set up your new fiscal year (including budgets) in Draft status before the current one ends, and have the board adopt it. When the new year begins, begin the old year's close, then start the new one; the two can overlap, so last year's bills can still be paid while this year's spending starts.

### Planning Next Year (Treasurer)

<!-- video: 8kd-plan-next-year-vertical.mp4 -->
<!-- /video -->

<!-- video: 17-treasurer-03-plan-next-year.mp4 -->
<!-- /video -->

Next year's budget is built in a **Draft** fiscal year. As a finance manager, open **Finance Administration > Settings**; under a draft year you will find two controls while it is **Taking requests** (they are hidden once it moves on to review).

**1. Start from last year.** Rather than adding every line by hand:

1. Under the draft year, pick the year to copy from in **Start from last year** (it defaults to the active year).
2. Select **Copy lines**, then **Copy lines** again in the confirmation.
3. The message tells you how many lines were copied and how many the draft already had (for example _"12 lines copied, 2 already there"_).

Each copy keeps the line's category, station, notes and its own owner position, and starts at the line's **current** budget (amendments included), with nothing spent. Treat that amount as a starting point and edit it. A category and station the draft already has is left alone, so running it again copies nothing new. **Lines on a category you have retired are not copied** _(2026-10-14)_; the message counts them (_"…, 1 in retired categories left out"_). A line on a sub-category is left out too when a category above it is retired, because retiring a category retires the sub-categories beneath it _(corrected 2026-12-22)_. Lines whose owner comes from their category keep getting it from the category.

**2. Set the request deadline.** Budget-line owners propose next year's amounts for their lines until this date:

1. Under the draft year, choose a date in **Request deadline**.
2. Select **Save deadline**. To remove it, select **Clear deadline**.

The year's row then reads _"Requests close {date}"_ with a **Requests open** or **Requests closed** badge. Requests stay open through the **end of that day in your department's time zone**. After it, owners can no longer make, change, submit or withdraw a request (they see _"The request deadline for {year} has passed."_); you can still enter or change them on their behalf. A deadline can only be set while the year is a draft.

**3. Decide the requests.** Each request is approved as asked, adjusted to a different amount (a note saying why is required), or declined (a note is required). Approving or adjusting writes the amount into the draft year's line, or, for a proposed new line, creates it. You can change a decision while the year is taking requests; once it moves on, and after it is adopted and started, decisions are final and the budget changes through amendments. See [Reviewing Budget Requests](#reviewing-budget-requests-treasurer) below.

**4. Move it through review to the board.** A draft year shows its stage on its row: **Taking requests**, **Leadership review** or **Board review**. Move it one stage at a time with the buttons beside it; each move asks you to confirm, and each can be undone until the board adopts it: **Back to requests** from leadership review, and **Start leadership review** (with a back arrow) from board review.

- **Start leadership review** closes the year to line owners whatever the deadline says, and to your own decisions. Senior leadership (the budget reviewers, typically the President and the Chief) opens **Finance Administration > Budgets > Budget Requests** and uses **Change amount** on any request you approved or adjusted to set a different amount with a note. Their amount becomes the line's budget; your decision stays on record beside it. A leader cannot change a request for a line their own position owns, or one they submitted.
- **Send to the board** freezes everything while the board considers the budget.
- **Record adoption** (in board review) records the board's vote, and **Start the year** makes it active; see [Adopting and Starting a Fiscal Year](#adopting-and-starting-a-fiscal-year).

Moving back to **Taking requests** reopens the year to owners until the deadline. Deciding a request again then replaces any leadership change to it.

> **Hint:** A sensible order is: create the draft year, **Start from last year**, adjust the lines you already know, set the deadline, let owners request, decide, start leadership review, send it to the board, then record the board's adoption when it votes and start the year when it begins.

### Requesting Next Year's Budget (Line Owners)

<!-- video: 8iz-next-year-request-vertical.mp4 -->
<!-- /video -->

If your position owns a budget line (see [Budget Owners](#budget-owners)), you propose what it needs next year. When the Treasurer sets a request deadline you get an email, _"Budget requests for {year} are open until {date}"_, and reminders before the deadline while a line still has no submitted request: 7 days and 1 day before, unless the finance office has set other days under **Budget request reminders** on **Finance Administration > Settings**, where it can also have each reminder appear in your notification bell.

1. Open **Finance > Next year's budget**. The entry appears once your position owns a line in next year's draft budget, or you have made a request.
2. The banner says _"Requests close {date}"_ (or _"No deadline set"_). After the deadline it reads _"Requests are closed"_ and everything on the page is read-only.
3. Each of your lines shows this year's **Budgeted** and **Spent** for comparison. Select **Request an amount**, enter the **Amount requested** and a **Justification**, and select **Save draft**. A draft can be saved with either left blank and finished later _(2026-11-11)_; its card then shows **Requested** as _Not entered yet_.
4. Check the draft, then select **Submit**. Submitting needs both the amount and the justification: if either is blank, the draft opens instead with the missing field flagged (_"Enter the amount you are requesting before you submit."_ or _"Say what the money is for before you submit."_), and nothing is sent. The Treasurer is emailed. Editing a submitted request cannot clear either field. Until the deadline you can still **Edit** a submitted request, or **Withdraw** it back to a draft (you are asked to confirm). A draft can be deleted with **Delete draft**.
5. When the Treasurer decides, you are emailed and the card shows **Approved**, **Adjusted** (with the approved amount and the Treasurer's note) or **Declined** (with the note). A decided request can no longer be changed; after a decline you may **Request again** while requests are open.

_(2026-12-01)_ If more than one draft year is open and you switch **Fiscal year** while the page is still loading, it now shows the year you picked last. Before, a slower answer for the year you left could fill the page, and **Request an amount** then drafted into that year. If you made a request around then, check it is in the year you meant.

**Proposing a new line.** If a line your position needs does not exist yet, select **Propose a new line**, choose the **Category**, optionally a **Station**, and **For your position** (only positions you hold are listed), then the amount and justification. Submit it the same way. If it is approved, the line is created and your position owns it.

> **Hint:** Your current lines and their spending are on **My Budgets**; next year's requests are on **Next year's budget**. You can turn the reminder emails off under your email preferences (_Next year's budget requests_), unless your department has made them required.

### Reviewing Budget Requests (Treasurer)

<!-- video: 04-chief-19-second-person.mp4 -->
<!-- /video -->

As a finance manager, open **Finance Administration > Budgets > Budget Requests** (or **Review requests** on the draft year's row in **Finance Administration > Settings**). You are emailed each time an owner submits a request (_"Budget request to review: {line} ({amount})"_).

1. Pick the draft **Fiscal year** if there is more than one. The page shows the deadline and whether owners can still change requests.
2. The **Status** filter starts on **Submitted** (the requests waiting for you), and each option shows its count. Choose **All** to see everything.
3. Each row shows the line, the owner position, who submitted it and when, this year's budgeted and spent, the amount requested, the amount approved and the status. A draft with no amount yet reads _Not entered yet_. The **Total** row adds up the requested, this-year-budgeted and approved amounts of the rows shown, counting only amounts that have been entered.
4. Select **Review** on a row to read the justification, then choose:
   - **Approve as requested**: the requested amount becomes the line's budget.
   - **Approve a different amount**: enter the **Amount approved** and a note saying why (required).
   - **Decline**: a note saying why is required. The line's amount is not changed.
5. Select **Record decision**. You cannot decide a request you submitted or one for a line your own position owns (a refusal with a message); a department with one finance manager grants **finance.manage** to a second member. The owner and the submitter are emailed, and the list refreshes. To change a decision while the year is still a draft, filter to its status and select **Change**.

If the decision is refused (for example, an amount below what the line has already spent or committed), the reason is shown and nothing is saved. _(2026-12-01)_ A request its owner withdrew or edited while you were deciding is refused with _"Only a submitted request can be decided."_ Before, it could be approved anyway from what the page last showed, and its amount written into the line. Refresh and decide what the owner left.

_(2026-12-01)_ Switching **Fiscal year** while the list is loading now shows the year picked last. Before, the table, the counts and the totals could be the previous year's under the new year's name, and **Review** opened that year's request.

_(2026-12-22)_ In leadership review, the **Total** row's **Approved** figure uses leadership's amount where one is set, and the Treasurer's otherwise, so it matches the draft lines.

### Edge Cases

| Scenario                                               | Behavior                                                                                              |
| ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------- |
| Starting a fiscal year when another is already active  | Not permitted -- begin the active year's year-end close first; starting a year never closes another   |
| Submitting a request with no active fiscal year        | The request form will not allow submission -- the fiscal year dropdown will be empty                  |
| Editing a locked fiscal year                           | Not permitted -- the system rejects modifications with "Fiscal year is locked and cannot be modified" |
| Setting a request deadline on an active or closed year | Not permitted -- "The request deadline can only be set while the fiscal year is a draft."             |
| Copying lines into an active year                      | Not permitted -- **Start from last year** only copies into a draft year that is not locked            |
| Deleting a fiscal year                                 | Not possible -- there is no delete for a fiscal year, with or without requests                        |

---

## Budget Categories

<!-- video: 17-treasurer-02-fiscal-year.mp4 -->
<!-- /video -->

**Required Permission:** finance manager

Open **Finance Administration > Settings** to manage budget categories.

Budget categories organize your department's spending into logical groups. Categories support a parent-child hierarchy for detailed tracking (e.g., "Operations" as a parent with "Fuel", "Maintenance", and "Supplies" as children).

### Creating a Category

<!-- video: 8ih-budget-category-vertical.mp4 -->
<!-- /video -->

1. On the **Finance Administration > Settings** page, find the **Budget Categories** section.
2. Select **New Category**.
3. Enter a **Name** (for example, "Training").
4. Optionally enter a **Description**.
5. Optionally choose a **Parent category** to nest this category under. **None
   (a top-level category)** keeps it at the top.
6. Optionally choose an **Owner position**. Budget lines in this category that
   have no owner of their own belong to it (see [Budget Owners](#budget-owners)).
   Choosing a parent while no owner is picked fills in the parent's owner;
   change it if the new category answers to someone else.
7. Optionally choose its **Expense classification** (see
   [Classifying Expenses](#classifying-expenses)). **Not set (use the parent
   category's)** leaves it to the parent.
8. Optionally enter a **QuickBooks account** to set up the export (see
   [QuickBooks Export](#quickbooks-export)).
9. Set **Who can charge these lines** (see below).
10. Select **Create**. The message _"Category created"_ appears, and the
    category is listed under its parent with its owner.

To change a category later, select the pencil beside it.

![Budget categories as a tree: Officer brass and Station boots nested under Personal Protective Equipment, each line with its owner and who can charge it; Public Education is marked Inactive and its sub-category Smoke alarm giveaway Inactive through Public Education](./images/11-03-budget-categories.png)

### Category Hierarchy

A category can sit under a parent, and a subcategory can have subcategories of its own. A parent groups its children. For example:

```
Operations (parent)
  ├── Fuel
  ├── Vehicle Maintenance
  └── Station Supplies
Training (parent)
  ├── Course Fees
  ├── Travel
  └── Materials
```

The settings list shows categories as a tree. A choice of parent that would
make a category its own ancestor is refused. The **Budgets** page groups
sub-lines under their top-level category, with a subtotal.

> **Hint:** Keep your categories in line with your chart of accounts in
> QuickBooks or your accounting system. The export is then simpler to set up,
> and your reports match across both.

### Who Can Charge a Category's Lines

<!-- video: 8jk-restrict-category-lines-vertical.mp4 -->
<!-- /video -->

A category can say who may pick its budget lines on a purchase request, check request or expense report. A Quartermaster category might hold an open **Boot reimbursement** line that everyone can use and an **Officer brass** line kept for the Quartermaster and the positions they choose.

In the category's settings (the pencil beside it under **Finance Administration > Settings > Budget Categories** opens **Edit Budget Category**), **Who can charge these lines** has three choices:

| Choice                                            | What it means                                                                                                                            |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Same as the parent category                       | The parent's rule, positions included. On a top-level category this choice reads **Anyone who submits requests (default)**.              |
| **Anyone who submits requests**                   | Every member who can raise a request may pick the line.                                                                                  |
| **Only the owner and the positions chosen below** | The line's owner, the owner of its category (or of any category above it) and the positions ticked under **Also allow these positions**. |

Nobody else sees a restricted line in the request form's picker, and a request that names it anyway is refused. Lines in the picker are labelled with their category path (for example **Quartermaster › Officer brass**).

- **Finance managers** (the Treasurer) are not held to the rule and can charge any line.
- **A request already on a line stays editable** after the line is restricted; the rule applies to choosing the line.
- **A budget owner needs no Treasurer for this.** On **Finance > My Budgets**, **Who can charge your lines** lists the categories you own (or that sit under one you own). The pencil beside one opens **Who can charge** _category_ with the same choices. The Treasurer sets any category from **Finance Administration > Settings**.

![The category settings dialog for Officer brass with Who can charge these lines set to Only the owner and the positions chosen below, and the positions ticked under Also allow these positions](./images/11-24-category-charge-access.png)

![My Budgets with the Who can charge your lines card: each category the budget owner holds with a one-line summary of its rule and a pencil button to change it](./images/11-25-my-budgets-charge-access.png)

![The Who can charge dialog for a category opened from My Budgets, with the same choices and the positions list as the Treasurer's category settings](./images/11-26-my-budgets-charge-dialog.png)

### Retiring a Category

<!-- video: 8ho-retire-a-category-vertical.mp4 -->
<!-- /video -->

To retire a category, delete it. A category that budget lines, budget requests,
approval chains, sub-categories, reimbursement types or the medical screening
cost forecast use is **deactivated** instead of deleted: its budget lines in every
fiscal year are kept, and a category-specific approval chain stays specific
rather than becoming a catch-all. The confirmation explains both outcomes, the
toast says which happened, and the list marks a deactivated category
**Inactive**. A deactivated category is hidden from new-record pickers but still
resolves on existing rows: a draft already on one of its lines shows that line in
its **Budget** picker marked **(inactive category)**, and a new request is not
offered it. Its budget lines also **take no new charges**: a new
purchase request, check request or expense line on one is refused, and so is
moving a request onto one or submitting a draft that is on one. Requests already
submitted or approved finish normally, and their spending still shows in
reports. Deactivating a parent closes everything beneath it the same way: its
sub-categories are listed as **Inactive through** the parent, their lines take
no new charges, no new budget line or proposal can name them, and **Start from
last year** leaves their lines behind. Reactivating the parent reopens them. A
category nothing uses is deleted outright.

![The Delete category confirmation for Fuel: if budget lines, budget requests or approval chains use it, it is deactivated instead of deleted, they keep it and new budget lines cannot choose it; otherwise it is deleted, which cannot be undone](./images/11-27-category-delete-confirm.png)

![Editing the draft purchase request Smoke alarms for the spring giveaway: its Budget picker still shows the line it was saved on, Smoke alarm giveaway, marked (inactive category) because its parent Public Education was deactivated](./images/11-28-budget-picker-inactive.png)

### Edge Cases

| Scenario                                  | Behavior                                                                                                                                      |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Deleting a category with existing budgets | The category is deactivated, not deleted. Its budgets, requests and approval chains are kept; it no longer appears when you add a budget line |
| Category with no QuickBooks account       | The category can still be used for budgets; its export accounts can be set on **QuickBooks Export**                                           |
| A category as its own parent or ancestor  | Refused. Deleting a parent that has sub-categories deactivates it instead                                                                     |

---

## Creating and Managing Budgets

**Required Permission:** finance manager

Open **Finance Administration > Budgets** to view and manage department budgets.

A budget is a line item that allocates a specific dollar amount to a category within a fiscal year. Each budget tracks four key financial figures:

| Field                 | Description                                                                                         |
| --------------------- | --------------------------------------------------------------------------------------------------- |
| **Amount Budgeted**   | The total amount allocated to this budget line item                                                 |
| **Amount Spent**      | The total that has been paid out (from requests marked as Paid or checks marked as Issued)          |
| **Amount Encumbered** | Reserved by approved, unpaid purchase and reimbursement requests, expense lines and grant shares    |
| **Amount Remaining**  | Amount Budgeted less Amount Spent and Amount Encumbered -- what is still available for new requests |

**A budget's cap is hard.** Approving a purchase request (which encumbers its
estimate), marking a request or an expense-report line paid, or issuing a check
is refused with _Insufficient available budget_ when it would take Amount Spent
plus Amount Encumbered past Amount Budgeted. There is no override, finance
administrators included. Lowering Amount Budgeted below what is already spent
and encumbered is refused the same way. Two approvers acting at the same moment
cannot both squeeze under the cap: whichever acts second is refused.

Amounts are kept to the cent, with no rounding drift.

### Creating a Budget

<!-- video: 8ig-create-budget-vertical.mp4 -->
<!-- /video -->

1. Open **Finance Administration > Budgets**.
2. Select **Add budget line** (shown only to finance managers).
3. Select the **fiscal year**. It starts on the year the list is showing. Only
   Draft and Active years are offered; a closed year (a closing one included)
   is refused with _This fiscal year is closed_.
4. Select a **category**. Only active categories are offered.
5. Optionally select a **station** to scope the line to one facility. Leave it
   on **Department-wide** for a line that belongs to no station. The station's
   name is what members see when they pick the line on a request.
6. Enter the **amount budgeted** (zero or greater). Once the year's budget has
   gone to the board (board review, adopted or active), a new line must start
   at **zero**; add it, then record an amendment for its amount. A draft year
   still taking requests or in leadership review takes any amount.
7. Optionally select an **owner position**; see
   [Budget Owners](#budget-owners). Left empty, the form says which owner the
   line takes from its category ("Uses the category's owner: Training
   Officer"), or "No owner" when the category has none.
8. Optionally add **notes**.
9. Select **Add budget line**. The toast reads _Budget line added_, and the
   list reloads with the new line, switching to its fiscal year if it was
   showing another. Nothing is spent or encumbered yet, so **Remaining** is the
   whole amount.

There is no limit of one line per category: a second line on the same category
and year is accepted, for example one per station.

### Editing a Budget

<!-- video: 8jg-edit-budget-line-vertical.mp4 -->
<!-- /video -->

Open the line and select **Edit** (finance managers only). The amount, station,
owner position and notes can be changed; the fiscal year and category are fixed
once the line exists. Setting the station back to **Department-wide** or the
owner back to the category's clears the value. Lowering the amount below what
is already spent and encumbered (the line's **Spent** plus **Committed**) is
refused with the notice _Insufficient available budget_; nothing is saved, and
the dialog stays open with the amount as typed.

The amount can be edited directly only while next year's budget is still
**taking requests** or in **leadership review**. Once the budget goes before
the board, and in an active or closing year, the amount is shown read-only with
the hint _This budget has gone before the board. Change the amount with an
amendment, which another officer confirms._; use **Add amendment** instead.
In a **locked** fiscal year the hint reads _This fiscal year is locked._ The
station, owner position and notes still save in every case.

When leadership has approved **extra money** for a line, record an amendment
instead of editing the amount (below); the amendment keeps the record of who
approved it and why.

### Budget Amendments

<!-- video: 8hp-budget-amendment-vertical.mp4 -->
<!-- /video -->

<!-- video: 17-treasurer-08-amendments.mp4 -->
<!-- /video -->

An amendment records extra money approved for a budget line (by a board vote,
the Chief, the membership) and, once a **second officer confirms it**, raises
the line's budget by that amount. Only a finance manager can enter one.

1. Open the budget line from **Finance Administration > Budgets**.
2. Select **Add amendment**.
3. Fill in:
   - **Amount added**: the extra money, more than zero.
   - **Reason**: what it is for.
   - **Approved by**: who approved it, for example _Board vote 10/7_.
   - **Approval date**: the day it was approved (defaults to today; it
     cannot be in the future).
4. Select **Record amendment**.

The amendment is saved as **Pending confirmation** and the line's budget does
not change yet; the page says how many amendments are awaiting confirmation and
that the figures do not include them. See
[Confirming an Amendment](#confirming-an-amendment) below. Once a line has
confirmed amendments its page shows the **Original budget**, the **Current budget** and **Amendments:
+$X (n)**, and the **Amendments** section lists each one with its approval
date, amount, who approved it, the reason, and who entered it and when. The
Budgets list marks the line _(amended)_.

- Amendments can be added in **draft**, **active** and **closing** fiscal years,
  but not in a **locked** one; the button is hidden there. Pending amendments
  hold a closing year open: the year cannot be locked until each one is
  confirmed or rejected.
- An amendment cannot be edited or removed afterwards; it is the record of what
  was approved. If one was entered by mistake, **reverse** it (below).
- A purchase or check request that was refused for lack of funds is **not**
  re-run when the budget goes up, and nobody is emailed. The member submits it
  again.

### Confirming an Amendment

<!-- video: 8jc-confirm-amendment-vertical.mp4 -->
<!-- /video -->

An amendment (or a reversal, below) moves money only once a second officer
confirms it. A budget reviewer (whoever reviews the budget for leadership,
the President, for example) or a finance manager may confirm, **except whoever
entered it**.

1. Open the budget line. Amendments awaiting confirmation are marked
   **Pending confirmation**.
2. Check the amount and approval against the minutes or the approval itself.
3. Select **Confirm**, read the note (_This raises the line's budget by $X…_),
   and select **Confirm amendment**. The budget changes at once and the
   amendment shows **Confirmed {date} by {name}**.
4. If it does not match what was approved, select **Reject** instead and give
   the reason. It stays on the list, struck through, with **Rejected {date} by
   {name}: {reason}**, and the budget does not change.

Whoever entered an amendment does not get **Confirm** on it, but gets
**Withdraw**, the same as Reject, for taking back one's own mistake. When an
amendment is entered, everyone else who may confirm it is emailed (_"Budget
amendment to confirm: {line} (+$X)"_, under the optional _Finance duties_ email
kind), and **Finance Administration > Budgets > Amendments** lists every amendment waiting,
across all lines, with **Confirm** and **Reject** on each (only **Withdraw**
on your own). Each row names its line, fiscal year, amount, approval and
reason, so a budget reviewer who cannot open the line itself (without
**finance.view**) confirms from there. It is also on the line itself and in
the year's open items at year-end.

### Correcting a Mistaken Amendment

<!-- video: 8hu-reverse-amendment-vertical.mp4 -->
<!-- /video -->

If a **confirmed** amendment was wrong ($2,500 typed for $250, or the wrong
line), reverse it (one still pending is rejected or withdrawn instead).
A reversal takes back the whole amendment or only the part entered by mistake,
so $2,500 typed for $250 is corrected by one reversal of $2,250; a whole
amendment on the wrong line is reversed in full and the correct one recorded
on the right line. A reversal is a new entry with its own reason and approval;
the original stays on the list. Only a finance manager can do this.

1. Open the budget line from **Finance Administration > Budgets**.
2. In the **Amendments** section, select **Reverse** on the amendment.
3. Fill in:
   - **Amount to reverse**: filled in with the whole amendment; lower it to
     take back only the part entered by mistake. The note above it follows
     the amount: _Once a second officer confirms it, this lowers the current
     budget by $X. The original amendment stays on record._, or for part of
     it _… lowers the current budget by $X. $Y of the amendment stays, and
     the original amendment stays on record._
   - **Reason**: what went wrong, for example _Entered $2,500 instead of
     $250_.
   - **Approved by**: who approved the correction.
   - **Approval date**: defaults to today; it cannot be in the future.
4. Select **Record reversal**.

The reversal is saved **pending**, like any amendment, and is confirmed or
rejected the same way (see above), by someone other than whoever entered it.
Until then the original reads **Reversal entered {date} by {name}, awaiting
confirmation** (**Reversal of $X entered …** for part of it) and the budget is
unchanged. Once confirmed, the current budget drops by the amount reversed;
the **Original budget** does not change. The list then shows the reversal as
**−$X · Reverses the {date} amendment of +$Y**. A wholly reversed amendment is
struck through with **Reversed {date} by {name}**; a partly reversed one is
not, since the rest of it still counts, and reads **Reduced by $X on {date} by
{name}**. The date and name are when the reversal was entered and by whom. If
the reversal is rejected instead, the original can be reversed again.

- A reversal takes back more than zero and no more than the amendment
  (_A reversal can take back at most $X._). Since an amendment is reversed
  only once, take back the whole mistake in that one reversal.
- Only a confirmed amendment can be reversed.
- An amendment can be reversed only once, and a reversal cannot itself be
  reversed. If the money turns out to be needed after all, record a new
  amendment.
- Not available in a **locked** fiscal year (the button is hidden there); fine
  in draft, active and closing years.
- Refused with _Insufficient available budget_ if the lower budget would no
  longer cover what the line has already spent and committed; checked when it
  is entered and again when it is confirmed.
- Line owners see reversals on their line's page but cannot make one.

### Budget Owners

<!-- video: 8jx-budget-owners-vertical.mp4 -->
<!-- /video -->

A budget line is owned by a **position**, not a person, so ownership follows
whoever holds the position; an election or a resignation needs no
reassignment.

- A **category** may name an owner position (set it in **Finance Administration > Settings**
  when creating or editing the category).
- A **line** may name its own owner position, which overrides the category's.
- A line with no owner of its own **inherits** its category's. The Budgets list
  shows this as "Training Officer (from category)".
- A line with neither has no owner. The Budgets list and the line's page show
  a dash (—) as its owner; the line's **Owner position** hint reads "No owner".

Ownership covers a line in every fiscal year, past ones included. Only a
finance manager sets amounts, owners and stations; owning a line never lets a
member change its amount.

### My Budgets (for budget-line owners)

<!-- video: 8hz-my-budgets-vertical.mp4 -->
<!-- /video -->

If your position owns a budget line (say you are the Training Officer and
the Treasurer made that position the owner of the Training category), open
**Finance > My Budgets**. The menu shows the entry only once you own at least
one line; you do not need to be a finance viewer.

- Your lines are grouped by fiscal year: the current year first, then next
  year's draft, then closed years. You keep seeing a line in past years.
- Each line shows its category and station, the owner position ("(from
  category)" when the line inherits it), the current budget (and the original
  once amended), **Spent**, **Committed**, **Remaining** and a bar.
  **Committed** is money approved for purchases that have not been paid yet,
  the "encumbered" amount.
- Tap a line to open its detail page: the figures, its amendments and its
  **Transaction History**. You can read everything there but change nothing;
  the amount, owner, station and amendments stay with the Treasurer.
- No lines? A line appears once the Treasurer makes your position its owner,
  on the line or on its category.

Only lines you own open for you; a link to any other line answers "Budget not
found".

If your position owns a **category**, a **Who can charge your lines** card sits
above your lines, under the page's description. It lets you open a line to
everyone who submits requests or keep it for you and the positions you choose;
see
[Who Can Charge a Category's Lines](#who-can-charge-a-categorys-lines).
It does not appear if you own no category.

### Viewing Budget Details

<!-- video: 8ki-budget-detail-vertical.mp4 -->
<!-- /video -->

Select any budget in the list (or, as an owner, on **My Budgets**) to open its detail page. It shows:

- Budget amount and category
- Visual breakdown of spent, committed (encumbered), and remaining amounts (progress bar)
- **Transaction History**: newest first, 25 to a page: purchase requests
  once approved (**Committed** at the estimate while approved, ordered or
  received; **Spent** at the amount paid once paid), issued checks
  (**Spent**; a voided check stays listed as "Reversed", its amount struck
  through, and counts in neither figure), expense-report items charged to
  this line (**Committed** once the report is approved, **Spent** once it is
  paid), and approved reimbursement requests still holding money
  (**Committed**). Each row shows its date, number, vendor or payee,
  requester, status and amount. The Spent rows add up to the Spent figure
  above, and the Committed rows to the Committed figure. Drafts and
  submitted, denied or cancelled requests are not listed
- Budget utilization percentage

> **The bar reads 0% until something is approved**, because spending and
> commitments count only from approval.
>
> **A department whose only approver is the Treasurer** cannot clear a request
> the Treasurer raised. Give a second officer approval rights, and give chains
> that must handle the Treasurer's own requests a second approver step.

### Budget Summary

<!-- video: 8kr-budget-totals-vertical.mp4 -->
<!-- /video -->

The **Budgets** page opens on the active fiscal year and sums the lines it
shows into four cards:

- **Total Budgeted** -- the lines' budgeted amounts
- **Total Spent** -- what has been paid from them
- **Encumbered** -- what is approved but not yet paid
- **Remaining** -- Total Budgeted less Total Spent and Encumbered

Choosing a **Station** narrows the cards, the lines and the **Total** row at
the foot to that station's lines. Each line's bar shows its **% used**: spent
plus encumbered as a share of its budget. It reads 0% when nothing is
budgeted, _Near limit_ past 90% and _Over budget_ past 100%.

The summary the API reports for a whole fiscal year
(`GET /finance/budgets/summary`, which the dashboard's Budget Health reads)
has the same four totals and a **Percent Used**: Total Spent plus Total
Encumbered, as a percentage of Total Budgeted, to two decimal places. It reads
0% when nothing is budgeted.

> **Hint:** Watch the **Remaining** column. A member can still submit a request
> against a line that is nearly empty, but approving it is refused with
> _Insufficient available budget_ if it would take the line past its amount.
> Add money with an amendment, or ask the member to charge another line.

### Edge Cases

| Scenario                                          | Behavior                                                                                                                                                                                                                 |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Changing or amending an amount in a locked year   | Not permitted -- refused with "This fiscal year is locked. Budget amounts can no longer be changed or amended." Notes, station and owner still save                                                                      |
| Creating a budget in a closed fiscal year         | Not permitted -- fiscal year must be in Draft or Active status                                                                                                                                                           |
| Two budgets for the same category and fiscal year | Permitted -- useful when different stations have separate budgets for the same category. Requests are linked to a specific budget, not just a category                                                                   |
| Budget remaining would go negative                | Not permitted -- the approval, payment or check that would push spent plus encumbered past the amount budgeted is refused with _Insufficient available budget_. Releasing a commitment never takes Encumbered below zero |
| Deleting a budget line                            | Not possible -- a line has no delete. Lower its amount with an amendment                                                                                                                                                 |
| Budget summary with no budgets                    | Returns all zeroes and 0% utilization                                                                                                                                                                                    |

---

## Approval Chains

<!-- video: 17-treasurer-04-approval-chains.mp4 -->
<!-- /video -->

**Required Permission:** approvals administrator

Open **Finance Administration > Settings > Approval Chains** to configure approval workflows.

Approval chains define the sequence of approvals and notifications that purchase requests, expense reports, check requests and reimbursement requests must pass through. Each chain is a series of ordered steps that are executed sequentially when a request is submitted.

### How Approval Chains Work

When a member submits a request (purchase request, expense report, check request or reimbursement request), the system:

1. **Matches a chain** -- Finds the most specific approval chain for the request based on entity type, dollar amount, and budget category (see [Chain Resolution](#chain-resolution-specificity) below).
2. **Creates step records** -- Creates a pending record for each step in the matched chain. Steps below the auto-approve threshold are immediately marked as Auto-Approved.
3. **Processes steps in order** -- Each step must complete before the next one activates. Notification steps are marked **Sent** as soon as they are reached and do not hold the request up; they send no email.
4. **Completes the chain** -- When all steps are complete, the request moves to Approved status and the appropriate budget action occurs (e.g., encumbrance for purchase requests).

### Separation of Duties

**You cannot approve a request you raised**, even as an approver. The Logbook
refuses the approval and tells you to route it to another approver.

This is the control every set of department bylaws puts on paying out money.
Security standards call it segregation of duties. Without it, a treasurer could
raise a check request and walk it through its own chain alone.

It applies to every request type (purchase requests, expense reports, check
requests and reimbursement requests). Notes:

- **Denying your own request is still allowed.** Withdrawing something you
  submitted is not a conflict of interest.
- **Auto-approve thresholds are unaffected.** A department deciding that
  requests under a dollar amount need no review is a policy choice, and the
  chain records those steps as Auto-Approved without anyone acting.
- **An emailed approval link follows the same rule.** When an **Email** step's
  address is the requester's own, approving through the link is refused
  (_"This request's requester and this step's approver are the same person;
  self-approval is not allowed for this step."_) unless the step has **Allow
  Self-Approval** on. Denying through it is allowed.
- **Small departments:** if only one person is an approver, that person's own
  requests cannot be approved. Grant the permission to a
  second officer, which is what the control is for.

### Chain Resolution (Specificity)

<!-- video: 8kp-which-chain-vertical.mp4 -->
<!-- /video -->

Only chains whose **Applies To** is the request's own type are considered. A purchase request chain is never used for an expense report or a check request _(2026-10-18)_; with no chain for that type, the request is decided by hand. When multiple chains could apply to a request, the system selects the most specific match using a point-based scoring system:

| Criterion              | Points | Description                                                                                                                                                                         |
| ---------------------- | ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Category match**     | +4     | The chain is scoped to a specific budget category that matches the request's budget category. If the chain has a category set but it does not match, the chain is skipped entirely. |
| **Amount range match** | +2     | The chain has min/max amount thresholds and the request amount falls within the range. Chains where the amount falls outside the range are skipped.                                 |
| **Default chain**      | +1     | The chain is marked as the default for its request type.                                                                                                                            |

The chain with the highest score wins. If no chain matches at all (or the matching chain has no steps), the request goes straight to **Pending Approval** with no approval steps, and is decided by hand from its detail page; see [When No Approval Chain Applies](#when-no-approval-chain-applies).

_(2026-12-22)_ Points add up: a chain with both a category and an amount
range that fit scores 6. Only active chains count. A purchase request or a
check request takes the category of its **Budget** line; one with no line
linked has no category, so every chain with a category is skipped. An expense
report is matched on its total alone and never has a category, because its
lines can charge different categories: the **New Chain** form offers no
**Budget Category** for an expense report chain, and one is refused. When two
chains score the same, the one with the higher minimum wins (no minimum
counts as $0). Each chain in the list shows its category, if it has one,
beside its type and amounts. To see which chain a request will get, read
**Who will approve this** on the request form (see
[Previewing Chain Resolution](#previewing-chain-resolution)).

### Chain Fields

| Field               | Description                                                                                                         |
| ------------------- | ------------------------------------------------------------------------------------------------------------------- |
| **Name**            | A descriptive name for the chain (e.g., "Standard Purchase Approval")                                               |
| **Description**     | Optional notes about when this chain applies                                                                        |
| **Applies To**      | Which request type this chain governs: Purchase Requests, Expense Reports, Check Requests or Reimbursement Requests |
| **Min Amount**      | The lowest dollar amount this chain applies to, included (leave blank for no minimum)                               |
| **Max Amount**      | The highest dollar amount this chain applies to, included (leave blank for no maximum)                              |
| **Budget Category** | Optionally restrict this chain to requests in a specific budget category                                            |
| **Default chain**   | Whether this chain is the default fallback for its request type                                                     |
| **Active**          | Whether the chain is in use. Inactive chains are ignored for new requests                                           |

### Creating an Approval Chain

<!-- video: 8is-approval-chain-vertical.mp4 -->
<!-- /video -->

1. Open **Finance Administration > Settings > Approval Chains**.
2. Select **New Chain**.
3. Enter the chain **Name** and optional **Description**.
4. Choose what it **Applies To**: Purchase Requests, Expense Reports, Check Requests or Reimbursement Requests.
5. Optionally choose a **Budget Category** (or leave **Any category**).
6. Optionally set **Min Amount ($)** and **Max Amount ($)**. Both are included in the range, the minimum cannot be above the maximum, and neither can be negative or more than $9,999,999,999.99. When an amount fits two chains (for example exactly $500.00 with one chain up to $500 and another from $500), it goes to the chain with the higher minimum.
7. Tick **Default chain (preferred when no more specific chain matches)** if this should be the fallback for its request type.
8. Select **Create Chain**.

A chain with no name is not sent (_"Chain name is required"_). Otherwise the
page says _"Approval chain created"_ and adds the chain to the list. The list
is in name order; a chain just created sits at the end until the list is next
read, when the page loads, or after any chain edit or step change.

![The New Chain form filled in with Min Amount 5000 and Max Amount 500, the note that both ends are included, and the message The minimum amount cannot be above the maximum amount; nothing is created](./images/11-29-approval-chain-range-refused.png)

_(2026-12-01)_ **When the chains cannot be loaded**, the page says _"The approval chains could not be loaded, so any configured are not shown."_ with **Try again**, and **New Chain** is hidden. Before, a failed load read _"No approval chains configured"_ with **New Chain**, the same as a department with none, which invited a second default chain beside the real ones. If you set up a chain because the page looked empty, check you do not now have two defaults for one request type.

![Approval Chains shows the load failure and Try again without offering to create a chain](./images/11-32-approval-chains-load-failed.png)

A new chain has no steps. Until you add some, the chain card says _"No steps
yet. Requests routed to this chain get no approval steps."_, and a request
routed to it is decided by hand from its detail page (see
[No chain applies](#when-no-approval-chain-applies)).

![Approval chain configuration page with the chain list and step builder](./images/11-06-approval-chains.png)

### Editing a Chain

The pencil in a chain's header opens **Edit chain**: **Name**, **Description**
and **Active** (_"Only active chains are used for newly submitted requests.
Turning a chain off does not change requests already going through it."_). Click
**Save chain**. What a chain applies to, its category, its amount range and its
default flag are set when it is created; to change those, create a new chain and
turn the old one off.

### Adding Steps to a Chain

<!-- video: 8kj-chain-steps-vertical.mp4 -->
<!-- /video -->

Expand a chain and select **Add step**. The **Add step** dialog asks for:

| Field                            | Shown when           | What it does                                                                                                                                                                                           |
| -------------------------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Step name**                    | Always               | e.g. "Treasurer review", "Chief approval"                                                                                                                                                              |
| **Step type**                    | Always               | **Approval**: _"The request waits here until someone approves or denies it."_ **Notification**: marked sent on the request's timeline and does not hold the request up. **It does not send an email.** |
| **Approver type**                | Approval steps       | **None**, **Position**, **Permission**, **Specific member** or **Email**                                                                                                                               |
| _Approver value_                 | An approver type set | A list of positions, permissions or members to pick from (a text box if your account cannot load that list), or **Approver email** for the Email type                                                  |
| **Allow self-approval by email** | Email approvers only | Lets that address approve through the emailed link even when it is the requester's own email                                                                                                           |
| **Auto-approve under ($)**       | Approval steps       | _"A request for less than this amount is approved at this step automatically when it is submitted."_ Leave blank to always require approval                                                            |

Select **Add step** (_"Step added"_). A new step goes to the end of the chain;
use the arrow buttons beside it to **Move up** or **Move down**, the pencil to
**Edit step** (then **Save step**), and the trash icon to **Delete step**. A
step added applies only to requests submitted after it; editing, moving or
deleting one also affects requests already waiting on the chain.

_(2026-12-22)_ Moving a step saves the whole new order at once, and deleting a
step closes the gap in the same save, so the order cannot be left half changed.
If someone else added or removed a step meanwhile, the move is refused and
nothing changes; reload the page and try again. Two steps cannot share a place
in the order.

What the dialog says about approvers is the rule The Logbook applies:

- **Only the approver a step names can approve or deny it.** A **Position**
  step takes active members who hold that position; a
  **Permission** step takes active members granted that permission; a
  **Specific member** step takes that member; an **Email** step takes the
  member whose account email it is (or the outside approver, through the
  emailed link). A step with **None** takes any approver.
- **A Specific member step offers current members only** _(2026-11-19)_:
  active or probationary, not the former members a roster import brings in.
  A step that already names someone who has since left keeps them, marked
  "(former member)", so editing its other fields does not swap them out;
  choose a current member if the step should still have someone to act on it.
- **An approvals administrator can override.** An approvals administrator (the
  Treasurer, by default) can approve or deny
  a step that is not theirs by giving an **Override reason**, which goes to the
  audit log. An override never lets anyone approve their own request.
- **Only the Email type contacts anyone.** When a request reaches an Email
  step, that address is sent a link to approve or deny it (if email sending is
  set up). Position, Permission and Specific member steps send nothing: the
  request appears on the [Approvals](#approving-and-denying-requests)
  screen.
- **An emailed approval link stops working** if its step has since been changed
  away from an Email approver; the request then goes through the Approvals screen.
- **When an emailed link did not get through** _(2026-11-01)_. Under
  **Waiting on**, the Approvals screen says whether the approver's email went
  out: "Email sent", "Email could not be sent" or "Link expired". An approvals
  administrator can select **Re-send link**. The approver gets a new link by
  email, and the old link stops working. Nobody can view or copy the link,
  because it acts as that person's signature. The approver's page shows the
  request's title, amount and who asked for it.
- **Members approving in The Logbook can never approve their own request**,
  whatever **Allow self-approval by email** says; that box governs the emailed
  link only.

The dialog has no notification-email, email-template or required settings.
Nothing would act on them, so they are not offered.

**Only a step or chain no request has used can be deleted.** Every request
routed through a chain carries a record of each of its steps (who approved or
denied it, and their notes), and deleting the step or chain would erase those
records. So The Logbook refuses: _"This approval chain can't be deleted: 2
requests have been routed through it, and deleting it would erase their approval
history. Turn the chain off instead (edit it and clear Active) so nothing new is
routed through it."_ A step gets the same answer. A chain nobody has used yet,
or a step added since the chain was last used, deletes as normal.

To retire a chain, turn it off (**Edit chain**, untick **Active**); to change
who approves future requests, edit the step, or build a new chain and turn the
old one off. Every chain and step change (create, edit, delete) is recorded in
the audit log.

![The Add step dialog with Step type Approval and Approver type Email: the help text under Approver type, an approver email filled in, the Allow self-approval by email box and the Auto-approve under ($) field](./images/11-18-approval-step-email.png)

![The Add step dialog as the Treasurer, over the Purchase Request Approval chain: Step type Approval, Approver type Position with Treasurer chosen, Auto-approve under ($) set to 250, and the help text naming the finance.approve permission](./images/11-19-approval-step-position.png)

![The Delete step confirmation for a step in an approval chain: it can be deleted only if no request has been routed through it yet, otherwise deleting is refused so the record of who approved or denied it is kept, with Delete step and Keep it buttons](./images/11-17-approval-step-delete.png)

### Steps nobody can act on

<!-- video: 8hx-stuck-approval-step-vertical.mp4 -->
<!-- /video -->

Because only the named approver can act, a step whose approver has gone leaves
its requests stuck. The Approval Chains page checks every approval step and
puts an amber warning on any that nobody can act on, with how many requests are
waiting on it (_"3 requests waiting"_). The reason reads, for example, _"No
active member can act on this step"_, _"Not a valid email address"_ or that the
chosen position, member or permission does not exist. A chain holding such a
step says so on its header (_"1 step needs an approver"_); open it to see the
step's own warning. A banner above the chains, below the settings cards,
counts the affected steps (_"1 approval step has no one who can act on it.
Requests waiting on it need an approvals admin to override, or fix the step."_).
The warnings refresh after every chain or step change. Fix the step, or have an
approvals administrator act on the waiting requests with an override reason in
the meantime. Saving a step also checks its approver: a position must exist, a
member must be active, a permission must be a real permission name, and an Email
step takes exactly one address.

![Approval Chains as the Treasurer: the amber banner counting approval steps no one can act on, and the Purchase Request Approval chain expanded with its Company officer review step warning that no active member can act on it and how many requests are waiting](./images/11-20-approval-step-unreachable.png)

### Previewing Chain Resolution

<!-- video: 8ia-who-will-approve-vertical.mp4 -->
<!-- /video -->

Members see it for themselves: the purchase request, expense report and check
request forms show **Who will approve this** once an amount is entered, and it
changes as the amount and the budget line change (an expense report is routed
on its total alone, so its line does not matter). A draft's own page shows it
again until the draft is submitted. It lists the chain that will apply, who
each step waits on, which steps the amount approves automatically, and whether
a second approver is needed. When no chain applies it says a finance approver
decides by hand.

There is no preview tool on the Approval Chains page itself. To check how a
chain you are configuring will route, start a request with the amount and
budget line in question and read the panel; nothing is sent until it is
submitted.

> **Hint:** Set up at least one default chain for each request type (Purchase Request, Expense Report, Check Request, Reimbursement Request) before members begin submitting requests. Without a matching chain, a request waits in Pending Approval with no approval steps, and an approver has to decide it from its detail page.

### Example Chain Configuration

A typical fire department might configure these chains:

**Purchase Requests:**

- "Small Purchases" (up to $499.99): 1 step -- Captain Approval
- "Standard Purchases" ($500--$5,000): 2 steps -- Captain Approval, then Chief Approval
- "Large Purchases" (over $5,000): 3 steps -- Captain Approval, Chief Approval, then Board Notification
- "Training Purchases" (category: Training, any amount): 2 steps -- Training Officer Approval, then Chief Approval

**Expense Reports:**

- Default chain: 2 steps -- Supervisor Approval, then Treasurer Notification

**Check Requests:**

- Default chain: 2 steps -- Treasurer Approval, then Chief Approval

### Approval Step Statuses

<!-- video: 8kq-step-statuses-vertical.mp4 -->
<!-- /video -->

As a request moves through its approval chain, each step on its **Approval
Timeline** shows a status:

| Status            | Meaning                                                                                                                                                       |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Pending**       | Not decided yet. The request waits on the first Pending step, whose approver the panel above the timeline names; later steps stay Pending until it is decided |
| **Approved**      | The approver has approved the request at this step; the timeline shows when, and any note left                                                                |
| **Denied**        | The approver has denied the request at this step (stops the entire chain)                                                                                     |
| **Skipped**       | The step was never reached: an earlier step denied the request, or the request was cancelled, and every step still Pending was closed                         |
| **Auto-Approved** | The request amount was under the step's **Auto-approve under ($)** amount when it was submitted                                                               |
| **Sent**          | A notification step the request has reached. It is only marked: no email is sent, and it does not hold the request up                                         |

### Edge Cases

| Scenario                                             | Behavior                                                                                                                                                         |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| No approval chain matches a submitted request        | The request moves to Pending Approval with no steps. An approver other than the requester approves or denies it from its detail page                             |
| Approver denies at step 2 of 3                       | The entire chain stops. The request is marked Denied with the denial reason. Remaining steps are not processed                                                   |
| The approver named on a step raised the request      | They cannot approve it in The Logbook. An approvals administrator acts on it with an override reason, or the step is changed                                     |
| Multiple members hold the "Captain" position         | Any one of them can approve the step -- the first to act decides it. Other approvers cannot, except an approvals administrator with an override reason           |
| Auto-approve threshold set to $200 on a $150 request | The step is automatically created with status Auto-Approved and the chain advances to the next step                                                              |
| Editing a chain after requests have been submitted   | Existing in-flight requests continue using the step records that were created at submission time. The edited chain applies only to newly submitted requests      |
| External email approver (Email type)                 | The approver receives an email with a private approval link, valid for 7 days. No Logbook account is needed. An expired link is refused                          |
| External approver uses the link a second time        | The link works once. Reopening it later reports **Approval not found**, and a second click at the same moment is refused rather than recording a second decision |
| Denial does not release encumbrance                  | By design -- denial happens during the approval flow (before the request reaches Approved status), so no encumbrance exists to release                           |

---

## Approving and Denying Requests

<!-- video: 17-treasurer-05-approvals.mp4 -->
<!-- /video -->

**Required Permission:** approver

### The Approvals screen

<!-- video: 8bt-waiting-on-vertical.mp4 -->

> **Short:** [Who Is This Approval Waiting On?](https://www.youtube.com/shorts/3IWkhnunt2I)

<!-- /video -->

**Finance Administration > Approvals**, also reached from the
**Approvals** card in Finance Administration, lists
the requests waiting on an approval step you can act on, one row per request,
showing **Request**, **Type**, **Requested by**, **Amount**, **Step**,
**Waiting on** and **Created**, with **Approve** and **Deny** buttons.

The page reads _"Requests waiting on you."_ and lists only the steps **you are
the named approver for**. A **Waiting on** column says who each step is assigned
to. If you are an approvals administrator you also see the steps assigned to other people,
marked **Not assigned to you**, with **Approve as admin** and **Deny as admin**
buttons: those open **Approve as approvals admin** or **Deny as approvals
admin**, a dialog that names who the step is
assigned to and requires an **Override reason** (up to 2,000 characters,
_"Recorded in the audit log."_) as well as the usual notes. When nothing is
waiting on you the page says _"No approval step is waiting on you."_ The dashboard's
**Pending Approvals** count is unchanged and still counts every waiting request.

- **Approve** opens **Approve request** with an optional **Notes** box (_"Shown
  on the request's approval timeline."_). If more steps follow, the request
  moves to the next one.
- **Deny** opens **Deny request** and requires a **Reason**. Denying ends the
  request (no later steps run) and the reason is saved on the request.
- Once you have typed in either dialog, Escape, the X and **Cancel** ask
  **Keep editing** or **Discard changes** first _(2026-11-11)_. If the server
  refuses the notes or reason, its message is shown under the box and the
  dialog stays open.

Your own requests are left out of the page _(2026-12-26; they used to be listed,
and approving one was refused)_, and so are cash advances you raised for a
member, because another officer has to decide them (see
[Separation of Duties](#separation-of-duties)). You withdraw a request of
your own from its own page. If you are an approvals administrator, a
request of your own that waits on an emailed link stays listed, marked **Your
own request**, with **Re-send link** and no **Approve** or **Deny**.

![Approvals as the Treasurer, an approvals administrator: "Requests waiting on you." and the administrator line above a table whose first rows wait on the Treasurer with Approve and Deny, and whose later rows wait on the Captain position, marked Not assigned to you with Approve as admin and Deny as admin](./images/11-21-approvals-admin-view.png)

![The Approve as approvals admin dialog on a step assigned to the Captain position: the text naming who the step is assigned to, Notes, and the required Override reason box with its help text](./images/11-22-approvals-admin-override.png)

### On the request's own page

Each purchase request, expense report and check request detail page shows,
above its approval timeline, a panel that always says _"Waiting on **(who the
step is assigned to)**."_ for a pending approval step. If you are that approver
it adds _"You can approve or deny this step."_ with **Approve** and **Deny**
buttons. If you are an approvals administrator and the step is someone else's it
shows a **Not assigned to you** badge ( _"As an approvals administrator you can
act on it by giving an override reason."_ ) with **Approve as approvals admin**
and **Deny as approvals admin**. For anyone else it shows no buttons. A
notification step is never offered. The page reloads the request afterwards.

### Cover approvals (budget-line owners)

When a purchase request or check request is more than its grant line has left,
the requester can name one of the department's budget lines to pay the
difference (see [Covering a Grant Overrun](#covering-a-grant-overrun)). The
owner of that line decides first, on **Finance > Approvals** (an approver finds it under **Finance
Administration > Approvals**), under **Cover
approvals**: _"These requests are more than their grant line has left and name
a budget line you own to cover the difference. Approving sends the request on
to its normal approval; denying denies the request."_

**Required Permission:** you hold the position that owns the line (the line's
own owner, or its category's when the line has none), and you can raise
requests or approve them. You do not need to be an approver: the **Approvals**
menu item appears for any member whose position owns a budget line. A member
who only raises requests sees just this section, and _"Nothing is waiting on
you."_ when no cover is.

You are emailed when a request names your line: _"Cover requested: (request
title)"_, with the request's title and requester, your budget line's
name and a **Review and decide** link to **Approvals**. The requester is never
emailed this, even if they also hold the owner position.

Each card shows the request's title (a link to the request), its type and
number, **Requested by**, with **Approve** and **Deny**. It does not show the amount.

- **Approve** sends the request on to its approval chain, as if it had just
  been submitted (_"Covered. The request goes on to approval."_). The same
  checks as a submit run again, so a fiscal year that has since closed or a
  grant line that can no longer be charged refuses the approval and the cover
  stays waiting.
- **Deny** opens **Deny the cover** and needs a **Reason** (_"The request is
  denied, and the requester sees your reason."_). The whole request is denied,
  not just the cover.
- **Not your own request.** You cannot decide a cover on a request you raised.
  A requester also cannot pick a line their own position owns, so someone else
  always decides.
- **The owner is checked when you act.** If the line changes owner while the
  cover waits, the new owner decides it.
- **Approvals administrators** (approvals administrator plus approver) see
  every waiting cover. Approving or denying one for the owner opens **Approve
  as an approvals administrator** or **Deny the cover** and needs a **Reason**
  (_"You are deciding for the line’s owner. Your reason is recorded."_).
- **You do not see the request's amount** _(2026-12-28; before, you did)_. Your
  line shows its own share once the request is approved, so the full amount
  would tell you what the grant had left. On the request's page the amounts read
  **Not shown**, with a note saying why, and you cannot open its receipt. You do
  see it if you also approve the request itself, or hold a permission that shows
  grant figures.

While a cover waits, the request is **Pending Approval** with no approval steps
yet, and it is not listed under _Waiting for a decision on their own page_.
If an approver opens it, the panel reads _"This request is waiting for the
owner of (line) to approve covering what its grant line cannot pay. It can be
approved once they have."_ and offers only **Deny**.

![Approvals as a budget-line owner who only raises requests: Cover approvals, what approving and denying do, and one card with the request's title, number and requester, and Approve and Deny. The amount in this picture is no longer shown](./images/11-43-cover-approvals.png)

### When No Approval Chain Applies

<!-- video: 8ju-no-chain-approval-vertical.mp4 -->
<!-- /video -->

A request submitted when no chain matches (or when the matching chain has no
steps) waits in **Pending Approval** with no approval steps. Its detail page
shows approvers a panel: _"No approval chain applies to this request. Approve or
deny it here."_

- **Approve** asks for an optional **Note** (_"Saved in the audit log."_) and
  marks the request approved, with the same budget effect as a completed
  chain, so a purchase request is encumbered and a budget cap still applies.
- **Deny** requires a **Reason** (_"The requester sees this reason."_) and
  marks it denied.
- **The requester cannot approve their own request**, nor can the officer
  who raised a cash advance for a member approve that advance. Either sees
  the server's reason followed by _"You can still deny it."_ (for example
  _"You cannot approve your own purchase request. Separation of duties
  requires a second person, so this must go to another authorized
  approver."_) and is offered only **Deny** _(since 2026-12-22)_.

Both decisions are written to the audit log. The **Approvals** screen lists
these requests below the steps waiting on you, under _Waiting for a decision on
their own page_; open one to decide it.

### Large Requests Need Two Approvers

<!-- video: 8ht-two-approvers-vertical.mp4 -->
<!-- /video -->

A department can require a **second approver** for large requests. At or above
the amount it sets, a purchase request, check request, expense report or
reimbursement request is
approved only once two different people have approved it.

- **Turning it on.** Open **Finance Administration > Settings > Approval Chains**. The card
  _Second approver for large requests_ shows the rule. A settings administrator
  (the "Full settings and admin management" permission) enters a whole-dollar
  amount (many departments use
  $1,000) and clicks **Save**, or clicks **Turn off**. Finance officers can
  read the rule but not change it, because it applies to them. Under **By
  request type** the administrator can give one kind of request its own
  threshold, or turn the rule off for it, and clicks **Save request types**;
  a type left on **Same as above** follows the department's amount.
- **What happens.** The first approval (a chain step, or **Approve** on a
  request no chain applies to) does not complete the request. It stays
  **Pending Approval**, and its page shows _"This request needs a second
  approval from someone who has not approved it yet."_ Another approver opens
  it and selects **Approve**; that completes it. A chain approved
  by two different people completes as before.
- **Who can give the second approval.** Any approver except
  the person who submitted the request and anyone who has already approved it;
  they see only **Deny**. Approving the same request twice is refused. Under
  **Who gives the second approval** the administrator can name an office
  (**Second approval from**, then **Save second approver**); one of the two
  approvers must then hold that position, and a second approval from anyone
  else is refused: _"The second approval on this request must come from the
  {position} position."_
- **Finding them.** Held requests are listed on the **Approvals** screen under
  _Waiting for a decision on their own page_, marked _A second approver_. The
  first time a request is held, the members who could give the second
  approval are emailed _"Second approval needed: {title} ({amount})"_, under
  the optional _Finance duties_ email kind.
- The budget is committed (encumbered) once, when the request is fully
  approved.

![A purchase request pending approval with no approval chain, viewed by the Treasurer: the panel reading "No approval chain applies to this request. Approve or deny it here." with Approve and Deny, above a timeline with no approval steps](./images/11-23-unrouted-request.png)

---

## Purchase Requests

Open **Finance > Purchase Requests** to view and manage purchase requests.

Purchase requests are used when a member needs to buy something for the department. The request goes through the configured approval chain before the purchase is authorized.

### Purchase Request Workflow

```
Draft → Submitted → Pending Approval → Approved → Ordered → Received → Paid
                          │
                        Denied
(Cancelled is possible at any point before Paid)
(Submitted is momentary: submitting moves a request on to Pending Approval)
```

| Status               | Description                                                            | Budget Impact                                                                                   |
| -------------------- | ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| **Draft**            | Request is being prepared by the member. Not yet visible to approvers. | None                                                                                            |
| **Submitted**        | Momentary: submitting moves the request on to **Pending Approval**.    | None                                                                                            |
| **Pending Approval** | Request is waiting for one or more approvers to act.                   | None                                                                                            |
| **Approved**         | All approval steps are complete. The purchase is authorized.           | **Estimated amount is encumbered** (reserved against the budget)                                |
| **Ordered**          | The item has been ordered from the vendor.                             | Encumbrance remains                                                                             |
| **Received**         | The item has been received by the department.                          | Encumbrance remains                                                                             |
| **Paid**             | Payment has been made to the vendor.                                   | **Encumbrance is released; actual amount (or estimated if no actual specified) moves to spent** |
| **Denied**           | An approver has denied the request.                                    | None (denial occurs before encumbrance)                                                         |
| **Cancelled**        | The requester withdrew the draft, or the finance office cancelled it.  | **Encumbrance is released** if the request had been approved, ordered, or received              |

### Request Numbers

Purchase request numbers are made automatically in the form **PR-YYYY-0001**. YYYY is the year the fiscal year starts, and the number counts up through the year (PR-2026-0001, PR-2026-0002…).

### Creating a Purchase Request

**Required Permission:** every member can raise one

1. Open **Finance > Purchase Requests**.
2. Select **New Purchase Request**.
3. Fill in the request details:

| Field                | Required | Description                                                                                         |
| -------------------- | -------- | --------------------------------------------------------------------------------------------------- |
| **Title**            | Yes      | Brief description of what is being purchased (max 300 characters)                                   |
| **Fiscal Year**      | Yes      | The fiscal year to charge this purchase against                                                     |
| **Budget**           | No       | The specific budget line item (helps approvers see remaining balance)                               |
| **Paid from grant**  | No       | An open grant and its line, in place of **Budget**; see [Paying From a Grant](#paying-from-a-grant) |
| **Estimated Amount** | Yes      | The expected total cost (must be greater than zero)                                                 |
| **Vendor**           | No       | The vendor or supplier name                                                                         |
| **Priority**         | Yes      | Low, Medium (default), High, or Urgent                                                              |
| **Description**      | No       | Detailed justification for the purchase                                                             |
| **Apparatus**        | No       | If the purchase is for a specific vehicle                                                           |
| **Facility**         | No       | If the purchase is for a specific fire station or facility                                          |
| **Notes**            | No       | Additional notes for approvers                                                                      |

_(2026-12-05)_ A budget line belongs to one fiscal year, so **changing Fiscal Year clears Budget**; choose the line again from the new year's list. _(2026-12-22)_ The Logbook also refuses a purchase request, check request or expense line that names another year's budget line, when it is saved and again when it is submitted, and says which year the line belongs to. Opening a saved request keeps its line. Before, the box read **No budget linked** after a year change but the request was still saved on the old year's line. If you changed the year on a purchase request before then, open it and check its **Budget**.

4. The request is saved as a **Draft** on its own as you type, as soon as it has a title, a fiscal year and an amount above zero; the line under the form shows _"Draft saved at …"_. **Save draft** saves the latest entries and opens the request, where you submit it for approval. **Close** leaves the form with the draft kept, and asks first only when what you have entered cannot be saved yet. **Discard draft** withdraws a saved draft. A draft you reopen with **Edit** keeps saving as you type, and **Save Changes** saves it and opens the request _(corrected 2026-12-22)_. Once a request is submitted it can no longer be edited.

![Leave without saving? over a new purchase request with only a description typed: a draft is saved once the request has a title and an amount, so what has been entered so far will be lost, with Keep editing and Leave](./images/11-30-purchase-request-leave-prompt.png)

![New Purchase Request with a title, vendor and estimated amount filled in, priority and fiscal year chosen, the Budget picker, Who will approve this naming the chain's two steps, and under the form the line Draft saved at with Discard draft, Close and Save Draft](./images/11-08-create-purchase-request.png)

### Submitting a Purchase Request

Every new request starts as a draft:

1. Open **Finance > Purchase Requests** and find your draft (creating one takes you straight to it).
2. Open the request detail page. Its approval timeline reads _"Approval steps are added when you submit this request."_
3. Review the details and select **Submit for Approval**.

Once submitted, The Logbook finds the budget category from the chosen budget, matches an approval chain (see [Approval Chains](#approval-chains)) and adds its approval steps. The status changes to **Pending Approval**.

### Tracking a Purchase Request

Open a purchase request to see its detail page. It shows:

- Request number, title, and all submitted details
- Current status badge
- Approval chain progress -- each step with its status, assigned approver, action timestamp, and any notes
- The estimated and actual amounts and the difference between them, and warnings
  when a grant would be overspent

![Purchase request detail with its status and approval chain](./images/11-12-purchase-request-detail.png)

### Progressing a Purchase Request After Approval

<!-- video: 8je-purchase-fulfilment-vertical.mp4 -->
<!-- /video -->

<!-- video: 17-treasurer-06-pay.mp4 -->
<!-- /video -->

**Required Permission:** finance manager. The member who raised the request
cannot mark it paid, even with that permission; someone else must.

Once approved, the finance office progresses the request from its detail page,
one step at a time. Each button appears only at its step, and none asks for
confirmation:

1. Select **Mark Ordered** when the item has been ordered from the vendor. The request reads **Ordered**, and the date and time are recorded.
2. Select **Mark Received** when the item arrives at the department. The request reads **Received**, and the date and time are recorded.
3. Select **Mark Paid** when payment has been made. It stays disabled, with
   _"Attach the receipt or invoice below before marking this request paid"_
   beside it, until a receipt is uploaded to the request. The **Mark paid**
   dialog asks for the **Amount paid**, starting at the estimate: enter what
   the invoice or receipt actually came to, and select **Mark paid**. The
   request reads **Paid**, with **Amount Paid** and **Difference from
   Approved** (such as _"$30.00 under"_).

> **Important: more than 10% over goes back for approval** _(2026-12-22)_. If the amount you enter is more than 10% above the approved amount, the request is **not** marked paid. It returns to **Pending Approval** at the new amount, and what was reserved for it is released until it is approved again. For a request approved at $200, up to $220.00 is paid and $220.01 goes back. The request shows what it was first approved for. Once it is approved, select **Mark Paid** again.

> **Hint:** The amount paid is what the budget line spends. The whole estimate the approval committed is released, so a difference either way lands on the line. For example, if $500 was encumbered but the actual payment was $470, only $470 moves to **Spent**, **Committed** drops by the full $500, and the $30 difference returns to **Remaining**. On the request's page **Mark Paid** is offered only once the request is **Received** _(as of 2026-12-22)_; the API also accepts a payment from Approved or Ordered.

### Paying Yourself Back for a Purchase

<!-- video: 8jm-claim-purchase-back-vertical.mp4 -->
<!-- /video -->

If you bought an approved item with your own money, claim it back from the request rather than starting an expense report from scratch:

1. Open your purchase request. It must be **Approved**, **Ordered** or **Received**.
2. Select **Request Reimbursement**.
3. Enter what you actually paid, the day you paid it, and where. **What you
   paid** starts at the request's amount and **Where** at its vendor; **Paid
   on** starts at today _(corrected 2026-12-22)_.
4. Select **Start expense report**. A draft expense report opens, charged to the same budget line and carrying the request's receipt.
5. Check the line and its receipt, then select **Submit for Approval**.

The request now links to the report, and the report links back. Once the report is approved, the finance office pays you, usually by check (see [Paying a Report by Check](#paying-a-report-by-check)). When the report is paid, the request reads **Reimbursed**.

> **Hint:** Only the member who raised the request can claim it back, because the report pays whoever submits it. While a submitted report claims a purchase, the finance office cannot also mark it paid or cancel it. A denied claim frees the purchase, so you can start another.

### Editing and Cancelling

<!-- video: 8js-edit-cancel-purchase-vertical.mp4 -->
<!-- /video -->

- **Editing** _(corrected 2026-12-22)_: only a **Draft** can be edited, by the
  member who raised it: open it and select **Edit**. The form saves a draft
  as you type (_"Draft saved at …"_), and **Save Changes** opens the request
  again. Submitting moves a request straight on to **Pending Approval**, so
  once it is submitted it can no longer be edited.
- **What the edit form shows** _(2026-11-22)_: **Fiscal Year** and **Budget** open on the year and budget line the request was saved with, once their lists have loaded. Before 2026-11-22 the **Budget** picker on a linked request read **No budget linked**, though the link was kept and saving did not remove it. If someone "fixed" that by choosing a line, check the request is on the line it should be.
- **Cancelling** _(corrected 2026-12-22)_: the member who raised a request can
  withdraw it with **Cancel Request** only while it is a **Draft**. After
  that, the finance office cancels it, at any status except **Paid** or
  **Reimbursed**, and not while a submitted expense report claims the
  purchase back. **Cancel this purchase request?** says that any approval
  still outstanding is withdrawn, emailed approval links stop working and any
  budget held for it is released; select **Cancel request** (or **Keep it**).
  The request reads **Cancelled** and cannot be reopened. If it was approved,
  ordered or received, its estimate leaves the budget line's **Committed**
  and goes back to **Remaining**.

### Edge Cases

| Scenario                                                             | Behavior                                                                                                                                                           |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Submitting without a budget selected                                 | The request enters the approval workflow but no encumbrance is tracked. Approvers should verify the funding source manually                                        |
| Actual amount exceeds estimated amount                               | Permitted up to what the budget has left once the estimate's encumbrance is released; beyond that, marking it paid is refused with _Insufficient available budget_ |
| Cancelling an approved request                                       | The committed amount is released back to the budget's available balance                                                                                            |
| Marking as paid from Approved status (skipping Ordered and Received) | Not offered on the request's page, where **Mark Paid** appears only once it is Received. The API accepts it from Approved or Ordered                               |
| Request with no matching approval chain                              | The request moves to Pending Approval with no approval steps. An approver decides it from its detail page                                                          |
| Editing a submitted request                                          | Not possible: submitting moves a request straight on to Pending Approval, and only a draft can be edited, by the member who raised it                              |
| Purchase request linked to an apparatus or facility                  | The linkage is informational -- it helps officers categorize spending by asset but does not affect the approval or budget logic                                    |

---

## Expense Reports

Open **Finance > Expense Reports** to view and manage expense reports.

Expense reports are used when a member has already incurred out-of-pocket expenses and needs reimbursement. Unlike purchase requests (which authorize future purchases), expense reports document past spending with itemized line items.

### Expense Report Workflow

```
Draft → Pending Approval → Approved → Paid
              │
            Denied
(Cancelled is possible before approval)
```

| Status               | Description                                                       |
| -------------------- | ----------------------------------------------------------------- |
| **Draft**            | Report is being prepared. Line items can be added and edited.     |
| **Pending Approval** | Report is waiting for approver action.                            |
| **Approved**         | All approval steps are complete. The reimbursement is authorized. |
| **Paid**             | The member has been reimbursed. Payment method is recorded.       |
| **Denied**           | An approver has denied the report.                                |
| **Cancelled**        | Withdrawn while a draft, or cancelled by the finance office.      |

_(2026-12-22)_ A report goes from **Draft** straight to **Pending
Approval** when it is submitted, or to **Approved** when every step of its
chain approves it at once. The list still offers a **Submitted** filter, but
no report stays in that status, so it is always empty.

### Report Numbers

Expense report numbers are made automatically in the form **ER-YYYY-0001**, where YYYY is the year the fiscal year starts.

### Creating an Expense Report

<!-- video: 8it-expense-report-vertical.mp4 -->
<!-- /video -->

**Required Permission:** every member can raise one

1. Open **Finance > Expense Reports**.
2. Select **New Expense Report**.
3. Fill in the header:

| Field           | Required | Description                                                                                |
| --------------- | -------- | ------------------------------------------------------------------------------------------ |
| **Title**       | Yes      | Brief description of the expenses (e.g., "March Training Conference") (max 300 characters) |
| **Fiscal Year** | Yes      | The fiscal year these expenses fall within                                                 |
| **Description** | No       | Detailed explanation of the expenses                                                       |

The **Fiscal Year** starts on the active year. While you hold a cash advance
not yet accounted for, **Accounts for a cash advance** appears as well; see
[Accounting for an Advance](#accounting-for-an-advance-members).

4. Add **line items** for each expense (can be added during creation or separately while in Draft status):

| Field               | Required | Description                                                                                              |
| ------------------- | -------- | -------------------------------------------------------------------------------------------------------- |
| **Description**     | Yes      | What the expense was for (max 500 characters)                                                            |
| **Amount**          | Yes      | Dollar amount of the expense (must be greater than zero)                                                 |
| **Date**            | Yes      | When the expense occurred                                                                                |
| **Type**            | Yes      | The expense type (default: General; see [Expense Types](#expense-types))                                 |
| **Merchant**        | No       | Where the purchase was made                                                                              |
| **Paid from grant** | No       | An open grant and its line, in place of **Budget line**; see [Paying From a Grant](#paying-from-a-grant) |
| **Budget line**     | No       | Which budget line to charge; approving the report commits the amount there                               |

A department with restricted funds also shows **Restricted fund** on each line.
A **Mileage** line with trips has no **Amount** or **Date** of its own; see
[Claiming mileage with a trip log](#claiming-mileage-with-a-trip-log).

5. Select **Save draft**. The report is saved as a **Draft** and opens on its detail page. The total amount is automatically calculated as the sum of all line items.
6. **Attach a receipt to every line.** In the **Receipt** column, select **Attach receipt** on each line and choose the file: a PDF or a photo (JPEG, PNG, GIF, WebP or an iPhone's HEIC, up to 20 MB). A HEIC is kept as a JPEG named `.jpg`, and every photo is kept without its hidden location details _(2026-12-09)_; see [Location in the Photos You Upload](./17-privacy-data-rights.md#location-in-the-photos-you-upload). **Replace** attaches a different file; the earlier one stays on record. One receipt can cover several lines: upload it once, then on each other line pick it from **Use the receipt from…** (a hotel folio for the room and the parking, say). On a draft, **Remove from this line** takes it off one line and leaves the others.
7. Select **Submit for Approval**. The button stays disabled, with _"Attach a receipt to … before submitting"_ beside it, until every line has a receipt (or, for mileage, a trip log).

#### Claiming mileage with a trip log

<!-- video: 8kn-mileage-rate-vertical.mp4 -->
<!-- /video -->

<!-- video: 8ko-mileage-trips-vertical.mp4 -->
<!-- /video -->

Once the department's **mileage rate** is set, a **Mileage** line records its trips instead of an amount and a receipt:

1. Choose **Mileage** as the line's type. A **Trips** list appears.
2. Select **Add a trip** for each trip and enter its **Date**, **From**, **To**, **Purpose** and **Miles** (to a tenth of a mile).
3. The total miles and the amount (the miles at the department's rate) show under the list.
   The line has no **Amount** or **Date** of its own: the server works the
   amount out when you save, rounded to the cent, and dates the line by its
   earliest trip, whatever order the trips are listed in.
4. Save. A line with trips needs no receipt; the trips are listed on the report for the approvers.

If the department has not set a rate, the form says so: enter the amount and attach your mileage log as the receipt, as before. Leaving the trip list empty does the same. The amount is worked out at the rate in force when the trips were entered; a later change to the rate does not change a line already claimed. _(2026-12-22)_ That holds on a draft too: editing a line's description, budget line or other details keeps the rate it was priced at, even if the rate has since changed or been cleared, while changing, adding or removing a trip prices the log again at the rate in force then.

**Setting the rate (needs the organization settings permission).** Go to **Finance Administration > Settings > Approval Chains** and, under **Mileage rate**, enter dollars a mile (for example `0.700`; up to three decimal places, more than 0 and at most 5) and select **Save rate**. **Clear rate** turns trip logs off again.
The default Treasurer position does not hold that permission: without it the
card shows the rate and says _"Changing it needs the organization settings
permission."_ _(Corrected 2026-12-22; this said the Treasurer could set it.)_

![Create Expense Report form with header fields and the line items section](./images/11-10-create-expense-report.png)

### Expense Types

Each line item on an expense report has an expense type that classifies the spending:

| Expense Type               | Description                                                 |
| -------------------------- | ----------------------------------------------------------- |
| **General**                | General department expenses not covered by other categories |
| **Uniform Reimbursement**  | Member uniform purchases or replacements                    |
| **PPE Replacement**        | Personal protective equipment replacement                   |
| **Boot Allowance**         | Boot purchase reimbursement                                 |
| **Training Reimbursement** | Training course fees, materials, or registration            |
| **Certification Fee**      | Professional certification or license renewal fees          |
| **Conference**             | Conference registration, materials, or related costs        |
| **Travel**                 | Travel expenses (fuel, tolls, parking, airfare)             |
| **Meals**                  | Meal expenses during department business or training        |
| **Mileage**                | Personal vehicle mileage reimbursement                      |
| **Equipment Purchase**     | Equipment purchased by the member for department use        |
| **Other**                  | Expenses that do not fit other categories                   |

### Correcting or Withdrawing a Draft Report

<!-- video: 8ji-fix-draft-report-vertical.mp4 -->
<!-- /video -->

While an expense report is a **Draft**, its detail page lets you fix it before
anyone is asked to approve it:

- **Add line** adds another expense; attach its receipt on the line once it is
  added.
- The **pencil** beside a line opens **Edit line** (description, amount, date,
  type, merchant, and the budget line, restricted fund or grant line it
  charges); **Save line** saves it. The **bin** asks first, and **Remove line**
  takes the line off the report; its receipt stays on file. The total is
  recalculated from the lines left.
- **Withdraw Report** closes the draft for good, once you confirm with
  **Withdraw report**: nobody is asked to approve it, and it cannot be
  reopened. Use it for a report started by mistake, and start a new one to
  claim those expenses later; a reimbursement claimed from a purchase request
  can then be claimed again with the right amount.

Once submitted, the report cannot be changed or withdrawn by its member. The
finance office can **Cancel Report** while it is submitted, awaiting approval or
approved but not yet paid; any approval still outstanding is withdrawn. A
report a check is already paying is cancelled by first cancelling or voiding
that check.

### Submitting an Expense Report

Only **Draft** reports can be submitted. The total must be more than zero (at least one line with an amount), and **every line must have a receipt** (a mileage line's trip log stands in for one); otherwise it is refused, naming the lines missing one. Submitting moves the report straight to **Pending Approval** (or to **Approved**, when every step of its chain approves it automatically at that amount), so from then on only the finance office can replace a receipt, and a replaced receipt stays on record. The approval chain is chosen by the request type and the report's total; unlike a purchase request, the budget lines its lines charge do not choose it, since one report can charge several.

### Tracking and Payment

Open an expense report to see its detail page. It shows:

- Report number, title, and total amount (sum of all line items)
- Current status with approval chain progress
- All line items with their individual details, and each line's receipt (select **Receipt** to download it)
- Payment status and method (once paid)

The report (receipts included) can be read by the member who submitted it, a finance manager, and its **approvers**: whoever its approval chain names, anyone who has already acted on one of its steps, an approvals administrator, and, for a report no chain applies to, any approver. Everyone else is told the report does not exist.

![Expense report detail with its line items and approval status](./images/11-14-expense-report-detail.png)

**Marking as Paid:**

**Required Permission:** finance manager

Once an expense report is approved:

1. Open the report detail page.
2. Select **Mark Paid**.
3. Confirm with **Mark as paid**. The screen asks for nothing else: no payment
   method is recorded this way. To pay by check, use **Pay by Check** instead
   (below), which records the check.

Each line's amount is recorded as spent against the budget that line names.

> **Hint:** Receipts are required on every line, which is what an IRS accountable plan expects of a reimbursement.

### Paying a Report by Check

<!-- video: 8jf-pay-report-by-check-vertical.mp4 -->
<!-- /video -->

<!-- video: 17-treasurer-07-pay-members.mp4 -->
<!-- /video -->

**Required Permission:** finance manager

To send the member a check rather than recording a payment made some other way:

1. Open the approved expense report.
2. Select **Pay by Check**.
3. Optionally enter a mailing address and a memo, then select **Request check**.

This creates a check request made out to the member's legal name, for what the report still owes them (the total, less anything a cash advance already covered). It goes through the department's check-request approval chain like any other check. Once it is approved, [issue it](#issuing-a-check) as usual; issuing it marks the report **Paid**, dated by the check and paid by check, and closes the purchase request the report claims back, if any.

While a check is paying a report, neither **Pay by Check**, **Mark Paid** nor **Cancel Report** is offered; the report names the check under **Reimbursement check**, with where it stands. If the check is denied or cancelled, the report waits for payment again.

> **Hint:** A reimbursement check is not charged to a budget line itself; the report's lines are. In the payments register and the QuickBooks export, the report appears once, dated by the check and showing its number.

### The Deadline for Claiming Expenses

<!-- video: 8jp-expense-deadline-vertical.mp4 -->
<!-- /video -->

An accountable plan also expects expenses to be claimed promptly. The IRS treats **60 days** after the expense as a reasonable time; a reimbursement for an expense claimed later may have to be reported as taxable pay. Your department chooses what happens to a late line:

| Setting   | What happens to a line older than the deadline when the report is submitted                                                                                     |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Off**   | Nothing. This is the default.                                                                                                                                   |
| **Warn**  | The report is submitted. The line is marked **Submitted late**, and every approver has to confirm they have reviewed the late lines before approving the report |
| **Block** | The report cannot be submitted. The message names the late lines.                                                                                               |

**Setting it up.** A settings administrator ("Full settings and admin management") opens **Finance Administration > Settings > Approval Chains** (the page itself needs "Manage approval chains and routing configuration" too) and uses **Deadline for claiming expenses**: choose Off, Warn or Block, and the number of days (1 to 60; a department can be stricter than the IRS, not looser). Finance officers see the setting but cannot change it, because it applies to them.

**Filling in the form.** When the deadline is on, the expense form warns you as soon as you enter a date older than it, before you save. The warning is advice: what counts is the day you submit the report.

**Approving.** On **Approvals**, a report with late lines shows **1 late line** (or however many). Approving it opens a second question, _"Approve late expenses?"_, and **I've reviewed it, approve** records your confirmation. **Go back** approves nothing. An external approver approving from an emailed link ticks **I have reviewed the late expenses** instead. If a report's approval chain would finish without anyone confirming (for example, a chain of notification steps only), it waits under **Waiting for a decision on their own page** until an approver confirms and approves it.

**Afterwards.** The report's page lists which lines were late and when an approver confirmed them. **Finance Administration > Reports > Outside the accountable plan** lists every late expense paid in a period (the member, the dates incurred and submitted, who confirmed it and the amount) with a CSV download, for whoever handles payroll or your tax filings.

### Edge Cases

| Scenario                                       | Behavior                                                                                                                                                                                                       |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Expense report with no line items              | Cannot be submitted -- the total must be more than zero                                                                                                                                                        |
| Line items spanning multiple budget categories | Each line item can reference a different budget. The total is the sum of all line items                                                                                                                        |
| Adding line items after submission             | Not permitted -- the report must be in Draft status to add line items                                                                                                                                          |
| Editing the report after submission            | Only permitted in Draft: a submitted report is already Pending Approval                                                                                                                                        |
| Receipt not attached to a line item            | The report cannot be submitted; the message names the lines missing one                                                                                                                                        |
| Line incurred longer ago than the deadline     | Depends on the department's setting: nothing (Off), marked and confirmed by approvers (Warn), or refused (Block)                                                                                               |
| Deadline changed after a report was submitted  | The report keeps the grading it got when it was submitted                                                                                                                                                      |
| Expense type does not match the budget         | Allowed -- the expense type only describes the spending. The budget is the one chosen on the line                                                                                                              |
| Multiple line items against the same budget    | All their amounts are added to that budget's spent total when the report is paid                                                                                                                               |
| Two people change lines on one draft at once   | _(2026-12-10)_ The total counts every line either of them saved. Before, a line saved while the other change was waiting could be left out of the total, which then set the approval chain and the amount owed |
| Editing a line someone else just deleted       | _(2026-12-10)_ Refused with "Expense line not found". Reload the report. Before, it failed with an unexpected error                                                                                            |

---

## Check Requests

Open **Finance > Check Requests** to view and manage check requests.

Check requests are used when the department needs to issue a check to a payee -- for example, paying a vendor invoice, reimbursing a contractor, or making a recurring payment. Unlike purchase requests (which track the full procurement lifecycle) and expense reports (which reimburse members), check requests focus specifically on issuing a department check.

### Check Request Workflow

```
Draft → Pending Approval → Approved → Issued
              │                         │
            Denied                    Voided
(Cancelled is possible before the check is issued)
```

| Status               | Description                                                                | Budget Impact                                              |
| -------------------- | -------------------------------------------------------------------------- | ---------------------------------------------------------- |
| **Draft**            | Request is being prepared.                                                 | None                                                       |
| **Submitted**        | Never left on a request: submitting moves it on to **Pending Approval**.   | None                                                       |
| **Pending Approval** | Request is waiting for approver action.                                    | None                                                       |
| **Approved**         | All approval steps are complete. The check can be issued.                  | None                                                       |
| **Issued**           | The check has been written and issued. Check number and date are recorded. | **Amount is added to budget spent**                        |
| **Denied**           | An approver has denied the request.                                        | None                                                       |
| **Voided**           | An issued check has been voided (e.g., lost check, cancelled payment).     | **Spent amount is reversed** (subtracted, floored at zero) |
| **Cancelled**        | The finance office has cancelled the request before the check was issued.  | None                                                       |

### Request Numbers

Check request numbers are made automatically in the form **CK-YYYY-0001**, where YYYY is the year the fiscal year starts.

### Creating a Check Request

<!-- video: 8iu-check-request-vertical.mp4 -->
<!-- /video -->

**Required Permission:** every member can raise one

1. Open **Finance > Check Requests**.
2. Select **New Check Request**.
3. Fill in the request details:

| Field               | Required | Description                                                                                         |
| ------------------- | -------- | --------------------------------------------------------------------------------------------------- |
| **Payee Name**      | Yes      | Who the check should be made out to (max 300 characters)                                            |
| **Amount**          | Yes      | The check amount (must be greater than zero)                                                        |
| **Fiscal Year**     | Yes      | The fiscal year to charge against                                                                   |
| **Budget**          | No       | The specific budget line item                                                                       |
| **Paid from grant** | No       | An open grant and its line, in place of **Budget**; see [Paying From a Grant](#paying-from-a-grant) |
| **Payee Address**   | No       | Mailing address for the payee                                                                       |
| **Memo**            | No       | Memo line for the check (max 500 characters)                                                        |
| **Purpose**         | No       | Internal description of why the check is needed                                                     |

4. Select **Save draft**. The request is saved as a **Draft** and opens, with
   its number; select **Submit for Approval**. The form's **Who will approve
   this** panel shows, before you save, the approvers it will wait on.

_(2026-12-01)_ A budget line belongs to one fiscal year, so **changing Fiscal Year clears Budget**; choose the line again from the new year's list. Before, the box read **No budget linked** but the request was still saved on the old year's line. If you changed the year on a check request before then, open it and check its **Budget**.

_(2026-12-05)_ The purchase request form now does the same; see [Creating a Purchase Request](#creating-a-purchase-request).

![Create Check Request form with payee, amount, and budget fields](./images/11-12-create-check-request.png)

### Issuing a Check

<!-- video: 8ii-issue-check-vertical.mp4 -->
<!-- /video -->

<!-- video: 17-treasurer-06-pay.mp4 -->
<!-- /video -->

**Required Permission:** finance manager. The member who asked for the check
cannot issue it, even with that permission, and nor can the officer who
raised a cash advance for a member; someone else must.

After a check request is approved:

1. Open the check request's detail page.
2. Select **Issue Check**. It stays unavailable until the receipt or invoice
   is attached to the request (a cash advance and a reimbursement check
   need none; their receipts go on the expense report).
3. Enter the **check number** from your physical check stock (1 to 50 characters; a longer one is refused and nothing is issued).
4. Select **Issue check**.

The system records the check number and the issuance date. The check amount is added to the linked budget's spent total.
Approval holds nothing on the line, so its **Committed** figure does not move;
a line without enough left refuses the check (_"Insufficient available
budget"_) and nothing is issued.

![Check request detail with payee, amount and approval status](./images/11-16-check-request-detail.png)

### Withdrawing or Cancelling a Check Request

<!-- video: 8jq-cancel-check-request-vertical.mp4 -->
<!-- /video -->

A member can **Withdraw Request** while their check request is a draft; the
confirmation, **Withdraw this request?**, warns that it cannot be reopened.
After it is submitted the member's button is gone, and only the finance office
can **Cancel Request**, at any point before the check is issued. Its
confirmation, **Cancel this check request?**, explains that any approval still
waiting is withdrawn: the step reads **Skipped** and emailed approval links
stop working. Nothing has been paid, so nothing is reversed. Either way the
request reads **Cancelled**. An issued check is **voided** instead (below).

### Voiding an Issued Check

<!-- video: 8ik-void-check-vertical.mp4 -->
<!-- /video -->

> **Voiding a reimbursement check** puts its expense report back to **Approved**, takes its spending off the budget lines, and reopens the purchase request it claimed back, so the finance office can send another check. If the check had already gone to QuickBooks, the next export reverses exactly the entry it sent.

If a check needs to be voided after issuance (e.g., lost in the mail, payment cancelled):

1. Open the issued check request.
2. Select **Void Request**.
3. Confirm with **Void check**.

Only a finance manager (`finance.manage`) can void, and only a check that has
been issued. The confirmation names the request, amount and payee and asks
for no reason.

The check status changes to **Voided**, with the date and time it was voided. The amount is taken off the budget's spent total (which never goes below zero), and the check stays in the budget line's **Transaction History**, marked **Reversed**.

A **cash advance** cannot be voided once an expense report or a returned-cash entry is recorded against it: _"This cash advance has expense reports or returns recorded against it and cannot be voided"_. _(2026-12-01)_ This now holds even when the report or return is saved at the same moment as the void; before, that one could slip through.

> **Hint:** Voiding a check does not delete the record. The voided check remains in the system for audit trail purposes. If a replacement check is needed, create a new check request.

### Edge Cases

| Scenario                                        | Behavior                                                                                                               |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Issuing a check without entering a check number | Not permitted -- the check number is required                                                                          |
| A check number longer than 50 characters        | Refused, and the check is not issued _(2026-12-01; before, an error with no reason)_                                   |
| Voiding an advance with reports or returns      | Refused -- the reports and returns would point at money never paid                                                     |
| Voiding a check                                 | The budget spent amount is reduced by the check amount, floored at zero                                                |
| Duplicate check numbers                         | The system does not enforce unique check numbers -- it is the treasurer's responsibility to track physical check stock |
| Re-issuing a voided check                       | Create a new check request. The voided request remains as a historical record                                          |
| Check request with no budget selected           | The check can be issued, but no budget tracking occurs for the amount                                                  |
| Editing a check request after submission        | Only permitted in Draft or Submitted status                                                                            |

---

## Paying From a Grant

<!-- video: 04-chief-23-grant-finance.mp4 -->
<!-- /video -->

<!-- video: 17-treasurer-10-grants.mp4 -->
<!-- /video -->

When a grant the department was awarded pays for something, charge it on the
Finance request itself. Approval and payment then keep the grant's own page up
to date, so the grant's report and the treasurer's books show the same
spending. Do not also record it by hand on the grant.

**Required Permission:** anyone who can raise a request can charge a grant.

### Charging a request to a grant

<!-- video: 8jz-charge-to-grant-vertical.mp4 -->
<!-- /video -->

1. On **New Purchase Request** or **New Check Request**, or on a line of an
   expense report, open **Paid from grant**. It lists the department's open
   grants: those that are Awarded, Active or Reporting.
2. Choose the grant, then its line under **Grant budget line**. **Not paid
   from a grant** takes the charge off.
3. Save as usual.

- **Names only.** The lists show grant and line names, never amounts.
- **The grant line is the whole charge.** Choosing one clears and hides
  **Budget** and the restricted fund. A request is never charged to a grant
  line and a budget line or fund together; the server refuses _"Charge a grant
  line or a department budget line, not both"_ and _"Charge a grant line or a
  restricted fund, not both"_.
- **A grant without a line is refused.** Choosing a grant and leaving the line
  on **Choose a line** stops the save with _"Choose the grant's budget line,
  or choose Not paid from a grant"_ on the line box.
- **No box at all** when the department has no open grant (and the request is
  not already charged to one). If the list could not be loaded, the form says
  _"The open grants could not be loaded, so this cannot be charged to a grant
  right now."_ with **Try again**.
- **Not for a cash advance or a reimbursement check.** A cash advance's form
  has no grant box; the expense report that accounts for the advance carries
  the charges. A reimbursement check pays what its expense report owes, so its
  charges stay on the report's lines.
- A purchase request or check request charged to a grant shows **Paid from
  grant** with the grant and line on its page.

![New Purchase Request for a thermal imaging camera with Paid from grant set to Fire Prevention & Safety Grant and Grant budget line set to Thermal imaging cameras (4) (Equipment); the form has no Budget box](./images/11-35-paid-from-grant-picker.png)

### What happens on the grant

| When                                                                             | On the grant's budget line                                                                              |
| -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| The request is fully approved                                                    | The amount is **Reserved**: it lowers **Remaining** but is not spent yet                                |
| It is paid (purchase request marked paid, check issued, expense report paid)     | The reservation becomes spending, recorded on the grant as an expenditure linked to the Finance request |
| It is denied or cancelled after approval, or the payment is voided or taken back | Whatever was reserved or spent is undone                                                                |

A spending record that Finance wrote cannot be edited or deleted on the grant;
change the Finance request instead. See
[Spending Recorded by Finance](./12-grants-fundraising.md#spending-recorded-by-finance).

**When the grant closes.** Only Awarded, Active and Reporting grants take new
charges. A draft charged to a grant that has since closed can still be edited,
but submitting it is refused (for example _"AFG 2026 is closed and cannot take
new charges"_). A request already approved still gets paid and recorded.

### Over the grant's budget

Going over a grant is never refused: the money may already be committed. When
approving or paying would take the grant past its **Amount Awarded**, or a
line past its budget, the request's page, its row on the **Approvals** screen
and the dialog that pays it (**Mark Paid**, issuing the check, paying the
report) show _"Over a grant's budget. It can still be
approved and paid."_ with what is over, such as _"Budget line “Turnout gear”
would be $250.00 over its $5,000.00 budget."_ After a payment, the same kind of
warning appears as a notice.

**Members who cannot see grant figures** see one line instead: _"This request
is more than its grant line has left."_, with no dollar amounts. That is anyone
who holds none of `fundraising.view`, `finance.view`, `finance.approve` or
`finance.manage`, which includes a member who only raises requests. The grant's
balance is not theirs to read off a warning.

### Covering a Grant Overrun

<!-- video: 8ka-cover-grant-overrun-vertical.mp4 -->
<!-- /video -->

A purchase request or check request charged to a grant line can name a
department budget line to pay whatever the grant line cannot. The grant still
pays all it has left; the second line pays only the rest. The overrun is then
paid from money the department has, with the line's owner agreeing to it,
instead of leaving the grant over its budget.

**Required Permission:** anyone who can raise a request. The line you name
must be one you may charge, must have an owner, and must not be owned by a
position you hold.

1. On a purchase request or check request, choose **Paid from grant** and its
   **Grant budget line**, and enter the amount.
2. If the amount is more than the line has left, the form shows _"This request
   is more than this grant line has left. Add a second account to cover the
   difference."_ and a **Cover the difference from** box.
3. Choose a budget line, or leave it on **Choose a budget line** to send the
   request without a cover. Naming a cover is optional: a request over its
   grant is still never refused.
4. Save and submit as usual.

- **Yes or no, never a figure.** The form only learns whether the line is
  short, not by how much. If you change the amount so the line covers it, the
  box goes away and the cover you chose is cleared.
- **The list names lines, not amounts.** It shows the lines of the request's
  fiscal year you may charge, named as the **Budget** box names them (the
  category, with its station if it has one). Lines with no owner, and lines
  your own position owns, are left out, because someone else has to agree.
  Changing the fiscal year clears the choice.
- **Ten checks a day.** A member who cannot see grant figures may check one
  grant line ten times in 24 hours. After that the form shows, in small text,
  _"Too many checks on this grant line today. Save the request and Finance will
  review the amount."_ and no cover box; save the request without a cover.
  Members who can see grant figures are not limited. Every check is written to
  the audit log.
- **Not on expense reports or cash advances.** An expense line charged to a
  grant gets the warning but cannot name a cover. A cash advance has no grant
  box at all.
- **Change it only while it is a draft.** You can change or drop the cover on a
  draft. Once submitted, the request keeps the cover it was sent with: Finance
  has no way to send a request back to draft, and a refused cover denies the
  request.

**What happens after you submit.**

| When                                    | What happens                                                                                                                                                                                          |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Submitted                               | The line's owner is emailed and decides first, on **Approvals** (see [Cover approvals](#cover-approvals-budget-line-owners)). The request is **Pending Approval**; its approval chain has not started |
| The owner approves                      | The request goes to its normal approval chain                                                                                                                                                         |
| The owner denies                        | The request is denied, with the owner's reason on its page                                                                                                                                            |
| Fully approved                          | The split is fixed: the grant line reserves what it still has left, and the cover line is committed for the rest. If the cover line has too little left, the approval is refused as over budget       |
| Paid (marked paid, or the check issued) | The payment fills the grant's share first, then the cover's. A payment above the approved amount goes to the grant line, with the usual over-grant warning                                            |
| Cancelled, voided or denied             | Both lines go back to where they were. Cancelling while the owner has not decided closes the cover                                                                                                    |

If the grant line turns out to cover the whole amount by final approval, the
cover line is not charged at all.

**On the request's page.** Purchase and check requests with a cover show
**Covered by** and the line's name, with where the cover stands: _"Waiting on
the line's owner"_, _"Approved by the line’s owner"_, _"Refused by the line’s
owner: (reason)"_ or _"Closed when the request was cancelled"_. Once fully
approved, members who can see grant figures also see the split, such as
_"Grant $1,200.00 · Cover line $300.00"_; others see the line's name only.

**Claiming a covered purchase.** An expense report claiming a covered purchase
request carries the grant line only; you never see or edit the split. Paying
it divides the money between the two lines the same way the purchase was
divided. Submitting it checks the lines the approved split charges, so a claim
the cover line pays in full is not held up by a grant that has since closed.

**In the books.** The QuickBooks export writes a covered payment as two
transactions, one on each line's accounts. The budget-vs-actual report and the
cover line's transaction list count the cover's share against the cover line,
and the payments register names both lines. On the grant itself, only the
grant's share is recorded as spending.

![A member's New Purchase Request charged to a grant line for more than the line has left: the warning asking for a second account, and the Cover the difference from list open on the department's budget lines](./images/11-42-grant-cover-picker.png)

![An approved purchase request seen by the Treasurer: Paid from grant, and Covered by Equipment & Tools with Approved by the line’s owner and the split between the grant and the cover line](./images/11-44-covered-request-detail.png)

---

## Reimbursement Requests

A reimbursement request asks the department to approve a cost **before** you
spend the money, to be paid back later: EMT school tuition, a certification
course. The finance office sets up the kinds of reimbursement members may ask
for, each with its own rules, documents and approval route.

A request goes through four steps: the member files it, approvers decide it,
the member sends a **completion claim** once the course is done, and the
finance office pays it out in the stages its type sets.

**If you are not cleared to staff** _(2026-12-27)_. A department can choose to
stop reimbursement requests from members in that position. You are told _"Your
department does not take reimbursement requests from members while they are not
cleared to staff. Your profile says why you are not cleared."_ It is off to
start with. See
[What Each Reason Stops](./01-membership.md#what-each-reason-stops-2026-12-27).

**Approving a request sets its money aside, but does not pay it yet.** In an
active or closing year, approval holds the request's total on its budget line,
the way an approved purchase request does; a line without enough left refuses
the approval. In a **draft** year (next year's budget, still being planned),
approval holds nothing yet: the request is listed as a planned cost on that
year's **Budgets** page (_"$1,200 planned"_ under the line's Encumbered
figure, and a note above the table with the year's total planned) and is held
on its line when the year starts. A year cannot be
started while one of its lines is too small for the requests approved against
it; the message names the line and the requests, so raise the line or cancel a
request first. Cancelling an approved request gives its hold back.

The request's page says where its money stands under **Budget line**:
_"$1,200.00 is held on this line."_, or _"Planned for FY 2027: held on this
line when that year starts."_. As each payout stage is paid, its share leaves
the hold and becomes spending, so the amount held goes down. The line's
activity lists the request as **Reimbursement request**.

### Request Numbers

Reimbursement request numbers take the form **RR-YYYY-0001**, counted through
the budget year as other request numbers are.

### Setting Up Reimbursement Types (Treasurer)

<!-- video: 8iy-reimbursement-type-vertical.mp4 -->
<!-- /video -->

**Required Permission:** finance manager

Open **Finance**, then **Settings** and **Reimbursement Types**. Each type is a
card showing what it is **Paid from**, who it is **Approved by**, its
**Costs** and **Documents**, any limits, and how many requests were filed
under it. Select **Add type** and fill in:

| Field                          | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Name** (required)            | Such as "EMT school". Two types cannot share a name                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| **What it covers**             | Shown to members on the request form                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| **Offered to members**         | Untick to stop offering the type. Requests already filed keep it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| **Budget category**            | The category it is paid from                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| **Approval chain**             | **Default** uses the chain for reimbursement requests at the request's amount. Only a chain whose **Applies To** is Reimbursement Requests can be chosen                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| **Cost lines**                 | What a request is broken into, such as Tuition and Books. Tick **Required** on a line every request must price. Leave empty to let members name their own                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| **Preferred vendors**          | One per line                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| **Documents**                  | What a member attaches before submitting, such as a course syllabus or a price quote. **Required**, and **Only for other vendors** to ask for it only when the member names a vendor that is not preferred                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| **Completion questions**       | What the member answers once the course is done, such as "Passed the course" (**Yes or no**), "NREMT certified" (**Date**) or "Attendance %" (**Number**). Tick **Required** for one that must be answered, and **Proof** for one that needs a file, such as a certificate                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| **Completion deadline (days)** | Days after the course end date the member has to send the completion claim. The member is emailed 14 days before the last day; after it the approval lapses and what was set aside for it on the budget is released. Leave blank for no deadline                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| **Service commitment**         | Tick **Ask for a service commitment** to have the member agree to stay. Enter the **Months**, what they are **Counted from** (**The last payment**, **The course end date**, or **A date on the completion claim**, then the **Date question** whose answer starts them), **What the member agrees to**, and what leaving during the months repays (**If they leave during the months, they repay**: **Everything paid**, **A share for the whole months left**, or **A percent by when they leave**, with a tier per row: **Leaving before the end of month** … **repays** … %). Leaving before the months start always repays everything paid so far. A request keeps the words and rule the member agreed to, so changing them here applies only to requests submitted afterwards |
| **Training course**            | Optional. When a request of this type is approved, the member is put on this course as scheduled training, so it shows on their training page. The request never completes it, and no screen marks a scheduled record complete yet; see **Training** below. A course turned off later starts nothing                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| **Payout plan**                | How an approved request is paid. Each stage has a name, a share of the total in percent, when it is paid (**Once approved** or **Once completion is verified**) and who it pays (**The member**, **The vendor** or **Member or vendor**). The shares must add up to 100%. With no stages, the request is paid in one payment once completion is verified. For example: _Enrollment_, 50%, once approved, to the vendor; _Certification_, 50%, once completion is verified, to the member                                                                                                                                                                                                                                                                                             |
| **Eligibility**                | Limits on who may ask and how much (below)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |

Each limit is off until ticked. **When a request is over it** chooses **Stop it
being submitted** or **Let it through and tell the approvers**:

| Limit                                                  | The message a request over it gets                                                                                     |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------- |
| **Only members with these statuses**                   | "This type is open to Active, Probationary members only."                                                              |
| **Months of membership before a member may ask**       | "This type needs 12 months of membership; the member has 7." Membership is the member's credited service on the roster |
| **Most one request may ask for**                       | "One request of this type may ask for up to $1,500.00; this one asks for $2,000.00."                                   |
| **Most one member may ask for in a budget year**       | "A member may ask for up to $3,000.00 of this type in a budget year; $2,000.00 is already requested or approved."      |
| **Most requests one member may file in a budget year** | "A member may file 1 request of this type in a budget year; 1 already is requested or approved."                       |

The yearly limits count the member's other requests of the same type in the
same budget year that are pending approval, approved or paid, and the paid part
of one that lapsed or closed when the member left. Drafts, denied and cancelled
requests do not count.

Select **Add type** at the foot of the form to save it (_"Request type
added"_); the new type's card joins the list, in order of name. A type's
pencil opens the same form, saved with **Save type**.

Changing a type applies to its drafts when they are submitted. A type with
requests filed under it cannot be deleted (it shows no bin):
_"… filed under this type. Turn it off instead, so they keep the rules they
were filed under."_ Untick **Offered to members** instead. A draft of a type
no longer offered cannot be submitted (_"EMT school is no longer offered;
choose another type"_).

![Add a reimbursement type filled in for EMT school: budget category Training & Certification, cost lines Tuition (required) and Books, preferred vendor Oakville Community College, documents Course syllabus and Price quote with Price quote marked Only for other vendors, a 24-month service commitment repaid as a share for the whole months left, and two eligibility limits: 12 months of membership set to Let it through and tell the approvers, and $1,500.00 per request set to Stop it being submitted](./images/11-36-reimbursement-type-dialog.png)

### Asking for a Reimbursement (members)

<!-- video: 6-member-11-reimbursement.mp4 -->

> **Video:** [Reimbursement Requests](https://www.youtube.com/watch?v=PbjiMBjQvAk)

<!-- /video -->

<!-- video: 8by-reimbursement-vertical.mp4 -->

> **Short:** [Ask Before You Pay for That Class](https://www.youtube.com/shorts/sT4Vp-RxKCU)

<!-- /video -->

**Required Permission:** every member can raise one

1. Open **Finance > Reimbursement Requests** (members who only raise requests
   see **My Reimbursement Requests**) and select **New Reimbursement
   Request**.
2. Choose the **Request type**, the **Budget year** ("The year whose budget
   pays it back. Choose next year's for a course that will be paid for
   then."), a **Title**, the **Vendor or school**, and **Starts** / **Ends**
   if it is a course or event. The vendor box suggests the type's preferred
   vendors and names the documents another vendor would need. If the year has
   more than one budget line for the type (one per station, say), choose the
   **Budget line** it comes out of; with one line it is used for you.
3. Under **Costs**, enter an amount for each of the type's cost lines (or
   **Add a cost** of your own, if the type lists none), and say **Why it is
   needed**.
4. Select **Save draft**. The request opens on its page.
5. Under **Files**, choose **What it is** and **Attach a file** (a PDF or a
   photo, up to 20 MB) for each document the type asks for.
6. Select **Submit for Approval**.

If no type is set up yet, the form says _"No reimbursement types are set up
yet"_. A draft can be edited with **Edit** until it is submitted.

**Before this can be submitted.** While a draft is missing something, **Submit
for Approval** is disabled and the page lists what to do: _"Attach (document)."_,
_"Edit the request to enter an amount for (cost line)."_, a cost line the type
no longer lists, and the message of any limit set to stop a request. A limit
set to tell the approvers is listed under _"Its approvers will be told:"_; once
submitted, the request keeps that list under _"When it was submitted, its
approvers were told:"_.

![A member's draft reimbursement request for an EMT-Basic course, $2,000.00. Before this can be submitted: lists Attach Course syllabus and that one request of this type may ask for up to $1,500.00 while this one asks for $2,000.00; Submit for Approval is disabled, and the Files section below has nothing attached](./images/11-37-reimbursement-request-blocked.png)

**Service commitment.** If the type asks for one, the draft shows how long you
agree to stay, from when, and the department's words. Tick **I agree to this
service commitment.** before **Submit for Approval**; until then the page lists
_"Read the service commitment and tick that you agree to it."_ Only you can
agree, so a finance manager can edit your draft but cannot submit it for you.
If the words change while you have the page open, submitting is refused
(_"The service commitment has changed since you opened this request…"_);
reload and read them again. Once submitted, the request shows what you agreed
to and when, and once the event it counts from has happened, the dates it runs
between. It also says what leaving repays: everything paid so far if you leave
before the months start, the type's share of it during them, and nothing after
they end.

**Training.** If the type names a training course, the request's page says
_"Approval adds (course) to the member's training as scheduled."_ Once it is
approved it reads _"(course), scheduled on the member's training record."_,
with **See my training** for you. The request never
completes the course. No screen marks a scheduled record complete yet, so the
credit arrives as a second record: when the training officer finalizes the
class, or when you send it in with **Submit Training**. The training officer
then voids the scheduled one.

**Leaving during a commitment.** If your membership is dropped, or you retire
or are archived, before the months end, the next morning the request closes
(**Closed: member left**). Anything not yet paid is cancelled, and the finance
office is emailed what you owe back. You are not emailed; the finance office
contacts you. Leave and suspension do not count as leaving.

**Withdrawing.** **Withdraw Request** closes your draft (_"Withdraw this
request?"_). After submitting, **Cancel Request** closes it for good, while it
is pending or approved: any approval still outstanding is withdrawn and
emailed approval links stop working. File a new request to ask again. A
finance manager can cancel anyone's.

**Files.** You can attach more files while the request is pending approval.
A file can be removed only from a draft; once submitted, the request keeps the
files it was decided on, and Documents refuses to delete such a file.

### Claiming the Course Is Done (members)

<!-- video: 8ix-course-completion-vertical.mp4 -->
<!-- /video -->

Once your request is approved and the course is over, open the request. Its
**Completion** section asks the type's questions.

1. Answer each question. One marked with **\*** must be answered.
2. For a question that says _"Attach proof for this under Files."_, go to
   **Files**, choose that question under **What it is** and **Attach a
   file**. Until every such file is attached and every required question is
   answered, **Send completion claim** is disabled and the section lists what
   is left under _"Before you can send the claim:"_ (_"Attach proof for
   (question)."_, _"Answer (question)."_). Proof can be removed and attached
   again until the claim is sent.
3. Select **Send completion claim**.

The finance office is emailed to check it. While it waits, the section says
_"waiting for the finance office to verify it"_ and shows your answers. Once
it is verified you are emailed _"Completion claim verified"_ and the section
reads **Verified** with the date. If it is sent back, you are emailed
_"Completion claim sent back"_ with the reason, the section shows _"Your last
claim was sent back:"_ with it, and your answers are filled in again to fix
and send.

A finance manager can also send the claim for a member, for example from a
certificate the member handed in. That works only while another finance
manager can check it, because nobody verifies a claim they sent.

![The Completion section of a member's approved reimbursement request: the deadline to send the claim, Did you pass the course? answered Yes, a certification date marked Attach proof for this under Files, and a box listing the missing proof above the disabled Send completion claim button](./images/11-40-reimbursement-completion-claim.png)

### Getting Paid (members and finance managers)

<!-- video: 8kb-reimbursement-payouts-vertical.mp4 -->
<!-- /video -->

An approved request's page has a **Payouts** section listing each stage of
the type's payout plan, its amount, when it is paid, who it pays and where it
stands:

| Shows                                       | Means                                                                                                                |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| **Ready to pay**                            | It can be paid now                                                                                                   |
| **Waits for the verified completion claim** | The stage is paid once completion is verified, and that has not happened yet                                         |
| **Waits for its fiscal year to start**      | The request is planned against next year's budget; nothing is held to pay it from until that year starts             |
| **Being paid**                              | An expense report or check request for it is under way, with its number                                              |
| **Paid**                                    | Paid, with the date                                                                                                  |
| **Not payable**                             | The request lapsed before this stage was paid; a stage paid earlier reads Paid. A cancelled request lists no Payouts |

The report's or check's number is a link for anyone who may open that
record: the member and finance managers for an expense report, finance
readers for a check request, and that record's own approvers. Others see only
that the stage is being paid.

- **Paid to you:** select **Claim this payment** on a stage that is ready. An
  expense report opens with one line for the stage's amount on the request's
  budget line. Attach your receipt and submit it; it is approved and paid by
  check like any expense report. It cannot ask for more than the stage.
- **Paid to the school or vendor** (finance managers): select **Pay the vendor
  by check**. A check request to the request's vendor opens for the stage's
  amount; attach the invoice and submit it as any check request.

Each stage can have one report or check at a time. When every stage is paid
and the completion claim is verified, the request shows **Paid**. If the type
pays a stage only to the vendor, name the vendor or school before you submit
the request. Once any stage is paid, or a submitted report or check is paying
one, the request can no longer be cancelled (a draft one does not stop it).
Every stage is paid from the request's own budget year for now.

> **Pay or cancel approved requests before you lock their year.** An approved
> reimbursement request does not stop the lock, but once its year is locked
> none of its stages can be paid, and one holding money on its line can no
> longer be cancelled, so the hold stays there. See [Closing and Locking a Fiscal
> Year](#closing-and-locking-a-fiscal-year).

![The Payouts section of a member's approved request: Enrollment, once approved, to the vendor, Being paid by a linked check request, and Certification, once completion is verified, to the member, Ready to pay with a Claim this payment button](./images/11-41-reimbursement-payouts.png)

### The Completion Deadline

<!-- video: 8kk-completion-deadline-vertical.mp4 -->
<!-- /video -->

If the request type sets a **Completion deadline**, an approved request's
**Completion** section says _"Send the completion claim by …, or the approval
lapses."_ The date is the course end date plus the type's days, fixed when the
request is approved. A request with no **Ends** date has no deadline. You are
emailed _"Completion claim due soon"_ 14 days before it.

Sending the claim by that day meets the deadline, even if the claim is sent
back for a fix afterwards. If no claim is sent by then, the next morning the
request shows **Lapsed**: what was set aside for it on the budget is released,
anything already paid stays paid, and you are emailed _"Reimbursement approval
lapsed"_. A lapsed request cannot be claimed or paid; file a new one. The
check runs once a day, in the morning. A request with a payment under way, or
in a locked year, is left alone and checked again the next day. Once the date
has passed, **Send completion claim** is no longer offered, even before the
request shows **Lapsed**: the **Completion** section says _"The last day to
send the completion claim was …. No claim can be sent now, and the approval
will lapse unless the finance office extends the deadline."_ Completion proof
can no longer be attached or removed then either.

**Finance managers** can select **Extend deadline** on the request before a
claim is sent, choose a **New last day** and give a **Reason**. The new day
must be later than the current one and after today. The member is emailed
again 14 days before the new day, and the section shows _"Extended"_ with the
date and the reason. You cannot extend the deadline on your own request.

### Verifying a Completion Claim (finance managers)

<!-- video: 8jd-verify-completion-vertical.mp4 -->
<!-- /video -->

**Required Permission:** finance manager

The email _"Completion claim to check"_ links to the request. Check the
answers and the files marked **Completion proof**, then select **Verify
claim**, or **Send back** and say **What needs fixing**, which the member is
emailed. You cannot verify or send back your own claim, or a claim you sent
for a member; another finance manager must. If the member claims again while
you have the page open, your decision is refused: reload the request and
review the new claim.

### Deciding a Reimbursement Request (approvers)

<!-- video: 8ja-decide-reimbursement-vertical.mp4 -->
<!-- /video -->

A submitted request goes to the type's approval chain, else to the department's
chain for reimbursement requests at its amount; with no chain it waits to be
decided by hand. It appears on the **Approvals** screen and in approval emails
like any other request, and the department's second-approver rule applies.
The request's page shows its costs, files, approval timeline, any limit
warnings, and the member's other reimbursement requests in the same budget
year.

1. Open **Finance Administration > Approvals** (it lists the request for an approver with
   `finance.approve`), or the link in the approval email, and select the
   request's title.
2. Read what the member asks for: the **Vendor or school**, **Starts** and
   **Ends**, each line under **Costs**, **Why it is needed**, the **Files**
   attached, any limits listed under _"When it was submitted, its approvers
   were told:"_, and the member's other requests this budget year.
3. Under **Approval Timeline**, the box says who the step is waiting on; when
   it is you, it says _"You can approve or deny this step."_ Select
   **Approve**, add **Notes** if you like (they are shown on the timeline),
   and select **Approve** again (_"Approved"_). **Deny** asks for a
   **Reason**, which is saved on the request and emailed to the member.

A request no chain applies to says _"No approval chain applies to this
request. Approve or deny it here."_ instead, with its own **Approve** and
**Deny**.

Once its last step is approved, the request reads **Approved**: its total is
held on its budget line (or planned, in a draft year), its payout stages are
set out, its completion deadline (if its type sets one) is fixed, the
member is put on the type's **Training course** (if it names one) as scheduled
training (one they already have for that course is used, not a second), and the
member is emailed _"Reimbursement request approved"_. An approver cannot
change what is asked for; to ask for a different amount, deny it with a
reason and the member files a new request.

### Recording a Repayment (Treasurer)

When a member leaves during a service commitment, finance managers are emailed
_"Repayment due: …"_ the next morning, and the request reads **Closed: member
left**. Its **Repayment** section says when they left, what they owed back and
what is still owed. What is owed is worked out on what was actually paid, by
the type's rule. If nothing is owed but unpaid stages were cancelled, the email
is _"Member left during commitment: …"_ instead, and there is no **Repayment**
section. That email says whether nothing had been paid, or the rule asks for
nothing back on what was. A request with a payment under way is left open and checked again the
next morning.

- **Record a repayment**: the **Amount repaid** (no more than is still owed),
  the day it was **Received on** (not after today), and if you like **How it
  was paid**, a **Reference** and a **Note**. Each entry lowers what is owed.
- **Waive the rest**: a **Reason** is required. It writes off everything still
  owed and settles the repayment.

You cannot record against a request that pays you. If someone else recorded
an entry while you had the page open, yours is refused
(_"What is owed has changed since you opened this request…"_); reload and
check before recording again. Repayments do not go into the QuickBooks export.

---

## Cash Advances

<!-- video: 17-treasurer-07-pay-members.mp4 -->
<!-- /video -->

A cash advance is money the department gives a member **before** an expense (travel to a conference, a supply run) instead of reimbursing them afterwards. The IRS lets the department do this tax-free only if the member accounts for the money: receipts within 60 days of each expense, and anything not spent handed back by the advance's **deadline**. What is left after that may have to be reported as the member's wages.

The deadline follows one of the IRS's two methods, which your department chooses:

- **Fixed date** (the default): **120 days after the check**.
- **Quarterly statements**: at the end of each calendar quarter after the check (March 31, June 30, September 30, December 31), the member is emailed a statement of what is still outstanding. The deadline is **120 days after the first statement**. Later statements are reminders; they do not move it.

An advance keeps the method in force on the day its check was issued, so changing the setting never moves the deadline of an advance already paid out.

### Asking for an Advance (members)

<!-- video: 8iv-cash-advance-vertical.mp4 -->
<!-- /video -->

1. Go to **Finance › Check Requests** and select **New Check Request**.
2. Tick **This is a cash advance to me**. The payee is filled with your name, and the budget and fund disappear: an advance is not charged to a budget until you report what you spent.
3. Enter the amount, the fiscal year and the purpose, then **Save draft** and **Submit for Approval**.

It is approved and issued like any check. The Treasurer cannot issue a check to themselves; another officer does.

> **Hint:** You cannot submit a new advance while one of yours is **past its deadline and not fully accounted for**. The form warns you, naming it. Reimbursements and other requests are not affected.

### Raising an Advance for a Member (Treasurer)

<!-- video: 8jr-advance-for-member-vertical.mp4 -->
<!-- /video -->

The finance office can raise an advance on a member's behalf, for example, for a member who is travelling and cannot fill in the form.

1. Go to **Finance › Check Requests** and select **New Check Request**.
2. Tick **This is a cash advance**, then choose the member under **Advance for**. The payee changes to the member's legal name.
3. Enter the amount, the fiscal year and the purpose, then **Save draft** and **Submit for Approval**.

The member **holds** the advance: it is paid to them, they account for it, its statements are emailed to them, and an overdue advance of theirs stops this one being submitted. The advance's page shows **Raised by** you **for** the member. Because you raised it, you **cannot approve it or issue its check**; another officer must, just as the member cannot. Where the approval step waits on you, the page gives the reason in place of **Approve** and offers only **Deny**; once someone else approves it, no **Issue Check** appears for you. Only current members of the department (active or probationary) are offered.

### Choosing the Deadline Method (administrator)

**Finance › Approval Chains › Cash advance deadline** shows the method in force and, for a settings administrator (`settings.manage`), lets you change it between **Fixed date** and **Quarterly statements**. The change applies to advances issued afterwards.

### Accounting for an Advance (members)

<!-- video: 8iw-account-advance-vertical.mp4 -->
<!-- /video -->

When you have spent the money, create an expense report as usual and choose the advance under **Accounts for a cash advance** (it appears only when you have one open). Attach every receipt and submit.

- The report is taken off what you owe on the advance as soon as you submit it, while it still waits for approval. If it is denied or cancelled, that amount is owed again. If you spent **more** than the advance, the rest is reimbursed to you as usual.
- If you spent **less**, hand the rest back to the Treasurer, who records it.
- You can split an advance over several reports. Once it is fully accounted for, a further report against it is refused; submit it as an ordinary reimbursement.

Once its check is issued, the advance's own page (open the check request) shows **Accounting for this advance**: what was advanced, what your reports cover, what you returned, what is outstanding and the date it is due by. Under the quarterly-statement method it also lists the **Quarterly statements**: each quarter's date, the date to account for it by, when it was emailed and what it listed, and the next one coming.

### Recording Returned Cash (Treasurer)

<!-- video: 8iw-account-advance-vertical.mp4 -->
<!-- /video -->

1. Open the advance (its check request).
2. Select **Record returned cash**. The amount is filled with what is outstanding; change it if they returned less.
3. Choose the day, the method and any reference, then **Record return**.

The member who owes the advance cannot record their own return. A return entered by mistake can be removed with the bin icon until a QuickBooks export has included it.

_(2026-12-22)_ A return cannot be removed while a QuickBooks export is being made, because the file may already include it. Wait for the export to finish, then try again; if the export included the return, it can no longer be removed.

**Finance Administration › Reports › Cash advances** lists every advance not yet fully accounted for, who has it, when it is due and which are overdue, with a CSV.

### Connecting QuickBooks Online

**Required Permission:** finance manager (viewing the connection: finance viewer)

Instead of downloading and importing files, you can connect the department's QuickBooks Online company. Payments then go to QuickBooks by themselves, as **expenses to their vendors**, so they appear on each vendor's record and its 1099 report, which imported journal entries may not.

The **QuickBooks Online connection** card is at the top of **Finance › QuickBooks Export**. If it says **Not configured on this server**, your system administrator has to register the department's app with Intuit first (see `docs/FINANCE_MODULE.md`, "QuickBooks Online connection"); until then use the export as described above.

1. Select **Connect to QuickBooks**. Sign in to QuickBooks, choose the company, and allow access. You come back to the same page, which says **Connected**.
2. Check **Post payments made on or after**. It starts at the moment you connected, so payments already in your books are not sent again; earlier payments stay on the export file. Change it and select **Save date** if needed.
3. From then on, every five minutes, each paid purchase request, issued check and paid expense report is posted to QuickBooks, to the expense account and paid-from account on this page. **Post now** sends them straight away.

What each payment shows, on the card and on its own detail page under **QuickBooks Online**:

| Status                     | Meaning                                                                                                                         |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| **Waiting to post**        | It goes with the next run                                                                                                       |
| **Retrying**               | QuickBooks could not be reached or was busy. It is tried again automatically (the time is shown), and it will not be duplicated |
| **Accepted by QuickBooks** | QuickBooks recorded it; its QuickBooks number is shown                                                                          |
| **Refused by QuickBooks**  | QuickBooks (or this page) said why. Fix it, then select **Send again**, or let it go in the next export file instead            |
| **Sent in a CSV file**     | An export file carried it, so it is not posted as well                                                                          |

Things to know:

- **How each payment appears in QuickBooks.** An issued check is a QuickBooks **check** with its check number (the request number is in its private note). A payment from a category paid from a QuickBooks **credit card** account is a **credit card expense**. Anything else, paid from a **bank** account, is an expense. A check from a credit card account, or any payment from an account that is neither a bank nor a credit card, is refused; export it in the file.
- **A check number QuickBooks already has is refused.** QuickBooks says so on the posting. Check whether someone already entered that check in QuickBooks by hand before you send it again or export it, so it is not recorded twice.
- **A purchase request needs a vendor.** One with none is refused until you add it. A vendor QuickBooks does not have is created under the name on the request (for an expense report, the member's name). If QuickBooks has a customer or employee with that name, the posting is refused and says so.
- **Some payments still go in the file:** cash advances, expense reports that account for one, dues, returned advance cash and voided checks. If the department uses any of these, keep exporting them.
- **A posted check that you void here is not voided in QuickBooks.** Void it there as well.
- **Reconnect required** means QuickBooks no longer accepts the connection, for example, access was removed in QuickBooks, or the server's QuickBooks setting changed. (The connection is renewed automatically, so a quiet spell does not end it.) Select **Reconnect to QuickBooks**; nothing is lost while it waits.
- **Disconnect** stops posting. Payments still waiting go back to the export file; what QuickBooks accepted stays there.

> **Hint:** Try it with an Intuit sandbox company before connecting your real books. Your administrator chooses which one the server connects to.

### Edge Cases

| Scenario                                                     | Behavior                                                                              |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------- |
| An expense report against an advance is denied               | It stops counting; that part of the advance is owed again                             |
| A report waiting for approval                                | It already counts: submitting it is what accounts for the money                       |
| Returning more than is outstanding                           | Refused                                                                               |
| Voiding an advance a report or return already counts against | Refused. Void only an advance nothing has been recorded against                       |
| Changing which advance a report accounts for                 | Only while the report is a draft                                                      |
| An advance and the budget                                    | The budget is charged when the expense report is paid, not when the advance is issued |
| An advance issued on the last day of a quarter               | Its first statement is the **next** quarter's end, not that day                       |
| The department changes the deadline method                   | Advances already issued keep theirs; new ones take the new method                     |
| The Treasurer raised the advance for a member                | The Treasurer cannot approve it or issue its check                                    |
| An advance still outstanding at year-end close               | Listed in the lock dialog, but does not stop the lock                                 |

---

## Dues & Assessments

<!-- video: 17-treasurer-09-dues.mp4 -->
<!-- /video -->

**Required Permission:** finance viewer (to view), finance manager (to create schedules and manage payments)

Open **Finance Administration > Dues** (the **Dues** area tab) to manage member dues
and assessments: annual dues, quarterly assessments, equipment fees, or any
other recurring charge.

A finance manager gets **New schedule**, **Edit schedule**, **Generate dues**,
**Record payment**, **Waive**, **Reverse waiver**, **Mark exempt**, **Remove
exemption** and each member's **Payment history**. Members are listed by name. A finance viewer who is not a finance
manager sees the list (their own dues only) and the payment history, and none
of the buttons.

### Dues Schedules

<!-- video: 8jh-retire-dues-schedule-vertical.mp4 -->
<!-- /video -->

A dues schedule defines the terms of a recurring fee:

| Field         | Description                                                                                    |
| ------------- | ---------------------------------------------------------------------------------------------- |
| **Name**      | Description of the dues (e.g., "Annual Membership Dues", "Q1 Assessment") (max 200 characters) |
| **Amount**    | The amount each member owes per period (must be greater than zero)                             |
| **Frequency** | How often dues are collected (see table below). It cannot change once members have been billed |
| **Due Date**  | When the first period is due. Later periods fall due on the same day of the month              |
| **Active**    | Whether the schedule is in use. Shown on Edit only; an inactive schedule cannot generate dues  |
| **Notes**     | Optional notes about the schedule                                                              |

_(2026-11-06)_ Four more fields decide who is billed and what lateness costs:

| Field                   | Description                                                                                                                 |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| **Grace period (days)** | How many days after the due date a member may still pay without the late fee. Default 30                                    |
| **Late fee**            | Added once to dues still owing when the last day of the grace period has ended. Blank charges no fee                        |
| **Fiscal year**         | Optional. Every period billed must fall due inside it, and dues cannot be generated once the year is closing or locked      |
| **Applies to**          | The membership types (the department's membership tiers) billed by **Generate dues**. Tick none to bill every active member |

Members may pay **on the due date itself**. Dues with nothing paid show as
Overdue from **the day after**, once the due day has ended in the department's
time zone; part-paid dues stay Partial. The overdue email goes out that day or
later. The grace period counts days after the due date: with 30 days, dues due
September 1 can be paid through October 1 without the fee, and a grace period
of 0 adds the fee from the day after the due date. _(2026-12-22)_ Before, dues
read Overdue from the start of the due date, and the fee came a day earlier.
If you set due dates a day late to allow for that, set them back.

The late fee is added by a daily check: the member's amount due grows by the
fee, the dues record notes it, and it is never added twice. Changing the fee
later does not change a fee already added.

> **Schedules set up before 2026-11-06** keep working as they did (billing
> every active member, with no late fee) until you save them. **Edit
> schedule** says so above the fields; saving applies what they show. A late
> fee is then added only where the grace period ends after the save, never for
> lateness that had already happened.

### Frequencies

| Frequency       | Period                               |
| --------------- | ------------------------------------ |
| **Annual**      | Once per year                        |
| **Semi-Annual** | Twice per year (every 6 months)      |
| **Quarterly**   | Four times per year (every 3 months) |
| **Monthly**     | Every month                          |

### Creating a Dues Schedule

<!-- video: 8il-dues-schedule-vertical.mp4 -->
<!-- /video -->

**Required Permission:** finance manager

1. Open **Finance Administration > Dues**.
2. Select **New schedule**.
3. Enter the name, the amount per member, the frequency (Annual unless you
   change it) and the due date, and check the grace period, which starts at
   30 days. Optionally add a late fee, the fiscal year, the membership types
   it applies to, and notes. _(Corrected 2026-12-22: this guide listed the
   grace period as optional; it is required, filled in with 30.)_
4. Select **Create schedule**. The new schedule is selected, and it is active,
   so **Generate dues** is ready; it has billed nobody yet.

To change a schedule, select it and select **Edit schedule**, then **Save
schedule**. A new amount or due date applies to dues generated afterwards
only; dues already generated keep theirs. A new grace period or late fee
does reach dues already generated that still owe and have not been charged
the fee. _(Corrected 2026-12-22: this guide said every change applies to dues
generated afterwards only.)_ Untick **Active** to retire a schedule; it stays
in the list, marked inactive, with its dues records, and **Generate dues** is
turned off until you tick **Active** again. Dues already generated are still
owed and can still be paid, but no late fee is added to them and no dues emails
go out _(2026-12-26; both used to continue)_. A late fee added before you
retired the schedule stays. If you tick **Active** again, the emails and late
fees start again from that day: dues whose grace period ended while the schedule
was retired are not charged the fee.

### Generating Member Dues

<!-- video: 8if-generate-dues-vertical.mp4 -->
<!-- /video -->

After creating a schedule, you need to generate individual dues records for each member:

1. On the **Finance Administration > Dues** page, select the dues schedule.
2. Select **Generate dues**.
3. Check the **Period to bill**. It opens on the period being collected now,
   and shows when that period is due and how many members it has billed.
4. Select **Generate dues**.
5. The Logbook bills every active member the schedule applies to (every
   active member if no membership type is ticked) who does not already have
   dues for that period. A member who already has them is skipped. _Active_
   means an account status of Active or Probationary, so members on a leave and
   members not cleared to staff are billed _(2026-12-29)_. Suspended members are
   not. To excuse one member, see [Marking a Member Exempt](#marking-a-member-exempt).
6. Each new record is for the schedule's full amount, due on the period's due
   date. It is **Pending**, or **Overdue** if that date has passed.
7. A message reports how many members were billed, or that everyone already had
   dues for that period.

_(2026-12-23)_ One schedule covers every period: a quarterly schedule is billed
again each quarter, and an annual one each year. The Logbook does not do this
by itself. Before, a schedule billed each member once and you made a new one
for the next period.

- You can bill any period up to the one after the last you billed, or the next
  one due, whichever is later. A quarter you missed can still be billed.
- With a **fiscal year** on the schedule, only periods due inside that year are
  offered. For the next year, make a new schedule, or edit this one's
  due date and fiscal year together.
- A member who was **Exempt** in the period before starts the new one Exempt,
  with the same reason, when an officer marked them. Select **Remove exemption** if they now owe dues. A
  waiver covers its own period only.
- To charge a different amount, edit the schedule before you bill the period.
  Dues already billed keep their amount.

> **Hint:** Run **Generate dues** at the start of each period, and again when someone joins. Running it again for a period never bills anyone twice.

### Member Dues Statuses

<!-- video: 8kl-dues-statuses-vertical.mp4 -->
<!-- /video -->

| Status      | Description                                                                                      |
| ----------- | ------------------------------------------------------------------------------------------------ |
| **Pending** | Payment is expected but not yet received                                                         |
| **Paid**    | The full amount has been received                                                                |
| **Partial** | Some, but not all, of the amount has been received. The rest is tracked                          |
| **Overdue** | The due day has ended with nothing paid. Partial stays Partial (see below)                       |
| **Waived**  | The dues have been waived by an officer (e.g., financial hardship, service credit)               |
| **Exempt**  | An officer marked the member exempt from these dues (e.g., a Life member). They owe nothing more |

_(2026-12-22)_ Dues turn **Overdue** at the department's midnight after the
due date, so a member may still pay on the due date itself: a record due today
reads **Pending** until midnight, and one due yesterday reads **Overdue**. The
page reads the status as of now, so it does not wait for the daily check that
stores it. A part-paid record stays **Partial** after its due date, with the
rest still owed. _(Corrected 2026-12-22: this guide said a daily check moves
Pending to Overdue.)_

_(2026-10-19)_ The **overdue dues** number on the dashboard's finance tile uses
the same rule as this page: Overdue records, plus Pending records past their due
date with nothing paid. A Partial record is not counted, because it shows as
Partial here. Before, the tile counted part-paid records too and read higher than
the list it links to.

### Recording Payments

<!-- video: 8n-duplicate-payment-vertical.mp4 -->

> **Short:** [Recording a Dues Payment Twice Won't Charge Twice](https://www.youtube.com/shorts/NEStXQ0xMKo)

<!-- /video -->

**Required Permission:** finance manager

1. On the **Finance Administration > Dues** page, find the member's dues record. **Record payment** is offered while the dues are Pending, Partial or Overdue.
2. Select **Record payment**. The amount is prefilled with what is still owed.
3. Adjust the **amount received** (must be greater than zero), and optionally choose a **method** and enter a **reference** (check number, receipt number) and **notes**.
4. Select **Record payment**.

If the amount is more than the member still owes, you are asked first. Confirming
records what is owed against the dues and the rest as a **donation** from the
member, under no campaign, in **Fundraising**. A donor record is created for the
member if they do not have one. If their dues are already paid, the whole amount
is the donation. Choose **Change the amount** to go back instead.

![Record the extra as a donation? after entering $150.00 for a member who still owes less: the amount over what they owe is recorded as a donation from them and the rest against their dues, with Change the amount and Record with donation](./images/11-31-dues-overpayment-donation.png)

Every payment is recorded as its own entry in the member's payment history. The
amount paid shown on the dues record is the **sum of that history**, so if the
total reaches or exceeds the amount due the status changes to **Paid**, and if it
is between zero and the amount due it changes to **Partial**.

Two consequences worth knowing:

- **Entering a payment twice does not charge the member twice.** If you supply a
  transaction reference (check number, receipt number) and that reference has
  already been recorded against these dues, the second submission is ignored and
  the record is returned unchanged. A double-clicked Save, or a form resubmitted
  after a slow connection, is safe.
- **Cash with no reference is never treated as a duplicate.** Two $20 cash
  payments on the same evening are two payments. If you want the system to be
  able to spot a duplicate, give the payment a reference.

You do not need to re-enter the payment method or notes from an earlier
installment. Leaving them blank records this payment without them; the earlier
payment keeps what it said.

**You cannot record a payment against your own dues.** Settling dues is a money
movement, so, like waiving them, it needs a second person: another finance
manager records it, and yours is refused with a message saying so. This is a
same-person check only: any finance manager may record a payment for any other
member.

#### Dues paid through Zeffy

If the department sells memberships through Zeffy and that Zeffy campaign is
linked to a dues schedule, members' payments come in from Zeffy but are **not
credited by themselves** _(2026-11-21)_. Anyone paying can type any member's
email, so each payment waits as **Awaiting confirmation** under **Grants &
Fundraising → Zeffy** until a treasurer selects **Confirm member** and chooses
whose dues it pays. The payer's email only suggests a member; a parent paying
for a junior member can be credited to the junior.

Once confirmed, the payment settles that member's oldest open dues on the
schedule and follows the rules above: an overpayment is credited only if the
treasurer ticks the box to record the extra as the member's donation, you
cannot confirm a payment onto your own dues, and the same Zeffy payment is
never credited twice. In **Payment history** it shows the method **zeffy**, a
reference starting `zeffy:`, and the treasurer who confirmed it as the one who
recorded it. Payments credited automatically before 2026-11-21 show no officer.

A payment that Zeffy later refunded is not changed here either. It waits under
**Grants & Fundraising → Zeffy** for the treasurer. Linking a campaign to dues
needs both finance permissions as well as **Manage fundraising**; confirming a
payment needs **Manage budgets, fiscal years, categories, and process
payments**. See
[Confirming a dues payment](./12-grants-fundraising.md#confirming-a-dues-payment).

### Payment History

<!-- video: 8jy-dues-payment-history-vertical.mp4 -->
<!-- /video -->

**Required Permission:** finance viewer for your own dues; finance manager for
any member's _(corrected 2026-12-22)_

Click the history icon on a member's row to open **Payment history**: the full
list of payments received against those dues, oldest first -- amount, method,
reference, notes, when it was received and **who recorded it** _(2026-11-06)_.
A payment shows no recorder if the officer's account was permanently deleted
or if it is a Zeffy payment credited before 2026-11-21; a Zeffy payment since
then names the treasurer who confirmed it. _(Corrected 2026-12-22: this guide
said a deleted officer reads "a former member"; deleting the account clears
the link, so nothing is shown.)_ The dues record itself shows only the running
total and the most recent payment's detail, so the history is where you go to
answer "what did they actually pay, and when?"

A finance viewer who is not a finance manager sees only their own dues on the
Dues page, so the history they can open is their own.

This matters at audit time: the summary figure alone cannot show that a $100
balance was three separate installments, or, by its check number, which of
them was the check that bounced. A payment cannot be edited or removed, only
reversed.

### Reversing a Payment

**Required Permission:** finance manager _(2026-12-26)_

When a check bounces, or money is refunded, take the payment back off the
member's dues:

1. On the member's row, open **Payment history**.
2. Next to the payment, select **Reverse payment**.
3. Enter a **reason** (required), such as "Check returned unpaid".
4. Select **Reverse payment**.

The payment stays in the history, crossed out and marked **Reversed**, with who
reversed it, when and why. It no longer counts in the amount paid, so the dues
go back to **Pending**, **Partial** or **Overdue** and the member owes the money
again. If the grace period has ended, the daily check then adds the schedule's
late fee, unless it was already added once.

- **The member sees the reversal and the reason** on **My Dues**. No email is
  sent about it, so tell them yourself.
- **A reversal cannot be undone.** If you reversed the wrong payment, record it
  again. A reference used by a reversed payment is refused on the same dues, so
  give the new one a slightly different reference.
- **Only a whole payment is reversed.** For a partial refund, reverse the
  payment and record the part that was kept.
- **You cannot reverse a payment on your own dues.** Another finance manager
  does it.
- **Dues that are waived or exempt stay that way.** The money stops counting as
  paid, but nothing becomes owed again.
- **A donation made from an overpayment is separate.** If part of the check was
  recorded as a donation, change that donation in Fundraising too.
- **QuickBooks:** a payment already exported gets a matching entry the other way
  round in the next export for the day it was reversed. See
  [Dues Payments](#dues-payments).

### Waiving Dues

<!-- video: 8ic-waive-dues-vertical.mp4 -->
<!-- /video -->

**Required Permission:** finance manager

To waive a member's dues:

1. Find the member's dues record (it must still be owing: **Pending**,
   **Partial** or **Overdue**).
2. Select **Waive**.
3. Enter a **reason** for the waiver (required).
4. Select **Waive dues**.

The record is marked **Waived**, with who waived it, when, and the reason. You cannot waive your own dues; the request is refused and the message says so.

The member sees the reason. Their **My Dues** page shows the record as
**Waived**, nothing still owed, and "Waived:" followed by your reason, so
write it for them to read.

Money already paid on a **Partial** record stays paid and stays in
**Collected**; only the unpaid rest counts as waived.

Dues can be waived only once. If another officer waived them first, yours is
refused with "These dues are already waived." The first waiver keeps its
officer, date and reason. To record a different waiver, reverse the first one
and waive again.

Once dues are waived, **payments against them are refused.** They are not
owing, so recording money against them would quietly cancel the waiver and move
the waived amount into your collection figures.

### Marking a Member Exempt

_(2026-12-23)_ Use **Exempt** for a member who was never meant to pay, such as a
Life member. Use **Waive** to forgive dues that were owed.

1. Find the member's dues record. **Mark exempt** is offered while the dues are Pending, Partial or Overdue.
2. Select **Mark exempt**.
3. Enter a **reason** (required). The member sees it on **My Dues**.
4. Select **Mark exempt**.

The member owes nothing more on those dues, gets no reminders and is charged no
late fee. Payments against exempt dues are refused. Anything they had already
paid stays in **Total Collected**. The rest leaves **Total Expected**, where a
waived amount stays in it and shows under **Total Waived**. You cannot exempt
yourself.

To undo it, select **Remove exemption** and give a reason. The dues return to
Pending, Partial or Overdue, and the original reason is erased.

**A whole tier that pays no dues** _(2026-12-26)_. Tick **No dues** on the tier
under [Membership Tiers](./01-membership.md#configuring-tiers), for example
Life. Every schedule then records those members as **Exempt** when you generate
dues, with the reason "No dues for the Life Member tier". The box takes the
Manage finances permission, and so do the years of service and the officer
confirmation of a tier that has it ticked, and any change that would let more
members advance onto it automatically. It lasts as long as
they hold the tier: once they leave it, or the box is cleared, the next period
bills them. Dues generated before you ticked the box do not change, so mark
those exempt yourself.

> **Hint:** To leave a whole membership type out of a schedule, use **Applies
> to** on the schedule instead. Those members are then never billed.

### Reversing a Waiver

<!-- video: 8m-unwaive-vertical.mp4 -->

> **Short:** [You Waived Dues by Mistake? Undo It](https://www.youtube.com/shorts/4nobJPGqUgo)

<!-- /video -->

**Required Permission:** finance manager

If dues were waived by mistake -- or waived and then paid anyway -- reverse the
waiver before recording the payment:

1. Find the member's dues record (it shows **Reverse waiver** only while Waived).
2. Select **Reverse waiver**.
3. Enter a **reason** for the reversal (required).
4. Select **Reverse waiver**.

The record returns to whatever its payment history says: **Pending** if nothing
was ever paid, **Partial** or **Paid** if something was. The original waiver
reason is erased from the record, and neither it nor your reason for reversing
is copied into the audit log, which records only that the waiver was reversed
and the status it returned to. Free-text reasons may carry personal information
and must stay removable for privacy, which the permanent audit log is not.

### Dues Summary

<!-- video: 8kg-dues-summary-vertical.mp4 -->
<!-- /video -->

The dues summary provides an overview of collection status across all members.
_(2026-12-22)_ Without permission to manage finances you see the totals for your
own dues only:

| Metric                | Description                                                                                             |
| --------------------- | ------------------------------------------------------------------------------------------------------- |
| **Total Expected**    | What every member's dues add up to, less what exempt members do not owe                                 |
| **Total Collected**   | What has been paid                                                                                      |
| **Total Outstanding** | Total Expected less Total Collected and Total Waived                                                    |
| **Total Waived**      | The unpaid part of every waived record: its amount due less what was paid                               |
| **Collection Rate**   | Total Collected as a percentage of Total Expected less Total Waived, to two places (the card shows one) |
| **Members Paid**      | Count of dues records with Paid status                                                                  |
| **Members Overdue**   | Members with at least one overdue record, each counted once                                             |
| **Members Waived**    | Count of dues records with Waived status                                                                |

Selecting a schedule narrows the summary to that schedule. The Dues page shows
four of these as cards: **Expected**, **Collected**, **Outstanding** and
**Collection Rate**. Total Waived and the three counts are not on the page; the
**Dues delinquency** report (Finance reports) shows the waived figure and how
many members are overdue, for the dues falling due in its period.

**Members Overdue** counts members, not dues records: a member with two
overdue bills counts once, as on the **Dues delinquency** report. Overdue here
is what the Dues screen calls overdue, including Pending dues past their due
date. **Members Paid** and **Members Waived** still count records.

_(2026-11-27)_ **Total Waived** counts only what a waiver forgave. A member who
paid $40 of $100 and was then waived adds $40 to Total Collected and $60 to
Total Waived. Before, the whole $100 counted as waived, so the $40 was counted
twice and **Total Outstanding** read $40 too low (below zero, if nothing else
was owing). The **Dues delinquency** report uses the same figure.

**Collection Rate** divides what was collected by what the department still
expects: Total Expected less Total Waived, to two decimal places
_(2026-12-22; waived dues used to stay in the figure it divides by)_. A
schedule where every member has either paid or been waived reads 100%; the
dashboard's dues collection figure is the same number. Dues that are already
paid in full cannot be waived, since nothing is left to forgive.

The summary cards are department-wide for everyone who can open the page. A
finance viewer who is not a finance manager sees the department's totals above
a list of only their own dues.

![Dues management page with collection summary cards and the member dues table](./images/11-15-dues-management.png)

### Edge Cases

| Scenario                                                           | Behavior                                                                                                                                                              |
| ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Generating dues when records already exist                         | Only members without dues for that schedule are billed                                                                                                                |
| Member joins mid-period                                            | Their dues are not automatically generated. Run Generate Dues again -- the system will only create records for members who do not already have one                    |
| Partial payment followed by additional payment                     | Both are kept as separate entries in the payment history. The amount paid is the sum of them. If the total reaches the amount due, status changes to Paid             |
| The same payment entered twice with the same transaction reference | The second submission is ignored and the record returned unchanged -- the member is not charged twice, and the audit log shows one payment                            |
| Two cash payments of the same amount, neither with a reference     | Both are recorded. Without a reference there is nothing to tell a duplicate from a genuine second payment, and dropping one would lose money                          |
| A later payment entered without a method or notes                  | Recorded as-is. Earlier payments keep their own detail                                                                                                                |
| Payment recorded against waived or exempt dues                     | Refused with an explanatory error. Reverse the waiver or remove the exemption first                                                                                   |
| A check bounces or a payment is refunded                           | Reverse it from the payment history. It stays listed as Reversed, stops counting as paid, and the balance is owed again                                               |
| Waiver reversed                                                    | Status returns to whatever the payment history says -- Pending, Partial or Paid. The original waive reason is erased and not copied to the audit log                  |
| Waiving dues that are already waived                               | Refused: "These dues are already waived." The first waiver's officer, date and reason stay. Reverse it first to record a new one                                      |
| Partial payment followed by waiver                                 | The waiver sets the status to Waived. The amount already paid is not refunded and stays in Total Collected; only the unpaid rest counts as waived                     |
| Two officers select Generate dues at the same moment               | The second run waits for the first and skips the members it billed. Before 2026-11-27 both could bill every member                                                    |
| Which members Generate Dues bills                                  | Active members of the membership types the schedule applies to; every active member when none is ticked, or for a schedule not saved since 2026-11-06                 |
| Changing the dues amount on a schedule                             | Only affects dues generated afterwards. Existing dues keep their original amount                                                                                      |
| A member is dropped, suspended or recorded as deceased             | Existing dues records are not automatically waived or cancelled. An officer should manually waive them if appropriate                                                 |
| Late fees                                                          | Added once by a daily check to dues still owing once the last day of the grace period has ended; never for a schedule that is inactive, or not saved since 2026-11-06 |
| Dues summary with no records                                       | Returns zeroes for all metrics and 0% collection rate                                                                                                                 |

---

### My Dues: for every member

<!-- video: 8jo-my-dues-vertical.mp4 -->
<!-- /video -->

**Required Permission:** none beyond signing in _(2026-11-06)_

Open **Finance > My Dues** to see your own dues: each schedule you are billed
for, the amount, what you have paid, what you still owe, the due date and the
status. If a late fee has been added it says so; if one will be added, it says
how much and after which date. Your payments are listed under each; one that
was returned or refunded is crossed out, with the reason. Payments
are recorded by the Treasurer, so one you have just made may take a little
while to appear. You see only your own dues.

**Dues reminder emails.** You are emailed a week before your dues fall due,
and once when they become overdue (with any late fee and when it is added).
Each is sent once per dues record, and neither is sent for dues from a schedule
the Treasurer has retired. They are the **Your dues** emails on your
email preferences: on unless you turn them off, unless your department has made
them required. No text messages are sent about dues.

## Board Reports

<!-- video: 17-treasurer-11-reports.mp4 -->
<!-- /video -->

Open **Finance Administration > Reports** (the **Reports** area tab). You need to be a finance viewer. The reports sit on tabs across the top:

- **Budget vs actual** -- every budget line for a fiscal year: its original
  amount, confirmed amendments, the amended budget, what has been spent, what
  remains and the percent used, with totals.
- **Amendment log** -- every change to the adopted budget: when it was entered
  and by whom, the line, the amount, the reason, the approval it cites, and
  whether a second officer confirmed or rejected it.
- **Payments register** -- every payment made in a period: date, type, request
  number, payee, description, budget line and amount, with a total.
- **Functional expenses** -- a period's payments by what they were for:
  program services, management & general, and fundraising, each by budget
  category. See [Classifying Expenses](#classifying-expenses).
- **Restricted funds** -- each restricted fund's balance today: what it has
  received, what has been spent or committed, and what is left. See
  [Restricted Funds](#restricted-funds).
- **Outside the accountable plan** -- every expense reimbursed in a period that
  was claimed after the department's deadline, with who confirmed it. See
  [The Deadline for Claiming Expenses](#the-deadline-for-claiming-expenses).
- **Expenses by member** -- what each member was reimbursed in a period, with
  how many reports were paid. It is the payments register's reimbursements
  added up by member, so the two always agree; a reimbursement check voided in
  the period comes off.
- **Dues delinquency** -- for the dues falling due in a period: what was
  expected, collected, waived (the unpaid part of each waived record, as on
  the Dues page) and is still outstanding, and each member who is
  overdue today, with the oldest due date, late fees charged and the amount
  overdue. "Overdue" is exactly what the Dues screen calls overdue; a member
  who has paid part is not listed.
- **Purchases by vendor** -- a fiscal year's purchase requests by vendor:
  approved, ordered and received ones as **Open**, paid ones as **Paid**.
  Vendor names that differ only in capitals or spacing are counted together.
- **Screening costs** -- what medical screenings are expected to cost from
  today to the end of a fiscal year, by the month the clinic bills. See
  [Screening Costs](#screening-costs).

Each report has **Download CSV**, which opens in Excel or Google Sheets with
amounts as numbers, and **Print**, which prints just the report under a
heading saying what it covers. To get a PDF, choose _Save as PDF_ in the print
dialog.

### Screening Costs

<!-- video: 8jn-screening-costs-vertical.mp4 -->
<!-- /video -->

<!-- video: 21-physicals-11-cost.mp4 -->

> **Video:** [What Physicals Cost](https://www.youtube.com/watch?v=ursWkF2ObdU)

<!-- /video -->

**Finance Administration > Reports > Screening costs** estimates what physicals and other
medical screenings will cost the department from today to the end of the
chosen fiscal year. It is built from the prices on each screening requirement
(see [Prices and Billing](./13-medical-screening.md#prices-and-billing)), and
no member's name, result or record reaches Finance: only how many visits, when
and at what price.

- **Expected** is the total. **Booked / due** splits it: booked is screenings
  already scheduled, and visits of the last few months whose bill is still to
  come; due is every current member's next screening and each renewal after
  it, on the date it falls due. Applicants count only once a screening is
  booked for them.
- Each visit is priced from its requirement: the highest price among the
  member's positions that the requirement prices, otherwise its **Cost per
  visit**. A visit that has already happened is counted at the charge recorded
  on it in Medical Screening, and billed on the terms recorded with that
  charge, so a later price change does not rewrite it (see
  [Prices and Billing](./13-medical-screening.md#prices-and-billing)).
- Visits are placed in the month the clinic bills them: **Per visit** that
  month, **Monthly** the month after, **Quarterly** the month after the
  calendar quarter ends. A bill falling after the year ends is listed, marked
  _"After the year ends, not in this year's total"_, and left out of the
  totals.
- **Budget** shows the chosen budget category's budget for the year, with
  _"Expected costs exceed the budget"_ when the total is higher, or _"No budget
  category chosen in Finance settings"_.
- A visit with no price is not counted, and the report says how many: _"… expected
  with no price, so not counted. Give their screening requirements a cost per
  visit under Medical Screening."_
- Two tables follow: by month (**Billed in**, **Booked**, **Due**, **Total**,
  with **Total for the year**) and by requirement (**Requirement**,
  **Billing**, **Visits**, **Amount**). Charged visits linked to no
  requirement are listed as **Not linked to a requirement**. A requirement has
  one row for each way its visits are billed, so the rows still add up to the
  total. If you change a requirement from **Monthly** to **Per visit**, visits
  already held stay on a **Monthly** row and new ones go on a **Per visit** row
  _(2026-12-21)_. Before, they shared one row that named only the new billing.
  **Download CSV** downloads the by-month table and its totals; the
  by-requirement table is not in the file.

**Choosing the budget category.** On **Finance Administration > Settings**, the **Medical
screening costs** card sets the **Budget category** the report compares with
("Physicals and other screenings are charged to …"). Only an active category
can be chosen; a chosen category that has since closed is shown as closed until
you choose another, or **None**. Nothing is charged to the category: the
setting only tells the report which budget to show.

![Screening costs for the current budget year: Expected, Booked / due and Budget, with Expected costs exceed the budget under a Medical Screenings budget; the by-month table with January marked After the year ends, not in this year's total, and a Total for the year; and the by-requirement table with each requirement's visits and cost](./images/11-38-screening-costs-report.png)

### Screening Invoices

_(2026-12-22)_ Record a clinic's bill for physicals and mark which visits it
covers, so you can see whether the clinic billed what the visits cost.

**Required Permission:** finance manager, or whoever manages medical
screenings. Each visit shows only the member, the date and the cost, never the
kind of screening or its result.

Open **Medical Screening**, the **Records** tab, then **Clinic invoices**.
A finance manager opens it from **Finance Administration**, **Reports**, then
**Screening Invoices** _(2026-12-27)_.

1. Select **Add invoice**. Enter the **Clinic**, the **Invoice date** and the
   **Amount billed**, and if you have them the **Invoice number** and
   **Notes**. Select **Record invoice**. The same clinic's invoice number is
   refused a second time.
2. Under **Tick the visits this invoice covers**, tick each visit, then select
   **Save visits**. Set **Visits from** and **Visits to** to shorten the list.
   A visit the member paid for, or one on another invoice, is not offered.
3. Read the total. The page compares the visits' costs with the bill, for
   example _"Billed $25.00 more than the visits marked"_, and says how many
   marked visits have no cost yet.
4. When the department has paid the bill, enter **Paid on** and select **Mark
   paid**. This does not write a check or charge a budget line; pay the clinic
   with a check request as usual.

**A paid invoice locks its visits.** Their date, cost and payer cannot change in
Medical Screening until you select **Mark open again**. An open invoice can be
removed with **Delete invoice**, and its visits go back to being unbilled. The
details typed on an invoice cannot be edited: delete it and add it again.

Open invoices are listed first. **Paid invoices dated in** keeps only one
year's paid ones.

### Running budget vs actual for a meeting

<!-- video: 8jl-budget-vs-actual-vertical.mp4 -->
<!-- /video -->

1. Pick the **Fiscal year** (the active year is chosen for you).
2. Set **Through** to the date the report should stand at -- for a monthly
   board meeting, usually the last day of the month. It starts on today.
3. Print it, or download the CSV for the packet.

**Spent** counts payments dated on or before that day, and a voided check
stops counting from the day it was voided. **Amendments** count from the day
they were confirmed. So a report through March 31 reads the same whenever it
is run after that day, and its **Spent** and **Amendments** match what a
report run on March 31 itself showed.

**Committed** -- approved requests not yet paid -- appears only on a report
through today, where it comes off **Remaining** and counts in **Used**. The
system does not record what was committed on an earlier date, so a report for
a past date leaves the column out rather than guess, and its **Remaining** and
**Used** leave commitments out too.

> **Hint:** If a line shows _"The line's running total reads …"_ under its
> name, the budget's spent total does not match the payments recorded against
> it -- usually because it was adjusted by hand, or holds spending from before
> payments were dated. The report uses the payments, so it agrees with the
> payments register.

### Reconciling the register with the bank

<!-- video: 8jj-reconcile-register-vertical.mp4 -->
<!-- /video -->

Set **From** and **To** to the statement period (at most 366 days) and compare
the register with the statement. A check written and voided in the period
appears twice: once on the day it was written, and again as a negative amount
on the day it was voided, so the two cancel out, as a check the bank never
paid should. A check written in an earlier period and voided in this one
appears only as the negative. The register opens on this month so far, and a
period longer than 366 days is refused before anything is fetched. The
register's total for a period equals the change in **Spent** on budget vs
actual over the same period, for payments charged to that year's budget
lines.

### Edge Cases

| Situation                                         | Behavior                                                                                   |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Payment made late in the evening                  | Dated by your department's time zone, not the server's, so it lands on the day it was made |
| Amendment still awaiting a second officer         | Listed on the amendment log as _Awaiting confirmation_; not counted on budget vs actual    |
| Payment with no budget line                       | On the payments register, with no budget line shown; not on budget vs actual               |
| An expense report charged to several budget lines | One register row for the whole report, naming every line it was charged to                 |
| Register period longer than 366 days              | Refused with a message; run it in two parts                                                |

### Classifying Expenses

<!-- video: 8jw-functional-expenses-vertical.mp4 -->
<!-- /video -->

A nonprofit's annual return (IRS Form 990, Part IX) reports expenses by what
they were **for**, in three classes:

| Class                    | What belongs there                                                                     |
| ------------------------ | -------------------------------------------------------------------------------------- |
| **Program services**     | Running the department: gear, apparatus, training, fuel, community outreach            |
| **Management & general** | Running the organization: insurance, accounting, bank fees, the annual audit           |
| **Fundraising**          | The cost of raising money: raffle tickets, a mailer, the hall for a fundraising dinner |

Fundraising is what it **costs** to raise money, not what the money raised
buys. Turnout gear bought with donations is still program services.

**Setting it up.** On **Finance Administration > Settings**, edit each budget category and
choose its **Expense classification**. A subcategory left _Not set_ takes its
parent category's class, so setting the top-level categories is usually
enough.

**One payment that differs.** On a purchase request or check request, or on a
line of an expense report, a finance manager can change the
classification for that payment alone: the gloves bought as raffle prizes
from the gear line, say. Choosing _Use the category's class_ puts it back. Finance
viewers see the class; members filing requests do not.

**The report.** **Functional expenses** lists a period's payments under each
class, then by budget category, with subtotals and a CSV. It counts the same
payments as the payments register except cash advances: an advance is money
the member owes back, not an expense, so its check and any cash returned are
left out, and the expense report that accounts for it is counted when it is
paid. The two totals differ by the advances paid in the period and not yet
accounted for. Anything without a class is listed as **Unclassified**, with a
reminder above the table, rather than guessed at.

### Restricted Funds

<!-- video: 8jv-restricted-fund-vertical.mp4 -->
<!-- /video -->

<!-- video: 17-treasurer-10-grants.mp4 -->
<!-- /video -->

When donors give for a stated purpose -- new turnout gear, replacing Engine 2,
a community CPR program -- that money is **restricted**: it can be spent only
on that purpose, and no more than was given. In The Logbook a restricted fund
is a **fundraising campaign** marked as restricted.

**Making a campaign a restricted fund** (officers who can manage fundraising):
on **Grants & Fundraising > Campaigns**, tick **Restricted fund** when creating the
campaign and say what the donors are giving for, or use **Mark as restricted
fund** on an existing campaign's card. **Make unrestricted** undoes it, but
only while nothing is charged to the fund.

**Charging a payment to a fund:** the **Restricted fund** picker on the
purchase request, check request and expense report forms (on each expense
line) lists the department's open restricted funds.
The requester picks it -- they know what the money is for. If the request is
more than the fund has left, the form says so before it is saved.

**Who sees a fund's figures** _(2026-12-28; before, every requester did)_. Only
members who hold `fundraising.view`, `finance.view`, `finance.approve` or
`finance.manage` see what a fund has left. Anyone else, including a member who
only raises requests, sees the fund's name, and _"This is more than the fund has
left."_ with no amount. They can check one fund ten times in 24 hours. After
that the form shows _"Too many checks on this fund today. Save the request and
Finance will review the amount."_; save it as usual.

**What a fund has:**

| Figure                | What it counts                                                                                                                                                                    |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Received**          | Completed donations to the campaign, plus what its fundraising events made after expenses. Pending, failed, refunded and cancelled donations, and unpaid pledges, are not counted |
| **Spent**             | Purchases paid, checks issued (a voided check stops counting), expense lines on paid reports                                                                                      |
| **Committed**         | Approved and not yet paid                                                                                                                                                         |
| **Available**         | Received less spent and committed                                                                                                                                                 |
| **Awaiting approval** | Submitted and not yet decided -- shown, but not subtracted                                                                                                                        |

**When a payment is more than its fund has left**, the department's rule on
**Finance Administration > Settings > Approval Chains** decides (a settings administrator
changes it):

- **Warn** (the default) -- the requester sees it on the form, and approvers
  see **Over fund by $…** on the Approvals screen and a warning on the
  request's page. It can still be approved.
- **Block** -- it cannot be approved, and a purchase cannot be paid for more
  than its estimate, until the fund has enough. The approver gets a message
  saying by how much it is over.
- **Off** -- funds are not checked.

> **Hint:** A fund's balance is worked out from the donations, events and payments
> themselves, every time, so it always agrees with them. If a donation is
> refunded, the fund's balance drops straight away -- and a payment already
> approved against it may now show the fund as **Overspent** on the report.

---

## QuickBooks Export

<!-- video: 17-treasurer-12-quickbooks.mp4 -->
<!-- /video -->

**Required Permission:** finance manager

The export produces a **QuickBooks Online journal-entry import file** (CSV). Each paid purchase request, issued check request and paid expense report becomes one balanced journal entry: a debit to the budget category's expense account and an equal credit to the account it was paid from.

### Account Mappings

_(2026-12-01)_ **If the page cannot load**, it shows _"Could not load the QuickBooks export settings."_ with **Try again**, and the **Budget categories** and mappings sections are hidden. Before, they showed **No budget categories yet** or **No mappings yet** under the error, and **Add mapping** could then create a duplicate the export refuses.

![QuickBooks Export shows a load failure and Try again instead of categories and mappings](./images/11-33-quickbooks-export-load-failed.png)

Open **Finance › QuickBooks Export**. The **Budget categories** table shows, for every category, the account its spending posts to, the account it is paid from, and whether an export would accept it:

| Status                          | What to do                                                                                     |
| ------------------------------- | ---------------------------------------------------------------------------------------------- |
| **Ready**                       | Nothing: its spending exports                                                                  |
| **No account**                  | Add a mapping, or enter a **QuickBooks account** on the category in Finance Settings           |
| **No paid-from account**        | Add the account it is paid from to its mapping                                                 |
| **More than one mapping**       | Delete all but one of its mappings                                                             |
| **Payable/receivable account**  | Change it: QuickBooks can't import journal lines to Accounts Payable or Receivable (see below) |
| **Not in chart of accounts**    | Fix the spelling to match QuickBooks, or upload the chart again if you added the account since |
| **Account name not importable** | Rename the account so it doesn't start with `=`, `+`, `-` or `@`, in QuickBooks and here       |

Select **Add mapping** (or **Edit mapping**) on a category and enter:

- **QuickBooks account**: the expense account its spending posts to, spelled exactly as in your chart of accounts. Write a subaccount as `Parent:Child` (for example `Vehicle Expense:Fuel`); the subaccount name alone fails with "Line Account invalid".
- **Paid from account**: the bank or credit card account the money comes out of (for example `Operating Checking`).

A category's own **QuickBooks account** (set in its dialog on Finance Settings) takes precedence over its mapping's.

**Subcategories use their parent's accounts.** A subcategory with no account or mapping of its own posts where its parent does: map **Operations** once and **Turnout gear** under it exports too. The table shows where each account came from (**From Operations**). A subcategory can still name its own expense account; it then keeps its parent's paid-from account unless its own mapping gives one.

> **Accounts Payable and Accounts Receivable can't be used.** QuickBooks requires a vendor or customer on every journal line posting to those accounts, and the export carries none, so the import would fail. The mapping and category dialogs refuse them, and an older mapping that uses one shows **Payable/receivable account**. The check recognizes QuickBooks' standard names ("Accounts Payable (A/P)", "Accounts Receivable (A/R)"); if you renamed those accounts, the check can't tell, so don't use them.

### Checking Account Names Against QuickBooks

<!-- video: 8kc-chart-of-accounts-vertical.mp4 -->
<!-- /video -->

QuickBooks matches the file's accounts by name, so a misspelled or renamed account only fails once you import. Upload your chart of accounts and the export catches it first:

1. In QuickBooks Online, open **Reports › Account List** and export it to Excel (or CSV).
2. On **Finance › QuickBooks Export**, under **QuickBooks chart of accounts**, select **Upload chart of accounts** and choose that file.

Every category, dues schedule and cash-advance account is then checked against it, and any account the chart doesn't list shows **Not in chart of accounts**, naming the account. An export that would post to one is refused until it is fixed. _(2026-12-22)_ A grant line's accounts are checked too, but only when an export carries a payment from that line: the **Grant accounts** table does not mark them, and the refusal names the grant and the line. Names must match exactly, capitals included. Upload the chart again whenever you add or rename an account in QuickBooks; **Remove chart** turns the check off.

_(2026-12-10)_ **If the chart cannot be loaded**, the section shows _"Could not load the chart of accounts."_ with **Try again**. If an upload or a removal is refused, the message names the problem without **Try again**: choose the file again, or select **Remove chart** again.

![The QuickBooks chart of accounts section shows the load failure and Try again](./images/11-34-chart-of-accounts-load-failed.png)

### Dues Payments

<!-- video: 8km-dues-accounts-vertical.mp4 -->
<!-- /video -->

Dues payments go to QuickBooks too: each one is an entry that puts the money in the account it was deposited to and credits an income account.

- Dues are **not exported until you set them up**; until then the export leaves them out. Set the department's **Default income account** and **Default deposited to** under **Dues** on **Finance › QuickBooks Export**.
  _(2026-12-22)_ Naming any dues account, a default or one on a single
  schedule, sets them up: from then on every schedule with payments in the
  period needs both accounts, its own or the default, or the export is refused.
- A schedule that should post elsewhere (a **Fines** schedule credited to its own income account, say) names its own in the **QuickBooks** part of its dialog on **Finance Administration › Dues**. Whatever it leaves blank uses the default.
- The **Dues** table shows each schedule's accounts, whether they are its own or the default, and **Ready** when its payments can be exported. An export with payments from a schedule that is not ready is refused, naming the schedule.

In the file, a dues entry's Journal No starts with `DUES-`, its memo names the schedule, and its description names the member and how they paid.

_(2026-12-26)_ **A reversed payment** that was already exported is taken back by a second entry: the same Journal No ending in `-V`, dated the day it was reversed, on the same two accounts the payment went to. It is sent once. A payment reversed before it was ever exported appears in no file.

### Cash Advances

<!-- video: 8kf-advance-accounts-vertical.mp4 -->
<!-- /video -->

A cash advance is money the member owes the department until they account for it, so QuickBooks keeps it on an asset account. Under **Cash advances** on **Finance › QuickBooks Export**, set the **Advances account** (create one in QuickBooks first, an _Other Current Asset_ such as **Employee Advances**) and **Paid from and returned to** (your bank account).

- The advance's check moves money from the bank to the advances account.
- The expense report that accounts for it charges its expense accounts as usual, but takes the money **from the advances account** up to the advance, and from the bank for anything reimbursed beyond it.
- Returned cash moves money from the advances account back to the bank (Journal No starting `ADVR-`).

The balance of the advances account in QuickBooks is then what members still owe, and should match the total on **Finance Administration › Reports › Cash advances** once every period up to today has been exported. _(2026-12-22)_ The report counts an expense report against an advance from the day it is submitted, but the export carries it only once it is paid, so a report still waiting on approval or payment is the difference between the two. An export with an advance in it is refused until both accounts are set; a department that never uses advances does not need them.

### Grant Accounts

<!-- video: 8kh-grant-accounts-vertical.mp4 -->
<!-- /video -->

A payment charged to a grant line (see [Paying From a Grant](#paying-from-a-grant))
posts to that line's own accounts, not a budget category's. Under **Grant
accounts** on **Finance › QuickBooks Export**, every line of an Awarded,
Active, Reporting or Closed grant is listed with its **Grant**, **Posts to**,
**Paid from** and **Class**; a line missing either account is marked
**Missing account**.

- **Edit accounts** (the pencil) sets **Posts to**, the expense account, and
  **Paid from**, the bank or credit card account, spelled as in QuickBooks.
  An export with a payment from a line missing either account is refused; the
  message ends _"Set grant line accounts under Grant accounts in Finance's
  QuickBooks settings"_. A payment split with a cover line needs accounts only
  on the lines it actually posts to: one the cover line paid in full does not
  need the grant line's accounts.
- **Class** sets the line's functional class (**Program services**,
  **Management & general** or **Fundraising**), not a QuickBooks class: the
  export file carries no class. A grant payment carries no budget line, so
  without a class on the line (or on the payment) the **Functional expenses**
  report lists it as unclassified.
- **Record outside spending** records money spent from the line outside
  Finance, such as a purchase the county made or a funder paying a vendor
  directly: **Date**, **Amount** and **Description**, with **Vendor** and
  **Invoice number** optional. It is added to the grant's spending like any
  hand-entered expenditure, and a line it takes over budget is warned about,
  not refused.

The section lists names and accounts only, no amounts, so a treasurer with no
fundraising permission can still keep them. A finance manager who can open the
grant can also set them from the **Posting accounts** button, and the class
from the **Class** column, on the grant's **Budget** tab.

![Grant accounts on the QuickBooks Export settings: each awarded grant's budget lines with their expense and offset accounts, one line marked Missing account under the notice 1 grant line is missing an account., and an Edit accounts and a Record outside spending button on every line](./images/11-39-grant-accounts.png)

### The File

| Column           | Contents                                                                                     |
| ---------------- | -------------------------------------------------------------------------------------------- |
| **Journal No**   | The request number (`PR-…`, `CK-…`, `ER-…`); every line of one entry shares it               |
| **Journal Date** | The payment or check date, MM/DD/YYYY, on the department's calendar                          |
| **Memo**         | The request's title, or the check's memo or purpose                                          |
| **Account Name** | The expense account (debit line) or the paid-from account (credit line)                      |
| **Debits**       | The amount, on the expense line                                                              |
| **Credits**      | The same amount, on the paid-from line                                                       |
| **Description**  | The vendor, payee (with check number), or merchant and description of an expense-report line |

An expense report is one entry with a debit and credit pair for each of its lines, each charged to that line's budget.

An export is **refused** (with a message naming what to fix, and no file) when any transaction in the period has no budget line or grant line, when a grant line it uses is missing an account, when a category it uses is not **Ready**, or when the file would reach **1,000 rows**, QuickBooks Online's import limit. Each transaction is two rows, so that is about 499 transactions; a payment split between a grant line and a cover line (see [Covering a Grant Overrun](#covering-a-grant-overrun)) is two transactions, four rows. Export a shorter period, then the rest.

### Running an Export

<!-- video: 8jt-quickbooks-export-vertical.mp4 -->
<!-- /video -->

On **Finance › QuickBooks Export**, under **Run an export**:

1. Choose the **First day** and **Last day**. Last month is filled in for you. The days are your department's calendar days.
2. Select **Download QuickBooks file**. The file is named for the period, for example `quickbooks-journal_2026-09-01_2026-09-30.csv`.
3. If something blocks the export (a category with no account, a payment with no budget line), the reason appears under the button and no file is made. Fix it on the same page and run it again.

The run then appears under **Export history**.

**Each payment is sent once.** QuickBooks does not stop you importing the same entry twice, so the export keeps track instead:

- A payment a complete export has already carried is **left out** of later exports. Exporting September and then the whole quarter sends September's payments only once. The purchase request, expense report or check request page shows **Sent to QuickBooks** with the date and time.
- To send a period again (for example after deleting its entries in QuickBooks), tick **Include payments already sent to QuickBooks**; you are asked to confirm (**Include them**). **Leave them out** cancels: no file is made. To export without those payments, untick the box and run it again. Do not import the file over entries that are still in QuickBooks, or they will be doubled.
- If an export is interrupted before the whole file is produced, nothing is marked as sent; the next export carries those payments.
- Only one export runs at a time. A second one started while the first is still being prepared is refused; wait for it to finish.

**A voided check is reversed.** If a check was already sent to QuickBooks and is then voided, the next export covering the day it was voided carries a **reversing entry**: Journal No **`CK-…-V`**, dated the void day, putting the amount back into the account the check was drawn on and taking it out of the expense account the check was posted to. The check's page shows **Voided** and **Void sent to QuickBooks**. A check voided before it was ever sent appears in neither file.

### Importing into QuickBooks Online

Intuit's requirements for a journal-entry import. They are also listed at the bottom of **Finance › QuickBooks Export**:

1. **Create every account first.** Each account named in the file must already exist in your chart of accounts, spelled the same.
2. **Turn account numbers off** while you import (**Settings › Account and settings › Advanced › Chart of accounts**). The file uses account names. You can turn them back on afterwards.
3. **Turn off "Warn if duplicate journal number is used"** (**Settings › Account and settings › Advanced › Other preferences**). Each entry carries its request number, and with the warning on, an entry whose number already exists is not imported.
4. In QuickBooks, go to **Settings › Import data › Journal entries**, choose the file, and map its columns to QuickBooks' fields. Choose the **MM/DD/YYYY** date format.
5. Start the import, then compare the totals with the Finance dashboard.

> **Hint:** Journal entries do not appear on a vendor's record in QuickBooks, and may not be counted on its 1099 report. If you pay contractors who need a 1099, check QuickBooks' 1099 report against your payments before filing, or record those payments in QuickBooks as checks or expenses.

> **Dates are the department's day.** The **Journal Date** column uses the time
> zone in the organization's profile settings (Eastern time when none is set),
> so a payment recorded on an evening is booked on that day in QuickBooks.

### Export History

<!-- video: 8ke-export-history-vertical.mp4 -->
<!-- /video -->

**Finance › QuickBooks Export** lists every export run under **Export history**, newest first, 25 at a time (**Show older exports** loads the next 25):

| Column            | Contents                                                                     |
| ----------------- | ---------------------------------------------------------------------------- |
| **Exported**      | When the export was run                                                      |
| **Period**        | The start and end dates of the exported period                               |
| **Transactions**  | How many transactions (an expense report counts once per line) were included |
| **Status**        | Whether the file was delivered whole (see below)                             |
| **By**            | The officer who ran it                                                       |
| **In QuickBooks** | Whether you marked the file as imported into QuickBooks, when, and by whom   |

| Status           | Meaning                                                                                                   |
| ---------------- | --------------------------------------------------------------------------------------------------------- |
| **Complete**     | The whole file was delivered                                                                              |
| **Interrupted**  | Some transactions reached the browser before an error or a closed tab stopped it. Do not import that file |
| **Failed**       | Nothing was delivered                                                                                     |
| **Not finished** | The log was opened but the download never reported an end. Run the period again                           |

**Mark each file as imported.** After importing a complete file into QuickBooks, select **Mark as imported** on its row (**Undo** reverses a mistake). If you later tick **Include payments already sent to QuickBooks** for a period that includes those payments and confirm **Include them**, the export stops and tells you how many were in a file already imported (**Already imported into QuickBooks**). Choose **They were deleted, include them** only if you deleted those entries in QuickBooks first. **Leave them out** downloads nothing at all, despite its name (FIN2-37); to export the period without those payments, untick **Include payments already sent to QuickBooks** and run it again. If you ran the same period more than once, mark the file you actually imported, whichever one it was: every file a payment went out in is checked. A file you never mark is not protected this way.

> **Hint:** Export frequently (monthly or quarterly) rather than waiting for year-end. This makes reconciliation with QuickBooks easier and catches mapping issues early. Each export creates a log entry so you can track what has been exported and when.

### Edge Cases

| Scenario                                                     | Behavior                                                                                                                        |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------- |
| No transactions in the selected date range                   | A file with only the header row. An export log is still created with record count 0                                             |
| Date range spanning multiple fiscal years                    | All matching transactions are included regardless of fiscal year boundaries                                                     |
| Expense report with multiple line items                      | One journal entry under the report number, with a debit and credit pair per line item                                           |
| Purchase request with actual amount different from estimated | The export uses the actual amount if set, otherwise falls back to the estimated amount                                          |
| Check request                                                | The Journal No is the request number; the check number appears in the Description, since the request number is unique per entry |
| A period with 500 or more transactions                       | Refused: the file would reach QuickBooks' 1,000-row limit. Export it in shorter periods                                         |

---

## Realistic Example: Annual Budget Cycle

This walkthrough follows a fictional fire department through a complete annual budget cycle, from setup through year-end reconciliation.

### Phase 1: Setting Up the New Fiscal Year (June)

The Oakville Fire Department operates on a July 1 -- June 30 fiscal year. In June, the Treasurer sets up the next fiscal year:

1. **Create the fiscal year:** Open **Finance Administration > Settings** and create "FY 2027" with start date July 1, 2026 and end date June 30, 2027. It starts in **Draft** status.

2. **Review budget categories:** Ensure the category list matches the department's chart of accounts. Open **Finance Administration > Settings** and check the Budget Categories section:
   - Operations > Fuel
   - Operations > Vehicle Maintenance
   - Operations > Station Supplies
   - Training > Course Fees
   - Training > Travel
   - Equipment > PPE
   - Equipment > Tools
   - Administrative > Office Supplies

3. **Create budgets:** Open **Finance Administration > Budgets** and create a budget for each category with the approved amounts from the annual budget meeting:
   - Fuel: $45,000
   - Vehicle Maintenance: $30,000
   - Training Course Fees: $15,000
   - PPE: $25,000
   - (and so on for each category)

4. **Configure approval chains:** Open **Finance Administration > Settings > Approval Chains** and set up:
   - "Small Purchases" (Purchase Requests up to $499.99): 1 step -- Captain Approval
   - "Standard Purchases" (Purchase Requests $500--$2,500): 2 steps -- Captain Approval, then Chief Approval
   - "Large Purchases" (Purchase Requests over $2,500): 3 steps -- Captain Approval, Chief Approval, then Board Treasurer Notification
   - "Training Expenses" (Expense Reports, category: Training): 2 steps -- Training Officer Approval, then Chief Approval
   - "Standard Expense Reimbursement" (Expense Reports, default): 2 steps -- Captain Approval, then Treasurer Notification
   - "Check Issuance" (Check Requests, default): 2 steps -- Treasurer Approval, then Chief Approval

5. **Set up dues:** Create an "FY 2027 Annual Membership Dues" schedule -- $150 per member, annual, due August 1.

6. **Set up QuickBooks mappings:** Navigate to the export mappings and map each category to the corresponding QuickBooks account (e.g., "Fuel" to "6200 - Vehicle Fuel").

### Phase 2: Starting the New Year (July 1)

At the June board meeting the board adopts FY 2027, and the Treasurer clicks **Record adoption** on FY 2027 in **Finance Administration > Settings** with the meeting date and motion number. On July 1, the Treasurer:

1. **Begins FY 2026's year-end close:** select **Begin year-end close** on FY 2026. Late requests can still be filed against it until it is locked, and its last bills can still be paid.
2. **Starts FY 2027:** select **Start the year** on FY 2027. It becomes active and each line owner is emailed their adopted amounts.
3. **Generates member dues:** Open **Finance Administration > Dues**, find the annual dues schedule, and select **Generate Dues**. Every active member receives a Pending dues record for $150 due August 1.
4. **Checks the dashboard:** Open **Finance** and verify the dashboard shows the new fiscal year's budgets with $0 spent and $0 encumbered.

### Phase 3: Day-to-Day Operations (July--June)

**A captain needs a new set of hose couplings ($350):**

1. The captain opens **Finance > Purchase Requests** and selects **New Purchase Request**.
2. Fills in: Title "Hose Coupling Replacements", Budget "Equipment > Tools", Estimated Amount $350, Vendor "Fire Supply Co.", Priority "Medium".
3. Selects **Save draft**, then **Submit for Approval** on the draft.
4. The $350 request matches the "Small Purchases" chain (up to $499.99) -- only Captain approval is needed.
5. The captain cannot approve their own request. A Position step sends no email, so the other captain sees it on **Finance Administration > Approvals**.
6. The other captain approves it there. The request moves to **Approved** and $350 is **encumbered** against the Tools budget.
7. The captain orders the couplings, and the Treasurer selects **Mark Ordered**.
8. When the couplings arrive, the Treasurer selects **Mark Received**.
9. With the invoice uploaded to the request, the Treasurer pays it, selects **Mark Paid** and enters **Amount paid** $342.50.
10. The $350 encumbrance is released. $342.50 moves to **spent** in the Tools budget. The $7.50 difference returns to the available balance.

**A firefighter attended a conference and needs reimbursement ($979):**

1. The firefighter opens **Finance > My Expense Reports** and selects **New Expense Report**.
2. Creates report titled "FDIC Conference Expenses" and adds four line items:
   - Registration fee: $275 (type: Conference, budget: Training > Course Fees)
   - Hotel 3 nights: $450 (type: Travel, budget: Training > Travel)
   - Meals: $120 (type: Meals, budget: Training > Travel)
   - Mileage 200 miles at $0.67: $134 (type: Mileage, budget: Training > Travel)
3. Attaches a receipt to each line (the trip log for the mileage) and selects **Submit for Approval** (total: $979).
4. The report matches the "Training Expenses" chain -- Training Officer approves, then Chief approves.
5. The Treasurer selects **Mark Paid** and confirms. Each line item's amount is added to its linked budget's spent total.

**The department needs to pay a vendor invoice ($2,340):**

1. The Treasurer opens **Finance > Check Requests** and selects **New Check Request**.
2. Creates a check request: Payee "ABC Uniform Co.", Amount $2,340, Purpose "New dress uniforms order", Budget "Equipment > PPE".
3. Submits the request. It matches the "Check Issuance" chain -- Treasurer approval, then Chief approval.
4. After both approve, a finance manager selects **Issue Check** and enters check number "4522". (The Treasurer raised this request, so the Treasurer cannot approve it; a second approver must.)
5. The $2,340 is recorded as spent against the PPE budget.

**Collecting annual dues (August):**

1. The Treasurer monitors the dues collection on **Finance Administration > Dues**, filtering by the annual dues schedule.
2. As members pay, the Treasurer records each payment with the amount, payment method (cash, check, online), and transaction reference.
3. On August 2, the day after the due date, unpaid dues turn **Overdue**. The Treasurer contacts those members.
4. For a member experiencing financial hardship, the Treasurer clicks **Waive** and enters "Financial hardship - board approved" as the reason.

### Phase 4: Monitoring (Throughout the Year)

The Treasurer regularly:

1. Checks the **Finance Dashboard** for budget health -- watching for categories approaching their limits.
2. Reviews **pending approvals** and processes them promptly.
3. Monitors **dues collection** -- following up with members who are overdue.
4. Runs **QuickBooks exports** monthly -- last month is filled in for you -- and imports the file into QuickBooks.

### Phase 5: Year-End Reconciliation (June–July)

1. Have the board adopt FY 2028 and record it (**Record adoption**).
2. On July 1, select **Begin year-end close** on FY 2027, then **Start the year** on FY 2028.
3. Finish FY 2027's open items: pay or cancel purchase requests, pay expense reports, and issue or cancel check requests. The **Lock** dialog lists whatever is still open.
4. Run a final QuickBooks export for the last month.
5. Review the budget summary on the dashboard for any discrepancies between The Logbook and QuickBooks.
6. Lock FY 2027: select **Lock**, enter the reconciliation notes, and select **Lock the year**. All FY 2027 data becomes read-only.

---

## Troubleshooting

| Issue                                                                 | Solution                                                                                                                                                                                                                                                                                                                                                                       |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| "Cannot see the Finance module"                                       | Finance is an optional module. Your department administrator must turn it on in the organization's module settings.                                                                                                                                                                                                                                                            |
| "No fiscal years available when creating a request"                   | A draft, active or closing fiscal year must exist. Ask the Treasurer to create one in **Finance Administration > Settings**.                                                                                                                                                                                                                                                   |
| "My request is Pending Approval with no approval steps"               | No approval chain matched it (based on request type, amount, and category), or the matching chain has no steps. An approver other than you can approve or deny it from its detail page. To route future requests, an approvals administrator sets up chains and their steps in **Finance Administration > Settings > Approval Chains**.                                        |
| "I submitted a request but no one received the approval notification" | Only **Email** approver steps send anything. Position, Permission and Specific member steps notify nobody; the request appears on **Finance Administration > Approvals** for the approvers the step names. If the department expects an email, use an Email step, and check that email sending is set up.                                                                      |
| "Insufficient available budget"                                       | The approval, payment or check would take the budget's spent plus encumbered past its amount budgeted, and the cap has no override. Raise the budget amount, or cancel or deny other requests against it.                                                                                                                                                                      |
| "Cannot edit my purchase request"                                     | Purchase requests can only be edited in **Draft** or **Submitted** status. Once in Pending Approval or later, they cannot be modified. Cancel and re-create if changes are needed.                                                                                                                                                                                             |
| "Dues show as Overdue immediately"                                    | Check the schedule's **due date**. Dues with nothing paid turn Overdue the day after the due date; the **Grace period (days)** only delays the late fee. If the due date had passed when you generated them, edit the schedule's due date before generating.                                                                                                                   |
| "QuickBooks export is missing some transactions"                      | The export only includes Purchase Requests with Paid status, Check Requests with Issued status, and Expense Reports with Paid status within the selected date range. Verify the transactions have reached the correct terminal status. Also check that account mappings are configured for all categories.                                                                     |
| "Approval chain not matching the expected chain"                      | The most specific match wins -- see [Chain Resolution](#chain-resolution-specificity) for the scoring rules. Start a request with that amount and budget line and read **Who will approve this** on its form; nothing is sent until it is submitted.                                                                                                                           |
| "Cannot void an issued check"                                         | Voiding is only permitted for checks with **Issued** status. If the check has already been voided, it cannot be voided again. A cash advance with an expense report or a returned-cash entry recorded against it cannot be voided either.                                                                                                                                      |
| "Approval Chains says the chains could not be loaded"                 | Select **Try again**. **New Chain** stays hidden until the chains load, so a second default chain is not created beside ones the page cannot show. Before 2026-12-01 this read _"No approval chains configured"_.                                                                                                                                                              |
| "Member dues not generated for a new member"                          | The **Generate Dues** action only creates records for members who do not already have a record for that schedule. If a member joined after the initial generation, run Generate Dues again -- it will create a record only for that member.                                                                                                                                    |
| "Deleting a category removed its budgets"                             | It no longer does. A category that budget lines, budget requests or approval chains use is deactivated instead, and keeps its lines and history. Only a category nothing uses is deleted. See [Retiring a Category](#retiring-a-category).                                                                                                                                     |
| "Should I delete an old approval chain?"                              | Turn it off instead: **Edit chain**, untick **Active**. A chain any request has been routed through cannot be deleted, because that would erase those requests' approval history.                                                                                                                                                                                              |
| "Encumbered amount not released after denial"                         | This is expected behavior. Denial happens during the approval flow, before the request reaches Approved status, so no encumbrance was ever created. The budget was never affected.                                                                                                                                                                                             |
| "Late fee not applied"                                                | Check the schedule has a **Late fee** and that its **Grace period (days)** has ended. A daily check adds it, once. A schedule set up before 2026-11-06 adds none until it is saved, and then only for lateness after the save. An inactive schedule adds none.                                                                                                                 |
| "I need to change the amount on an approved purchase request"         | The estimated amount cannot be changed after the request leaves Draft/Submitted status. However, when marking the request as **Paid**, you can enter the **actual amount**, which is what gets recorded against the budget. The difference between estimated (encumbered) and actual (spent) is reconciled automatically.                                                      |
| "External email approver link expired"                                | Emailed approval links are valid for 7 days. If the link has expired, the request must be handled through the system by an internal approver, or the approval chain can be modified to add a new step.                                                                                                                                                                         |
| "Payment recorded but status still shows Partial"                     | Payments add up. The status changes to Paid only when the total paid reaches the amount due. Record another payment for the remaining balance to reach the full amount.                                                                                                                                                                                                        |
| "How do I see what I need to approve?"                                | Open **Finance Administration > Approvals**, or select the **Pending Approvals** card on the Finance Dashboard. It lists the steps waiting on you (an approvals administrator also sees everyone else's). Requests with no chain, and requests waiting for a second approver, are listed below them under _Waiting for a decision on their own page_. You must be an approver. |

---

## If You Learned an Older Version

If you are following older notes, an older recording or an SOP, these things
work differently from what they may say.

- **Buttons were renamed.** Request pages say **Submit for Approval**, **Cancel
  Request** and **Void Request** (not Submit, Cancel and Void). Budget pages say
  **Remaining** and "% used" (not Available and "% utilized"). The dues page is
  titled **Dues**. The purchase request's budget field is **Budget** (not
  Budget Category).
- **Approvers act on the Approvals screen.** At one time there was no screen
  for approving, and steps could not be added to a chain from the page. Both
  exist now. Only the approver a step names (or an approvals administrator
  with an override reason) can act on it.
- **Adopting and starting a year are separate steps**, and closing a year is
  two steps: **Begin year-end close**, then **Lock**.
- **Expense reports need a receipt on every line.** Older reports show _"No
  receipt"_ on their lines. Reports submitted before late-claim checks existed
  were never checked against the deadline.
- **Dues have a grace period and a late fee** _(2026-11-06)_. Older notes may
  say neither is applied.
- **Deleting a used category deactivates it.** Older notes may say deleting a
  category deletes its budgets, or that a category cannot be switched off.
- **Older QuickBooks exports may differ for evening payments.** Exports once
  used the server's date rather than the department's.
- **Editing a request no longer shows No budget linked** _(2026-11-22)_. An older recording may show **No budget linked** on a request that had a line; the form now shows the line the request is on.
- **At one time nobody could approve anything**, because no position held
  approval rights. The Treasurer position now has them.

---

**Previous:** [Mobile & PWA Usage](./10-mobile-pwa.md) | **Next:** [Grants & Fundraising](./12-grants-fundraising.md)
