# Grants & Fundraising Module

The Grants & Fundraising module tracks a department's outside funding in one
place: a library of grant opportunities, grant applications from research
through closeout (with a budget, expenditures, compliance tasks and notes on
each), and the fundraising side — campaigns, donors, donations, pledges and
fundraising events — with dashboards and date-ranged reports for both.

It is an optional module, enabled per organization (module id `grants`). Every
page and every endpoint is gated on the module being enabled for the caller's
organization as well as on the permissions below.

---

## Key Features

<!-- video: 8df-approving-donor-names-vertical.mp4 -->

> **Short:** [Approve Donor Names Before They Go Public](https://www.youtube.com/shorts/-yxQD2P3iTA)

<!-- /video -->

<!-- video: 8ea-campaign-on-public-website-vertical.mp4 -->

> **Short:** [Put a Campaign on Your Website](https://www.youtube.com/shorts/w10gzomccwY)

<!-- /video -->

<!-- video: 8hl-pledge-payments-vertical.mp4 -->
<!-- /video -->

<!-- video: 8hy-business-donor-vertical.mp4 -->
<!-- /video -->

<!-- video: 8ij-grant-opportunity-vertical.mp4 -->
<!-- /video -->

<!-- video: 8im-record-donation-vertical.mp4 -->
<!-- /video -->

- **Grant opportunity library** — funding programs the department may apply
  to (agency, award range, match requirement, deadline type and date, category,
  federal program code), searchable and filterable by category and
  active/inactive. The API also stores a required-documents list, which the
  form does not edit. A range whose largest award is below its smallest, and
  a fixed deadline with no date, are refused by the form and the API alike. A program is edited from its card and retired (set
  inactive, never deleted) when it closes, so applications started from it
  keep their program; **Show retired** lists retired ones to reinstate. Every
  department starts with AFG, SAFER, FP&S and the Firehouse Subs Public
  Safety Foundation as opportunities of its own (seeded at creation, and by
  migration for existing departments), startable and editable like any other.
- **Application pipeline** — each application moves through a fixed lifecycle
  (see [Application lifecycle](#application-lifecycle)); the applications page
  has a pipeline (one column per status) and a server-paged, server-sorted
  table view with search.
- **Budget and expenditures** — budget line items per application (the API
  also stores a federal share / local match split, which the screens neither
  set nor show), listed in the order they were added; expenditures are recorded against the
  application and optionally a budget line, which keeps the line's spent and
  remaining amounts current.
- **Spending through Finance** — a Finance purchase request, check request or
  expense line can be charged to a budget line of an Awarded, Active or
  Reporting grant (**Paid from grant**; see
  [Finance](Module-Finance#paying-from-a-grant)). Final approval reserves the
  amount (the **Reserved** column; remaining = budgeted − spent − reserved);
  payment writes a read-only expenditure linked to the Finance request (the
  **Source** column); a denial, cancel, void or unsettle undoes it. Recording,
  editing or deleting an expenditure by hand needs `finance.manage`, and is
  meant for money spent outside Finance. A budget line any Finance request is
  charged to cannot be deleted (409). A purchase or check request that is more
  than its line has left can name a department budget line to cover the
  difference (see [Finance](Module-Finance#covering-a-grant-overrun)); the
  grant line then reserves and records only what it had left at final
  approval.
- **Overspend warnings** — spending past the award, or past a budget line,
  is accepted but flagged: create/update expenditure responses carry
  `warnings`, the write is audited as `grant_overspend_recorded`, and the
  application page shows a standing warning while spending exceeds the award.
- **Compliance tasks** — performance reports, financial reports, site visits,
  audits, equipment inventories, NFIRS submissions and closeout reports, with
  due dates, status and assignee. A standard set is generated automatically the
  first time an application becomes **Awarded** (see
  [Auto-generated compliance tasks](#auto-generated-compliance-tasks)).
- **Application assignee** — the **Assigned To** picker lists current members
  only (active or probationary) since 2026-11-19 (#4380); create and update
  refuse a newly chosen former member with a 400 "Only current members can be
  chosen as the assignee" (#4432). An application already assigned to someone
  who has left keeps them, shown "(former member)".
- **Notes** — a per-application timeline of typed notes; status changes and
  compliance-task generation add notes automatically.
- **Fundraising campaigns** — goal, running total, dates, type, and an optional
  restriction purpose for restricted funds. A grant application can link to a
  campaign that raises its local match. _(2026-12-05)_ A campaign's **Public
  website** control (`fundraising.manage`) marks it for the department's
  [Public Website](Public-Website) Support page and chooses, separately,
  whether its goal, amount raised and a progress bar are shown
  (`publicPageEnabled`, `publicShowGoal`, `publicShowRaised`,
  `publicShowProgress`, all off by default). It is listed only while
  **Active** and the website's **List fundraising goals** switch is on.
  _(2026-12-09)_ While listed it also has a page of its own on the website,
  `/support/<publicSlug>`. `publicSlug` is set by the server from the name
  when the campaign is made and is reported on every campaign; a rename does
  not change it. _(2026-12-22)_ It can be edited (**Web address**) until the
  campaign is first listed, then `publicAddressFixed` is true and a change is
  refused.
  _(2026-12-06)_ Under **Donors** it also chooses what is said about donors
  (`publicDonorDisplay`: `off`, the default; `count`, completed gifts,
  anonymous ones included; or `names`). Names are reviewed in **Names to
  review** on the same dialog: each completed, non-anonymous gift's name (or,
  _(2026-12-09)_, the **Name to show publicly** typed on the gift,
  `publicNameRequested`, where the donor asked for other wording) is
  approved or declined one by one or, _(2026-12-07)_, ticked and decided
  together with **Approve selected** / **Decline selected**. A decision is
  kept against the exact text reviewed (`donations.public_name`,
  `public_name_decision`), so an edited name waits for review again; a batch
  leaves any gift whose name changed since the list loaded and reports it.
  Moving the gift to another campaign, or marking the gift or donor anonymous
  and then un-marking it, sends the name back to review _(2026-12-22, GF2-48)_.
  No amount is ever printed beside a name. _(2026-12-07)_ While names are
  waiting, the Campaigns page says how many at the top and puts an **N names
  to review** badge beside the campaign's **Public website** button, and
  managers get a daily email with the count (see Reminders below).
- **Donor records** — contact details, donor type, giving totals (total
  donated, donation count, first and last donation date, kept current as
  donations are recorded), tags and communication preferences.
- **Donations and pledges** — donations with payment method and status,
  recurring flag, dedications (in honor / in memory); pledges with fulfilled
  amount, due date and status. Receipts and thank-you letters are not tracked
  (the Receipt column is never filled; see `docs/KNOWN_LIMITATIONS.md`). A
  donation can pay toward an open pledge of the same donor (`pledgeId`); a
  completed one moves the pledge's fulfilled amount and status, and editing or
  refunding it moves them back by the difference.
- **Fundraising events** — dinners, galas, auctions, raffles, golf outings and
  walkathons, with ticketing, attendance, revenue goal, actual revenue and
  expenses; optionally linked to a calendar event. _(2026-12-26)_ An event
  linked to a campaign adds its actual revenue less expenses, never below zero,
  to the campaign's raised total, the main dashboard's campaign progress and a
  restricted fund's received. The Grants dashboard's **Total Raised** and the
  Fundraising report count donations only.
- **Zeffy** _(2026-11-01)_ — donations, event tickets and memberships sold
  through [Zeffy](Integration-Zeffy) are read in and recorded on a linked
  fundraising campaign, fundraising event or dues schedule. Read-only: nothing
  is written to Zeffy. A dues payment waits as **Awaiting confirmation** until
  a treasurer confirms whose dues it pays _(2026-11-21)_.
- **Dashboard and reports** — the dashboard combines grant and fundraising
  figures; the reports page has **Grants** and **Fundraising** tabs over a date
  range.

### Anonymous donors

A donation or donor marked anonymous is shown in full only to callers holding
`fundraising.manage` (who need the identity for receipting). For a caller with
only `fundraising.view`, an anonymous donation's donor name, email, requested
public name, donor id and pledge id are cleared and it is reported with
`isAnonymous: true`. _(2026-12-18, owner decision 2026-12-16)_ The same applies
to every gift whose linked donor is anonymous, marked anonymous or not, so a
query feeding `present_donation` must `selectinload(Donation.donor)` (an
unloaded donor raises rather than leaking the name). An anonymous donor reads as "Anonymous donor" with contact
details, company, notes and linked user cleared. A view-only donor search does
not match anonymous donors. Amounts, dates, campaign and payment fields stay
visible, since the totals are built from them. The logic lives in
`app/services/donor_privacy.py`.

_(2026-12-22, GF2-28)_ `GET /grants/zeffy/payments` follows the same rule: on
an anonymous gift, a caller who holds only `fundraising.view` does not get the
payer or the receipt. The receipt address is no longer copied into a Zeffy
donation's `notes`.

### Dates

The dashboards' "today", the default due date of a generated equipment
inventory task, and a compliance task's `completed_date` use the organization's
calendar day (`resolve_org_today`, `America/New_York` when the organization has
no timezone). A donor's first and last donation dates are the organization's
calendar day of the donation timestamp. Report date ranges are interpreted in
the organization's timezone, falling back to UTC when none is set
(`app/utils/org_timezone.py`).

---

## Pages

<!-- video: 8id-fundraising-event-vertical.mp4 -->
<!-- /video -->

Every page requires the `grants` module to be enabled.

| URL                                  | Page                                | Permission           |
| ------------------------------------ | ----------------------------------- | -------------------- |
| `/grants`                            | Grants & Fundraising home           | `fundraising.view`   |
| `/grants/opportunities`              | Grant opportunities                 | `fundraising.view`   |
| `/grants/opportunities/new`          | New grant opportunity               | `fundraising.manage` |
| `/grants/opportunities/:id/edit`     | Edit grant opportunity              | `fundraising.manage` |
| `/grants/applications`               | Grant applications                  | `fundraising.view`   |
| `/grants/applications/new`           | New grant application               | `fundraising.manage` |
| `/grants/applications/:id`           | Grant application detail            | `fundraising.view`   |
| `/grants/applications/:id/edit`      | Edit grant application              | `fundraising.manage` |
| `/grants/campaigns`                  | Fundraising campaigns               | `fundraising.view`   |
| `/grants/donors`                     | Donors                              | `fundraising.view`   |
| `/grants/donations`                  | Donations                           | `fundraising.view`   |
| `/grants/donations/new`              | Record a donation                   | `fundraising.manage` |
| `/grants/donations/:donationId/edit` | Edit a donation                     | `fundraising.manage` |
| `/grants/pledges`                    | Pledges                             | `fundraising.view`   |
| `/grants/events`                     | Fundraising events                  | `fundraising.view`   |
| `/grants/zeffy`                      | Zeffy campaigns and payments        | `fundraising.view`   |
| `/grants/reports`                    | Reports (Grants / Fundraising tabs) | `fundraising.view`   |

Campaigns, donors, pledges and fundraising events have no separate detail
routes; they are created and edited on their list pages (campaigns in a form
on the page itself, the others in dialogs), which offer those actions
only to `fundraising.manage`. The applications page accepts
`?status=<status>` or `?group=active|pending|funded` (the dashboard's KPI cards
link with `group`).

Routes are defined in `frontend/src/modules/grants-fundraising/routes.tsx`.

---

## API Endpoints

<!-- video: 8iq-retire-opportunity-vertical.mp4 -->
<!-- /video -->

All endpoints are under `/api/v1/grants`, gated on the `grants` module. Reads
require `fundraising.view`; every create, update and delete requires
`fundraising.manage`. Updates use `PUT`. Request and response bodies are
camelCase (`alias_generator=to_camel` in `app/schemas/grant.py`).

```
# Grant opportunities
GET    /grants                                          # List (category, active_only, search)
POST   /grants                                          # Create
GET    /grants/{opportunity_id}                         # Get
PUT    /grants/{opportunity_id}                         # Update

# Grant applications
GET    /grants/applications                             # List; X-Total-Count header
POST   /grants/applications                             # Create
GET    /grants/applications/{application_id}            # Get (includes allowedNextStatuses)
PUT    /grants/applications/{application_id}            # Update

# Budget items
GET    /grants/applications/{app_id}/budget-items       # List for an application
POST   /grants/applications/{app_id}/budget-items       # Create
PUT    /grants/budget-items/{item_id}                   # Update
DELETE /grants/budget-items/{item_id}                   # Delete

# Expenditures
GET    /grants/applications/{app_id}/expenditures       # List for an application
POST   /grants/applications/{app_id}/expenditures       # Create (finance.manage; may return warnings)
PUT    /grants/expenditures/{expenditure_id}            # Update (finance.manage; 409 on a Finance-recorded row)
DELETE /grants/expenditures/{expenditure_id}            # Delete (finance.manage; 409 on a Finance-recorded row)

# Grant lines in Finance (finance endpoints)
GET    /finance/grant-lines                             # Picker: open grants' line names (request/view/approve/manage)
GET    /finance/grant-accounts                          # Lines with posting accounts (finance.manage)
PUT    /finance/grant-lines/{id}/posting                # Account, offset account, functional class (finance.manage)

# Compliance tasks
GET    /grants/compliance-tasks                         # List (application_id, status, due_before)
POST   /grants/applications/{app_id}/compliance-tasks   # Create
PUT    /grants/compliance-tasks/{task_id}               # Update
DELETE /grants/compliance-tasks/{task_id}               # Delete (hard delete; bin button on the Compliance tab since #5179)

# Notes
GET    /grants/applications/{app_id}/notes              # List
POST   /grants/applications/{app_id}/notes              # Add

# Campaigns
GET    /grants/campaigns                                # List (status, campaign_type)
POST   /grants/campaigns                                # Create
GET    /grants/campaigns/{campaign_id}                  # Get
PUT    /grants/campaigns/{campaign_id}                  # Update
DELETE /grants/campaigns/{campaign_id}                  # Remove (clears active); 400 while anything refers to it (#5179)
GET    /grants/campaigns/{campaign_id}/public-names     # Donor names offered for the public website, with status (fundraising.manage)
PUT    /grants/campaigns/{campaign_id}/public-names/{donation_id}  # Approve or decline one name; 409 if it changed (fundraising.manage)
POST   /grants/campaigns/{campaign_id}/public-names/decisions      # Decide up to 2,000 names; returns decided and skipped (fundraising.manage)
GET    /grants/public-names/waiting                     # Count of donor names waiting per campaign, no names (fundraising.manage)

# Donors
GET    /grants/donors                                   # List (search)
POST   /grants/donors                                   # Create
GET    /grants/donors/{donor_id}                        # Get
PUT    /grants/donors/{donor_id}                        # Update

# Donations
GET    /grants/donations                                # List (campaign_id, donor_id, dates)
POST   /grants/donations                                # Record
PUT    /grants/donations/{donation_id}                  # Update

# Pledges
GET    /grants/pledges                                  # List (status)
POST   /grants/pledges                                  # Create
PUT    /grants/pledges/{pledge_id}                      # Update

# Fundraising events
GET    /grants/fundraising-events                       # List (campaign_id, status)
POST   /grants/fundraising-events                       # Create
PUT    /grants/fundraising-events/{event_id}            # Update

# Dashboard and reports
GET    /grants/dashboard                                # Combined grant + fundraising dashboard
GET    /grants/reports/grants                           # Grant report (start_date, end_date)
GET    /grants/reports/fundraising                      # Fundraising report (start_date, end_date)
```

Donors, donations, pledges and fundraising events have no delete endpoint.
`GET /grants/applications` takes `status`, `status_group`
(`active` / `pending` / `funded`; an unknown group is a 400), `priority`,
`assigned_to`, `search` (program name or agency), `sort`, `order`, `skip` and
`limit`. Every list endpoint pages in the database query.

Endpoints are defined in `backend/app/api/v1/endpoints/grants.py`; business
logic is in `app/services/grant_service.py` and
`app/services/fundraising_service.py`.

---

## Application lifecycle

<!-- video: 8hs-application-stages-vertical.mp4 -->
<!-- /video -->

<!-- video: 8in-grant-application-vertical.mp4 -->
<!-- /video -->

`application_status` takes one of: `researching`, `preparing`,
`internal_review`, `submitted`, `under_review`, `awarded`, `denied`, `active`,
`reporting`, `closed`.

A new application may start at any status. After that, a status change must be
a step in `APPLICATION_STATUS_TRANSITIONS` (`app/models/grant.py`); any other
change is refused with a 400 that names the allowed next statuses, before
anything is written. The edit form's status picker offers only the allowed
next statuses plus the current one.

| From                                          | May move to                         |
| --------------------------------------------- | ----------------------------------- |
| `researching`, `preparing`, `internal_review` | each other, or `submitted`          |
| `submitted`                                   | `under_review`, `awarded`, `denied` |
| `under_review`                                | `submitted`, `awarded`, `denied`    |
| `awarded`                                     | `active`, `closed`                  |
| `denied`                                      | `researching`                       |
| `active`                                      | `reporting`, `closed`               |
| `reporting`                                   | `active`, `closed`                  |
| `closed`                                      | `reporting`                         |

The lifecycle governs status only; other fields of a closed application remain
editable. The dashboard's status groups are `active` (active, reporting),
`pending` (researching through under_review) and `funded` (awarded, active,
reporting, closed), defined once in `APPLICATION_STATUS_GROUPS`.

### Auto-generated compliance tasks

<!-- video: 8hn-award-creates-tasks-vertical.mp4 -->
<!-- /video -->

The first time an application becomes `awarded`, the service creates (once —
guarded by the application's `compliance_tasks_generated` flag):

- a **Performance Report #n** for each reporting period between the grant start
  and end dates, at the application's `reporting_frequency`
  (monthly / quarterly / semi-annual / annual). Each due date is the start
  date plus n periods _(2026-11-27)_, so a January 31 start gives Feb 28,
  Mar 31, Apr 30; stepping from the previous date used to hold every later
  report on the 28th;
- a **Grant Closeout Report** due on `final_report_due` when entered, otherwise
  120 days after the grant end date _(2026-12-22, GF2-5)_;
- a **Grant-Funded Equipment Inventory** task when the linked opportunity's
  category is `equipment` or `vehicles`.

Generation runs on a status change into `awarded` and on creation as `awarded`.
An update that adds dates or a frequency to an awarded, active or reporting
grant adds the tasks newly called for, never one the old dates already called
for, so a deleted task stays deleted. The update locks the application's row, so
two at once make one set _(2026-12-22, GF2-3, GF2-34)_.

### Dashboard figures _(2026-11-27)_

<!-- video: 8ip-event-results-vertical.mp4 -->
<!-- /video -->

- **Outstanding pledges** sums `greatest(pledged − fulfilled, 0)` over
  pending, partial and **overdue** pledges, the set the reminders treat as
  open. Overdue pledges were left out before, and an over-received pledge
  subtracted from the rest.
- **Total raised YTD / 12 months** count completed donations from the
  department's local midnight (the reporting time zone), as the fundraising
  report does; they were bounded at UTC midnight.
- **Compliance tasks due** lists pending, in-progress and overdue-status tasks
  due within 30 days or already past due (first 10 by due date); tasks marked
  overdue were filtered out before.
- **Grant report compliance summary** _(2026-12-14, #5267)_ —
  `GET /grants/reports/grants` counts `overdue` as tasks with status
  `overdue` plus `pending` / `in_progress` tasks whose `due_date` is before
  the department's today; `pending` is the open tasks not yet past due. A
  task's stored status is unchanged. Before, `overdue` counted the status
  alone, so a late task sat under `pending`.
- `PUT /grants/pledges/{id}` re-settles `status` through `pledge_status_after`
  when the pledged or fulfilled amount changes and no `status` is sent.
- A budget item's `amountRemaining` is set on create and update, not only when
  an expenditure is recorded.
- The Donations page total counts `completed` donations only ("Total received
  (N completed gifts)").

### Reminders

<!-- video: 8ei-donor-names-waiting-vertical.mp4 -->

> **Short:** [Donor Names Waiting for Review](https://www.youtube.com/shorts/vbnn-PT36l4)

<!-- /video -->

<!-- video: 8hv-record-a-pledge-vertical.mp4 -->
<!-- /video -->

<!-- video: 8hw-compliance-tasks-vertical.mp4 -->
<!-- /video -->

The daily `grant_reminders` scheduled task
(`app/services/grant_reminder_notifications.py`) sends two email-only
reminders and one email-only notice, under the optional `fundraising_duties`
email kind:

- **Compliance tasks** that are not completed or waived: once from
  `reminder_days_before` days before the due date, and once on the due date
  (or, if missed, up to 7 days after). It goes to the task's `assigned_to`
  when that member is active in the department and holds `fundraising.view` or
  `fundraising.manage`, otherwise to the active `fundraising.manage` holders.
- **Pledges** with `reminder_enabled`, a due date, a status of pending,
  partial or overdue, and a balance still owed: 14 days and 1 day before the
  due date, to the active `fundraising.manage` holders. The donor is never
  emailed.
- **Donor names waiting for review** on an Active campaign marked for the
  public website and set to show names (a Draft or Paused campaign's names
  are counted once it is Active): one email a day
  to the active `fundraising.manage` holders with the number waiting on each
  campaign and no name. A member is sent it only when a name is waiting that
  no earlier notice to them covered. The Campaigns page shows the same count
  (`GET /grants/public-names/waiting`).

Each send is recorded in `notification_logs`, keyed on the task or pledge,
its due date and the reminder, so a restart or second run sends nothing and a
moved due date starts afresh. `last_reminder_sent` is stamped on the row.
The names notice records each gift it covered with a digest of the name as it
then read, not the name.
Departments with the module switched off are skipped.

---

## Data Model

<!-- video: 8io-grant-budget-items-vertical.mp4 -->
<!-- /video -->

Eleven tables, all in `backend/app/models/grant.py`. Tables carrying
`organization_id` are org-scoped directly; budget items, expenditures,
compliance tasks and notes are scoped through their application.

| Table                    | Purpose                                                                                            |
| ------------------------ | -------------------------------------------------------------------------------------------------- |
| `grant_opportunities`    | Funding programs: agency, award range, match requirement, deadline, category, documents            |
| `grant_applications`     | Applications: status, amounts requested/awarded/match, dates, reporting, assignee, linked campaign |
| `grant_budget_items`     | Budget lines per application: category, budgeted/spent/remaining, federal share, local match       |
| `grant_expenditures`     | Spending per application, optionally against a budget line; vendor, invoice, approval              |
| `grant_compliance_tasks` | Reporting and compliance obligations per application                                               |
| `grant_notes`            | Typed timeline notes per application                                                               |
| `fundraising_campaigns`  | Campaigns: goal, current amount, dates, status, restriction                                        |
| `donors`                 | Donor records and giving totals; optionally linked to a member (`user_id`)                         |
| `donations`              | Gifts, optionally linked to a campaign and a donor                                                 |
| `pledges`                | Pledged amounts, optionally linked to a campaign and a donor                                       |
| `fundraising_events`     | Fundraising events per campaign, optionally linked to a calendar `events` row                      |

The full column list for each table is in the generated
[database schema reference](https://github.com/thegspiro/the-logbook/blob/main/docs/DATABASE_SCHEMA.md).

### Enums

<!-- video: 8ie-create-campaign-vertical.mp4 -->
<!-- /video -->

| Enum                     | Values                                                                                                                                  |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------- |
| `ApplicationStatus`      | researching, preparing, internal_review, submitted, under_review, awarded, denied, active, reporting, closed                            |
| `GrantCategory`          | equipment, staffing, training, prevention, facilities, vehicles, wellness, community, other                                             |
| `DeadlineType`           | fixed, recurring, rolling                                                                                                               |
| `GrantPriority`          | low, medium, high, critical                                                                                                             |
| `ReportingFrequency`     | monthly, quarterly, semi_annual, annual                                                                                                 |
| `BudgetItemCategory`     | equipment, personnel, training, contractual, supplies, travel, construction, indirect, other                                            |
| `ComplianceTaskType`     | performance_report, financial_report, progress_update, site_visit, audit, equipment_inventory, nfirs_submission, closeout_report, other |
| `ComplianceTaskStatus`   | pending, in_progress, completed, overdue, waived                                                                                        |
| `GrantNoteType`          | general, status_change, document_added, contact_made, milestone, financial, compliance                                                  |
| `CampaignType`           | general, equipment, training, community, memorial, event, other                                                                         |
| `CampaignStatus`         | draft, active, paused, completed, cancelled                                                                                             |
| `DonorType`              | individual, business, foundation, government, other                                                                                     |
| `PaymentMethod`          | cash, check, credit_card, bank_transfer, paypal, venmo, other                                                                           |
| `PaymentStatus`          | pending, completed, failed, refunded, cancelled                                                                                         |
| `RecurringFrequency`     | weekly, monthly, quarterly, annually                                                                                                    |
| `DedicationType`         | in_honor, in_memory                                                                                                                     |
| `PledgeStatus`           | pending, partial, fulfilled, cancelled, overdue                                                                                         |
| `FundraisingEventType`   | dinner, gala, auction, raffle, golf_outing, walkathon, other                                                                            |
| `FundraisingEventStatus` | planning, open, sold_out, completed, cancelled                                                                                          |

### Implementation notes

<!-- video: 8cs-remove-a-campaign-vertical.mp4 -->

> **Short:** [Remove a Campaign Entered by Mistake](https://www.youtube.com/shorts/G5cccVICO5E)

<!-- /video -->

- **`grant_notes.note_metadata`** — the column cannot be named `metadata`
  (it would shadow SQLAlchemy's `Base.metadata`). The API reads and writes it
  as `metadata` via a validation/serialization alias.
- **Running totals** — a campaign's `current_amount` and a donor's giving
  totals, and a budget line's `amount_spent`, are recomputed by the service when
  donations or expenditures change, under a row lock on the campaign, donor or
  budget line so concurrent writes do not lose an update.
- **Re-fetch after a detail write** _(2026-12-01, GF2-22)_ — budget line,
  expenditure, compliance task and note writes re-read the grant through
  `refreshAfterWrite` in `grantsStore.ts`, outside the write's own `try`. A
  saved write whose re-read fails sets "Saved, but the grant could not be
  refreshed. Reload the page to see the latest totals." rather than a failed
  save, and the re-read applies only while that grant is still open and no
  newer load has started.
- **List loads** _(2026-12-01, GF2-24)_ — Donors and Campaigns keep only the
  newest request's answer and show a load failure with **Try again**, not an
  empty directory. _(2026-12-05, GF2-41 to GF2-43)_ Pledges, Fundraising
  Events, Reports and the Zeffy payments list now do the same; the Zeffy list
  has its own failure state, separate from the connection's. The dashboard
  shows a failed load with **Try again** rather than $0 figures, names
  directory donors in Recent Donations, and lists every pipeline stage
  (GF2-39). `PipelineSummaryItem` is typed snake_case, matching the plain
  dicts the API sends inside an otherwise camelCase response (GF2-40).
- **Donation edits send only changed money fields** _(2026-12-05, GF2-37)_ —
  `DonationFormPage` omits `amount` and `paymentStatus` unless the user
  changed them, so a form opened before a Zeffy refund cannot mark the gift
  Completed again. The backend already leaves an omitted field alone.
- **Deadlines are department calendar days** _(2026-12-05, GF2-38)_ — the
  pipeline card, opportunity deadlines and compliance tasks use
  `calendarDaysFromToday(date, tz)`, and a deadline today reads **Due
  today**. _(2026-12-06)_ An opportunity with no date reads **Recurring
  deadline** or **Rolling deadline** by its `deadlineType`, and **Not known**
  when the type is unset; before, an unset type read as rolling.
- **Pickers keep an unlisted link** _(2026-12-05, GF2-44)_ — the pledge and
  event dialogs show "Linked donor/campaign (not in this list)"; the
  application form lists a retired opportunity, marked "— retired", so it can
  be unlinked.
- **What can be deleted** _(owner decision 2026-12-12; #5178, #5179)_ —
  opportunities and applications have no delete at all: an opportunity is
  retired, an application moves to Denied or Closed, because an application's
  budget lines, expenditures, tasks and notes are the audit record. A
  compliance task is hard-deleted from the bin on its row on the Compliance &
  Follow-Up tab ("Delete this compliance task?", **Delete task** / **Keep
  it**); nothing records the deletion in the Activity Log or the audit log. A
  campaign's bin (**Remove campaign**) clears `active`, which hides it
  everywhere and cannot be undone from the app. `delete_campaign` refuses
  with a 400 a campaign that any donation, pledge, fundraising event, Zeffy
  link, grant application, purchase request, expense line or check request
  points at ("This campaign has … recorded against it, so it cannot be
  removed. Set its status to Completed or Cancelled instead."), because those
  break quietly once the campaign reads as not found.
- **Money edits are audit-logged** _(2026-12-22, GF2-29)_: hand edits to
  donations, pledges, budget lines and expenditures, as Zeffy's own writes
  already were. A row names a changed donor only as a changed field.
  _(2026-12-26)_ A fundraising event's revenue, expenses and campaign are
  recorded the same way, since they count toward the campaign.
  _(2026-12-05, GF2-31)_ A campaign's public-website
  choices are: `campaign_public_website_changed` names the user and each
  changed choice's old and new value. _(2026-12-10, GF2-45)_ The **Donors**
  choice (`public_donor_display`) is in that record too; before, it was the
  one choice left out.

---

## Permissions

<!-- video: 8ib-grant-expenditure-vertical.mp4 -->
<!-- /video -->

| Permission           | Grants                                                                       |
| -------------------- | ---------------------------------------------------------------------------- |
| `fundraising.view`   | Every page and every read endpoint; anonymous donor identities stay hidden   |
| `fundraising.manage` | Create, edit and delete across the module; sees anonymous donors' identities |

Grant **expenditures** are the exception: recording, editing or deleting one
by hand, and setting a budget line's posting accounts and class, need
`finance.manage`, not `fundraising.manage`. Spending charged through Finance
arrives on its own and is read-only on the grant.

Among the default positions, `fundraising.view` is held by the Chief, Deputy
Chief, Assistant Chief, Captain, Lieutenant, President, Vice President,
Treasurer, Board of Directors and Fundraising Chair; `fundraising.manage` by the
Chief, Deputy Chief, President, Vice President, Treasurer and Fundraising Chair
(the IT Manager holds `*`). See [Role System](Role-System).

---

## Enabling the module

Enable it per organization via **Settings > Organization > Modules** (stored in
the organization's `enabled_modules` setting). There is no deployment-level
environment flag.

---

**See also:** [Zeffy Integration](Integration-Zeffy) ·
[Original design research](https://github.com/thegspiro/the-logbook/blob/main/docs/GRANTS_FUNDRAISING_MODULE.md) ·
[Security review GF-22](https://github.com/thegspiro/the-logbook/blob/main/docs/security-review/GF-22-grants-fundraising.md)
