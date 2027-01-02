# Elections Module

The Elections module provides a complete election management system:
ballot building, nominations, eligibility rules, in-app and emailed ballots,
proxy and paper voting, ranked-choice and multi-seat tallying, runoffs,
certified results, audit logging and ballot forensics.

---

> **Developers:** routes, API endpoints, the data model and the frontend
> architecture are on [Elections Module: Developer Reference](Module-Elections-Developer).

## Key Features

- **Ranked-Choice Voting**: Members rank candidates by preference; automatic
  runoff rounds
- **Multiple Election Types**: Officer elections, bylaw votes, membership
  approvals, general votes
- **Ballot Builder**: Drag-and-drop ballot items, reusable saved ballot
  templates, printable paper ballots
- **Ballot Forensics**: Signed, hash-chained votes with integrity
  verification and a forensic report
- **Election Packages**: Auto-generated from prospective member pipeline
  stages
- **Voting Eligibility**: Based on member class and status, meeting
  attendance and membership tier rules, enforced both when ballots are issued
  and when votes are submitted
- **Secret Ballots**: Anonymous voting via per-election salted voter hashes
  (no voter ID stored on votes); voters receive a cryptographic receipt they
  can verify without revealing their choice
- **Real-Time Results**: Live tallying with round-by-round breakdowns and a
  live turnout dashboard
- **Audit Logging**: Complete trail of election creation, voting, and result
  certification
- **Meeting Link**: Elections can be linked to a meeting record or an event
  for procedural compliance
- **Voter Overrides**: Secretary can grant voting eligibility overrides for
  individual members
- **Proxy Voting**: Proxy voting authorization management for absent members
- **Paper Ballots**: In-room paper tallies with officer attestation
- **Ballot-Item Elections**: Support for elections with only ballot items
  (approval votes, resolutions) and no candidates

---

## Navigation _(2026-11-15)_

<!-- video: 8fd-an-elections-page-vertical.mp4 -->

> **Short:** [An Election's Page, Section by Section](https://www.youtube.com/shorts/1phQj1mxQlM)

<!-- /video -->

- **Elections pages row.** The list (`/elections`), **Meeting Attendance**
  (`/elections/attendance`) and **Settings** (`/elections/settings`) share a
  row of links (`ElectionsAreaNav`) for `elections.manage` holders, replacing
  the gear button and attendance button in the list header. On a phone the
  labels shorten to Elections / Attendance / Settings. Members see no row.
- **Sections by path.** `/elections/:id` is the **Overview**;
  `/elections/:id/<section>` opens one section (`ballot`, `nominations`,
  `candidates`, `eligibility`, `attendance`, `overrides`, `proxies`, `voting`,
  `results`, `integrity`). Old `?tab=` links (including the nominations link
  the backend emails) are permanently forwarded to the section path. A
  section the viewer may not open falls back to the Overview.
- **Election header card.** The lifecycle stepper, when voting opens or
  closes with the time left, turnout (when the API returns it), the winner
  rule, and, for managers, the section links. The step that moves the
  election on (**Open Election**, **Close Nominations**, **Close Election**,
  **Certified Results (PDF)**) sits beside the status badge; every other
  control stays on the Overview. Forensics is now the **Integrity & Audit**
  section, which loads its report on arrival.
- **Members** get no section links: their Overview stacks whichever of
  nominations, voting and results applies.
- **Phone meeting-night dashboard** _(2026-11-16)_. Under 768px, a manager's
  Overview is `ElectionPhoneDashboard`: the voted / eligible tally from the
  stats endpoint (refreshed every 15s while open, never per-candidate), the
  time left, one full-width primary action, and a **Live / Results / More**
  switch. **Live** lists the night's actions (send or resend ballot emails,
  remind non-voters, record paper ballots, check members in, extend voting);
  **More** lists every section and **Details and all controls**, which
  reveals the full Overview.

---

## Workflow

<!-- video: 04-chief-05-elections.mp4 -->
<!-- /video -->

<!-- video: 8e-election-vertical.mp4 -->

