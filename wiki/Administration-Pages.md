# Administration Pages — the shared frame

_Added 2026-08-23; Scheduling joined 2026-09-05 and Finance 2026-12-22._ Members, Training, Inventory
and Events each had their own
administration page header, their own stat layout, and their own idea of what
belonged above the tab bar. They now share one frame. **The tabs and their
contents are unchanged** — this replaced what sat above them, not the work
itself.

## What the frame is

Every administration page now opens with:

1. A header naming the module.
2. A row of **four headline metrics**.
3. A **Needs attention** queue — the things a person has to do something about.
4. The module's existing tabs, unchanged, underneath.

## The metrics row

<!-- video: 04-chief-18-admin-numbers.mp4 -->
<!-- /video -->

Three of the four slots are the department's choice. **The fourth is always the
count the attention queue is about**, and it is not stored at all — a page
cannot be configured into hiding the number its own queue is measuring.

| Module     | Built-in default three                           |
| ---------- | ------------------------------------------------ |
| Members    | Active, Probationary, Not cleared                |
| Training   | Compliance, Hours this quarter, Active programs  |
| Inventory  | Items tracked, Issued to members, Out for repair |
| Events     | Upcoming, RSVPs this week, Check-ins logged      |
| Scheduling | To close out, Short-staffed, Hours this month    |
| Finance    | Total budgeted, Total spent, Pending approvals   |

**A department that configures nothing keeps these.** Absence of a stored
preference means the module's built-in default four — never "no metrics". An
upgrade does not blank anybody's administration page.

### Two scopes

| Scope          | Who it applies to                                                                              |
| -------------- | ---------------------------------------------------------------------------------------------- |
| **Department** | The default every administrator sees                                                           |
| **Personal**   | An individual administrator's own selection — available only if the department's row allows it |

The department-wide record carries the flag that decides whether personal
selections are permitted at all. A department that wants everyone looking at
the same four numbers turns it off, and personal selections stop applying.

## The attention queue

The queue lists work, and **its rows name people** — the member whose screening
lapsed, the officer whose report is outstanding. That is why access is the
module's own manage permission rather than a blanket administrator gate:

| Module           | Permission          | Additional                                                                                                                                                                                                           |
| ---------------- | ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Members          | `members.manage`    | The queue's screening rows and the screening-currency metric also require `medical_screening.view`; stalled applications do not _(2026-12-23)_                                                                       |
| Training         | `training.manage`   | Requires the `training` module                                                                                                                                                                                       |
| Inventory        | `inventory.manage`  | Requires the `inventory` module. The **hub** additionally admits `inventory.check_manage` and the store grant, because it carries cards for those consoles — each card still resolves its own permission             |
| Events           | `events.manage`     | —                                                                                                                                                                                                                    |
| Scheduling       | `scheduling.manage` | _(2026-09-05)_ One grant runs the whole area — the hub, every page behind it and the nav rows                                                                                                                        |
| Department Store | store management    | _(2026-09-03)_ Joined the shared frame at `/inventory/admin/store`                                                                                                                                                   |
| Finance          | `finance.manage`    | _(2026-12-22)_ Requires the `finance` module. Each queue row also needs the grant of the page it opens. The header and area tabs show for any finance officer grant; the metrics and queue only for `finance.manage` |

An inventory officer who cannot manage members has no business reading the
member queue, and now cannot.

**Medical screening is health information.** "Screening current" and the
members queue's screening rows both read it, and both were previously reachable
with `members.manage` alone. A caller without `medical_screening.view` now sees the
metric rendered as **unknown** rather than omitted — an absent tile invites a
second look, a stated unknown does not — and no screening rows in the queue.
Stalled applications still show _(2026-12-23)_.

## Edge cases worth knowing

- **An unknown module and a forbidden one both answer the same way.** A person
  who may not administer Training cannot use this screen to learn whether the
  department runs Training at all.
- **One broken aggregate does not take the page down.** A metric or queue that
  fails to resolve renders as unknown; the tab body below it is the
  administrator's actual work and survives.
- **`?tab=` is validated against the tabs you may open.** Opening the members
  hub with `?tab=add` without `members.create` used to select a tab that was
  neither in the bar nor allowed to render, leaving the page empty below the
  header.
