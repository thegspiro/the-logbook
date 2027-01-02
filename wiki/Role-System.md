# Role-Based Access Control (RBAC) System

This page is the reference for how The Logbook decides what a member can see
and do: positions, operational ranks, the permission registry, and the screens
and endpoints that manage them. The registry itself is
`backend/app/core/permissions.py` — when this page and that file disagree, the
file wins.

## Overview

A member's **effective permissions** are the union of:

1. the permissions stored on every **position** assigned to them (the
   `positions` table, linked through `user_positions`);
2. the default permissions of their **operational rank**, if they have one
   (`users.rank`, resolved through `OPERATIONAL_RANKS`);
3. the current names of any retired permission strings found in either (see
   [Legacy permission names](#legacy-permission-names)).

This is computed in one place, `_collect_user_permissions` in
`backend/app/api/dependencies.py`, and every server-side check goes through it.
Permissions are additive — there are no deny rules.

> **Positions are what the API calls "roles".** The model was renamed from
> roles to positions; the endpoints are still under `/api/v1/roles` and
> `/api/v1/users/{id}/roles`, and the settings screen is at `/settings/roles`.
> Both words refer to the same rows.

### How a permission is matched

`permission_matches` in `permissions.py` is the single matching rule:

- `*` grants everything (held by the IT Manager position);
- an exact string matches itself (`settings.edit`);
- a module wildcard matches every permission in that module (`inventory.*`
  satisfies `inventory.check_manage`).

Endpoints declare their requirement with `require_permission(...)` (any one of
the listed permissions suffices) or `require_all_permissions(...)` (all are
needed). A permission check only says the caller holds the permission in their
own organization; it never scopes the record being touched, which every
endpoint resolves through an organization-scoped query (CLAUDE.md pitfall #14).

## Default positions

Each organization is seeded at onboarding from `DEFAULT_POSITIONS`, narrowed by
agency type: the discipline positions (Engineer, Firefighter, EMT) are seeded
only where the agency has that discipline — an EMS-only service gets no
Firefighter, and its Engineer is labelled **Driver / Operator**. During the
onboarding position step the person setting up the platform chooses which
positions to keep. All seeded positions are system positions
(`is_system = true`).

Every member also holds the baseline **Member** position. Higher priority means
more authority; priority orders positions in lists and is not itself a
permission.

**Every position has a `kind`** _(2026-10-29)_: `office` (a permission-bearing
job), `committee` (a group a member serves on, granting nothing of its own) or
`system` (the baseline `member`, the `it_manager` owner and the rank mirrors).
`POSITION_KINDS` in `app/core/permissions.py` is the vocabulary; every
`DEFAULT_POSITIONS` entry states its kind, and `position_kind_for(slug)`
answers for a seeded slug. The member profile groups a member's positions by
it, and the positions editor asks for it when a position is created. A client
may create or change a position as `office` or `committee`; `system` is
reserved and refused, and a seeded position keeps the kind the registry gives
it. Four committees are seeded to every agency type — `community_outreach_team`,
`history_committee`, `fundraising_committee`, `membership_committee` — each
carrying a _copy_ of the baseline `member` list (never the same list object:
CLAUDE.md pitfall #23), so a member whose only position is a committee still
reaches the member screens; `tests/test_baseline_member_grants.py` holds the
four to the baseline.

| Position (slug)                                                            | Priority | What it manages beyond the baseline                                                                                                                                                                                               |
| -------------------------------------------------------------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **IT Manager** (`it_manager`)                                              | 100      | `*` — every permission. The System Owner position held by whoever sets up the platform                                                                                                                                            |
| **Chief** (`fire_chief`)                                                   | 95       | Full operational and administrative authority: members, positions, organization settings, security, member evaluations, juvenile firesetter cases and most modules; not finance management or medical screening records           |
| **President** (`president`)                                                | 95       | Full administrative authority: members, positions, organization settings, security and most modules; not finance, member evaluations, medical screening or juvenile firesetter cases                                              |
| **Deputy Chief** (`deputy_chief`)                                          | 90       | Members and position assignment, training, compliance, scheduling, inventory, apparatus, facilities, events, elections, fundraising, integrations, short links; not positions or organization settings                            |
| **Assistant Chief** (`assistant_chief`)                                    | 85       | As Deputy Chief, without elections, fundraising, integrations or deletes on apparatus, facilities, events and locations                                                                                                           |
| **Quartermaster** (`quartermaster`)                                        | 85       | Gear, uniforms, medical supplies, equipment checklists, storefront                                                                                                                                                                |
| **Vice President** (`vice_president`)                                      | 80       | Members and position assignment, meetings, minutes, elections, compliance, fundraising, reports, the NFC tag grants                                                                                                               |
| **Secretary** (`secretary`)                                                | 75       | Members (create, manage, assign positions, ID cards), meetings, minutes, elections, events, forms, documents, compliance, reports, contact visibility                                                                             |
| **Treasurer** (`treasurer`)                                                | 75       | Finance (manage, approve, approval chains), fundraising, documents, reports                                                                                                                                                       |
| **Captain** (`captain`)                                                    | 70       | Members, training, compliance, scheduling, equipment checklists, events, apparatus maintenance                                                                                                                                    |
| **Board of Directors** (`board_of_directors`)                              | 70       | Leadership read access plus `reports.manage`                                                                                                                                                                                      |
| **Assistant Secretary** (`assistant_secretary`)                            | 70       | Members (manage, ID cards, check-in), meetings, minutes, documents                                                                                                                                                                |
| **Safety Officer** (`safety_officer`)                                      | 65       | Compliance, training, documents, forms, reports, events                                                                                                                                                                           |
| **Training Officer** (`training_officer`)                                  | 65       | Training (including department analytics), compliance, events, locations, reports                                                                                                                                                 |
| **Lieutenant** (`lieutenant`)                                              | 60       | Training, scheduling, equipment checklists, events, apparatus maintenance                                                                                                                                                         |
| **Compliance Officer** (`compliance_officer`)                              | 60       | Compliance, training, documents, reports                                                                                                                                                                                          |
| **Meeting Hall Coordinator** (`meeting_hall_coordinator`)                  | 60       | Events and locations                                                                                                                                                                                                              |
| **EMS Supply Officer** (`ems_supply_officer`)                              | 55       | Medical supplies and equipment checklists — no gear or uniforms                                                                                                                                                                   |
| **Community Outreach Manager** (`public_outreach`)                         | 55       | Events, locations, short links, the photo-use consent roster, CRR activities and residents' details (`crr.record`, `crr.view_contact`), assigning members to community outreach signup sheets only (`scheduling.assign_outreach`) |
| **Youth Firesetter Interventionist** (`youth_firesetter_interventionist`)  | 55       | The baseline, plus juvenile firesetter intervention cases (`youth_firesetter.manage`)                                                                                                                                             |
| **Physicals Coordinator** (`physicals_coordinator`)                        | 55       | The baseline, plus medical screening: records, clinical detail, requirements and the Info Page (`medical_screening.view`, `.view_details`, `.manage`). The only position besides the IT Manager that opens it                     |
| **Administrative Aide to the Chief** (`chief_administrative_aide`)         | 55       | The baseline, plus events (not apparatus event crews), CRR activities, meetings, minutes, documents, forms, member contact details, and read-only reports, compliance, apparatus and facilities                                   |
| **Administrative Aide to the President** (`president_administrative_aide`) | 55       | As the Chief's aide, without apparatus and facilities                                                                                                                                                                             |
| **Communications Officer / PIO** (`communications_officer`)                | 55       | Events, notification rules, suggestion boxes, short links, the photo-use consent roster                                                                                                                                           |
| **Membership Coordinator** (`membership_coordinator`)                      | 55       | Member records (create, edit, manage, assign positions, ID cards), the applicant pipeline                                                                                                                                         |
| **Fundraising Chair** (`fundraising_chair`)                                | 55       | Fundraising, events, reports                                                                                                                                                                                                      |
| **Scheduling Officer** (`scheduling_officer`)                              | 55       | Scheduling and equipment checklists                                                                                                                                                                                               |
| **Apparatus Officer** (`apparatus_officer`)                                | 50       | Apparatus records and maintenance, apparatus NFC tags, inventory including medical supplies, equipment checklists, storefront                                                                                                     |
| **Assistant Membership Coordinator** (`assistant_membership_coordinator`)  | 50       | The applicant pipeline and member ID cards, with a read-only roster                                                                                                                                                               |
| **Historian** (`historian`)                                                | 50       | Documents, history records (edit and publish) and the photo-use consent roster                                                                                                                                                    |
| **Facilities Manager** (`facilities_manager`)                              | 50       | Facilities, room NFC tags, inventory, storefront                                                                                                                                                                                  |
| **Engineer / Driver Operator** (`engineer`)                                | 40       | Apparatus maintenance                                                                                                                                                                                                             |
| **Firefighter** (`firefighter`)                                            | 15       | Baseline only                                                                                                                                                                                                                     |
| **EMT** (`emt`)                                                            | 12       | Baseline only                                                                                                                                                                                                                     |
| **Member** (`member`)                                                      | 10       | The baseline every member holds (below)                                                                                                                                                                                           |
| **Community Outreach Team** (`community_outreach_team`)                    | 10       | A committee: the baseline, plus recording CRR activities (`crr.record`)                                                                                                                                                           |
| **History Committee** (`history_committee`)                                | 10       | A committee: nothing beyond the baseline                                                                                                                                                                                          |
| **Fundraising Committee** (`fundraising_committee`)                        | 10       | A committee: nothing beyond the baseline                                                                                                                                                                                          |
| **Membership Committee** (`membership_committee`)                          | 10       | A committee: nothing beyond the baseline                                                                                                                                                                                          |

The **baseline** (the Member position) is read access to the member directory,
organization, training, scheduling, inventory, storefront, meetings, elections,
events, forms, minutes, documents and locations, plus `scheduling.swap`,
`inventory.check_submit`, `storefront.order`, `finance.request` and
`apparatus_events.signup`.

The summaries above are a guide; the exact grant list for each position is the
`permissions` entry in `DEFAULT_POSITIONS`. A department can change any
position's permissions after onboarding, so what an installation actually
grants is what its **Role Management** screen shows.

## Operational ranks

An operational rank is a chain-of-command rung stored on the member
(`users.rank`). What it grants is unioned into the member's effective set, on
top of their positions. That list is the one stored on the rank's **mirror
position** (the system position whose slug is the rank's code), so editing the
mirror on **Role Management** changes it for everyone holding the rank
_(2026-12-22)_. A rank with no mirror falls back to
`get_rank_default_permissions`.

| Rank (code)                         | Priority |
| ----------------------------------- | -------- |
| Chief (`fire_chief`)                | 95       |
| Deputy Chief (`deputy_chief`)       | 90       |
| Assistant Chief (`assistant_chief`) | 85       |
| Captain (`captain`)                 | 70       |
| Lieutenant (`lieutenant`)           | 60       |
| Engineer (`engineer`)               | 40       |
| Firefighter (`firefighter`)         | 10       |
| EMT (`emt`)                         | 5        |

Each rank's default permissions are the same list as the matching position's in
`DEFAULT_POSITIONS` — the registry entries share one list object. The
`operational_ranks` table has no permissions column, but the grants still reach
the database through the seeded positions, so **changing a seeded grant needs a
migration, not just a registry edit**: see
[docs/rules/migrations.md](https://github.com/thegspiro/the-logbook/blob/main/docs/rules/migrations.md#a-seeded-rank-grant-reaches-the-database-through-a-position).

**A rank also counts as holding its mirror position** _(2026-12-23)_.
`app/utils/held_positions.py` is the one answer to "which positions does this
member hold", rank included. Leave, waiver and exception decisions, officer
notices, letters, the officer list, the organization chart, budget ownership,
message audiences and gear rules all use it. It grants no new access, because
the mirror carries the rank's own permissions. A department's own position that
happens to share the name does not count.

**A rank can be retired** _(2026-12-23)_ under **Members Administration →
Settings → Operational Ranks**. Nobody new can be given it; members who hold it
keep it and its permissions. A rank cannot be deleted while a member, an org
chart seat, a training requirement, an inventory plan or an Hours Board list
names it.

## Permission catalogue

The registry (`ALL_PERMISSIONS`) holds 142 permissions. The categories are the
groups the Role Management screen shows.

| Category                                   | Permission                           | Description                                                                                               |
| ------------------------------------------ | ------------------------------------ | --------------------------------------------------------------------------------------------------------- |
| Users                                      | `users.view`                         | View user list                                                                                            |
|                                            | `users.create`                       | Create new users                                                                                          |
|                                            | `users.edit`                         | Edit user information                                                                                     |
|                                            | `users.delete`                       | Delete users                                                                                              |
|                                            | `users.view_contact`                 | View user contact information                                                                             |
|                                            | `users.view_consents`                | View member privacy consent records                                                                       |
|                                            | `users.update_positions`             | Update user positions                                                                                     |
| Members                                    | `members.view`                       | View member list                                                                                          |
|                                            | `members.manage`                     | Manage member profiles                                                                                    |
|                                            | `members.assign_positions`           | Assign positions to members                                                                               |
|                                            | `members.manage_id_cards`            | Issue and revoke member ID card (NFC) credentials                                                         |
|                                            | `members.confirm_clearance`          | Confirm whether a member is cleared to staff; the three Chief positions, never for oneself _(2026-12-27)_ |
|                                            | `members.check_in`                   | Check members in at an ID card check-in station                                                           |
|                                            | `members.create`                     | Add prospective members to the recruitment pipeline                                                       |
| Positions                                  | `positions.view`                     | View positions                                                                                            |
|                                            | `positions.create`                   | Create new positions                                                                                      |
|                                            | `positions.edit`                     | Edit positions                                                                                            |
|                                            | `positions.update`                   | Update positions                                                                                          |
|                                            | `positions.delete`                   | Delete positions                                                                                          |
|                                            | `positions.manage_permissions`       | Manage position permissions                                                                               |
| Organization                               | `organization.view`                  | View organization info                                                                                    |
|                                            | `organization.edit`                  | Edit organization info                                                                                    |
|                                            | `organization.update_settings`       | Update organization settings                                                                              |
|                                            | `organization.template.manage`       | Export and import department configuration templates                                                      |
|                                            | `orgchart.manage`                    | Maintain the department organizational chart                                                              |
| Settings and legal                         | `settings.view`                      | View settings                                                                                             |
|                                            | `settings.edit`                      | Edit settings                                                                                             |
|                                            | `settings.manage`                    | Full settings and admin management                                                                        |
|                                            | `settings.manage_contact_visibility` | Manage contact info visibility                                                                            |
|                                            | `legal.propose`                      | View legal documents and propose revisions                                                                |
|                                            | `legal.publish`                      | Publish legal document revisions to the public pages                                                      |
| Security                                   | `security.manage`                    | Manage IP security and access controls                                                                    |
|                                            | `security.kiosk_session`             | Run a long-lived station kiosk session                                                                    |
| Training                                   | `training.view`                      | View training records                                                                                     |
|                                            | `training.manage`                    | Manage training records                                                                                   |
|                                            | `training.configure`                 | Configure training module settings                                                                        |
|                                            | `training.view_all`                  | View all training records across organization                                                             |
|                                            | `training.view_analytics`            | View department-wide shift report analytics                                                               |
| Evaluations                                | `evaluations.configure`              | Build evaluation templates and their workflows                                                            |
|                                            | `evaluations.manage`                 | Open and close evaluation review periods                                                                  |
|                                            | `evaluations.conduct`                | Evaluate members as their assigned evaluator                                                              |
|                                            | `evaluations.view_all`               | View every member's evaluations and record that calibration is complete                                   |
|                                            | `evaluations.delete`                 | Delete an evaluation, with a reason kept on the member's history                                          |
| Compliance and medical screening           | `compliance.view`                    | View compliance records                                                                                   |
|                                            | `compliance.manage`                  | Manage compliance records                                                                                 |
|                                            | `medical_screening.view`             | View member medical screenings                                                                            |
|                                            | `medical_screening.view_details`     | View the clinical detail of medical screenings (provider, results, notes)                                 |
|                                            | `medical_screening.manage`           | Manage member medical screenings                                                                          |
|                                            | `medical_screening.approve_gap`      | Allow a first annual screening more than 13 months after the entry screening                              |
| Scheduling                                 | `scheduling.view`                    | View schedules                                                                                            |
|                                            | `scheduling.manage`                  | Manage schedules                                                                                          |
|                                            | `scheduling.assign`                  | Assign members to shifts                                                                                  |
|                                            | `scheduling.assign_outreach`         | Assign members to community outreach signup sheets (no other shift)                                       |
|                                            | `scheduling.swap`                    | Request and manage shift swaps                                                                            |
|                                            | `scheduling.report`                  | View shift reports and analytics                                                                          |
| Inventory, equipment checks and storefront | `inventory.view`                     | View gear, uniforms and equipment                                                                         |
|                                            | `inventory.manage`                   | Manage gear, uniforms and equipment                                                                       |
|                                            | `inventory.view_medical`             | View medical supplies                                                                                     |
|                                            | `inventory.manage_medical`           | Manage medical supplies, stock lots, and expiration tracking                                              |
|                                            | `inventory.check_view`               | View equipment check templates and results                                                                |
|                                            | `inventory.check_manage`             | Create and edit equipment check templates                                                                 |
|                                            | `inventory.check_submit`             | Submit equipment checks on shifts                                                                         |
|                                            | `inventory.kiosk`                    | Open self-service checkout kiosk mode                                                                     |
|                                            | `storefront.view`                    | Browse the department store and track your own orders                                                     |
|                                            | `storefront.order`                   | Place store orders                                                                                        |
|                                            | `storefront.manage`                  | Manage the store catalog, order windows, orders, and payments                                             |
| Meetings                                   | `meetings.view`                      | View meetings                                                                                             |
|                                            | `meetings.manage`                    | Manage meetings                                                                                           |
| Elections                                  | `elections.view`                     | View elections                                                                                            |
|                                            | `elections.manage`                   | Manage elections                                                                                          |
| Fundraising                                | `fundraising.view`                   | View fundraising data                                                                                     |
|                                            | `fundraising.manage`                 | Manage fundraising                                                                                        |
| Audit                                      | `audit.view`                         | View audit logs                                                                                           |
|                                            | `audit.export`                       | Export audit logs                                                                                         |
|                                            | `audit.manage`                       | Manage and clear diagnostic error logs                                                                    |
| Events                                     | `events.view`                        | View events                                                                                               |
|                                            | `events.create`                      | Create events                                                                                             |
|                                            | `events.edit`                        | Edit events                                                                                               |
|                                            | `events.delete`                      | Delete events                                                                                             |
|                                            | `events.manage`                      | Manage all events                                                                                         |
|                                            | `events.reopen_attendance`           | Reopen finalized event attendance                                                                         |
|                                            | `apparatus_events.signup`            | Sign up for crew seats on apparatus events                                                                |
|                                            | `apparatus_events.manage`            | Manage apparatus event templates, nights and crew assignments                                             |
|                                            | `crr.record`                         | Record community risk reduction activities and see the activity log                                       |
|                                            | `crr.view_contact`                   | View the resident address and contact details on CRR activities                                           |
|                                            | `youth_firesetter.manage`            | Record and view juvenile firesetter intervention cases                                                    |
| Locations                                  | `locations.view`                     | View locations                                                                                            |
|                                            | `locations.create`                   | Create locations                                                                                          |
|                                            | `locations.edit`                     | Edit locations                                                                                            |
|                                            | `locations.delete`                   | Delete locations                                                                                          |
|                                            | `locations.manage`                   | Manage all locations                                                                                      |
|                                            | `locations.manage_nfc_tags`          | Write NFC check-in tags for rooms                                                                         |
| Forms                                      | `forms.view`                         | View forms and submissions                                                                                |
|                                            | `forms.manage`                       | Create, edit, and manage forms                                                                            |
|                                            | `sensitive_answers.view`             | View answers to form fields marked Sensitive                                                              |
| Administration and system                  | `admin.access`                       | Full administrative access                                                                                |
|                                            | `system.run_tasks`                   | Trigger platform-wide background tasks                                                                    |
|                                            | `system.manage_link_domain`          | Change the address links in outgoing email use                                                            |
|                                            | `system.manage_mail_server`          | Change the mail server or account that sends the department's email                                       |
|                                            | `system.manage_stations`             | Add, change, switch off and remove [shared stations](Shared-Stations)                                     |
| Minutes                                    | `minutes.view`                       | View meeting minutes                                                                                      |
|                                            | `minutes.manage`                     | Create, edit, and manage meeting minutes                                                                  |
| Documents                                  | `documents.view`                     | View documents                                                                                            |
|                                            | `documents.manage`                   | Manage documents and folders                                                                              |
| History                                    | `history.view`                       | View unpublished history records, research and change history                                             |
|                                            | `history.manage`                     | Create and edit history records, the title list and the clearance list                                    |
|                                            | `history.publish`                    | Publish history records to the department and the public                                                  |
| Apparatus                                  | `apparatus.view`                     | View apparatus and fleet information                                                                      |
|                                            | `apparatus.create`                   | Create new apparatus records                                                                              |
|                                            | `apparatus.edit`                     | Edit apparatus records                                                                                    |
|                                            | `apparatus.delete`                   | Delete apparatus records                                                                                  |
|                                            | `apparatus.maintenance`              | Log and manage maintenance records                                                                        |
|                                            | `apparatus.manage`                   | Full apparatus and fleet management                                                                       |
|                                            | `apparatus.approve_driver_exception` | Approve exceptions to the EVOC driving requirement                                                        |
|                                            | `apparatus.manage_nfc_tags`          | Write NFC shift check-in tags for apparatus                                                               |
| Facilities                                 | `facilities.view`                    | View facilities and buildings                                                                             |
|                                            | `facilities.view_sensitive`          | View sensitive facility data (access codes, utility accounts, insurance, budgets, occupants)              |
|                                            | `facilities.create`                  | Create new facility records                                                                               |
|                                            | `facilities.edit`                    | Edit facility records                                                                                     |
|                                            | `facilities.delete`                  | Delete facility records                                                                                   |
|                                            | `facilities.maintenance`             | Log and manage facility maintenance                                                                       |
|                                            | `facilities.manage`                  | Full facility management                                                                                  |
| Analytics                                  | `analytics.view`                     | View analytics and dashboards                                                                             |
| Integrations                               | `integrations.manage`                | Manage third-party integrations                                                                           |
|                                            | `integrations.mcp_keys`              | Issue and revoke Claude MCP service keys                                                                  |
|                                            | `integrations.historical_import`     | Import historical hours from a previous system                                                            |
| Notifications                              | `notifications.view`                 | View notifications                                                                                        |
|                                            | `notifications.manage`               | Manage notification rules                                                                                 |
| Suggestions                                | `suggestions.manage`                 | Create and configure suggestion boxes and their reviewers                                                 |
| Reports                                    | `reports.view`                       | View and generate reports                                                                                 |
|                                            | `reports.manage`                     | Create, edit, and delete saved reports                                                                    |
| Admin hours                                | `admin_hours.view`                   | View own admin hours                                                                                      |
|                                            | `admin_hours.log`                    | Log admin hours (clock in/out, manual entry)                                                              |
|                                            | `admin_hours.manage`                 | Manage admin hours categories, approve/reject entries, view all members                                   |
| Short links                                | `links.view`                         | View the department's short links and their click counts                                                  |
|                                            | `links.manage`                       | Create, edit, switch off and delete short links                                                           |
| Finance                                    | `finance.view`                       | View financial data and budgets                                                                           |
|                                            | `finance.manage`                     | Manage budgets, fiscal years, categories, and process payments                                            |
|                                            | `finance.approve`                    | Approve purchase requests, expenses, and check requests                                                   |
|                                            | `finance.configure_approvals`        | Manage approval chains and routing configuration                                                          |
|                                            | `finance.request`                    | Create, submit and track your own purchase requests, expense reports and check requests                   |
|                                            | `finance.budget_review`              | Adjust next year's budget requests during leadership review                                               |
| Prospective members                        | `prospective_members.view`           | View prospective member pipeline                                                                          |
|                                            | `prospective_members.manage`         | Manage prospective members and pipeline                                                                   |
|                                            | `prospective_members.view_all`       | View every prospective member, assigned or not                                                            |

### Grants worth knowing

<!-- video: 03-admin-24-wildcard.mp4 -->

> **Video:** [Checklists and the Inventory Wildcard](https://www.youtube.com/watch?v=lWHBHuGcnkU)

<!-- /video -->

- **`members.view`** is the redacted member directory. The ID-card scanner
  (`/members/scan`) needs `users.view` or `members.manage`.
- **Another member's ID card page** needs `members.manage` or
  `members.manage_id_cards`; every member can open their own.
- **`training.configure`** lets an officer set the training module's
  member-disclosure policy (`PUT /api/v1/training/module-config/config` accepts it for that
  setting only; the rest still need `training.manage`) and read the skill
  evaluation list, without the power to edit training records.
- **`training.view_analytics`** is the department-wide view of shift reports;
  without it a training officer sees only their own.
- **`suggestions.manage`** creates and configures suggestion boxes and chooses
  their reviewers. It reads nothing: only a box's reviewers read its
  submissions.
- **`apparatus.manage_nfc_tags`** and **`locations.manage_nfc_tags`** decide
  who the app offers the NFC tag writer to. A tag carries no secret.
- **`integrations.mcp_keys`** (issuing and revoking the Claude MCP service key),
  **`integrations.historical_import`** (Integrations > Historical Data Import,
  which writes years of every member's hours in one pass) and
  **`system.manage_link_domain`** (the address emailed links use),
  **`system.manage_mail_server`** (which server or account sends email, since
  2026-12-27) and **`system.manage_stations`** ([shared stations](Shared-Stations),
  since 2026-12-29) are held by
  no default position; only the IT Manager's `*` matches them.
- **The Integrations screen follows the integrations grants, not
  `settings.manage`.** `/integrations` opens for `integrations.manage` or
  `integrations.mcp_keys`; a key manager holding only the latter sees the
  Claude service key panel and no catalog. An integration's detail page needs
  `integrations.manage`. `settings.manage` alone no longer reaches either.
- **Some screens need two grants, as their API calls do.** Editing an
  apparatus (`/apparatus/:id/edit`) needs `apparatus.manage`, or
  `apparatus.edit` together with `apparatus.view`, because the form loads the
  unit first. **Add Facility** needs `facilities.create` or
  `facilities.manage`; `facilities.edit` still adds rooms, inspections and
  other records inside a facility. The **Add Member** page (`/members/add`)
  needs only `users.create`, the grant `POST /users` checks, so a delegated
  creator reaches the form without the Members Administration hub
  (`members.manage`). The dashboard's **Dues** and **Budget
  threshold** cards link to Finance only for `finance.view` holders; with
  `finance.manage` alone they show their figures without a link.
- **A position's permissions decide what is on its holder's dashboard**
  _(2026-12-26)_. **Your work** on the **My Department** tab lists what is waiting in
  each area the member's rank and positions manage, with the module switched on.
  Anyone whose positions carry department work has that tab.
  The section grants nothing: a member still needs the permission the linked
  page asks for. Low stock and expiring items also need `inventory.view`, which
  `inventory.manage` does not include.
- **Grant expenditures are a finance write.** Recording, editing or deleting a
  hand-entered grant expenditure, and setting a grant budget line's posting
  accounts, need `finance.manage`; `fundraising.manage` does not cover them.
- **`compliance.view`** is accepted, alongside `training.manage` and
  `reports.view`, by `GET /api/v1/compliance/contributed-hours`.
- **The Hours Board is a setting, not a permission** _(2026-12-16, #5383)_.
  Once the department switches it on, every signed-in member may open
  `/members/hours-board`. A list kept to **Leadership only** is shown to
  holders of `settings.manage`, `members.manage` or `reports.view`
  (`LEADERSHIP_PERMISSIONS` in `app/services/hours_board_service.py`); the
  settings need `settings.manage` or `members.manage`. A suspended member is
  refused the board outright. See [Hours Board](Module-Hours-Board).
- **A module wildcard covers the whole module.** `inventory.*` includes the
  three equipment-checklist permissions (`inventory.check_*`). No seeded
  position grants a module wildcard; the onboarding position editor saves one
  when a module is given **Manage**.
- _(2026-12-13, #5151)_ **The Role Management editor ticks boxes the way
  `permission_matches` matches** (`*`, the exact name, `module.*`). Before, it
  ticked only exact names, so a wildcard position opened with empty boxes:
  ticking added a duplicate grant and unticking never removed the wildcard.
  Unticking one permission a module wildcard covers now swaps the wildcard
  for the module's other permissions; unticking the whole module removes it;
  a position holding `*` shows every box ticked and disabled.

### Legacy permission names

- **`equipment_check.view` / `.manage` / `.submit` / `.*`** are retired names
  of `inventory.check_view` / `check_manage` / `check_submit`
  (`LEGACY_PERMISSION_ALIASES`). A stored grant under the old name is expanded
  to the new one whenever permissions are collected, so it keeps working.
- **`roles.*`, `members.assign_roles` and `users.update_roles`** are the
  pre-rename names of `positions.*`, `members.assign_positions` and
  `users.update_positions`. They are **not** in the registry — the Role
  Management screen does not offer them and they are not expanded like the
  aliases above — but the position endpoints (`/api/v1/roles…`) and the
  position-assignment endpoints (`/api/v1/users/{id}/roles…`) still list them
  as accepted alternatives, as does the admin-access check
  (`GET /api/v1/roles/admin-access/check`). A position that still stores one
  keeps that access on those endpoints only. Grant the `positions.*` names.

## Using the system

<!-- video: 03-admin-03-positions.mp4 -->

> **Video:** [Positions & Permissions](https://www.youtube.com/watch?v=w7dJYOBiTbA)

<!-- /video -->

### Screens

| Screen                | Route             | Gate                           | What it does                                                    |
| --------------------- | ----------------- | ------------------------------ | --------------------------------------------------------------- |
| **Role Management**   | `/settings/roles` | `positions.manage_permissions` | Create, edit, clone and delete positions; edit permission lists |
| **Members admin hub** | `/members/admin`  | `members.manage`               | Member list; **Manage Positions** assigns positions to a member |

`/admin/members` redirects to `/members/admin`.

### Assigning positions

In the members admin hub, open a member's **Manage Positions** dialog, tick
the positions to hold (offices are listed first, then committees) and save. A member may hold several positions; their
permissions are the union. The server refuses an assignment that would give a
position carrying permissions the person saving does not hold (the grant
ceiling); positions the member already held are not re-checked. The baseline
Member position can be removed only from an archived member.

The same ceiling applies to taking a position apart _(2026-12-22, ORU2-34)_:
deleting a custom position, renaming it, or removing it from a member is
refused when it carries permissions the person doing it does not hold.

**A former member who comes back is the exception** _(2026-12-23)_. Reactivating
an archived member, or returning a dropped one to service, is
allowed even when their old rank and positions reach beyond the officer's own
permissions. The rank and every position but **Member** are removed as they
return, and the audit log records it as `member_access_removed_on_return`.
Undoing a drop keeps the ceiling and is refused.

### Editing positions

- **System positions cannot be deleted**, and cannot be renamed — except the
  baseline `member` position, whose display name a department may change.
  No position's slug can be changed. A system position's priority and kind are
  fixed; a department's own position may be switched between office and
  committee.
- **Permissions on any position can be edited**, subject to the grant ceiling:
  you cannot add permissions you do not hold, and you cannot edit a position
  whose current permissions already exceed yours.
- **The organization always keeps an administrator.** Any change that would
  leave no current member holding `members.manage` — a status change, archive,
  deletion, position removal, or a position permission edit — is refused
  (`app/services/admin_continuity_service.py`). A position change may also not
  take `*` from the organization's only active holder.
  - **A rank change is covered too** _(2026-11-27)_. Rank defaults carry
    `members.manage` for the chief officers and captains, so the sole administrator's access
    can rest on the rank alone. Clearing or lowering that rank on a profile
    save, or moving the member to the administrative class (which clears the
    rank), is refused the same way ("Cannot change the rank of the only remaining
    administrator…").
  - **The monthly tier scan is covered too** _(2026-12-01, ORU2-26)_.
    Automatic tier advancement into an administrative tier clears the rank,
    and has nobody to refuse to. It leaves the sole administrator on their
    current tier instead and reports them as `kept_for_administrator` in the
    run's result and log line.
  - **"Current" means Active or Probationary** (`ACTIVE_ACCOUNT_STATUSES`):
    both sign in, both are counted, and moving the sole administrator to
    Probationary is allowed _(2026-11-27; it was refused before)_.

  Keep at least two people holding `members.manage`: recovering from a
  lock-out needs direct database access.

- **A suspended member holds no position or rank grants** _(2026-12-16,
  #5328)_. Only a department whose **Suspension** settings let suspended
  members sign in ever authorizes one, and `_collect_user_permissions` then
  returns `SUSPENDED_MEMBER_PERMISSIONS` (`organization.view`,
  `documents.view`, `events.view`, `training.view`, `scheduling.view`,
  `scheduling.swap`, `finance.request`) instead of what their positions and
  rank carry; `finance.request` is there so they still see the finance
  requests they submitted _(2026-12-18)_, which those pages confine to their
  own, and files nothing because no finance change is a suspended write
  endpoint. Because the same grant also opens department-wide finance reads
  (restricted funds, approval rules and approvers, budget lines), a
  suspended member reaches only the finance reads named in
  `SUSPENDED_FINANCE_READS`, and a document folder restricted to
  `finance.request` stays closed to them. `/auth/me`
  serves the same set. `get_current_user` also refuses every POST, PUT, PATCH
  and DELETE from them except the auth endpoints and the handlers named in
  `SUSPENDED_WRITE_ENDPOINTS` (`app/services/suspension_policy.py`), with
  _"Your membership is suspended. You can view your own records, but not make
  changes."_ Checks that read positions or a name on a record directly use
  `authority_positions()` / `is_suspended()`, so they lapse too.
  `retained_user_permissions()` keeps the full set for the protections that
  must outlast a suspension: the credential-reset ceiling and the MFA
  requirement on a privileged account.
- **Officer email goes to the people who own the duty** _(2026-12-15, #5281)_.
  Recipient lists for officer notices use `duty_holders(users, *permissions)`
  (`app/api/dependencies.py`), built on `holds_duty` / `pick_duty_holders` in
  `app/core/permissions.py`: a permission counts only when held by name or by
  a module wildcard, and the global `"*"` counts only when nobody else holds
  it, so the IT Manager is no longer copied on every officer email. Who may
  _act_ is unchanged; every permission check still honours `"*"`.
  `ADMIN_NOTIFY_ROLE_SLUGS` is now Quartermaster and Chief. Stock alerts go to
  the Quartermaster and EMS Supply Officer positions that hold the domain's
  grant (`STOCK_OWNER_POSITION_SLUGS`), falling back to the domain's owners.
- **Position grant gaps are shown, not repaired** _(2026-12-16, #5343, issue
  #2274)_. No migration can tell an unrepaired legacy row from one an
  administrator edited down, so `RoleManagementPage` shows a **Review position
  permissions** notice when the system `member` position lacks
  `storefront.view` / `storefront.order`, or the system
  `membership_coordinator` lacks those or `training.configure` (checked with
  the wildcard-aware `grants` helper; custom positions are never flagged), and
  a **Review two membership positions** notice when a system
  `membership_committee_chair` sits beside a `membership_coordinator`, with
  each one's holder count. **Review permissions** opens the ordinary editor;
  nothing is written until Save, through the usual PATCH path.

## Backend API

All under `/api/v1`. Alternatives in parentheses are the legacy names
described above.

**Positions** (`app/api/v1/endpoints/roles.py`):

| Method and path                         | Permission (any one)                                                                                |
| --------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `GET /roles/permissions`                | any signed-in member                                                                                |
| `GET /roles/permissions/by-category`    | any signed-in member                                                                                |
| `GET /roles`                            | `positions.view` (`roles.view`)                                                                     |
| `POST /roles`                           | `positions.create`, `positions.manage_permissions` (`roles.create`)                                 |
| `GET /roles/{id}`                       | `positions.view` (`roles.view`)                                                                     |
| `PATCH /roles/{id}`                     | `positions.edit`, `positions.update`, `positions.manage_permissions` (`roles.edit`, `roles.update`) |
| `DELETE /roles/{id}`                    | `positions.delete`, `positions.manage_permissions` (`roles.delete`)                                 |
| `POST /roles/{id}/clone`                | `positions.create`, `positions.manage_permissions` (`roles.create`)                                 |
| `GET /roles/{id}/users`                 | `positions.view`, `users.view` (`roles.view`)                                                       |
| `GET /roles/user/{user_id}/permissions` | `users.view`, `positions.view` (`roles.view`)                                                       |
| `GET /roles/my/roles`                   | any signed-in member                                                                                |
| `GET /roles/my/permissions`             | any signed-in member                                                                                |
| `GET /roles/admin-access/check`         | any signed-in member                                                                                |

**Position assignment** (`app/api/v1/endpoints/users.py`) — each needs
`members.assign_positions` or `users.update_positions`
(`members.assign_roles`, `users.update_roles`):

| Method and path                           | Effect                         |
| ----------------------------------------- | ------------------------------ |
| `PUT /users/{user_id}/roles`              | Replace the member's positions |
| `POST /users/{user_id}/roles/{role_id}`   | Add one position               |
| `DELETE /users/{user_id}/roles/{role_id}` | Remove one position            |

`GET /users/with-roles` and `GET /users/{user_id}/roles` list members with
their positions.

## Extending the system

1. Add a `Permission(...)` constant in `backend/app/core/permissions.py` and
   add it to `ALL_PERMISSIONS`.
2. Grant it to the positions that should hold it in `DEFAULT_POSITIONS`. This
   only reaches organizations onboarded afterwards; existing installations need
   a migration that writes the grant onto their stored positions, gated per
   [docs/rules/migrations.md](https://github.com/thegspiro/the-logbook/blob/main/docs/rules/migrations.md#a-seeded-rank-grant-reaches-the-database-through-a-position).
3. Gate the endpoints with `require_permission(...)` and the frontend routes
   with `ProtectedRoute requiredPermission=...`.

For local development, `python -m app.core.seed` (from `backend/`) creates a
test organization and its default positions; real organizations are seeded by
onboarding.

ROLE_SYSTEM_README.md in the repository root is a short pointer to this page.
