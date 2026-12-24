# Admin Hours Module

The Admin Hours module tracks administrative work hours for department members via QR code clock-in/clock-out or manual entry, with configurable approval workflows.

---

## Key Features

- **QR Code Clock-In/Clock-Out** — Scan a printed QR code at a work location to start/stop tracking time
- **Manual Entry** — Submit hours retroactively with date, duration, and notes
- **Configurable Categories** — Define work categories (e.g., Committee Meeting, Building Maintenance, Fundraising, Training Prep)
- **Auto-Approve Thresholds** — A category that requires approval can still auto-approve entries under a set number of hours (**Auto-approve under (hours)**). Approval settings govern **clock-in/clock-out sessions and event attendance credit only** — hours a member logs manually always go to an officer, whatever the category says. See [Where auto-approval applies](#where-auto-approval-applies-2026-09-27)
- **Approval Workflow** — Admins review, approve, or reject pending entries from the management dashboard
- **Separation of Duties** _(2026-08-01)_ — Nobody can approve their own hours entry, even holding the approval permission. Officers log time into the same pool they approve, so a second person has to sign it off. Rejecting your own entry is still allowed — withdrawing a claim is not a conflict.
- **Personal Hours Log** — Members view their own hours, active sessions, and submission history
- **Prominent Clock-Out Card** — Active sessions display a full-width card with elapsed time and prominent clock-out button (replaces the previous slim banner)
- **Summary Dashboard** — Admin view of total hours, pending reviews, entries by category, and per-member breakdowns
- **Printable QR Codes** — Generate and print QR codes per category for posting at work locations
- **NFC Tags** — _(2026-08-18)_ Write a category's clock-in URL to a reusable tag from `/admin-hours/categories/:id/qr-code`, and read one with **Tap Tag** on My Admin Hours. See [NFC Tags](#nfc-tags-2026-08-18) below
- **Pagination & Filters** — Filter entries by status, category, member, and date range with paginated results
- **Bulk Approve** — Select multiple pending entries and approve them in one action (your own entries are skipped, as above). _(2026-12-06, #4998)_ The message names how many were skipped: "Approved 1 entry (1 of your own left for another approver)". _(2026-12-11, AH2-48)_ It also names entries no longer pending (reviewed by another officer or withdrawn since the page loaded): "… (1 of your own left for another approver; 2 no longer pending)". A repeated id counts once (AH2-47)
- **CSV Export** — Export filtered admin hours data to CSV for external reporting.
  The export, and the Admin Hours report's downloads, end with a **Source**
  column: **Imported** for `entry_method = import`, otherwise **The Logbook**
  _(2026-11-19, #4355)_
- **Dashboard Integration** — Admin hours summary widget on the main Dashboard page
- **Reports Integration** — Admin hours data included in the Reports page
- **Member Profile Integration** — Individual member's admin hours visible on their profile page
- **Department Overview Integration** — Aggregate admin hours statistics in the Department Overview
- **Correct, Withdraw or Resubmit Your Own Entries** — _(2026-09-27)_ On My Admin Hours a member can **Edit** an entry awaiting review, **Edit & resubmit** one an officer rejected, or **Withdraw** either. Approved entries are an officer's to change. See [Members correct their own entries](#members-correct-their-own-entries-2026-09-27)
- **Officer Edits** — Holders of `admin_hours.manage` can still edit any pending entry (times, category, description) from the management screen
- **Active Sessions Management** — View and manage active clock-in sessions; stale sessions from other users are filtered out

---

## Pages

| URL                                           | Page                                                         | Permission           |
| --------------------------------------------- | ------------------------------------------------------------ | -------------------- |
| `/admin-hours`                                | My Admin Hours                                               | Authenticated        |
| `/admin-hours/manage`                         | Admin Hours (management)                                     | `admin_hours.manage` |
| `/admin-hours/categories/:categoryId/qr-code` | A category's QR code (and, for managers, its NFC tag writer) | Authenticated        |
| `/admin-hours/:categoryId/clock-in`           | QR Clock-In Landing                                          | Authenticated        |

The management page (titled **Admin Hours** under Administration) has six tabs:
**Categories**, **Active Sessions**, **Pending Review**, **All Entries**,
**Summary**, and **Review Rules**. In the menu, every member's link to
`/admin-hours` reads **My Admin Hours** (it read **Admin Hours** before, the
same as the officers' row) and is not highlighted on the management page.

> **Corrected 2026-10-04.** This table previously listed `/admin-hours/qr-codes`
> and `/admin-hours/clock-in`. Neither route exists: the QR code and the
> clock-in landing are both per category, at the addresses above.

---

## Workflow

### QR Code Clock-In

1. Admin creates a category (e.g., "Building Maintenance") in **Manage > Categories**
2. In **Categories**, choose **View QR Code** on the category, then choose
   **Print QR Code** and post it at the work location
3. Member scans the QR code with their phone camera or the in-app scanner
4. Member is taken to the clock-in page and clicks **Clock In**
5. When done, member returns to the page (or scans again) and clicks **Clock Out**. The confirmation's **Status** line reads the entry's status as a label, such as **Pending review** or **Approved**, not the stored code
6. Entry is submitted — approved at once if the category does not require approval or the session ran shorter than its **Auto-approve under** threshold; otherwise queued for review. A session that ran past the category's max hours is credited the limit and goes to review, whether the member clocks out or the 30-minute check closes it first _(2026-11-28)_

The QR page also tells a member who has an NFC tag to tap it ("Have an NFC tag here? Tap it with your phone to clock in or out."), and the My Admin Hours header carries a **Tap a tag to clock in** button. The tag writer is offered only to `admin_hours.manage`, closed behind **Set up an NFC tag** _(2026-10-03)_.

### Manual Entry

1. Member navigates to **My Admin Hours**
2. Clicks **Log Hours Manually**
3. Selects category, enters start and end time (or a quick-duration preset), and an optional description
4. Clicks **Submit for review** — the toast reads "Hours submitted for review"

**A manual entry always goes to an officer for review, whatever the category's
approval settings.** The member supplies both the start and the end, so
auto-approving it would let anyone credit themselves backdated time (security
finding AH-1). The form says so above its fields.

### Correcting or withdrawing an entry _(2026-09-27)_

1. On **My Admin Hours**, find the entry in the list (the **Awaiting review**
   card is a button: it filters the list to pending entries and moves focus there)
2. **Edit** (pending) or **Edit & resubmit** (rejected) opens an inline editor
   — category, start, end and description. **Save changes** / **Resubmit**
3. **Withdraw** asks first ("Withdraw these hours?", **Keep it** / **Withdraw**)
   and keeps the entry in the member's history as _withdrawn_

![My Hours showing pending and rejected entries, the rejection reason, and the Edit & resubmit and Withdraw actions](./images/admin-hours-rejected-entry.png)

![The rejected entry's inline editor with the Returned with reason and the Resubmit button](./images/admin-hours-resubmit-entry.png)

### Approval

1. Admin opens **Administration → Admin Hours** (`/admin-hours/manage`)
2. Reviews pending entries in the **Pending Review** queue
3. Selects **Approve**, or **Deny**. **Deny** opens a **Reason for rejecting**
   box with its own **Deny** button; an empty reason, or one of only spaces,
   is refused: "Enter a reason for rejecting this entry". The toast reads
   "Entry rejected" and the entry's status reads **Rejected**. A rejection is
   not final: the member can correct the entry and resubmit it, which returns
   it to this queue

---

## API Endpoints

All under `/api/v1/admin-hours`. `M` = requires `admin_hours.manage`; the rest
need only a signed-in member and act on the caller's own records.

```
GET    /categories                         # List categories
POST   /categories                         # M  Create category
PATCH  /categories/{category_id}           # M  Update category
DELETE /categories/{category_id}           # M  Delete category
GET    /categories/{category_id}/qr-data   # What the QR / NFC page renders

POST   /clock-in/{category_id}             # Start a session
POST   /clock-out/{entry_id}               # End your session
POST   /clock-out-by-category/{category_id} # End your session from the category's QR
GET    /active                             # Your open session, if any
GET    /active-sessions                    # M  Everyone's open sessions
POST   /entries/{entry_id}/force-clock-out # M  End someone else's session
POST   /close-stale-sessions               # M  Close sessions past their category's max hours

POST   /entries                            # Log hours manually (always pending)
GET    /entries/my                         # Your entries (paginated, filterable)
PATCH  /entries/my/{entry_id}              # Correct your own pending/rejected entry (2026-09-27)
POST   /entries/my/{entry_id}/withdraw     # Withdraw your own pending/rejected entry (2026-09-27)

GET    /entries                            # M  All entries, with filters
PATCH  /entries/{entry_id}                 # M  Edit a pending entry
POST   /entries/{entry_id}/review          # M  Approve or reject (reason required to reject)
POST   /entries/bulk-approve               # M  Approve several (your own are skipped; returns approved_count and skipped_self)
GET    /pending-count                      # M  Badge count
GET    /entries/export                     # M  CSV export (times in the department's timezone)

GET    /summary                            # Totals; scoped to you unless M and no user named
GET    /compliance/{user_id}               # Requirement progress
GET    /event-mappings                     # Event type -> category mappings
POST   /event-mappings                     # M
PATCH  /event-mappings/{mapping_id}        # M
DELETE /event-mappings/{mapping_id}        # M
GET    /settings                           # M  Review rules (changed through PATCH /organization/settings, settings.manage)
POST   /seed-defaults                      # M  Seed the default categories
```

> **Corrected 2026-10-04.** The list this replaces named routes that do not
> exist (`/clock-in` and `/clock-out` without an id, `/manual-entry`,
> `/my-entries`, `PATCH /entries/{id}/approve` and `/reject`). The paths above
> are read from `backend/app/api/v1/endpoints/admin_hours.py`.

---

## Permissions

| Permission           | Description                                                                                                                       |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `admin_hours.view`   | Registered, but no route checks it — every member reaches their own hours by signing in                                           |
| `admin_hours.log`    | Registered, but no route checks it — clocking in/out, manual entries and correcting your own entries need only a signed-in member |
| `admin_hours.manage` | Create/edit categories, approve/reject entries, view all members' hours, write NFC tags                                           |

> **Corrected 2026-10-04.** `admin_hours.view` and `admin_hours.log` were
> described as gating a member's own hours. Neither is consulted by any
> endpoint or route; see also the 2026-09-05 dashboard note below.

---

## Data Model

### AdminHoursCategory

| Field                      | Type    | Description                                                                  |
| -------------------------- | ------- | ---------------------------------------------------------------------------- |
| `id`                       | UUID    | Primary key                                                                  |
| `organization_id`          | UUID    | FK to organizations                                                          |
| `name`                     | String  | Category name (e.g., "Building Maintenance")                                 |
| `description`              | Text    | Optional description                                                         |
| `color`                    | String  | Hex colour for the UI                                                        |
| `require_approval`         | Boolean | Whether clocked sessions and event credit need an officer (default true)     |
| `auto_approve_under_hours` | Float   | With approval required, sessions shorter than this are approved on clock-out |
| `max_hours_per_session`    | Float   | A session past this is capped at it and sent for review (sweep or clock-out) |
| `is_active`                | Boolean | Active/inactive status                                                       |
| `sort_order`               | Integer | Display order                                                                |

### AdminHoursEntry

| Field                    | Type     | Description                                                                      |
| ------------------------ | -------- | -------------------------------------------------------------------------------- |
| `id`                     | UUID     | Primary key                                                                      |
| `organization_id`        | UUID     | FK to organizations                                                              |
| `user_id`                | UUID     | FK to users (member who worked)                                                  |
| `category_id`            | UUID     | FK to admin_hours_categories                                                     |
| `clock_in_at`            | DateTime | Start time (UTC)                                                                 |
| `clock_out_at`           | DateTime | End time (UTC; null while active)                                                |
| `duration_minutes`       | Integer  | Computed duration                                                                |
| `description`            | Text     | Optional, from the member                                                        |
| `entry_method`           | Enum     | `qr_scan`, `nfc_station`, `manual`, `event_attendance`, `import`, `crr_activity` |
| `source_event_id`        | UUID     | The event an `event_attendance` entry came from                                  |
| `source_rsvp_id`         | UUID     | The RSVP behind an `event_attendance` entry                                      |
| `source_crr_activity_id` | UUID     | The community risk reduction activity a `crr_activity` entry was credited from   |
| `status`                 | Enum     | `active`, `pending`, `approved`, `rejected`, `withdrawn` (2026-09-27)            |
| `approved_by`            | UUID     | FK to users — who approved or rejected                                           |
| `approved_at`            | DateTime | When                                                                             |
| `rejection_reason`       | Text     | Required on a rejection; cleared when the member resubmits                       |

> **Corrected 2026-10-04.** These tables previously listed `auto_approve`,
> `approval_threshold_minutes`, `clock_in`, `clock_out`, `entry_type`, `notes`,
> `reviewer_id` and `reviewer_notes` — none of which are columns. They are now
> read from `backend/app/models/admin_hours.py`.

---

## Frontend Architecture

### Module Structure

```
frontend/src/modules/admin-hours/
├── index.ts                    # Barrel export
├── routes.tsx                  # Route definitions (lazy-loaded)
├── types/                      # TypeScript types
├── services/                   # API service (axios)
├── store/                      # Zustand store + tests
├── utils/                      # Entry method and status labels, times, durations
├── pages/
│   ├── AdminHoursPage.tsx      # Personal hours view
│   ├── AdminHoursManagePage.tsx # Admin management (tabs)
│   ├── AdminHoursQRCodePage.tsx # QR code generation
│   └── AdminHoursClockInPage.tsx # QR scan landing page
└── components/                 # Tabs and shared form pieces
    ├── ActiveSessionsTab.tsx   # Active clock-in sessions
    ├── AllEntriesTab.tsx       # All entries with filters
    ├── CategoriesTab.tsx       # Category management
    ├── PendingReviewTab.tsx    # Approval queue
    ├── ReviewRulesTab.tsx      # Who reviews, and the review rules
    ├── SummaryTab.tsx          # Summary dashboard
    ├── CategoryForm.tsx        # Create / edit a category
    ├── MyEntryEditForm.tsx     # A member correcting their own entry
    └── QuickDurationButtons.tsx
```

`AdminHoursManagePage` renders one of the six `*Tab` components at a time.

---

**See also:** [Scheduling Module](Module-Scheduling) | [Training Module](Module-Training) | [Module Configuration](Configuration-Modules)

---

## NFC Tags _(2026-08-18)_

An NFC tag is a **second way in to a clock-in that already has a QR code** —
not a new flow. A station can mount one reusable sticker instead of reprinting
a sheet, and a member taps it with their phone. No camera, which is the part
that fails in a dark apparatus bay or with gloves on.

**Writing a tag.** The tag writer sits on the same page as the QR code. Tap
**Write to an NFC tag**, hold a blank tag to the phone, done.

**Reading one.** Android hands a URL tag straight to the browser when the app
is closed. When the app is already in the foreground the OS does not, so
**Tap Tag** in the app reads it instead — it routes by what the tag says rather
than by where the button lives.

**A tag is untrusted input, and is treated as such.** Anyone with a phone can
write one, so the payload is on par with a scanned QR code rather than with
configuration. The parser resolves it against the app's own origin, rejects
anything that lands anywhere else, accepts only known routes, and hands
react-router a **rebuilt** path rather than the raw string. An unrecognized tag
leaves the scan armed and says so rather than navigating somewhere unintended.

**Requirements: Chrome on Android, over HTTPS.** Web NFC exists nowhere else,
and browsers expose it only in a secure context — a LAN deployment on plain
`http://` cannot use it. The writer panel says which of the two you are hitting
rather than a bare "unavailable". QR remains the universal path.

## The Personal View, Rebuilt _(2026-08-23)_

### The summary is now scoped to you

`GET /admin-hours/summary` returns **organization-wide** totals when no user is
named, and the personal page fetched it unscoped — so any member holding
`admin_hours.manage` was reading the whole department's hours under "My Admin
Hours" headings.

The summary is now always scoped to the signed-in member, and lives in its own
store slice so an org-wide fetch from the management screen cannot linger under
the personal headings.

### What replaced the six-tile grid

The old layout was four fixed stats plus one tile per category that had hours,
so the tile count varied with the data and a category tile looked identical to
a headline stat while meaning something entirely different. Categories with no
hours never appeared at all, "Total Hours" restated Approved + Pending, and
"Entries" was a bare count with nothing to compare it against.

| Now                                                                       | Note                                                                                                                                                                                                                   |
| ------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **A reporting period** — this month / last 30 days / this year / all time | Drives both the totals and the entry list, so the two always describe the same window. Period edges come from the department's calendar date and are converted to UTC instants through the shared day-boundary helpers |
| **Three fixed stats** — approved, awaiting review, logged this period     | Entry counts appear as sublines rather than tiles of their own                                                                                                                                                         |
| **Requirement progress**, from the compliance endpoint                    | The personal page never surfaced it, despite it answering the question members actually have. Rendered only where the department has configured requirements for the member's profile                                  |
| **A ranked category breakdown** with share bars                           | One muted line names the categories with no hours in the period, instead of a tile reading zero for each                                                                                                               |
| **An empty state that says what to do**                                   | In place of a row of zeros                                                                                                                                                                                             |

**The period defaults to all time.** A calendar-year opening view hid older
entries behind a control the member has to notice first, and "no hours logged
in this year" reads as an empty account rather than as an active filter. The
period phrasing sits on the option as a trailing clause, so all time reads "No
hours logged yet" rather than the ungrammatical "in all time".

## NFC Station Check-In _(2026-08-23)_

An ID card tapped at an officer-operated station now records entry method
**`nfc_station`**. It was previously recorded as `qr_scan` — the value the
clock-in path was originally written for — so exports and audits claimed a
member had scanned a category's QR code with their own phone when in fact
somebody else had tapped their card at a station. **The two are different acts
by different people** and need to be distinguishable.

Historical `qr_scan` rows are left alone: they really were written by the QR
path, and rewriting any of them would invent a provenance the database never
recorded.

## Compliance, duration and dashboard fixes _(2026-09-05)_

### Grading

- **A profile's at-risk-threshold override of `0` was silently discarded.**
  Compliance grading fell back to the organization's default threshold instead,
  so a profile configured to grade any shortfall `non_compliant` with no
  at-risk buffer had that choice ignored.
- **Quarterly requirements and a historical year.** Admin Hours compliance for
  a quarterly requirement ignored a requested historical year and graded the
  live quarter instead.

> **⚠️ API behaviour change.**
> `GET /admin-hours/compliance/{user_id}?year=…` now returns **400 Bad
> Request** when the requested year is not the current year and the resolved
> compliance profile has a quarterly requirement — instead of `200 OK` with the
> quarterly item silently missing from the list.
>
> The endpoint's only shipped caller always uses the default (current) year, so
> no in-app flow is affected. An external caller passing an explicit `year`
> against a quarterly-graded profile now gets an error rather than a response
> that looked complete while quietly omitting an item. Passing the current
> year, or omitting `year`, is unaffected.

### A DST fall-back could shorten a logged shift

Picking a quick-duration preset — or letting the end time follow a moved start
— across the one hour per year that repeats when clocks fall back could submit
a **shorter entry than the one selected and previewed**: a 2-hour entry
recorded as 1 hour.

### Bulk approval deadlock

Bulk-approving entries could deadlock against a concurrent single-entry edit.
The previous fix had `bulk_approve` lock its own batch of entries in sorted
order and `edit_pending_entry` lock the owning member's `User` row before the
entry row — but the two did not share one global lock order. A batch containing
two entries for the same member, racing an edit whose locking overlap check
reached into the other entry in that batch, could still deadlock (InnoDB
aborting one side as a 500).

`bulk_approve` now also locks every affected member's `User` row, in sorted
order, before locking any entry row — the same _"member rows first, then entry
rows, both in a stable order"_ protocol `edit_pending_entry` already followed.

### The dashboard's Administrative hours row

Three separate defects on one row:

- **It read "Unavailable" to every ordinary member.** "Unavailable" is a claim
  the figure is unknown; the figure was simply never fetched. The dashboard
  gated the read on `admin_hours.view`, a permission that exists in the
  registry and that **no default position or rank grants** — while every other
  gate on the feature is open: `/admin-hours` carries no `ProtectedRoute`, the
  sidebar entry carries no permission, and `GET /admin-hours/summary` requires
  only authentication. The read is now unconditional, and a member who has
  logged no time this month reads `0`.
- **An officer's "My Hours" card totalled the whole department.**
  `GET /admin-hours/summary` only falls back to the caller's own id for someone
  _without_ `admin_hours.manage`, and the service applies no user filter when
  none is supplied. The request now passes the member's own id explicitly.
- **Everything logged today fell outside the month.** The month-to-date range
  went as a bare `YYYY-MM-DD`; the endpoint parses that as midnight and filters
  `clock_in_at <= end_date`, so the current day was excluded entirely — and the
  start bound cut the month at UTC midnight rather than the department's,
  pulling the tail of the previous month in for any department west of UTC.

The dashboard header's duplicate "N hrs in Month" chip is gone; the hours card
below it carries the same total plus the per-source breakdown and its own
failure state, so it is now the single statement.

## Members correct their own entries _(2026-09-27)_

<!-- video: 8bc-hours-resubmit-vertical.mp4 -->
<!-- /video -->

Until this change a submitted entry was out of the member's hands: no edit, no
withdraw, and a rejection was final — so an officer had no way to send hours
back for correction short of rejecting them and asking for a fresh entry.

| Entry is…                                    | The member can                                      |
| -------------------------------------------- | --------------------------------------------------- |
| **Pending** (awaiting review)                | **Edit** it, or **Withdraw** it                     |
| **Rejected**                                 | **Edit & resubmit** it, or **Withdraw** it          |
| **Approved**                                 | Nothing — credited hours are an officer's to change |
| From **event attendance** (pending/rejected) | **Withdraw** only — see below                       |

- **Resubmitting clears the old decision.** Saving a rejected entry returns it
  to `pending`, and clears the approver, the decision time and the rejection
  reason: the officer's rejection applied to hours that no longer exist. The
  editor shows the reason it came back with ("Returned with: …") while you fix it.
- **Withdrawn is a status, not a delete.** A `withdrawn` entry stays in the
  member's history (with its own filter option), counts toward nothing — not
  the totals, not compliance, not the summary — and no longer blocks the member
  re-logging the same time.
- **Event-attendance entries cannot be edited by the member.** They follow the
  event's check-in record, and a resync of the event rewrites them, so an edit
  would be silently overwritten. The row says to withdraw it or ask an officer
  to correct the attendance.
- **The same guards as the officer's edit.** The member and officer edit paths
  share one validator: no time in the future, no entry over 24 hours, no
  overlap with the member's other entries, and the member's `User` row locked
  before the entry — the lock order the rest of the feature follows.

Endpoints: `PATCH /admin-hours/entries/my/{id}` and
`POST /admin-hours/entries/my/{id}/withdraw`. Another member's entry reads as
not found. Migration `8c47e8945f69` adds `withdrawn` to the status enum; it is
additive, and its downgrade turns any withdrawn entry into `rejected` with the
reason "Withdrawn by member".

## Where auto-approval applies _(2026-09-27)_

An officer who switched **Require approval** off on a category still saw every
manually logged entry land pending, and read it as a bug. It is deliberate, and
always was: approval settings — **Require approval** and **Auto-approve under
(hours)** — govern **clock-in/clock-out sessions and event attendance credit**.
A manual entry carries a start and an end the member typed, so it goes to an
officer whatever the category says (AH-1).

What changed is that the screens now say so:

- **Category form** — under the approval settings: "Approval settings apply to
  clock-in/clock-out sessions and event attendance credit. Hours a member logs
  manually always go to an officer for review, because the member enters both
  the start and end time."
- **Category list** — each row reads **Approval: Required** or **Approval: Not
  required**, **Auto-approved under \_N_h** only where approval is otherwise
  required (the threshold is inert when it is off), and **Manual entries: always
  reviewed**.
- **Log Hours Manually** — the form states that manual hours go to an officer,
  the button reads **Submit for review**, and the toast "Hours submitted for
  review".

## Training events no longer credit admin hours _(2026-09-29)_

A Training event's attendance is credited to the members' training records when
it is finalized. Crediting admin hours as well counted the same hours twice
wherever the two are added (the dashboard's My Hours, the annual compliance
report's total). An event-type mapping for `training` is now refused when
created or re-activated, one stored earlier is labelled **not in effect** on the
settings screen, and finalizing a Training event removes the admin-hours entries
that event had written — approved ones included. Details and the entries this
leaves behind are in `docs/KNOWN_LIMITATIONS.md`.

## Outreach signup sheets credit admin hours through their event _(2026-11-24)_

Time a member checks in for on a community outreach signup sheet in
Scheduling (a station tour, a school visit) is no longer shift hours. The
sheet check-in and check-out are copied onto the member's attendance at the
event the sheet staffs, and the event's finalize credits them as an
`event_attendance` entry like any attendee, to the category the event type is
mapped to (the seeded mappings send Public Education to Community Outreach
and Fundraiser to Fundraising; an unmapped type, such as Social or Ceremony,
credits nothing). A member checked in on both the sheet and the
event is credited once. Sheet time recorded after the event's attendance is
finalized is credited anyway. Sheets worked before this change are credited
only when an officer runs **Scheduling → Settings → General → Community
outreach hours**. See [Scheduling](Module-Scheduling#community-outreach-signup-sheets)
and `docs/KNOWN_LIMITATIONS.md` → "Outreach Signup Sheets — Outreach Hours,
Not Shift Hours".

## A custom event category's mapping is credited _(2026-12-16)_

Events Settings → **Hour Tracking** offers a mapping per custom event
category, but until #5381 both readers resolved the event type first, and
since every event has a type, a custom category's mapping never credited
anybody. Now a custom category with an active mapping **replaces** its event
type's mapping (never both, as with an apparatus night's category); one with
no mapping falls back to the type. The ledger
(`AdminHoursService.get_mappings_for_event`) and the event card's estimate
(`EventService._resolve_credited_hours`) change together.

- **A duplicate mapping is refused:** "This source already maps to that
  category. Change the existing mapping's percentage instead." Before, the
  ledger kept one share while the card added both.
- **A custom category removed from Events Settings keeps its mappings**, now
  listed on Hour Tracking as "… (removed category)" so they can be deleted.

Approved admin hours also feed the **Admin hours** column of the
[Hours Board](Module-Hours-Board) _(2026-12-16)_.

## An apparatus night's category credits its crew only _(owner decision, 2026-12-16)_

An apparatus night (an event with an engine or ambulance crew planned on it)
can name its own Admin Hours category, which replaces the event-type mapping
rather than adding to it. Since 2026-12-16 (#5395) that category applies only
to a member **holding a seat on the crew**. Anyone else at the same event —
a volunteer from the request's outreach signup sheet, a walk-up attendee — is
credited to the event type's mapped category, as at an event with no crew.
Before, everyone who attended was filed under the crew's category, so a
public request with both a signup sheet and an engine crew put the sheet
volunteers' outreach hours in the crew's category.

- **The event card's estimate follows the viewer.** The hours and category
  shown on the events list and the event's detail page are worked out for the
  member looking, by the same rule (`crew_hour_category_overrides`), so the
  card and the ledger agree.
- **A member removed from their seat before attendance is finalized** is
  credited by the event's mapping.
- **A night whose category is unset or retired** falls back to the mapping for
  everyone, as before.
- **Finalize fails rather than half-credits.** A database error while
  crediting (two finalizes deadlocking, say) now fails the finalize instead of
  being logged and reported as success after the database had rolled the
  credits back. Other per-member problems are still logged and skipped.

See `docs/KNOWN_LIMITATIONS.md` → the apparatus nights entry, "The night's
category is the crew's only".

## Clock-out, overlaps and the hours screens _(2026-11-28)_

App-review B15 pass 6. Four open decisions from the same pass are in
`docs/KNOWN_LIMITATIONS.md` → "Admin Hours — Decisions From App Review B15
Pass 6": a member could edit an auto-closed or force-closed entry and
remove its note (fixed 2026-12-22: `system_note` is a column of its own, and a
member's time edit on an entry not typed by hand sets
`times_changed_by_member`); a category with no session limit and no approval approves a
session of any length; bulk approval skips the approver's own entries without
saying so (fixed 2026-12-06, #4998); and a retired category cannot be reactivated from the screen.

- **Clocking out past the session limit no longer keeps the whole session.**
  The limit used to be applied only by the 30-minute check, so a member who
  clocked out before it ran kept every hour, approved outright on a category
  that needs no approval. Clock-out now applies the same rule as the check
  (one helper, `_cap_over_limit`): the entry is credited the limit, ends at
  clock-in plus the limit, carries the note "Auto-closed: exceeded _N_h
  session limit", goes to **Pending Review**, and is audited with
  `trigger="clock_out"`. Existing approved entries are not revisited.
- **A manual entry cannot overlap a session that is still running.** An open
  session claims everything from its start, so a member clocked in at 09:00
  who logs 10:00 to 11:00 by hand is refused: "This time range overlaps with
  an existing entry. Please adjust the times." Before, the hour was credited
  twice at clock-out.
- **An event re-typed to a type with no mapping loses its credit.** The resync
  now removes the entries under categories the event no longer maps to before
  it checks for mappings. (A re-type to Training is still handled by the
  Training rule above and can leave the earlier credit; recorded as open in
  `docs/app-review/admin-hours.md`.)
- **An oversized session limit is treated as no limit.** One category with a
  limit too large to compute stopped the 30-minute check for every department.
- **Approve, reject and bulk approve are audited**
  (`admin_hours.entry_reviewed`, `admin_hours.entries_bulk_approved`; ids and
  the action only). A resubmission clears the approver and the rejection
  reason from the entry, so the audit log is where a past decision is found.
- **CSV export:** a 0-minute entry exports as 0 hours, not a blank.
- **My requirements agrees with itself.** **Requirement met** now follows the
  server's status. The page used to compare the rounded hours with the target,
  so 7h53m of 8 printed a full bar and **Requirement met** beside a badge that
  still read behind.
- **A leave of absence lowers an admin hours requirement** _(2026-12-24)_,
  by the same months and the same department rule that lower a training
  requirement. My Admin Hours and the member's profile show the lowered
  target and say what it was reduced from; a period spent entirely on leave
  reads **Excused**. A training waiver does not lower it.
- **"period ends" names the last day of the period,** not the day after: a
  year's requirement reads December 31, where it read January 1.
- **An officer can correct an entry in a retired category.** The Pending
  Review edit sends the category only when it was changed; re-sending a
  retired one was refused, so the entry could not be saved.
- **A refused clock-out clears a session that is already over.** When an
  officer, the 30-minute check or another device had ended the session, the
  clocked-in card stayed and every tap failed until a reload. The page now
  re-reads the session after a refusal.
- **The elapsed time keeps up while the phone sleeps.** It follows the clock
  from the server's figure and catches up when the page is shown again, and
  the session-limit warning uses the same figure.

## Shared computers, compliance totals and the other writers _(2026-12-01)_

App-review B15 pass 7. Three decisions from the same pass (AH2-27 to
AH2-29, decided by the owner on 2026-12-16 and not yet built: flag a row
over 1,000 hours and refuse one over 10,000; `event_type` limited to the
department's event types; 5,000 characters on the free-text fields) are in
`docs/KNOWN_LIMITATIONS.md`. Until built, the historical import has no
ceiling on a row's hours (`1e7` writes one approved entry of 600,000,000
minutes), an event-hour mapping's `event_type` is not checked (a typo never
matches, 51 characters is a 500), and the free-text fields have no length
limit (over 64 KB is a 500).

- **Sign-out clears the store.** `adminHoursStore.reset()` registers with
  `registerSessionReset` (`utils/sessionReset.ts`) when the module loads, and
  the auth store's `runSessionResets()` runs it on logout and at sign-in,
  without the auth store importing the module. It also drops a summary request
  still in flight. The next member on a shared
  computer no longer sees the last one's summary or, on a failed load, their
  entries and rejection reasons.
- **Deny starts empty.** Opening **Deny** (then labelled **Reject**) on a
  second entry no longer carries the first one's typed reason.
- **The compliance officer's admin hours use the department's day.** The
  contributed-hours view and the annual and monthly compliance reports bound
  admin hours with `_department_period_bounds` (department midnight, exclusive
  end) instead of UTC days with `<= 23:59:59`. The view's per-category
  breakdown counts current members only, as its total does.
- **The QR clock-in page settles a session already ended.** A refused
  **Clock Out** asks the server what is running; if nothing is, it says "That
  session had already ended, so there was nothing to clock out." and offers
  **Clock In**. This is the QR page's twin of the 2026-11-28 fix above.
- **A failed category load is not an empty one.** The Categories tab shows
  "The categories could not be loaded." with **Try again**, not **Load Default
  Categories**, whose name-matched seed would re-create every renamed default.
- **Historical import:** an `inf` or `nan` hours cell is a row error ("… is
  not a number of hours."), not a 500 for the whole upload or a silently
  dropped row.
- **Category edit:** field errors are cleared when you move to another
  category, and **Save changes** runs inside the form's submit guard, so a
  double tap sends one update.
- **Audited:** `DELETE /categories/{id}` and `PATCH /event-mappings/{id}` now
  write audit events (ids and field names only).
- **Still open (fixed 2026-12-06, pass 8 below):** My Admin Hours' summary
  and Pending Review read a failed load as empty ("No hours logged …", "No
  entries pending review").

## Failed loads, review paging and force clock-out _(2026-12-06)_

App-review B15 pass 8 (#4970), AH2-30 to AH2-46. No new owner decisions.

- **A failed load says so.** The store records each load failure, and Pending
  Review, My Admin Hours' totals and list, All Entries, Active Sessions,
  Summary and Review Rules show `LoadFailedNotice` with **Try again** ("The
  entries awaiting review could not be loaded.", "Your totals could not be
  loaded.", "The summary could not be loaded.", …). Summary used to say
  "Loading…" for ever. My Admin Hours still hides **My requirements** when
  that load fails, deliberately.
- **Only the newest entries response is written.** Pending Review and All
  Entries share one list; each request carries a token, and sign-out drops
  requests in flight.
- **A review keeps the officer's page.** Approve, reject, edit and bulk
  approve reload the last query (page, filters, page size) instead of page 1
  at 50 rows; an emptied page steps back one. One review runs at a time, and
  the bulk count and request use only selected entries still on screen.
- **Pending Review's edit form** lists live categories plus the entry's own
  retired one, marked "(retired)", and its Category and Description labels
  are tied to their fields.
- **Edit forms send a time only when it changed** (pending-review and
  `MyEntryEditForm`). The forms hold minutes, so re-sending both rewrote a QR
  entry's seconds; the server leaves an omitted time alone.
- **Force clock-out applies the session limit.**
  `POST /entries/{id}/force-clock-out` uses `_cap_over_limit` like clock-out
  and the 30-minute sweep, and is audited with `trigger="force_clock_out"`.
- **`PATCH /categories/{id}` with `is_active: false`** is refused while a
  session is running in the category, as `DELETE` was
  (`_assert_no_active_sessions`).
- **Date filters with an offset** are converted to UTC in
  `_parse_optional_date`; the MySQL driver drops the offset when binding. The
  screens send `Z` and were not affected.
- **A whitespace-only rejection reason** is refused.
- **An event attendee corrected to 0 credit** loses the attendance-created
  entries an earlier finalize wrote (`delete_event_attendance_entries`); an
  entry an officer took over by hand is kept.
- **Review Rules:** saving the self-approval toggle no longer overwrites an
  unsaved growth threshold.
- **QR clock-in page:** error boxes carry `role="alert"`, **Started At** shows
  the server's `clockInAt` in the department's zone, and a duplicate clock-in
  whose active-session lookup fails shows the refusal instead of nothing.
  The QR code page's load error has `role="alert"` too.
- **My Admin Hours** re-reads requirement progress after a clock-out or manual
  entry, and a period change no longer re-fetches the running session and
  categories (which made the clocked-in card vanish).
- **Summary presets** use the department's date (`getTodayLocalDate(tz)`,
  `addCalendarDays`).
- **Open (LOW), in `docs/app-review/admin-hours.md`:** un-checking-in an
  attendee on a reopened event may leave earlier credit (AH2-35); Active
  Sessions shows a start time without a date past midnight and its elapsed
  time does not tick; **End Session** has no in-flight guard beyond its
  confirmation; My Admin Hours' category filter cannot pick a retired
  category.

## Hours for a member's own physical _(2026-12-07)_

Medical Screening can credit the time a member spends at their own physical
(#5042). On the medical screening **Info Page** tab, **Credit physicals to**
names one active category (default **Don't offer admin hours**). When it is
set, a member marking their own screening done from **Physicals → Your
physicals** may tick **Claim the time as admin hours** and enter **Started**
and **Finished**.

- The entry is an ordinary manual entry, filed through
  `AdminHoursService.create_manual_entry`: **Pending Review**, never
  auto-approved, and checked for overlap, 24 hours and future times like any
  hours a member types in.
- Its description is only "Department physical". It never names the
  screening or its result, because whoever approves hours need not hold a
  medical screening permission.
- If the hours are refused, the screening is not marked done either; the
  member can mark it done without the time.
- Deleting the category clears the choice (`ON DELETE SET NULL`); a
  deactivated one offers no hours until another is chosen. See
  [Medical Screening](Module-Medical-Screening#4a-booking-and-marking-done-your-own-2026-12-07).

## Times in the department's timezone _(2026-09-25 → 09-26)_

- **CSV export** — Date, Clock In and Clock Out were written as UTC with no
  label, so an evening entry landed on the next day. They are now the
  department's wall clock.
- **"This year" and the quarters** for admin-hours compliance, and the default
  date range, are cut at the department's midnight rather than the server's.
