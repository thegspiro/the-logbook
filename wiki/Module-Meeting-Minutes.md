# Meeting Minutes Module

> The full engineering reference is [docs/MEETING_MINUTES_MODULE.md](https://github.com/thegspiro/the-logbook/blob/main/docs/MEETING_MINUTES_MODULE.md).

The official record of the department's meetings: the roll and quorum, the
order of business, motions and votes, action items, closed sessions and
election results — circulated to members for review, adopted, signed, and
published to the document library and, if the department chooses, to a public
page.

**On by default.** It is one of the standard modules.

## Enabling it

**Organization Settings → Modules → Standard Modules → Meeting Minutes** (needs
`settings.manage`). Turning it off hides the pages, closes the meetings and
minutes API and takes the public minutes page down; no data is deleted.

The pages are under **Governance** in the navigation: **Minutes** (`/minutes`)
and **Action Items** (`/action-items`). Both follow the Meeting Minutes switch:
with it off, `/action-items` shows **Meeting Minutes is not enabled** and
Quick Add no longer offers **Add an action item**.

## Meetings and minutes are two records

- A **meeting** is the event itself: date, time, type, attendees, agenda.
  **Record Minutes** on the Minutes page creates one. An event page's **Create
  Meeting** action does the same from a business meeting event, taking the
  attendees from its check-ins.
- **Minutes** are the written record of a meeting. The book icon on a meeting's
  card creates minutes from it — date, time, type, location and attendees carried
  over — or, if it already has some, opens them. Each meeting's minutes are
  listed beneath its card with their state.

Eight meeting types: business, special, committee, board, trustee, executive,
annual and other. **Executive** minutes are never shown to members without
`minutes.manage`, never announced, and published only if the department allows
it (see [Publishing](#publishing)).

## Permissions

| Permission        | Grants                                                                                                                                 |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `minutes.view`    | Read circulated and adopted minutes (not executive sessions), their files and PDF; suggest changes; sign where a signature slot allows |
| `minutes.manage`  | Everything else: write, circulate, adopt, return, reopen, publish; outlines; the settings page (read-only)                             |
| `meetings.view`   | The meeting records                                                                                                                    |
| `meetings.manage` | Create and edit meetings and their agendas; the **Attendance** dashboard                                                               |
| `settings.manage` | Change the department-wide choices on **Minutes → Settings**                                                                           |

Seeded holders:

- `minutes.manage` and `meetings.manage` — Chief, Deputy Chief, Assistant
  Chief, President, Vice President, Secretary, Assistant Secretary and the
  administrative aides to the Chief and the President.
- `minutes.view` — every member, through the Member position.
- `settings.manage` — Chief and President.
- The IT Manager holds `*`.

See [Role System](Role-System).

**Who sees what.** Without `minutes.manage`, a member sees minutes that have
been **circulated** or **adopted**, never drafts and never executive sessions —
in the list, the search, the files and the PDF alike. Anything else answers as
not found.

## The life of a set of minutes

<!-- video: 07-secretary-01-minutes.mp4 -->
<!-- /video -->

The screens use **Circulated for review**, **Adopted** and **Returned for
changes**; the API's statuses are `submitted`, `approved` and `rejected`. Since
2026-12-13 the minutes page says **Returned for changes** too (it badged them
"Rejected"), heads the officer's reason **What needs to change:**, and the
**Return Minutes for Changes** dialog confirms with **Send back**.

```
Draft ──Circulate for Review──> Circulated ──Adopt Minutes──> Adopted ──Reopen for Correction──> Draft
  ^                                 |   |
  └────────── Recall to Draft ──────┘   └──Return for Changes──> Returned (edit to make it a draft again)
```

1. **Write.** Fill in the roll, the sections, motions, action items, closed
   sessions and attachments. Use **Record now** on Call to Order and
   Adjournment to stamp the start and end times.
2. **Circulate for Review.** Sections an outline marks _required_ must have text
   first. Every active member is emailed a link (an optional email kind, on by
   default; executive minutes are never announced).
3. **Members suggest changes.** On circulated minutes, each section has
   **Suggest a change**: the member edits a copy of the section's text. The
   secretary sees the edit as tracked changes and accepts or rejects each one —
   which requires **Recall to Draft** first, since only a draft can change.
4. **Adopt Minutes** — normally at the next meeting. Record the date, the meeting
   it was adopted at, whether as amended, and who moved and seconded. **The
   officer who circulated the minutes cannot adopt them**; they may still
   return them. If the next meeting passed the motion to accept them, the dialog
   opens already filled in from it. If its list of meetings fails to load, it
   says so with **Try again** and still adopts without a meeting named
   (#4939, MM8-4).
5. **Sign.** The people named under **Minutes → Settings → Signatures** sign the
   adopted version by typing their name and confirming their password. A
   single-sign-on account with no password cannot sign.
6. **Publish to Documents** files a copy in the library's **Meeting Minutes**
   folder, and a public copy if allowed. _(2026-12-06)_ In **Documents**,
   selecting the copy's name opens it in place, and **Download** saves it as an
   `.html` file; its size is shown and counted in **Total Size**. Before, the
   copy could not be opened or downloaded there and read 0 B.

**Adopted minutes are locked**, including the quorum settings. The one thing
that still changes is action-item progress: an assignee updates their own item's
status and completion notes. No action item can be added, and the attendance of
the meeting they record is locked as well _(#5568)_. To correct adopted minutes, use **Reopen for
Correction** with a reason (audit-logged); they return to draft, must be
circulated and adopted again, and a published copy is marked "Being corrected"
until the corrected version is published over it. Reopening them unlocks the
meeting's attendance as well.

Every adoption seals an **approved version** — a snapshot with a SHA-256 hash.
The approved-versions panel checks the live record against it and says "Needs
attention" if they differ. Signatures belong to the version they were given on:
reopening keeps them on file and the corrected version starts unsigned.
A version approved while the minutes were **executive** stays with members who
manage minutes even if the minutes are later retyped and approved as another
meeting type _(2026-11-30, MM7-7)_; since 2026-12-22 the
type is locked once any version is approved (MM7-8).

## Roll call and quorum

<!-- video: 8dg-who-counts-toward-quorum-vertical.mp4 -->

> **Short:** [Who Counts Toward Quorum](https://www.youtube.com/shorts/pMGuKwbrNEs)

<!-- /video -->

<!-- video: 8kt-set-the-quorum-number-vertical.mp4 -->

> **Short:** [Setting How Many Members Make a Quorum](https://www.youtube.com/shorts/Mauv_mlsRtU)

<!-- /video -->

Each person on the roll is **present**, **late**, **left early**, **excused**,
**absent** or a **guest**, and, where the department uses proxies,
**represented by proxy**. Who counts toward quorum is the department's choice
under **Minutes → Settings → Quorum**: present always counts, late arrivals and
members who left early count unless switched off, proxies count when proxies
are switched on, and excused, absent and guests never do. A quorum set as a
number of members is met at that number or more; a fractional number rounds up
and the requirement is never below one _(2026-11-26; it rounded down)_. The roll can start from a suggestion: the linked event's
check-ins (guests included), or the active member list with everyone absent.

**How many members a meeting needs is set on the same screen** _(2026-12-31)_:
no quorum (the start value, and nothing is calculated), a percentage of current
members, or a number of members. It is stored as `settings.quorum_config`
(`enabled`, `type`, `threshold`), read by `quorum_rule_in` in
`app/utils/minutes_settings.py`, and an unusable value reads as no quorum. One
meeting can carry its own number (**Change the number needed** beside the
result): `PATCH` and `DELETE /minutes-records/{id}/quorum-config`,
`minutes.manage`, refused once the minutes are circulated or approved.

**Adopted minutes keep the bar they were graded against** _(2026-12-15,
#5260)_. `meeting_minutes` gains `quorum_required` and `quorum_basis` (the
description, such as "50% of 40 active members = 20 required"; migration
`5d393e8331be`, nullable, no backfill). `QuorumService.calculate_quorum`
writes them beside `quorum_met` / `quorum_count` on every calculation and, for
approved minutes that have them, returns all four as stored without reading
the roster. Before, the result was stored but the required count and its
description were rebuilt from today's roster, so a department that had grown
could read "quorum met, 20 present, 30 required" on a ratified record. Minutes
approved before the bar was recorded fall back to today's figures. The two
values are sealed into the approved-version snapshot when present, so a
snapshot sealed before still verifies. The `/quorum` response shape is
unchanged.

**Approval settles the result, and an officer can set it by hand**
_(2026-12-22, #5578, MM6-20)_. `approve_minutes` calls `QuorumService.settle`
in its own transaction, so what is approved is counted from the roll as it then
stands. With no roll, `quorum_met` is NULL and `quorum_basis` reads "No
attendance recorded". `PUT /minutes/{id}/quorum-override` (`minutes.manage`;
`quorum_met`, and a `reason` of 10 to 500 characters) stores the result with
who set it, when and why in `meeting_minutes.quorum_override_*` (migration
`a1d7e40c95b2`); calculating again and approving both keep it, and it is
printed and sealed with the minutes. `DELETE` on the same path returns to the
calculated result. Both are audited, and refused on approved minutes. The
create and update payloads no longer decide the result.

**"Quorum checking not enabled" is no result, not a pass.** With the rule
off, a draft's stored `quorum_met`, `quorum_count` and `quorum_required` are
cleared and `quorum_basis` reads "Quorum checking not enabled", so the minutes
page, the printed minutes and the published copy state no quorum result
instead of an earlier one. Approved minutes are never rewritten; `/quorum`
still answers met with 0 / 0.

What the minutes **print** can be narrower than what they record — all statuses,
present and excused, or present only — set under **Minutes → Settings →
Attendance** and overridable per set of minutes. The roll is always recorded in
full. A department set up from 2026-11-05 starts at present only; one that
existed before keeps naming everyone until it changes the setting.

## Motions and votes

- An outline section can be marked **Needs a motion and a second** (by default,
  Approval of Previous Minutes and Adjournment). Such a section gets a prepared
  motion with its wording; the secretary picks the mover and seconder from those
  present, or types a name for someone else, and records the result. A prepared
  motion nobody acted on is not part of the record.
- The motion to accept the previous minutes names them ("Motion to accept the
  minutes of the September 3, 2026 business meeting") and records whether they
  were accepted as submitted or as revised.
- A vote is entered as **totals** (for, against, abstain, recused) or as a **roll
  call** of those present, from which the totals are counted. Each motion carries
  its threshold — majority of votes cast, majority of members present, or two
  thirds — and the screen shows the result the counts suggest. The secretary's
  recorded result stands. _(2026-12-10, MM9-3)_ Majority of members present
  suggests nothing until the roll has someone present; before, any yes vote
  read as a majority of nobody.
- **How each member voted is never printed or published** — the PDF and the
  published copies show totals and the result only.
- A motion can link to the election and ballot item that decided it.
- A motion's result reads **Pending**, **Passed**, **Failed**, **Tabled** or
  **Withdrawn**, capitalized on the badge as in the result picker; the badge
  used to print the stored lowercase code.

## Election results

A closed election held at a meeting files its certified result with that
meeting's minutes **automatically** — when it closes, or when the minutes are
created afterwards — unless **Minutes → Settings → Elections** turns that off.
**File an election result** files one by hand. The copy is frozen: later edits
to the election do not change it. A result filed after the minutes were
circulated or adopted is a permanent, labelled **addendum** outside the sealed
version. See [Elections](Module-Elections).

If the election is then rolled back, a result in circulated or adopted minutes
is not edited or removed: it is marked **Superseded** under a dated correction
that gives the rollback's reason, and the re-run's result, once filed, is shown
as replacing it. A draft's own result is simply removed. Standing published
copies are re-rendered to show the correction.

## Agendas and outlines

- An **outline** is the department's standard order of business per meeting
  type, edited at **Minutes → Outlines** (`/minutes/outlines`). Each section has
  a title, optional starting text, and can be marked required or as needing a
  motion. New minutes start from the default outline for their type, or a
  built-in order of business if there is none. **Apply outline** lays one over a
  draft without losing written sections.
- A meeting can carry a structured **agenda** (the clipboard icon on its card,
  `meetings.manage`): items with a presenter, notes, motion wording and linked
  library documents. Minutes drafted from that meeting take the agenda items as
  their sections instead of the outline's. If the agenda changes afterwards,
  **Sync from agenda** shows the differences and applies the ones chosen —
  without touching text already written.
- An agenda item the meeting did not reach can be ticked "The meeting did not
  take this up", so it stays in the record rather than vanishing.

## Action items

- Each item has an assignee (an active member), a due date and a status. When
  minutes are adopted, every assignee is emailed their items.
- **Action Items** (`/action-items`) lists items from meetings and minutes, a
  page at a time, soonest due first. Filter by status, source, meeting,
  assignee or "Assigned to me". Reach it from the Minutes page's **Open Action
  Items** tile, a meeting card's "N action items", the Governance menu, or the
  dashboard's Action Items tile.
  - **Meeting items** are managed there by whoever holds `meetings.manage`:
    **Mark complete**, **Edit** (description, assignee, due date, priority,
    status, notes) and **Delete**.
  - **Minutes items:** the assignee, or anyone with `minutes.manage`, can
    **Mark complete** or **Update status** (status and notes). Everything else
    is edited on the minutes. An item carried into later minutes shows
    **Carried forward** and is worked there: it stays on the assignee's list,
    and their reminders continue, while the later minutes are still a draft
    _(2026-12-22, MM6-21)_. The draft is named but not linked, since members
    cannot open it.
- **Carry forward open items** copies open items from earlier adopted minutes of
  the same type into a draft, so each item is open in exactly one place.
- **Reminders** (**Minutes → Settings → Reminders**): an email to the assignee
  3 days before the due date, the day after it, and every 7 days while overdue
  (each configurable); items more than 90 days overdue are no longer emailed.
  Members who manage minutes get a weekly list of every open item. Both are on
  by default and run daily from the `minutes_action_item_reminders` task.
- **Meeting-record items** _(2026-11-05)_: the bell reminder 3 days and 1 day
  before, on the due date and the day after now comes with an email too. It
  follows the member's "Action items from meetings and minutes" email setting,
  and running the task twice in a day sends one email.
- _(2026-11-26, app-review B6 pass 6)_ The bell reminders for **minutes**
  items cover adopted minutes only, as the emails and **Action Items** already
  did, and now include items marked overdue. Adopting minutes emails assignees
  only about items still open, so a re-adoption after a reopen does not resend
  finished ones. Reopening a completed meeting item clears its completion date.
- _(2026-12-10, app review B6 pass 9)_ Re-saving a completed minutes item no
  longer restamps its completion date; it is set only on the change to
  completed (MM9-1; dates moved earlier are not rewritten). Clearing an item's
  assignee through the API also clears the stored assignee name, unless a
  free-text name is sent with it or the item never had a member id (MM9-4).
  Motion and action-item edits take the minutes row lock, so none can land
  after a submit or approval (MM9-2). Retyping the default outline to another
  meeting type clears that type's old default (MM9-5). The Minutes page's
  **Assigned to me** keeps its list, with the saved change applied, when the
  reload after **Mark done** or **Start** fails (MM9-6). The detail page's
  **Unlink** and **Delete** links meet AA contrast, have a touch-size target,
  and each **Delete** is named for its motion or item (MM9-7).
- **Wording** _(2026-11-14)_: the minutes and action-item emails are editable
  templates under **Communications → Email Templates → Meetings & Minutes**.

## Publishing

<!-- video: 07-secretary-02-publishing.mp4 -->
<!-- /video -->

**Minutes → Settings → Publishing** holds three switches, all **off by
default**:

| Switch                       | Effect                                                                             |
| ---------------------------- | ---------------------------------------------------------------------------------- |
| Public posting               | Publishing also posts a public copy at `/public/minutes`, readable without sign-in |
| Executive library publishing | Executive minutes may be published, to a separate leadership-only folder           |
| Executive public posting     | Executive minutes may also be posted publicly (needs both switches above)          |

- **Publishing again replaces** the library and public copies in place, with a
  note naming the version it replaced.
- The **public copy is narrower than the PDF**: attendance as counts plus the
  officers present, sections, motions with mover, seconder and result, action
  items, closed sessions as reason, legal basis and times only, election
  counts, and the adoption line. It leaves out the roll, individual votes, discussion notes,
  attachments and library links.
- The public copy can be taken down without touching the library copy.
- The public page answers only on a deployment that hosts **exactly one**
  organization.
- **Minutes of a private meeting** _(2026-12-24)_ (one linked to a restricted
  event, directly or through its meeting record) publish where that meeting's
  **When final minutes are approved, publish to** says: nowhere (publishing is
  refused), the members' library, the public page or both. The switches above
  still apply on top of it. Only the published copy opens to members outside
  the audience; see
  [Where its minutes publish](Module-Events#where-its-minutes-publish).

## Other record keeping

- **Closed sessions** — reason, legal basis, start and end, who was in the
  room (with when they joined and left), and a summary.
- **Attachments** — reports, handouts, agendas, correspondence and the scanned
  **signed copy**, up to 25 MB each, malware-scanned and encrypted at rest. A
  signed copy can be filed on adopted minutes and never removed.
  - **In the published copy** _(2026-11-05)_: publishing lists them in the
    library copy, and anyone who can open that document in **Documents** can
    open them from its paperclip — under the document's folder rules, so an
    executive session's files stay with leadership. A file filed after
    publishing appears once the minutes are published again. The public copy
    still has none.
  - **In the PDF** _(2026-11-05)_: images are printed after the signatures, PDFs
    are added after the minutes, and Word, Excel and text files are listed by
    name. A very large set is capped (40 MB of files, 300 added pages); a file
    left out is listed with the reason.
- **Rich text** — sections can use bold, italic, underline, headings, lists,
  quotes and links; nothing else is kept.
- **Download PDF** — the printable minutes, with signature lines and, once
  adopted, the version and its hash, followed by the attachments. Each page's
  footer reads "Page N of M" _(2026-11-21, #4451)_, counting the minutes' own
  pages; appended PDF attachments carry no minutes footer. The PDF is laid out
  twice (once to count the pages), with attachments decoded once beforehand.
  _(2026-11-23, #4588)_ Minutes that are not adopted — draft, circulated or
  returned — print a pale diagonal **DRAFT** over every page of the minutes
  (18% opacity, drawn over the content so table fills cannot hide it);
  adopted minutes carry none, and appended PDF attachments are copied
  unmarked. Every copy also prints the department's mailing address, phone and
  FDID under its name, a per-download **Report No.** (`RPT-YYYYMMDD-XXXX`) on
  page 1 and in each later page's header, recorded in the
  `minutes_pdf_exported` audit row, and the outline's **Footer notice** at the
  top of every page as well as the foot. See
  [docs/PDF_REPORTS.md](https://github.com/thegspiro/the-logbook/blob/main/docs/PDF_REPORTS.md).
- **Search** — the Minutes page's search box also finds words inside the minutes
  (sections, motions, action items), across the newest 500 sets the viewer may
  see; a quoted phrase must match as typed.

## Meeting attendance and waivers

<!-- video: 8cu-withdraw-a-series-vertical.mp4 -->

> **Short:** [Withdraw the Whole Series at Once](https://www.youtube.com/shorts/BTirwyX3pXo)

<!-- /video -->

<!-- video: 8da-meeting-waiver-report-vertical.mp4 -->

> **Short:** [Every Meeting Waiver in One Report](https://www.youtube.com/shorts/jHpRQ3DVA7c)

<!-- /video -->

<!-- video: 8dq-decline-a-meeting-vertical.mp4 -->

> **Short:** [Can't Make the Meeting? Ask in the RSVP](https://www.youtube.com/shorts/-M_U10LwuEw)

<!-- /video -->

<!-- video: 8gf-declined-meeting-reminder-vertical.mp4 -->

> **Short:** [Declined the Meeting? A Reminder to Ask](https://www.youtube.com/shorts/7QKHzpbnbAI)

<!-- /video -->

<!-- video: 8gg-meeting-waiver-closes-vertical.mp4 -->

> **Short:** [When Nobody Decides a Meeting Waiver](https://www.youtube.com/shorts/qQMj5TouIhg)

<!-- /video -->

**Minutes → Attendance** (`/minutes/attendance`, `meetings.manage`) is the
**Meeting Attendance** dashboard: each current member's attendance over a chosen
period, waived meetings and meetings during leave, and a **Voting** column.
A meeting's own waiver list marks a waiver **Not used** when the member
attended or was on leave, by the same rule _(2026-12-22, MM7-9)_.

- **Voting** _(2026-11-13)_ reports whether the member could vote under the
  **Regular business meeting** rules on Election Settings, the same check a
  ballot applies; those rules keep their own look-back.
- **Check-in wins** _(2026-11-11)_: a member marked present counts as attending
  even when they also hold a waiver for that meeting.
- **One row per member per meeting** _(2026-11-11)_: a second entry for the same
  member is refused, and the upgrade removed existing duplicates (see
  `docs/UPGRADING.md`).
- **Reading a waiver reason is audited** _(2026-12-05, #4939, MM8-5)_. The
  reason the Secretary types when granting a single-meeting waiver may be
  medical, so `GET /meetings/{id}/attendance-waivers` and
  `GET /elections/{id}/attendance/{user_id}/meetings` write a
  `meeting_attendance_waivers_read` audit event (ids only, never the text)
  when they show another member's waiver. A member reading their own is not
  logged; the write goes through `create_log_entry`'s savepoint, so a failed
  audit never fails the read.
- **Member waiver requests** _(2026-11-13)_: members can ask to be excused from
  a business meeting once **Meeting waivers** (Events Administration, Settings,
  Attendance) has **Members may ask to be
  excused** ticked. Requests are decided at **Waiver requests**
  (`/meetings/waiver-requests`); an approval is written onto the minutes roll
  call as an excused absence. _(2026-11-21)_ The emails' **Approve**/**Deny**
  buttons and **Open the request** link go to
  `/meetings/waiver-requests/{id}` (#4475; they pointed at the training page,
  which 404s for a meeting request), from `REQUEST_PATHS` in
  `attendance_waiver_email_service.py`, which the in-app prompts' `decider_path`
  also reads. The absent, excused roll-call row an approval wrote
  (`waiver_request_id` set) cannot be removed — `remove_attendee` refuses it
  with a 400 (#4481). The meeting policy takes no documents: a direct
  `PUT /meetings/waiver-requests/policy` with `attachment` other than `off` is
  refused, and a stored one reads as off. _(2026-11-30, #4801; 2026-12-05,
  #4958)_ A member's Not going to a meeting they could ask about carries the
  request in the RSVP form itself (an **Ask to be excused from this meeting**
  checkbox, ticked by default, and the fields the policy asks for), from the
  event page, the dashboard or the events list. Unticked, it calls
  `POST /meetings/waiver-requests/declined-without-asking` and no reminder
  follows; a later Going or waitlisted RSVP withdraws a pending request.
  _(2026-12-05, #4973)_ Declining a whole series of meetings asks about each
  future meeting the member can ask about, one request each
  (`GET /meetings/waiver-requests/series-eligibility`), and the event's
  **Attendance** tab shows **Excuse pending**, **Excused**, **Excuse denied**
  or **Excuse expired** beside a Not Going line, never the reason. One
  left on Not going without a request is reminded once for each deadline (a moved
  meeting is reminded about again, MM7-10, 2026-12-22), 24 hours before it (or
  within 15 minutes of a decline made later than that), in the app and by email (Event reminders), by the
  `attendance_waiver_decline_reminders` task. The member guide is
  [Events & Meetings](https://github.com/thegspiro/the-logbook/blob/main/docs/training/04-events-meetings.md#business-meeting-waiver-requests-the-screens-2026-11-13).
- **Waiver rules of 2026-11-23** (owner decisions, #4608, #4619), shared with
  the training workflow:
  - **Cancelling or deleting the meeting's event voids approved requests as
    well as pending ones** (`void_pending_for_events`): the request reads
    **Voided**, stops counting toward the policy's cap, its excused roll-call
    row comes off the minutes (`_unapply_meeting_waiver`; a waiver the
    Secretary granted stays), and the member is emailed after the commit.
    _(2026-11-30, #4833)_ A denied request is voided too, and
    `chief_override` is refused on a request whose session is gone or
    cancelled (`_session_still_held`).
  - **A held correction keeps an approval.** Moving the start of a meeting
    that had already started, or to another time on the same local date,
    leaves an approved request approved and its minutes row in place; only the
    request's title, start and date follow the event
    (`_correction_keeps_decision`). Any other move still sends the request back
    to the member to confirm.
  - **The record notices are mandatory.** The expiry, moved-meeting and
    decider-question emails now go under **Changes to your training record**
    (`member_record_email_kind = TRAINING_RECORD_CHANGES`), which members
    cannot turn off; the void email still follows **Event changes and
    cancellations**. _(2026-11-30, #4833)_ The decision email moved to
    `TRAINING_RECORD_CHANGES` as well (`_KINDS` in
    `attendance_waiver_email_service.py`), and its Note line never carries
    the decider's note.
  - **Confirming a moved meeting** now runs the refusals a new request does
    (`_not_counted_refusal`), including the on-leave check.
  - **The queue pages each list.** `GET /meetings/waiver-requests` takes
    `state=pending|decided`, and **Waiting for a decision** and **Decided and
    closed** load 50 at a time with their own **Show more** buttons. A
    further page that fails keeps the rows already shown and offers that page
    again with **Try again** (#4939, MM8-3), and the decision page is keyed by
    request id, so opening another request starts afresh (MM8-2).
  - **`GET /meetings/waiver-requests/policy`** returns the routing (approver
    and CC positions, the alternate) only to `meetings.manage`; everyone else
    gets the member-facing policy.
  - Migration `b37218495d33` drops the redundant
    `idx_meeting_attendees_meeting` index; the unique `(meeting_id, user_id)`
    index already leads on `meeting_id`.
  - Viewing and removing a request's documents (#4619, #4645) applies to
    training requests only: the meeting policy takes no documents.
- **Added 2026-12-15** (member guide:
  [Events & Meetings](https://github.com/thegspiro/the-logbook/blob/main/docs/training/04-events-meetings.md#business-meeting-waiver-report-2026-12-15)):
  - **Waiver report** at `/minutes/attendance/waiver-report`
    (`meetings.manage`; the **Waiver report** button on Meeting Attendance),
    from `GET /meetings/waiver-requests/report` and `/report/export` (CSV).
    No reason or category; each page and export is audited (#5289).
  - **Withdraw all _n_** on the meeting page's waiver card withdraws the
    series' requests still pending, through
    `POST /meetings/waiver-requests/series/{batch_id}/withdraw`, with one
    email per decider (#5279, #5293).
  - **Show all sessions** in the queue loads a series past the first 50
    (`?series=`) before **Approve all** (#5277).
  - **Closing warnings**: deciders get a list two days before a request's
    last open day and on it; on the last day the Chief and the President are
    told too, and a member whose request waits on them is reminded (#5283,
    #5296; migration `28d4027b4355`). The deciders' email follows **Event
    officer duties**.

## Minutes settings

**Minutes → Settings** (`/minutes/settings`) has six sections: **Attendance**,
**Quorum** (who counts toward quorum, and whether proxies are used),
**Signatures** (up to six signers, each optionally tied to a position; by
default a Recording Secretary and a Presiding Officer), **Reminders**,
**Publishing** and **Elections**. Anyone with `minutes.manage` can read them;
only `settings.manage` can change them.

## For developers

- **API:** `/api/v1/minutes-records/*` (`endpoints/minutes.py` and
  `endpoints/minutes_records.py`, same prefix), meetings at
  `/api/v1/meetings/*`, both gated on the `minutes` module. The public page
  reads `/api/public/v1/minutes`. Minutes responses are snake_case.
- **Models:** `app/models/minute.py` (`MeetingMinutes`, `MinutesTemplate` —
  stored outlines — motions, action items, revisions, attachments, election
  results), `app/models/meeting.py`.
- **Services and helpers:** `minute_service.py` (including
  `member_visible_conditions()`, the one rule for what a member may read),
  `minutes_record_service.py`, `minutes_notifications.py`,
  `minutes_election_filing.py`, `template_service.py`; `app/utils/`
  `minutes_settings.py`, `minutes_attendance.py`, `minutes_snapshot.py`,
  `minutes_pdf.py`, `minutes_public.py`, `motion_votes.py`, `rich_text.py`.
- **Frontend:** `frontend/src/modules/minutes/`.
- **Scheduled tasks:** `minutes_action_item_reminders` (email, daily) beside the
  older `action_item_reminders` (bell, and email for meeting-record items).
- **Notable migrations:** `8efc77d4c0c3` (record keeping), `f2c5e55e7dda`
  (adoption, suggestions, closed sessions), `48f403b2631f` (tracked changes),
  `9ce470b513ae` (vote detail), `bb60bd43bede` and `751a14709cc4` (motions on
  sections, prepared motions), `f236c56b1b49` (signatures), `38a57d984653`
  (agenda items), `89723c04ae94` (public copies), `6dc58d6997df` (attendance
  listing), `2cfc5a75105e` (all eight types on meeting records).

## Related

- [Elections](Module-Elections)
- [Governance — Legal Documents](Module-Governance-Legal)
- [Events](Module-Events)
- [Role System](Role-System)
- [Troubleshooting: Meeting Minutes](Troubleshooting#meeting-minutes-module-issues)
- [Engineering reference: docs/MEETING_MINUTES_MODULE.md](https://github.com/thegspiro/the-logbook/blob/main/docs/MEETING_MINUTES_MODULE.md)