> **Short:** [Run an Election](https://www.youtube.com/shorts/weSj0Ib9_kI)

<!-- /video -->

1. **Create Election**: Set title, type, candidates, voting period,
   eligibility rules, and optionally link to a meeting or event
2. **Nominations (optional)**: Open a nomination phase where members nominate
   candidates and nominees accept or decline; closing nominations returns the
   election to draft
3. **Open Voting**: Members vote in the app, or receive an emailed ballot
   link (ballot-item-only elections supported)
4. **Cast Ballots**: Members rank candidates (ranked-choice), select
   candidates, or vote Approve/Deny on ballot items
5. **Close Voting**: Automatically at the scheduled end time or manually by
   an officer
6. **Certify Results**: Officers review results, round-by-round tallies, and
   download the certified results package
7. **Archive**: Election and all ballots are preserved for audit

### Election Statuses

<!-- video: 12h-no-reopen-vertical.mp4 -->

> **Short:** [Why You Can't Reopen a Closed Election](https://www.youtube.com/shorts/4iS0dmPawOI)

<!-- /video -->

| Status        | Meaning                                                                 |
| ------------- | ----------------------------------------------------------------------- |
| `draft`       | Being configured; editable                                              |
| `nominations` | Optional pre-ballot phase; members nominate, nominees accept or decline |
| `open`        | Voting in progress                                                      |
| `closed`      | Voting ended; results finalized                                         |
| `cancelled`   | Abandoned                                                               |

**Rollback** (`POST /elections/{id}/rollback`, `elections.manage`, reason
required) moves an election back one step: `closed` → `open` or `open` →
`draft`. Leadership is emailed and the action is audit-logged with a
per-transition `rollback_effect` sentence (how many ballot links were
invalidated and how many ballots need re-sending). Reopening a closed
**anonymous** election that has votes is refused, because its anonymity salt
was destroyed at close and prior voters could vote again undetected; create a
new election instead. With zero votes a reopen mints a fresh salt; the old
ballot links are retired (`superseded_at`) and new ones must be sent. When the
election's end has passed, a reopen needs `new_end_date`: without one the
election would close again at the next check, so it is refused.

Reopening a closed election also corrects any result already filed with
meeting minutes (owner decision 2026-11-01). In circulated or adopted minutes
the result is kept as recorded and marked **Superseded**, with a dated
correction carrying the rollback's reason; a draft's own result is removed.
When the election closes again, its new result is filed beside the old one and
shown as replacing it. The minutes screen, the PDF and the published library
and public copies all show the correction (the public copy shows its date, not
the reason).

### List and Detail Responses

`GET /elections` returns a summary row per election, for the list and its
filters. It leaves out what only one election's page needs, so read those
from that election's own endpoints (W50-78):

- `auto_open`, `reminder_hours_before_close` and `nomination_deadline` come
  from `GET /elections/{id}`.
- Candidates come from `GET /elections/{id}/candidates`. The detail response
  carries no candidate list.
- Rollback history comes from `GET /elections/{id}/forensics`, which is
  `elections.manage` only.

---

## Voter Eligibility

<!-- video: 12-elections-03-voters.mp4 -->

> **Video:** [Who Can Vote, Test Ballots and Opening the Election](https://www.youtube.com/watch?v=ggghOhk67AM)

<!-- /video -->

Voter eligibility for each ballot item is determined by the member's
**standing**, not by their assigned roles/positions. A member may hold
multiple roles (e.g. EMT on the operational side and Quartermaster on the
administrative side), but their standing is what controls which ballot items
they can vote on.

### Standing Is Two Fields

| Concept             | Field                  | Purpose                                                                                       | Example                                                                                                                                                   |
| ------------------- | ---------------------- | --------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Member class**    | `User.member_class`    | What kind of member somebody is; decides `operational` eligibility                            | operational, administrative, social                                                                                                                       |
| **Member status**   | `User.member_status`   | Where they sit on the membership ladder; decides `life` / `probationary`                      | prospective, probationary, regular, life, honorary, junior. A Life member marked Retired (`User.retired_on`, 2026-12-29) is judged by the **Retired** row |
| **Membership type** | `User.membership_type` | Legacy single classification, **derived** from the pair; also holds an org-configured tier id | active, administrative, life, probationary, senior                                                                                                        |
| **Role / Position** | `User.roles`           | Assigned positions; determines system permissions                                             | EMT, Quartermaster, Secretary, Chief                                                                                                                      |

**What each built-in category requires**, per
`ElectionService._user_has_role_type`:

| Category         | Requires                                        |
| ---------------- | ----------------------------------------------- |
| `operational`    | operational class **and** regular status        |
| `regular`        | operational class **and** (regular **or** life) |
| `life`           | life status, any class                          |
| `probationary`   | operational class **and** probationary status   |
| `administrative` | administrative class                            |
| `social`         | social class                                    |

`regular` and `probationary` also require the operational class, so an
administrative member with regular standing does not receive ballots
restricted to active members. `life` does not _(owner decision 2026-12-26)_: an
administrative or social life member satisfies `life`, and an operational one
satisfies both `regular` and `life`.

When `member_class` / `member_status` are unset, `ElectionService` derives
them from `membership_type` via `split_membership_type`. When
`membership_type` is an org-configured custom tier (e.g. the shipped
`senior`), any stored class/status is discarded for election purposes: a
custom tier matches no built-in voter category, even though shift
eligibility keeps the member's prior class/status across a tier switch.

A member's role (e.g. EMT) does **not** make them eligible for "operational"
ballot items. Their member class does.

### Eligible Voter Types

<!-- video: 8an-life-members-ballot-vertical.mp4 -->

> **Short:** [The Ballot That Skipped the Life Members](https://www.youtube.com/shorts/q2LSoq2ofCE)

<!-- /video -->

Each ballot item has an `eligible_voter_types` field that controls who can
vote on it:

| Voter Type       | Eligible standing                | Use Case                                             |
| ---------------- | -------------------------------- | ---------------------------------------------------- |
| `all`            | Everyone                         | General resolutions, budget votes                    |
| `operational`    | Active (operational + regular)   | Operational officer elections (Chief, Captain, etc.) |
| `administrative` | Administrative class             | Administrative-specific votes                        |
| `social`         | Social class                     | Social-member votes                                  |
| `regular`        | Active + Life                    | Bylaw amendments, membership approvals               |
| `life`           | Life, any class                  | Life-member-only votes                               |
| `probationary`   | Probationary                     | Probationary-specific votes                          |
| _(role slug)_    | _(any member holding that role)_ | Fine-grained restrictions by specific position       |

Specific role slugs (e.g. `chief`, `secretary`) can also be used as a
fallback for niche eligibility rules that go beyond standing. `'all'` cannot
be combined with other types, and duplicate types are removed.

Plain election positions have their own rule set in `position_eligibility`.
Eligible positions are snapshotted on each emailed token
(`eligible_positions`) and enforced at vote time; members eligible for no
position and no ballot item are skipped at send time with a reason.

### Additional Eligibility Checks

Beyond standing, a member may also be restricted by:

- **Membership tier rules** (version 1 elections only): Organization settings
  (`membership_tiers[].benefits`) can mark a tier as not voting-eligible
  (`voting_eligible`) or require a minimum meeting attendance percentage
  (`voting_requires_meeting_attendance`, `voting_min_attendance_pct`). Both
  apply to plain positions as well as ballot items. Since 2026-12-19 (#5473)
  the percentage counts business meetings only
  (`voter_rules.TIER_ATTENDANCE_MEETING_TYPES`); it counted every meeting
  type, so unattended board, trustee and committee meetings lowered it. See
  [Voting Attendance Window](#voting-attendance-window)
- **Attendance requirement**: Individual ballot items can require the voter
  to be checked in as present at the meeting (`require_attendance`). The roll
  is frozen at open, so a member checked in after opening is recorded present
  but cannot vote without an override
- **Election-wide rules**: `elections.eligibility_rules` holds, since
  2026-11-13, a row of rules per member type (see
  [Voter Rules by Member Type](#voter-rules-by-member-type-version-2-2026-11-13));
  older elections hold a meeting-attendance requirement and a waiting period
  per member type (see
  [Election-Wide Voter Rules](#election-wide-voter-rules))
- **Restricted voter list**: An election can be limited to a specific
  `eligible_voters` list. An empty list is stored as `NULL` (no restriction)
- **Secretary overrides**: The secretary can grant eligibility overrides for
  individual members, chosen by name in the **Overrides** section, bypassing
  tier, attendance and role checks for both ballot items and plain positions.
  On an election restricted to an `eligible_voters` list, an override
  **extends** the list: the member votes in the app, is sent a ballot email
  and counts in the eligible total, as the roster shows

### Voter Rules by Member Type (Version 2) _(2026-11-13)_

<!-- video: 8eb-voter-rules-by-member-type-vertical.mp4 -->

> **Short:** [Who May Vote, by Member Type](https://www.youtube.com/shorts/vIrUUapU72A)

<!-- /video -->

Since #4265 an election's `eligibility_rules`, and the department's defaults,
are **version 2** (`{"version": 2, "types": {...}}`), defined in
`app/services/voter_rules.py`. They replace both the version 1 election-wide
rules below and each tier's voting benefits, so who may vote is set in one
place.

- **Rows** (`voter_rows`): Regular, then each department tier, then Life,
  Probationary, Retired, Honorary, Junior and Prospective, then the
  Administrative and Social classes. Each row is a `TypeRule`: `may_vote`,
  an optional `wait` (`months`, `counted_from`: `joined` or `type`) and up
  to four `attendance` rules, all of which must pass.
- **Which rows judge a member** (`member_row_keys`): the row for their status,
  or their tier's own row when it has one (else the row its **Counts as**
  names), and, for an administrative or social member, also their class row.
  Both must pass (owner decision 2026-11-13).
- **No data migration.** `rules_from_v1` converts stored version 1 defaults
  plus the tier ladder when they are read, and is never written back. A
  tier's percent rule comes out with `meeting_types: ["business"]`
  _(2026-12-19, #5473)_, and `TierVotingRule` reports `meeting_types` so the
  read-only tier table reads "50% of business meetings over 12 months".
  Elections created before the change keep version 1 and are judged as
  before until they close; the tier table on Election Settings shows only
  beside version 1 rules.
- **Version 2 skips the tier checks** on the ballot check, the roster and the
  ballot send. Two behaviour changes follow, both of which can only remove a
  vote: a tier's attendance threshold now also applies at roster and send
  time, and an administrative or social member is also held to their status
  row's waiting period. Both are recorded in `docs/KNOWN_LIMITATIONS.md`.
- **Four kinds of vote** (`meeting_kind`): `regular`, `annual`, `bylaws` and
  `special`. Every kind but regular uses the regular defaults until given
  its own (`annual_eligibility`, `bylaws_eligibility`,
  `special_eligibility`). A linked special meeting starts a `special`
  election. `MembershipTiersSection` no longer edits **Can vote** or the
  attendance threshold; it links to Election Settings, and the stored
  benefits are kept only to seed `rules_from_v1`.

**A reason for any difference** _(#4270)_. Create and update require
`eligibility_override_reason` (up to 2,000 characters) when the rules differ
from the kind's defaults, and clear it when they match again; the check runs
only when a request touches the rules, the kind or the reason. A new or
changed reason writes the audit event `election_voter_rules_customized`, and
is carried into the results as `voter_rule_exceptions`, which the minutes
print as **Voter rules that differed from the defaults**. Clones and runoffs
copy it. The create form's **Who may vote** section counts the members the
rules would admit today through `POST /elections/eligibility-preview`.

**Per-item carve-out.** A ballot item may carry `eligibility_kind` (that
kind's defaults are copied onto it) or custom `eligibility_rules` (version 2
only, with its own `eligibility_override_reason`). The item's rules replace
the election's, and the tier ladder's, for that item in the ballot
annotation, the roster, the ineligibility summary and the vote check. In an
election with such an item a vote is judged live against its item, because
the roll frozen at open holds everyone eligible for at least one item. Items
without a carve-out are stored without the new keys, so resaving an
unchanged ballot retires no links.

**Waived meetings.** A version 2 type's meeting-count rule counts waived
meetings the same way as the version 1 rule below: a waived meeting shortens
the look-back rather than reaching past it, and one the member attended
anyway counts as attended. Both go through `attendance_check` /
`type_attendance_checks`; see **A waived meeting shortens the window** under
Election-Wide Voter Rules.

### Election-Wide Voter Rules

<!-- video: 8fn-waived-meeting-voting-rule-vertical.mp4 -->

> **Short:** [A Waived Meeting and the Voting Rule](https://www.youtube.com/shorts/0dtV6H_y230)

<!-- /video -->

<!-- video: 8gt-voter-rules-vertical.mp4 -->
<!-- /video -->

This is version 1, which elections created before 2026-11-13 still carry.
`elections.eligibility_rules` (`ElectionEligibilityRules`) is copied from
the department's defaults (`org.settings.election_eligibility.rules`, set on
**Election Settings → Voter Eligibility**) when the election is created. An
explicit value on the create request, `null` included, wins. It can be changed
while the election is a draft or taking nominations; the update endpoint
refuses it once the election is open. `NULL` means no rules, which is what
every election created before the column existed carries.

- **Attendance, count mode**: the member attended at least `min_meetings` of
  their last `of_last_meetings` meetings. A member who has had fewer meetings
  than the look-back is held to the same proportion, rounded up, so 6 of 12
  becomes 2 of 4 (`required_recent_meetings`).
  - **A waived meeting shortens the window** _(owner decision, 2026-11-13)_.
    The window is the member's last `of_last_meetings` meetings after leave is
    taken out; leave still reaches back one more. Waived meetings the member
    missed stay in the window and are not counted, so 6 of the last 12 with
    one waived is 6 of 11, over the same 12 meetings. The requirement is
    capped at the meetings left. Before this, a waived meeting reached back
    one more, as leave does. `tally_recent_attendance` and
    `RecentAttendance.required` are the one definition; the ballot check's
    reason names the window when a waiver shortened it ("Attended 4 of 11
    meetings counted (the last 12, 1 waived); 6 required to vote").
- **Attendance, percent mode**: `min_pct` of the meetings in the last
  `period_months`. This is the same calculation as the tier rule.
- **`meeting_types`**: limits which meeting types count. `null` counts every
  meeting. A rule added in either editor, or the election-wide rule switched
  on from none, starts at `["business"]` (`NEW_RULE_MEETING_TYPES`,
  2026-12-19); switching between count and percent keeps the chosen types.
- **`waiting_periods`**: per member type, whether that type may vote. See
  [Waiting Periods by Member Type](#waiting-periods-by-member-type).

Both attendance modes classify meetings the way the tier rule does (see
[Voting Attendance Window](#voting-attendance-window)): meetings since the
current stint began, up to the department's today, excluding waived meetings
and leave. They differ only in the count mode's window, above.

The rules are part of the universal gate (`ElectionService._universal_gate`),
together with the tier's `voting_eligible`. That gate is used by the in-app
ballot check, per-item annotation, the eligibility roster, the roll frozen at
open, emailed-ballot snapshots and the turnout denominator, so they cannot
disagree. A voter override bypasses the rules. Runoffs and clones copy them.

### Waiting Periods by Member Type

`waiting_periods` maps a member type to one of three settings:

- **No waiting period** (`none`), which is also what an unlisted type means.
- **Never eligible to vote** (`never`).
- **Wait a number of months** (`months`, 1–600).

**Which type a member is.** The class decides first: an administrative or
social member follows that class's setting whatever their status. Every
operational member follows their status: regular, life, probationary, junior,
retired or honorary (`voter_type_key` in `app/utils/membership.py`). A
prospective member, or one on a custom tier that implies no class, gets no
setting.

**When the wait starts.**

- The wait counts from **when the member became that type**. That is
  `users.member_class_since` for a class-decided type and
  `users.member_status_since` otherwise.
- `_reconcile_membership` stamps both on every write path. A re-save of the
  same value does not move them.
- The count never starts before the member's current stint, so a member who
  rejoined is not credited with time from before they left.
- With no stamp, the start of the stint stands in. With neither, the member
  is not held back, because a missing record is not evidence of a recent
  change.
- Members who existed before migration `c7e2a91f4d36` have a best-guess date:
  the last tier change, or else the hire date.

**Per-member override.** It is set in the **Voting eligibility** card, on the
member's profile and on the **Voting** tab of Edit Member (`elections.manage`).
The card gives each kind of meeting a box with a label (Cannot vote, Waiting,
Wait over, Wait waived, No wait) and the server's reason. An override is kept
with its reason, and every change is audit-logged as
`member_voting_wait_override_changed`.

- **Count the wait from** (`voting_wait_from`) replaces the recorded date
  outright, and is not clamped to the stint. A later change to the member's
  class or status clears it, since it described their previous type.
- **Waive the waiting period** (`voting_wait_waived`) lifts a timed wait. It
  never lifts **Never eligible to vote**, nor an attendance requirement. A
  per-election voter override still lifts everything.
- Setting either one requires a reason. Clearing both removes the reason.
- Changes reach every election whose roll is not yet frozen. An open election
  keeps the roll it froze.

### Voter-Roll Freeze

Opening an election snapshots the eligible roster
(`eligible_roster_snapshot`). Membership changes during voting do not change
who may vote or the turnout denominator; secretary overrides still admit a
member. The eligibility roster reads the frozen roll, so a member created
after open is not listed as receiving a ballot. A `NULL` snapshot means
eligibility is evaluated live.

A member left off the roll who opens the election in the app is told the
rule they still fail, such as a waiting period, attendance or their tier.
The frozen roll is named only when they now pass every rule, as a member
waived after opening does (`check_voter_eligibility`). The secretary's
eligibility roster and the ballot send's skipped list give the same reason
for that member, through `_off_roll_reason`. The emailed-ballot link still
gives the roll as the reason.

### Voting Attendance Window

`attendance_window()` in `membership_tier_service.py` returns
`(max(cutoff, current_stint_start), org_today)`:

- the cutoff is `voting_attendance_period_months` (default 12) **calendar**
  months back (`relativedelta`, not 30-day months);
- the stint start is the latest `MemberServicePeriod`, else `hire_date`, so a
  recent hire or reinstated member is not charged with meetings held before
  they (re)joined;
- the window ends at the department's today, so a meeting already scheduled
  for next week is not an absence.

`tally_attendance()` classifies meetings by id sets, so a meeting that is both
waived and inside a leave is excluded once, and attendance counts only inside
the eligible set. A member with no eligible meetings reads as 100%. The ballot
check and the secretary's attendance dashboard
(`GET /meetings/attendance/dashboard`) both call these functions, so they
cannot disagree.

### Eligibility Roster

<!-- video: 12a-why-cant-vote-vertical.mp4 -->

> **Short:** [Why Can't This Member Vote?](https://www.youtube.com/shorts/QZAH9A5XKaI)

<!-- /video -->

The **Eligibility** section (`EligibilityRoster`,
`GET /elections/{id}/eligibility-roster`) lists every active member with
per-ballot-item eligibility. Rows are colour-coded: green (eligible), red
(ineligible), blue (override), muted (voted). It has search, filter buttons
(**All Members**, **Eligible**, **Ineligible**, **Already Voted**, **Has
Override**) and expandable per-member detail rows (Enter/Space).

_(2026-12-13, #5151)_ In an election with both ballot items and plain
positions, a plain position that no item claims counts as a race of its own on
the roster (`position_ballot_items`), decided by `_eligible_plain_positions`,
the same rule the ballot send snapshots onto the token. Before, the roster
counted only the stored items, so a member eligible only for such a position
read "will not receive a ballot", was left off the roll frozen at open, and
was skipped by the send. In an election with no separate ballot items (offices
only) the **Items** cell shows a dash labelled "No separate ballot items"
instead of a green or red "0/0". **Preview Ballot** lists those unclaimed
positions after the items too, as voters see them.

### Election Eligibility on Your Profile _(2026-12-15)_

<!-- video: 8cv-elections-on-your-profile-vertical.mp4 -->

> **Short:** [Can You Vote? Check Your Profile](https://www.youtube.com/shorts/BtDih094SC4)

<!-- /video -->

A member's own profile carries an **Election eligibility** card
(`ElectionEligibilityCard`, `GET /elections/me/eligibility`) showing whether
they can typically vote at each kind of meeting: regular business meeting,
annual meeting, bylaws amendment and special meeting. It is read-only, shown
only to the member on their own profile, and only while the Elections module is
on.

Each meeting kind is judged as of the department's today against that kind's
[Voter Eligibility Defaults](#voter-eligibility-defaults), by the same check a
ballot uses (`type_rules_reason`), and shows:

- **Eligible** or **Not eligible**.
- The waiting period, when the member's type has one.
- Meeting attendance with the numbers, whether the member passes or not:
  "Attendance: 4 of the last 12 meetings. 6 are required.", or the percentage
  and its minimum for a percentage rule.
- "You must check in at the meeting to vote." where that kind's defaults
  require check-in on new items.
- Every position the defaults give its own voter types, marked can or cannot
  vote, and an **All other items** row decided by the default voter types.

A member who passes the rules but whose type is on no position and no other
item reads **Not eligible**, with "Your member type cannot vote on any item at
this meeting."

The card reports the defaults, not an election. A specific election copies the
defaults when it is created and can then be given different rules, exceptions
and voter overrides, so the card ends with a standing note saying so and
pointing the member to the secretary. A secretary's waiting-period waiver or
corrected start date counts toward the verdict; the reason recorded for it is
not sent to the member.

The endpoint takes no member id, so it answers only for the signed-in member.
The secretary's **Voting eligibility** card
([Waiting Periods by Member Type](#waiting-periods-by-member-type)) is separate
and unchanged.

### Eligibility Edge Cases

| Scenario                                                         | Behavior                                                                                                                                                                              |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Member with role `emt` but member class `administrative`         | Not eligible for `operational` ballot items                                                                                                                                           |
| Neither class/status nor membership type set on member           | **Treated as operational + regular.** `split_membership_type(None)` returns the defaults, so an entirely blank standing qualifies for `operational` **and** `regular`, not just `all` |
| Member on an org-configured tier (e.g. the shipped `senior`)     | Matches **no** class and no status; eligible for `all` (and any role-slug rule) only                                                                                                  |
| Life member, on an `operational` ballot item                     | **Not** eligible: `operational` requires regular status. They are eligible for `regular` and `life` items                                                                             |
| Life member, on a `regular` ballot item                          | **Eligible**                                                                                                                                                                          |
| Administrative member with regular standing, on a `regular` item | **Not** eligible: `regular` also requires the operational class                                                                                                                       |
| Secretary override on an ineligible member                       | Blue roster row with override badge; eligible for all items                                                                                                                           |
| Eligibility roster with 0 members                                | Empty state with message                                                                                                                                                              |

---

## Ballot Builder and Voting Methods

<!-- video: 12-elections-02-ballot.mp4 -->
<!-- /video -->

The **Ballot** section (`BallotBuilder`) is a card-based editor with `@dnd-kit`
drag-and-drop reordering, expandable inline editing, colour-coded type
badges, two-step inline delete, a template popover and summary pills.
Position fields load the organization's operational ranks (Chief, Captain,
etc.) with type-ahead filtering; each position may appear on only one ballot
item. Candidates are matched to ballot items by exact position, with a
title-based fallback.

Ballot item types are `membership_approval`, `officer_election` and
`general_vote`; vote types are `approval` (Approve/Deny) and
`candidate_selection`.

**Saving** _(2026-12-16, #5380/#5382/#5384; ELEC2-22 in part)_. Every ballot
write replaces the whole list, and typing still writes per keystroke, so
changes are queued as edits and applied to the last accepted ballot when
sent, one write at a time. A refused write drops only its own edits and puts
the last accepted ballot back on screen; it used to leave the refused edit
showing. An add is shown as soon as it is queued, so its position is reserved
in every **Position** picker, but its card is read-only until the add lands
(an edit queued against an add that is then refused would match nothing). A
saved template's **Replace** is disabled while a replacement is saving, and
the cards are locked meanwhile. Not built from the ELEC2-22 decision: saving
on blur or a pause, and an unsaved marker.

A `candidate_selection` card on an election with positions has a
**Position** picker ("Candidates are nominated for a position. Pick the one
this race fills." until one is set). It leaves out positions already claimed,
including by a position-less race's title or id, which is how its nominees
are matched. Switching an Approve/Deny item that carries its own victory
condition into a ranked race asks first (**Remove this item's victory
condition?**, **Switch and remove it** / **Keep Approve / Deny**) and clears
the condition in the same save.

### Ballot Definition Rules

<!-- video: 12-elections-12-ties.mp4 -->
<!-- /video -->

Enforced on create and update:

- ballot-item ids match `^[A-Za-z0-9_-]+$` and are unique per ballot;
- voting methods and victory conditions must be known values;
- `victory_percentage` is required for supermajority items, and not for
  `two_thirds` _(2026-12-15, #5276)_;
- a `candidate_selection` item counted by ranked choice (its own method, or
  the election's) cannot carry its own `victory_condition`
  (`ranked_item_override_error`, on create and on update against the stored
  half, like `seat_rule_error`) _(2026-12-16, #5375; ELEC2-21 in part)_:
  instant runoff reads none, so the bar was printed and ignored. Approve/Deny
  items keep theirs. `BallotBuilder` shows "Decided by instant runoff…" in
  place of the override, and still shows a leftover one so it can be
  unticked;
- nor may a ranked race inherit a bar instant runoff ignores _(2026-12-20,
  #5482)_: when the election's `victory_condition` is anything but
  `most_votes` or `majority` (`RANKED_COMPATIBLE_CONDITIONS`), a ranked
  `candidate_selection` item, or a plain position counted by ranked choice,
  is refused with "A ranked-choice race is decided by instant runoff, which
  elects the candidate holding a majority of the ballots still counted, so
  the election's victory condition must be Most votes or Majority. Choose one
  of those, or give the ranked race another voting method." An election with
  no races yet is judged by its own method. Checked on create, on an update
  touching `voting_method`, `ballot_items`, `victory_condition` or
  `positions` (against the stored half), and on **Election Settings →
  Defaults** (`default_voting_method` / `default_victory_condition`, merged
  pair). The create form's **Ranked Choice Voting** always pairs with
  `majority`, so the case an officer meets is applying a ranked saved
  template to a two-thirds, supermajority or threshold draft: the template is
  refused and the ballot left as it was;
- voter-type lists are de-duplicated and `'all'` cannot be combined with
  other types;
- position names are unique case-insensitively;
- quorum is cross-validated: `quorum_value` is required when quorum is
  enabled; a **percentage** quorum caps at 100 while a **count** quorum may
  exceed it.

### Methods and Conditions

<!-- video: 12j-voting-method-vertical.mp4 -->

> **Short:** [Choosing a Voting Method](https://www.youtube.com/shorts/bAv3WCk9dsw)

<!-- /video -->

<!-- video: 12o-tie-rule-vertical.mp4 -->

> **Short:** [Ties: Decide the Rule Before the Vote](https://www.youtube.com/shorts/5R7h5MfJapM)

<!-- /video -->

<!-- video: 12p-merge-write-ins-vertical.mp4 -->

> **Short:** [Three Spellings, One Candidate: Merging Write-Ins](https://www.youtube.com/shorts/rkFwvX627r0)

<!-- /video -->

<!-- video: 12-elections-12-ties.mp4 -->
<!-- /video -->

| Setting           | Values                                                               |
| ----------------- | -------------------------------------------------------------------- |
| Voting method     | `simple_majority`, `ranked_choice`, `approval`, `supermajority`      |
| Victory condition | `most_votes`, `majority`, `supermajority`, `two_thirds`, `threshold` |
| Runoff type       | `top_two`, `eliminate_lowest`                                        |
| Quorum type       | `none`, `percentage`, `count`                                        |
| Tie policy        | `co_winners` (default), `runoff`, `revote`, `chair_decides`          |

The election card describes the method in plain words ("One choice per
voter", "Ranked choice" or "Approval") with a **Winner** row from
`getVictoryDescription`.

- **Seats per race**: `seats_per_position` (1–50): a multi-seat race marks
  up to that many winners. The victory condition decides who qualifies,
  measured against ballots cast rather than vote rows; a tie on the last seat
  follows the tie policy. Refused with ranked choice (on the election or any
  item) and with a `max_votes_per_position` below the seat count. Runoffs and
  clones copy it. _(2026-11-24, ELEC2-10)_ A one-seat race under `majority`,
  `supermajority` or `threshold` goes through the same seat count with one
  seat, so two qualifiers (an approval ballot, a low threshold) no longer
  both win; a tie for the seat follows the tie policy.
- **Ranked-choice ties** _(2026-12-12)_: when the last two candidates in
  an instant runoff finish level, the race is a tie. Both are flagged
  `is_tied` and the tie policy decides it, as in a plurality race. The count
  used to eliminate one of them by candidate id and report a 5-5 race as
  10-0. A ranked race with no ballots elects nobody. _(2026-12-15, #5255)_
  Any round in which every remaining candidate is level is a tie the same
  way, however many remain. A tie for last place is broken backwards: of the
  candidates level at the bottom, the one with fewest votes in the most
  recent earlier round that separated them is eliminated; only a tie no
  earlier round separates falls to the lowest candidate id, a fixed draw
  every recount repeats. It used to go to the lowest id outright.
  _(2026-12-15, #5299)_ That look-back is now the default of three rules,
  stored per election in `elections.rcv_last_place_tie` (migration
  `d24c57dfaceb`, server default `earlier_rounds`): `earlier_rounds`,
  `eliminate_all` (every candidate tied for last drops out together) and
  `runoff` (the count stops with no winner; the tied candidates get
  `tied_for_last` and the contest `is_last_place_tie`, and nobody is seated
  whatever the tie policy). A new election takes the department's
  `default_rcv_last_place_tie` from Election Settings → Defaults (unset or
  unknown reads `earlier_rounds`); clones and runoff rounds copy the parent's.
  The results screen, close report and certified PDF say "tie for last place"
  rather than describing co-winners.
- **Exact two-thirds** _(2026-12-15, #5276; owner decision D3)_:
  `two_thirds` carries a candidate or question when `votes × 3 ≥ votes cast ×
2` (`_clears_two_thirds`), the comparison two-thirds motions in the minutes
  use; no whole percentage expresses it (a 67% bar fails 2 of 3, 66% passes
  65 of 99). Accepted on an election, a ballot-item override (no percentage;
  `BallotBuilder` clears a leftover one), the pipeline's election stage and
  as a department default. The create form offers **Two-Thirds Required
  (exactly 2/3)** and relabels the percentage rule **Supermajority Required
  (set percentage)**; `getVictoryDescription` reads "Two-thirds of votes".
  The pre-meeting package prints a percentage only beside a condition graded
  on one. The column is a free `String(50)`, so no migration.
- **Percentage bars on the count** _(2026-12-14, #5249)_: `supermajority`
  and a `threshold` given as `victory_percentage` are checked as
  `votes × 100 ≥ bar × total_votes` (`_clears_bar`); no votes never clears a
  bar. A candidate's `percentage` is cut, not rounded, to two decimals
  (`share_percentage`, integer arithmetic), so 136 of 203 shows 66.99 and does
  not clear 67. The bar used to be compared with the share rounded to two
  decimals (67.00), which passed it. The emailed results report prints that
  two-decimal share with trailing zeros dropped ("70%", "66.99%") instead of
  one decimal. Turnout is still rounded (`round_percentage`).
- **Approve/Deny items on a ranked ballot** _(2026-11-24, ELEC2-11)_: a
  motion or membership item is never counted by instant runoff, whatever the
  election's method: it takes the plurality/threshold path with one seat and
  its own victory condition.
- **Approve/Deny items on an approval ballot** _(2026-12-16, #5397)_: a
  motion is single-choice under any method, so its bar is graded over its
  answers (its votes cast), not the ballot count: 4 of 6 answers clears
  two-thirds though 8 sheets were cast. The share-bar count rule below does
  not apply to it. For turnout from uncounted paper batches in a multi-vote
  election, a motion's Approve and Deny add (they are distinct sheets); the
  bound is the largest motion, never a sum across motions.
- **Yes/No ties** _(2026-12-16, #5368, #5568; ELEC2-40)_: a single-seat
  Approve/Deny item never has two winners: tied under `most_votes` with any
  tie policy, or both clearing a bar of 50% or less, it declares none, so
  the motion fails and the package sync marks the applicant not elected. The
  results screen reads "Tie for … — the motion fails; a tied question does
  not carry.", the close report's tie line "Tie — the motion fails; a tied
  question does not carry" with **Motion failed**, and the certified PDF the
  same. Candidate races keep co-winners. Under a failed quorum a motion's
  verdict reads "No valid vote (quorum not met)" (ELEC2-41).
- **Tie policy**: Under `co_winners` tied candidates all win and the result
  is still flagged `is_tie`. The other policies declare no winner on a tie,
  flag it in results and the UI, and audit `election_tie_detected` at close.
  _(2026-12-05, ELEC2-39)_ When `quorum_met` is false the tally has cleared
  every winner, so the results banner reads "Tie for … — quorum was not met,
  so no winner is declared and the tie is not resolved" instead of naming
  co-winners or the tie policy. _(2026-12-16, #5371)_ When close drafted a
  runoff of a tied candidate race anyway, the close report's line reads
  "Tie — quorum was not met, so no winner is declared; runoff round
  created"; a tied question under a failed quorum is unchanged.
- **Write-ins**: Stored as typed. Spelling variants are consolidated under
  one candidate via an audited alias (`merged_into_candidate_id`,
  `POST /elections/{id}/write-ins/merge`); signed vote rows are never
  mutated, so integrity verification still passes. _(2026-11-24, ELEC2-12)_
  The merged copy keeps every field the count reads, including
  `paper_ballot_id`, so a ranked paper sheet carrying a merged write-in stays
  one ballot. _(2026-12-10, ELEC2-42/43)_ A merge re-points the source's own
  variants to the new target in the same step (and the same results
  revision on a closed election), so no chain is left: merging "bob" into
  "Bob B" and then "Bob B" into "Bob Baker" counts all three for "Bob
  Baker". The tally still follows one link, so a chain stored before this
  fix still loses the first variant's votes (ELEC2-50; closed by the owner
  on 2026-12-16 with no change, since nothing is deployed and so no stored
  chain exists). The merge takes the election lock and
  refuses a target in another contest ("… can only be merged into a
  candidate in the same contest"). Checking "Write-in
  candidate" on the candidate form auto-fills the name and clears the linked
  member.
- **Candidate edits after votes**: Changing the name, position or acceptance
  of a candidate with (non-test) votes is refused; values are compared, so a
  statement edit still saves. Statements are capped at 5,000 characters, and a
  cleared statement is sent as `null`.

### Saved Ballot Templates

<!-- video: 8gz-ballot-templates-vertical.mp4 -->
<!-- /video -->

A secretary who runs the same officer slate every year saves the ballot as a
**named, reusable template** and applies it to next year's election instead of
rebuilding it item by item.

- **Configuration only, by construction.** A template snapshots the ballot
  _structure_ (items, positions, voting methods, victory conditions,
  eligibility types), and never candidates, voter rosters, votes, tokens,
  attendance, or lifecycle state. The create schema is `extra="forbid"`, so a
  payload carrying any of those is rejected with 422 rather than stored.
- **Org-scoped, `elections.manage` only.** List, save, and delete all require
  `elections.manage` and filter to the caller's organization; there is no
  `elections.view`-level read. Cross-org ids 404. An organization may hold up
  to 200 templates.
- **Case-insensitive unique names.** Uniqueness is enforced per org on
  `name_key` (SHA-256 of the NFKC-normalized, casefolded name), so "Annual
  Officers" and "annual officers" collide with a 409 while the display name
  keeps its original casing.
- **Applying regenerates item ids.** The BallotBuilder's template picker has a
  "Your saved ballots" section; applying a template replaces the current
  ballot (two-step confirm) and mints fresh ballot-item ids.
- **Applying also writes the template's voting method and write-in setting**
  over the election, and keeps the election's victory condition. Since
  2026-12-20 a ranked template on a draft whose condition is two-thirds,
  supermajority or threshold is refused (see Ballot Definition Rules) rather
  than leaving a bar the count ignores.
- **Survives its author.** `created_by` is `SET NULL`: deleting the member
  who saved a template leaves the department's template intact.
- Audit events `ballot_template_created` / `ballot_template_deleted`
  (category `elections`).

### Ballot Preview and Printable Ballot

- **Preview ballot** (`GET /elections/{id}/preview-ballot`) shows the ballot a
  given member would receive, using the same eligibility logic as the real
  ballot (`annotate_ballot_items_for_user`). The preview shows the meeting
  date, prospective member info cards on approval items, write-in
  placeholders, a security notice and the election configuration.
- **Print Blank Ballots** (`GET /elections/{id}/printable-ballot`) generates
  the in-room paper ballot from the election itself: positions, accepted
  candidates, write-in lines, method instructions, and "☐ Approve ☐ Deny" for
  each approval item.

### Election Cloning

**Clone Election** ("run it again", `POST /elections/{id}/clone`) creates a
fresh draft from the setup with new dates. It copies ballot items
(deep-copied), positions, position eligibility, seats and rules (never votes,
tokens, attendees, overrides, proxy authorizations or the salt with a fresh salt
generated), and optionally copies accepted candidates.
`results_visible_immediately` is reset. The clone opens on its Ballot section (`/elections/<id>/ballot`).

---

## Casting Votes

<!-- video: 12-elections-04-voting.mp4 -->

> **Video:** [The Voting Experience](https://www.youtube.com/watch?v=rRIihPM2NQA)

<!-- /video -->

### In-App Ballot

<!-- video: 8dj-voting-on-a-phone-vertical.mp4 -->

> **Short:** [Run the Vote From Your Phone](https://www.youtube.com/shorts/-s8w82slEzw)

<!-- /video -->

`GET /elections/{id}/ballot` returns every item and position with the
member's per-item standing; `POST /elections/{id}/ballot` casts the whole
ballot atomically in the same shape as the emailed ballot. With
`?proxy_authorization_id=` the same endpoints serve a proxy ballot, and
`GET /elections/{id}/ballot/proxies` lists the proxies the current member
holds (named elections only). `POST /vote` and `POST /vote/bulk` remain for
single and atomic multi-vote submissions.

Casting a vote refetches the election in place; the loading skeleton shows
only until the election has loaded once, so the ballot and its receipt stay
on screen. _(2026-11-30, ELEC2-24)_ The receipt is issued once, with the cast,
so it also stays on screen when the refetch after a successful cast fails.

### Emailed (Token) Ballot

**Send Ballot Emails** issues each eligible member a unique voting token and
emails a "Vote Now" link. It is available only while the election is
**open**; drafts are previewed with a test ballot instead. The button shows in
text why it is disabled when it is. A blank **Custom Subject Line** is sent as
`undefined`, and the server uses the **Ballot Notification** template's
subject ("Ballot Available: …" by default); _(2026-12-15, #5223)_ the box's
placeholder now shows that subject, with the hint "Leave blank to use the
subject from the ballot email template." It used to suggest "Vote Now: …",
which no email carried.

The send runs in the background (`POST /elections/{id}/ballot-send-jobs`),
so a large roster no longer hits the browser's 30-second timeout. The older
synchronous `POST /elections/{id}/send-ballot` was removed on 2026-11-05: two
calls to it could both pass the in-progress check and mail every member twice. The dialog
stays in its sending state until it finishes. Leaving the page does not stop
the send. A second send for the same election is refused while one is still
running, so members are not mailed twice. A resend gives each member a new
link and leaves the earlier one working; each member still votes only once.

- Tokens are stored as SHA-256 hashes; the raw token exists only in the
  emailed link, and always travels in a POST body, never a query string or
  path.
- Each token snapshots the voter's eligible ballot items
  (`eligible_item_ids`) and positions (`eligible_positions`) as a record of
  the send. The lookup and the submission judge the holder live instead
  (`live_token_scope`, _#5568, ELEC2-30_), by the rules of the in-app vote,
  and return a minimal view with no roster or PII fields. Only a test token is
  held to its snapshot.
- Votes are method-aware: approval allows one vote per candidate,
  ranked-choice takes unique ranks per candidate (submitted as `rankings`),
  multi-select submits `candidate_ids`.
- A token restricted to one position is marked fully used once that vote is
  cast, even if the election has more positions.
- `email_recipients` records only successfully sent ballots; skipped members
  and reasons are kept in `email_skipped_details` for the last send or
  reminder. With `send_eligibility_summary`, the sender receives a summary
  email listing who was sent a ballot and who was skipped and why (no email,
  ineligible, already voted).
- Sending is concurrent with per-recipient error isolation, so one failed
  address does not stop the rest. When nobody is found, the response explains
  why instead of reporting success with zero recipients.

Lookup messages distinguish dead links: a link replaced by a reminder reads
"This link was replaced by a newer ballot email"; a link retired by a
zero-vote rollback says the election was closed and reopened; a token for a
closed election reads "Voting has closed". An address with no token at all
reads "This link has no voting token. Open the ballot link from your email."
_(2026-12-11)_ A good link could show that message too, now and then, when
the browser threw away the page's first render after the token had been taken
out of the address bar (seen in Safari). The page now keeps the token until
it has rendered, so this no longer happens.

### Proxy Voting

<!-- video: 12-elections-05-proxy-monitor.mp4 -->

> **Video:** [Proxy Voting and Watching the Vote](https://www.youtube.com/watch?v=RT4-r2dU2-A)

<!-- /video -->

<!-- video: 12e-proxy-vertical.mp4 -->

> **Short:** [Proxy Voting in Under a Minute](https://www.youtube.com/shorts/rqz45pq1UVI)

<!-- /video -->

When enabled in Election Settings, officers authorize a proxy for an absent
member (`POST /elections/{id}/proxy-authorizations`). The proxy votes through
the proxy ballot or `POST /elections/{id}/proxy-vote`. **Max Proxies Per
Person** (1–10) is enforced.

_(2026-12-13, #5151)_ The **New Proxy Authorization** form picks both members
by name from lists filled from the election's eligibility roster
(`GET /elections/{id}/eligibility-roster`), which needs `elections.manage`,
the same grant the authorization needs. Before, the secretary had to type
each member's user ID, which no screen shows. Each list leaves out the member
chosen in the other, and members who share a name show their email beside it.
The request still sends the ids.

_(2026-12-15, #5223)_ `revoke_proxy_authorization` checked "has this proxy
voted" with `scalar_one_or_none()`, but a proxy ballot records one vote per
item, so revoking after a proxy ballot of two or more votes failed with a 500
(`MultipleResultsFound`) instead of the intended refusal. It now takes the
first row, still with a locking read. _(#5310)_ A ballot whose voter address
the mail server refused while the proxy holder's copy was accepted is now
reported failed, not sent (see [Communications](Module-Communications)).

### Test Ballots

<!-- video: 12b-test-ballots-vertical.mp4 -->

> **Short:** [Test Ballots: Practice Without Polluting the Results](https://www.youtube.com/shorts/WBQJlUku6bQ)

<!-- /video -->

**Send Test Ballot** (Election Settings → Test Ballot, or
`POST /elections/{id}/send-test-ballot`) sends the sender a flagged token.
The mail carries a "[TEST]" subject and stamp; the lookup reports `is_test`;
votes are stored `is_test`, excluded from results, stats and rosters, and
never consume the sender's real vote. The receipt reads `counted: false`.
A test send does not set `email_sent`.

### Vote Receipts

<!-- video: 12d-vote-receipt-vertical.mp4 -->

> **Short:** [Your Vote Receipt: Proof Without Exposure](https://www.youtube.com/shorts/-H4fs4jA96c)

<!-- /video -->

Ballot submissions return receipt hashes. `POST /elections/{id}/verify-receipt`
with `{"receipt": …}` in the body verifies one publicly (rate-limited); the
`GET ?receipt=` form is deprecated. A voided vote's receipt returns
`verified: false, voided: true` with "This vote was voided by an officer".
_(2026-12-15, #5223)_ A vote on an Approve/Deny question with no office is
stored under the item's id; `_verify_receipt` now reports the question's title
as the position instead of that id.

### Vote Integrity Rules

- **Serialized validation.** `cast_vote` takes a `SELECT … FOR UPDATE` lock on
  the election before inspecting prior votes, so two simultaneous requests
  cannot both pass the per-voter limit check. Token votes re-read the
  election and token state after acquiring their row locks.
- **One vote-target resolver.** `cast_vote`, the proxy route and the token
  route share one resolver: a vote's stored position, the duplicate/limit
  filters and the dedup hash all use `position or candidate.position`, so
  omitting `position` cannot open a second vote, and an item id passed as
  `position` cannot skip the attendance rule. In-app votes on a ballot-item
  election carry the item id as their position.
- **One voter, one vote across channels.** In-app and token votes on a named
  election key on the same voter hash; `get_non_voters` and `total_voters` do
  too.
- **Method-aware dedup hash.** `vote_dedup_hash` carries a discriminator so
  approval and ranked-choice ballots can hold several rows per position while
  the unique constraint still blocks a true duplicate. Both submission routes
  compute the same fingerprint and recognise every label a contest can be
  recorded under. The hash is nulled when a vote is soft-deleted, so a voided
  voter can vote again; an `IntegrityError` on either route returns 400.
- **Name collisions.** When a plain position and a ballot item share a name,
  a vote must clear **both** rule sets (and every colliding name). The check
  is defined once and reused by every vote-submission route.
- _(2026-11-30, ELEC2-28)_ **The token routes read earlier votes with a
  locking read**, as `_get_user_votes(for_update=True)` does in the app. A
  plain read answered from the snapshot taken before the election lock, so a
  vote the same member had just committed in the app was missed.
- _(2026-11-30, ELEC2-26)_ **A motion is one answer on every route.** The
  in-app ballot already held an Approve/Deny item to one vote whatever the
  election's method. `cast_vote_with_token` now caps it at one vote too, and
  `submit_ballot_with_token` refuses a multi-select or ranking on one with
  "Choose one answer, Approve or Deny, for: <item>". Before, one link in an
  approval or multi-seat election could vote both Approve and Deny. Votes
  already stored were not changed.
- _(2026-11-30, ELEC2-27)_ **Writers of the election's JSON lists lock the
  row.** Check-in and attendee removal, the meeting-attendee import, proxy
  grant and revoke, and the three voter-override writers read the election
  `FOR UPDATE` with `populate_existing`, so two officers at once can no longer
  each write back their own copy and lose the other's change. A proxy revoke
  checks for a cast proxy vote with a locking read.
- **Mixed elections.** Position eligibility is checked before a member with
  zero eligible ballot items is skipped, and a plain-position vote does not
  mark a token fully used while a ballot-item vote is outstanding.
- _(2026-12-15, #5223)_ **The integrity check compares the chain's end.**
  `verify_vote_integrity` walks the chain from GENESIS and now compares where
  the walk ends with the election's recorded `last_chain_hash`; ending
  anywhere else is CHAIN_BROKEN, so deleting the last vote or votes is caught
  (only a gap in the middle was before). Elections whose votes predate the
  chain have no recorded tail and are walked as before. Removing a draft
  candidate (`delete_candidate`) or a nominee's decline goes through
  `remove_candidate_test_votes`, which deletes that candidate's test votes
  under the election lock and reseals the chain only if it was intact against
  its recorded end beforehand.
- _(2026-12-15, #5223)_ **A voter override covers every item in the app.**
  `check_voter_eligibility` skipped neither an item's voter types and
  attendance nor a position's voter types for an overridden member, while the
  roster, preview, emailed ballot and token all let them vote; both checks now
  skip an override.
- **Voiding a vote.** `DELETE /elections/{id}/votes/{vote_id}` is scoped to
  the path's election and requires a `reason` of 3–500 characters.
- _(2026-12-05, ELEC2-33)_ **The link vote reads the item's own method.**
  `cast_vote_with_token` checked `vote_rank` against the election's method,
  so a ranked item in a simple-majority election refused every rank and a
  simple item in a ranked election demanded one. Both vote routes now share
  `_vote_method_for_item`, and the token's "fully used" check counts an
  item's ranked or approval override, so a ranked item's first rank no
  longer closes the link.
- _(2026-12-05, ELEC2-36–38)_ **Frontend.** A refused in-app ballot re-reads
  the member's ballot in place (selections kept), so a retry sends only what
  is still open; the results beside the ballot re-read after a vote
  (`refreshKey`); an item with no title reads "Untitled item" everywhere it
  is named (`utils/ballotItemLabel.ts`: `ballotItemTitle`, `contestName`),
  including the minutes' **Election results** table.

### Voting Edge Cases

| Scenario                                                        | Behavior                                                                                                    |
| --------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Token vote on an item the voter isn't eligible for              | Rejected with the item title in the error; abstaining on it is allowed                                      |
| Token holder votes for a position their standing can't vote for | Rejected ("You are not eligible to vote for …"); omitting `position` falls back to the candidate's position |
| Test ballot vote followed by the sender's real vote             | Both succeed; only the real vote counts                                                                     |
| Approval voter approves two candidates for one position         | Both votes recorded; duplicate candidate rejected                                                           |
| Ranked-choice voter submits ranks 1–3                           | All recorded atomically; duplicate rank or candidate rejected                                               |
| Ranked-choice election by email ballot                          | Voter assigns unique ranks per candidate; submission order defines rank 1..n                                |
| `?token=` ballot link                                           | Accepted; the page scrubs the URL                                                                           |

---

## Nominations

<!-- video: 12-elections-09-nominations.mp4 -->
<!-- /video -->

<!-- video: 12m-accept-nomination-vertical.mp4 -->

> **Short:** [Nominated? You Have to Accept](https://www.youtube.com/shorts/gEQcoUI4ClM)

<!-- /video -->

_(2026-11-14)_ The detail page's **Candidates** section link carries a count of
nominees for a manager, using the same `nomineesOf` filter as the list (a
ballot item's Approve/Deny rows are options, not nominees). The minutes module
labels `total_votes` **Votes cast**, not "Ballots cast", matching the
certified results PDF. The nomination and proxy emails are editable templates
(see [Communications](Module-Communications)).

When the **nominations** feature is enabled, an officer opens a nomination
phase (`POST /elections/{id}/open-nominations`). Any member can nominate a
member or themselves; the nominee accepts or declines (a declined entry is
removed). A member may have at most 10 pending third-party nominations per
election. Closing nominations (manually or automatically at
`nomination_deadline`) returns the election to draft for the secretary to
finalize the ballot. No screen sets `nomination_deadline`; it is reachable
only through the API, so in the app nominations stay open until an officer
closes them.

_(2026-12-15, #5223)_ The nominee's own **accepted** nomination keeps
**Decline** while nominations are open (`NominationsPanel`), as the email sent
after "Accept on their behalf" promises; a self-nomination, accepted on
creation, had no way back either. A decline is refused when the candidate
holds recorded votes, voided ones included: "This nomination has recorded
votes and can no longer be declined. Ask an election officer." (the cascade
would have erased them).

The member-facing candidate list (`GET /elections/{id}/candidates`) returns
pending (unaccepted) nominations only while the election is in its
nominations phase, so nominees can see and respond. In every other phase,
members see accepted candidates only; callers holding `elections.manage`
always see the full list.

_(2026-12-10, app review B5 pass 9)_ `create_nomination`,
`respond_to_nomination`, election update and delete, and candidate create,
update and delete now read the election with a locking read by primary key,
the lock Open, Close and Close Nominations take, so a nomination or decline
cannot land after Close Nominations has frozen the slate (ELEC2-44). A failed
nominations load shows "We couldn't load the nominations." with **Try again**
instead of "No nominations yet."; a failed member-directory load shows its own
alert beside the nominee picker, which then offers only **Myself**, and leaves
the rest of the panel usable (ELEC2-46). The election page's busy dialogs
(send ballots, remind non-voters, delete, clone, rollback, merge write-ins,
pre-meeting package) no longer close on Escape mid-request (ELEC2-45).

---

## Paper Ballots and Attestation

<!-- video: 12-elections-10-paper.mp4 -->
<!-- /video -->

<!-- video: 12l-paper-attest-vertical.mp4 -->

> **Short:** [Why Isn't My Paper Batch Counting? Attestation](https://www.youtube.com/shorts/HHgTA1nsQfk)

<!-- /video -->

With **paper ballots** enabled, officers record in-room paper tallies
(`POST /elections/{id}/manual-ballots`): up to 50 candidate lines of 1–500
ballots each, with an optional physical `ballots_cast` count (1–2,000) that
makes quorum math exact. Entries are plausibility-guarded.

_(2026-12-16, #5391/#5397; ELEC2-19)_ `ballots_cast` is **required** for a
batch touching any contest whose bar is a share of ballots
(`_contest_grades_share_of_ballots`): `majority`, `two_thirds`,
`supermajority` or a percentage `threshold`, in an approval (multi-select) or
multi-seat contest. Refused with "(position) is decided by a share of ballots
cast: enter the number of physical ballots in this stack". The tally reads
the same helper: such a contest with a counted paper vote from a batch with
no `ballots_cast` sets `awaiting_ballot_count` on its `PositionResults` and
seats nobody; the results screen, close report and certified PDF print
`AWAITING_BALLOT_COUNT_LINE` ("No winner yet — …"), and no motion verdict.
Only a batch confirmed before the check can cause it. With `ballots_cast`
given, each Approve/Deny item's answers in the batch must not exceed it:
"(item) has N answers in this batch, which cannot come from M physical
ballots. Double-check the tally." (checked per item, since one sheet can
answer several).

With attestations required (default **2**, configurable 0–3; e.g. the
secretary records, the President and Chief or their designees validate), a
recorded batch starts **pending**: its votes are signed and chained
immediately but excluded from results and stats. Officers with
`elections.manage` attest via the batch panel on the election page; the
recorder can never attest their own batch and each officer counts once. When
the snapshotted requirement is met the batch flips to **confirmed** and its
ballots count. A disputed batch is voided with a reason.

- Attestation is only possible while voting is open. A batch still pending at
  close stays out of the certified results, and the close writes a warning
  `election_manual_ballots_unattested_at_close` audit event.
- The exclusion reaches **every** tally the close path runs: the
  runoff-advancement count and the membership-package Approve/Deny sync each
  carry a SQL predicate (`_is_attested_vote`) that skips votes in a pending
  batch. Electronic votes (no `manual_batch_id`) are unaffected.
- Attestation locks the election as well as the batch, so it cannot race a
  concurrent close. Attestation, voiding and election deletion lock the batch
  and the election in one consistent order, and concurrent voids cannot
  overwrite each other's reason and timestamp.
- Voided batches carry `voided_by`, `voided_at`, `void_reason` and
  `over_count_override`, shown on the batch card.
- _(2026-12-15, #5223)_ **Votes, not ballots.** A batch's `total_ballots`
  sums every race's tally, one row per race a sheet marked, so the dialog
  reads "Total: N votes" / **Record N Votes**, the batch card "4 ballots · 11
  votes" (the ballots part from `ballots_cast`, omitted when unset), the
  record and void endpoints "Recorded/Voided N paper votes", and the
  certified PDF's batch table has **Ballots** (`ballots_cast`, or a dash) and
  **Votes** columns. A void reason ending in a full stop no longer prints
  "..".
- _(2026-11-30, ELEC2-25)_ The **Record Paper Ballots** dialog accepts whole
  numbers only (digits; "2.5" was read as 2) for every count, the identical-
  ballots copy count and **Physical ballots in this stack** (at least 1, or
  blank). A bad entry is named and holds the record button. Escape does not
  close the dialog while a batch is recording.
- A retried request records the batch once _(2026-12-22, ELEC2-31)_. The form
  sends a `client_batch_key`, new each time it is opened and repeated on every
  retry; the server answers a repeat with the batch already stored, even after
  the polls close. The same key with different counts, or for a batch voided
  since, is refused.
- Merge, void and batch-void remain allowed after close. _(2026-11-24,
  ELEC2-15)_ The panel now offers **Void Batch** after close too (it hid the
  button once voting ended); **Attest Count** stays open-only.
- _(2026-11-24, ELEC2-13)_ The membership-package sync at close reads the
  Approve row's `is_winner` from `get_election_results` instead of
  re-counting Approve against Deny, so it follows the item's victory
  condition, quorum and write-in merges. A post-close void re-runs it and the
  runoff check _(#5568, ELEC2-20)_; a post-close merge does not.
- **Results are recomputed on every read**, not snapshotted at close. The
  2026-11-24 tally fixes therefore change what an affected past election
  displays, without a revision stamp (owner-approved).

---

## Closing, Results and Reporting

<!-- video: 12-elections-06-results.mp4 -->

> **Video:** [Closing, Results and Quorum](https://www.youtube.com/watch?v=_mSMqeXZKQU)

<!-- /video -->

### Closing

<!-- video: 12c-closed-early-vertical.mp4 -->

> **Short:** [Closed Early? Your Results Are Already Out](https://www.youtube.com/shorts/oYvrmJJ0DVU)

<!-- /video -->

Closing (manual or automatic) finalizes results, evaluates runoff conditions,
stamps `closed_at` / `closed_by`, and, on anonymous elections, erases
per-vote IP address and user agent and destroys the anonymity salt. Runoffs
are evaluated on every close, including an early close.

### Runoffs

<!-- video: 12-elections-07-runoffs.mp4 -->
<!-- /video -->

<!-- video: 12f-runoffs-vertical.mp4 -->

> **Short:** [Nobody Won: Automatic Runoffs](https://www.youtube.com/shorts/nR9Mrga5W04)

<!-- /video -->

A runoff is created for a tie or a missing majority only _(#5568, ELEC2-20)_:
never after a failed quorum or for unfilled seats.

Auto-created runoffs inherit the parent's rules (quorum, position
eligibility, the meeting/event link, attendees, voter overrides, tie policy,
seats and the parent's candidate-selection items), and generate their own
anonymity salt. The description names the tie. The
`runoff_election_created` audit event is written on the parent with a mirror
on the child. The `RunoffChain` component shows a multi-stage election as a
horizontal timeline, built by walking `parent_election_id`, with the current
election marked `aria-current="page"`.

_(2026-12-15, #5223)_ The field is chosen by `_runoff_field`. A race can end
with no winner and no tie flag (3-3 under a majority, 4-2 short of two
thirds); **Eliminate Lowest** now drops the last candidate only while more
candidates than seats would remain, and otherwise keeps the top-two field
(`max(2, seats + 1)`). It used to drop one of two and draft a runoff with a
single candidate.

_(2026-12-16, #5401)_ The field is the tally's: accepted candidates plus any
candidate the results credit with votes or mark tied (`vote_count > 0 or
is_tied`), less any variant whose merge is in effect. A pending nomination
that write-ins were merged into used to be left off the runoff its own tie
created; a write-in whose merge target is gone counts as itself, as
`get_election_results` does; and a ranked count's zero-vote candidate tied
for last under the `runoff` last-place rule stays in.

### Results

`GET /elections/{id}/results` is visibility-gated. Results include per-item
outcomes with a `label`; `overall_results` holds only candidates in no
contest, and the runoff check reads each race separately. Ties are flagged
(`is_tie`), and `quorum_met` is `None` with "No quorum requirement" when
`quorum_type == 'none'`.

Turnout and quorum denominators count only voting-eligible members:
membership tiers marked not voting-eligible are excluded, and
secretary-override members are counted back in.

The **Results & Publishing** panel (`PublishResultsPanel`) shows vote count
and turnout. Closing the election is what releases its results; there is no
separate publish switch. After the close the panel offers **Results Report**
with **Send Me a Copy**.

### Reports

<!-- video: 12q-certified-results-vertical.mp4 -->

> **Short:** [The Certified Results Package](https://www.youtube.com/shorts/3t-lLKo92uI)

<!-- /video -->

- **Results report email** (`POST /elections/{id}/send-report`) is refused
  with 400 until the election closes. **Send Me a Copy** emails it to the officer
  who pressed it. The automatic copy at close goes, one message each, to the
  election's creator and every leadership member who is a current member
  (active or probationary) and receives election-administration email; a
  creator who has left gets nothing. When nobody qualifies, the close logs an
  error and audits `election_report_not_sent`. It prints the close time and actor
  ("… by Sam Ortiz", or "Automatic close"), per-item outcomes, tie wording
  ("Tie — co-winners per the election's tie policy" / "Tie — no winner
  declared; runoff round created") and recipient facts drawn from
  `email_recipients` and `email_skipped_details`. _(2026-12-05, ELEC2-34)_ An
  Approve/Deny item's leading row reads "Winner" (not "Elected"), and the
  item gets a "Motion passed" / "Motion failed" line from
  `_motion_verdict`: passed exactly when the Approve row won, the rule
  `_sync_package_statuses` applies; no line for a tie with no winner.
- **Certified results package** (`GET /elections/{id}/certified-results`,
  closed elections only) is a formal PDF with tallies, turnout/quorum, the
  attestation trail, integrity verification and officer signature lines. Its
  pages, and the pre-meeting package's, are numbered "Page N of M"
  _(2026-11-21, #4451)_; the printable ballot already was. _(2026-11-23,
  #4588)_ Both also print the department's identity line (mailing address,
  phone, FDID) and a per-download report number (`RPT-YYYYMMDD-XXXX`) on page
  1 and in each later page's header, recorded in the export's audit row. The
  printable ballot carries none by owner decision: a per-download serial on a
  voting paper, tied to an audit row, is not wanted.
  _(2026-12-18, #5463)_ A section of either PDF that runs onto another page
  prints its heading there marked "(continued)", such as "Voter Eligibility
  (continued)" or "Ballot Preview (continued)" (`section()` /
  `under_heading()` in `app/utils/election_pdf_style.py`, as the evaluation
  record already did). In the pre-meeting package a long voter list now
  starts under its subheading on the page where it stands, rather than
  jumping whole to the next page and leaving that page nearly empty; a long
  agenda, description or candidate statement may break across pages instead
  of failing the PDF.

### Live Turnout Dashboard

A meeting-night panel (`LiveTurnoutPanel`, fullscreen-capable, on the
Overview) shows ballots received versus eligible and quorum progress,
auto-refreshes, and never shows candidate tallies before close. Quorum
**met** mirrors `get_election_results` _(2026-11-24, ELEC2-17)_: raw voter
count for a count quorum, the unrounded ratio for a percentage, never the
two-decimal turnout. On a phone,
a manager's Overview is the meeting-night dashboard described under
[Navigation](#navigation-2026-11-15).

### Closing Edge Cases

| Scenario                                            | Behavior                                                                                                   |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Election closed before its end date with no winner  | Runoff still created (when runoffs enabled)                                                                |
| Runoff opened at the meeting (default start is +1h) | Opening clamps a future start to "now"; draft dates are also editable via **Edit Dates**                   |
| Opening an election whose end date already passed   | Refused; update the dates first                                                                            |
| Reopen closed anonymous election with votes         | Refused; create a new election instead                                                                     |
| Runoff chain for standalone election                | Shows single-node chain                                                                                    |
| Closed election opened                              | Opens the Overview (since 2026-11-15); managers select **Results**, members' Overview includes the results |

---

## Opening and Dates

Opening an election (`POST /elections/{id}/open`) clamps a future start date
to the open time (audited as `start_adjusted_to_open_time`), so a same-meeting
runoff works in one click. An election whose end date has passed cannot be
opened, and an election with only ballot items and no candidates can be
opened. Errors name the problem (e.g. "Election has no candidates").

Drafts have an **Edit Dates** modal with **Start Now** and 15 Min / 30 Min /
1 Hour / 1 Day quick durations; open elections have **Extend Election Time**
(which also shortens). Moving an open election's end moves the expiry of every
unused ballot link with it, up to 30 days from the day the link was issued
(`move_token_expiry`, 2026-12-23). Quick durations and **End of Day** are computed in the
organization's time zone.

An election with no ballot items and no positions cannot be opened
_(2026-12-23)_: "This election has no ballot items or positions, so there is
nothing to vote on. Add the races in the Ballot Builder before opening voting."

---

## Lifecycle Automation

<!-- video: 12-elections-11-automation.mp4 -->
<!-- /video -->

<!-- video: 12n-runs-itself-vertical.mp4 -->

> **Short:** [The Election That Runs Itself](https://www.youtube.com/shorts/7bwOwINfwbk)

<!-- /video -->

The `election_lifecycle` scheduled task (every 15 minutes) automates status
transitions and reminders:

- **Auto-close**: OPEN elections past `end_date` are closed automatically.
  Votes are already rejected after `end_date`; closing is what finalizes
  results, evaluates runoffs, and runs the anonymous-election IP purge and
  salt destruction. Not optional.
- **Auto-open**: DRAFT elections are opened at `start_date` only when the
  creator enabled **Open Automatically at Start Time** (`auto_open`). The real
  open path runs, so an invalid draft (e.g. no candidates) is skipped and
  retried, never force-opened. The ballots are then emailed as the election's
  creator, with links on `FRONTEND_URL`; a send that fails or reaches nobody
  leaves the election open and emails every `elections.manage` holder to send
  them (`ballots_auto_sent` / `ballots_auto_send_failed` audit events).
- **Nomination auto-close**: an election in the nomination phase with a
  `nomination_deadline` returns to draft automatically once the deadline
  passes (audited as `nominations_auto_closed`).
- **Automatic reminder**: when `reminder_hours_before_close` is set, the task
  sends exactly one reminder to members who haven't voted once the window
  opens. Any reminder (manual or automatic) stamps `reminder_sent_at`, which
  suppresses the automatic one.

Audit events: `election_auto_opened`, `election_auto_closed`,
`election_reminder_sent`.

### Reminders

**Remind non-voters** emails only
eligible members who haven't voted, with a minimum of 60 minutes between
reminder sends. The mail is titled "Reminder: vote in …" and each reminded
member gets a fresh voting link; the previous link is stamped `superseded_at`.
The vote dedup hash guarantees at most one vote per member regardless of how
many links they hold.

Like ballot sends, a reminder runs in the background
(`POST /elections/{id}/reminder-send-jobs`; the synchronous
`remind-non-voters` route was removed on 2026-11-05), so many non-voters no longer hit
the browser's 30-second timeout, and leaving the page does not stop it. A
reminder cannot start while a ballot send or another reminder for the same
election is still running.

---

## Pre-Meeting Package

<!-- video: 12k-pre-meeting-package-vertical.mp4 -->

> **Short:** [The Pre-Meeting Package](https://www.youtube.com/shorts/c97b1SxFc0s)

<!-- /video -->

Secretaries generate and distribute a **pre-meeting package** for annual and
special meetings: a print-ready PDF containing the linked meeting's details
and agenda, the election configuration (voting method, victory condition,
quorum, proxy availability, runoffs), a full ballot preview with candidates
and statements, the voter-eligibility roster and a per-item eligibility block
(from the roster's `item_eligibility`).

- **Two privacy variants** (`variant=member|full`): the _member_ variant lists
  eligible voters and counts only; the _full_ variant (leadership) adds
  per-member ineligibility reasons and granted overrides. Membership-tier and
  attendance details are never broadcast to the general membership
- **Editable recipients**: the send modal prefills from leadership or the
  eligible-voter roster, and the secretary edits the list freely. They can
  remove anyone, add outside addresses (e.g. board counsel). Each recipient gets
  their own email, so nobody sees another's address, and the confirmation
  names any address the package could not be sent to. The send runs in the
  background, so a long list does not time out
- **Download-only flow**: the PDF can be downloaded directly (no email) and
  attached to the secretary's own communication or filed with the minutes
- **Email backends**: the PDF attaches on SMTP and on the Cloudflare email
  backend (base64 API attachments within the 5 MiB message cap)
- Available for draft and open elections from the **Communication** section
  of the election detail page; sends and downloads are audit-logged
  (`pre_meeting_package_sent` / `pre_meeting_package_downloaded`)

---

## Meeting Attendance Page _(2026-11-13)_

<!-- video: 8ef-meeting-attendance-page-vertical.mp4 -->

> **Short:** [Who Came to Meetings, Before the Vote](https://www.youtube.com/shorts/KT7wJPXqLXw)

<!-- /video -->

`/elections/attendance` (`elections.manage`), reached from the Elections
pages row and from **Meeting attendance** on an election's voter rules
(`?election=<id>`). It shows each member's meetings over a chosen period and
whether they may vote in the chosen election.

- `GET /elections/{id}/attendance` takes `start`, `end` and repeated
  `meeting_type`. It defaults to the last 12 months and refuses a backwards
  period, one longer than 5 years, or an unknown meeting type.
- **May vote** comes from the election's eligibility roster, the answer the
  ballot send acts on; counts come from `tally_attendance`, the
  classification the ballot check uses.
- Meetings linked to a [restricted event](Module-Events#restricted-events) are
  left out of both, for every reader _(2026-12-23)_.
- `GET /elections/{id}/attendance/{user_id}/meetings` lists one member's
  meetings, newest first, with how each counted and where the record came
  from.
- `meeting_attendees` gains `checked_in_at`, `recorded_by` (`SET NULL`) and
  `recorded_via` (`manual`, `event_check_in`, `event_rsvp`, `waiver`,
  `waiver_request`, and later `historical_import`), migration
  `7d4374ffee39`. Existing rows keep NULL.
- The **Voting** column on **Minutes → Attendance** moved onto the same gate
  (`voting_reason_under_rules`), so it agrees with the ballots again.

## Past Meetings Page _(2026-12-28)_

`/elections/past-meetings` (`meetings.manage`), reached from **Past meetings**
on Meeting Attendance and from the reminder on the Elections list, Meeting
Attendance and every draft, nominating or open election. Step by step, with
why it must be done **before the next election**:
[Confirming past meetings](../docs/training/14-elections.md#confirming-past-meetings-before-an-election-2026-12-28).

- **`meetings.attendance_review`** (migration `b6d41f0e7c25`): NULL for a
  meeting recorded as it was held, else `pending`, `confirmed` or `dismissed`.
  `attendance_counts()` in `models/meeting.py` keeps NULL and `confirmed`; the
  voter rules, tier attendance, the attendance dashboard, this module's
  attendance page and evaluation data all apply it.
- The migration marks every meeting already imported `pending`, approved or
  not.
- **API** (`/api/v1/past-meetings`, all `meetings.manage` except as noted):
  `GET` lists one `state` with counts; `GET /pending-count`
  (`elections.manage` or `meetings.manage`); `POST` adds one; `GET /{id}` is the
  roll; `POST /{id}/match-names` reads pasted names and writes nothing;
  `POST /{id}/confirm` writes the whole roll and locks it; `/reopen` needs a
  reason; `/dismiss` and `/restore`.
- **Name matching** (`app/utils/minutes_names.py`) ticks a member only when every
  word of the name fits one current member; anything less certain is returned as candidates.
- **Locking.** Confirmed attendance refuses edits, and a meeting ever confirmed
  cannot be deleted. Approving the meeting or adopting its minutes does not
  confirm it, because minutes carry their own roll; reopening an approved
  meeting puts a confirmed one back to `pending`.
- **Election check-in.** `POST /elections/{id}/import-meeting-attendees` refuses
  a linked meeting that is `pending` or `dismissed`.
- **Self-excusal** follows the meeting waiver rule: only the office that
  approves excusals may excuse itself.
- **Audit:** `past_meeting_added`, `past_meeting_attendance_confirmed` (with
  the confirmer's own attendance), `past_meeting_attendance_reopened` (with the
  reason), `past_meeting_dismissed`, `past_meeting_restored`. Reading another
  member's excusal reason logs `meeting_attendance_waivers_read`.

## Meeting and Event Links

An election links to either a meeting record (`meeting_id`) or an event of
any type (`event_id`) from the **Linked Meeting** field on the detail page
(**Link Meeting or Event**). Clearing the link sends explicit `null`s, and a
no-op change shows no toast. The detail page also lists upcoming events for
quick linking: the next 100, as the create dialog does _(2026-11-19, #4424;
it asked for 10, which were often all trainings)_.

The **Create New Election** dialog loads meeting records (`GET /meetings`,
gated by the Minutes module and `meetings.view` / `minutes.view`) and upcoming
events (`GET /events`) independently (`Promise.allSettled`), so a refused
meetings request no longer empties the events half of the **Linked Meeting**
picker _(2026-11-17, #4337)_.

**Import Attendees from Meeting / Event**
(`POST /elections/{id}/import-meeting-attendees`) copies members marked
present at the linked meeting, or members who checked in to the linked event
(or RSVP'd "going" if nobody has checked in yet), into the election's
attendance list. Members already present are skipped. Check-ins otherwise go
through the audited attendee endpoints; attendees cannot be set in the create
payload.

Event detail pages and meeting minutes detail pages show **Linked Elections**
with status badges and links.

---

## Election Settings

<!-- video: 12-elections-01-setup.mp4 -->
<!-- /video -->

`/elections/settings` (`elections.manage`) has six sections:

| Section               | Contents                                                       |
| --------------------- | -------------------------------------------------------------- |
| **Proxy Voting**      | Enable/disable proxy voting; **Max Proxies Per Person** (1–10) |
| **Voter Eligibility** | Default voter rules for new elections (below)                  |
| **Features**          | Per-department feature toggles (below)                         |
| **Defaults**          | Where a new election's form starts (below)                     |
| **Test Ballot**       | **Send Test Ballot** to preview the voting experience          |
| **Security**          | The integrity guarantees in force                              |

### Voter Eligibility Defaults

<!-- video: 8gh-default-voter-rules-vertical.mp4 -->

> **Short:** [The Department's Default Voter Rules](https://www.youtube.com/shorts/HX-9s6TglDU)

<!-- /video -->

Stored in `org.settings.election_eligibility` (`EligibilityDefaults`). Each
part has a reader, and none of them changes an existing election:

- **Rules by member type** are copied onto each new election. See
  [Voter Rules by Member Type](#voter-rules-by-member-type-version-2-2026-11-13).
  Stored version 1 rules are converted when read.
- **New ballot items**: the check-in requirement and **Who can vote** that new
  and custom items start with in the ballot builder. Built-in templates keep
  their own per-template voter types.
- **Who votes for each position**: position name → voter types. A new
  election's `position_eligibility` is seeded for the positions it names,
  matched without regard to case, and a custom ballot item takes the mapped
  voter types when its position is chosen.
- **Membership tier rules** are shown read-only (`tier_voting_rules`) only
  beside version 1 rules, which since 2026-11-13 means never for the
  department's own defaults.

#### Regular Business Meetings and the Annual Meeting

Every election records its kind of vote in `elections.meeting_kind`:
`regular` (a business meeting), `annual`, and since 2026-11-13 `bylaws` and
`special`. The section keeps a set of the defaults above for each kind, and
an election copies the set for its kind. `bylaws_eligibility` and
`special_eligibility` work as the annual set below does, with **Use different
rules for bylaws amendments** and **Use different rules at special meetings**:

- **Regular business meetings** use `org.settings.election_eligibility`.
- **The annual meeting** uses `org.settings.election_eligibility_annual` when
  **Use different rules at the annual meeting** is on. It starts as a copy of
  the regular set, so only what differs needs changing. When the toggle is
  off, the setting is `null` and the annual meeting uses the regular set.
- **On the create form**, **Kind of vote** (it read **Held at** until
  2026-11-13) sets the kind. Linking a meeting record whose type is annual or
  special selects that kind. Calendar events carry no
  annual type. A request that omits the kind gets `annual` or `special` from a
  linked meeting of that type, and `regular` otherwise.
- **Changing an election's kind** in its Eligibility section replaces its rules and
  `position_eligibility` with that kind's defaults, after a confirmation. This
  is allowed until voting opens. Rules sent in the same request win.
- **Runoffs and clones** keep the kind.

On version 1 elections the membership tier rules apply at every kind of
meeting.

### Defaults

<!-- video: 12g-quorum-vertical.mp4 -->

> **Short:** [Quorum: Making Elections Count](https://www.youtube.com/shorts/gN7hcO6h7gM)

<!-- /video -->

The **Create Election** form starts from the department's defaults (since
2026-10-29, ELEC2-9): the winner rule and its percentage, anonymous voting,
write-ins, and the quorum. An officer can change any of them on one election,
and elections already created are unaffected. With nothing saved, the form
starts where it always did: most votes wins, anonymous, no write-ins, no
quorum. The form has no quorum control of its own, so a default quorum shows
there as a read-only line. Only the form reads these: an election created
directly through the API takes the schema's own defaults. Runoffs and results
visibility have no default and are set on each election.

### Feature Toggles

**Features** lets each department turn optional workflows on or off (all ON
by default; stored in `org.settings.election_features`; enforced in the
service layer, hidden in the UI):

- `nominations_enabled`: nomination phase and member nominations
- `paper_ballots_enabled`: officer paper-tally entry
- `reminders_enabled`: manual and automatic non-voter reminders
- `auto_open_enabled`: scheduled opening of flagged drafts
- `paper_ballot_attestations_required`: officers (besides the recorder) who
  must confirm each paper batch before it counts (0–3, default **2**)

Not toggleable by design: automatic closing at `end_date` and the
nomination-deadline auto-close. Closing finalizes results and runs the
anonymous-election IP/salt purge (a privacy guarantee, not a convenience),
and an in-flight nomination phase must always be closeable.

---

## Anonymity, Audit and Forensics

<!-- video: 12-elections-08-auditing.mp4 -->
<!-- /video -->

<!-- video: 12i-disputed-vertical.mp4 -->

> **Short:** [Investigating a Disputed Election](https://www.youtube.com/shorts/hBZpvj1rdf8)

<!-- /video -->

- **Anonymous elections** store a per-election salted voter hash instead of a
  voter id. `vote_cast` audit rows carry no `user_id`, voter-action audit
  events record no IP address, and the forensics report's
  `deleted_votes.records[].candidate_id` is `null`.
- **IP purge at close**: anonymous elections erase per-vote IP and user agent
  when closed. The forensics report (`GET /elections/{id}/forensics`) returns
  a thresholded suspicious-IP set (`suspicious_ips`, `unique_ip_count`,
  `ip_metadata_purged`) rather than a per-IP vote map, and reports tokens as
  issued / used / superseded / expired / live.
- **Integrity chain**: votes are signed and hash-chained;
  `GET /elections/{id}/integrity` verifies signatures.

**What anonymity protects.** Ordinary anonymous ballots hide voter identity
from other members and from the normal results and forensics interfaces.
Close removes the salt, IP addresses and user agents from the live database,
not from copies already taken. Anyone with access to the open election's raw
data or a pre-close backup, replica, transaction log or snapshot may still
have the salt and network metadata needed to re-identify ballots. Restrict
access to those copies and expire them under the deployment's retention policy.

New ordinary anonymous electronic votes store a UTC hour bucket (represented
by the start of that hour), not the instant the vote arrived. Forensics
converts the bucket to local time, so in a time zone offset from UTC by a
fractional hour a ballot can count toward the preceding local hour, not a
later one. New anonymous link-open and link-use timestamps are bucketed too. Ballot
submission access lines are omitted by the bundled proxies and the backend;
errors are still logged. Successful anonymous vote audits no longer name
individual vote IDs, but audit events still record activity and when it
happened. An officer can void an anonymous vote using a receipt the voter
voluntarily provides, but only while the election is open and results are
hidden. Otherwise the change in the tally could reveal the voter's choice.
Existing signed votes and audit rows are not rewritten.

This reduces timing linkability; it does not promise anonymity against an
operator who can combine raw stores with attendance records, outside access
logs, or live observation. In a sparse election even one hour can identify a
submission, and the integrity chain can reveal vote order within the hour.
The protection does not apply to named votes, paper entry or identified proxy
voting. Configure any additional CDN, proxy or load balancer to omit ballot
submission access logs as well, and limit access to raw votes and audit logs.

- **Audit logging**: every state change (create, open, close, extend,
  rollback, delete, nominations, paper batches, overrides, proxies) is
  audit-logged with actor and metadata. The Audit Log page resolves
  `username` server-side and shows "system" only when `user_id` is null.
- **Deleting an election** (`DELETE /elections/{id}`) cascades its voting
  tokens. Draft elections delete freely; open or closed elections require a
  reason (10–500 characters), and leadership is emailed and an
  `election_deleted_critical` audit event written only after the delete
  commits.
- **Public token routes** are rate-limited per IP: ballot reads and receipt
  checks 10 per minute, vote submissions 5 per minute.
- All election responses use `UTCResponseBase` for UTC datetime
  serialization, and `/elections` responses are excluded from the frontend
  API cache.

---

## Email Templates

Election mail is rendered from editable email templates, including
`ballot_notification`, `election_rollback` and `election_report`. The ballot
mail says the link "opens your ballot", omits the meeting line when there is
no meeting, and prints the time zone. An edited template keeps its own text.

---

## Known Limitations

- **A merge chain stored before ELEC2-42 still loses votes** (ELEC2-50). The
  owner closed it on 2026-12-16 with no change, since no stored chain exists.
  It is in `docs/KNOWN_LIMITATIONS.md` under "Elections — Decisions From App
  Review B5 Pass 9 (2026-12-10)".
- Owner decisions still open are tabled in `docs/KNOWN_LIMITATIONS.md` under
  "Elections — Owner Decisions From the W50 Drive".

---

## Cross-Module Connections

- **Prospective Members**: Election packages are generated from pipeline
  stages. They bundle interview and coordinator material (applicant PII), so
  they require `prospective_members.view`, `prospective_members.manage` or
  `elections.manage`, not `elections.view`. Membership-approval votes sync
  each package to `elected` / `not_elected` at close. _(2026-12-16, #5368)_
  `assign_package_to_election` gives the item the vote stage's
  `victory_condition` (and a supermajority's percentage, 67 when none was
  typed) unless the package carries a `recommended_ballot_item` rule; a stage
  with no rule, or `threshold`, leaves the election's. The stage's voting
  method is not copied. A stored fractional percentage is refused at
  assignment. Electing or
  transferring a prospect can auto-generate a department email address, with
  a numeric suffix on collision (e.g. `john.smith2@dept.org`).
- **Meetings and Minutes**: Elections link to meeting records, import their
  attendance, and appear on minutes detail pages. Tier attendance rules share
  `attendance_window()` with the meetings attendance dashboard.
- **Events**: Elections link to events of any type and import their
  check-ins; event detail pages list linked elections.
- **Membership tiers**: `membership_tiers` in organization settings supply
  voting eligibility and attendance requirements.

---

## Related Documentation

- [Calculations Reference](https://github.com/thegspiro/the-logbook/blob/main/docs/CALCULATIONS.md#elections): turnout, candidate percentages, victory conditions, ties, ranked choice and runoffs, with their formulas and exceptions
- [Prospective Members](https://github.com/thegspiro/the-logbook/blob/main/docs/PROSPECTIVE_MEMBERS_MODULE.md)
- [Role System](Role-System)
- `docs/module-audit/elections.md`: module security audit
- `docs/security-review/ELEC-06-elections-ballots.md`: ballot eligibility
  and duplicate-vote review
- `docs/workflow-review/W50-elections.md`: end-to-end browser review
- `docs/KNOWN_LIMITATIONS.md`: open elections items