- **The screening queue counts members, not records.** It previously counted
  every historical expired record, so a member who had renewed could be current
  in the metric and lapsed in the queue at the same time.

## API

See [API Reference → Administration Page Frame](API-Reference#administration-page-frame).

## Data

`admin_hub_metric_preferences` — see
the [generated schema reference](https://github.com/thegspiro/the-logbook/blob/main/docs/DATABASE_SCHEMA.md#admin_hub_metric_preferences).

## Breadcrumbs _(2026-09-05)_

Every administration hub and the pages beneath it now carry a breadcrumb trail.
Nothing under `/scheduling/admin` had one: its sub-pages offered a single
unlabelled back arrow whose destination was only in its `aria-label`, and each
one was headed "Shift Scheduling" with its real name demoted to a prefix on the
description. Templates, Patterns, Reports, Platoons, Who Can Fill What and the
six Settings sections now name themselves and show the path back up.

Three rules the trail follows, each because the naive version was wrong:

- **On a hub the trail stops at the parent**, rather than repeating the page's
  own heading — which the header already states twice.
- **A crumb that cannot be opened is plain text, not a link.** A generated
  trail is built from URL prefixes, and a prefix is often either not a route at
  all (`/inventory/admin/checklists/templates`, which declares only `/new` and
  one per template) or a route the viewer lacks the grant for — a checklist
  manager holds `inventory.check_manage`, which opens
  `/inventory/admin/checklists` but not its parent `/inventory`. Both used to
  render as working links, landing on the dashboard and on Access Denied
  respectively.
- **A detail page keeps its link back to the list.** Where a URL ends in a
  record id the id is not shown, so the crumb before it names the collection
  the record came from — `Applications` on a grant application, not the record
  itself. Member edit and audit history separately used to end in a link to
  `/members/admin/edit`, which is not a route.

**Equipment Checklists is no longer a dead end.** It carried no back link of
its own, and is reached from Scheduling Administration as well as Inventory
Administration.

## One header on every administration page _(2026-12-14)_

Every page reached from the Administration menu, and every page beneath one,
now draws the same header through `AdminPageHeader`: a trail that starts
**⌂ › Administration**, the title, description
and actions. Before, about a dozen pages drew their own: titles in three sizes,
some with an icon, three with a back-arrow link, five with no trail.

- **The trail always leads with Administration.** `Breadcrumbs` takes a
  `rootCrumb` (`ADMINISTRATION_CRUMB` in `components/admin/administrationCrumb.ts`),
  prepended unless the trail already starts with it, so `/admin/*` does not read
  "Administration › Administration". The crumb is plain text: there is no
  `/admin` page.
- **Record pages name the record in the title** and show the linked trail
  instead of a back link: Edit Member, Member Audit History (the trail ends at
  the member's edit page), Departure Clearance, Integration detail, Historical
  Import detail. Admin Hours QR Code, Saved Reports, Historical Import and
  Member Email Opt-Outs moved onto the shared header too.
- **A URL ending in a record id keeps its parent crumb** under
  `omitCurrentPage` (`/integrations/:id` used to lose its whole trail), and an
  explicit trail whose last crumb is a link no longer marks that link
  `aria-current`.
- **The shift history import review** (`/scheduling/admin/history-import/:importId`)
  now opens inside the Scheduling Administration header, with **Shift History
  Import** marked in the strip.
- **Ten narrow pages lost `mx-auto`** (Member Emails, Messages, Suggestion
  Boxes, Pipeline Settings, Department Setup, History Settings, Member Scan,
  Check-In Station, Public Website settings and news), so their titles sit on
  the same left edge as every other admin page.
- **Exempt, by owner decision:** the full-screen checklist builders, print
  pages, medical screening info, the prospective-member sign-offs /
  my-applicants / interview pages, and _(since 2026-12-14)_ the three
  member-facing evaluation routes (`/reports/evaluations/conduct`, `/mine` and
  `/:evaluationId`). The blanket `/reports/evaluations/*` exemption is gone,
  so the evaluations setup page and the template builder use the shared
  header.

`src/adminHeaderIntegrity.test.ts` walks the route files and fails on an admin
route that draws no shared header or draws its own `<h1>` or `<Breadcrumbs>`;
exemptions are named in its `EXEMPT` map with a reason. On a phone a deep
trail wraps to two lines — a known trade-off.

### Shorter header, one style of section tabs _(2026-12-26)_

Owner decision: the header takes as little height as it can, and every
administration page draws it the same way. On Events › Settings at 1280px the
settings used to start 782px down the page; they now start at about 310px.

- **Headline numbers are one line under the title** (`AdminStatLine`; a hub's
  own through `AdminMetricsLine`), not a row of tiles. On a phone the line keeps
  the first two.
- **The attention queue opens from its count**, a red button at the end of that
  line. A count of zero draws nothing. Inventory lists its own work in its page,
  so there the count is a plain number.
- **Section tabs are one row, a hub's pages a second**, in one card
  (`AdminHubNavCard`) with a line saying what the open page is for. Pointing at
  a tab, or reaching it with the keyboard, shows that tab's description on the
  line. From 640px up the rows wrap, so no section is hidden.
- **Gone:** the "Administration" line above the title (the trail opens with that
  word), the box repeating the open page's name, and the Events and Training
  section strips above their administration pages (reversing 2026-11-26 and
  2026-12-07).

| A page with                              | Draws                                                                                 |
| ---------------------------------------- | ------------------------------------------------------------------------------------- |
| No sections                              | `AdminPageHeader`, with `stats` for any headline numbers                              |
| One level of tabs                        | `AdminPageHeader`, then `AdminPageTabs`                                               |
| Settings sections                        | `SettingsLayout` with `adminHeader`                                                   |
| Areas with pages, as tabs of one route   | `AdminHubFrame` with `AdminHubAreaNav`                                                |
| Areas with pages, as routes of their own | `AdminHubFrame` with `AdminHubCardTabs` and `AdminHubLinkRow` in an `AdminHubNavCard` |

`src/adminHeaderIntegrity.test.ts` fails on an administration page that builds a
tab bar of its own. A switch inside a page's content (views of one list, a
dialog's tabs) is named in `TABS_IN_THE_BODY` with the reason.

### Officer pages inside member areas _(2026-12-14, #5237)_

Owner decision: an officer-only page that sits in a member-facing area
(Events, Training, Inventory, Finance, Evaluations) rather than under an
administration root follows the same header rule — a trail rooted at
**Administration** and the admin title — and keeps its area's
section strip. 28 routes, listed one by one in `OFFICER_PAGES` in
`adminHeaderIntegrity.test.ts` (by prefix would have swept in member pages):

| Area      | Routes                                                                                                                                      |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Inventory | `/inventory`, `/inventory/items`, `/checkouts`, `/storage-areas`, `/import`, `/put-away`, `/shelf-audit`                                    |
| Training  | `/training/cohorts`, `/training/approve/:token`, `/training/log-shift`, the skills-testing template new/edit/view routes                    |
| Events    | `/events/templates`, `/events/analytics`, `/events/youth-firesetter`, `/events/:id/edit`, `/events/:id/monitoring`, `/events/:id/analytics` |
| Finance   | `/finance`, `/budgets`, `/budget-requests/review`, `/budget-amendments`, `/approvals`, `/reports`, `/dues`                                  |

A route counts as an officer page when only an officer grant (manage,
configure, approve, review, or the treasurer's `finance.view`) opens it.
Member-facing pages in the same areas keep their section header: attendance
requests, CRR, purchase / expense / check requests, equipment checklists, and
evaluations conduct, mine and detail; so do print and kiosk pages.

- **`SectionPageHeader adminHeader`** draws the trail above the strip, then
  `AdminPageHeader` (`trailDrawnAbove`) below it. A page that passes
  `underHub` or `parentCrumbs` gets that explicit trail, prefixed with the
  Administration root; one that passes neither gets the URL-generated trail
  with `omitCurrentPage`. The section header's icon is not drawn.
- **Moved onto `AdminPageHeader`:** the Finance pages, the evaluation template
  builder (its back-arrow link removed), training credit approval and the
  cohort wizard. Training approval's title is the event name in plain text,
  with a separate **Open the event** link in the description.
- The integrity test flags any section header on an `OFFICER_PAGES` route
  without `adminHeader`; `admin-page-headers.spec.ts` covers the 28 pages.

### Grants & Fundraising and Short Links _(2026-12-30)_

Both moved into the Administration menu and now follow the header rule on every
page, so `/grants` and `/links` are in `ADMIN_ROOTS`. A grant application's four
key figures and the Donations total are the header's `stats`; its status and
priority sit beside the agency. The sections of an application and the two
reports are `AdminPageTabs`.

The full-page grants forms use `formTrail` for their breadcrumbs. The list crumb
runs the form's own leave check, so unsaved entries are still asked about, and
the module crumb is plain text because a link there would skip that check.

The linked tiles on the Grants & Fundraising dashboard stay in the page: each
one opens a list.

### Header actions on a phone _(2026-12-14, #5242)_

`AdminPageHeader`'s actions container now carries `page-header-actions`, the
rule every other page header uses: on a phone it grows, so once it wraps under
the title it fills the row and text buttons share it equally. The title's much
larger grow keeps the actions at their own width while they still fit beside
it, which keeps a lone icon button (Members Administration's **Scan a member
ID**) next to the title. From 640px up the only change is that wrapped actions
right-align. `admin-page-headers.spec.ts` checks at phone width that text
buttons on one row are equal widths, icon buttons stay square and nothing runs
past the screen.

### Tier Confirmations _(2026-12-29)_

**Members Administration → Tier Confirmations** (`/members/admin/advancements`,
`members.manage`) lists members with the years for a tier that an officer has to
confirm. Life is one from the start. While anyone is waiting, the count shows
under **Needs attention**. See the
[membership guide](https://github.com/thegspiro/the-logbook/blob/main/docs/training/01-membership.md#tiers-an-officer-confirms).

### Menu rows named as their pages

The Administration menu rows now read as the hub titles they open, in both the
side and the top navigation:

| Was               | Now                                 | Opens                            |
| ----------------- | ----------------------------------- | -------------------------------- |
| Member Management | **Members Administration**          | `/members/admin`                 |
| Manage Events     | **Events Administration**           | `/events/admin`                  |
| Training Admin    | **Training Administration**         | `/training/admin`                |
| Scheduling Admin  | **Scheduling Administration**       | `/scheduling/admin`              |
| —                 | **Quartermaster** (new, 2026-12-27) | `/inventory/admin/quartermaster` |
| Inventory Admin   | **Inventory Administration**        | `/inventory/admin`               |
| Store Admin       | **Department Store**                | `/inventory/admin/store`         |

The member link to `/admin-hours` is now **My Admin Hours**, and it is no
longer highlighted on `/admin-hours/manage`, which keeps the **Admin Hours**
row under Administration. **Member Management** is still the name of the
roster tab inside Members Administration. The member links also hold a
**Department Store** row (the shop, `/store`), so a store manager sees two
rows of that name. The command palette's section headings still read
**Training Admin** and **Store Admin**.

**Organization Settings → Integrations** (under **Forms & Comms** until
2027-01-02) is gated on `integrations.manage` or
`integrations.mcp_keys` (it was `settings.manage`), and with the Integrations
module on either grant alone opens the Administration section, so a key
manager can reach the page.

Members Administration's trail now reads **Members › Members Administration**.
The directory at `/members` is headed **Members** for everyone; it used to
read **Membership Management** for an officer and **Member Directory** for a
member.

### Add Member has its own page

`/members/add` is the Add Member form on its own page, headed **Add New
Member** and gated on `users.create`, the grant `POST /users` checks. It used
to redirect to `/members/admin?tab=add`, which sits behind the hub's
`members.manage`, so a creator without that grant picked **Add Member** from
Quick Add or the command palette and was refused. Both now go to
`/members/add`. The hub's **Add Member** tab still embeds the same form for
`members.manage` holders.

## The Administration section opens for more grants _(2026-09-05)_

`scheduling.manage` was added to `ADMIN_NAVIGATION_PERMISSIONS`. Without it, a
scheduling officer holding nothing else administrative never saw the section
open, so the new row inside it would never have been reachable.

**This widens who sees the section open — not what anyone can do inside it**,
which is still decided card by card and route by route.

Two structural notes that came out of getting this right:

- **The top navigation's Admin dropdown drops itself when every row inside it
  is gated away**, so widening the section without adding a row would have
  given a scheduling officer an Administration section containing nothing.
- **A hub gate wider than every card behind it only opens an empty page.**
  `training.view_all` was briefly added alongside `scheduling.manage` for the
  position roster, then removed with it when that page narrowed to
  `scheduling.manage` — nothing in the app has ever linked a training officer
  there, so the wider gate bought a screen reachable only by typing its URL
  while forcing every gate above it to widen to match.

`administrationDiscovery.test.tsx` renders the section for a scheduling-officer
persona and a training-officer persona, because **a gate is only reachable if
every gate above it also opens.**

## Members settings moved onto the sectioned frame _(2026-09-06 → 09-11)_

<!-- video: 8cd-suspension-blocks-vertical.mp4 -->

> **Short:** [Decide What a Suspension Blocks](https://www.youtube.com/shorts/hueZH1lSK9E)

<!-- /video -->

Five settings that lived in three different places are now sections of one
screen at `/members/admin/settings`, on the same shared settings frame as
Scheduling's and Organization's settings.

| Section            | Route                                 | What it sets                                 | Permission the **endpoint** wants                                                          |
| ------------------ | ------------------------------------- | -------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Contact Visibility | `/members/admin/settings/visibility`  | What members see of each other               | `settings.manage`, `settings.manage_contact_visibility` or `organization.update_settings`  |
| Membership IDs     | `/members/admin/settings/ids`         | Numbering and prefixes                       | `settings.edit` or `organization.update_settings`                                          |
| Operational Ranks  | `/members/admin/settings/ranks`       | The ladder, and who may fill which seat      | `settings.manage` or `members.manage`                                                      |
| Membership Tiers   | `/members/admin/settings/tiers`       | The ladder, and what each tier confers       | `members.manage`                                                                           |
| Leave of Absence   | `/members/admin/settings/leave`       | Ending reminders and leave requests          | `members.manage` _(added 2026-11-14)_                                                      |
| Clearance to Staff | `/members/admin/settings/clearance`   | What counts against clearance, what it stops | `members.manage`, `settings.manage` or `organization.update_settings` _(added 2026-12-27)_ |
| Suspension         | `/members/admin/settings/suspension`  | What a suspended member may still do         | `members.manage`, `settings.manage` or `organization.update_settings` _(added 2026-12-16)_ |
| Leaving Members    | `/members/admin/settings/leaving`     | Who is copied when a member is dropped       | `members.manage`, `settings.manage` or `organization.update_settings` _(added 2026-12-23)_ |
| Hours Board        | `/members/admin/settings/hours-board` | The hours board's period, columns and lists  | `members.manage` or `settings.manage` _(added 2026-12-16)_                                 |
| EVOC Levels        | `/members/admin/settings/evoc`        | Driver certification ladder                  | `apparatus.manage`                                                                         |

`/members/admin/settings` itself redirects to the first section.

**Each section is its own route, not a `?tab=`.** Same reason Scheduling's
sections are: a settings screen an officer is _sent_ to — from a hub card, from
another module, from their own bookmarks — has to be addressable, and a query
parameter that only a client-side `useState` reads cannot be linked to,
refreshed into, or reached with the back button. The paths are written down once
in `membersSettingsSections.ts`, so the routes, the hub cards and the nav cannot
drift into three spellings.

**The per-section permission is the endpoint's, not the hub's**, and that
distinction is the whole reason the list exists. Every route under
`/members/admin` stands on `members.manage` — but neither Contact Visibility
nor Membership IDs _saves_ through an endpoint that accepts it. Gating them on
the hub's grant would put a members officer on a page where every toggle
returns 403, which is exactly the defect that took six review rounds on the
scheduling close-out queue.

Ranks and EVOC are the clearest case: they sit side by side under one heading
and are gated on entirely different modules. **Operational Ranks now accepts
`members.manage`** because the ladder moved here and its gate moved with it.
**EVOC deliberately does not** — it is served by the apparatus API, and widening
that was not part of the move.

Contact Visibility and Membership IDs came from the global Organization
Settings screen and **their old addresses redirect**, so existing links and
bookmarks still arrive. Operational Ranks and EVOC came from the same global
screen; Membership Tiers is new, and shares its editor with the setup wizard's
step 4. Leave of Absence _(2026-11-14)_ is new too: it reads and writes
`Organization.settings["leave_of_absence"]` through
`GET`/`PUT /users/leaves-of-absence/settings`, and every save is audited.
The member-facing page it governs, `/members/leave-requests`, carries no
permission gate: asking needs none, and the server decides who may see or
decide each request.

Hours Board _(2026-12-16, #5383)_ follows the same shape: it reads and writes
`Organization.settings["hours_board"]` through
`GET`/`PUT /hours-board/settings` only (`OrganizationService` refuses the key, so list
filters are always checked against the department's own ranks and positions),
and the member-facing `/members/hours-board` carries no permission gate. The
menu offers it while the department has it switched on, and the server leaves
a **Leadership only** list out for a member without `settings.manage`,
`members.manage` or `reports.view`. See [Hours Board](Module-Hours-Board).

## Metrics count on the department's calendar _(2026-09-26)_

`AdminHubService._context` and the operations dashboard used to fall back to
UTC for an organization with no (or an invalid) timezone, while every other
view fell back to the scheduling default. Both now use
`scheduling_timezone(org)` — `America/New_York` when unset — and the operations
dashboard's `_age_days` reads a timestamp as the department's day, as the hub's
already did. A metric such as "Hours this month" or an item's age therefore no
longer turns over at UTC midnight (early evening in the US). See
`docs/KNOWN_LIMITATIONS.md` → "Today" Is the Department's Date.

## Settings screens on phones _(2026-10-04)_

`SettingsLayout` adds no side padding of its own below `sm`, so its screens sit
on the 16px page gutter; the one screen rendered inside an administration hub
(Events settings) passes `inHub` to keep its 32px and stay aligned with the hub
header. The body card is `p-3` on phones (`p-6` from `sm`). Desktop padding is
unchanged.

## Members and Inventory admin pages on phones _(2026-10-05)_

- **Members.** Audit history no longer spins forever when a member response has
  no id (it shows the load error) and rejects a non-list history body instead of
  reading it as "no history". The read-only email field on Edit member no longer
  fails AA contrast, the Waivers tab strip is a named horizontal scroll region
  (no overflow at 320px), Add Member's show/hide password button is a 44px
  target, and the Waivers and Edit member links use blue-800. The hub's add,
  import and settings tabs and the waivers, edit and history routes are in the
  mobile accessibility ratchet.
- **Inventory.** Eight admin pages no longer pad their own container inside the
  app's padded page (16px lost each side), Items puts its nine filters behind a
  **Filters** toggle below 640px, and every admin hub's metric tiles wrap their
  label to two lines (see [Inventory](Module-Inventory)).
- **Print ID Cards** is reached from the Members list: select members, then
  **Print ID Cards** ([Member ID cards](Member-ID-Cards)).

## A module's section strip above the admin header _(2026-11-26)_

> **Removed from the Events and Training administration pages on 2026-12-27**
> (#5856). Officer pages inside a member area keep their strip. The rest of this
> section describes how it worked before.

`AdminHubFrame` takes a `sectionNav` node and `AdminPageHeader` a
`belowTrail` node, drawn between the trail and the title. Events
Administration passes `EventsSectionStrip` (the Events sections from
`components/layout/eventsNavigation.ts`), so a manager is one tap from
**Events**, **Attendance Requests**, **Event Templates**, **Attendance
Trends** and **CRR Activities** without leaving the hub (#4721).
`SectionStrip` in `components/layout/SectionPageHeader.tsx` is the strip on
its own; its `activePath` marks a row the URL cannot, as on the outreach
request page, whose **Community Outreach** row of `?tab=` links into the hub
marks **Outreach Requests**. Every Events page now draws its header while
loading and after a failed load, not just the trail.
